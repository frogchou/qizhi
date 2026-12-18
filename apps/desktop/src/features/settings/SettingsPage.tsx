import { FeedbackScope, useFeedback } from "../../components/FeedbackNotice";
import { ControlIcon } from "../../components/ControlIcon";
import { useEffect, useState } from "react";

import type { MaskedServiceConfig } from "../../lib/contracts";
import type {
  FileCategory,
  JevValuePolicy,
  QizhiCommands,
} from "../../lib/tauri";
import { SummarySettingsSection } from "./SummarySettingsSection";
import { CodexSettingsSection } from "./CodexSettingsSection";
import { FactorySettingsSection } from "./FactorySettingsSection";
import { StudioSettingsSection } from "./StudioSettingsSection";
import { ModelProviderSettingsSection } from "./ModelProviderSettingsSection";

type SettingsPageProps = {
  commands: QizhiCommands;
  onRecheckCodex?: () => void;
  initialCategory?: "factory" | "studio";
};
type ConnectionState = { available: boolean; message: string } | null;
type SettingsCategory =
  "privacy" | "services" | "value" | "summary" | "codex" | "factory" | "studio";

const SETTINGS_CATEGORIES: Array<{
  id: SettingsCategory;
  label: string;
  description: string;
}> = [
  { id: "privacy", label: "扫描与隐私", description: "范围、类型与展示" },
  { id: "services", label: "连接服务", description: "模型与知识库接口" },
  { id: "value", label: "价值评估", description: "JEV 判断标准" },
  { id: "summary", label: "今日总结", description: "模型与提示词" },
  { id: "codex", label: "Codex 工作", description: "本机 Codex 偏好" },
  { id: "factory", label: "智能工厂", description: "运行模式与中台连接" },
  { id: "studio", label: "装配平台", description: "服务地址与专用密钥" },
];

const DEFAULT_JEV_POLICY: JevValuePolicy = {
  instructions:
    "根据文件名和实际内容，评估这个文件对计算机办公工作的长期知识价值。重点考虑是否包含可复用的知识、分析、决策、方案、数据、重要代码或正式交付成果；不要仅因篇幅长而给高分。",
  criteria: [
    "几乎没有工作价值：缓存、模板噪声、空内容、自动生成或不可复用的临时文件",
    "较低工作价值：重复内容、短期中间产物，后续很少需要查找或复用",
    "一般工作价值：记录了具体工作信息，对当前任务或个人回顾有帮助",
    "较高工作价值：包含可复用的知识、分析、决策、方案、数据或重要代码",
    "很高工作价值：关键交付物、正式结论、核心设计或值得长期进入知识库的资料",
  ],
  valuableThreshold: 2.5,
};

function displayPath(path: string) {
  return path.replace(/^\\\\\?\\UNC\\/i, "\\\\").replace(/^\\\\\?\\/, "");
}

function PathList({
  paths,
  onRemove,
  empty,
}: {
  paths: string[];
  onRemove: (path: string) => void;
  empty: string;
}) {
  if (!paths.length) return <p className="path-list-empty">{empty}</p>;
  return (
    <ul className="path-list">
      {paths.map((path) => (
        <li key={path}>
          <span title={displayPath(path)}>{displayPath(path)}</span>
          <button
            type="button"
            onClick={() => onRemove(path)}
            aria-label={`移除 ${path}`}
          >
            移除
          </button>
        </li>
      ))}
    </ul>
  );
}

