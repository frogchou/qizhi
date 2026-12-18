import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { render } from "../../test/render";
import { StudioWorkspace } from "./StudioWorkspace";
import { StudioProjectFiles } from "./StudioProjectFiles";
import {
  studioChunkBytes,
  uploadStudioBatch,
  useStudioConnection,
} from "./studio-client";
import { AssemblyPage } from "./AssemblyPage";
import { StudioSettingsSection } from "../settings/StudioSettingsSection";

afterEach(() => vi.unstubAllGlobals());
beforeAll(() => {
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

it("keeps every byte and the final offset when a batch crosses chunk boundaries", async () => {
  const blocks: Uint8Array[] = [];
  const uploads = new Set<string>();
  const invoke = vi.fn(
    async (
      command: string,
      bytes: Uint8Array,
      { headers }: { headers: Record<string, string> },
    ) => {
      expect(command).toBe("assembly_import_workspace_zip");
      expect(headers["x-studio-agent"]).toBe("writer");
      expect(headers["x-studio-revision"]).toBe("6");
      expect(headers["x-studio-offset"]).toBe(
        String(blocks.length * studioChunkBytes),
      );
      uploads.add(headers["x-studio-upload"]);
      blocks.push(bytes);
      return headers["x-studio-final"] === "1" ? "complete" : "pending";
    },
  );
  vi.stubGlobal("__TAURI_INTERNALS__", { invoke });
  const raw = new Uint8Array(studioChunkBytes + 3).fill(0xfe);
  const file = (name: string, data: Uint8Array) =>
    ({
      name,
      size: data.length,
      slice: (start: number, end: number) => ({
        arrayBuffer: async () => data.slice(start, end).buffer,
      }),
    }) as unknown as File;
  const text = new TextEncoder().encode("资料");
  const result = await uploadStudioBatch("writer", 6, [
    file("视频.zip", raw),
    file("说明.md", text),
  ]);
  expect(result).toBe("complete");
  expect(blocks).toHaveLength(2);
  expect(uploads.size).toBe(1);
  expect(invoke.mock.calls[0][2].headers["x-studio-final"]).toBe("0");
  const expected = [
    new TextEncoder().encode(
      JSON.stringify({ kind: "zip", path: "视频.zip", size: raw.length }) +
        "\n",
    ),
    raw,
    new TextEncoder().encode(
      JSON.stringify({ kind: "text", path: "说明.md", size: text.length }) +
        "\n",
    ),
    text,
  ];
  const bytes = new Uint8Array(blocks[0].length + blocks[1].length);
  bytes.set(blocks[0]);
  bytes.set(blocks[1], blocks[0].length);
  let offset = 0;
  for (const piece of expected) {
    expect(piece.every((byte, i) => bytes[offset + i] === byte)).toBe(true);
    offset += piece.length;
  }
  expect(offset).toBe(bytes.length);
});

it("imports only selected project text, then reads its receipt and source snapshot", async () => {
  const entry = {
    path: "reports/SKILL.md",
    content: "Notes",
    bytes: 5,
    sha256: "b".repeat(64),
  };
  const agentId = "writer",
    digest = "d".repeat(64);
  const receipt = {
    agentId,
    revision: 7,
    files: [],
    sourceFiles: [
      { ...entry, path: "agent/main.js", content: "source snapshot" },
    ],
    skipped: [],
  };
  let imported = false;
  const invoke = vi.fn(
    async (_command: string, args: { input: { operation: string } }) => {
      if (args.input.operation === "importWorkspace") imported = true;
      return imported ? { ...receipt, revision: 8, files: [entry] } : receipt;
    },
  );
  vi.stubGlobal("__TAURI_INTERNALS__", { invoke });
  render(
    <StudioProjectFiles
      agentId={agentId}
      basePackageDigest={digest}
      refresh={async () => {}}
      act={async (work) => {
        await work();
      }}
    />,
  );

  const chooser = await screen.findByLabelText("选择本机项目文件夹");
  expect(invoke).toHaveBeenCalledWith(
    "assembly_request",
    {
      input: { operation: "workspace", id: agentId, basePackageDigest: digest },
    },
    undefined,
  );
  const file = new File(["Notes"], "SKILL.md");
  Object.defineProperties(file, {
    webkitRelativePath: { value: "reports/SKILL.md" },
    arrayBuffer: {
      value: async () => new TextEncoder().encode("Notes").buffer,
    },
  });
  fireEvent.change(chooser, {
    target: { files: [file, new File(["cache"], "cache.pyc")] },
  });
  expect(await screen.findByText("已跳过 1 个文件")).toBeVisible();
  expect(screen.getByText("Skill")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "确认上传" }));
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith(
      "assembly_request",
      {
        input: {
          operation: "importWorkspace",
          id: agentId,
          body: {
            revision: 7,
            files: [{ path: "reports/SKILL.md", content: "Notes" }],
          },
        },
      },
      undefined,
    ),
  );
  expect(
    await screen.findByRole("button", { name: "reports/SKILL.md" }),
  ).toBeVisible();
  fireEvent.click(screen.getByText("候选源码（1）"));
  fireEvent.click(screen.getByRole("button", { name: "agent/main.js" }));
  expect(await screen.findByText("source snapshot")).toBeVisible();
});

