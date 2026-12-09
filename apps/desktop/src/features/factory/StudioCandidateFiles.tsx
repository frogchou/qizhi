import { useEffect, useState } from "react";
import { ControlIcon } from "../../components/ControlIcon";
import { Modal } from "./FactoryControls";
import { stateName } from "./factory-model";
import {
  studioRequest,
  exportStudioPackage,
  type StudioAgent,
  type StudioVersion,
} from "./studio-client";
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

type Release = {
  reused?: boolean;
  packageDigest?: string;
  status?: string;
  state?: string;
  releaseStatus?: string;
};

function nextDraftVersion(agent: StudioAgent, suggested?: string) {
  const tags = [agent.version, ...agent.versions.map((v) => v.version)].filter(
    (v) => /^\d+\.\d+\.\d+$/.test(v),
  );
  const value = (v: string) =>
    v.split(".").reduce((a, n) => a * 1000000000n + BigInt(n), 0n);
  let next = tags.reduce((a, v) => (value(v) > a ? value(v) : a), 0n) + 1n;
  if (suggested && value(suggested) > next) next = value(suggested);
  if (next >= 1000000000n ** 3n) return undefined;
  return [
    next / 1000000000000000000n,
    (next / 1000000000n) % 1000000000n,
    next % 1000000000n,
  ].join(".");
}

export function StudioCandidateFiles({
  agentId,
  versions,
  initialDigest,
  project,
  onUpgrade,
  refresh,
  busy = false,
}: {
  agentId: string;
  versions: StudioVersion[];
  initialDigest?: string;
  project?: StudioAgent;
  onUpgrade?: (digest: string, version: string) => void;
  refresh?: () => Promise<void>;
  busy?: boolean;
}) {
  const [picked, setPicked] = useState(initialDigest);
  const [open, setOpen] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [releases, setReleases] = useState<Record<string, Release>>({});
  const current =
    versions.find((v) => v.packageDigest === picked) ?? versions[0];
  const known = versions.find(
    (v) =>
      v.version === current?.version &&
      (v.releaseStatus || v.state === "pushed"),
  );
  const knownDigest = known?.packageDigest;
  const knownVersion = known?.version;
  useEffect(() => {
    if (!knownDigest || !knownVersion) return;
    let alive = true;
    void studioRequest<Release>({
      operation: "releaseDetail",
      id: agentId,
      version: knownVersion,
    })
      .then((r) => {
        if (alive && r.packageDigest === knownDigest)
          setReleases((old) => ({ ...old, [knownDigest]: r }));
      })
      .catch(() => {
        /* Keep the locally recorded receipt if the factory is offline. */
      });
    return () => {
      alive = false;
    };
  }, [agentId, knownDigest, knownVersion]);
  if (!current) return null;
  const digest = current.packageDigest;
  const registered = versions.find(
    (v) =>
      v.version === current.version &&
      (v.releaseStatus || v.state === "pushed" || releases[v.packageDigest]),
  );
  const submitted = !!(
    current.releaseStatus ||
    current.state === "pushed" ||
    releases[digest]
  );
  const occupied = !!registered && registered.packageDigest !== digest;
  function statusLabel(version: StudioVersion) {
    const receipt = releases[version.packageDigest];
    const status =
      receipt?.releaseStatus ??
      receipt?.status ??
      receipt?.state ??
      version.releaseStatus;
    return status
      ? stateName(status)
      : receipt || version.state === "pushed"
        ? "已提交"
        : "";
  }
  const suggested = error.match(
    /(?:工厂已登记该版本|该版本已退役|目标版本必须高于).*建议使用 (\d{1,9}\.\d{1,9}\.\d{1,9})。/,
  )?.[1];
  const upgrade =
    project && (occupied || suggested)
      ? nextDraftVersion(project, suggested)
      : undefined;
  async function run(action: () => Promise<void>) {
    if (waiting) return;
    setWaiting(true);
    setNotice("");
    setError("");
    try {
      await action();
    } catch (e) {
      setError(factoryErrorMessage(e));
    } finally {
      setWaiting(false);
    }
  }
  async function publish() {
    const response = await studioRequest<Release>(
      submitted
        ? { operation: "releaseDetail", id: agentId, version: current.version }
        : {
            operation: "release",
            id: agentId,
            body: { submissionMode: "manual_review", packageDigest: digest },
          },
    );
    if (response.packageDigest && response.packageDigest !== digest)
      throw Error("中台登记的包与所选版本不一致，请刷新项目。");
    setReleases((old) => ({ ...old, [digest]: response }));
    setNotice(
      submitted
        ? ""
        : response.reused
          ? "中台已登记此包，已读取现有状态。"
          : "已提交中台审核。",
    );
    await refresh?.();
  }
  const picker = (
    <select
      className="ui-field"
      aria-label="查看文件的版本"
      disabled={waiting}
      value={digest}
      onChange={(e) => {
        setPicked(e.target.value);
        setNotice("");
        setError("");
      }}
    >
      {versions.map((v) => (
        <option key={v.packageDigest} value={v.packageDigest}>
          v{v.version} · {v.packageDigest.slice(0, 12)}
          {statusLabel(v) && " · " + statusLabel(v)}
        </option>
      ))}
    </select>
  );
  return (
    <section className="studio-card studio-package-card" aria-label="生成文件">
      <header className="studio-card-title">
        <ControlIcon name="folder" size={19} />
        <h2>生成文件</h2>
        {!open && picker}
      </header>
      <div className="studio-release-actions">
        <button
          type="button"
          className="ui-action"
          onClick={() => setOpen(true)}
        >
          查看文件结构
        </button>
        <button
          type="button"
          className="ui-action"
          disabled={waiting}
          title="包含完整配置，请妥善保管"
          onClick={() =>
            void run(async () => {
              if (await exportStudioPackage(agentId, digest))
                setNotice("ZIP 已保存。");
            })
          }
        >
          下载 ZIP
        </button>
        {project && !occupied && !suggested && (
          <button
            type="button"
            className={"ui-action" + (submitted ? "" : " ui-primary")}
            disabled={waiting || busy}
            onClick={() => void run(publish)}
          >
            {submitted ? "刷新发布状态" : "发布到中台"}
          </button>
        )}
        {upgrade && (
          <button
            type="button"
            className="ui-action ui-primary"
            disabled={waiting || busy}
            onClick={() => onUpgrade?.(digest, upgrade)}
          >
            以此包升级到 {upgrade}
          </button>
        )}
      </div>
      {occupied ? (
        <p>
          中台已登记其他生成包（{registered.packageDigest.slice(0, 12)}
          ），状态为
          {statusLabel(registered)}
          。当前选择 {digest.slice(0, 12)}，同一版本不能覆盖。
          <button
            type="button"
            className="ui-action ui-quiet"
            onClick={() => {
              setPicked(registered.packageDigest);
              setError("");
              setNotice("");
            }}
          >
            查看已登记包
          </button>
        </p>
      ) : (
        !submitted && (
          <small>
            发布所选生成包，中台审核通过后上线。ZIP 包含配置，请妥善保管。
          </small>
        )
      )}
      {(notice || waiting) && (
        <p role="status">{waiting ? "正在处理…" : notice}</p>
      )}
      {error && <p role="alert">{error}</p>}
      {open && (
        <Modal wide title="生成文件" onClose={() => setOpen(false)}>
          <div className="studio-package-viewer">
            {picker}
            <PackageContents key={digest} agentId={agentId} digest={digest} />
          </div>
        </Modal>
      )}
    </section>
  );
}
