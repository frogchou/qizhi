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

it("submits the selected sealed digest without changing the trial, including a switch between projects and candidates", async () => {
  const a = "a".repeat(64),
    b = "b".repeat(64),
    c = "c".repeat(64);
  const sealed = (packageDigest: string, trialId?: string) => ({
    version: "1.0.0",
    state: "candidate",
    packageDigest,
    trialId,
  });
  const items = [
    {
      agentId: "alpha",
      displayName: "样例甲",
      versions: [sealed(a), sealed(b, "failed-b")],
    },
    { agentId: "beta", displayName: "样例乙", versions: [sealed(c)] },
  ];
  const invoke = vi.fn(
    async (
      _: string,
      {
        input,
      }: {
        input: {
          operation: string;
          id?: string;
          body?: Record<string, unknown>;
        };
      },
    ) => {
      switch (input.operation) {
        case "list":
          return { items };
        case "task":
          return { task: { id: "task-b", state: "failed", goal: "交付样例" } };
        case "trialDetail":
          return {
            trialId: "failed-b",
            state: "failed",
            run: {
              packageDigest: b,
              state: "failed",
              assertions: [
                {
                  name: "清单完整",
                  category: "platform",
                  required: true,
                  passed: true,
                },
                {
                  name: "旧版汇总",
                  category: "expectation",
                  origin: { kind: "inherited", version: "0.9.0" },
                  expectations: ["逐月汇总"],
                  required: true,
                  passed: false,
                },
                { name: "老检查", required: true, passed: true },
              ],
              businessReview: { status: "missing", criteriaIds: ["sum"] },
            },
          };
        case "release":
          return { status: "pending_review" };
        default:
          throw Error("unexpected " + input.operation);
      }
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
  await screen.findByRole("button", { name: "样例甲" });
  fireEvent.click(screen.getByRole("tab", { name: "智能体测试" }));
  const chooseAgent = (value: string) =>
    fireEvent.change(screen.getByLabelText("装配项目"), { target: { value } });
  const submit = async () => {
    fireEvent.click(screen.getByRole("button", { name: "提交工厂发布审核" }));
    await screen.findByText("已提交工厂发布审核。");
  };
  chooseAgent("alpha");
  await submit();
  fireEvent.change(screen.getByLabelText("生成记录"), { target: { value: b } });
  const report = await screen.findByRole("region", { name: "测试过程" });
  expect(
    within(report).getByText(/必需项影响测试判定。已封存版本仍可提交工厂审核/),
  ).toBeVisible();
  expect(within(report).getByText("平台包规范")).toBeVisible();
  expect(
    within(report).getByText(/版本业务用例.*继承自版本 v0.9.0/),
  ).toBeVisible();
  expect(within(report).getByText(/关联期望 · 逐月汇总/)).toBeVisible();
  expect(within(report).getByText(/历史用例 · 类型未记录/)).toBeVisible();
  expect(screen.getByRole("button", { name: "认可试跑结果" })).toBeDisabled();
  await submit();
  expect(screen.getByRole("button", { name: "认可试跑结果" })).toBeDisabled();
  chooseAgent("beta");
  expect(screen.queryByRole("region", { name: "测试过程" })).toBeNull();
  await submit();
  const writes = invoke.mock.calls
    .map(([, args]) => args.input)
    .filter((i) => !["list", "trialDetail", "task"].includes(i.operation));
  expect(writes).toEqual([
    {
      operation: "release",
      id: "alpha",
      body: { packageDigest: a, submissionMode: "manual_review" },
    },
    {
      operation: "release",
      id: "alpha",
      body: {
        packageDigest: b,
        submissionMode: "manual_review",
        trialId: "failed-b",
      },
    },
    {
      operation: "release",
      id: "beta",
      body: { packageDigest: c, submissionMode: "manual_review" },
    },
  ]);
});

it.each([
  {
    state: "awaiting_review",
    business: "missing",
    matches: true,
    signatureRejected: false,
  },
  {
    state: "accepted",
    business: "met",
    matches: false,
    signatureRejected: false,
  },
  {
    state: "accepted",
    business: "met",
    matches: true,
    signatureRejected: true,
  },
])(
  "preserves unresolved business evidence and uses only an explicitly selected manual path ($state, matching digest $matches)",
  async ({ state, business, matches, signatureRejected }) => {
    const digest = "d".repeat(64);
    const releases: Record<string, unknown>[] = [];
    const invoke = vi.fn(
      async (
        _: string,
        {
          input,
        }: { input: { operation: string; body?: Record<string, unknown> } },
      ) => {
        switch (input.operation) {
          case "list":
            return {
              items: [
                {
                  agentId: "source",
                  displayName: "样例版本",
                  versions: [
                    {
                      version: "1.0",
                      state: "candidate",
                      packageDigest: digest,
                      trialId: "trial-source",
                    },
                  ],
                },
              ],
            };
          case "task":
            return {
              task: { id: "task-source", state, goal: "填好样例" },
              currentReviewId: "round",
            };
          case "trialDetail":
            return {
              trialId: "trial-source",
              state,
              readyForPromotion: state === "accepted",
              run: {
                packageDigest: matches ? digest : "e".repeat(64),
                state,
                reviewId: "round",
                acceptanceModel: "package_expectations",
                assertions: [
                  { name: "程序包检查", required: true, passed: true },
                ],
                businessReview: { status: business, criteriaIds: ["delivery"] },
              },
            };
          case "release":
            releases.push(input.body!);
            if (signatureRejected && !input.body?.submissionMode)
              throw Error("签名回执无效");
            return { status: "pending_review" };
          default:
            throw Error(input.operation);
        }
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
    await screen.findByRole("button", { name: "样例版本" });
    fireEvent.click(screen.getByRole("tab", { name: "智能体测试" }));
    fireEvent.change(screen.getByLabelText("装配项目"), {
      target: { value: "source" },
    });
    await screen.findByRole("region", { name: "测试过程" });
    expect(screen.getByRole("button", { name: "认可试跑结果" })).toBeDisabled();
    const submit = screen.getByRole("button", { name: "提交工厂发布审核" });
    fireEvent.click(submit);
    if (signatureRejected) {
      await screen.findByText("签名回执无效");
      expect(releases).toEqual([{ trialId: "trial-source" }]);
      fireEvent.click(screen.getByRole("button", { name: "改为人工提审" }));
    }
    await screen.findByText("已提交工厂发布审核。");
    expect(releases[releases.length - 1]).toEqual({
      packageDigest: digest,
      submissionMode: "manual_review",
      ...(matches && { trialId: "trial-source" }),
    });
    expect(
      invoke.mock.calls.map(([, args]) => args.input.operation),
    ).not.toContain("accept");
  },
);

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
