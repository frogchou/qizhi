import {
  activityArea,
  stateName,
  when,
  type TaskDetail,
  type TaskInteraction,
  type TaskNode,
} from "./factory-model";
import type { CampusBuilding, CampusRoute } from "./mac-campus-model";

type Interaction = TaskInteraction & {
  taskNodeId?: string | null;
  planNodeKey?: string;
  source?: string;
  requestedAt?: string;
  resumedAt?: string;
  answerMessage?: string | null;
};
type Node = TaskNode & {
  node_type?: string;
  created_at?: string;
  updated_at?: string;
};
type Revision = NonNullable<TaskDetail["revisions"]>[number] & {
  previousDelivery?: {
    answers?: { node: string; answer: string }[];
    artifacts?: { id: string; fileName: string }[];
  };
};
export type CampusTaskDetail = Omit<
  TaskDetail,
  "interactions" | "nodes" | "revisions"
> & {
  interactions?: Interaction[];
  nodes: Node[];
  revisions?: Revision[];
};

export type CampusStep = {
  id: string;
  building: CampusBuilding | null;
  title: string;
  at?: string;
  state?: string;
  version?: string;
  lines: string[];
  recorded: boolean;
};

type Link = {
  from: string;
  to: string;
  kind:
    | "dependency"
    | "handoff"
    | "call"
    | "return"
    | "revision"
    | "execution"
    | "delivery";
};

export type CampusPending = {
  id: string;
  building: CampusBuilding | null;
  evidence: string[];
  title: string;
  prompt: string;
  interaction?: Interaction;
  reviewId?: string;
};

const areaBuildings: Record<ReturnType<typeof activityArea>, CampusBuilding> = {
  intake: "intake",
  control: "hub",
  line: "agents",
  assets: "assets",
  runtime: "runtime",
  monitor: "runtime",
  quality: "output",
  delivery: "output",
};
function nodeBuilding(node: Node): CampusBuilding {
  if (node.node_type === "human_interaction") return "hub";
  if (node.node_type === "end") return "output";
  if (node.capability?.startsWith("knowledge.")) return "assets";
  if (node.capability?.startsWith("quality.")) return "output";
  return "agents";
}

const pendingStates = new Set(["pending", "open", "awaiting_user_input"]);

