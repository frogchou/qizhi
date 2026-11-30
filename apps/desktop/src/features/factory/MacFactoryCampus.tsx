import { useEffect, useMemo, useRef, useState } from "react";
import { ControlIcon } from "../../components/ControlIcon";
import { Modal } from "./FactoryControls";
import { useFactoryMode } from "./factory-client";
import { useFactoryFeed } from "./factory-feed";
import { campusDemoTasks } from "./mac-campus-demo";
import { useCampusTasks } from "./mac-campus-feed";
import {
  campusBuildings,
  projectCampusTask,
  type CampusBuilding,
} from "./mac-campus-model";
import {
  campusStations,
  hubEquipmentStatus,
  projectHubDemo,
  stationHasTask,
} from "./mac-campus-stations";
import { campusTaskStop, campusTraffic } from "./mac-campus-traffic";
import type { ShowcaseStage } from "./mac-campus-showcase";
import { MacCampusViewport } from "./MacCampusViewport";
import "./mac-factory-campus.css";

const groupPageSize = 8;
type CampusOutput = ReturnType<typeof projectCampusTask>["outputs"][number];

export default function MacFactoryCampus() {
  const connection = useFactoryMode();
  const live = connection.mode === "live";
  const feed = useFactoryFeed(live);
  const campus = useCampusTasks(live, feed.revision);
  const details = live ? campus.details : campusDemoTasks;
  const records = useMemo(
    () =>
      details.map((detail) => ({
        id: detail.task.id,
        goal: detail.task.goal,
        view: projectCampusTask(detail),
      })),
    [details],
  );
  const groups = useMemo(() => campusTraffic(records), [records]);
  const inTransit = useMemo(
    () =>
      groups.reduce(
        (count, group) => count + (group.route ? group.members.length : 0),
        0,
      ),
    [groups],
  );
  const waiting = useMemo(
    () =>
      new Set(
        groups.flatMap((group) =>
          group.stop ? group.members.map(({ id }) => id) : [],
        ),
      ).size,
    [groups],
  );
  const hubOperations = useMemo(
    () => projectHubDemo(records.map(({ view }) => view)),
    [records],
  );
  const liveError = live ? campus.error || feed.error : "";
  const liveStatus = !live
    ? ""
    : liveError
      ? (campus.details.length
          ? "当前显示上次快照 · "
          : "无法读取中台工单 · ") + liveError
      : campus.loading && !records.length
        ? "正在读取中台工单"
        : !records.length
          ? "中台暂无工单"
          : "实时连接";
  const [showcase, setShowcase] = useState<ShowcaseStage | null>(null);
  const [building, setBuilding] = useState<CampusBuilding | null>(null);
  const [stationSelection, setStation] = useState<{
    id: string;
    showOrders: boolean;
  } | null>(null);
  const [selectedTask, setSelectedTask] = useState("");
  const [output, setOutput] = useState<CampusOutput | null>(null);
  const [selectedGroup, setSelectedGroup] = useState<string | null>(null);
  const [groupPage, setGroupPage] = useState(0);
  const [recordsOpen, setRecordsOpen] = useState(false);
  const dockTitle = useRef<HTMLHeadingElement>(null);
  const roomReturn = useRef<HTMLButtonElement>(null);
  const recordsButton = useRef<HTMLButtonElement>(null);
  const outputTrigger = useRef<HTMLButtonElement | null>(null);

  const selected = records.find(({ id }) => id === selectedTask);
  const group = groups.find(({ id }) => id === selectedGroup);
  const groupPageCount = Math.ceil(
    (group?.members.length ?? 0) / groupPageSize,
  );
  const task = selected?.view ?? null;
  const stop = task ? campusTaskStop(task) : undefined;
  const station = campusStations.find(
    ({ id, building: room }) =>
      id === stationSelection?.id && room === building,
  );
  const stationOperation =
    station && building === "hub" ? hubOperations[station.id] : undefined;
  const showStationOrders = Boolean(stationSelection?.showOrders);
  const buildingLabel = building ? campusBuildings[building].label : "";
  const panel = recordsOpen
    ? "records"
    : station
      ? "station"
      : building
        ? null
        : task
          ? "timeline"
          : group
            ? "group"
            : null;
  const panelSelection = station
    ? station.id + (showStationOrders ? "-orders" : "")
    : (building ?? (selectedTask || selectedGroup));
  const visibleGroups = useMemo(
    () =>
      task
        ? groups.filter(({ members }) =>
            members.some(({ id }) => id === task.id),
          )
        : groups,
    [task, groups],
  );

  useEffect(() => {
    if (panel) dockTitle.current?.focus({ preventScroll: true });
    else if (building) roomReturn.current?.focus({ preventScroll: true });
  }, [building, panel, panelSelection]);

  useEffect(() => {
    if (!output && outputTrigger.current) {
      outputTrigger.current.focus({ preventScroll: true });
      outputTrigger.current = null;
    }
  }, [output]);

  function finishShowcase() {
    setShowcase(null);
    setStation(null);
    setBuilding(null);
  }

  function openGroup(id: string) {
    if (id !== selectedGroup) setGroupPage(0);
    setSelectedGroup(id);
    setSelectedTask("");
    setRecordsOpen(false);
    setStation(null);
    setBuilding(null);
  }

  function openTask(id: string) {
    if (showcase) finishShowcase();
    if (recordsOpen) setSelectedGroup(null);
    setSelectedTask(id);
    setRecordsOpen(false);
    setStation(null);
    setBuilding(null);
  }

  function openBuilding(id: CampusBuilding) {
    setRecordsOpen(false);
    setStation(null);
    setBuilding(id);
  }

  function selectStation(id: string) {
    setRecordsOpen(false);
    setStation((previous) => {
      if (previous?.id !== id) return { id, showOrders: false };
      return hubOperations[id]?.taskIds.length && !previous.showOrders
        ? { id, showOrders: true }
        : previous;
    });
  }

  function back() {
    if (recordsOpen) setRecordsOpen(false);
    else if (station && showStationOrders)
      setStation({ id: station.id, showOrders: false });
    else if (station) setStation(null);
    else if (showcase) finishShowcase();
    else if (building) setBuilding(null);
    else if (task) setSelectedTask("");
    else setSelectedGroup(null);
    if (panel === "group" || (recordsOpen && !building && !task && !group))
      recordsButton.current?.focus({ preventScroll: true });
  }

  const stationTasks = station
    ? records.filter((record) =>
        stationOperation
          ? stationOperation.taskIds.includes(record.id)
          : (!task || task.id === record.id) &&
            stationHasTask(station, record.view),
      )
    : [];
  const sectionName =
    panel === "records"
      ? "工单记录"
      : panel === "group"
        ? "交接工单"
        : panel === "timeline"
          ? "工单轨迹"
          : "工位详情";
  const title =
    panel === "timeline"
      ? selected?.goal
      : panel === "group"
        ? group?.label
        : panel === "records"
          ? "工单记录"
          : station?.label;

  return (
    <section
      className="mac-campus"
      aria-label="智能工厂 3D 园区"
      onKeyDown={(event) => {
        if (
          event.key === "Escape" &&
          (panel || showcase || building) &&
          !output &&
          !event.defaultPrevented
        ) {
          event.preventDefault();
          if (showcase && !station) finishShowcase();
          else back();
        }
      }}
    >
      <div className="mac-campus-map" aria-label="园区地图">
        <MacCampusViewport
          building={building}
          onBuilding={openBuilding}
          task={task}
          groups={groups}
          visibleGroups={visibleGroups}
          activeGroup={selectedGroup}
          onGroup={openGroup}
          station={stationSelection?.id ?? null}
          onStation={selectStation}
          hubOperations={hubOperations}
          showcase={Boolean(showcase)}
          onShowcaseStage={(stage) => {
            setShowcase(stage);
            if (stage === "hub") setBuilding("hub");
          }}
        />
      </div>

      <header className="mac-campus-header">
        <div className="mac-campus-location">
          {building && (
            <button
              type="button"
              aria-label="返回园区"
              ref={roomReturn}
              onClick={() => {
                if (showcase) finishShowcase();
                else {
                  setStation(null);
                  setBuilding(null);
                  setRecordsOpen(false);
                }
              }}
            >
              ← 园区
            </button>
          )}
          <h1>{building ? buildingLabel + " · 剖切" : "栖知园区"}</h1>
          {!building && selected && <span>/ {selected.goal}</span>}
        </div>
        <div className="mac-campus-header-actions">
          <span className="mac-campus-mode" data-live={live}>
            {live ? "中台实况" : "示例数据"}
          </span>
          {(!building || showcase) && (
            <button
              type="button"
              className="mac-campus-showcase-toggle"
              onClick={() => {
                if (showcase) finishShowcase();
                else {
                  setRecordsOpen(false);
                  setSelectedTask("");
                  setSelectedGroup(null);
                  setShowcase("entry");
                }
              }}
            >
              {showcase ? "退出参观" : "参观园区"}
            </button>
          )}
          {!showcase && (
            <button
              type="button"
              ref={recordsButton}
              aria-expanded={recordsOpen}
              onClick={() => setRecordsOpen(!recordsOpen)}
            >
              <ControlIcon name="layers" size={16} />
              工单记录
            </button>
          )}
        </div>
      </header>

      {!building && !showcase && (
        <section className="mac-campus-metrics" aria-label="园区运行概况">
          <dl>
            <div>
              <dt>交接中</dt>
              <dd>{String(inTransit).padStart(2, "0")}</dd>
            </div>
            <div>
              <dt>等待中</dt>
              <dd>{String(waiting).padStart(2, "0")}</dd>
            </div>
          </dl>
          {liveStatus && (
            <p
              className="mac-campus-live-status"
              role="status"
              data-error={Boolean(liveError)}
            >
              {liveStatus}
            </p>
          )}
        </section>
      )}

      {showcase && showcase !== "hub" && (
        <div className="mac-campus-showcase-caption" role="status">
          <strong>{showcase === "entry" ? "入口 · 栖知" : "跟随送件车"}</strong>
          {showcase === "cart" && <span>需求接待大厅 → 智能体中台</span>}
        </div>
      )}
      {panel && (
        <section
          className="mac-campus-dock"
          aria-label={sectionName}
          key={panel}
          data-panel={panel}
        >
          <div className="mac-campus-dock-heading">
            <div className="mac-campus-title">
              <h2 ref={dockTitle} tabIndex={-1}>
                {title}
              </h2>
              {panel === "station" && stationOperation && (
                <span
                  className="mac-campus-equipment-status"
                  data-operation={stationOperation.state}
                >
                  {hubEquipmentStatus[stationOperation.state]}
                </span>
              )}
              {panel === "timeline" && task && (
                <span
                  className="mac-campus-task-status"
                  data-waiting={Boolean(task.waiting)}
                >
                  {task.status}
                </span>
              )}
            </div>
            <button type="button" className="mac-campus-back" onClick={back}>
              {panel === "timeline" && group
                ? "← 返回交接工单"
                : panel === "group" || panel === "records"
                  ? "关闭"
                  : "← 返回"}
            </button>
          </div>

          {panel === "group" && group && (
            <>
              <p className="mac-campus-group-route">
                {group.direction}
                <span>
                  {group.members.length} {group.stop ? "单等待" : "笔交接"}
                </span>
              </p>
              <ul className="mac-campus-records" key={groupPage}>
                {group.members
                  .slice(
                    groupPage * groupPageSize,
                    (groupPage + 1) * groupPageSize,
                  )
                  .map((member) => (
                    <li key={member.id}>
                      <button type="button" onClick={() => openTask(member.id)}>
                        <strong>{member.goal}</strong>
                        <span>{member.status}</span>
                      </button>
                    </li>
                  ))}
              </ul>
              {groupPageCount > 1 && (
                <nav
                  className="mac-campus-pagination"
                  aria-label="交接工单翻页"
                >
                  <button
                    type="button"
                    disabled={groupPage === 0}
                    onClick={() => setGroupPage(groupPage - 1)}
                  >
                    上一页
                  </button>
                  <span aria-live="polite">
                    第 {groupPage + 1} / {groupPageCount} 页
                  </span>
                  <button
                    type="button"
                    disabled={groupPage + 1 >= groupPageCount}
                    onClick={() => setGroupPage(groupPage + 1)}
                  >
                    下一页
                  </button>
                </nav>
              )}
            </>
          )}
          {panel === "records" && (
            <>
              <ul className="mac-campus-records">
                {records.map(({ id, goal, view }) => (
                  <li key={id}>
                    <button
                      type="button"
                      aria-pressed={task?.id === id}
                      onClick={() => openTask(id)}
                    >
                      <strong>{goal}</strong>
                      <span>{view.status}</span>
                    </button>
                  </li>
                ))}
              </ul>
              {!records.length && (
                <p className="mac-campus-station-description">
                  {live ? "中台暂无工单" : "暂无工单"}
                </p>
              )}
            </>
          )}
          {panel === "timeline" && task && (
            <>
              <ol className="mac-campus-timeline" aria-label="工单时间轴">
                {task.buildings.map((id, index) => (
                  <li
                    key={id}
                    data-first={index === 0}
                    data-last={index === task.buildings.length - 1}
                    data-waiting={Boolean(
                      task.waiting && task.waitingBuilding === id,
                    )}
                  >
                    <button type="button" onClick={() => openBuilding(id)}>
                      <i aria-hidden="true" />
                      {campusBuildings[id].label}
                    </button>
                  </li>
                ))}
              </ol>
              <div className="mac-campus-dock-footer">
                <p>
                  {task.waiting ? (
                    <>
                      <strong>{stop?.label ?? "等待"}</strong> {task.waiting}
                    </>
                  ) : (
                    "来源 · " + task.source
                  )}
                </p>
                {task.outputs.length > 0 ? (
                  <ul className="mac-campus-outputs">
                    {task.outputs.map((item) => (
                      <li key={item.id}>
                        <button
                          type="button"
                          onClick={(event) => {
                            outputTrigger.current = event.currentTarget;
                            setOutput(item);
                          }}
                        >
                          <ControlIcon name="file" size={15} />
                          查看成果 · {item.title}
                          {item.revision && <small>v{item.revision}</small>}
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <span>暂无成果</span>
                )}
              </div>
            </>
          )}
          {panel === "station" && station && (
            <>
              <p className="mac-campus-station-description">
                {station.description}
              </p>
              {stationTasks.length ? (
                stationOperation && !showStationOrders ? (
                  <div className="mac-campus-station-summary">
                    <span>{stationTasks.length} 张关联工单</span>
                    <button
                      type="button"
                      onClick={() => selectStation(station.id)}
                    >
                      <ControlIcon name="layers" size={15} />
                      查看工单
                    </button>
                  </div>
                ) : (
                  <ul className="mac-campus-records" aria-label="关联工单">
                    {stationTasks.map(({ id, goal, view }) => (
                      <li key={id}>
                        <button type="button" onClick={() => openTask(id)}>
                          <strong>{goal}</strong>
                          <span>
                            {stationOperation?.state === "running"
                              ? "编排回放"
                              : station.records === "waiting"
                                ? view.waiting
                                : view.status}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )
              ) : (
                <p className="mac-campus-station-description">暂无关联工单</p>
              )}
            </>
          )}
        </section>
      )}

      {output && (
        <div className="mac-campus-artifact">
          <Modal title={output.title} onClose={() => setOutput(null)}>
            <p className="mac-campus-artifact-version">
              {output.revision ? "版本 " + output.revision : "版本未记录"}
            </p>
            <div className="mac-campus-artifact-content">
              {output.body ?? "此成果仅记录了文件名称。"}
            </div>
          </Modal>
        </div>
      )}
    </section>
  );
}
