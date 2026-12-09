import { useEffect, useState } from "react";
import { readPath, useFactoryRead } from "./factory-feed";
import type { Page, Task } from "./factory-model";
import type { CampusTaskDetail } from "./mac-campus-trace";

const pageSize = 25;
type PagePosition = { head: string; offset: number };

export function useCampusTaskList(active: boolean, revision: number) {
  const [position, setPosition] = useState<PagePosition | null>(null);
  const [history, setHistory] = useState<{ head: string; items: Task[] }>();
  const head = useFactoryRead<Page<Task>>(
    active ? readPath("tasks", { limit: pageSize, offset: 0 }) : null,
    revision,
  );
  // Offset pages belong to the head that led to them. If contents shift,
  // load more from the new head so tasks cannot disappear between offsets.
  const headKey = JSON.stringify(
    head.data?.items.map((task) => task.taskId) ?? [],
  );
  const more = useFactoryRead<Page<Task>>(
    active && position?.head === headKey
      ? readPath("tasks", { limit: pageSize, offset: position.offset })
      : null,
    0,
  );
  useEffect(() => {
    if (!more.data?.items.length) return;
    const page = more.data.items;
    setHistory((old) => ({
      head: headKey,
      items: [
        ...new Map(
          [...(old?.head === headKey ? old.items : []), ...page].map((item) => [
            item.taskId,
            item,
          ]),
        ).values(),
      ],
    }));
  }, [headKey, more.data]);

  const items = new Map(
    (history?.head === headKey ? history.items : []).map((item) => [
      item.taskId,
      item,
    ]),
  );
  for (const item of more.data?.items ?? []) items.set(item.taskId, item);
  for (const item of head.data?.items ?? []) items.set(item.taskId, item);
  const page = more.data ?? head.data;
  const offset = page ? page.offset + page.items.length : 0;
  const emptyPage = page && !page.items.length && page.offset > 0;
  return {
    items: [...items.values()],
    empty: head.data?.total === 0 && !head.loading && !head.error,
    loading: head.loading,
    loadingMore: more.loading,
    error:
      head.error || more.error || (emptyPage ? "列表已变化，请刷新。" : ""),
    hasMore: Boolean(
      page && !emptyPage && offset < (head.data?.total ?? page.total),
    ),
    refresh: head.retry,
    loadMore: () => {
      if (!more.loading && !more.error && !emptyPage)
        setPosition({ head: headKey, offset });
    },
    retry: () => {
      if (more.error) more.retry();
      else {
        if (emptyPage) {
          setPosition(null);
          setHistory(undefined);
        }
        head.retry();
      }
    },
  };
}

export function useCampusTaskDetail(
  active: boolean,
  taskId: string | undefined,
  revision: number,
) {
  const read = useFactoryRead<CampusTaskDetail>(
    active && taskId ? `/v1/tasks/${encodeURIComponent(taskId)}` : null,
    revision,
  );
  const detail = read.data;
  if (!detail) return read;
  if (detail.task?.id !== taskId)
    return { ...read, data: null, error: "中台返回了不同的工单，请重新读取。" };
  if (
    ![
      detail.plans,
      detail.nodes,
      detail.attempts,
      detail.activities,
      detail.artifacts,
      detail.acceptanceRounds,
    ].every(Array.isArray)
  )
    return { ...read, data: null, error: "中台未返回完整的工单详情。" };
  return read;
}
