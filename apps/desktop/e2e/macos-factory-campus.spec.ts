import { expect as playwrightExpect, test, type Page } from "@playwright/test";

// Hosted macOS runners render the 3D scene in a headless browser.
const expect = playwrightExpect.configure({ timeout: 15_000 });
test.describe.configure({ timeout: 60_000 });

test.skip(
  process.platform === "win32" || process.env.TAURI_ENV_PLATFORM === "windows",
  "macOS 园区仅在 Mac 开发构建中提供",
);

async function installDesktop(page: Page, platform: "macos" | "windows") {
  await page.addInitScript((platform) => {
    Object.defineProperty(navigator, "userAgent", {
      value:
        platform === "macos"
          ? "Mozilla/5.0 (Macintosh; Intel Mac OS X)"
          : "Mozilla/5.0 (Windows NT 10.0)",
    });
    const requests: string[] = [];
    const control = {
      refresh: false,
      partial: false,
      paginated: false,
      planning: false,
    };
    Object.defineProperty(window, "__campusControl", { value: control });
    Object.defineProperty(window, "__campusFactoryRequests", {
      value: requests,
    });
    Object.defineProperty(window, "isTauri", { value: true });
    Object.defineProperty(window, "__TAURI_INTERNALS__", {
      value: {
        async invoke(command: string) {
          if (command.startsWith("factory_")) requests.push(command);
          if (command === "factory_get_settings") {
            return { mode: "demo", endpoint: "", hasToken: false };
          }
          if (command.startsWith("factory_"))
            throw new Error("离线预览调用了中台接口");
          return null;
        },
      },
    });
  }, platform);
}

function workbench(page: Page) {
  return page.getByRole("complementary", { name: "任务工作台" });
}

async function openRecord(page: Page, group: string, goal: string) {
  const card = workbench(page);
  await card.getByRole("button", { name: group, exact: true }).click();
  await card
    .getByRole("list")
    .getByRole("button", { name: new RegExp(goal) })
    .click();
}

test("macOS 离线 3D 园区可剖切六栋厂房、切换示例工单和查看成果", async ({
  page,
}, info) => {
  test.setTimeout(90_000);
  await installDesktop(page, "macos");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1024, height: 656 });
  await page.goto("/");
  const view = page.locator(".mac-campus-viewport");
  await expect(view).toHaveAttribute("data-renderer", "ready", {
    timeout: 40_000,
  });
  await expect(page.getByText("示例数据")).toBeVisible();
  await expect(view.locator("canvas")).toBeVisible();
  await expect(page.getByText(/右车道.*交接方向/)).toHaveCount(0);
  const rooms = [
    "需求接待大厅",
    "智能体中台",
    "智能体协作",
    "企业资产",
    "运行时支撑",
    "成果与验收",
  ];
  const stationNames = [
    "渠道接入",
    "编排台",
    "智能体工位",
    "资料查阅台",
    "运行时机柜",
    "交付回执台",
  ];
  for (const [index, room] of rooms.entries()) {
    await view.getByRole("button", { name: "查看" + room + "剖切" }).click();
    await expect(page.getByText(room + " · 剖切")).toBeVisible();
    await expect(view).toHaveAttribute("data-transition", "idle");
    await expect(
      page.getByRole("region", { name: room, exact: true }),
    ).toBeVisible();
    await expect(
      view.getByRole("button", { name: "查看" + stationNames[index] }),
    ).toBeVisible();
    await view
      .locator("canvas")
      .screenshot({ path: info.outputPath("cutaway-" + index + ".png") });
    await view.locator("canvas").click({ position: { x: 110, y: 110 } });
    await expect(page.getByRole("heading", { name: "栖知园区" })).toBeVisible();
  }
  await openRecord(page, "待我处理", "产品说明页");
  await page
    .getByRole("region", { name: "任务过程" })
    .getByRole("button", { name: /需要确认发布渠道/ })
    .click();
  await expect(view).toHaveAttribute("data-route-count", "0");
  await expect(
    page.getByText("请确认说明页用于官网还是客户工作台。").first(),
  ).toBeVisible();
  await page.screenshot({ path: info.outputPath("waiting.png") });
  await openRecord(page, "已结束", "园区运行周报");
  await expect(view).toHaveAttribute("data-route-count", "3");
  await expect(
    page.getByText("请确认说明页用于官网还是客户工作台。"),
  ).toHaveCount(0);
  await expect(page.getByText("v2", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: /查看成果.*园区运行周报/ }).click();
  await expect(
    page.getByText(
      "本周已整理工位运行与验收记录。两项待补资料已列入下周跟进。",
    ),
  ).toBeVisible();
  await page.screenshot({ path: info.outputPath("overview.png") });
  await page.getByRole("button", { name: "关闭窗口" }).click();
  await page.getByRole("button", { name: "收起过程" }).click();
  await expect(workbench(page).getByText("园区运行周报").first()).toBeVisible();
  await expect(page.getByText("v2", { exact: true })).toHaveCount(0);
  expect(
    (
      await page.evaluate(
        () => Reflect.get(window, "__campusFactoryRequests") as string[],
      )
    ).filter((command) => command !== "factory_get_settings"),
  ).toEqual([]);
});

