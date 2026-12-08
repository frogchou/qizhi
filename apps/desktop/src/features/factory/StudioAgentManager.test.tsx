import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { render } from "../../test/render";
import { StudioAgentManager } from "./StudioAgentManager";
import type { StudioAgent } from "./studio-client";

const writer: StudioAgent = {
  agentId: "weekly-report",
  displayName: "周报整理助手",
  description: "归纳团队进展",
  version: "2.0.0",
  revision: 4,
  config: {},
  versions: [
    { version: "2.0.0", packageDigest: "a".repeat(64), state: "candidate" },
    {
      version: "1.0.0",
      packageDigest: "b".repeat(64),
      state: "pushed",
      releaseStatus: "ready",
    },
  ],
};
const reviewer: StudioAgent = {
  ...writer,
  agentId: "reviewer",
  displayName: "合同校对",
  description: "检查条款",
  versions: [],
};
afterEach(() => vi.unstubAllGlobals());
beforeAll(() => {
  const prototype = HTMLDialogElement.prototype;
  if (typeof prototype.showModal === "function") return;
  prototype.showModal = function () {
    this.open = true;
  };
  prototype.close = function () {
    this.open = false;
  };
  return () => {
    Reflect.deleteProperty(prototype, "showModal");
    Reflect.deleteProperty(prototype, "close");
  };
});
it("searches and filters local projects and keeps the working and published versions separate", () => {
  const onOpen = vi.fn();
  render(
    <StudioAgentManager
      items={[writer, reviewer]}
      loading={false}
      onOpen={onOpen}
      onRefresh={vi.fn()}
    />,
  );
  const row = screen.getByRole("row", { name: /周报整理助手/ });
  expect(within(row).getByText("v2.0.0")).toBeVisible();
  expect(within(row).getByText("已上线")).toBeVisible();
  expect(within(row).getByText("v1.0.0")).toBeVisible();
  fireEvent.change(screen.getByLabelText("搜索智能体"), {
    target: { value: "进展" },
  });
  expect(screen.queryByText("合同校对")).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("筛选推送状态"), {
    target: { value: "local" },
  });
  expect(screen.getByText("没有匹配的智能体")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "清除筛选" }));
  fireEvent.click(
    within(screen.getByRole("row", { name: /合同校对/ })).getByRole("button", {
      name: "继续装配",
    }),
  );
  expect(onOpen).toHaveBeenCalledWith(reviewer, "assemble");
});
it("edits using the selected revision, and only archives after confirming the named project", async () => {
  const invoke = vi.fn(
    async (_cmd: string, args: { input: { operation: string } }) =>
      args.input.operation === "archive"
        ? { archived: true }
        : { ...writer, displayName: "交付周报" },
  );
  vi.stubGlobal("__TAURI_INTERNALS__", { invoke });
  const onRefresh = vi.fn(async () => {});
  render(
    <StudioAgentManager
      items={[writer, reviewer]}
      loading={false}
      onOpen={vi.fn()}
      onRefresh={onRefresh}
    />,
  );
  const row = screen.getByRole("row", { name: /周报整理助手/ });
  fireEvent.click(within(row).getByRole("button", { name: "编辑" }));
  const edit = screen.getByRole("dialog", { name: "编辑智能体" });
  fireEvent.change(within(edit).getByLabelText("智能体名称"), {
    target: { value: "交付周报" },
  });
  fireEvent.click(within(edit).getByRole("button", { name: "保存修改" }));
  await waitFor(() => expect(onRefresh).toHaveBeenCalledTimes(1));
  expect(invoke.mock.calls[0][1].input).toMatchObject({
    operation: "update",
    id: writer.agentId,
    body: { revision: 4, displayName: "交付周报" },
  });
  fireEvent.click(within(row).getByRole("button", { name: "删除" }));
  expect(screen.getByRole("dialog", { name: "删除智能体" })).toHaveTextContent(
    "周报整理助手",
  );
  fireEvent.click(screen.getByRole("button", { name: "取消" }));
  expect(invoke).toHaveBeenCalledTimes(1);
  fireEvent.click(within(row).getByRole("button", { name: "删除" }));
  fireEvent.click(screen.getByRole("button", { name: "确认删除" }));
  await waitFor(() => expect(onRefresh).toHaveBeenCalledTimes(2));
  expect(invoke.mock.calls[1][1].input).toEqual({
    operation: "archive",
    id: writer.agentId,
  });
});
