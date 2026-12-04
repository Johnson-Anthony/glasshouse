import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CONTEXT_EMPTY, CONTEXT_FILE, GIT_CHORDS, MENUS, PALETTE_ONLY, type MenuItemDef } from "./data";
import { BOUND_CHARS, CHEATSHEET, GIT_CHORD_MS, KEYMAP, chordPending, findBinding, gitChord, matches, parseCombo, shortcutKey, type KeyAction, type KeyEventLike, type KeyState } from "./keymap";

function key(combo: string, extra: Partial<KeyEventLike> = {}): KeyEventLike {
  const p = parseCombo(combo);
  return { key: p.key, ctrlKey: p.ctrl, metaKey: false, shiftKey: p.shift, altKey: p.alt, defaultPrevented: false, ...extra };
}
const find = (combo: string, state: Partial<KeyState> = {}, extra: Partial<KeyEventLike> = {}) =>
  findBinding(key(combo, extra), { ...state, inText: state.inText ?? false, selected: state.selected ?? 0 });
const sends = (combo: string, state?: Partial<KeyState>, extra?: Partial<KeyEventLike>) => {
  const b = find(combo, state, extra);
  return b ? b.send ?? `run:${b.run}` : undefined;
};

describe("parseCombo", () => {
  it("splits modifiers from the key", () => {
    expect(parseCombo("Ctrl+Shift+R")).toEqual({ ctrl: true, shift: true, alt: false, key: "r" });
    expect(parseCombo("Alt+ArrowUp")).toEqual({ ctrl: false, shift: false, alt: true, key: "arrowup" });
    expect(parseCombo("F5")).toEqual({ ctrl: false, shift: false, alt: false, key: "f5" });
    expect(parseCombo("Space").key).toBe(" ");
    expect(parseCombo("Ctrl++").key).toBe("+");
    expect(parseCombo("Ctrl+-").key).toBe("-");
  });
});

describe("matches", () => {
  const b = KEYMAP.find(x => x.combo === "Ctrl+B")!;
  it("needs the named modifiers and no others", () => {
    expect(matches(b, key("Ctrl+B"))).toBe(true);
    expect(matches(b, key("Ctrl+B", { ctrlKey: false, metaKey: true }))).toBe(true); // ⌘ counts as Ctrl
    expect(matches(b, key("Ctrl+Shift+B"))).toBe(false);
    expect(matches(b, key("Ctrl+Alt+B"))).toBe(false); // AltGr reports Ctrl+Alt
    expect(matches(b, key("B"))).toBe(false);
  });
  it("ignores the modifiers a binding lists in `any`", () => {
    expect(sends("Ctrl+F5")).toBe("Refresh");
    expect(sends("Ctrl+Alt+P")).toBe("run:palette");
    expect(sends("Ctrl+Alt+`")).toBe("run:terminal");
  });
  it("compares keys without case and takes alternate keys", () => {
    expect(sends("Ctrl+Shift+R", {}, { key: "R" })).toBe("Bulk Rename…");
    expect(sends("Ctrl+=")).toBe("Zoom In");
    expect(sends("Ctrl++")).toBe("Zoom In");
    expect(sends("Ctrl+_")).toBe("Zoom Out");
  });
});

