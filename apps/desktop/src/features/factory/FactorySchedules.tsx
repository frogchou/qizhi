import { useContext, useState } from "react";
import { useFeedback } from "../../components/FeedbackNotice";
import { Badge, Empty, Modal, ReadNotice, useAction } from "./FactoryControls";
import { FullyAutonomousSupport } from "./FactorySession";
import { factoryApi } from "./factory-client";
import { useFactoryRead } from "./factory-feed";
import { errorText, type OpenTask } from "./factory-model";
import { scheduleRoot } from "./factory-routes";
import {
  beijingTime,
  channelNames,
  channels,
  deliveryNames,
  presets,
  scheduleStatus,
  scheduleTime,
  validCron,
  type Channel,
  type Schedule,
  type ScheduleList,
  type ScheduleOwner,
  type ScheduleRun,
} from "./schedule-data";
import "./schedules.css";

const canReceive = (owner: ScheduleOwner) => owner.email || owner.feishu;
const ownerLabel = (owner: ScheduleOwner) =>
  owner.name + " · " + owner.id.slice(0, 8);
const small = "ui-action ui-small";
const quiet = small + " ui-quiet";

function AutonomousNote() {
  return (
    <p className="schedule-note">
      定时任务仅支持完全自主模式。中台按北京时间开单，无需人工补充资料、审核或验收。无法继续时，会通过所选方式通知失败原因。
    </p>
  );
}

export function FactorySchedules({
  admin,
  stale,
  onRuns,
}: {
  admin: boolean;
  stale: boolean;
  onRuns: (id: string) => void;
}) {
  const supported = useContext(FullyAutonomousSupport);
  const read = useFactoryRead<ScheduleList>(supported ? scheduleRoot : null, 0);
  const [editing, setEditing] = useState<Schedule | "new" | null>(null);
  const [query, setQuery] = useState("");
  const action = useAction(read.retry);
  const notify = useFeedback();
  if (!supported)
    return (
      <Empty>当前中台不支持完全自主工单，请升级中台后使用定时任务。</Empty>
    );
  const list = read.data;
  const locked = stale || action.busy || read.loading || !!read.error;
  const eligible = list?.owners.some(canReceive);
  const owners = new Map(list?.owners.map((o) => [o.id, o]));
  const search = query.trim().toLowerCase();
  const matches = list?.items.filter((s) =>
    [s.goal, s.cron, scheduleTime(s.cron), admin ? s.ownerName : ""].some((v) =>
      v?.toLowerCase().includes(search),
    ),
  );
  function toggle(item: Schedule) {
    void action.run(async () => {
      await factoryApi.post(`${scheduleRoot}/${item.id}`, {
        version: item.version,
        enabled: !item.enabled,
      });
      return item.enabled
        ? "定时任务已暂停，已创建的工单会继续执行。"
        : "定时任务已恢复。";
    });
  }
  return (
    <section className="live-section schedule-list">
      <div className="schedule-bar">
        <strong>
          {admin ? "全部用户" : "我的计划"}
          {list && " · " + list.items.length}
        </strong>
        <button
          className={quiet}
          onClick={read.retry}
          disabled={read.loading || action.busy}
        >
          刷新
        </button>
        <button
          className={small + " ui-primary"}
          onClick={() => setEditing("new")}
          disabled={locked || !eligible}
        >
          新建定时任务
        </button>
      </div>
      <AutonomousNote />
      <ReadNotice read={read} />
      {list && (
        <>
          {!eligible && (
            <p className="schedule-warning">
              {admin
                ? "暂无已绑定邮箱或飞书的有效个人令牌。"
                : "请先在中台控制台为当前令牌绑定邮箱或飞书，然后刷新。"}
            </p>
          )}
          {(list.items.length > 3 || query) && (
            <input
              type="search"
              className="schedule-search"
              aria-label="搜索定时任务"
              placeholder={
                admin
                  ? "搜索工单内容、执行时间或所属用户"
                  : "搜索工单内容或执行时间"
              }
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          )}
          {matches?.map((item) => {
            const owner = owners.get(item.ownerId);
            const missing = item.channels.filter((c) => !owner?.[c]);
            const time = scheduleTime(item.cron);
            return (
              <article key={item.id} className="schedule-row">
                <div className="schedule-bar">
                  <strong title={item.cron}>{time}</strong>
                  <span>
                    {item.channels.map((c) => channelNames[c]).join("、")}
                  </span>
                  <Badge
                    value={item.enabled ? "ready" : "paused"}
                    label={item.enabled ? "已启用" : "已暂停"}
                  />
                </div>
                <p className="schedule-goal">{item.goal}</p>
                {admin && (
                  <p>
                    所属用户 {item.ownerName} · {item.ownerId.slice(0, 8)}
                  </p>
                )}
                {item.enabled && <p>下次执行 {beijingTime(item.nextAt)}</p>}
                {item.lastAt && (
                  <p>
                    上次执行 {beijingTime(item.lastAt)} ·{" "}
                    {scheduleStatus(item.lastState, item)}
                  </p>
                )}
                {(item.failureMessage || item.error) && (
                  <p className="schedule-warning">
                    {item.failureMessage || item.error}
                  </p>
                )}
                {!!missing.length && (
                  <p className="schedule-warning">
                    {!owner
                      ? "所属令牌不可用"
                      : missing.map((c) => channelNames[c]).join("、") +
                        "未绑定，请重新绑定或编辑反馈方式。"}
                  </p>
                )}
                <div className="schedule-actions">
                  <button className={small} onClick={() => onRuns(item.id)}>
                    执行记录
                  </button>
                  <button
                    className={quiet}
                    disabled={locked}
                    onClick={() => setEditing(item)}
                  >
                    编辑
                  </button>
                  <button
                    className={quiet}
                    disabled={locked || (!item.enabled && !!missing.length)}
                    onClick={() => toggle(item)}
                  >
                    {item.enabled ? "暂停" : "恢复"}
                  </button>
                </div>
              </article>
            );
          })}
          {!list.items.length ? (
            <Empty>还没有定时任务</Empty>
          ) : !matches?.length ? (
            <Empty>没有匹配的定时任务</Empty>
          ) : null}
          {editing && (
            <ScheduleEditor
              item={editing === "new" ? undefined : editing}
              owners={list.owners}
              admin={admin}
              stale={locked}
              onClose={() => setEditing(null)}
              onSaved={() => {
                notify(
                  editing === "new"
                    ? "定时任务已创建并启用。"
                    : "已保存定时任务。",
                  "success",
                );
                setEditing(null);
                read.retry();
              }}
            />
          )}
        </>
      )}
    </section>
  );
}

