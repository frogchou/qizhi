import { describe, expect, it } from "vitest";
import { campusTaskCategory, projectCampusTask } from "./mac-campus-model";
import { campusTraffic } from "./mac-campus-traffic";
import { buildCampusTrace, type CampusTaskDetail } from "./mac-campus-trace";
import type { TaskDetail } from "./factory-model";

const stamp = "2026-11-30T08:00:00.000Z";

// 两张走法不同的真实工单形状：一张执行中穿过中台到协作并产出成果，
// 一张已编排但停在补充输入，等待在中台南门。
const audit: TaskDetail = {
  task: {
    id: "real-audit",
    goal: "采购合规核对",
    state: "running",
    source_system: "qizhi_desktop",
    acceptance_mode: "human_review",
    created_at: stamp,
    updated_at: stamp,
    current_plan_version: 2,
  },
  planSummary: { summary: "先核对采购条款再汇总清单" },
  plans: [
    {
      id: "plan-audit",
      version: 2,
      state: "compiled",
      created_at: stamp,
      plan: {
        nodes: [
          { id: "verify", type: "capability", capability: "ledger.audit" },
        ],
      },
    },
  ],
  nodes: [
    {
      id: "node-audit",
      plan_id: "plan-audit",
      node_key: "verify",
      state: "running",
      capability: "ledger.audit",
      agent_id: "audit-assistant",
      agent_version: "1.0.0",
      depends_on: [],
    },
  ],
  attempts: [
    {
      id: "attempt-audit",
      instance_id: "inst-audit",
      task_node_id: "node-audit",
      attempt_number: 1,
      state: "running",
      last_heartbeat_at: stamp,
      created_at: stamp,
      updated_at: stamp,
    },
  ],
  activities: [
    {
      id: 1,
      taskId: "real-audit",
      kind: "task_received",
      state: "received",
      message: "已接收采购合规核对",
      source: "control_plane",
      occurredAt: stamp,
    },
    {
      id: 2,
      taskId: "real-audit",
      kind: "agent_launch_requested",
      source: "control_plane",
      state: "leasing",
      message: "开始分派审计助理",
      detail: { instanceId: "inst-audit" },
      occurredAt: stamp,
    },
    {
      id: 3,
      taskId: "real-audit",
      kind: "agent_started",
      state: "running",
      message: "审计助理开始核对",
      source: "agent",
      occurredAt: stamp,
    },
  ],
  artifacts: [
    {
      id: "artifact-audit",
      fileName: "合规核对清单.txt",
      taskNodeId: "node-audit",
      mediaType: "text/plain",
      revision: 1,
      sizeBytes: 256,
      sha256: "a".repeat(64),
      createdAt: stamp,
    },
  ],
  acceptanceRounds: [],
};

const channel: CampusTaskDetail = {
  task: {
    id: "real-channel",
    goal: "发布渠道确认",
    state: "awaiting_user_input",
    source_system: "api",
    acceptance_mode: "human_review",
    created_at: stamp,
    updated_at: stamp,
    current_plan_version: 1,
  },
  planSummary: { summary: "确认发布渠道后再生成说明" },
  plans: [
    {
      id: "plan-channel",
      version: 1,
      state: "compiled",
      created_at: stamp,
      plan: {
        nodes: [
          { id: "confirm", type: "capability", capability: "ledger.audit" },
        ],
      },
    },
  ],
  nodes: [
    {
      id: "channel-confirm",
      plan_id: "plan-channel",
      node_key: "confirm",
      node_type: "human_interaction",
      state: "awaiting_user_input",
    },
  ],
  attempts: [],
  activities: [
    {
      id: 4,
      taskId: "real-channel",
      kind: "task_received",
      state: "received",
      message: "已接收发布渠道确认",
      source: "control_plane",
      occurredAt: stamp,
    },
  ],
  artifacts: [],
  acceptanceRounds: [],
  interactions: [
    {
      id: "interaction-channel",
      taskNodeId: "channel-confirm",
      title: "发布渠道",
      prompt: "请确认发布渠道是官网还是客户工作台。",
      state: "pending",
    },
  ],
};

const records = [audit, channel].map((detail) => ({
  id: detail.task.id,
  goal: detail.task.goal,
  view: projectCampusTask(detail),
}));

