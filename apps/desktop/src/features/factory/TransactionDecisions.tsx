import { useState } from "react";
import { Empty, Modal, useAction } from "./FactoryControls";
import { factoryApi } from "./factory-client";
import { when } from "./factory-model";
import { transactionRoot } from "./factory-routes";
import { versionOf, type Detail, type Memory } from "./transaction-data";

type Edit =
  | { operation: "create" }
  | { operation: "replace" | "revoke"; previous: Memory };

export function TransactionDecisions({
  item,
  disabled,
  retry,
}: {
  item: Detail;
  disabled: boolean;
  retry: () => void;
}) {
  const [edit, setEdit] = useState<Edit | null>(null);
  const writable = item.status === "active" && item.canManage;
  const decisions = item.decisions ?? [];
  return (
    <section>
      <p className="live-subtle">
        正式记忆记录项目约定和长期决策，后续工单会参考当前生效的内容。更新或废止后，旧记录保留在「记忆与成果」。
      </p>
      {writable && (
        <button
          className="ui-action ui-primary ui-small"
          disabled={disabled}
          onClick={() => setEdit({ operation: "create" })}
        >
          新增正式记忆
        </button>
      )}
      <div className="live-list">
        {decisions.map((row) => (
          <article className="live-card" key={row.id}>
            <small>
              {row.actor?.name ?? "负责人"} · {when(row.createdAt)}
              {row.taskId && " · 来源工单 " + row.taskId.slice(0, 8)}
            </small>
            <p className="tx-copy">{row.summary}</p>
            {writable && (
              <div className="fc-actions">
                <button
                  className="ui-action ui-quiet ui-small"
                  disabled={disabled}
                  onClick={() =>
                    setEdit({ operation: "replace", previous: row })
                  }
                >
                  更新
                </button>
                <button
                  className="ui-action ui-quiet ui-small"
                  disabled={disabled}
                  onClick={() =>
                    setEdit({ operation: "revoke", previous: row })
                  }
                >
                  废止
                </button>
              </div>
            )}
          </article>
        ))}
        {!decisions.length && <Empty>暂无生效的正式记忆</Empty>}
      </div>
      {writable && edit && (
        <DecisionEditor
          item={item}
          edit={edit}
          disabled={disabled}
          close={() => setEdit(null)}
          retry={retry}
        />
      )}
    </section>
  );
}

function DecisionEditor({
  item,
  edit,
  disabled,
  close,
  retry,
}: {
  item: Detail;
  edit: Edit;
  disabled: boolean;
  close: () => void;
  retry: () => void;
}) {
  const previous = edit.operation === "create" ? null : edit.previous;
  const [summary, setSummary] = useState(previous?.summary ?? "");
  const [taskId, setTaskId] = useState(previous?.taskId ?? "");
  const action = useAction(retry);
  const revoking = edit.operation === "revoke";
  const stale =
    previous && !item.decisions?.some((row) => row.id === previous.id);
  const blocked =
    disabled || action.busy || stale || (!revoking && !summary.trim());
  const endpoint = `${transactionRoot}/${item.id}/decisions` as const;
  return (
    <Modal
      title={
        revoking ? "废止正式记忆" : previous ? "更新正式记忆" : "新增正式记忆"
      }
      closeDisabled={action.busy}
      onClose={close}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (blocked) return;
          void action.run(async () => {
            try {
              if (edit.operation === "revoke") {
                await factoryApi.post(
                  `${endpoint}/${edit.previous.id}/revoke`,
                  versionOf(item),
                );
              } else {
                await factoryApi.post(endpoint, {
                  ...versionOf(item),
                  summary: summary.trim(),
                  ...(taskId ? { taskId } : {}),
                  ...(previous ? { replacesId: previous.id } : {}),
                });
              }
              close();
              return revoking ? "正式记忆已废止。" : "正式记忆已保存。";
            } catch (error) {
              retry();
              throw error;
            }
          });
        }}
      >
        {revoking ? (
          <>
            <p className="tx-copy">{previous?.summary}</p>
            <p>废止后后续工单不再使用此条记忆。</p>
          </>
        ) : (
          <>
            <label>
              记忆内容
              <textarea
                required
                autoFocus
                rows={5}
                maxLength={4000}
                value={summary}
                onChange={(e) => setSummary(e.target.value)}
                placeholder="例如，项目统一使用北京时间记录交付日期。"
              />
            </label>
            <label>
              来源工单（选填）
              <select
                value={taskId}
                onChange={(e) => setTaskId(e.target.value)}
              >
                <option value="">不关联工单</option>
                {previous?.taskId &&
                  !item.tasks.some((task) => task.id === previous.taskId) && (
                    <option value={previous.taskId}>
                      历史工单 {previous.taskId.slice(0, 8)}
                    </option>
                  )}
                {item.tasks.map((task) => (
                  <option value={task.id} key={task.id}>
                    {task.goal}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
        {stale && (
          <p role="alert">该记忆已更新或废止，请关闭窗口查看最新内容。</p>
        )}
        <footer>
          <button
            className="ui-action ui-quiet"
            type="button"
            disabled={action.busy}
            onClick={close}
          >
            取消
          </button>
          <button className="ui-action ui-primary" disabled={blocked}>
            {revoking ? "确认废止" : "保存记忆"}
          </button>
        </footer>
      </form>
    </Modal>
  );
}
