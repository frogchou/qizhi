import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { render } from "../../test/render";
import { FactoryWorkspace } from "./FactoryWorkspace";
import type { Agent } from "./factory-model";

const version = {
  agentId: "alpha",
  version: "1.0.0",
  displayName: "Alpha",
  assembly: { draftId: "old" },
} as Agent;
vi.mock("./LiveFactoryPage", () => ({
  LiveFactoryPage: ({
    onEditAgent,
  }: {
    onEditAgent: (agent: Agent) => Promise<void>;
  }) => <button onClick={() => void onEditAgent(version)}>升级智能体</button>,
}));
afterEach(() => vi.unstubAllGlobals());

it("opens a studio project from factory governance without creating a factory draft", async () => {
  const invoke = vi.fn(async (command: string) => {
    if (command === "factory_get_settings")
      return {
        mode: "live",
        endpoint: "https://factory.example.net",
        hasToken: true,
      };
    if (command === "assembly_get_settings")
      return {
        mode: "live",
        endpoint: "https://studio.example.net",
        hasToken: true,
      };
    throw Error("unexpected write");
  });
  vi.stubGlobal("__TAURI_INTERNALS__", { invoke });
  const studio = vi.fn(),
    old = vi.fn();
  render(
    <FactoryWorkspace
      active
      onOpenStudioAgent={studio}
      onOpenDraft={old}
      onOpenKnowledge={vi.fn()}
      onOpenSettings={vi.fn()}
    />,
  );
  fireEvent.click(await screen.findByRole("button", { name: "升级智能体" }));
  await waitFor(() =>
    expect(studio).toHaveBeenCalledWith("https://studio.example.net", version),
  );
  expect(old).not.toHaveBeenCalled();
  expect(invoke.mock.calls.map(([name]) => name)).toEqual([
    "factory_get_settings",
    "assembly_get_settings",
  ]);
});
