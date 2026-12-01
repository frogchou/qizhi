import { useEffect, useLayoutEffect, useRef, useState } from "react";
import overviewImage from "./campus-assets/overview.jpg";
import intakeImage from "./campus-assets/intake.jpg";
import hubImage from "./campus-assets/hub.jpg";
import agentsImage from "./campus-assets/agents.jpg";
import assetsImage from "./campus-assets/assets.jpg";
import runtimeImage from "./campus-assets/runtime.jpg";
import outputImage from "./campus-assets/output.jpg";
import {
  campusBuildings,
  type CampusBuilding,
  type CampusRoute,
  type projectCampusTask,
} from "./mac-campus-model";
import { campusTaskStop, type CampusTrafficGroup } from "./mac-campus-traffic";
import {
  campusStations,
  hubEquipmentStatus,
  type HubEquipmentOperations,
} from "./mac-campus-stations";
import type { ShowcaseStage } from "./mac-campus-showcase";
import type { TrafficPoint } from "./mac-campus-vehicles";
import { createCampusScene, type CampusLabels } from "./mac-campus-scene";

type Props = {
  building: CampusBuilding | null;
  onBuilding: (building: CampusBuilding) => void;
  onOutside: () => void;
  task: ReturnType<typeof projectCampusTask> | null;
  live: boolean;
  visibleGroups: readonly CampusTrafficGroup[];
  activeGroup: string | null;
  onGroup: (group: string) => void;
  station: string | null;
  onStation: (station: string) => void;
  hubOperations: HubEquipmentOperations;
  showcase: CampusRoute | null;
  onShowcaseStage: (stage: ShowcaseStage) => void;
};
const keys = Object.keys(campusBuildings) as CampusBuilding[];
const fallbackImages = {
  overview: overviewImage,
  intake: intakeImage,
  hub: hubImage,
  agents: agentsImage,
  assets: assetsImage,
  runtime: runtimeImage,
  output: outputImage,
};

function positionLabel(el: HTMLElement, point: TrafficPoint | undefined) {
  el.style.visibility =
    point && point.x > 2 && point.x < 98 && point.y > 5 && point.y < 100
      ? "visible"
      : "hidden";
  if (point) {
    el.style.left = point.x + "%";
    el.style.top = point.y + "%";
  }
}

function placeTrafficLabels(
  viewport: HTMLDivElement,
  nodes: ReadonlyMap<string, HTMLElement>,
  points: readonly TrafficPoint[],
) {
  if (!nodes.size) return;
  const view = viewport.getBoundingClientRect();
  const occupied = [
    ...viewport.querySelectorAll(".mac-campus-hotspot[data-building]"),
  ].map((label) => label.getBoundingClientRect());
  // Read layout before moving any badge. Up to one badge is rendered per group.
  const badges = [...nodes].map(([id, node]) => ({
    node,
    point: points.find((point) => point.id === id),
    width: node.offsetWidth,
    height: node.offsetHeight,
  }));

  for (const { node, point, width, height } of badges) {
    positionLabel(node, point);
    if (!point || node.style.visibility !== "visible") continue;
    const center = view.left + (point.x / 100) * view.width;
    const base = view.top + (point.y / 100) * view.height - height * 1.1;
    const horizontal = Math.ceil(width * 0.63);
    const vertical = height + 8;
    const choices = [
      [0, 0],
      [-horizontal, 0],
      [horizontal, 0],
      [0, -vertical],
      [-horizontal, -vertical],
      [horizontal, -vertical],
      [0, vertical],
    ];
    const safe = choices.find(([x, y]) => {
      const left = center - width / 2 + x;
      const top = base + y;
      return (
        left >= view.left + 65 &&
        left + width <= view.right - 6 &&
        top >= view.top + 6 &&
        top + height <= view.bottom - 6 &&
        occupied.every(
          (box) =>
            left + width + 8 <= box.left ||
            box.right + 8 <= left ||
            top + height + 8 <= box.top ||
            box.bottom + 8 <= top,
        )
      );
    });
    const [x, y] = safe ?? choices[0];
    node.style.setProperty("--badge-x", x + "px");
    node.style.setProperty("--badge-y", y + "px");
    occupied.push(new DOMRect(center - width / 2 + x, base + y, width, height));
  }
}

