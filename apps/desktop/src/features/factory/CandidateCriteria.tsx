import { useMemo, useState } from "react";
import {
  caseOriginLabel,
  type FixedCaseOrigin,
  draftPath,
  type Candidate,
  type CandidateSource,
} from "./assembly-model";
import { ReadNotice } from "./FactoryControls";
import { useFactoryRead } from "./factory-feed";

type FixedCheck = {
  path: string;
  operator: string;
  valueJson: string;
  basis?: { source: string; quote: string };
  advisory?: string;
};
type FixedCase = {
  name: string;
  required: boolean;
  origin?: FixedCaseOrigin;
  expect: FixedCheck[];
};

export function fixedCases(source: CandidateSource | null): FixedCase[] | null {
  const file = source?.files.find((item) => item.path === "tests/cases.json");
  if (!file) return null;
  try {
    const cases: unknown = JSON.parse(file.content);
    if (
      Array.isArray(cases) &&
      cases.every(
        (item) =>
          item &&
          typeof item.name === "string" &&
          typeof item.required === "boolean" &&
          Array.isArray(item.expect) &&
          item.expect.every(
            (check: Partial<FixedCheck> | null) =>
              check &&
              typeof check.path === "string" &&
              typeof check.operator === "string" &&
              typeof check.valueJson === "string",
          ),
      )
    )
      return cases;
  } catch {
    // Some older packages do not expose a readable test definition.
  }
  return null;
}

const operators: Record<string, string> = {
  equals: "等于",
  contains: "包含",
  artifact: "交付文件符合",
};

export function CandidateCriteria({
  draftId,
  candidate,
}: {
  draftId: string;
  candidate: Candidate;
}) {
  const [open, setOpen] = useState(false);
  const source = useFactoryRead<CandidateSource>(
    open
      ? `${draftPath(draftId)}/candidates/${encodeURIComponent(candidate.id)}/source`
      : null,
    0,
  );
  const cases = useMemo(() => fixedCases(source.data), [source.data]);
  return (
    <details
      className="assembly-disclosure studio-candidate-criteria"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>此版本的用户期望与固定用例</summary>
      <h4>装配时的用户期望</h4>
      {candidate.config.criteria.length ? (
        <ol>
          {candidate.config.criteria.map((line, index) => (
            <li key={index}>{line}</li>
          ))}
        </ol>
      ) : (
        <p className="live-subtle">
          {candidate.config.description || "这个版本未记录用户期望。"}
        </p>
      )}
      <h4>这个版本的固定用例</h4>
      <p className="live-subtle">
        封包时保存定义。每次试跑会用预设输入和模拟回复离线检查这些用例。
      </p>
      {open && (
        <>
          <ReadNotice read={source} />
          {source.data &&
            (cases?.length ? (
              <ul className="studio-fixed-cases">
                {cases.map((item, index) => (
                  <li key={index}>
                    <details>
                      <summary>
                        <strong>{item.name}</strong> ·{" "}
                        {item.required ? "必需" : "参考"} ·{" "}
                        {caseOriginLabel(item.origin)}
                      </summary>
                      <ul>
                        {item.expect.map((check, i) => (
                          <li key={i}>
                            <code>{check.path}</code>{" "}
                            {operators[check.operator] ?? check.operator}{" "}
                            <code>{check.valueJson}</code>
                            {check.basis && (
                              <small> · 必需依据「{check.basis.quote}」</small>
                            )}
                            {check.advisory && (
                              <small> · 参考检查 · {check.advisory}</small>
                            )}
                          </li>
                        ))}
                      </ul>
                    </details>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="live-subtle">
                这份生成记录没有可展示的固定用例。已有测试的逐项结果可在「测试记录」查看。
              </p>
            ))}
        </>
      )}
    </details>
  );
}
