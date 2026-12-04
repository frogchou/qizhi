import { useEffect, useRef, useState, type FormEvent } from "react";
import { ControlIcon } from "../../components/ControlIcon";
import { Modal } from "./FactoryControls";
import { factoryErrorMessage } from "./factory-client";
import { stateName } from "./factory-model";
import {
  studioRequest,
  type StudioAgent,
  type StudioTarget,
} from "./studio-client";
import "./studio-manager.css";

type OpenAgent = (agent: StudioAgent, tab?: "assemble" | "test") => void;
type AgentFields = Pick<
  StudioAgent,
  "agentId" | "displayName" | "description" | "version"
>;
type Editor = {
  kind: "create" | "edit";
  fields: AgentFields;
  revision?: number;
};
type Filter = "all" | "local" | "pushed";
const pageSize = 12;
const published = (agent: StudioAgent) =>
  agent.versions.find((v) => v.state === "pushed" || Boolean(v.releaseStatus));

function newEditor(target?: StudioTarget): Editor {
  return {
    kind: "create",
    fields: {
      agentId: target?.agentId ?? "agent-" + crypto.randomUUID().slice(0, 12),
      displayName: target?.displayName ?? "",
      description: target?.description ?? "",
      version: target?.version ?? "1.0.0",
    },
  };
}

