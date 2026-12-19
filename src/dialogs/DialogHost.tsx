import React, { useState, useEffect, useLayoutEffect, useRef } from "react";
import { errText } from "../errors";
import { goHome } from "../regions";
import { defused } from "../bidi";
import { useModal } from "./modal";
import { onDialogPanels, openDialogPanels, useDialogPanel } from "./dialogPanel";

// ============= DialogHost (themed prompt / alert / confirm + toast) =============
// Replaces window.prompt / window.alert / window.confirm at key callsites.
// DialogHost is mounted once in App.tsx; callers use the singleton imperative
// API exposed via `dialogs`.
//
// One dialog shows at a time. One asked for while another shows waits its
// turn, oldest first: a copy's question that arrives while a name is being
// typed into a prompt must not replace the prompt (it used to, and the
// prompt's caller then waited for ever).

export type DialogVariant = "info" | "success" | "warning" | "error";

interface PromptOptions {
  title?: string;
  message?: string;
  placeholder?: string;
  initialValue?: string;
  okLabel?: string;
  cancelLabel?: string;
  validate?: (value: string) => string | null;
  /** Runs on OK once `validate` passes, with the prompt still open: the
   *  write itself, so a refusal shows inline instead of after the prompt
   *  closes. Resolve null to close (showPrompt resolves with the value), or
   *  an error string to stay open with it; a rejection's message shows the
   *  same way. The prompt can't be cancelled while it runs. */
  submit?: (value: string) => Promise<string | null>;
}

interface AlertOptions {
  title?: string;
  message: string;
  variant?: DialogVariant;
  okLabel?: string;
  /** The raw error behind the message, under a "Show details" toggle. */
  detail?: string;
}

interface ConfirmOptions {
  title?: string;
  message: string;
  danger?: boolean;
  okLabel?: string;
  cancelLabel?: string;
}

interface ChoiceOptions {
  title?: string;
  message: string;
  /** Buttons after "cancel", left to right. Enter picks the primary one;
   *  cancel, Esc and × resolve null. */
  choices: Array<{ id: string; label: string; primary?: boolean }>;
  cancelLabel?: string;
  /** The user didn't just ask for this: it comes from something that was
   *  already running (a copy that met a link it can't write). It waits
   *  until no other dialog of any kind is open, and for its first moments
   *  (`UNASKED_GUARD_MS`) it takes no answer, so a key or click meant for
   *  what was on screen a moment ago doesn't pick one. */
  unasked?: boolean;
}

/** How long an `unasked` choice ignores answers after it appears. */
export const UNASKED_GUARD_MS = 500;

interface PickOptions {
  title?: string;
  message?: string;
  /** One row each. ↑/↓ (and Page, Home, End) move, Enter or a click picks;
   *  it resolves with the row's index, or null for cancel, Esc and ×. */
  items: string[];
  okLabel?: string;
  cancelLabel?: string;
}

interface ToastOptions {
  message: string;
  variant?: DialogVariant;
  timeout?: number;
  /** Stays until its "dismiss" button is pressed, whatever `timeout` says:
   *  for a message that's the only way to something (what a copy skipped). */
  sticky?: boolean;
  /** A button on the toast, which closes it. On a sticky toast it doesn't:
   *  it can be used for as long as the toast is there. */
  action?: { label: string; run: () => void };
}

interface DialogApi {
  showPrompt: (opts: PromptOptions) => Promise<string | null>;
  showAlert: (opts: AlertOptions) => Promise<void>;
  showConfirm: (opts: ConfirmOptions) => Promise<boolean>;
  showChoice: (opts: ChoiceOptions) => Promise<string | null>;
  showPick: (opts: PickOptions) => Promise<number | null>;
  showToast: (opts: ToastOptions) => void;
}

// Singleton ref. DialogHost registers itself on mount; the `dialogs` helper
// returns a no-op / default if called before mount.
let dialogApiRef: DialogApi | null = null;

