import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { unavailableCommands, type WorkspaceEntry } from "../../lib/tauri";
import { render } from "../../test/render";
import { TodayPage } from "./TodayPage";
import { WorkspaceTime } from "./WorkspaceTime";

describe("WorkspaceTime", () => {
  const year = new Date().getFullYear();
  const midnight = new Date(year, 0, 1, 0, 3, 9).getTime();
  const previousYear = new Date(year - 1, 11, 31, 23, 59, 47).getTime();

  it("keeps today compact and exposes the complete local modification time", () => {
    render(<WorkspaceTime epoch={midnight} view="today" />);
    expect(screen.getByText("00:03")).toHaveAttribute(
      "title",
      `文件修改于 ${year}年1月1日 00:03:09`,
    );
  });

  it("shows the local date in the past list without directory support", async () => {
    const snapshot = { state: "ready" as const, files: [], clusters: [] };
    render(
      <TodayPage
        commands={{
          ...unavailableCommands,
          getTodaySnapshot: async () => snapshot,
          refreshToday: async () => snapshot,
          getRecentSnapshot: async () => ({
            ...snapshot,
            files: [
              {
                id: 1,
                canonicalPath: "D:\\报告.md",
                modifiedAtUtcMs: new Date(year, 11, 13, 14, 32).getTime(),
                sizeBytes: 10,
                source: "本机 NTFS 索引",
                status: "待分析" as const,
              },
            ],
          }),
        }}
      />,
    );
    fireEvent.click(await screen.findByRole("tab", { name: "过去" }));
    expect(await screen.findByText("12月13日 14:32")).toBeVisible();
    expect(
      screen.getByRole("columnheader", { name: "修改时间" }),
    ).toBeVisible();
  });

  it("shows a folder's latest matching change and each child's own date with evaluation off", async () => {
    const folder: WorkspaceEntry = {
      kind: "directory",
      id: "reports",
      name: "报告",
      canonicalPath: "D:\\报告",
      fileId: null,
      modifiedAtUtcMs: midnight,
      sizeBytes: 20,
      source: "本机 NTFS 索引",
      fileCount: 2,
      childDirectoryCount: 0,
      hasChildren: true,
      valueSummary: {
        valuable: 0,
        notValuable: 0,
        pending: 2,
        failed: 0,
        unsupported: 0,
      },
    };
    const snapshot = { state: "ready" as const, files: [], clusters: [] };
    const page = { queryId: "recent", totalFileCount: 2, nextCursor: null };
    render(
      <TodayPage
        commands={{
          ...unavailableCommands,
          getTodaySnapshot: async () => snapshot,
          refreshToday: async () => snapshot,
          getRecentSnapshot: async () => snapshot,
          getJevEvaluationEnabled: async () => false,
          queryTodayWorkspace: async ({ scope }) => ({
            ...page,
            queryId: scope,
            entries: scope === "recent" ? [folder] : [],
          }),
          expandTodayWorkspace: vi.fn().mockResolvedValue({
            ...page,
            entries: [midnight, previousYear].map((modifiedAtUtcMs, i) => ({
              ...folder,
              kind: "file",
              fileId: i + 1,
              id: `file-${i}`,
              name: `${i}.md`,
              canonicalPath: `D:\\报告\\${i}.md`,
              modifiedAtUtcMs,
              fileCount: 1,
              hasChildren: false,
              valueSummary: { ...folder.valueSummary, pending: 1 },
            })),
          }),
        }}
      />,
    );
    fireEvent.click(await screen.findByRole("tab", { name: "过去" }));
    expect(await screen.findByText("1月1日 00:03")).toHaveAttribute(
      "title",
      `目录内符合筛选条件的文件最近修改于 ${year}年1月1日 00:03:09`,
    );
    fireEvent.click(screen.getByRole("button", { name: "展开 报告" }));
    expect(
      await screen.findByText(`${year - 1}年12月31日 23:59`),
    ).toHaveAttribute("title", `文件修改于 ${year - 1}年12月31日 23:59:47`);
    expect(screen.getAllByText("1月1日 00:03")).toHaveLength(2);
  });
});
