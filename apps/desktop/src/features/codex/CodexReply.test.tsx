import { render, screen, fireEvent } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { CodexReply, prepareReply } from "./CodexReply";
import type { CodexArtifact } from "../../lib/tauri";

const name = "今天的工作（扩充版）.md";
const projectId = "8067ec16-8c0e-4af6-8502-f8beaa872f6d";
const path =
  "C:\\Users\\fcc\\AppData\\Roaming\\com.qizhi.desktop\\codex-projects\\" +
  projectId +
  "\\workspace\\" +
  name;
const citation = ':codex-file-citation{path="' + path + '" purpose="output"}';
const artifact: CodexArtifact = {
  id: "a",
  projectId,
  relativePath: name,
  contentHash: "",
  sizeBytes: 10,
  mimeType: "text/markdown",
  createdByConversationId: null,
  createdByTurnId: null,
  detectedAtUtcMs: 1,
  state: "active",
};
const files = {
  projectId,
  artifacts: [artifact],
  open: vi.fn(),
  reveal: vi.fn(),
};

it("renders a saved Windows citation as a file alongside the formatted answer", () => {
  const text = "**已扩充**产品介绍。\n\n" + citation;
  render(<CodexReply text={text} files={files} />);
  expect(screen.getByText("已扩充").tagName).toBe("STRONG");
  expect(screen.getByText(name)).toBeVisible();
  expect(screen.queryByText(/codex-file-citation/)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "打开文件" }));
  fireEvent.click(screen.getByRole("button", { name: "打开文件夹" }));
  expect(files.open).toHaveBeenCalledWith(name);
  expect(files.reveal).toHaveBeenCalledWith(name);
  expect(prepareReply(text).copy).toBe("**已扩充**产品介绍。\n\n" + path);
});

it("enables a streaming citation when the generated file list arrives", () => {
  const { rerender } = render(
    <CodexReply text={citation} files={{ ...files, artifacts: [] }} />,
  );
  expect(screen.getByText("当前项目未找到此文件")).toBeVisible();
  expect(screen.queryByRole("button")).not.toBeInTheDocument();
  rerender(<CodexReply text={citation} files={files} />);
  expect(screen.getByRole("button", { name: "打开文件" })).toBeVisible();
});

it("keeps an unmatched reference readable and never selects another file by basename", () => {
  const text =
    citation.replace(projectId, "other-project") +
    "\n\n" +
    citation.replace(name, "archive\\" + name);
  render(<CodexReply text={text} files={files} />);
  expect(screen.getAllByText(name)).toHaveLength(2);
  expect(screen.queryByRole("button")).not.toBeInTheDocument();
});

it("keeps code examples literal and supports multiple citations within a list", () => {
  const sample = "`" + citation + "`\n\n```text\n" + citation + "\n```";
  const text = sample + "\n\n- " + citation + "\n- " + citation;
  render(<CodexReply text={text} files={files} />);
  expect(screen.getAllByRole("listitem")).toHaveLength(2);
  expect(screen.getAllByRole("button", { name: "打开文件" })).toHaveLength(2);
  expect(prepareReply(sample).markdown).toBe(sample);
});

it("resolves ordinary local Markdown links and preserves external links", () => {
  const link = "file:///" + path.replace(/\\/g, "/");
  render(
    <CodexReply
      text={"[查看文档](<" + link + ">) 与 [网站](https://example.org)"}
      files={files}
    />,
  );
  expect(screen.getByRole("button", { name: "打开文件夹" })).toBeVisible();
  expect(screen.getByRole("link", { name: "网站" })).toHaveAttribute(
    "href",
    "https://example.org",
  );
});
