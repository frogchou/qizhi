import { invoke } from "@tauri-apps/api/core";
import assemblyErrors from "./assembly-errors.json";
import workspaceErrors from "./assembly-workspace-errors.json";
import { useEffect, useSyncExternalStore } from "react";
import {
  factoryOrigin,
  isLoopback,
  safeFactoryId,
  transactionRoot,
  type TransactionPath,
  validFactoryRoute,
  type FactoryReadPath,
  type FactoryWritePath,
} from "./factory-routes";

export type { FactoryReadPath, FactoryWritePath } from "./factory-routes";
export type FactoryMode = "demo" | "live";
type ModeSnapshot = {
  mode: FactoryMode | "loading" | "error";
  endpoint: string;
  revision: number;
  error?: string;
};
export type FactorySettings = {
  mode: FactoryMode;
  endpoint: string;
  hasToken: boolean;
};
export type FactorySettingsInput = {
  mode: FactoryMode;
  endpoint: string;
  token: string;
};
const empty: FactorySettings = { mode: "demo", endpoint: "", hasToken: false };
const invalidConfig = "工厂设置读取失败，请重新打开设置并检查本机配置。";
const invalidRoute = "该工厂请求地址或参数无效。";
const invalidToken = "请为此控制面地址输入访问令牌。";

function isDesktop(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}
const devOrigin = import.meta.env.DEV
  ? ((import.meta.env.QIZHI_FACTORY_DEV_ORIGIN as string | undefined) ?? "")
  : "";
export function factoryTransport(): "desktop" | "development" | "preview" {
  if (isDesktop()) return "desktop";
  return devOrigin && isLoopback(window.location.hostname)
    ? "development"
    : "preview";
}

// The optional loopback preview keeps connection and token only in this page's memory.
let browserSettings: FactorySettings = { ...empty, endpoint: devOrigin };
let browserToken = "";
let snapshot: ModeSnapshot = { mode: "loading", endpoint: "", revision: 0 };
const subscribers = new Set<() => void>();
const subscribe = (listener: () => void) => {
  subscribers.add(listener);
  return () => {
    subscribers.delete(listener);
  };
};
function publish(next: Omit<ModeSnapshot, "revision">): void {
  snapshot = { ...next, revision: snapshot.revision + 1 };
  subscribers.forEach((notify) => notify());
}
function settingsResult(value: FactorySettings): FactorySettings {
  if (
    !value ||
    (value.mode !== "demo" && value.mode !== "live") ||
    typeof value.endpoint !== "string" ||
    typeof value.hasToken !== "boolean"
  )
    throw new Error(invalidConfig);
  return value;
}
export function factoryErrorMessage(error: unknown): string {
  if (typeof error === "string" && error.length <= 180) return error;
  if (error instanceof Error && error.message.length <= 180)
    return error.message;
  return "工厂操作未完成，请检查连接后再试。";
}
export async function getFactorySettings(): Promise<FactorySettings> {
  return isDesktop()
    ? settingsResult(await invoke<FactorySettings>("factory_get_settings"))
    : { ...browserSettings };
}
async function initializeMode(): Promise<void> {
  const revision = snapshot.revision;
  try {
    const value = await getFactorySettings();
    if (snapshot.revision === revision)
      publish({ mode: value.mode, endpoint: value.endpoint });
  } catch {
    if (snapshot.revision === revision)
      publish({ mode: "error", endpoint: "", error: invalidConfig });
  }
}
let initial: Promise<void> | undefined;
export function useFactoryMode(): ModeSnapshot {
  const result = useSyncExternalStore(subscribe, () => snapshot);
  useEffect(() => {
    initial ??= initializeMode();
  }, []);
  return result;
}

