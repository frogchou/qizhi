import { useState } from "react";
import { Modal } from "./FactoryControls";
import { factoryErrorMessage } from "./factory-client";
import { studioRequest, type StudioAgentDetail } from "./studio-client";

export function StudioDraftEditor({
  project,
  onClose,
  onSaved,
}: {
  project: StudioAgentDetail;
  onClose: () => void;
  onSaved: () => void;
}) {
  const config = project.draft.config ?? {};
  const [criteria, setCriteria] = useState<string[]>(() =>
    Array.isArray(config.criteria)
      ? config.criteria.filter((v): v is string => typeof v === "string")
      : [],
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  return (
    <Modal wide title="编辑装配草稿" onClose={onClose} closeDisabled={saving}>
      <form
        className="studio-draft-form"
        onSubmit={async (event) => {
          event.preventDefault();
          if (saving) return;
          const form = new FormData(event.currentTarget);
          const fields = Object.fromEntries(
            ["displayName", "description", "workflow", "capability"].map(
              (key) => [key, String(form.get(key) ?? "").trim()],
            ),
          );
          if (Object.values(fields).some((v) => !v))
            return setError("名称、职责、工作流程和能力标识不能为空。");
          const items = criteria.map((v) => v.trim());
          if (items.some((v) => !v) || new Set(items).size !== items.length)
            return setError("请填写每项验收要求，删除空白或重复项。");
          setSaving(true);
          setError("");
          try {
            const saved = await studioRequest<StudioAgentDetail>({
              operation: "editDraft",
              id: project.agentId,
              body: { revision: project.revision, ...fields, criteria: items },
            });
            if (
              saved.agentId !== project.agentId ||
              saved.revision !== project.revision + 1
            )
              throw Error("保存回执无效，请重新读取草稿。");
            onSaved();
          } catch (e) {
            setError(factoryErrorMessage(e));
            setSaving(false);
          }
        }}
      >
        <fieldset disabled={saving}>
          <div className="studio-edit-row">
            <label>
              名称
              <input
                name="displayName"
                className="ui-field"
                defaultValue={String(config.displayName ?? project.displayName)}
                required
                maxLength={160}
              />
            </label>
            <label>
              能力标识
              <input
                name="capability"
                className="ui-field"
                defaultValue={String(config.capability ?? "")}
                required
                maxLength={160}
                pattern="(?!platform\.)[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+"
                title="英文小写点分格式，例如 report.create，不能使用 platform 前缀"
                placeholder="report.create"
              />
            </label>
          </div>
          <label>
            职责
            <textarea
              className="ui-field"
              name="description"
              rows={2}
              defaultValue={String(config.description ?? "")}
              required
              maxLength={16000}
            />
          </label>
          <label>
            工作流程
            <textarea
              className="ui-field"
              name="workflow"
              rows={6}
              defaultValue={String(config.workflow ?? "")}
              required
              maxLength={40000}
            />
          </label>
          <div className="studio-edit-heading">
            <strong>验收要求</strong>
            <button
              type="button"
              className="ui-action"
              disabled={criteria.length >= 128}
              onClick={() => setCriteria([...criteria, ""])}
            >
              ＋ 添加要求
            </button>
          </div>
          {criteria.map((v, i) => (
            <div key={i} className="studio-edit-criterion">
              <span>{i + 1}</span>
              <textarea
                className="ui-field"
                rows={2}
                aria-label={"验收要求 " + (i + 1)}
                value={v}
                maxLength={1600}
                required
                onChange={(e) =>
                  setCriteria(
                    criteria.map((x, j) => (i === j ? e.target.value : x)),
                  )
                }
              />
              <button
                type="button"
                className="ui-action ui-quiet"
                aria-label={"删除要求 " + (i + 1)}
                onClick={() => setCriteria(criteria.filter((_, j) => j !== i))}
              >
                删除
              </button>
            </div>
          ))}
        </fieldset>
        {error && <p role="alert">{error}</p>}
        <footer>
          <small>保存后重新生成，已生成的版本保持不变。</small>
          <button
            type="button"
            className="ui-action"
            disabled={saving}
            onClick={onClose}
          >
            取消
          </button>
          <button
            type="submit"
            className="ui-action ui-primary"
            disabled={saving}
          >
            {saving ? "正在保存…" : "保存草稿"}
          </button>
        </footer>
      </form>
    </Modal>
  );
}
