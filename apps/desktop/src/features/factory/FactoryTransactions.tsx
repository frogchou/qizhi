import { useState } from "react";
import { RequirementForm } from "./FactoryForms";
import {
  AudiencePicker,
  MemberSettings,
  emptyAudience,
} from "./TransactionMembers";
import { TransactionDecisions } from "./TransactionDecisions";
import { TransactionFiles } from "./TransactionFiles";
import "./transactions.css";
import {
  Empty,
  EntryButton,
  Badge,
  Filter,
  Modal,
  ReadNotice,
  useAction,
} from "./FactoryControls";
import { factoryApi } from "./factory-client";
import { useFactoryRead } from "./factory-feed";
import {
  taskStateName,
  when,
  type OpenTask,
  type TaskDetail,
} from "./factory-model";
import { WorkOrderNotes } from "./WorkOrderNotes";
import { transactionRoot } from "./factory-routes";
import { EarlierRecords, useTransactionPages } from "./TransactionPages";

import {
  scopes,
  versionOf,
  type TransactionLink,
  type Transaction,
  type TransactionDirectory,
  type TransactionTask,
  type Memory,
  type Detail,
} from "./transaction-data";
export type { TransactionLink } from "./transaction-data";
const statusLabel = (status: Transaction["status"]) =>
  status === "completed" ? "已结束" : "进行中";
const taskStatus = (task: TransactionTask) =>
  (task.executionMode === "fully_autonomous" ? "完全自主 · " : "") +
  taskStateName(task.state, 0, task.executionMode);
const memoryLabels: Record<string, string> = {
  decision: "正式记忆",
  decision_revoked: "正式记忆已废止",
  owner_changed: "负责人移交",
  audience_changed: "调整参与范围",
  delivery_shared: "成果共享",
  material_added: "已登记事务资料",
  initialized: "事务初始化",
  layout_changed: "目录调整",
  status_changed: "事务状态变更",
  task_accepted: "工单已验收",
  task_failed: "工单失败",
  task_cancelled: "工单已取消",
  task_planning_failed: "工单规划失败",
};

export function TransactionList({
  accountId,
  revision,
  stale,
  onSelect,
}: {
  revision: number;
  stale: boolean;
  accountId?: string;
  onSelect: (item: TransactionLink) => void;
}) {
  const [creating, setCreating] = useState(false);
  const list = useFactoryRead<Transaction[]>(transactionRoot, revision);
  const [filter, setFilter] = useState("all");
  const [query, setQuery] = useState("");
  const matches = list.data?.filter((item) => {
    if (filter === "owner" && item.canManage === false) return false;
    if (filter === "participant" && item.canManage !== false) return false;
    if (filter === "organization" && item.scope !== "organization")
      return false;
    if (filter === "completed" && item.status !== "completed") return false;
    return [item.name, item.description, item.owner?.name]
      .join(" ")
      .toLowerCase()
      .includes(query.trim().toLowerCase());
  });
  return (
    <section className="live-section tx-section">
      <div className="tx-tools">
        <input
          type="search"
          aria-label="搜索事务"
          placeholder="搜索名称、说明或负责人"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <button
          type="button"
          className="ui-action ui-primary ui-small"
          disabled={stale}
          onClick={() => setCreating(true)}
        >
          新建事务
        </button>
      </div>
      <Filter
        label="筛选事务"
        value={filter}
        options={[
          ["all", "全部事务"],
          ["owner", "我负责的"],
          ["participant", "我参与的"],
          ["organization", "组织全员"],
          ["completed", "已结束"],
        ]}
        onChange={setFilter}
      />
      <ReadNotice read={list} />
      {list.data && (
        <div className="live-list">
          {matches?.map((item) => (
            <EntryButton
              key={item.id}
              title={item.name}
              meta={[
                scopes[item.scope ?? "personal"],
                item.canManage
                  ? "我负责"
                  : item.owner?.name && "负责人 " + item.owner.name,
                statusLabel(item.status),
                when(item.updatedAt),
              ]
                .filter(Boolean)
                .join(" · ")}
              onClick={() => onSelect(item)}
            />
          ))}
          {!!list.data.length && !matches?.length && (
            <Empty>没有符合条件的事务</Empty>
          )}
          {!list.data.length && (
            <Empty>
              还没有事务。为一个持续推进的项目建立事务，即可归集各阶段的工单和成果。
            </Empty>
          )}
        </div>
      )}
      {creating && (
        <CreateTransaction
          accountId={accountId}
          stale={stale}
          onClose={() => setCreating(false)}
          onCreated={(item) => {
            setCreating(false);
            onSelect(item);
          }}
        />
      )}
    </section>
  );
}

