import { afterEach, describe, expect, it, vi } from "vitest";
import { factoryApi, getFactorySettings } from "./factory-client";
import { factoryOrigin, validFactoryRoute } from "./factory-routes";

afterEach(() => vi.unstubAllGlobals());

describe("factory desktop transport", () => {
  it("accepts only schedule operations and a single UTC run cursor", async () => {
    const invoke = vi.fn().mockResolvedValue({});
    vi.stubGlobal("__TAURI_INTERNALS__", { invoke });
    const base = "/v1/schedules";
    const before = "2026-12-14T02%3A00%3A00.000Z";
    await factoryApi.get(base);
    await factoryApi.post(base, { goal: "整理新闻" });
    await factoryApi.post(`${base}/abc-1`, { enabled: false, version: 2 });
    await factoryApi.get(`${base}/abc-1/runs`);
    await factoryApi.get(`${base}/abc-1/runs?before=${before}`);
    expect(
      invoke.mock.calls.map(([, args]) => [args.method, args.path]),
    ).toEqual([
      ["GET", base],
      ["POST", base],
      ["POST", base + "/abc-1"],
      ["GET", base + "/abc-1/runs"],
      ["GET", base + "/abc-1/runs?before=" + before],
    ]);
    for (const [method, suffix] of [
      ["GET", "?ownerId=other"],
      ["GET", "/../runs"],
      ["GET", "/%2F/runs"],
      ["GET", "/a/runs?before=bad"],
      ["GET", "/a/runs?before=" + before + "&limit=20"],
      ["GET", "/a/runs?before=" + before + "&before=" + before],
      ["POST", "/a/runs"],
      ["GET", "/a"],
      ["DELETE", "/a"],
      ["PATCH", "/a"],
    ])
      expect(validFactoryRoute(method, base + suffix), suffix).toBe(false);
  });
  it("scopes transaction writes and downloads to their documented routes", async () => {
    const invoke = vi.fn().mockResolvedValue({});
    vi.stubGlobal("__TAURI_INTERNALS__", { invoke });
    const base = "/v1/transactions";
    await factoryApi.post(base, { description: "开发内部工具" });
    await factoryApi.get(base);
    await factoryApi.get(`${base}/t`);
    await factoryApi.patch(`${base}/t`, { status: "completed" });
    await factoryApi.post(`${base}/t/tasks`, { goal: "写需求规格" });
    expect(
      invoke.mock.calls.map(([, args]) => [args.method, args.path]),
    ).toEqual([
      ["POST", base],
      ["GET", base],
      ["GET", base + "/t"],
      ["PATCH", base + "/t"],
      ["POST", base + "/t/tasks"],
    ]);
    await factoryApi.downloadTransactionResult("t", "m", 0, "需求.md");
    expect(invoke).toHaveBeenCalledWith(
      "factory_download_transaction_result",
      { transactionId: "t", memoryId: "m", index: 0, fileName: "需求.md" },
      undefined,
    );
    expect(validFactoryRoute("GET", base + "/t/results/m/0", true)).toBe(true);
    expect(validFactoryRoute("POST", base + "/t/materials")).toBe(true);
    expect(validFactoryRoute("GET", base + "/t/materials")).toBe(false);
    expect(
      validFactoryRoute(
        "GET",
        base + "/t/pages/memory/f3779599-5296-44c1-9576-e664261364ab",
      ),
    ).toBe(true);
    expect(validFactoryRoute("GET", base + "/t/pages/tasks/%2F")).toBe(false);
    for (const [method, path] of [
      ["GET", base + "/t/results/m/0"],
      ["GET", base + "/t/tasks"],
      ["PATCH", base],
      ["POST", base + "/t"],
      ["POST", base + "/%2f/tasks"],
      ["PATCH", base + "/../t"],
      ["GET", base + "?file=any"],
    ])
      expect(validFactoryRoute(method, path), path).toBe(false);
  });
  it("limits transaction files to authenticated saves and allows only documented memory operations", async () => {
    const invoke = vi.fn().mockResolvedValue(true);
    vi.stubGlobal("__TAURI_INTERNALS__", { invoke });
    const base = "/v1/transactions/t";
    await factoryApi.get("/v1/transactions/people");
    await factoryApi.get(`${base}/files/task`);
    await factoryApi.post(`${base}/decisions`, { summary: "本月目标" });
    await factoryApi.post(`${base}/decisions/memory/revoke`, { version: 2 });
    expect(invoke).toHaveBeenCalledTimes(4);
    for (const kind of ["inputs", "artifacts"] as const) {
      const path = `${base}/files/task/${kind}/item`;
      expect(validFactoryRoute("GET", path)).toBe(false);
      expect(validFactoryRoute("GET", path, true)).toBe(true);
      await factoryApi.downloadTransactionFile(
        "t",
        "task",
        kind,
        "item",
        "方案.md",
      );
      expect(invoke).toHaveBeenCalledWith(
        "factory_download_transaction_file",
        {
          transactionId: "t",
          taskId: "task",
          kind,
          fileId: "item",
          fileName: "方案.md",
        },
        undefined,
      );
    }
    expect(validFactoryRoute("GET", base + "/files/task/logs/item", true)).toBe(
      false,
    );
    expect(validFactoryRoute("GET", base + "/files/%2f", true)).toBe(false);
    expect(validFactoryRoute("POST", base + "/decisions/../revoke")).toBe(
      false,
    );
    expect(validFactoryRoute("POST", base + "/decisions/id/delete")).toBe(
      false,
    );
    await expect(
      factoryApi.downloadTransactionFile("t", "task", "inputs", "../m", "a"),
    ).rejects.toThrow();
    expect(invoke).toHaveBeenCalledTimes(6);
  });
  it("scopes uploads from both sources to the channel work order", async () => {
    const invoke = vi.fn().mockResolvedValue([]);
    vi.stubGlobal("__TAURI_INTERNALS__", { invoke });
    await factoryApi.pickUploads("t1");
    await factoryApi.uploadBasket("b1", "t1");
    expect(invoke).toHaveBeenCalledWith(
      "factory_pick_uploads",
      { taskId: "t1" },
      undefined,
    );
    expect(invoke).toHaveBeenCalledWith(
      "factory_upload_basket_item",
      { itemId: "b1", taskId: "t1" },
      undefined,
    );
    expect(validFactoryRoute("POST", "/v1/tasks/t1/inputs/uploads")).toBe(true);
    expect(validFactoryRoute("POST", "/v1/tasks/../inputs/uploads")).toBe(
      false,
    );
    expect(validFactoryRoute("GET", "/v1/tasks/t1/inputs/uploads")).toBe(false);
  });
  it("routes identity status, deletion, and task stop through the shared IPC and development proxy allowlist", async () => {
    const invoke = vi.fn().mockResolvedValue({});
    vi.stubGlobal("__TAURI_INTERNALS__", { invoke });
    await factoryApi.get("/v1/factory/agents/quality-agent/status");
    await factoryApi.post("/v1/factory/agents/quality-agent/delete");
    await factoryApi.post("/v1/tasks/demo-id/stop");
    expect(
      invoke.mock.calls.map(([, args]) => [args.method, args.path]),
    ).toEqual([
      ["GET", "/v1/factory/agents/quality-agent/status"],
      ["POST", "/v1/factory/agents/quality-agent/delete"],
      ["POST", "/v1/tasks/demo-id/stop"],
    ]);
    for (const [method, path] of [
      ["POST", "/v1/factory/agents/quality-agent/status"],
      ["GET", "/v1/factory/agents/a/delete"],
      ["DELETE", "/v1/factory/agents/a/delete"],
      ["POST", "/v1/factory/agents/a/delete?force=1"],
      ["POST", "/v1/factory/agents/a/versions/1.0.0/delete?force=1"],
      ["POST", "/v1/factory/agents/%2e%2e/delete"],
      ["GET", "/v1/factory/agents/%2f/status"],
      ["GET", "/v1/tasks/demo-id/stop"],
    ])
      expect(validFactoryRoute(method, path)).toBe(false);
  });
  it("admits only the documented method and identifiers for assembly work", () => {
    const root = "/v1/factory/assemblies";
    for (const [method, path] of [
      ["GET", root],
      ["GET", root + "/options"],
      ["GET", root + "/draft"],
      ["GET", root + "/draft/workspace"],
      ["POST", root + "/draft/workspace/read"],
      ["POST", root + "/draft/workspace/import"],
      ["GET", root + "/draft/candidates/snapshot/source"],
      ["POST", root],
      ["POST", root + "/draft/save"],
      ["POST", root + "/draft/suggest"],
      ["POST", root + "/draft/generate"],
      ["POST", root + "/draft/delete"],
      ["POST", root + "/draft/runs"],
      ["POST", root + "/draft/operations/op/stop"],
      ["POST", root + "/draft/runs/trial/accept"],
      ["POST", root + "/draft/runs/trial/optimize"],
      ["POST", root + "/draft/publish"],
      ["GET", "/v1/tasks/capability-options"],
      ["GET", "/v1/factory/agents/qa/versions/1.2.0%2Bnotes/upgrade"],
      ["GET", "/v1/factory/assembly-resources"],
      ["POST", "/v1/factory/assembly-resources"],
      ["GET", "/v1/factory/assembly-resources/skill/rules/1.2.0"],
      ["POST", "/v1/factory/assembly-resources/mcp/read/1.0.0/state"],
      ["POST", "/v1/factory/agents/qa/versions/1.2.0%2Bnotes/delete"],
    ])
      expect(validFactoryRoute(method, path), path).toBe(true);
    for (const [method, path] of [
      ["POST", root + "/options"],
      ["POST", root + "/draft/workspace"],
      ["GET", root + "/draft/workspace/import"],
      ["POST", root + "/%2f/workspace/read"],
      ["POST", root + "/draft/workspace/other"],
      ["POST", root + "/draft/workspace/read?path=file"],
      ["POST", "/v1/factory/agents/qa/versions/1.2.0/upgrade"],
      ["GET", "/v1/factory/agents/qa/versions/1.2.0/upgrade?file=extra"],
      ["GET", root + "/draft/save"],
      ["POST", root + "/draft/publish?force=1"],
      ["POST", root + "/../save"],
      ["GET", root + "/draft/candidates/%2F/source"],
      ["POST", "/v1/factory/assembly-resources/unknown/read/1.0/state"],
      ["POST", "/v1/factory/assembly-resources/skill/rules/1.2.0"],
      ["POST", root + "/draft/candidates/snapshot/source"],
      ["GET", root + "/draft/runs/trial/optimize"],
      ["POST", root + "/draft/runs/%2F/optimize"],
    ])
      expect(validFactoryRoute(method, path), path).toBe(false);
  });
  it("reads masks and performs allowlisted requests through IPC without an address or token", async () => {
    const invoke = vi.fn().mockResolvedValue({
      mode: "live",
      endpoint: "http://127.0.0.1:3010",
      hasToken: true,
    });
    vi.stubGlobal("__TAURI_INTERNALS__", { invoke });
    expect(await getFactorySettings()).toEqual({
      mode: "live",
      endpoint: "http://127.0.0.1:3010",
      hasToken: true,
    });
    expect(invoke).toHaveBeenCalledWith("factory_get_settings", {}, undefined);
    const path = "/v1/factory/tasks?limit=8&state=running";
    await factoryApi.get(path);
    expect(invoke).toHaveBeenCalledWith(
      "factory_request",
      { method: "GET", path },
      undefined,
    );
    await factoryApi.download("task-a", "artifact-a", "演示.pdf");
    expect(invoke).toHaveBeenCalledWith(
      "factory_download",
      { taskId: "task-a", artifactId: "artifact-a", fileName: "演示.pdf" },
      undefined,
    );
    await factoryApi.post(
      "/v1/tasks/task-a/interactions/interaction-a/respond",
      { response: { ok: true } },
      { idempotencyKey: "retry-one" },
    );
    expect(invoke).toHaveBeenCalledWith(
      "factory_request",
      {
        method: "POST",
        path: "/v1/tasks/task-a/interactions/interaction-a/respond",
        body: { response: { ok: true } },
        idempotencyKey: "retry-one",
      },
      undefined,
    );
  });
  it("cancels an outstanding native long poll when the page is left", async () => {
    const invoke = vi
      .fn()
      .mockImplementation((command: string) =>
        command === "factory_cancel_read"
          ? Promise.resolve()
          : new Promise(() => {}),
      );
    vi.stubGlobal("__TAURI_INTERNALS__", { invoke });
    const controller = new AbortController();
    const query = factoryApi.get(
      "/v1/factory/changes?after=abc.1&waitMs=25000",
      controller.signal,
    );
    controller.abort();
    await expect(query).rejects.toMatchObject({ name: "AbortError" });
    const args = invoke.mock.calls[0][1] as { requestId: string };
    expect(args.requestId).toHaveLength(36);
    expect(invoke).toHaveBeenCalledWith(
      "factory_cancel_read",
      { requestId: args.requestId },
      undefined,
    );
  });
  it("protects methods, paths, opaque cursors and proxy targets", () => {
    expect(
      validFactoryRoute(
        "GET",
        "/v1/factory/agents?search=%E7%A8%8E%25_%2B&runtime=native&status=offline&offset=20",
      ),
    ).toBe(true);
    expect(
      validFactoryRoute("POST", "/v1/agents/a/versions/1.0.0%2Bbuild/approve"),
    ).toBe(true);
    expect(
      validFactoryRoute(
        "GET",
        "/v1/factory/changes?after=abc_-.1&waitMs=25000",
      ),
    ).toBe(true);
    for (const path of [
      "/v1/tasks/%2e%2e",
      "//bad/v1/factory/tasks",
      "/v1/factory/changes?after=0&after=2",
      "/v1/factory/changes?waitMs=25001",
      "/v1/factory/tasks?url=http://bad",
      "/v1/factory/tasks?search=unrelated",
      "/v1/factory/agents?search=first&search=second",
      "/v1/factory/agents?search=" + "a".repeat(161),
    ])
      expect(validFactoryRoute("GET", path)).toBe(false);
    expect(validFactoryRoute("POST", "/v1/agents/discover")).toBe(false);
    expect(validFactoryRoute("GET", "/v1/tasks/t/artifacts/a")).toBe(false);
    expect(validFactoryRoute("GET", "/v1/tasks/t/artifacts/a", true)).toBe(
      true,
    );
    expect(factoryOrigin("http://192.168.2.219:3010/")).toBe(
      "http://192.168.2.219:3010",
    );
    expect(factoryOrigin("http://121.28.95.155:3010/")).toBe(
      "http://121.28.95.155:3010",
    );
    expect(factoryOrigin("http://public.example/")).toBe(
      "http://public.example",
    );
    for (const input of [
      "https://host/path",
      "https://one@host",
      "https://host/?token=private",
      "https://host/#token",
    ])
      expect(() => factoryOrigin(input)).toThrow();
  });
});
