import {
  studioRequest,
  type StudioAgent,
  type StudioDraft,
} from "./studio-client";
import type {
  AssemblyOption,
  AssemblyOptions,
  ResourceSelection,
} from "./assembly-model";

export const resourceGroups = [
  { key: "skills", label: "企业精选 Skill", kind: "Skill", catalog: "skills" },
  { key: "mcpTools", label: "MCP 工具", kind: "MCP", catalog: "mcpTools" },
  { key: "datasetIds", label: "知识库", kind: "知识库", catalog: "datasets" },
  {
    key: "capabilities",
    label: "业务能力",
    kind: "业务能力",
    catalog: "capabilities",
  },
] as const;
export type Group = (typeof resourceGroups)[number];
export type ResourceKey = Group["key"];
export type ResourceChanges = Partial<Record<ResourceKey, string[] | null>>;
type Scope = {
  test: boolean | null;
  production: boolean | null;
  conflict?: boolean;
};
export type Resource = AssemblyOption & { availability?: Scope };
type CatalogState = {
  state: "available" | "partial" | "unavailable" | "unconfigured";
  unavailableCategories?: string[];
};
export type StudioCatalog = {
  groups: Record<ResourceKey, Resource[]>;
  runtimeNative?: AssemblyOptions["runtimeNative"];
  connection?: AssemblyOptions["connection"];
  status?: { test?: CatalogState; production?: CatalogState };
};

export async function loadCatalog(): Promise<StudioCatalog> {
  const { options } = await studioRequest<{
    options: AssemblyOptions & {
      resourceCatalogStatus?: StudioCatalog["status"];
      datasets: (Resource & { name?: string })[];
    };
  }>({ operation: "contract" });
  if (
    !options ||
    !resourceGroups.every(({ catalog }) => Array.isArray(options[catalog]))
  )
    throw Error("测试中台返回的资源目录无效，请刷新目录。");
  return {
    groups: {
      skills: options.skills,
      mcpTools: options.mcpTools,
      capabilities: options.capabilities,
      datasetIds: options.datasets.map(
        (item: Resource & { name?: string }) => ({
          ...item,
          label: item.label || item.name || item.id,
        }),
      ),
    },
    runtimeNative: options.runtimeNative,
    connection: options.connection,
    status: options.resourceCatalogStatus,
  };
}

export function resourceIds(
  config: StudioDraft["config"] | StudioAgent["config"] | undefined,
  key: keyof ResourceSelection,
) {
  const value = config?.[key];
  return Array.isArray(value)
    ? value.filter((id): id is string => typeof id === "string")
    : [];
}

export function environmentLabel(option: Resource) {
  const a = option.availability;
  if (!a) return option.available === false ? "当前不可用" : "目录已公布";
  if (a.conflict) return "两端版本内容不一致，仅正式可用";
  if (a.test === true && a.production === true) return "测试、正式均可用";
  if (a.production === true)
    return a.test === false
      ? "仅正式可用，测试端无法试跑"
      : "正式可用，测试端未知";
  if (a.test === true)
    return a.production === false ? "仅测试可用" : "测试可用，正式端未知";
  if (a.test === false && a.production === false) return "测试、正式均不可用";
  return "资源可用性待核实";
}

export function canSelect(option: Resource) {
  if (option.availability)
    return (
      option.availability.test === true ||
      option.availability.production === true
    );
  return option.available !== false;
}

export function catalogIssues(catalog: StudioCatalog, group: Group): string[] {
  const issues: string[] = [];
  for (const [side, label] of [
    ["test", "测试端"],
    ["production", "正式端"],
  ] as const) {
    const entry = catalog.status?.[side];
    if (!entry) continue;
    if (entry.state === "unconfigured") issues.push(label + "目录未配置");
    else if (
      entry.state === "unavailable" ||
      (entry.state === "partial" &&
        (!entry.unavailableCategories ||
          entry.unavailableCategories.includes(group.catalog)))
    )
      issues.push(label + "的" + group.kind + "目录读取失败");
  }
  if (
    group.key === "datasetIds" &&
    catalog.connection &&
    catalog.connection.status !== "connected"
  )
    issues.push(catalog.connection.message || "测试端知识库目录尚未就绪");
  return issues;
}
