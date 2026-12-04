import { useState, type ComponentProps } from "react";
import { fireEvent, screen, within } from "@testing-library/react";
import { render } from "../../test/render";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { AssemblyTrials as Trials } from "./AssemblyTrials";
import { useTrialInputs } from "./trial-inputs";
import {
  draftPath,
  emptyConfig,
  type AssemblyDraft,
  type Candidate,
} from "./assembly-model";
import { factoryApi } from "./factory-client";

afterEach(() => vi.restoreAllMocks());
beforeAll(() => {
  // jsdom does not implement native modal presentation.
  const proto = HTMLDialogElement.prototype;
  if (typeof proto.showModal === "function") return;
  proto.showModal = function () {
    this.open = true;
  };
  proto.close = function () {
    this.open = false;
  };
  return () => {
    Reflect.deleteProperty(proto, "showModal");
    Reflect.deleteProperty(proto, "close");
  };
});

function AssemblyTrials(
  props: Omit<ComponentProps<typeof Trials>, "forms" | "optimization">,
) {
  const forms = useTrialInputs();
  return (
    <Trials
      {...props}
      forms={forms}
      optimization={{
        focused: null,
        submitting: false,
        submit: vi.fn(),
        open: vi.fn(),
      }}
    />
  );
}

it("keeps the selected build and sample when another build has the same release version", async () => {
  const config = { ...emptyConfig(), agentId: "quote", version: "2.3.0" };
  const first: Candidate = {
    id: "quote-build-a",
    agentId: "quote",
    version: "2.3.0",
    revision: 17,
    config,
    packageDigest: "digest-a",
    createdAt: "2026-11-24T08:00:00.030Z",
  };
  const second: Candidate = {
    ...first,
    id: "quote-build-b",
    revision: 18,
    packageDigest: "digest-b",
    trialConcerns: [
      {
        line: 23,
        reason: "复核极小金额",
        verification: "输入一笔一分钱的报价。",
      },
    ],
    createdAt: "2026-11-24T08:00:00.775Z",
  };
  const draft: AssemblyDraft = {
    id: "quote-draft",
    revision: 18,
    description: "核对报价",
    config,
    candidates: [first],
    runs: [],
    messages: [],
    operations: [],
  };
  const props = {
    draft,
    onEditDraft: vi.fn(),
    disabled: false,
    dirty: false,
    onChange: vi.fn(),
    onTask: vi.fn(),
    onNewTask: vi.fn(),
  };
  const send = vi
    .spyOn(factoryApi, "post")
    .mockResolvedValueOnce({ id: "run-1", taskId: "task-1" })
    .mockResolvedValueOnce({ id: "run-2", taskId: "task-2" });
  function Harness({ draft: current }: { draft: AssemblyDraft }) {
    const [selectedBuild, onBuildChange] = useState<string>();
    return (
      <AssemblyTrials
        {...props}
        draft={current}
        selectedBuild={selectedBuild}
        onBuildChange={onBuildChange}
        onManageVersion={vi.fn()}
      />
    );
  }
  const view = render(<Harness draft={draft} />);
  const selector = screen.getByRole("combobox", { name: "生成记录" });
  expect(within(selector).getByRole("option")).toHaveTextContent(
    /2026.+v2\.3\.0/,
  );
  fireEvent.change(screen.getByRole("textbox", { name: "样例需求" }), {
    target: { value: "检查第一份报价" },
  });
  view.rerender(<Harness draft={{ ...draft, candidates: [first, second] }} />);
  expect(selector).toHaveValue(first.id);
  expect(screen.queryByText(/建议在本版测试中核对/)).toBeNull();
  expect(within(selector).getAllByRole("option")).toHaveLength(2);
  expect(
    within(selector).getByRole("option", { name: /quote-build-b/ }),
  ).toHaveTextContent("v2.3.0");
  expect(selector).not.toHaveTextContent(/修订|v17|v18/);
  expect(screen.getByRole("textbox", { name: "样例需求" })).toHaveValue(
    "检查第一份报价",
  );
  fireEvent.click(screen.getByRole("button", { name: "测试智能体" }));
  expect(await screen.findByText("已提交测试工单 task-1")).toBeVisible();
  expect(send).toHaveBeenLastCalledWith(
    "/v1/factory/assemblies/quote-draft/runs",
    {
      candidateId: first.id,
      goal: "检查第一份报价",
      inputIds: [],
      requestId: expect.any(String),
    },
  );
  fireEvent.change(selector, { target: { value: second.id } });
  fireEvent.click(screen.getByText("建议在本版测试中核对（1）"));
  expect(screen.getByText("输入一笔一分钱的报价。")).toBeVisible();
  expect(screen.getByText("业务源码第 23 行")).toBeVisible();
  fireEvent.change(screen.getByRole("textbox", { name: "样例需求" }), {
    target: { value: "检查第二份报价" },
  });
  fireEvent.click(screen.getByRole("button", { name: "测试智能体" }));
  expect(await screen.findByText("已提交测试工单 task-2")).toBeVisible();
  expect(send).toHaveBeenLastCalledWith(
    "/v1/factory/assemblies/quote-draft/runs",
    {
      candidateId: second.id,
      goal: "检查第二份报价",
      inputIds: [],
      requestId: expect.any(String),
    },
  );
});

