import { useEffect, useState } from "react";
import type { QizhiCommands, WorkspaceQueryInput } from "../../lib/tauri";

type Scope = WorkspaceQueryInput["scope"];
type Sync = {
  scope: Scope;
  done: Promise<void>;
  previews: Set<() => void>;
};

// The local service accepts a single sync at a time. Share work across
// remounts, but never hold paths, pages or query IDs outside this screen.
const activeSyncs = new WeakMap<QizhiCommands, Sync>();

async function synchronize(
  client: QizhiCommands,
  scope: Scope,
  onPreview: () => void,
  cancelled: () => boolean,
) {
  let active = activeSyncs.get(client);
  while (active && active.scope !== scope) {
    await active.done.catch(() => undefined);
    if (cancelled()) return;
    active = activeSyncs.get(client);
  }
  if (!active) {
    const previews = new Set<() => void>();
    const done = client.syncWorkspaceIndex!(scope, () => {
      for (const publish of previews) publish();
    }).finally(() => activeSyncs.delete(client));
    active = { scope, previews, done };
    activeSyncs.set(client, active);
  }
  active.previews.add(onPreview);
  try {
    await active.done;
  } finally {
    active.previews.delete(onPreview);
  }
}

export function useWorkspaceIndex(client: QizhiCommands, scope: Scope) {
  const enabled = Boolean(
    client.desktopPlatform === "windows" &&
    client.queryTodayWorkspace &&
    client.syncWorkspaceIndex,
  );
  const [attempt, setAttempt] = useState(0);
  const [generation, setGeneration] = useState(0);
  const [busy, setBusy] = useState(enabled);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    setBusy(true);
    setError("");
    const publish = () => {
      if (!cancelled) setGeneration((v) => v + 1);
    };
    // Let StrictMode and rapid navigation cancel abandoned requests.
    const timer = window.setTimeout(() => {
      void synchronize(client, scope, publish, () => cancelled)
        .then(publish, (reason) => {
          if (cancelled) return;
          setError(
            typeof reason === "string"
              ? reason
              : reason?.remediation ||
                  reason?.message ||
                  "无法同步本地索引，请重试。",
          );
        })
        .finally(() => {
          if (!cancelled) setBusy(false);
        });
    }, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [client, enabled, scope, attempt]);

  return {
    enabled,
    generation,
    busy,
    error,
    refresh: () => setAttempt((v) => v + 1),
    reread: () => setGeneration((v) => v + 1),
  };
}
