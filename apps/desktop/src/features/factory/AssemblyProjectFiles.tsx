import { useEffect, useRef, useState } from "react";
import { ControlIcon } from "../../components/ControlIcon";
import { Modal, type useAction } from "./FactoryControls";
import { SourceViewer } from "./AssemblyTrials";
import { factoryApi } from "./factory-client";
import { useFactoryRead } from "./factory-feed";
import { bytes, errorText, when } from "./factory-model";
import type { Candidate } from "./assembly-model";
import {
  prepareProjectFiles,
  projectPath,
  serverDirectory,
  validWorkspace,
  type ImportReceipt,
  type ProjectFile,
  type ProjectImport,
  type ProjectWorkspace,
  type SkippedFile,
} from "./assembly-project-files";

function ProjectPreview({
  draftId,
  file,
}: {
  draftId: string;
  file: ProjectFile;
}) {
  const [result, setResult] = useState<
    { content: string } | { error: string } | null
  >(null);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let current = true;
    async function preview() {
      const result = await factoryApi.post<{ path: string; content: string }>(
        `${projectPath(draftId)}/read`,
        { path: file.path },
      );
      if (!current) return;
      if (result?.path !== file.path || typeof result.content !== "string")
        throw Error("中台返回的文件与选择不符，请刷新项目文件。");
      const data = new TextEncoder().encode(result.content);
      const digest = new Uint8Array(
        await crypto.subtle.digest("SHA-256", data),
      );
      const hex = Array.from(digest, (b) =>
        b.toString(16).padStart(2, "0"),
      ).join("");
      if (hex !== file.sha256.toLowerCase() || data.length !== file.bytes)
        throw Error("文件内容已有变化，请刷新项目文件后查看。");
      if (current) setResult({ content: result.content });
    }
    void preview().catch((error) => {
      if (current) setResult({ error: errorText(error) });
    });
    return () => {
      current = false;
    };
  }, [draftId, file.path, file.sha256, file.bytes, attempt]);
  return (
    <section className="studio-project-preview" aria-label="文件预览">
      <h3>{file.path}</h3>
      {!result ? (
        <p role="status">正在读取文件…</p>
      ) : "content" in result ? (
        <pre className="assembly-code" tabIndex={0}>
          {result.content || "空文件"}
        </pre>
      ) : (
        <div>
          <p role="alert">{result.error}</p>
          <button
            type="button"
            className="ui-action ui-small"
            onClick={() => {
              setResult(null);
              retry((n) => n + 1);
            }}
          >
            重新读取文件
          </button>
        </div>
      )}
    </section>
  );
}