const painting = {
  ...emptyConfig(),
  agentId: "ink-landscape",
  version: "1.0.0",
  criteria: ["画面能体现诗意"],
};
const candidate: Candidate = {
  id: "ink-build",
  revision: 2,
  config: painting,
  agentId: painting.agentId,
  version: painting.version,
  packageDigest: "bound-digest",
  createdAt: "2026-11-26T01:00:00Z",
};
const reviewed = {
  id: "ink-run",
  candidateId: candidate.id,
  taskId: "ink-task",
  packageDigest: candidate.packageDigest,
  accepted: false,
  state: "accepted",
  candidateCompleted: true,
  assertions: [{ name: "留白比例", required: true, passed: true }],
  criteria: [{ id: "R1", priority: "required", requirement: "画面能体现诗意" }],
  findings: [
    {
      id: "R1",
      status: "uncertain",
      reason: "需要查看交付的图片",
      evidenceIds: ["E12"],
    },
  ],
  reviewDecision: "accept",
  reviewRound: 1,
  reviewId: "round-one",
  businessReview: { status: "human_confirmed", criteriaIds: ["R1"] },
  createdAt: "2026-11-26T02:00:00Z",
};
const paintingDraft: AssemblyDraft = {
  id: "ink-draft",
  revision: 2,
  description: "按诗意画水墨画",
  config: painting,
  candidates: [candidate],
  runs: [reviewed],
  messages: [],
  operations: [],
};
const trialProps = () => ({
  draft: paintingDraft,
  disabled: false,
  dirty: false,
  onBuildChange: vi.fn(),
  onEditDraft: vi.fn(),
  onManageVersion: vi.fn(),
  onChange: vi.fn(),
  onTask: vi.fn(),
  onNewTask: vi.fn(),
});

it("shows trusted script and delivery diagnostics without echoing the sample in acceptance notices", () => {
  const raw = "请核对文档，密码：sample-only-value";
  const run = {
    ...reviewed,
    acceptanceModel: "package_expectations" as const,
    businessReview: { status: "missing", criteriaIds: ["R1"] },
    criteria: [{ id: "R1", requirement: raw, priority: "required" }],
    findings: [{ id: "R1", status: "missing", reason: raw }],
    deliveryGaps: [{ criterionId: "R1", summary: "缺少文档核对结果。" }],
    packageScriptIssues: [
      { path: "scripts/check.py", code: "invalid_arguments" as const },
    ],
  };
  const config = { ...painting, bundledScriptPaths: ["scripts/check.py"] };
  render(
    <AssemblyTrials
      {...trialProps()}
      draft={{
        ...paintingDraft,
        candidates: [{ ...candidate, config }],
        runs: [run],
      }}
    />,
  );
  expect(screen.getByText("缺少文档核对结果。")).toBeVisible();
  expect(screen.getByText(/调用参数未通过检查/)).toBeVisible();
  expect(screen.getByText("此包声明了 1 个内置脚本。")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "认可测试结果" }));
  expect(screen.getByRole("region", { name: "桌面提示" })).toHaveTextContent(
    "缺少必需的交付内容（1 项）",
  );
  expect(document.body).not.toHaveTextContent("sample-only-value");
  expect(screen.queryByLabelText("试跑范围")).toBeNull();
});