export function MacCampusViewport(props: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<ReturnType<typeof createCampusScene> | null>(null);
  const current = useRef(props);
  const press = useRef<{ x: number; y: number; dragged: boolean } | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "fallback">(
    "loading",
  );
  const [points, setPoints] = useState<CampusLabels | null>(null);
  const [moving, setMoving] = useState(false);
  const trafficNodes = useRef(new Map<string, HTMLElement>());
  const trafficPoints = useRef<TrafficPoint[]>([]);
  const stop = props.task ? campusTaskStop(props.task) : undefined;

  function marker(id: string, el: HTMLElement | null) {
    if (!el) {
      trafficNodes.current.delete(id);
      return;
    }
    trafficNodes.current.set(id, el);
    positionLabel(
      el,
      trafficPoints.current.find((point) => point.id === id),
    );
  }

  useLayoutEffect(() => {
    const viewport = host.current?.parentElement;
    if (viewport instanceof HTMLDivElement)
      placeTrafficLabels(viewport, trafficNodes.current, trafficPoints.current);
  }, [points, moving, state, props.building, props.showcase]);

  useLayoutEffect(() => {
    current.current = props;
    view.current?.update(
      props.building,
      props.visibleGroups,
      props.activeGroup,
      props.station,
      props.showcase,
      Boolean(props.task),
      props.hubOperations,
      props.live,
    );
  }, [props]);

  useEffect(() => {
    if (state === "fallback" && props.showcase) props.onShowcaseStage("hub");
  }, [state, props]);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let canvas: ReturnType<typeof createCampusScene>;
    try {
      canvas = createCampusScene(
        el,
        setPoints,
        setMoving,
        (points) => {
          trafficPoints.current = points;
          if (el.parentElement instanceof HTMLDivElement)
            placeTrafficLabels(el.parentElement, trafficNodes.current, points);
        },
        (stage) => current.current.onShowcaseStage(stage),
      );
    } catch {
      setState("fallback");
      return;
    }
    view.current = canvas;
    let canceled = false;
    const fit = new ResizeObserver(canvas.redraw);
    fit.observe(el);
    const contextLost = (event: Event) => {
      event.preventDefault();
      canceled = true;
      canvas.close();
      view.current = null;
      setMoving(false);
      setState("fallback");
    };
    el.addEventListener("webglcontextlost", contextLost, true);
    void canvas
      .load()
      .then(() => {
        if (canceled) return;
        const {
          building,
          visibleGroups,
          activeGroup,
          station,
          showcase,
          hubOperations,
          live,
        } = current.current;
        canvas.update(
          building,
          visibleGroups,
          activeGroup,
          station,
          showcase,
          Boolean(current.current.task),
          hubOperations,
          live,
        );
        setState("ready");
      })
      .catch(() => {
        if (!canceled) {
          canvas.close();
          view.current = null;
          setState("fallback");
        }
      });

    return () => {
      canceled = true;
      el.removeEventListener("webglcontextlost", contextLost, true);
      fit.disconnect();
      view.current = null;
      canvas.close();
    };
  }, []);

  return (
    <div
      className="mac-campus-viewport"
      data-renderer={state}
      data-camera={state === "ready" ? "perspective" : undefined}
      data-transition={moving ? "moving" : "idle"}
      aria-busy={moving || undefined}
      data-route-count={
        props.building
          ? 0
          : props.visibleGroups.filter(({ route }) => route).length
      }
      data-vehicle-count={
        props.building
          ? 0
          : props.visibleGroups.filter(({ route }) => !props.live || !route)
              .length
      }
    >
      <div
        ref={host}
        className="mac-campus-canvas"
        tabIndex={-1}
        onPointerDownCapture={(event) => {
          event.currentTarget.focus({ preventScroll: true });
          press.current = {
            x: event.clientX,
            y: event.clientY,
            dragged: false,
          };
        }}
        onPointerMoveCapture={(event) => {
          const start = press.current;
          if (
            start &&
            Math.hypot(event.clientX - start.x, event.clientY - start.y) > 5
          )
            start.dragged = true;
        }}
        onPointerCancel={() => {
          press.current = null;
        }}
        onClick={(event) => {
          const click = press.current;
          press.current = null;
          if (state !== "ready" || !click || click.dragged) return;
          const picked = view.current?.pick(event.clientX, event.clientY);
          if (picked?.cart) props.onGroup(picked.cart);
          if (picked?.building) props.onBuilding(picked.building);
          if (picked?.station) props.onStation(picked.station);
          if (picked?.outside) props.onOutside();
        }}
      />
      {state !== "ready" && (
        <img
          className="mac-campus-poster"
          src={fallbackImages[props.building ?? "overview"]}
          onClick={
            state === "fallback" && props.building ? props.onOutside : undefined
          }
          alt={
            props.building
              ? campusBuildings[props.building].label + "剖切"
              : "栖知智能工厂园区全景"
          }
        />
      )}
      {state === "loading" && (
        <span role="status" className="mac-campus-view-note">
          正在载入 3D 园区
        </span>
      )}
      {state === "fallback" && (
        <span role="status" className="mac-campus-view-note">
          3D 暂不可用，正在显示模型预览图
        </span>
      )}
      {state === "ready" && !moving && (!props.showcase || props.building) && (
        <span className="mac-campus-gesture-hint">拖拽旋转 · 滚轮缩放</span>
      )}
      {state === "ready" &&
        !moving &&
        !props.building &&
        !props.showcase &&
        (props.task
          ? stop && (
              <button
                type="button"
                ref={(el) =>
                  marker("waiting-" + props.task?.waitingBuilding, el)
                }
                className="mac-campus-vehicle-tag"
                data-waiting
                onClick={() => {
                  if (props.task?.waitingBuilding)
                    props.onBuilding(props.task.waitingBuilding);
                }}
              >
                {stop.label} · 等待
              </button>
            )
          : props.visibleGroups.map((group) => {
              const quantity =
                group.members.length + (group.stop ? " 单" : " 笔");
              return (
                <button
                  key={group.id}
                  type="button"
                  ref={(el) => marker(group.id, el)}
                  className="mac-campus-vehicle-tag"
                  data-waiting={Boolean(group.stop)}
                  aria-label={"查看" + group.label + " " + quantity}
                  aria-pressed={props.activeGroup === group.id}
                  onPointerEnter={() => view.current?.pauseTraffic(true)}
                  onPointerLeave={(event) => {
                    if (event.currentTarget !== document.activeElement)
                      view.current?.pauseTraffic(false);
                  }}
                  onFocus={() => view.current?.pauseTraffic(true)}
                  onBlur={(event) => {
                    if (!event.currentTarget.matches(":hover"))
                      view.current?.pauseTraffic(false);
                  }}
                  onClick={() => {
                    view.current?.pauseTraffic(false);
                    props.onGroup(group.id);
                  }}
                >
                  {group.stop ? "等待" : "在途"}{" "}
                  <strong>{group.members.length}</strong>
                </button>
              );
            }))}
      {state === "ready" &&
        !moving &&
        !props.building &&
        !props.showcase &&
        points &&
        keys
          .filter((id) => points[id])
          .map((id) => (
            <button
              key={id}
              type="button"
              className="mac-campus-hotspot"
              data-building={id}
              style={{ left: points[id].x + "%", top: points[id].y + "%" }}
              data-visited={
                Boolean(props.task && props.task.buildings.includes(id)) ||
                undefined
              }
              data-waiting={
                Boolean(props.task?.waitingBuildings.has(id)) || undefined
              }
              aria-label={"查看" + campusBuildings[id].label + "剖切"}
              onClick={() => props.onBuilding(id)}
            >
              {campusBuildings[id].label}
              {props.task?.waitingBuildings.has(id) && <span>等待</span>}
            </button>
          ))}
      {state === "ready" &&
        !moving &&
        props.building &&
        points &&
        campusStations
          .filter(({ building, id }) => {
            const point = points[id];
            return (
              building === props.building &&
              point &&
              point.x > 5 &&
              point.x < 95 &&
              point.y > 8 &&
              point.y < 95
            );
          })
          .map(({ id, label }) => {
            const operation = props.hubOperations[id];
            const status =
              operation && hubEquipmentStatus(operation.state, props.live);
            return (
              <button
                key={id}
                type="button"
                className="mac-campus-hotspot mac-campus-station"
                data-operation={operation?.state}
                style={{ left: points[id].x + "%", top: points[id].y + "%" }}
                aria-label={"查看" + label}
                aria-description={status}
                aria-pressed={props.station === id}
                onClick={() => props.onStation(id)}
              >
                {label}
                {status && <small>{status}</small>}
              </button>
            );
          })}
    </div>
  );
}
