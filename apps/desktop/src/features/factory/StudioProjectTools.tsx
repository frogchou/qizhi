import { useState } from "react";
import { StudioResourceCatalog } from "./StudioResourceCatalog";
import { loadCatalog, type StudioCatalog } from "./studio-resources";
import {
  type StudioAgent,
  type StudioDraft,
  studioRequest,
} from "./studio-client";

type Props = {
  agent: StudioAgent;
  draft?: StudioDraft;
  act: (work: () => Promise<void>, message: string) => Promise<void>;
  refresh: () => Promise<void>;
};

export function StudioProjectTools({ agent, draft, act, refresh }: Props) {
  const [options, setOptions] = useState<StudioCatalog>();
  const [opened, setOpened] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [file, setFile] = useState<File>();
  const [digest, setDigest] = useState("");
  const [showImport, setShowImport] = useState(false);
  async function openContract() {
    setOpened(true);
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
    <>
      <div className="studio-actions">
        <button
          className="ui-action"
          onClick={() => (opened ? setOpened(false) : void openContract())}
        >
          {opened ? "收起资源与权限" : "资源与权限"}
        </button>
        <button
          className="ui-action"
          onClick={() => setShowImport(!showImport)}
        >
          {showImport ? "收起候选包导入" : "导入候选包"}
        </button>
      </div>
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
      {opened && options && (
        <fieldset
          className="platform-fields"
          disabled={loading || !!error}
          hidden={!!error}
        >
          <StudioResourceCatalog
            agent={agent}
            draft={draft}
            catalog={options}
            act={act}
            refresh={refresh}
            reload={() => void openContract()}
          />
        </fieldset>
      )}
      {showImport && (
        <section className="platform-fields">
          <label>
            候选 ZIP 文件
            <input
              type="file"
              accept=".zip,application/zip"
              onChange={(e) => setFile(e.target.files?.[0])}
            />
          </label>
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
            disabled={!file || !/^[a-fA-F0-9]{64}$/.test(digest)}
            onClick={() =>
              void act(async () => {
                if (
                  !file ||
                  4 * Math.ceil(file.size / 3) + 160 > 16 * 1024 * 1024
                )
                  throw Error("候选 ZIP 超过装配平台的导入大小限制。");
                const archiveBase64 = await new Promise<string>(
                  (resolve, reject) => {
                    const reader = new FileReader();
                    reader.onerror = () => reject(Error("无法读取所选 ZIP。"));
                    reader.onload = () =>
                      resolve(String(reader.result).split(",")[1]);
                    reader.readAsDataURL(file);
                  },
                );
                await studioRequest({
                  operation: "importCandidate",
                  id: agent.agentId,
                  body: { archiveBase64, packageDigest: digest.toLowerCase() },
                });
                setFile(undefined);
                setDigest("");
                setShowImport(false);
                await refresh();
              }, "候选包已导入，可以在智能体测试页选择。")
            }
          >
            核验并导入
          </button>
        </section>
      )}
    </>
  );
}