test("滚轮缩放、拖拽旋转，进楼淡出后可返回原来的镜头", async ({
  page,
}, info) => {
  test.setTimeout(90_000);
  await installDesktop(page, "macos");
  await page.setViewportSize({ width: 1024, height: 656 });
  await page.goto("/");
  const view = page.locator(".mac-campus-viewport");
  const canvas = view.locator("canvas");
  const intake = view.getByRole("button", { name: "查看需求接待大厅剖切" });
  await expect(view).toHaveAttribute("data-renderer", "ready", {
    timeout: 25_000,
  });
  const start = await intake.getAttribute("style");
  const area = (await canvas.boundingBox())!;
  await page.mouse.move(
    area.x + area.width * 0.53,
    area.y + area.height * 0.54,
  );
  await page.mouse.wheel(0, -210);
  await expect(intake).not.toHaveAttribute("style", start!);
  const zoomed = await intake.getAttribute("style");
  await page.mouse.down();
  await page.mouse.move(
    area.x + area.width * 0.6,
    area.y + area.height * 0.55,
    { steps: 4 },
  );
  await page.mouse.up();
  await expect(intake).not.toHaveAttribute("style", zoomed!);
  await expect(page.getByText("智能体中台 · 剖切")).toHaveCount(0);
  const orbit = await intake.getAttribute("style");

  // A slow browser can finish a transition before Playwright returns from click.
  await view.evaluate((element) => {
    const completed: string[] = [];
    Reflect.set(element, "completedTransitions", completed);
    new MutationObserver((records) => {
      for (const record of records)
        if (record.oldValue === "moving") completed.push("moving");
    }).observe(element, {
      attributeFilter: ["data-transition"],
      attributeOldValue: true,
    });
  });
  const completedTransitions = () =>
    view.evaluate(
      (element) =>
        (Reflect.get(element, "completedTransitions") as string[]).length,
    );

  await view.getByRole("button", { name: "查看智能体中台剖切" }).click();
  await expect.poll(completedTransitions).toBe(1);
  await expect(view).toHaveAttribute("data-transition", "idle");
  await expect(page.getByText("智能体中台 · 剖切")).toBeVisible();
  const dispatch = view.getByRole("button", { name: "查看编排台" });
  await expect(dispatch).toBeVisible();
  const before = await dispatch.getAttribute("style");
  const startDrag = {
    x: area.x + area.width * 0.61,
    y: area.y + area.height * 0.57,
  };
  expect(
    await page.evaluate(
      ({ x, y }) => document.elementFromPoint(x, y)?.tagName,
      startDrag,
    ),
  ).toBe("CANVAS");
  await page.mouse.move(startDrag.x, startDrag.y);
  await page.mouse.down();
  await page.mouse.move(
    area.x + area.width * 0.62,
    area.y + area.height * 0.53,
    { steps: 4 },
  );
  await page.mouse.up();
  await expect(dispatch).not.toHaveAttribute("style", before!);
  await canvas.screenshot({ path: info.outputPath("rotated-cutaway.png") });

  await page
    .getByRole("region", { name: "智能体中台", exact: true })
    .getByRole("button", { name: "返回任务" })
    .click();
  await expect.poll(completedTransitions).toBe(2);
  await expect(view).toHaveAttribute("data-transition", "idle");
  await expect(intake).toBeVisible();
  const restored = await intake.getAttribute("style");
  const position = (style: string | null) =>
    [...(style ?? "").matchAll(/([-\d.]+)%/g)].map((m) => Number(m[1]));
  const [x, y] = position(orbit);
  const [rx, ry] = position(restored);
  expect(rx).toBeCloseTo(x, 2);
  expect(ry).toBeCloseTo(y, 2);
});

