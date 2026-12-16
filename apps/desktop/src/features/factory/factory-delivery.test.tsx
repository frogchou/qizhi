import { render } from "../../test/render";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FactoryTaskDetail } from "./FactoryTaskDetail";
import { factoryApi } from "./factory-client";
import type { TaskDetail, TaskNode } from "./factory-model";

const timestamp = "2026-11-16T02:00:00Z";
function node(
  key: string,
  output: Record<string, unknown>,
  plan = "plan-2",
): TaskNode {
  return {
    id: key + "-" + plan,
    plan_id: plan,
    node_key: key,
    display_title: key === "analysis" ? "两份 README 分析" : key,
    capability:
      key === "analysis" ? "quality.define_and_verify" : "text.generate",
    state: "succeeded",
    output: { output },
  };
}
function artifact(
  id: string,
  fileName: string,
  taskNodeId = "analysis-plan-2",
) {
  return {
    id,
    fileName,
    taskNodeId,
    mediaType: "application/json",
    revision: 1,
    sizeBytes: 1024,
    sha256: "a".repeat(64),
    createdAt: timestamp,
  };
}
function detail(): TaskDetail {
  return {
    task: {
      id: "readme-analysis",
      goal: "分析两份 README",
      state: "accepted",
      acceptance_mode: "human_review",
      created_at: timestamp,
      updated_at: timestamp,
      current_plan_version: 2,
      revision_number: 1,
    },
    planSummary: null,
    plans: [
      {
        id: "plan-2",
        version: 2,
        state: "compiled",
        created_at: timestamp,
        plan: {},
      },
      {
        id: "plan-1",
        version: 1,
        state: "compiled",
        created_at: timestamp,
        plan: {},
      },
    ],
    nodes: [],
    artifacts: [],
    acceptanceRounds: [],
    attempts: [],
    activities: [],
  };
}
function show(
  value: TaskDetail,
  tab: "delivery" | "quality" | "monitor" | "plan" = "delivery",
) {
  return render(
    <FactoryTaskDetail
      detail={value}
      tab={tab}
      onTab={() => undefined}
      onAgent={() => undefined}
      onChange={() => undefined}
      refreshTask={() => undefined}
      stale={false}
    />,
  );
}
function round(id: string, revision: number, number: number, answer: string) {
  return {
    id,
    revision_number: revision,
    round: number,
    decision: null,
    created_at: timestamp,
    decided_at: null,
    criteria: [],
    assessment: { deliveries: [{ node: "analysis", answer }] },
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("factory delivery", () => {
  it("omits knowledge base IDs from the task summary", () => {
    const value = detail();
    value.task.authorized_dataset_ids = ["dataset-one", "dataset-two"];
    show(value, "quality");
    expect(screen.getByText("更新时间")).toBeVisible();
    expect(screen.queryByText("授权知识库")).toBeNull();
    expect(screen.queryByText(/dataset-one|dataset-two/)).toBeNull();
  });
  it("shows only the accepted revision's warning", () => {
    const value = detail();
    value.task.execution_mode = "fully_autonomous";
    value.acceptanceRounds = [
      { ...round("old", 0, 1, ""), assessment: { warning: "旧提醒" } },
      { ...round("new", 1, 2, ""), assessment: { warning: "缺少独立回执" } },
    ];
    show(value);
    expect(screen.getByText("通过但有提醒")).toBeVisible();
    expect(screen.getByText("缺少独立回执")).toBeVisible();
    expect(screen.queryByText("旧提醒")).toBeNull();
  });
  it.each(["awaiting_user_input", "awaiting_review"])(
    "lets the platform handle %s for a fully autonomous order",
    (state) => {
      const value = detail();
      Object.assign(value.task, {
        state,
        execution_mode: "fully_autonomous",
        acceptance_mode: "platform_auto",
      });
      value.interactions = [
        { id: "q", title: "请补充资料", prompt: "填写偏好", state: "pending" },
      ];
      show(value, "quality");
      expect(screen.getByText("完全自主")).toBeVisible();
      expect(screen.getByRole("button", { name: "停止工单" })).toBeEnabled();
      expect(screen.queryByText("请补充资料")).toBeNull();
      expect(screen.queryByRole("button", { name: "确认验收" })).toBeNull();
      expect(screen.queryByText(/待人工验收|待补充输入/)).toBeNull();
    },
  );
  it("reports the reason an autonomous order ended", () => {
    const value = detail();
    Object.assign(value.task, {
      state: "failed",
      source_system: "scheduled",
      execution_mode: "fully_autonomous",
      autonomy_failure_message: "缺少必要资料",
    });
    show(value);
    expect(screen.getByText("缺少必要资料")).toBeVisible();
    expect(screen.getByText("定时任务")).toBeVisible();
  });
  it("never attributes platform acceptance to a person on an autonomous order", () => {
    const value = detail();
    value.task.execution_mode = "fully_autonomous";
    value.acceptanceRounds = [
      { ...round("r", 1, 1, "结论"), decision: "accept" },
    ];
    show(value);
    expect(screen.getByText(/由中台自动验收通过/)).toBeVisible();
    expect(screen.queryByText(/人工验收通过/)).toBeNull();
  });
  it.each([
    ["feishu", "group", true],
    ["feishu", "p2p", false],
    ["email", undefined, false],
  ] as const)(
    "fences %s %s acceptance and retries the same revision",
    async (source, chat, group) => {
      const value = detail();
      value.task.source_system = source;
      value.intakeChatType = chat;
      if (group) value.task.transaction_id = "group-only";
      value.task.state = "awaiting_review";
      value.task.revision_number = 0;
      const submit = vi
        .spyOn(factoryApi, "post")
        .mockRejectedValueOnce(new Error("连接中断"))
        .mockResolvedValueOnce({ state: "accepted" });
      render(
        <FactoryTaskDetail
          detail={value}
          tab="quality"
          onTab={vi.fn()}
          onAgent={vi.fn()}
          onTransaction={vi.fn()}
          onChange={vi.fn()}
          refreshTask={vi.fn()}
          stale={false}
        />,
      );
      if (group) {
        expect(screen.getByText("飞书群事务 · 本群共享")).toBeVisible();
        expect(screen.queryByRole("button", { name: "group-only" })).toBeNull();
      } else {
        expect(screen.queryByText(/本群共享/)).toBeNull();
      }
      const button = screen.getByRole("button", {
        name: group ? "验收并交付到本群" : "确认验收",
      });
      fireEvent.click(button);
      await waitFor(() => expect(button).toBeEnabled());
      fireEvent.click(button);
      await waitFor(() => expect(submit).toHaveBeenCalledTimes(2));
      expect(submit.mock.calls[0]).toEqual([
        "/v1/tasks/readme-analysis/review",
        { decision: "accept", revisionNumber: 0, releaseToGroup: group },
        { idempotencyKey: expect.any(String) },
      ]);
      expect(submit.mock.calls[1]).toEqual(submit.mock.calls[0]);
      await waitFor(() => expect(button).toBeDisabled());
    },
  );
  it.each([true, false])(
    "submits supplementary files in the correct order context (channel=%s)",
    async (channel) => {
      const value = detail();
      value.task.transaction_id = "t1";
      value.task.source_system = channel ? "feishu" : "qizhi_desktop";
      if (channel) value.intakeChatType = "group";
      value.task.state = "awaiting_review";
      value.currentReviewId = null;
      const dialog = HTMLDialogElement.prototype;
      const polyfill = typeof dialog.showModal !== "function";
      if (polyfill) {
        dialog.showModal = function () {
          this.open = true;
        };
        dialog.close = function () {
          this.open = false;
        };
      }
      const upload = vi.spyOn(factoryApi, "uploadFile").mockResolvedValue({
        id: "uploaded",
        displayName: "方案.md",
        originalFilename: "方案.md",
        sizeBytes: 4,
        sha256: "a".repeat(64),
        mediaType: "text/markdown",
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
      });
      const post = vi.spyOn(factoryApi, "post").mockResolvedValue({
        taskId: value.task.id,
        decision: "amend",
        revisionId: "revision",
        revisionNumber: 2,
      });
      const ui = show(value, "quality");
      try {
        fireEvent.click(screen.getByRole("button", { name: "补充需求" }));
        expect(!!screen.queryByText(/补充的附件会自动共享/)).toBe(!channel);
        const file = new File(["test"], "方案.md");
        fireEvent.change(screen.getByLabelText("选择本地附件"), {
          target: { files: [file] },
        });
        const submit = screen.getByRole("button", { name: "提交补充需求" });
        await waitFor(() => expect(submit).toBeEnabled());
        expect(upload).toHaveBeenCalledWith(
          file,
          channel ? value.task.id : undefined,
        );
        fireEvent.click(submit);
        await waitFor(() =>
          expect(post).toHaveBeenCalledWith(
            "/v1/tasks/readme-analysis/review",
            {
              decision: "amend",
              message: "",
              inputIds: ["uploaded"],
              ...(channel ? { revisionNumber: 1 } : {}),
            },
            { idempotencyKey: expect.any(String) },
          ),
        );
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      } finally {
        ui.unmount();
        if (polyfill) {
          Reflect.deleteProperty(dialog, "showModal");
          Reflect.deleteProperty(dialog, "close");
        }
      }
    },
  );
  it.each(["plan", "delivery"] as const)(
    "renders model tables, headings, emphasis and source links in the %s drawer",
    (tab) => {
      const value = detail();
      const answer = [
        "### 地点与历史",
        "",
        "| 项目 | 已核实内容与用法 |",
        "| --- | --- |",
        "| 现代街区 | **湾里庙步行街**，见[市文旅局原文](https://example.org/source)。 |",
        "| 历史庙宇 | 仅作为历史背景。 |",
      ].join("\n");
      value.nodes = [node("analysis", { answer })];
      show(value, tab);
      expect(screen.getByRole("heading", { name: "地点与历史" })).toBeVisible();
      const table = screen.getByRole("table");
      expect(within(table).getAllByRole("row")).toHaveLength(3);
      expect(within(table).getByText("湾里庙步行街").tagName).toBe("STRONG");
      expect(
        within(table).getByRole("link", { name: "市文旅局原文" }),
      ).toHaveAttribute("href", "https://example.org/source");
    },
  );
  it("separates a failed revision from its previously compiled plan and nodes", () => {
    const value = detail();
    value.task.state = "planning_failed";
    value.task.revision_number = 3;
    value.task.current_plan_version = 1;
    value.plans = value.plans.filter((plan) => plan.version === 1);
    value.revisions = [
      {
        id: "rev3",
        revisionNumber: 3,
        decision: "amend",
        message: "重做",
        inputIds: [],
        reviewId: null,
        planVersion: null,
        createdAt: timestamp,
      },
    ];
    show(value, "plan");
    expect(screen.getByText("第 3 次修订规划失败")).toBeVisible();
    expect(screen.getByText("第 3 次修订未生成新计划。")).toBeVisible();
    expect(
      screen.getByRole("heading", { name: "历史计划 v1 · 已编排" }),
    ).toBeVisible();
    expect(
      screen.getByRole("heading", { name: "计划 v1 的节点与依赖" }),
    ).toBeVisible();
  });
  it.each([0, undefined])(
    "keeps initial or unnumbered planning failure labels (%s)",
    (revision) => {
      const value = detail();
      value.task.state = "planning_failed";
      value.task.revision_number = revision;
      value.plans = [];
      show(value, "plan");
      expect(screen.getByText("规划失败")).toBeVisible();
      expect(screen.queryByText(/次修订规划失败/)).toBeNull();
      expect(screen.getByText("尚无已保存的编排计划")).toBeVisible();
    },
  );
  it("labels candidate work inside a dedicated test transaction without a production task shortcut", () => {
    const value = detail();
    value.workOrderKind = "transaction";
    value.isAssemblyTrial = true;
    value.task.transaction_id = "dedicated-trial-tx";
    show(value, "monitor");
    expect(screen.getByText("测试事务内装配试跑")).toBeVisible();
    expect(screen.getByText("dedicated-trial-tx")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "dedicated-trial-tx" }),
    ).toBeNull();
  });
  it("shows the work order scope and live node notes on the execution record", () => {
    const value = detail();
    value.workOrderKind = "assembly_trial";
    value.notes = [
      {
        id: "note-1",
        text: "两份规格已核对。",
        nodeKey: "compare",
        revision: 1,
        createdAt: timestamp,
      },
    ];
    show(value, "monitor");
    expect(screen.getByText("独立装配试跑")).toBeVisible();
    expect(screen.getByText("未绑定事务")).toBeVisible();
    fireEvent.click(screen.getByText("工单笔记（1）"));
    expect(screen.getByText("两份规格已核对。")).toBeVisible();
    expect(screen.getByText(/节点 compare · 第 1 次修订/)).toBeVisible();
  });
  it("continues the exact failed trial revision and reuses its request key after a lost reply", async () => {
    const value = detail();
    value.task.state = "planning_failed";
    const revisionId = "5e97108a-b18b-4c5d-a651-fb34913b5999";
    const first = show(value, "quality");
    expect(screen.queryByRole("button", { name: "继续本轮试跑" })).toBeNull();
    first.unmount();
    value.retryableTrialRevisionId = revisionId;
    const submit = vi
      .spyOn(factoryApi, "post")
      .mockRejectedValueOnce(new Error("网络连接中断"))
      .mockResolvedValueOnce({
        taskId: value.task.id,
        state: "planning",
        decision: "retry_trial_revision",
        revisionId,
      });
    show(value, "quality");
    const button = screen.getByRole("button", { name: "继续本轮试跑" });
    fireEvent.click(button);
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(2));
    expect(submit.mock.calls[0]).toEqual([
      "/v1/tasks/readme-analysis/review",
      { decision: "retry_trial_revision", revisionId },
      { idempotencyKey: expect.any(String) },
    ]);
    expect(submit.mock.calls[1]).toEqual(submit.mock.calls[0]);
    await waitFor(() => expect(button).toBeDisabled());
  });
  it.each(["met", "missing"])(
    "keeps an untriggered condition out of the supplement decision alongside a %s finding",
    (otherStatus) => {
      const value = detail();
      value.task.state = "awaiting_review";
      value.acceptanceRounds = [
        {
          ...round("round-1", 1, 1, ""),
          criteria: [
            { id: "C1", requirement: "打印时附带印章" },
            { id: "R1", requirement: "交付文字" },
          ],
          assessment: {
            items: [
              { id: "C1", status: "not_applicable", reason: "本样例仅需文字" },
              { id: "R1", status: otherStatus, reason: "已核对交付" },
            ],
          },
        },
      ];
      show(value, "quality");
      expect(screen.getByText("本次样例未触发")).toBeVisible();
      expect(Boolean(screen.queryByRole("button", { name: "继续补查" }))).toBe(
        otherStatus === "missing",
      );
    },
  );
  it("offers PNG preview and original download and reports human acceptance with outstanding automated findings", () => {
    const value = detail();
    value.artifacts = [
      { ...artifact("painting", "山水.png"), mediaType: "image/png" },
      artifact("description", "说明.json"),
    ];
    value.delivery = {
      revisionNumber: 1,
      answers: [],
      artifactIds: ["painting", "description"],
      supportingArtifactIds: [],
    };
    value.currentReviewId = null;
    value.acceptanceRounds = [
      {
        ...round("round-1", 1, 2, ""),
        decision: "accept",
        criteria: [
          { id: "R1", requirement: "图片格式" },
          { id: "R2", requirement: "有题款" },
        ],
        assessment: {
          items: [
            { id: "R1", status: "met", reason: "PNG 可读取" },
            { id: "R2", status: "missing", reason: "缺题款" },
          ],
        },
      },
    ];
    show(value);
    expect(screen.getByRole("button", { name: "预览 山水.png" })).toBeVisible();
    expect(screen.getByRole("button", { name: "下载 山水.png" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "预览 说明.json" })).toBeNull();
    const review = screen.getByRole("region", { name: "本轮验收" });
    expect(review).toHaveTextContent(/第 2 轮.*人工.*通过/);
    expect(review).toHaveTextContent("已满足 1 项");
    expect(review).toHaveTextContent("缺项 1 项");
  });

  it("shows both README analyses from legacy findings before process reports", () => {
    const value = detail();
    value.nodes = [
      node("analysis", {
        summary: "已完成质检并生成验收记录。",
        status: "completed",
        findings: [
          {
            id: "readme-cn",
            message:
              "## README.md\n\n中文说明覆盖安装流程。\n\n- 缺少部署前置条件。",
          },
          {
            id: "readme-en",
            message:
              "## README_EN.md\n\n英文说明缺少环境变量示例。\n\n1. 补充 API 地址。\n2. 对齐启动命令。",
          },
        ],
      }),
    ];
    value.artifacts = [
      artifact("criteria", "acceptance-criteria.json"),
      artifact("assessment", "quality-assessment.json"),
    ];
    const { container } = show(value);
    expect(screen.getByRole("heading", { name: "README.md" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "README_EN.md" })).toBeVisible();
    expect(screen.getByText("缺少部署前置条件。").closest("li")).not.toBeNull();
    expect(
      screen.queryByText("已完成质检并生成验收记录。"),
    ).not.toBeInTheDocument();
    const records = screen.getByText(/执行与质检记录/).closest("details");
    expect(records).not.toHaveAttribute("open");
    expect(
      within(records!).getByRole("button", {
        name: "下载 acceptance-criteria.json",
        hidden: true,
      }),
    ).toBeInTheDocument();
    expect(container.textContent!.indexOf("README.md")).toBeLessThan(
      container.textContent!.indexOf("acceptance-criteria.json"),
    );
  });

  it("keeps the complete node answer over a shortened assessment and copies the full content", async () => {
    const body =
      "## 完整分析\n\n" +
      "逐项分析与建议。".repeat(700) +
      "\n\n正文末尾的最终结论。";
    const value = detail();
    value.nodes = [
      node("analysis", { answer: body, text: "较短文字", summary: "过程摘要" }),
    ];
    value.acceptanceRounds = [round("latest", 1, 2, body.slice(0, 4200))];
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    const { container } = show(value);
    expect(container.textContent).toContain("正文末尾的最终结论。");
    expect(container.textContent).not.toContain("较短文字");
    expect(container.textContent).not.toContain("过程摘要");
    expect(screen.getAllByRole("heading", { name: "完整分析" })).toHaveLength(
      1,
    );
    fireEvent.click(screen.getByRole("button", { name: "复制完整成果" }));
    expect(await screen.findByText("已复制完整成果")).toBeVisible();
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining(body));
  });

  it("uses only current-plan nodes and current-revision assessment answers", () => {
    const value = detail();
    value.nodes = [
      node("analysis", { summary: "本次摘要" }),
      node("analysis", { answer: "旧计划正文" }, "plan-1"),
    ];
    value.acceptanceRounds = [
      round("old", 0, 20, "旧修订验收正文"),
      round("current", 1, 2, "本次完整分析"),
    ];
    show(value);
    expect(screen.getByText("本次完整分析")).toBeVisible();
    expect(screen.queryByText("旧计划正文")).not.toBeInTheDocument();
    expect(screen.queryByText("旧修订验收正文")).not.toBeInTheDocument();
    expect(screen.queryByText("本次摘要")).not.toBeInTheDocument();
  });

  it("does not revive the previous plan while a new revision is being planned", () => {
    const value = detail();
    value.task.state = "planning";
    value.task.current_plan_version = 1;
    value.revisions = [
      {
        id: "revision-1",
        revisionNumber: 1,
        decision: "amend",
        message: "补充分析",
        inputIds: [],
        reviewId: "old",
        planVersion: null,
        createdAt: timestamp,
      },
    ];
    value.nodes = [node("analysis", { answer: "上一版分析" }, "plan-1")];
    value.planSummary = { mode: "direct_answer", summary: "上一版直接答复" };
    show(value);
    expect(screen.queryByText("上一版分析")).not.toBeInTheDocument();
    expect(screen.queryByText("上一版直接答复")).not.toBeInTheDocument();
  });

  it("honors authoritative empty delivery without falling back to stale output", () => {
    const value = Object.assign(detail(), {
      delivery: {
        revisionNumber: 1,
        answers: [],
        artifactIds: [],
        supportingArtifactIds: [],
      },
    });
    value.nodes = [node("analysis", { answer: "不应回填的旧正文" })];
    value.artifacts = [artifact("old-file", "old.json")];
    value.acceptanceRounds = [round("latest", 1, 2, "不应回填的旧验收摘要")];
    show(value);
    expect(screen.queryByText("不应回填的旧正文")).not.toBeInTheDocument();
    expect(screen.queryByText("不应回填的旧验收摘要")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "下载 old.json" }),
    ).not.toBeInTheDocument();
    expect(screen.getByText("本次修订尚无可展示的成果")).toBeVisible();
  });

  it("keeps explicit PPT and JSON deliverables downloadable and process files collapsed", async () => {
    const value = Object.assign(detail(), {
      delivery: {
        revisionNumber: 1,
        answers: [
          {
            nodeKey: "analysis",
            title: "分析结果",
            body: "## 两份文件的结论\n\n正文可直接阅读。",
            format: "markdown" as const,
          },
        ],
        artifactIds: ["ppt", "json"],
        supportingArtifactIds: ["criteria"],
      },
    });
    value.artifacts = [
      artifact("criteria", "acceptance-criteria.json"),
      artifact("ppt", "汇报.pptx"),
      artifact("json", "requested-data.json"),
      artifact("old", "旧版.pptx"),
    ];
    const download = vi
      .spyOn(factoryApi, "download")
      .mockResolvedValue({ id: "saved-copy", fileName: "另存副本.json" });
    const open = vi
      .spyOn(factoryApi, "openDownload")
      .mockResolvedValue(undefined);
    show(value);
    expect(
      screen.getByRole("heading", { name: "两份文件的结论" }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "下载 汇报.pptx" }),
    ).toBeVisible();
    const json = screen.getByRole("button", {
      name: "下载 requested-data.json",
    });
    expect(json.closest("details")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "下载 旧版.pptx" }),
    ).not.toBeInTheDocument();
    fireEvent.click(json);
    expect(await screen.findByText("已保存 另存副本.json")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "打开文件" }));
    expect(open).toHaveBeenCalledWith("saved-copy", "open");
    fireEvent.click(screen.getByRole("button", { name: "打开文件夹" }));
    expect(open).toHaveBeenCalledWith("saved-copy", "reveal");
    open.mockRejectedValueOnce("文件已移动或删除。");
    fireEvent.click(screen.getByRole("button", { name: "打开文件" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "文件已移动或删除。",
    );
    download.mockResolvedValueOnce(null);
    fireEvent.click(json);
    expect(await screen.findByText("已取消保存")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "打开文件" }),
    ).not.toBeInTheDocument();
    download.mockResolvedValueOnce(true);
    fireEvent.click(json);
    expect(
      await screen.findByText("已开始下载 requested-data.json"),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "打开文件夹" }),
    ).not.toBeInTheDocument();
    expect(download).toHaveBeenCalledWith(
      "readme-analysis",
      "json",
      "requested-data.json",
    );
  });

  it("uses Markdown headings, paragraphs and safe links without injecting HTML", () => {
    const value = Object.assign(detail(), {
      delivery: {
        revisionNumber: 1,
        answers: [
          {
            nodeKey: "analysis",
            title: "分析结果",
            format: "markdown" as const,
            body: '## 文件结论\n\n第一段。\n\n第二段。\n\n[安全来源](https://example.com/readme)\n\n[危险链接](javascript:alert(1))\n\n<script>alert("xss")</script>\n\n<img src=x onerror=alert(1)>',
          },
        ],
        artifactIds: [],
        supportingArtifactIds: [],
      },
    });
    const { container } = show(value);
    expect(screen.getByRole("heading", { name: "文件结论" })).toBeVisible();
    expect(screen.getByText("第二段。").tagName).toBe("P");
    const link = screen.getByRole("link", { name: "安全来源" });
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noreferrer noopener");
    expect(
      container.querySelector('script, img, [onerror], a[href^="javascript:"]'),
    ).toBeNull();
    expect(
      screen.queryByRole("link", { name: "危险链接" }),
    ).not.toBeInTheDocument();
  });

  it("shows the final producer instead of consumed retrieval notes and verification findings", () => {
    const value = detail();
    value.nodes = [
      {
        ...node("retrieve", { text: "检索过程中的内部说明" }),
        capability: "knowledge.retrieve",
      },
      {
        ...node("writer", { answer: "交付给用户的最终分析" }),
        depends_on: ["retrieve"],
      },
      {
        ...node("analysis", {
          findings: [{ message: "复核结果仅作质检记录" }],
        }),
        depends_on: ["writer"],
      },
    ];
    show(value);
    expect(screen.getByText("交付给用户的最终分析")).toBeVisible();
    expect(screen.queryByText("检索过程中的内部说明")).not.toBeInTheDocument();
    expect(screen.queryByText("复核结果仅作质检记录")).not.toBeInTheDocument();
  });

  it("preserves parallel leaf answers", () => {
    const value = detail();
    value.nodes = [
      {
        ...node("retrieve", { text: "共同检索笔记" }),
        capability: "knowledge.retrieve",
      },
      {
        ...node("cn", { answer: "中文文件的最终结论" }),
        depends_on: ["retrieve"],
      },
      {
        ...node("en", { answer: "英文文件的最终结论" }),
        depends_on: ["retrieve"],
      },
    ];
    show(value);
    expect(screen.getByText("中文文件的最终结论")).toBeVisible();
    expect(screen.getByText("英文文件的最终结论")).toBeVisible();
    expect(screen.queryByText("共同检索笔记")).not.toBeInTheDocument();
  });

  it("keeps quality-only analysis when its upstream retrieval has text", () => {
    const value = detail();
    value.nodes = [
      {
        ...node("retrieve", { text: "读取资料的过程说明" }),
        capability: "knowledge.retrieve",
      },
      {
        ...node("analysis", {
          findings: [{ message: "两份 README 的实质分析" }],
        }),
        depends_on: ["retrieve"],
      },
    ];
    show(value);
    expect(screen.getByText("两份 README 的实质分析")).toBeVisible();
    expect(screen.queryByText("读取资料的过程说明")).not.toBeInTheDocument();
  });
  it("preserves text-format content literally", () => {
    const value = Object.assign(detail(), {
      delivery: {
        revisionNumber: 1,
        answers: [
          {
            nodeKey: "analysis",
            title: "正文",
            body: "# 原样文本\n\n**不转换**",
            format: "text" as const,
          },
        ],
        artifactIds: [],
        supportingArtifactIds: [],
      },
    });
    show(value);
    expect(screen.getByText(/# 原样文本/)).toHaveTextContent("**不转换**");
    expect(
      screen.queryByRole("heading", { name: "原样文本" }),
    ).not.toBeInTheDocument();
  });
});