it("accepts multiple ZIPs over the old limit, reads in chunks and keeps the selection after a rejected upload", async () => {
  const receipt = {
    agentId: "writer",
    revision: 1,
    files: [],
    sourceFiles: [],
    skipped: [],
  };
  const invoke = vi.fn(async (command: string) => {
    if (command === "assembly_import_workspace_zip")
      throw Error("资料修订已变化");
    return receipt;
  });
  vi.stubGlobal("__TAURI_INTERNALS__", { invoke });
  const errors: string[] = [];
  render(
    <StudioProjectFiles
      agentId="writer"
      refresh={async () => {}}
      act={async (work) => {
        try {
          await work();
        } catch (e) {
          errors.push((e as Error).message);
        }
      }}
    />,
  );
  const chooser = await screen.findByLabelText("选择本机文件或 ZIP");
  const limit = 50 * 1024 * 1024;
  const file = new File(["PK"], "素材.ZIP");
  const read = vi.fn(async () => new Uint8Array([80, 75]).buffer);
  Object.defineProperty(file, "arrayBuffer", { value: read });
  Object.defineProperty(file, "size", { value: limit + 1, configurable: true });
  const slice = vi.fn((start: number, end: number) => ({
    arrayBuffer: async () => new ArrayBuffer(Math.min(end, file.size) - start),
  }));
  Object.defineProperty(file, "slice", { value: slice });
  fireEvent.change(chooser, {
    target: { files: [file, new File(["PK"], "补充.zip")] },
  });
  expect(await screen.findByText("素材.ZIP")).toBeVisible();
  expect(screen.getByText("补充.zip")).toBeVisible();
  expect(screen.queryByText(/ZIP 最大/)).toBeNull();
  expect(read).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "确认上传" }));
  await waitFor(() => expect(errors).toContain("资料修订已变化"));
  expect(read).not.toHaveBeenCalled();
  expect(slice).toHaveBeenCalled();
  expect(screen.getByText("素材.ZIP")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "取消选择" }));
  expect(screen.queryByText("素材.ZIP")).toBeNull();
});