it("shows the selected generation's frozen business criteria and fixed checks separately from measured failures", async () => {
  const get = vi.spyOn(factoryApi, "get").mockResolvedValue({
    files: [
      {
        path: "tests/cases.json",
        content: JSON.stringify([
          {
            name: "交付可打开的画作",
            required: true,
            inputJson: "{}",
            files: [],
            replies: [],
            expect: [
              {
                path: "/artifacts/0",
                operator: "artifact",
                valueJson: '{"mediaType":"image/png"}',
              },
            ],
          },
        ]),
      },
    ],
  });
  const props = trialProps();
  const failed = {
    ...reviewed,
    assertions: [
      {
        name: "接口与交付清单",
        category: "platform" as const,
        required: true,
        passed: true,
      },
      {
        name: "交付可打开的画作",
        category: "expectation" as const,
        expectations: ["能按诗意画画"],
        required: true,
        passed: false,
        message: "文件格式不符",
        diagnostic: "实际格式为 JPEG",
      },
    ],
    criteria: [
      {
        id: "R1",
        priority: "required",
        requirement: "写明落款",
        basis: "样例要求作者署名",
      },
      {
        id: "C1",
        source: "candidate",
        priority: "required",
        requirement: "保留作品印章",
        basis: "保留作品印章",
      },
    ],
    findings: [
      { id: "C1", status: "not_applicable", reason: "此样例未要求印章" },
    ],
  };
  render(
    <AssemblyTrials
      {...props}
      draft={{
        ...paintingDraft,
        config: { ...painting, criteria: ["修改后需要彩色画"] },
        candidates: [
          { ...candidate, config: { ...painting, criteria: ["按诗意作画"] } },
        ],
        runs: [failed],
      }}
    />,
  );
  expect(get).not.toHaveBeenCalled();
  const summary = screen.getByText("此版本的用户期望与固定用例");
  fireEvent.click(summary);
  const scope = within(summary.closest("details")!);
  expect(scope.getByText("按诗意作画")).toBeVisible();
  expect(scope.queryByText("修改后需要彩色画")).toBeNull();
  const fixed = await scope.findByText("交付可打开的画作");
  fireEvent.click(fixed);
  expect(scope.getByText('{"mediaType":"image/png"}')).toBeVisible();
  expect(get).toHaveBeenCalledWith(
    draftPath(paintingDraft.id) + "/candidates/ink-build/source",
    expect.any(AbortSignal),
  );
  expect(screen.queryByText(/样例要求作者署名/)).toBeNull();
  const pinned = screen.getByText("验收项 2").closest("li")!;
  expect(pinned).toHaveTextContent("历史版本要求");
  expect(pinned).toHaveTextContent("本次样例未触发");
  expect(pinned).not.toHaveTextContent("已满足");
  expect(pinned).not.toHaveTextContent("保留作品印章");
  fireEvent.click(screen.getByText("版本固定用例（离线检查）"));
  fireEvent.click(screen.getByText("查看失败详情"));
  expect(screen.getByText("实际格式为 JPEG")).toBeVisible();
  expect(screen.getByText("接口与交付清单").closest("li")).toHaveTextContent(
    "中台包规范",
  );
  expect(
    screen.getByText("用户期望 · 能按诗意画画").closest("li"),
  ).toHaveTextContent("用户当前期望");
  expect(scope.queryByRole("button")).toBeNull();
});

