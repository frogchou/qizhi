import { useEffect, useId, useRef, useState } from "react";
import { ControlIcon } from "../../components/ControlIcon";
import { AssemblyBrief } from "./AssemblyBrief";
import { factoryErrorMessage } from "./factory-client";
import { stateName } from "./factory-model";
import { StudioDraftEditor } from "./StudioDraftEditor";
import { StudioCandidateFiles } from "./StudioCandidateFiles";
import {
  StudioProjectTools,
  StudioCandidateImport,
} from "./StudioProjectTools";
import { StudioDraftResources } from "./StudioDraftResources";
import {
  studioRequest,
  type StudioAgent,
  type StudioAgentDetail,
  type StudioDraft,
} from "./studio-client";

type Operation = {
  operationId: string;
  kind?: "message" | "generate";
  state: "queued" | "running" | "completed" | "failed";
  message?: string;
  packageDigest?: string;
  progress?: { state: string; message: string; createdAt: string }[];
};
type Props = {
  initialMessage?: string;
  initialBaseDigest?: string;
  agent?: StudioAgent;
  busy: boolean;
  act: (
    run: () => Promise<void>,
    message: string | (() => string),
  ) => Promise<void>;
  refresh: () => Promise<void>;
  onCreated: (agent: StudioAgent) => void;
  onUpgrade: (digest: string, version: string) => void;
};

async function readProject(id: string) {
  const project = await studioRequest<StudioAgentDetail>({
    operation: "agentDetail",
    id,
  });
  if (
    project?.agentId !== id ||
    !Array.isArray(project.messages) ||
    !project.draft ||
    typeof project.draft.canGenerate !== "boolean" ||
    !Number.isSafeInteger(project.revision)
  )
    throw Error("无法读取最新装配对话，请重试。");
  return project;
}

function DraftPreview({ draft }: { draft?: StudioDraft }) {
  const config = draft?.config;
  const criteria = Array.isArray(config?.criteria)
    ? config.criteria.filter(
        (v): v is string => typeof v === "string" && !!v.trim(),
      )
    : [];
  return (
    <>
      {draft?.state === "stale" && (
        <p>项目已更新。请再发一条消息，根据当前版本调整草稿。</p>
      )}
      {draft?.pendingRequirement ? (
        <div className="studio-pending-requirement">
          <strong>草稿已保存，有一项要求待确认</strong>
          <p>{draft.pendingRequirement.requirement}</p>
          <p>{draft.pendingRequirement.reason}</p>
        </div>
      ) : draft?.question ? (
        <p>{draft.question}</p>
      ) : null}
      {config ? (
        <dl className="studio-plan-facts">
          {(
            [
              ["displayName", "名称"],
              ["capability", "能力标识"],
              ["description", "职责"],
              ["workflow", "工作流程"],
            ] as const
          ).map(([key, label]) =>
            typeof config[key] === "string" && config[key].trim() ? (
              <div key={key} data-field={key}>
                <dt>{label}</dt>
                <dd>{config[key]}</dd>
              </div>
            ) : null,
          )}
          {criteria.length > 0 && (
            <div>
              <dt>验收要求</dt>
              <dd>
                <ul>
                  {criteria.map((text, i) => (
                    <li key={i}>{text}</li>
                  ))}
                </ul>
              </dd>
            </div>
          )}
        </dl>
      ) : (
        !draft?.question &&
        !draft?.pendingRequirement && (
          <p className="live-subtle">
            发送工作描述后，在这里查看并确认装配草稿。
          </p>
        )
      )}
    </>
  );
}

