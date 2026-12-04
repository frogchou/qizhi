import { useId, useRef, useState } from "react";
import { useFeedback } from "../../components/FeedbackNotice";
import { factoryApi } from "./factory-client";
import { stateName, when } from "./factory-model";
import type { useAction } from "./FactoryControls";
import {
  TrialOptimization,
  type OptimizationActions,
} from "./TrialOptimization";
import {
  draftPath,
  trialBlock,
  useRequestId,
  workspaceBuild,
  type AssemblyDraft,
  type AssemblyRun,
  type Candidate,
  type TrialBlock,
} from "./assembly-model";

export function SampleReview({
  run,
  useRuntimeNative,
  requiresImage,
}: {
  run: AssemblyRun;
  useRuntimeNative?: boolean;
  requiresImage?: boolean;
}) {
  const gaps = run.deliveryGaps ?? [];
  const missingCount =
    run.businessReview?.status === "missing"
      ? run.businessReview.criteriaIds.length
      : 0;
  const gapSummary = gaps.length ? (
    <div>
      <h4>本次未交付</h4>
      <ul>
        {gaps.map((gap) => (
          <li key={gap.criterionId}>{gap.summary}</li>
        ))}
      </ul>
    </div>
  ) : missingCount ? (
    <p>本次有 {missingCount} 项必需交付缺失，可在工单的质检验收中查看记录。</p>
  ) : null;
  if (run.acceptanceModel === "package_expectations") {
    return (
      <>
        {gapSummary}
        {useRuntimeNative && run.hasRequiredNativeSession !== undefined && (
          <p>
            {run.hasRequiredNativeSession
              ? "已核对本次测试的 Codex 运行记录"
              : "尚无本次测试的 Codex 运行记录"}
          </p>
        )}
        {run.state === "awaiting_review" && !missingCount && !gaps.length && (
          <p>查看样例交付后，可在这里认可测试结果或提交优化意见。</p>
        )}
      </>
    );
  }
  return (
    <>
      <h4>样例工单验收</h4>
      {gapSummary}
      {run.acceptanceStage &&
        run.externalWrite &&
        run.externalWrite !== "unverified" && (
          <p>
            历史样例 · {run.acceptanceStage === "submit" ? "提交测试" : "预览"}{" "}
            ·{" "}
            {run.externalWrite === "real"
              ? "已取得实际提交回执"
              : "已取得模拟回执"}
          </p>
        )}
      {useRuntimeNative && run.hasRequiredNativeSession !== undefined && (
        <p>
          {run.hasRequiredNativeSession
            ? "已核对本次测试的 Codex 运行记录"
            : "尚无本次测试的 Codex 运行记录"}
        </p>
      )}
      {requiresImage && (
        <p>
          原生图片核验 ·{" "}
          {run.hasRequiredNativeImage === true
            ? "已核对本次生图回执与归档 PNG"
            : run.hasRequiredNativeImage === false
              ? "尚无与本次生图回执匹配的归档 PNG"
              : "中台尚未报告结果"}
        </p>
      )}
      {run.reviewDecision === "accept" && run.state === "accepted" && (
        <p>
          工单第 {run.reviewRound} 轮已由人工验收通过
          {run.reviewDecidedAt ? " · " + when(run.reviewDecidedAt) : ""}
        </p>
      )}
      {run.criteria?.length ? (
        <ul className="assembly-assertions">
          {run.criteria.map((c, index) => {
            const finding = run.findings?.find((f) => f.id === c.id);
            return (
              <li key={c.id}>
                <strong>验收项 {index + 1}</strong>
                <span>
                  {c.source === "candidate" && "历史版本要求 · "}
                  {c.priority === "required" ? "必需" : "参考"} · 自动核验
                  {finding ? " · " + stateName(finding.status) : "尚无结果"}
                </span>
                {finding?.status === "not_applicable" && (
                  <small>要验证这项条件，请另测一个能触发它的样例。</small>
                )}
                {Boolean(finding?.evidenceIds?.length) && (
                  <small>依据 {finding!.evidenceIds!.join("、")}</small>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="live-subtle">工单尚未给出逐项验收结果。</p>
      )}
    </>
  );
}

type Remedy = NonNullable<TrialBlock["action"]>;
const remedyLabel: Record<Remedy, string> = {
  review: "去工单人工复核",
  edit: "返回智能体组装",
  sample: "填写新测试样例",
  plan: "查看工单进度",
  manage: "查看发布版本",
  currentBuild: "切换到当前草稿的生成记录",
};

function releaseBlock(
  draft: AssemblyDraft,
  candidate: Candidate,
  run: AssemblyRun,
  dirty: boolean,
  testBlock: TrialBlock | null,
  submitted: boolean,
): TrialBlock | null {
  const released = draft.candidates.find(
    (c) =>
      c.agentId === candidate.agentId &&
      c.version === candidate.version &&
      c.releaseStatus,
  );
  if (submitted || released) {
    const other =
      released &&
      (released.id !== candidate.id ||
        (released.publishedRunId && released.publishedRunId !== run.id));
    return {
      message: other
        ? "这个版本号已使用另一份测试结果提交发布。请查看已登记的版本，或从它发起升级。"
        : "这个版本已提交发布，可在版本管理中查看审核进度。",
      action: "manage",
    };
  }
  if (dirty)
    return {
      message:
        "当前草稿有未保存的修改。请返回组装，保存后按最新内容生成并测试。",
      action: "edit",
    };
  if (draft.revision !== candidate.revision) {
    const hasCurrent = workspaceBuild(draft, draft.revision);
    return hasCurrent
      ? {
          message:
            "这份测试属于之前的草稿。请切换到当前草稿对应的生成记录，选用它的测试结果。",
          action: "currentBuild",
        }
      : {
          message:
            "草稿在这次生成后已有修改。请返回组装，用当前草稿重新生成并测试。",
          action: "edit",
        };
  }
  if (testBlock) return testBlock;
  if (!run.accepted || run.state !== "accepted")
    return { message: "请先认可这份测试结果，再提交发布审核。" };
  return null;
}

export function TrialAcceptance({
  draft,
  candidate,
  run,
  dirty,
  unavailableReason,
  waiting,
  action,
  onRefresh,
  onKeepSelection,
  onRemedy,
  feedback,
  onFeedback,
  optimization,
}: {
  draft: AssemblyDraft;
  candidate: Candidate;
  run: AssemblyRun;
  dirty: boolean;
  unavailableReason?: string;
  waiting: boolean;
  action: ReturnType<typeof useAction>;
  onRefresh: () => void;
  onKeepSelection: () => void;
  onRemedy: (remedy: Remedy) => void;
  feedback: string;
  onFeedback: (text: string) => void;
  optimization: OptimizationActions;
}) {
  const opinion = useRef<HTMLTextAreaElement>(null);
  const [recognition, setRecognition] = useState<{ feedback: string } | null>(
    null,
  );
  const [submitted, setSubmitted] = useState(false);
  const notify = useFeedback(),
    request = useRequestId(),
    infoId = useId();
  const current =
    recognition && !run.accepted
      ? {
          ...run,
          state: "accepted",
          accepted: true,
          ...(run.acceptanceModel === "package_expectations" && {
            businessReview: { status: "human_confirmed", criteriaIds: [] },
          }),
          feedback: recognition.feedback,
        }
      : run;
  const locked: TrialBlock | null = unavailableReason
    ? { message: unavailableReason }
    : null;
  const acceptBlock = locked ?? trialBlock(current, candidate);
  const publishBlock =
    locked ??
    releaseBlock(draft, candidate, current, dirty, acceptBlock, submitted);
  const notices = [
    ...new Set([acceptBlock?.message, publishBlock?.message].filter(Boolean)),
  ];
  const remedies = new Set<Remedy>();
  for (const block of [acceptBlock, publishBlock])
    if (block?.action) remedies.add(block.action);
  const path = draftPath(draft.id);
  async function accept() {
    try {
      const receipt = await factoryApi.post<{
        accepted: boolean;
        state: string;
        feedback?: string;
      }>(`${path}/runs/${encodeURIComponent(run.id)}/accept`, {
        candidateId: candidate.id,
        packageDigest: candidate.packageDigest,
        ...(run.reviewId !== undefined ? { reviewId: run.reviewId } : {}),
        feedback: feedback.trim() || undefined,
      });
      if (!receipt?.accepted || receipt.state !== "accepted")
        throw Error("尚未收到本次认可的回执，请刷新测试记录。");
      setRecognition({ feedback: receipt.feedback ?? feedback.trim() });
      onFeedback("");
      return "已认可本次测试结果。";
    } catch (error) {
      onRefresh();
      throw error;
    }
  }
  async function publish() {
    const payload = { candidateId: candidate.id, runId: run.id };
    try {
      const receipt = await factoryApi.post<{
        agentId: string;
        version: string;
        candidateId?: string;
        packageDigest?: string;
        state?: string;
        status?: string;
      }>(`${path}/publish`, {
        ...payload,
        requestId: request.forPayload(payload),
      });
      if (
        receipt?.agentId !== candidate.agentId ||
        receipt.version !== candidate.version ||
        (receipt.candidateId !== undefined &&
          receipt.candidateId !== candidate.id) ||
        (receipt.packageDigest !== undefined &&
          receipt.packageDigest !== candidate.packageDigest) ||
        !(receipt.state || receipt.status)
      )
        throw Error("尚未确认这个版本的发布登记，请刷新记录并核对版本状态。");
      setSubmitted(true);
      request.confirmed();
      return `已提交 ${candidate.agentId} v${candidate.version}，等待管理员审核。`;
    } catch (error) {
      onRefresh();
      throw error;
    }
  }
  return (
    <>
      {current.accepted && <strong>用户已认可</strong>}
      {current.feedback && <p>验收意见 · {current.feedback}</p>}
      <label className="assembly-field">
        {current.accepted ? "优化意见" : "验收意见（可选）"}
        <textarea
          ref={opinion}
          readOnly={waiting || optimization.submitting}
          maxLength={4000}
          value={feedback}
          onChange={(e) => {
            onKeepSelection();
            onFeedback(e.target.value);
          }}
        />
      </label>
      <TrialOptimization
        actions={optimization}
        draft={draft}
        candidate={candidate}
        run={run}
        dirty={dirty}
        waiting={waiting}
        feedback={feedback}
        onNeedFeedback={() => opinion.current?.focus()}
        onRestoreFeedback={onFeedback}
        onKeepSelection={onKeepSelection}
        onEditDraft={() => onRemedy("edit")}
      />
      <div id={infoId}>
        {notices.map((message) => (
          <p key={message} className="live-subtle">
            {message}
          </p>
        ))}
      </div>
      <div className="fc-actions">
        {!current.accepted && (
          <button
            type="button"
            className={acceptBlock ? "ui-action" : "ui-action ui-primary"}
            disabled={waiting || optimization.submitting}
            aria-describedby={infoId}
            onClick={() => {
              onKeepSelection();
              if (acceptBlock) notify(acceptBlock.message, "info");
              else void action.run(accept);
            }}
          >
            认可测试结果
          </button>
        )}
        <button
          type="button"
          className={publishBlock ? "ui-action" : "ui-action ui-primary"}
          disabled={waiting || optimization.submitting}
          aria-describedby={infoId}
          onClick={() => {
            onKeepSelection();
            if (publishBlock) notify(publishBlock.message, "info");
            else void action.run(publish);
          }}
        >
          提交发布审核
        </button>
        {[...remedies].map((remedy) => (
          <button
            type="button"
            key={remedy}
            className="ui-action ui-small"
            onClick={() => {
              onKeepSelection();
              onRemedy(remedy);
            }}
          >
            {remedyLabel[remedy]}
          </button>
        ))}
      </div>
    </>
  );
}
