import layout from "./campus-assets/layout.json";
import type { CampusBuilding, CampusRoute } from "./mac-campus-model";

const roads = layout.roads;
const ring = roads["外围环路 中心线"];
const assets = roads["资产仓支路 中心线"];
const hubSouth = roads["中台南门 中心线"];
const hubEast = roads["中台东门至东环路 中心线"];
const intake = roads["接待门廊 中心线"];
const agents = roads["协作进场 中心线"];
const runtime = roads["机房南门 中心线"];
const output = roads["验收南门 中心线"];
const loading = roads["装卸场连续通道 中心线"];

const doors: Record<CampusBuilding, number[][]> = {
  intake: [intake[1]],
  hub: [hubSouth[1], hubEast[0]],
  agents: [agents[1]],
  assets: [assets[2]],
  runtime: [runtime[1]],
  output: [output[0]],
};

const intersections = [
  [
    ...ring.slice(0, 20),
    assets[0],
    [-36, 0, 9],
    ...ring.slice(20, 30),
    runtime[0],
    ...ring.slice(30),
    loading[2],
    hubEast[3],
    ring[0],
  ],
  [[-36, 0, 9], intake[0], hubSouth[0], loading[0]],
  intake,
  [hubSouth[0], roads["中台至资产仓 中心线"][0], hubSouth[1]],
  roads["中台至资产仓 中心线"],
  assets,
  [...hubEast.slice(0, 3), agents[0], hubEast[3]],
  agents,
  runtime,
  output,
  [loading[0], loading[1], output[1], loading[2]],
];

const junctionId = ([x, , z]: number[]) => `${x},${z}`;
const junctions = new Map<
  string,
  { point: number[]; neighbors: Map<string, number> }
>();
for (const road of intersections) {
  for (const point of road) {
    const id = junctionId(point);
    if (!junctions.has(id)) junctions.set(id, { point, neighbors: new Map() });
  }
  for (let i = 1; i < road.length; i++) {
    const a = road[i - 1];
    const b = road[i];
    const from = junctionId(a);
    const to = junctionId(b);
    const length = Math.hypot(b[0] - a[0], b[2] - a[2]);
    junctions.get(from)!.neighbors.set(to, length);
    junctions.get(to)!.neighbors.set(from, length);
  }
}

export function campusRoadBetween([from, to]: CampusRoute) {
  const remaining = new Set(junctions.keys());
  const endpoints = new Set(doors[to].map(junctionId));
  const distance = new Map(doors[from].map((door) => [junctionId(door), 0]));
  const previous = new Map<string, string>();
  while (remaining.size) {
    let closest: string | undefined;
    let length = Infinity;
    for (const id of remaining) {
      const candidate = distance.get(id) ?? Infinity;
      if (candidate >= length) continue;
      closest = id;
      length = candidate;
    }
    if (closest === undefined) break;
    if (endpoints.has(closest)) {
      const path = [];
      for (let id: string | undefined = closest; id; id = previous.get(id))
        path.push(junctions.get(id)!.point);
      return path.reverse();
    }
    remaining.delete(closest);
    for (const [id, edge] of junctions.get(closest)!.neighbors) {
      const candidate = length + edge;
      if (candidate >= (distance.get(id) ?? Infinity)) continue;
      distance.set(id, candidate);
      previous.set(id, closest);
    }
  }
  return [];
}