describe("findBinding", () => {
  it("keeps file shortcuts away from text fields, but not panel toggles", () => {
    expect(sends("Ctrl+B", { inText: true })).toBe("Sidebar");
    expect(sends("Ctrl+P", { inText: true })).toBe("run:palette");
    expect(sends("Delete", { inText: true, selected: 1 })).toBeUndefined();
    expect(sends("Ctrl+V", { inText: true })).toBeUndefined();
    expect(sends("Ctrl+Shift+V", { inText: true })).toBeUndefined(); // plain-text paste stays the browser's
    expect(sends("/", { inText: true })).toBeUndefined();
    expect(sends("Backspace", { inText: true })).toBeUndefined();
  });

  it("leaves Ctrl+C and Ctrl+X to the browser without a selection", () => {
    expect(sends("Ctrl+C")).toBeUndefined();
    expect(sends("Ctrl+C", { selected: 2 })).toBe("Copy");
    expect(sends("Ctrl+X", { selected: 1 })).toBe("Cut");
    expect(sends("Ctrl+V")).toBe("Paste");
  });

  it("picks the variant for the selection or modifier", () => {
    expect(sends("F2", { selected: 1 })).toBe("Rename");
    expect(sends("F2", { selected: 3 })).toBe("Bulk Rename…");
    expect(sends("Delete", { selected: 1 })).toBe("Move to Trash");
    expect(sends("Shift+Delete", { selected: 1 })).toBe("Delete Permanently");
    expect(sends("Ctrl+Tab")).toBe("Next Tab");
    expect(sends("Ctrl+Shift+Tab")).toBe("Prev Tab");
    expect(sends("Ctrl+Z")).toBe("Undo");
    expect(sends("Ctrl+Y")).toBe("Redo");
    expect(sends("Ctrl+Shift+Z")).toBe("Redo");
    expect(sends("Ctrl+P")).toBe("run:palette");
    expect(sends("Ctrl+Shift+P")).toBe("Batch Permissions…");
  });

  it("opens with Enter and Quick Looks with Space only when something is selected", () => {
    expect(sends("Enter")).toBeUndefined();
    expect(sends("Enter", { selected: 1 })).toBe("Open");
    expect(sends("Space")).toBeUndefined();
    expect(sends("Space", { selected: 1 })).toBe("run:quickLook");
    expect(sends("Space", { selected: 1 }, { defaultPrevented: true })).toBeUndefined();
  });

  it("maps Ctrl+1…5 and Ctrl+7 to the display modes in menu order, and leaves Ctrl+6 alone", () => {
    expect([1, 2, 3, 4, 5, 6, 7].map(n => sends(`Ctrl+${n}`))).toEqual([
      "Details (rows)", "Compact List", "Icons", "Tiles", "Grid", undefined, "Miller Columns (ranger)",
    ]);
  });

  it("leaves Tab, F6 and Escape to App's own code", () => {
    for (const combo of ["Tab", "Shift+Tab", "F6", "Escape"]) expect(find(combo), combo).toBeUndefined();
  });
});

describe("focus and targets", () => {
  it("runs nothing while a modal dialog is open", () => {
    // Enter in a confirm or the Folder Picker used to also Open the selection.
    expect(sends("Enter", { selected: 1, modal: true })).toBeUndefined();
    for (const combo of ["Delete", "F2", "Ctrl+C", "Ctrl+V", "Ctrl+P", "Ctrl+B", "Ctrl+G", "F1"]) {
      expect(sends(combo, { selected: 1, modal: true }), combo).toBeUndefined();
      expect(sends(combo, { selected: 1, modal: true, inText: true }), combo).toBeUndefined();
    }
  });

  it("keeps file keys off the pane's selection while the sidebar has focus", () => {
    const sidebar = { selected: 2, sidebar: true };
    for (const combo of ["Enter", "Space", "Delete", "Shift+Delete", "F2", "Ctrl+C", "Ctrl+X", "Ctrl+V",
                         "Ctrl+Shift+C", "Ctrl+Shift+V", "Ctrl+Shift+R", "Ctrl+Shift+P", "Ctrl+Shift+E",
                         "Ctrl+I", "Ctrl+U", "Alt+Enter", "*"]) {
      expect(sends(combo, sidebar), combo).toBeUndefined();
      expect(sends(combo, { selected: 2 }), combo).toBeDefined();
    }
    // App-wide keys still work from the sidebar.
    expect(sends("Ctrl+B", sidebar)).toBe("Sidebar");
    expect(sends("Ctrl+T", sidebar)).toBe("New Tab");
    expect(sends("Ctrl+P", sidebar)).toBe("run:palette");
    expect(sends("F5", sidebar)).toBe("Refresh");
  });

  it("leaves Ctrl+C and Ctrl+X to the browser while text is selected", () => {
    // Copying text in the Inspector preview used to copy the selected files.
    expect(sends("Ctrl+C", { selected: 1, textSelected: true })).toBeUndefined();
    expect(sends("Ctrl+X", { selected: 1, textSelected: true })).toBeUndefined();
    expect(sends("Ctrl+V", { textSelected: true })).toBe("Paste");
    expect(sends("Delete", { selected: 1, textSelected: true })).toBe("Move to Trash");
  });

  it("doesn't Open again when a widget already handled Enter", () => {
    // The file pane opens the file itself and calls preventDefault.
    expect(sends("Enter", { selected: 1 }, { defaultPrevented: true })).toBeUndefined();
  });
});

