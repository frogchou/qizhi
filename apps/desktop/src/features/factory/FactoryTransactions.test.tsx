import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { render } from "../../test/render";
import { factoryApi } from "./factory-client";
import { TransactionDetail, TransactionList } from "./FactoryTransactions";
import { FactorySession } from "./FactorySession";
import { RequirementForm } from "./FactoryForms";

const transaction = {
  id: "project",
  name: "客户门户",
  description: "迭代客户门户",
  status: "active",
  createdAt: "2026-12-01T00:00:00Z",
  updatedAt: "2026-12-01T00:00:00Z",
  directories: [{ path: "docs/design", purpose: "需求规格" }],
  tasks: [
    {
      id: "t1",
      goal: "撰写规格",
      state: "accepted",
      createdAt: "2026-12-01T00:00:00Z",
    },
  ],
  memory: [
    {
      id: "m",
      kind: "task_accepted",
      taskId: "t1",
      summary: "规格完成",
      notes: [
        {
          id: "note-1",
          text: "下一单沿用需求清单。",
          nodeKey: "design",
          revision: 0,
          createdAt: "2026-12-01T00:00:00Z",
        },
      ],
      createdAt: "2026-12-01T00:00:00Z",
      results: [{ path: "results/t1/规格.md", title: "需求规格" }],
    },
  ],
};

afterEach(() => vi.restoreAllMocks());
beforeAll(() => {
  const dialog = HTMLDialogElement.prototype;
  if (typeof dialog.showModal === "function") return;
  dialog.showModal = function () {
    this.open = true;
  };
  dialog.close = function () {
    this.open = false;
  };
  return () => {
    Reflect.deleteProperty(dialog, "showModal");
    Reflect.deleteProperty(dialog, "close");
  };
});

it("initializes a transaction from a brief and opens the returned project", async () => {
  vi.spyOn(factoryApi, "get").mockResolvedValue([]);
  const post = vi.spyOn(factoryApi, "post").mockResolvedValue(transaction);
  const select = vi.fn();
  render(<TransactionList revision={0} stale={false} onSelect={select} />);
  fireEvent.click(screen.getByRole("button", { name: "新建事务" }));
  fireEvent.change(screen.getByLabelText("主要工作内容"), {
    target: { value: "  迭代客户门户  " },
  });
  fireEvent.click(screen.getByRole("button", { name: "创建事务" }));
  await waitFor(() => expect(select).toHaveBeenCalledWith(transaction));
  expect(post).toHaveBeenCalledWith("/v1/transactions", {
    description: "迭代客户门户",
  });
});

it("opens remembered work, downloads archived results, updates directories and closes and reopens the project", async () => {
  let status = "active";
  vi.spyOn(factoryApi, "get").mockImplementation(async () => ({
    ...transaction,
    status,
  }));
  const patch = vi
    .spyOn(factoryApi, "patch")
    .mockImplementation(async (_, body) => {
      if (body && typeof body === "object" && "status" in body)
        status = String(body.status);
      return { ...transaction, status };
    });
  const download = vi
    .spyOn(factoryApi, "downloadTransactionResult")
    .mockResolvedValue(true);
  const open = vi.fn();
  render(
    <TransactionDetail id="project" revision={0} stale={false} onTask={open} />,
  );
  fireEvent.click(await screen.findByRole("button", { name: "记忆与成果" }));
  expect(screen.getByText("规格完成")).toBeInTheDocument();
  fireEvent.click(screen.getByText("工单笔记（1）"));
  expect(screen.getByText("下一单沿用需求清单。")).toBeVisible();
  expect(screen.getByText(/节点 design · 初次执行/)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "下载 需求规格" }));
  await waitFor(() =>
    expect(download).toHaveBeenCalledWith("project", "m", 0, "规格.md"),
  );
  fireEvent.click(screen.getByRole("button", { name: /查看工单交付/ }));
  expect(open).toHaveBeenCalledWith("t1", "撰写规格", "delivery");
  fireEvent.click(screen.getByRole("button", { name: "资料目录" }));
  fireEvent.click(screen.getByRole("button", { name: "编辑用途" }));
  fireEvent.change(screen.getByLabelText("资料用途"), {
    target: { value: "原型与规格" },
  });
  fireEvent.click(screen.getByRole("button", { name: "保存目录" }));
  await waitFor(() =>
    expect(patch).toHaveBeenCalledWith("/v1/transactions/project", {
      directories: [{ path: "docs/design", purpose: "原型与规格" }],
    }),
  );
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  fireEvent.click(screen.getByRole("button", { name: "结束事务" }));
  fireEvent.click(await screen.findByRole("button", { name: "恢复事务" }));
  expect(screen.queryByRole("button", { name: "在事务中提工单" })).toBeNull();
  expect(
    await screen.findByRole("button", { name: "在事务中提工单" }),
  ).toBeEnabled();
});

