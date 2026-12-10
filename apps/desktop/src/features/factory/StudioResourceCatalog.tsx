import { useState } from "react";
import { effectLabel } from "./assembly-model";
import { RuntimeNativeChoice } from "./AssemblyChoices";
import {
  studioRequest,
  type StudioAgent,
  type StudioDraft,
} from "./studio-client";
import {
  canSelect,
  catalogIssues,
  environmentLabel,
  resourceGroups,
  resourceIds,
  type Resource,
  type ResourceChanges,
  type ResourceKey,
  type StudioCatalog,
} from "./studio-resources";

const purpose: Record<ResourceKey, string> = {
  skills: "复用中台已发布的专业工作方法",
  mcpTools: "连接业务系统，查询数据或执行操作",
  datasetIds: "指定执行工单时可检索的资料库",
  capabilities: "调用中台已提供的业务服务",
};

type Props = {
  agent: StudioAgent;
  draft?: StudioDraft;
  catalog: StudioCatalog;
  act: (work: () => Promise<void>, message: string) => Promise<void>;
  refresh: () => Promise<void>;
  reload: () => void;
};

export function StudioResourceCatalog({
  agent,
  draft,
  catalog,
  act,
  refresh,
  reload,
}: Props) {
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<ResourceKey>();
  const [changes, setChanges] = useState<ResourceChanges>({});
  const [native, setNative] = useState(agent.config?.useRuntimeNative ?? true);
  const [saving, setSaving] = useState(false);
  const needle = query.trim().toLocaleLowerCase();
  const nativeChanged = native !== (agent.config?.useRuntimeNative ?? true);
  const dirty = Object.keys(changes).length > 0 || nativeChanged;
  async function save() {
    if (saving || !dirty) return;
    setSaving(true);
    try {
      await act(async () => {
        await studioRequest({
          operation: "update",
          id: agent.agentId,
          body: {
            revision: agent.revision,
            ...changes,
            ...(nativeChanged && { useRuntimeNative: native }),
          },
        });
        await refresh();
      }, "资源选择已保存。");
    } finally {
      setSaving(false);
    }
  }
  const sections = resourceGroups.map((group) => {
    const { key } = group;
    const override = agent.resourceOverrides?.[key];
    const explicitlyEdited = key in changes;
    const automatic =
      agent.resourceOverrides !== undefined &&
      (explicitlyEdited ? changes[key] === null : override === undefined);
    const draftIds = resourceIds(draft?.config, key);
    const selected = explicitlyEdited
      ? (changes[key] ?? [])
      : (override ??
        (draft?.config && key in draft.config
          ? draftIds
          : resourceIds(agent.config, key)));
    const options = catalog.groups[key];
    const byId = new Map(options.map((item) => [item.id, item]));
    const unavailable = selected
      .filter((id) => !byId.has(id))
      .map((id): Resource => ({
        id,
        label: id,
        available: false,
        reason: "当前目录未列出，仍可取消选用",
      }));
    const matches = [...options, ...unavailable].filter(
      (item) =>
        !needle ||
        [item.label, item.id, item.description, item.version].some((field) =>
          field?.toLocaleLowerCase().includes(needle),
        ),
    );
    if (needle && !matches.length) return null;
    const issues = catalogIssues(catalog, group);
    const open = !!needle || expanded === key;
    const limitReached =
      (key === "skills" || key === "mcpTools") && selected.length >= 16;
    const setIds = (ids: string[] | null) =>
      setChanges((previous) => ({ ...previous, [key]: ids }));
    return (
      <section key={key} className="studio-catalog-group">
        <button
          type="button"
          className="studio-catalog-heading"
          aria-expanded={open}
          onClick={() => setExpanded(expanded === key ? undefined : key)}
        >
          <span className="studio-group-purpose">
            <strong>{group.label}</strong>
            <small>
              {key === "datasetIds" && native
                ? "默认由智能体按工单自主检索。勾选后仅可使用所选库。"
                : purpose[key]}
            </small>
          </span>
          <span>
            {options.length} 项 ·{" "}
            {selected.length
              ? "已选 " + selected.length
              : key === "datasetIds" && native
                ? "按工单范围"
                : "未选用"}
          </span>
        </button>
        {selected.length > 0 && (
          <div className="studio-catalog-selected">
            {selected.map((id) => (
              <span key={id} title={id}>
                {byId.get(id)?.label || id}
              </span>
            ))}
          </div>
        )}
        {open && (
          <div className="studio-catalog-body">
            {limitReached && (
              <p className="studio-catalog-notice" role="status">
                此类资源最多选择 16 项。取消一项后可选用其他资源。
              </p>
            )}
            {issues.map((issue) => (
              <p key={issue} className="studio-catalog-notice">
                {issue}
              </p>
            ))}
            {!matches.length && (
              <p className="live-subtle">
                {needle
                  ? "没有匹配的" + group.kind
                  : issues.length
                    ? "当前没有可展示的条目。"
                    : "目录已加载，暂无" + group.kind + "。"}
              </p>
            )}
            {matches.map((item) => {
              const checked = selected.includes(item.id);
              const meta = [
                item.id,
                item.version && "版本 " + item.version,
                effectLabel(item.effect),
                item.destination,
              ]
                .filter(Boolean)
                .join(" · ");
              return (
                <label key={item.id} className="studio-catalog-option">
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={
                      saving || (!checked && (limitReached || !canSelect(item)))
                    }
                    onChange={(e) =>
                      setIds(
                        e.target.checked
                          ? [...selected, item.id]
                          : selected.filter((id) => id !== item.id),
                      )
                    }
                  />
                  <span>
                    <strong>{item.label || item.id}</strong>
                    <code>{meta}</code>
                    {item.description && <small>{item.description}</small>}
                    <small className="studio-resource-environment">
                      {environmentLabel(item)}
                    </small>
                    {item.reason && <small>{item.reason}</small>}
                  </span>
                </label>
              );
            })}
            {agent.resourceOverrides !== undefined && (
              <div className="studio-catalog-policy">
                <span>
                  {automatic ? "由装配助手按委托建议" : "按手动选择固定"}
                </span>
                <button
                  className="ui-action"
                  type="button"
                  disabled={saving}
                  onClick={() => (automatic ? setIds([]) : setIds(null))}
                >
                  {automatic ? "明确不使用此类资源" : "恢复助手建议"}
                </button>
              </div>
            )}
          </div>
        )}
      </section>
    );
  });
  return (
    <section
      className="platform-fields studio-catalog"
      aria-label="中台资源目录"
    >
      <RuntimeNativeChoice
        value={native}
        status={catalog.runtimeNative}
        disabled={saving}
        onChange={setNative}
      />
      <div className="studio-catalog-search">
        <label>
          搜索中台资源
          <input
            type="search"
            className="ui-field"
            placeholder="名称、标识或说明"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <button
          className="ui-action"
          type="button"
          onClick={reload}
          disabled={saving}
        >
          刷新目录
        </button>
      </div>
      {sections.some(Boolean) ? (
        sections
      ) : (
        <p role="status">当前已读取的目录中没有匹配的资源。</p>
      )}
      <button
        className="ui-action ui-primary"
        type="button"
        disabled={!dirty || saving}
        onClick={() => void save()}
      >
        保存资源选择
      </button>
    </section>
  );
}