describe("a focused control", () => {
  it("keeps Enter and Space: they don't also open or Quick Look the selection", () => {
    expect(sends("Enter", { selected: 1 })).toBe("Open");
    expect(sends("Enter", { selected: 1, control: true })).toBeUndefined();
    expect(sends("Space", { selected: 1, control: true })).toBeUndefined();
  });

  it("leaves every other key as it was", () => {
    expect(sends("Delete", { selected: 1, control: true })).toBe("Move to Trash");
    expect(sends("Ctrl+T", { control: true })).toBe("New Tab");
    expect(sends("Alt+Enter", { selected: 1, control: true })).toBe("Properties");
  });
});

describe("Ctrl+\\ on layouts that type \\ with AltGr", () => {
  it("splits on Ctrl with the key in the US backslash's place, whatever it types", () => {
    expect(sends("Ctrl+\\")).toBe("Split Side by Side");
    // German: that key types #.
    expect(sends("Ctrl+#", {}, { code: "Backslash" })).toBe("Split Side by Side");
    // Nordic: '.
    expect(sends("Ctrl+'", {}, { code: "Backslash" })).toBe("Split Side by Side");
  });

  it("isn't set off by typing \\ itself: AltGr is Ctrl+Alt to the page", () => {
    // German AltGr+ß, as Windows reports it.
    expect(sends("Ctrl+Alt+\\", { inText: true }, { code: "Minus" })).toBeUndefined();
    expect(sends("Ctrl+Alt+#", {}, { code: "Backslash" })).toBeUndefined();
  });

  it("leaves that key alone without Ctrl, and other bindings on their keys", () => {
    expect(sends("#", {}, { code: "Backslash" })).toBeUndefined();
    // AZERTY's * is on that key: still Select by Pattern.
    expect(sends("*", {}, { code: "Backslash" })).toBe("Select by Pattern…");
    expect(sends("Ctrl+]", {}, { code: "BracketRight" })).toBe("Next Location");
  });
});