it("shows the sealed native requirement and reads the selected trial's archived files on demand", async () => {
  const props = trialProps();
  const config = { ...painting, nativeSkills: ["codex.imagegen"] };
  const get = vi.spyOn(factoryApi, "get").mockResolvedValue({
    task: { id: "ink-task", state: "accepted", revision_number: 0 },
    acceptanceRounds: [],
    artifacts: [
      {
        id: "art-ink",
        fileName: "山水.png",
        mediaType: "image/png",
        sizeBytes: 1042700,
        revision: 1,
        sha256: "a".repeat(64),
        createdAt: reviewed.createdAt,
      },
    ],
    delivery: {
      revisionNumber: 0,
      answers: [],
      artifactIds: ["art-ink"],
      supportingArtifactIds: [],
    },
  });
  render(
    <AssemblyTrials
      {...props}
      draft={{ ...paintingDraft, candidates: [{ ...candidate, config }] }}
    />,
  );
  fireEvent.click(screen.getByText("工作流程与授权范围"));
  expect(screen.getByText("运行时原生能力")).toBeVisible();
  expect(screen.getByText(/旧版声明.*codex\.imagegen/)).toBeVisible();
  expect(get).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "查看测试产物" }));
  expect(
    await screen.findByRole("button", { name: "预览 山水.png" }),
  ).toBeVisible();
  expect(screen.getByRole("button", { name: "下载 山水.png" })).toBeVisible();
  expect(get).toHaveBeenCalledWith(
    "/v1/tasks/ink-task",
    expect.any(AbortSignal),
  );
});

it.each([true, false])(
  "uses the sealed runtime mode (%s) for text samples, even if a transitional record carries an old image declaration",
  (enabled) => {
    const config = {
      ...painting,
      useRuntimeNative: enabled,
      nativeSkills: ["codex.imagegen"],
    };
    const props = trialProps();
    render(
      <AssemblyTrials
        {...props}
        draft={{
          ...paintingDraft,
          config: { ...painting, useRuntimeNative: !enabled },
          candidates: [{ ...candidate, config }],
          runs: [{ ...reviewed, hasRequiredNativeImage: true }],
        }}
      />,
    );
    fireEvent.click(screen.getByText("工作流程与授权范围"));
    expect(screen.getByText("运行时原生能力")).toBeVisible();
    expect(screen.getByText(enabled ? /已开启.*按需/ : "已关闭")).toBeVisible();
    expect(screen.queryByText(/原生图片核验|codex\.imagegen/)).toBeNull();
    expect(screen.getByText(/已由人工验收通过/)).toBeVisible();
  },
);

it("records the operator's recognition after formal image review, then publishes the exact tested build", async () => {
  const props = trialProps();
  const post = vi
    .spyOn(factoryApi, "post")
    .mockResolvedValueOnce({ accepted: true, state: "accepted" })
    .mockResolvedValueOnce({
      agentId: painting.agentId,
      version: painting.version,
      state: "pending_review",
      candidateId: candidate.id,
    });
  render(<AssemblyTrials {...props} />);
  expect(screen.getByText(/第 1 轮.*人工.*通过/)).toBeVisible();
  fireEvent.change(screen.getByLabelText("验收意见（可选）"), {
    target: { value: " 通过 " },
  });
  fireEvent.click(screen.getByRole("button", { name: "认可测试结果" }));
  expect(await screen.findByText("用户已认可")).toBeVisible();
  expect(post).toHaveBeenNthCalledWith(
    1,
    "/v1/factory/assemblies/ink-draft/runs/ink-run/accept",
    {
      feedback: "通过",
      candidateId: "ink-build",
      packageDigest: "bound-digest",
      reviewId: "round-one",
    },
  );
  fireEvent.click(screen.getByRole("button", { name: "提交发布审核" }));
  expect(await screen.findByText(/已提交.*等待管理员审核/)).toBeVisible();
  expect(post).toHaveBeenNthCalledWith(
    2,
    "/v1/factory/assemblies/ink-draft/publish",
    {
      candidateId: "ink-build",
      runId: "ink-run",
      requestId: expect.any(String),
    },
  );
});