it.each([
  ["事务", transaction, "/v1/transactions/project/tasks"],
  ["独立", undefined, "/v1/tasks"],
] as const)(
  "submits a %s work order through its normal form",
  async (_, project, route) => {
    const post = vi
      .spyOn(factoryApi, "post")
      .mockResolvedValue({ taskId: "t2", state: "received" });
    const created = vi.fn();
    render(
      <RequirementForm
        transaction={project}
        stale={false}
        onCreated={created}
        onClose={vi.fn()}
        refresh={vi.fn()}
      />,
    );
    fireEvent.change(screen.getByLabelText("需求内容"), {
      target: { value: "实现原型" },
    });
    fireEvent.click(screen.getByRole("button", { name: "提交并跟随" }));
    await waitFor(() => expect(created).toHaveBeenCalledWith("t2", "实现原型"));
    expect(post).toHaveBeenCalledWith(
      route,
      {
        goal: "实现原型",
        acceptanceMode: "human_review",
        sourceSystem: "qizhi_desktop",
      },
      project ? { idempotencyKey: expect.any(String) } : undefined,
    );
  },
);

it.each([
  ["事务", transaction, "/v1/transactions/project/tasks"],
  ["独立", undefined, "/v1/tasks"],
] as const)(
  "only submits fully autonomous %s orders by explicit choice",
  async (_, project, route) => {
    vi.spyOn(factoryApi, "get").mockResolvedValue({
      role: "user",
      supportsFullyAutonomous: true,
    });
    const post = vi
      .spyOn(factoryApi, "post")
      .mockResolvedValue({ taskId: "t2" });
    render(
      <FactorySession onSettings={vi.fn()}>
        {() => (
          <RequirementForm
            transaction={project}
            stale={false}
            onCreated={vi.fn()}
            onClose={vi.fn()}
            refresh={vi.fn()}
          />
        )}
      </FactorySession>,
    );
    expect(
      await screen.findByRole("radio", { name: "人工验收" }),
    ).toBeChecked();
    fireEvent.click(screen.getByRole("radio", { name: "完全自主" }));
    fireEvent.change(screen.getByLabelText("需求内容"), {
      target: { value: "生成简报" },
    });
    fireEvent.click(screen.getByRole("button", { name: "提交并跟随" }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(
        route,
        {
          goal: "生成简报",
          sourceSystem: "qizhi_desktop",
          acceptanceMode: "platform_auto",
          executionMode: "fully_autonomous",
        },
        project ? { idempotencyKey: expect.any(String) } : undefined,
      ),
    );
  },
);

it("keeps the original two modes on a server without autonomy support", async () => {
  vi.spyOn(factoryApi, "get").mockResolvedValue({ role: "admin" });
  const post = vi.spyOn(factoryApi, "post").mockResolvedValue({ taskId: "t2" });
  render(
    <FactorySession onSettings={vi.fn()}>
      {() => (
        <RequirementForm
          stale={false}
          onCreated={vi.fn()}
          onClose={vi.fn()}
          refresh={vi.fn()}
        />
      )}
    </FactorySession>,
  );
  expect(await screen.findByRole("radio", { name: "完全自主" })).toBeDisabled();
  fireEvent.click(screen.getByRole("radio", { name: "平台自动验收" }));
  fireEvent.change(screen.getByLabelText("需求内容"), {
    target: { value: "生成简报" },
  });
  fireEvent.click(screen.getByRole("button", { name: "提交并跟随" }));
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      "/v1/tasks",
      {
        goal: "生成简报",
        sourceSystem: "qizhi_desktop",
        acceptanceMode: "platform_auto",
      },
      undefined,
    ),
  );
});

