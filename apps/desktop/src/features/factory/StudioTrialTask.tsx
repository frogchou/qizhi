import { useRef, useState } from "react";
import { InteractionFields, interactionResponse } from "./InteractionFields";
import { trialText } from "./StudioTestReport";
import { stateName } from "./factory-model";
import { type TaskDetail, type TaskInteraction } from "./factory-model";
import {
  downloadStudioArtifact,
  pickStudioUploads,
  studioRequest,
  type StudioUpload,
} from "./studio-client";

type Action = (run: () => Promise<void>, message: string) => Promise<void>;

export function StudioTrialUploads({
  uploads,
  change,
  act,
}: {
  uploads: StudioUpload[];
  change: (files: StudioUpload[]) => void;
  act: Action;
}) {
  return (
    <div>
      <button
        className="ui-action"
        onClick={() =>
          void act(async () => {
            const picked = await pickStudioUploads();
            const next = [...uploads];
            for (const item of picked)
              if (item.upload && !next.some((v) => v.id === item.upload?.id))
                next.push(item.upload);
            change(next);
            const failed = picked.filter((v) => !v.upload);
            if (failed.length)
              throw Error(
                failed
                  .map((v) => v.displayName + "：" + (v.error || "上传失败"))
                  .join("、")
                  .slice(0, 180),
              );
          }, "")
        }
      >
        上传本地附件
      </button>
      {uploads.map((v) => (
        <p key={v.id}>
          {v.displayName}{" "}
          <button
            className="ui-action"
            onClick={() => change(uploads.filter((u) => u.id !== v.id))}
          >
            移除
          </button>
        </p>
      ))}
    </div>
  );
}

function Reply({
  trialId,
  question,
  act,
  refresh,
}: {
  trialId: string;
  question: TaskInteraction;
  act: Action;
  refresh: () => Promise<void>;
}) {
  const [entries, setEntries] = useState<Record<string, string>>({});
  const [uploads, setUploads] = useState<StudioUpload[]>([]);
  const retry = useRef<{ fingerprint: string; id: string } | undefined>(
    undefined,
  );
  const schema = question.responseSchema;
  return (
    <section className="assembly-question">
      <h3>{question.title}</h3>
      <p>{question.prompt}</p>
      {schema && (
        <>
          <InteractionFields
            schema={schema}
            entries={entries}
            busy={false}
            onChange={(key, value) =>
              setEntries((old) => ({ ...old, [key]: value }))
            }
          />
          <StudioTrialUploads uploads={uploads} change={setUploads} act={act} />
          <button
            className="ui-action"
            disabled={schema.required?.some((key) => !entries[key]?.trim())}
            onClick={() =>
              void act(async () => {
                const response = interactionResponse(schema, entries);
                const body = { response, inputIds: uploads.map((v) => v.id) };
                const fingerprint = JSON.stringify(body);
                if (retry.current?.fingerprint !== fingerprint)
                  retry.current = { fingerprint, id: crypto.randomUUID() };
                await studioRequest({
                  operation: "respond",
                  id: trialId,
                  interactionId: question.id,
                  body: { ...body, requestId: retry.current.id },
                });
                await refresh();
              }, "已提交答复。")
            }
          >
            提交答复并继续
          </button>
        </>
      )}
    </section>
  );
}

export function StudioTrialTask({
  trialId,
  detail,
  act,
  refresh,
}: {
  trialId: string;
  detail: TaskDetail;
  act: Action;
  refresh: () => Promise<void>;
}) {
  const [stopping, setStopping] = useState(false);
  return (
    <section className="platform-fields" aria-label="试跑工单">
      <h3>试跑工单</h3>
      <p>
        {trialText(detail.task.goal)} · {stateName(detail.task.state)}
      </p>
      {detail.delivery?.answers?.map((answer) => (
        <section key={answer.nodeKey}>
          <h4>{trialText(answer.title, detail.task.goal)}</h4>
          <p className="platform-answer">
            {trialText(answer.body, detail.task.goal)}
          </p>
        </section>
      ))}
      {detail.artifacts?.map((artifact) => (
        <button
          key={artifact.id}
          className="ui-action"
          onClick={() =>
            void act(async () => {
              await downloadStudioArtifact(
                trialId,
                artifact.id,
                artifact.fileName,
              );
            }, "")
          }
        >
          下载 {artifact.fileName}
        </button>
      ))}
      {detail.interactions
        ?.filter((q) => q.state === "pending")
        .map((q) => (
          <Reply
            key={q.id}
            trialId={trialId}
            question={q}
            act={act}
            refresh={refresh}
          />
        ))}
      {![
        "stopped",
        "accepted",
        "completed",
        "failed",
        "cancelled",
        "archived",
        "awaiting_review",
        "interrupted",
        "planning_failed",
      ].includes(detail.task.state) &&
        (stopping ? (
          <div className="studio-actions">
            <button className="ui-action" onClick={() => setStopping(false)}>
              取消
            </button>
            <button
              className="ui-action"
              onClick={() =>
                void act(async () => {
                  await studioRequest({
                    operation: "stop",
                    id: trialId,
                    body: {},
                  });
                  setStopping(false);
                  await refresh();
                }, "已请求停止试跑。")
              }
            >
              确认停止试跑
            </button>
          </div>
        ) : (
          <button className="ui-action" onClick={() => setStopping(true)}>
            停止试跑
          </button>
        ))}
    </section>
  );
}
