// Running long operations (hash, copy, find, git) as the UI sees them, without
// Tauri, so it's testable. ops.ts wires it to the backend's `op-progress`
// events and `cancel_op`; OpsTray renders it.
//
// One UI op can own several backend op ids: the inspector's three checksums
// run as three backend ops under one row and one Cancel.

import { errKind, errText } from "./errors";

/** The error a cancelled backend op rejects with (ops.rs `CANCELLED`), by
 *  commands that still return text. */
const OP_CANCELLED = "cancelled";

export function isCancelled(err: unknown): boolean {
  return errKind(err) === "cancelled" || errText(err) === OP_CANCELLED;
}

/** Payload of the backend's `op-progress` event. */
export interface OpProgress {
  op_id: string;
  done: number;
  /** Null when the size isn't known up front (a search counts files). */
  total: number | null;
  /** What the op is doing now, from an op that says (git's progress line). */
  detail?: string | null;
  /** A count to show next to the progress (a copy's skipped entries). */
  note?: OpNote | null;
}

/** A count the backend sends with an op's progress (ops.rs `Note`). The
 *  page words it (`noteText` in OpsTray.tsx): "skipped 3", "1,204 files". */
export interface OpNote {
  kind: "skipped" | "files";
  count: number;
}

/** Payload of the backend's `op-ask` event: a question the op `op_id` is
 *  waiting on (ops.rs `Op::ask`). */
export interface OpAsk {
  op_id: string;
  ask_id: number;
  question: unknown;
}

/** Answers an op's question; what it resolves with goes back to the op.
 *  "" is no answer: the op then fails as one that couldn't ask. */
export type AskHandler = (question: unknown) => Promise<string>;

/** What `done` and `total` count. "status": the op's `detail` says what
 *  it's doing (git), and done/total belong to that step. */
export type OpUnit = "bytes" | "items" | "status";

export interface RunningOp {
  key: number;
  label: string;
  unit: OpUnit;
  startedAt: number;
  /** Summed over the op's backend ids. */
  done: number;
  /** Null until every backend id has reported a total. */
  total: number | null;
  /** The latest detail any of its backend ids sent. */
  detail: string | null;
  /** The latest note any of its backend ids sent. */
  note: OpNote | null;
  /** It has asked a question and is waiting for the answer (the dialog may
   *  be waiting its turn behind another). */
  asking: boolean;
  cancelled: boolean;
}

interface Entry {
  label: string;
  unit: OpUnit;
  startedAt: number;
  ids: Map<string, { done: number; total: number | null }>;
  detail: string | null;
  note: OpNote | null;
  /** Questions out and not yet answered. */
  asking: number;
  cancelled: boolean;
  onAsk?: AskHandler;
}

let idCounter = 0;
// Every window shares the backend's op registry (one process), and two
// windows can load in the same millisecond: the random part keeps them apart.
const idPrefix = `op-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/** A fresh backend op id, for a caller that doesn't need a tray row (the
 *  find panel cancels its own stale searches). */
export function newOpId(): string {
  idCounter += 1;
  return `${idPrefix}-${idCounter}`;
}

export class OpStore {
  private ops = new Map<number, Entry>();
  private owner = new Map<string, number>();
  private listeners = new Set<() => void>();
  private nextKey = 1;
  private snap: RunningOp[] = [];

  constructor(
    private cancelBackend: (opId: string) => void,
    private now: () => number = () => Date.now(),
  ) {}

  /** `onAsk` answers the questions the op's backend ids ask. */
  begin(label: string, unit: OpUnit = "bytes", onAsk?: AskHandler): number {
    const key = this.nextKey++;
    this.ops.set(key, { label, unit, startedAt: this.now(), ids: new Map(), detail: null, note: null, asking: 0, cancelled: false, onAsk });
    this.changed();
    return key;
  }

  /** The answer to a backend op's question, from the handler its op began
   *  with. "" when the op isn't one of this window's any more, has no
   *  handler, or its handler fails: the backend then stops asking. */
  async ask(a: OpAsk): Promise<string> {
    const key = this.owner.get(a.op_id);
    const e = key === undefined ? undefined : this.ops.get(key);
    const handler = e?.onAsk;
    if (!e || !handler) return "";
    e.asking++;
    this.changed();
    try {
      return await handler(a.question);
    } catch {
      return "";
    } finally {
      e.asking--;
      this.changed();
    }
  }

  /** A new backend op id under `key`. Already cancelled if the op is, so a
   *  loop that starts its next item after a Cancel stops at once. */
  track(key: number): string {
    const id = newOpId();
    const e = this.ops.get(key);
    if (e) {
      e.ids.set(id, { done: 0, total: null });
      this.owner.set(id, key);
      if (e.cancelled) this.cancelBackend(id);
    }
    return id;
  }

  progress(p: OpProgress): void {
    const key = this.owner.get(p.op_id);
    const e = key === undefined ? undefined : this.ops.get(key);
    const cur = e?.ids.get(p.op_id);
    if (!e || !cur) return;
    // Parallel search threads can report slightly out of order.
    // A new step (a detail with it) may count from zero again.
    const done = p.detail ? p.done : Math.max(cur.done, p.done);
    e.ids.set(p.op_id, { done, total: p.total });
    if (p.detail) e.detail = p.detail;
    if (p.note) e.note = p.note;
    this.changed();
  }

  cancel(key: number): void {
    const e = this.ops.get(key);
    if (!e || e.cancelled) return;
    e.cancelled = true;
    for (const id of e.ids.keys()) this.cancelBackend(id);
    this.changed();
  }

  end(key: number): void {
    const e = this.ops.get(key);
    if (!e) return;
    for (const id of e.ids.keys()) this.owner.delete(id);
    this.ops.delete(key);
    this.changed();
  }

  /** Stable between changes, as useSyncExternalStore needs. */
  snapshot = (): RunningOp[] => this.snap;

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  };

  private changed(): void {
    this.snap = Array.from(this.ops, ([key, e]) => {
      const parts = Array.from(e.ids.values());
      const known = parts.length > 0 && parts.every(p => p.total !== null);
      return {
        key,
        label: e.label,
        unit: e.unit,
        startedAt: e.startedAt,
        done: parts.reduce((n, p) => n + p.done, 0),
        total: known ? parts.reduce((n, p) => n + (p.total ?? 0), 0) : null,
        detail: e.detail,
        note: e.note,
        asking: e.asking > 0,
        cancelled: e.cancelled,
      };
    });
    for (const fn of this.listeners) fn();
  }
}