it("creates the supplied brief and name with platform directories when AI is unavailable", async () => {
  vi.spyOn(factoryApi, "get").mockResolvedValue([]);
  const post = vi.spyOn(factoryApi, "post").mockResolvedValue(transaction);
  render(<TransactionList revision={0} stale={false} onSelect={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: "新建事务" }));
  fireEvent.click(screen.getByLabelText(/按填写内容创建/));
  fireEvent.change(screen.getByLabelText("主要工作内容"), {
    target: { value: "长期维护" },
  });
  expect(screen.getByRole("button", { name: "创建事务" })).toBeDisabled();
  fireEvent.change(screen.getByLabelText("事务名称"), {
    target: { value: "软件" },
  });
  fireEvent.click(screen.getByRole("button", { name: "创建事务" }));
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith("/v1/transactions", {
      description: "长期维护",
      name: "软件",
      directories: [],
    }),
  );
});

it("loads older order and memory pages only on demand and keeps them available in the attachment picker", async () => {
  const cursor = "a5cfbe6f-4ce6-462d-83df-570432f24e2e";
  const get = vi.spyOn(factoryApi, "get").mockImplementation(async (path) => {
    if (path.includes("/pages/tasks/"))
      return {
        items: [{ ...transaction.tasks[0], id: "old", goal: "前期调研" }],
        next: null,
      };
    if (path.includes("/pages/memory/"))
      return {
        items: [
          { ...transaction.memory[0], id: "previous", summary: "早期记录" },
        ],
        next: null,
      };
    return { ...transaction, nextTasks: cursor, nextMemory: cursor };
  });
  render(
    <TransactionDetail
      id="project"
      revision={0}
      stale={false}
      onTask={vi.fn()}
    />,
  );
  expect(await screen.findByRole("button", { name: "较早工单" })).toBeEnabled();
  expect(
    get.mock.calls.filter(([path]) => path.includes("/pages/")),
  ).toHaveLength(0);
  fireEvent.click(screen.getByRole("button", { name: "较早工单" }));
  expect(await screen.findByRole("button", { name: /前期调研/ })).toBeEnabled();
  fireEvent.click(screen.getByRole("button", { name: "记忆与成果" }));
  fireEvent.click(screen.getByRole("button", { name: "较早记忆" }));
  expect(await screen.findByText("早期记录")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "资料目录" }));
  fireEvent.click(screen.getByRole("button", { name: "登记工单附件" }));
  expect(screen.getByRole("option", { name: "前期调研" })).toBeInTheDocument();
  expect(
    get.mock.calls
      .filter(([path]) => path.includes("/pages/"))
      .map(([path]) => path),
  ).toEqual([
    "/v1/transactions/project/pages/tasks/" + cursor,
    "/v1/transactions/project/pages/memory/" + cursor,
  ]);
});

it("registers a selected frozen task input into a project data directory", async () => {
  vi.spyOn(factoryApi, "get").mockImplementation(async (path) =>
    path === "/v1/tasks/t1"
      ? {
          inputs: [
            { id: "input", displayName: "会议记录.docx" },
            { id: "a", displayName: "历史成果", sourceType: "agent_artifact" },
            {
              id: "b",
              displayName: "已登记资料",
              provenance: { transactionId: "project" },
            },
            {
              id: "c",
              displayName: "工单引用",
              sourceRef: { transactionId: "project" },
            },
          ],
        }
      : transaction,
  );
  const post = vi.spyOn(factoryApi, "post").mockResolvedValue(transaction);
  render(
    <TransactionDetail
      id="project"
      revision={0}
      stale={false}
      onTask={vi.fn()}
    />,
  );
  fireEvent.click(await screen.findByRole("button", { name: "资料目录" }));
  fireEvent.click(screen.getByRole("button", { name: "登记工单附件" }));
  expect(screen.getByRole("button", { name: "登记资料" })).toBeDisabled();
  fireEvent.change(screen.getByLabelText("来源工单"), {
    target: { value: "t1" },
  });
  await screen.findByRole("option", { name: "会议记录.docx" });
  expect(
    screen.queryByRole("option", { name: /历史成果|已登记资料|工单引用/ }),
  ).toBeNull();
  fireEvent.change(screen.getByLabelText("工单附件"), {
    target: { value: "input" },
  });
  fireEvent.click(screen.getByRole("button", { name: "登记资料" }));
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith("/v1/transactions/project/materials", {
      taskId: "t1",
      inputId: "input",
      directory: "docs/design",
    }),
  );
});

