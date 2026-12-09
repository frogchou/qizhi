import { useState } from "react";
import { useRequestId } from "./assembly-model";
import {
  FactoryAttachments,
  useFactoryAttachments,
} from "./FactoryAttachments";
import { ReadNotice, useAction } from "./FactoryControls";
import { useFactoryRead } from "./factory-feed";
import { factoryApi } from "./factory-client";
import { InteractionFields, interactionResponse } from "./InteractionFields";
import { DeliveryFiles } from "./FactoryDelivery";
import type { TaskDetail, TaskInteraction } from "./factory-model";

export function FactoryInteraction({
  taskId,
  question,
  artifacts = [],
  stale,
  onChange,
}: {
  taskId: string;
  question: TaskInteraction;
  artifacts?: TaskDetail["artifacts"];
  stale: boolean;
  onChange: () => void;
}) {
  const path =
    `/v1/tasks/${encodeURIComponent(taskId)}/interactions/${encodeURIComponent(question.id)}` as const;
  const read = useFactoryRead<TaskInteraction>(
    question.responseSchema ? null : path,
    0,
  );
  const schema = question.responseSchema ?? read.data?.responseSchema;
  const [entries, setEntries] = useState<Record<string, string>>({}),
    [submitted, setSubmitted] = useState(false);
  const attachments = useFactoryAttachments(),
    request = useRequestId(),
    action = useAction(onChange);
  const fileAction = useAction();
  const busy = stale || submitted || action.busy || attachments.busy;
  return (
    <form
      className="assembly-question"
      onSubmit={(e) => {
        e.preventDefault();
        if (!schema || busy) return;
        void action.run(async () => {
          const response = interactionResponse(schema, entries);
          const inputIds = await attachments.resolveIds();
          const body = { response, ...(inputIds.length ? { inputIds } : {}) };
          await factoryApi.post(`${path}/respond`, body, {
            idempotencyKey: request.forPayload(body),
          });
          request.confirmed();
          setSubmitted(true);
          return "已交给中台继续处理。";
        });
      }}
    >
      <h3>{question.title}</h3>
      <p>{question.prompt}</p>
      {artifacts.length > 0 && (
        <section className="live-question-files" aria-label="本轮待确认文件">
          <strong>待确认文件 · {artifacts.length}</strong>
          <DeliveryFiles
            taskId={taskId}
            artifacts={artifacts}
            busy={fileAction.busy}
            onDownload={(file) => {
              void fileAction.run(async () =>
                (await factoryApi.download(taskId, file.id, file.fileName))
                  ? "已保存 " + file.fileName
                  : "已取消保存",
              );
            }}
          />
        </section>
      )}
      <ReadNotice read={read} />
      {schema && (
        <InteractionFields
          schema={schema}
          entries={entries}
          busy={busy}
          onChange={(key, value) =>
            setEntries((old) => ({ ...old, [key]: value }))
          }
        />
      )}
      {schema && (
        <>
          <FactoryAttachments attachments={attachments} disabled={busy} />
          <button
            className="ui-action ui-primary"
            disabled={
              busy ||
              Boolean(attachments.failures.length) ||
              schema.required?.some((k) => !entries[k]?.trim())
            }
          >
            提交答复并继续
          </button>
        </>
      )}
    </form>
  );
}
