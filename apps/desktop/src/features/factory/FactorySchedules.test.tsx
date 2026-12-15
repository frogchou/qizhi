import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { render } from "../../test/render";
import { factoryApi } from "./factory-client";
import { validCron, scheduleTime } from "./schedule-data";
import { FullyAutonomousSupport } from "./FactorySession";
import { FactorySchedules, ScheduleRuns } from "./FactorySchedules";

const alice = { id: "alice", name: "甲用户", email: true, feishu: false };
const bob = { id: "bob", name: "乙用户", email: false, feishu: true };
const item = {
  id: "schedule-1",
  ownerId: "alice",
  ownerName: "甲用户",
  cron: "0 10 * * *",
  goal: "检索最新消息",
  channels: ["email"],
  enabled: true,
  version: 4,
  nextAt: "2026-12-16T02:00:00.000Z",
};
const click = (name: string) =>
  fireEvent.click(screen.getByRole("button", { name }));
const show = (admin = false, stale = false) =>
  render(
    <FullyAutonomousSupport value>
      <FactorySchedules admin={admin} stale={stale} onRuns={vi.fn()} />
    </FullyAutonomousSupport>,
  );

beforeAll(() => {
  const dialog = HTMLDialogElement.prototype;
  if (typeof dialog.showModal === "function") return;
  dialog.showModal = function () {
    this.open = true;
  };
  dialog.close = function () {
    this.open = false;
  };
  return () => {
    Reflect.deleteProperty(dialog, "showModal");
    Reflect.deleteProperty(dialog, "close");
  };
});
afterEach(() => vi.restoreAllMocks());

it("checks all five Beijing-time fields and preserves custom schedules", () => {
  for (const valid of [
    "0 10 * * *",
    "*/5 8-18 * * 1-5",
    "0,30 7 1,15 1-12/2 0,7",
    "59 23 31 12 7",
  ])
    expect(validCron(valid), valid).toBe(true);
  for (const invalid of [
    "0 10 * *",
    "0 0 10 * * *",
    "*/0 10 * * *",
    "60 10 * * *",
    "0 24 * * *",
    "0 10 0 * *",
    "0 10 * 13 *",
    "0 10 * * 8",
    "20-1 10 * * *",
    "0 10 * * MON",
  ])
    expect(validCron(invalid), invalid).toBe(false);
  expect(scheduleTime("0 10 * * 7")).toBe("每周日 10:00");
  expect(scheduleTime("0,30 9 * * *")).toBe("0,30 9 * * *");
});

it("creates a personal schedule with a preset, no owner override and only a bound delivery channel", async () => {
  vi.spyOn(factoryApi, "get").mockResolvedValue({ owners: [alice], items: [] });
  const post = vi.spyOn(factoryApi, "post").mockResolvedValue({ id: item.id });
  show();
  expect(await screen.findByText("还没有定时任务")).toBeVisible();
  expect(screen.getByText(/完全自主/)).toBeVisible();
  click("新建定时任务");
  const dialog = within(screen.getByRole("dialog"));
  expect(dialog.queryByRole("combobox")).toBeNull();
  expect(dialog.getByRole("checkbox", { name: /飞书/ })).toBeDisabled();
  expect(dialog.getByRole("checkbox", { name: /邮件/ })).toBeChecked();
  fireEvent.change(dialog.getByLabelText("工单内容"), {
    target: { value: "  整理每日简报  " },
  });
  fireEvent.change(dialog.getByLabelText(/执行时间/), {
    target: { value: "0 25 * * *" },
  });
  expect(dialog.getByRole("button", { name: "创建并启用" })).toBeDisabled();
  click("工作日 09:00");
  click("创建并启用");
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith("/v1/schedules", {
      cron: "0 9 * * 1-5",
      goal: "整理每日简报",
      channels: ["email"],
    }),
  );
  expect(post).toHaveBeenCalledTimes(1);
});

it("uses the selected personal token for an admin, resetting channels on owner change", async () => {
  vi.spyOn(factoryApi, "get").mockResolvedValue({
    owners: [alice, bob],
    items: [item],
  });
  const post = vi.spyOn(factoryApi, "post").mockResolvedValue({});
  show(true);
  await screen.findByText(item.goal);
  click("新建定时任务");
  fireEvent.change(screen.getByRole("combobox"), {
    target: { value: "alice" },
  });
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "bob" } });
  expect(screen.getByRole("checkbox", { name: /邮件/ })).not.toBeChecked();
  expect(screen.getByRole("checkbox", { name: /飞书/ })).toBeChecked();
  fireEvent.change(screen.getByLabelText("工单内容"), {
    target: { value: "核对库存" },
  });
  click("创建并启用");
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith("/v1/schedules", {
      cron: "0 10 * * *",
      goal: "核对库存",
      channels: ["feishu"],
      ownerId: "bob",
    }),
  );
});

