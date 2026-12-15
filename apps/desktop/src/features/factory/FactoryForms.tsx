import { FeedbackNotice } from "../../components/FeedbackNotice";
import { useContext, useRef, useState } from "react";
import { FullyAutonomousSupport } from "./FactorySession";
import { TaskAuthorization, useTaskAuthorization } from "./TaskAuthorization";
import type { TaskScope } from "./assembly-model";
import { factoryApi } from "./factory-client";
import {
  FactoryAttachments,
  useFactoryAttachments,
} from "./FactoryAttachments";
import { Modal, useAction } from "./FactoryControls";
import type { OpenTask } from "./factory-model";
import { audience, versionOf, type TransactionLink } from "./transaction-data";
import { transactionRoot } from "./factory-routes";

const orderModes = [
  ["human_review", "人工验收", "需要补充信息时由你回答，最终交付由你确认。"],
  [
    "platform_auto",
    "平台自动验收",
    "中台自动核验，必要时仍会请你补充信息或验收。",
  ],
  [
    "fully_autonomous",
    "完全自主",
    "中台自主处理提问和验收。请提前提供必要资料和授权，无法继续时工单将结束并说明原因。",
  ],
] as const;
type OrderMode = (typeof orderModes)[number][0];

export function RequirementForm({
  seed,
  personal = false,
  transaction,
  onClose,
  onCreated,
  refresh,
  refreshTransaction,
  stale,
}: {
  seed?: TaskScope;
  personal?: boolean;
  transaction?: TransactionLink & { status?: string };
  refreshTransaction?: () => void;
  onClose: () => void;
  onCreated: OpenTask;
  refresh: () => void;
  stale: boolean;
}) {
  const attachments = useFactoryAttachments();
  const auth = useTaskAuthorization(seed, personal);
  const [reviewedVersion, setReviewedVersion] = useState(transaction?.version);
  const changed = reviewedVersion !== transaction?.version;
  const completed = transaction?.status === "completed";
  const lastSubmission = useRef<{ body: string; key: string } | null>(null);
  const supported = useContext(FullyAutonomousSupport);
  const [mode, setMode] = useState<OrderMode>("human_review");
  const autonomous = mode === "fully_autonomous";
  const unsupported = autonomous && !supported;
  const [goal, setGoal] = useState(""),
    action = useAction(refresh);
  return (
    <Modal
      title={transaction ? "在事务中提工单" : "新建需求"}
      closeDisabled={action.busy || attachments.busy}
      onClose={() => {
        if (!action.busy && !attachments.busy) onClose();
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (
            !goal.trim() ||
            !auth.ready ||
            unsupported ||
            stale ||
            changed ||
            completed ||
            attachments.busy ||
            attachments.failures.length
          )
            return;
          void action.run(async () => {
            const inputIds = await attachments.resolveIds();
            const body = {
              goal: auth.goal(goal.trim()),
              acceptanceMode: autonomous ? "platform_auto" : mode,
              ...(autonomous ? { executionMode: mode } : {}),
              sourceSystem: "qizhi_desktop",
              ...auth.body,
              ...(transaction ? versionOf(transaction) : {}),
              ...(inputIds.length ? { inputIds } : {}),
            };
            if (transaction) {
              const serialized = JSON.stringify([transaction.id, body]);
              if (lastSubmission.current?.body !== serialized)
                lastSubmission.current = {
                  body: serialized,
                  key: crypto.randomUUID(),
                };
            }
            const result = await factoryApi
              .post<{
                taskId: string;
                state: string;
              }>(
                transaction
                  ? `${transactionRoot}/${encodeURIComponent(transaction.id)}/tasks`
                  : "/v1/tasks",
                body,
                transaction && lastSubmission.current
                  ? { idempotencyKey: lastSubmission.current.key }
                  : undefined,
              )
              .catch((error) => {
                if (transaction) refreshTransaction?.();
                throw error;
              });
            if (!result.taskId)
              throw new Error(
                "中台已响应，但没有返回工单号，请刷新接待大厅核对提交记录",
              );
            onCreated(result.taskId, goal.trim());
            onClose();
          });
        }}
      >
        {transaction && (
          <div className="tx-hint">
            <strong>所属事务 · {transaction.name}</strong>
            <p>参与范围 · {audience(transaction)}</p>
            <p>
              需求全文、上传的附件和工单产出会自动共享给现在和以后加入的参与人。请勿填写或上传不宜公开给他们的信息。
            </p>
            {auth.external && (
              <p>授权的对外写入目的地或接收方也会出现在需求中。</p>
            )}
            {completed ? (
              <p role="alert">事务已结束，恢复后可继续提交。</p>
            ) : (
              changed && (
                <div role="alert">
                  事务参与范围或负责人已更改，请重新核对上方信息。
                  <button
                    type="button"
                    className="ui-action ui-small"
                    onClick={() => setReviewedVersion(transaction.version)}
                  >
                    已核对当前范围
                  </button>
                </div>
              )
            )}
          </div>
        )}
        <label>
          需求内容
          <textarea
            required
            autoFocus
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
            placeholder="说明需要完成的工作、交付形式和验收要求"
          />
        </label>
        <FactoryAttachments
          attachments={attachments}
          disabled={action.busy || stale}
        />
        <TaskAuthorization auth={auth} disabled={action.busy || stale} />
        <fieldset
          className="fc-order-modes"
          disabled={action.busy || attachments.busy}
        >
          <legend>执行模式</legend>
          {orderModes.map(([value, title, help]) => {
            const disabled = value === "fully_autonomous" && !supported;
            return (
              <label key={value}>
                <input
                  type="radio"
                  name="orderMode"
                  checked={mode === value}
                  value={value}
                  disabled={disabled}
                  onChange={() => setMode(value)}
                  aria-label={title}
                />
                <span>
                  <strong>{title}</strong>
                  <small>
                    {disabled
                      ? "当前中台尚未提供此模式，请升级中台后重连。"
                      : help}
                  </small>
                </span>
              </label>
            );
          })}
        </fieldset>
        <p className="live-subtle">提交来源 · 栖知桌面端</p>
        <FeedbackNotice
          tone="error"
          message={stale ? "连接已中断，请在恢复后提交。" : ""}
        />
        <footer>
          <button
            type="button"
            className="ui-action ui-quiet"
            disabled={action.busy || attachments.busy}
            onClick={onClose}
          >
            取消
          </button>
          <button
            className="ui-action ui-primary"
            disabled={
              !goal.trim() ||
              !auth.ready ||
              unsupported ||
              action.busy ||
              attachments.busy ||
              !!attachments.failures.length ||
              changed ||
              completed ||
              stale
            }
          >
            提交并跟随
          </button>
        </footer>
      </form>
    </Modal>
  );
}