export function buildCampusTrace(detail: CampusTaskDetail) {
  const { task, plans, nodes, attempts, acceptanceRounds } = detail;
  const steps: CampusStep[] = [];
  const links: Link[] = [];
  const pending: CampusPending[] = [];
  const gaps = new Set<string>();
  const activities = detail.activities.filter(
    (event) => event.taskId === task.id,
  );
  const nodesById = new Map(nodes.map((node) => [node.id, node]));
  const attemptsByInstance = new Map(
    attempts.map((item) => [item.instance_id, item]),
  );
  const runtimeNodes = new Set(attempts.map((item) => item.task_node_id));
  const planById = new Map(plans.map((plan) => [plan.id, plan]));
  const planNodes = new Map(
    nodes.map((node) => [node.plan_id + "/" + node.node_key, node]),
  );
  const childCalls = new Set(
    detail.capabilityCalls?.map((call) => call.planId + "/" + call.childKey),
  );
  const dispatchedNodes = new Set<string>();
  const entryNodes: Node[] = [];
  const successfulAttempts = new Map<
    string,
    CampusTaskDetail["attempts"][number]
  >();
  const planVersion = (planId: string) => {
    const number = planById.get(planId)?.version;
    return number === undefined ? undefined : `计划第 ${number} 版`;
  };
  function interactionNode(item: Interaction) {
    if (item.taskNodeId) return nodesById.get(item.taskNodeId);
    const matches = item.planNodeKey
      ? nodes.filter((node) => node.node_key === item.planNodeKey)
      : [];
    return matches.length === 1 ? matches[0] : undefined;
  }
  const interactionBuildings = new Map(
    (detail.interactions ?? []).map((item) => {
      const node = interactionNode(item);
      return [item.id, node ? nodeBuilding(node) : null] as const;
    }),
  );
  const intakeRecords = new Set<string>();
  const inputs = new Map(detail.inputs?.map((input) => [input.id, input]));
  const revisionInputs = new Set(
    detail.revisions?.flatMap((revision) => revision.inputIds),
  );
  const delivery = detail.delivery;
  const hasDelivery = Boolean(
    delivery && (delivery.answers.length || delivery.artifactIds.length),
  );
  const delivered = ["accepted", "completed", "succeeded"].includes(task.state);
  function add(
    id: string,
    building: CampusStep["building"],
    title: string,
    data: Partial<Omit<CampusStep, "id" | "title" | "building">> = {},
  ) {
    steps.push({ id, building, title, lines: [], recorded: true, ...data });
  }

  add("intake", "intake", "接收需求", {
    at: task.created_at,
    lines: [
      task.goal || "需求原文未记录",
      "来源 · " + stateName(task.source_system),
      ...[...inputs.values()]
        .filter(
          (item) =>
            !revisionInputs.has(item.id) &&
            item.sourceType !== "agent_artifact",
        )
        .map((input) => "任务资料 · " + input.displayName),
    ],
  });

  for (const plan of plans) {
    const summary =
      plan.plan.planner ??
      (plan.version === task.current_plan_version ||
      (task.current_plan_version == null && plans.length === 1)
        ? detail.planSummary
        : null);
    const version = planVersion(plan.id);
    add("plan:" + plan.id, "hub", "中台编排", {
      at: plan.created_at,
      state: plan.state,
      version,
      lines: [
        summary?.intent,
        summary?.summary,
        ...(summary?.deliverables ?? []).map((item) => "交付要求 · " + item),
        ...(plan.plan.nodes ?? []).map((node) =>
          [
            node.id,
            node.capability,
            node.agentId,
            plan.plan.nodeReasons?.[node.id],
          ]
            .filter(Boolean)
            .join(" · "),
        ),
      ].filter((line): line is string => Boolean(line)),
    });
  }
  const chronologicalPlans = [...plans].sort((a, b) => a.version - b.version);
  const firstPlan = chronologicalPlans[0];
  if (firstPlan)
    links.push({ from: "intake", to: "plan:" + firstPlan.id, kind: "handoff" });
  else {
    const planning =
      activities.find((item) => item.kind === "planning_started") ??
      activities.find((item) => item.kind === "direct_answer");
    if (planning)
      links.push({
        from: "intake",
        to: "activity:" + planning.id,
        kind: "handoff",
      });
  }

  for (const node of nodes) {
    const output = node.output?.output;
    const e = node.output?.error;
    const rationale =
      node.rationale ??
      planById.get(node.plan_id)?.plan.nodeReasons?.[node.node_key];
    const recorded =
      runtimeNodes.has(node.id) ||
      Boolean(node.output) ||
      [
        "running",
        "leasing",
        "leased",
        "awaiting_user_input",
        "awaiting_capability",
        "completed",
        "succeeded",
        "accepted",
        "failed",
        "yielded",
      ].includes(node.state);
    add(
      "node:" + node.id,
      nodeBuilding(node),
      node.display_title ?? node.node_key,
      {
        at: recorded ? (node.updated_at ?? node.created_at) : node.created_at,
        state: node.state,
        version: planVersion(node.plan_id),
        recorded,
        lines: [
          [node.capability, node.agent_id, node.agent_version]
            .filter(Boolean)
            .join(" · "),
          rationale,
          ...new Set([
            output?.summary,
            output?.answer,
            output?.text,
            output?.message,
          ]),
          typeof e === "string" ? e : e?.message,
          ...(output?.findings ?? []).map((item) => item.message ?? item.title),
          ...(node.output?.evidence ?? []).map((item) =>
            [item.title, item.source, item.excerpt].filter(Boolean).join(" · "),
          ),
        ].filter((line): line is string => Boolean(line)),
      },
    );
    if (recorded && node.agent_id && !rationale) gaps.add("部分分发原因未记录");
    const dependencies =
      node.depends_on ??
      planById
        .get(node.plan_id)
        ?.plan.nodes?.find((item) => item.id === node.node_key)?.dependsOn ??
      [];
    if (
      recorded &&
      !dependencies.length &&
      !childCalls.has(node.plan_id + "/" + node.node_key)
    )
      entryNodes.push(node);
    for (const key of dependencies) {
      const previous = planNodes.get(node.plan_id + "/" + key);
      if (previous)
        links.push({
          from: "node:" + previous.id,
          to: "node:" + node.id,
          kind: "dependency",
        });
    }
  }

  for (const attempt of attempts) {
    const node = nodesById.get(attempt.task_node_id);
    add(
      "attempt:" + attempt.id,
      "runtime",
      `第 ${attempt.attempt_number} 次执行`,
      {
        at: attempt.created_at,
        state: attempt.state,
        version: node && planVersion(node.plan_id),
        lines: [
          node?.display_title ?? node?.node_key ?? "执行节点未记录",
          "执行实例 · " + attempt.instance_id,
          ...(attempt.last_heartbeat_at
            ? ["最近心跳 · " + when(attempt.last_heartbeat_at)]
            : []),
        ],
      },
    );
    if (node)
      links.push({
        from: "node:" + node.id,
        to: "attempt:" + attempt.id,
        kind: "execution",
      });
    if (["completed", "succeeded"].includes(attempt.state)) {
      const previous = successfulAttempts.get(attempt.task_node_id);
      if (!previous || attempt.attempt_number > previous.attempt_number)
        successfulAttempts.set(attempt.task_node_id, attempt);
    }
  }

  for (const event of detail.events ?? []) {
    const attempt = event.instance_id
      ? attemptsByInstance.get(event.instance_id)
      : undefined;
    const node = attempt && nodesById.get(attempt.task_node_id);
    if (!attempt) continue;
    const payload = event.payload;
    const lines = [
      payload?.message,
      payload?.resource,
      payload?.effect,
      payload?.reason,
      ...(payload?.datasetIds ?? []),
    ].filter((value): value is string => Boolean(value));
    if (!lines.length && !payload?.stageLabel) continue;
    add(
      "event:" +
        (event.id ??
          [event.instance_id, event.sequence, event.occurred_at].join(":")),
      node ? nodeBuilding(node) : "runtime",
      payload?.stageLabel ?? "执行记录",
      {
        at: event.occurred_at,
        state: payload?.status,
        lines,
      },
    );
  }

  for (const event of activities) {
    const fields = event.detail as typeof event.detail & {
      nodeId?: string;
      round?: number;
      interactionId?: string;
    };
    const attempt = fields?.instanceId
      ? attemptsByInstance.get(fields.instanceId)
      : undefined;
    const id = fields?.nodeId ?? attempt?.task_node_id;
    const launchMatches =
      !id && event.kind === "agent_launch_requested" && fields?.nodeKey
        ? nodes.filter((candidate) => candidate.node_key === fields.nodeKey)
        : [];
    const node = id
      ? nodesById.get(id)
      : launchMatches.length === 1
        ? launchMatches[0]
        : undefined;
    const area = activityArea(event);
    const building =
      event.kind.startsWith("human_interaction_") ||
      event.kind === "agent_requested_user_input"
        ? (interactionBuildings.get(fields?.interactionId ?? "") ?? null)
        : event.kind === "agent_launch_requested" ||
            event.kind === "agent_launch_failed" ||
            event.kind === "scheduling_started" ||
            event.kind === "planning_failed"
          ? "hub"
          : event.kind === "task_inputs_bound"
            ? "assets"
            : area === "monitor" &&
                !/heartbeat|liveness|lease_expired/.test(event.kind)
              ? null
              : areaBuildings[area];
    if (event.kind === "task_received" || event.kind === "trial_received")
      intakeRecords.add("activity:" + event.id);
    add("activity:" + event.id, building, event.message, {
      at: event.occurredAt,
      state: event.state,
      version: node && planVersion(node.plan_id),
      lines: [fields?.text, fields?.nodeKey, fields?.capability].filter(
        (line): line is string => Boolean(line),
      ),
    });
    if (event.kind === "agent_launch_requested" && node) {
      dispatchedNodes.add(node.id);
      links.push({
        from: "activity:" + event.id,
        to: "node:" + node.id,
        kind: "handoff",
      });
    }
  }
  for (const node of entryNodes) {
    if (!dispatchedNodes.has(node.id) && planById.has(node.plan_id))
      links.push({
        from: "plan:" + node.plan_id,
        to: "node:" + node.id,
        kind: "handoff",
      });
  }

  for (const call of detail.capabilityCalls ?? []) {
    const parent = planNodes.get(call.planId + "/" + call.parentKey);
    const child = planNodes.get(call.planId + "/" + call.childKey);
    add(
      "call:" + call.id,
      parent ? nodeBuilding(parent) : null,
      "调用 · " + call.capability,
      {
        at: call.createdAt,
        version: planVersion(call.planId),
        state: call.state,
        lines: [
          call.parentKey,
          call.childKey,
          call.reason,
          call.explanation,
        ].filter((line): line is string => Boolean(line)),
      },
    );
    if (parent && child) {
      links.push({
        from: "node:" + parent.id,
        to: "node:" + child.id,
        kind: "call",
      });
      if (call.state === "returned")
        links.push({
          from: "node:" + child.id,
          to: "node:" + parent.id,
          kind: "return",
        });
    }
  }

  for (const round of acceptanceRounds) {
    add("review:" + round.id, "output", `第 ${round.round} 轮验收`, {
      at: round.created_at,
      state: round.decision ?? undefined,
      lines: [
        ...(round.criteria ?? []).map((item) => item.requirement),
        ...(round.assessment?.items ?? []).map((item) =>
          [stateName(item.status), item.reason].join(" · "),
        ),
        ...(round.assessment?.evidence ?? []).map((item) =>
          [item.node, item.source, item.text].join(" · "),
        ),
        ...(round.assessment?.reportedGaps ?? []),
        ...(round.assessment?.error ? [round.assessment.error] : []),
      ],
    });
    if (round.decision && round.decided_at)
      add("review-decision:" + round.id, "output", "验收决定", {
        at: round.decided_at,
        state: round.decision,
      });
  }
  for (const revision of detail.revisions ?? []) {
    const id = "revision:" + revision.id;
    add(id, "output", stateName(revision.decision), {
      at: revision.createdAt,
      version: `修订第 ${revision.revisionNumber} 轮`,
      lines: [
        revision.message,
        ...revision.inputIds.map(
          (id) =>
            "本轮补充资料 · " + (inputs.get(id)?.displayName ?? "名称未记录"),
        ),
        ...(revision.previousDelivery?.answers ?? [])
          .filter((item) => item.answer)
          .map((item) => "上一轮答复 · " + item.answer),
        ...(revision.previousDelivery?.artifacts ?? []).map(
          (item) => "上一轮成果 · " + item.fileName,
        ),
      ],
    });
    const plan = plans.find((item) => item.version === revision.planVersion);
    if (plan) links.push({ from: id, to: "plan:" + plan.id, kind: "revision" });
  }

  for (const item of detail.interactions ?? []) {
    const node = interactionNode(item);
    const building = node ? nodeBuilding(node) : null;
    add("interaction:" + item.id, building, item.title, {
      at: item.requestedAt,
      state: item.state,
      lines: [item.prompt],
    });
    if (item.answeredAt || item.answer) {
      const answer = Object.entries(item.answer ?? {}).map(
        ([key, value]) =>
          key +
          " · " +
          (typeof value === "string" ? value : JSON.stringify(value)),
      );
      add("answer:" + item.id, building, "用户答复", {
        at: item.answeredAt,
        lines: item.answerMessage ? [...answer, item.answerMessage] : answer,
      });
    }
    if (item.resumedAt)
      add("resume:" + item.id, building, "已恢复执行", { at: item.resumedAt });
    if (task.state === "awaiting_user_input" && pendingStates.has(item.state)) {
      const evidence = node
        ? [
            "node:" + node.id,
            ...links
              .filter(
                (link) =>
                  link.kind === "dependency" && link.to === "node:" + node.id,
              )
              .map((link) => link.from),
            "plan:" + node.plan_id,
          ]
        : [];
      for (const event of activities) {
        const fields = event.detail as { interactionId?: string } | undefined;
        if (fields?.interactionId === item.id)
          evidence.push("activity:" + event.id);
      }
      pending.push({
        id: item.id,
        title: item.title,
        prompt: item.prompt,
        building,
        evidence,
        interaction: item,
      });
    }
  }
  if (task.state === "awaiting_user_input" && !pending.length)
    pending.push({
      id: "missing-input",
      title: "等待补充信息",
      prompt: "中台未返回待答问题。",
      building: null,
      evidence: [],
    });

  if (task.state === "awaiting_review") {
    const candidates = acceptanceRounds.filter(
      (round) =>
        !round.decision &&
        (round.revision_number == null ||
          task.revision_number == null ||
          round.revision_number === task.revision_number),
    );
    const round =
      detail.currentReviewId === undefined
        ? candidates.length === 1
          ? candidates[0]
          : undefined
        : candidates.find((item) => item.id === detail.currentReviewId);
    pending.push({
      id: "review",
      title: "等待人工验收",
      building: "output",
      prompt: round
        ? "请核对验收记录和交付成果后作决定。"
        : "中台未返回可确认的验收轮次。",
      evidence: round
        ? ["review:" + round.id, ...(hasDelivery ? ["delivery"] : [])]
        : [],
      reviewId: round?.id,
    });
  }

  for (const artifact of detail.artifacts) {
    const node = artifact.taskNodeId
      ? nodesById.get(artifact.taskNodeId)
      : undefined;
    add(
      "artifact:" + artifact.id,
      node ? nodeBuilding(node) : "output",
      artifact.fileName,
      {
        at: artifact.createdAt,
        version: `修订第 ${artifact.revision} 轮`,
      },
    );
  }
  if (hasDelivery && delivery) {
    const confirmed = activities
      .filter((item) =>
        ["task_accepted", "human_accepted", "trial_user_accepted"].includes(
          item.kind,
        ),
      )
      .pop();
    add("delivery", "output", delivered ? "交付成果" : "当前成果", {
      at: delivered ? confirmed?.occurredAt : undefined,
      version: `修订第 ${delivery.revisionNumber} 轮`,
      lines: [
        ...delivery.answers.map((answer) => answer.title),
        ...detail.artifacts
          .filter((artifact) => delivery.artifactIds.includes(artifact.id))
          .map(({ fileName }) => fileName),
      ],
    });
    const currentPlan =
      plans.find((plan) => plan.version === task.current_plan_version) ??
      (plans.length === 1 ? plans[0] : undefined);
    const producers = new Set(
      delivery.answers.flatMap(({ nodeKey }) => {
        const node =
          currentPlan && planNodes.get(currentPlan.id + "/" + nodeKey);
        return node ? [node.id] : [];
      }),
    );
    for (const artifact of detail.artifacts) {
      if (artifact.taskNodeId && delivery.artifactIds.includes(artifact.id))
        producers.add(artifact.taskNodeId);
    }
    for (const nodeId of producers) {
      const attempt = successfulAttempts.get(nodeId);
      links.push({
        from: attempt ? "attempt:" + attempt.id : "node:" + nodeId,
        to: "delivery",
        kind: "delivery",
      });
    }
    if (!producers.size) {
      const direct = activities.find((item) => item.kind === "direct_answer");
      if (direct)
        links.push({
          from: "activity:" + direct.id,
          to: "delivery",
          kind: "delivery",
        });
    }
  }
  if (pending.some((item) => !item.building)) gaps.add("有待办未记录所在建筑");

  const byId = new Map(steps.map((item) => [item.id, item]));
  const rendered = new Set<string>();
  const routes: CampusRoute[] = [];
  for (const link of links) {
    const start = byId.get(link.from);
    const end = byId.get(link.to);
    const from = start?.building;
    const to = end?.building;
    if (!from || !to || from === to || !start?.recorded || !end?.recorded)
      continue;
    const id = from + "-" + to;
    if (rendered.has(id)) continue;
    rendered.add(id);
    routes.push([from, to]);
  }
  const time = (step: CampusStep) => {
    const parsed = Date.parse(step.at ?? "");
    return Number.isFinite(parsed) ? parsed : Number.POSITIVE_INFINITY;
  };
  const ordered = steps.slice(1).sort((a, b) => time(a) - time(b));
  if (
    ordered.some(
      (step) =>
        step.id !== "delivery" && step.recorded && !Number.isFinite(time(step)),
    )
  )
    gaps.add("部分环节未记录时间");
  const tour = [
    steps[0],
    ...ordered.filter(
      (step) =>
        step.recorded && step.id !== "delivery" && !intakeRecords.has(step.id),
    ),
  ];
  const deliveryStep = byId.get("delivery");
  if (deliveryStep) tour.push(deliveryStep);
  return {
    steps: [steps[0], ...ordered],
    links,
    pending,
    gaps: [...gaps],
    routes,
    tour,
  };
}

export type CampusTrace = ReturnType<typeof buildCampusTrace>;
