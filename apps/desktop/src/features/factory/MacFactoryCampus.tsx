import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ControlIcon } from "../../components/ControlIcon";
import { FeedbackScope } from "../../components/FeedbackNotice";
import { useFactoryMode } from "./factory-client";
import { useFactoryFeed } from "./factory-feed";
import { stateName, when, type Task } from "./factory-model";
import { MacCampusDecision } from "./MacCampusDecision";
import { MacCampusOutput } from "./MacCampusOutput";
import { MacCampusTaskWorkbench } from "./MacCampusTaskWorkbench";
import { MacCampusViewport } from "./MacCampusViewport";
import { campusDemoTasks } from "./mac-campus-demo";
import { useCampusTaskDetail, useCampusTaskList } from "./mac-campus-feed";
import {
  campusBuildings,
  projectCampusTask,
  type CampusBuilding,
  type CampusRoute,
} from "./mac-campus-model";
import {
  campusStations,
  hubEquipmentStatus,
  projectHubOperations,
  stationHasTask,
} from "./mac-campus-stations";
import {
  buildCampusTrace,
  type CampusStep,
  type CampusTrace,
} from "./mac-campus-trace";
import { campusTraffic, campusTrafficLayout } from "./mac-campus-traffic";
import "./mac-factory-campus.css";

type Output = ReturnType<typeof projectCampusTask>["outputs"][number];
type Tour = {
  stepId: string;
  origin: CampusBuilding | null;
  flight: CampusRoute | null;
};
const demos: Task[] = campusDemoTasks.map(({ task }) => ({
  id: task.id,
  taskId: task.id,
  goal: task.goal,
  state: task.state,
  sourceSystem: task.source_system ?? "",
  acceptanceMode: task.acceptance_mode,
  createdAt: task.created_at,
  updatedAt: task.updated_at,
  planVersion: null,
}));

type CampusActions = {
  onOpenWorkbench: () => void;
  onCreateTask: () => void;
};

export default function MacFactoryCampus(actions: CampusActions) {
  const connection = useFactoryMode();
  if (connection.mode === "loading")
    return <p role="status">正在读取工厂设置…</p>;
  return (
    <CampusView
      key={connection.revision}
      mode={connection.mode}
      connectionError={connection.error}
      {...actions}
    />
  );
}

