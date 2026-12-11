import { useEffect, useState } from "react";
import { factoryApi } from "./factory-client";
import { useFactoryRead } from "./factory-feed";
import { Empty, ReadNotice } from "./FactoryControls";
import { errorText } from "./factory-model";

type Dataset = { id: string; name: string; description?: string };
export type Capability = {
  capability: string;
  displayName: string;
  description: string;
  effect: string;
  defaultDelegation: boolean;
  agentId: string;
  version: string;
};
type Page<T> = { items: T[]; nextPage: number | null };
export function useAuthorizedDatasets(active: boolean) {
  const [result, setResult] = useState<{
    data: Dataset[] | null;
    loading: boolean;
    error: string;
  }>({ data: null, loading: true, error: "" });
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (!active) return;
    let current = true;
    async function load() {
      setResult({ data: null, loading: true, error: "" });
      const rows: Dataset[] = [];
      let page: number | null = 1;
      while (page !== null && current) {
        const next: Page<Dataset> = await factoryApi.post(
          "/v1/knowledge/knowledge_datasets_list",
          { page, pageSize: 20 },
        );
        rows.push(...next.items);
        if (
          next.nextPage !== null &&
          (!Number.isInteger(next.nextPage) || next.nextPage <= page)
        )
          throw new Error("知识库目录分页无效。");
        page = next.nextPage;
      }
      if (current) setResult({ data: rows, loading: false, error: "" });
    }
    void load().catch((e) => {
      if (current)
        setResult({ data: null, loading: false, error: errorText(e) });
    });
    return () => {
      current = false;
    };
  }, [active, attempt]);
  return { ...result, attempt, retry: () => retry((v) => v + 1) };
}

export function AvailableAgents({
  agentId,
  onUse,
}: {
  agentId?: string;
  onUse: (capability: string) => void;
}) {
  const read = useFactoryRead<Capability[]>("/v1/tasks/capability-options", 0);
  const options = read.data?.filter((c) => !agentId || c.agentId === agentId);
  return (
    <section className="live-section">
      <h3>已上线可用能力</h3>
      <ReadNotice read={read} />
      {options?.map((c) => (
        <article className="live-card" key={c.capability}>
          <strong>{c.displayName}</strong>
          <p>{c.description}</p>
          <small>
            {c.agentId} · {c.version} · {c.capability}
          </small>
          <button className="ui-action" onClick={() => onUse(c.capability)}>
            使用此能力下单
          </button>
        </article>
      ))}
      {options?.length === 0 && <Empty>当前没有可用能力</Empty>}
    </section>
  );
}
