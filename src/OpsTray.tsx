// Running hashes, copies, searches and git commands, bottom left, each with a Cancel. An op
// shows up only once it has run for SHOW_AFTER_MS, so quick ones don't flash.
import { useEffect, useState, useSyncExternalStore } from "react";
import { opStore } from "./ops";
import type { OpNote, RunningOp } from "./opStore";
import { count, formatCount, formatSize } from "./locale";

const SHOW_AFTER_MS = 400;

/** "41% · 1.2 GB of 2.9 GB", or a count when the size isn't known, or what
 *  the op says it's doing (git's latest line). An op's note goes after it
 *  (a copy's "skipped 3"). An op that has asked something says it's
 *  waiting, since its question may be in line behind another dialog. */
export function progressText(
  op: Pick<RunningOp, "done" | "total" | "unit" | "detail"> & { note?: OpNote | null; asking?: boolean },
): string {
  const text = op.asking ? "waiting for your answer" : progressOnly(op);
  return op.note ? `${text} · ${noteText(op.note)}` : text;
}

/** An op's note in words, its number in the locale's digits: "skipped
 *  1,204", "3 files". Properties shows a folder's count the same way. */
export function noteText(note: OpNote): string {
  return note.kind === "skipped" ? `skipped ${formatCount(note.count)}` : count(note.count, "file");
}

function progressOnly(op: Pick<RunningOp, "done" | "total" | "unit" | "detail">): string {
  if (op.detail) return op.detail;
  if (op.unit === "status") return "starting…";
  if (op.total === null) {
    return op.unit === "items" ? `${formatCount(op.done)} looked at` : formatSize(op.done);
  }
  const pct = op.total > 0 ? Math.min(100, Math.floor((op.done / op.total) * 100)) : 100;
  return op.unit === "bytes"
    ? `${pct}% · ${formatSize(op.done)} of ${formatSize(op.total)}`
    : `${pct}%`;
}

export function OpsTray() {
  const ops = useSyncExternalStore(opStore.subscribe, opStore.snapshot);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (ops.length === 0) return;
    const id = window.setInterval(() => setNow(Date.now()), 200);
    return () => window.clearInterval(id);
  }, [ops.length]);

  const shown = ops.filter(op => now - op.startedAt >= SHOW_AFTER_MS);
  if (shown.length === 0) return null;
  return (
    <div className="ops-tray" role="status" aria-live="polite">
      {shown.map(op => {
        const pct = op.total ? Math.min(100, (op.done / op.total) * 100) : null;
        return (
          <div key={op.key} className="ops-row">
            <div className="ops-head">
              <span className="ops-label" title={op.label}>{op.label}</span>
              <button
                className="ops-cancel"
                disabled={op.cancelled}
                onClick={() => opStore.cancel(op.key)}
              >
                {op.cancelled ? "cancelling…" : "cancel"}
              </button>
            </div>
            <div className="ops-bar" data-indeterminate={pct === null || undefined}>
              <div style={pct === null ? undefined : { width: `${pct}%` }} />
            </div>
            <div className="ops-detail" title={op.detail ?? undefined}>{progressText(op)}</div>
          </div>
        );
      })}
    </div>
  );
}