export const dialogs: DialogApi = {
  showPrompt: (opts) => {
    if (!dialogApiRef) return Promise.resolve<string | null>(null);
    return dialogApiRef.showPrompt(opts);
  },
  showAlert: (opts) => {
    if (!dialogApiRef) return Promise.resolve();
    return dialogApiRef.showAlert(opts);
  },

  showConfirm: (opts) => {
    if (!dialogApiRef) return Promise.resolve(false);
    return dialogApiRef.showConfirm(opts);
  },
  showChoice: (opts) => {
    if (!dialogApiRef) return Promise.resolve<string | null>(null);
    return dialogApiRef.showChoice(opts);
  },
  showPick: (opts) => {
    if (!dialogApiRef) return Promise.resolve<number | null>(null);
    return dialogApiRef.showPick(opts);
  },
  showToast: (opts) => {
    if (!dialogApiRef) return;
    dialogApiRef.showToast(opts);
  },
};

type OpenDialog =
  | { kind: "prompt"; opts: PromptOptions; resolve: (v: string | null) => void }
  | { kind: "alert"; opts: AlertOptions; resolve: () => void }
  | { kind: "confirm"; opts: ConfirmOptions; resolve: (v: boolean) => void }
  | { kind: "choice"; opts: ChoiceOptions; resolve: (v: string | null) => void }
  | { kind: "pick"; opts: PickOptions; resolve: (v: number | null) => void };
type DialogState = OpenDialog | null;

export interface ToastState {
  id: number;
  message: string;
  variant: DialogVariant;
  sticky: boolean;
  action?: ToastOptions["action"];
}

/** An error's raw text, folded away under "Show details": for a bug report,
 *  not for reading. Selectable, so it can be copied. */
export function ErrorDetails({ detail }: { detail: string }) {
  return (
    <details className="error-details">
      <summary>Show details</summary>
      <pre>{detail}</pre>
    </details>
  );
}

/** The pick list's row after `key` from row `at` of `count`, or null for a
 *  key that doesn't move it. */
export function pickMove(key: string, at: number, count: number): number | null {
  const page = 10;
  const to = key === "ArrowDown" ? at + 1
    : key === "ArrowUp" ? at - 1
    : key === "PageDown" ? at + page
    : key === "PageUp" ? at - page
    : key === "Home" ? 0
    : key === "End" ? count - 1
    : null;
  return to === null ? null : Math.max(0, Math.min(count - 1, to));
}

/** Enter on a button inside the dialog activates that button (Tab to
 *  "cancel", Enter cancels); anywhere else it's the dialog's primary action. */
export function enterActivatesFocused(el: Element | null, panel: Element | null): boolean {
  return !!el && !!panel && el.tagName === "BUTTON" && panel.contains(el);
}

/** A dialog's options with any text-direction control in its title and
 *  message written out (bidi.ts): whatever name a caller put in a sentence,
 *  it can't reorder what the dialog asks. */
function defusedText<T extends { title?: string; message?: string }>(opts: T): T {
  const out = { ...opts };
  if (out.title !== undefined) out.title = defused(out.title);
  if (out.message !== undefined) out.message = defused(out.message);
  return out;
}

/** The title a dialog shows, which is its name to a screen reader. */
function dialogName(state: DialogState): string {
  if (!state) return "";
  if (state.opts.title) return state.opts.title;
  switch (state.kind) {
    case "prompt": return "input";
    case "alert": return state.opts.variant === "error" ? "error" : state.opts.variant === "warning" ? "warning" : "info";
    case "confirm": return "confirm";
    case "choice": return "choose";
    case "pick": return "pick";
  }
}

function variantColor(v: DialogVariant | undefined): string {
  switch (v) {
    case "success": return "var(--green, #9ece6a)";
    case "warning": return "var(--yellow, #e0af68)";
    case "error": return "var(--red, #f7768e)";
    default: return "var(--accent)";
  }
}

/** A button on a toast, outlined in `edge`. The stack lets clicks through
 *  everywhere else, toasts included: only their buttons take them. */
const toastBtn = (edge: string): React.CSSProperties => ({
  marginLeft: 10, background: "transparent", border: `1px solid ${edge}`,
  color: "var(--fg-0)", padding: "1px 8px", borderRadius: 2, cursor: "pointer", font: "inherit",
  pointerEvents: "auto",
});

/** How many toasts show at once. A new one past it pushes out the oldest
 *  that isn't sticky (each was read out as it came); sticky ones stay. */
export const TOAST_CAP = 4;

