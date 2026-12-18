import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import App from "../App";
import { unavailableCommands, type QizhiCommands } from "../lib/tauri";
import { saveStudioSettings } from "../features/factory/studio-client";

afterEach(() => vi.unstubAllGlobals());

function mainMenu() {
  return within(screen.getByRole("navigation", { name: "主导航" }));
}

describe("App", () => {
  it("renders the Qizhi product name", () => {
    render(<App />);

    expect(screen.getByText("栖知")).toBeInTheDocument();
    expect(screen.getAllByRole("navigation")[0]).toHaveTextContent("今日");
    expect(screen.getAllByRole("navigation")[0]).toHaveTextContent("知识库");
    expect(mainMenu().queryByRole("button", { name: "Codex 工作" })).toBeNull();
    expect(mainMenu().queryByRole("button", { name: "智能体装配" })).toBeNull();
    expect(screen.getAllByRole("navigation")[0]).toHaveTextContent("设置");
  });

  it("follows the saved independent studio setting without hiding the factory", async () => {
    const initial = {
      mode: "live",
      endpoint: "https://studio.example.test",
      hasToken: true,
    };
    let settings = initial;
    vi.stubGlobal("__TAURI_INTERNALS__", {
      invoke: async (command: string, args?: { input: { mode: string } }) => {
        if (command === "assembly_save_settings")
          settings = { ...settings, mode: args!.input.mode };
        if (
          command === "assembly_get_settings" ||
          command === "assembly_save_settings"
        )
          return settings;
        return null;
      },
    });
    render(<App />);
    const menu = mainMenu();
    expect(
      await menu.findByRole("button", { name: "智能体装配" }),
    ).toBeVisible();
    await saveStudioSettings({ ...initial, mode: "demo", token: "" });
    await waitFor(() =>
      expect(menu.queryByRole("button", { name: "智能体装配" })).toBeNull(),
    );
    expect(menu.getByRole("button", { name: "智能工厂" })).toBeVisible();
    await saveStudioSettings({ ...initial, mode: "live", token: "" });
    expect(
      await menu.findByRole("button", { name: "智能体装配" }),
    ).toBeVisible();
    expect(menu.queryByRole("button", { name: "Codex 工作" })).toBeNull();
  });

  it("checks for the local Codex program independently of login and reacts to installation changes", async () => {
    const isCodexInstalled = vi
      .fn()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true)
      .mockResolvedValue(false);
    const getCodexStatus = vi.fn().mockRejectedValue(new Error("需要登录"));
    const commands = {
      ...unavailableCommands,
      isCodexInstalled,
      getCodexStatus,
    };
    render(<App commands={commands} />);
    const menu = mainMenu();
    await waitFor(() => expect(isCodexInstalled).toHaveBeenCalledTimes(1));
    expect(getCodexStatus).not.toHaveBeenCalled();
    expect(menu.queryByRole("button", { name: "Codex 工作" })).toBeNull();
    fireEvent(window, new Event("focus"));
    expect(
      await menu.findByRole("button", { name: "Codex 工作" }),
    ).toBeVisible();
    expect(getCodexStatus).not.toHaveBeenCalled();
    fireEvent.click(menu.getByRole("button", { name: "设置" }));
    const settings = within(
      screen.getByRole("navigation", { name: "设置分类" }),
    );
    fireEvent.click(settings.getByRole("button", { name: "Codex 工作" }));
    fireEvent.click(screen.getByRole("button", { name: "重新检测" }));
    await waitFor(() =>
      expect(menu.queryByRole("button", { name: "Codex 工作" })).toBeNull(),
    );
    expect(settings.getByRole("button", { name: "Codex 工作" })).toBeVisible();
  });

  it("uses a fixed workspace shell for the knowledge conversation", () => {
    const { container } = render(<App />);

    fireEvent.click(screen.getByRole("button", { name: "知识库" }));

    expect(
      container.querySelector(".workspace.knowledge-workspace-shell"),
    ).toBeInTheDocument();
  });

  it("offers quick local search on macOS only", async () => {
    const searchLocalFiles = vi
      .fn()
      .mockResolvedValue({ files: [], nextCursor: null, coverage: [] });
    const windows = render(
      <App
        commands={{
          ...unavailableCommands,
          desktopPlatform: "windows",
          searchLocalFiles,
        }}
      />,
    );
    expect(
      screen.queryByRole("button", { name: "快速查找" }),
    ).not.toBeInTheDocument();
    windows.unmount();
    render(
      <App
        commands={{
          ...unavailableCommands,
          desktopPlatform: "macos",
          searchLocalFiles,
        }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "快速查找" }));
    expect(
      screen.getByRole("searchbox", { name: "查找文件名或路径" }),
    ).toBeVisible();
    await waitFor(() =>
      expect(searchLocalFiles).toHaveBeenCalledWith({
        query: "",
        cursor: null,
      }),
    );
  });

  it("keeps the knowledge conversation and selected resources while navigating inside the app", async () => {
    const commands: QizhiCommands = {
      ...unavailableCommands,
      listRagflowDatasets: vi
        .fn()
        .mockResolvedValue([
          { id: "dataset-1", name: "公司知识库", description: "公司资料" },
        ]),
      listRagflowAgents: vi
        .fn()
        .mockResolvedValue([
          { id: "agent-1", name: "公司助手", description: "资料问答" },
        ]),
      queryRagflowKnowledge: vi.fn().mockResolvedValue({
        chunks: [],
        retrievalError: null,
        agentResults: [
          {
            agentId: "agent-1",
            answer: "这是本次应用会话中的回答。",
            error: null,
          },
        ],
      }),
    };
    const { container } = render(<App commands={commands} />);

    fireEvent.click(screen.getByRole("button", { name: "知识库" }));
    await screen.findByText("公司知识库");
    fireEvent.click(screen.getByText("知识库（0）"));
    fireEvent.click(screen.getByLabelText("公司知识库"));
    fireEvent.click(screen.getByText("Agents（0）"));
    fireEvent.click(screen.getByLabelText("公司助手"));
    fireEvent.change(screen.getByLabelText("询问你的工作知识库"), {
      target: { value: "今年多大岁数？" },
    });
    fireEvent.click(screen.getByRole("button", { name: "发送问题" }));
    expect(
      await screen.findByText("这是本次应用会话中的回答。"),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "今日" }));
    expect(container.querySelector(".knowledge-page")).toHaveAttribute(
      "style",
      "display: none;",
    );
    fireEvent.click(screen.getByRole("button", { name: "知识库" }));

    await waitFor(() => {
      expect(screen.getByLabelText("公司知识库")).toBeChecked();
      expect(screen.getByLabelText("公司助手")).toBeChecked();
    });
    expect(screen.getAllByText("今年多大岁数？")).toHaveLength(2);
    expect(screen.getByText("这是本次应用会话中的回答。")).toBeInTheDocument();
  });
});
