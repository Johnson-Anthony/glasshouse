// Window-level keyboard shortcuts, as data. App's keydown listener asks
// findBinding() for the first binding an event matches, calls preventDefault
// and either dispatches its command label (`send`) or runs one of the few
// App-local actions that aren't commands (`run`). Stateful or DOM-bound keys
// stay in App: the second key of a Ctrl+G git chord, Tab/F6 pane and region moves,
// and Escape (which closes overlays without consuming the key).
//
// Matching: modifiers named in `combo` must be down, the others must be up
// unless listed in `any`. "Ctrl" means Ctrl or ⌘. Keys compare
// case-insensitively; `alsoKeys` are other e.key values for the same binding.
// Order matters: the first match wins. Nothing matches while a modal dialog
// is open: the dialog owns the keyboard.
//
// Other keyboard layouts (docs/decisions/2026-11-23-locale-and-names-keys.md):
// - What a key types comes first. Ctrl with the + key is Zoom In on a German
//   keyboard, though that key sits where the US one has ].
// - A key that types a dead key or a character outside ASCII (ü, or any
//   letter of a Cyrillic, Greek, Hebrew or Arabic layout) can't spell a
//   shortcut, so with Ctrl it counts as the US key in its place
//   (`shortcutKey`): Ctrl+С is Ctrl+C.
// - `code` is the binding's physical key, tried when what the key types
//   spells no binding at all: Ctrl+$ on a French keyboard is Ctrl+].
// - A character typed with AltGr is text, never a shortcut. Windows reports
//   AltGr as Ctrl+Alt, told from the real keys by getModifierState.

import { PLATFORM_STRIPPED } from "./data";

export type KeyAction =
  | "palette" | "findInFiles" | "terminal" | "cheatsheet"
  | "focusSearch" | "gitChord" | "quickLook";

type Mod = "Ctrl" | "Shift" | "Alt";

export interface KeyBinding {
  combo: string;
  alsoKeys?: string[];
  /** Also this physical key (KeyboardEvent.code), for a character some
   *  layouts only type with AltGr or as a dead key. Tried only with Ctrl
   *  down, and only when what the key types spells no binding. */
  code?: string;
  /** Modifiers whose state doesn't matter. */
  any?: Mod[];
  /** Also fires while a text field has focus. */
  inText?: boolean;
  /** Needs a selection in the active tab (`multi`: more than one item). */
  when?: "selection" | "multi";
  /** Skip the event if a focused widget already handled it. */
  unlessHandled?: boolean;
  /** Acts on the file pane's selection or folder, so it doesn't fire while
   *  the sidebar (which has its own row cursor) has focus. */
  pane?: boolean;
  /** Leave the key to the browser while text is selected on the page. */
  unlessText?: boolean;
  send?: string;
  run?: KeyAction;
  /** Listed in the Keybindings cheatsheet (menu items list their own keys). */
  cheat?: { label: string; group: string; keys?: string };
}

