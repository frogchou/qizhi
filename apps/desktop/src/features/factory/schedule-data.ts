import { taskStateName } from "./factory-model";

export const channelNames = { email: "邮件", feishu: "飞书" };
export type Channel = keyof typeof channelNames;
export const channels: Channel[] = ["email", "feishu"];
export type ScheduleOwner = Record<Channel, boolean> & {
  id: string;
  name: string;
};
type Outcome = {
  executionMode?: string | null;
  failureMessage?: string | null;
  error?: string | null;
};
export type Schedule = Outcome & {
  id: string;
  ownerId: string;
  ownerName: string;
  version: number;
  enabled: boolean;
  cron: string;
  goal: string;
  channels: Channel[];
  nextAt: string;
  lastAt: string | null;
  lastState: string | null;
};
export type ScheduleList = { items: Schedule[]; owners: ScheduleOwner[] };
export type ScheduleRun = Outcome &
  Record<Channel, string> & {
    dueAt: string;
    startedAt: string;
    taskId: string | null;
    goal: string;
    state: string | null;
    channels: Channel[];
  };
export const deliveryNames: Record<string, string> = {
  waiting: "等待结果",
  queued: "排队中",
  leased: "准备发送",
  sending: "发送中",
  sent: "已发送",
  failed: "发送失败",
  unknown: "回执不明",
  cancelled: "已取消",
};
export const presets = [
  ["每天 10:00", "0 10 * * *"],
  ["工作日 09:00", "0 9 * * 1-5"],
  ["每周一 09:00", "0 9 * * 1"],
] as const;
const formatter = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
export function beijingTime(value: string) {
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? formatter.format(ms) : "时间未记录";
}

export function scheduleStatus(state: string | null, run: Outcome) {
  return state
    ? taskStateName(state, 0, run.executionMode ?? "fully_autonomous")
    : "未开单";
}

// Mirror the control plane's five numeric fields. Calendar feasibility and
// the next scheduled instant are always determined by the control plane.
const bounds = [
  [0, 59],
  [0, 23],
  [1, 31],
  [1, 12],
  [0, 7],
];
export function validCron(value: string) {
  const fields = value.trim().split(/\s+/);
  return (
    fields.length === 5 &&
    fields.every((field, index) => {
      const [min, max] = bounds[index];
      return field.split(",").every((term) => {
        const match = /^(\*|\d{1,2})(?:-(\d{1,2}))?(?:\/(\d{1,2}))?$/.exec(
          term,
        );
        if (!match || (match[3] !== undefined && Number(match[3]) === 0))
          return false;
        if (match[1] === "*") return match[2] === undefined;
        const lo = Number(match[1]),
          hi = Number(match[2] ?? match[1]);
        return lo >= min && hi <= max && lo <= hi;
      });
    })
  );
}

export function scheduleTime(cron: string) {
  const [minute, hour, day, month, week] = cron.split(" ");
  if (
    day !== "*" ||
    month !== "*" ||
    !/^\d{1,2}$/.test(minute) ||
    !/^\d{1,2}$/.test(hour)
  )
    return cron;
  const prefix =
    week === "*"
      ? "每天"
      : week === "1-5"
        ? "工作日"
        : /^[0-7]$/.test(week)
          ? "每周" + "日一二三四五六日"[Number(week)]
          : null;
  return prefix
    ? prefix + " " + hour.padStart(2, "0") + ":" + minute.padStart(2, "0")
    : cron;
}