/** The toast stack's layer: above the app's menus and panels, and under
 *  every dialog while one is open (the lowest dialog backdrop is 100), so a
 *  burst of toasts never covers a dialog's buttons. */
export const TOAST_Z = 350;
export const TOAST_Z_UNDER_DIALOG = 90;

const plainToast = (t: ToastState) => !t.sticky && !t.action;

/** The toasts after `t` is added to `prev`. A repeat of a plain message
 *  (no button, not sticky) takes the earlier one's place; then, past
 *  `TOAST_CAP`, the oldest that isn't sticky goes. `keep` (the toast with
 *  the focus in it) goes by neither. */
export function addToast(prev: ToastState[], t: ToastState, keep: number | null = null): ToastState[] {
  const repeat = (x: ToastState) => plainToast(t) && plainToast(x) && x.message === t.message && x.variant === t.variant;
  const next = [...prev.filter((x) => x.id === keep || !repeat(x)), t];
  let over = next.length - TOAST_CAP;
  return over <= 0 ? next : next.filter((x) => {
    if (over <= 0 || x.sticky || x.id === keep || x === t) return true;
    over--;
    return false;
  });
}

export function DialogHost() {
  const [state, setState] = useState<DialogState>(null);
  // Counts the dialogs shown, as each one's key: the next in line is a new
  // panel, which takes the focus and is announced as it opens, even when
  // it's the same kind as the one before.
  const [seq, setSeq] = useState(0);
  // The dialog showing (as `state`, but current between renders), the ones
  // waiting, and when the one showing appeared.
  const showing = useRef<DialogState>(null);
  const waiting = useRef<OpenDialog[]>([]);
  const shownAt = useRef(0);
  const [promptValue, setPromptValue] = useState("");
  const [promptError, setPromptError] = useState<string | null>(null);
  const [pickAt, setPickAt] = useState(0);
  const promptBusy = useRef(false);
  const [toasts, setToasts] = useState<ToastState[]>([]);
  const toastIdRef = useRef(0);
  // A toast that goes while the focus is in it hands the focus on: to the
  // next toast's first control, or back to the file list (regions.ts).
  const toastsRef = useRef<HTMLDivElement>(null);
  const refocusToasts = useRef(false);
  const removeToast = (id: number) => {
    const box = toastsRef.current?.querySelector(`[data-toast-id="${id}"]`);
    if (box?.contains(document.activeElement)) refocusToasts.current = true;
    setToasts((prev) => prev.filter((x) => x.id !== id));
  };
  const removeToastRef = useRef(removeToast);
  removeToastRef.current = removeToast;
  useLayoutEffect(() => {
    if (!refocusToasts.current) return;
    refocusToasts.current = false;
    const a = document.activeElement;
    if (a && a !== document.body) return;
    const last = toastsRef.current?.lastElementChild as HTMLElement | null;
    if (last) (last.querySelector<HTMLElement>("button") ?? last).focus();
    else goHome();
  }, [toasts]);
  // Whether any dialog is open (this host's or another's): the stack goes
  // under it while one is.
  const [underDialog, setUnderDialog] = useState(() => openDialogPanels() > 0);
  useEffect(() => {
    const look = () => setUnderDialog(openDialogPanels() > 0);
    look();
    return onDialogPanels(look);
  }, []);
  const inputRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const primaryRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const open = state !== null;
  useModal(open);
  // One panel shows at a time. Its name is its title; an alert, a confirm
  // or a choice is an alertdialog whose message is read as it opens. Focus
  // goes back to what had it (usually the file pane) on close.
  const dlg = useDialogPanel(dialogName(state), {
    ref: panelRef,
    alert: state?.kind === "alert" || state?.kind === "confirm" || state?.kind === "choice",
    describedBy: state?.opts.message ? "dialog-message" : undefined,
  });

  const show = (next: DialogState) => {
    showing.current = next;
    shownAt.current = Date.now();
    if (next?.kind === "prompt") {
      setPromptValue(next.opts.initialValue ?? "");
      setPromptError(null);
    }
    if (next?.kind === "pick") setPickAt(0);
    if (next) setSeq((n) => n + 1);
    setState(next);
  };
  /** The first dialog in line that can show now: an `unasked` one stays in
   *  line while any dialog but this host's own closing one is open. */
  const takeNext = (): DialogState => {
    const others = openDialogPanels() - (panelRef.current ? 1 : 0);
    const i = waiting.current.findIndex((d) => !(d.kind === "choice" && d.opts.unasked && others > 0));
    return i < 0 ? null : waiting.current.splice(i, 1)[0];
  };
  /** The dialog showing is answered: the next in line shows, or none. */
  const done = () => show(takeNext());
  const pump = () => {
    if (showing.current) return;
    const next = takeNext();
    if (next) show(next);
  };
  const ask = (d: OpenDialog) => {
    waiting.current.push(d);
    pump();
  };
  // Kept current for the effect below, which is set up once.
  const pumpRef = useRef(pump);
  pumpRef.current = pump;

  useEffect(() => {
    const api: DialogApi = {
      showPrompt: (opts) => new Promise<string | null>((resolve) => ask({ kind: "prompt", opts: defusedText(opts), resolve })),
      showAlert: (opts) => new Promise<void>((resolve) => ask({ kind: "alert", opts: defusedText(opts), resolve })),
      showConfirm: (opts) => new Promise<boolean>((resolve) => ask({ kind: "confirm", opts: defusedText(opts), resolve })),
      showChoice: (opts) => new Promise<string | null>((resolve) => ask({ kind: "choice", opts: defusedText(opts), resolve })),
      showPick: (opts) => new Promise<number | null>((resolve) => ask({ kind: "pick", opts: defusedText(opts), resolve })),
      showToast: (opts) => {
        const id = ++toastIdRef.current;
        const t: ToastState = {
          id,
          message: defused(opts.message),
          variant: opts.variant ?? "info",
          sticky: opts.sticky ?? false,
          action: opts.action,
        };
        // The one with the focus in it stays, as it does past its time.
        const at = document.activeElement?.closest?.("[data-toast-id]");
        const keep = at && toastsRef.current?.contains(at) ? Number(at.getAttribute("data-toast-id")) : null;
        setToasts((prev) => addToast(prev, t, keep));
        // A sticky one has no timer: only its "dismiss" button closes it.
        if (t.sticky) return;
        const ms = opts.timeout ?? 2600;
        // Not while the keyboard is in it: it waits until the focus leaves.
        const expire = () => {
          const box = toastsRef.current?.querySelector(`[data-toast-id="${id}"]`);
          if (box?.contains(document.activeElement)) window.setTimeout(expire, 1000);
          else removeToastRef.current(id);
        };
        window.setTimeout(expire, ms);
      },
    };
    dialogApiRef = api;
    // Another dialog closed: one that waited for that may show. Not from
    // inside React's commit, where the panels change.
    let timer: number | undefined;
    const off = onDialogPanels(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => pumpRef.current(), 0);
    });
    return () => {
      off();
      window.clearTimeout(timer);
      if (dialogApiRef === api) dialogApiRef = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (state?.kind === "prompt") {
      const id = window.setTimeout(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
      }, 0);
      return () => window.clearTimeout(id);
    }
    if (state) {
      // Off the file pane, so its keys don't act behind the dialog.
      const id = window.setTimeout(() => (state.kind === "pick" ? listRef.current : primaryRef.current)?.focus(), 0);
      return () => window.clearTimeout(id);
    }
  }, [state]);

  useEffect(() => {
    if (state?.kind !== "pick") return;
    listRef.current?.querySelector<HTMLElement>(`[data-pick="${pickAt}"]`)?.scrollIntoView?.({ block: "nearest" });
  }, [state, pickAt]);

  /** An `unasked` choice that has only just appeared: no answer counts yet. */
  const tooSoon = () =>
    state?.kind === "choice" && !!state.opts.unasked && Date.now() - shownAt.current < UNASKED_GUARD_MS;

  const close = () => {
    if (!state || promptBusy.current || tooSoon()) return;
    if (state.kind === "prompt") state.resolve(null);
    else if (state.kind === "alert") state.resolve();
    else if (state.kind === "choice" || state.kind === "pick") state.resolve(null);
    else state.resolve(false);
    done();
  };

  const submitPrompt = () => {
    if (state?.kind !== "prompt" || promptBusy.current) return;
    const v = promptValue;
    if (state.opts.validate) {
      const err = state.opts.validate(v);
      if (err) {
        setPromptError(err);
        return;
      }
    }
    const { submit } = state.opts;
    if (!submit) {
      state.resolve(v);
      done();
      return;
    }
    const current = state;
    promptBusy.current = true;
    submit(v)
      .catch((err: unknown) => errText(err) || "failed")
      .then((err) => {
        promptBusy.current = false;
        if (err) {
          setPromptError(err);
          return;
        }
        current.resolve(v);
        if (showing.current === current) done();
      });
  };

  const confirmOk = () => {
    if (state?.kind !== "confirm") return;
    state.resolve(true);
    done();
  };

  const alertOk = () => {
    if (state?.kind !== "alert") return;
    state.resolve();
    done();
  };

  const choose = (id: string | undefined) => {
    if (state?.kind !== "choice" || id === undefined || tooSoon()) return;
    state.resolve(id);
    done();
  };

  const pick = (i: number) => {
    if (state?.kind !== "pick" || i < 0 || i >= state.opts.items.length) return;
    state.resolve(i);
    done();
  };

  useEffect(() => {
    if (!state) return;
    const h = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); close(); return; }
      if (state.kind === "pick") {
        const to = pickMove(e.key, pickAt, state.opts.items.length);
        if (to !== null) { e.preventDefault(); setPickAt(to); return; }
      }
      if (e.key === "Enter") {
        if (e.shiftKey) return;
        if (enterActivatesFocused(document.activeElement, panelRef.current)) return;
        e.preventDefault();
        if (state.kind === "prompt") submitPrompt();
        else if (state.kind === "confirm") confirmOk();
        else if (state.kind === "choice") choose(state.opts.choices.find(c => c.primary)?.id);
        else if (state.kind === "pick") pick(pickAt);
        else alertOk();
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, promptValue, pickAt]);

  const overlay: React.CSSProperties = {
    position: "fixed", inset: 0, background: "rgba(0,0,0,0.55)",
    zIndex: 300, display: "flex", alignItems: "flex-start", justifyContent: "center",
    paddingTop: "15vh",
  };
  const panel: React.CSSProperties = {
    width: "56ch", maxWidth: "95vw",
    background: "var(--bg-2, #16161e)",
    border: "1px solid var(--accent)",
    borderRadius: 6,
    fontFamily: "var(--font-mono)",
    color: "var(--fg-1)",
    boxShadow: "0 20px 60px rgba(0,0,0,0.6)",
    overflow: "hidden",
  };
  const header: React.CSSProperties = {
    display: "flex", alignItems: "center", justifyContent: "space-between",
    padding: "8px 12px", borderBottom: "1px solid var(--border, var(--fg-3))",
    background: "var(--bg-1, #1a1b26)",
  };
  const body: React.CSSProperties = {
    padding: "14px 16px",
    fontSize: 13,
  };
  const footer: React.CSSProperties = {
    padding: "8px 12px", borderTop: "1px solid var(--border, var(--fg-3))",
    display: "flex", justifyContent: "flex-end", gap: 6,
    background: "var(--bg-1, #1a1b26)",
  };
  const btn = (primary = false, danger = false): React.CSSProperties => ({
    background: primary
      ? (danger ? "var(--red, #f7768e)" : "var(--accent)")
      : "transparent",
    border: `1px solid ${primary ? (danger ? "var(--red, #f7768e)" : "var(--accent)") : "var(--fg-3)"}`,
    color: primary ? "var(--bg-0, #0f0f14)" : "var(--fg-1)",
    padding: "4px 14px",
    cursor: "pointer",
    borderRadius: 3,
    fontFamily: "inherit",
    fontSize: 12,
  });
  const closeBtn: React.CSSProperties = {
    background: "transparent", border: "1px solid var(--fg-3)", color: "var(--fg-1)",
    padding: "2px 8px", cursor: "pointer", borderRadius: 2,
  };

  return (
    <>
      {state?.kind === "prompt" && (
        <div key={seq} onClick={close} style={overlay}>
          <div {...dlg} onClick={(e) => e.stopPropagation()} style={panel}>
            <div style={header}>
              <span style={{ color: "var(--accent)" }}>{state.opts.title ?? "input"}</span>
              <button type="button" onClick={close} style={closeBtn} aria-label="Close">×</button>
            </div>
            <div style={body}>
              {state.opts.message && (
                <div id="dialog-message" style={{ marginBottom: 8, color: "var(--fg-2, var(--fg-1))" }}>{state.opts.message}</div>
              )}
              <input
                ref={inputRef}
                aria-label={state.opts.message ? undefined : dialogName(state)}
                aria-labelledby={state.opts.message ? "dialog-message" : undefined}
                aria-invalid={promptError ? true : undefined}
                aria-describedby={promptError ? "dialog-error" : undefined}
                value={promptValue}
                onChange={(e) => { setPromptValue(e.target.value); if (promptError) setPromptError(null); }}
                placeholder={state.opts.placeholder}
                style={{
                  width: "100%",
                  background: "var(--bg-0, #0f0f14)", color: "var(--fg-0, var(--fg-1))",
                  border: `1px solid ${promptError ? "var(--red, #f7768e)" : "var(--fg-3)"}`,
                  borderRadius: 3, padding: "6px 9px",
                  fontFamily: "var(--font-mono)", fontSize: 13,
                  outline: "none", boxSizing: "border-box",
                }}
              />
              {promptError && (
                <div id="dialog-error" role="alert" style={{ marginTop: 6, color: "var(--red, #f7768e)", fontSize: 11 }}>{promptError}</div>
              )}
            </div>
            <div style={footer}>
              <button onClick={close} style={btn(false)}>{state.opts.cancelLabel ?? "cancel"}</button>
              <button onClick={submitPrompt} style={btn(true)}>{state.opts.okLabel ?? "ok"}</button>
            </div>
          </div>
        </div>
      )}

      {state?.kind === "alert" && (
        <div key={seq} onClick={alertOk} style={overlay}>
          <div {...dlg} onClick={(e) => e.stopPropagation()} style={{ ...panel, borderColor: variantColor(state.opts.variant) }}>
            <div style={header}>
              <span style={{ color: variantColor(state.opts.variant) }}>
                {state.opts.title ?? (state.opts.variant === "error" ? "error" : state.opts.variant === "warning" ? "warning" : "info")}
              </span>
              <button type="button" onClick={alertOk} style={closeBtn} aria-label="Close">×</button>
            </div>
            <div style={{ ...body, whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
              <span id="dialog-message">{state.opts.message}</span>
              {state.opts.detail && <ErrorDetails detail={state.opts.detail} />}
            </div>
            <div style={footer}>
              <button ref={primaryRef} onClick={alertOk} style={btn(true)}>{state.opts.okLabel ?? "ok"}</button>
            </div>
          </div>
        </div>
      )}

      {state?.kind === "confirm" && (
        <div key={seq} onClick={close} style={overlay}>
          <div {...dlg} onClick={(e) => e.stopPropagation()} style={{ ...panel, borderColor: state.opts.danger ? "var(--red, #f7768e)" : "var(--accent)" }}>
            <div style={header}>
              <span style={{ color: state.opts.danger ? "var(--red, #f7768e)" : "var(--accent)" }}>
                {state.opts.title ?? "confirm"}
              </span>
              <button type="button" onClick={close} style={closeBtn} aria-label="Close">×</button>
            </div>
            <div id="dialog-message" style={{ ...body, whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
              {state.opts.message}
            </div>
            <div style={footer}>
              <button onClick={close} style={btn(false)}>{state.opts.cancelLabel ?? "cancel"}</button>
              <button ref={primaryRef} onClick={confirmOk} style={btn(true, !!state.opts.danger)}>
                {state.opts.okLabel ?? (state.opts.danger ? "delete" : "ok")}
              </button>
            </div>
          </div>
        </div>
      )}

      {state?.kind === "choice" && (
        <div key={seq} onClick={close} style={overlay}>
          <div {...dlg} onClick={(e) => e.stopPropagation()} style={panel}>
            <div style={header}>
              <span style={{ color: "var(--accent)" }}>{state.opts.title ?? "choose"}</span>
              <button type="button" onClick={close} style={closeBtn} aria-label="Close">×</button>
            </div>
            <div id="dialog-message" style={{ ...body, whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
              {state.opts.message}
            </div>
            <div style={footer}>
              <button onClick={close} style={btn(false)}>{state.opts.cancelLabel ?? "cancel"}</button>
              {state.opts.choices.map(c => (
                <button key={c.id} ref={c.primary ? primaryRef : undefined} onClick={() => choose(c.id)} style={btn(!!c.primary)}>{c.label}</button>
              ))}
            </div>
          </div>
        </div>
      )}

      {state?.kind === "pick" && (
        <div key={seq} onClick={close} style={overlay}>
          <div {...dlg} onClick={(e) => e.stopPropagation()} style={{ ...panel, width: "80ch" }}>
            <div style={header}>
              <span style={{ color: "var(--accent)" }}>{state.opts.title ?? "pick"}</span>
              <button type="button" onClick={close} style={closeBtn} aria-label="Close">×</button>
            </div>
            {state.opts.message && (
              <div id="dialog-message" style={{ ...body, paddingBottom: 8, color: "var(--fg-2, var(--fg-1))", wordBreak: "break-word" }}>{state.opts.message}</div>
            )}
            <div
              ref={listRef}
              role="listbox"
              tabIndex={0}
              aria-label={dialogName(state)}
              aria-activedescendant={state.opts.items.length > 0 ? `dialog-pick-${pickAt}` : undefined}
              style={{ maxHeight: "50vh", overflow: "auto", padding: "0 0 8px", fontSize: 12, outline: "none" }}
            >
              {state.opts.items.map((item, i) => (
                <div
                  key={i}
                  id={`dialog-pick-${i}`}
                  data-pick={i}
                  role="option"
                  aria-selected={i === pickAt}
                  onMouseEnter={() => setPickAt(i)}
                  onClick={() => pick(i)}
                  style={{
                    padding: "2px 16px", cursor: "pointer", whiteSpace: "nowrap",
                    overflow: "hidden", textOverflow: "ellipsis",
                    background: i === pickAt ? "var(--bg-sel)" : "transparent",
                    color: i === pickAt ? "var(--fg-0)" : "var(--fg-1)",
                  }}
                >{item}</div>
              ))}
            </div>
            <div style={footer}>
              <button onClick={close} style={btn(false)}>{state.opts.cancelLabel ?? "cancel"}</button>
              <button ref={primaryRef} onClick={() => pick(pickAt)} style={btn(true)}>{state.opts.okLabel ?? "ok"}</button>
            </div>
          </div>
        </div>
      )}

      {/* Always in the page, also when empty: a screen reader only reads
          what's added to a live region that was already there. */}
      {(
        <div ref={toastsRef} className="toasts" role="status" aria-live="polite" aria-atomic="false" aria-label="Notifications" data-region="toasts" data-under-dialog={underDialog || undefined} style={{
          position: "fixed",
          right: 16, bottom: 44,
          zIndex: underDialog ? TOAST_Z_UNDER_DIALOG : TOAST_Z,
          display: "flex", flexDirection: "column", gap: 6,
          pointerEvents: "none",
        }}>
          {toasts.map(t => (
            <div key={t.id} data-toast-id={t.id} tabIndex={-1} style={{
              background: "var(--bg-2, #16161e)",
              border: `1px solid ${variantColor(t.variant)}`,
              borderRadius: 4,
              padding: "6px 12px",
              color: "var(--fg-1)",
              fontFamily: "var(--font-mono)",
              fontSize: 12,
              maxWidth: "60ch",
              boxShadow: "0 8px 24px rgba(0,0,0,0.4)",
            }}>
              <span aria-hidden="true" style={{ color: variantColor(t.variant), marginRight: 6 }}>●</span>
              {t.message}
              {t.action && (
                <button
                  type="button"
                  onClick={() => {
                    if (!t.sticky) removeToast(t.id);
                    t.action?.run();
                  }}
                  style={toastBtn(variantColor(t.variant))}
                >{t.action.label}</button>
              )}
              {t.sticky && (
                <button
                  type="button"
                  onClick={() => removeToast(t.id)}
                  style={toastBtn("var(--fg-3)")}
                >dismiss</button>
              )}
            </div>
          ))}
        </div>
      )}
    </>
  );
}