const BINDINGS: KeyBinding[] = [
  { combo: "Ctrl+Tab", any: ["Alt"], inText: true, send: "Next Tab", cheat: { label: "Next Tab", group: "Navigate" } },
  { combo: "Ctrl+Shift+Tab", any: ["Alt"], inText: true, send: "Prev Tab", cheat: { label: "Previous Tab", group: "Navigate" } },
  { combo: "Ctrl+P", any: ["Alt"], inText: true, run: "palette" },
  { combo: "Ctrl+Shift+F", any: ["Alt"], inText: true, run: "findInFiles" },
  { combo: "Ctrl+Shift+G", any: ["Alt"], inText: true, send: "Connect to Server…" },
  { combo: "Ctrl+Shift+V", any: ["Alt"], pane: true, send: "Paste Special…" },
  // Menu-advertised Ctrl+Shift bindings.
  { combo: "Ctrl+Shift+N", inText: true, send: "New Private Tab" },
  { combo: "Ctrl+Shift+P", inText: true, pane: true, send: "Batch Permissions…" },
  { combo: "Ctrl+Shift+E", pane: true, send: "Open in VS Code" },
  { combo: "Ctrl+Shift+R", pane: true, send: "Bulk Rename…" },
  { combo: "Ctrl+Shift+D", send: "Folder" },
  // The key left of 1: ^ on a German keyboard, ² on a French one, § on a
  // Nordic one, where ` is a dead key or needs AltGr.
  { combo: "Ctrl+`", code: "Backquote", any: ["Alt"], inText: true, run: "terminal", cheat: { label: "Toggle terminal", group: "View" } },
  // Shift+` is ~ on US layouts.
  { combo: "Ctrl+Shift+`", alsoKeys: ["~"], code: "Backquote", any: ["Alt"], inText: true, send: "New Terminal Tab" },
  { combo: "Ctrl+,", any: ["Shift", "Alt"], inText: true, send: "Preferences…" },
  // Panel/layout toggles work even while a text input has focus: they don't
  // insert text (VS Code treats Ctrl+B the same way).
  { combo: "Ctrl+B", inText: true, send: "Sidebar" },
  { combo: "Ctrl+J", inText: true, send: "Inspector" },
  { combo: "Ctrl+L", inText: true, send: "Go to Path…" },
  // The two keys right of P: [ and ] need AltGr on most European layouts.
  { combo: "Ctrl+[", code: "BracketLeft", inText: true, send: "Previous Location" },
  { combo: "Ctrl+]", code: "BracketRight", inText: true, send: "Next Location" },
  // The digit keys by place too: a French keyboard types & é " there
  // without Shift.
  { combo: "Ctrl+1", code: "Digit1", inText: true, send: "Details (rows)" },
  { combo: "Ctrl+2", code: "Digit2", inText: true, send: "Compact List" },
  { combo: "Ctrl+3", code: "Digit3", inText: true, send: "Icons" },
  { combo: "Ctrl+4", code: "Digit4", inText: true, send: "Tiles" },
  { combo: "Ctrl+5", code: "Digit5", inText: true, send: "Grid" },
  // Ctrl+6 was Tree Flat, a mode that was only denser rows; Miller keeps 7.
  { combo: "Ctrl+7", code: "Digit7", inText: true, send: "Miller Columns (ranger)" },
  // Split view: VS Code's Split Editor key, and Windows apps' "next pane".
  // German, Nordic and other layouts type \ with AltGr, so Ctrl+\ can't be
  // pressed there: Ctrl with the key in the US backslash's place (# or ')
  // splits too.
  { combo: "Ctrl+\\", code: "Backslash", inText: true, send: "Split Side by Side" },
  { combo: "Ctrl+F6", any: ["Shift"], inText: true, send: "Focus Other Pane" },
  // Full screen from anywhere, a text field and the terminal included (the
  // terminal leaves F11 to the app: Terminal.tsx).
  { combo: "F11", any: ["Ctrl", "Shift", "Alt"], inText: true, send: "Full Screen" },
  { combo: "/", any: ["Shift"], run: "focusSearch", cheat: { label: "Focus search", group: "Navigate" } },

  // Everything below is file and selection work, so none of it fires while
  // typing in a field.
  { combo: "Ctrl+G", run: "gitChord" },
  // Not while typing: the terminal drawer has focus as a text field, and
  // Ctrl+Q there is the shell's (XON, emacs quoted-insert).
  { combo: "Ctrl+Q", send: "Quit" },
  { combo: "Space", when: "selection", unlessHandled: true, pane: true, run: "quickLook" },
  { combo: "Ctrl+Z", send: "Undo" },
  { combo: "Ctrl+Y", send: "Redo" },
  { combo: "Ctrl+Shift+Z", send: "Redo" },
  // Copy/Cut only with a selection and no selected text, so the browser
  // keeps plain text copy (the Inspector preview, Properties, Blame).
  { combo: "Ctrl+C", when: "selection", unlessText: true, pane: true, send: "Copy" },
  { combo: "Ctrl+X", when: "selection", unlessText: true, pane: true, send: "Cut" },
  { combo: "Ctrl+V", pane: true, send: "Paste" },
  { combo: "Ctrl+Shift+C", when: "selection", pane: true, send: "Copy Path" },
  { combo: "Ctrl+Shift+H", send: "Find & Replace in Files" },
  // Shift+8 on many layouts, or the keypad *.
  { combo: "*", any: ["Shift"], pane: true, send: "Select by Pattern…" },
  { combo: "Ctrl+H", send: "Toggle Hidden Files" },
  { combo: "Ctrl+W", send: "Close Tab" },
  { combo: "Ctrl+T", send: "New Tab" },
  { combo: "Ctrl+=", alsoKeys: ["+"], send: "Zoom In" },
  { combo: "Ctrl+-", alsoKeys: ["_"], send: "Zoom Out" },
  { combo: "Ctrl+0", code: "Digit0", send: "Reset Zoom" },
  { combo: "Ctrl+O", send: "Open…" },
  { combo: "Ctrl+N", send: "New Window" },
  { combo: "Ctrl+I", pane: true, send: "Invert Selection" },
  { combo: "Ctrl+U", pane: true, send: "Duplicate" },
  { combo: "Ctrl+D", send: "Bookmark This Folder" },
  { combo: "Ctrl+Home", send: "Home" },
  { combo: "Alt+ArrowLeft", send: "Back" },
  { combo: "Alt+ArrowRight", send: "Forward" },
  { combo: "Alt+ArrowUp", send: "Open Parent" },
  { combo: "Alt+Enter", pane: true, send: "Properties" },
  { combo: "F5", any: ["Ctrl", "Shift", "Alt"], send: "Refresh" },
  { combo: "F3", any: ["Ctrl", "Shift", "Alt"], send: "Tree + Pane + Inspector" },
  { combo: "F7", any: ["Ctrl", "Shift", "Alt"], send: "Single Pane" },
  { combo: "F2", any: ["Ctrl", "Shift", "Alt"], when: "multi", pane: true, send: "Bulk Rename…" },
  { combo: "F2", any: ["Ctrl", "Shift", "Alt"], pane: true, send: "Rename" },
  { combo: "F1", any: ["Ctrl", "Shift", "Alt"], run: "cheatsheet" },
  { combo: "Ctrl+?", any: ["Shift", "Alt"], run: "cheatsheet" },
  // F6 moves between regions (in App), so Move to… has no key.
  { combo: "Shift+Delete", any: ["Ctrl", "Alt"], pane: true, send: "Delete Permanently", cheat: { label: "Delete permanently", group: "Edit", keys: "Shift+Del" } },
  { combo: "Delete", any: ["Ctrl", "Alt"], pane: true, send: "Move to Trash" },
  { combo: "Backspace", any: ["Shift"], send: "Up", cheat: { label: "Open parent", group: "Navigate" } },
  // unlessHandled: the file pane and the dialogs handle Enter themselves.
  { combo: "Enter", when: "selection", unlessHandled: true, pane: true, send: "Open", cheat: { label: "Open selected", group: "File" } },
];