test("可直接点建筑模型和外部空白，室内工位与详情保持剖切", async ({ page }) => {
  await installDesktop(page, "macos");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/");
  const view = page.locator(".mac-campus-viewport");
  const canvas = view.locator("canvas");
  await expect(view).toHaveAttribute("data-renderer", "ready", {
    timeout: 25_000,
  });
  await expect(
    view.getByRole("button", { name: "查看智能体中台剖切" }),
  ).toBeVisible();
  const c = (await canvas.boundingBox())!;
  await canvas.click({ position: { x: c.width * 0.5, y: c.height * 0.49 } });
  await expect(page.getByText("智能体中台 · 剖切")).toBeVisible();
  await expect(view).toHaveAttribute("data-transition", "idle");
  await canvas.click({ position: { x: c.width * 0.58, y: c.height * 0.54 } });
  await expect(
    page.getByRole("heading", { name: "智能体中台 · 剖切" }),
  ).toBeVisible();
  await view.getByRole("button", { name: "查看编排台" }).click();
  const station = page.getByRole("region", { name: "编排台" });
  await station.getByRole("heading", { name: "编排台" }).click();
  await expect(
    page.getByRole("heading", { name: "智能体中台 · 剖切" }),
  ).toBeVisible();
  await canvas.click({ position: { x: 110, y: 110 } });
  await expect(page.getByRole("heading", { name: "栖知园区" })).toBeVisible();
  await expect(station).toHaveCount(0);
  await expect(page.getByRole("button", { name: "返回园区" })).toHaveCount(0);
});

test("离线园区可以用原有表单创建示例工单并返回园区", async ({ page }) => {
  await installDesktop(page, "macos");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page.getByRole("button", { name: "新建工单", exact: true }).click();
  const form = page.getByRole("dialog", { name: "新建需求" });
  await form
    .getByRole("textbox", { name: "需求内容" })
    .fill("园区新增示例工单");
  await form.getByRole("button", { name: "提交并跟随" }).click();
  await expect(form).toHaveCount(0);
  await expect(page.getByText("园区新增示例工单").first()).toBeVisible();
  await page.getByRole("button", { name: "返回 3D 园区" }).click();
  await expect(page.getByRole("heading", { name: "栖知园区" })).toBeVisible();
});

test("Windows 工厂仍使用原有页", async ({ page }) => {
  await installDesktop(page, "windows");
  await page.goto("/");
  await expect(page.locator(".fc-map")).toBeVisible();
  await expect(page.locator(".mac-campus")).toHaveCount(0);
});

