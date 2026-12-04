import { useState } from "react";
import {
  caseOriginLabel,
  draftPath,
  type CaseBaseline,
  type CaseSelection,
} from "./assembly-model";
import { useFactoryRead } from "./factory-feed";
import { ReadNotice } from "./FactoryControls";

export function CaseCheckboxes({
  baseline,
  selection,
  disabled,
  onChange,
}: {
  baseline: CaseBaseline;
  selection?: CaseSelection;
  disabled: boolean;
  onChange: (value: CaseSelection) => void;
}) {
  const required = baseline.cases.filter((c) => c.required);
  if (!required.length)
    return <p className="live-subtle">该基线没有必需的固定用例。</p>;
  const selected = new Set(
    selection?.candidateId === baseline.candidateId &&
      selection.packageDigest === baseline.packageDigest
      ? selection.keepNames
      : required.map((c) => c.name),
  );
  return (
    <fieldset disabled={disabled}>
      <legend>下版保留的必需用例 · v{baseline.version}</legend>
      <p className="live-subtle">
        勾选希望继承的用例。中台只保留仍匹配新版用户期望的用例。取消勾选只影响新包。
      </p>
      {required.map((c) => (
        <label className="assembly-field" key={c.name}>
          <span>
            <input
              type="checkbox"
              checked={selected.has(c.name)}
              onChange={(event) => {
                const next = new Set(selected);
                if (event.target.checked) next.add(c.name);
                else next.delete(c.name);
                onChange({
                  candidateId: baseline.candidateId,
                  packageDigest: baseline.packageDigest,
                  keepNames: required
                    .map((item) => item.name)
                    .filter((name) => next.has(name)),
                });
              }}
            />{" "}
            {c.name}
          </span>
          <small>{caseOriginLabel(c.origin)}</small>
        </label>
      ))}
    </fieldset>
  );
}

export function DraftCasePicker({
  draftId,
  disabled,
  selection,
  onChange,
}: {
  draftId: string;
  disabled: boolean;
  selection?: CaseSelection;
  onChange: (value: CaseSelection) => void;
}) {
  const [open, setOpen] = useState(false);
  const read = useFactoryRead<{ baseline: CaseBaseline | null }>(
    open ? `${draftPath(draftId)}/fixed-case-baseline` : null,
    0,
  );
  return (
    <details
      className="assembly-disclosure"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>
        管理下版继承用例
        {selection ? `（已选择 ${selection.keepNames.length} 项）` : ""}
      </summary>
      {open && (
        <>
          <ReadNotice read={read} />
          {read.data &&
            (read.data.baseline ? (
              <CaseCheckboxes
                baseline={read.data.baseline}
                selection={selection}
                disabled={disabled || read.loading || Boolean(read.error)}
                onChange={onChange}
              />
            ) : (
              <p className="live-subtle">当前草稿没有可继承的基线。</p>
            ))}
        </>
      )}
    </details>
  );
}