function ScheduleEditor({
  item,
  owners,
  admin,
  stale,
  onSaved,
  onClose,
}: {
  item?: Schedule;
  owners: ScheduleOwner[];
  admin: boolean;
  stale: boolean;
  onSaved: () => void;
  onClose: () => void;
}) {
  const eligible = owners.filter(canReceive);
  const initial =
    item?.ownerId ?? (!admin || eligible.length === 1 ? eligible[0]?.id : "");
  const [ownerId, setOwnerId] = useState(initial);
  const owner = owners.find((o) => o.id === ownerId);
  const [chosen, setChosen] = useState<Channel[]>(() =>
    item ? item.channels.filter((c) => owner?.[c]) : defaultChannels(owner),
  );
  const [cron, setCron] = useState<string>(item?.cron ?? presets[0][1]);
  const [goal, setGoal] = useState(item?.goal ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const valid = validCron(cron);
  const disabled =
    saving ||
    stale ||
    !goal.trim() ||
    !valid ||
    !owner ||
    !chosen.length ||
    chosen.some((c) => !owner[c]);
  async function submit() {
    if (disabled) return;
    setSaving(true);
    setError("");
    try {
      await factoryApi.post(
        item ? `${scheduleRoot}/${item.id}` : scheduleRoot,
        {
          cron: cron.trim().replace(/\s+/g, " "),
          goal: goal.trim(),
          channels: chosen,
          ...(item ? { version: item.version } : admin ? { ownerId } : {}),
        },
      );
      onSaved();
    } catch (reason) {
      const message = errorText(reason);
      setError(
        /HTTP 409/.test(message)
          ? "该计划已在其他位置更改。请保留需要的内容，取消后刷新列表再编辑。"
          : message,
      );
      setSaving(false);
    }
  }
  return (
    <Modal
      title={item ? "编辑定时任务" : "新建定时任务"}
      closeDisabled={saving}
      onClose={onClose}
    >
      <form
        className="schedule-editor"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <AutonomousNote />
        {admin && (
          <label>
            所属个人令牌
            <select
              required
              value={ownerId}
              disabled={saving || !!item}
              onChange={(e) => {
                setOwnerId(e.target.value);
                setChosen(
                  defaultChannels(owners.find((o) => o.id === e.target.value)),
                );
              }}
            >
              {!owner && (
                <option value={ownerId}>
                  {item ? item.ownerName + "（不可用）" : "请选择所属用户"}
                </option>
              )}
              {owners.map((o) => (
                <option key={o.id} value={o.id} disabled={!canReceive(o)}>
                  {ownerLabel(o)}
                  {canReceive(o) ? "" : "（未绑定）"}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          执行时间（北京时间 · crontab）
          <input
            required
            maxLength={120}
            value={cron}
            disabled={saving}
            onChange={(e) => setCron(e.target.value)}
            aria-invalid={!valid}
            aria-describedby="schedule-time-hint"
            spellCheck={false}
          />
        </label>
        <div className="schedule-cron">
          <div className="schedule-presets">
            {presets.map(([label, value]) => (
              <button
                key={value}
                type="button"
                className={small}
                disabled={saving}
                aria-pressed={cron === value}
                onClick={() => setCron(value)}
              >
                {label}
              </button>
            ))}
          </div>
          <small
            id="schedule-time-hint"
            className={!valid ? "schedule-warning" : ""}
          >
            {valid
              ? "分 时 日 月 星期（0 或 7 为周日），支持范围、逗号和步长。"
              : "请按分、时、日、月、星期填写有效的五段式表达式。"}
          </small>
        </div>
        <label>
          工单内容
          <textarea
            required
            maxLength={20000}
            disabled={saving}
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
            rows={4}
            placeholder="例如，搜索过去 24 小时美国的重要新闻，整理为中文简报并附来源链接。"
          />
        </label>
        <fieldset className="schedule-channels">
          <legend>反馈方式（可多选）</legend>
          {channels.map((c) => (
            <label key={c}>
              <input
                type="checkbox"
                checked={chosen.includes(c)}
                disabled={saving || !owner?.[c]}
                onChange={(e) =>
                  setChosen(
                    e.target.checked
                      ? [...chosen, c]
                      : chosen.filter((v) => v !== c),
                  )
                }
              />
              {channelNames[c]}
              {owner && !owner[c] ? "（未绑定）" : ""}
            </label>
          ))}
          {owner && !chosen.length && (
            <small>请至少选择一种已绑定的反馈方式。</small>
          )}
        </fieldset>
        {stale && (
          <p role="alert" className="schedule-warning">
            中台连接暂不可用，恢复连接后再保存。
          </p>
        )}
        {error && (
          <p className="schedule-warning" role="alert">
            {error}
          </p>
        )}
        <footer>
          <button
            type="button"
            className="ui-action ui-quiet"
            disabled={saving}
            onClick={onClose}
          >
            取消
          </button>
          <button
            type="submit"
            className="ui-action ui-primary"
            disabled={disabled}
          >
            {saving ? "保存中…" : item ? "保存修改" : "创建并启用"}
          </button>
        </footer>
      </form>
    </Modal>
  );
}

function defaultChannels(owner?: ScheduleOwner): Channel[] {
  return owner?.email ? ["email"] : owner?.feishu ? ["feishu"] : [];
}

export function ScheduleRuns({
  id,
  cursors,
  onPage,
  onTask,
}: {
  id: string;
  cursors: string[];
  onPage: (values: string[]) => void;
  onTask: OpenTask;
}) {
  const before = cursors[cursors.length - 1];
  const cursor = before
    ? (`?before=${encodeURIComponent(before)}` as const)
    : "";
  const read = useFactoryRead<{ items: ScheduleRun[]; more: boolean }>(
    `${scheduleRoot}/${id}/runs${cursor}`,
    0,
  );
  const next = read.data?.more
    ? read.data.items[read.data.items.length - 1]?.dueAt
    : null;
  return (
    <section className="live-section schedule-list">
      <div className="schedule-bar">
        <strong>北京时间 · 第 {cursors.length + 1} 页</strong>
        <button className={quiet} disabled={read.loading} onClick={read.retry}>
          刷新
        </button>
      </div>
      <ReadNotice read={read} />
      {read.data && !read.data.items.length && <Empty>暂无执行记录</Empty>}
      {read.data?.items.map((run) => (
        <article key={run.dueAt} className="schedule-row">
          <div className="schedule-bar">
            <strong>{beijingTime(run.dueAt)}</strong>
            <Badge
              value={run.state ?? "failed"}
              label={scheduleStatus(run.state, run)}
            />
          </div>
          <p className="schedule-goal">{run.goal}</p>
          <p>实际执行 {beijingTime(run.startedAt)}</p>
          {(run.failureMessage || run.error) && (
            <p className="schedule-warning">
              {run.failureMessage || run.error}
            </p>
          )}
          <div className="schedule-actions">
            {run.channels.map((c) => (
              <span
                key={c}
                className={
                  ["failed", "unknown"].includes(run[c])
                    ? "schedule-warning"
                    : ""
                }
              >
                {channelNames[c]} · {deliveryNames[run[c]] ?? run[c]}
              </span>
            ))}
            {run.taskId && (
              <button
                className={small}
                onClick={() =>
                  onTask(
                    run.taskId!,
                    run.goal,
                    run.state === "accepted" ? "delivery" : "monitor",
                  )
                }
              >
                查看工单
              </button>
            )}
          </div>
        </article>
      ))}
      {(before || next) && (
        <div className="schedule-actions">
          {before && (
            <button
              className={small}
              onClick={() => onPage(cursors.slice(0, -1))}
            >
              上一页
            </button>
          )}
          {next && (
            <button
              className={small}
              onClick={() => onPage([...cursors, next])}
            >
              下一页
            </button>
          )}
        </div>
      )}
    </section>
  );
}
