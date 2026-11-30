import { expect, test, type Page } from "@playwright/test";
import { campusDemoTasks } from "../src/features/factory/mac-campus-demo";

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

async function openRecord(page: Page, goal: string) {
  await page.getByRole("button", { name: "工单记录", exact: true }).click();
  await page
    .getByRole("region", { name: "工单记录" })
    .getByRole("button", { name: new RegExp(goal) })
    .click();
}

test("macOS 离线 3D 园区可剖切六栋厂房、切换示例工单和查看成果", async ({
  page,
}, info) => {
  await installDesktop(page, "macos");
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/");
  const view = page.locator(".mac-campus-viewport");
  await expect(page.getByText("示例数据")).toBeVisible();
  await expect(view).toHaveAttribute("data-renderer", "ready", {
    timeout: 25_000,
  });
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
    await expect(page.getByRole("region", { name: "厂房详情" })).toHaveCount(0);
    await expect(
      view.getByRole("button", { name: "查看" + stationNames[index] }),
    ).toBeVisible();
    await view
      .locator("canvas")
      .screenshot({ path: info.outputPath("cutaway-" + index + ".png") });
    await page.getByRole("button", { name: "返回园区", exact: false }).click();
  }
  await openRecord(page, "产品说明页");
  await expect(view).toHaveAttribute("data-route-count", "1");
  await expect(
    page.getByText("请确认说明页用于官网还是客户工作台。"),
  ).toBeVisible();
  await expect(page.getByText("暂无成果")).toBeVisible();
  await page.screenshot({ path: info.outputPath("waiting.png") });
  await openRecord(page, "园区运行周报");
  await expect(view).toHaveAttribute("data-route-count", "0");
  await expect(view).toHaveAttribute("data-vehicle-count", "0");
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
  await page
    .getByRole("region", { name: "工单轨迹" })
    .getByRole("button", { name: "← 返回", exact: true })
    .click();
  await expect(view).toHaveAttribute("data-route-count", "1");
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
  await installDesktop(page, "macos");
  await page.setViewportSize({ width: 1280, height: 820 });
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
    { steps: 8 },
  );
  await page.mouse.up();
  await expect(intake).not.toHaveAttribute("style", zoomed!);
  await expect(page.getByText("智能体中台 · 剖切")).toHaveCount(0);
  const orbit = await intake.getAttribute("style");

  await view.getByRole("button", { name: "查看智能体中台剖切" }).click();
  await expect(view).toHaveAttribute("data-transition", "moving");
  await expect(view).toHaveAttribute("data-transition", "idle");
  await expect(page.getByText("智能体中台 · 剖切")).toBeVisible();
  const dispatch = view.getByRole("button", { name: "查看编排台" });
  await expect(dispatch).toBeVisible();
  const before = await dispatch.getAttribute("style");
  await page.mouse.move(
    area.x + area.width * 0.61,
    area.y + area.height * 0.57,
  );
  await page.mouse.down();
  await page.mouse.move(
    area.x + area.width * 0.62,
    area.y + area.height * 0.53,
    { steps: 8 },
  );
  await page.mouse.up();
  await expect(dispatch).not.toHaveAttribute("style", before!);
  await canvas.screenshot({ path: info.outputPath("rotated-cutaway.png") });

  await page.getByRole("button", { name: "返回园区", exact: false }).click();
  await expect(view).toHaveAttribute("data-transition", "moving");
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

test("可直接点建筑模型，减少动态效果时立即进入剖切", async ({ page }) => {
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
});

test("Windows 工厂仍使用原有页", async ({ page }) => {
  await installDesktop(page, "windows");
  await page.goto("/");
  await expect(page.locator(".fc-map")).toBeVisible();
  await expect(page.locator(".mac-campus")).toHaveCount(0);
});

