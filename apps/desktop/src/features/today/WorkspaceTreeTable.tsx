import { assessmentKey, type AssessmentFile } from "./useLazyFileValues";
import type { FileValueResult, WorkspaceValueSummary } from "../../lib/tauri";
import { type FeedbackTone } from "../../components/FeedbackNotice";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";

import { FileTypeIcon } from "../../components/FileTypeIcon";
import { WorkspaceTime } from "./WorkspaceTime";
import type {
  QizhiCommands,
  WorkspaceEntry,
  WorkspacePage,
  WorkspaceQueryInput,
} from "../../lib/tauri";

type TreeRow = WorkspaceEntry & { level: number; parentId: string | null };
// Native directory IDs are non-empty. Only the root page uses a null parent.
const ROOT = "";

function flattenRows(
  entries: WorkspaceEntry[],
  children: Map<string, WorkspaceEntry[]>,
  expanded: Set<string>,
  level = 1,
  parentId: string | null = null,
): TreeRow[] {
  const rows: TreeRow[] = [];
  for (const entry of entries) {
    rows.push({ ...entry, level, parentId });
    if (entry.kind === "directory" && expanded.has(entry.id)) {
      rows.push(
        ...flattenRows(
          children.get(entry.id) ?? [],
          children,
          expanded,
          level + 1,
          entry.id,
        ),
      );
    }
  }
  return rows;
}

function flattenLoadedRows(
  entries: WorkspaceEntry[],
  children: Map<string, WorkspaceEntry[]>,
  level = 1,
  parentId: string | null = null,
): TreeRow[] {
  const rows: TreeRow[] = [];
  for (const entry of entries) {
    rows.push({ ...entry, level, parentId });
    if (entry.kind === "directory") {
      rows.push(
        ...flattenLoadedRows(
          children.get(entry.id) ?? [],
          children,
          level + 1,
          entry.id,
        ),
      );
    }
  }
  return rows;
}

function aggregateValue(
  entry: WorkspaceEntry,
  valueMode: "automatic" | "manual" | "off",
) {
  if (valueMode === "off") return "未启用";
  const value = entry.valueSummary;
  if (value.pending === entry.fileCount) {
    return `${value.pending} 项${valueMode === "manual" ? "待手动评估" : "待评估"}`;
  }
  const pieces = [
    value.valuable ? `${value.valuable} 有价值` : "",
    value.notValuable ? `${value.notValuable} 低价值` : "",
    value.pending
      ? `${value.pending} ${valueMode === "manual" ? "待手动评估" : "待评估"}`
      : "",
    value.failed ? `${value.failed} 失败` : "",
    value.unsupported ? `${value.unsupported} 不评估` : "",
  ].filter(Boolean);
  return pieces.join(" · ") || "不评估";
}

const DOCUMENT_EXTENSIONS = new Set([
  "txt",
  "md",
  "markdown",
  "csv",
  "tsv",
  "pdf",
  "doc",
  "docx",
  "odt",
  "rtf",
  "xls",
  "xlsx",
  "ods",
  "ppt",
  "pptx",
  "odp",
]);
const IMAGE_EXTENSIONS = new Set([
  "jpg",
  "jpeg",
  "png",
  "webp",
  "tif",
  "tiff",
  "gif",
]);

function extension(path: string) {
  const name = path.replace(/\\/g, "/").split("/").pop() ?? path;
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

function isDocument(path: string) {
  return DOCUMENT_EXTENSIONS.has(extension(path));
}

function isImage(path: string) {
  return IMAGE_EXTENSIONS.has(extension(path));
}

function fileValue(
  entry: WorkspaceEntry,
  valueMode: "automatic" | "manual" | "off",
) {
  if (isImage(entry.canonicalPath)) {
    return { label: "图片 · 不评估", className: "status-unsupported" };
  }
  if (!isDocument(entry.canonicalPath)) {
    return { label: "不评估", className: "status-unsupported" };
  }
  if (entry.valueSummary.valuable) {
    return { label: "有价值", className: "status-valuable" };
  }
  if (entry.valueSummary.notValuable) {
    return { label: "低价值", className: "status-low" };
  }
  if (entry.valueSummary.failed) {
    return { label: "评估失败", className: "status-error" };
  }
  if (entry.valueSummary.unsupported) {
    return { label: "无法解析", className: "status-unsupported" };
  }
  return {
    label:
      valueMode === "off"
        ? "未启用"
        : valueMode === "manual"
          ? "待手动评估"
          : "待评估",
    className: "status-pending",
  };
}

function SelectionCheckbox({
  label,
  checked,
  indeterminate,
  disabled,
  onChange,
}: {
  label: string;
  checked: boolean;
  indeterminate: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = indeterminate;
  }, [indeterminate]);
  return (
    <input
      aria-label={label}
      checked={checked}
      disabled={disabled}
      onChange={(event) => onChange(event.currentTarget.checked)}
      onClick={(event) => event.stopPropagation()}
      ref={ref}
      type="checkbox"
    />
  );
}

