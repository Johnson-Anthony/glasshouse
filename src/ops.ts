// Long operations with progress and a Cancel: the opStore wired to the
// backend. See src-tauri/src/ops.rs and docs/decisions/*-op-progress-*.md.
import { listenHere } from "./events";
import { answerOp, cancelOp, TAURI_AVAILABLE } from "./api";
import { OpStore, type AskHandler, type OpAsk, type OpProgress, type OpUnit } from "./opStore";

export { isCancelled, newOpId } from "./opStore";

export const opStore = new OpStore(id => { void cancelOp(id); });

let listening = false;
function listenOnce(): void {
  if (listening || !TAURI_AVAILABLE) return;
  listening = true;
  void listenHere<OpProgress>("op-progress", e => opStore.progress(e.payload));
  // A question from an op (a copy that met an entry it can't write). Every
  // one is answered, even with "" for an op this page doesn't know: the op
  // is waiting, and would wait for ever.
  void listenHere<OpAsk>("op-ask", e => {
    const { op_id, ask_id } = e.payload;
    void opStore.ask(e.payload).then(answer => answerOp(op_id, ask_id, answer));
  });
}

/** Run `work` as one op in the tray, labelled `label`. Each `track()` gives
 *  a backend op id to pass to a hash, copy or find call; Cancel cancels them
 *  all, and the calls then reject with "cancelled" (`isCancelled`). `unit`
 *  is what the calls count: bytes (hash, copy) or items (find). `onAsk`
 *  answers the questions those calls ask (a copy's "skip this link?").
 *  `onBegin` gets the op's key in the store, for a caller that shows its
 *  progress itself (Properties' folder size) or cancels it (`opStore.cancel`). */
export async function runOp<T>(
  label: string,
  work: (track: () => string) => Promise<T>,
  unit: OpUnit = "bytes",
  onAsk?: AskHandler,
  onBegin?: (key: number) => void,
): Promise<T> {
  listenOnce();
  const key = opStore.begin(label, unit, onAsk);
  onBegin?.(key);
  try {
    return await work(() => opStore.track(key));
  } finally {
    opStore.end(key);
  }
}
