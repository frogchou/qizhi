import { useEffect, useState } from "react";
import { useFeedback } from "../../components/FeedbackNotice";
import { ControlIcon } from "../../components/ControlIcon";
import {
  factoryErrorMessage,
  type FactorySettings,
} from "../factory/factory-client";
import {
  getStudioSettings,
  saveStudioSettings,
  studioDesktop,
  testStudioConnection,
} from "../factory/studio-client";

export function StudioSettingsSection() {
  const [saved, setSaved] = useState<FactorySettings>();
  const [enabled, setEnabled] = useState(false);
  const [endpoint, setEndpoint] = useState("");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState("");
  const notify = useFeedback();
  const desktop = studioDesktop();
  useEffect(() => {
    let active = true;
    void getStudioSettings().then(
      (settings) => {
        if (!active) return;
        setSaved(settings);
        setEnabled(settings.mode === "live");
        setEndpoint(settings.endpoint);
      },
      () => {
        if (active) setLoadError("无法读取本机装配平台设置。");
      },
    );
    return () => {
      active = false;
    };
  }, []);
  const configured =
    !!endpoint.trim() &&
    (!!token.trim() ||
      (saved?.hasToken &&
        saved.endpoint === endpoint.trim().replace(/\/$/, "")));
  async function submit(test: boolean) {
    setBusy(true);
    const input = {
      mode: enabled ? ("live" as const) : ("demo" as const),
      endpoint,
      token,
    };
    try {
      if (test) {
        await testStudioConnection(input);
        notify("已使用专用密钥连接装配平台。", "success");
      } else {
        const value = await saveStudioSettings(input);
        setSaved(value);
        setEndpoint(value.endpoint);
        setToken("");
        setLoadError("");
        notify("装配平台连接设置已保存。", "success");
      }
    } catch (error) {
      notify(factoryErrorMessage(error), "error");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      className="settings-block factory-settings"
      aria-labelledby="studio-settings-title"
    >
      <header className="factory-settings-head">
        <span className="service-icon">
          <ControlIcon name="layers" size={21} />
        </span>
        <div>
          <h2 id="studio-settings-title">智能体装配平台</h2>
          <p>管理智能体项目、生成版本并提交工厂审核。</p>
        </div>
      </header>
      {!desktop ? (
        <p>请在栖知桌面端配置装配平台。</p>
      ) : (
        <>
          {loadError && <p role="alert">{loadError}</p>}
          <label className="factory-settings-row">
            <span>使用独立装配平台</span>
            <input
              type="checkbox"
              checked={enabled}
              disabled={busy || !saved}
              onChange={(event) => setEnabled(event.target.checked)}
            />
          </label>
          <label className="factory-settings-row">
            <span>装配平台地址</span>
            <input
              className="ui-field"
              type="url"
              placeholder="https://assembly.example.com"
              spellCheck={false}
              value={endpoint}
              disabled={busy || !saved}
              onChange={(event) => setEndpoint(event.target.value)}
            />
          </label>
          <label className="factory-settings-row">
            <span>装配平台专用密钥</span>
            <input
              className="ui-field"
              type="password"
              autoComplete="new-password"
              spellCheck={false}
              disabled={busy || !saved}
              value={token}
              placeholder={
                saved?.hasToken &&
                saved.endpoint === endpoint.trim().replace(/\/$/, "")
                  ? "••••••••"
                  : "输入专用密钥"
              }
              onChange={(event) => setToken(event.target.value)}
            />
          </label>
          <footer className="factory-settings-footer">
            <div className="factory-settings-actions">
              <button
                className="ui-action"
                disabled={busy || !configured}
                onClick={() => void submit(true)}
              >
                测试装配连接
              </button>
              <button
                className="ui-action ui-primary"
                disabled={busy || !saved || (enabled && !configured)}
                onClick={() => void submit(false)}
              >
                保存装配设置
              </button>
            </div>
          </footer>
        </>
      )}
    </section>
  );
}