export function SettingsPage({
  commands,
  initialCategory,
  onRecheckCodex,
}: SettingsPageProps) {
  const isMac = commands.desktopPlatform === "macos";
  const [activeCategory, setActiveCategory] = useState<SettingsCategory>(
    initialCategory ?? "privacy",
  );
  const [ragflowBaseUrl, setRagflowBaseUrl] = useState("");
  const [ragflowApiKey, setRagflowApiKey] = useState("");
  const [ragflowSaved, setRagflowSaved] = useState<MaskedServiceConfig | null>(
    null,
  );
  const [jevBaseUrl, setJevBaseUrl] = useState("https://api.typesafe.ai");
  const [jevEnabled, setJevEnabled] = useState(false);
  const [jevSaving, setJevSaving] = useState(false);
  const [jevApiKey, setJevApiKey] = useState("");
  const [jevSaved, setJevSaved] = useState<MaskedServiceConfig | null>(null);
  const scanFeedback = useFeedback("error", activeCategory === "privacy");
  const valueFeedback = useFeedback("error", activeCategory === "value");
  const serviceFeedback = useFeedback("error", activeCategory === "services");
  const [jevInstructions, setJevInstructions] = useState(
    DEFAULT_JEV_POLICY.instructions,
  );
  const [jevCriteria, setJevCriteria] = useState(
    DEFAULT_JEV_POLICY.criteria.join("\n"),
  );
  const [jevThreshold, setJevThreshold] = useState("2.5");
  const [ntfsIndexer, setNtfsIndexer] = useState<ConnectionState>(null);
  const [roots, setRoots] = useState<string[]>([]);
  const [exclusions, setExclusions] = useState<string[]>([]);
  const [fileCategories, setFileCategories] = useState<FileCategory[]>([
    "documents",
    "sourceCode",
  ]);
  const [directoryGroupThreshold, setDirectoryGroupThreshold] = useState("5");

  useEffect(() => {
    if (initialCategory) setActiveCategory(initialCategory);
  }, [initialCategory]);

  useEffect(() => {
    commands
      .getJevEvaluationEnabled?.()
      .then(setJevEnabled)
      .catch(() => {});
    commands
      .getNtfsIndexerStatus?.()
      .then(setNtfsIndexer)
      .catch(() => undefined);
    commands
      .getSettings()
      .then((configs) => {
        const ragflow = configs.find((config) => config.service === "ragflow");
        if (ragflow) {
          setRagflowBaseUrl(ragflow.endpoint);
          setRagflowSaved(ragflow);
        }
        const jev = configs.find((config) => config.service === "jev");
        if (jev) {
          setJevBaseUrl(jev.endpoint);
          setJevSaved(jev);
        }
      })
      .catch(() => undefined);
    commands
      .listScanRules()
      .then((rules) => {
        setRoots(rules.allowedRoots);
        setExclusions(rules.customExclusions);
        setFileCategories(rules.fileCategories ?? ["documents", "sourceCode"]);
        setDirectoryGroupThreshold(String(rules.directoryGroupThreshold ?? 5));
      })
      .catch(() => undefined);
    commands
      .getJevValuePolicy?.()
      .then((policy) => {
        setJevInstructions(policy.instructions);
        setJevCriteria(policy.criteria.join("\n"));
        setJevThreshold(String(policy.valuableThreshold));
      })
      .catch(() => undefined);
  }, [commands]);

  async function testService(service: "ragflow" | "jev") {
    try {
      const result = await commands.testServiceConnection({
        service,
        endpoint: service === "ragflow" ? ragflowBaseUrl : jevBaseUrl,
        apiKey: service === "ragflow" ? ragflowApiKey : jevApiKey,
      });
      const message =
        service === "ragflow" && result.available && !ragflowSaved
          ? result.message + "；请点击“保存 RAGFlow”后在知识库中使用。"
          : result.message;
      serviceFeedback(message, result.available ? "success" : "error");
    } catch {
      serviceFeedback("连接测试失败，请检查服务地址和凭据。");
    }
  }
  async function saveJev() {
    try {
      const result = await commands.saveSettings({
        service: "jev",
        endpoint: jevBaseUrl,
        apiKey: jevApiKey,
      });
      setJevSaved(result);
      setJevEnabled((await commands.getJevEvaluationEnabled?.()) ?? false);
      setJevApiKey("");
      serviceFeedback("JEV 设置已保存。", "success");
    } catch (error) {
      serviceFeedback(
        error === "keychain_unavailable"
          ? "无法访问登录钥匙串，请解锁后重试。"
          : "JEV 设置未保存，请检查服务地址和凭据。",
      );
    }
  }

  async function saveJevPolicy() {
    const criteria = jevCriteria
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    const valuableThreshold = Number(jevThreshold);
    if (!commands.saveJevValuePolicy) {
      valueFeedback("当前版本暂不支持保存 JEV 评估标准，请更新栖知后重试。");
      return;
    }
    try {
      const savedPolicy = await commands.saveJevValuePolicy({
        instructions: jevInstructions.trim(),
        criteria,
        valuableThreshold,
      });
      setJevInstructions(savedPolicy.instructions);
      setJevCriteria(savedPolicy.criteria.join("\n"));
      setJevThreshold(String(savedPolicy.valuableThreshold));
      valueFeedback(
        "评估标准已保存；现有文件会按新标准重新进行价值判断。",
        "success",
      );
    } catch {
      valueFeedback(
        "评估标准未保存：说明不能为空，分级需要 2—10 项，阈值需位于最低分与最高分之间。",
      );
    }
  }

  async function chooseFolder(target: "roots" | "exclusions") {
    try {
      const selected = await commands.pickFolder();
      if (!selected) return;
      const update = target === "roots" ? setRoots : setExclusions;
      update((current) =>
        current.includes(selected) ? current : [...current, selected],
      );
    } catch {
      scanFeedback("无法打开文件夹选择窗口，请重启栖知后重试。");
    }
  }

  async function saveScanRules() {
    const parsedDirectoryGroupThreshold = Number(directoryGroupThreshold);
    if (
      !Number.isInteger(parsedDirectoryGroupThreshold) ||
      parsedDirectoryGroupThreshold < 2 ||
      parsedDirectoryGroupThreshold > 100
    ) {
      scanFeedback("目录聚合阈值必须在 2 到 100 之间。");
      return;
    }
    try {
      const savedRules = await commands.saveScanRules({
        allowedRoots: roots,
        customExclusions: exclusions,
        fileCategories,
        directoryGroupThreshold: parsedDirectoryGroupThreshold,
      });
      setRoots(savedRules.allowedRoots);
      setExclusions(savedRules.customExclusions);
      setFileCategories(savedRules.fileCategories);
      setDirectoryGroupThreshold(
        String(
          savedRules.directoryGroupThreshold ?? parsedDirectoryGroupThreshold,
        ),
      );
      scanFeedback(
        `扫描规则已保存：${savedRules.allowedRoots.length} 个扫描范围，${savedRules.customExclusions.length} 个排除目录。` +
          "\n" +
          `图片搜索已${savedRules.fileCategories.includes("images") ? "开启" : "关闭"}。`,
        "success",
      );
      setNtfsIndexer((await commands.getNtfsIndexerStatus?.()) ?? null);
    } catch {
      scanFeedback("扫描范围未保存，请检查选择的文件夹。");
    }
  }

  function toggleFileCategory(category: FileCategory, checked: boolean) {
    setFileCategories((current) => {
      if (checked) {
        return current.includes(category) ? current : [...current, category];
      }
      return current.filter((item) => item !== category);
    });
  }

  async function saveRagflow() {
    try {
      const config = await commands.saveSettings({
        service: "ragflow",
        endpoint: ragflowBaseUrl,
        apiKey: ragflowApiKey,
      });
      setRagflowSaved(config);
      setRagflowApiKey("");
      serviceFeedback(
        "RAGFlow 设置已保存，可前往知识库加载机器人。",
        "success",
      );
    } catch (error) {
      serviceFeedback(
        error === "keychain_unavailable"
          ? "无法访问登录钥匙串，请解锁后重试。"
          : "RAGFlow 设置未保存，请检查 Base URL 和本机凭据服务。",
      );
      setRagflowApiKey("");
    }
  }

  return (
    <section className="settings-page" aria-labelledby="settings-title">
      <header className="settings-header">
        <h1 id="settings-title">设置</h1>
        <p>本地扫描、隐私范围与服务连接都由你掌控。</p>
      </header>

      <div className="settings-workspace">
        <nav className="settings-category-nav" aria-label="设置分类">
          {SETTINGS_CATEGORIES.map((category) => {
            const active = category.id === activeCategory;
            return (
              <button
                key={category.id}
                id={`settings-category-${category.id}`}
                type="button"
                className="settings-category-button"
                aria-label={category.label}
                aria-controls={`settings-panel-${category.id}`}
                aria-current={active ? "page" : undefined}
                onClick={() => setActiveCategory(category.id)}
              >
                <strong>{category.label}</strong>
                <span>{category.description}</span>
              </button>
            );
          })}
        </nav>

        <div className="settings-category-content">
          <div
            id="settings-panel-privacy"
            className="settings-category-panel"
            aria-labelledby="settings-category-privacy"
            hidden={activeCategory !== "privacy"}
          >
            <section
              className="settings-block privacy-block"
              aria-labelledby="privacy-title"
            >
              <div>
                <h2 id="privacy-title">扫描与隐私</h2>
                <p>
                  {isMac
                    ? "仅扫描你允许的工作文件夹。系统目录、符号链接和你指定的排除目录不会纳入。"
                    : "仅扫描你允许的文件夹；系统目录、AppData、回收站、网络路径与重解析点始终被排除。"}
                </p>
              </div>
              <div className="path-columns">
                <div className="path-section">
                  <div className="path-heading">
                    <h3>扫描范围</h3>
                    <button
                      type="button"
                      className="button secondary"
                      onClick={() => chooseFolder("roots")}
                    >
                      添加文件夹
                    </button>
                  </div>
                  <p>
                    {isMac
                      ? "请添加允许扫描的工作文件夹。留空时没有扫描范围。"
                      : "首次已预填用户目录、桌面、文档、图片和非 C 盘磁盘；可按需移除。"}
                  </p>
                  <PathList
                    paths={roots}
                    empty="尚未选择扫描范围。"
                    onRemove={(path) =>
                      setRoots((items) => items.filter((item) => item !== path))
                    }
                  />
                </div>
                <div className="path-section">
                  <div className="path-heading">
                    <h3>排除目录</h3>
                    <button
                      type="button"
                      className="button secondary"
                      onClick={() => chooseFolder("exclusions")}
                    >
                      添加文件夹
                    </button>
                  </div>
                  <p>排除目录优先于扫描范围；可用来保护私密或无关资料。</p>
                  <PathList
                    paths={exclusions}
                    empty="没有自定义排除目录。"
                    onRemove={(path) =>
                      setExclusions((items) =>
                        items.filter((item) => item !== path),
                      )
                    }
                  />
                </div>
              </div>
              <div className="path-section file-types">
                <h3>文件类型</h3>
                <p>
                  选择要在“今日”和“过去”中展示的办公文档、文本和源代码；视频、压缩包、程序等不会进入列表。
                </p>
                <label>
                  <input
                    type="checkbox"
                    checked={fileCategories.includes("documents")}
                    onChange={(event) =>
                      toggleFileCategory(
                        "documents",
                        event.currentTarget.checked,
                      )
                    }
                  />
                  常见文档与文本（PDF、Office、Markdown、TXT、CSV 等）
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={fileCategories.includes("sourceCode")}
                    onChange={(event) =>
                      toggleFileCategory(
                        "sourceCode",
                        event.currentTarget.checked,
                      )
                    }
                  />
                  常见编程语言源码（Python、JavaScript/TypeScript、Java、C/C++、Go、Rust
                  等）
                </label>
              </div>
              <div className="path-section image-search-settings">
                <div className="image-search-setting-copy">
                  <h3>图片搜索</h3>
                  <p>
                    支持 JPG、JPEG、PNG、WebP、TIF、TIFF 和 GIF。图片不会进入
                    JEV 价值评估或今日总结；上传后是否使用 OCR
                    或视觉模型，由目标 RAGFlow 知识库的解析设置决定。
                  </p>
                </div>
                <label className="image-search-toggle">
                  <input
                    aria-label="在今日和过去中发现图片"
                    type="checkbox"
                    checked={fileCategories.includes("images")}
                    onChange={(event) =>
                      toggleFileCategory("images", event.currentTarget.checked)
                    }
                  />
                  <span>
                    <strong>在今日和过去中发现图片</strong>
                    <small>默认关闭，开启后仅发现上述兼容格式</small>
                  </span>
                </label>
              </div>
              <div className="path-section today-display-settings">
                <h3>今日页面展示</h3>
                <p>
                  同一目录达到指定数量的变化文件或变化子目录后，在“今日”中折叠为目录组。
                </p>
                <label className="threshold-setting-row">
                  <span className="threshold-setting-copy">
                    <strong>目录聚合阈值</strong>
                    <small>可设置 2–100，默认 5 项</small>
                  </span>
                  <span className="threshold-setting-control">
                    <input
                      aria-label="目录聚合阈值"
                      max="100"
                      min="2"
                      onChange={(event) =>
                        setDirectoryGroupThreshold(event.currentTarget.value)
                      }
                      step="1"
                      type="number"
                      value={directoryGroupThreshold}
                    />
                    <span aria-hidden="true">项</span>
                  </span>
                </label>
              </div>
              <div className="settings-block-actions">
                <button
                  type="button"
                  className="button primary"
                  onClick={saveScanRules}
                >
                  保存扫描范围
                </button>
              </div>
            </section>
          </div>

          <div
            id="settings-panel-services"
            className="settings-category-panel"
            aria-labelledby="settings-category-services"
            hidden={activeCategory !== "services"}
          >
            <section
              className="settings-block"
              aria-labelledby="services-title"
            >
              <div>
                <h2 id="services-title">连接服务</h2>
                <p>
                  {isMac
                    ? "凭据保存在 macOS 钥匙串中，界面只显示掩码。"
                    : "凭据保存在 Windows 凭据管理器中，界面只显示掩码。"}
                </p>
              </div>
              <article className="service-card">
                <div className="service-name">
                  <span className="service-icon" aria-hidden="true">
                    <ControlIcon name="search" size={18} />
                  </span>
                  <div>
                    <h3>{isMac ? "本地文件索引" : "本地 NTFS 索引器"}</h3>
                    {isMac ? (
                      <p>从设置中允许的工作文件夹发现本机文件。</p>
                    ) : (
                      <>
                        <p>内置服务使用 NTFS 元数据和变更日志发现工作文件。</p>
                        <p>无需启动或安装 Everything。</p>
                      </>
                    )}
                  </div>
                </div>
                <p
                  className={
                    ntfsIndexer?.available
                      ? "service-state ready"
                      : "service-state"
                  }
                >
                  {isMac
                    ? (ntfsIndexer?.message ?? "正在检查索引状态…")
                    : ntfsIndexer?.available
                      ? "索引服务已连接"
                      : "索引服务待安装"}
                </p>
              </article>
              <FeedbackScope active={activeCategory === "services"}>
                <ModelProviderSettingsSection commands={commands} />
              </FeedbackScope>
              <article className="service-card openai-card">
                <div className="service-name">
                  <span className="service-icon" aria-hidden="true">
                    <ControlIcon name="sliders" size={18} />
                  </span>
                  <div>
                    <h3>TypeSafe AI / JEV</h3>
                    <p>用于自动评估可安全解析的新文档是否值得进入知识库。</p>
                  </div>
                </div>
                <div className="service-form">
                  <label>
                    <input
                      type="checkbox"
                      checked={jevEnabled}
                      disabled={
                        jevSaving ||
                        !jevSaved ||
                        !commands.setJevEvaluationEnabled
                      }
                      onChange={async (event) => {
                        const enabled = event.currentTarget.checked;
                        setJevSaving(true);
                        try {
                          setJevEnabled(
                            await commands.setJevEvaluationEnabled!(enabled),
                          );
                        } catch (error) {
                          serviceFeedback(
                            typeof error === "string"
                              ? error
                              : "无法保存价值评估开关。",
                            "error",
                          );
                        } finally {
                          setJevSaving(false);
                        }
                      }}
                    />
                    启用 JEV 价值评估
                  </label>
                  {!jevSaved && (
                    <small>保存服务地址和 API Key 后可启用评估。</small>
                  )}
                  <label>
                    Base URL
                    <input
                      aria-label="JEV Base URL"
                      value={jevBaseUrl}
                      onChange={(event) =>
                        setJevBaseUrl(event.currentTarget.value)
                      }
                    />
                  </label>
                  <label>
                    API Key
                    <input
                      aria-label="JEV API Key"
                      type="password"
                      value={jevApiKey}
                      placeholder={
                        jevSaved ? jevSaved.apiKeyMask : "填写后可测试"
                      }
                      onChange={(event) =>
                        setJevApiKey(event.currentTarget.value)
                      }
                    />
                  </label>
                  <div className="service-actions">
                    <button
                      type="button"
                      className="button outline"
                      onClick={() => void testService("jev")}
                      disabled={!jevBaseUrl || !jevApiKey}
                    >
                      测试连接
                    </button>
                    <button
                      type="button"
                      className="button primary"
                      onClick={() => void saveJev()}
                      disabled={!jevBaseUrl || !jevApiKey}
                    >
                      保存 JEV
                    </button>
                  </div>
                </div>
              </article>
              <article className="service-card openai-card">
                <div className="service-name">
                  <span className="service-icon" aria-hidden="true">
                    <ControlIcon name="layers" size={18} />
                  </span>
                  <div>
                    <h3>RAGFlow</h3>
                    <p>用于选择已有问答机器人并检索知识库。</p>
                  </div>
                </div>
                <div className="service-form">
                  <label>
                    Base URL
                    <input
                      aria-label="RAGFlow Base URL"
                      value={ragflowBaseUrl}
                      placeholder="http://ragflow.example.com"
                      onChange={(event) =>
                        setRagflowBaseUrl(event.currentTarget.value)
                      }
                    />
                  </label>
                  <label>
                    API Key
                    <input
                      aria-label="RAGFlow API Key"
                      type="password"
                      value={ragflowApiKey}
                      placeholder={
                        ragflowSaved ? ragflowSaved.apiKeyMask : "填写后可测试"
                      }
                      onChange={(event) =>
                        setRagflowApiKey(event.currentTarget.value)
                      }
                    />
                  </label>
                  <div className="service-actions">
                    <button
                      type="button"
                      className="button outline"
                      onClick={() => void testService("ragflow")}
                      disabled={!ragflowBaseUrl || !ragflowApiKey}
                    >
                      测试连接
                    </button>
                    <button
                      type="button"
                      className="button primary"
                      onClick={saveRagflow}
                      disabled={!ragflowBaseUrl || !ragflowApiKey}
                    >
                      保存 RAGFlow
                    </button>
                  </div>
                </div>
              </article>
            </section>
          </div>

          <div
            id="settings-panel-value"
            className="settings-category-panel"
            aria-labelledby="settings-category-value"
            hidden={activeCategory !== "value"}
          >
            <section
              className="settings-block value-settings-block"
              aria-labelledby="value-title"
            >
              <div>
                <h2 id="value-title">价值评估</h2>
                <button
                  type="button"
                  className="button secondary"
                  onClick={() => setActiveCategory("services")}
                >
                  配置 JEV 服务与开关
                </button>
                <p>定义 JEV 判断文件长期知识价值的说明、分级和有价值阈值。</p>
              </div>
              <div className="jev-policy-form value-policy-card">
                <div className="jev-policy-heading">
                  <h3>评估标准</h3>
                  <p>
                    JEV
                    按从低到高的分级给出分数；达到阈值的文件会标记为“有价值”。
                  </p>
                </div>
                <label>
                  JEV 评估说明
                  <textarea
                    aria-label="JEV 评估说明"
                    value={jevInstructions}
                    rows={4}
                    onChange={(event) =>
                      setJevInstructions(event.currentTarget.value)
                    }
                  />
                </label>
                <label>
                  JEV 分级标准
                  <textarea
                    aria-label="JEV 分级标准"
                    value={jevCriteria}
                    rows={7}
                    onChange={(event) =>
                      setJevCriteria(event.currentTarget.value)
                    }
                  />
                  <span>每行一个等级，按价值从低到高排列（2—10 项）。</span>
                </label>
                <label className="jev-threshold-field">
                  JEV 价值阈值
                  <input
                    aria-label="JEV 价值阈值"
                    type="number"
                    min="0"
                    max={Math.max(
                      0,
                      jevCriteria.split(/\r?\n/).filter((line) => line.trim())
                        .length - 1,
                    )}
                    step="0.1"
                    value={jevThreshold}
                    onChange={(event) =>
                      setJevThreshold(event.currentTarget.value)
                    }
                  />
                </label>
                <button
                  type="button"
                  className="button primary"
                  onClick={() => void saveJevPolicy()}
                >
                  保存评估标准
                </button>
              </div>
            </section>
          </div>

          <div
            id="settings-panel-summary"
            className="settings-category-panel"
            aria-labelledby="settings-category-summary"
            hidden={activeCategory !== "summary"}
          >
            <FeedbackScope active={activeCategory === "summary"}>
              <SummarySettingsSection commands={commands} />
            </FeedbackScope>
          </div>

          <div
            id="settings-panel-factory"
            className="settings-category-panel"
            aria-labelledby="settings-category-factory"
            hidden={activeCategory !== "factory"}
          >
            <FeedbackScope active={activeCategory === "factory"}>
              <FactorySettingsSection />
            </FeedbackScope>
          </div>

          <div
            id="settings-panel-studio"
            className="settings-category-panel"
            aria-labelledby="settings-category-studio"
            hidden={activeCategory !== "studio"}
          >
            <FeedbackScope active={activeCategory === "studio"}>
              <StudioSettingsSection />
            </FeedbackScope>
          </div>

          <div
            id="settings-panel-codex"
            className="settings-category-panel"
            aria-labelledby="settings-category-codex"
            hidden={activeCategory !== "codex"}
          >
            <section
              className="settings-block codex-settings-block"
              aria-labelledby="codex-settings-title"
            >
              <div>
                <h2 id="codex-settings-title">Codex 工作</h2>
                <p>管理本机 Codex 检测状态、默认模型和推理强度。</p>
              </div>
              <FeedbackScope active={activeCategory === "codex"}>
                <CodexSettingsSection
                  commands={commands}
                  onRecheck={onRecheckCodex}
                />
              </FeedbackScope>
            </section>
          </div>
        </div>
      </div>
    </section>
  );
}
