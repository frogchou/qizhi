import { useEffect, useState } from "react";
import { factoryApi } from "./factory-client";
import { readPath } from "./factory-feed";
import {
  errorText,
  type Page,
  type Task,
  type TaskDetail,
} from "./factory-model";

// 园区是组织级只读观察，一次快照覆盖最近工单；组车与记录沿用同一批只读投影。
const campusTaskLimit = 100;

export type CampusTaskFeed = {
  details: TaskDetail[];
  loading: boolean;
  error: string;
};

const idle: CampusTaskFeed = { details: [], loading: false, error: "" };

// 实时模式下列出工单再逐张读取详情，复用既有 TaskDetail 与投影；演示模式不发起任何中台请求。
export function useCampusTasks(
  active: boolean,
  revision: number,
): CampusTaskFeed {
  const [feed, setFeed] = useState<CampusTaskFeed>(idle);
  useEffect(() => {
    if (!active) {
      setFeed(idle);
      return;
    }
    const controller = new AbortController();
    let cancelled = false;
    setFeed((old) => ({ ...old, loading: true }));
    void (async () => {
      try {
        const page = await factoryApi.get<Page<Task>>(
          readPath("tasks", { limit: campusTaskLimit }),
          controller.signal,
        );
        const details = await Promise.all(
          page.items.map((task) =>
            factoryApi.get<TaskDetail>(
              `/v1/tasks/${encodeURIComponent(task.taskId)}`,
              controller.signal,
            ),
          ),
        );
        if (!cancelled) setFeed({ details, loading: false, error: "" });
      } catch (error) {
        if (!cancelled)
          setFeed((old) => ({
            ...old,
            loading: false,
            error: errorText(error),
          }));
      }
    })();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [active, revision]);
  return feed;
}