test("总览显示在办交接，点组车下钻后仍能看到等待和路线", async ({
  page,
}, info) => {
  await installDesktop(page, "macos");
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/");
  const view = page.locator(".mac-campus-viewport");
  await expect(view).toHaveAttribute("data-renderer", "ready", {
    timeout: 25_000,
  });
  await expect(view).toHaveAttribute("data-route-count", "1");
  await expect(view).toHaveAttribute("data-vehicle-count", "2");
  const cart = view.getByRole("button", { name: "查看需求交接 1 笔" });
  await expect(cart).toBeVisible();
  const roadPosition = () => cart.evaluate((el) => parseFloat(el.style.left));
  const start = await roadPosition();
  await expect
    .poll(roadPosition, { timeout: 15_000 })
    .toBeGreaterThan(start + 22);
  await expect.poll(roadPosition, { timeout: 9_000 }).toBeLessThan(start + 4);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.screenshot({ path: info.outputPath("traffic-overview.png") });
  await cart.click();

  const group = page.getByRole("region", { name: "交接工单" });
  await expect(group.getByText("需求接待大厅 → 智能体中台")).toBeVisible();
  await expect(group.getByText("1 笔交接")).toBeVisible();
  await expect(group.getByText("园区运行周报")).toHaveCount(0);
  await group.getByRole("button", { name: /产品说明页/ }).click();
  await expect(view).toHaveAttribute("data-route-count", "1");
  await expect(view).toHaveAttribute("data-vehicle-count", "2");
  await expect(view.getByText("中台南门 · 等待")).toBeVisible();
  await expect(
    page.getByText("请确认说明页用于官网还是客户工作台。"),
  ).toBeVisible();
  await page.screenshot({ path: info.outputPath("traffic-waiting.png") });
  await page.getByRole("button", { name: "返回交接工单" }).click();
  await expect(group.getByText("1 笔交接")).toBeVisible();
});

test("可直接点停靠的货车，减少动效和键盘选择照常工作", async ({ page }) => {
  await installDesktop(page, "macos");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/");
  const view = page.locator(".mac-campus-viewport");
  await expect(view).toHaveAttribute("data-renderer", "ready", {
    timeout: 25_000,
  });
  const tag = view.getByRole("button", { name: "查看停靠等待 1 单" });
  await expect(tag).toBeVisible();
  const canvas = view.locator("canvas");
  const box = (await canvas.boundingBox())!;
  const anchor = await tag.evaluate((tag) => ({
    x: parseFloat(tag.style.left) / 100,
    y: parseFloat(tag.style.top) / 100,
  }));
  await canvas.click({
    // The badge points to the box. Click ahead and below it on the cab.
    position: { x: box.width * anchor.x + 14, y: box.height * anchor.y + 8 },
  });
  await expect(
    page.getByRole("region", { name: "交接工单" }).getByText("1 单等待"),
  ).toBeVisible();
  await page.getByRole("button", { name: "关闭", exact: true }).click();

  const movingGroup = view.getByRole("button", { name: "查看需求交接 1 笔" });
  const position = await movingGroup.getAttribute("style");
  await movingGroup.focus();
  await movingGroup.press("Enter");
  await expect(movingGroup).toHaveAttribute("style", position!);
  await expect(
    page.getByRole("region", { name: "交接工单" }).getByText("1 笔交接"),
  ).toBeVisible();
});

