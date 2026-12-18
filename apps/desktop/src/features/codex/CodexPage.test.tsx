import { render } from "../../test/render";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import {
  unavailableCommands,
  type CodexConversationHistory,
  type QizhiCommands,
} from "../../lib/tauri";
import { CodexPage } from "./CodexPage";
import { CodexConversation } from "./CodexConversation";

const project = {
  id: "project-1",
  name: "年度报告",
  goal: "整理资料",
  rootPath: "managed",
  status: "active",
  createdAtUtcMs: 1,
  updatedAtUtcMs: 1,
  lastOpenedAtUtcMs: 1,
};
const replyFiles = {
  projectId: project.id,
  artifacts: [],
  open: vi.fn(),
  reveal: vi.fn(),
};
const conversation = {
  id: "conversation-1",
  projectId: project.id,
  title: "起草报告",
  codexThreadId: null,
  codexSessionId: null,
  status: "draft",
  createdAtUtcMs: 1,
  updatedAtUtcMs: 1,
  archivedAtUtcMs: null,
};
const history: CodexConversationHistory = { conversation, turns: [] };
const pendingHandoff = {
  handoff: {
    id: "handoff-1",
    requestId: "request-1",
    sourceKind: "today",
    projectId: project.id,
    conversationId: conversation.id,
    status: "ready",
    createdAtUtcMs: 2,
    consumedAtUtcMs: null,
    errorSummary: null,
  },
  items: [
    {
      id: "item-1",
      handoffId: "handoff-1",
      materialId: "material-1",
      materialVersionId: "version-1",
      displayName: "年度经营计划.docx",
      sourceMetadataJson: "{}",
      displayOrder: 0,
      state: "ready",
    },
  ],
};

function commands(): QizhiCommands {
  return {
    ...unavailableCommands,
    listCodexProjects: vi.fn().mockResolvedValue([project]),
    listCodexConversations: vi.fn().mockResolvedValue([conversation]),
    readCodexConversation: vi.fn().mockResolvedValue(history),
    listCodexMaterials: vi.fn().mockResolvedValue([]),
    inspectCodexMaterialSources: vi.fn().mockResolvedValue([]),
    listCodexArtifacts: vi.fn().mockResolvedValue([]),
    listPendingCodexHandoffs: vi.fn().mockResolvedValue([]),
    startCodexTurn: vi.fn().mockImplementation(async (_input, onEvent) => {
      onEvent({
        type: "messageDelta",
        localTurnId: "local-1",
        delta: "已生成报告",
      });
      return {
        localTurnId: "local-1",
        codexTurnId: "turn-1",
        threadId: "thread-1",
      };
    }),
  };
}

