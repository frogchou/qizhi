import type { CampusBuilding, projectCampusTask } from "./mac-campus-model";

type CampusStation = {
  id: string;
  label: string;
  description: string;
  building: CampusBuilding;
  records?: "stage" | "waiting" | "outputs";
};

export const campusStations: readonly CampusStation[] = [
  {
    id: "channels",
    label: "渠道接入",
    description: "查看进入园区的需求来源。",
    building: "intake",
    records: "stage",
  },
  {
    id: "receiving",
    label: "接单台",
    description: "查看登记过的需求工单。",
    building: "intake",
    records: "stage",
  },
  {
    id: "dispatch",
    label: "编排台",
    description: "查看经过中台拆解和分派的工单。",
    building: "hub",
    records: "stage",
  },
  {
    id: "hub-wait",
    label: "等待位",
    description: "查看在中台等待补充输入的工单。",
    building: "hub",
    records: "waiting",
  },
  {
    id: "hub-standby",
    label: "备用工位",
    description: "目前没有分派到这个工位的工单。",
    building: "hub",
  },
  {
    id: "execution",
    label: "智能体工位",
    description: "查看经过智能体执行的工单。",
    building: "agents",
    records: "stage",
  },
  {
    id: "merge",
    label: "成果汇合台",
    description: "汇总多个执行环节交来的成果。",
    building: "agents",
  },
  {
    id: "lookup",
    label: "资料查阅台",
    description: "查看引用企业资料的工单。",
    building: "assets",
    records: "stage",
  },
  {
    id: "racks",
    label: "运行时机柜",
    description: "查看经过运行时调度的工单。",
    building: "runtime",
    records: "stage",
  },
  {
    id: "review",
    label: "验收等待位",
    description: "查看等待人工验收的工单。",
    building: "output",
    records: "waiting",
  },
  {
    id: "receipt",
    label: "交付回执台",
    description: "查看已到达交付环节的成果。",
    building: "output",
    records: "outputs",
  },
];

export function stationHasTask(
  station: CampusStation,
  task: ReturnType<typeof projectCampusTask>,
) {
  switch (station.records) {
    case "waiting":
      return Boolean(task.waiting && task.waitingBuilding === station.building);
    case "outputs":
      return task.outputs.some(({ building }) => building === station.building);
    case "stage":
      return task.buildings.includes(station.building);
    default:
      return false;
  }
}

export type HubEquipmentState = "running" | "waiting" | "idle";
export type HubEquipmentOperation = {
  state: HubEquipmentState;
  taskIds: readonly string[];
};
export type HubEquipmentOperations = Readonly<
  Record<string, HubEquipmentOperation | undefined>
>;

export const hubEquipmentStatus: Record<HubEquipmentState, string> = {
  running: "执行中 · 回放",
  waiting: "等待",
  idle: "空闲",
};

export function projectHubDemo(
  tasks: readonly ReturnType<typeof projectCampusTask>[],
): HubEquipmentOperations {
  // Use a recorded planning stage to demonstrate motion in the offline room.
  // The completed task itself stays completed in the order list and campus.
  const replay = tasks.find(
    (task) =>
      task.finished && task.outputs.length && task.buildings.includes("hub"),
  );
  const waiting = tasks
    .filter(
      (task) =>
        !task.finished && task.waiting && task.waitingBuilding === "hub",
    )
    .map(({ id }) => id);
  return {
    dispatch: {
      state: replay ? "running" : "idle",
      taskIds: replay ? [replay.id] : [],
    },
    "hub-wait": {
      state: waiting.length ? "waiting" : "idle",
      taskIds: waiting,
    },
    "hub-standby": { state: "idle", taskIds: [] },
  };
}