it("opens a configured assembly service without a factory connection and keeps its errors in that service", async () => {
  const invoke = vi.fn(async (command: string) => {
    if (command === "assembly_get_settings")
      return {
        mode: "live",
        endpoint: "https://studio.example.net",
        hasToken: true,
      };
    if (command === "assembly_request") throw Error("装配平台拒绝访问。");
    throw Error("unexpected factory traffic");
  });
  vi.stubGlobal("__TAURI_INTERNALS__", { invoke });
  const settings = vi.fn();
  function ConnectedAssembly() {
    const studio = useStudioConnection();
    return (
      <AssemblyPage
        studio={studio}
        active
        onSettings={vi.fn()}
        onStudioSettings={settings}
        onNewTask={vi.fn()}
        onTask={vi.fn()}
      />
    );
  }
  render(<ConnectedAssembly />);
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "装配平台拒绝访问。",
  );
  fireEvent.click(screen.getByRole("button", { name: "装配连接设置" }));
  expect(settings).toHaveBeenCalledOnce();
  expect(invoke.mock.calls.map(([command]) => command)).toEqual([
    "assembly_get_settings",
    "assembly_request",
  ]);
});

it("creates, edits, configures and archives a studio project", async () => {
  type Input = {
    operation: string;
    id?: string;
    body?: Record<string, unknown>;
  };
  const agent = {
    agentId: "notes",
    displayName: "会议纪要",
    description: "整理记录",
    version: "1.0.0",
    revision: 1,
    config: {},
    versions: [],
  };
  const emptyDraft = {
    state: "empty",
    config: null,
    question: null,
    pendingRequirement: null,
    canGenerate: false,
    basePackageDigest: null,
  };
  let exists = false;
  let pickedPackage = false;
  const invoke = vi.fn(async (command: string, args: { input: Input }) => {
    if (command === "assembly_import_package") return pickedPackage;
    if (command !== "assembly_request") throw Error("unexpected command");
    const input = args.input;
    if (input.operation === "list")
      return { items: exists ? [structuredClone(agent)] : [] };
    if (input.operation === "agentDetail")
      return { ...agent, messages: [], draft: emptyDraft };
    if (input.operation === "create") {
      exists = true;
      return agent;
    }
    if (input.operation === "update") {
      expect(input.body?.revision).toBe(agent.revision);
      agent.revision++;
      return agent;
    }
    if (input.operation === "archive") {
      exists = false;
      return { archived: true };
    }
    if (input.operation === "contract")
      return {
        options: {
          skills: [{ id: "minutes@1", label: "会议技能" }],
          mcpTools: [],
          capabilities: [],
          datasets: [],
          runtimeNative: { runtime: "codex", available: true },
        },
      };
    throw Error("unexpected operation");
  });
  vi.stubGlobal("__TAURI_INTERNALS__", { invoke });
  render(
    <StudioWorkspace
      active
      endpoint="https://studio.example.net"
      onSettings={() => {}}
    />,
  );
  const button = (name: string) => screen.getByRole("button", { name });
  fireEvent.click(button("新建智能体"));
  fireEvent.click(screen.getByText("标识与版本"));
  for (const [name, value] of [
    ["智能体标识", agent.agentId],
    ["智能体名称", agent.displayName],
    ["职责说明 选填", agent.description],
  ])
    fireEvent.change(screen.getByLabelText(name), { target: { value } });
  fireEvent.click(button("创建并装配"));
  await screen.findByRole("log", { name: "装配对话" });
  fireEvent.click(screen.getByRole("tab", { name: "智能体管理" }));
  fireEvent.click(button("编辑"));
  fireEvent.change(screen.getByLabelText("智能体名称"), {
    target: { value: "项目会议纪要" },
  });
  fireEvent.click(button("保存修改"));
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith(
      "assembly_request",
      {
        input: {
          operation: "update",
          id: "notes",
          body: {
            displayName: "项目会议纪要",
            description: "整理记录",
            version: "1.0.0",
            revision: 1,
          },
        },
      },
      undefined,
    ),
  );
  fireEvent.click(screen.getByRole("tab", { name: "智能体组装" }));
  expect(screen.getByRole("button", { name: "上传智能体资料" })).toBeVisible();
  await waitFor(() => expect(button("中台能力")).toBeEnabled());
  fireEvent.click(button("中台能力"));
  fireEvent.click(
    await screen.findByRole("button", { name: /企业精选 Skill/ }),
  );
  fireEvent.click(screen.getByRole("checkbox", { name: /会议技能/ }));
  fireEvent.click(button("保存资源选择"));
  await screen.findByText("资源选择已保存。");
  expect(invoke).toHaveBeenCalledWith(
    "assembly_request",
    {
      input: {
        operation: "update",
        id: "notes",
        body: expect.objectContaining({ skills: ["minutes@1"], revision: 2 }),
      },
    },
    undefined,
  );
  fireEvent.click(screen.getByText("版本与候选包"));
  fireEvent.click(button("导入候选包"));
  fireEvent.change(screen.getByLabelText(/封存时的程序包摘要/), {
    target: { value: "a".repeat(64) },
  });
  fireEvent.click(button("选择 ZIP 并核验导入"));
  await waitFor(() => expect(button("选择 ZIP 并核验导入")).toBeEnabled());
  expect(screen.queryByText(/已导入智能体包/)).toBeNull();
  pickedPackage = true;
  fireEvent.click(button("选择 ZIP 并核验导入"));
  await screen.findByText(/已导入智能体包，可以在生成文件中查看和发布/);
  expect(invoke).toHaveBeenCalledWith(
    "assembly_import_package",
    { agentId: "notes", digest: "a".repeat(64) },
    undefined,
  );
  fireEvent.click(screen.getByRole("tab", { name: "智能体管理" }));
  fireEvent.click(button("删除"));
  fireEvent.click(button("确认删除"));
  await screen.findByText("已从装配平台移除该智能体。");
  expect(
    screen.queryByRole("button", { name: "会议纪要" }),
  ).not.toBeInTheDocument();
});