it("routes unconfirmed findings to the task review and keeps the chosen run and opinion during a refresh", () => {
  const props = trialProps();
  const pending = {
    ...reviewed,
    state: "awaiting_review",
    reviewDecision: null,
    businessReview: { status: "needs_review", criteriaIds: ["R1"] },
  };
  const draft = { ...paintingDraft, runs: [pending] };
  const post = vi.spyOn(factoryApi, "post");
  const view = render(<AssemblyTrials {...props} draft={draft} />);
  fireEvent.change(screen.getByLabelText("验收意见（可选）"), {
    target: { value: "通过" },
  });
  fireEvent.click(screen.getByRole("button", { name: "认可测试结果" }));
  expect(post).not.toHaveBeenCalled();
  expect(screen.getByRole("region", { name: "桌面提示" })).toHaveTextContent(
    "必需项待人工核实",
  );
  fireEvent.click(screen.getByRole("button", { name: "去工单人工复核" }));
  expect(props.onTask).toHaveBeenCalledWith(
    "ink-task",
    expect.any(String),
    "quality",
  );
  fireEvent.click(screen.getByRole("button", { name: "刷新测试记录" }));
  expect(props.onChange).toHaveBeenCalled();
  const newer = {
    ...reviewed,
    id: "other-run",
    taskId: "other-task",
    createdAt: "2026-11-26T03:00:00Z",
  };
  view.rerender(
    <AssemblyTrials {...props} draft={{ ...draft, runs: [newer, reviewed] }} />,
  );
  expect(screen.getByRole("combobox", { name: "选择测试记录" })).toHaveValue(
    "ink-run",
  );
  expect(screen.getByLabelText("验收意见（可选）")).toHaveValue("通过");
});

it("names failed fixed checks and provides a repair path without submitting a recognition or release", () => {
  const props = trialProps();
  const failed = {
    ...reviewed,
    state: "failed",
    candidateCompleted: false,
    assertions: [
      {
        name: "留白比例",
        required: true,
        passed: false,
        message: "/blankRegions 不符",
      },
    ],
  };
  const post = vi.spyOn(factoryApi, "post");
  render(
    <AssemblyTrials {...props} draft={{ ...paintingDraft, runs: [failed] }} />,
  );
  fireEvent.change(screen.getByLabelText("验收意见（可选）"), {
    target: { value: "通过" },
  });
  fireEvent.click(screen.getByRole("button", { name: "认可测试结果" }));
  expect(screen.getAllByText(/留白比例.*重新生成/).length).toBeGreaterThan(0);
  fireEvent.click(screen.getByRole("button", { name: "提交发布审核" }));
  expect(post).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "返回智能体组装" }));
  expect(props.onEditDraft).toHaveBeenCalled();
});

it("guides publication of a recognized run through unsaved edits, a stale build, and a bound release", () => {
  const props = trialProps();
  const recognized = { ...reviewed, accepted: true };
  const draft = { ...paintingDraft, runs: [recognized] };
  const post = vi.spyOn(factoryApi, "post");
  const view = render(
    <AssemblyTrials
      {...props}
      draft={draft}
      selectedBuild={candidate.id}
      dirty
    />,
  );
  const publish = () =>
    fireEvent.click(screen.getByRole("button", { name: "提交发布审核" }));
  publish();
  expect(screen.getByRole("region", { name: "桌面提示" })).toHaveTextContent(
    "未保存的修改",
  );
  fireEvent.click(screen.getByRole("button", { name: "返回智能体组装" }));
  expect(props.onEditDraft).toHaveBeenCalledOnce();
  const current = { ...candidate, id: "new-build", revision: 3 };
  const changed = { ...draft, revision: 3, candidates: [candidate, current] };
  view.rerender(
    <AssemblyTrials {...props} draft={changed} selectedBuild={candidate.id} />,
  );
  publish();
  fireEvent.click(
    screen.getByRole("button", { name: "切换到当前草稿的生成记录" }),
  );
  expect(props.onBuildChange).toHaveBeenCalledWith("new-build");
  const bound = {
    ...current,
    releaseStatus: "pending_review",
    publishedRunId: "different-run",
  };
  view.rerender(
    <AssemblyTrials
      {...props}
      draft={{ ...changed, candidates: [candidate, bound] }}
      selectedBuild={candidate.id}
    />,
  );
  publish();
  expect(screen.getByRole("region", { name: "桌面提示" })).toHaveTextContent(
    "已使用另一份测试结果",
  );
  fireEvent.click(screen.getByRole("button", { name: "查看发布版本" }));
  expect(props.onManageVersion).toHaveBeenCalledWith("ink-landscape", "1.0.0");
  expect(post).not.toHaveBeenCalled();
});