async function installLiveCampus(
  page: Page,
  options: {
    paginated?: boolean;
    slow?: boolean;
    fail?: boolean;
    review?: boolean;
    preview?: boolean;
    fullRoute?: boolean;
  } = {},
) {
  await page.addInitScript((options) => {
    Object.defineProperty(navigator, "userAgent", {
      value: "Mozilla/5.0 (Macintosh; Intel Mac OS X)",
    });
    const requests: string[] = [];
    const control = {
      add: false,
      empty: false,
      changed: false,
      hold: Boolean(options.slow),
      fail: Boolean(options.fail),
    };
    Reflect.set(window, "__campusControl", control);
    Reflect.set(window, "__campusPaths", requests);
    Reflect.set(window, "isTauri", true);
    const tasks = [
      {
        taskId: "closed",
        goal: "最新已结束任务",
        state: "accepted",
        createdAt: "2026-12-01T04:00:00Z",
      },
      {
        taskId: "audit",
        goal: "采购合规核对",
        state: "running",
        createdAt: "2026-12-01T03:00:00Z",
      },
      {
        taskId: "channel",
        goal: "发布渠道确认",
        state: options.review ? "awaiting_review" : "awaiting_user_input",
        createdAt: "2026-12-01T02:00:00Z",
      },
    ].map((item) => ({
      ...item,
      id: item.taskId,
      sourceSystem: "qizhi_desktop",
      acceptanceMode: "human_review",
      planVersion: 1,
      updatedAt: item.createdAt,
    }));
    const timestamp = "2026-12-01T04:01:00Z";
    let answering = false;
    let cursor = 0;
    const rpc = async (
      command: string,
      args: {
        path?: string;
        method?: string;
        body?: { response?: { decision?: string }; goal?: string };
        idempotencyKey?: string;
        taskId?: string;
        artifactId?: string;
        kind?: string;
      } = {},
    ) => {
      if (command === "factory_get_settings")
        return {
          mode: "live",
          endpoint: "http://127.0.0.1:3010",
          hasToken: true,
        };
      if (command === "factory_cancel_read") return null;
      if (options.preview && command === "factory_preview_campus_file") {
        if (args.taskId !== "audit") throw new Error("成果不属于选中任务");
        if (args.artifactId === "artifact-audit" && args.kind === "text")
          return {
            kind: "text",
            body: "# 核对结果\n\n**已匹配** 12 份采购记录。",
          };
        if (args.artifactId === "archive-audit" && args.kind === "zip")
          return {
            kind: "archive",
            names: ["index.html", "styles.css"],
            total: 2,
          };
        throw new Error("请求了其他成果");
      }
      if (options.preview && command === "factory_preview_png") {
        if (args.taskId !== "audit" || args.artifactId !== "image-audit")
          throw new Error("图片不属于选中任务");
        return Array.from(
          atob(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGMwaNgDAAJQAW1eDUMqAAAAAElFTkSuQmCC",
          ),
          (byte) => byte.charCodeAt(0),
        );
      }
      if (command !== "factory_request") return null;
      const url = new URL(args.path!, "http://factory.test");
      const path = url.pathname;
      requests.push((args.method ?? "GET") + " " + url.pathname + url.search);
      if (path === "/v1/factory/overview")
        return {
          areas: Object.fromEntries(
            [
              "intake",
              "control",
              "line",
              "quality",
              "delivery",
              "assets",
              "runtime",
              "monitor",
            ].map((id) => [
              id,
              { state: "idle", metrics: {}, recentActivities: [] },
            ]),
          ),
          observedAt: timestamp,
          recentActivities: [],
          cursor: String(cursor),
        };
      if (path === "/v1/factory/changes") {
        await new Promise((resolve) => setTimeout(resolve, 75));
        const changed = control.changed;
        control.changed = false;
        if (changed) cursor++;
        return {
          cursor: String(cursor),
          hasMore: false,
          items: changed
            ? [{ id: cursor, taskId: "channel", occurredAt: timestamp }]
            : [],
        };
      }
      if (path === "/v1/factory/tasks") {
        const offset = Number(url.searchParams.get("offset") ?? 0);
        const take = options.paginated
          ? 1
          : Number(url.searchParams.get("limit") ?? 25);
        const source = control.empty
          ? []
          : control.add
            ? [
                {
                  ...tasks[0],
                  id: "new",
                  taskId: "new",
                  goal: "后来提交的任务",
                  createdAt: "2026-12-01T06:00:00Z",
                },
                ...tasks,
              ]
            : tasks;
        return {
          items: source.slice(offset, offset + take),
          offset,
          limit: take,
          total: source.length,
          observedAt: timestamp,
        };
      }
      if (path === "/v1/tasks" && args.method === "POST") {
        if (args.body?.goal !== "园区补充核对")
          throw new Error("未收到工单需求");
        return { taskId: "audit", state: "queued" };
      }
      if (
        path === "/v1/tasks/channel/interactions/question/respond" &&
        args.method === "POST"
      ) {
        if (args.body?.response?.decision !== "confirm" || !args.idempotencyKey)
          throw new Error("问答请求缺少当前任务的决定或幂等键");
        answering = true;
        tasks[2].state = "running";
        tasks[2].updatedAt = timestamp;
        return { state: "resuming", interactionId: "question" };
      }
      const item = tasks.find((entry) => path === "/v1/tasks/" + entry.taskId);
      if (!item) throw new Error("未声明的接口 " + path);
      if (item.taskId === "closed" && control.hold)
        while (control.hold)
          await new Promise((resolve) => setTimeout(resolve, 35));
      if (item.taskId === "channel" && control.fail)
        throw new Error("详情暂不可用");
      const channel = item.taskId === "channel",
        audit = item.taskId === "audit";
      const planId = "plan-" + item.taskId;
      const fullRoute = options.fullRoute && item.taskId === "closed";
      return {
        task: {
          id: item.taskId,
          goal: item.goal,
          state: item.state,
          source_system: item.sourceSystem,
          acceptance_mode: item.acceptanceMode,
          created_at: item.createdAt,
          updated_at: item.updatedAt,
          current_plan_version: 1,
          revision_number: 1,
        },
        planSummary: {
          summary: channel ? "先确认官网发布范围" : "已编排核对计划",
        },
        plans: [
          {
            id: planId,
            version: 1,
            state: "compiled",
            created_at: timestamp,
            plan: {},
          },
        ],
        nodes: channel
          ? [
              {
                id: "confirm-channel",
                plan_id: planId,
                node_key: "confirm",
                node_type: "human_interaction",
                display_title: "核对渠道范围",
                rationale: "只在审批过的范围公开内容",
                state: answering ? "completed" : "awaiting_user_input",
                updated_at: "2026-12-01T04:02:00Z",
              },
            ]
          : fullRoute
            ? [
                {
                  id: "closed-node",
                  plan_id: planId,
                  node_key: "closed",
                  node_type: "agent_call",
                  display_title: "编写结果",
                  state: "completed",
                  updated_at: "2026-12-01T04:05:00Z",
                },
              ]
            : [],
        attempts: fullRoute
          ? [
              {
                id: "closed-attempt",
                instance_id: "closed-instance",
                task_node_id: "closed-node",
                attempt_number: 1,
                state: "completed",
                created_at: "2026-12-01T04:03:00Z",
                updated_at: "2026-12-01T04:05:00Z",
              },
            ]
          : [],
        activities: [],
        acceptanceRounds:
          channel && options.review
            ? [
                {
                  id: "review-1",
                  round: 1,
                  revision_number: 1,
                  decision: null,
                  created_at: timestamp,
                  decided_at: null,
                  criteria: [{ id: "confirm", requirement: "核对发布范围" }],
                  assessment: {
                    items: [
                      {
                        id: "confirm",
                        status: "met",
                        reason: "已与提交记录核对",
                      },
                    ],
                  },
                },
              ]
            : [],
        ...(channel && options.review ? { currentReviewId: "review-1" } : {}),
        artifacts: audit
          ? [
              {
                id: "artifact-audit",
                fileName: options.preview
                  ? "合规核对清单.md"
                  : "合规核对清单.txt",
                mediaType: options.preview
                  ? "text/markdown; charset=utf-8"
                  : "text/plain",
                revision: 1,
                createdAt: timestamp,
              },
              ...(options.preview
                ? [
                    {
                      id: "image-audit",
                      fileName: "核对图.png",
                      mediaType: "image/png",
                      revision: 1,
                      createdAt: timestamp,
                    },
                    {
                      id: "archive-audit",
                      fileName: "交付包.zip",
                      mediaType: "application/octet-stream",
                      revision: 1,
                      createdAt: timestamp,
                    },
                    {
                      id: "unsupported-audit",
                      fileName: "原始资料.bin",
                      mediaType: "application/octet-stream",
                      revision: 1,
                      createdAt: timestamp,
                    },
                  ]
                : []),
            ]
          : [],
        inputs: audit
          ? [
              {
                id: "input-audit",
                displayName: "采购清单.pdf",
                sourceType: "upload",
                createdAt: timestamp,
              },
            ]
          : [],
        interactions:
          channel && !options.review
            ? [
                {
                  id: "question",
                  taskNodeId: "confirm-channel",
                  state: answering ? "resumed" : "pending",
                  title: "确认发布渠道",
                  prompt: "是否发布到官网？",
                  requestedAt: "2026-12-01T04:03:00Z",
                  responseSchema: {
                    properties: {
                      decision: { type: "string", enum: ["confirm", "reject"] },
                    },
                    required: ["decision"],
                  },
                  ...(answering
                    ? {
                        answer: { decision: "confirm" },
                        answeredAt: timestamp,
                        resumedAt: timestamp,
                      }
                    : {}),
                },
              ]
            : [],
        ...(item.taskId === "closed"
          ? {
              delivery: {
                revisionNumber: 1,
                answers: [
                  {
                    nodeKey: "closed",
                    title: "已结束报告",
                    body: "仅属于已结束任务的内容",
                    format: "text",
                  },
                ],
                artifactIds: [],
                supportingArtifactIds: [],
              },
            }
          : {}),
      };
    };
    Reflect.set(window, "__TAURI_INTERNALS__", { invoke: rpc });
  }, options);
}

