import { useEffect, useState } from "react";
import { studioRequest, type StudioVersion } from "./studio-client";
import { factoryErrorMessage } from "./factory-client";

type FileInfo = {
  path: string;
  index: number;
  bytes: number;
  text: boolean;
  sha256: string;
};
type Listing = { packageDigest: string; files: FileInfo[] };
type Preview = FileInfo & {
  packageDigest: string;
  content: string | null;
  page: number;
  pages: number;
};

function FileTree({
  files,
  prefix = "",
  selected,
  choose,
}: {
  files: FileInfo[];
  prefix?: string;
  selected?: number;
  choose: (file: FileInfo) => void;
}) {
  const children = new Map<string, FileInfo[]>();
  for (const file of files) {
    const name = file.path.slice(prefix.length).split("/")[0];
    const group = children.get(name) ?? [];
    group.push(file);
    children.set(name, group);
  }
  return (
    <ul className="studio-file-tree">
      {Array.from(children, ([name, group]) => (
        <li key={name}>
          {group[0].path === prefix + name ? (
            <button
              type="button"
              aria-pressed={group[0].index === selected}
              title={group[0].path}
              onClick={() => choose(group[0])}
            >
              {name}
            </button>
          ) : (
            <details open>
              <summary>{name}/</summary>
              <FileTree
                files={group}
                prefix={prefix + name + "/"}
                choose={choose}
                selected={selected}
              />
            </details>
          )}
        </li>
      ))}
    </ul>
  );
}

function PackageContents({
  agentId,
  digest,
}: {
  agentId: string;
  digest: string;
}) {
  const [files, setFiles] = useState<FileInfo[]>();
  const [file, setFile] = useState<FileInfo>();
  const [preview, setPreview] = useState<Preview>();
  const [page, setPage] = useState(0);
  const [error, setError] = useState("");
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let current = true;
    setError("");
    const request = { id: agentId, basePackageDigest: digest };
    async function read() {
      if (file) {
        const data = await studioRequest<Preview>({
          ...request,
          operation: "candidateFile",
          fileIndex: file.index,
          page,
        });
        if (
          data.packageDigest !== digest ||
          data.path !== file.path ||
          data.sha256 !== file.sha256 ||
          (data.text && typeof data.content !== "string")
        )
          throw Error("文件与所选版本不符。");
        if (current) setPreview(data);
      } else {
        const data = await studioRequest<Listing>({
          ...request,
          operation: "candidateFiles",
        });
        if (data.packageDigest !== digest || !Array.isArray(data.files))
          throw Error("文件目录与所选版本不符。");
        if (current) setFiles(data.files);
      }
    }
    void read().catch((e) => {
      if (current) setError(factoryErrorMessage(e));
    });
    return () => {
      current = false;
    };
  }, [agentId, digest, file, page, attempt]);
  return (
    <>
      {error && (
        <p role="alert">
          {error}{" "}
          <button className="ui-action" onClick={() => retry((n) => n + 1)}>
            重新读取文件
          </button>
        </p>
      )}
      {!files && !error && <p role="status">正在读取封存文件目录…</p>}
      {files && (
        <div className="studio-file-browser">
          <nav aria-label="版本文件目录">
            <small>{files.length} 个文件</small>
            <FileTree
              files={files}
              selected={file?.index}
              choose={(v) => {
                if (v.index !== file?.index) {
                  setPreview(undefined);
                  setPage(0);
                  setFile(v);
                }
              }}
            />
          </nav>
          <section aria-label="生成文件预览">
            {file ? (
              <>
                <h4>{file.path}</h4>
                <small>{file.bytes.toLocaleString()} 字节</small>
                {preview ? (
                  preview.text ? (
                    <pre tabIndex={0}>{preview.content || "空文件"}</pre>
                  ) : (
                    <p>二进制文件，仅显示元数据。</p>
                  )
                ) : (
                  !error && <p role="status">正在读取文件…</p>
                )}
                {preview && preview.pages > 1 && (
                  <div className="studio-actions">
                    <button
                      className="ui-action"
                      disabled={!page}
                      onClick={() => {
                        setPreview(undefined);
                        setPage(page - 1);
                      }}
                    >
                      上一页
                    </button>
                    第 {page + 1} / {preview.pages} 页
                    <button
                      className="ui-action"
                      disabled={page + 1 >= preview.pages}
                      onClick={() => {
                        setPreview(undefined);
                        setPage(page + 1);
                      }}
                    >
                      下一页
                    </button>
                  </div>
                )}
              </>
            ) : (
              <p>选择文件查看内容。</p>
            )}
          </section>
        </div>
      )}
    </>
  );
}

export function StudioCandidateFiles({
  agentId,
  versions,
}: {
  agentId: string;
  versions: StudioVersion[];
}) {
  const [picked, setPicked] = useState("");
  const [open, setOpen] = useState(false);
  const current =
    versions.find((v) => v.packageDigest === picked) ?? versions[0];
  if (!current) return null;
  return (
    <section className="studio-card studio-package-card" aria-label="生成文件">
      <header className="studio-card-title">
        <h2>生成文件</h2>
        <button
          className="ui-action"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open ? "收起文件结构" : "查看文件结构"}
        </button>
      </header>
      <label>
        封存版本{" "}
        <select
          className="ui-field"
          aria-label="查看文件的版本"
          value={current.packageDigest}
          onChange={(e) => {
            setPicked(e.target.value);
            setOpen(true);
          }}
        >
          {versions.map((v) => (
            <option key={v.packageDigest} value={v.packageDigest}>
              {v.version} · {v.packageDigest.slice(0, 12)}
            </option>
          ))}
        </select>
      </label>
      {open && (
        <PackageContents
          key={current.packageDigest}
          agentId={agentId}
          digest={current.packageDigest}
        />
      )}
    </section>
  );
}
