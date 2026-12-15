import { FactorySession, type FactoryRole } from "./FactorySession";
import { AvailableAgents } from "./AuthorizedCatalog";
import { FeedbackNotice } from "../../components/FeedbackNotice";
import { ControlIcon } from "../../components/ControlIcon";
import { useEffect, useRef, useState } from "react";
import { areas, type Area } from "./simulation";
import { useFactoryFeed, useFactoryRead } from "./factory-feed";
import { LiveCampus, flowLegend } from "./LiveCampus";
import {
  AgentDetail,
  Assets,
  Deliveries,
  Intake,
  Monitor,
  QualityDesk,
  Runtimes,
  TaskList,
} from "./FactoryAreas";
import { FactorySchedules, ScheduleRuns } from "./FactorySchedules";
import { FactoryTaskDetail } from "./FactoryTaskDetail";
import { RequirementForm } from "./FactoryForms";
import {
  TransactionDetail,
  TransactionList,
  type TransactionLink,
} from "./FactoryTransactions";
import { ProductionLine, type LineView } from "./FactoryLine";
import type { TaskScope } from "./assembly-model";
import {
  ContextHelp,
  FactoryGuide,
  Modal,
  ReadNotice,
} from "./FactoryControls";
import {
  when,
  type Agent,
  type FactoryNavigationTarget,
  type OpenAgent,
  type OpenTask,
  type TaskDetail,
  type TaskLink,
} from "./factory-model";
import "./factory.css";
import "./live-factory.css";

type Location =
  | { kind: "building"; area: Area; filter?: string }
  | { kind: "queue" }
  | { kind: "transactions" }
  | { kind: "schedules" }
  | { kind: "schedule-runs"; id: string; cursors: string[] }
  | { kind: "transaction"; link: TransactionLink }
  | { kind: "task"; link: TaskLink }
  | { kind: "agent"; id: string; version: string };