it("uses only the dedicated connection settings and clears a saved key from the form", async () => {
  const invoke = vi.fn(async (command: string) => {
    if (command === "assembly_get_settings")
      return { mode: "demo", endpoint: "", hasToken: false };
    if (command === "assembly_save_settings")
      return {
        mode: "live",
        endpoint: "https://studio.example.net",
        hasToken: true,
      };
    if (command !== "assembly_test_connection")
      throw Error("unexpected command");
  });
  vi.stubGlobal("__TAURI_INTERNALS__", { invoke });
  render(<StudioSettingsSection />);
  const enabled = screen.getByLabelText("使用独立装配平台");
  await waitFor(() => expect(enabled).toBeEnabled());
  fireEvent.click(enabled);
  fireEvent.change(screen.getByLabelText("装配平台地址"), {
    target: { value: "https://studio.example.net" },
  });
  fireEvent.change(screen.getByLabelText("装配平台专用密钥"), {
    target: { value: "studio-fixture" },
  });
  fireEvent.click(screen.getByRole("button", { name: "测试装配连接" }));
  const input = {
    mode: "live",
    endpoint: "https://studio.example.net",
    token: "studio-fixture",
  };
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith(
      "assembly_test_connection",
      { input },
      undefined,
    ),
  );
  const save = screen.getByRole("button", { name: "保存装配设置" });
  await waitFor(() => expect(save).toBeEnabled());
  fireEvent.click(save);
  await waitFor(() =>
    expect(screen.getByLabelText("装配平台专用密钥")).toHaveValue(""),
  );
  expect(invoke).toHaveBeenCalledWith(
    "assembly_save_settings",
    { input },
    undefined,
  );
  fireEvent.change(screen.getByLabelText("装配平台地址"), {
    target: { value: "https://other.example.net" },
  });
  expect(save).toBeDisabled();
});