function recordedPaths(page: Page) {
  return page.evaluate(() => Reflect.get(window, "__campusPaths") as string[]);
}

test("实况园区可以提交工单并访问现有工厂工作台", async ({ page }) => {
  await installLiveCampus(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page.getByRole("button", { name: "新建工单", exact: true }).click();
  const form = page.getByRole("dialog", { name: "新建需求" });
  await form.getByRole("textbox", { name: "需求内容" }).fill("园区补充核对");
  await form.getByRole("button", { name: "提交并跟随" }).click();
  await expect(form).toHaveCount(0);
  expect(await recordedPaths(page)).toContain("POST /v1/tasks");
  await page.getByRole("button", { name: "返回 3D 园区" }).click();
  await page.getByRole("button", { name: "工厂工作台", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "事务", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "工单队列", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "工厂说明", exact: true }),
  ).toBeVisible();
  await expect(form).toHaveCount(0);
});

test("已交付任务的地面箭头从需求连到验收，切换后只绘制当前任务", async ({
  page,
}, info) => {
  await installLiveCampus(page, { fullRoute: true });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/");
  const view = page.locator(".mac-campus-viewport");
  await expect(view).toHaveAttribute("data-renderer", "ready", {
    timeout: 25_000,
  });
  const canvas = view.locator("canvas");
  await expect(canvas).toHaveAttribute(
    "data-rendered-routes",
    "intake-hub hub-agents agents-runtime runtime-output",
  );
  await page.screenshot({ path: info.outputPath("task-ground-route.png") });
  await openRecord(page, "待我处理", "发布渠道确认");
  await expect(canvas).toHaveAttribute("data-rendered-routes", "intake-hub");
});