it.each([null, "baseline-from-another-draft"])(
  "does not select history when the workspace has no testable local candidate (%s)",
  (workspaceCandidateId) => {
    const props = trialProps();
    const draft = { ...paintingDraft, workspaceCandidateId };
    const view = render(<AssemblyTrials {...props} draft={draft} />);
    expect(screen.getByRole("combobox", { name: "生成记录" })).toHaveValue("");
    expect(screen.queryByRole("button", { name: "测试智能体" })).toBeNull();
    view.rerender(
      <AssemblyTrials {...props} draft={draft} selectedBuild={candidate.id} />,
    );
    expect(screen.getByText(/正在查看历史生成记录/)).toBeVisible();
    expect(screen.getByRole("combobox", { name: "生成记录" })).toHaveValue(
      candidate.id,
    );
  },
);

it("does not replace a missing generation with a different program or endorse a mismatched package", () => {
  const props = trialProps(),
    post = vi.spyOn(factoryApi, "post");
  const view = render(
    <AssemblyTrials {...props} selectedBuild="unknown-build" />,
  );
  expect(screen.getByText(/找不到所选生成记录/)).toBeVisible();
  expect(screen.queryByRole("button", { name: "认可测试结果" })).toBeNull();
  fireEvent.change(screen.getByRole("combobox", { name: "生成记录" }), {
    target: { value: candidate.id },
  });
  expect(props.onBuildChange).toHaveBeenCalledWith(candidate.id);
  const draft = {
    ...paintingDraft,
    runs: [{ ...reviewed, packageDigest: "different-digest" }],
  };
  view.rerender(
    <AssemblyTrials {...props} draft={draft} selectedBuild={candidate.id} />,
  );
  fireEvent.click(screen.getByRole("button", { name: "认可测试结果" }));
  expect(screen.getByRole("region", { name: "桌面提示" })).toHaveTextContent(
    "程序包不匹配",
  );
  expect(post).not.toHaveBeenCalled();
});

