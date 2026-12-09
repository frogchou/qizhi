import { useState } from "react";
import { useAction } from "./FactoryControls";
import { factoryApi } from "./factory-client";
import { FactoryInteraction } from "./FactoryInteraction";
import { RevisionForm, type RevisionDecision } from "./FactoryRevisionForm";
import type {
  CampusPending,
  CampusStep,
  CampusTaskDetail,
} from "./mac-campus-trace";

export function MacCampusDecision({
  item,
  detail,
  steps,
  live,
  stale,
  onChange,
  onDelivery,
}: {
  item: CampusPending;
  detail: CampusTaskDetail;
  steps: CampusStep[];
  live: boolean;
  stale: boolean;
  onChange: () => void;
  onDelivery: (() => void) | undefined;
}) {
  const evidence = item.evidence.flatMap((id) => {
    const step = steps.find((entry) => entry.id === id);
    return step ? [step] : [];
  });
  const question = item.interaction;
  return (
    <article className="mac-campus-decision">
      {live && question ? (
        <FactoryInteraction
          taskId={detail.task.id}
          question={question}
          stale={stale}
          onChange={onChange}
        />
      ) : (
        <>
          <h3>{item.title}</h3>
          <p>{item.prompt}</p>
        </>
      )}
      {evidence.length ? (
        <details>
          <summary>查看决策依据</summary>
          {evidence.map((step) => (
            <div className="mac-campus-evidence" key={step.id}>
              <strong>{step.title}</strong>
              {step.lines.map((line, i) => (
                <p key={i}>{line}</p>
              ))}
              {step.id === "delivery" && onDelivery && (
                <button type="button" onClick={onDelivery}>
                  打开交付内容
                </button>
              )}
            </div>
          ))}
        </details>
      ) : (
        <p>中台未记录可关联的决策依据。</p>
      )}
      {!item.building && <p>未记录等待位置。</p>}
      {!live && <p>示例待办可回看。</p>}
      {live && item.reviewId && (
        <CampusReview
          detail={detail}
          reviewId={item.reviewId}
          stale={stale}
          onChange={onChange}
        />
      )}
    </article>
  );
}

function CampusReview({
  detail,
  reviewId,
  stale,
  onChange,
}: {
  detail: CampusTaskDetail;
  reviewId: string;
  stale: boolean;
  onChange: () => void;
}) {
  const [submitted, setSubmitted] = useState(false);
  const [editing, setEditing] = useState<RevisionDecision | null>(null);
  const action = useAction(onChange);
  const round = detail.acceptanceRounds.find((item) => item.id === reviewId);
  const canSupplement = Boolean(
    round?.assessment?.error ||
    round?.assessment?.reportedGaps?.length ||
    round?.assessment?.items?.some(
      (item) => item.status !== "met" && item.status !== "not_applicable",
    ),
  );
  function submit(decision: "accept" | "supplement") {
    void action.run(async () => {
      await factoryApi.post(
        `/v1/tasks/${encodeURIComponent(detail.task.id)}/review`,
        { decision, reviewId },
      );
      setSubmitted(true);
      return decision === "accept" ? "已确认验收" : "已提交补查";
    });
  }
  const disabled = stale || action.busy || submitted;
  return (
    <div className="mac-campus-review-actions">
      <button
        type="button"
        disabled={disabled}
        onClick={() => submit("accept")}
      >
        确认验收
      </button>
      {canSupplement && (
        <button
          type="button"
          disabled={disabled}
          onClick={() => submit("supplement")}
        >
          继续补查
        </button>
      )}
      <button
        type="button"
        disabled={disabled}
        onClick={() => setEditing("revise")}
      >
        退回重制
      </button>
      <button
        type="button"
        disabled={disabled}
        onClick={() => setEditing("amend")}
      >
        补充需求
      </button>
      {action.error && <p>提交未完成，请重新读取任务并核对当前轮次。</p>}
      {editing && (
        <RevisionForm
          taskId={detail.task.id}
          reviewId={reviewId}
          decision={editing}
          stale={disabled && !action.busy}
          onClose={() => setEditing(null)}
          onSubmitted={() => {
            setEditing(null);
            setSubmitted(true);
            onChange();
          }}
        />
      )}
    </div>
  );
}
