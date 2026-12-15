export const factoryCollections = [
  "agents",
  "tasks",
  "quality",
  "assets",
  "runtimes",
  "sources",
  "monitor",
  "deliveries",
  "packages",
] as const;
type Collection = (typeof factoryCollections)[number];
type Assembly = "/v1/factory/assemblies";
export const scheduleRoot = "/v1/schedules";
export const transactionRoot = "/v1/transactions";
export type TransactionPath = `${typeof transactionRoot}/${string}`;
type Resources = "/v1/factory/assembly-resources";
export type FactoryReadPath =
  | "/v1/session"
  | typeof scheduleRoot
  | `${typeof scheduleRoot}/${string}/runs${"" | `?before=${string}`}`
  | typeof transactionRoot
  | TransactionPath
  | Assembly
  | Resources
  | `${Assembly}/${string}`
  | `${Resources}/${"mcp" | "skill"}/${string}/${string}`
  | "/v1/factory/knowledge-systems"
  | "/v1/factory/overview"
  | `/v1/factory/agents/${string}/status`
  | `/v1/factory/agents/${string}/versions/${string}/upgrade`
  | `/v1/factory/${Collection | "changes"}${"" | `?${string}`}`
  | "/v1/tasks"
  | "/v1/agents"
  | `/v1/tasks/${string}`;
export type FactoryWritePath =
  | typeof scheduleRoot
  | `${typeof scheduleRoot}/${string}`
  | "/v1/knowledge/knowledge_datasets_list"
  | typeof transactionRoot
  | `${TransactionPath}/${"tasks" | "materials" | "decisions"}`
  | `${TransactionPath}/decisions/${string}/revoke`
  | Assembly
  | Resources
  | `${Assembly}/${string}/${"save" | "suggest" | "generate" | "delete" | "runs" | "publish"}`
  | `${Assembly}/${string}/operations/${string}/stop`
  | `${Assembly}/${string}/runs/${string}/${"accept" | "optimize"}`
  | `${Assembly}/${string}/workspace/${"read" | "import"}`
  | `${Resources}/${"mcp" | "skill"}/${string}/${string}/state`
  | "/v1/tasks"
  | "/v1/factory/knowledge-systems"
  | "/v1/factory/releases"
  | `/v1/factory/agents/${string}/delete`
  | `/v1/tasks/${string}/${"review" | "stop" | "approve"}`
  | `/v1/tasks/${string}/interactions/${string}/${"respond" | "cancel"}`
  | `/v1/agents/${string}/versions/${string}/approve`
  | `/v1/factory/agents/${string}/versions/${string}/${"offline" | "delete"}`;

const filters = new Set([
  "state",
  "area",
  "agentId",
  "version",
  "sourceSystem",
  "taskId",
  "status",
  "runtime",
  "kind",
  "source",
]);
const id = /^(?:[A-Za-z0-9._+@-]|%2[Bb]){1,160}$/;
export function safeFactoryId(value: string): boolean {
  return id.test(value) && value !== "." && value !== "..";
}
const invalidControl = (str: string) =>
  Array.from(str).some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127);

function validQuery(name: string, query: string): boolean {
  if (!query) return false;
  const seen = new Set<string>();
  for (const pair of query.split("&")) {
    const split = pair.indexOf("=");
    if (split < 1) return false;
    const key = pair.slice(0, split);
    const value = new URLSearchParams(pair).get(key);
    if (!value || value.length > 512 || invalidControl(value) || seen.has(key))
      return false;
    seen.add(key);
    if (name === "changes") {
      if (key === "after" && /^[A-Za-z0-9._-]{1,192}$/.test(value)) continue;
      if (key === "waitMs" && /^\d+$/.test(value) && Number(value) <= 25000)
        continue;
      return false;
    }
    if (key === "limit" || key === "offset") {
      if (!/^\d+$/.test(value) || Number(value) > 4294967295) return false;
    } else if (key === "search") {
      if (name !== "agents" || value.length > 160) return false;
    } else if (!filters.has(key)) return false;
  }
  return true;
}

