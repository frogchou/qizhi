import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { render } from "../../test/render";
import { afterEach, expect, it, vi } from "vitest";
import { AssemblyWorkspace } from "./AssemblyWorkspace";
import {
  assemblies,
  draftPath,
  emptyConfig,
  type AssemblyDraft,
  type AssemblyOptions,
} from "./assembly-model";
import { factoryApi } from "./factory-client";

afterEach(() => vi.restoreAllMocks());

it("generates from an existing draft without asking for stage or evidence settings", async () => {
  const draft: AssemblyDraft = {
    id: "simple-draft",
    supportsFixedCaseSelection: true,
    baseRelease: { agentId: "quote", version: "1.0.0" },
    supportsPartialResourceSelections: true,
    revision: 5,
    description: "核对两份报价",
    config: {
      ...emptyConfig(),
      criteria: ["列出差异"],
      criterionPolicies: [{ stage: "submit" }],
    },
    messages: [],
    candidates: [],
    operations: [],
    runs: [],
  };
  vi.spyOn(factoryApi, "get").mockImplementation(async (path) => {
    if (path === assemblies) return { items: [draft] };
    if (path === assemblies + "/options")
      return {
        skills: [],
        mcpTools: [],
        capabilities: [],
        datasets: [],
        connection: { status: "connected" },
      };
    if (path === draftPath(draft.id)) return draft;
    if (path === draftPath(draft.id) + "/fixed-case-baseline")
      return {
        baseline: {
          candidateId: "source-build",
          version: "1.0.0",
          packageDigest: "base-digest",
          cases: [{ name: "原版容器统计", required: true }],
        },
      };
    throw Error("unexpected read " + path);
  });
  const post = vi
    .spyOn(factoryApi, "post")
    .mockImplementation(async (path, body) => {
      if (path.endsWith("/save")) {
        const config = (body as { config: AssemblyDraft["config"] }).config;
        expect(config).not.toHaveProperty("criterionPolicies");
        expect(config).not.toHaveProperty("skills");
        expect(config.criteria).toEqual(["列出差异"]);
        return {
          ...draft,
          revision: 6,
          config: { ...draft.config, ...config },
        };
      }
      if (path.endsWith("/generate")) return { id: "new-generation" };
      throw Error("unexpected write " + path);
    });
  render(
    <AssemblyWorkspace
      active
      endpoint="assistant-regression"
      revision={0}
      connection="live"
      entry={{ kind: "assembly", draftId: draft.id }}
      onChange={vi.fn()}
      onSettings={vi.fn()}
      onTask={vi.fn()}
      onNewTask={vi.fn()}
    />,
  );
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "生成智能体" })).toBeEnabled(),
  );
  expect(screen.queryByRole("region", { name: "草稿验收条件" })).toBeNull();
  expect(screen.queryByRole("combobox", { name: "适用阶段" })).toBeNull();
  fireEvent.change(screen.getByRole("textbox", { name: "智能体职责" }), {
    target: { value: "比较报价单" },
  });
  fireEvent.click(screen.getByText("管理下版继承用例"));
  const inherited = await screen.findByRole("checkbox", {
    name: /原版容器统计/,
  });
  fireEvent.click(inherited);
  fireEvent.click(screen.getByRole("button", { name: "生成智能体" }));
  await waitFor(() =>
    expect(post).toHaveBeenLastCalledWith(
      draftPath(draft.id) + "/generate",
      expect.objectContaining({
        revision: 6,
        fixedCaseSelection: {
          candidateId: "source-build",
          packageDigest: "base-digest",
          keepNames: [],
        },
      }),
    ),
  );
});

it.each(["automatic", "selected", "cleared"])(
  "sends only explicitly chosen resource groups when creating a package (%s)",
  async (choice) => {
    vi.spyOn(factoryApi, "get").mockImplementation(async (path) => {
      if (path === assemblies) return { items: [] };
      if (path === assemblies + "/options")
        return {
          skills: [{ id: "reader", label: "资料读取" }],
          datasets: [],
          mcpTools: [],
          capabilities: [],
          connection: { status: "connected" },
        };
      return {
        id: "new-pack",
        revision: 1,
        description: "整理资料",
        config: emptyConfig(),
        messages: [],
        operations: [],
        candidates: [],
        runs: [],
      };
    });
    const post = vi
      .spyOn(factoryApi, "post")
      .mockResolvedValue({ id: "new-pack", revision: 1 });
    render(
      <AssemblyWorkspace
        active
        endpoint={"new-resource-" + choice}
        revision={0}
        connection="live"
        onChange={vi.fn()}
        onSettings={vi.fn()}
        onTask={vi.fn()}
        onNewTask={vi.fn()}
      />,
    );
    const toggle = await screen.findByRole("button", {
      name: /企业精选 Skill/,
    });
    if (choice !== "automatic") {
      fireEvent.click(toggle);
      const skill = screen.getByRole("checkbox", { name: /资料读取/ });
      fireEvent.click(skill);
      if (choice === "cleared") fireEvent.click(skill);
    }
    fireEvent.change(
      screen.getByRole("textbox", { name: "给装配助手的消息" }),
      { target: { value: "整理资料" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "一键装配" }));
    await waitFor(() =>
      expect(post.mock.calls.some(([path]) => path === assemblies)).toBe(true),
    );
    const body = post.mock.calls.find(([path]) => path === assemblies)![1] as {
      config?: Partial<AssemblyDraft["config"]>;
    };
    expect(body.config?.datasetIds).toBeUndefined();
    expect(body.config?.mcpTools).toBeUndefined();
    expect(body.config?.skills).toEqual(
      choice === "automatic"
        ? undefined
        : choice === "selected"
          ? ["reader"]
          : [],
    );
  },
);