/** The bindings this platform has: a key whose command the menus don't
 *  have here (data.ts strips Batch Permissions on Windows, for one) is
 *  left unbound, not bound to something no menu shows. */
export const KEYMAP: KeyBinding[] = BINDINGS.filter(b => !(b.send && PLATFORM_STRIPPED.has(b.send)));

/** Keys App handles in code rather than through KEYMAP, for the cheatsheet. */
const CODE_CHEATS: CheatEntry[] = [
  { label: "Close modal / palette", keys: "Esc", group: "View" },
  // Drag and drop (FilePane, dragDrop.ts): the keys held at the drop.
  { label: "Move to a folder, tab or breadcrumb", keys: "Drag", group: "Edit" },
  { label: "Copy to a folder, tab or breadcrumb", keys: "Ctrl+Drag", group: "Edit" },
  { label: "Copy into another app", keys: "Drag out of the window", group: "Edit" },
  // Tabs (tabDrag.ts, tabMoves.ts).
  { label: "Reorder a tab, or move it to the other pane", keys: "Drag the tab", group: "Navigate" },
  { label: "Split with a tab", keys: "Drag the tab to the file area's edge", group: "View" },
  // Menus (menus.tsx) and the file list's own keys (FilePane).
  { label: "Open the menu bar", keys: "Alt or F10", group: "Menus" },
  { label: "Open a menu by its underlined letter", keys: "Alt+letter", group: "Menus" },
  { label: "Context menu of the selection", keys: "Menu or Shift+F10", group: "Menus" },
  { label: "Move in a menu; into and out of submenus", keys: "↑ ↓ → ←", group: "Menus" },
  { label: "Run the highlighted menu item", keys: "Enter", group: "Menus" },
  { label: "Close a menu", keys: "Esc", group: "Menus" },
  { label: "Jump to a file by name", keys: "Type its first letters", group: "Navigate" },
  { label: "Clear the selection", keys: "Esc", group: "Edit" },
  // Regions (regions.ts, App.tsx).
  { label: "Next or previous part of the window (tab bar, toolbar, sidebar, files, Inspector, terminal, status bar, notifications)", keys: "F6 or Shift+F6", group: "Navigate" },
  { label: "Leave the terminal for the previous part (F6 there is the program's)", keys: "Shift+F6", group: "Navigate" },
  { label: "Sidebar, file panes and terminal in turn", keys: "Tab or Shift+Tab", group: "Navigate" },
  { label: "Next control in the toolbar, a tab bar, the Inspector, the status bar or a notification", keys: "Tab", group: "Navigate" },
  { label: "Back to the file list from the toolbar, a tab bar, the Inspector or the status bar", keys: "Esc", group: "Navigate" },
  { label: "Sidebar: walk the groups and rows; open or close one", keys: "↑ ↓ → ←", group: "Navigate" },
  { label: "Sidebar: a row's or a group's menu", keys: "Menu or Shift+F10", group: "Menus" },
  { label: "Sidebar: move a group", keys: "Alt+↑ Alt+↓", group: "View" },
  // Miller columns (FilePane's `millerKeys`).
  { label: "Miller columns: parent folder, open, down, up", keys: "h l j k or ← → ↓ ↑", group: "Navigate" },
];