test("全幅园区点车不动镜头，底部工单切换时间轴并能点室内等待位", async ({
  page,
}, info) => {
  await installDesktop(page, "macos");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/");
  const view = page.locator(".mac-campus-viewport");
  await expect(view).toHaveAttribute("data-renderer", "ready", {
    timeout: 25_000,
  });
  const metrics = page.getByRole("region", { name: "园区运行概况" });
  await expect(metrics.getByText("交接中")).toBeVisible();
  await expect(metrics.getByText("等待中")).toBeVisible();
  await expect(metrics.getByText("01", { exact: true })).toHaveCount(2);
  await expect(view).toHaveAttribute("data-camera", "perspective");
  const initial = (await view.boundingBox())!;
  expect(initial.width).toBeGreaterThan(1250);
  expect(initial.height).toBeGreaterThan(790);
  const hub = view.getByRole("button", { name: "查看智能体中台剖切" });
  const hubPosition = await hub.getAttribute("style");
  await view.getByRole("button", { name: "查看需求交接 1 笔" }).click();
  await expect(hub).toHaveAttribute("style", hubPosition!);
  expect(await view.boundingBox()).toEqual(initial);
  const group = page.getByRole("region", { name: "交接工单" });
  expect((await group.boundingBox())!.y).toBeGreaterThan(475);
  await page.screenshot({ path: info.outputPath("bottom-handoffs.png") });
  await group.getByRole("button", { name: /产品说明页/ }).click();
  const timeline = page.getByRole("list", { name: "工单时间轴" });
  await expect(timeline).toBeVisible();
  await expect(hub).toHaveAttribute("style", hubPosition!);
  await page.screenshot({ path: info.outputPath("timeline.png") });
  await timeline.getByRole("button", { name: "智能体中台" }).click();
  const station = view.getByRole("button", { name: "查看等待位" });
  await expect(station).toBeVisible();
  await station.click();
  const dock = page.getByRole("region", { name: "工位详情" });
  await expect(dock.getByText("1 张关联工单")).toBeVisible();
  await station.click();
  await expect(
    dock.getByText("请确认说明页用于官网还是客户工作台。"),
  ).toBeVisible();
  await page.screenshot({ path: info.outputPath("station.png") });
  await page.keyboard.press("Escape");
  await expect(dock.getByRole("button", { name: "查看工单" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dock).toHaveCount(0);
  const canvas = view.locator("canvas");
  const box = (await canvas.boundingBox())!;
  await canvas.click({
    position: { x: box.width * 0.5, y: box.height * 0.55 },
  });
  await expect(dock.getByRole("heading", { name: "编排台" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(timeline).toBeVisible();
  await expect(hub).toHaveAttribute("style", hubPosition!);
});

test("30 笔同类交接与 12 单验收等待各用一辆车，工单可翻页和下钻", async ({
  page,
}, info) => {
  await installDesktop(page, "macos");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1080, height: 680 });
  const [example] = campusDemoTasks;
  const transfers = Array.from({ length: 30 }, (_, index) => ({
    ...example,
    task: {
      ...example.task,
      id: "transfer-" + index,
      goal: "交接样例 " + (index + 1),
      state: "running",
    },
    interactions: [],
  }));
  const reviews = Array.from({ length: 12 }, (_, index) => ({
    ...example,
    task: {
      ...example.task,
      id: "review-" + index,
      goal: "验收样例 " + (index + 1),
      state: "awaiting_review",
    },
    plans: [],
    interactions: [],
  }));
  // Substitute the offline module only in this dev-server test.
  await page.route("**/mac-campus-demo.ts*", (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body:
        "export const campusDemoTasks = " +
        JSON.stringify([...transfers, ...reviews]),
    }),
  );
  await page.goto("/");
  const view = page.locator(".mac-campus-viewport");
  await expect(view).toHaveAttribute("data-renderer", "ready", {
    timeout: 25_000,
  });
  await expect(view).toHaveAttribute("data-vehicle-count", "2");
  await expect(view).toHaveAttribute("data-route-count", "1");
  const handoff = view.getByRole("button", { name: "查看需求交接 30 笔" });
  const waiting = view.getByRole("button", { name: "查看停靠等待 12 单" });
  await expect(handoff).toBeVisible();
  await expect(waiting).toBeVisible();
  const acceptance = view.getByRole("button", { name: "查看成果与验收剖切" });
  await expect
    .poll(async () => {
      const badge = (await waiting.boundingBox())!;
      const title = (await acceptance.boundingBox())!;
      return (
        badge.x + badge.width + 6 <= title.x ||
        title.x + title.width + 6 <= badge.x ||
        badge.y + badge.height + 6 <= title.y ||
        title.y + title.height + 6 <= badge.y
      );
    })
    .toBe(true);
  await page.screenshot({ path: info.outputPath("pressure-overview.png") });

  await handoff.click();
  const group = page.getByRole("region", { name: "交接工单" });
  await expect(group.getByText("30 笔交接")).toBeVisible();
  await expect(group.getByRole("button", { name: /交接样例/ })).toHaveCount(8);
  for (let step = 0; step < 3; step++) {
    await group.getByRole("button", { name: "下一页" }).click();
  }
  await expect(group.getByText("第 4 / 4 页")).toBeVisible();
  await group.getByRole("button", { name: /交接样例 30/ }).click();
  await expect(
    page.getByRole("heading", { name: "交接样例 30" }),
  ).toBeVisible();
  await expect(view).toHaveAttribute("data-vehicle-count", "1");
  await page.getByRole("button", { name: /返回交接工单/ }).click();
  await expect(group.getByText("第 4 / 4 页")).toBeVisible();
  await group.getByRole("button", { name: "关闭" }).click();

  await waiting.click();
  await expect(group.getByText("12 单等待")).toBeVisible();
  await group.getByRole("button", { name: "下一页" }).click();
  await page.screenshot({
    path: info.outputPath("pressure-waiting-group.png"),
  });
  await group.getByRole("button", { name: /验收样例 12/ }).click();
  await expect(
    page.getByRole("heading", { name: "验收样例 12" }),
  ).toBeVisible();
  await expect(page.getByText("等待人工验收")).toBeVisible();
  await expect(view.getByText("验收等候位 · 等待")).toBeVisible();
  await expect(view).toHaveAttribute("data-route-count", "0");
  expect(
    (
      await page.evaluate(
        () => Reflect.get(window, "__campusFactoryRequests") as string[],
      )
    ).filter((command) => command !== "factory_get_settings"),
  ).toEqual([]);
});

test("已验收工单的周报从居中浮层查看，关闭后恢复时间轴", async ({
  page,
}, info) => {
  await installDesktop(page, "macos");
  await page.setViewportSize({ width: 1024, height: 680 });
  await page.goto("/");
  await page.getByRole("button", { name: "工单记录" }).click();
  await page
    .getByRole("region", { name: "工单记录" })
    .getByRole("button", { name: /园区运行周报/ })
    .click();
  const timeline = page.getByRole("list", { name: "工单时间轴" });
  await expect(timeline).toBeVisible();
  const trigger = page.getByRole("button", { name: /查看成果.*园区运行周报/ });
  await trigger.click();
  const modal = page.getByRole("dialog", { name: "园区运行周报" });
  await expect(modal.getByText(/本周已整理工位运行与验收记录/)).toBeVisible();
  const rect = (await modal.boundingBox())!;
  expect(rect.x + rect.width / 2).toBeCloseTo(512, 0);
  expect(rect.y + rect.height / 2).toBeCloseTo(340, 0);
  await page.screenshot({ path: info.outputPath("artifact-modal.png") });
  await page.keyboard.press("Escape");
  await expect(modal).toHaveCount(0);
  await expect(timeline).toBeVisible();
  await expect(trigger).toBeFocused();
});

test("中台同时显示三种设备状态，点中本体高亮，再下钻编排回放工单", async ({
  page,
}, info) => {
  await installDesktop(page, "macos");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/");
  const view = page.locator(".mac-campus-viewport");
  await expect(view).toHaveAttribute("data-renderer", "ready", {
    timeout: 25_000,
  });
  await view.getByRole("button", { name: "查看智能体中台剖切" }).click();
  const dispatch = view.getByRole("button", { name: "查看编排台" });
  const wait = view.getByRole("button", { name: "查看等待位" });
  const idle = view.getByRole("button", { name: "查看备用工位" });
  await expect(dispatch).toContainText("执行中 · 回放");
  await expect(wait).toContainText("等待");
  await expect(idle).toContainText("空闲");
  await page.screenshot({ path: info.outputPath("hub-states.png") });

  const canvas = view.locator("canvas");
  const before = await canvas.screenshot();
  const [garden, throughGlass] = await page.evaluate(async (encoded) => {
    const bytes = Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0));
    const image = await createImageBitmap(
      new Blob([bytes], { type: "image/png" }),
    );
    const tile = new OffscreenCanvas(48, 24);
    const context = tile.getContext("2d")!;
    function grassPixels(
      left: number,
      top: number,
      width: number,
      height: number,
    ) {
      context.drawImage(
        image,
        image.width * left,
        image.height * top,
        image.width * width,
        image.height * height,
        0,
        0,
        tile.width,
        tile.height,
      );
      const { data } = context.getImageData(0, 0, tile.width, tile.height);
      let green = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (
          data[i + 1] > 90 &&
          data[i + 1] > data[i] + 9 &&
          data[i + 1] > data[i + 2] + 10
        )
          green++;
      }
      return green;
    }
    // Sample the open courtyard and the view through the back wall independently.
    const samples = [
      grassPixels(0.1, 0.09, 0.48, 0.14),
      grassPixels(0.59, 0.2, 0.12, 0.075),
    ];
    image.close();
    return samples;
  }, before.toString("base64"));
  expect(garden).toBeGreaterThan(100);
  expect(throughGlass).toBeGreaterThan(100);
  const box = (await canvas.boundingBox())!;
  await canvas.click({
    position: { x: box.width * 0.5, y: box.height * 0.55 },
  });
  const dock = page.getByRole("region", { name: "工位详情" });
  await expect(dispatch).toHaveAttribute("aria-pressed", "true");
  await expect(dock.getByRole("heading", { name: "编排台" })).toBeVisible();
  const after = await canvas.screenshot();
  expect(after.equals(before)).toBe(false);
  await expect(dock.getByRole("button", { name: /园区运行周报/ })).toHaveCount(
    0,
  );
  await dock.getByRole("button", { name: "查看工单" }).click();
  await expect(
    dock.getByRole("button", { name: /园区运行周报.*编排回放/ }),
  ).toBeVisible();
  await page.screenshot({ path: info.outputPath("hub-selected.png") });
  await dock.getByRole("button", { name: /园区运行周报/ }).click();
  await expect(
    page.getByRole("region", { name: "工单轨迹" }).getByText("已验收"),
  ).toBeVisible();
  await expect(view).toHaveAttribute("data-route-count", "0");
});

