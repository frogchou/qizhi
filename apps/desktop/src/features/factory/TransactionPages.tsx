import { useLayoutEffect, useRef, useState } from "react";

type Page<T> = { items: T[]; next: string | null };
type Loaded<T> = Page<T> & { initial: string };
export function useTransactionPages<T>(
  scope: string,
  firstCursor: string | null | undefined,
  read: (cursor: string, signal: AbortSignal) => Promise<Page<T>>,
) {
  const [loaded, setLoaded] = useState<Loaded<T> | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const initial = scope + "/" + (firstCursor ?? "");
  const page = loaded?.initial === initial ? loaded : null;
  const next = page ? page.next : firstCursor;
  // Reset the previous cursor before users can click the new page button.
  useLayoutEffect(() => {
    setError("");
    setBusy(false);
    setLoaded(null);
    return () => {
      pending.current?.abort();
      pending.current = null;
    };
  }, [initial]);
  async function more() {
    if (!next || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError("");
    try {
      const result = await read(next, controller.signal);
      if (!controller.signal.aborted)
        setLoaded({
          initial,
          next: result.next,
          items: [...(page?.items ?? []), ...result.items],
        });
    } catch (cause) {
      if (!controller.signal.aborted)
        setError(
          cause instanceof Error ? cause.message : "无法读取较早记录，请重试。",
        );
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setBusy(false);
      }
    }
  }
  return { rows: page?.items ?? [], next, busy, error, more };
}

export function EarlierRecords({
  label,
  page,
}: {
  label: string;
  page: {
    next?: string | null;
    busy: boolean;
    error: string;
    more: () => Promise<void>;
  };
}) {
  if (!page.next) return null;
  return (
    <div>
      {page.error && <p role="alert">{page.error}</p>}
      <button
        type="button"
        className="ui-action ui-quiet ui-small"
        disabled={page.busy}
        onClick={() => void page.more()}
      >
        {page.busy ? "正在读取…" : label}
      </button>
    </div>
  );
}