it("reuses the key on a lost submission response and changes it when the order changes", async () => {
  const post = vi
    .spyOn(factoryApi, "post")
    .mockRejectedValue(new Error("网络中断"));
  render(
    <RequirementForm
      transaction={transaction}
      stale={false}
      onCreated={vi.fn()}
      onClose={vi.fn()}
      refresh={vi.fn()}
    />,
  );
  fireEvent.change(screen.getByLabelText("需求内容"), {
    target: { value: "生成规格" },
  });
  const button = screen.getByRole("button", { name: "提交并跟随" });
  fireEvent.click(button);
  await waitFor(() => {
    expect(post).toHaveBeenCalledTimes(1);
    expect(button).toBeEnabled();
  });
  fireEvent.click(button);
  await waitFor(() => {
    expect(post).toHaveBeenCalledTimes(2);
    expect(button).toBeEnabled();
  });
  fireEvent.click(screen.getByRole("radio", { name: "平台自动验收" }));
  fireEvent.click(button);
  await waitFor(() => expect(post).toHaveBeenCalledTimes(3));
  const keys = post.mock.calls.map((call) => call[2]?.idempotencyKey);
  expect(keys[0]).toBeTruthy();
  expect(keys[1]).toBe(keys[0]);
  expect(keys[2]).not.toBe(keys[0]);
});

const owner = { id: "owner001", name: "林默" };
const self = { id: "member01", name: "陈琳" };
const peer = { id: "member02", name: "赵康" };
const activeTeam = {
  ...transaction,
  scope: "members",
  version: 4,
  creator: owner,
  owner,
  members: [self],
  canManage: false,
  tasks: [
    { ...transaction.tasks[0], requester: owner, mine: false, shared: true },
  ],
  decisions: [
    {
      ...transaction.memory[0],
      kind: "decision",
      id: "policy",
      summary: "按季度发布",
    },
  ],
};
const props = {
  id: transaction.id,
  revision: 0,
  stale: false,
  onTask: vi.fn(),
};
const button = (name: string) => screen.getByRole("button", { name });

it.each([
  ["awaiting_user_input", "中台自动处理中"],
  ["awaiting_review", "中台验收中"],
])(
  "labels autonomous %s in transaction tasks and memory",
  async (state, label) => {
    vi.spyOn(factoryApi, "get").mockResolvedValue({
      ...activeTeam,
      tasks: [
        {
          ...activeTeam.tasks[0],
          state,
          executionMode: "fully_autonomous",
          requester: self,
          mine: true,
        },
      ],
    });
    render(<TransactionDetail {...props} />);
    expect(await screen.findByText("完全自主 · " + label)).toBeVisible();
    fireEvent.click(button("记忆与成果"));
    expect(button("查看工单交付 · 完全自主 · " + label)).toBeEnabled();
  },
);