it("edits a draft, checks progress and publishes the generated package without a trial", async () => {
  const version = {
    version: "1.0.0",
    packageDigest: "a".repeat(64),
    state: "generated",
  };
  const project = {
    agentId: "alpha",
    displayName: "Alpha",
    description: "Reports",
    revision: 1,
    version: "1.0.0",
    versions: [version],
  };
  let edited = false;
  let prepared = false;
  const history = [
    {
      role: "user",
      content: "提取报告要点",
      operationId: "msg-1",
      version: "1.0.0",
      createdAt: "now",
    },
    {
      role: "assistant",
      content: "已整理要点",
      operationId: "msg-1",
      version: "1.0.0",
      createdAt: "now",
    },
  ];
  const invoke = vi.fn(
    async (
      command: string,
      args?: { input: { operation: string; id?: string } },
    ) => {
      if (command === "assembly_pick_uploads")
        return [{ upload: { id: "file-1", displayName: "本周进展.md" } }];
      if (command === "assembly_download") return true;
      if (command !== "assembly_request")
        throw Error("unexpected credential route");
      switch (args?.input.operation) {
        case "list":
          return { items: [project] };
        case "agentDetail":
          return {
            ...project,
            revision: edited ? 3 : prepared ? 2 : 1,
            config: {},
            messages: prepared ? history : [],
            draft: {
              state: prepared ? "ready" : "empty",
              canGenerate: prepared,
              config: prepared
                ? {
                    displayName: "Alpha",
                    description: "摘要整理",
                    workflow: edited ? "先校对" : "整理",
                    capability: "report.create",
                    criteria: ["有摘要"],
                  }
                : null,
            },
          };
        case "message":
          prepared = true;
          return { operationId: "msg-1", state: "queued" };
        case "editDraft":
          edited = true;
          return { ...project, revision: 3 };
        case "generate":
          return { operationId: "op-1", state: "queued" };
        case "operationDetail":
          if (args.input.id === "msg-1")
            return {
              operationId: "msg-1",
              state: "completed",
              kind: "message",
            };
          return {
            kind: "generate",
            progress: [
              {
                message: "已核对资源版本",
                createdAt: "2026-10-10T11:12:13Z",
                state: "running",
              },
            ],
            operationId: "op-1",
            state: "completed",
            packageDigest: version.packageDigest,
          };
        case "release":
          return { status: "pending" };
        case "releaseDetail":
          return { status: "online" };
        default:
          throw Error("unexpected operation");
      }
    },
  );
  vi.stubGlobal("__TAURI_INTERNALS__", { invoke });
  render(
    <StudioWorkspace
      active
      endpoint="https://studio.example.net"
      onSettings={() => {}}
    />,
  );
  await screen.findByRole("button", { name: "Alpha" });
  fireEvent.click(screen.getByRole("tab", { name: "智能体组装" }));
  fireEvent.change(screen.getByLabelText("装配项目"), {
    target: { value: "alpha" },
  });
  fireEvent.click(screen.getByRole("tab", { name: "智能体组装" }));
  await screen.findByText("Reports");
  fireEvent.change(screen.getByLabelText("给装配助手的消息"), {
    target: { value: "提取报告要点" },
  });
  fireEvent.click(screen.getByRole("button", { name: "发送消息" }));
  await screen.findByText("已整理要点");
  expect(screen.queryByRole("tab", { name: "智能体测试" })).toBeNull();
  const edit = await screen.findByRole("button", { name: "编辑草稿" });
  await waitFor(() => expect(edit).toBeEnabled());
  fireEvent.click(edit);
  fireEvent.change(screen.getByLabelText("工作流程"), {
    target: { value: "先校对" },
  });
  fireEvent.click(screen.getByRole("button", { name: "保存草稿" }));
  await screen.findByText("先校对");
  expect(invoke).toHaveBeenCalledWith(
    "assembly_request",
    {
      input: {
        operation: "editDraft",
        id: "alpha",
        body: {
          revision: 2,
          displayName: "Alpha",
          description: "摘要整理",
          workflow: "先校对",
          capability: "report.create",
          criteria: ["有摘要"],
        },
      },
    },
    undefined,
  );
  const generate = await screen.findByRole("button", {
    name: "确认草稿并生成",
  });
  await waitFor(() => expect(generate).toBeEnabled());
  fireEvent.click(generate);
  expect(invoke).toHaveBeenCalledWith(
    "assembly_request",
    {
      input: {
        operation: "generate",
        id: "alpha",
        body: { revision: 3, requestId: expect.any(String) },
      },
    },
    undefined,
  );
  fireEvent.click(await screen.findByText(/生成进度/));
  expect(await screen.findByText("已核对资源版本")).toBeVisible();
  const draft = screen.getByRole("region", { name: "装配草稿" });
  const progress = screen.getByText(/生成进度/).closest("details")!;
  const files = screen.getByRole("region", { name: "生成文件" });
  expect(
    draft.compareDocumentPosition(progress) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(
    progress.compareDocumentPosition(files) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "展开草稿" }));
  expect(screen.getByText("先校对")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "收起草稿" }));
  expect(screen.getByText("先校对")).not.toBeVisible();
  expect(screen.queryByText("等待装配服务接收请求")).toBeNull();
  expect(screen.getByText(/生成完成，可以查看文件/)).toBeVisible();
  const publish = await screen.findByRole("button", { name: "发布到中台" });
  await waitFor(() => expect(publish).toBeEnabled());
  fireEvent.click(publish);
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith(
      "assembly_request",
      {
        input: {
          operation: "release",
          id: "alpha",
          body: {
            packageDigest: version.packageDigest,
            submissionMode: "manual_review",
          },
        },
      },
      undefined,
    ),
  );
  expect(
    invoke.mock.calls.some(([, a]) => a?.input.operation === "trial"),
  ).toBe(false);
});