function draftToken(input: FactorySettingsInput, endpoint: string): string {
  const token =
    input.token.trim() ||
    (browserSettings.endpoint === endpoint ? browserToken : "");
  if (!token || token.length > 4096 || !/^[!-~]+$/.test(token))
    throw new Error(invalidToken);
  return token;
}
function developmentEndpoint(value: string): string {
  const endpoint = factoryOrigin(value);
  if (factoryTransport() !== "development" || endpoint !== devOrigin) {
    throw new Error(
      "浏览器实时模式需要本机开发服务器配置 QIZHI_FACTORY_DEV_ORIGIN。",
    );
  }
  return endpoint;
}
export async function saveFactorySettings(
  input: FactorySettingsInput,
): Promise<FactorySettings> {
  let saved: FactorySettings;
  if (isDesktop()) {
    saved = settingsResult(
      await invoke<FactorySettings>("factory_save_settings", { input }),
    );
  } else {
    const endpoint = input.endpoint.trim()
      ? developmentEndpoint(input.endpoint)
      : "";
    const token =
      input.mode === "live" || input.token.trim()
        ? draftToken(input, developmentEndpoint(endpoint))
        : browserSettings.endpoint === endpoint
          ? browserToken
          : "";
    browserToken = token;
    browserSettings = { mode: input.mode, endpoint, hasToken: !!token };
    saved = { ...browserSettings };
  }
  publish({ mode: saved.mode, endpoint: saved.endpoint });
  return saved;
}
export async function testFactoryConnection(
  input: FactorySettingsInput,
): Promise<void> {
  if (isDesktop()) return invoke<void>("factory_test_connection", { input });
  const endpoint = developmentEndpoint(input.endpoint);
  const token = draftToken(input, endpoint);
  const session = await browserJson<{ role?: unknown }>(
    "GET",
    "/v1/session",
    token,
  );
  if (session?.role !== "admin" && session?.role !== "user")
    throw new Error("工厂服务返回了无效数据，请检查控制面版本。");
}

// Interpret only documented public reasons. The raw response is kept out of the UI.
async function operationFailure(
  path: string,
  response: Response,
): Promise<string | undefined> {
  const deletion =
    path.startsWith("/v1/factory/agents/") && path.endsWith("/delete");
  const stop = path.startsWith("/v1/tasks/") && path.endsWith("/stop");
  const review = path.startsWith("/v1/tasks/") && path.endsWith("/review");
  const assembly =
    path.startsWith("/v1/factory/assemblies") ||
    path.startsWith("/v1/factory/assembly-resources") ||
    path === "/v1/factory/releases" ||
    path.endsWith("/upgrade");
  const workspace = assembly && /\/workspace(?:\/(?:read|import))?$/.test(path);
  const { status } = response;
  const limit = 16 * 1024;
  if (
    (!deletion && !stop && !review && !assembly) ||
    !(
      [400, 403, 409, 422, 503].includes(status) ||
      (workspace && [404, 413].includes(status))
    ) ||
    Number(response.headers.get("content-length")) > limit
  )
    return;
  const reader = response.body?.getReader();
  if (!reader) return;
  try {
    const decoder = new TextDecoder();
    let text = "";
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > limit) {
        await reader.cancel();
        return;
      }
      text += decoder.decode(value, { stream: true });
    }
    const payload = JSON.parse(text + decoder.decode());
    if (assembly) {
      if (
        workspace &&
        Object.prototype.hasOwnProperty.call(workspaceErrors, payload?.code)
      )
        return workspaceErrors[payload.code as keyof typeof workspaceErrors];
      if (
        status === 409 &&
        payload?.code === "assembly_version_too_low" &&
        typeof payload.nextVersion === "string" &&
        /^\d{1,9}\.\d{1,9}\.\d{1,9}$/.test(payload.nextVersion)
      )
        return (
          "目标版本必须高于所有历史和待登记版本，可使用 " +
          payload.nextVersion +
          "。"
        );
      return assemblyErrors.find((message) => message === payload?.message);
    }
    if (review && status === 409) {
      if (payload?.code === "stale_review")
        return "验收轮次已变化，请刷新工单后再提交。";
      if (payload?.code === "idempotency_conflict")
        return "此次提交与上次请求不一致，请核对最新工单。";
    } else if (deletion) {
      if (path.includes("/versions/")) {
        if (status === 409 && payload?.code === "agent_version_in_use") {
          const ids = Array.isArray(payload.taskIds)
            ? payload.taskIds
                .filter(
                  (v: unknown) => typeof v === "string" && safeFactoryId(v),
                )
                .slice(0, 20)
            : [];
          return (
            "此版本仍被未结束的工单使用。" +
            (ids.length
              ? "关联工单 " + ids.join("、")
              : "请查看此版本的在办工单。")
          );
        }
        if (status === 409 && payload?.code === "agent_version_busy")
          return "此版本正在自检或下线，请完成后再删除。";
        if (
          status === 503 &&
          payload?.code === "agent_version_delete_incomplete"
        )
          return "节点尚未完成版本撤销，请刷新后重试删除此版本。";
      }
      if (status === 409 && payload?.code === "agent_in_use")
        return "仍有未结束的工单使用此智能体。请等待工单结束，或先停止相关工单，再刷新重试。";
      if (
        (status === 403 || status === 409) &&
        payload?.code === "agent_protected"
      )
        return "此智能体受中台保护，无法删除。";
      if (status === 409 && payload?.code === "agent_busy")
        return "智能体正在变更，请等待完成后刷新再试。";
      if (status === 503 && payload?.code === "agent_delete_incomplete")
        return "智能体删除尚未完成。请刷新查看状态，待服务恢复后重试删除。";
    } else if (status === 409) {
      if (
        payload?.code === "task_already_finished" ||
        payload?.message === "任务已经结束。"
      )
        return "工单已经结束，请刷新查看最终状态。";
      if (
        payload?.code === "task_stop_pending" ||
        payload?.message ===
          "节点管理服务未确认全部实例已停止，可重试停止任务。"
      )
        return "部分执行实例尚未确认停止。请刷新工单状态，必要时重试停止。";
    }
  } catch {
    return;
  } finally {
    reader.releaseLock();
  }
}