export interface CheatEntry { label: string; keys: string; group: string }

/** The cheatsheet's entries for keys no menu item advertises. */
export const CHEATSHEET: CheatEntry[] = [
  ...KEYMAP.filter(b => b.cheat).map(b => ({ label: b.cheat!.label, keys: b.cheat!.keys ?? b.combo, group: b.cheat!.group })),
  ...CODE_CHEATS,
];

/** How long Ctrl+G waits for its second key. */
export const GIT_CHORD_MS = 1500;

/** The Ctrl+G git chord: when its first key was pressed, 0 when none is
 *  pending. App's listener starts and takes it; the file pane, whose key
 *  handler runs first, leaves the second key to it. */
export const gitChord = { at: 0 };

export function chordPending(now = Date.now()): boolean {
  return gitChord.at > 0 && now - gitChord.at < GIT_CHORD_MS;
}

export interface ParsedCombo { ctrl: boolean; shift: boolean; alt: boolean; key: string }

/** "Ctrl+Shift+R" → modifiers plus the lowercased key ("Space" → " "). */
export function parseCombo(combo: string): ParsedCombo {
  const parts = combo.split("+");
  // A trailing "+" key ("Ctrl++") splits into an empty last part.
  let key = parts.pop()!;
  if (key === "" && parts[parts.length - 1] === "") { parts.pop(); key = "+"; }
  const mods = new Set(parts);
  return {
    ctrl: mods.has("Ctrl"),
    shift: mods.has("Shift"),
    alt: mods.has("Alt"),
    key: key === "Space" ? " " : key.toLowerCase(),
  };
}

export type KeyEventLike = Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "shiftKey" | "altKey" | "defaultPrevented"> & {
  code?: string;
  getModifierState?: (key: "AltGraph") => boolean;
};

const PARSED = new Map<KeyBinding, ParsedCombo>();
const parsed = (b: KeyBinding): ParsedCombo => {
  let p = PARSED.get(b);
  if (!p) { p = parseCombo(b.combo); PARSED.set(b, p); }
  return p;
};

interface Held {
  ctrl: boolean;
  shift: boolean;
  alt: boolean;
  /** AltGr is down: the key is typing one of its third-level characters. */
  altGr: boolean;
}

/** The modifiers as a shortcut reads them. Windows reports AltGr as Ctrl+Alt
 *  with the AltGraph state on, and what it types is text, so neither counts
 *  then. Linux reports AltGr as neither, so a Ctrl held along with it is a
 *  real Ctrl. The left-hand Ctrl and Alt have no AltGraph state: they stay
 *  Ctrl+Alt. */
function held(e: KeyEventLike): Held {
  const altGr = !!e.getModifierState?.("AltGraph");
  const typing = altGr && e.ctrlKey && e.altKey;
  return { ctrl: !typing && (e.ctrlKey || e.metaKey), shift: e.shiftKey, alt: !typing && e.altKey, altGr };
}

const US_PUNCTUATION: Record<string, string> = {
  Backquote: "`", Minus: "-", Equal: "=", BracketLeft: "[", BracketRight: "]", Backslash: "\\",
  Semicolon: ";", Quote: "'", Comma: ",", Period: ".", Slash: "/",
};

/** What the physical key `code` types on a US keyboard, without Shift. */
function usKey(code: string | undefined): string | undefined {
  if (!code) return undefined;
  if (/^Key[A-Z]$/.test(code)) return code[3].toLowerCase();
  if (/^Digit[0-9]$/.test(code)) return code[5];
  return US_PUNCTUATION[code];
}

/** A key that can't spell a shortcut: a dead key, or a character outside
 *  ASCII. */
