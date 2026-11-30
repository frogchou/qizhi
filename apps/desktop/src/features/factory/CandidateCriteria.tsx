import { useMemo, useState } from "react";
import {
  draftPath,
  type Candidate,
  type CandidateSource,
} from "./assembly-model";
import { ReadNotice } from "./FactoryControls";
import { useFactoryRead } from "./factory-feed";

type FixedCheck = { path: string; operator: string; valueJson: string };
type FixedCase = { name: string; required: boolean; expect: FixedCheck[] };

function fixedCases(source: CandidateSource | null): FixedCase[] | null {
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
  onEdit,
}: {
  draftId: string;
  candidate: Candidate;
  onEdit?: () => void;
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
      <summary>本次生成的验收依据</summary>
      <h4>生成时采用的业务条件</h4>
      {candidate.config.criteria.length ? (
        <ol>
          {candidate.config.criteria.map((line, index) => (
            <li key={index}>{line}</li>
          ))}
        </ol>
      ) : (
        <p className="live-subtle">这份生成记录未列出业务验收条件。</p>
      )}
      {onEdit && (
        <button
          type="button"
          className="ui-action ui-quiet ui-small"
          onClick={onEdit}
        >
          修改草稿验收条件
        </button>
      )}
      <h4>这个版本的固定用例</h4>
      <p className="live-subtle">
        固定用例随版本生成并封存。测试时，中台先运行这些用例，再按你提交的样例核验实际交付。本次适用的必需项通过后，可以认可测试结果并提交发布审核。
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
                        {item.required ? "必需" : "参考"}
                      </summary>
                      <ul>
                        {item.expect.map((check, i) => (
                          <li key={i}>
                            <code>{check.path}</code>{" "}
                            {operators[check.operator] ?? check.operator}{" "}
                            <code>{check.valueJson}</code>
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
