import { FeedbackNotice } from "../../components/FeedbackNotice";
import { ControlIcon } from "../../components/ControlIcon";
import { AssemblyWorkspace } from "./AssemblyWorkspace";
import { StudioWorkspace } from "./StudioWorkspace";
import type { useStudioConnection, StudioTarget } from "./studio-client";
import { useFactoryMode } from "./factory-client";
import { FactorySession } from "./FactorySession";
import { useFactoryFeed } from "./factory-feed";
import type { OpenTask } from "./factory-model";
import type { TaskScope, UpgradeEntry } from "./assembly-model";

type PageProps = {
  active: boolean;
  visit?: number;
  onSettings: () => void;
  onTask: OpenTask;
  onNewTask: (scope: TaskScope) => void;
};

export function AssemblyPage({
  studio,
  entry,
  studioTarget,
  onStudioSettings,
  ...props
}: PageProps & {
  studio: ReturnType<typeof useStudioConnection>;
  studioTarget?: StudioTarget;
  onStudioSettings: () => void;
  entry?: { endpoint: string; target: UpgradeEntry };
}) {
  if (studio.error || !studio.settings) {
    return props.active ? (
      <section className="fc assembly-studio">
        <div className="studio-shell">
          {studio.error ? (
            <>
              <p role="alert">{studio.error}</p>
              <button className="ui-action" onClick={onStudioSettings}>
                打开连接设置
              </button>
            </>
          ) : (
            <p>正在读取装配平台设置…</p>
          )}
        </div>
      </section>
    ) : null;
  }
  if (studio.settings.mode === "live") {
    return (
      <StudioWorkspace
        key={studio.revision + ":" + (studioTarget?.visit ?? "")}
        initialTarget={
          studioTarget?.endpoint === studio.settings.endpoint
            ? studioTarget
            : undefined
        }
        active={props.active}
        endpoint={studio.settings.endpoint}
        onSettings={onStudioSettings}
      />
    );
  }
  return (
    <FactoryAssembly
      entry={entry}
      {...props}
      onStudioSettings={onStudioSettings}
    />
  );
}

function FactoryAssembly({
  entry,
  onStudioSettings,
  ...props
}: PageProps & {
  onStudioSettings: () => void;
  entry?: { endpoint: string; target: UpgradeEntry };
}) {
  const connection = useFactoryMode();
  if (connection.mode === "live")
    return (
      <FactorySession key={connection.revision} onSettings={props.onSettings}>
        {(role) =>
          role === "admin" ? (
            <ConnectedAssembly
              key={connection.endpoint}
              {...props}
              endpoint={connection.endpoint}
              entry={
                entry?.endpoint === connection.endpoint
                  ? entry.target
                  : undefined
              }
            />
          ) : props.active ? (
            <section className="fc">
              <h1>智能体装配</h1>
              <p>
                装配和发布需要管理员权限。可在智能工厂查看和使用已上线的智能体。
              </p>
            </section>
          ) : null
        }
      </FactorySession>
    );
  if (!props.active) return null;
  const loading = connection.mode === "loading";
  return (
    <section className="fc fc-live assembly-studio" aria-label="智能体装配">
      <div className="studio-shell">
        <header className="studio-header">
          <h1>智能体装配</h1>
        </header>
        <section className="studio-connect">
          <ControlIcon name="connection" size={32} />
          <h2>{loading ? "正在读取连接设置" : "连接智能工厂中台"}</h2>
          <FeedbackNotice message={connection.error} tone="error" />
          {!loading && (
            <>
              <p>在连接设置中启用实时模式，即可创建、测试和管理智能体。</p>
              <button
                type="button"
                className="ui-action"
                onClick={onStudioSettings}
              >
                配置独立装配平台
              </button>
              <button
                type="button"
                className="ui-action ui-primary"
                onClick={props.onSettings}
              >
                打开连接设置
              </button>
            </>
          )}
        </section>
      </div>
    </section>
  );
}

function ConnectedAssembly({
  active,
  ...props
}: PageProps & { endpoint: string; entry?: UpgradeEntry }) {
  const feed = useFactoryFeed(active);
  return (
    <AssemblyWorkspace
      {...props}
      active={active}
      revision={feed.revision}
      connection={feed.state}
      onChange={feed.refresh}
    />
  );
}