it("retains edits on conflict and posts the expected version without changing owners", async () => {
  vi.spyOn(factoryApi, "get").mockResolvedValue({
    owners: [alice, bob],
    items: [item],
  });
  const post = vi
    .spyOn(factoryApi, "post")
    .mockRejectedValue(new Error("计划已变更 (HTTP 409)"));
  show(true);
  await screen.findByText(item.goal);
  click("编辑");
  expect(screen.getByRole("combobox")).toBeDisabled();
  fireEvent.change(screen.getByLabelText("工单内容"), {
    target: { value: "编辑中的简报" },
  });
  click("保存修改");
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith("/v1/schedules/schedule-1", {
      cron: item.cron,
      goal: "编辑中的简报",
      channels: ["email"],
      version: 4,
    }),
  );
  expect(
    await within(screen.getByRole("dialog")).findByText(/刷新/),
  ).toBeVisible();
  expect(screen.getByLabelText("工单内容")).toHaveValue("编辑中的简报");
});

it("pauses by version and prevents resuming when a binding has disappeared", async () => {
  const get = vi.spyOn(factoryApi, "get").mockResolvedValue({
    owners: [{ ...alice, email: false }],
    items: [{ ...item, enabled: false, version: 5 }],
  });
  get.mockResolvedValueOnce({ owners: [alice], items: [item] });
  const post = vi.spyOn(factoryApi, "post").mockResolvedValue({});
  show();
  await screen.findByText(item.goal);
  click("暂停");
  expect(await screen.findByRole("button", { name: "恢复" })).toBeDisabled();
  expect(post).toHaveBeenCalledWith("/v1/schedules/schedule-1", {
    version: 4,
    enabled: false,
  });
  expect(screen.getByRole("button", { name: "新建定时任务" })).toBeDisabled();
});

it("does not write against a stale connection or an old control plane", async () => {
  const get = vi
    .spyOn(factoryApi, "get")
    .mockResolvedValue({ owners: [alice], items: [item] });
  const old = render(
    <FactorySchedules admin={false} stale={false} onRuns={vi.fn()} />,
  );
  expect(screen.getByText(/升级中台/)).toBeVisible();
  expect(get).not.toHaveBeenCalled();
  old.unmount();
  show(false, true);
  await screen.findByText(item.goal);
  for (const name of ["编辑", "暂停", "新建定时任务"])
    expect(screen.getByRole("button", { name })).toBeDisabled();
});

it("separates delivery from task status and opens the matching result or shows why no order exists", async () => {
  const dueAt = "2026-12-14T02:00:00.000Z";
  const get = vi.spyOn(factoryApi, "get").mockResolvedValue({
    items: [
      {
        dueAt,
        startedAt: dueAt,
        goal: "历史简报",
        channels: ["email", "feishu"],
        state: "accepted",
        taskId: "t1",
        email: "sent",
        feishu: "failed",
        executionMode: "fully_autonomous",
      },
      {
        dueAt: "2026-12-13T02:00:00.000Z",
        startedAt: dueAt,
        goal: "上次",
        channels: ["email"],
        email: "cancelled",
        error: "未绑定有效渠道",
        taskId: null,
      },
    ],
    more: true,
  });
  const onTask = vi.fn(),
    onPage = vi.fn();
  render(
    <ScheduleRuns
      id={item.id}
      cursors={[dueAt]}
      onTask={onTask}
      onPage={onPage}
    />,
  );
  expect(await screen.findByText("历史简报")).toBeVisible();
  expect(get).toHaveBeenCalledWith(
    "/v1/schedules/schedule-1/runs?before=2026-12-14T02%3A00%3A00.000Z",
    expect.any(AbortSignal),
  );
  expect(screen.getByText(/邮件 · 已发送/)).toBeVisible();
  expect(screen.getByText(/飞书 · 发送失败/)).toBeVisible();
  expect(screen.getByText(/未绑定有效渠道/)).toBeVisible();
  click("查看工单");
  expect(onTask).toHaveBeenCalledWith("t1", "历史简报", "delivery");
  click("下一页");
  expect(onPage).toHaveBeenCalledWith([dueAt, "2026-12-13T02:00:00.000Z"]);
  click("上一页");
  expect(onPage).toHaveBeenCalledWith([]);
});