test("编排台流光在三维场景内运动，减少动态效果后静止", async ({ page }) => {
  await installDesktop(page, "macos");
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/");
  const view = page.locator(".mac-campus-viewport");
  await expect(view).toHaveAttribute("data-renderer", "ready", {
    timeout: 25_000,
  });
  await view.getByRole("button", { name: "查看智能体中台剖切" }).click();
  await expect(view.getByRole("button", { name: "查看编排台" })).toBeVisible();
  const canvas = view.locator("canvas");
  const initial = await canvas.screenshot();
  await expect
    .poll(async () => initial.equals(await canvas.screenshot()))
    .toBe(false);
  await page.emulateMedia({ reducedMotion: "reduce" });
  const reduced = await canvas.screenshot();
  expect((await canvas.screenshot()).equals(reduced)).toBe(true);

  await view.getByRole("button", { name: "查看备用工位" }).click();
  const dock = page.getByRole("region", { name: "工位详情" });
  await expect(dock.getByText("空闲", { exact: true })).toBeVisible();
  await expect(dock.getByText("暂无关联工单")).toBeVisible();
});

test("参观园区从入口跟随小车到中台，退出后恢复园区", async ({ page }, info) => {
  await installDesktop(page, "macos");
  await page.setViewportSize({ width: 1280, height: 820 });
  const shaderErrors: string[] = [];
  page.on("console", (message) => {
    if (
      message.type() === "error" &&
      /WebGLProgram|Shader Error|INVALID_OPERATION/i.test(message.text())
    )
      shaderErrors.push(message.text());
  });
  await page.goto("/");
  const view = page.locator(".mac-campus-viewport");
  await expect(view).toHaveAttribute("data-renderer", "ready", {
    timeout: 25_000,
  });
  const hub = view.getByRole("button", { name: "查看智能体中台剖切" });
  const startingView = await hub.getAttribute("style");
  await page.getByRole("button", { name: "参观园区" }).click();
  await expect(page.getByText("入口 · 栖知")).toBeVisible();
  await page.screenshot({ path: info.outputPath("showcase-entry.png") });
  await expect(page.getByText("跟随送件车")).toBeVisible();
  await page.waitForTimeout(4300);
  await page.screenshot({ path: info.outputPath("showcase-cart.png") });
  await expect(view.getByRole("button", { name: "查看编排台" })).toBeVisible({
    timeout: 16000,
  });
  await expect(view.getByRole("button", { name: "查看编排台" })).toContainText(
    "执行中 · 回放",
  );
  await page.screenshot({ path: info.outputPath("showcase-hub.png") });
  await page.getByRole("button", { name: "返回园区" }).click();
  await expect(page.getByRole("button", { name: "参观园区" })).toBeVisible();
  await expect(hub).toHaveAttribute("style", startingView!);
  expect(shaderErrors).toEqual([]);
});

