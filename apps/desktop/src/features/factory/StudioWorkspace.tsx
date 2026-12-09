import { useCallback, useEffect, useId, useRef, useState } from "react";
import { AssemblyNavigation, type StudioTab } from "./AssemblyNavigation";
import { ControlIcon } from "../../components/ControlIcon";
import { factoryErrorMessage } from "./factory-client";
import { StudioConversation } from "./StudioConversation";
import { StudioAgentManager } from "./StudioAgentManager";
import {
  studioRequest,
  type StudioAgent,
  type StudioTarget,
} from "./studio-client";
import "./studio-platform.css";
export function StudioWorkspace({
  active,
  endpoint,
  onSettings,
  initialTarget,
}: {
  active: boolean;
  endpoint: string;
  onSettings: () => void;
  initialTarget?: StudioTarget;
}) {
  const [items, setItems] = useState<StudioAgent[]>([]);
  const [selected, setSelected] = useState("");
  const [catalogueReady, setCatalogueReady] = useState(false);
  const [conversationVisit, setConversationVisit] = useState(0);
  const [targetToCreate, setTargetToCreate] = useState<StudioTarget>();
  const [tab, setTab] = useState<StudioTab>("manage");
  const [revisionPrompt, setRevisionPrompt] = useState("");
  const selectionSequence = useRef(0);
  const [upgradeBase, setUpgradeBase] = useState<string>();
  const [busy, setBusy] = useState(false);
  const actionLock = useRef(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const id = useId();
  const pendingTarget = useRef(initialTarget);
  const agent = items.find((item) => item.agentId === selected);
  const list = useCallback(async () => {
    const response = await studioRequest<{ items: StudioAgent[] }>({
      operation: "list",
    });
    if (
      !Array.isArray(response?.items) ||
      response.items.some(
        (v) =>
          !v || typeof v.agentId !== "string" || !Array.isArray(v.versions),
      )
    )
      throw Error("装配平台返回的项目目录无效。");
    return response.items;
  }, []);
  const refresh = useCallback(async () => setItems(await list()), [list]);
  useEffect(() => {
    if (!active) return;
    let current = true;
    void list().then(
      (next) => {
        if (!current) return;
        setItems(next);
        setCatalogueReady(true);
        setError("");
        const target = pendingTarget.current;
        if (target) {
          pendingTarget.current = undefined;
          const project = next.find((v) => v.agentId === target.agentId);
          if (project) {
            choose(project);
            setTab("assemble");
          } else {
            setTargetToCreate(target);
            setTab("manage");
          }
        }
      },
      (e) => {
        if (current) {
          setError(factoryErrorMessage(e));
          setCatalogueReady(true);
        }
      },
    );
    return () => {
      current = false;
    };
  }, [active, list]);
  function choose(item?: StudioAgent) {
    selectionSequence.current++;
    setRevisionPrompt("");
    setUpgradeBase(undefined);
    setSelected(item?.agentId ?? "");
    setConversationVisit((v) => v + 1);
    setNotice("");
    setError("");
  }
  async function action(
    run: () => Promise<void>,
    message: string | (() => string),
  ) {
    if (actionLock.current) return;
    const visit = selectionSequence.current;
    actionLock.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await run();
      if (selectionSequence.current === visit)
        setNotice(typeof message === "function" ? message() : message);
    } catch (e) {
      if (selectionSequence.current === visit) setError(factoryErrorMessage(e));
    } finally {
      actionLock.current = false;
      setBusy(false);
    }
  }
  function startUpgrade(selectedDigest: string, upgrade: string) {
    if (!agent) return;
    const visit = selectionSequence.current;
    void action(async () => {
      const project = await studioRequest<StudioAgent>({
        operation: "update",
        id: agent.agentId,
        body: { version: upgrade, revision: agent.revision },
      });
      if (project.agentId !== agent.agentId || project.version !== upgrade)
        throw Error("新版本未保存，请刷新项目。");
      setItems((old) =>
        old.map((item) => (item.agentId === project.agentId ? project : item)),
      );
      if (visit !== selectionSequence.current) return;
      choose(project);
      setUpgradeBase(selectedDigest);
      setRevisionPrompt(
        "请保留所选生成包的职责、流程、脚本和配置，按版本 " +
          upgrade +
          " 整理升级草稿。",
      );
      setTab("assemble");
    }, "");
  }
  if (!active) return null;
  return (
    <section className="fc assembly-studio" aria-label="智能体装配">
      <div className="studio-shell" data-conversation={tab === "assemble"}>
        <header className="studio-header">
          <h1>智能体装配</h1>
          <button
            type="button"
            className="ui-action ui-quiet studio-connection"
            title={endpoint}
            onClick={onSettings}
          >
            <ControlIcon name="sliders" /> 装配连接设置
          </button>
        </header>
        <AssemblyNavigation
          includeTests={false}
          id={id}
          tab={tab}
          onSelect={setTab}
        />
        <section
          className={
            tab === "assemble"
              ? "studio-assembly-panel"
              : tab === "manage"
                ? "studio-management-panel"
                : "platform-panel"
          }
          id={id + "-panel-" + tab}
          role="tabpanel"
          aria-labelledby={id + "-tab-" + tab}
        >
          {tab === "manage" ? (
            <StudioAgentManager
              items={items}
              loading={busy || !catalogueReady}
              onRefresh={refresh}
              onOpen={(item, nextTab = "assemble") => {
                choose(item);
                setTab(nextTab);
              }}
              initialCreate={targetToCreate}
              onConsumedTarget={() => setTargetToCreate(undefined)}
            />
          ) : (
            <>
              <div className="studio-command">
                <label className="assembly-field studio-draft">
                  装配项目
                  <select
                    value={selected}
                    disabled={busy}
                    onChange={(e) =>
                      choose(items.find((v) => v.agentId === e.target.value))
                    }
                  >
                    <option value="">{"新建装配对话"}</option>
                    {items.map((v) => (
                      <option key={v.agentId} value={v.agentId}>
                        {v.displayName} · {v.agentId}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              {tab === "assemble" && (
                <StudioConversation
                  key={conversationVisit}
                  initialMessage={revisionPrompt}
                  initialBaseDigest={upgradeBase}
                  agent={agent}
                  busy={busy || !catalogueReady}
                  act={action}
                  refresh={refresh}
                  onCreated={(item) => {
                    setItems((old) => [
                      item,
                      ...old.filter((v) => v.agentId !== item.agentId),
                    ]);
                    setSelected(item.agentId);
                  }}
                  onUpgrade={startUpgrade}
                />
              )}
            </>
          )}
          {busy && <p role="status">正在处理…</p>}
          {notice && <p role="status">{notice}</p>}
          {error && <p role="alert">{error}</p>}
        </section>
      </div>
    </section>
  );
}
