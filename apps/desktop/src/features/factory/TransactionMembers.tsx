import { useState } from "react";
import { Facts, Modal, ReadNotice, useAction } from "./FactoryControls";
import { useFactoryRead } from "./factory-feed";
import { factoryApi } from "./factory-client";
import { transactionRoot } from "./factory-routes";
import {
  scopes,
  type Detail,
  type Person,
  type Scope,
} from "./transaction-data";

export type Audience = { scope: Scope; memberIds: string[] };
const contactName = (p: Person) => p.name + " · " + p.id.slice(0, 8);
export const emptyAudience: Audience = { scope: "personal", memberIds: [] };

export function AudiencePicker({
  current,
  onChange,
  exclude,
  existing = [],
}: {
  current: Audience;
  onChange: (value: Audience) => void;
  exclude?: string;
  existing?: Person[];
}) {
  const { scope, memberIds } = current;
  const people = useFactoryRead<Person[]>(
    scope === "members" ? `${transactionRoot}/people` : null,
    0,
  );
  const [query, setQuery] = useState("");
  const contacts = people.data ?? [];
  const candidates = [
    ...contacts,
    ...existing.filter((p) => !contacts.some((c) => c.id === p.id)),
  ].filter(
    (p) =>
      p.id !== exclude &&
      contactName(p).toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <div className="tx-audience">
      <label>
        参与范围
        <select
          value={scope}
          onChange={(e) =>
            onChange({ scope: e.target.value as Scope, memberIds: [] })
          }
        >
          {Object.entries(scopes).map(([key, name]) => (
            <option key={key} value={key}>
              {name}
            </option>
          ))}
        </select>
      </label>
      {scope === "members" && (
        <>
          <label>
            选择成员（另有负责人，已选 {memberIds.length} 人）
            <input
              type="search"
              value={query}
              placeholder="按姓名或账号前缀查找"
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <ReadNotice read={people} />
          <div className="tx-options">
            {candidates.map((person) => (
              <label key={person.id} title={person.id}>
                <input
                  type="checkbox"
                  checked={memberIds.includes(person.id)}
                  onChange={(e) =>
                    onChange({
                      scope,
                      memberIds: e.target.checked
                        ? [...memberIds, person.id]
                        : memberIds.filter((id) => id !== person.id),
                    })
                  }
                />
                {contactName(person)}
              </label>
            ))}
            {!candidates.length && !people.loading && (
              <small>暂无匹配的账号</small>
            )}
          </div>
        </>
      )}
      <p className="tx-hint">
        {scope === "personal"
          ? "当前仅负责人可见，后续可邀请成员。"
          : (scope === "organization"
              ? "组织中当前和以后的全部有效账号"
              : "负责人和指定成员") +
            "可以开单、维护资料目录，并查看历史工单目标、附件与产出。"}
      </p>
    </div>
  );
}

type SettingProps = { item: Detail; disabled: boolean; retry: () => void };
export function MemberSettings({ item, disabled, retry }: SettingProps) {
  const [editor, setEditor] = useState<"members" | "transfer" | null>(null);
  const members = item.members ?? [];
  const manage = item.canManage === true;
  return (
    <section>
      <Facts
        rows={[
          ["创建人", item.creator?.name],
          ["负责人", item.owner?.name],
          ["参与范围", scopes[item.scope ?? "personal"]],
          ["我的身份", manage ? "负责人" : "参与人"],
          ["事务标识", item.id],
        ]}
      />
      {item.scope === "members" && (
        <div className="tx-roster">
          {members.map((p) => (
            <span title={p.id} key={p.id}>
              {contactName(p)}
            </span>
          ))}
          {!members.length && <p>暂无其他成员</p>}
        </div>
      )}
      <p className="live-subtle">
        参与人可提工单、管理目录、查看共享资料与成果。负责人可调整成员、维护正式记忆、结束或恢复事务。
      </p>
      {manage && (
        <>
          <div className="fc-actions">
            <button
              className="ui-action ui-primary ui-small"
              disabled={disabled}
              onClick={() => setEditor("members")}
            >
              调整范围与成员
            </button>
            {item.scope !== "personal" && (
              <button
                className="ui-action ui-quiet ui-small"
                disabled={disabled}
                onClick={() => setEditor("transfer")}
              >
                移交负责人
              </button>
            )}
          </div>
          {editor && (
            <MemberDialog
              item={item}
              disabled={disabled}
              retry={retry}
              transfer={editor === "transfer"}
              close={() => setEditor(null)}
            />
          )}
        </>
      )}
    </section>
  );
}