it("lets members download another person's inputs and outputs without showing their private execution controls", async () => {
  const read = vi.spyOn(factoryApi, "get").mockImplementation(async (path) =>
    path.endsWith("/files/t1")
      ? {
          inputs: [
            {
              id: "upload-1",
              displayName: "设计稿.svg",
              sizeBytes: 301,
              canClassify: false,
            },
          ],
          artifacts: [
            { id: "artifact-1", fileName: "交付.zip", sizeBytes: 701 },
          ],
        }
      : activeTeam,
  );
  const download = vi
    .spyOn(factoryApi, "downloadTransactionFile")
    .mockResolvedValue(true);
  render(<TransactionDetail {...props} />);
  await screen.findByText("撰写规格");
  expect(
    screen.queryByRole("button", { name: /结束事务|查看详情|撰写规格/ }),
  ).toBeNull();
  fireEvent.click(button("工单资料"));
  fireEvent.click(
    await screen.findByRole("button", { name: "下载 设计稿.svg" }),
  );
  await waitFor(() => expect(button("下载 交付.zip")).toBeEnabled());
  fireEvent.click(button("下载 交付.zip"));
  await waitFor(() => expect(button("关闭窗口")).toBeEnabled());
  expect(download.mock.calls).toEqual([
    ["project", "t1", "inputs", "upload-1", "设计稿.svg"],
    ["project", "t1", "artifacts", "artifact-1", "交付.zip"],
  ]);
  expect(screen.queryByText("归入目录")).toBeNull();
  fireEvent.click(button("关闭窗口"));
  fireEvent.click(button("记忆与成果"));
  expect(screen.queryByRole("button", { name: /查看工单交付/ })).toBeNull();
  expect(button("下载 需求规格")).toBeEnabled();
  fireEvent.click(button("正式记忆"));
  expect(screen.getByText("按季度发布")).toBeVisible();
  expect(screen.queryByText("新增正式记忆")).toBeNull();
  fireEvent.click(button("成员与设置"));
  expect(screen.queryByText("调整范围与成员")).toBeNull();
  expect(read.mock.calls.map(([p]) => p)).toEqual([
    "/v1/transactions/project",
    "/v1/transactions/project/files/t1",
  ]);
});

it("allows a participant to manage directories and classify another member's original attachment", async () => {
  const get = vi.spyOn(factoryApi, "get").mockImplementation(async (path) =>
    path.endsWith("/files/t1")
      ? {
          inputs: [
            { id: "input", displayName: "初版设计图", canClassify: true },
            { id: "other", displayName: "派生文件", canClassify: false },
          ],
        }
      : activeTeam,
  );
  const post = vi.spyOn(factoryApi, "post").mockResolvedValue(activeTeam);
  const patch = vi.spyOn(factoryApi, "patch").mockResolvedValue(activeTeam);
  render(<TransactionDetail {...props} />);
  fireEvent.click(await screen.findByText("资料目录"));
  fireEvent.click(button("登记工单附件"));
  fireEvent.change(screen.getByLabelText("来源工单"), {
    target: { value: "t1" },
  });
  await screen.findByRole("option", { name: "初版设计图" });
  expect(screen.queryByRole("option", { name: "派生文件" })).toBeNull();
  expect(get.mock.calls.map(([path]) => path)).not.toContain("/v1/tasks/t1");
  fireEvent.change(screen.getByLabelText("工单附件"), {
    target: { value: "input" },
  });
  fireEvent.click(button("登记资料"));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(post).toHaveBeenCalledWith("/v1/transactions/project/materials", {
    taskId: "t1",
    directory: "docs/design",
    version: 4,
    inputId: "input",
  });
  fireEvent.click(button("编辑用途"));
  fireEvent.change(screen.getByLabelText("资料用途"), {
    target: { value: "产品设计" },
  });
  fireEvent.click(button("保存目录"));
  await waitFor(() =>
    expect(patch).toHaveBeenCalledWith("/v1/transactions/project", {
      version: 4,
      directories: [{ path: "docs/design", purpose: "产品设计" }],
    }),
  );
});

it("creates a members transaction without including the creator twice", async () => {
  vi.spyOn(factoryApi, "get").mockImplementation(async (path) =>
    path.endsWith("/people") ? [self, owner, peer] : [],
  );
  const post = vi.spyOn(factoryApi, "post").mockResolvedValue(activeTeam);
  render(
    <TransactionList
      revision={0}
      stale={false}
      accountId={self.id}
      onSelect={vi.fn()}
    />,
  );
  fireEvent.click(button("新建事务"));
  fireEvent.change(screen.getByLabelText("主要工作内容"), {
    target: { value: "重构门户" },
  });
  fireEvent.change(screen.getByLabelText("参与范围"), {
    target: { value: "members" },
  });
  fireEvent.click(await screen.findByRole("checkbox", { name: /林默/ }));
  expect(screen.queryByRole("checkbox", { name: /陈琳/ })).toBeNull();
  fireEvent.click(button("创建事务"));
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith("/v1/transactions", {
      description: "重构门户",
      scope: "members",
      memberIds: [owner.id],
    }),
  );
});

