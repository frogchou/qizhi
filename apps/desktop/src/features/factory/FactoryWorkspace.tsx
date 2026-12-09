import { lazy, Suspense, useEffect, useState } from "react";
import { FeedbackNotice } from "../../components/FeedbackNotice";
import { FactoryPage } from "./FactoryPage";
import { useFactoryMode } from "./factory-client";
import { LiveFactoryPage } from "./LiveFactoryPage";
import type { Agent, FactoryNavigationTarget } from "./factory-model";
import { getStudioSettings } from "./studio-client";
import { prepareAgentUpgrade, type UpgradeEntry } from "./assembly-model";

const MacCampus = __QIZHI_MAC_CAMPUS__
  ? lazy(() => import("./MacFactoryCampus"))
  : null;

type FactoryWorkspaceProps = {
  active: boolean;
  desktopPlatform?: "macos" | "windows";
  initialTarget?: FactoryNavigationTarget;
  onOpenKnowledge: () => void;
  onOpenSettings: () => void;
  onOpenDraft: (endpoint: string, entry: UpgradeEntry) => void;
  onOpenStudioAgent: (endpoint: string, agent: Agent) => void;
};

export function FactoryWorkspace(props: FactoryWorkspaceProps) {
  const [view, setView] = useState<"campus" | "workbench" | "new">("campus");
  useEffect(() => {
    if (!props.active) setView("campus");
  }, [props.active]);

  const canSwitch = props.desktopPlatform === "macos" && !props.initialTarget;
  if (MacCampus && canSwitch) {
    if (!props.active) return null;
    if (view === "campus")
      return (
        <Suspense fallback={<p role="status">正在载入园区…</p>}>
          <MacCampus
            onOpenWorkbench={() => setView("workbench")}
            onCreateTask={() => setView("new")}
          />
        </Suspense>
      );
    return (
      <ConnectedFactoryWorkspace
        {...props}
        initialTarget={view === "new" ? { kind: "new" } : undefined}
        onOpenCampus={() => setView("campus")}
      />
    );
  }
  return <ConnectedFactoryWorkspace {...props} />;
}

function ConnectedFactoryWorkspace({
  active,
  initialTarget,
  onOpenKnowledge,
  onOpenSettings,
  onOpenDraft,
  onOpenStudioAgent,
  onOpenCampus,
}: FactoryWorkspaceProps & { onOpenCampus?: () => void }) {
  const connection = useFactoryMode();
  if (connection.mode === "demo")
    return (
      <FactoryPage
        active={active}
        initialCreate={initialTarget?.kind === "new"}
        onOpenKnowledge={onOpenKnowledge}
        onOpenCampus={onOpenCampus}
      />
    );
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
        onOpenCampus={onOpenCampus}
        onKnowledge={onOpenKnowledge}
        onSettings={onOpenSettings}
      />
    );
  return (
    <section className="fc fc-connection">
      <header className="fc-head">
        <h1>智能工厂</h1>
        {onOpenCampus && (
          <button
            type="button"
            className="ui-action ui-quiet"
            onClick={onOpenCampus}
          >
            返回 3D 园区
          </button>
        )}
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
