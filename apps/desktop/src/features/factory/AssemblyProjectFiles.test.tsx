import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { render } from "../../test/render";
import { AssemblyWorkspace } from "./AssemblyWorkspace";
import {
  assemblies,
  draftPath,
  emptyConfig,
  type AssemblyDraft,
} from "./assembly-model";
import { projectPath, type ProjectWorkspace } from "./assembly-project-files";
import { factoryApi } from "./factory-client";

afterEach(() => vi.restoreAllMocks());
beforeAll(() => {
  // jsdom does not implement native modal presentation.
  const proto = HTMLDialogElement.prototype;
  if (typeof proto.showModal === "function") return;
  proto.showModal = function () {
    this.open = true;
  };
  proto.close = function () {
    this.open = false;
  };
  return () => {
    Reflect.deleteProperty(proto, "showModal");
    Reflect.deleteProperty(proto, "close");
  };
});

const options = {
  skills: [],
  mcpTools: [],
  capabilities: [],
  datasets: [],
  connection: { status: "connected" },
};
function setupDraft(id: string): AssemblyDraft {
  return {
    id,
    revision: 1,
    description: "",
    config: { ...emptyConfig(), displayName: id, description: "原始职责" },
    messages: [],
    candidates: [],
    operations: [],
    runs: [],
  };
}
function inventory(draft: AssemblyDraft): ProjectWorkspace {
  return {
    draftId: draft.id,
    revision: draft.revision,
    location: "/state/assembly/" + draft.id,
    candidateId: null,
    files: [],
    importRoots: ["/srv/examples"],
  };
}
function studio(endpoint: string) {
  return (
    <AssemblyWorkspace
      active
      endpoint={endpoint}
      revision={0}
      connection="live"
      onSettings={vi.fn()}
      onTask={vi.fn()}
      onNewTask={vi.fn()}
      onChange={vi.fn()}
    />
  );
}
const panel = () => screen.getByRole("dialog", { name: "项目工作区" });
const open = () =>
  fireEvent.click(screen.getByRole("button", { name: "项目工作区" }));

it("测试页和组装快捷入口采用项目所选版本，历史生成仍可单独查看", async () => {
  const draft = setupDraft("agent-project");
  const head = {
    id: "adopted-a",
    revision: draft.revision,
    agentId: "worker",
    version: "1.0.0",
    packageDigest: "digest-a",
    config: draft.config,
    createdAt: "2026-11-26T10:00:00Z",
  };
  const later = {
    ...head,
    id: "historical-b",
    packageDigest: "digest-b",
    createdAt: "2026-11-26T11:00:00Z",
  };
  draft.workspaceCandidateId = head.id;
  draft.candidates = [later, head];
  vi.spyOn(factoryApi, "get").mockImplementation(async (path) => {
    if (path === assemblies) return { items: [draft] };
    if (path === assemblies + "/options") return options;
    if (path === draftPath(draft.id)) return structuredClone(draft);
    throw Error("unexpected read " + path);
  });
  render(studio("desktop-project-current"));
  const selector = screen.getByRole("combobox", { name: "智能体与版本" });
  await within(selector).findByRole("option", { name: /agent-project/ });
  fireEvent.change(selector, { target: { value: draft.id } });
  await screen.findByRole("button", { name: /去测试此版本/ });
  fireEvent.click(screen.getByRole("tab", { name: "智能体测试" }));
  const builds = screen.getByRole("combobox", { name: "生成记录" });
  expect(builds).toHaveValue(head.id);
  fireEvent.change(builds, { target: { value: later.id } });
  expect(screen.getByText(/正在查看历史生成记录/)).toBeVisible();
  fireEvent.click(screen.getByRole("tab", { name: "智能体组装" }));
  fireEvent.click(screen.getByRole("button", { name: /去测试此版本/ }));
  expect(builds).toHaveValue(head.id);
});

