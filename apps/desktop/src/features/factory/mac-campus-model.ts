import type { TaskDetail } from "./factory-model";
import { activityArea, nodeArea, stateName } from "./factory-model";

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

export function projectCampusTask(detail: TaskDetail) {
  const { task } = detail;
  const events = (detail.activities ?? []).map(activityArea);
  const plans = detail.plans ?? [];
  const attempts = new Set((detail.attempts ?? []).map((a) => a.task_node_id));
  const nodes = (detail.nodes ?? []).filter(
    (n) =>
      attempts.has(n.id) ||
      [
        "running",
        "leased",
        "awaiting_user_input",
        "succeeded",
        "completed",
        "failed",
      ].includes(n.state),
  );
  const nodeAreas = nodes.map((n) => nodeArea(n.capability));
  const organized = plans.length > 0 || events.includes("control");
  const ranAgents = events.includes("line") || nodeAreas.includes("line");
  const usedAssets =
    events.includes("assets") ||
    nodeAreas.includes("assets") ||
    Boolean(detail.inputs?.length);
  const usedRuntime = events.includes("runtime") || attempts.size > 0;
  const outputs = [
    ...(detail.artifacts ?? []).map((a) => ({
      id: a.id,
      title: a.fileName,
      revision: a.revision,
      body: null,
      building:
        nodes.find((node) => node.id === a.taskNodeId)?.capability ===
        "knowledge.retrieve"
          ? ("assets" as const)
          : a.taskNodeId
            ? ("agents" as const)
            : ("output" as const),
    })),
    ...(detail.delivery?.answers ?? []).map((a, index) => ({
      id: a.nodeKey + "-" + index,
      title: a.title,
      revision: detail.delivery!.revisionNumber,
      body: a.body,
      building: "output" as const,
    })),
  ];
  const reachedOutput =
    events.includes("quality") ||
    events.includes("delivery") ||
    nodeAreas.includes("quality") ||
    Boolean(detail.acceptanceRounds?.length || detail.delivery) ||
    ["awaiting_review", "accepted", "ready_for_delivery"].includes(task.state);
  const buildings: CampusBuilding[] = ["intake"];
  const routes: CampusRoute[] = [];
  if (organized) {
    buildings.push("hub");
    routes.push(["intake", "hub"]);
  }
  if (ranAgents) {
    buildings.push("agents");
    if (organized) routes.push(["hub", "agents"]);
  }
  if (usedAssets) buildings.push("assets");
  if (usedRuntime) buildings.push("runtime");
  if (reachedOutput) {
    buildings.push("output");
    if (ranAgents) routes.push(["agents", "output"]);
    else if (organized && detail.delivery) routes.push(["hub", "output"]);
  }
  const returnedPlans = new Set(
    (detail.revisions ?? [])
      .filter((r) => r.decision === "revise" && r.planVersion !== null)
      .map((r) => plans.find((plan) => plan.version === r.planVersion)?.id),
  );
  if (
    ranAgents &&
    reachedOutput &&
    nodes.some((n) => returnedPlans.has(n.plan_id))
  )
    routes.push(["output", "agents"]);

  const interaction = detail.interactions?.find((item) =>
    ["pending", "open", "awaiting_user_input"].includes(item.state),
  );
  const waiting =
    task.state === "awaiting_user_input"
      ? interaction?.prompt || "等待补充信息，原因未记录"
      : task.state === "awaiting_review"
        ? "等待人工验收"
        : null;
  return {
    id: task.id,
    finished: [
      "accepted",
      "succeeded",
      "completed",
      "cancelled",
      "failed",
      "planning_failed",
      "interrupted",
    ].includes(task.state),
    buildings,
    routes,
    outputs,
    nodes,
    waiting,
    waitingBuilding: (task.state === "awaiting_review"
      ? "output"
      : ranAgents
        ? "agents"
        : "hub") as CampusBuilding,
    source: stateName(task.source_system),
    status: stateName(task.state),
  };
}