type ModalState = { kind: "new"; scope?: TaskScope } | { kind: "guide" };
const nameForArea = (id: Area) => areas.find((a) => a.id === id)!.name;
function locationKey(view: Location) {
  if (view.kind === "building")
    return view.kind + "-" + view.area + "-" + (view.filter ?? "");
  if (view.kind === "task" || view.kind === "transaction")
    return view.kind + "-" + view.link.id;
  if (view.kind === "schedule-runs")
    return view.kind + "-" + view.id + "-" + view.cursors.length;
  if (view.kind === "agent")
    return view.kind + "-" + view.id + "-" + view.version;
  return view.kind;
}
type LiveProps = {
  endpoint: string;
  onKnowledge: () => void;
  onSettings: () => void;
  initialTarget?: FactoryNavigationTarget;
  onEditAgent?: (agent: Agent) => Promise<void>;
};
export function LiveFactoryPage(props: LiveProps) {
  return (
    <FactorySession onSettings={props.onSettings}>
      {(role, accountId) => (
        <LiveFactoryContent
          key={accountId ?? role}
          {...props}
          role={role}
          accountId={accountId}
        />
      )}
    </FactorySession>
  );
}
function LiveFactoryContent({
  role,
  accountId,
  endpoint,
  onKnowledge,
  onSettings,
  initialTarget,
  onEditAgent,
}: LiveProps & { role: FactoryRole; accountId?: string }) {
  const personal = role === "user";
  const feed = useFactoryFeed(true, personal);
  const [history, setHistory] = useState<Location[]>(
      initialTarget?.kind === "task"
        ? [initialTarget]
        : personal
          ? [{ kind: "queue" }]
          : [],
    ),
    [modal, setModal] = useState<ModalState | null>(
      initialTarget?.kind === "new" ? initialTarget : null,
    );
  const [lineView, setLineView] = useState<LineView>({
    tab: "running",
    offset: 0,
  });
  const readBlocked = feed.state !== "live";
  const view = history[history.length - 1],
    open = Boolean(view),
    selectedArea = view?.kind === "building" ? view.area : null;
  const task = view?.kind === "task" ? view.link : null;
  const tracked = useFactoryRead<TaskDetail>(
    task && (!personal || !readBlocked)
      ? `/v1/tasks/${encodeURIComponent(task.id)}`
      : null,
    feed.revision,
  );
  const closeButton = useRef<HTMLButtonElement>(null),
    queueButton = useRef<HTMLButtonElement>(null),
    opener = useRef<HTMLElement | null>(null);
  const drawer = useRef<HTMLElement>(null);
  const viewKey = view ? locationKey(view) : "";
  useEffect(() => {
    if (open) {
      opener.current =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      closeButton.current?.focus({ preventScroll: true });
    } else if (opener.current) {
      const target = opener.current;
      opener.current = null;
      (target.isConnected && target !== document.body
        ? target
        : queueButton.current
      )?.focus({ preventScroll: true });
    }
  }, [open]);
  useEffect(() => {
    if (drawer.current) drawer.current.scrollTop = 0;
  }, [viewKey]);
  useEffect(() => {
    if (!open || modal) return;
    // A successful server action can remove the focused control before the next keypress.
    const onKey = (event: KeyboardEvent) => {
      if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        !document.querySelector("dialog[open]")
      ) {
        event.preventDefault();
        setHistory([]);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, modal]);
  const overview = () => setHistory([]);
  const openArea = (area: Area, filter?: string) => {
    if (area === "line")
      setLineView({ tab: filter === "ready" ? "ready" : "running", offset: 0 });
    setHistory([{ kind: "building", area, filter }]);
  };
  function push(next: Location) {
    setHistory((old) =>
      old.length && locationKey(old[old.length - 1]) === locationKey(next)
        ? [...old.slice(0, -1), next]
        : [...old, next].slice(-12),
    );
  }
  const onTask: OpenTask = (id, title, tab = "plan") =>
    push({ kind: "task", link: { id, title, tab } });
  const onAgent: OpenAgent = (id, version) =>
    push({ kind: "agent", id, version });
  const metrics = feed.overview?.areas;
  const quick: [string, string, number | undefined, () => void][] = [
    [
      "工作中",
      "working",
      metrics?.line.metrics.activeTasks,
      () =>
        setHistory([
          { kind: "building", area: "control", filter: "active_nodes" },
        ]),
    ],
    [
      "待人工验收",
      "review",
      metrics?.quality.metrics.pendingReview,
      () => openArea("quality", "pending_review"),
    ],
    [
      "质检失败",
      "blocked",
      metrics?.quality.metrics.failed,
      () => openArea("quality", "failed"),
    ],
    [
      "已验收",
      "done",
      metrics?.delivery.metrics.accepted,
      () => openArea("delivery"),
    ],
  ];
  const latest = feed.events.slice(0, 2);
  const areaProps = { revision: feed.revision, onTask };
  const availableAgents = (agentId?: string) => (
    <AvailableAgents
      agentId={agentId}
      onUse={(capability) =>
        setModal({
          kind: "new",
          scope: { capabilities: [capability], datasetIds: [], mcpTools: [] },
        })
      }
    />
  );
  function contents() {
    if (!view) return null;
    if (personal && readBlocked) return null;
    if (view.kind === "queue") return <TaskList {...areaProps} />;
    if (view.kind === "schedules")
      return (
        <FactorySchedules
          admin={!personal}
          stale={readBlocked}
          onRuns={(id) => push({ kind: "schedule-runs", id, cursors: [] })}
        />
      );
    if (view.kind === "schedule-runs")
      return (
        <ScheduleRuns
          id={view.id}
          cursors={view.cursors}
          onTask={onTask}
          onPage={(cursors) =>
            setHistory((h) => [...h.slice(0, -1), { ...view, cursors }])
          }
        />
      );
    if (view.kind === "transactions")
      return (
        <TransactionList
          accountId={accountId}
          revision={feed.revision}
          stale={readBlocked}
          onSelect={(link) => push({ kind: "transaction", link })}
        />
      );
    if (view.kind === "transaction")
      return (
        <TransactionDetail
          id={view.link.id}
          {...areaProps}
          stale={readBlocked}
          personal={personal}
          refresh={feed.refresh}
        />
      );
    if (view.kind === "task")
      return (
        <>
          <ReadNotice read={tracked} />
          {tracked.data && (
            <FactoryTaskDetail
              detail={tracked.data}
              tab={view.link.tab}
              onTab={(tab) =>
                setHistory((h) => [
                  ...h.slice(0, -1),
                  { kind: "task", link: { ...view.link, tab } },
                ])
              }
              onAgent={onAgent}
              onTransaction={(id) =>
                push({ kind: "transaction", link: { id, name: "所属事务" } })
              }
              onChange={feed.refresh}
              refreshTask={() => {
                tracked.retry();
                feed.refresh();
              }}
              stale={readBlocked || Boolean(tracked.error)}
            />
          )}
        </>
      );
    if (view.kind === "agent" && personal) return availableAgents(view.id);
    if (view.kind === "agent")
      return (
        <AgentDetail
          id={view.id}
          version={view.version}
          {...areaProps}
          onBased={onEditAgent}
          onChange={feed.refresh}
          stale={readBlocked}
        />
      );
    switch (view.area) {
      case "intake":
        return personal ? (
          <TaskList {...areaProps} />
        ) : (
          <Intake {...areaProps} />
        );
      case "control":
        return (
          <TaskList
            {...areaProps}
            initialState={view.filter ?? "in_progress"}
            title="工单与编排计划"
          />
        );
      case "line":
        return (
          <ProductionLine
            {...areaProps}
            onAgent={onAgent}
            userCapabilities={personal ? availableAgents() : undefined}
            view={lineView}
            onView={setLineView}
          />
        );
      case "quality":
        return <QualityDesk {...areaProps} initialFilter={view.filter} />;
      case "assets":
        return (
          <Assets
            personal={personal}
            revision={feed.revision}
            onKnowledge={onKnowledge}
          />
        );
      case "runtime":
        return <Runtimes {...areaProps} onAgent={onAgent} />;
      case "monitor":
        return <Monitor {...areaProps} />;
      case "delivery":
        return <Deliveries {...areaProps} />;
    }
  }
  const inSchedules =
    view?.kind === "schedules" || view?.kind === "schedule-runs";
  const title =
    view?.kind === "schedules"
      ? "定时任务"
      : view?.kind === "schedule-runs"
        ? "执行记录"
        : view?.kind === "building"
          ? nameForArea(view.area)
          : view?.kind === "task"
            ? tracked.data?.task.goal || view.link.title
            : view?.kind === "transactions"
              ? "事务"
              : view?.kind === "transaction"
                ? "事务详情"
                : view?.kind === "agent"
                  ? "智能体包版本详情"
                  : personal
                    ? "我的工单"
                    : "工单队列";
  return (
    <section className="fc fc-live" aria-label="智能工厂">
      <header className="fc-head">
        <h1>智能工厂</h1>
        <div className="fc-tabs">
          <button
            aria-pressed={
              (!personal || !view) &&
              !task &&
              !inSchedules &&
              view?.kind !== "transaction" &&
              view?.kind !== "transactions"
            }
            onClick={overview}
          >
            {personal ? "园区" : "全厂总览"}
          </button>
          <button
            aria-pressed={
              view?.kind === "transaction" || view?.kind === "transactions"
            }
            onClick={() => setHistory([{ kind: "transactions" }])}
          >
            事务
          </button>
          <button
            aria-pressed={inSchedules}
            onClick={() => setHistory([{ kind: "schedules" }])}
          >
            定时任务
          </button>
          <button
            aria-pressed={!!task}
            disabled={!task}
            onClick={() => task && onTask(task.id, task.title, task.tab)}
          >
            跟随工单
          </button>
        </div>
        <button
          type="button"
          className="fc-demo live-mode"
          onClick={onSettings}
          title={endpoint || "设置中台连接"}
        >
          中台实况
        </button>
        <button
          type="button"
          className="ui-action ui-quiet ui-small"
          onClick={() => setModal({ kind: "guide" })}
        >
          工厂说明
        </button>
        <button
          className="ui-action ui-primary"
          disabled={readBlocked}
          onClick={() => setModal({ kind: "new" })}
        >
          <ControlIcon name="plus" size={16} /> 新建需求
        </button>
      </header>
      <div className="fc-stats">
        {personal && (
          <>
            <button onClick={() => setHistory([{ kind: "queue" }])}>
              我的工单
            </button>
            <button onClick={() => openArea("line", "ready")}>
              可用智能体
            </button>
            <button onClick={() => openArea("assets")}>可访问的知识库</button>
          </>
        )}
        {quick.map(([label, klass, count, click]) => (
          <button key={label} className={klass} onClick={click}>
            <i />
            {label}
            <strong>{count ?? "—"}</strong>
          </button>
        ))}
        <button
          className="fc-queue-toggle"
          ref={queueButton}
          aria-controls="factory-live-inspector"
          aria-expanded={open}
          onClick={() => (open ? overview() : setHistory([{ kind: "queue" }]))}
        >
          {open ? "收起面板" : personal ? "展开工单" : "工单队列"}
        </button>
      </div>
      <FeedbackNotice
        tone="error"
        message={
          feed.error &&
          (feed.overview ? "当前显示上次快照" : "无法读取工厂数据") +
            " · " +
            feed.error
        }
      />
      <div className="fc-body">
        <div
          className="fc-scene"
          onClick={(e) => {
            if (
              open &&
              e.target instanceof Element &&
              e.target.closest(".fc-map") &&
              !e.target.closest("button")
            )
              overview();
          }}
        >
          <LiveCampus
            area={selectedArea}
            onArea={openArea}
            overview={feed.overview}
            events={feed.events}
            detail={task ? tracked.data : null}
            stale={readBlocked}
          />
          <aside
            ref={drawer}
            id="factory-live-inspector"
            aria-label="工厂详情面板"
            className="fc-inspector live-inspector"
            data-schedules={inSchedules}
            data-transactions={
              view?.kind === "transaction" || view?.kind === "transactions"
            }
            data-open={open}
            inert={!open}
            aria-hidden={!open}
          >
            <div className="fc-drawer-head">
              <h2>{title}</h2>
              <button
                type="button"
                ref={closeButton}
                onClick={overview}
                className="ui-icon-button ui-close"
                aria-label="关闭抽屉"
                title="关闭抽屉"
              >
                <ControlIcon name="x" size={17} />
              </button>
            </div>
            {history.length > 1 && (
              <button
                type="button"
                className="fc-back live-back"
                onClick={() => setHistory((h) => h.slice(0, -1))}
              >
                ← 返回上一级
              </button>
            )}
            <div className="live-drawer-content" key={viewKey}>
              {contents()}
            </div>
          </aside>
        </div>
        <div className="fc-tools">
          <div className="eco-legend" aria-label="线路图例">
            {flowLegend.map(([label, color]) => (
              <span key={label}>
                <i style={{ background: color }} />
                {label}
              </span>
            ))}
            <ContextHelp id="factory-flows" label="解释：园区流向" />
          </div>
          <span className={"live-sync " + feed.state} role="status">
            <i />
            {feed.state === "live"
              ? "实时连接"
              : feed.state === "loading"
                ? "正在连接中台"
                : "连接中断 · 正在重连"}
            {feed.overview && (
              <time>快照 {when(feed.overview.observedAt, true)}</time>
            )}
          </span>
          {feed.error && (
            <button type="button" onClick={onSettings}>
              连接设置
            </button>
          )}
          <button type="button" onClick={feed.refresh}>
            刷新
          </button>
        </div>
      </div>
      {
        <footer className="fc-events">
          <strong>最近动态</strong>
          {latest.length ? (
            latest.map((e) => (
              <button
                key={e.id}
                title={e.message}
                onClick={() => onTask(e.taskId, e.taskId, "monitor")}
              >
                <time>{when(e.occurredAt, true)}</time>
                <span>{e.message}</span>
              </button>
            ))
          ) : (
            <span className="live-subtle">
              {feed.overview ? "暂无任务动态" : "正在读取中台记录"}
            </span>
          )}
        </footer>
      }
      {modal?.kind === "new" && (
        <RequirementForm
          seed={modal.scope}
          personal={personal}
          stale={readBlocked}
          onClose={() => setModal(null)}
          onCreated={onTask}
          refresh={feed.refresh}
        />
      )}
      {modal?.kind === "guide" && (
        <Modal title="智能工厂说明" onClose={() => setModal(null)}>
          <FactoryGuide />
        </Modal>
      )}
    </section>
  );
}
