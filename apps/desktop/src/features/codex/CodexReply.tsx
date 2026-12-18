import { useMemo } from "react";
import ReactMarkdown, { defaultUrlTransform } from "react-markdown";
import remarkGfm from "remark-gfm";
import { fromMarkdown } from "mdast-util-from-markdown";
import type { CodexArtifact } from "../../lib/tauri";

export type ReplyFiles = {
  projectId: string | null;
  artifacts: CodexArtifact[];
  open: (relativePath: string) => void;
  reveal: (relativePath: string) => void;
};

const citationPrefix = "#qizhi-codex-file-";

export function prepareReply(text: string) {
  const paths: string[] = [];
  if (!text.includes("codex-file-citation{"))
    return { markdown: text, copy: text, paths };

  // Only ordinary prose may introduce a citation. The source offsets preserve
  // Windows separators and Markdown punctuation inside the quoted filename.
  const ranges: [number, number][] = [];
  type Node = {
    type: string;
    children?: Node[];
    position?: { start: { offset?: number }; end: { offset?: number } };
  };
  function collect(node: Node) {
    if (node.type === "link" || node.type === "linkReference") return;
    if (
      node.type === "text" &&
      node.position?.start.offset !== undefined &&
      node.position.end.offset !== undefined
    )
      ranges.push([node.position.start.offset, node.position.end.offset]);
    node.children?.forEach(collect);
  }
  collect(fromMarkdown(text));
  const directive =
    /:{1,2}codex-file-citation\{((?:[^{}"'\r\n]|"[^"\r\n]*"|'[^'\r\n]*')*)\}/g;
  let markdown = "",
    copy = "",
    last = 0,
    range = 0;
  for (const match of text.matchAll(directive)) {
    const start = match.index!;
    while (range < ranges.length && ranges[range][1] <= start) range++;
    if (!ranges[range] || ranges[range][0] > start) continue;
    const attrs = [
      ...match[1].matchAll(/(?:^|\s)([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g),
    ];
    const attr = attrs.find((a) => a[1] === "path");
    const path = attr?.[2] ?? attr?.[3];
    if (!path) continue;
    const preceding = text.slice(last, start);
    markdown += preceding + "[文件](" + citationPrefix + paths.length + ")";
    copy += preceding + path;
    paths.push(path);
    last = start + match[0].length;
  }
  return {
    markdown: markdown + text.slice(last),
    copy: copy + text.slice(last),
    paths,
  };
}

function filePath(value: string, decode: boolean) {
  let path = value;
  if (decode) {
    try {
      path = decodeURIComponent(path);
    } catch {
      return "";
    }
  }
  return path
    .replace(/^file:\/\/(?=\/)/i, "")
    .replace(/^\/(?=[A-Za-z]:\/)/, "")
    .replace(/\\/g, "/")
    .replace(/\/{2,}/g, "/")
    .replace(/^\.\//, "");
}

function resolveArtifact(path: string, files: ReplyFiles) {
  if (!files.projectId || /(?:^|\/)\.\.(?:\/|$)/.test(path)) return;
  let relative = path;
  const windows =
    /^\/?[A-Za-z]:\//.test(path) || /^\/\/|^\/\?\/[A-Za-z]:\//.test(path);
  if (windows || path.startsWith("/")) {
    const marker = "/codex-projects/" + files.projectId + "/workspace/";
    const index = (windows ? path.toLowerCase() : path).lastIndexOf(
      windows ? marker.toLowerCase() : marker,
    );
    if (index < 0) return;
    relative = path.slice(index + marker.length);
  }
  const candidates = files.artifacts.filter(
    (a) => a.projectId === files.projectId,
  );
  const normalize = (p: string) => p.replace(/\\/g, "/");
  const exact = candidates.find((a) => normalize(a.relativePath) === relative);
  if (exact || !windows) return exact;
  const matches = candidates.filter(
    (a) => normalize(a.relativePath).toLowerCase() === relative.toLowerCase(),
  );
  return matches.length === 1 ? matches[0] : undefined;
}

export function CodexReply({
  text,
  files,
}: {
  text: string;
  files: ReplyFiles;
}) {
  const reply = useMemo(() => prepareReply(text), [text]);
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      urlTransform={(url, key) =>
        key === "href" && resolveArtifact(filePath(url, true), files)
          ? url
          : defaultUrlTransform(url)
      }
      components={{
        table: ({ children }) => (
          <div
            className="codex-table-scroll"
            role="region"
            aria-label="回复表格"
            tabIndex={0}
          >
            <table>{children}</table>
          </div>
        ),
        a: ({ href, children, title }) => {
          const index = href?.startsWith(citationPrefix)
            ? href.slice(citationPrefix.length)
            : "";
          const citation = /^\d+$/.test(index)
            ? reply.paths[Number(index)]
            : undefined;
          const path = filePath(citation ?? href ?? "", citation === undefined);
          const artifact = resolveArtifact(path, files);
          if (!artifact && citation === undefined)
            return (
              <a href={href} title={title}>
                {children}
              </a>
            );
          const label = artifact?.relativePath ?? path;
          const name = label.split(/[/\\]/).pop() || label;
          const descriptiveLabel =
            citation === undefined &&
            typeof children === "string" &&
            children !== name &&
            !children.includes("/") &&
            !children.includes("\\");
          return (
            <span className="codex-reply-file">
              {descriptiveLabel && <span>{children}</span>}
              <strong title={label}>{name}</strong>
              {artifact ? (
                <span className="codex-reply-file-actions">
                  <button
                    type="button"
                    onClick={() => files.open(artifact.relativePath)}
                  >
                    打开文件
                  </button>
                  <button
                    type="button"
                    onClick={() => files.reveal(artifact.relativePath)}
                  >
                    打开文件夹
                  </button>
                </span>
              ) : (
                <small title={citation}>当前项目未找到此文件</small>
              )}
            </span>
          );
        },
      }}
    >
      {reply.markdown}
    </ReactMarkdown>
  );
}