function CampusView({
  mode,
  connectionError,
  onOpenWorkbench,
  onCreateTask,
}: CampusActions & {
  mode: ReturnType<typeof useFactoryMode>["mode"];
  connectionError?: string;
}) {
  const live = mode === "live";
  const demo = mode === "demo";
  const feed = useFactoryFeed(live);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const revision = feed.revision + refreshVersion;
  const list = useCampusTaskList(live, revision);
  const [selection, setSelection] = useState<Task>();
  const [observedTasks, setObservedTasks] = useState<
    Record<string, Task["state"] | undefined>
  >({});
  const items = (demo ? demos : list.items)
    .map((item) => ({
      ...item,
      state: observedTasks[item.taskId + "/" + item.updatedAt] ?? item.state,
    }))
    .sort(
      (a, b) =>
        b.createdAt.localeCompare(a.createdAt) ||
        b.taskId.localeCompare(a.taskId),
    );
  const current =
    selection && items.find((item) => item.taskId === selection.taskId);
  const selected =
    live && list.empty ? undefined : (current ?? selection ?? items[0]);
  const selectedId = selected?.taskId;
  const selectedRef = useRef(selectedId);
  useLayoutEffect(() => {
    selectedRef.current = selectedId;
  }, [selectedId]);
  useEffect(() => {
    if (selected)
      setSelection((previous) =>
        previous?.taskId === selected.taskId
          ? previous
          : (previous ?? selected),
      );
  }, [selected]);

  const read = useCampusTaskDetail(live, selectedId, revision);
  const detail = demo
    ? campusDemoTasks.find(({ task }) => task.id === selectedId)
    : read.data;
  const reportedTask = detail?.task;
  const selectedSummary =
    list.items.find((item) => item.taskId === selectedId) ?? selection;
  useEffect(() => {
    if (
      live &&
      reportedTask &&
      selectedSummary?.taskId === reportedTask.id &&
      reportedTask.updated_at >= selectedSummary.updatedAt &&
      reportedTask.state !== selectedSummary.state
    )
      setObservedTasks((previous) => {
        const key = reportedTask.id + "/" + selectedSummary.updatedAt;
        return previous[key] === reportedTask.state
          ? previous
          : { ...previous, [key]: reportedTask.state };
      });
  }, [live, reportedTask, selectedSummary]);
  const trace = useMemo(() => detail && buildCampusTrace(detail), [detail]);
  const task = useMemo(
    () => (detail && trace ? projectCampusTask(detail, trace) : null),
    [detail, trace],
  );
  const [building, setBuilding] = useState<CampusBuilding | null>(null);
  const [stationId, setStation] = useState<string | null>(null);
  const [tour, setTour] = useState<Tour | null>(null);
  const [output, setOutput] = useState<Output | null>(null);
  const [dockOpen, setDockOpen] = useState(true);
  const dockTitle = useRef<HTMLHeadingElement>(null);
  const outputTrigger = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!live || !list.empty) return;
    outputTrigger.current = null;
    setSelection(undefined);
    setBuilding(null);
    setStation(null);
    setTour(null);
    setOutput(null);
  }, [live, list.empty]);
  const groups = useMemo(
    () =>
      task && detail
        ? campusTraffic(
            [
              {
                id: task.id,
                goal: detail.task.goal,
                view: task,
              },
            ],
            "history",
          )
        : [],
    [task, detail],
  );
  const hubOperations = useMemo(
    () => projectHubOperations(task ? [task] : [], live),
    [task, live],
  );
  const station = stationId
    ? campusStations.find((item) => item.id === stationId)
    : undefined;
  const tourIndex =
    tour && trace
      ? Math.max(
          0,
          trace.tour.findIndex((step) => step.id === tour.stepId),
        )
      : 0;
  const tourStep = tour ? trace?.tour[tourIndex] : undefined;
  const location = building ? campusBuildings[building].label : "栖知园区";
  const pending =
    trace?.pending.filter((item) =>
      building ? item.building === building : !item.building,
    ) ?? [];
  const stale = read.loading || Boolean(read.error || feed.error);
  const pendingHere = building
    ? pending.length > 0
    : Boolean(trace?.pending.length);
  const dockVisible =
    (dockOpen || building || tour) &&
    Boolean(selected || building || read.error);

  useEffect(() => {
    if (!output && outputTrigger.current) {
      outputTrigger.current.focus({ preventScroll: true });
      outputTrigger.current = null;
    }
  }, [output]);

  function openTask(item: Task) {
    if (item.taskId === selectedId) {
      setDockOpen(true);
      return;
    }
    selectedRef.current = item.taskId;
    outputTrigger.current = null;
    setSelection(item);
    setBuilding(null);
    setStation(null);
    setTour(null);
    setOutput(null);
    setDockOpen(true);
  }

  function openBuilding(id: CampusBuilding) {
    setBuilding(id);
    setStation(null);
    setDockOpen(true);
    if (tour) setTour(null);
    requestAnimationFrame(() =>
      dockTitle.current?.focus({ preventScroll: true }),
    );
  }

  function returnToCampus() {
    setBuilding(null);
    setStation(null);
    setTour(null);
  }

  function finishTour() {
    setBuilding(tour?.origin ?? null);
    setStation(null);
    setTour(null);
  }

  function startTour() {
    const entry = trace?.tour[0];
    if (!entry) return;
    setTour({ origin: building, stepId: entry.id, flight: null });
    setStation(null);
    setBuilding(entry.building);
  }

  function moveTour(index: number) {
    const step = trace?.tour[index];
    if (!tour || !trace || !step) return;
    const from = tourStep?.building;
    const to = step.building;
    const flight =
      index > tourIndex &&
      from &&
      to &&
      trace.routes.find(
        ([a, b]) =>
          a === from &&
          b === to &&
          campusTrafficLayout.some(({ id }) => id === a + "-" + b) &&
          trace.links.some(
            (link) =>
              link.kind === "handoff" &&
              link.to === step.id &&
              link.from === tourStep?.id,
          ),
      );
    setTour({ ...tour, stepId: step.id, flight: flight || null });
    setBuilding(flight ? null : to);
  }

  function back() {
    if (tour) finishTour();
    else if (station) setStation(null);
    else if (building) returnToCampus();
    else {
      setDockOpen(false);
      return;
    }
    requestAnimationFrame(() =>
      dockTitle.current?.focus({ preventScroll: true }),
    );
  }
  function refreshTask(id: string) {
    if (selectedRef.current === id) setRefreshVersion((value) => value + 1);
    else list.refresh();
  }
  function openOutput(item: Output, trigger?: HTMLElement) {
    outputTrigger.current = trigger ?? null;
    setOutput(item);
  }

  const relatedStation = station && task && stationHasTask(station, task);
  const stationOperation = station ? hubOperations[station.id] : undefined;
  const deliveryOutput =
    task?.outputs.find((item) => item.body !== null) ??
    task?.outputs.find((item) =>
      detail?.delivery?.artifactIds.includes(item.id),
    );
  const shownSteps =
    building && trace
      ? trace.steps.filter((step) => step.building === building)
      : [];
  const shownOutputs =
    task?.outputs.filter(
      ({ id, building: room }) =>
        !building ||
        room === building ||
        (building === "output" && detail?.delivery?.artifactIds.includes(id)),
    ) ?? [];
  const title = tour
    ? "参观任务"
    : (station?.label ?? (building ? location : "任务过程"));
  const detailReadMessage =
    !detail && live && selected
      ? read.loading
        ? "正在读取当前任务…"
        : "任务详情暂不可用，仅显示列表状态。"
      : !selected
        ? "工作台暂无任务。"
        : "";

  return (
    <section
      className="mac-campus"
      aria-label="智能工厂 3D 园区"
      onKeyDown={(event) => {
        if (
          event.key === "Escape" &&
          !output &&
          !event.defaultPrevented &&
          !(
            event.target instanceof Element &&
            event.target.closest("dialog[open]")
          ) &&
          (tour || building || dockVisible)
        ) {
          event.preventDefault();
          back();
        }
      }}
    >
      <div className="mac-campus-map" aria-label="园区地图">
        <MacCampusViewport
          building={building}
          onBuilding={openBuilding}
          onOutside={returnToCampus}
          task={task}
          live={live}
          visibleGroups={groups}
          activeGroup={null}
          onGroup={(id) => {
            const group = groups.find((item) => item.id === id);
            const target = group?.stop
              ? task?.waitingBuilding
              : group?.route?.[1];
            if (target) openBuilding(target);
          }}
          station={stationId}
          onStation={(id) => {
            setStation(id);
            setDockOpen(true);
          }}
          hubOperations={hubOperations}
          showcase={tour?.flight ?? null}
          onShowcaseStage={(stage) => {
            if (stage === "hub" && tour?.flight) {
              setBuilding(tour.flight[1]);
              setTour({ ...tour, flight: null });
            }
          }}
        />
      </div>
      <header className="mac-campus-header">
        <div className="mac-campus-location">
          <h1>
            {location}
            {building ? " · 剖切" : ""}
          </h1>
          {building && <span>点击室外空白处返回 · Esc</span>}
        </div>
        <div className="mac-campus-header-actions">
          <span className="mac-campus-mode" data-live={live}>
            {live
              ? "中台实况"
              : demo
                ? "示例数据"
                : mode === "error"
                  ? "连接设置不可用"
                  : "读取连接设置"}
          </span>
          <button type="button" onClick={onOpenWorkbench}>
            工厂工作台
          </button>
          <button
            type="button"
            onClick={onCreateTask}
            disabled={!live && !demo}
          >
            新建工单
          </button>
          <button
            type="button"
            className="mac-campus-showcase-toggle"
            disabled={!trace}
            onClick={tour ? finishTour : startTour}
          >
            {tour ? "退出参观" : "参观园区"}
          </button>
          {selected && !dockVisible && (
            <button type="button" onClick={() => setDockOpen(true)}>
              查看过程
            </button>
          )}
        </div>
      </header>
      <MacCampusTaskWorkbench
        items={items}
        selected={selected}
        loading={list.loading || mode === "loading"}
        loadingMore={list.loadingMore}
        hasMore={list.hasMore}
        error={list.error || connectionError || ""}
        retry={list.retry}
        loadMore={list.loadMore}
        onSelect={openTask}
      />
      {feed.error && !list.error && (
        <p className="mac-campus-connection-note" role="status">
          实时更新暂不可用 · {feed.error}
        </p>
      )}

      {dockVisible && (
        <FeedbackScope key={selectedId ?? "empty"} active>
          <section
            className="mac-campus-dock"
            aria-label={title}
            data-panel={tour ? "tour" : building ? "building" : "timeline"}
          >
            <div className="mac-campus-dock-heading">
              <div className="mac-campus-title">
                <h2 ref={dockTitle} tabIndex={-1}>
                  {title}
                </h2>
                {stationOperation && (
                  <span
                    className="mac-campus-equipment-status"
                    data-operation={stationOperation.state}
                  >
                    {hubEquipmentStatus(stationOperation.state, live)}
                  </span>
                )}
                {pendingHere && (
                  <span className="mac-campus-task-status" data-waiting>
                    等待用户决策
                  </span>
                )}
              </div>
              {(tour || station || !building || selected) && (
                <button
                  type="button"
                  className="mac-campus-back"
                  onClick={back}
                >
                  {tour
                    ? "退出参观"
                    : station
                      ? "← 返回建筑"
                      : building
                        ? "返回任务"
                        : "收起过程"}
                </button>
              )}
            </div>
            <div
              className="mac-campus-dock-body"
              key={tour ? "tour" : (building ?? "timeline")}
            >
              {detailReadMessage && <p role="status">{detailReadMessage}</p>}
              {read.error && (
                <p role="status">
                  {detail
                    ? "当前显示同一任务的上次快照 · " +
                      when(detail.task.updated_at) +
                      " · "
                    : ""}
                  {read.error}{" "}
                  <button type="button" onClick={read.retry}>
                    重新读取任务
                  </button>
                </p>
              )}
              {tour && tourStep && trace ? (
                <div className="mac-campus-tour-step">
                  {tour.flight ? (
                    <p role="status">正在跟随本任务交接车辆…</p>
                  ) : (
                    <CampusTraceStep step={tourStep} trace={trace} />
                  )}
                  {trace.gaps.length > 0 && <p>{trace.gaps.join(" · ")}</p>}
                  <p className="mac-campus-gap">
                    按已记录时间浏览。地面箭头对应卡片里的步骤关系。
                  </p>
                  <nav aria-label="参观步骤">
                    <button
                      type="button"
                      disabled={!tourIndex || Boolean(tour.flight)}
                      onClick={() => moveTour(tourIndex - 1)}
                    >
                      上一步
                    </button>
                    <span>
                      {tourIndex + 1} / {trace.tour.length}
                    </span>
                    <button
                      type="button"
                      disabled={
                        tourIndex + 1 === trace.tour.length ||
                        Boolean(tour.flight)
                      }
                      onClick={() => moveTour(tourIndex + 1)}
                    >
                      下一步
                    </button>
                    {tourStep.building && (
                      <button
                        type="button"
                        disabled={Boolean(tour.flight)}
                        onClick={() => openBuilding(tourStep.building!)}
                      >
                        查看建筑详情
                      </button>
                    )}
                  </nav>
                </div>
              ) : detail && trace ? (
                <>
                  {pending.map((item) => (
                    <MacCampusDecision
                      key={item.id + (item.reviewId ?? "")}
                      item={item}
                      detail={detail}
                      steps={trace.steps}
                      live={live}
                      stale={stale}
                      onChange={() => refreshTask(detail.task.id)}
                      onDelivery={
                        deliveryOutput
                          ? () => openOutput(deliveryOutput)
                          : undefined
                      }
                    />
                  ))}
                  {building ? (
                    <>
                      {station && (
                        <p className="mac-campus-station-description">
                          {station.description}{" "}
                          {relatedStation
                            ? "当前任务有相关记录。"
                            : "当前任务在此工位暂无关联记录。"}
                        </p>
                      )}
                      {!shownSteps.length && !pending.length && (
                        <p>当前任务在这里没有可展示的记录。</p>
                      )}
                      <ol className="mac-campus-trace-list">
                        {shownSteps.map((step) => (
                          <li key={step.id}>
                            <CampusTraceStep step={step} trace={trace} />
                          </li>
                        ))}
                      </ol>
                    </>
                  ) : (
                    <>
                      <ol
                        className="mac-campus-timeline"
                        aria-label="已到达环节"
                      >
                        {task?.buildings.map((id, index) => (
                          <li
                            key={id}
                            data-first={index === 0}
                            data-last={index === task.buildings.length - 1}
                            data-waiting={task.waitingBuildings.has(id)}
                          >
                            <button
                              type="button"
                              onClick={() => openBuilding(id)}
                            >
                              <i aria-hidden="true" />
                              {campusBuildings[id].label}
                              {task.waitingBuildings.has(id) && " · 等待"}
                            </button>
                          </li>
                        ))}
                      </ol>
                      {trace.pending
                        .filter((item) => item.building)
                        .map((item) => (
                          <button
                            type="button"
                            key={item.id}
                            onClick={() => openBuilding(item.building!)}
                          >
                            {item.title} ·{" "}
                            {campusBuildings[item.building!].label}
                          </button>
                        ))}
                      {trace.gaps.length > 0 && (
                        <p className="mac-campus-gap">
                          {trace.gaps.join(" · ")}
                        </p>
                      )}
                      {trace.steps.some((step) => !step.building) && (
                        <details className="mac-campus-building-links">
                          <summary>查看位置未记录的环节</summary>
                          {trace.steps
                            .filter((step) => !step.building)
                            .map((step) => (
                              <CampusTraceStep key={step.id} step={step} />
                            ))}
                        </details>
                      )}
                      <details className="mac-campus-building-links">
                        <summary>查看全部建筑</summary>
                        <nav aria-label="园区建筑">
                          {(
                            Object.keys(campusBuildings) as CampusBuilding[]
                          ).map((id) => (
                            <button
                              key={id}
                              type="button"
                              onClick={() => openBuilding(id)}
                            >
                              {campusBuildings[id].label}
                            </button>
                          ))}
                        </nav>
                      </details>
                    </>
                  )}
                </>
              ) : null}
              {shownOutputs.length > 0 &&
                (!tour || tourStep?.id === "delivery") && (
                  <ul className="mac-campus-outputs">
                    {shownOutputs.map((item) => (
                      <li key={item.id}>
                        <button
                          type="button"
                          onClick={(event) =>
                            openOutput(item, event.currentTarget)
                          }
                        >
                          <ControlIcon name="file" size={15} /> 查看成果 ·{" "}
                          {item.title}
                          {item.revision && <small>v{item.revision}</small>}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
            </div>
          </section>
          {output && selectedId && (
            <MacCampusOutput
              key={output.id}
              output={output}
              taskId={selectedId}
              live={live}
              onClose={() => setOutput(null)}
            />
          )}
        </FeedbackScope>
      )}
    </section>
  );
}

const relationLabels = {
  dependency: ["依赖步骤", "后续步骤"],
  call: ["调用来源", "调用步骤"],
  return: ["返回来源", "返回去向"],
  revision: ["来自修订", "根据修订重新规划"],
  handoff: ["交接来源", "交接去向"],
  execution: ["执行来源", "运行实例"],
  delivery: ["成果来源", "交付去向"],
};

function CampusTraceStep({
  step,
  trace,
}: {
  step: CampusStep;
  trace?: CampusTrace;
}) {
  const related = trace?.links.flatMap((link) => {
    if (link.to !== step.id && link.from !== step.id) return [];
    const incoming = link.to === step.id;
    const other = trace.steps.find(
      (entry) => entry.id === (incoming ? link.from : link.to),
    );
    return other
      ? [{ label: relationLabels[link.kind][incoming ? 0 : 1], other }]
      : [];
  });
  return (
    <article className="mac-campus-trace-step">
      <h3>{step.title}</h3>
      <small>
        {[
          step.at ? when(step.at) : "时间未记录",
          step.version,
          step.state ? stateName(step.state) : undefined,
          !step.recorded ? "计划节点" : undefined,
          !step.building ? "建筑未记录" : undefined,
        ]
          .filter(Boolean)
          .join(" · ")}
      </small>
      {step.lines.map((line, i) => (
        <p key={i}>{line}</p>
      ))}
      {related?.map(({ label, other }) => (
        <p className="mac-campus-relation" key={label + other.id}>
          {label} · {other.title}
        </p>
      ))}
    </article>
  );
}
