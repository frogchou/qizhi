import { useState } from "react";
import {
  Empty,
  EntryButton,
  Facts,
  Modal,
  ReadNotice,
  useAction,
} from "./FactoryControls";
import { factoryApi } from "./factory-client";
import { useFactoryRead } from "./factory-feed";
import {
  stateName,
  when,
  type OpenTask,
  type TaskDetail,
  type WorkOrderNote,
} from "./factory-model";
import { WorkOrderNotes } from "./WorkOrderNotes";
import { transactionRoot } from "./factory-routes";
import { EarlierRecords, useTransactionPages } from "./TransactionPages";

export type TransactionLink = { id: string; name: string };
type Transaction = TransactionLink & {
  description: string;
  status: "active" | "completed";
  createdAt: string;
  updatedAt: string;
};
type TransactionDirectory = { path: string; purpose: string };
type TransactionTask = {
  id: string;
  goal: string;
  state: string;
  createdAt: string;
};
type Memory = {
  notes?: WorkOrderNote[];
  transactionStatus: Transaction["status"];
  id: string;
  kind: string;
  summary: string;
  taskId: string | null;
  createdAt: string;
  results: { path: string; title: string; artifactId?: string }[];
};
type Detail = Transaction & {
  archivePending?: number;
  nextTasks?: string | null;
  nextMemory?: string | null;
  directories: TransactionDirectory[];
  tasks: TransactionTask[];
  memory: Memory[];
};
const statusLabel = (status: Transaction["status"]) =>
  status === "completed" ? "已结束" : "进行中";
const memoryLabels: Record<string, string> = {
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
  revision,
  stale,
  onSelect,
}: {
  revision: number;
  stale: boolean;
  onSelect: (item: TransactionLink) => void;
}) {
  const [creating, setCreating] = useState(false);
  const list = useFactoryRead<Transaction[]>(transactionRoot, revision);
  return (
    <section className="live-section">
      <button
        type="button"
        className="ui-action ui-primary ui-small"
        disabled={stale}
        onClick={() => setCreating(true)}
      >
        新建事务
      </button>
      <ReadNotice read={list} />
      {list.data && (
        <div className="live-list">
          {list.data.map((item) => (
            <EntryButton
              key={item.id}
              title={item.name}
              meta={statusLabel(item.status) + " · " + when(item.updatedAt)}
              onClick={() => onSelect(item)}
            />
          ))}
          {!list.data.length && (
            <Empty>
              还没有事务。为一个持续推进的项目建立事务，即可归集各阶段的工单和成果。
            </Empty>
          )}
        </div>
      )}
      {creating && (
        <CreateTransaction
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
  stale,
  onClose,
  onCreated,
}: {
  stale: boolean;
  onClose: () => void;
  onCreated: (item: TransactionLink) => void;
}) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [manual, setManual] = useState(false);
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
  id,
  initial,
  stale,
  onClose,
  onSaved,
}: {
  id: string;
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
            await factoryApi.patch(`${transactionRoot}/${id}`, {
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
  const read = useFactoryRead<TaskDetail>(
    taskId ? `/v1/tasks/${taskId}` : null,
    0,
  );
  const action = useAction(onSaved);
  const inputs = (read.data?.inputs ?? []).filter(
    (input) =>
      input.sourceType !== "agent_artifact" &&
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
              taskId,
              inputId,
              directory,
            });
            onClose();
            return "附件已登记到事务目录。";
          });
        }}
      >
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