export function WorkspaceTreeTable({
  commands,
  view,
  page,
  selectedFileIds,
  selectedDirectoryIds,
  disabled,
  onFileSelection,
  onDirectorySelection,
  onFileContextMenu,
  onOpenFile,
  onUploadFile,
  onNotice,
  valueMode,
  values,
  onCandidates,
  onExpandedChange,
}: {
  commands: QizhiCommands;
  view: WorkspaceQueryInput["scope"];
  page: WorkspacePage;
  selectedFileIds: Set<number>;
  selectedDirectoryIds: Set<string>;
  disabled: boolean;
  onFileSelection: (id: number, checked: boolean) => void;
  onDirectorySelection: (id: string, checked: boolean) => void;
  onFileContextMenu: (
    id: number,
    x: number,
    y: number,
    file: WorkspaceEntry,
  ) => void;
  onOpenFile: (id: number) => void;
  onUploadFile: (id: number, file: WorkspaceEntry) => void;
  onExpandedChange: (expanded: boolean) => void;
  onNotice: (message: string, tone?: FeedbackTone) => void;
  valueMode: "automatic" | "manual" | "off";
  values: ReadonlyMap<string, FileValueResult>;
  onCandidates: (files: AssessmentFile[]) => void;
}) {
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [children, setChildren] = useState<Map<string, WorkspaceEntry[]>>(
    new Map(),
  );
  const [nextCursors, setNextCursors] = useState<Map<string, number | null>>(
    new Map(),
  );
  const [loading, setLoading] = useState<Set<string>>(new Set());
  const [errors, setErrors] = useState<Map<string, string>>(new Map());
  const rootEntries = useMemo(
    () =>
      children.has(ROOT)
        ? [...page.entries, ...children.get(ROOT)!]
        : page.entries,
    [page.entries, children],
  );
  const rootCursor = nextCursors.has(ROOT)
    ? nextCursors.get(ROOT)
    : page.nextCursor;
  const rows = useMemo(
    () => flattenRows(rootEntries, children, expanded),
    [children, expanded, rootEntries],
  );
  const allLoadedRows = useMemo(
    () => flattenLoadedRows(rootEntries, children),
    [children, rootEntries],
  );
  const parentById = useMemo(
    () => new Map(allLoadedRows.map((row) => [row.id, row.parentId])),
    [allLoadedRows],
  );

  useEffect(() => {
    onCandidates(
      rows.flatMap((row) =>
        row.kind === "file" &&
        row.fileId !== null &&
        row.valueSummary.pending &&
        isDocument(row.canonicalPath)
          ? [{ id: row.fileId, modifiedAtUtcMs: row.modifiedAtUtcMs }]
          : [],
      ),
    );
    return () => onCandidates([]);
  }, [rows, onCandidates]);
  const summaries = useMemo(() => {
    const updated = new Map<string, WorkspaceValueSummary>();
    const byId = new Map(allLoadedRows.map((r) => [r.id, r]));
    for (const row of allLoadedRows) {
      if (row.fileId === null || !row.valueSummary.pending) continue;
      const value = values.get(
        assessmentKey({ id: row.fileId, modifiedAtUtcMs: row.modifiedAtUtcMs }),
      );
      if (!value) continue;
      const key = {
        有价值: "valuable",
        低价值: "notValuable",
        无法解析: "unsupported",
        评估失败: "failed",
        待分析: "pending",
      }[value.status] as keyof WorkspaceValueSummary;
      if (!key || key === "pending") continue;
      let item: TreeRow | undefined = row;
      while (item) {
        const summary = updated.get(item.id) ?? { ...item.valueSummary };
        if (summary.pending > 0) {
          summary.pending--;
          summary[key]++;
        }
        updated.set(item.id, summary);
        item = item.parentId ? byId.get(item.parentId) : undefined;
      }
    }
    return updated;
  }, [values, allLoadedRows]);

  function coveredBySelectedDirectory(row: TreeRow) {
    let parent = row.parentId;
    while (parent) {
      if (selectedDirectoryIds.has(parent)) return true;
      parent = parentById.get(parent) ?? null;
    }
    return false;
  }

  function isDescendantOf(row: TreeRow, directoryId: string) {
    let parent = row.parentId;
    while (parent) {
      if (parent === directoryId) return true;
      parent = parentById.get(parent) ?? null;
    }
    return false;
  }

  function hasSelectedDescendant(row: TreeRow) {
    if (
      row.kind !== "directory" ||
      (!selectedDirectoryIds.size && !selectedFileIds.size)
    )
      return false;
    return allLoadedRows.some(
      (candidate) =>
        candidate.id !== row.id &&
        isDescendantOf(candidate, row.id) &&
        (candidate.kind === "directory"
          ? selectedDirectoryIds.has(candidate.id)
          : candidate.fileId != null && selectedFileIds.has(candidate.fileId)),
    );
  }

  function selectDirectory(row: TreeRow, checked: boolean) {
    onDirectorySelection(row.id, checked);
    if (!checked) return;
    for (const candidate of allLoadedRows) {
      if (!isDescendantOf(candidate, row.id)) continue;
      if (
        candidate.kind === "directory" &&
        selectedDirectoryIds.has(candidate.id)
      ) {
        onDirectorySelection(candidate.id, false);
      } else if (
        candidate.kind === "file" &&
        candidate.fileId != null &&
        selectedFileIds.has(candidate.fileId)
      ) {
        onFileSelection(candidate.fileId, false);
      }
    }
  }

  // The parent keys the tree by queryId, so a new query gets fresh state.

  async function loadDirectory(directoryId: string, cursor = 0) {
    if (!commands.expandTodayWorkspace) return;
    setLoading((current) => new Set(current).add(directoryId));
    setErrors((current) => {
      const next = new Map(current);
      next.delete(directoryId);
      return next;
    });
    try {
      const result = await commands.expandTodayWorkspace(
        page.queryId,
        directoryId === ROOT ? null : directoryId,
        cursor,
      );
      setChildren((current) => {
        const next = new Map(current);
        next.set(
          directoryId,
          cursor === 0
            ? result.entries
            : [...(next.get(directoryId) ?? []), ...result.entries],
        );
        return next;
      });
      setNextCursors((current) =>
        new Map(current).set(directoryId, result.nextCursor),
      );
    } catch (error) {
      const message =
        error instanceof Error && error.message
          ? error.message
          : "无法展开该目录，请重试。";
      setErrors((current) => new Map(current).set(directoryId, message));
      onNotice(message, "error");
    } finally {
      setLoading((current) => {
        const next = new Set(current);
        next.delete(directoryId);
        return next;
      });
    }
  }

  async function toggleDirectory(entry: WorkspaceEntry) {
    onExpandedChange(
      !expanded.has(entry.id) ||
        rootEntries.some(
          (root) => root.id !== entry.id && expanded.has(root.id),
        ),
    );
    if (expanded.has(entry.id)) {
      setExpanded((current) => {
        const next = new Set(current);
        next.delete(entry.id);
        return next;
      });
      return;
    }
    setExpanded((current) => new Set(current).add(entry.id));
    if (!children.has(entry.id)) await loadDirectory(entry.id);
  }

  async function openDirectory(entry: WorkspaceEntry) {
    if (!commands.openTodayWorkspaceDirectory) return;
    try {
      await commands.openTodayWorkspaceDirectory(page.queryId, entry.id);
    } catch {
      onNotice("无法打开该目录，它可能已移动或刚被排除。", "error");
    }
  }

  return (
    <div className="file-table-wrap workspace-tree-wrap">
      <table className="file-table workspace-tree-table" data-view={view}>
        <thead>
          <tr>
            <th scope="col" aria-label="选择" />
            <th scope="col">文件或目录</th>
            <th scope="col">修改时间</th>
            <th scope="col">来源</th>
            <th scope="col">
              {valueMode === "manual" ? "手动评估" : "价值评估"}
            </th>
            <th scope="col">操作</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const entry = {
              ...row,
              valueSummary: summaries.get(row.id) ?? row.valueSummary,
            };
            const isDirectory = entry.kind === "directory";
            const fileId = entry.fileId;
            const value = fileValue(entry, valueMode);
            const covered = coveredBySelectedDirectory(entry);
            const directlySelected = isDirectory
              ? selectedDirectoryIds.has(entry.id)
              : fileId != null && selectedFileIds.has(fileId);
            const partiallySelected =
              isDirectory &&
              !covered &&
              !directlySelected &&
              hasSelectedDescendant(entry);
            return (
              <tr
                aria-level={entry.level}
                aria-expanded={isDirectory ? expanded.has(entry.id) : undefined}
                className={isDirectory ? "workspace-directory-row" : undefined}
                key={entry.id}
                onContextMenu={(event) => {
                  if (isDirectory || fileId == null || disabled) return;
                  event.preventDefault();
                  onFileContextMenu(
                    fileId,
                    event.clientX,
                    event.clientY,
                    entry,
                  );
                }}
              >
                <td>
                  <SelectionCheckbox
                    label={`选择 ${entry.name}`}
                    checked={covered || directlySelected}
                    indeterminate={partiallySelected}
                    disabled={disabled || covered}
                    onChange={(checked) =>
                      isDirectory
                        ? selectDirectory(entry, checked)
                        : fileId != null
                          ? onFileSelection(fileId, checked)
                          : undefined
                    }
                  />
                </td>
                <td className="file-title" title={entry.canonicalPath}>
                  <div
                    className="workspace-name-cell"
                    style={{ "--tree-level": entry.level } as CSSProperties}
                  >
                    {isDirectory ? (
                      <button
                        aria-label={`${expanded.has(entry.id) ? "收起" : "展开"} ${entry.name}`}
                        className="tree-expander"
                        disabled={loading.has(entry.id)}
                        onClick={() => void toggleDirectory(entry)}
                        type="button"
                      >
                        {loading.has(entry.id)
                          ? "…"
                          : expanded.has(entry.id)
                            ? "⌄"
                            : "›"}
                      </button>
                    ) : (
                      <span className="tree-expander-spacer" />
                    )}
                    {isDirectory ? (
                      <span
                        aria-hidden="true"
                        className="workspace-folder-icon"
                      >
                        ▰
                      </span>
                    ) : (
                      <FileTypeIcon path={entry.canonicalPath} />
                    )}
                    <strong>{entry.name}</strong>
                    {isDirectory ? (
                      <small>{entry.fileCount} 个文件</small>
                    ) : null}
                  </div>
                  {errors.has(entry.id) ? (
                    <button
                      className="tree-inline-error"
                      title={errors.get(entry.id)}
                      onClick={() => void loadDirectory(entry.id)}
                      type="button"
                    >
                      重新读取目录
                    </button>
                  ) : null}
                </td>
                <td>
                  <WorkspaceTime
                    view={view}
                    epoch={entry.modifiedAtUtcMs}
                    directory={isDirectory}
                  />
                </td>
                <td className="source-cell">{entry.source}</td>
                <td>
                  {isDirectory ? (
                    <span
                      className="directory-value-summary"
                      title={aggregateValue(entry, valueMode)}
                    >
                      {aggregateValue(entry, valueMode)}
                    </span>
                  ) : (
                    <span className={`value-tag ${value.className}`}>
                      {value.label}
                    </span>
                  )}
                </td>
                <td>
                  <div className="row-actions">
                    <button
                      className="row-open"
                      onClick={() =>
                        isDirectory
                          ? void openDirectory(entry)
                          : fileId != null
                            ? onOpenFile(fileId)
                            : undefined
                      }
                      type="button"
                    >
                      <span>{isDirectory ? "打开目录" : "打开"}</span>
                      <svg viewBox="0 0 12 12" aria-hidden="true">
                        <path d="m4.5 2.5 3.5 3.5-3.5 3.5" />
                      </svg>
                    </button>
                    {!isDirectory &&
                    fileId != null &&
                    isImage(entry.canonicalPath) ? (
                      <button
                        className="row-upload"
                        onClick={() => onUploadFile(fileId, entry)}
                        type="button"
                      >
                        上传
                      </button>
                    ) : null}
                  </div>
                </td>
              </tr>
            );
          })}
          {[...nextCursors.entries()].map(([directoryId, cursor]) =>
            cursor == null || !expanded.has(directoryId) ? null : (
              <tr className="workspace-load-more" key={`${directoryId}-more`}>
                <td colSpan={6}>
                  <button
                    disabled={loading.has(directoryId)}
                    onClick={() => void loadDirectory(directoryId, cursor)}
                    type="button"
                  >
                    {loading.has(directoryId) ? "正在加载…" : "加载更多"}
                  </button>
                </td>
              </tr>
            ),
          )}
          {rootCursor != null && commands.expandTodayWorkspace ? (
            <tr className="workspace-load-more">
              <td colSpan={6}>
                <button
                  disabled={loading.has(ROOT)}
                  type="button"
                  onClick={() => void loadDirectory(ROOT, rootCursor)}
                >
                  {loading.has(ROOT) ? "正在加载…" : "加载更多文件"}
                </button>
              </td>
            </tr>
          ) : null}
        </tbody>
      </table>
    </div>
  );
}