describe("shortcuts on other keyboard layouts", () => {
  /** A key press as the page gets it: what the key types, and where it is. */
  const press = (mods: string, typed: string, code: string, state: Partial<KeyState> = {}, more: Partial<KeyEventLike> = {}) =>
    sends(`${mods}x`, state, { key: typed, code, ...more });
  /** getModifierState with AltGr down. */
  const altGraph = { getModifierState: (k: string) => k === "AltGraph" };

  it("takes a dead key or a non-ASCII key as the US key in its place", () => {
    // German: ^ (dead) left of 1, ü and + right of P.
    expect(press("Ctrl+", "Dead", "Backquote")).toBe("run:terminal");
    expect(press("Ctrl+Shift+", "°", "Backquote")).toBe("New Terminal Tab");
    expect(press("Ctrl+", "ü", "BracketLeft")).toBe("Previous Location");
    // French: ² left of 1, ^ (dead) and $ right of P.
    expect(press("Ctrl+", "²", "Backquote")).toBe("run:terminal");
    expect(press("Ctrl+", "Dead", "BracketLeft")).toBe("Previous Location");
    expect(press("Ctrl+", "$", "BracketRight")).toBe("Next Location");
    // Nordic: § left of 1, å and ¨ (dead) right of P.
    expect(press("Ctrl+", "§", "Backquote")).toBe("run:terminal");
    expect(press("Ctrl+", "å", "BracketLeft")).toBe("Previous Location");
    expect(press("Ctrl+", "Dead", "BracketRight")).toBe("Next Location");
  });

  it("lets what a key types win over where the key is", () => {
    // German + is where the US ] is: Zoom In, not Next Location.
    expect(press("Ctrl+", "+", "BracketRight")).toBe("Zoom In");
    // And it stays Zoom In's key in a text field, where Zoom In doesn't fire.
    expect(press("Ctrl+", "+", "BracketRight", { inText: true })).toBeUndefined();
    // Italian \ is left of 1: Split, as the menu says.
    expect(press("Ctrl+", "\\", "Backquote")).toBe("Split Side by Side");
    // AZERTY - is on the 6 key: Zoom Out (Ctrl+6 itself runs nothing).
    expect(press("Ctrl+", "-", "Digit6")).toBe("Zoom Out");
  });

  it("reaches the digit shortcuts on AZERTY, which types symbols there", () => {
    expect(press("Ctrl+", "&", "Digit1")).toBe("Details (rows)");
    expect(press("Ctrl+", "é", "Digit2")).toBe("Compact List");
    expect(press("Ctrl+", "\"", "Digit3")).toBe("Icons");
    expect(press("Ctrl+", "à", "Digit0")).toBe("Reset Zoom");
  });

  it("reads letters by place on a keyboard that types another script", () => {
    // Russian: с is on C, з on P, я on Z, м on V; б is on the comma key.
    expect(press("Ctrl+", "с", "KeyC", { selected: 1 })).toBe("Copy");
    expect(press("Ctrl+", "м", "KeyV")).toBe("Paste");
    expect(press("Ctrl+", "я", "KeyZ")).toBe("Undo");
    expect(press("Ctrl+", "з", "KeyP")).toBe("run:palette");
    expect(press("Ctrl+Shift+", "З", "KeyP")).toBe("Batch Permissions…");
    expect(press("Ctrl+", "б", "Comma")).toBe("Preferences…");
    // Greek, Hebrew and Arabic the same way.
    expect(press("Ctrl+", "τ", "KeyT")).toBe("New Tab");
    expect(press("Ctrl+", "ש", "KeyA")).toBeUndefined();
    expect(press("Ctrl+", "ص", "KeyW")).toBe("Close Tab");
  });

  it("leaves ASCII letters where the keyboard has them", () => {
    // AZERTY: the A key is where the US Q is. Not Quit.
    expect(press("Ctrl+", "a", "KeyQ")).toBeUndefined();
    expect(press("Ctrl+", "q", "KeyA")).toBe("Quit");
    // Dvorak: ' is where the US Q is, ; where Z is.
    expect(press("Ctrl+", "'", "KeyQ")).toBeUndefined();
    expect(press("Ctrl+", ";", "KeyZ")).toBeUndefined();
  });

  it("only reads a key by its place with Ctrl down", () => {
    // Russian . is where the US / is: a character, not Focus search.
    expect(press("", ".", "Slash")).toBeUndefined();
    expect(press("", "ю", "Period")).toBeUndefined();
    expect(press("", "/", "Slash")).toBe("run:focusSearch");
  });

  it("never takes a character typed with AltGr for a shortcut", () => {
    // Windows reports AltGr as Ctrl+Alt. Czech AltGr+7 types `: text, even
    // in the terminal, not Toggle Terminal.
    expect(press("Ctrl+Alt+", "`", "Digit7", { inText: true }, altGraph)).toBeUndefined();
    // US-International AltGr+P types ö: not the palette.
    expect(press("Ctrl+Alt+", "ö", "KeyP", { inText: true }, altGraph)).toBeUndefined();
    // German AltGr+8 types [: not Previous Location.
    expect(press("Ctrl+Alt+", "[", "Digit8", { inText: true }, altGraph)).toBeUndefined();
    // A character AltGr types is still that character: AltGr+/ on a layout
    // that needs it focuses the search.
    expect(press("Ctrl+Alt+", "/", "Digit7", {}, altGraph)).toBe("run:focusSearch");
  });

  it("still takes the left-hand Ctrl+Alt, which has no AltGraph state", () => {
    const leftKeys = { getModifierState: () => false };
    expect(press("Ctrl+Alt+", "p", "KeyP", {}, leftKeys)).toBe("run:palette");
    expect(press("Ctrl+Alt+", "`", "Backquote", {}, leftKeys)).toBe("run:terminal");
    expect(press("Ctrl+Alt+", "Tab", "Tab", {}, leftKeys)).toBe("Next Tab");
    // Windows types a character with them where the layout has one
    // (US-International ö): text, and not read by the key's place.
    expect(press("Ctrl+Alt+", "ö", "KeyP", { inText: true }, leftKeys)).toBeUndefined();
  });

  it("takes Ctrl with AltGr on Linux, where AltGr isn't Ctrl+Alt", () => {
    // Czech Ctrl+AltGr+7: Ctrl+`.
    expect(press("Ctrl+", "`", "Digit7", {}, altGraph)).toBe("run:terminal");
    // But not by the key's place: AltGr is typing a character.
    expect(press("Ctrl+", "€", "KeyE", {}, altGraph)).toBeUndefined();
  });
});