it("replays an uncertain message and refreshes its revision and request ID after a native HTTP 409", async () => {
  const project = {
    agentId: "conflict",
    displayName: "冲突验证",
    description: "工作摘要",
    version: "1.0.0",
    revision: 1,
    config: {},
    versions: [],
  };
  let revision = 1;
  const sends: Record<string, unknown>[] = [];
  const nativeConflict =
    "装配版本或试跑状态与该操作冲突，请刷新后检查。（HTTP 409）";
  const invoke = vi.fn(
    async (
      _: string,
      {
        input,
      }: { input: { operation: string; body?: Record<string, unknown> } },
    ) => {
      switch (input.operation) {
        case "list":
          return { items: [project] };
        case "agentDetail":
          return {
            ...project,
            revision,
            messages: [],
            draft: {
              state: "ready",
              canGenerate: true,
              config: { description: "当前修订 " + revision },
              basePackageDigest: null,
            },
          };
        case "message":
          sends.push(input.body!);
          if (sends.length === 1)
            throw "无法连接装配平台，请检查地址、网络和证书。";
          if (sends.length === 2) {
            revision = 2;
            throw nativeConflict;
          }
          return { operationId: "ack", state: "queued" };
        case "operationDetail":
          return { operationId: "ack", kind: "message", state: "running" };
        default:
          throw Error(input.operation);
      }
    },
  );
  vi.stubGlobal("__TAURI_INTERNALS__", { invoke });
  render(
    <StudioWorkspace
      active
      endpoint="https://studio.example.net"
      onSettings={vi.fn()}
    />,
  );
  fireEvent.click(await screen.findByRole("button", { name: "继续装配" }));
  await screen.findByText("当前修订 1");
  fireEvent.change(screen.getByRole("textbox", { name: "给装配助手的消息" }), {
    target: { value: "使用每日记录" },
  });
  const send = screen.getByRole("button", { name: "发送消息" });
  fireEvent.click(send);
  await screen.findByText("无法连接装配平台，请检查地址、网络和证书。");
  await waitFor(() => expect(send).toBeEnabled());
  fireEvent.click(send);
  await screen.findByText(nativeConflict);
  await screen.findByText("当前修订 2");
  await waitFor(() => expect(send).toBeEnabled());
  fireEvent.click(send);
  await waitFor(() => expect(sends).toHaveLength(3));
  expect(sends[1]).toEqual(sends[0]);
  expect(sends[2]).toMatchObject({ revision: 2, message: "使用每日记录" });
  expect(sends[2].requestId).not.toBe(sends[1].requestId);
});

