import { ControlIcon } from "../../components/ControlIcon";
import { StudioProjectFiles } from "./StudioProjectFiles";
import { useState } from "react";
import { StudioResourceCatalog } from "./StudioResourceCatalog";
import { loadCatalog, type StudioCatalog } from "./studio-resources";
import {
  type StudioAgent,
  type StudioDraft,
  importStudioPackage,
} from "./studio-client";

type Props = {
  agent: StudioAgent;
  draft?: StudioDraft;
  materialPaths?: string[];
  onPendingFiles?: (
    value: import("./StudioProjectFiles").PendingUpload | undefined,
  ) => void;
  basePackageDigest?: string;
  act: (
    work: () => Promise<void>,
    message: string | (() => string),
  ) => Promise<void>;
  refresh: () => Promise<void>;
};

export function StudioProjectTools({
  agent,
  draft,
  act,
  refresh,
  materialPaths,
  basePackageDigest,
  onPendingFiles,
}: Props) {
  const [options, setOptions] = useState<StudioCatalog>();
  const [panel, setPanel] = useState<"catalog" | "files">();
  const [filesVisited, setFilesVisited] = useState(false);
  const opened = panel === "catalog";
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  async function openContract() {
    setPanel("catalog");
    setLoading(true);
    setError("");
    try {
      setOptions(await loadCatalog());
    } catch (reason) {
      setError(
        "资源目录读取失败。" +
          (reason instanceof Error ? reason.message : String(reason)),
      );
    } finally {
      setLoading(false);
    }
  }
  return (
    <section className="studio-toolbox" aria-label="装配设置">
      <div className="studio-tool-switch">
        <button
          type="button"
          aria-label="中台能力"
          aria-expanded={opened}
          onClick={() => {
            if (opened) setPanel(undefined);
            else if (options || loading) setPanel("catalog");
            else void openContract();
          }}
        >
          <ControlIcon name="sliders" size={19} />
          <span>
            <strong>中台能力</strong>
            <small>运行时调用工具和知识库</small>
          </span>
          <ControlIcon name="chevron" size={15} />
        </button>
        <button
          type="button"
          aria-label="上传智能体资料"
          aria-expanded={panel === "files"}
          onClick={() => {
            setFilesVisited(true);
            setPanel(panel === "files" ? undefined : "files");
          }}
        >
          <ControlIcon name="upload" size={19} />
          <span>
            <strong>上传智能体资料</strong>
            <small>
              {materialPaths?.length
                ? `已上传 ${materialPaths.length} 份，生成时自动参考`
                : "生成时参考 Skill 和文档"}
            </small>
          </span>
          <ControlIcon name="chevron" size={15} />
        </button>
      </div>
      {(opened || options) && (
        <div hidden={!opened} className="studio-tool-content">
          <p>
            选择智能体执行工单时可用的中台资源。未手动指定的类别由装配助手推荐。
          </p>
          {opened && loading && <p role="status">正在读取中台资源目录…</p>}
          {opened && error && (
            <div role="alert">
              {error}{" "}
              <button
                type="button"
                className="ui-action"
                onClick={() => void openContract()}
              >
                重试读取目录
              </button>
            </div>
          )}
          {options && (
            <fieldset
              className="platform-fields"
              disabled={loading || !!error}
              hidden={!!error}
            >
              <StudioResourceCatalog
                key={agent.agentId + ":" + agent.revision}
                agent={agent}
                draft={draft}
                catalog={options}
                act={act}
                refresh={refresh}
                reload={() => void openContract()}
              />
            </fieldset>
          )}
        </div>
      )}
      {filesVisited && (
        <div hidden={panel !== "files"}>
          <StudioProjectFiles
            key={agent.agentId + ":" + basePackageDigest}
            agentId={agent.agentId}
            revision={agent.revision}
            onPendingFiles={onPendingFiles}
            basePackageDigest={basePackageDigest}
            refresh={refresh}
            act={act}
          />
        </div>
      )}
    </section>
  );
}

export function StudioCandidateImport({ agent, act, refresh }: Props) {
  const [digest, setDigest] = useState("");
  const [showImport, setShowImport] = useState(false);
  function pickAndImport() {
    let imported = false;
    void act(
      async () => {
        imported = await importStudioPackage(
          agent.agentId,
          digest.toLowerCase(),
        );
        if (!imported) return;
        setDigest("");
        setShowImport(false);
        await refresh();
      },
      () => (imported ? "已导入智能体包，可以在生成文件中查看和发布。" : ""),
    );
  }
  return (
    <>
      <p className="live-subtle">
        输入封存时的摘要，再选择候选 ZIP（最大 145
        MiB）。核验通过后可发布到中台。上传 Skill 请使用「上传智能体资料」。
      </p>
      <button
        type="button"
        className="ui-action"
        aria-expanded={showImport}
        onClick={() => setShowImport(!showImport)}
      >
        {showImport ? "收起候选包导入" : "导入候选包"}
      </button>
      {showImport && (
        <section className="platform-fields">
          <label>
            封存时的程序包摘要（SHA-256）
            <input
              className="ui-field"
              value={digest}
              onChange={(e) => setDigest(e.target.value.trim())}
            />
          </label>
          <button
            className="ui-action"
            disabled={!/^[a-fA-F0-9]{64}$/.test(digest)}
            onClick={pickAndImport}
          >
            选择 ZIP 并核验导入
          </button>
        </section>
      )}
    </>
  );
}
