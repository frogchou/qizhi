import { useEffect, useState } from "react";
import {
  environmentLabel,
  loadCatalog,
  resourceGroups,
  resourceIds,
  type StudioCatalog,
} from "./studio-resources";
import type { StudioAgent, StudioDraft } from "./studio-client";

export function StudioDraftResources({
  draft,
  agent,
}: {
  draft: StudioDraft;
  agent?: StudioAgent;
}) {
  const [catalog, setCatalog] = useState<StudioCatalog>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const groups = resourceGroups
    .map((group) => ({ ...group, ids: resourceIds(draft.config, group.key) }))
    .filter(
      (group) =>
        group.ids.length > 0 ||
        agent?.resourceOverrides?.[group.key]?.length === 0,
    );
  const hasIds = groups.some((group) => group.ids.length > 0);
  useEffect(() => {
    if (!hasIds) return;
    let active = true;
    void loadCatalog().then(
      (data) => {
        if (active) {
          setCatalog(data);
          setFailed(false);
        }
      },
      () => {
        if (active) {
          setCatalog(undefined);
          setFailed(true);
        }
      },
    );
    return () => {
      active = false;
    };
  }, [agent?.agentId, agent?.version, agent?.revision, hasIds, attempt]);
  if (!groups.length) return null;
  return (
    <section className="studio-draft-resources" aria-label="草稿资源引用">
      <h3>草稿资源引用</h3>
      {failed && (
        <p role="status">
          资源目录暂时无法读取，以下保留草稿中的标识。{" "}
          <button
            className="ui-action"
            type="button"
            onClick={() => setAttempt((n) => n + 1)}
          >
            重读资源说明
          </button>
        </p>
      )}
      {groups.map((group) => {
        const manual = agent?.resourceOverrides?.[group.key] !== undefined;
        const source =
          draft.state === "stale"
            ? "原草稿引用"
            : agent?.resourceOverrides === undefined
              ? "草稿选用"
              : manual
                ? "手动固定"
                : "助手建议";
        return (
          <div key={group.key} className="studio-draft-resource-group">
            <h4>
              {group.kind}
              <small>{source}</small>
            </h4>
            {!group.ids.length ? (
              <p>明确不使用</p>
            ) : (
              <ul>
                {group.ids.map((id) => {
                  const item = catalog?.groups[group.key].find(
                    (opt) => opt.id === id,
                  );
                  return (
                    <li key={id}>
                      <strong>{item?.label || id}</strong>
                      {item?.label && item.label !== id && <code>{id}</code>}
                      {item?.description && <small>{item.description}</small>}
                      {item && <small>{environmentLabel(item)}</small>}
                      {!item && catalog && !failed && (
                        <small>当前目录未列出此引用</small>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        );
      })}
    </section>
  );
}
