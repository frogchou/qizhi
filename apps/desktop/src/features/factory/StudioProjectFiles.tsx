import { ControlIcon } from "../../components/ControlIcon";
import { useCallback, useEffect, useState } from "react";
import {
  prepareProjectFiles,
  studioFileSelection,
  type SkippedFile,
} from "./assembly-project-files";
import {
  importStudioWorkspaceZip,
  studioChunkBytes,
  uploadStudioBatch,
  studioRequest,
} from "./studio-client";

type WorkspaceFile = {
  path: string;
  content: string;
  bytes: number;
  sha256: string;
  binary?: boolean;
  truncated?: boolean;
};
type Workspace = {
  agentId: string;
  revision: number;
  files: WorkspaceFile[];
  sourceFiles: WorkspaceFile[];
  skipped: SkippedFile[];
};
type PendingFile = { path: string; content: string };
type Selection = { zip: File } | { files: PendingFile[] } | { batch: File[] };
export type PendingUpload = { upload: () => Promise<number> };
type Props = {
  agentId: string;
  revision?: number;
  onPendingFiles?: (value: PendingUpload | undefined) => void;
  basePackageDigest?: string;
  refresh: () => Promise<void>;
  act: (work: () => Promise<void>, message: string) => Promise<void>;
};

function checked(value: Workspace, id: string) {
  const validFile = (file: WorkspaceFile) =>
    file &&
    typeof file.path === "string" &&
    typeof file.content === "string" &&
    (file.binary === undefined || typeof file.binary === "boolean") &&
    (file.truncated === undefined || typeof file.truncated === "boolean") &&
    Number.isSafeInteger(file.bytes) &&
    file.bytes >= 0 &&
    /^[\da-f]{64}$/i.test(file.sha256);
  if (
    value?.agentId !== id ||
    !Number.isSafeInteger(value.revision) ||
    !Array.isArray(value.files) ||
    !value.files.every(validFile) ||
    !Array.isArray(value.sourceFiles) ||
    !value.sourceFiles.every(validFile)
  )
    throw Error("项目文件记录无效，请重新读取。");
  return value;
}