it("uses the explicitly reselected latest candidate for both preview and the next message", async () => {
  const a = "a".repeat(64),
    b = "b".repeat(64);
  const project = {
    agentId: "choice",
    displayName: "版本选择",
    description: "继续改进",
    version: "1.2.0",
    revision: 2,
    config: {},
    versions: [
      { version: "1.1.0", state: "candidate", packageDigest: b },
      { version: "1.0.0", state: "candidate", packageDigest: a },
    ],
  };
  const invoke = vi.fn(
    async (
      _: string,
      {
        input,
      }: {
        input: {
          operation: string;
          body?: Record<string, unknown>;
          basePackageDigest?: string;
        };
      },
    ) => {
      switch (input.operation) {
        case "list":
          return { items: [project] };
        case "agentDetail":
          return {
            ...project,
            messages: [],
            draft: {
              state: "ready",
              config: { description: "沿用已有工作" },
              canGenerate: true,
              basePackageDigest: a,
            },
          };
        case "workspace":
          return {
            agentId: project.agentId,
            revision: 2,
            files: [],
            sourceFiles: [],
            skipped: [],
            basePackageDigest: input.basePackageDigest,
          };
        case "message":
          return { operationId: "update-b", state: "queued" };
        case "operationDetail":
          return { operationId: "update-b", kind: "message", state: "running" };
        default:
          throw Error(input.operation);
      }
    },
  );
  vi.stubGlobal("__TAURI_INTERNALS__", { invoke });
  render(
    <StudioWorkspace
      active
      endpoint="https://studio.example.net"
      onSettings={vi.fn()}
    />,
  );
  fireEvent.click(await screen.findByRole("button", { name: "继续装配" }));
  await screen.findByRole("button", { name: "确认草稿并生成" });
  fireEvent.click(screen.getByText("版本与候选包"));
  const select = screen.getByLabelText(/生成基于的候选版本/);
  expect(select).toHaveValue(a);
  fireEvent.change(select, { target: { value: "" } });
  expect(screen.getByRole("button", { name: "确认草稿并生成" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "上传智能体资料" }));
  await screen.findByLabelText("选择本机项目文件夹");
  expect(invoke).toHaveBeenCalledWith(
    "assembly_request",
    { input: { operation: "workspace", id: "choice", basePackageDigest: b } },
    undefined,
  );
  fireEvent.change(screen.getByRole("textbox", { name: "给装配助手的消息" }), {
    target: { value: "在最新的版本上改进" },
  });
  fireEvent.click(screen.getByRole("button", { name: "发送消息" }));
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith(
      "assembly_request",
      {
        input: {
          operation: "message",
          id: "choice",
          body: expect.objectContaining({ basePackageDigest: b }),
        },
      },
      undefined,
    ),
  );
});

it("does not fetch or display a previous version's operation when the current draft has none", async () => {
  const project = {
    agentId: "versions",
    displayName: "新版草稿",
    description: "整理工作",
    version: "2.0.0",
    revision: 6,
    config: {},
    latestOperationId: "old-1",
    versions: [
      { version: "1.0.0", state: "candidate", packageDigest: "a".repeat(64) },
    ],
  };
  const invoke = vi.fn(
    async (_: string, { input }: { input: { operation: string } }) => {
      if (input.operation === "list") return { items: [project] };
      if (input.operation === "agentDetail")
        return {
          ...project,
          latestOperationId: null,
          messages: [],
          draft: {
            state: "empty",
            config: null,
            canGenerate: false,
            basePackageDigest: null,
          },
        };
      if (input.operation === "operationDetail")
        return {
          operationId: "old-1",
          kind: "generate",
          state: "completed",
          packageDigest: project.versions[0].packageDigest,
        };
      throw Error(input.operation);
    },
  );
  vi.stubGlobal("__TAURI_INTERNALS__", { invoke });
  render(
    <StudioWorkspace
      active
      endpoint="https://studio.example.net"
      onSettings={vi.fn()}
    />,
  );
  fireEvent.click(await screen.findByRole("button", { name: "继续装配" }));
  await waitFor(() =>
    expect(screen.getByRole("log", { name: "装配对话" })).toHaveTextContent(
      "整理工作",
    ),
  );
  expect(
    invoke.mock.calls.map(([, args]) => args.input.operation),
  ).not.toContain("operationDetail");
  expect(screen.queryByRole("button", { name: "测试生成版本" })).toBeNull();
  expect(screen.queryByText(/生成进度/)).toBeNull();
});