it("本机文件夹可作为首个操作，可导入文本才创建项目", async () => {
  const draft = setupDraft("folder-first");
  const project = inventory(draft);
  vi.spyOn(factoryApi, "get").mockImplementation(async (path) => {
    if (path === assemblies) return { items: [] };
    if (path === assemblies + "/options") return options;
    if (path === draftPath(draft.id)) return structuredClone(draft);
    if (path === projectPath(draft.id)) return structuredClone(project);
    throw Error("unexpected read " + path);
  });
  const post = vi.spyOn(factoryApi, "post").mockImplementation(async (path) => {
    if (path === assemblies) return structuredClone(draft);
    if (path === projectPath(draft.id) + "/import") {
      project.files = [
        {
          path: "inputs/skill/SKILL.md",
          bytes: 2,
          sha256: "a".repeat(64),
          kind: "input",
        },
      ];
      project.revision = ++draft.revision;
      return structuredClone(project);
    }
    throw Error("unexpected write " + path);
  });
  render(studio("desktop-project-first-import"));
  open();
  const picker = within(panel()).getByLabelText("选择本机项目目录");
  const privateFile = new File(["hidden"], ".env");
  fireEvent.change(picker, { target: { files: [privateFile] } });
  expect(
    await within(panel()).findByText("所选目录中没有可导入的文本文件。"),
  ).toBeVisible();
  expect(post).not.toHaveBeenCalled();
  const file = new File(["ok"], "SKILL.md");
  Object.defineProperties(file, {
    webkitRelativePath: { value: "skill/SKILL.md" },
    arrayBuffer: { value: async () => new TextEncoder().encode("ok").buffer },
  });
  fireEvent.change(picker, { target: { files: [file] } });
  expect(await within(panel()).findByText(project.location)).toBeVisible();
  expect(
    await within(panel()).findByText("inputs/skill/SKILL.md"),
  ).toBeVisible();
  expect(post.mock.calls).toEqual([
    [assemblies, { description: "" }],
    [
      projectPath(draft.id) + "/import",
      { revision: 1, files: [{ path: "skill/SKILL.md", content: "ok" }] },
    ],
  ]);
});

it("从空白页建立 219 导入项目，重开同一草稿并保留人工修改和待发送消息", async () => {
  const draft = setupDraft("new-project");
  const workspace = inventory(draft);
  let created = false;
  vi.spyOn(factoryApi, "get").mockImplementation(async (path) => {
    if (path === assemblies)
      return { items: created ? [structuredClone(draft)] : [] };
    if (path === assemblies + "/options") return options;
    if (path === draftPath(draft.id)) return structuredClone(draft);
    if (path === projectPath(draft.id)) return structuredClone(workspace);
    throw Error("unexpected read " + path);
  });
  const post = vi
    .spyOn(factoryApi, "post")
    .mockImplementation(async (path, body) => {
      if (path === assemblies) {
        created = true;
        return structuredClone(draft);
      }
      if (path === projectPath(draft.id) + "/import") {
        draft.revision++;
        Object.assign(workspace, {
          revision: draft.revision,
          files: [
            {
              path: "inputs/skill/SKILL.md",
              kind: "input",
              bytes: 2,
              sha256: "a".repeat(64),
            },
          ],
        });
        return {
          ...structuredClone(workspace),
          skipped: [{ path: "image.png", reason: "二进制文件" }],
        };
      }
      if (path === draftPath(draft.id) + "/save") {
        const data = body as {
          config: AssemblyDraft["config"];
          revision: number;
        };
        expect(data.revision).toBe(draft.revision);
        draft.config = data.config;
        draft.revision++;
        return structuredClone(draft);
      }
      throw Error("unexpected write " + path);
    });
  const endpoint = "desktop-project-create";
  const view = render(studio(endpoint));
  fireEvent.change(screen.getByLabelText("给装配助手的消息"), {
    target: { value: "只改图片上传的超时" },
  });
  open();
  expect(post).not.toHaveBeenCalled();
  fireEvent.click(
    within(panel()).getByRole("button", { name: "导入 219 目录" }),
  );
  expect(await within(panel()).findByText(workspace.location)).toBeVisible();
  expect(
    await within(panel()).findByLabelText("219 允许导入的根目录"),
  ).toHaveValue("/srv/examples");
  fireEvent.click(within(panel()).getByText("返回装配对话"));
  expect(screen.getByLabelText("给装配助手的消息")).toHaveValue(
    "只改图片上传的超时",
  );
  fireEvent.change(screen.getByLabelText("智能体职责"), {
    target: { value: "保留的本地编辑" },
  });
  open();
  await within(panel()).findByText(workspace.location);
  fireEvent.click(
    within(panel()).getByRole("button", { name: "导入 219 目录" }),
  );
  fireEvent.change(within(panel()).getByLabelText("子目录（可选）"), {
    target: { value: "skill" },
  });
  fireEvent.click(
    within(panel()).getByRole("button", { name: "导入所选目录" }),
  );
  expect(
    await within(panel()).findByText("inputs/skill/SKILL.md"),
  ).toBeVisible();
  expect(within(panel()).getByText("已跳过 1 项")).toBeVisible();
  expect(post.mock.calls.filter(([path]) => path === assemblies)).toHaveLength(
    1,
  );
  expect(post).toHaveBeenCalledWith(projectPath(draft.id) + "/import", {
    revision: 1,
    serverPath: "/srv/examples/skill",
  });
  expect(post.mock.calls.some(([path]) => path.endsWith("/save"))).toBe(false);
  fireEvent.click(within(panel()).getByText("返回装配对话"));
  expect(screen.getByLabelText("智能体职责")).toHaveValue("保留的本地编辑");
  expect(screen.queryByRole("button", { name: "合并我的改动" })).toBeNull();
  view.unmount();
  render(studio(endpoint));
  expect(await screen.findByLabelText("智能体职责")).toHaveValue(
    "保留的本地编辑",
  );
  expect(screen.getByLabelText("给装配助手的消息")).toHaveValue(
    "只改图片上传的超时",
  );
  open();
  expect(
    await within(panel()).findByText("inputs/skill/SKILL.md"),
  ).toBeVisible();
  fireEvent.click(within(panel()).getByText("返回装配对话"));
  fireEvent.click(screen.getByRole("button", { name: "保存修改" }));
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      draftPath(draft.id) + "/save",
      expect.objectContaining({ revision: 2 }),
    ),
  );
});

