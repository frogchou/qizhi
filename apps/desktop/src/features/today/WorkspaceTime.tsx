import type { WorkspaceQueryInput } from "../../lib/tauri";

function twoDigits(value: number) {
  return String(value).padStart(2, "0");
}

export function WorkspaceTime({
  view,
  epoch,
  directory = false,
}: {
  view: WorkspaceQueryInput["scope"];
  epoch: number;
  directory?: boolean;
}) {
  const date = new Date(epoch);
  if (Number.isNaN(date.getTime())) return <span>—</span>;

  const year = date.getFullYear();
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const monthDay = `${month}月${day}日`;
  const fullDate = `${year}年${monthDay}`;
  const clock = `${twoDigits(date.getHours())}:${twoDigits(date.getMinutes())}`;
  const fullClock = `${clock}:${twoDigits(date.getSeconds())}`;
  const description = directory
    ? "目录内符合筛选条件的文件最近修改于"
    : "文件修改于";
  const title = `${description} ${fullDate} ${fullClock}`;
  const displayDate = year === new Date().getFullYear() ? monthDay : fullDate;

  return (
    <time
      aria-label={title}
      dateTime={`${year}-${twoDigits(month)}-${twoDigits(day)}T${fullClock}`}
      title={title}
    >
      {view === "recent" ? `${displayDate} ${clock}` : clock}
    </time>
  );
}
