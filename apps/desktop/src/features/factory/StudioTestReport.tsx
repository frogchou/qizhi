import { caseOriginLabel, type AssemblyRun } from "./assembly-model";
import { stateName, type TaskDetail } from "./factory-model";

export function trialText(value: string, goal = "") {
  const credentials =
    /(密码|口令|password|passwd|api[_ -]?key|access[_ -]?token)\s*[:：=]\s*(?:"([^"]*)"|'([^']*)'|([^\s，。；,;]+))/giu;
  const known = Array.from(
    goal.matchAll(credentials),
    (m) => m[2] ?? m[3] ?? m[4],
  ).filter(Boolean);
  let safe = value
    .replace(
      /-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----/gu,
      "[密钥已隐藏]",
    )
    .replace(/\bBearer\s+[\w.+/=-]+/giu, "Bearer [已隐藏]")
    .replace(credentials, "$1 [已隐藏]");
  for (const secret of known) safe = safe.split(secret).join("[已隐藏]");
  return safe;
}
const verdict: Record<string, string> = {
  uncertain: "待人工核实",
  met: "满足",
  missing: "缺少交付",
  not_applicable: "不适用",
};
function stamp(value?: string) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleString("zh-CN", { hour12: false });
}

export function StudioTestReport({
  detail,
  run,
}: {
  detail: TaskDetail;
  run?: AssemblyRun;
}) {
  const safe = (v: string) => trialText(v, detail.task.goal);
  const activities = [...(detail.activities ?? [])].sort((a, b) =>
    a.occurredAt.localeCompare(b.occurredAt),
  );
  const review = detail.acceptanceRounds?.find((r) => r.id === run?.reviewId);
  return (
    <section className="studio-test-report" aria-label="测试过程">
      <h3>测试过程</h3>
      <section>
        <h4>固定检查</h4>
        <p>必需项影响测试判定。已封存版本仍可提交工厂审核。</p>
        {run?.assertions?.length ? (
          <ul>
            {run.assertions.map((item, i) => (
              <li key={i}>
                <strong>{item.passed ? "通过" : "未通过"}</strong> ·{" "}
                {safe(item.name)}
                {item.required ? "（测试必需）" : ""}
                <p>
                  {item.category === "platform"
                    ? "平台包规范"
                    : item.category === "expectation" ||
                        item.expectations?.length ||
                        item.origin
                      ? "版本业务用例"
                      : "历史用例 · 类型未记录"}
                  {item.category !== "platform" &&
                    " · " + safe(caseOriginLabel(item.origin))}
                </p>
                {item.expectations?.map((expectation, j) => (
                  <p key={j}>关联期望 · {safe(expectation)}</p>
                ))}
                {item.message && <p>{safe(item.message)}</p>}
                {!item.passed && item.diagnostic && (
                  <pre>{safe(item.diagnostic)}</pre>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p>等待固定用例结果。</p>
        )}
      </section>
      <section>
        <h4>节点试跑</h4>
        <ol className="studio-test-steps">
          {detail.workflow?.map((step) => (
            <li key={step.key}>
              <strong>{safe(step.label)}</strong> · {stateName(step.state)}
              {step.startedAt && <small> · {stamp(step.startedAt)}</small>}
              {typeof step.durationMs === "number" && step.durationMs >= 0 && (
                <small>
                  {" "}
                  · 用时{" "}
                  {(step.durationMs / 1000).toLocaleString("zh-CN", {
                    maximumFractionDigits: 1,
                  })}{" "}
                  秒
                </small>
              )}
              {step.details?.length ? (
                <p>{step.details.map(safe).join(" · ")}</p>
              ) : null}
            </li>
          ))}
        </ol>
        <details>
          <summary>执行记录（{activities.length}）</summary>
          {activities.length ? (
            <ol className="studio-event-log">
              {activities.map((a) => (
                <li key={a.id}>
                  <time>{stamp(a.occurredAt)}</time> {safe(a.message)} ·{" "}
                  {stateName(a.state)}
                </li>
              ))}
            </ol>
          ) : (
            <p>尚无执行事件。</p>
          )}
        </details>
      </section>
      <section>
        <h4>
          逐项验收{run?.reviewRound ? " · 第 " + run.reviewRound + " 轮" : ""}
        </h4>
        {run?.criteria?.length ? (
          <ol>
            {run.criteria.map((c) => {
              const finding = run.findings?.find((f) => f.id === c.id);
              const evidence =
                review?.assessment?.evidence?.filter((e) =>
                  finding?.evidenceIds?.includes(e.id),
                ) ?? [];
              return (
                <li key={c.id}>
                  <strong>{safe(c.requirement)}</strong> ·{" "}
                  {finding
                    ? (verdict[finding.status] ?? stateName(finding.status))
                    : "待核验"}
                  {finding?.reason && <p>{safe(finding.reason)}</p>}
                  {evidence.length > 0 && (
                    <details>
                      <summary>查看依据（{evidence.length}）</summary>
                      {evidence.map((e) => (
                        <p key={e.id}>{safe(e.text)}</p>
                      ))}
                    </details>
                  )}
                </li>
              );
            })}
          </ol>
        ) : (
          <p>尚无逐项验收记录。</p>
        )}
        {run?.deliveryGaps?.map((g) => (
          <p key={g.criterionId}>交付缺口 · {safe(g.summary)}</p>
        ))}
      </section>
    </section>
  );
}
