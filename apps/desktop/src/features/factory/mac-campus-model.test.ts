import { describe, expect, it } from "vitest";
import { projectCampusTask } from "./mac-campus-model";
import { campusTraffic } from "./mac-campus-traffic";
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

const channel: TaskDetail = {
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
  nodes: [],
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
      ["hub", "agents"],
    ]);
    expect(view.waiting).toBeNull();
    expect(view.source).toBe("栖知桌面端");
    expect(view.status).toBe("执行中");
    expect(view.outputs).toEqual([
      {
        id: "artifact-audit",
        title: "合规核对清单.txt",
        revision: 1,
        body: null,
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
    expect(inTransit).toBe(3);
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
