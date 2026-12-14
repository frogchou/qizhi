import type { ReactNode } from "react";
import { useFactoryRead } from "./factory-feed";
import { ReadNotice } from "./FactoryControls";

export type FactoryRole = "admin" | "user";
export function FactorySession({
  children,
  onSettings,
}: {
  children: (role: FactoryRole, accountId?: string) => ReactNode;
  onSettings: () => void;
}) {
  const session = useFactoryRead<{ role: FactoryRole; id?: string }>(
    "/v1/session",
    0,
  );
  const role = session.data?.role;
  if (!session.error && (role === "admin" || role === "user"))
    return children(role, session.data?.id);
  return (
    <section className="fc fc-connection">
      <h1>智能工厂</h1>
      <ReadNotice read={session} />
      {session.data && !session.error && <p>中台未返回有效的工厂角色。</p>}
      <button className="ui-action" onClick={onSettings}>
        打开连接设置
      </button>
    </section>
  );
}
