import type { CampusTaskDetail } from "./mac-campus-trace";

// 离线预览使用明确标为示例的数据。
const plan = {
  id: "demo-plan",
  version: 1,
  state: "created",
  created_at: "2026-11-30T08:00:00Z",
  plan: {},
};

export const campusDemoTasks: readonly CampusTaskDetail[] = [
  {
    task: {
      id: "demo-waiting",
      goal: "产品说明页",
      state: "awaiting_user_input",
      source_system: "qizhi_desktop",
      acceptance_mode: "manual",
      created_at: "2026-11-30T07:30:00Z",
      updated_at: "2026-11-30T08:05:00Z",
    },
    planSummary: null,
    plans: [plan],
    nodes: [
      {
        id: "demo-confirm-channel",
        plan_id: plan.id,
        node_key: "confirm-channel",
        node_type: "human_interaction",
        display_title: "确认发布渠道",
        state: "awaiting_user_input",
        created_at: "2026-11-30T08:04:00Z",
      },
    ],
    attempts: [],
    activities: [],
    artifacts: [],
    acceptanceRounds: [],
    interactions: [
      {
        id: "demo-channel",
        taskNodeId: "demo-confirm-channel",
        requestedAt: "2026-11-30T08:05:00Z",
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
      created_at: "2026-11-30T07:00:00Z",
      updated_at: "2026-11-30T08:45:00Z",
    },
    planSummary: null,
    plans: [plan],
    nodes: [
      {
        id: "demo-draft",
        plan_id: plan.id,
        node_key: "weekly-report",
        state: "succeeded",
        updated_at: "2026-11-30T08:40:00Z",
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