it.each([true, false])(
  "keeps a legacy declaration read-only and migrates only an explicit choice on a compatible service (%s)",
  async (compatible) => {
    const draft: AssemblyDraft = {
      id: "image-upgrade",
      revision: 1,
      description: "生成图片",
      messages: [],
      operations: [],
      candidates: [],
      runs: [],
      baseRelease: { agentId: "ink-studio", version: "1.0.0" },
      config: {
        ...emptyConfig(),
        agentId: "ink-studio",
        displayName: "水墨插画",
        version: "1.0.1",
        nativeSkills: ["codex.imagegen"],
      },
    };
    vi.spyOn(factoryApi, "get").mockImplementation(async (path) => {
      if (path === assemblies) return { items: [structuredClone(draft)] };
      if (path === draftPath(draft.id)) return structuredClone(draft);
      if (path === assemblies + "/options")
        return {
          skills: [],
          mcpTools: [],
          capabilities: [],
          datasets: [],
          connection: { status: "connected" },
          ...(compatible && {
            runtimeNative: {
              runtime: "codex",
              available: false,
              reason: "当前节点离线",
            },
          }),
          nativeSkills: [
            {
              id: "codex.imagegen",
              label: "图像生成",
              description: "生成图片",
              available: false,
              reason: "节点离线",
            },
          ],
        };
      throw Error("Unexpected read: " + path);
    });
    const save = vi
      .spyOn(factoryApi, "post")
      .mockImplementation(async (path, body) => {
        if (path !== draftPath(draft.id) + "/save")
          throw Error("Unexpected write: " + path);
        draft.config = structuredClone(
          (body as { config: AssemblyDraft["config"] }).config,
        );
        draft.revision++;
        return structuredClone(draft);
      });
    render(
      <AssemblyWorkspace
        active
        endpoint={"https://upgrade-fixture.example/" + compatible}
        revision={0}
        connection="live"
        entry={{ kind: "assembly", draftId: draft.id }}
        onChange={vi.fn()}
        onSettings={vi.fn()}
        onTask={vi.fn()}
        onNewTask={vi.fn()}
      />,
    );
    const mode = await screen.findByRole("checkbox", {
      name: "使用运行时原生能力",
    });
    expect(mode).not.toBeChecked();
    expect(screen.getByText(/旧版声明.*图像生成/)).toBeVisible();
    expect(screen.queryByRole("checkbox", { name: /图像生成/ })).toBeNull();
    fireEvent.change(screen.getByLabelText("智能体名称"), {
      target: { value: "新版水墨插画" },
    });
    fireEvent.click(screen.getByRole("button", { name: "保存修改" }));
    expect(await screen.findByText("修改已保存。")).toBeVisible();
    expect(save).toHaveBeenLastCalledWith(
      draftPath(draft.id) + "/save",
      expect.objectContaining({
        config: expect.objectContaining({ nativeSkills: ["codex.imagegen"] }),
      }),
    );
    expect(draft.config).not.toHaveProperty("useRuntimeNative");
    if (!compatible) {
      expect(mode).toBeDisabled();
      expect(screen.getByText(/中台.*未提供.*开关/)).toBeVisible();
      return;
    }
    expect(mode).toBeEnabled();
    expect(screen.getByText(/当前节点离线/)).toBeVisible();
    fireEvent.click(mode);
    fireEvent.click(screen.getByRole("tab", { name: "智能体测试" }));
    fireEvent.click(screen.getByRole("tab", { name: "智能体组装" }));
    expect(mode).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "保存修改" }));
    expect(draft.config).not.toHaveProperty("nativeSkills");
    expect(save).toHaveBeenLastCalledWith(
      draftPath(draft.id) + "/save",
      expect.objectContaining({
        config: expect.objectContaining({ useRuntimeNative: true }),
      }),
    );
  },
);

