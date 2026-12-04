import { useState } from "react";
import {
  prepareProjectFiles,
  type SkippedFile,
} from "./assembly-project-files";
import { studioRequest } from "./studio-client";

type WorkspaceFile = {
  path: string;
  content: string;
  bytes: number;
  sha256: string;
};
type Workspace = {
  agentId: string;
  revision: number;
  files: WorkspaceFile[];
  sourceFiles: WorkspaceFile[];
  skipped: SkippedFile[];
};
type PendingFile = { path: string; content: string };
type Props = {
  agentId: string;
  basePackageDigest?: string;
  refresh: () => Promise<void>;
  act: (work: () => Promise<void>, message: string) => Promise<void>;
};

function checked(value: Workspace, id: string) {
  const validFile = (file: WorkspaceFile) =>
    file &&
    typeof file.path === "string" &&
    typeof file.content === "string" &&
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
  basePackageDigest,
  refresh,
  act,
}: Props) {
  const [workspace, setWorkspace] = useState<Workspace>();
  const [pending, setPending] = useState<PendingFile[]>([]);
  const [skipped, setSkipped] = useState<SkippedFile[]>([]);
  const [preview, setPreview] = useState<WorkspaceFile>();
  async function load() {
    const result = await studioRequest<Workspace>({
      operation: "workspace",
      id: agentId,
      ...(basePackageDigest ? { basePackageDigest } : {}),
    });
    setWorkspace(checked(result, agentId));
    setPreview(undefined);
  }
  async function select(files: File[]) {
    if (!files.length || !workspace) return;
    const current = workspace.files.map((v) => ({
      path: "inputs/" + v.path,
      kind: "input" as const,
      bytes: v.bytes,
      sha256: v.sha256,
    }));
    const result = await prepareProjectFiles(files, current);
    setPending(result.files);
    setSkipped(result.skipped);
  }
  return (
    <section className="platform-fields">
      <button
        className="ui-action"
        onClick={
          workspace
            ? () => {
                setWorkspace(undefined);
                setPending([]);
                setSkipped([]);
                setPreview(undefined);
              }
            : () => void act(load, "")
        }
      >
        {workspace ? "收起项目文件" : "项目文件"}
      </button>
      {workspace && (
        <>
          <div className="studio-actions">
            <button
              className="ui-action"
              onClick={() => void act(load, "项目文件已刷新。")}
            >
              刷新项目文件
            </button>
          </div>
          <label>
            选择本机文本文件
            <input
              type="file"
              multiple
              onChange={(e) => {
                const selection = Array.from(e.currentTarget.files ?? []);
                e.currentTarget.value = "";
                void act(() => select(selection), "");
              }}
            />
          </label>
          <label>
            选择本机项目文件夹
            <input
              type="file"
              multiple
              ref={(element) => {
                element?.setAttribute("webkitdirectory", "");
              }}
              onChange={(e) => {
                const selection = Array.from(e.currentTarget.files ?? []);
                e.currentTarget.value = "";
                void act(() => select(selection), "");
              }}
            />
          </label>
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
          {!!pending.length && (
            <div>
              <p>待导入 {pending.length} 个文件。同名资料会更新。</p>
              <ul>
                {pending.map((v) => (
                  <li key={v.path}>{v.path}</li>
                ))}
              </ul>
              <button
                className="ui-action"
                onClick={() =>
                  void act(async () => {
                    const result = await studioRequest<Workspace>({
                      operation: "importWorkspace",
                      id: agentId,
                      body: { revision: workspace.revision, files: pending },
                    });
                    setWorkspace(checked(result, agentId));
                    setPending([]);
                    setSkipped((old) => [...old, ...(result.skipped ?? [])]);
                    setPreview(undefined);
                    await refresh();
                    if (basePackageDigest) await load();
                  }, "项目资料已导入。")
                }
              >
                确认导入项目资料
              </button>
            </div>
          )}
          {(
            [
              ["项目资料", workspace.files],
              ["候选源码", workspace.sourceFiles],
            ] as const
          ).map(([label, files]) => (
            <details key={label} open={label === "项目资料"}>
              <summary>
                {label}（{files.length}）
              </summary>
              <ul>
                {files.map((v) => (
                  <li key={v.path}>
                    <button className="ui-action" onClick={() => setPreview(v)}>
                      {v.path}
                    </button>{" "}
                    · {v.bytes} B
                  </li>
                ))}
              </ul>
            </details>
          ))}
          {preview && (
            <section aria-label="文件预览">
              <h4>{preview.path}</h4>
              <pre className="assembly-code" tabIndex={0}>
                {preview.content || "空文件"}
              </pre>
            </section>
          )}
        </>
      )}
    </section>
  );
}
