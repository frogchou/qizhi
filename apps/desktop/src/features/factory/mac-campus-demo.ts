import type { TaskDetail } from "./factory-model";

// 离线预览只使用这两条记录。接入中台时替换数据来源并删除本文件。
const plan = {
  id: "demo-plan",
  version: 1,
  state: "created",
  created_at: "",
  plan: {},
};

export const campusDemoTasks: readonly TaskDetail[] = [
  {
    task: {
      id: "demo-waiting",
      goal: "产品说明页",
      state: "awaiting_user_input",
      source_system: "qizhi_desktop",
      acceptance_mode: "manual",
      created_at: "",
      updated_at: "",
    },
    planSummary: null,
    plans: [plan],
    nodes: [],
    attempts: [],
    activities: [],
    artifacts: [],
    acceptanceRounds: [],
    interactions: [
      {
        id: "demo-channel",
        title: "需要确认发布渠道",
        prompt: "请确认说明页用于官网还是客户工作台。",
        state: "pending",
      },
    ],
  },
  {
    task: {
      id: "demo-delivered",
      goal: "园区运行周报",
      state: "accepted",
      source_system: "api",
      acceptance_mode: "manual",
      created_at: "",
      updated_at: "",
    },
    planSummary: null,
    plans: [plan],
    nodes: [
      {
        id: "demo-draft",
        plan_id: plan.id,
        node_key: "weekly-report",
        state: "succeeded",
      },
    ],
    attempts: [],
    activities: [],
    artifacts: [],
    acceptanceRounds: [],
    delivery: {
      revisionNumber: 2,
      answers: [
        {
          nodeKey: "weekly-report",
          title: "园区运行周报",
          body: "本周已整理工位运行与验收记录。两项待补资料已列入下周跟进。",
          format: "text",
        },
      ],
      artifactIds: [],
      supportingArtifactIds: [],
    },
  },
];
