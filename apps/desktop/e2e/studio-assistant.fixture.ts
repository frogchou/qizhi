import type { Page } from "@playwright/test";
import type {
  StudioAgentDetail,
  StudioOperation,
  StudioVersion,
} from "../src/features/factory/studio-client";

type Command = {
  operation: StudioOperation;
  id?: string;
  body?: Record<string, unknown>;
  basePackageDigest?: string;
};
type Result = {
  operationId: string;
  kind: "message" | "generate";
  state: "completed";
  progress?: { createdAt: string; message: string; state: string }[];
  packageDigest?: string;
};
type TestWindow = Window & {
  independentStudioRequest: (command: Command) => Promise<unknown>;
  __TAURI_INTERNALS__: {
    invoke: (name: string, args?: { input?: Command }) => Promise<unknown>;
  };
};

function project(
  agentId: string,
  displayName: string,
  description: string,
  versions: StudioVersion[] = [],
): StudioAgentDetail {
  return {
    agentId,
    displayName,
    description,
    version: "1.0.0",
    revision: 1,
    config: {},
    versions,
    messages: [],
    draft: {
      state: "empty",
      config: null,
      question: null,
      pendingRequirement: null,
      canGenerate: false,
      basePackageDigest: null,
    },
  };
}

export async function installIndependentStudio(
  page: Page,
  withConflict = false,
) {
  const quote = project(
    "quote-desk",
    "报价核对助手",
    "按币种核对每周收到的报价单。",
  );
  const waiting = project(
    "weekly-brief",
    "周报整理助手",
    "将工作记录整理为周报。",
    [
      {
        version: "1.0.0",
        packageDigest: "2".repeat(64),
        state: "pushed",
        releaseStatus: "pending_review",
      },
    ],
  );
  const online = project(
    "contract-review",
    "合同审阅助手",
    "提取合同条款和风险。",
    [
      {
        version: "1.0.0",
        packageDigest: "3".repeat(64),
        state: "pushed",
        releaseStatus: "ready",
      },
    ],
  );
  if (withConflict)
    waiting.versions.unshift({
      version: "1.0.0",
      packageDigest: "7".repeat(64),
      state: "candidate",
    });
  const projects = new Map(
    [quote, waiting, online].map((item) => [item.agentId, item]),
  );
  quote.resourceOverrides = {};
  const resources = {
    options: {
      skills: [
        {
          id: "work-note@2",
          label: "工单笔记",
          description: "按主题整理报价的核对记录",
          version: "2",
          availability: { test: true, production: true },
        },
      ],
      mcpTools: [
        {
          id: "rates@3",
          label: "汇率查询",
          description: "读取指定日期的折算汇率",
          version: "3",
          availability: { test: false, production: true },
        },
      ],
      capabilities: [],
      datasets: [
        {
          id: "kb-quotes",
          name: "报价资料库",
          description: "供应商报价归档",
          availability: { test: false, production: true },
        },
      ],
      runtimeNative: { runtime: "codex", available: true },
      resourceCatalogStatus: {
        test: { state: "available" },
        production: { state: "available" },
      },
    },
  };
  const materials = new Map<string, { path: string; content: string }[]>();
  const operations = new Map<string, Result>();
  const calls: Command[] = [];
  let reads = 0,
    accepted = false;
  const stamp = "2026-12-03T06:43:00Z";
  const question = "遇到两份同币种的有效报价，应按什么规则选择？";
  const answer = "草稿已整理好。将按币种比较报价，并列出最近生效日与差额。";

  await page.exposeFunction("independentStudioRequest", (command: Command) => {
    const { operation, id = "", body = {} } = command;
    const file = {
      path: "src/business.ts",
      index: 0,
      bytes: 20,
      text: true,
      sha256: "a".repeat(64),
    };
    if (operation === "candidateFiles")
      return { packageDigest: command.basePackageDigest, files: [file] };
    if (operation === "candidateFile")
      return {
        ...file,
        packageDigest: command.basePackageDigest,
        content: "export const total = 2;",
        pages: 1,
        page: 0,
      };
    if (operation === "trial") return { trialId: "qa-trial", state: "running" };
    if (operation === "trialDetail") {
      const state = accepted
        ? "accepted"
        : ++reads > 1
          ? "awaiting_review"
          : "running";
      return {
        trialId: id,
        state,
        readyForPromotion: accepted,
        run: {
          id,
          state,
          packageDigest: "2".repeat(64),
          reviewId: "round-1",
          reviewRound: 1,
          acceptanceModel: "package_expectations",
          candidateCompleted: true,
          assertions: [
            {
              name: "清单完整性",
              category: "platform",
              required: true,
              passed: true,
            },
            {
              name: "检查结果格式",
              category: "expectation",
              origin: { kind: "inherited", version: "0.9.0" },
              expectations: ["交付字数统计"],
              required: true,
              passed: true,
            },
          ],
          criteria: [{ id: "result", requirement: "交付字数统计" }],
          findings: [
            { id: "result", status: "uncertain", reason: "请人工核对统计结果" },
          ],
          businessReview: { status: "needs_review", criteriaIds: ["result"] },
        },
      };
    }
    if (operation === "task")
      return {
        task: {
          id: "qa-task",
          goal: "统计字数",
          state: accepted
            ? "accepted"
            : reads > 1
              ? "awaiting_review"
              : "running",
        },
        currentReviewId: "round-1",
        workflow: [{ key: "run", label: "执行候选版本", state: "succeeded" }],
        activities: [
          {
            id: 1,
            occurredAt: stamp,
            state: "running",
            message: "已向节点分配试跑",
          },
        ],
        delivery: {
          answers: [
            { nodeKey: "candidate", title: "试跑交付", body: "字符数 2" },
          ],
        },
      };
    if (operation === "accept") {
      if (body.reviewId !== "round-1" || reads < 2) throw Error("验收轮次不符");
      accepted = true;
      return { state: "accepted", readyForPromotion: true };
    }
    if (operation === "releaseDetail")
      return { status: "ready", packageDigest: "2".repeat(64) };
    if (operation === "release") {
      calls.push(command);
      if (body.submissionMode === "manual_review") {
        if (
          !projects
            .get(id)
            ?.versions.some((v) => v.packageDigest === body.packageDigest)
        )
          throw Error("程序包摘要不符");
      } else if (!accepted || body.trialId !== "qa-trial")
        throw Error("缺少认可回执");
      return { status: "pending_review" };
    }
    calls.push(command);
    if (operation === "list") return { items: [...projects.values()] };
    if (operation === "contract") return resources;
    if (operation === "operationDetail") return operations.get(id);
    if (operation === "create") {
      const item = project(
        String(body.agentId),
        String(body.displayName),
        String(body.description ?? ""),
      );
      if (projects.has(item.agentId)) throw Error("标识已存在");
      projects.set(item.agentId, item);
      return item;
    }
    const item = projects.get(id);
    if (!item) throw Error("找不到装配项目");
    if (operation === "agentDetail") return item;
    if (operation === "archive") return { archived: projects.delete(id) };
    if (operation === "workspace" || operation === "importWorkspace") {
      if (operation === "importWorkspace") {
        if (body.revision !== item.revision) throw Error("资料已更新");
        const files = body.files as { path: string; content: string }[];
        materials.set(id, files);
        item.materialPaths = files.map((file) => file.path);
        item.revision++;
      }
      return {
        agentId: id,
        revision: item.revision,
        sourceFiles: [],
        skipped: [],
        files: (materials.get(id) ?? []).map((file) => ({
          ...file,
          bytes: Buffer.byteLength(file.content),
          sha256: "b".repeat(64),
        })),
      };
    }
    if (body.revision !== item.revision) throw Error("项目版本已更新");
    if (operation === "update") {
      if (typeof body.displayName === "string")
        item.displayName = body.displayName;
      if (typeof body.description === "string")
        item.description = body.description;
      if (typeof body.version === "string") item.version = body.version;
      for (const key of [
        "skills",
        "mcpTools",
        "datasetIds",
        "capabilities",
      ] as const) {
        const ids = body[key];
        if (Array.isArray(ids)) {
          item.resourceOverrides = { ...item.resourceOverrides, [key]: ids };
          item.config = { ...item.config, [key]: ids };
        } else if (ids === null) {
          delete item.resourceOverrides?.[key];
          delete item.config[key];
        }
      }
      item.revision += 1;
      return item;
    }
    if (operation === "editDraft") {
      item.draft.config = { ...item.draft.config, ...body };
      item.revision++;
      return item;
    }
    if (operation !== "message" && operation !== "generate")
      throw Error("未预期的装配操作 " + operation);
    if (typeof body.requestId !== "string" || !body.requestId)
      throw Error("缺少请求号");
    const operationId = "op-" + (operations.size + 1);
    const result: Result = { operationId, kind: operation, state: "completed" };
    if (operation === "message") {
      const initial = item.messages.length === 0;
      const common = {
        operationId,
        version: item.version,
        createdAt: new Date().toISOString(),
      };
      item.messages.push(
        { ...common, role: "user", content: String(body.message) },
        {
          ...common,
          role: "assistant",
          content: initial ? question : answer,
          outcome: initial ? "clarification" : "draft",
        },
      );
      item.draft = {
        ...item.draft,
        state: initial ? "clarification" : "ready",
        question: initial ? question : null,
        canGenerate: !initial,
        config: initial
          ? null
          : {
              displayName: item.displayName,
              capability: "report.compare",
              description: "按币种比较有效报价",
              workflow: "分组比较报价，优先采用最近生效的价格。",
              criteria: ["列明币种、生效日和报价差额"],
              skills: item.resourceOverrides?.skills ?? ["work-note@2"],
              mcpTools: item.resourceOverrides?.mcpTools ?? ["rates@3"],
            },
      };
    } else {
      if (!item.draft.canGenerate) throw Error("草稿尚未可生成");
      result.progress = [
        {
          createdAt: new Date().toISOString(),
          message: "已核对所选资源",
          state: "running",
        },
      ];
      result.packageDigest = (item.versions.length ? "5" : "4").repeat(64);
      item.versions.unshift({
        version: item.version,
        packageDigest: result.packageDigest,
        state: "candidate",
      });
    }
    item.revision += 1;
    item.latestOperationId = operationId;
    operations.set(operationId, result);
    return { operationId, state: "queued" };
  });
  // The project store lives outside the tab, as it would with a remote Studio.
  async function connect() {
    await page.evaluate(() => {
      const browser = window as TestWindow;
      window.factoryLiveFixture.studioConnected = true;
      window.dispatchEvent(new Event("qizhi-assembly-connection-changed"));
      const previous = browser.__TAURI_INTERNALS__.invoke;
      browser.__TAURI_INTERNALS__.invoke = (name, args) => {
        if (name === "assembly_export_package") return Promise.resolve(true);
        if (name === "assembly_request" && args?.input)
          return browser.independentStudioRequest(args.input);
        return previous(name, args);
      };
    });
  }
  await connect();
  return { calls, question, answer, connect };
}