test("园区在任务上方直接预览归档成果并保留下载", async ({ page }) => {
  await installLiveCampus(page, { preview: true });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await openRecord(page, "执行中", "采购合规核对");
  const dock = page.getByRole("region", { name: "任务过程" });
  const openOutput = async (fileName: string) => {
    await dock
      .getByRole("button", { name: `查看成果 · ${fileName}`, exact: false })
      .click();
    const preview = page.getByRole("dialog", { name: fileName, exact: true });
    await expect(
      preview.getByRole("button", { name: "下载文件" }),
    ).toBeVisible();
    return preview;
  };
  const markdown = await openOutput("合规核对清单.md");
  await expect(
    markdown.getByRole("heading", { name: "核对结果" }),
  ).toBeVisible();
  await markdown.getByRole("button", { name: "关闭窗口" }).click();
  const image = await openOutput("核对图.png");
  await expect
    .poll(() =>
      image
        .getByRole("img", { name: "核对图.png" })
        .evaluate((img: HTMLImageElement) => img.naturalWidth),
    )
    .toBe(1);
  await image.getByRole("button", { name: "关闭窗口" }).click();
  const archive = await openOutput("交付包.zip");
  await expect(archive.getByText("index.html")).toBeVisible();
  await expect(archive.getByText("styles.css")).toBeVisible();
  await archive.getByRole("button", { name: "关闭窗口" }).click();
  const unsupported = await openOutput("原始资料.bin");
  await expect(unsupported.getByText(/此格式暂不支持预览/)).toBeVisible();
});

