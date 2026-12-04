import { fireEvent, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { render } from "../../test/render";
import { StudioProjectTools } from "./StudioProjectTools";
import { StudioDraftResources } from "./StudioDraftResources";
import {
  canSelect,
  catalogIssues,
  environmentLabel,
  resourceGroups,
} from "./studio-resources";
import type { StudioAgent } from "./studio-client";

const project: StudioAgent = {
  agentId: "budget",
  displayName: "报价核对",
  description: "",
  version: "1.0.0",
  revision: 3,
  versions: [],
  config: { skills: ["notes@2"] },
};

it("limits each Skill and MCP category to sixteen and allows replacing a selected item", async () => {
  const options = Array.from({ length: 17 }, (_, index) => ({
    id: "item-" + index + "@1.0.0",
    label: "资源 " + index,
  }));
  const ids = options.slice(0, 16).map((option) => option.id);
  vi.stubGlobal("__TAURI_INTERNALS__", {
    invoke: vi.fn().mockResolvedValue({
      options: {
        skills: options,
        mcpTools: options,
        datasets: [],
        capabilities: [],
      },
    }),
  });
  try {
    render(
      <StudioProjectTools
        agent={{
          ...project,
          resourceOverrides: { skills: ids, mcpTools: ids },
        }}
        act={async (run) => run()}
        refresh={async () => {}}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "资源与权限" }));
    for (const group of [/企业精选 Skill/, /MCP 工具/]) {
      fireEvent.click(await screen.findByRole("button", { name: group }));
      expect(screen.getByRole("checkbox", { name: /资源 16/ })).toBeDisabled();
      expect(screen.getByText(/最多选择 16 项/)).toBeVisible();
      fireEvent.click(screen.getByRole("checkbox", { name: /资源 0/ }));
      expect(screen.getByRole("checkbox", { name: /资源 16/ })).toBeEnabled();
    }
  } finally {
    vi.unstubAllGlobals();
  }
});
const catalog = {
  skills: [
    {
      id: "notes@2",
      label: "预算审阅",
      description: "读取报价说明",
      version: "2",
      availability: { test: true, production: true },
    },
  ],
  mcpTools: [
    {
      id: "rates@3",
      label: "汇率查询",
      description: "按日期查汇率",
      availability: { test: false, production: true },
    },
  ],
  datasets: [],
  capabilities: [],
  connection: { status: "unavailable", message: "知识库目录读取超时" },
};

it("distinguishes unknown and empty catalogues, conflicts and resources available on only one side", () => {
  const option = { id: "manual@2", label: "作业手册" };
  const unavailable = {
    ...option,
    availability: { test: false, production: null },
  };
  expect(canSelect(unavailable)).toBe(false);
  expect(environmentLabel(unavailable)).toContain("待核实");
  const formal = { ...option, availability: { test: null, production: true } };
  expect(canSelect(formal)).toBe(true);
  expect(environmentLabel(formal)).toContain("测试端未知");
  expect(
    environmentLabel({
      ...option,
      availability: { test: false, production: true, conflict: true },
    }),
  ).toContain("内容不一致");
  const source = {
    groups: { skills: [], mcpTools: [], datasetIds: [], capabilities: [] },
    status: {
      test: { state: "partial" as const, unavailableCategories: ["mcpTools"] },
      production: { state: "unconfigured" as const },
    },
  };
  expect(catalogIssues(source, resourceGroups[0])).toEqual([
    "正式端目录未配置",
  ]);
  expect(catalogIssues(source, resourceGroups[1])).toEqual([
    "测试端的MCP目录读取失败",
    "正式端目录未配置",
  ]);
  expect(catalogIssues({ groups: source.groups }, resourceGroups[0])).toEqual(
    [],
  );
});

