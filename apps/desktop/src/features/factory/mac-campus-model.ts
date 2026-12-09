import { stateName } from "./factory-model";
import { buildCampusTrace, type CampusTaskDetail } from "./mac-campus-trace";

export const campusBuildings = {
  intake: { label: "需求接待大厅", position: [-26, 3.4, 3] },
  hub: { label: "智能体中台", position: [0, 5.25, 0] },
  agents: { label: "智能体协作", position: [22, 5.5, -10] },
  assets: { label: "企业资产", position: [-23, 5.7, -13] },
  runtime: { label: "运行时支撑", position: [11, 3.7, 14.5] },
  output: { label: "成果与验收", position: [27, 3.8, 8.5] },
} as const;

export type CampusBuilding = keyof typeof campusBuildings;
export type CampusRoute = [CampusBuilding, CampusBuilding];

export type CampusTaskCategory = "action" | "running" | "ended";

const actionStates = new Set(["awaiting_user_input", "awaiting_review"]);
const endedStates = new Set([
  "accepted",
  "succeeded",
  "completed",
  "cancelled",
  "failed",
  "planning_failed",
  "interrupted",
]);
const runningStates = new Set([
  "received",
  "assembly_preparing",
  "checking",
  "planning",
  "planned",
  "running",
  "stopping",
  "ready_for_delivery",
  "queued",
]);

export function campusTaskCategory(state: string): CampusTaskCategory {
  if (actionStates.has(state)) return "action";
  if (endedStates.has(state)) return "ended";
  return "running";
}

export function campusTaskStatus(state: string): string {
  return actionStates.has(state) ||
    endedStates.has(state) ||
    runningStates.has(state)
    ? stateName(state)
    : "状态待确认";
}

export function projectCampusTask(
  detail: CampusTaskDetail,
  trace = buildCampusTrace(detail),
) {
  const { task } = detail;
  const visited = new Set(
    trace.steps.flatMap((step) =>
      step.building && step.recorded ? [step.building] : [],
    ),
  );
  const pending = trace.pending[0];
  const waitingBuildings = new Set(
    trace.pending.flatMap(({ building }) => (building ? [building] : [])),
  );
  const artifactBuildings = new Map(
    trace.steps
      .filter((step) => step.id.startsWith("artifact:"))
      .map((step) => [step.id.slice(9), step.building]),
  );
  const delivery = detail.delivery;
  const outputs = [
    ...detail.artifacts.map((a) => ({
      id: a.id,
      title: a.fileName,
      revision: a.revision,
      body: null,
      artifactId: a.id,
      mediaType: a.mediaType,
      format: null,
      building: artifactBuildings.get(a.id) ?? "output",
    })),
    ...(delivery?.answers ?? []).map((a, index) => ({
      id: a.nodeKey + "-" + index,
      title: a.title,
      revision: delivery!.revisionNumber,
      body: a.body,
      artifactId: null,
      mediaType: null,
      format: a.format,
      building: "output" as const,
    })),
  ];
  return {
    id: task.id,
    planning: task.state === "planning",
    finished: campusTaskCategory(task.state) === "ended",
    buildings: (Object.keys(campusBuildings) as CampusBuilding[]).filter((id) =>
      visited.has(id),
    ),
    routes: trace.routes,
    outputs,
    nodes: detail.nodes,
    waiting: pending?.prompt ?? null,
    waitingBuilding:
      trace.pending.find((item) => item.building)?.building ?? null,
    waitingBuildings,
    source: stateName(task.source_system),
    status: campusTaskStatus(task.state),
  };
}