export function validFactoryRoute(
  method: string,
  path: string,
  artifact = false,
): boolean {
  if (
    !path.startsWith("/v1/") ||
    path.length > 4096 ||
    path.includes("\\") ||
    path.includes("#") ||
    invalidControl(path)
  )
    return false;
  const mark = path.indexOf("?");
  const segments = (mark < 0 ? path : path.slice(0, mark)).slice(4).split("/");
  const [group, a, b, c, d, e] = segments;
  const length = segments.length;
  if (path === "/v1/session") return method === "GET";
  if (group === "knowledge")
    return (
      method === "POST" &&
      mark < 0 &&
      length === 2 &&
      a === "knowledge_datasets_list"
    );
  if (group === "schedules") {
    if (length === 1)
      return mark < 0 && (method === "GET" || method === "POST");
    if (!safeFactoryId(a)) return false;
    if (length === 2) return mark < 0 && method === "POST";
    if (length !== 3 || b !== "runs" || method !== "GET") return false;
    if (mark < 0) return true;
    const cursor = path.slice(mark + 1).replace(/%3a/gi, ":");
    return (
      /^before=\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?Z$/.test(cursor) &&
      Number.isFinite(Date.parse(cursor.slice(7)))
    );
  }
  if (group === "transactions") {
    if (mark >= 0) return false;
    if (length === 1) return method === "GET" || method === "POST";
    if (!safeFactoryId(a)) return false;
    if (a === "people") return length === 2 && method === "GET";
    if (length === 2) return method === "GET" || method === "PATCH";
    if (b === "files")
      return (
        method === "GET" &&
        safeFactoryId(c) &&
        (length === 4 ||
          (artifact &&
            length === 6 &&
            (d === "inputs" || d === "artifacts") &&
            safeFactoryId(e)))
      );
    if (b === "pages")
      return (
        method === "GET" &&
        length === 5 &&
        (c === "tasks" || c === "memory") &&
        /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(d)
      );
    if (method === "POST")
      return (
        (length === 3 &&
          (b === "tasks" || b === "materials" || b === "decisions")) ||
        (length === 5 &&
          b === "decisions" &&
          safeFactoryId(c) &&
          d === "revoke")
      );
    return (
      artifact &&
      method === "GET" &&
      length === 5 &&
      b === "results" &&
      safeFactoryId(c) &&
      /^(?:0|[1-9]\d{0,9})$/.test(d) &&
      Number(d) <= 4294967295
    );
  }
  if (
    group === "factory" &&
    (a === "assemblies" || a === "assembly-resources")
  ) {
    if (mark >= 0 || (method !== "GET" && method !== "POST")) return false;
    if (length === 2) return true;
    if (a === "assembly-resources")
      return (
        (b === "skill" || b === "mcp") &&
        safeFactoryId(c) &&
        safeFactoryId(d) &&
        ((method === "GET" && length === 5) ||
          (method === "POST" && length === 6 && e === "state"))
      );
    if (!safeFactoryId(b)) return false;
    if (method === "GET")
      return (
        length === 3 ||
        (length === 4 && (c === "workspace" || c === "fixed-case-baseline")) ||
        (length === 6 &&
          c === "candidates" &&
          safeFactoryId(d) &&
          e === "source")
      );
    return (
      (length === 5 && c === "workspace" && (d === "read" || d === "import")) ||
      (length === 4 &&
        ["save", "suggest", "generate", "delete", "runs", "publish"].includes(
          c,
        )) ||
      (length === 6 &&
        safeFactoryId(d) &&
        ((c === "operations" && e === "stop") ||
          (c === "runs" && (e === "accept" || e === "optimize"))))
    );
  }
  if (method === "GET" && group === "factory" && length === 2) {
    if (a === "overview" || a === "knowledge-systems") return mark < 0;
    return (
      (a === "changes" || factoryCollections.some((name) => name === a)) &&
      (mark < 0 || validQuery(a, path.slice(mark + 1)))
    );
  }
  if (mark >= 0) return false;
  if (method === "GET") {
    if (group === "factory")
      return (
        a === "agents" &&
        safeFactoryId(b) &&
        ((length === 4 && c === "status") ||
          (length === 6 &&
            c === "versions" &&
            safeFactoryId(d) &&
            e === "upgrade"))
      );
    if (length === 1) return group === "tasks" || group === "agents";
    if (group !== "tasks" || !safeFactoryId(a)) return false;
    return (
      length === 2 ||
      (b === "interactions" &&
        (length === 3 || (length === 4 && safeFactoryId(c)))) ||
      (artifact && length === 4 && b === "artifacts" && safeFactoryId(c))
    );
  }
  if (method !== "POST") return false;
  if (group === "task-inputs") return length === 2 && a === "uploads";
  if (group === "factory") {
    return (
      (length === 2 && (a === "releases" || a === "knowledge-systems")) ||
      (length === 4 && a === "agents" && safeFactoryId(b) && c === "delete") ||
      (length === 6 &&
        a === "agents" &&
        safeFactoryId(b) &&
        c === "versions" &&
        safeFactoryId(d) &&
        (e === "offline" || e === "delete"))
    );
  }
  if (group === "agents")
    return (
      length === 5 &&
      safeFactoryId(a) &&
      b === "versions" &&
      safeFactoryId(c) &&
      d === "approve"
    );
  if (group !== "tasks") return false;
  return (
    length === 1 ||
    (safeFactoryId(a) &&
      ((length === 3 && ["review", "stop", "approve"].includes(b)) ||
        (length === 4 && b === "inputs" && c === "uploads") ||
        (length === 5 &&
          b === "interactions" &&
          safeFactoryId(c) &&
          ["respond", "cancel"].includes(d))))
  );
}

export function isLoopback(hostname: string): boolean {
  return (
    hostname === "localhost" ||
    hostname === "[::1]" ||
    /^127(?:\.\d{1,3}){3}$/.test(hostname)
  );
}

export function factoryOrigin(value: string): string {
  const message = "请输入 HTTP 或 HTTPS 控制面地址。";
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error(message);
  }
  if (
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    value.includes("@") ||
    value.includes("#") ||
    value.includes("?") ||
    value.includes("\\") ||
    invalidControl(value.trim()) ||
    (url.protocol !== "https:" && url.protocol !== "http:")
  )
    throw new Error(message);
  return url.origin;
}
