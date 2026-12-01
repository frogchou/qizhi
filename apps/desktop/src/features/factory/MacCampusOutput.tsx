import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import ReactMarkdown from "react-markdown";
import { factoryApi } from "./factory-client";
import { Modal, useAction } from "./FactoryControls";
import { errorText } from "./factory-model";
import type { projectCampusTask } from "./mac-campus-model";

type Output = ReturnType<typeof projectCampusTask>["outputs"][number];
type FilePreview =
  | { kind: "text" | "slides"; body: string }
  | { kind: "archive"; names: string[]; total: number };
type Preview =
  | FilePreview
  | { kind: "image"; url: string }
  | { kind: "error"; message: string };

function previewFormat(fileName: string, mediaType?: string | null) {
  const mime = mediaType?.split(";", 1)[0].trim().toLowerCase();
  const extension = fileName.split(".").pop()?.toLowerCase() ?? "";
  if (mime === "image/png" || extension === "png") return "png";
  if (mime === "application/zip" || extension === "zip") return "zip";
  if (
    mime ===
      "application/vnd.openxmlformats-officedocument.presentationml.presentation" ||
    extension === "pptx"
  )
    return "slides";
  if (mime === "text/markdown" || ["md", "markdown"].includes(extension))
    return "markdown";
  if (
    mime?.startsWith("text/") ||
    mime === "application/json" ||
    ["txt", "json", "csv", "tsv", "log", "html", "css", "js"].includes(
      extension,
    )
  )
    return "text";
  return null;
}

function OutputText({ body, markdown }: { body: string; markdown: boolean }) {
  return markdown ? (
    <ReactMarkdown skipHtml disallowedElements={["a", "img"]} unwrapDisallowed>
      {body}
    </ReactMarkdown>
  ) : (
    <pre>{body || "文件内容为空。"}</pre>
  );
}

export function MacCampusOutput({
  output,
  taskId,
  live,
  onClose,
}: {
  output: Output;
  taskId: string;
  live: boolean;
  onClose: () => void;
}) {
  const download = useAction();
  const { artifactId, title } = output;
  const format = previewFormat(title, output.mediaType);
  const [preview, setPreview] = useState<Preview>();

  useEffect(() => {
    if (!live || !artifactId || !format) return;
    const controller = new AbortController();
    let url: string | undefined;
    async function load(id: string) {
      if (controller.signal.aborted) return;
      try {
        if (format === "png") {
          const image = await factoryApi.previewPng(
            taskId,
            id,
            controller.signal,
          );
          if (controller.signal.aborted) return;
          url = URL.createObjectURL(image);
          setPreview({ kind: "image", url });
        } else {
          const file = await invoke<FilePreview>(
            "factory_preview_campus_file",
            {
              taskId,
              artifactId: id,
              kind: format === "markdown" ? "text" : format,
            },
          );
          if (!controller.signal.aborted) setPreview(file);
        }
      } catch (error) {
        if (!controller.signal.aborted)
          setPreview({ kind: "error", message: errorText(error) });
      }
    }
    queueMicrotask(() => void load(artifactId));
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [artifactId, format, live, taskId]);

  return (
    <div className="mac-campus-artifact">
      <Modal title={title} closeDisabled={download.busy} onClose={onClose}>
        <div className="mac-campus-artifact-info">
          <p>{output.revision ? "版本 " + output.revision : "版本未记录"}</p>
          {live && artifactId && (
            <button
              type="button"
              className="ui-action ui-primary"
              disabled={download.busy}
              onClick={() =>
                void download.run(async () =>
                  (await factoryApi.download(taskId, artifactId, title))
                    ? "文件已保存。"
                    : undefined,
                )
              }
            >
              {download.busy ? "正在下载…" : "下载文件"}
            </button>
          )}
        </div>
        <div className="mac-campus-artifact-content">
          {output.body !== null ? (
            <OutputText
              body={output.body}
              markdown={output.format === "markdown"}
            />
          ) : !artifactId || !live ? (
            <p>此成果仅记录了文件名称。</p>
          ) : !format ? (
            <p>此格式暂不支持预览，可下载原文件查看。</p>
          ) : !preview ? (
            <p role="status">正在读取成果预览…</p>
          ) : preview.kind === "error" ? (
            <p role="alert">{preview.message}</p>
          ) : preview.kind === "image" ? (
            <img
              src={preview.url}
              alt={title}
              onError={() =>
                setPreview({
                  kind: "error",
                  message: "归档图片无法显示，可下载原文件查看。",
                })
              }
            />
          ) : preview.kind === "archive" ? (
            <>
              <p>
                压缩包目录 · {preview.total} 项
                {preview.total > preview.names.length &&
                  `（显示前 ${preview.names.length} 项）`}
              </p>
              <ul aria-label="压缩包目录">
                {preview.names.map((name, index) => (
                  <li key={index}>{name}</li>
                ))}
              </ul>
            </>
          ) : (
            <>
              {preview.kind === "slides" && (
                <p>幻灯片文字预览 · 原版式可下载查看</p>
              )}
              <OutputText
                body={preview.body}
                markdown={format === "markdown"}
              />
            </>
          )}
        </div>
      </Modal>
    </div>
  );
}