// Live campus reads use the same desktop command surface as a packaged client:
// settings select live mode, then overview/changes drive the revision that loads
// the task page and each detail. Two authorized orders take different routes.
async function installLiveCampus(page: Page) {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "userAgent", {
      value: "Mozilla/5.0 (Macintosh; Intel Mac OS X)",
    });
    const requests: string[] = [];
    Object.defineProperty(window, "__campusFactoryRequests", {
      value: requests,
    });
    Object.defineProperty(window, "isTauri", { value: true });
    const now = () => new Date().toISOString();
    const summary = (
      id: string,
      goal: string,
      state: string,
      sourceSystem: string,
    ) => ({
      id,
      taskId: id,
      goal,
      state,
      sourceSystem,
      acceptanceMode: "human_review",
      planVersion: 2,
      createdAt: now(),
      updatedAt: now(),
    });
    const tasks = [
      summary("real-audit", "采购合规核对", "running", "qizhi_desktop"),
      summary("real-channel", "发布渠道确认", "awaiting_user_input", "api"),
    ];
    const details: Record<string, unknown> = {
      "real-audit": {
        task: {
          id: "real-audit",
          goal: "采购合规核对",
          state: "running",
          source_system: "qizhi_desktop",
          acceptance_mode: "human_review",
          created_at: now(),
          updated_at: now(),
          current_plan_version: 2,
        },
        planSummary: { summary: "先核对采购条款再汇总清单" },
        plans: [
          {
            id: "plan-audit",
            version: 2,
            state: "compiled",
            created_at: now(),
            plan: {
              nodes: [
                {
                  id: "verify",
                  type: "capability",
                  capability: "ledger.audit",
                },
              ],
            },
          },
        ],
        nodes: [
          {
            id: "node-audit",
            plan_id: "plan-audit",
            node_key: "verify",
            state: "running",
            capability: "ledger.audit",
            agent_id: "audit-assistant",
            agent_version: "1.0.0",
            depends_on: [],
          },
        ],
        attempts: [
          {
            id: "attempt-audit",
            instance_id: "inst-audit",
            task_node_id: "node-audit",
            attempt_number: 1,
            state: "running",
            last_heartbeat_at: now(),
            created_at: now(),
            updated_at: now(),
          },
        ],
        activities: [
          {
            id: 1,
            taskId: "real-audit",
            kind: "task_received",
            state: "received",
            message: "已接收采购合规核对",
            source: "control_plane",
            occurredAt: now(),
          },
          {
            id: 2,
            taskId: "real-audit",
            kind: "planning_compiled",
            state: "planned",
            message: "已编排核对计划",
            source: "control_plane",
            occurredAt: now(),
          },
          {
            id: 3,
            taskId: "real-audit",
            kind: "agent_started",
            state: "running",
            message: "审计助理开始核对",
            source: "agent",
            occurredAt: now(),
          },
        ],
        inputs: [],
        artifacts: [
          {
            id: "artifact-audit",
            fileName: "合规核对清单.txt",
            taskNodeId: "node-audit",
            mediaType: "text/plain",
            revision: 1,
            sizeBytes: 256,
            sha256: "a".repeat(64),
            createdAt: now(),
          },
        ],
        acceptanceRounds: [],
      },
      "real-channel": {
        task: {
          id: "real-channel",
          goal: "发布渠道确认",
          state: "awaiting_user_input",
          source_system: "api",
          acceptance_mode: "human_review",
          created_at: now(),
          updated_at: now(),
          current_plan_version: 1,
        },
        planSummary: { summary: "确认发布渠道后再生成说明" },
        plans: [
          {
            id: "plan-channel",
            version: 1,
            state: "compiled",
            created_at: now(),
            plan: {
              nodes: [
                {
                  id: "confirm",
                  type: "capability",
                  capability: "ledger.audit",
                },
              ],
            },
          },
        ],
        nodes: [],
        attempts: [],
        activities: [
          {
            id: 4,
            taskId: "real-channel",
            kind: "task_received",
            state: "received",
            message: "已接收发布渠道确认",
            source: "control_plane",
            occurredAt: now(),
          },
        ],
        inputs: [],
        artifacts: [],
        acceptanceRounds: [],
        interactions: [
          {
            id: "interaction-channel",
            title: "发布渠道",
            prompt: "请确认发布渠道是官网还是客户工作台。",
            state: "pending",
          },
        ],
      },
    };
    const area = (count: number, text: string) => ({
      count,
      summary: text,
      metrics: {},
    });
    const rpc = async (
      command: string,
      args: { method?: string; path?: string } = {},
    ) => {
      if (command.startsWith("factory_")) requests.push(command);
      if (command === "factory_get_settings")
        return {
          mode: "live",
          endpoint: "http://127.0.0.1:3010",
          hasToken: true,
        };
      if (command === "factory_cancel_read") return null;
      if (command !== "factory_request")
        throw new Error("测试中未连接此桌面服务");
      const url = new URL(args.path!, "http://factory.test");
      const path = url.pathname;
      if (path.endsWith("/overview"))
        return {
          cursor: "0",
          observedAt: now(),
          recentActivities: [],
          areas: {
            intake: area(2, "已接单 2 张"),
            control: area(2, "已编排 2 张"),
            line: area(1, "1 个运行实例"),
            quality: area(0, "暂无待验收"),
            runtime: area(1, "1 个运行实例"),
            assets: area(0, "未配置知识库"),
            monitor: area(3, "最近心跳正常"),
            delivery: area(0, "暂无交付"),
          },
        };
      if (path.endsWith("/changes"))
        return {
          items: [],
          registryChanges: [],
          cursor: "0",
          hasMore: false,
          observedAt: now(),
        };
      if (path === "/v1/factory/tasks")
        return {
          items: tasks,
          total: tasks.length,
          limit: 100,
          offset: 0,
          observedAt: now(),
        };
      if (path.startsWith("/v1/tasks/")) {
        const detail = details[path.split("/").pop()!];
        if (!detail) throw new Error("未声明的测试工单 " + path);
        return detail;
      }
      throw new Error("未声明的测试接口 " + path);
    };
    Object.defineProperty(window, "__TAURI_INTERNALS__", {
      configurable: true,
      value: { invoke: rpc },
    });
  });
}