function CreateTransaction({
  accountId,
  stale,
  onClose,
  onCreated,
}: {
  stale: boolean;
  onClose: () => void;
  accountId?: string;
  onCreated: (item: TransactionLink) => void;
}) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [manual, setManual] = useState(false);
  const [access, setAccess] = useState(emptyAudience);
  const action = useAction();
  const disabled = stale || action.busy;
  return (
    <Modal title="新建事务" onClose={onClose} closeDisabled={action.busy}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (disabled || !description.trim() || (manual && !name.trim()))
            return;
          void action.run(async () => {
            const item = await factoryApi.post<Detail>(transactionRoot, {
              description: description.trim(),
              ...(access.scope === "personal" ? {} : access),
              ...(name.trim() ? { name: name.trim() } : {}),
              ...(manual ? { directories: [] } : {}),
            });
            if (!item.id)
              throw new Error("中台未返回事务标识，请刷新事务列表。");
            onCreated(item);
          });
        }}
      >
        <label>
          主要工作内容
          <textarea
            autoFocus
            required
            maxLength={8000}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="这个项目将持续开展哪些工作？"
          />
        </label>
        <label>
          {manual ? "事务名称" : "事务名称（选填）"}
          <input
            required={manual}
            maxLength={120}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={manual ? "输入项目名称" : "留空由中台根据工作内容命名"}
          />
        </label>
        <AudiencePicker
          current={access}
          exclude={accountId}
          onChange={setAccess}
        />
        <label className="fc-check">
          <input
            type="checkbox"
            checked={manual}
            onChange={(e) => setManual(e.target.checked)}
          />
          按填写内容创建（跳过 AI 整理）
        </label>
        <footer>
          <button
            type="button"
            className="ui-action ui-quiet"
            disabled={action.busy}
            onClick={onClose}
          >
            取消
          </button>
          <button
            className="ui-action ui-primary"
            disabled={
              disabled || !description.trim() || (manual && !name.trim())
            }
          >
            {action.busy ? "正在初始化…" : "创建事务"}
          </button>
        </footer>
      </form>
    </Modal>
  );
}

function DirectoryForm({
  item,
  initial,
  stale,
  onClose,
  onSaved,
}: {
  item: Detail;
  initial: TransactionDirectory | null;
  stale: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [path, setPath] = useState(initial?.path ?? "");
  const [purpose, setPurpose] = useState(initial?.purpose ?? "");
  const action = useAction(onSaved);
  const disabled = stale || action.busy || !path.trim() || !purpose.trim();
  return (
    <Modal
      title={initial ? "编辑目录用途" : "添加资料目录"}
      onClose={onClose}
      closeDisabled={action.busy}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (disabled) return;
          void action.run(async () => {
            await factoryApi.patch(`${transactionRoot}/${item.id}`, {
              ...versionOf(item),
              directories: [{ path: path.trim(), purpose: purpose.trim() }],
            });
            onClose();
          });
        }}
      >
        <label>
          目录路径
          <input
            required
            readOnly={Boolean(initial)}
            value={path}
            onChange={(e) => setPath(e.target.value)}
            placeholder="例如 docs"
          />
        </label>
        <label>
          资料用途
          <textarea
            required
            maxLength={400}
            value={purpose}
            onChange={(e) => setPurpose(e.target.value)}
            placeholder="说明这个目录保存的资料"
          />
        </label>
        <footer>
          <button
            type="button"
            className="ui-action ui-quiet"
            disabled={action.busy}
            onClick={onClose}
          >
            取消
          </button>
          <button className="ui-action ui-primary" disabled={disabled}>
            保存目录
          </button>
        </footer>
      </form>
    </Modal>
  );
}