it("shows real editable versions and keeps the editor usable after a conflict or disconnection", async () => {
  const config = {
    ...emptyConfig(),
    displayName: "采购核对",
    version: "2.3.1",
  };
  const draft: AssemblyDraft = {
    id: "quote-edit",
    revision: 37,
    description: "核对交付日",
    config,
    operations: [
      {
        id: "generated-previously",
        kind: "generate",
        state: "completed",
        message: "已封存候选源码、资源及用例。",
        createdAt: "2026-11-01T08:00:00Z",
      },
    ],
    messages: [],
    candidates: [],
    runs: [],
  };
  const unnamed = {
    ...draft,
    id: "unfinished",
    revision: 104,
    config: { ...emptyConfig(), version: "" },
  };
  const options: AssemblyOptions = {
    skills: [],
    mcpTools: [],
    capabilities: [],
    datasets: [{ id: "rules", name: "采购规则" }],
    connection: { status: "connected" },
  };
  vi.spyOn(factoryApi, "get").mockImplementation(async (path) => {
    if (path === assemblies) return { items: [draft, unnamed] };
    if (path === draftPath(draft.id)) return structuredClone(draft);
    if (path === assemblies + "/options") return options;
    throw Error("unexpected read " + path);
  });
  vi.spyOn(factoryApi, "post").mockRejectedValue(
    "草稿已有更新，请刷新后再保存。（HTTP 409）",
  );
  const props = {
    active: true,
    endpoint: "https://studio-regression.example",
    connection: "live" as const,
    revision: 0,
    onChange: vi.fn(),
    onSettings: vi.fn(),
    onTask: vi.fn(),
    onNewTask: vi.fn(),
  };
  const view = render(<AssemblyWorkspace {...props} />);
  const tabs = screen.getByRole("tablist", { name: "智能体装配导航" });
  expect(
    within(tabs)
      .getAllByRole("tab")
      .map((tab) => tab.textContent),
  ).toEqual(["智能体管理", "智能体组装", "智能体测试"]);
  const selector = screen.getByRole("combobox", { name: "智能体与版本" });
  expect(
    await within(selector).findByRole("option", {
      name: "采购核对 · v2.3.1 · 编辑中",
    }),
  ).toHaveValue(draft.id);
  expect(
    within(selector).getByRole("option", {
      name: "未命名智能体 · 版本号待填写 · 编辑中",
    }),
  ).toHaveValue(unnamed.id);
  expect(selector).not.toHaveTextContent(/草稿|修订|v37|v104/);
  fireEvent.change(selector, { target: { value: draft.id } });
  expect(await screen.findByText("核对交付日")).toBeVisible();
  expect(screen.getByRole("button", { name: "保存修改" })).toBeDisabled();
  const goal = screen.getByRole("textbox", { name: "智能体职责" });
  const history = screen.getByText("生成与助手记录");
  expect(history.closest("details")).not.toHaveAttribute("open");
  fireEvent.click(history);
  expect(
    screen.getByText("智能体已生成，代码、资源和测试用例已保存。"),
  ).toBeVisible();
  expect(screen.getByRole("heading", { name: "智能体基本信息" })).toBeVisible();
  const library = screen.getByRole("button", { name: /RAGFlow 知识库/ });
  expect(library).toHaveAttribute("aria-expanded", "false");
  fireEvent.click(library);
  const rules = screen.getByRole("checkbox", { name: /采购规则/ });
  fireEvent.click(rules);
  fireEvent.click(library);
  expect(library).toHaveTextContent("采购规则");
  expect(library).toHaveAttribute("aria-expanded", "false");
  expect(screen.getByRole("button", { name: "生成智能体" })).toBeEnabled();
  expect(screen.queryByRole("button", { name: "测试智能体" })).toBeNull();
  fireEvent.change(goal, { target: { value: "检查五月报价" } });
  fireEvent.click(within(tabs).getByRole("tab", { name: "智能体测试" }));
  expect(
    screen.getByRole("tabpanel", { name: "智能体测试" }),
  ).toHaveTextContent("尚未生成");
  expect(screen.queryByRole("heading", { name: "智能体基本信息" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "返回组装" }));
  expect(goal).toHaveValue("检查五月报价");
  fireEvent.click(screen.getByRole("button", { name: "保存修改" }));
  const error = await screen.findByRole("alert");
  expect(error).toHaveTextContent(
    "当前版本的编辑内容已更新，请重新读取后再保存。（HTTP 409）",
  );
  expect(error).not.toHaveTextContent("草稿");
  view.rerender(<AssemblyWorkspace {...props} connection="reconnecting" />);
  expect(screen.getByText(/中台连接已中断/)).toBeVisible();
  expect(screen.getByRole("button", { name: "生成智能体" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "保存修改" })).toBeDisabled();
  expect(goal).toHaveValue("检查五月报价");
  draft.config = {
    ...draft.config,
    description: "检查五月报价",
    datasetIds: ["rules"],
  };
  draft.revision++;
  view.rerender(<AssemblyWorkspace {...props} revision={1} />);
  expect(
    await screen.findByRole("button", { name: "合并我的改动" }),
  ).toBeVisible();
  expect(screen.getByText(/你可以合并本地修改/)).not.toHaveTextContent(
    /修订|草稿|v38/,
  );
  fireEvent.click(screen.getByRole("button", { name: "合并我的改动" }));
  expect(screen.getByRole("button", { name: "保存修改" })).toBeDisabled();
});