test("macOS 实时园区读取中台工单：两种走法的交接、等待与成果逐项核对", async ({
  page,
}, info) => {
  await installLiveCampus(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/");
  const view = page.locator(".mac-campus-viewport");
  await expect(page.getByText("中台实况", { exact: true })).toBeVisible();
  await expect(page.getByText("示例数据")).toHaveCount(0);
  await expect(view).toHaveAttribute("data-renderer", "ready", {
    timeout: 25_000,
  });
  await expect(page.getByText("实时连接", { exact: true })).toBeVisible();

  // 接口交接数 = 需求交接 2 + 派工 1 = 3；等待工单去重数 = 1。
  const metrics = page.getByRole("region", { name: "园区运行概况" });
  await expect(metrics.getByText("交接中")).toBeVisible();
  await expect(metrics.getByText("03", { exact: true })).toBeVisible();
  await expect(metrics.getByText("等待中")).toBeVisible();
  await expect(metrics.getByText("01", { exact: true })).toBeVisible();
  await expect(view).toHaveAttribute("data-route-count", "2");
  await expect(view).toHaveAttribute("data-vehicle-count", "3");
  const handoff = view.getByRole("button", { name: "查看需求交接 2 笔" });
  const dispatch = view.getByRole("button", { name: "查看派工 1 笔" });
  const waiting = view.getByRole("button", { name: "查看停靠等待 1 单" });
  await expect(handoff).toBeVisible();
  await expect(dispatch).toBeVisible();
  await expect(waiting).toBeVisible();
  await page.screenshot({ path: info.outputPath("live-overview.png") });

  // 需求交接组内成员与画面并行核对：两张工单都在。
  await handoff.click();
  const group = page.getByRole("region", { name: "交接工单" });
  await expect(group.getByText("需求接待大厅 → 智能体中台")).toBeVisible();
  await expect(group.getByText("2 笔交接")).toBeVisible();
  await expect(
    group.getByRole("button", { name: /采购合规核对/ }),
  ).toBeVisible();
  await expect(
    group.getByRole("button", { name: /发布渠道确认/ }),
  ).toBeVisible();
  await group.getByRole("button", { name: /发布渠道确认/ }).click();
  await expect(
    page.getByRole("heading", { name: "发布渠道确认" }),
  ).toBeVisible();
  await expect(page.getByText("待补充输入", { exact: true })).toBeVisible();
  await expect(
    page.getByText("请确认发布渠道是官网还是客户工作台。"),
  ).toBeVisible();
  await expect(view.getByText("中台南门 · 等待")).toBeVisible();
  await expect(
    page.getByRole("region", { name: "工单轨迹" }).getByRole("button", {
      name: "智能体协作",
    }),
  ).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("live-waiting.png") });
  await page.getByRole("button", { name: "返回交接工单" }).click();
  await expect(group.getByText("2 笔交接")).toBeVisible();
  await group.getByRole("button", { name: "关闭", exact: true }).click();

  // 派工组只有执行中的采购合规核对；停靠等待组只有发布渠道确认。
  await dispatch.click();
  await expect(group.getByText("1 笔交接")).toBeVisible();
  await expect(
    group.getByRole("button", { name: /采购合规核对/ }),
  ).toBeVisible();
  await expect(group.getByRole("button", { name: /发布渠道确认/ })).toHaveCount(
    0,
  );
  await group.getByRole("button", { name: "关闭", exact: true }).click();
  await waiting.click();
  await expect(group.getByText("1 单等待")).toBeVisible();
  await expect(
    group.getByRole("button", { name: /发布渠道确认/ }),
  ).toBeVisible();
  await expect(group.getByRole("button", { name: /采购合规核对/ })).toHaveCount(
    0,
  );
  await group.getByRole("button", { name: "关闭", exact: true }).click();

  // 工单记录来自中台，样例已不再出现；逐项核对来源、节点与成果。
  await openRecord(page, "采购合规核对");
  await expect(page.getByText("产品说明页")).toHaveCount(0);
  await expect(page.getByText("园区运行周报")).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "采购合规核对" }),
  ).toBeVisible();
  await expect(page.getByText("执行中", { exact: true })).toBeVisible();
  await expect(page.getByText("来源 · 栖知桌面端")).toBeVisible();
  const timeline = page.getByRole("region", { name: "工单轨迹" });
  for (const room of ["需求接待大厅", "智能体中台", "智能体协作", "运行时支撑"])
    await expect(timeline.getByRole("button", { name: room })).toBeVisible();
  await page
    .getByRole("button", { name: /查看成果.*合规核对清单\.txt/ })
    .click();
  const artifact = page.locator(".mac-campus-artifact");
  await expect(artifact.getByText("版本 1", { exact: true })).toBeVisible();
  await expect(artifact.getByText("此成果仅记录了文件名称。")).toBeVisible();
  await page.getByRole("button", { name: "关闭窗口" }).click();
  await page.screenshot({ path: info.outputPath("live-timeline.png") });

  expect(
    await page.evaluate(
      () => Reflect.get(window, "__campusFactoryRequests") as string[],
    ),
  ).toContain("factory_request");
});