it("refreshes a conflicting decision and preserves the opinion for a retry on the new review round", async () => {
  const props = trialProps();
  const post = vi
    .spyOn(factoryApi, "post")
    .mockRejectedValueOnce(new Error("验收轮次已变化，请刷新测试记录后重试。"))
    .mockResolvedValueOnce({
      accepted: true,
      state: "accepted",
      feedback: "已看图",
    });
  const view = render(<AssemblyTrials {...props} />);
  fireEvent.change(screen.getByLabelText("验收意见（可选）"), {
    target: { value: "已看图" },
  });
  fireEvent.click(screen.getByRole("button", { name: "认可测试结果" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("验收轮次已变化");
  expect(props.onChange).toHaveBeenCalledOnce();
  view.rerender(
    <AssemblyTrials
      {...props}
      draft={{
        ...paintingDraft,
        runs: [{ ...reviewed, reviewId: "round-two", reviewRound: 2 }],
      }}
    />,
  );
  expect(screen.getByLabelText("验收意见（可选）")).toHaveValue("已看图");
  fireEvent.click(screen.getByRole("button", { name: "认可测试结果" }));
  expect(await screen.findByText("用户已认可")).toBeVisible();
  expect(post).toHaveBeenLastCalledWith(
    expect.stringContaining("ink-run/accept"),
    expect.objectContaining({ reviewId: "round-two", feedback: "已看图" }),
  );
});

it("keeps passing offline checks separate from a waiting live job and shows only recorded script calls", async () => {
  const sha256 = "8".repeat(64);
  const run = {
    ...reviewed,
    state: "awaiting_user_input",
    assertions: [
      {
        name: "汇总交付",
        required: true,
        passed: true,
        origin: { kind: "inherited" as const, version: "1.0.0" },
      },
    ],
    packageScriptExecutions: [
      { path: "scripts/count.py", sha256, exitCode: 3 },
    ],
  };
  render(
    <AssemblyTrials
      {...trialProps()}
      draft={{ ...paintingDraft, runs: [run] }}
    />,
  );
  const live = within(
    screen.getByRole("region", { name: "本次样例工单（真实运行）" }),
  );
  expect(live.getByText("待补充输入")).toBeVisible();
  expect(live.getByText("scripts/count.py")).toBeVisible();
  expect(live.getByText("退出码 3")).toBeVisible();
  expect(live.queryByText("汇总交付")).toBeNull();
  const offline = screen.getByText("版本固定用例（离线检查）");
  fireEvent.click(offline);
  const check = within(offline.closest("details")!)
    .getByText("汇总交付")
    .closest("li");
  expect(check).toHaveTextContent("通过");
  expect(check).toHaveTextContent("继承自版本 v1.0.0");
});

it("links the sealed script manifest directly to its source and reports missing live evidence", async () => {
  const sha256 = "a".repeat(64);
  vi.spyOn(factoryApi, "get").mockResolvedValue({
    files: [
      {
        path: "build.json",
        content: JSON.stringify({
          scripts: [{ path: "scripts/count.py", sha256 }],
        }),
      },
      { path: "scripts/count.py", content: "print(42)" },
    ],
  });
  render(<AssemblyTrials {...trialProps()} />);
  expect(screen.getByText("本次工单暂无脚本调用回执。")).toBeVisible();
  fireEvent.click(screen.getByText("包内脚本与源码"));
  fireEvent.click(await screen.findByRole("button", { name: "查看脚本源码" }));
  expect(await screen.findByText("print(42)")).toBeVisible();
  expect(screen.getByLabelText("文件")).toHaveValue("scripts/count.py");
});

it("sends only an explicitly named new case and selected baseline names on optimization", async () => {
  const submit = vi.fn();
  vi.spyOn(factoryApi, "get").mockResolvedValue({
    files: [
      {
        path: "tests/cases.json",
        content: JSON.stringify([
          { name: "保留用例", required: true, expect: [] },
          { name: "上版额外查询", required: true, expect: [] },
        ]),
      },
    ],
  });
  function Harness() {
    const forms = useTrialInputs();
    return (
      <Trials
        {...trialProps()}
        forms={forms}
        optimization={{
          focused: null,
          submitting: false,
          open: vi.fn(),
          submit,
        }}
        draft={{ ...paintingDraft, supportsFixedCaseSelection: true }}
      />
    );
  }
  render(<Harness />);
  fireEvent.click(screen.getByText("优化时的固定用例设置"));
  fireEvent.click(
    await screen.findByRole("checkbox", { name: /上版额外查询/ }),
  );
  const promote = screen.getByLabelText("把本次场景保留为新版固定用例");
  expect(promote).not.toBeChecked();
  fireEvent.click(promote);
  expect(screen.getByLabelText("用例名称")).toHaveValue("");
  fireEvent.change(screen.getByLabelText("用例名称"), {
    target: { value: "画面有季节意象" },
  });
  fireEvent.click(screen.getByRole("button", { name: "根据反馈优化" }));
  expect(submit).toHaveBeenCalledWith(
    expect.objectContaining({ runId: reviewed.id }),
    2,
    "",
    "round-one",
    {
      fixedCaseSelection: {
        candidateId: candidate.id,
        packageDigest: candidate.packageDigest,
        keepNames: ["保留用例"],
      },
      promoteFixedCase: {
        name: "画面有季节意象",
        expectation: "画面能体现诗意",
      },
    },
  );
});
