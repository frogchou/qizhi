import { createContext, type ReactNode } from "react";
import { useFactoryRead } from "./factory-feed";
import { ReadNotice } from "./FactoryControls";

export const FullyAutonomousSupport = createContext(false);

export type FactoryRole = "admin" | "user";
export function FactorySession({
  children,
  onSettings,
}: {
  children: (role: FactoryRole, accountId?: string) => ReactNode;
  onSettings: () => void;
}) {
  const session = useFactoryRead<{
    role: FactoryRole;
    id?: string;
    supportsFullyAutonomous?: boolean;
  }>("/v1/session", 0);
  const role = session.data?.role;
  if (!session.error && (role === "admin" || role === "user"))
    return (
      <FullyAutonomousSupport
        value={session.data?.supportsFullyAutonomous === true}
      >
        {children(role, session.data?.id)}
      </FullyAutonomousSupport>
    );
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
