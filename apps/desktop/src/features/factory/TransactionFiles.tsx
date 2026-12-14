import { useState } from "react";
import { Empty, Modal, ReadNotice, useAction } from "./FactoryControls";
import { useFactoryRead } from "./factory-feed";
import { factoryApi } from "./factory-client";
import { bytes } from "./factory-model";
import { transactionRoot } from "./factory-routes";
import {
  type Detail,
  type TransactionDirectory,
  type TransactionTask,
  versionOf,
} from "./transaction-data";

type FileInfo = { id: string; sizeBytes: number; mediaType: string };
type TaskFiles = {
  inputs: (FileInfo & { displayName: string; canClassify?: boolean })[];
  artifacts: (FileInfo & { fileName: string })[];
};

export function TransactionFiles({
  item,
  task,
  revision,
  disabled,
  dirs,
  close,
  onSaved,
}: {
  item: Detail;
  task: TransactionTask;
  revision: number;
  disabled: boolean;
  dirs: TransactionDirectory[];
  close: () => void;
  onSaved: () => void;
}) {
  const read = useFactoryRead<TaskFiles>(
    `${transactionRoot}/${item.id}/files/${task.id}`,
    revision,
  );
  const [classifying, setClassifying] = useState("");
  const download = useAction();
  const classify = useAction(onSaved);
  const busy = download.busy || classify.busy;
  const blocked = disabled || busy || !!read.error;
  const files = read.data;
  function fileRow(
    kind: "inputs" | "artifacts",
    file: FileInfo,
    name: string,
    canClassify = false,
  ) {
    return (
      <article className="tx-file" key={file.id}>
        <div>
          <strong>{name}</strong>
          <small>{bytes(file.sizeBytes)}</small>
        </div>
        <div className="fc-actions">
          {canClassify && item.status === "active" && !!dirs.length && (
            <button
              className="ui-action ui-quiet ui-small"
              disabled={blocked}
              onClick={() => setClassifying(file.id)}
            >
              归入目录
            </button>
          )}
          <button
            className="ui-action ui-small"
            aria-label={"下载 " + name}
            disabled={blocked}
            onClick={() =>
              void download.run(async () => {
                await factoryApi.downloadTransactionFile(
                  item.id,
                  task.id,
                  kind,
                  file.id,
                  name,
                );
              })
            }
          >
            下载
          </button>
        </div>
        {canClassify &&
          item.status === "active" &&
          classifying === file.id &&
          !!dirs.length && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (blocked) return;
                const directory = new FormData(e.currentTarget).get(
                  "directory",
                );
                void classify.run(async () => {
                  await factoryApi.post(
                    `${transactionRoot}/${item.id}/materials`,
                    {
                      taskId: task.id,
                      inputId: file.id,
                      directory,
                      ...versionOf(item),
                    },
                  );
                  setClassifying("");
                  return "已归入资料目录。";
                });
              }}
            >
              <label>
                目标资料目录
                <select name="directory" required>
                  {dirs.map((dir) => (
                    <option key={dir.path} value={dir.path}>
                      {dir.path} · {dir.purpose}
                    </option>
                  ))}
                </select>
              </label>
              <div className="fc-actions">
                <button
                  type="button"
                  className="ui-action ui-quiet ui-small"
                  disabled={busy}
                  onClick={() => setClassifying("")}
                >
                  取消
                </button>
                <button
                  className="ui-action ui-primary ui-small"
                  disabled={blocked}
                >
                  确认归类
                </button>
              </div>
            </form>
          )}
      </article>
    );
  }
  return (
    <Modal title="工单资料" closeDisabled={busy} onClose={close}>
      <div className="tx-files">
        <p className="tx-copy">{task.goal}</p>
        <p className="tx-hint">
          上传的附件和生成的文件会自动共享给事务参与人。
        </p>
        <ReadNotice read={{ ...read, data: read.error ? null : files }} />
        {files && !read.error && (
          <>
            <h3>上传附件 · {files.inputs.length}</h3>
            {files.inputs.map((file) =>
              fileRow("inputs", file, file.displayName, file.canClassify),
            )}
            {!files.inputs.length && <Empty>暂无附件</Empty>}
            <h3>生成文件 · {files.artifacts.length}</h3>
            {files.artifacts.map((file) =>
              fileRow("artifacts", file, file.fileName),
            )}
            {!files.artifacts.length && <Empty>暂无生成文件</Empty>}
          </>
        )}
      </div>
    </Modal>
  );
}
