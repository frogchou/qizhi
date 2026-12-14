import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { render } from "../../test/render";
import {
  unavailableCommands,
  type QizhiCommands,
  type WorkspacePage,
} from "../../lib/tauri";
import { TodayPage } from "./TodayPage";

function page(queryId: string, ...names: string[]): WorkspacePage {
  return {
    queryId,
    totalFileCount: names.length,
    nextCursor: null,
    entries: names.map((name, i) => ({
      name,
      id: "f:" + i,
      kind: "file",
      canonicalPath: "D:\\工作\\" + name,
      fileId: i + 1,
      modifiedAtUtcMs: Date.now(),
      sizeBytes: 120,
      source: "本机 NTFS 索引",
      fileCount: 1,
      childDirectoryCount: 0,
      hasChildren: false,
      valueSummary: {
        valuable: 0,
        notValuable: 0,
        pending: 1,
        failed: 0,
        unsupported: 0,
      },
    })),
  };
}

function desktop() {
  let complete!: () => void;
  let preview!: () => void;
  const waiting = new Promise<void>((resolve) => {
    complete = resolve;
  });
  const client: QizhiCommands = {
    ...unavailableCommands,
    desktopPlatform: "windows",
    getTodaySnapshot: vi.fn(() => new Promise<never>(() => {})),
    getRecentSnapshot: vi.fn(() => new Promise<never>(() => {})),
    getJevEvaluationEnabled: async () => false,
    openFile: vi.fn().mockResolvedValue(undefined),
    queryTodayWorkspace: vi.fn(async ({ scope }) =>
      scope === "today"
        ? page("today", "今日方案.md")
        : page("past", "上周周报.md"),
    ),
    syncWorkspaceIndex: vi.fn((_scope, onPreview) => {
      preview = onPreview;
      return waiting;
    }),
  };
  return { client, complete, showPreview: () => preview() };
}

describe("Windows workspace loading", () => {
  it("lets the user open cached files before the scan or any full snapshot finishes", async () => {
    const { client, complete } = desktop();
    render(<TodayPage commands={client} />);
    expect(await screen.findByText("今日方案.md")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "打开" }));
    expect(client.openFile).toHaveBeenCalledWith(1);
    expect(client.getTodaySnapshot).not.toHaveBeenCalled();
    expect(client.syncWorkspaceIndex).toHaveBeenCalledTimes(1);
    await act(async () => complete());
  });

  it("shows early results before completion and never says an unfinished empty scan found nothing", async () => {
    const { client, complete, showPreview } = desktop();
    client.queryTodayWorkspace = vi
      .fn()
      .mockResolvedValueOnce(page("empty"))
      .mockResolvedValueOnce(page("partial", "预览.md"))
      .mockResolvedValue(page("final", "已更新.md"));
    render(<TodayPage commands={client} />);
    expect(await screen.findByText(/正在查找今天/)).toBeVisible();
    expect(screen.queryByText(/没有发现/)).toBeNull();
    act(showPreview);
    expect(await screen.findByText("预览.md")).toBeVisible();
    await act(async () => complete());
    expect(await screen.findByText("已更新.md")).toBeVisible();
    expect(screen.queryByText("预览.md")).toBeNull();
  });

  it("preserves active selection and avoids duplicate syncs on a quick return from past", async () => {
    const { client, complete } = desktop();
    render(<TodayPage commands={client} />);
    fireEvent.click(await screen.findByRole("tab", { name: "过去" }));
    expect(await screen.findByText("上周周报.md")).toBeVisible();
    expect(screen.queryByText("今日方案.md")).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "今日" }));
    const checkbox = await screen.findByLabelText("选择 今日方案.md");
    fireEvent.click(checkbox);
    await act(async () => complete());
    await waitFor(() =>
      expect(screen.getByLabelText("选择 今日方案.md")).toBeChecked(),
    );
    expect(client.syncWorkspaceIndex).toHaveBeenCalledTimes(1);
    expect(client.getRecentSnapshot).not.toHaveBeenCalled();
  });

  it("appends the next root page on demand without replacing the first page", async () => {
    const { client } = desktop();
    client.queryTodayWorkspace = vi.fn().mockResolvedValue({
      ...page("root", "第一页.md"),
      totalFileCount: 2,
      nextCursor: 1,
    });
    client.expandTodayWorkspace = vi.fn().mockResolvedValue({
      ...page("root", "第二页.md"),
      entries: [
        { ...page("root", "第二页.md").entries[0], id: "f:2", fileId: 2 },
      ],
    });
    render(<TodayPage commands={client} />);
    fireEvent.click(
      await screen.findByRole("button", { name: "加载更多文件" }),
    );
    expect(await screen.findByText("第二页.md")).toBeVisible();
    expect(screen.getByText("第一页.md")).toBeVisible();
    expect(client.expandTodayWorkspace).toHaveBeenCalledWith("root", null, 1);
    expect(screen.queryByRole("button", { name: "加载更多文件" })).toBeNull();
  });

  it("keeps the cache when sync fails, allows retry and shows current results", async () => {
    const { client } = desktop();
    client.syncWorkspaceIndex = vi
      .fn()
      .mockRejectedValueOnce("索引服务暂不可用")
      .mockResolvedValue(undefined);
    client.queryTodayWorkspace = vi
      .fn()
      .mockResolvedValueOnce(page("a", "旧版.md"))
      .mockResolvedValue(page("b", "新版.md"));
    render(<TodayPage commands={client} />);
    expect(await screen.findByText("旧版.md")).toBeVisible();
    expect(await screen.findByText(/索引服务暂不可用/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "刷新列表" }));
    expect(await screen.findByText("新版.md")).toBeVisible();
    expect(screen.queryByText(/索引服务暂不可用/)).toBeNull();
  });
});