export function AssemblyProjectFiles({
  id,
  revision,
  refresh,
  imported,
  candidates,
  writable,
  action,
  onCreate,
  onImport,
  onRefresh,
  onClose,
}: {
  id: string;
  revision: number;
  refresh: string;
  imported: ImportReceipt | null;
  candidates: Candidate[];
  writable: boolean;
  action: ReturnType<typeof useAction>;
  onCreate: () => Promise<void>;
  onImport: (source: ProjectImport, revision: number) => Promise<ImportReceipt>;
  onRefresh: () => void;
  onClose: () => void;
}) {
  const read = useFactoryRead<ProjectWorkspace>(
    id ? projectPath(id) : null,
    refresh,
  );
  const fetched = validWorkspace(read.data, id) ? read.data : null;
  const receipt = imported?.draftId === id ? imported : null;
  const workspace =
    receipt && (!fetched || receipt.revision > fetched.revision)
      ? receipt
      : fetched;
  const [showServer, setShowServer] = useState(false);
  const [chosenRoot, setChosenRoot] = useState("");
  const [subdir, setSubdir] = useState("");
  const [selectedPath, setSelectedPath] = useState("");
  const [source, setSource] = useState<Candidate | null>(null);
  const [report, setReport] = useState<{
    message: string;
    skipped: SkippedFile[];
  } | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const current = candidates.find((item) => item.id === workspace?.candidateId);
  const allowed = workspace?.importRoots ?? [];
  const root = allowed.includes(chosenRoot) ? chosenRoot : (allowed[0] ?? "");
  const selected = workspace?.files.find((file) => file.path === selectedPath);
  const invalid = Boolean(read.data && !fetched);
  const canImport =
    writable &&
    !action.busy &&
    (!id || (workspace?.revision === revision && !read.error && !invalid));

  async function importFiles(source: ProjectImport, skipped: SkippedFile[]) {
    setReport(skipped.length ? { message: "本机目录已检查。", skipped } : null);
    const result = await onImport(source, workspace?.revision ?? 0);
    const omissions = [...skipped, ...(result.skipped ?? [])];
    setReport({
      message:
        "导入已完成，项目共有 " +
        result.files.filter((file) => file.kind === "input").length +
        " 个资料文件。",
      skipped: omissions,
    });
  }
  function importLocal(selection: File[]) {
    if (!selection.length || !canImport) return;
    void action.run(async () => {
      setReport(null);
      const { files, skipped } = await prepareProjectFiles(
        selection,
        workspace?.files ?? [],
      );
      if (!files.length) {
        setReport({ message: "所选目录中没有可导入的文本文件。", skipped });
        return;
      }
      await importFiles({ files }, skipped);
    });
  }
  return (
    <Modal
      title="项目工作区"
      onClose={onClose}
      closeDisabled={action.busy}
      wide
    >
      <div className="studio-project-files" aria-busy={action.busy}>
        {id && (
          <div className="studio-project-heading">
            <dl>
              <div>
                <dt>中台项目目录</dt>
                <dd>
                  {workspace?.location ||
                    (read.loading ? "正在读取…" : "暂时无法读取")}
                </dd>
              </div>
              {workspace && (
                <div>
                  <dt>当前生成版本</dt>
                  <dd>
                    {current && (
                      <span>
                        {current.config.displayName || current.agentId} · v
                        {current.version} · {when(current.createdAt)}
                      </span>
                    )}
                    <code>{workspace.candidateId || "尚未生成"}</code>
                  </dd>
                </div>
              )}
            </dl>
            <div className="studio-actions">
              <button
                type="button"
                className="ui-action ui-small"
                disabled={action.busy}
                onClick={() => {
                  read.retry();
                  onRefresh();
                }}
              >
                刷新项目文件
              </button>
              {current && (
                <button
                  type="button"
                  className="ui-action ui-small"
                  onClick={() => setSource(current)}
                >
                  对比生成源码
                </button>
              )}
            </div>
          </div>
        )}
        {(read.error || invalid) && (
          <p role="alert">
            {read.error || "中台返回的项目目录不完整，请刷新项目文件。"}
          </p>
        )}
        {!id && (
          <p className="live-subtle">
            首次导入会在中台建立项目。下次选择同一智能体与版本，即可继续装配。
          </p>
        )}

        <div className="studio-actions">
          <button
            type="button"
            className="ui-action ui-primary"
            disabled={!canImport}
            onClick={() => picker.current?.click()}
          >
            <ControlIcon name="folder" /> 导入本机目录
          </button>
          <input
            type="file"
            multiple
            hidden
            aria-label="选择本机项目目录"
            ref={(el) => {
              picker.current = el;
              el?.setAttribute("webkitdirectory", "");
            }}
            onChange={(event) => {
              const selection = Array.from(event.currentTarget.files ?? []);
              event.currentTarget.value = "";
              importLocal(selection);
            }}
          />
          <button
            type="button"
            className="ui-action"
            aria-expanded={showServer}
            disabled={!canImport}
            onClick={() => {
              if (!id && !showServer)
                void action.run(async () => {
                  await onCreate();
                  setShowServer(true);
                });
              else setShowServer((open) => !open);
            }}
          >
            导入 219 目录
          </button>
        </div>
        <p className="live-subtle">
          支持 Skill、源码和参考资料等 UTF-8 文本。每个项目最多 32
          个资料文件，单个 64 KiB，合计 192 KiB。同名路径会更新已有资料。
        </p>
        {showServer && workspace && (
          <form
            className="studio-project-server"
            onSubmit={(event) => {
              event.preventDefault();
              if (canImport && root)
                void action.run(async () => {
                  const serverPath = serverDirectory(root, subdir);
                  await importFiles({ serverPath }, []);
                });
            }}
          >
            {allowed.length ? (
              <>
                <label className="assembly-field">
                  219 允许导入的根目录
                  <select
                    value={root}
                    disabled={!canImport}
                    onChange={(event) => {
                      setChosenRoot(event.target.value);
                      setSubdir("");
                    }}
                  >
                    {allowed.map((item) => (
                      <option key={item} value={item}>
                        {item}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="assembly-field">
                  子目录（可选）
                  <input
                    value={subdir}
                    disabled={!canImport}
                    onChange={(event) => setSubdir(event.target.value)}
                    placeholder="例如 skills/image-upload"
                  />
                </label>
                <button
                  type="submit"
                  className="ui-action ui-small"
                  disabled={!canImport}
                >
                  导入所选目录
                </button>
              </>
            ) : (
              <p>219 尚未配置允许导入的根目录。可使用「导入本机目录」。</p>
            )}
          </form>
        )}
        {report && (
          <div className="studio-project-report">
            <p role="status">{report.message}</p>
            {report.skipped.length > 0 && (
              <details>
                <summary>已跳过 {report.skipped.length} 项</summary>
                <ul>
                  {report.skipped.slice(0, 100).map((item, i) => (
                    <li key={i}>
                      {item.path} · {item.reason}
                    </li>
                  ))}
                </ul>
                {report.skipped.length > 100 && (
                  <p>另有 {report.skipped.length - 100} 项未列出。</p>
                )}
              </details>
            )}
          </div>
        )}
        {workspace && (
          <div className="studio-project-browser">
            {(["input", "source"] as const).map((kind) => {
              const files = workspace.files.filter(
                (file) => file.kind === kind,
              );
              return (
                <section key={kind}>
                  <h3>
                    {kind === "input" ? "导入资料" : "智能体源码"}{" "}
                    <small>{files.length}</small>
                  </h3>
                  {files.length ? (
                    <ul>
                      {files.map((file) => (
                        <li key={file.path}>
                          <button
                            type="button"
                            aria-pressed={selectedPath === file.path}
                            onClick={() => setSelectedPath(file.path)}
                          >
                            <ControlIcon name="file" />
                            <span>{file.path}</span>
                            <small>{bytes(file.bytes)}</small>
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="live-subtle">
                      {kind === "input" ? "尚未导入资料" : "暂无可预览的源码"}
                    </p>
                  )}
                </section>
              );
            })}
          </div>
        )}
        {selected && (
          <ProjectPreview
            key={JSON.stringify([id, selected.path, selected.sha256])}
            draftId={id}
            file={selected}
          />
        )}
        <div className="studio-project-footer">
          <button
            type="button"
            className="ui-action"
            disabled={action.busy}
            onClick={onClose}
          >
            返回装配对话
          </button>
        </div>
      </div>
      {source && (
        <SourceViewer
          draftId={id}
          candidate={source}
          initialCompare
          onClose={() => setSource(null)}
        />
      )}
    </Modal>
  );
}
