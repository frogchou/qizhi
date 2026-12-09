import { draftPath } from "./assembly-model";
import { hasControls, validRelativeFilePath } from "./skill-files";

export type ProjectFile = {
  path: string;
  bytes: number;
  sha256: string;
  kind: "input" | "source";
};
export type ProjectWorkspace = {
  draftId: string;
  revision: number;
  location: string;
  candidateId: string | null;
  files: ProjectFile[];
  importRoots: string[];
};
export type SkippedFile = { path: string; reason: string };
export type ProjectImport =
  { files: { path: string; content: string }[] } | { serverPath: string };
export type ImportReceipt = ProjectWorkspace & { skipped?: SkippedFile[] };
export const projectPath = (id: string) =>
  `${draftPath(id)}/workspace` as const;

export function validWorkspace(
  value: ProjectWorkspace | null | undefined,
  id: string,
): value is ProjectWorkspace {
  return Boolean(
    value &&
    value.draftId === id &&
    Number.isSafeInteger(value.revision) &&
    value.revision >= 1 &&
    typeof value.location === "string" &&
    value.location &&
    (value.candidateId === null || typeof value.candidateId === "string") &&
    Array.isArray(value.importRoots) &&
    value.importRoots.every((root) => typeof root === "string" && root) &&
    Array.isArray(value.files) &&
    value.files.every(
      (file) =>
        file &&
        (file.kind === "input" || file.kind === "source") &&
        typeof file.path === "string" &&
        file.path.startsWith(file.kind === "input" ? "inputs/" : "agent/") &&
        validProjectPath(file.path.slice(file.path.indexOf("/") + 1)) &&
        typeof file.sha256 === "string" &&
        /^[\da-f]{64}$/i.test(file.sha256) &&
        Number.isSafeInteger(file.bytes) &&
        file.bytes >= 0,
    ),
  );
}

function validProjectPath(path: string) {
  const parts = path.split("/");
  return (
    validRelativeFilePath(path, 200) &&
    parts.length <= 16 &&
    parts.every((part) => part.trim() === part)
  );
}

