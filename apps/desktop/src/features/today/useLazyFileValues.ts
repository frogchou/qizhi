import { useEffect, useRef, useState } from "react";
import type { FileValueResult, QizhiCommands } from "../../lib/tauri";

export type AssessmentFile = { id: number; modifiedAtUtcMs: number };
export const assessmentKey = (file: AssessmentFile) =>
  file.id + ":" + file.modifiedAtUtcMs;

export function useLazyFileValues(
  commands: QizhiCommands,
  enabled: boolean,
  cycle: number,
  files: AssessmentFile[],
  notice: (error: string) => void,
) {
  const [results, setResults] = useState(new Map<string, FileValueResult>());
  const attempted = useRef(new Set<string>());
  const pending = useRef(false);
  const paused = useRef(false);
  const generation = useRef(0);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    generation.current++;
    paused.current = false;
    attempted.current.clear();
    setResults((prev) =>
      [...prev.values()].some((v) => v.status === "评估失败")
        ? new Map([...prev].filter(([, v]) => v.status !== "评估失败"))
        : prev,
    );
  }, [enabled, cycle]);
  useEffect(() => {
    if (!enabled) return;
    const current = generation.current;
    if (!commands.evaluateTodayFiles || pending.current || paused.current)
      return;
    const batch = files
      .filter(
        (f) =>
          !attempted.current.has(assessmentKey(f)) &&
          !results.has(assessmentKey(f)),
      )
      .slice(0, 8);
    if (!batch.length) return;
    // A later browser task lets the new directory page paint before content extraction starts.
    const timer = window.setTimeout(async () => {
      pending.current = true;
      batch.forEach((f) => attempted.current.add(assessmentKey(f)));
      try {
        const values = await commands.evaluateTodayFiles!(
          batch.map((f) => f.id),
        );
        if (!mounted.current || current !== generation.current) return;
        const byId = new Map(values.map((v) => [v.fileId, v]));
        setResults((prev) => {
          const next = new Map(prev);
          for (const f of batch) {
            const v = byId.get(f.id);
            if (v) next.set(assessmentKey(f), v);
          }
          return next;
        });
        const failure = values.find((v) => v.status === "评估失败");
        if (failure) {
          paused.current = true;
          notice(failure.message ?? "JEV 服务暂不可用，已暂停本次自动评估。");
        }
      } catch (error) {
        if (mounted.current && current === generation.current) {
          paused.current = true;
          notice(
            typeof error === "string"
              ? error
              : "JEV 服务暂不可用，已暂停本次自动评估。",
          );
        }
      } finally {
        pending.current = false;
        if (mounted.current && current !== generation.current)
          setResults((prev) => new Map(prev));
      }
    }, 100);
    return () => window.clearTimeout(timer);
  }, [commands, enabled, cycle, files, results, notice]);
  return results;
}
