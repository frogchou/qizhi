import type { ResponseField, TaskInteraction } from "./factory-model";
type Schema = NonNullable<TaskInteraction["responseSchema"]>;

function scalar(type: string, value: string): string | boolean | number {
  if (type === "boolean") {
    if (value === "true" || value === "是") return true;
    if (value === "false" || value === "否") return false;
    throw Error("布尔值请填写「是」或「否」。");
  }
  if (type === "number") {
    const n = Number(value);
    if (!Number.isFinite(n)) throw Error("请输入有效数字。");
    return n;
  }
  return value;
}
function fieldValue(field: ResponseField, value: string) {
  if (field.enum) return JSON.parse(value) as unknown;
  if (field.type !== "array") return scalar(field.type, value);
  const lines =
    value === "[]"
      ? []
      : value
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter(Boolean);
  if (
    lines.length < (field.minItems ?? 0) ||
    lines.length > (field.maxItems ?? Infinity)
  )
    throw Error("答复的条目数量超出工单要求。");
  return lines.map((line) => scalar(field.items?.type ?? "string", line));
}
const names: Record<string, string> = {
  answer: "答复",
  decision: "决定",
  note: "补充说明",
  message: "说明",
};
const values: Record<string, string> = {
  confirm: "确认",
  reject: "拒绝",
  true: "是",
  false: "否",
};
export function interactionResponse(
  schema: Schema,
  entries: Record<string, string>,
) {
  return Object.fromEntries(
    Object.entries(schema.properties)
      .filter(([key]) => entries[key]?.trim())
      .map(([key, field]) => [key, fieldValue(field, entries[key])]),
  );
}

export function InteractionFields({
  schema,
  entries,
  busy,
  onChange,
}: {
  schema: Schema;
  entries: Record<string, string>;
  busy: boolean;
  onChange: (key: string, value: string) => void;
}) {
  return (
    <>
      {" "}
      {Object.entries(schema.properties).map(([key, field]) => {
        const label = names[key] ?? key,
          required = schema.required?.includes(key),
          value = entries[key] ?? "";
        const set = (next: string) => onChange(key, next);
        const choices =
          field.enum ?? (field.type === "boolean" ? [true, false] : null);
        return (
          <label className="assembly-field" key={key}>
            {label}
            {choices ? (
              <select
                value={value}
                required={required}
                disabled={busy}
                onChange={(e) => set(e.target.value)}
              >
                <option value="">请选择</option>
                {choices.map((v) => (
                  <option key={JSON.stringify(v)} value={JSON.stringify(v)}>
                    {values[String(v)] ?? String(v)}
                  </option>
                ))}
              </select>
            ) : field.type === "number" ? (
              <input
                type="number"
                step="any"
                required={required}
                min={field.minimum}
                max={field.maximum}
                value={value}
                disabled={busy}
                onChange={(e) => set(e.target.value)}
              />
            ) : (
              <textarea
                required={required}
                minLength={field.minLength}
                maxLength={field.maxLength}
                value={value}
                disabled={busy}
                placeholder={
                  field.type === "array" ? "每行一项，空列表填写 []" : undefined
                }
                onChange={(e) => set(e.target.value)}
              />
            )}
          </label>
        );
      })}
    </>
  );
}