async function httpError(
  method: string,
  path: string,
  response: Response,
): Promise<Error> {
  const status = response.status;
  const reason =
    method === "POST" ||
    path.endsWith("/upgrade") ||
    path.endsWith("/workspace")
      ? await operationFailure(path, response)
      : undefined;
  let message: string;
  if (reason) message = reason;
  else if (status === 401) message = "工厂令牌无效、已停用或已到期。";
  else if (status === 403) message = "当前令牌没有此操作的权限。";
  else if (status === 404)
    message = "工厂未找到该资源或接口，请刷新并检查控制面版本。";
  else if (status === 409)
    message = "服务器状态已变化或此操作与当前状态冲突，请刷新后重试。";
  else if ([400, 413, 422].includes(status))
    message = "工厂未接受请求，请检查填写的参数。";
  else message = "工厂暂时无法完成请求。";
  return new Error(`${message}（HTTP ${status}）`);
}

async function browserFetch<T>(
  method: "GET" | "POST" | "PATCH",
  path: string,
  token: string,
  read: (response: Response) => Promise<T>,
  options: {
    body?: unknown;
    signal?: AbortSignal;
    idempotencyKey?: string;
    artifact?: boolean;
    multipart?: FormData;
  } = {},
): Promise<T> {
  if (
    factoryTransport() !== "development" ||
    !validFactoryRoute(method, path, options.artifact)
  )
    throw new Error(invalidRoute);
  const controller = new AbortController();
  const abort = () => controller.abort();
  const limit =
    options.artifact || options.multipart
      ? 600000
      : method !== "GET"
        ? 120000
        : path.startsWith("/v1/factory/changes")
          ? 40000
          : 20000;
  const timer = window.setTimeout(abort, limit);
  if (options.signal?.aborted) abort();
  else options.signal?.addEventListener("abort", abort, { once: true });
  try {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      Accept: options.artifact ? "*/*" : "application/json",
      "X-Qizhi-Factory-Request": "1",
    };
    if (method !== "GET" && !options.multipart)
      headers["Content-Type"] = "application/json";
    if (options.idempotencyKey)
      headers["Idempotency-Key"] = options.idempotencyKey;
    let response: Response;
    try {
      response = await fetch(`/__qizhi_factory${path}`, {
        method,
        headers,
        credentials: "omit",
        redirect: "error",
        cache: "no-store",
        referrerPolicy: "no-referrer",
        signal: controller.signal,
        body:
          method !== "GET"
            ? (options.multipart ?? JSON.stringify(options.body ?? {}))
            : undefined,
      });
    } catch {
      if (options.signal?.aborted)
        throw new DOMException("工厂查询已取消。", "AbortError");
      throw new Error(
        controller.signal.aborted
          ? "工厂请求超时，请刷新查看服务器状态。"
          : "无法连接工厂，请检查本机开发服务器和控制面地址。",
      );
    }
    if (!response.ok) throw await httpError(method, path, response);
    return await read(response);
  } finally {
    window.clearTimeout(timer);
    options.signal?.removeEventListener("abort", abort);
  }
}
function browserJson<T>(
  method: "GET" | "POST" | "PATCH",
  path: string,
  token: string,
  body?: unknown,
  signal?: AbortSignal,
  idempotencyKey?: string,
): Promise<T> {
  return browserFetch(
    method,
    path,
    token,
    async (response) => {
      if (response.status === 204) return null as T;
      try {
        return (await response.json()) as T;
      } catch {
        throw new Error("工厂服务返回了无效数据，请检查控制面地址和版本。");
      }
    },
    { body, signal, idempotencyKey },
  );
}
function activeBrowserToken(): string {
  if (
    browserSettings.mode !== "live" ||
    !browserToken ||
    factoryTransport() !== "development"
  )
    throw new Error("请在设置中连接实时工厂。");
  return browserToken;
}
function desktopGet<T>(path: string, signal?: AbortSignal): Promise<T> {
  if (!signal) return invoke<T>("factory_request", { method: "GET", path });
  if (signal.aborted)
    return Promise.reject(new DOMException("工厂查询已取消。", "AbortError"));
  const requestId = crypto.randomUUID();
  return new Promise<T>((resolve, reject) => {
    const abort = () => {
      void invoke("factory_cancel_read", { requestId }).catch(() => undefined);
      reject(new DOMException("工厂查询已取消。", "AbortError"));
    };
    signal.addEventListener("abort", abort, { once: true });
    void invoke<T>("factory_request", { method: "GET", path, requestId })
      .then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", abort));
  });
}
export type UploadReceipt = {
  id: string;
  displayName: string;
  originalFilename: string;
  sizeBytes: number;
  sha256: string;
  mediaType: string;
  expiresAt: string;
};
export type LocalUpload = {
  displayName: string;
  status: "uploaded" | "failed";
  upload: UploadReceipt | null;
  error: string | null;
};
async function browserTransactionDownload(path: string, fileName: string) {
  const blob = await browserFetch(
    "GET",
    path,
    activeBrowserToken(),
    (r) => r.blob(),
    { artifact: true },
  );
  return downloadBlob(blob, fileName);
}

