import { CurvePath, LineCurve3, QuadraticBezierCurve3, Vector3 } from "three";
import layout from "./campus-assets/layout.json";
import { campusRoadBetween } from "./mac-campus-roads";
import {
  campusBuildings,
  type CampusBuilding,
  type CampusRoute,
  type projectCampusTask,
} from "./mac-campus-model";

type CampusTask = ReturnType<typeof projectCampusTask>;
type TrafficMember = {
  id: string;
  goal: string;
  status: string;
  waiting: string | null;
};
export type CampusStop = {
  label: string;
  position: [number, number, number];
  heading: number;
};
export type CampusTrafficGroup = {
  id: string;
  label: string;
  direction: string;
  route: CampusRoute | null;
  stop: CampusStop | null;
  members: TrafficMember[];
};

const stops = {
  hub: { label: "中台南门", position: [-2.55, 0, 7.64], heading: 0 },
  agents: {
    label: "协作入口",
    position: [18.85, 0, -3.7],
    heading: Math.PI / 2,
  },
  output: {
    label: "验收等候位",
    position: [26.5, 0, 2],
    heading: -Math.PI / 2,
  },
} satisfies Partial<Record<CampusBuilding, CampusStop>>;
export function campusTaskStop(task: CampusTask) {
  if (task.waiting && task.waitingBuilding && !task.finished)
    return (stops as Partial<Record<CampusBuilding, CampusStop>>)[
      task.waitingBuilding
    ];
}

function campusRoad([from, to]: CampusRoute) {
  const roads = layout.roads;
  if (from === "intake" && to === "hub")
    return [
      ...roads["接待门廊 中心线"].slice().reverse(),
      ...roads["中台南门 中心线"],
    ];
  if (from === "agents" && to === "output") return roads["成果送检 中心线"];
  if (from === "output" && to === "agents") return roads["退回接驳 中心线"];
  if (from !== "hub" || (to !== "agents" && to !== "output"))
    return campusRoadBetween([from, to]);
  return [
    ...roads["中台东门至东环路 中心线"].slice(0, 3),
    ...(to === "agents"
      ? roads["协作进场 中心线"]
      : [[29.4, 0, -1], ...roads["成果送检 中心线"].slice(3)]),
  ];
}

export function rightLanePath(centerline: number[][]) {
  const anchors = centerline.map(([x, , z]) => new Vector3(x, 0.1, z));
  const normals = anchors.slice(1).map((next, i) => {
    const direction = next.clone().sub(anchors[i]).normalize();
    // Three's +X is east and +Z is south. A vehicle heading east keeps south.
    return new Vector3(-direction.z, 0, direction.x);
  });
  const lane = anchors.map((anchor, i) => {
    const incoming = normals[Math.max(0, i - 1)];
    const outgoing = normals[Math.min(i, normals.length - 1)];
    return anchor.addScaledVector(
      incoming.clone().add(outgoing),
      0.45 / Math.max(0.5, 1 + incoming.dot(outgoing)),
    );
  });

  const path = new CurvePath<Vector3>();
  let start = lane[0];
  for (let i = 1; i < lane.length - 1; i++) {
    const corner = lane[i];
    const previous = corner.distanceTo(lane[i - 1]);
    const next = corner.distanceTo(lane[i + 1]);
    const rounding = Math.min(0.8, previous * 0.4, next * 0.4);
    const enter = corner.clone().lerp(lane[i - 1], rounding / previous);
    const exit = corner.clone().lerp(lane[i + 1], rounding / next);
    path.add(new LineCurve3(start, enter));
    path.add(new QuadraticBezierCurve3(enter, corner, exit));
    start = exit;
  }
  path.add(new LineCurve3(start, lane[lane.length - 1]));
  return path;
}

export function campusLane(route: CampusRoute) {
  return rightLanePath(campusRoad(route));
}

export function campusTraffic(
  records: readonly { id: string; goal: string; view: CampusTask }[],
  roads: "demo" | "history" | "hidden" = "demo",
) {
  const groups = new Map<string, CampusTrafficGroup>();
  function add(
    group: Omit<CampusTrafficGroup, "members">,
    member: TrafficMember,
  ) {
    let current = groups.get(group.id);
    if (!current) {
      current = { ...group, members: [] };
      groups.set(group.id, current);
    }
    if (!current.members.some((item) => item.id === member.id))
      current.members.push(member);
  }
  for (const { id, goal, view } of records) {
    if (view.finished && roads !== "history") continue;
    const member = { id, goal, status: view.status, waiting: view.waiting };
    for (const route of roads === "hidden" ? [] : view.routes) {
      const [from, to] = route;
      add(
        {
          id: from + "-" + to,
          label:
            from === "intake"
              ? "需求交接"
              : from === "output"
                ? "返工"
                : to === "output"
                  ? "送检"
                  : "派工",
          direction:
            campusBuildings[from].label + " → " + campusBuildings[to].label,
          route,
          stop: null,
        },
        { ...member, waiting: null },
      );
    }
    const stop = view.waiting && campusTaskStop(view);
    if (stop && view.waitingBuilding)
      add(
        {
          id: "waiting-" + view.waitingBuilding,
          label: "停靠等待",
          direction:
            campusBuildings[view.waitingBuilding].label + " · " + stop.label,
          route: null,
          stop,
        },
        member,
      );
  }
  return [...groups.values()];
}

// Layout is fixed. Build its meshes once and toggle them as snapshots change.
const campusRoutes: CampusRoute[] = [
  ["intake", "hub"],
  ["hub", "agents"],
  ["hub", "output"],
  ["agents", "output"],
  ["output", "agents"],
];
export const campusTrafficLayout = [
  ...campusRoutes.map((route) => ({ id: route.join("-"), route, stop: null })),
  ...Object.entries(stops).map(([building, stop]) => ({
    id: "waiting-" + building,
    route: null,
    stop,
  })),
];