test("默认选最新任务，分类浏览和迟到的旧响应不会切换园区", async ({ page }) => {
  await installLiveCampus(page, { slow: true });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/");
  const card = workbench(page);
  const dock = page.getByRole("region", { name: "任务过程" });
  await expect(
    card.getByRole("button", { name: "已结束", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(
    card.getByRole("list").getByRole("button", { name: /最新已结束任务/ }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect
    .poll(async () => [
      ...new Set(
        (await recordedPaths(page)).filter((item) =>
          item.startsWith("GET /v1/tasks/"),
        ),
      ),
    ])
    .toEqual(["GET /v1/tasks/closed"]);
  await card.getByRole("button", { name: "执行中", exact: true }).click();
  await expect(card.getByText("最新已结束任务", { exact: true })).toBeVisible();
  await card
    .getByRole("list")
    .getByRole("button", { name: /采购合规核对/ })
    .click();
  await expect(
    dock.getByRole("button", { name: /合规核对清单/ }),
  ).toBeVisible();
  await page.evaluate(() =>
    Object.assign(Reflect.get(window, "__campusControl"), {
      hold: false,
      add: true,
      changed: true,
    }),
  );
  await expect
    .poll(
      async () =>
        (await recordedPaths(page)).filter((item) =>
          item.includes("/v1/factory/tasks?"),
        ).length,
    )
    .toBeGreaterThan(1);
  await expect(
    dock.getByRole("button", { name: /合规核对清单/ }),
  ).toBeVisible();
  await expect(dock.getByRole("button", { name: /已结束报告/ })).toHaveCount(0);
  await expect(dock.getByText("等待用户决策")).toHaveCount(0);
  await expect(
    card.getByRole("list").getByRole("button", { name: /采购合规核对/ }),
  ).toHaveAttribute("aria-pressed", "true");
  await dock.getByRole("button", { name: "需求接待大厅", exact: true }).click();
  const intake = page.getByRole("region", { name: "需求接待大厅" });
  await expect(intake.getByText("任务资料 · 采购清单.pdf")).toBeVisible();
  await expect(intake.getByText("发布渠道确认")).toHaveCount(0);
});

test("等待建筑先显示问题与依据，提交后刷新同一任务和分类", async ({
  page,
}, info) => {
  await installLiveCampus(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/");
  await openRecord(page, "待我处理", "发布渠道确认");
  await page
    .getByRole("region", { name: "任务过程" })
    .getByRole("button", { name: /确认发布渠道 · 智能体中台/ })
    .click();
  const hub = page.getByRole("region", { name: "智能体中台" });
  await expect(hub.getByText("等待用户决策")).toBeVisible();
  await expect(hub.getByText("是否发布到官网？").first()).toBeVisible();
  await hub.getByText("查看决策依据", { exact: true }).click();
  await expect(
    hub.locator(".mac-campus-evidence").getByText("只在审批过的范围公开内容"),
  ).toBeVisible();
  await page.screenshot({ path: info.outputPath("task-decision.png") });
  await hub.getByLabel("决定").selectOption('"confirm"');
  await hub.getByRole("button", { name: "提交答复并继续" }).click();
  await expect(hub.getByText("等待用户决策")).toHaveCount(0);
  await expect(hub.getByRole("heading", { name: "用户答复" })).toBeVisible();
  await expect(hub.getByRole("heading", { name: "已恢复执行" })).toBeVisible();
  const paths = await recordedPaths(page);
  expect(paths.filter((path) => path.startsWith("POST"))).toEqual([
    "POST /v1/tasks/channel/interactions/question/respond",
  ]);
  await expect(
    workbench(page).getByRole("button", { name: "执行中", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(
    workbench(page)
      .getByRole("list")
      .getByRole("button", { name: /发布渠道确认/ }),
  ).toHaveAttribute("aria-pressed", "true");
});

test("从建筑返回时保留原任务和它的过程", async ({ page }) => {
  await installLiveCampus(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/");
  await openRecord(page, "待我处理", "发布渠道确认");
  const task = page.getByRole("region", { name: "任务过程" });
  const decision = task.getByRole("button", {
    name: /确认发布渠道 · 智能体中台/,
  });
  await decision.click();
  await page
    .getByRole("region", { name: "智能体中台" })
    .getByRole("button", { name: "返回任务" })
    .click();
  await expect(task.getByRole("heading", { name: "任务过程" })).toBeFocused();
  await expect(decision).toBeVisible();
  await expect(
    workbench(page)
      .getByRole("list")
      .getByRole("button", { name: /发布渠道确认/ }),
  ).toHaveAttribute("aria-pressed", "true");
});

test("建筑正文滚动时，建筑名称和返回按钮留在卡片顶部", async ({
  page,
}, info) => {
  await installLiveCampus(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1024, height: 680 });
  await page.goto("/");
  await openRecord(page, "待我处理", "发布渠道确认");
  await page
    .getByRole("region", { name: "任务过程" })
    .getByRole("button", { name: /确认发布渠道 · 智能体中台/ })
    .click();
  const building = page.getByRole("region", { name: "智能体中台" });
  await building.getByText("查看决策依据", { exact: true }).click();
  const title = building.getByRole("heading", { name: "智能体中台" });
  const step = building.getByRole("heading", { name: "核对渠道范围" });
  const titleY = (await title.boundingBox())!.y;
  const stepY = (await step.boundingBox())!.y;
  await step.scrollIntoViewIfNeeded();
  expect((await step.boundingBox())!.y).toBeLessThan(stepY);
  expect((await title.boundingBox())!.y).toBeCloseTo(titleY);
  await expect(
    building.getByRole("button", { name: "返回任务" }),
  ).toBeInViewport();
  await page.screenshot({ path: info.outputPath("building-after-scroll.png") });
});

test("参观沿选中任务记录进入中台并到交付，窄窗口可收起卡片", async ({
  page,
}, info) => {
  await installLiveCampus(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/");
  const view = page.locator(".mac-campus-viewport");
  await expect(view).toHaveAttribute("data-renderer", "ready", {
    timeout: 25_000,
  });
  await page.getByRole("button", { name: "参观园区" }).click();
  const map = page.getByRole("region", { name: "智能工厂 3D 园区" });
  expect(await view.locator("canvas").boundingBox()).toEqual(
    await map.boundingBox(),
  );
  const tour = page.getByRole("region", { name: "参观任务" });
  await expect(tour.getByRole("heading", { name: "接收需求" })).toBeVisible();
  await expect(tour.getByText("最新已结束任务")).toBeVisible();
  await tour.getByRole("button", { name: "下一步" }).click();
  await expect(tour.getByRole("heading", { name: "中台编排" })).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "智能体中台 · 剖切" }),
  ).toBeVisible();
  await tour.getByRole("button", { name: "下一步" }).click();
  await expect(tour.getByRole("heading", { name: "交付成果" })).toBeVisible();
  await expect(tour.getByText("发布渠道确认")).toHaveCount(0);
  await tour.getByRole("button", { name: "退出参观" }).click();
  await expect(page.getByRole("heading", { name: "栖知园区" })).toBeVisible();
  await expect(
    workbench(page)
      .getByRole("list")
      .getByRole("button", { name: /最新已结束任务/ }),
  ).toHaveAttribute("aria-pressed", "true");
  await page.screenshot({ path: info.outputPath("task-workbench.png") });
  await page.setViewportSize({ width: 695, height: 680 });
  await workbench(page)
    .getByRole("button", { name: "收起", exact: true })
    .click();
  await expect(
    workbench(page).getByRole("button", { name: "展开任务" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "参观园区" })).toBeVisible();
  await workbench(page).getByRole("button", { name: "展开任务" }).click();
  await expect(
    workbench(page).getByRole("button", { name: "待我处理" }),
  ).toBeVisible();
});

test("按需翻页，单条详情失败不会显示上一张任务的内容", async ({ page }) => {
  await installLiveCampus(page, { paginated: true, fail: true });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const card = workbench(page);
  await expect(
    card.getByRole("button", { name: "加载更多任务" }),
  ).toBeEnabled();
  expect(
    (await recordedPaths(page)).some((path) => path.includes("offset=1")),
  ).toBe(false);
  await card.getByRole("button", { name: "待我处理" }).click();
  await expect(card.getByText("已加载的任务中暂无此类任务。")).toBeVisible();
  await card.getByRole("button", { name: "加载更多任务" }).click();
  await expect
    .poll(async () =>
      (await recordedPaths(page)).some((path) => path.includes("offset=1")),
    )
    .toBe(true);
  await card.getByRole("button", { name: "加载更多任务" }).click();
  await openRecord(page, "待我处理", "发布渠道确认");
  const dock = page.getByRole("region", { name: "任务过程" });
  await expect(
    dock.getByText("任务详情暂不可用，仅显示列表状态。"),
  ).toBeVisible();
  await expect(dock.getByRole("button", { name: /已结束报告/ })).toHaveCount(0);
  await page.evaluate(
    () => (Reflect.get(window, "__campusControl").fail = false),
  );
  await dock.getByRole("button", { name: "重新读取任务" }).click();
  await expect(
    dock.getByRole("button", { name: /确认发布渠道 · 智能体中台/ }),
  ).toBeVisible();
});

test("验收弹窗在场景上方，按 Esc 回到当前建筑与验收轮次", async ({ page }) => {
  await installLiveCampus(page, { review: true });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await openRecord(page, "待我处理", "发布渠道确认");
  await page
    .getByRole("region", { name: "任务过程" })
    .getByRole("button", { name: /等待人工验收 · 成果与验收/ })
    .click();
  const room = page.getByRole("region", { name: "成果与验收" });
  await room.getByRole("button", { name: "退回重制" }).click();
  const modal = page.getByRole("dialog", { name: "退回重制" });
  await expect(modal).toBeVisible();
  await modal.getByRole("textbox").fill("请重新确认发布范围");
  await page.keyboard.press("Escape");
  await expect(modal).toHaveCount(0);
  await expect(room.getByText("等待人工验收", { exact: true })).toBeVisible();
  await expect(room.getByRole("button", { name: "确认验收" })).toBeEnabled();
  expect(
    (await recordedPaths(page)).filter((path) => path.startsWith("POST")),
  ).toEqual([]);
});

test("首页变化后重新从当前偏移翻页，空清单清掉旧任务浮层", async ({ page }) => {
  await installLiveCampus(page, { paginated: true });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const card = workbench(page);
  await card.getByRole("button", { name: "加载更多任务" }).click();
  await openRecord(page, "执行中", "采购合规核对");
  await page.evaluate(() =>
    Object.assign(Reflect.get(window, "__campusControl"), {
      add: true,
      changed: true,
    }),
  );
  await card.getByRole("button", { name: "已结束", exact: true }).click();
  await expect(
    card.getByRole("list").getByText("后来提交的任务"),
  ).toBeVisible();
  await expect(card.getByText("采购合规核对", { exact: true })).toBeVisible();
  const before = (await recordedPaths(page)).filter((path) =>
    path.includes("offset=1"),
  ).length;
  await card.getByRole("button", { name: "加载更多任务" }).click();
  await expect
    .poll(
      async () =>
        (await recordedPaths(page)).filter((path) => path.includes("offset=1"))
          .length,
    )
    .toBe(before + 1);
  await page.evaluate(() =>
    Object.assign(Reflect.get(window, "__campusControl"), {
      empty: true,
      changed: true,
    }),
  );
  await expect(card.getByText("采购合规核对", { exact: true })).toHaveCount(0);
  await expect(card.getByRole("list").getByRole("button")).toHaveCount(0);
  await expect(page.getByRole("region", { name: "任务过程" })).toHaveCount(0);
});