export function StudioConversation({
  initialMessage,
  initialBaseDigest,
  agent,
  busy,
  act,
  refresh,
  onCreated,
  onUpgrade,
}: Props) {
  const agentId = agent?.agentId;
  const [detail, setDetail] = useState<StudioAgentDetail>();
  const [readError, setReadError] = useState("");
  const [retryNeedsRead, setRetryNeedsRead] = useState(false);
  const [revisionRead, setRevisionRead] = useState(0);
  const [reply, setReply] = useState(initialMessage ?? "");
  const [pendingFiles, setPendingFiles] =
    useState<import("./StudioProjectFiles").PendingUpload>();
  const [baseChoice, setBaseChoice] = useState<string | undefined>(
    initialBaseDigest,
  );
  const [requested, setRequested] = useState<Operation & { version: string }>();
  const [observed, setObserved] = useState<Operation>();
  const [pollError, setPollError] = useState("");
  const newProjectId = useRef<string | undefined>(undefined);
  const retry = useRef<
    { signature: string; body: Record<string, unknown> } | undefined
  >(undefined);
  const localOperation =
    requested?.version === agent?.version ? requested : undefined;
  const id =
    localOperation?.operationId ??
    (detail?.version === agent?.version
      ? detail?.latestOperationId
      : undefined);
  const operation =
    observed?.operationId === id && observed ? observed : localOperation;
  const pending = Boolean(
    id && operation?.state !== "completed" && operation?.state !== "failed",
  );
  const base = baseChoice ?? detail?.draft.basePackageDigest ?? "";
  const latestDigest = agent?.versions[0]?.packageDigest ?? "";
  const baseDigest = baseChoice === "" ? latestDigest : base;
  const sameBase =
    baseChoice === undefined ||
    (baseChoice || latestDigest) ===
      (detail?.draft.basePackageDigest || latestDigest);
  const current =
    !!detail &&
    !!agent &&
    detail.version === agent.version &&
    detail.revision >= agent.revision &&
    !readError &&
    !retryNeedsRead;
  const canGenerate = !!(
    current &&
    detail.draft.canGenerate &&
    sameBase &&
    !pendingFiles &&
    !busy &&
    !pollError &&
    !pending &&
    !reply.trim()
  );
  const draftBodyId = useId();
  const [folded, setFolded] = useState(false);
  const progressRef = useRef<HTMLDetailsElement>(null);
  const generationId =
    localOperation?.kind === "generate"
      ? localOperation.operationId
      : undefined;
  useEffect(() => {
    if (generationId)
      progressRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [generationId]);
  const [editing, setEditing] = useState<StudioAgentDetail>();
  const versions =
    detail && agent && detail.revision > agent.revision
      ? detail.versions
      : (agent?.versions ?? []);

  useEffect(() => {
    if (!agentId) return;
    let here = true;
    void readProject(agentId)
      .then((project) => {
        if (here) {
          setDetail(project);
          setReadError("");
          setRetryNeedsRead(false);
        }
      })
      .catch((e) => {
        if (here) setReadError(factoryErrorMessage(e));
      });
    return () => {
      here = false;
    };
  }, [agentId, agent?.version, agent?.revision, revisionRead]);

  useEffect(() => {
    if (!id || !agentId) return;
    const projectId = agentId;
    let here = true;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const result = await studioRequest<Operation>({
          operation: "operationDetail",
          id,
        });
        if (!here) return;
        if (
          result?.operationId !== id ||
          !["queued", "running", "completed", "failed"].includes(result.state)
        )
          throw Error("装配进度回执无效。");
        if (result.state === "completed" || result.state === "failed") {
          setObserved(result);
          const updated = await readProject(projectId);
          if (!here) return;
          setDetail(updated);
          setReadError("");
          await refresh();
          if (!here) return;
        } else {
          timer = setTimeout(() => void poll(), 1800);
        }
        setObserved(result);
        setPollError("");
      } catch (e) {
        if (here) {
          setPollError(factoryErrorMessage(e));
          timer = setTimeout(() => void poll(), 4000);
        }
      }
    }
    void poll();
    return () => {
      here = false;
      clearTimeout(timer);
    };
  }, [id, agentId, refresh]);

  function enqueue(command: "message" | "generate") {
    const message = reply.trim();
    if (
      command === "message"
        ? !message || busy || pending || (agent && !current)
        : !canGenerate
    )
      return;
    void act(async () => {
      let project = detail;
      if (!agent) {
        newProjectId.current ??= "agent-" + crypto.randomUUID();
        const agentId = newProjectId.current;
        try {
          project = await studioRequest<StudioAgentDetail>({
            operation: "create",
            body: {
              agentId,
              displayName: Array.from(message.split(/\r?\n/)[0])
                .slice(0, 30)
                .join(""),
              description: message,
              version: "1.0.0",
            },
          });
        } catch (createError) {
          // A transport retry may follow a successful create with a lost receipt.
          try {
            project = await readProject(agentId);
          } catch {
            throw createError;
          }
        }
        if (project?.agentId !== agentId) throw Error("装配平台未返回新项目。");
        onCreated(project);
      }
      if (!project) throw Error("请先重新读取当前装配对话。");
      if (command === "message" && pendingFiles) {
        project = { ...project, revision: await pendingFiles.upload() };
        retry.current = undefined;
      }
      const signature = JSON.stringify([
        project.agentId,
        command,
        message,
        baseDigest,
        command === "generate" ? project.revision : undefined,
      ]);
      if (retry.current?.signature !== signature) {
        retry.current = {
          signature,
          body: {
            revision: project.revision,
            requestId: crypto.randomUUID(),
            ...(command === "message"
              ? {
                  message,
                  ...(baseDigest ? { basePackageDigest: baseDigest } : {}),
                }
              : {}),
          },
        };
      }
      let operation: Operation;
      try {
        operation = await studioRequest<Operation>({
          operation: command,
          id: project.agentId,
          body: retry.current.body,
        });
      } catch (e) {
        if (
          /\bHTTP 409\b|版本冲突|草稿已更新|项目已更新|请刷新后重试/.test(
            factoryErrorMessage(e),
          )
        ) {
          retry.current = undefined;
          setRetryNeedsRead(true);
        }
        setRevisionRead((n) => n + 1);
        throw e;
      }
      if (!operation?.operationId) throw Error("装配平台未返回操作编号。");
      retry.current = undefined;
      setFolded(command === "generate");
      setRequested({ ...operation, kind: command, version: project.version });
      setRevisionRead((n) => n + 1);
      if (command === "message") setReply("");
    }, "");
  }

  return (
    <div className="studio-assembly-layout studio-platform-conversation">
      <AssemblyBrief
        active
        initialBrief={
          detail && !detail.messages.length ? (agent?.description ?? "") : ""
        }
        messages={detail?.messages ?? []}
        reply={reply}
        locked={busy || pending}
        canSubmit={!busy && !pending && (!agent || current)}
        pending={
          pending
            ? operation?.kind === "generate"
              ? "正在生成智能体…"
              : "装配助手正在回复…"
            : undefined
        }
        readStatus={
          agent && !detail ? readError || "正在读取装配对话…" : undefined
        }
        onReply={setReply}
        onSubmit={() => enqueue("message")}
        submitLabel={pendingFiles ? "上传资料并发送" : "发送消息"}
      />
      <div className="studio-configuration">
        {agent ? (
          <fieldset className="platform-fields" disabled={busy || pending}>
            <StudioProjectTools
              agent={agent}
              draft={detail?.draft}
              materialPaths={detail?.materialPaths}
              onPendingFiles={setPendingFiles}
              basePackageDigest={baseDigest || undefined}
              act={act}
              refresh={refresh}
            />
          </fieldset>
        ) : (
          <p className="studio-project-hint">
            发送首条消息创建项目后，即可选择中台能力、上传智能体资料。
          </p>
        )}
        {editing && (
          <StudioDraftEditor
            project={editing}
            onClose={() => setEditing(undefined)}
            onSaved={() => {
              setEditing(undefined);
              setFolded(false);
              setRevisionRead((n) => n + 1);
              void act(refresh, "草稿已保存，请重新生成以应用修改。");
            }}
          />
        )}
        <section
          className="studio-card studio-platform-plan"
          aria-label="装配草稿"
        >
          <header className="studio-card-title">
            <h2>
              {detail?.draft.config ? (
                <button
                  type="button"
                  aria-label={folded ? "展开草稿" : "收起草稿"}
                  className="studio-fold-draft"
                  aria-expanded={!folded}
                  aria-controls={draftBodyId}
                  onClick={() => setFolded((v) => !v)}
                >
                  <ControlIcon name="layers" size={19} />
                  装配草稿
                  <ControlIcon name="chevron" size={16} />
                </button>
              ) : (
                "装配草稿"
              )}
            </h2>
            <div className="studio-plan-actions">
              {detail?.draft.canGenerate && (
                <button
                  type="button"
                  className="ui-action"
                  disabled={!current || busy || pending}
                  onClick={() => setEditing(detail)}
                >
                  编辑草稿
                </button>
              )}
              {detail?.draft.canGenerate && (
                <button
                  type="button"
                  className="ui-action ui-primary"
                  disabled={!canGenerate}
                  onClick={() => enqueue("generate")}
                >
                  确认草稿并生成
                </button>
              )}
            </div>
          </header>
          {pendingFiles && (
            <p role="status">
              发送消息将一并上传所选资料。直接生成前请先确认上传或取消选择。
            </p>
          )}
          {folded && detail?.draft.config && (
            <div className="studio-fold-summary">
              {detail.displayName} · v{detail.version}
            </div>
          )}
          <div id={draftBodyId} hidden={folded && !!detail?.draft.config}>
            {!!detail?.materialPaths?.length && (
              <div className="studio-material-summary">
                <ControlIcon name="paperclip" size={15} />
                <span>生成时参考 {detail.materialPaths.length} 份资料</span>
                <span title={detail.materialPaths.join("\n")}>
                  {detail.materialPaths.join("、")}
                </span>
              </div>
            )}
            <DraftPreview draft={detail?.draft} />

            {detail?.draft.config && (
              <StudioDraftResources draft={detail.draft} agent={detail} />
            )}
          </div>
          {!sameBase && <p>已切换基线版本，请向装配助手发送本次修改要求。</p>}

          {operation?.state === "failed" && operation.kind !== "generate" && (
            <p role="alert">{operation.message || "装配未完成，请重试。"}</p>
          )}
          {(readError || pollError) && (
            <div role="alert">
              {readError || pollError}{" "}
              <button
                type="button"
                className="ui-action"
                onClick={() => setRevisionRead((n) => n + 1)}
              >
                重新读取
              </button>
            </div>
          )}
        </section>

        {operation?.kind === "generate" && (
          <details
            key={operation.operationId}
            ref={progressRef}
            data-state={operation.state}
            className="studio-card studio-progress"
            open={operation.state === "failed"}
          >
            <summary>
              <strong>
                生成进度{" "}
                <span className="studio-progress-state">
                  {stateName(operation.state)}
                </span>
              </strong>
              <span className="studio-progress-message" role="status">
                {operation.message ||
                  {
                    queued: "等待装配服务接收请求",
                    running: "正在生成智能体，请展开查看阶段记录。",
                    completed:
                      "生成完成，可以查看文件、下载 ZIP 或发布到中台。",
                    failed: "生成未完成，请检查最后一条阶段记录后重试。",
                  }[operation.state]}
              </span>
            </summary>
            <ol>
              {operation.progress?.map((entry, i) => (
                <li key={i} data-state={entry.state}>
                  <time dateTime={entry.createdAt}>
                    {new Date(entry.createdAt).toLocaleTimeString("zh-CN", {
                      hour12: false,
                    })}
                  </time>
                  <span>{entry.message}</span>
                </li>
              ))}
            </ol>
            <small>生成记录 · {operation.operationId}</small>
          </details>
        )}
        {agent && versions.length > 0 && (
          <StudioCandidateFiles
            key={
              agent.agentId +
              ":" +
              versions[0].packageDigest +
              ":" +
              (operation?.packageDigest ?? "")
            }
            agentId={agent.agentId}
            versions={versions}
            initialDigest={
              localOperation && operation?.packageDigest
                ? operation.packageDigest
                : versions[0].packageDigest
            }
            project={agent}
            busy={busy || pending}
            onUpgrade={onUpgrade}
            refresh={refresh}
          />
        )}
        {agent && (
          <details className="studio-card studio-platform-tools">
            <summary>版本与候选包</summary>
            <fieldset className="platform-fields" disabled={busy || pending}>
              {agent.versions.length > 0 && (
                <label>
                  生成基于的候选版本
                  <select
                    className="ui-field"
                    value={base}
                    onChange={(e) => setBaseChoice(e.target.value)}
                  >
                    <option value="">最近生成的候选版本</option>
                    {agent.versions.map((v) => (
                      <option key={v.packageDigest} value={v.packageDigest}>
                        {v.version} · {v.packageDigest.slice(0, 12)}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <StudioCandidateImport
                agent={agent}
                act={act}
                refresh={refresh}
              />
            </fieldset>
          </details>
        )}
      </div>
    </div>
  );
}