describe("shortcutKey", () => {
  const ev = (key: string, code: string, more: Partial<KeyEventLike> = {}): KeyEventLike =>
    ({ key, code, ctrlKey: true, metaKey: false, shiftKey: false, altKey: false, defaultPrevented: false, ...more });

  it("is what the key types, lowercased", () => {
    expect(shortcutKey(ev("A", "KeyA"))).toBe("a");
    expect(shortcutKey(ev("a", "KeyQ"))).toBe("a");
    expect(shortcutKey(ev("Enter", "Enter"))).toBe("enter");
    expect(shortcutKey(ev("&", "Digit1"))).toBe("&");
  });

  it("is the US key for a dead key or a character outside ASCII", () => {
    expect(shortcutKey(ev("ф", "KeyA"))).toBe("a");
    expect(shortcutKey(ev("Ф", "KeyA", { shiftKey: true }))).toBe("a");
    expect(shortcutKey(ev("Dead", "Backquote"))).toBe("`");
    expect(shortcutKey(ev("é", "Digit2"))).toBe("2");
    expect(shortcutKey(ev("ü", "BracketLeft"))).toBe("[");
    // No known place: the key as it is.
    expect(shortcutKey(ev("ü", "IntlRo"))).toBe("ü");
    expect(shortcutKey({ ...ev("ü", ""), code: undefined })).toBe("ü");
  });

  it("is the typed character with Alt or AltGr down", () => {
    expect(shortcutKey(ev("ö", "KeyP", { altKey: true }))).toBe("ö");
    expect(shortcutKey(ev("ö", "KeyP", { getModifierState: k => k === "AltGraph" }))).toBe("ö");
  });
});

describe("menu shortcut hints", () => {
  // The command a `run` action stands for, when a menu item advertises its key.
  const RUN_FOR: Record<string, KeyAction> = {
    "Command Palette": "palette",
    "Find in Files": "findInFiles",
    "Toggle Drawer": "terminal",
    "Keybindings Cheatsheet": "cheatsheet",
  };
  // Labels one switch case handles together.
  const ALIAS: Record<string, string> = {
    "Show Hidden Files": "Toggle Hidden Files",
    "Bookmark Folder": "Bookmark This Folder",
  };
  // Handled outside the window keymap.
  const ELSEWHERE: Record<string, string> = {
    "Select All": "FilePane's own key handler (Ctrl+A)",
    "Deselect": "FilePane's own key handler (Escape)",
  };

  const hinted: { send: string; kb: string }[] = [];
  const walk = (list: MenuItemDef[]) => {
    for (const it of list) {
      if (it.kind === "item" && it.kb) hinted.push({ send: it.action ?? it.label, kb: Array.isArray(it.kb) ? it.kb.join("+") : it.kb });
      else if (it.kind === "sub") walk(it.children);
    }
  };
  for (const tree of [...Object.values(MENUS), CONTEXT_FILE, CONTEXT_EMPTY, PALETTE_ONLY]) walk(tree);
  const norm = (kb: string) => {
    const p = parseCombo(kb.replace(/\bDel\b/, "Delete").replace("↑", "ArrowUp").replace(/^Esc$/, "Escape"));
    return [p.ctrl, p.shift, p.alt, p.key].join();
  };
  const bound = (h: { send: string; kb: string }) =>
    KEYMAP.some(b => norm(b.combo) === norm(h.kb) && (
      (b.send !== undefined && (b.send === h.send || b.send === ALIAS[h.send])) ||
      (b.run !== undefined && b.run === RUN_FOR[h.send])));
  // "Ctrl+G C".
  const chord = (h: { send: string; kb: string }) => {
    const m = /^Ctrl\+G ([A-Z])$/.exec(h.kb);
    return !!m && (GIT_CHORDS[m[1].toLowerCase()] === h.send || GIT_CHORDS[m[1].toLowerCase()] === ALIAS[h.send]);
  };

  it("covers the menus and the palette", () => {
    expect(hinted.length).toBeGreaterThan(60);
    expect(hinted).toContainEqual({ send: "Go to Path…", kb: "Ctrl+L" });
  });

  it("each advertised key runs that item's command", () => {
    expect(hinted.filter(h => !bound(h) && !chord(h) && !ELSEWHERE[h.send])).toEqual([]);
  });
});