function MaterialForm({
  item,
  taskPages,
  directories,
  stale,
  onClose,
  onSaved,
}: {
  item: Detail;
  taskPages: ReturnType<typeof useTransactionPages<TransactionTask>>;
  directories: TransactionDirectory[];
  stale: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [taskId, setTaskId] = useState("");
  const [inputId, setInputId] = useState("");
  const [directory, setDirectory] = useState(directories[0]?.path ?? "");
  const legacy = item.version === undefined;
  type Attachment = NonNullable<TaskDetail["inputs"]>[number] & {
    canClassify?: boolean;
  };
  const read = useFactoryRead<{ inputs?: Attachment[] }>(
    !taskId
      ? null
      : legacy
        ? `/v1/tasks/${taskId}`
        : `${transactionRoot}/${item.id}/files/${taskId}`,
    item.version ?? 0,
  );
  const action = useAction(onSaved);
  const inputs = (read.data?.inputs ?? []).filter((input) =>
    !legacy
      ? input.canClassify === true
      : input.sourceType !== "agent_artifact" &&
        !input.provenance?.transactionId &&
        !input.sourceRef?.transactionId,
  );
  const disabled =
    action.busy ||
    stale ||
    !!read.error ||
    !inputs.some((input) => input.id === inputId) ||
    !directories.some((dir) => dir.path === directory);
  return (
    <Modal title="登记工单附件" onClose={onClose} closeDisabled={action.busy}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (disabled) return;
          void action.run(async () => {
            await factoryApi.post(`${transactionRoot}/${item.id}/materials`, {
              ...versionOf(item),
              taskId,
              inputId,
              directory,
            });
            onClose();
            return "附件已登记到事务目录。";
          });
        }}
      >
        {item.version !== undefined && (
          <p className="tx-hint">
            附件已自动共享，任一参与人都可以将原始附件归入目录。
          </p>
        )}
        <label>
          来源工单
          <select
            required
            value={taskId}
            onChange={(e) => {
              setTaskId(e.target.value);
              setInputId("");
            }}
          >
            <option value="">选择工单</option>
            {item.tasks.map((task) => (
              <option key={task.id} value={task.id}>
                {task.goal}
              </option>
            ))}
          </select>
        </label>
        <EarlierRecords page={taskPages} label="较早工单" />
        {taskId && <ReadNotice read={read} />}
        {taskId && !read.loading && !read.error && !inputs.length && (
          <Empty>这张工单没有可登记的原始附件。</Empty>
        )}
        <label>
          工单附件
          <select
            required
            disabled={!inputs.length}
            value={inputId}
            onChange={(e) => setInputId(e.target.value)}
          >
            <option value="">选择附件</option>
            {inputs.map((input) => (
              <option key={input.id} value={input.id}>
                {input.displayName}
              </option>
            ))}
          </select>
        </label>
        <label>
          目标资料目录
          <select
            required
            value={directory}
            onChange={(e) => setDirectory(e.target.value)}
          >
            {directories.map((dir) => (
              <option key={dir.path} value={dir.path}>
                {dir.path} · {dir.purpose}
              </option>
            ))}
          </select>
        </label>
        <footer>
          <button
            className="ui-action ui-quiet"
            type="button"
            disabled={action.busy}
            onClick={onClose}
          >
            取消
          </button>
          <button className="ui-action ui-primary" disabled={disabled}>
            登记资料
          </button>
        </footer>
      </form>
    </Modal>
  );
}

