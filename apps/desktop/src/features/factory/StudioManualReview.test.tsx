import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { render } from "../../test/render";
import { StudioWorkspace } from "./StudioWorkspace";
import { AgentDetail } from "./FactoryAreas";
import { factoryApi } from "./factory-client";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("publishes only the selected digest and isolates receipts across projects", async () => {
  const items = ["alpha", "beta"].map((id, i) => ({
    agentId: id,
    displayName: id,
    version: "1.0.1",
    config: {},
    description: "",
    revision: 1,
    versions: ["a", "b"].map((c, j) => ({
      packageDigest: (i ? ["d", "c"][j] : c).repeat(64),
      version: "1.0." + j,
      state: "candidate",
      trialId: "old-trial",
    })),
  }));
  const writes: unknown[] = [];
  const invoke = vi.fn(async (_: string, { input }) => {
    if (input.operation === "list") return { items };
    if (input.operation === "agentDetail")
      return {
        ...items.find((v) => v.agentId === input.id),
        messages: [],
        draft: { state: "empty", canGenerate: false },
      };
    if (input.operation === "release") {
      writes.push(input);
      return { status: "pending_review" };
    }
    throw Error(input.operation);
  });
  vi.stubGlobal("__TAURI_INTERNALS__", { invoke });
  render(
    <StudioWorkspace
      active
      endpoint="https://studio.example.test"
      onSettings={vi.fn()}
    />,
  );
  await screen.findByRole("button", { name: "alpha" });
  fireEvent.click(screen.getByRole("tab", { name: "智能体组装" }));
  for (const item of items) {
    fireEvent.change(screen.getByLabelText("装配项目"), {
      target: { value: item.agentId },
    });
    fireEvent.change(await screen.findByLabelText("查看文件的版本"), {
      target: { value: item.versions[1].packageDigest },
    });
    fireEvent.click(screen.getByRole("button", { name: "发布到中台" }));
    await screen.findByText("已提交中台审核。");
    expect(screen.queryByRole("button", { name: "发布到中台" })).toBeNull();
  }
  expect(writes).toEqual(
    items.map((v) => ({
      operation: "release",
      id: v.agentId,
      body: {
        submissionMode: "manual_review",
        packageDigest: v.versions[1].packageDigest,
      },
    })),
  );
  expect(
    invoke.mock.calls.some(([, a]) => a.input.operation.startsWith("trial")),
  ).toBe(false);
});

it("同一版本登记过其他包时保留原记录并从所选包开始升级", async () => {
  const current = "b".repeat(64),
    registered = "a".repeat(64);
  const agent = {
    agentId: "review-demo",
    displayName: "核对项目",
    version: "1.0.0",
    revision: 8,
    config: {},
    description: "核对",
    versions: [
      { version: "1.0.0", state: "candidate", packageDigest: current },
      {
        version: "1.0.0",
        state: "pushed",
        releaseStatus: "pending_review",
        packageDigest: registered,
      },
    ],
  };
  const invoke = vi.fn(
    async (
      _: string,
      { input }: { input: { operation: string; body?: unknown } },
    ) => {
      if (input.operation === "list") return { items: [agent] };
      if (input.operation === "update") {
        expect(input.body).toEqual({ version: "1.0.1", revision: 8 });
        agent.version = "1.0.1";
        agent.revision++;
        return { ...agent };
      }
      if (input.operation === "agentDetail")
        return {
          ...agent,
          draft: { state: "empty", canGenerate: false },
          messages: [],
        };
      if (input.operation === "releaseDetail")
        return { packageDigest: registered, status: "ready" };
      throw Error(input.operation);
    },
  );
  vi.stubGlobal("__TAURI_INTERNALS__", { invoke });
  render(
    <StudioWorkspace
      active
      endpoint="https://studio.example.test"
      onSettings={vi.fn()}
    />,
  );
  await screen.findByRole("button", { name: "核对项目" });
  fireEvent.click(screen.getByRole("tab", { name: "智能体组装" }));
  fireEvent.change(screen.getByLabelText("装配项目"), {
    target: { value: agent.agentId },
  });
  expect(await screen.findByText(/已登记其他生成包/)).toBeVisible();
  expect(screen.queryByRole("button", { name: "发布到中台" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "以此包升级到 1.0.1" }));
  await waitFor(() =>
    expect(
      invoke.mock.calls.some(([, a]) => a.input.operation === "update"),
    ).toBe(true),
  );
  expect(await screen.findByDisplayValue(/保留.*1.0.1/)).toBeVisible();
  expect(
    invoke.mock.calls.some(([, a]) => a.input.operation === "release"),
  ).toBe(false);
});

it.each([
  { mode: "manual_review", testState: "not_run", label: "未试跑" },
  { mode: "manual_review", testState: "running", label: "执行中" },
  {
    mode: "manual_review",
    testState: "failed",
    businessReview: "missing",
    trialId: "t",
    label: "缺项",
  },
  {
    mode: "manual_review",
    testState: "awaiting_review",
    businessReview: "needs_review",
    trialId: "t",
    label: "待人工核实",
  },
  {
    mode: "manual_review",
    testState: "accepted",
    trialId: "t",
    label: "已验收",
  },
  {
    mode: "verified_trial",
    trialId: "signed",
    taskId: "task-1",
    acceptedAt: "2026-12-03T06:43:00Z",
    label: "已认可试跑回执",
  },
])(
  "presents factory evidence ($label) without triggering a release decision",
  async ({ label, ...submission }) => {
    const page = {
      items: [
        {
          agentId: "reviewer-fixture",
          version: "1.0.0",
          displayName: "样例审核版本",
          status: "pending_review",
          runtime: "native",
          runningCount: 0,
          capabilities: [],
          assembly: {
            draftId: "external-draft",
            candidateId: "external-candidate",
            runId: null,
            packageDigest: "d".repeat(64),
            submission,
          },
        },
      ],
    };
    const get = vi
      .spyOn(factoryApi, "get")
      .mockImplementation(async (path) =>
        path.startsWith("/v1/factory/agents?")
          ? page
          : { items: [], total: 0, offset: 0, limit: 20 },
      );
    const write = vi.spyOn(factoryApi, "post").mockResolvedValue({});
    render(
      <AgentDetail
        id="reviewer-fixture"
        version="1.0.0"
        revision={0}
        stale={false}
        onTask={vi.fn()}
        onChange={vi.fn()}
      />,
    );
    const region = await screen.findByRole("region", { name: "装配提审记录" });
    expect(within(region).getByText(label)).toBeVisible();
    expect(
      within(region).getByText(page.items[0].assembly.packageDigest),
    ).toBeVisible();
    expect(get.mock.calls.map(([path]) => path)).toContain(
      "/v1/factory/agents?agentId=reviewer-fixture&version=1.0.0&limit=1",
    );
    expect(get.mock.calls.map(([path]) => path)).not.toContain(
      "/v1/factory/assemblies/external-draft",
    );
    expect(write).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "审核并上线" }));
    await waitFor(() =>
      expect(write).toHaveBeenCalledWith(
        "/v1/agents/reviewer-fixture/versions/1.0.0/approve",
        {},
      ),
    );
  },
);
