import { FeedbackNotice, useFeedback } from "../../components/FeedbackNotice";
import { useEffect, useState } from "react";
import { ControlIcon } from "../../components/ControlIcon";

import type {
  CodexModelOption,
  CodexPreferences,
  CodexRuntimeStatus,
  QizhiCommands,
} from "../../lib/tauri";

export function CodexSettingsSection({
  commands,
  onRecheck,
}: {
  commands: QizhiCommands;
  onRecheck?: () => void;
}) {
  const [status, setStatus] = useState<CodexRuntimeStatus | null>(null);
  const [executable, setExecutable] = useState<string | null>(null);
  const canChooseProgram =
    commands.desktopPlatform === "macos" ||
    commands.desktopPlatform === "windows";
  const [preferences, setPreferences] = useState<CodexPreferences>({
    model: "",
    reasoningEffort: "medium",
  });
  const [loadError, setLoadError] = useState<string | null>(null);
  const notify = useFeedback("error");
  const [models, setModels] = useState<CodexModelOption[]>([]);

  async function refresh(force = false) {
    if (force) onRecheck?.();
    if (!commands.getCodexStatus) return;
    try {
      const nextStatus =
        force && commands.refreshCodexStatus
          ? await commands.refreshCodexStatus()
          : await commands.getCodexStatus();
      setStatus(nextStatus);
      setLoadError(null);
      if (nextStatus.installation === "ready" && commands.listCodexModels) {
        try {
          setModels(await commands.listCodexModels());
        } catch {
          setModels([]);
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (force) notify(message);
      else setLoadError(message);
    }
  }

  useEffect(() => {
    void refresh();
    commands
      .getCodexPreferences?.()
      .then(setPreferences)
      .catch(() => undefined);
    if (canChooseProgram) {
      commands
        .getCodexExecutablePath?.()
        .then(setExecutable)
        .catch(() => undefined);
    }
  }, []);

  async function changeExecutable(chooseFile: boolean) {
    if (!commands.saveCodexExecutablePath) return;
    try {
      const selection = chooseFile
        ? await commands.pickCodexExecutable?.()
        : null;
      if (chooseFile && !selection) return;
      setExecutable(await commands.saveCodexExecutablePath(selection ?? null));
      onRecheck?.();
      notify("Codex 程序设置已保存，重启栖知后生效。", "success");
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error));
    }
  }

  async function save() {
    if (!commands.saveCodexPreferences) return;
    try {
      setPreferences(
        await commands.saveCodexPreferences(
          preferences.model,
          preferences.reasoningEffort,
        ),
      );
      notify("Codex 默认设置已保存。", "success");
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error));
    }
  }
  const selectedModel = models.find((model) => model.id === preferences.model);
  const efforts = selectedModel?.supportedReasoningEfforts.length
    ? selectedModel.supportedReasoningEfforts
    : ["low", "medium", "high", "xhigh"];

  return (
    <article className="service-card codex-settings-card">
      <div>
        <div className="service-name">
          <span className="service-icon" aria-hidden="true">
            <ControlIcon name="terminal" size={18} />
          </span>
          <div>
            <h3>Codex</h3>
            <p>沿用本机 Codex 的账号和配置。</p>
          </div>
        </div>
        <div className="codex-status-grid">
          <span>
            本机程序
            <strong>
              {status?.installation === "ready" ? "已安装" : "未就绪"}
            </strong>
          </span>
          <span>
            版本
            <strong title={status?.version ?? undefined}>
              {status?.version?.replace(/^codex-cli\s+/i, "") ?? "—"}
            </strong>
          </span>
          <span>
            账号
            <strong>
              {status?.account === "ready"
                ? "已复用登录"
                : "需要在 Codex 中登录"}
            </strong>
          </span>
          <span>
            沙箱
            <strong>
              {status?.sandbox === "ready"
                ? "可用"
                : status?.sandbox === "codex_default"
                  ? "沿用本机 Codex"
                  : (status?.sandbox ?? "检测中")}
            </strong>
          </span>
        </div>
      </div>
      <div className="service-form codex-diagnostics">
        <FeedbackNotice message={loadError} tone="error" />
        {canChooseProgram &&
        commands.pickCodexExecutable &&
        commands.saveCodexExecutablePath ? (
          <div className="codex-launcher">
            <span>程序路径</span>
            <details>
              <summary>{executable ? "手动指定" : "自动查找"}</summary>
              <div className="codex-path-info">
                {executable && (
                  <p>
                    指定路径<code>{executable}</code>
                  </p>
                )}
                {status?.launcherPath && (
                  <p>
                    检测路径<code>{status.launcherPath}</code>
                  </p>
                )}
                {!executable && !status?.launcherPath && (
                  <p>尚未检测到程序路径</p>
                )}
                {commands.desktopPlatform === "windows" && (
                  <p>支持 codex.exe 和 npm 安装的 codex.cmd。</p>
                )}
                {executable && (
                  <button
                    type="button"
                    className="button secondary"
                    onClick={() => void changeExecutable(false)}
                  >
                    恢复自动查找
                  </button>
                )}
              </div>
            </details>
            <button
              type="button"
              aria-label="选择 Codex 程序"
              className="button secondary"
              onClick={() => void changeExecutable(true)}
            >
              选择程序
            </button>
          </div>
        ) : null}
        <label>
          默认模型
          <select
            aria-label="Codex 默认模型"
            value={preferences.model}
            onChange={(event) =>
              setPreferences({
                ...preferences,
                model: event.currentTarget.value,
                reasoningEffort:
                  models.find((model) => model.id === event.currentTarget.value)
                    ?.defaultReasoningEffort ?? preferences.reasoningEffort,
              })
            }
          >
            <option value="">跟随 Codex 默认模型</option>
            {models.map((model) => (
              <option value={model.id} key={model.id}>
                {model.displayName}
                {model.isDefault ? "（推荐）" : ""}
              </option>
            ))}
            {preferences.model && !selectedModel ? (
              <option value={preferences.model}>{preferences.model}</option>
            ) : null}
          </select>
        </label>
        <label>
          推理强度
          <select
            aria-label="Codex 推理强度"
            value={preferences.reasoningEffort}
            onChange={(event) =>
              setPreferences({
                ...preferences,
                reasoningEffort: event.currentTarget.value,
              })
            }
          >
            {efforts.map((effort) => (
              <option value={effort} key={effort}>
                {effortLabel(effort)}
              </option>
            ))}
            {!efforts.includes(preferences.reasoningEffort) ? (
              <option value={preferences.reasoningEffort}>
                {effortLabel(preferences.reasoningEffort)}
              </option>
            ) : null}
          </select>
        </label>
        <div className="service-actions">
          <button
            className="button outline"
            type="button"
            onClick={() => void refresh(true)}
          >
            重新检测
          </button>
          <button
            className="button primary"
            type="button"
            onClick={() => void save()}
          >
            保存 Codex 设置
          </button>
        </div>
      </div>
    </article>
  );
}

function effortLabel(value: string) {
  const labels: Record<string, string> = {
    low: "低",
    medium: "中",
    high: "高",
    xhigh: "超高",
    max: "最大",
  };
  return labels[value] ?? value;
}
