import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import type { FactorySettings, FactorySettingsInput } from "./factory-client";
import type { ResourceSelection } from "./assembly-model";

export type StudioVersion = {
  version: string;
  packageDigest: string;
  state: string;
  releaseStatus?: string;
  trialId?: string;
};
export type StudioAgent = {
  agentId: string;
  displayName: string;
  description: string;
  version: string;
  versions: StudioVersion[];
  revision: number;
  config: Partial<ResourceSelection> & { useRuntimeNative?: boolean };
  resourceOverrides?: Partial<ResourceSelection>;
  latestOperationId?: string;
};
export type StudioMessage = {
  role: "user" | "assistant";
  content: string;
  operationId: string;
  version: string;
  createdAt: string;
  outcome?: "answer" | "clarification" | "partial" | "draft" | "stale";
};
export type StudioDraft = {
  state: "empty" | "clarification" | "partial" | "ready" | "stale";
  config: Record<string, unknown> | null;
  question: string | null;
  pendingRequirement: { requirement: string; reason: string } | null;
  canGenerate: boolean;
  basePackageDigest: string | null;
};
export type StudioAgentDetail = StudioAgent & {
  materialPaths?: string[];
  messages: StudioMessage[];
  draft: StudioDraft;
};
export type StudioOperation =
  | "list"
  | "agentDetail"
  | "contract"
  | "workspace"
  | "candidateFiles"
  | "candidateFile"
  | "importWorkspace"
  | "create"
  | "update"
  | "archive"
  | "message"
  | "generate"
  | "editDraft"
  | "operationDetail"
  | "trial"
  | "trialDetail"
  | "task"
  | "respond"
  | "stop"
  | "accept"
  | "release"
  | "releaseDetail";
type Request = {
  operation: StudioOperation;
  id?: string;
  version?: string;
  interactionId?: string;
  basePackageDigest?: string;
  fileIndex?: number;
  page?: number;
  body?: Record<string, unknown>;
};
export type StudioTarget = {
  agentId: string;
  displayName: string;
  description?: string;
  version: string;
  endpoint: string;
  visit: number;
};
const changed = "qizhi-assembly-connection-changed";
const disabled: FactorySettings = {
  mode: "demo",
  endpoint: "",
  hasToken: false,
};

export function studioDesktop() {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export async function getStudioSettings(): Promise<FactorySettings> {
  if (!studioDesktop()) return disabled;
  const value = await invoke<FactorySettings>("assembly_get_settings");
  if (
    !value ||
    (value.mode !== "live" && value.mode !== "demo") ||
    typeof value.hasToken !== "boolean" ||
    typeof value.endpoint !== "string"
  ) {
    throw Error("无法读取装配平台连接设置。");
  }
  return value;
}

export async function saveStudioSettings(
  input: FactorySettingsInput,
): Promise<FactorySettings> {
  const value = await invoke<FactorySettings>("assembly_save_settings", {
    input,
  });
  window.dispatchEvent(new Event(changed));
  return value;
}

export function testStudioConnection(input: FactorySettingsInput) {
  return invoke<void>("assembly_test_connection", { input });
}

export function studioRequest<T = unknown>(input: Request): Promise<T> {
  return invoke<T>("assembly_request", { input });
}

// A transport chunk is independent of the size or number of workspace files.
export const studioChunkBytes = 4 * 1024 * 1024;

export async function uploadStudioBatch<T>(
  agentId: string,
  revision: number,
  files: File[],
): Promise<T> {
  const upload = crypto.randomUUID();
  const block = new Uint8Array(studioChunkBytes);
  let used = 0,
    offset = 0;
  async function send(last: boolean) {
    const result = await invoke<T>(
      "assembly_import_workspace_zip",
      block.slice(0, used),
      {
        headers: {
          "x-studio-agent": agentId,
          "x-studio-revision": String(revision),
          "x-studio-upload": upload,
          "x-studio-offset": String(offset),
          "x-studio-final": last ? "1" : "0",
        },
      },
    );
    offset += used;
    used = 0;
    return result;
  }
  async function append(data: Uint8Array) {
    let start = 0;
    while (start < data.length) {
      if (used === block.length) await send(false);
      const length = Math.min(block.length - used, data.length - start);
      block.set(data.subarray(start, start + length), used);
      used += length;
      start += length;
    }
  }
  for (const file of files) {
    const path = file.webkitRelativePath || file.name;
    const kind =
      !file.webkitRelativePath && /\.zip$/i.test(file.name) ? "zip" : "text";
    await append(
      new TextEncoder().encode(
        JSON.stringify({ kind, path, size: file.size }) + "\n",
      ),
    );
    for (let i = 0; i < file.size; i += studioChunkBytes) {
      const chunk = await file.slice(i, i + studioChunkBytes).arrayBuffer();
      if (chunk.byteLength !== Math.min(studioChunkBytes, file.size - i))
        throw Error("资料读取不完整，请重新选择文件。");
      await append(new Uint8Array(chunk));
    }
  }
  return send(true);
}

export async function importStudioWorkspaceZip<T>(
  agentId: string,
  revision: number,
  file: File,
): Promise<T> {
  return invoke<T>(
    "assembly_import_workspace_zip",
    new Uint8Array(await file.arrayBuffer()),
    {
      headers: {
        "x-studio-agent": agentId,
        "x-studio-revision": String(revision),
      },
    },
  );
}

export function importStudioPackage(agentId: string, digest: string) {
  return invoke<boolean>("assembly_import_package", { agentId, digest });
}

export function exportStudioPackage(agentId: string, digest: string) {
  return invoke<boolean>("assembly_export_package", { agentId, digest });
}

export type StudioUpload = { id: string; displayName: string };
export function pickStudioUploads() {
  return invoke<
    { displayName: string; upload?: StudioUpload; error?: string }[]
  >("assembly_pick_uploads");
}
export function downloadStudioArtifact(
  trialId: string,
  artifactId: string,
  fileName: string,
) {
  return invoke<boolean>("assembly_download", {
    trialId,
    artifactId,
    fileName,
  });
}

export function useStudioConnection() {
  const [result, setResult] = useState<{
    settings?: FactorySettings;
    error?: string;
    revision: number;
  }>({ revision: 0 });
  useEffect(() => {
    let request = 0;
    function load() {
      const current = ++request;
      void getStudioSettings().then(
        (settings) => {
          if (current === request) setResult({ settings, revision: current });
        },
        () => {
          if (current === request)
            setResult({ error: "无法读取装配平台设置。", revision: current });
        },
      );
    }
    load();
    window.addEventListener(changed, load);
    return () => {
      ++request;
      window.removeEventListener(changed, load);
    };
  }, []);
  return result;
}
