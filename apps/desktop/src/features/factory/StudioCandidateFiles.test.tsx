import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { render } from "../../test/render";
import { StudioCandidateFiles } from "./StudioCandidateFiles";
import { trialText } from "./StudioTestReport";

beforeAll(() => {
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
afterEach(() => vi.unstubAllGlobals());
it("reads the selected sealed file and drops previews when the version changes", async () => {
  const versions = ["a", "b"].map((x, i) => ({
    packageDigest: x.repeat(64),
    version: "1.0." + i,
    state: "candidate",
  }));
  const file = {
    index: 0,
    path: "src/business.ts",
    bytes: 16,
    text: true,
    sha256: "c".repeat(64),
  };
  const invoke = vi.fn(async (_cmd, { input }) =>
    _cmd === "assembly_export_package"
      ? true
      : input.operation === "candidateFiles"
        ? { packageDigest: input.basePackageDigest, files: [file] }
        : {
            packageDigest: input.basePackageDigest,
            ...file,
            page: 0,
            pages: 1,
            content: "export const total = 2;",
          },
  );
  vi.stubGlobal("__TAURI_INTERNALS__", { invoke });
  render(<StudioCandidateFiles agentId="report" versions={versions} />);
  fireEvent.click(screen.getByRole("button", { name: "查看文件结构" }));
  expect(screen.getByRole("dialog", { name: "生成文件" })).toBeVisible();
  fireEvent.click(await screen.findByRole("button", { name: "business.ts" }));
  await screen.findByText("export const total = 2;");
  fireEvent.change(screen.getByLabelText("查看文件的版本"), {
    target: { value: versions[1].packageDigest },
  });
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith(
      "assembly_request",
      {
        input: {
          operation: "candidateFiles",
          id: "report",
          basePackageDigest: versions[1].packageDigest,
        },
      },
      undefined,
    ),
  );
  expect(screen.queryByText("export const total = 2;")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "关闭窗口" }));
  fireEvent.click(screen.getByRole("button", { name: "下载 ZIP" }));
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith(
      "assembly_export_package",
      { agentId: "report", digest: versions[1].packageDigest },
      undefined,
    ),
  );
});
it("masks labeled credentials and their repeated values in test evidence", () => {
  expect(trialText("已返回 dummy-secret", "密码：dummy-secret")).toBe(
    "已返回 [已隐藏]",
  );
  expect(trialText("口令=hello，确认")).toBe("口令 [已隐藏]，确认");
});