it("starts from the first message and restores a clarification without generating a candidate", async () => {
  const brief = "做一个材料助手";
  const question = "希望它从材料里提取什么？";
  const emptyDraft = {
    state: "empty",
    config: null,
    canGenerate: false,
    question: null,
    pendingRequirement: null,
    basePackageDigest: null,
  };
  let agent:
    | {
        agentId: string;
        displayName: string;
        description: string;
        version: string;
        revision: number;
        versions: never[];
        config: object;
      }
    | undefined;
  let asked = false;
  const invoke = vi.fn(
    async (
      name: string,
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
      expect(name).toBe("assembly_request");
      switch (input.operation) {
        case "list":
          return { items: agent ? [agent] : [] };
        case "create":
          agent = {
            agentId: String(input.body?.agentId),
            displayName: String(input.body?.displayName),
            description: brief,
            version: "1.0.0",
            revision: 1,
            versions: [],
            config: {},
          };
          return agent;
        case "agentDetail":
          return {
            ...agent,
            messages: asked
              ? [
                  {
                    role: "user",
                    content: brief,
                    operationId: "ask",
                    version: "1.0.0",
                    createdAt: "now",
                  },
                  {
                    role: "assistant",
                    content: question,
                    operationId: "ask",
                    version: "1.0.0",
                    createdAt: "now",
                  },
                ]
              : [],
            draft: asked
              ? { ...emptyDraft, state: "clarification", question }
              : emptyDraft,
          };
        case "message":
          expect(input.body).toEqual({
            message: brief,
            requestId: expect.any(String),
            revision: 1,
          });
          asked = true;
          agent = { ...agent!, revision: 2 };
          return { operationId: "ask", state: "queued" };
        case "operationDetail":
          return { operationId: "ask", kind: "message", state: "completed" };
        default:
          throw Error("Unexpected release or generation: " + input.operation);
      }
    },
  );
  vi.stubGlobal("__TAURI_INTERNALS__", { invoke });
  render(
    <StudioWorkspace
      active
      endpoint="https://studio.example.net"
      onSettings={vi.fn()}
    />,
  );
  await screen.findByText("还没有智能体");
  fireEvent.click(screen.getByRole("tab", { name: "智能体组装" }));
  fireEvent.change(screen.getByRole("textbox", { name: "给装配助手的消息" }), {
    target: { value: brief },
  });
  fireEvent.click(screen.getByRole("button", { name: "发送消息" }));
  await waitFor(() =>
    expect(screen.getByRole("log", { name: "装配对话" })).toHaveTextContent(
      question,
    ),
  );
  expect(screen.queryByRole("button", { name: "确认草稿并生成" })).toBeNull();
  fireEvent.click(screen.getByRole("tab", { name: "智能体管理" }));
  fireEvent.click(
    await screen.findByRole("button", { name: /继续装配|开始装配/ }),
  );
  await waitFor(() =>
    expect(screen.getByRole("log", { name: "装配对话" })).toHaveTextContent(
      brief,
    ),
  );
  expect(screen.getByRole("log", { name: "装配对话" })).toHaveTextContent(
    question,
  );
  expect(
    invoke.mock.calls.filter(([, args]) => args.input.operation === "create"),
  ).toHaveLength(1);
  expect(
    invoke.mock.calls.filter(([, args]) => args.input.operation === "generate"),
  ).toHaveLength(0);
});