describe("bindings for advertised keys", () => {
  it("Ctrl+Q quits, but not from a text field or the terminal", () => {
    expect(sends("Ctrl+Q")).toBe("Quit");
    expect(sends("Ctrl+Q", { inText: true })).toBeUndefined();
  });

  it("Ctrl+Shift+C copies the selection's path, and is left alone otherwise", () => {
    expect(sends("Ctrl+Shift+C", { selected: 1 })).toBe("Copy Path");
    expect(sends("Ctrl+Shift+C")).toBeUndefined();
    expect(sends("Ctrl+Shift+C", { inText: true, selected: 1 })).toBeUndefined(); // terminal copy
  });

  it("* selects by pattern, from Shift+8 or the keypad", () => {
    expect(sends("*")).toBe("Select by Pattern…");
    expect(sends("Shift+*")).toBe("Select by Pattern…");
    expect(sends("*", { inText: true })).toBeUndefined();
  });

  it("Ctrl+Shift+` opens a terminal tab, and Ctrl+` only toggles the drawer", () => {
    expect(sends("Ctrl+Shift+`")).toBe("New Terminal Tab");
    expect(sends("Ctrl+Shift+~")).toBe("New Terminal Tab"); // US layout: Shift+` is ~
    expect(sends("Ctrl+Shift+`", { inText: true })).toBe("New Terminal Tab");
    expect(sends("Ctrl+`")).toBe("run:terminal");
  });

  it("leaves Ctrl+Shift+` to the keymap alone, so one press opens one terminal tab", () => {
    // xterm lets the key through to the window, so a listener of the drawer's
    // own would add a second tab on top of the keymap's "New Terminal Tab".
    const src = readFileSync(new URL("./Terminal.tsx", import.meta.url), "utf8");
    expect(src).not.toMatch(/addEventListener\(\s*["']key(down|up|press)["']/);
    expect(src).not.toMatch(/Backquote/);
  });

  it("Ctrl+Shift+H is Find & Replace in Files; Ctrl+Shift+F stays Find in Files", () => {
    expect(sends("Ctrl+Shift+H")).toBe("Find & Replace in Files");
    expect(sends("Ctrl+Shift+H", { inText: true })).toBeUndefined();
    expect(sends("Ctrl+Shift+F")).toBe("run:findInFiles");
  });
});

describe("CHEATSHEET", () => {
  it("lists the keys no menu item advertises", () => {
    expect(CHEATSHEET.map(c => `${c.keys} ${c.label}`).sort()).toEqual([
      "/ Focus search",
      "Alt or F10 Open the menu bar",
      "Alt+letter Open a menu by its underlined letter",
      "Alt+↑ Alt+↓ Sidebar: move a group",
      "Backspace Open parent",
      "Ctrl+Drag Copy to a folder, tab or breadcrumb",
      "Ctrl+Shift+Tab Previous Tab",
      "Ctrl+Tab Next Tab",
      "Ctrl+` Toggle terminal",
      "Drag Move to a folder, tab or breadcrumb",
      "Drag out of the window Copy into another app",
      "Drag the tab Reorder a tab, or move it to the other pane",
      "Drag the tab to the file area's edge Split with a tab",
      "Enter Open selected",
      "Enter Run the highlighted menu item",
      "Esc Back to the file list from the toolbar, a tab bar, the Inspector or the status bar",
      "Esc Clear the selection",
      "Esc Close a menu",
      "Esc Close modal / palette",
      "F6 or Shift+F6 Next or previous part of the window (tab bar, toolbar, sidebar, files, Inspector, terminal, status bar, notifications)",
      "Menu or Shift+F10 Context menu of the selection",
      "Menu or Shift+F10 Sidebar: a row's or a group's menu",
      "Shift+Del Delete permanently",
      "Shift+F6 Leave the terminal for the previous part (F6 there is the program's)",
      "Tab Next control in the toolbar, a tab bar, the Inspector, the status bar or a notification",
      "Tab or Shift+Tab Sidebar, file panes and terminal in turn",
      "Type its first letters Jump to a file by name",
      "h l j k or ← → ↓ ↑ Miller columns: parent folder, open, down, up",
      "↑ ↓ → ← Move in a menu; into and out of submenus",
      "↑ ↓ → ← Sidebar: walk the groups and rows; open or close one",
    ]);
  });
});

describe("BOUND_CHARS", () => {
  it("holds the printable keys a binding takes without Ctrl or Alt, for type-ahead to leave alone", () => {
    expect([...BOUND_CHARS].sort()).toEqual([" ", "*", "/"]);
  });

  it("follows the keymap: every such key's binding matches it", () => {
    for (const ch of BOUND_CHARS) {
      const e = { key: ch, ctrlKey: false, metaKey: false, shiftKey: ch === "*", altKey: false, defaultPrevented: false };
      expect(KEYMAP.some(b => matches(b, e)), ch).toBe(true);
    }
  });
});

describe("chordPending", () => {
  it("is true for GIT_CHORD_MS after Ctrl+G, then lapses", () => {
    const saved = gitChord.at;
    try {
      gitChord.at = 0;
      expect(chordPending(1000)).toBe(false);
      gitChord.at = 1000;
      expect(chordPending(1000 + GIT_CHORD_MS - 1)).toBe(true);
      expect(chordPending(1000 + GIT_CHORD_MS)).toBe(false);
    } finally {
      gitChord.at = saved;
    }
  });
});
