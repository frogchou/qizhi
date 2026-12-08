import { useEffect, useRef, useState } from "react";
import { ControlIcon } from "../../components/ControlIcon";
import { AssemblyBrief } from "./AssemblyBrief";
import { factoryErrorMessage } from "./factory-client";
import { stateName } from "./factory-model";
import { StudioProjectFiles } from "./StudioProjectFiles";
import { StudioCandidateFiles } from "./StudioCandidateFiles";
import { StudioProjectTools } from "./StudioProjectTools";
import { StudioDraftResources } from "./StudioDraftResources";
import {
  studioRequest,
  type StudioAgent,
  type StudioAgentDetail,
  type StudioDraft,
  type StudioVersion,
} from "./studio-client";

type Operation = {
  operationId: string;
  kind?: "message" | "generate";
  state: "queued" | "running" | "completed" | "failed";
  message?: string;
  packageDigest?: string;
};
type Props = {
  initialMessage?: string;
  agent?: StudioAgent;
  busy: boolean;
  act: (run: () => Promise<void>, message: string) => Promise<void>;
  refresh: () => Promise<void>;
  onCreated: (agent: StudioAgent) => void;
  onTest: (version: StudioVersion) => void;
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
              ["description", "职责"],
              ["workflow", "工作流程"],
              ["capability", "能力标识"],
            ] as const
          ).map(([key, label]) =>
            typeof config[key] === "string" && config[key].trim() ? (
              <div key={key}>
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
  agent,
  busy,
  act,
  refresh,
  onCreated,
  onTest,
}: Props) {
  const agentId = agent?.agentId;
  const [detail, setDetail] = useState<StudioAgentDetail>();
  const [readError, setReadError] = useState("");
  const [retryNeedsRead, setRetryNeedsRead] = useState(false);
  const [revisionRead, setRevisionRead] = useState(0);
  const [reply, setReply] = useState(initialMessage ?? "");
  const [baseChoice, setBaseChoice] = useState<string>();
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
    !busy &&
    !pollError &&
    !pending &&
    !reply.trim()
  );
  const candidate = (detail?.versions ?? agent?.versions)?.find(
    (v) => v.packageDigest === operation?.packageDigest,
  );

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
        submitLabel="发送消息"
      />
      <div className="studio-configuration">
        <section
          className="studio-card studio-platform-plan"
          aria-label="装配草稿"
        >
          <header className="studio-card-title">
            <ControlIcon name="layers" size={19} />
            <h2>装配草稿</h2>
            <div className="studio-plan-actions">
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
              {candidate && operation?.state === "completed" && (
                <button
                  type="button"
                  className="ui-action"
                  onClick={() => onTest(candidate)}
                >
                  测试生成版本
                </button>
              )}
            </div>
          </header>
          <DraftPreview draft={detail?.draft} />
          {detail?.draft.config && (
            <StudioDraftResources draft={detail.draft} agent={detail} />
          )}
          {!sameBase && <p>已切换基线版本，请向装配助手发送本次修改要求。</p>}
          {operation?.kind === "generate" && (
            <p role="status">
              生成进度 {stateName(operation.state)}
              {operation.state !== "failed" && operation.message
                ? " · " + operation.message
                : ""}
            </p>
          )}
          {operation?.state === "failed" && (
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
        {agent && (
          <StudioCandidateFiles
            key={agent.agentId}
            agentId={agent.agentId}
            versions={detail?.versions ?? agent.versions}
          />
        )}
        {agent && (
          <details className="studio-card studio-platform-tools">
            <summary>项目资料、资源与版本</summary>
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
              <StudioProjectFiles
                key={agent.agentId + ":" + baseDigest}
                agentId={agent.agentId}
                basePackageDigest={baseDigest || undefined}
                refresh={refresh}
                act={act}
              />
              <StudioProjectTools
                key={agent.agentId + ":" + agent.revision}
                agent={agent}
                draft={detail?.draft}
                refresh={refresh}
                act={act}
              />
            </fieldset>
          </details>
        )}
      </div>
    </div>
  );
}