export function TransactionDetail({
  id,
  revision,
  stale,
  onTask,
  onNewTask,
}: {
  id: string;
  revision: number;
  stale: boolean;
  onTask: OpenTask;
  onNewTask: (item: TransactionLink) => void;
}) {
  const read = useFactoryRead<Detail>(`${transactionRoot}/${id}`, revision);
  const [directory, setDirectory] = useState<
    TransactionDirectory | null | undefined
  >(undefined);
  const [tab, setTab] = useState<"tasks" | "memory" | "directories">("tasks");
  const [addingMaterial, setAddingMaterial] = useState(false);
  const action = useAction(read.retry);
  const download = useAction();
  const first = read.data;
  const tasks = useTransactionPages<TransactionTask>(
    id,
    first?.nextTasks,
    (cursor, signal) =>
      factoryApi.get(`${transactionRoot}/${id}/pages/tasks/${cursor}`, signal),
  );
  const memories = useTransactionPages<Memory>(
    id,
    first?.nextMemory,
    (cursor, signal) =>
      factoryApi.get(`${transactionRoot}/${id}/pages/memory/${cursor}`, signal),
  );
  const item = first
    ? {
        ...first,
        tasks: [...first.tasks, ...tasks.rows],
        memory: [...first.memory, ...memories.rows],
      }
    : null;
  const tasksById =
    tab === "memory"
      ? new Map(item?.tasks.map((task) => [task.id, task]))
      : null;
  const disabled = stale || Boolean(read.error) || action.busy;
  const active = item?.status === "active";
  const customDirs =
    item?.directories.filter(
      (dir) => !["tasks", "results", "memory"].includes(dir.path.split("/")[0]),
    ) ?? [];
  return (
    <section className="live-section">
      <ReadNotice read={read} />
      {item && (
        <>
          <h3>{item.name}</h3>
          <p>{item.description}</p>
          {!!item.archivePending && (
            <p className="live-subtle" role="status">
              有 {item.archivePending} 条记忆待归档，中台将自动重试。
            </p>
          )}
          <Facts
            rows={[
              ["事务标识", item.id],
              ["状态", statusLabel(item.status)],
              ["创建时间", when(item.createdAt)],
            ]}
          />
          <div className="fc-actions">
            {active && (
              <button
                type="button"
                className="ui-action ui-primary ui-small"
                disabled={disabled}
                onClick={() => onNewTask(item)}
              >
                在事务中提工单
              </button>
            )}
            <button
              type="button"
              className="ui-action ui-quiet ui-small"
              disabled={disabled}
              onClick={() =>
                void action.run(async () => {
                  await factoryApi.patch(`${transactionRoot}/${id}`, {
                    status: active ? "completed" : "active",
                  });
                })
              }
            >
              {active ? "结束事务" : "恢复事务"}
            </button>
          </div>
          <nav className="live-tabs" aria-label="事务详情">
            {(
              [
                ["tasks", "工单"],
                ["memory", "记忆与成果"],
                ["directories", "资料目录"],
              ] as const
            ).map(([key, label]) => (
              <button
                type="button"
                key={key}
                aria-pressed={tab === key}
                onClick={() => setTab(key)}
              >
                {label}
              </button>
            ))}
          </nav>
          {tab === "tasks" && (
            <div className="live-list">
              {item.tasks.map((task) => (
                <EntryButton
                  key={task.id}
                  title={task.goal}
                  meta={when(task.createdAt)}
                  badge={task.state}
                  onClick={() => onTask(task.id, task.goal)}
                />
              ))}
              {!item.tasks.length && <Empty>暂无工单</Empty>}
              <EarlierRecords page={tasks} label="较早工单" />
            </div>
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
                    <strong>{memoryLabels[entry.kind] ?? "事务记录"}</strong>
                    <time dateTime={entry.createdAt}>
                      {when(entry.createdAt)}
                    </time>
                    <small>
                      当时事务{statusLabel(entry.transactionStatus)}
                    </small>
                    <p>{entry.summary}</p>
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
                    {entry.taskId && (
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
                        {task ? " · " + stateName(task.state) : ""}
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
                      ? "有工单后，可在这里登记该工单的附件。"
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
              id={id}
              initial={directory}
              stale={disabled || !active}
              onClose={() => setDirectory(undefined)}
              onSaved={read.retry}
            />
          )}
          {addingMaterial && (
            <MaterialForm
              item={item}
              taskPages={tasks}
              directories={customDirs}
              stale={disabled || !active}
              onClose={() => setAddingMaterial(false)}
              onSaved={read.retry}
            />
          )}
        </>
      )}
    </section>
  );
}