it("工作区读取和文件预览迟到时不会显示上一份草稿，新内容读取失败可重试", async () => {
  const a = setupDraft("first"),
    b = setupDraft("second");
  const first = inventory(a),
    second = inventory(b);
  first.files = [
    { path: "inputs/旧.md", bytes: 0, kind: "input", sha256: "a".repeat(64) },
  ];
  second.files = [
    { path: "inputs/新.md", bytes: 0, kind: "input", sha256: "b".repeat(64) },
  ];
  vi.spyOn(factoryApi, "get").mockImplementation(async (path) => {
    if (path === assemblies) return { items: [a, b] };
    if (path === assemblies + "/options") return options;
    if (path === draftPath(a.id)) return a;
    if (path === draftPath(b.id)) return b;
    if (path === projectPath(a.id)) return first;
    if (path === projectPath(b.id)) return second;
    throw Error("unexpected read " + path);
  });
  let resolveOld: (value: { path: string; content: string }) => void = () => {};
  vi.spyOn(factoryApi, "post").mockImplementation(async (path) => {
    if (path === projectPath(a.id) + "/read")
      return new Promise((resolve) => {
        resolveOld = resolve;
      });
    throw Error("文件暂时无法读取");
  });
  render(studio("desktop-project-switch"));
  const selector = screen.getByRole("combobox", { name: "智能体与版本" });
  await within(selector).findByRole("option", { name: /first/ });
  fireEvent.change(selector, { target: { value: a.id } });
  open();
  fireEvent.click(
    await within(panel()).findByRole("button", { name: /旧.md/ }),
  );
  fireEvent.click(within(panel()).getByText("返回装配对话"));
  fireEvent.change(selector, { target: { value: b.id } });
  open();
  await within(panel()).findByText(second.location);
  await act(async () =>
    resolveOld({ path: "inputs/旧.md", content: "旧项目的预览" }),
  );
  expect(panel()).not.toHaveTextContent("旧");
  fireEvent.click(within(panel()).getByRole("button", { name: /新.md/ }));
  expect(await within(panel()).findByRole("alert")).toHaveTextContent(
    "文件暂时无法读取",
  );
  expect(
    within(panel()).getByRole("button", { name: "重新读取文件" }),
  ).toBeEnabled();
});