export function StudioAgentManager({
  items,
  loading,
  onRefresh,
  onOpen,
  initialCreate,
  onConsumedTarget,
}: {
  items: StudioAgent[];
  loading: boolean;
  onRefresh: () => Promise<void>;
  onOpen: OpenAgent;
  initialCreate?: StudioTarget;
  onConsumedTarget?: () => void;
}) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [page, setPage] = useState(0);
  const [editor, setEditor] = useState<Editor>();
  const [removing, setRemoving] = useState<StudioAgent>();
  const [readAgent, setReadAgent] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const lock = useRef(false);
  const handledTarget = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (initialCreate && handledTarget.current !== initialCreate.visit) {
      handledTarget.current = initialCreate.visit;
      setEditor(newEditor(initialCreate));
      setError("");
      onConsumedTarget?.();
    }
  }, [initialCreate, onConsumedTarget]);

  const term = query.trim().toLocaleLowerCase();
  const matches = items.filter((agent) => {
    if (filter !== "all" && (filter === "pushed") !== Boolean(published(agent)))
      return false;
    return (
      !term ||
      [
        agent.displayName,
        agent.agentId,
        agent.description,
        agent.version,
        ...agent.versions.map((v) => v.version),
      ].some((value) => value?.toLocaleLowerCase().includes(term))
    );
  });
  const last = Math.max(0, Math.ceil(matches.length / pageSize) - 1);
  const current = Math.min(last, page);
  const shown = matches.slice(current * pageSize, (current + 1) * pageSize);
  const detail = items.find((item) => item.agentId === readAgent);

  function clearMessages() {
    setError("");
    setNotice("");
  }
  function editAgent(agent: StudioAgent) {
    clearMessages();
    setReadAgent(undefined);
    const { agentId, displayName, description, version, revision } = agent;
    setEditor({
      kind: "edit",
      fields: { agentId, displayName, description, version },
      revision,
    });
  }
  async function act(run: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    clearMessages();
    try {
      await run();
    } catch (reason) {
      setError(factoryErrorMessage(reason));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  function change(field: keyof AgentFields, value: string) {
    setEditor(
      (old) => old && { ...old, fields: { ...old.fields, [field]: value } },
    );
  }
  function save(event: FormEvent) {
    event.preventDefault();
    if (!editor) return;
    const { agentId, displayName, description, version } = editor.fields;
    const fields = {
      displayName: displayName.trim(),
      description: description.trim(),
      version: version.trim(),
    };
    void act(async () => {
      const creating = editor.kind === "create";
      const saved = await studioRequest<StudioAgent>(
        creating
          ? {
              operation: "create",
              body: { ...fields, agentId: agentId.trim() },
            }
          : {
              operation: "update",
              id: agentId,
              body: { ...fields, revision: editor.revision },
            },
      );
      if (saved?.agentId !== agentId.trim())
        throw Error("未能确认智能体信息，请刷新列表。");
      setEditor(undefined);
      await onRefresh();
      if (creating) onOpen(saved, "assemble");
      else setNotice("已保存智能体信息。");
    });
  }
  async function remove() {
    if (!removing) return;
    const receipt = await studioRequest<{ archived: boolean }>({
      operation: "archive",
      id: removing.agentId,
    });
    if (!receipt?.archived) throw Error("平台未确认删除，请刷新列表。");
    setRemoving(undefined);
    await onRefresh();
    setNotice("已从装配平台移除该智能体。");
  }
  const formError = error && (
    <p className="manager-error" role="alert">
      {error}
    </p>
  );
  return (
    <section className="studio-manager-list" aria-label="装配平台智能体列表">
      <div className="manager-toolbar">
        <label className="manager-search">
          <ControlIcon name="search" />
          <input
            type="search"
            aria-label="搜索智能体"
            placeholder="搜索名称、标识、职责或版本"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(0);
            }}
          />
        </label>
        <select
          className="ui-field manager-filter"
          aria-label="筛选推送状态"
          value={filter}
          onChange={(e) => {
            setFilter(e.target.value as Filter);
            setPage(0);
          }}
        >
          <option value="all">全部推送状态</option>
          <option value="local">未推送</option>
          <option value="pushed">已推送</option>
        </select>
        <div className="manager-toolbar-actions">
          <button
            className="ui-action"
            disabled={busy || loading}
            onClick={() => void act(onRefresh)}
          >
            刷新
          </button>
          <button
            className="ui-action ui-primary"
            onClick={() => {
              clearMessages();
              setEditor(newEditor());
            }}
          >
            <ControlIcon name="plus" />
            新建智能体
          </button>
        </div>
      </div>
      {error && !editor && !removing && !detail && formError}
      {notice && (
        <p role="status" className="manager-notice">
          {notice}
        </p>
      )}
      <div className="manager-paper" aria-busy={loading}>
        <div className="manager-heading">
          <h2>智能体列表</h2>
          <span>
            {term || filter !== "all"
              ? `匹配 ${matches.length} / ${items.length} 个`
              : `共 ${items.length} 个`}
          </span>
        </div>
        {shown.length > 0 ? (
          <div className="manager-grid-scroll">
            <table className="manager-grid">
              <thead>
                <tr>
                  <th scope="col">智能体</th>
                  <th scope="col">开发版本</th>
                  <th scope="col">工厂发布</th>
                  <th scope="col">操作</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((agent) => {
                  const pushed = published(agent);
                  return (
                    <tr key={agent.agentId}>
                      <td>
                        <button
                          type="button"
                          className="manager-name"
                          onClick={() => {
                            clearMessages();
                            setReadAgent(agent.agentId);
                          }}
                        >
                          {agent.displayName}
                        </button>
                        <div className="manager-desc" title={agent.description}>
                          {agent.description || agent.agentId}
                        </div>
                      </td>
                      <td>
                        <span className="manager-version">
                          v{agent.version}
                        </span>
                      </td>
                      <td>
                        {pushed ? (
                          <>
                            <span
                              className="manager-status"
                              data-ready={pushed.releaseStatus === "ready"}
                            >
                              {pushed.releaseStatus
                                ? stateName(pushed.releaseStatus)
                                : "已推送"}
                            </span>
                            <small className="manager-released-version">
                              v{pushed.version}
                            </small>
                          </>
                        ) : (
                          <span className="manager-muted">未推送</span>
                        )}
                      </td>
                      <td>
                        <div className="manager-row-actions">
                          <button
                            type="button"
                            className="manager-link"
                            onClick={() => onOpen(agent, "assemble")}
                          >
                            继续装配
                          </button>
                          <button
                            type="button"
                            className="manager-link"
                            onClick={() => editAgent(agent)}
                          >
                            编辑
                          </button>
                          <button
                            type="button"
                            className="manager-link manager-delete"
                            onClick={() => {
                              clearMessages();
                              setRemoving(agent);
                            }}
                          >
                            删除
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="manager-empty">
            <span className="manager-empty-icon">
              <ControlIcon
                name={items.length ? "search" : "layers"}
                size={26}
              />
            </span>
            <h3>
              {loading
                ? "正在读取智能体…"
                : items.length
                  ? "没有匹配的智能体"
                  : "还没有智能体"}
            </h3>
            {!loading &&
              (items.length > 0 ? (
                <button
                  type="button"
                  className="manager-link"
                  onClick={() => {
                    setFilter("all");
                    setQuery("");
                    setPage(0);
                  }}
                >
                  清除筛选
                </button>
              ) : (
                <p>新建一个智能体，和装配助手讨论它要完成的工作。</p>
              ))}
          </div>
        )}
        {last > 0 && (
          <nav className="manager-pages" aria-label="智能体列表分页">
            <button
              className="ui-action ui-small"
              disabled={current === 0}
              onClick={() => setPage(current - 1)}
            >
              上一页
            </button>
            <span>
              {current + 1} / {last + 1}
            </span>
            <button
              className="ui-action ui-small"
              disabled={current === last}
              onClick={() => setPage(current + 1)}
            >
              下一页
            </button>
          </nav>
        )}
      </div>
      {editor && (
        <Modal
          title={editor.kind === "create" ? "新建智能体" : "编辑智能体"}
          closeDisabled={busy}
          onClose={() => {
            setEditor(undefined);
            clearMessages();
          }}
        >
          <form onSubmit={save} className="manager-form">
            <label>
              智能体名称
              <input
                className="ui-field"
                required
                maxLength={160}
                autoFocus
                value={editor.fields.displayName}
                onChange={(e) => change("displayName", e.target.value)}
                placeholder="例如，周报整理助手"
              />
            </label>
            <label>
              职责说明 <small>选填</small>
              <textarea
                className="ui-field"
                rows={3}
                maxLength={16000}
                value={editor.fields.description}
                onChange={(e) => change("description", e.target.value)}
                placeholder="也可以稍后在对话中说明"
              />
            </label>
            <details open={editor.kind === "edit" || undefined}>
              <summary>标识与版本</summary>
              <div className="manager-identity">
                <label>
                  智能体标识
                  <input
                    className="ui-field"
                    required
                    maxLength={96}
                    readOnly={editor.kind === "edit"}
                    value={editor.fields.agentId}
                    onChange={(e) => change("agentId", e.target.value)}
                  />
                </label>
                <label>
                  开发版本
                  <input
                    className="ui-field"
                    required
                    maxLength={32}
                    value={editor.fields.version}
                    onChange={(e) => change("version", e.target.value)}
                  />
                </label>
              </div>
            </details>
            {formError}
            {editor.kind === "edit" && error && (
              <button
                type="button"
                className="manager-link"
                disabled={busy}
                onClick={() =>
                  void act(async () =>
                    editAgent(
                      await studioRequest<StudioAgent>({
                        operation: "agentDetail",
                        id: editor.fields.agentId,
                      }),
                    ),
                  )
                }
              >
                载入最新信息
              </button>
            )}
            <footer>
              <button
                type="button"
                className="ui-action"
                disabled={busy}
                onClick={() => {
                  setEditor(undefined);
                  clearMessages();
                }}
              >
                取消
              </button>
              <button
                className="ui-action ui-primary"
                disabled={busy || !editor.fields.displayName.trim()}
              >
                {editor.kind === "create" ? "创建并装配" : "保存修改"}
              </button>
            </footer>
          </form>
        </Modal>
      )}
      {removing && (
        <Modal
          title="删除智能体"
          closeDisabled={busy}
          onClose={() => {
            setRemoving(undefined);
            clearMessages();
          }}
        >
          <p>
            从装配平台移除「{removing.displayName}」？工厂已接收的版本会保留。
          </p>
          {formError}
          <footer className="manager-footer">
            <button
              className="ui-action"
              disabled={busy}
              onClick={() => {
                setRemoving(undefined);
                clearMessages();
              }}
            >
              取消
            </button>
            <button
              className="ui-action manager-confirm-delete"
              disabled={busy}
              onClick={() => void act(remove)}
            >
              确认删除
            </button>
          </footer>
        </Modal>
      )}
      {detail && (
        <Modal
          title={detail.displayName}
          closeDisabled={busy}
          onClose={() => {
            setReadAgent(undefined);
            clearMessages();
          }}
        >
          <dl className="manager-detail">
            <dt>智能体标识</dt>
            <dd>{detail.agentId}</dd>
            <dt>开发版本</dt>
            <dd>v{detail.version}</dd>
            <dt>职责说明</dt>
            <dd>{detail.description || "尚未填写"}</dd>
          </dl>
          <div className="manager-heading-versions">
            <h3>版本记录</h3>
            {published(detail) && (
              <button
                className="ui-action ui-small"
                disabled={busy}
                onClick={() =>
                  void act(async () => {
                    const versions = new Set(
                      detail.versions
                        .filter((v) => v.state === "pushed" || v.releaseStatus)
                        .map((v) => v.version),
                    );
                    try {
                      for (const version of versions)
                        await studioRequest({
                          operation: "releaseDetail",
                          id: detail.agentId,
                          version,
                        });
                    } finally {
                      await onRefresh();
                    }
                    setNotice("已读取工厂发布状态。");
                  })
                }
              >
                刷新工厂状态
              </button>
            )}
          </div>
          {formError}
          {detail.versions.length ? (
            <ul className="manager-versions">
              {detail.versions.map((v) => (
                <li key={v.packageDigest}>
                  <strong>v{v.version}</strong>
                  <span>
                    {v.releaseStatus
                      ? stateName(v.releaseStatus)
                      : v.trialId
                        ? "已有试跑"
                        : "已生成"}
                  </span>
                  <code title={v.packageDigest}>
                    {v.packageDigest.slice(0, 12)}
                  </code>
                </li>
              ))}
            </ul>
          ) : (
            <p className="manager-muted">尚未生成版本。</p>
          )}
          <footer className="manager-footer">
            <button className="ui-action" onClick={() => editAgent(detail)}>
              编辑信息
            </button>
            {detail.versions.length > 0 && (
              <button
                className="ui-action"
                onClick={() => {
                  setReadAgent(undefined);
                  onOpen(detail, "test");
                }}
              >
                查看测试
              </button>
            )}
            <button
              className="ui-action ui-primary"
              onClick={() => {
                setReadAgent(undefined);
                onOpen(detail, "assemble");
              }}
            >
              继续装配
            </button>
          </footer>
        </Modal>
      )}
    </section>
  );
}