describe("campus live projection", () => {
  it("routes an executing order intake→hub→agents with runtime and a named result", () => {
    const view = projectCampusTask(audit);
    expect(view.finished).toBe(false);
    expect(view.buildings).toEqual(["intake", "hub", "agents", "runtime"]);
    expect(view.routes).toEqual([
      ["intake", "hub"],
      ["agents", "runtime"],
      ["hub", "agents"],
    ]);
    expect(view.waiting).toBeNull();
    expect(view.source).toBe("栖知桌面端");
    expect(view.status).toBe("执行中");
    expect(view.outputs).toEqual([
      {
        id: "artifact-audit",
        artifactId: "artifact-audit",
        title: "合规核对清单.txt",
        revision: 1,
        body: null,
        mediaType: "text/plain",
        format: null,
        building: "agents",
      },
    ]);
  });

  it("holds an order awaiting input at the hub stop with the recorded prompt", () => {
    const view = projectCampusTask(channel);
    expect(view.finished).toBe(false);
    expect(view.buildings).toEqual(["intake", "hub"]);
    expect(view.routes).toEqual([["intake", "hub"]]);
    expect(view.waiting).toBe("请确认发布渠道是官网还是客户工作台。");
    expect(view.waitingBuilding).toBe("hub");
    expect(view.source).toBe("中台 API");
    expect(view.status).toBe("待补充输入");
    expect(view.outputs).toEqual([]);
  });

  it("groups handoffs and dedups waiting orders to match the campus counts", () => {
    const groups = campusTraffic(records);
    expect(groups.map((group) => group.id).sort()).toEqual([
      "agents-runtime",
      "hub-agents",
      "intake-hub",
      "waiting-hub",
    ]);
    const handoff = groups.find((group) => group.id === "intake-hub")!;
    const dispatch = groups.find((group) => group.id === "hub-agents")!;
    const stop = groups.find((group) => group.id === "waiting-hub")!;
    expect(handoff.members.map((member) => member.id)).toEqual([
      "real-audit",
      "real-channel",
    ]);
    expect(dispatch.members.map((member) => member.id)).toEqual(["real-audit"]);
    expect(stop.members.map((member) => member.id)).toEqual(["real-channel"]);
    const inTransit = groups.reduce(
      (count, group) => count + (group.route ? group.members.length : 0),
      0,
    );
    const waiting = new Set(
      groups.flatMap((group) =>
        group.stop ? group.members.map(({ id }) => id) : [],
      ),
    ).size;
    expect(inTransit).toBe(4);
    expect(waiting).toBe(1);
  });

  it("skips finished orders so accepted history adds no vehicle", () => {
    const accepted: TaskDetail = {
      ...audit,
      task: { ...audit.task, state: "accepted" },
    };
    const view = projectCampusTask(accepted);
    expect(view.finished).toBe(true);
    expect(
      campusTraffic([{ id: accepted.task.id, goal: accepted.task.goal, view }]),
    ).toEqual([]);
  });
});

describe("任务工作台", () => {
  it("按派工、运行实例和已归档产物连到交付楼", () => {
    const detail: CampusTaskDetail = {
      ...audit,
      task: { ...audit.task, state: "accepted", revision_number: 1 },
      nodes: audit.nodes.map((node) => ({ ...node, state: "completed" })),
      attempts: audit.attempts.map((attempt) => ({
        ...attempt,
        state: "completed",
      })),
      delivery: {
        revisionNumber: 1,
        answers: [],
        artifactIds: ["artifact-audit"],
        supportingArtifactIds: [],
      },
    };
    expect(buildCampusTrace(detail).routes).toEqual(
      expect.arrayContaining([
        ["intake", "hub"],
        ["hub", "agents"],
        ["agents", "runtime"],
        ["runtime", "output"],
      ]),
    );
  });

  it("沿当前任务的跨楼调用显示去向和已返回的结果", () => {
    const detail: CampusTaskDetail = {
      ...audit,
      nodes: [
        ...audit.nodes,
        {
          ...audit.nodes[0],
          id: "knowledge",
          node_key: "lookup",
          capability: "knowledge.retrieve",
          state: "completed",
        },
      ],
      capabilityCalls: [
        {
          id: "lookup",
          planId: "plan-audit",
          parentKey: "verify",
          childKey: "lookup",
          capability: "knowledge.retrieve",
          state: "returned",
          createdAt: stamp,
          settledAt: stamp,
        },
      ],
    };
    expect(buildCampusTrace(detail).routes).toEqual(
      expect.arrayContaining([
        ["agents", "assets"],
        ["assets", "agents"],
      ]),
    );
  });

  it("区分待办、执行、失败与已结束状态", () => {
    expect(
      [
        "awaiting_review",
        "awaiting_user_input",
        "running",
        "unknown",
        "accepted",
        "planning_failed",
        "interrupted",
      ].map(campusTaskCategory),
    ).toEqual([
      "action",
      "action",
      "running",
      "running",
      "ended",
      "ended",
      "ended",
    ]);
  });

  it("按决定的实际节点定位等待，缺少位置时保留待办", () => {
    const detail: CampusTaskDetail = {
      ...channel,
      nodes: [
        {
          ...audit.nodes[0],
          id: "asset",
          plan_id: "plan-channel",
          capability: "knowledge.retrieve",
          state: "awaiting_user_input",
        },
      ],
      interactions: [
        { ...channel.interactions![0], taskNodeId: "asset" },
        { ...channel.interactions![0], id: "unknown", taskNodeId: undefined },
      ],
    };
    const trace = buildCampusTrace(detail);
    expect(trace.pending.map((item) => item.building)).toEqual([
      "assets",
      null,
    ]);
    expect(trace.pending[0].evidence).toContain("node:asset");
  });

  it("按同一计划的真实依赖连线，其他任务的事件和无依据的交接不进入路线", () => {
    const build: CampusTaskDetail = {
      ...audit,
      nodes: [
        ...audit.nodes,
        {
          ...audit.nodes[0],
          id: "next",
          node_key: "next",
          capability: "quality.check",
          depends_on: ["verify"],
          state: "pending",
        },
      ],
      activities: [
        ...audit.activities.filter(
          (event) => event.kind !== "agent_launch_requested",
        ),
        {
          ...audit.activities[1],
          id: 99,
          taskId: "another",
          message: "其他任务的成果",
        },
      ],
    };
    const trace = buildCampusTrace(build);
    expect(trace.steps.some((step) => step.title === "其他任务的成果")).toBe(
      false,
    );
    expect(trace.links).toContainEqual({
      from: "node:node-audit",
      to: "node:next",
      kind: "dependency",
    });
    expect(trace.routes).toEqual([
      ["intake", "hub"],
      ["agents", "runtime"],
      ["hub", "agents"],
    ]);
    expect(trace.steps.find((step) => step.id === "node:next")?.recorded).toBe(
      false,
    );
  });
});