describe("CodexPage", () => {
  it("shows persistent project, conversation and context columns", async () => {
    const { container, rerender } = render(<CodexPage commands={commands()} />);
    expect((await screen.findAllByText("年度报告")).length).toBeGreaterThan(0);
    expect((await screen.findAllByText("起草报告")).length).toBeGreaterThan(0);
    expect(screen.getByText(/项目资料/)).toBeInTheDocument();
    rerender(<CodexPage commands={commands()} hidden />);
    expect(container.querySelector(".codex-page")).toHaveAttribute("hidden");
  });

  it("opens and reveals the exact nested PDF from both the reply and the artifact list", async () => {
    const client = commands();
    const relativePath = "output/pdf/栖知项目介绍.pdf";
    const path =
      "C:\\Users\\test\\AppData\\Roaming\\com.qizhi.desktop\\codex-projects\\" +
      project.id +
      "\\workspace\\output\\pdf\\栖知项目介绍.pdf";
    client.listCodexArtifacts = vi.fn().mockResolvedValue([
      {
        id: "artifact-1",
        projectId: project.id,
        relativePath,
        sizeBytes: 247000,
        state: "active",
      },
    ]);
    client.openCodexArtifact = vi.fn().mockResolvedValue(undefined);
    client.revealCodexArtifact = vi.fn().mockResolvedValue(undefined);
    client.readCodexConversation = vi.fn().mockResolvedValue({
      conversation,
      turns: [
        {
          id: "turn-1",
          conversationId: conversation.id,
          codexTurnId: "turn-1",
          userText: "生成项目介绍",
          status: "completed",
          startedAtUtcMs: 1,
          completedAtUtcMs: 2,
          errorSummary: null,
          processItems: [],
          messages: [
            {
              id: "reply",
              turnId: "turn-1",
              role: "assistant",
              markdown:
                ':codex-file-citation{path="' + path + '" purpose="output"}',
              status: "completed",
              createdAtUtcMs: 2,
            },
          ],
        },
      ],
    } satisfies CodexConversationHistory);
    render(<CodexPage commands={client} />);
    for (const name of ["打开文件", "打开文件夹", "打开", "定位"]) {
      fireEvent.click(await screen.findByRole("button", { name }));
    }
    for (const command of [
      client.openCodexArtifact,
      client.revealCodexArtifact,
    ]) {
      expect(command).toHaveBeenCalledTimes(2);
      expect(command).toHaveBeenNthCalledWith(1, project.id, relativePath);
      expect(command).toHaveBeenNthCalledWith(2, project.id, relativePath);
    }
  });

  it("sends on Enter and streams the Codex answer", async () => {
    const client = commands();
    let finishLoading!: (conversations: (typeof conversation)[]) => void;
    client.listCodexConversations = vi.fn().mockImplementation(
      () =>
        new Promise<(typeof conversation)[]>((resolve) => {
          finishLoading = resolve;
        }),
    );
    render(<CodexPage commands={client} />);
    const composer = await screen.findByPlaceholderText(/Enter 发送/);
    fireEvent.change(composer, { target: { value: "请起草报告" } });
    fireEvent.keyDown(composer, { key: "Enter", shiftKey: false });

    expect(composer).toHaveValue("请起草报告");
    expect(screen.getByRole("button", { name: "发送任务" })).toBeDisabled();
    expect(client.startCodexTurn).not.toHaveBeenCalled();

    finishLoading([conversation]);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "发送任务" })).toBeEnabled(),
    );
    fireEvent.keyDown(composer, { key: "Enter", shiftKey: false });
    expect(await screen.findByText("请起草报告")).toBeInTheDocument();
    expect(await screen.findByText("已生成报告")).toBeInTheDocument();
    expect(client.startCodexTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: project.id,
        conversationId: conversation.id,
      }),
      expect.any(Function),
    );
  });

  it("keeps received materials attached to the destination conversation and consumes them with the next turn", async () => {
    const client = commands();
    let finishLoading!: (handoffs: (typeof pendingHandoff)[]) => void;
    const handoffs = new Promise<(typeof pendingHandoff)[]>((resolve) => {
      finishLoading = resolve;
    });
    client.listPendingCodexHandoffs = vi.fn().mockReturnValue(handoffs);
    client.dismissCodexHandoffItem = vi.fn().mockResolvedValue(undefined);
    render(
      <CodexPage
        commands={client}
        navigationTarget={{
          projectId: project.id,
          conversationId: conversation.id,
          handoffId: pendingHandoff.handoff.id,
          nonce: 7,
        }}
      />,
    );

    await screen.findByRole("heading", { name: "起草报告" });
    const composer = screen.getByPlaceholderText(/Enter 发送/);
    fireEvent.change(composer, { target: { value: "据此整理计划" } });
    fireEvent.keyDown(composer, { key: "Enter", shiftKey: false });

    expect(composer).toHaveValue("据此整理计划");
    expect(client.startCodexTurn).not.toHaveBeenCalled();
    finishLoading([pendingHandoff]);
    expect(await screen.findByText("年度经营计划.docx")).toBeInTheDocument();
    fireEvent.keyDown(composer, { key: "Enter", shiftKey: false });

    await waitFor(() =>
      expect(client.startCodexTurn).toHaveBeenCalledWith(
        expect.objectContaining({ handoffIds: ["handoff-1"] }),
        expect.any(Function),
      ),
    );
  });

  it.each([false, true])(
    "can send a handoff to a newly created conversation in the current project when a sidebar read fails: %s",
    async (sidebarFails) => {
      const destination = {
        ...conversation,
        id: "conversation-new",
        title: "新建交接会话",
      };
      const client = commands();
      client.listCodexConversations = vi
        .fn()
        .mockResolvedValueOnce([conversation])
        .mockResolvedValue([conversation, destination]);
      client.readCodexConversation = vi.fn().mockImplementation(async (id) => ({
        conversation: id === destination.id ? destination : conversation,
        turns: [],
      }));
      if (sidebarFails) {
        client.inspectCodexMaterialSources = vi
          .fn()
          .mockResolvedValueOnce([])
          .mockRejectedValueOnce(new Error("暂时无法检查资料来源"))
          .mockResolvedValue([]);
      }
      client.listPendingCodexHandoffs = vi
        .fn()
        .mockImplementation(async (id) =>
          id === destination.id
            ? [
                {
                  ...pendingHandoff,
                  handoff: {
                    ...pendingHandoff.handoff,
                    conversationId: destination.id,
                  },
                },
              ]
            : [],
        );
      const { rerender } = render(<CodexPage commands={client} />);
      await screen.findByRole("heading", { name: conversation.title });
      rerender(
        <CodexPage
          commands={client}
          navigationTarget={{
            projectId: project.id,
            conversationId: destination.id,
            handoffId: pendingHandoff.handoff.id,
            nonce: 12,
          }}
        />,
      );

      await screen.findByText("年度经营计划.docx");
      const composer = screen.getByPlaceholderText(/Enter 发送/);
      fireEvent.change(composer, { target: { value: "处理交接资料" } });
      await waitFor(() =>
        expect(screen.getByRole("button", { name: "发送任务" })).toBeEnabled(),
      );
      fireEvent.keyDown(composer, { key: "Enter", shiftKey: false });
      expect(client.startCodexTurn).toHaveBeenCalledWith(
        expect.objectContaining({
          conversationId: destination.id,
          handoffIds: [pendingHandoff.handoff.id],
        }),
        expect.any(Function),
      );
    },
  );

  it("keeps a draft and offers a retry when pending materials cannot load", async () => {
    const client = commands();
    client.listPendingCodexHandoffs = vi
      .fn()
      .mockRejectedValueOnce(new Error("无法读取待用资料"))
      .mockResolvedValue([pendingHandoff]);
    render(<CodexPage commands={client} />);

    const retry = await screen.findByRole("button", {
      name: "重试加载待用资料",
    });
    const composer = screen.getByPlaceholderText(/Enter 发送/);
    fireEvent.change(composer, { target: { value: "处理待用资料" } });
    fireEvent.keyDown(composer, { key: "Enter", shiftKey: false });
    expect(composer).toHaveValue("处理待用资料");
    expect(client.startCodexTurn).not.toHaveBeenCalled();

    fireEvent.click(retry);
    await screen.findByText("年度经营计划.docx");
    fireEvent.keyDown(composer, { key: "Enter", shiftKey: false });
    expect(client.startCodexTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        prompt: "处理待用资料",
        handoffIds: [pendingHandoff.handoff.id],
      }),
      expect.any(Function),
    );
  });

  it("keeps the explicit handoff destination when project loading finishes later", async () => {
    const targetProject = { ...project, id: "project-2", name: "目标项目" };
    const firstConversation = {
      ...conversation,
      id: "conversation-first",
      projectId: targetProject.id,
      title: "较早会话",
    };
    const targetConversation = {
      ...conversation,
      id: "conversation-target",
      projectId: targetProject.id,
      title: "目标会话",
    };
    const client = commands();
    client.listCodexProjects = vi
      .fn()
      .mockResolvedValue([project, targetProject]);
    client.listCodexConversations = vi
      .fn()
      .mockImplementation(async (id) =>
        id === targetProject.id
          ? [firstConversation, targetConversation]
          : [conversation],
      );
    client.readCodexConversation = vi.fn().mockImplementation(async (id) => ({
      conversation:
        id === targetConversation.id ? targetConversation : conversation,
      turns: [],
    }));
    render(
      <CodexPage
        commands={client}
        navigationTarget={{
          projectId: targetProject.id,
          conversationId: targetConversation.id,
          handoffId: "handoff-target",
          nonce: 9,
        }}
      />,
    );

    expect(
      await screen.findByRole("heading", { name: "目标会话" }),
    ).toBeInTheDocument();
  });

  it.each([false, true])(
    "keeps the new handoff when an older read settles late with an error: %s",
    async (olderFails) => {
      const client = commands();
      let delivered = false;
      let settleOlder!: () => void;
      const older = new Promise<(typeof pendingHandoff)[]>(
        (resolve, reject) => {
          settleOlder = olderFails
            ? () => reject(new Error("较早的待用资料读取失败"))
            : () => resolve([]);
        },
      );
      client.listPendingCodexHandoffs = vi
        .fn()
        .mockImplementation(() =>
          delivered ? Promise.resolve([pendingHandoff]) : older,
        );
      const { rerender } = render(
        <CodexPage
          commands={client}
          navigationTarget={{
            projectId: project.id,
            conversationId: conversation.id,
            handoffId: "first-handoff",
            nonce: 21,
          }}
        />,
      );
      await waitFor(() =>
        expect(client.listPendingCodexHandoffs).toHaveBeenCalled(),
      );

      delivered = true;
      rerender(
        <CodexPage
          commands={client}
          navigationTarget={{
            projectId: project.id,
            conversationId: conversation.id,
            handoffId: pendingHandoff.handoff.id,
            nonce: 22,
          }}
        />,
      );

      expect(await screen.findByText("年度经营计划.docx")).toBeInTheDocument();
      await act(async () => settleOlder());
      expect(screen.getByText("年度经营计划.docx")).toBeInTheDocument();
      expect(
        screen.queryByText("较早的待用资料读取失败"),
      ).not.toBeInTheDocument();
      const composer = screen.getByPlaceholderText(/Enter 发送/);
      fireEvent.change(composer, { target: { value: "处理新到的资料" } });
      fireEvent.keyDown(composer, { key: "Enter", shiftKey: false });
      expect(client.startCodexTurn).toHaveBeenCalledWith(
        expect.objectContaining({ handoffIds: [pendingHandoff.handoff.id] }),
        expect.any(Function),
      );
    },
  );

  it("ignores a failed project load after selecting another project", async () => {
    const otherProject = { ...project, id: "project-other", name: "目标项目" };
    const otherConversation = {
      ...conversation,
      id: "conversation-other",
      projectId: otherProject.id,
      title: "目标会话",
    };
    let rejectOlder!: () => void;
    const older = new Promise<(typeof conversation)[]>((_, reject) => {
      rejectOlder = () => reject(new Error("较早的项目读取失败"));
    });
    const client = commands();
    client.listCodexProjects = vi
      .fn()
      .mockResolvedValue([project, otherProject]);
    client.listCodexConversations = vi
      .fn()
      .mockImplementation((id) =>
        id === project.id ? older : Promise.resolve([otherConversation]),
      );
    render(<CodexPage commands={client} />);
    await waitFor(() =>
      expect(client.listCodexConversations).toHaveBeenCalledWith(project.id),
    );
    fireEvent.click(screen.getByText(otherProject.name));
    expect(
      await screen.findByRole("heading", { name: otherConversation.title }),
    ).toBeInTheDocument();
    await act(async () => rejectOlder());
    expect(screen.queryByText("较早的项目读取失败")).not.toBeInTheDocument();
  });

  it("dismisses only the selected pending material", async () => {
    const client = commands();
    client.listPendingCodexHandoffs = vi
      .fn()
      .mockResolvedValueOnce([pendingHandoff])
      .mockResolvedValue([]);
    client.dismissCodexHandoffItem = vi.fn().mockResolvedValue(undefined);
    render(<CodexPage commands={client} />);

    fireEvent.click(
      await screen.findByRole("button", {
        name: "移除待用资料 年度经营计划.docx",
      }),
    );
    await waitFor(() =>
      expect(client.dismissCodexHandoffItem).toHaveBeenCalledWith({
        handoffId: "handoff-1",
        materialId: "material-1",
      }),
    );
  });

  it("edits a previous user message by putting it back in the composer", async () => {
    const conversationHistory: CodexConversationHistory = {
      conversation,
      turns: [
        {
          id: "turn-local-1",
          conversationId: conversation.id,
          codexTurnId: "turn-1",
          userText: "整理这份材料",
          status: "completed",
          startedAtUtcMs: 1,
          completedAtUtcMs: 2,
          errorSummary: null,
          messages: [
            {
              id: "message-user",
              turnId: "turn-local-1",
              role: "user",
              markdown: "整理这份材料",
              status: "completed",
              createdAtUtcMs: 1,
            },
            {
              id: "message-assistant",
              turnId: "turn-local-1",
              role: "assistant",
              markdown: "已经整理完成。",
              status: "completed",
              createdAtUtcMs: 2,
            },
          ],
          processItems: [],
        },
      ],
    };
    render(
      <CodexConversation
        files={replyFiles}
        history={conversationHistory}
        livePrompt=""
        liveAnswer=""
        events={[]}
        running={false}
        onSend={vi.fn()}
        onStop={vi.fn()}
        onResolveApproval={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "编辑用户消息" }));
    expect(screen.getByPlaceholderText(/Enter 发送/)).toHaveValue(
      "整理这份材料",
    );
    expect(screen.getByText("已经整理完成。")).toBeInTheDocument();
  });

  it("renders an in-flight turn only once when it is already present in history", () => {
    const conversationHistory: CodexConversationHistory = {
      conversation,
      turns: [
        {
          id: "turn-live-1",
          conversationId: conversation.id,
          codexTurnId: "codex-turn-live-1",
          userText: "生成一份新文档",
          status: "running",
          startedAtUtcMs: 1,
          completedAtUtcMs: null,
          errorSummary: null,
          messages: [
            {
              id: "message-live-user",
              turnId: "turn-live-1",
              role: "user",
              markdown: "生成一份新文档",
              status: "completed",
              createdAtUtcMs: 1,
            },
            {
              id: "message-live-assistant",
              turnId: "turn-live-1",
              role: "assistant",
              markdown: "正在整理资料。",
              status: "streaming",
              createdAtUtcMs: 2,
            },
          ],
          processItems: [],
        },
      ],
    };
    const liveIdentity = { liveTurnId: "turn-live-1" } as Record<
      string,
      string
    >;

    render(
      <CodexConversation
        files={replyFiles}
        {...liveIdentity}
        history={conversationHistory}
        livePrompt="生成一份新文档"
        liveAnswer="正在整理资料。"
        events={[]}
        running
        onSend={vi.fn()}
        onStop={vi.fn()}
        onResolveApproval={vi.fn()}
      />,
    );

    expect(screen.getAllByText("生成一份新文档")).toHaveLength(1);
    expect(screen.getAllByText("正在整理资料。")).toHaveLength(1);
  });

  it("shows the approval target and keeps the same request available after a failed response", async () => {
    const client = commands();
    client.startCodexTurn = vi
      .fn()
      .mockImplementation(async (_input, onEvent) => {
        onEvent({
          type: "started",
          projectId: project.id,
          conversationId: conversation.id,
          localTurnId: "turn-approval",
          codexTurnId: "codex-turn-approval",
        });
        onEvent({
          type: "approvalRequested",
          localTurnId: "turn-approval",
          requestId: "approval-7",
          itemId: "command-1",
          actionType: "command",
          targetSummary: "创建报告文件",
        });
        return {
          localTurnId: "turn-approval",
          codexTurnId: "codex-turn-approval",
          threadId: "thread-approval",
        };
      });
    client.resolveCodexApproval = vi
      .fn()
      .mockRejectedValueOnce(new Error("Codex 审批响应发送失败"))
      .mockResolvedValueOnce(undefined);
    render(<CodexPage commands={client} />);

    const composer = await screen.findByPlaceholderText(/Enter 发送/);
    fireEvent.change(composer, { target: { value: "生成报告" } });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "发送任务" })).toBeEnabled(),
    );
    fireEvent.keyDown(composer, { key: "Enter", shiftKey: false });
    expect(await screen.findByText("创建报告文件")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "允许一次" }));
    expect(client.resolveCodexApproval).toHaveBeenCalledWith(
      "approval-7",
      "accept",
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Codex 审批响应发送失败",
    );
    expect(screen.getByRole("button", { name: "允许一次" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "拒绝" }));
    expect(client.resolveCodexApproval).toHaveBeenLastCalledWith(
      "approval-7",
      "decline",
    );
    await waitFor(() =>
      expect(screen.queryByText("创建报告文件")).not.toBeInTheDocument(),
    );
  });

  it("grows the task composer through five lines and scrolls additional lines", async () => {
    render(
      <CodexConversation
        files={replyFiles}
        history={history}
        livePrompt=""
        liveAnswer=""
        events={[]}
        running={false}
        onSend={vi.fn()}
        onStop={vi.fn()}
        onResolveApproval={vi.fn()}
      />,
    );
    const input = screen.getByPlaceholderText(
      /Enter 发送/,
    ) as HTMLTextAreaElement;
    Object.defineProperty(input, "scrollHeight", {
      configurable: true,
      get: () => input.value.split("\n").length * 24,
    });

    fireEvent.change(input, { target: { value: "一\n二" } });
    await waitFor(() => expect(input.style.height).not.toBe(""));
    const twoLineHeight = Number.parseFloat(input.style.height);

    fireEvent.change(input, { target: { value: "一\n二\n三\n四\n五" } });
    await waitFor(() =>
      expect(Number.parseFloat(input.style.height)).toBeGreaterThan(
        twoLineHeight,
      ),
    );
    const fiveLineHeight = Number.parseFloat(input.style.height);
    expect(input.style.overflowY).toBe("hidden");

    fireEvent.change(input, { target: { value: "一\n二\n三\n四\n五\n六" } });
    await waitFor(() =>
      expect(Number.parseFloat(input.style.height)).toBe(fiveLineHeight),
    );
    expect(input.style.overflowY).toBe("auto");
  });

  it("keeps an in-flight turn attached to its own conversation when browsing another one", async () => {
    const second = {
      ...conversation,
      id: "conversation-2",
      title: "另一个会话",
    };
    const client: QizhiCommands = {
      ...commands(),
      listCodexConversations: vi.fn().mockResolvedValue([conversation, second]),
      readCodexConversation: vi.fn().mockImplementation(async (id: string) => ({
        conversation: id === second.id ? second : conversation,
        turns: [],
      })),
      startCodexTurn: vi.fn().mockResolvedValue({
        localTurnId: "local-running",
        codexTurnId: "turn-running",
        threadId: "thread-running",
      }),
    };
    render(<CodexPage commands={client} />);
    const composer = await screen.findByPlaceholderText(/Enter 发送/);
    fireEvent.change(composer, { target: { value: "只属于第一个会话" } });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "发送任务" })).toBeEnabled(),
    );
    fireEvent.keyDown(composer, { key: "Enter", shiftKey: false });
    expect(await screen.findByText("只属于第一个会话")).toBeInTheDocument();
    fireEvent.click(await screen.findByText("另一个会话"));
    await waitFor(() =>
      expect(screen.queryByText("只属于第一个会话")).not.toBeInTheDocument(),
    );
  });

  it("explains that local Codex must be installed instead of pretending it is ready", async () => {
    const client = commands();
    client.getCodexStatus = vi.fn().mockResolvedValue({
      installation: "missing",
      version: null,
      account: "unknown",
      sandbox: "unknown",
      server: "unavailable",
    });
    render(<CodexPage commands={client} />);

    expect(
      await screen.findByText(/未检测到本机 Codex，请先安装/),
    ).toBeInTheDocument();
    expect(
      await screen.findByPlaceholderText(/安装并登录 Codex/),
    ).toBeDisabled();
  });

  it("renames projects from the project sidebar", async () => {
    const client = commands();
    client.renameCodexProject = vi.fn().mockResolvedValue(undefined);
    render(<CodexPage commands={client} />);

    fireEvent.click(
      await screen.findByRole("button", { name: "项目操作 年度报告" }),
    );
    fireEvent.click(
      screen.getByRole("menuitem", { name: "重命名项目 年度报告" }),
    );
    const input = screen.getByLabelText("新名称");
    fireEvent.change(input, { target: { value: "2026 年度报告" } });
    fireEvent.click(screen.getByRole("button", { name: "保存名称" }));

    await waitFor(() =>
      expect(client.renameCodexProject).toHaveBeenCalledWith({
        id: project.id,
        name: "2026 年度报告",
      }),
    );
  });

  it("safely deletes the selected project and selects the next workspace", async () => {
    const nextProject = {
      ...project,
      id: "project-2",
      name: "客户方案",
      goal: "整理客户资料",
    };
    const nextConversation = {
      ...conversation,
      id: "conversation-2",
      projectId: nextProject.id,
      title: "方案讨论",
    };
    const client = commands();
    client.listCodexProjects = vi
      .fn()
      .mockResolvedValue([project, nextProject]);
    client.listCodexConversations = vi
      .fn()
      .mockImplementation(async (id) =>
        id === nextProject.id ? [nextConversation] : [conversation],
      );
    client.readCodexConversation = vi.fn().mockImplementation(async (id) => ({
      conversation:
        id === nextConversation.id ? nextConversation : conversation,
      turns: [],
    }));
    client.archiveCodexProject = vi.fn().mockResolvedValue(undefined);
    render(<CodexPage commands={client} />);

    fireEvent.click(
      await screen.findByRole("button", { name: "项目操作 年度报告" }),
    );
    fireEvent.click(
      screen.getByRole("menuitem", { name: "删除项目 年度报告" }),
    );
    expect(
      screen.getByRole("dialog", { name: "删除 Codex 项目" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "确认删除项目" }));

    await waitFor(() =>
      expect(client.archiveCodexProject).toHaveBeenCalledWith(project.id),
    );
    expect(
      await screen.findByRole("heading", { name: "方案讨论" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("年度报告")).not.toBeInTheDocument();
  });

  it("safely deletes the selected conversation and selects the next one", async () => {
    const nextConversation = {
      ...conversation,
      id: "conversation-2",
      title: "补充材料",
    };
    const client = commands();
    client.listCodexConversations = vi
      .fn()
      .mockResolvedValue([conversation, nextConversation]);
    client.readCodexConversation = vi.fn().mockImplementation(async (id) => ({
      conversation:
        id === nextConversation.id ? nextConversation : conversation,
      turns: [],
    }));
    client.archiveCodexConversation = vi.fn().mockResolvedValue(undefined);
    render(<CodexPage commands={client} />);

    fireEvent.click(
      await screen.findByRole("button", { name: "会话操作 起草报告" }),
    );
    fireEvent.click(
      screen.getByRole("menuitem", { name: "删除会话 起草报告" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "确认删除会话" }));

    await waitFor(() =>
      expect(client.archiveCodexConversation).toHaveBeenCalledWith(
        conversation.id,
      ),
    );
    expect(
      await screen.findByRole("heading", { name: "补充材料" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("起草报告")).not.toBeInTheDocument();
  });

  it("cancels deletion without archiving the project", async () => {
    const client = commands();
    client.archiveCodexProject = vi.fn().mockResolvedValue(undefined);
    render(<CodexPage commands={client} />);

    fireEvent.click(
      await screen.findByRole("button", { name: "项目操作 年度报告" }),
    );
    fireEvent.click(
      screen.getByRole("menuitem", { name: "删除项目 年度报告" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "取消删除" }));

    expect(client.archiveCodexProject).not.toHaveBeenCalled();
    expect(
      screen.queryByRole("dialog", { name: "删除 Codex 项目" }),
    ).not.toBeInTheDocument();
  });

  it("disables deletion while the project has a running turn", async () => {
    const runningProject = { ...project, status: "running" };
    const client = commands();
    client.listCodexProjects = vi.fn().mockResolvedValue([runningProject]);
    client.archiveCodexProject = vi.fn().mockResolvedValue(undefined);
    render(<CodexPage commands={client} />);

    fireEvent.click(
      await screen.findByRole("button", { name: "项目操作 年度报告" }),
    );
    expect(
      screen.getByRole("menuitem", { name: "删除项目 年度报告" }),
    ).toBeDisabled();
    expect(client.archiveCodexProject).not.toHaveBeenCalled();
  });
});