it("searches identifiers, descriptions and labels across environments and saves only edited permissions", async () => {
  const invoke = vi.fn(
    async (_: string, { input }: { input: { operation: string } }) =>
      input.operation === "contract" ? { options: catalog } : {},
  );
  vi.stubGlobal("__TAURI_INTERNALS__", { invoke });
  try {
    const props = {
      agent: project,
      act: async (run: () => Promise<void>) => run(),
      refresh: async () => {},
    };
    const page = render(<StudioProjectTools {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "资源与权限" }));
    const search = await screen.findByRole("searchbox", {
      name: "搜索中台资源",
    });
    fireEvent.change(search, { target: { value: "notes@2" } });
    expect(screen.getByRole("checkbox", { name: /预算审阅/ })).toBeChecked();
    fireEvent.change(search, { target: { value: "按日期" } });
    const rate = screen.getByRole("checkbox", { name: /汇率查询/ });
    expect(rate).toBeEnabled();
    expect(
      within(rate.closest("label")!).getByText(/仅正式可用/),
    ).toBeVisible();
    fireEvent.click(rate);
    fireEvent.click(screen.getByRole("button", { name: "保存资源选择" }));
    expect(invoke).toHaveBeenCalledWith(
      "assembly_request",
      {
        input: {
          operation: "update",
          id: "budget",
          body: { revision: 3, mcpTools: ["rates@3"] },
        },
      },
      undefined,
    );
    page.unmount();
    render(
      <StudioProjectTools
        {...props}
        agent={{
          ...project,
          revision: 4,
          config: { ...project.config, mcpTools: ["rates@3"] },
        }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "资源与权限" }));
    fireEvent.change(
      await screen.findByRole("searchbox", { name: "搜索中台资源" }),
      { target: { value: "汇率" } },
    );
    expect(screen.getByRole("checkbox", { name: /汇率查询/ })).toBeChecked();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: /知识库/ }));
    expect(screen.getByText(/知识库目录读取超时/)).toBeVisible();
  } finally {
    vi.unstubAllGlobals();
  }
});

it("reviews suggested and manually fixed bindings, with exact identifiers and environment in the draft", async () => {
  vi.stubGlobal("__TAURI_INTERNALS__", {
    invoke: vi.fn().mockResolvedValue({ options: catalog }),
  });
  try {
    render(
      <StudioDraftResources
        agent={{
          ...project,
          resourceOverrides: { skills: ["notes@2"], datasetIds: [] },
        }}
        draft={{
          state: "ready",
          config: {
            skills: ["notes@2"],
            mcpTools: ["rates@3"],
            datasetIds: [],
          },
          question: null,
          pendingRequirement: null,
          canGenerate: true,
          basePackageDigest: null,
        }}
      />,
    );
    const review = screen.getByRole("region", { name: "草稿资源引用" });
    const rate = await within(review).findByText("汇率查询");
    expect(within(rate.closest("li")!).getByText("rates@3")).toBeVisible();
    expect(within(rate.closest("li")!).getByText(/仅正式可用/)).toBeVisible();
    expect(
      within(review).getByRole("heading", { name: /MCP.*助手建议/ }),
    ).toBeVisible();
    expect(
      within(review).getByRole("heading", { name: /Skill.*手动固定/ }),
    ).toBeVisible();
    expect(within(review).getByText("明确不使用")).toBeVisible();
  } finally {
    vi.unstubAllGlobals();
  }
});

it("can explicitly revoke a category or restore automatic suggestions without changing any other category", async () => {
  const invoke = vi.fn(
    async (_: string, { input }: { input: { operation: string } }) =>
      input.operation === "contract" ? { options: catalog } : {},
  );
  vi.stubGlobal("__TAURI_INTERNALS__", { invoke });
  try {
    const props = {
      act: async (run: () => Promise<void>) => run(),
      refresh: async () => {},
    };
    const page = render(
      <StudioProjectTools
        {...props}
        agent={{ ...project, resourceOverrides: {} }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "资源与权限" }));
    fireEvent.click(await screen.findByRole("button", { name: /MCP 工具/ }));
    fireEvent.click(screen.getByRole("button", { name: "明确不使用此类资源" }));
    fireEvent.click(screen.getByRole("button", { name: "保存资源选择" }));
    expect(invoke).toHaveBeenCalledWith(
      "assembly_request",
      {
        input: {
          operation: "update",
          id: "budget",
          body: { revision: 3, mcpTools: [] },
        },
      },
      undefined,
    );
    page.unmount();
    render(
      <StudioProjectTools
        {...props}
        agent={{ ...project, resourceOverrides: { mcpTools: [] } }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "资源与权限" }));
    fireEvent.click(await screen.findByRole("button", { name: /MCP 工具/ }));
    fireEvent.click(screen.getByRole("button", { name: "恢复助手建议" }));
    fireEvent.click(screen.getByRole("button", { name: "保存资源选择" }));
    expect(invoke).toHaveBeenCalledWith(
      "assembly_request",
      {
        input: {
          operation: "update",
          id: "budget",
          body: { revision: 3, mcpTools: null },
        },
      },
      undefined,
    );
  } finally {
    vi.unstubAllGlobals();
  }
});