it("confirms expanded access and sends versioned membership and handover requests", async () => {
  const team = { ...activeTeam, canManage: true };
  vi.spyOn(factoryApi, "get").mockImplementation(async (path) =>
    path.endsWith("/people") ? [self, owner, peer] : team,
  );
  const patch = vi.spyOn(factoryApi, "patch").mockResolvedValue(team);
  render(<TransactionDetail {...props} />);
  fireEvent.click(await screen.findByText("成员与设置"));
  fireEvent.click(button("调整范围与成员"));
  fireEvent.click(await screen.findByRole("checkbox", { name: /赵康/ }));
  expect(button("保存成员设置")).toBeDisabled();
  fireEvent.click(screen.getByRole("checkbox", { name: /确认新增成员/ }));
  fireEvent.click(button("保存成员设置"));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(patch).toHaveBeenCalledWith("/v1/transactions/project", {
    version: 4,
    memberIds: [self.id, peer.id],
    scope: "members",
    confirmSharing: true,
  });
  fireEvent.click(button("移交负责人"));
  await screen.findByRole("option", { name: /陈琳/ });
  expect(screen.queryByRole("option", { name: /赵康/ })).toBeNull();
  fireEvent.change(screen.getByLabelText("新负责人"), {
    target: { value: self.id },
  });
  fireEvent.click(screen.getByRole("checkbox", { name: /确认交给/ }));
  fireEvent.click(button("确认移交"));
  await waitFor(() =>
    expect(patch).toHaveBeenCalledWith("/v1/transactions/project", {
      version: 4,
      transferTo: self.id,
    }),
  );
});

it("maintains formal decisions by replacement and revocation", async () => {
  const team = { ...activeTeam, canManage: true };
  vi.spyOn(factoryApi, "get").mockResolvedValue(team);
  const post = vi.spyOn(factoryApi, "post").mockResolvedValue(team);
  render(<TransactionDetail {...props} />);
  fireEvent.click(await screen.findByText("正式记忆"));
  fireEvent.click(button("更新"));
  fireEvent.change(screen.getByLabelText("记忆内容"), {
    target: { value: "每月发布" },
  });
  fireEvent.click(button("保存记忆"));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(post).toHaveBeenCalledWith("/v1/transactions/project/decisions", {
    version: 4,
    replacesId: "policy",
    summary: "每月发布",
    taskId: "t1",
  });
  fireEvent.click(button("废止"));
  fireEvent.click(button("确认废止"));
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      "/v1/transactions/project/decisions/policy/revoke",
      { version: 4 },
    ),
  );
});

it("keeps a draft and requires acknowledgement if the audience changes while composing", async () => {
  const read = vi.spyOn(factoryApi, "get").mockResolvedValue(activeTeam);
  const post = vi
    .spyOn(factoryApi, "post")
    .mockResolvedValue({ taskId: "new-task" });
  const ui = render(<TransactionDetail {...props} />);
  fireEvent.click(await screen.findByText("在事务中提工单"));
  fireEvent.change(screen.getByLabelText("需求内容"), {
    target: { value: "迭代规格" },
  });
  read.mockResolvedValue({ ...activeTeam, scope: "organization", version: 5 });
  ui.rerender(<TransactionDetail {...props} revision={1} />);
  const review = await screen.findByText("已核对当前范围");
  expect(button("提交并跟随")).toBeDisabled();
  expect(screen.getByLabelText("需求内容")).toHaveValue("迭代规格");
  fireEvent.click(review);
  fireEvent.click(button("提交并跟随"));
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      "/v1/transactions/project/tasks",
      expect.objectContaining({ version: 5, goal: "迭代规格" }),
      { idempotencyKey: expect.any(String) },
    ),
  );
});

it("clears an open composer and team information when membership is revoked", async () => {
  vi.spyOn(factoryApi, "get")
    .mockResolvedValueOnce(activeTeam)
    .mockRejectedValue(new Error("无权查看（HTTP 404）"));
  const ui = render(<TransactionDetail {...props} />);
  fireEvent.click(await screen.findByText("在事务中提工单"));
  expect(screen.getByRole("dialog")).toBeVisible();
  ui.rerender(<TransactionDetail {...props} revision={1} />);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(screen.queryByText("撰写规格")).toBeNull();
});
