import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { render } from "../../test/render";
import { factoryApi } from "./factory-client";
import { TransactionDetail, TransactionList } from "./FactoryTransactions";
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
    <TransactionDetail
      id="project"
      revision={0}
      stale={false}
      onTask={open}
      onNewTask={vi.fn()}
    />,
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
      onNewTask={vi.fn()}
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
      onNewTask={vi.fn()}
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
  fireEvent.click(screen.getByLabelText("由我确认最终交付"));
  fireEvent.click(button);
  await waitFor(() => expect(post).toHaveBeenCalledTimes(3));
  const keys = post.mock.calls.map((call) => call[2]?.idempotencyKey);
  expect(keys[0]).toBeTruthy();
  expect(keys[1]).toBe(keys[0]);
  expect(keys[2]).not.toBe(keys[0]);
});
