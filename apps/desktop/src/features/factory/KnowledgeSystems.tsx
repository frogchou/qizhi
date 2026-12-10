import { useState } from "react";
import { factoryApi } from "./factory-client";
import { useFactoryRead } from "./factory-feed";
import { ReadNotice } from "./FactoryControls";

const path = "/v1/factory/knowledge-systems";
type System = {
  id: string;
  name: string;
  provider: string;
  baseUrl: string;
  enabled: boolean;
  managed: boolean;
  status: string;
  count: number;
};
type Registry = {
  systems: System[];
  providers: string[];
  tools: string[];
  version: number;
};
const empty = {
  id: "",
  name: "",
  provider: "ragflow",
  baseUrl: "",
  apiKey: "",
};
export function KnowledgeSystems({
  revision,
  selected,
  select,
  refresh,
}: {
  revision: string;
  selected: string;
  select: (id: string) => void;
  refresh: () => void;
}) {
  const read = useFactoryRead<Registry>(path, revision);
  const [editing, setEditing] = useState(false),
    [existing, setExisting] = useState(false);
  const [draft, setDraft] = useState(empty),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  function edit(s?: System) {
    setExisting(!!s);
    setEditing(true);
    setMessage("");
    setDraft(
      s
        ? {
            name: s.name,
            id: s.id,
            provider: s.provider,
            baseUrl: s.baseUrl,
            apiKey: "",
          }
        : empty,
    );
  }
  async function run(action: string, id?: string) {
    setBusy(true);
    setMessage("");
    try {
      const result = await factoryApi.post<{ count?: number }>(
        path,
        id
          ? { action, id }
          : action === "refresh"
            ? { action }
            : { action, ...draft },
      );
      if (action === "test")
        setMessage("连接成功，可读取 " + result.count + " 个知识库。");
      else {
        setEditing(false);
        setDraft(empty);
        if (action === "disable" && selected === id) select("");
        refresh();
        setMessage(
          action === "refresh" ? "已重新读取知识库目录。" : "连接配置已更新。",
        );
      }
    } catch {
      setMessage("操作失败，请检查系统标识、地址、凭据和中台连接。");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="kb-registry">
      <ReadNotice read={read} />
      <div className="live-bar">
        <strong>系统连接</strong>
        <button disabled={busy || editing} onClick={() => run("refresh")}>
          刷新目录
        </button>
        <button disabled={busy || editing} onClick={() => edit()}>
          添加系统
        </button>
      </div>
      {editing && (
        <form
          className="kb-editor"
          onSubmit={(e) => {
            e.preventDefault();
            void run("save");
          }}
        >
          <strong>{existing ? "编辑连接" : "添加知识库系统"}</strong>
          <label>
            类型
            <select
              value={draft.provider}
              disabled={existing}
              onChange={(e) => setDraft({ ...draft, provider: e.target.value })}
            >
              {read.data?.providers.map((p) => (
                <option value={p} key={p}>
                  {p === "ragflow" ? "RAGFlow" : p}
                </option>
              ))}
            </select>
          </label>
          <label>
            名称
            <input
              required
              maxLength={80}
              value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
            />
          </label>
          <label>
            系统标识
            <input
              required
              disabled={existing}
              pattern="[a-z][a-z0-9_\-]{0,30}"
              placeholder="例如 research"
              value={draft.id}
              onChange={(e) => setDraft({ ...draft, id: e.target.value })}
            />
          </label>
          <label>
            服务地址
            <input
              required
              type="url"
              placeholder="https://rag.example.com"
              value={draft.baseUrl}
              onChange={(e) => setDraft({ ...draft, baseUrl: e.target.value })}
            />
          </label>
          <label>
            API Key
            <input
              required={!existing}
              type="password"
              autoComplete="new-password"
              placeholder={existing ? "留空沿用，改地址需重新填写" : ""}
              value={draft.apiKey}
              onChange={(e) => setDraft({ ...draft, apiKey: e.target.value })}
            />
          </label>
          <div className="live-bar">
            <button disabled={busy} type="button" onClick={() => run("test")}>
              测试连接
            </button>
            <button disabled={busy} type="submit">
              保存
            </button>
            <button
              disabled={busy}
              type="button"
              onClick={() => {
                setEditing(false);
                setMessage("");
                setDraft(empty);
              }}
            >
              取消
            </button>
          </div>
        </form>
      )}
      <div role="status">{busy ? "正在连接…" : message}</div>
      {read.data?.systems.map((s) => (
        <article
          key={s.id}
          className="kb-system"
          data-selected={selected === s.id}
        >
          <div className="live-bar">
            <strong>{s.name}</strong>
            <span data-state={s.status}>
              {s.status === "connected"
                ? "已连接"
                : s.enabled
                  ? "连接失败"
                  : "已停用"}
            </span>
          </div>
          <small>
            {s.provider === "ragflow" ? "RAGFlow" : s.provider} ·{" "}
            {s.managed ? s.id : "中台环境配置"}
          </small>
          <small>{s.baseUrl}</small>
          <div className="live-bar">
            <button
              aria-pressed={selected === s.id}
              disabled={busy || editing || s.status !== "connected"}
              onClick={() => select(selected === s.id ? "" : s.id)}
            >
              {selected === s.id ? "查看全部系统" : "查看知识库 · " + s.count}
            </button>
            {s.managed && (
              <>
                <button disabled={busy || editing} onClick={() => edit(s)}>
                  编辑
                </button>
                <button
                  disabled={busy || editing}
                  onClick={() => run(s.enabled ? "disable" : "enable", s.id)}
                >
                  {s.enabled ? "停用" : "启用"}
                </button>
              </>
            )}
          </div>
        </article>
      ))}
      {read.data && (
        <details>
          <summary>
            智能体工具 · v{read.data.version} · {read.data.tools.length} 项
          </summary>
          <p>
            智能体按工单范围发现知识库、检索片段并阅读文档。连接凭据保存在中台。
          </p>
          {read.data.tools.map((t) => (
            <code key={t}>{t}</code>
          ))}
        </details>
      )}
    </section>
  );
}