const unspellable = (key: string): boolean =>
  key === "Dead" || ([...key].length === 1 && key.codePointAt(0)! > 0x7f);

/** The key of `e` as a shortcut reads it, lowercased: what the key types,
 *  or, when that can't spell a shortcut, what the same physical key types
 *  on a US keyboard. So Ctrl+С on a Russian keyboard is Ctrl+C, and Ctrl+ü
 *  on a German one is Ctrl+[. An ASCII character is always itself: on an
 *  AZERTY or Dvorak keyboard the letters are where the user sees them. Not
 *  with Alt or AltGr down, when the key is typing a character. For a
 *  handler that reads a shortcut's key itself (Ctrl+A in the file list, the
 *  git chord's second key). */
export function shortcutKey(e: KeyEventLike): string {
  if (unspellable(e.key) && !e.altKey && !e.getModifierState?.("AltGraph")) {
    const us = usKey(e.code);
    if (us) return us;
  }
  return e.key.toLowerCase();
}

function modsMatch(b: KeyBinding, p: ParsedCombo, h: Held): boolean {
  const any = b.any ?? [];
  const ok = (mod: Mod, want: boolean, down: boolean) => any.includes(mod) || want === down;
  return ok("Ctrl", p.ctrl, h.ctrl) && ok("Shift", p.shift, h.shift) && ok("Alt", p.alt, h.alt);
}

/** `e` is this binding by what its key types. */
export function matches(b: KeyBinding, e: KeyEventLike): boolean {
  const p = parsed(b);
  const h = held(e);
  // Only a Ctrl shortcut reads a key by its place: "/" and "*" are the
  // characters themselves.
  const key = h.ctrl ? shortcutKey(e) : e.key.toLowerCase();
  if (key !== p.key && !b.alsoKeys?.some(k => k.toLowerCase() === key)) return false;
  return modsMatch(b, p, h);
}

/** `e` is this binding by its physical key (`code`). */
function matchesCode(b: KeyBinding, e: KeyEventLike): boolean {
  const h = held(e);
  if (!b.code || e.code !== b.code || !h.ctrl || h.alt || h.altGr) return false;
  return modsMatch(b, parsed(b), h);
}

export interface KeyState {
  /** Focus is in a text field. */
  inText: boolean;
  /** The active tab's selection size. */
  selected: number;
  /** A modal dialog is open. */
  modal?: boolean;
  /** The event's target is inside the sidebar. */
  sidebar?: boolean;
  /** The page has a text selection. */
  textSelected?: boolean;
  /** The focus is on a button, link, tab or column header: Enter and Space
   *  work that control, and nothing else. */
  control?: boolean;
}

/** What `KeyState.control` is for an event's target. */
export const CONTROL_SELECTOR =
  'button, a[href], select, summary, [role="button"], [role="link"], [role="tab"], [role="columnheader"], [role="switch"], [role="checkbox"], [role="radio"]';

/** The binding `e` triggers, if any. */
export function findBinding(e: KeyEventLike, state: KeyState): KeyBinding | undefined {
  if (state.modal) return undefined;
  const typed = firstBinding(e, state, matches);
  if (typed) return typed;
  // The physical key only when what it types spells no binding at all. A
  // binding that doesn't apply right now (Zoom In, in a text field) still
  // owns its key.
  if (KEYMAP.some(b => matches(b, e))) return undefined;
  return firstBinding(e, state, matchesCode);
}

function firstBinding(e: KeyEventLike, state: KeyState, test: (b: KeyBinding, e: KeyEventLike) => boolean): KeyBinding | undefined {
  for (const b of KEYMAP) {
    if (state.inText && !b.inText) continue;
    if (!test(b, e)) continue;
    if (b.unlessHandled && (e.defaultPrevented || state.control)) continue;
    if (b.pane && state.sidebar) continue;
    if (b.unlessText && state.textSelected) continue;
    if (b.when === "selection" && state.selected < 1) continue;
    if (b.when === "multi" && state.selected < 2) continue;
    return b;
  }
  return undefined;
}

/** Printable keys a binding takes without Ctrl or Alt (/, *, Space): the
 *  file list's type-ahead leaves them to the keymap. */
export const BOUND_CHARS: ReadonlySet<string> = new Set(
  KEYMAP.flatMap(b => {
    const p = parseCombo(b.combo);
    if (p.ctrl || p.alt) return [];
    return [p.key, ...(b.alsoKeys ?? []).map(k => k.toLowerCase())].filter(k => [...k].length === 1);
  }),
);
