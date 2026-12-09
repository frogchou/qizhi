import { useId, useState } from "react";
import { when, type Task } from "./factory-model";
import {
  campusTaskCategory,
  campusTaskStatus,
  type CampusTaskCategory,
} from "./mac-campus-model";

const tabs: [CampusTaskCategory, string][] = [
  ["action", "待我处理"],
  ["running", "执行中"],
  ["ended", "已结束"],
];

export function MacCampusTaskWorkbench({
  items,
  selected,
  loading,
  loadingMore,
  hasMore,
  error,
  retry,
  loadMore,
  onSelect,
}: {
  items: readonly Task[];
  selected?: Task;
  loading: boolean;
  loadingMore: boolean;
  hasMore: boolean;
  error: string;
  retry: () => void;
  loadMore: () => void;
  onSelect: (task: Task) => void;
}) {
  const [category, setCategory] = useState<CampusTaskCategory | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const listId = useId();
  const selectedCategory = selected
    ? campusTaskCategory(selected.state)
    : "action";
  const current = category ?? selectedCategory;
  const shown = items.filter(
    (item) => campusTaskCategory(item.state) === current,
  );

  return (
    <aside
      className="mac-campus-workbench"
      aria-label="任务工作台"
      data-collapsed={collapsed}
    >
      <div className="mac-campus-workbench-heading">
        <h2>工作台</h2>
        <button
          type="button"
          aria-expanded={!collapsed}
          aria-controls={listId}
          onClick={() => setCollapsed((value) => !value)}
        >
          {collapsed ? "展开任务" : "收起"}
        </button>
      </div>
      {selected && (
        <p className="mac-campus-workbench-current">
          <span>当前任务</span> <strong>{selected.goal}</strong>
        </p>
      )}
      <div id={listId} hidden={collapsed}>
        <nav aria-label="任务分类" className="mac-campus-workbench-categories">
          {tabs.map(([id, label]) => (
            <button
              type="button"
              key={id}
              aria-pressed={current === id}
              onClick={() => setCategory(id)}
            >
              {label}
            </button>
          ))}
        </nav>
        {error && (
          <div className="mac-campus-workbench-message">
            <p role="status">{error}</p>
            <button type="button" onClick={retry}>
              重新读取列表
            </button>
          </div>
        )}
        <ul
          className="mac-campus-workbench-list"
          aria-label={tabs.find(([id]) => id === current)?.[1]}
        >
          {shown.map((item) => (
            <li key={item.taskId}>
              <button
                type="button"
                aria-pressed={item.taskId === selected?.taskId}
                onClick={() => {
                  setCategory(null);
                  onSelect(item);
                }}
              >
                <strong>{item.goal}</strong>
                <span>
                  <span data-category={current}>
                    {campusTaskStatus(item.state)}
                  </span>
                  <time dateTime={item.createdAt || undefined}>
                    {when(item.createdAt)}
                  </time>
                </span>
              </button>
            </li>
          ))}
        </ul>
        {!shown.length && (
          <p className="mac-campus-workbench-message" role="status">
            {loading
              ? "正在读取任务…"
              : error && !items.length
                ? "任务列表暂不可用。"
                : hasMore || loadingMore
                  ? "已加载的任务中暂无此类任务。"
                  : "暂无此类任务。"}
          </p>
        )}
        {(hasMore || loadingMore) && (
          <button
            type="button"
            className="mac-campus-workbench-more"
            onClick={loadMore}
            disabled={loadingMore}
          >
            {loadingMore ? "正在加载…" : "加载更多任务"}
          </button>
        )}
      </div>
    </aside>
  );
}