type DetailProps = {
  id: string;
  revision: number;
  stale: boolean;
  onTask: OpenTask;
  personal?: boolean;
  refresh?: () => void;
};

export function TransactionDetail(props: DetailProps) {
  const read = useFactoryRead<Detail>(
    `${transactionRoot}/${props.id}`,
    props.revision,
  );
  return (
    <section className="live-section tx-section">
      <ReadNotice read={read} />
      {read.data && (
        <TransactionWorkspace
          {...props}
          key={props.id}
          first={read.data}
          stale={props.stale || !!read.error}
          retry={read.retry}
        />
      )}
    </section>
  );
}

function TransactionWorkspace({
  id,
  revision,
  stale,
  onTask,
  personal,
  refresh,
  first,
  retry,
}: DetailProps & { first: Detail; retry: () => void }) {
  const [composing, setComposing] = useState(false);
  const [taskFilter, setTaskFilter] = useState("all");
  const [fileTask, setFileTask] = useState<string | null>(null);
  const [directory, setDirectory] = useState<
    TransactionDirectory | null | undefined
  >(undefined);
  const [tab, setTab] = useState<
    "tasks" | "memory" | "directories" | "decisions" | "members"
  >("tasks");
  const [addingMaterial, setAddingMaterial] = useState(false);
  const action = useAction(retry);
  const download = useAction();
  const pageKey = id + "/" + String(first.version ?? 0);
  const tasks = useTransactionPages<TransactionTask>(
    pageKey,
    first.nextTasks,
    (cursor, signal) =>
      factoryApi.get(`${transactionRoot}/${id}/pages/tasks/${cursor}`, signal),
  );
  const memories = useTransactionPages<Memory>(
    pageKey,
    first.nextMemory,
    (cursor, signal) =>
      factoryApi.get(`${transactionRoot}/${id}/pages/memory/${cursor}`, signal),
  );
  const item = {
    ...first,
    tasks: [...first.tasks, ...tasks.rows],
    memory: [...first.memory, ...memories.rows],
  };
  const selectedTask = item.tasks.find((task) => task.id === fileTask);
  const legacy = item.version === undefined;
  const mine = (task: TransactionTask) =>
    task.mine === true || (legacy && task.mine === undefined);
  const visibleTasks =
    taskFilter === "mine" ? item.tasks.filter(mine) : item.tasks;
  const tasksById =
    tab === "memory"
      ? new Map(item?.tasks.map((task) => [task.id, task]))
      : null;
  const disabled = stale || action.busy;
  const active = item?.status === "active";
  const customDirs =
    item?.directories.filter(
      (dir) => !["tasks", "results", "memory"].includes(dir.path.split("/")[0]),
    ) ?? [];
  return (
    <>
      <div className="tx-header">
        <div className="tx-heading">
          <h3>{item.name}</h3>
          <span className="tx-tag">{statusLabel(item.status)}</span>
        </div>
        <div className="tx-meta">
          {scopes[item.scope ?? "personal"]}
          {item.owner && " · 负责人 " + item.owner.name}
          {item.canManage
            ? "（我）"
            : item.canManage === false
              ? " · 我参与"
              : ""}
        </div>
        <p className="tx-copy">{item.description}</p>
      </div>
      {!!item.archivePending && (
        <p className="live-subtle" role="status">
          有 {item.archivePending} 条记忆待归档，中台将自动重试。
        </p>
      )}
      <div className="fc-actions tx-toolbar">
        {active && (
          <button
            type="button"
            className="ui-action ui-primary ui-small"
            disabled={disabled}
            onClick={() => setComposing(true)}
          >
            在事务中提工单
          </button>
        )}
        {(item.canManage ?? legacy) && (
          <button
            type="button"
            className="ui-action ui-quiet ui-small"
            disabled={disabled}
            onClick={() =>
              void action.run(async () => {
                await factoryApi.patch(`${transactionRoot}/${id}`, {
                  ...versionOf(item),
                  status: active ? "completed" : "active",
                });
              })
            }
          >
            {active ? "结束事务" : "恢复事务"}
          </button>
        )}
      </div>
      <nav className="live-tabs tx-tabs" aria-label="事务详情">
        {(
          [
            ["tasks", "工单"],
            ["memory", "记忆与成果"],
            ["directories", "资料目录"],
            ["decisions", "正式记忆"],
            ["members", "成员与设置"],
          ] as const
        ).map(([key, label]) => (
          <button
            hidden={legacy && (key === "decisions" || key === "members")}
            type="button"
            key={key}
            aria-pressed={tab === key}
            onClick={() => setTab(key)}
          >
            {label}
          </button>
        ))}
      </nav>
      {tab === "members" && (
        <MemberSettings
          key={pageKey}
          item={item}
          disabled={disabled}
          retry={retry}
        />
      )}
      {tab === "decisions" && (
        <TransactionDecisions
          key={pageKey}
          item={item}
          disabled={disabled}
          retry={retry}
        />
      )}
      {tab === "tasks" && (
        <>
          {!legacy && (
            <>
              <div className="tx-tools">
                <Filter
                  label="工单"
                  value={taskFilter}
                  onChange={setTaskFilter}
                  options={[
                    ["all", "全部工单"],
                    ["mine", "我的工单"],
                  ]}
                />
                <small>已加载 {item.tasks.length} 张</small>
              </div>
              <p className="live-subtle">
                所有参与人都能查看需求、附件和产出。需要人工补充信息或验收时，由发起人处理。
              </p>
            </>
          )}
          <div className="live-list">
            {visibleTasks.map((task) => (
              <article className="live-card" key={task.id}>
                <div className="tx-heading">
                  {mine(task) ? (
                    <button
                      type="button"
                      className="tx-open"
                      onClick={() => onTask(task.id, task.goal)}
                    >
                      {task.goal}
                    </button>
                  ) : (
                    <strong>{task.goal}</strong>
                  )}
                  <Badge value={task.state} label={taskStatus(task)} />
                </div>
                <small>
                  {task.requester?.name}
                  {task.requester && mine(task) ? "（我）" : ""}
                  {task.requester && " · "}
                  {when(task.createdAt)} · {task.id.slice(0, 8)}
                </small>
                {!legacy && (
                  <div className="fc-actions tx-toolbar">
                    <button
                      type="button"
                      className="ui-action ui-small"
                      onClick={() => setFileTask(task.id)}
                      disabled={disabled}
                    >
                      工单资料
                    </button>
                    {mine(task) && (
                      <button
                        type="button"
                        className="ui-action ui-quiet ui-small"
                        onClick={() => onTask(task.id, task.goal)}
                      >
                        查看详情
                      </button>
                    )}
                  </div>
                )}
              </article>
            ))}
            {!visibleTasks.length && (
              <Empty>
                {item.nextTasks ? "已加载的记录中没有匹配的工单" : "暂无工单"}
              </Empty>
            )}
            <EarlierRecords page={tasks} label="较早工单" />
          </div>
        </>
      )}
      {tab === "memory" && (
        <div className="live-list">
          {item.memory.map((entry) => {
            const task = entry.taskId
              ? tasksById?.get(entry.taskId)
              : undefined;
            const showExecution =
              !!entry.notes?.length && !entry.results.length;
            return (
              <article className="live-card" key={entry.id}>
                <strong>
                  {entry.kind === "decision" && entry.revokedAt
                    ? "已失效的正式记忆"
                    : (memoryLabels[entry.kind] ?? "事务记录")}
                </strong>
                {entry.actor && <small>{entry.actor.name}</small>}
                <time dateTime={entry.createdAt}>{when(entry.createdAt)}</time>
                <small>当时事务{statusLabel(entry.transactionStatus)}</small>
                <p className="tx-copy">{entry.summary}</p>
                <WorkOrderNotes notes={entry.notes} />
                {entry.results.map((result, index) => (
                  <div key={result.path}>
                    <button
                      type="button"
                      className="ui-action ui-quiet ui-small"
                      disabled={download.busy}
                      onClick={() =>
                        void download.run(async () => {
                          const name =
                            result.path.split("/").pop() || result.title;
                          await factoryApi.downloadTransactionResult(
                            item.id,
                            entry.id,
                            index,
                            name,
                          );
                        })
                      }
                    >
                      下载 {result.title}
                    </button>
                    <small>{result.path}</small>
                  </div>
                ))}
                {entry.taskId && (task ? mine(task) : legacy) && (
                  <button
                    type="button"
                    className="ui-action ui-quiet ui-small"
                    onClick={() =>
                      onTask(
                        entry.taskId!,
                        task?.goal || "关联工单",
                        showExecution ? "monitor" : "delivery",
                      )
                    }
                  >
                    {showExecution ? "查看工单执行记录" : "查看工单交付"}
                    {task ? " · " + taskStatus(task) : ""}
                  </button>
                )}
              </article>
            );
          })}
          {!item.memory.length && <Empty>暂无事务记忆</Empty>}
          <EarlierRecords page={memories} label="较早记忆" />
        </div>
      )}
      {tab === "directories" && (
        <>
          {!legacy && (
            <p className="live-subtle">
              任一参与人都可维护目录。全部工单资料自动共享，分类仅用于整理。
            </p>
          )}
          {active &&
            (customDirs.length && item.tasks.length ? (
              <button
                type="button"
                className="ui-action ui-quiet ui-small"
                disabled={disabled}
                onClick={() => setAddingMaterial(true)}
              >
                登记工单附件
              </button>
            ) : (
              <p className="live-subtle">
                {customDirs.length
                  ? "有工单后，可在这里整理上传的附件。"
                  : "先添加资料目录，即可把工单附件登记为事务资料。"}
              </p>
            ))}
          {active && (
            <button
              type="button"
              className="ui-action ui-quiet ui-small"
              disabled={disabled}
              onClick={() => setDirectory(null)}
            >
              添加资料目录
            </button>
          )}
          <div className="live-list">
            {item.directories.map((dir) => (
              <article className="live-card" key={dir.path}>
                <strong>{dir.path}</strong>
                <p>{dir.purpose}</p>
                {active &&
                  !["tasks", "results", "memory"].includes(
                    dir.path.split("/")[0],
                  ) && (
                    <button
                      className="ui-action ui-quiet ui-small"
                      type="button"
                      disabled={disabled}
                      onClick={() => setDirectory(dir)}
                    >
                      编辑用途
                    </button>
                  )}
              </article>
            ))}
          </div>
        </>
      )}
      {directory !== undefined && (
        <DirectoryForm
          item={item}
          initial={directory}
          stale={disabled || !active}
          onClose={() => setDirectory(undefined)}
          onSaved={retry}
        />
      )}
      {addingMaterial && (
        <MaterialForm
          item={item}
          taskPages={tasks}
          directories={customDirs}
          stale={disabled || !active}
          onClose={() => setAddingMaterial(false)}
          onSaved={retry}
        />
      )}
      {selectedTask && (
        <TransactionFiles
          item={item}
          task={selectedTask}
          revision={revision}
          disabled={disabled}
          dirs={customDirs}
          close={() => setFileTask(null)}
          onSaved={retry}
        />
      )}
      {composing && (
        <RequirementForm
          transaction={item}
          personal={personal}
          stale={disabled}
          onClose={() => setComposing(false)}
          onCreated={onTask}
          refresh={refresh ?? retry}
          refreshTransaction={retry}
        />
      )}
    </>
  );
}