export function serverDirectory(root: string, subdirectory: string) {
  // The selected root comes from the control plane, which may run on Linux or Windows.
  const windows = /^(?:[a-z]:[\\/]|\\\\[^\\]+\\[^\\]+)/i.test(root);
  if (!root.startsWith("/") && !windows)
    throw Error("请选择中台允许导入的根目录。");
  const normalize = (value: string) =>
    windows ? value.replace(/\\/g, "/") : value;
  const base = normalize(root).replace(/\/+$/, "");
  const entry = normalize(subdirectory.trim());
  const selectedRoot =
    !base || /^[a-z]:$/i.test(base) ? root : root.replace(/[\\/]+$/, "");
  if (!entry) return selectedRoot;
  const value = entry.replace(/\/+$/, "");
  const key = (value: string) => (windows ? value.toLowerCase() : value);
  if (key(value) === key(base)) return selectedRoot;
  const relative = key(value).startsWith(key(base + "/"))
    ? value.slice(base.length + 1)
    : value;
  if (!validProjectPath(relative))
    throw Error("请填写所选根目录内的子目录，路径中不能包含上级目录。");
  const joined = base + "/" + relative;
  return windows && root.includes("\\") ? joined.replace(/\//g, "\\") : joined;
}

const maxFiles = 32;
const maxFileBytes = 64 * 1024;
const maxInputBytes = 192 * 1024;
const generated = new Set([
  "node_modules",
  "bower_components",
  "vendor",
  "dist",
  "build",
  "out",
  "target",
  "coverage",
  "__pycache__",
  "venv",
  "site-packages",
  "cache",
  "tmp",
]);
const privateName =
  /(?:^|[._ -])(?:credentials?|secrets?|passwords?|passwd|private[._-]?keys?|client[._-]?secret|service[._-]?account|kubeconfig)(?:[._ -]|$)/i;
const privateFile =
  /^(?:env|_netrc|id_(?:rsa|dsa|ecdsa|ed25519|xmss).*|(?:authorized_keys|known_hosts|keychain|keystore|htpasswd)(?:\..*)?|(?:auth|tokens?|api[-_]?keys?)(?:$|\.(?:json|ya?ml|toml|ini|conf|cfg|txt|csv|tsv|properties)))$|\.(?:pem|p8|p12|pfx|pkcs12|key|jks|keychain|kdbx?|keytab|gpg|tfstate|ppk)$/i;
const binary =
  /\.(?:7z|zip|gz|tar|bz2|xz|rar|exe|dll|so|dylib|wasm|bin|class|pyc|pyo|o|obj|pdf|docx?|xlsx?|pptx?|png|jpe?g|gif|webp|bmp|ico|tiff?|avif|mp[34]|mov|wav|ogg|woff2?|ttf|otf|sqlite3?|db|parquet|npy|safetensors|onnx|lock)$/i;
const textExtension =
  /\.(?:mdx?|markdown|txt|rst|adoc|html?|css|s[ac]ss|less|svg|xml|json[cl5]?|ya?ml|toml|ini|cfg|conf|properties|csv|tsv|sql|graphql|proto|tsx?|jsx?|m[ct]s|c[mt]s|[cm]js|vue|svelte|pyi?|sh|bash|zsh|fish|ps[md]?1|cmd|bat|go|rs|rb|php|java|kts?|swift|scala|c|h|cc|cpp|cxx|hpp|cs|fs|r|lua|dart|jl|exs?|erl|clj|tf|hcl|tex|diff|patch|jinja2?|j2|tmpl|tpl|mustache|hbs|ejs|env|example|sample|template)$/i;
const textName =
  /^(?:readme|license|licence|notice|changelog|authors|copying|makefile|dockerfile|containerfile|gemfile|rakefile|procfile|justfile|cmakelists\.txt)(?:[.-].*)?$/i;
const safeDotfile =
  /^(?:\.gitignore|\.gitattributes|\.editorconfig|\.dockerignore|\.env(?:\.[^.]+)*\.(?:example|sample|template|dist))$/i;

function skipByName(path: string, file: File, studio = false) {
  const parts = path.split("/");
  if (!validProjectPath(path)) return "相对路径无效或层级过深";
  const dirs = parts.slice(0, -1).map((part) => part.toLowerCase());
  const name = parts[parts.length - 1];
  if (
    dirs.some((part) => generated.has(part)) ||
    /^(?:package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml)$|\.min\.(?:js|css)$|\.map$/i.test(
      name,
    )
  )
    return "依赖、缓存或构建文件";
  if (
    dirs.some(
      (part, i) =>
        privateName.test(part) ||
        (part.startsWith(".") &&
          part !== ".github" &&
          !(
            [".agents", ".codex", ".claude"].includes(part) &&
            dirs[i + 1] === "skills"
          )),
    )
  )
    return "隐藏目录或凭据目录";
  if (
    !(
      studio &&
      /^(?:\.env(?:\.[\w-]+)*|[^.][^/]*\.(?:json|ya?ml|ini|conf|cfg|env|toml|properties|txt))$/i.test(
        name,
      )
    ) &&
    (((name.startsWith(".") || /\.env(?:\.|$)/i.test(name)) &&
      !safeDotfile.test(name)) ||
      privateFile.test(name) ||
      privateName.test(name))
  )
    return "隐藏文件或可能含有凭据";
  if (file.size > maxFileBytes) return "单个文件超过 64 KiB";
  if (
    binary.test(name) ||
    /^(?:audio|video|font)\//.test(file.type) ||
    (file.type.startsWith("image/") && file.type !== "image/svg+xml")
  )
    return "二进制或生成文件";
  return "";
}

function safePlaceholder(value: string): boolean {
  if (
    !value ||
    /^(?:\$\{[\w.]+\}|\$[\w.]+|%[\w.]+%|\{\{[\w. -]+\}\}|\$\{\{[\w. -]+\}\}|<[^<>]+>|\*+|x{3,}|change[-_]?me|replace[-_]?me|your[-_][\w-]+|example|placeholder|dummy|redacted)$/i.test(
      value,
    )
  )
    return true;
  const fallback = /^\$\{[\w.]+:[-=]([^{}]*)\}$/.exec(value);
  return Boolean(fallback && safePlaceholder(fallback[1]));
}

function containsCredentials(content: string, name: string) {
  if (
    /-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:AKIA|ASIA)[0-9A-Z]{16}\b|\b(?:sk-[a-zA-Z0-9_-]{18,}|gh[pousr]_[a-zA-Z0-9]{18,}|github_pat_[a-zA-Z0-9_]{20,}|xox[baprs]-[a-zA-Z0-9-]{14,})/i.test(
      content,
    )
  )
    return true;
  for (const field of [
    /\b[a-z][\w+.-]*:\/\/[^/:@\s]+:([^/@\s]+)@/gi,
    /\bauthorization["']?[ \t]*[:=][ \t]*["']?(?:bearer|basic)[ \t]+([^\s,"'`;]+)/gi,
  ]) {
    for (const match of content.matchAll(field))
      if (!safePlaceholder(match[1])) return true;
  }
  const assignments =
    /(^|[^\w.-])["']?[\w.-]*(?:api[_-]?key|access[_-]?key(?:[_-]?id)?|private[_-]?key|secret(?:[_-]?key)?|password|passwd|pwd|token)["']?[ \t]*[:=][ \t]*/gim;
  for (const match of content.matchAll(assignments)) {
    const start = match.index! + match[0].length;
    const rest = content.slice(start, start + 1024).split(/[\r\n]/, 1)[0];
    if (match[1] === "{" && content[match.index! - 1] === "$") {
      const fallback = /^[-=]([^}]*)\}/.exec(rest);
      if (fallback && !safePlaceholder(fallback[1])) return true;
      continue;
    }
    if (
      rest.startsWith("[") ||
      (rest.startsWith("{") && !rest.startsWith("{{"))
    )
      continue;
    const quoted = /^["'`]/.test(rest);
    const value = quoted
      ? rest.slice(1).split(rest[0], 1)[0].trim()
      : (/^(\$\{\{[^}]*\}\}|\{\{[^}]*\}\}|\$\{[^}]*\}|<[^<>]+>|[^\s,;#}\]]+)/.exec(
          rest,
        )?.[1] ?? "");
    if (safePlaceholder(value)) continue;
    if (
      !quoted &&
      (/^(?:process\.env(?:\.|\[)|os\.(?:getenv|environ)|env(?:\.|\[|\()|getenv\(|await\b)/.test(
        value,
      ) ||
        /^(?:string|str|undefined|null|true|false|unknown)$/.test(value) ||
        (/\.(?:[cm]?[jt]sx?|py|rb|go|rs)$/i.test(name) &&
          /^[a-z_$][\w$]*(?:\.|\[|\(|$)/i.test(value)))
    )
      continue;
    return true;
  }
  return false;
}

// Inspect only selected text files. A folder picker exposes a relative path without revealing
// the path to the user’s home. Only standalone assembly opts into config and ZIP imports.
export type ArchiveEntry = SkippedFile | { path: string; content: string };
export async function prepareProjectFiles(
  selection: File[],
  existing: ProjectFile[],
  studio?: { unzip: (file: File) => Promise<ArchiveEntry[]> },
) {
  const files: { path: string; content: string }[] = [];
  const skipped: SkippedFile[] = [];
  const merged = new Map(
    existing
      .filter((file) => file.kind === "input")
      .map((file) => [file.path.slice("inputs/".length), file.bytes]),
  );
  let newBytes = 0;
  async function* entries() {
    for (const file of selection) {
      const path = file.webkitRelativePath || file.name;
      if (!studio || !/\.zip$/i.test(path)) {
        yield { path, file, decoded: undefined };
        continue;
      }
      if (file.size > 16 * 1024 * 1024)
        throw Error("ZIP 压缩包不能超过 16 MiB");
      const prefix = path.slice(0, path.lastIndexOf("/") + 1);
      for (const item of await studio.unzip(file)) {
        const name = prefix + item.path;
        if ("reason" in item) {
          skipped.push({ path: name, reason: item.reason });
          continue;
        }
        yield {
          path: name,
          file: new File([item.content], name.split("/").pop()!),
          decoded: item.content,
        };
      }
    }
  }
  for await (const { path, file, decoded } of entries()) {
    let reason = skipByName(path, file, !!studio);
    if (studio && !reason && files.some((f) => f.path === path))
      throw Error("资料中有同名文件，请分开上传：" + path);
    if (!reason) {
      try {
        const known =
          (!!studio && /^\.env\./i.test(file.name)) ||
          textExtension.test(file.name) ||
          textName.test(file.name) ||
          safeDotfile.test(file.name) ||
          file.type.startsWith("text/");
        // An extensionless script can be recognized by its shebang before reading the body.
        const script =
          !known &&
          !file.name.includes(".") &&
          (await file.slice(0, 2).text()) === "#!";
        if (!known && !script) reason = "未识别的文件类型";
        else {
          const buffer =
            decoded === undefined
              ? await file.arrayBuffer()
              : new TextEncoder().encode(decoded);
          const content = new TextDecoder("utf-8", {
            fatal: true,
            ignoreBOM: true,
          }).decode(buffer);
          if (hasControls(content, true)) reason = "包含二进制内容";
          else if (!studio && containsCredentials(content, file.name))
            reason = "内容可能包含密钥或凭据";
          else {
            files.push({ path, content });
            merged.set(path, buffer.byteLength);
            newBytes += buffer.byteLength;
          }
        }
      } catch {
        reason = "无法读取为 UTF-8 文本";
      }
    }
    if (reason) skipped.push({ path, reason });
    if (files.length > maxFiles || newBytes > maxInputBytes) break;
  }
  if (
    files.length > maxFiles ||
    merged.size > maxFiles ||
    [...merged.values()].reduce((total, size) => total + size, 0) >
      maxInputBytes ||
    newBytes > maxInputBytes
  )
    throw Error(
      "项目资料最多 32 个文件，合计 192 KiB。请选择较小的子目录后重试。",
    );
  return { files, skipped };
}
