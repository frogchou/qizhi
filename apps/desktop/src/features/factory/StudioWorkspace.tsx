import { useCallback, useEffect, useId, useRef, useState } from "react";
import { AssemblyNavigation, type StudioTab } from "./AssemblyNavigation";
import { ControlIcon } from "../../components/ControlIcon";
import { factoryErrorMessage } from "./factory-client";
import { type TaskDetail, stateName } from "./factory-model";
import { StudioTrialTask, StudioTrialUploads } from "./StudioTrialTask";
import { StudioConversation } from "./StudioConversation";
import { StudioTestReport, trialText } from "./StudioTestReport";
import { trialBlock, type AssemblyRun } from "./assembly-model";
import { StudioAgentManager } from "./StudioAgentManager";
import {
  studioRequest,
  type StudioAgent,
  type StudioVersion,
  type StudioUpload,
  type StudioTarget,
} from "./studio-client";
import "./studio-platform.css";

type Trial = {
  trialId: string;
  state: string;
  readyForPromotion?: boolean;
  run?: AssemblyRun;
};
type Release = { status?: string; state?: string; releaseStatus?: string };

export function StudioWorkspace({
  active,
  endpoint,
  onSettings,
  initialTarget,
}: {
  active: boolean;
  endpoint: string;
  onSettings: () => void;
  initialTarget?: StudioTarget;
}) {
  const [items, setItems] = useState<StudioAgent[]>([]);
  const [selected, setSelected] = useState("");
  const [catalogueReady, setCatalogueReady] = useState(false);
  const [conversationVisit, setConversationVisit] = useState(0);
  const [targetToCreate, setTargetToCreate] = useState<StudioTarget>();
  const [tab, setTab] = useState<StudioTab>("manage");
  const [goal, setGoal] = useState("");
  const [feedback, setFeedback] = useState("");
  const [revisionPrompt, setRevisionPrompt] = useState("");
  const [syncError, setSyncError] = useState("");
  const readSequence = useRef(0);
  const selectionSequence = useRef(0);
  const [digest, setDigest] = useState("");
  const [trialRecord, setTrial] = useState<
    Trial & { agentId: string; selectedDigest: string }
  >();
  const [release, setRelease] = useState<Release>();
  const [task, setTask] = useState<TaskDetail>();
  const [uploads, setUploads] = useState<StudioUpload[]>([]);
  const [trialMode, setTrialMode] = useState("standalone");
  const [busy, setBusy] = useState(false);
  const actionLock = useRef(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const trialRequest = useRef<{ fingerprint: string; id: string } | undefined>(
    undefined,
  );
  const id = useId();
  const pendingTarget = useRef(initialTarget);
  const agent = items.find((item) => item.agentId === selected);
  const version = digest
    ? agent?.versions.find((item) => item.packageDigest === digest)
    : agent?.versions[0];
  const selectedDigest = version?.packageDigest;
  const trial =
    trialRecord?.agentId === selected &&
    trialRecord.selectedDigest === selectedDigest
      ? trialRecord
      : undefined;
  const trialId = trial?.trialId ?? version?.trialId;
  const linkedTrialId =
    trial?.run?.packageDigest &&
    trial.run.packageDigest !== version?.packageDigest
      ? undefined
      : trialId;
  const reviewId = trial?.run?.reviewId;
  const receiptReady =
    !!linkedTrialId &&
    trial?.readyForPromotion === true &&
    trial.run?.packageDigest === version?.packageDigest &&
    !syncError;
  const reviewBlock =
    !trial || !task
      ? "正在读取本次试跑和验收记录。"
      : syncError
        ? "请先重新读取最新试跑记录。"
        : trial.state === "accepted"
          ? "本次试跑已认可。"
          : trial.state !== "awaiting_review"
            ? "当前状态为「" +
              stateName(trial.state) +
              "」，需等试跑进入待人工验收。"
            : !reviewId ||
                task.task.state !== "awaiting_review" ||
                reviewId !== task.currentReviewId ||
                !trial.run ||
                !Array.isArray(trial.run.assertions)
              ? "正在等待本轮验收记录，请稍后刷新。"
              : trial.run.packageDigest !== version?.packageDigest
                ? "试跑对应的封存版本与所选记录不同。"
                : trialBlock(trial.run)?.message;
  const list = useCallback(async () => {
    const response = await studioRequest<{ items: StudioAgent[] }>({
      operation: "list",
    });
    if (
      !Array.isArray(response?.items) ||
      response.items.some(
        (v) =>
          !v || typeof v.agentId !== "string" || !Array.isArray(v.versions),
      )
    )
      throw Error("装配平台返回的项目目录无效。");
    return response.items;
  }, []);
  const refresh = useCallback(async () => setItems(await list()), [list]);
  useEffect(() => {
    if (!active) return;
    let current = true;
    void list().then(
      (next) => {
        if (!current) return;
        setItems(next);
        setCatalogueReady(true);
        setError("");
        const target = pendingTarget.current;
        if (target) {
          pendingTarget.current = undefined;
          const project = next.find((v) => v.agentId === target.agentId);
          if (project) {
            choose(project);
            setTab("assemble");
          } else {
            setTargetToCreate(target);
            setTab("manage");
          }
        }
      },
      (e) => {
        if (current) {
          setError(factoryErrorMessage(e));
          setCatalogueReady(true);
        }
      },
    );
    return () => {
      current = false;
    };
  }, [active, list]);
  function choose(item?: StudioAgent) {
    selectionSequence.current++;
    readSequence.current++;
    setSyncError("");
    setRevisionPrompt("");
    setSelected(item?.agentId ?? "");
    setConversationVisit((visit) => visit + 1);
    setGoal("");
    setFeedback("");
    setDigest(item?.versions[0]?.packageDigest ?? "");
    setTrial(undefined);
    setRelease(undefined);
    setUploads([]);
    setTask(undefined);
    setTrialMode("standalone");
    setNotice("");
    setError("");
    trialRequest.current = undefined;
  }
  function chooseVersion(v: StudioVersion) {
    selectionSequence.current++;
    readSequence.current++;
    setSyncError("");
    setRevisionPrompt("");
    setDigest(v.packageDigest);
    setTrial(undefined);
    setRelease(undefined);
    setTask(undefined);
    setUploads([]);
    setGoal("");
    setFeedback("");
    setNotice("");
    setError("");
    trialRequest.current = undefined;
  }
  async function action(run: () => Promise<void>, message: string) {
    if (actionLock.current) return;
    const visit = selectionSequence.current;
    actionLock.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await run();
      if (selectionSequence.current === visit) setNotice(message);
    } catch (e) {
      if (selectionSequence.current === visit) setError(factoryErrorMessage(e));
    } finally {
      actionLock.current = false;
      setBusy(false);
    }
  }
  function startTrial() {
    if (!version) return;
    void action(async () => {
      const inputIds = uploads.map((u) => u.id);
      const fingerprint = JSON.stringify([
        selected,
        version.packageDigest,
        goal,
        inputIds,
        trialMode,
      ]);
      if (trialRequest.current?.fingerprint !== fingerprint)
        trialRequest.current = { fingerprint, id: crypto.randomUUID() };
      const result = await studioRequest<Trial>({
        operation: "trial",
        id: selected,
        body: {
          packageDigest: version.packageDigest,
          goal,
          requestId: trialRequest.current.id,
          trialMode,
          inputIds,
        },
      });
      if (!result?.trialId)
        throw Error("装配平台未返回试跑编号，请刷新版本记录。");
      setTrial({
        ...result,
        agentId: selected,
        selectedDigest: version.packageDigest,
      });
      setGoal("");
      setTask(undefined);
      setUploads([]);
      trialRequest.current = undefined;
      setItems(await list());
    }, "已提交试跑。");
  }
  const refreshTrial = useCallback(async () => {
    if (!trialId || !selectedDigest) return;
    const ticket = ++readSequence.current;
    const [result, detail] = await Promise.all([
      studioRequest<Trial>({ operation: "trialDetail", id: trialId }),
      studioRequest<TaskDetail>({ operation: "task", id: trialId }),
    ]);
    if (ticket !== readSequence.current) return;
    if (result?.trialId !== trialId || !detail?.task)
      throw Error("装配平台返回的试跑记录无效。");
    setTrial({ ...result, agentId: selected, selectedDigest });
    setTask(detail);
    setSyncError("");
    return result;
  }, [trialId, selected, selectedDigest]);
  useEffect(() => {
    if (!active || tab !== "test" || !trialId) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      let delay = 3500;
      try {
        const next = await refreshTrial();
        if (
          next &&
          [
            "accepted",
            "failed",
            "stopped",
            "cancelled",
            "rejected",
            "interrupted",
          ].includes(next.state)
        )
          return;
        if (next?.state === "awaiting_review") delay = 12000;
      } catch (e) {
        if (alive) setSyncError(factoryErrorMessage(e));
        delay = 6000;
      }
      if (alive) timer = setTimeout(poll, delay);
    };
    void poll();
    return () => {
      alive = false;
      clearTimeout(timer);
      readSequence.current++;
    };
  }, [active, tab, trialId, refreshTrial]);
  function submitReview(useReceipt: boolean) {
    if (!selectedDigest || (useReceipt && !receiptReady)) return;
    const visit = selectionSequence.current;
    void action(async () => {
      const result = await studioRequest<Release>({
        operation: "release",
        id: selected,
        body: useReceipt
          ? { trialId: linkedTrialId }
          : {
              packageDigest: selectedDigest,
              submissionMode: "manual_review",
              ...(linkedTrialId && { trialId: linkedTrialId }),
            },
      });
      if (selectionSequence.current === visit) setRelease(result);
      setItems(await list());
    }, "已提交工厂发布审核。");
  }
  if (!active) return null;
  return (
    <section className="fc assembly-studio" aria-label="智能体装配">
      <div className="studio-shell" data-conversation={tab === "assemble"}>
        <header className="studio-header">
          <h1>智能体装配</h1>
          <button
            type="button"
            className="ui-action ui-quiet studio-connection"
            title={endpoint}
            onClick={onSettings}
          >
            <ControlIcon name="sliders" /> 装配连接设置
          </button>
        </header>
        <AssemblyNavigation id={id} tab={tab} onSelect={setTab} />
        <section
          className={
            tab === "assemble"
              ? "studio-assembly-panel"
              : tab === "manage"
                ? "studio-management-panel"
                : "platform-panel"
          }
          id={id + "-panel-" + tab}
          role="tabpanel"
          aria-labelledby={id + "-tab-" + tab}
        >
          {tab === "manage" ? (
            <StudioAgentManager
              items={items}
              loading={busy || !catalogueReady}
              onRefresh={refresh}
              onOpen={(item, nextTab = "assemble") => {
                choose(item);
                setTab(nextTab);
              }}
              initialCreate={targetToCreate}
              onConsumedTarget={() => setTargetToCreate(undefined)}
            />
          ) : (
            <>
              <div className="studio-command">
                <label className="assembly-field studio-draft">
                  装配项目
                  <select
                    value={selected}
                    disabled={busy}
                    onChange={(e) =>
                      choose(items.find((v) => v.agentId === e.target.value))
                    }
                  >
                    <option value="">
                      {tab === "assemble" ? "新建装配对话" : "选择项目"}
                    </option>
                    {items.map((v) => (
                      <option key={v.agentId} value={v.agentId}>
                        {v.displayName} · {v.agentId}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              {tab === "assemble" && (
                <StudioConversation
                  key={conversationVisit}
                  initialMessage={revisionPrompt}
                  agent={agent}
                  busy={busy || !catalogueReady}
                  act={action}
                  refresh={refresh}
                  onCreated={(item) => {
                    setItems((old) => [
                      item,
                      ...old.filter((v) => v.agentId !== item.agentId),
                    ]);
                    setSelected(item.agentId);
                  }}
                  onTest={(candidate) => {
                    chooseVersion(candidate);
                    setTab("test");
                  }}
                />
              )}
              {tab === "test" && !agent && <p>请选择要测试的装配项目。</p>}
            </>
          )}
          {tab === "test" && (
            <fieldset disabled={busy} className="platform-fields">
              {tab === "test" &&
                agent &&
                (!version ? (
                  <p>此项目尚无可测试的版本。</p>
                ) : (
                  <>
                    <label>
                      生成记录
                      <select
                        className="ui-field"
                        value={version.packageDigest}
                        onChange={(e) => {
                          const next = agent.versions.find(
                            (v) => v.packageDigest === e.target.value,
                          );
                          if (next) chooseVersion(next);
                        }}
                      >
                        {agent.versions.map((v) => (
                          <option key={v.packageDigest} value={v.packageDigest}>
                            {v.version} · {v.packageDigest.slice(0, 12)} ·{" "}
                            {v.state}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      测试需求
                      <textarea
                        className="ui-field"
                        value={goal}
                        onChange={(e) => setGoal(e.target.value)}
                      />
                    </label>
                    <label>
                      试跑方式
                      <select
                        className="ui-field"
                        value={trialMode}
                        onChange={(e) => setTrialMode(e.target.value)}
                      >
                        <option value="standalone">独立工单</option>
                        <option value="test_transaction">测试事务</option>
                      </select>
                    </label>
                    <StudioTrialUploads
                      uploads={uploads}
                      change={setUploads}
                      act={action}
                    />
                    <button
                      className="ui-action"
                      disabled={!goal.trim()}
                      onClick={startTrial}
                    >
                      启动试跑
                    </button>
                    {trialId && (
                      <>
                        <p>试跑编号 {trialId}</p>
                        {trial && <p>{stateName(trial.state)}</p>}
                        <button
                          className="ui-action"
                          onClick={() =>
                            void action(async () => {
                              await refreshTrial();
                            }, "已读取试跑状态。")
                          }
                        >
                          查看试跑结果
                        </button>
                        {syncError && (
                          <p role="alert">
                            同步暂时失败，正在重试。{syncError}
                          </p>
                        )}
                        {task && (
                          <StudioTestReport detail={task} run={trial?.run} />
                        )}
                        {task && (
                          <StudioTrialTask
                            key={trialId}
                            trialId={trialId}
                            detail={task}
                            act={action}
                            refresh={async () => {
                              await refreshTrial();
                            }}
                          />
                        )}
                        <label>
                          验收意见
                          <textarea
                            className="ui-field"
                            value={feedback}
                            onChange={(e) => setFeedback(e.target.value)}
                          />
                        </label>
                        <div className="studio-actions">
                          <button
                            className="ui-action"
                            disabled={!!reviewBlock}
                            aria-describedby={id + "-review-gate"}
                            onClick={() =>
                              void action(async () => {
                                if (reviewBlock || !reviewId) return;
                                try {
                                  await studioRequest({
                                    operation: "accept",
                                    id: trialId,
                                    body: {
                                      feedback,
                                      reviewId,
                                    },
                                  });
                                } catch (e) {
                                  await refreshTrial();
                                  throw e;
                                }
                                setItems(await list());
                                await refreshTrial();
                              }, "已认可试跑结果。")
                            }
                          >
                            认可试跑结果
                          </button>
                        </div>
                        <p id={id + "-review-gate"} role="status">
                          {reviewBlock ||
                            "请核对实际交付和逐项依据，然后认可本轮结果。"}
                        </p>
                        {task && (
                          <button
                            type="button"
                            className="ui-action"
                            onClick={() => {
                              const report = trial?.run;
                              const issues = [
                                ...(report?.assertions ?? [])
                                  .filter((a) => !a.passed)
                                  .map((a) => a.name),
                                ...(report?.deliveryGaps ?? []).map(
                                  (g) => g.summary,
                                ),
                              ];
                              const notes = [feedback, ...issues]
                                .filter(Boolean)
                                .map((s) => trialText(s, task.task.goal));
                              setRevisionPrompt(
                                "请优化版本 " +
                                  version.version +
                                  "（" +
                                  version.packageDigest.slice(0, 12) +
                                  "），参考试跑 " +
                                  trialId +
                                  "。" +
                                  (notes.length
                                    ? "\n" + notes.join("\n")
                                    : "\n我的修改意见："),
                              );
                              setConversationVisit((n) => n + 1);
                              setTab("assemble");
                            }}
                          >
                            带着测试意见返回装配
                          </button>
                        )}
                      </>
                    )}
                    <section aria-label="工厂发布审核">
                      <p id={id + "-factory-review"}>
                        {receiptReady
                          ? "本次提审将附上已认可的试跑回执。"
                          : linkedTrialId
                            ? "本次提审将保留实际试跑状态和验收结果。"
                            : "此版本没有关联试跑，可直接提审。"}
                        工厂审核人独立决定是否上线。
                      </p>
                      <button
                        type="button"
                        className="ui-action ui-primary"
                        aria-describedby={id + "-factory-review"}
                        onClick={() => submitReview(receiptReady)}
                      >
                        提交工厂发布审核
                      </button>
                      {receiptReady && (
                        <button
                          type="button"
                          className="ui-action ui-quiet"
                          onClick={() => submitReview(false)}
                        >
                          改为人工提审
                        </button>
                      )}
                    </section>
                    {(version.releaseStatus || release) && (
                      <div>
                        <p>
                          工厂发布状态{" "}
                          {stateName(
                            release?.releaseStatus ??
                              release?.status ??
                              release?.state ??
                              version.releaseStatus,
                          )}
                        </p>
                        <button
                          className="ui-action"
                          onClick={() =>
                            void action(async () => {
                              const visit = selectionSequence.current;
                              const result = await studioRequest<Release>({
                                operation: "releaseDetail",
                                id: selected,
                                version: version.version,
                              });
                              if (selectionSequence.current === visit)
                                setRelease(result);
                            }, "已读取发布状态。")
                          }
                        >
                          刷新发布状态
                        </button>
                      </div>
                    )}
                  </>
                ))}
            </fieldset>
          )}
          {busy && <p role="status">正在处理…</p>}
          {notice && <p role="status">{notice}</p>}
          {error && <p role="alert">{error}</p>}
        </section>
      </div>
    </section>
  );
}