function MemberDialog({
  item,
  disabled,
  retry,
  transfer,
  close,
}: SettingProps & { transfer: boolean; close: () => void }) {
  const [audience, setAudience] = useState<Audience>({
    scope: item.scope ?? "personal",
    memberIds: (item.members ?? []).map((p) => p.id),
  });
  const [successor, setSuccessor] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const people = useFactoryRead<Person[]>(
    transfer ? `${transactionRoot}/people` : null,
    0,
  );
  const eligible = (people.data ?? []).filter(
    (p) =>
      p.id !== item.owner?.id &&
      (item.scope === "organization" ||
        item.members?.some((member) => member.id === p.id)),
  );
  const target = eligible.find((p) => p.id === successor);
  const oldMembers = item.members ?? [];
  const added = audience.memberIds.filter(
    (id) => !oldMembers.some((p) => p.id === id),
  );
  const removed = oldMembers.filter((p) => !audience.memberIds.includes(p.id));
  const changed =
    audience.scope !== item.scope || !!added.length || !!removed.length;
  const expands =
    (audience.scope === "organization" && item.scope !== "organization") ||
    !!added.length;
  const action = useAction(retry);
  const blocked =
    disabled ||
    action.busy ||
    (transfer ? !target || !confirmed : !changed || (expands && !confirmed));
  return (
    <Modal
      title={transfer ? "移交负责人" : "调整范围与成员"}
      onClose={close}
      closeDisabled={action.busy}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (blocked) return;
          void action.run(async () => {
            try {
              await factoryApi.patch(`${transactionRoot}/${item.id}`, {
                version: item.version,
                ...(transfer
                  ? { transferTo: successor }
                  : { ...audience, confirmSharing: confirmed }),
              });
              close();
              return transfer
                ? "事务负责人已移交。"
                : "事务成员与参与范围已更新。";
            } catch (error) {
              retry();
              throw error;
            }
          });
        }}
      >
        {transfer ? (
          <>
            <ReadNotice read={people} />
            <label>
              新负责人
              <select
                value={successor}
                onChange={(e) => {
                  setSuccessor(e.target.value);
                  setConfirmed(false);
                }}
              >
                <option value="">请选择其他参与人</option>
                {eligible.map((person) => (
                  <option value={person.id} key={person.id}>
                    {contactName(person)}
                  </option>
                ))}
              </select>
            </label>
            {!people.loading && !eligible.length && (
              <p className="live-subtle">
                暂无可接任的成员，请先调整参与范围。
              </p>
            )}
            {target && (
              <label className="fc-check">
                <input
                  type="checkbox"
                  checked={confirmed}
                  onChange={(e) => setConfirmed(e.target.checked)}
                />{" "}
                确认交给 {target.name}。移交后我仍可参与事务，但不再担任负责人。
              </label>
            )}
          </>
        ) : (
          <>
            <AudiencePicker
              current={audience}
              exclude={item.owner?.id}
              existing={oldMembers}
              onChange={(next) => {
                setAudience(next);
                setConfirmed(false);
              }}
            />
            {removed.length > 0 && audience.scope !== "organization" && (
              <p>移除成员：{removed.map(contactName).join("、")}</p>
            )}
            {expands && (
              <label className="fc-check">
                <input
                  type="checkbox"
                  checked={confirmed}
                  onChange={(e) => setConfirmed(e.target.checked)}
                />{" "}
                确认新增成员可以查看此前的工单目标、附件、产出和事务记忆。
              </label>
            )}
            <p className="live-subtle">
              变更范围前请结束进行中的工单。移除成员前，请先结束该成员的工单。
            </p>
          </>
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
            {transfer ? "确认移交" : "保存成员设置"}
          </button>
        </footer>
      </form>
    </Modal>
  );
}