export function StudioProjectFiles({
  agentId,
  revision,
  onPendingFiles,
  basePackageDigest,
  refresh,
  act,
}: Props) {
  const [workspace, setWorkspace] = useState<Workspace>();
  const [pending, setPending] = useState<Selection>();
  const pendingPaths =
    pending &&
    ("batch" in pending
      ? pending.batch.map((file) => file.webkitRelativePath || file.name)
      : "zip" in pending
        ? [pending.zip.name]
        : pending.files.map((file) => file.path));
  const [skipped, setSkipped] = useState<SkippedFile[]>([]);
  const [preview, setPreview] = useState<WorkspaceFile>();

  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    void studioRequest<Workspace>({
      operation: "workspace",
      id: agentId,
      ...(basePackageDigest ? { basePackageDigest } : {}),
    })
      .then((value) => {
        if (!active) return;
        setWorkspace(checked(value, agentId));
        setPreview(undefined);
        setError("");
      })
      .catch((reason) => {
        if (active)
          setError(reason instanceof Error ? reason.message : String(reason));
      });
    return () => {
      active = false;
    };
  }, [agentId, basePackageDigest, revision, attempt]);

  const upload = useCallback(async () => {
    if (!workspace || !pending) throw Error("请重新选择资料。");
    const result =
      "batch" in pending
        ? await uploadStudioBatch<Workspace>(
            agentId,
            workspace.revision,
            pending.batch,
          )
        : "zip" in pending
          ? await importStudioWorkspaceZip<Workspace>(
              agentId,
              workspace.revision,
              pending.zip,
            )
          : await studioRequest<Workspace>({
              operation: "importWorkspace",
              id: agentId,
              body: { revision: workspace.revision, files: pending.files },
            });
    setWorkspace(checked(result, agentId));
    setPending(undefined);
    setSkipped((old) => [...old, ...(result.skipped ?? [])]);
    setPreview(undefined);
    await refresh();
    if (basePackageDigest && result.revision === revision)
      setAttempt((n) => n + 1);

    if (result.skipped?.length)
      throw Error("部分资料未上传，消息尚未发送。请检查跳过列表。");
    return result.revision;
  }, [workspace, pending, agentId, refresh, basePackageDigest, revision]);
  useEffect(() => {
    onPendingFiles?.(pending ? { upload } : undefined);
    return () => onPendingFiles?.(undefined);
  }, [pending, onPendingFiles, upload]);

  async function select(files: File[]) {
    if (!files.length || !workspace) return;
    setPending(undefined);
    setSkipped([]);
    const zip = files.find(
      (file) => !file.webkitRelativePath && /\.zip$/i.test(file.name),
    );
    if (
      (zip && files.length > 1) ||
      files.reduce((sum, file) => sum + file.size, 0) > studioChunkBytes
    ) {
      const result = await studioFileSelection(files);
      if (result.files.length) setPending({ batch: result.files });
      setSkipped(result.skipped);
      return;
    }
    if (zip) {
      if (zip.size === 0) throw Error("ZIP 是空文件，请重新选择。");
      setPending({ zip });
      return;
    }
    const result = await prepareProjectFiles(files, [], true);
    if (result.files.length) setPending({ files: result.files });
    setSkipped(result.skipped);
  }
  function choose(event: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = "";
    void act(() => select(files), "");
  }
  const skill = (path: string) => /(^|\/)SKILL\.md$/i.test(path);
  return (
    <section
      className="studio-tool-content studio-materials"
      aria-label="智能体参考资料"
    >
      <p>
        选择 SKILL.md、文本文件夹或多个 ZIP。装配平台解压
        ZIP，保留脚本、图片等资料的原始内容和相对路径。
      </p>
      {error && <p role="alert">{error}</p>}
      {!workspace && !error && <p role="status">正在读取资料…</p>}
      {error && (
        <button className="ui-action" onClick={() => setAttempt((n) => n + 1)}>
          重新读取资料
        </button>
      )}
      {workspace && !error && (
        <>
          <div className="studio-upload-box">
            <div className="studio-actions">
              <label className="ui-action">
                <ControlIcon name="file" size={16} />
                选择文件
                <input
                  type="file"
                  multiple
                  aria-label="选择本机文件或 ZIP"
                  onChange={choose}
                />
              </label>
              <label className="ui-action">
                <ControlIcon name="folder" size={16} />
                选择文件夹
                <input
                  type="file"
                  multiple
                  aria-label="选择本机项目文件夹"
                  ref={(element) => {
                    element?.setAttribute("webkitdirectory", "");
                  }}
                  onChange={choose}
                />
              </label>
            </div>
            <small>
              可多选 ZIP 和 UTF-8 文本。大文件会自动分块上传，无需手动拆分。
            </small>
          </div>
          {!!skipped.length && (
            <details>
              <summary>已跳过 {skipped.length} 个文件</summary>
              <ul>
                {skipped.map((v, i) => (
                  <li key={i}>
                    {v.path} · {v.reason}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {pendingPaths && (
            <div>
              <p role="note">
                脚本和配置可随智能体明文保存，持包者可读取密钥。请仅上传必要文件。
              </p>
              <p>
                待上传 {pendingPaths.length}{" "}
                个文件，发送消息时一并上传，替换同路径资料。
              </p>
              <ul>
                {pendingPaths.map((path) => (
                  <li key={path}>
                    {skill(path) && (
                      <span className="studio-skill-mark">Skill</span>
                    )}
                    {path}
                  </li>
                ))}
              </ul>
              <button
                className="ui-action ui-primary"
                onClick={() =>
                  void act(async () => {
                    await upload();
                  }, "生成时将自动参考已上传资料。")
                }
              >
                确认上传
              </button>{" "}
              <button
                className="ui-action"
                onClick={() => setPending(undefined)}
              >
                取消选择
              </button>
            </div>
          )}
          <button
            type="button"
            className="studio-refresh-files"
            onClick={() => setAttempt((n) => n + 1)}
          >
            刷新资料
          </button>
          {(
            [
              ["已上传资料", workspace.files],
              ["候选源码", workspace.sourceFiles],
            ] as const
          ).map(
            ([label, files]) =>
              files.length > 0 && (
                <details key={label} open={label === "已上传资料"}>
                  <summary>
                    {label}（{files.length}）
                  </summary>
                  <ul>
                    {files.map((v) => (
                      <li key={v.path}>
                        {skill(v.path) && (
                          <span className="studio-skill-mark">Skill</span>
                        )}
                        <button
                          className="studio-preview-link"
                          onClick={() => setPreview(v)}
                        >
                          {v.path}
                        </button>{" "}
                        · {v.bytes} B
                      </li>
                    ))}
                  </ul>
                </details>
              ),
          )}
          {preview && (
            <section aria-label="文件预览">
              <h4>{preview.path}</h4>
              {preview.binary ? (
                <p>二进制文件已保存，共 {preview.bytes} 字节。</p>
              ) : (
                <>
                  {preview.truncated && (
                    <p>以下为部分文本预览，完整文件已保存。</p>
                  )}
                  <pre className="assembly-code" tabIndex={0}>
                    {preview.content || "空文件"}
                  </pre>
                </>
              )}
            </section>
          )}
        </>
      )}
    </section>
  );
}