function downloadBlob(blob: Blob, fileName: string) {
  const link = document.createElement("a");
  const url = URL.createObjectURL(blob);
  link.href = url;
  link.download = (fileName.split(/[\\/]/).pop() || "工厂交付物")
    .replace(/[<>:"|?*]/g, "_")
    .slice(0, 140);
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60000);
  return true;
}

const previewByteLimit = 32 * 1024 * 1024;
const previewTooLarge = "图片较大，请下载原文件查看。";
async function readPreview(response: Response): Promise<ArrayBuffer> {
  if (Number(response.headers.get("Content-Length")) > previewByteLimit) {
    await response.body?.cancel();
    throw new Error(previewTooLarge);
  }
  const reader = response.body?.getReader();
  if (!reader) throw new Error("归档图片没有返回内容。");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > previewByteLimit) {
        await reader.cancel();
        throw new Error(previewTooLarge);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes.buffer;
}

export const factoryApi = {
  async previewPng(
    taskId: string,
    artifactId: string,
    signal?: AbortSignal,
  ): Promise<Blob> {
    if (!safeFactoryId(taskId) || !safeFactoryId(artifactId))
      throw new Error(invalidRoute);
    const payload = isDesktop()
      ? await invoke<ArrayBuffer | number[]>("factory_preview_png", {
          taskId,
          artifactId,
        })
      : await browserFetch(
          "GET",
          `/v1/tasks/${taskId}/artifacts/${artifactId}`,
          activeBrowserToken(),
          readPreview,
          { artifact: true, signal },
        );
    const bytes = Array.isArray(payload)
      ? Uint8Array.from(payload).buffer
      : payload;
    if (bytes.byteLength > previewByteLimit) throw new Error(previewTooLarge);
    const header = new DataView(bytes);
    const raster = (type: string, w: number, h: number) => {
      if (!w || !h || w * h > 40_000_000) throw new Error(previewTooLarge);
      return new Blob([bytes], { type });
    };
    if (
      bytes.byteLength >= 30 &&
      header.getUint32(0) === 0x52494646 &&
      header.getUint32(8) === 0x57454250
    ) {
      const chunk = header.getUint32(12);
      if (chunk === 0x56503858)
        return raster(
          "image/webp",
          1 + (header.getUint32(24, true) & 0xffffff),
          1 + (header.getUint16(27, true) + header.getUint8(29) * 65536),
        );
      if (chunk === 0x5650384c && header.getUint8(20) === 47) {
        const size = header.getUint32(21, true);
        return raster(
          "image/webp",
          1 + (size & 16383),
          1 + ((size >>> 14) & 16383),
        );
      }
      if (chunk === 0x56503820)
        return raster(
          "image/webp",
          header.getUint16(26, true) & 16383,
          header.getUint16(28, true) & 16383,
        );
    }
    if (bytes.byteLength >= 11 && header.getUint16(0) === 0xffd8) {
      for (
        let i = 2;
        i + 9 <= bytes.byteLength && header.getUint8(i) === 255;
      ) {
        const marker = header.getUint8(i + 1),
          size = header.getUint16(i + 2);
        if (size < 2 || marker === 0xda || i + 2 + size > bytes.byteLength)
          break;
        if (
          [
            0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd,
            0xce, 0xcf,
          ].includes(marker)
        )
          return raster(
            "image/jpeg",
            header.getUint16(i + 7),
            header.getUint16(i + 5),
          );
        i += size + 2;
      }
    }
    if (
      bytes.byteLength < 33 ||
      header.getUint32(0) !== 0x89504e47 ||
      header.getUint32(4) !== 0x0d0a1a0a ||
      header.getUint32(8) !== 13 ||
      header.getUint32(12) !== 0x49484452
    )
      throw new Error(
        "归档内容不是有效的 PNG、JPEG 或 WebP 图片，可下载原文件核对。",
      );
    const width = header.getUint32(16),
      height = header.getUint32(20);
    if (
      !width ||
      !height ||
      width * height > 40_000_000 ||
      bytes.byteLength > previewByteLimit
    )
      throw new Error(previewTooLarge);
    return new Blob([bytes], { type: "image/png" });
  },
  async saveSkillFile(
    fileName: string,
    bytes: Uint8Array<ArrayBuffer>,
  ): Promise<boolean> {
    if (isDesktop())
      return invoke<boolean>("factory_save_skill_file", {
        fileName,
        bytes: Array.from(bytes),
      });
    return downloadBlob(
      new Blob([bytes], { type: "application/octet-stream" }),
      fileName,
    );
  },
  async pickUploads(taskId?: string): Promise<LocalUpload[]> {
    if (!isDesktop()) throw new Error("此入口需要栖知桌面端。");
    return invoke<LocalUpload[]>("factory_pick_uploads", { taskId });
  },
  async uploadBasket(itemId: string, taskId?: string): Promise<UploadReceipt> {
    if (!isDesktop()) throw new Error("资料筐需要栖知桌面端。");
    return invoke<UploadReceipt>("factory_upload_basket_item", {
      itemId,
      taskId,
    });
  },
  async uploadFile(file: File, taskId?: string): Promise<UploadReceipt> {
    const data = new FormData();
    data.append("file", file, file.name);
    return browserFetch(
      "POST",
      taskId === undefined
        ? "/v1/task-inputs/uploads"
        : `/v1/tasks/${encodeURIComponent(taskId)}/inputs/uploads`,
      activeBrowserToken(),
      async (response) => {
        const { upload } = (await response.json()) as { upload: UploadReceipt };
        if (!upload?.id || !upload.expiresAt)
          throw new Error("中台没有返回有效的附件编号。");
        return upload;
      },
      { multipart: data },
    );
  },
  async get<T>(path: FactoryReadPath, signal?: AbortSignal): Promise<T> {
    if (!validFactoryRoute("GET", path)) throw new Error(invalidRoute);
    return isDesktop()
      ? desktopGet<T>(path, signal)
      : browserJson<T>("GET", path, activeBrowserToken(), undefined, signal);
  },
  async patch<T>(path: TransactionPath, body: unknown): Promise<T> {
    if (!validFactoryRoute("PATCH", path)) throw new Error(invalidRoute);
    return isDesktop()
      ? invoke<T>("factory_request", { method: "PATCH", path, body })
      : browserJson<T>("PATCH", path, activeBrowserToken(), body);
  },
  async downloadTransactionFile(
    transactionId: string,
    taskId: string,
    kind: "inputs" | "artifacts",
    fileId: string,
    fileName: string,
  ): Promise<boolean> {
    const path = `${transactionRoot}/${transactionId}/files/${taskId}/${kind}/${fileId}`;
    if (!validFactoryRoute("GET", path, true)) throw new Error(invalidRoute);
    if (isDesktop())
      return invoke<boolean>("factory_download_transaction_file", {
        transactionId,
        taskId,
        kind,
        fileId,
        fileName,
      });
    return browserTransactionDownload(path, fileName);
  },
  async downloadTransactionResult(
    transactionId: string,
    memoryId: string,
    index: number,
    fileName: string,
  ): Promise<boolean> {
    const path = `${transactionRoot}/${transactionId}/results/${memoryId}/${index}`;
    if (!validFactoryRoute("GET", path, true)) throw new Error(invalidRoute);
    if (isDesktop())
      return invoke<boolean>("factory_download_transaction_result", {
        transactionId,
        memoryId,
        index,
        fileName,
      });
    return browserTransactionDownload(path, fileName);
  },
  async post<T>(
    path: FactoryWritePath,
    body?: unknown,
    options?: { idempotencyKey?: string },
  ): Promise<T> {
    if (!validFactoryRoute("POST", path)) throw new Error(invalidRoute);
    const idempotencyKey = path.endsWith("/respond")
      ? (options?.idempotencyKey ?? crypto.randomUUID())
      : path.endsWith("/review") ||
          (path.startsWith(transactionRoot + "/") && path.endsWith("/tasks"))
        ? options?.idempotencyKey
        : undefined;
    return isDesktop()
      ? invoke<T>("factory_request", {
          method: "POST",
          path,
          body: body ?? {},
          idempotencyKey,
        })
      : browserJson<T>(
          "POST",
          path,
          activeBrowserToken(),
          body,
          undefined,
          idempotencyKey,
        );
  },
  openDownload(id: string, action: "open" | "reveal") {
    return invoke<void>("factory_open_download", { id, action });
  },
  async download(
    taskId: string,
    artifactId: string,
    fileName: string,
  ): Promise<boolean | { id: string; fileName: string } | null> {
    if (!safeFactoryId(taskId) || !safeFactoryId(artifactId))
      throw new Error(invalidRoute);
    if (isDesktop())
      return invoke<{ id: string; fileName: string } | null>(
        "factory_download",
        {
          taskId,
          artifactId,
          fileName,
        },
      );
    const path = `/v1/tasks/${taskId}/artifacts/${artifactId}`;
    const blob = await browserFetch(
      "GET",
      path,
      activeBrowserToken(),
      (response) => response.blob(),
      { artifact: true },
    );
    return downloadBlob(blob, fileName);
  },
};
