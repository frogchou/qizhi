import { FeedbackNotice } from "../../components/FeedbackNotice";
import { FactoryPage } from "./FactoryPage";
import { useFactoryMode } from "./factory-client";
import { LiveFactoryPage } from "./LiveFactoryPage";
import type { Agent, FactoryNavigationTarget } from "./factory-model";
import { getStudioSettings } from "./studio-client";
import { prepareAgentUpgrade, type UpgradeEntry } from "./assembly-model";

export function FactoryWorkspace({
  active,
  initialTarget,
  onOpenKnowledge,
  onOpenSettings,
  onOpenDraft,
  onOpenStudioAgent,
}: {
  active: boolean;
  initialTarget?: FactoryNavigationTarget;
  onOpenKnowledge: () => void;
  onOpenSettings: () => void;
  onOpenDraft: (endpoint: string, entry: UpgradeEntry) => void;
  onOpenStudioAgent: (endpoint: string, agent: Agent) => void;
}) {
  const connection = useFactoryMode();
  if (connection.mode === "demo")
    return <FactoryPage active={active} onOpenKnowledge={onOpenKnowledge} />;
  if (!active) return null;
  if (connection.mode === "live")
    return (
      <LiveFactoryPage
        key={connection.revision}
        endpoint={connection.endpoint}
        initialTarget={initialTarget}
        onEditAgent={async (agent) => {
          const studio = await getStudioSettings();
          if (studio.mode === "live") {
            onOpenStudioAgent(studio.endpoint, agent);
            return;
          }
          onOpenDraft(connection.endpoint, await prepareAgentUpgrade(agent));
        }}
        onKnowledge={onOpenKnowledge}
        onSettings={onOpenSettings}
      />
    );
  return (
    <section className="fc fc-connection">
      <header className="fc-head">
        <h1>智能工厂</h1>
      </header>
      <div className="live-connection-card">
        <h2>
          {connection.mode === "error"
            ? "无法读取中台连接配置"
            : "正在读取工厂设置"}
        </h2>
        <FeedbackNotice message={connection.error} tone="error" />
        {connection.mode === "error" && (
          <button className="fc-primary" onClick={onOpenSettings}>
            打开连接设置
          </button>
        )}
      </div>
    </section>
  );
}
