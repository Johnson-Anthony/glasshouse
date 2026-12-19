// @vitest-environment happy-dom
// The menubar and the context menu from the keyboard: arrow keys, Enter and
// Esc, submenus, Alt and F10, mnemonics, and focus going back where it was.
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContextMenu, Menubar, itemName, resolveChecked, type MenuToggleState } from "./menus";
import { CONTEXT_EMPTY, MENUS, hiddenCommands, type MenuItemDef } from "./data";
import { holdModal } from "./dialogs/modal";
import type { TweakState } from "./components";
import type { ShellProfile } from "./api";

vi.mock("@tauri-apps/api/app", () => ({ getVersion: () => Promise.reject(new Error("no tauri")) }));
/** What the menus' loaded lists get; a test can hold one back. */
const loads = vi.hoisted(() => ({
  profiles: async (): Promise<import("./api").ShellProfile[]> => [],
  pins: async (): Promise<string[]> => [],
}));
vi.mock("./api", async (orig) => ({
  ...(await orig<typeof import("./api")>()),
  gitBranchList: async () => [],
  listShellProfiles: () => loads.profiles(),
  readPins: () => loads.pins(),
  readRecent: async () => [],
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
/** Had focus before a menu opened. */
let before: HTMLButtonElement;
const onCommand = vi.fn();
/** Keys that got past the menus to App's window listener. */
const reachedWindow = vi.fn();

beforeEach(() => {
  loads.profiles = async () => [];
  loads.pins = async () => [];
  onCommand.mockReset();
  reachedWindow.mockReset();
  window.addEventListener("keydown", reachedWindow);
  before = document.createElement("button");
  document.body.append(before);
  before.focus();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  window.removeEventListener("keydown", reachedWindow);
  host.remove();
  before.remove();
  document.querySelectorAll(".term-drawer").forEach(n => n.remove());
});

/** Presses `key` where focus is, as the browser would: keydown, then keyup. */
async function press(key: string, mods: KeyboardEventInit = {}, code?: string) {
  const target = document.activeElement ?? document.body;
  const init = { key, code: code ?? key, bubbles: true, cancelable: true, ...mods };
  await act(async () => { target.dispatchEvent(new KeyboardEvent("keydown", init)); });
  await act(async () => { target.dispatchEvent(new KeyboardEvent("keyup", init)); });
}
/** Alt pressed and released with nothing in between. */
const tapAlt = () => press("Alt", {}, "AltLeft");
const altLetter = async (letter: string) => {
  const target = document.activeElement ?? document.body;
  await act(async () => {
    target.dispatchEvent(new KeyboardEvent("keydown", { key: "Alt", code: "AltLeft", bubbles: true }));
    target.dispatchEvent(new KeyboardEvent("keydown", { key: letter, code: `Key${letter.toUpperCase()}`, altKey: true, bubbles: true, cancelable: true }));
    target.dispatchEvent(new KeyboardEvent("keyup", { key: letter, code: `Key${letter.toUpperCase()}`, altKey: true, bubbles: true }));
    target.dispatchEvent(new KeyboardEvent("keyup", { key: "Alt", code: "AltLeft", bubbles: true }));
  });
};
const hover = (el: Element) => act(() => {
  el.dispatchEvent(new MouseEvent("mouseover", { bubbles: true, relatedTarget: null }));
});
const click = (el: Element) => act(() => {
  el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
  el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
});

const labelOf = (el: Element | null | undefined) => el?.children[1]?.textContent;
const mi = (label: string) => [...host.querySelectorAll(".mi")].find(m => labelOf(m) === label)!;
/** The items shown with a ✓, in order: in the open submenu, given `sub`. */
const ticked = (sub = false) => [...host.querySelectorAll(sub ? ".mi .dropdown .mi" : ".mi")]
  .filter(m => m.querySelector(":scope > .ic")?.textContent === "✓").map(labelOf);
/** The highlighted item of each open list, outermost first. */
const highlighted = () => [...host.querySelectorAll(".mi.hover")].map(labelOf);

// ─── context menu ───────────────────────────────────────────────────────────

const item = (label: string, kb?: string): MenuItemDef => ({ kind: "item", label, kb });
const CTX: MenuItemDef[] = [
  item("Open"),
  { kind: "sep" },
  item("Copy"),
  { kind: "sub", label: "Send to", children: [item("Desktop"), item("Mail")] },
  item("Rename"),
];

function CtxHost({ keyboard, items = CTX, onCmd = onCommand }: { keyboard?: boolean; items?: MenuItemDef[]; onCmd?: (l: string) => void }) {
  const [open, setOpen] = useState(true);
  return open ? <ContextMenu items={items} x={10} y={10} keyboard={keyboard} onClose={() => setOpen(false)} onCommand={onCmd} /> : null;
}
const ctxMenu = () => host.querySelector<HTMLElement>(".ctx-menu");

describe("context menu", () => {
  it("opened from the keyboard: takes focus on its first item, Enter runs one, focus goes back", async () => {
    await act(async () => root.render(<CtxHost keyboard />));
    expect(document.activeElement).toBe(ctxMenu());
    expect(highlighted()).toEqual(["Open"]);
    await press("ArrowDown");
    expect(highlighted()).toEqual(["Copy"]);
    await press("Enter");
    expect(onCommand).toHaveBeenCalledWith("Copy");
    expect(ctxMenu()).toBeNull();
    expect(document.activeElement).toBe(before);
  });

  it("opened by the mouse: nothing highlighted until a key or the pointer moves", async () => {
    await act(async () => root.render(<CtxHost />));
    expect(document.activeElement).toBe(ctxMenu());
    expect(highlighted()).toEqual([]);
    await press("ArrowUp");
    expect(highlighted()).toEqual(["Rename"]);
    await hover([...host.querySelectorAll(".mi")].find(m => labelOf(m) === "Copy")!);
    expect(highlighted()).toEqual(["Copy"]);
    // The keys go on from where the pointer was.
    await press("ArrowDown");
    expect(highlighted()).toEqual(["Send to"]);
  });

  it("goes into a submenu with → and out with ← or Esc", async () => {
    await act(async () => root.render(<CtxHost keyboard />));
    await press("End");
    await press("ArrowUp");
    expect(highlighted()).toEqual(["Send to"]);
    await press("ArrowRight");
    expect(highlighted()).toEqual(["Send to", "Desktop"]);
    expect(host.querySelector(".mi .dropdown")).not.toBeNull();
    await press("ArrowDown");
    expect(highlighted()).toEqual(["Send to", "Mail"]);
    await press("ArrowLeft");
    expect(highlighted()).toEqual(["Send to"]);
    expect(host.querySelector(".mi .dropdown")).toBeNull();
    await press("Enter");
    await press("Escape");
    expect(highlighted()).toEqual(["Send to"]);
    await press("ArrowRight");
    await press("Enter");
    expect(onCommand).toHaveBeenCalledWith("Desktop");
    expect(document.activeElement).toBe(before);
  });

  it("opens a submenu under the pointer; keys stay in the parent until → goes in", async () => {
    await act(async () => root.render(<CtxHost />));
    const mi = (label: string) => [...host.querySelectorAll(".mi")].find(m => labelOf(m) === label)!;
    await hover(mi("Send to"));
    expect(host.querySelector(".mi .dropdown")).not.toBeNull();
    expect(highlighted()).toEqual(["Send to"]);
    await hover(mi("Mail"));
    expect(highlighted()).toEqual(["Send to", "Mail"]);
    await hover(mi("Copy"));
    expect(host.querySelector(".mi .dropdown")).toBeNull();
    await hover(mi("Send to"));
    await press("ArrowDown");
    expect(highlighted()).toEqual(["Rename"]);
    expect(host.querySelector(".mi .dropdown")).toBeNull();
    await hover(mi("Send to"));
    await press("ArrowRight");
    expect(highlighted()).toEqual(["Send to", "Desktop"]);
  });

  it("closes on Esc or Tab and gives focus back, running nothing", async () => {
    await act(async () => root.render(<CtxHost keyboard />));
    await press("Escape");
    expect(ctxMenu()).toBeNull();
    expect(document.activeElement).toBe(before);
    await act(async () => root.render(<></>));
    await act(async () => root.render(<CtxHost />));
    await press("Tab");
    expect(ctxMenu()).toBeNull();
    expect(document.activeElement).toBe(before);
    expect(onCommand).not.toHaveBeenCalled();
  });

  it("jumps to an item by its first letter", async () => {
    await act(async () => root.render(<CtxHost />));
    await press("r");
    expect(highlighted()).toEqual(["Rename"]);
    await press("o");
    expect(highlighted()).toEqual(["Open"]);
  });

  it("keeps the keys from the pane and App's shortcuts while it's open", async () => {
    await act(async () => root.render(<CtxHost keyboard />));
    for (const k of ["Delete", "ArrowDown", "Enter"]) await press(k);
    expect(reachedWindow).not.toHaveBeenCalled();
  });

  it("gives focus back so the pane's own focus handler runs (it draws the focused row)", async () => {
    function PaneAndMenu() {
      const [focused, setFocused] = useState(false);
      const [open, setOpen] = useState(false);
      return (
        <>
          <section className="fake-pane" tabIndex={0} data-focused={focused}
            onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
            onKeyDown={(e) => { if (e.key === "ContextMenu") setOpen(true); }} />
          {open && <ContextMenu items={CTX} x={0} y={0} keyboard onClose={() => setOpen(false)} />}
        </>
      );
    }
    await act(async () => root.render(<PaneAndMenu />));
    const pane = host.querySelector<HTMLElement>(".fake-pane")!;
    await act(async () => pane.focus());
    await press("ContextMenu");
    expect(document.activeElement).toBe(ctxMenu());
    expect(pane.dataset.focused).toBe("false");
    await press("Escape");
    expect(document.activeElement).toBe(pane);
    expect(pane.dataset.focused).toBe("true");
  });

  it("leaves focus alone when the command moved it, as a dialog's field does", async () => {
    const field = document.createElement("input");
    document.body.append(field);
    await act(async () => root.render(<CtxHost keyboard onCmd={() => field.focus()} />));
    await press("Enter");
    expect(document.activeElement).toBe(field);
    field.remove();
  });
});

// ─── menubar ────────────────────────────────────────────────────────────────

const TITLES = Object.keys(MENUS);
const bar = () => host.querySelector<HTMLElement>("[role=menubar]")!;
const titleEl = (t: string) => [...host.querySelectorAll(".menubar-item")].find(el => el.textContent?.startsWith(t))!;
const hotTitle = () => host.querySelector(".menubar-item.hot")?.textContent ?? null;
const openTitle = () => host.querySelector(".menubar-item.open > span")?.textContent ?? null;
const firstLabel = (menu: string) => (MENUS[menu].find(i => i.kind === "item" || i.kind === "sub") as { label: string }).label;

async function mountBar() {
  await act(async () => root.render(<Menubar onOpenPalette={() => {}} onCommand={onCommand} />));
  before.focus();
}

describe("menubar", () => {
  it("Alt alone highlights the first title; ← → move; ↓ opens; Esc twice leaves and gives focus back", async () => {
    await mountBar();
    await tapAlt();
    expect(document.activeElement).toBe(bar());
    expect(hotTitle()).toBe(TITLES[0]);
    expect(openTitle()).toBeNull();
    await press("ArrowLeft");
    expect(hotTitle()).toBe(TITLES.at(-1));
    await press("ArrowRight");
    await press("ArrowRight");
    expect(hotTitle()).toBe(TITLES[1]);
    await press("ArrowDown");
    expect(openTitle()).toBe(TITLES[1]);
    expect(highlighted()).toEqual([firstLabel(TITLES[1])]);
    await press("Escape");
    expect(openTitle()).toBeNull();
    expect(hotTitle()).toBe(TITLES[1]);
    await press("Escape");
    expect(hotTitle()).toBeNull();
    expect(document.activeElement).toBe(before);
  });

  it("moves to the neighbouring menu with ← and → in an open one", async () => {
    await mountBar();
    await press("F10");
    await press("Enter");
    expect(openTitle()).toBe(TITLES[0]);
    await press("ArrowRight");
    expect(openTitle()).toBe(TITLES[1]);
    expect(highlighted()).toEqual([firstLabel(TITLES[1])]);
    await press("ArrowLeft");
    await press("ArrowLeft");
    expect(openTitle()).toBe(TITLES.at(-1));
  });

  it("F10 opens and closes it", async () => {
    await mountBar();
    await press("F10");
    expect(hotTitle()).toBe(TITLES[0]);
    await press("F10");
    expect(hotTitle()).toBeNull();
    expect(document.activeElement).toBe(before);
  });

  it("Enter runs the item with focus already back, then closes", async () => {
    let focusedAtRun: Element | null = null;
    onCommand.mockImplementation(() => { focusedAtRun = document.activeElement; });
    await mountBar();
    await tapAlt();
    await press("ArrowDown");
    await press("Enter");
    expect(onCommand).toHaveBeenCalledWith(firstLabel(TITLES[0]));
    expect(focusedAtRun).toBe(before);
    expect(openTitle()).toBeNull();
    expect(hotTitle()).toBeNull();
  });

  it("opens a menu by its underlined letter, with Alt or once the bar is active", async () => {
    await mountBar();
    const u = (t: string) => titleEl(t).querySelector(".u")?.textContent;
    expect(u("Go")).toBe("G");
    expect(u("Git")).toBe("i");
    expect(u("Terminal")).toBe("r");
    await altLetter("i");
    expect(openTitle()).toBe("Git");
    expect(highlighted()).toEqual([firstLabel("Git")]);
    await press("Escape");
    await press("v");
    expect(openTitle()).toBe("View");
  });

  it("doesn't count Alt held with another key or a click", async () => {
    await mountBar();
    const target = document.activeElement!;
    await act(async () => {
      target.dispatchEvent(new KeyboardEvent("keydown", { key: "Alt", bubbles: true }));
      target.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", altKey: true, bubbles: true }));
      target.dispatchEvent(new KeyboardEvent("keyup", { key: "Alt", bubbles: true }));
    });
    expect(hotTitle()).toBeNull();
    await act(async () => {
      target.dispatchEvent(new KeyboardEvent("keydown", { key: "Alt", bubbles: true }));
      target.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
      target.dispatchEvent(new KeyboardEvent("keyup", { key: "Alt", bubbles: true }));
    });
    expect(hotTitle()).toBeNull();
  });

  it("leaves Alt and F10 to the terminal, and does nothing behind a modal", async () => {
    await mountBar();
    const drawer = document.createElement("div");
    drawer.className = "term-drawer";
    const term = document.createElement("textarea");
    drawer.append(term);
    document.body.append(drawer);
    term.focus();
    await tapAlt();
    await press("F10");
    await altLetter("f");
    expect(hotTitle()).toBeNull();
    expect(openTitle()).toBeNull();
    expect(document.activeElement).toBe(term);

    before.focus();
    const release = holdModal();
    await tapAlt();
    await press("F10");
    expect(hotTitle()).toBeNull();
    release();
    await act(async () => { await new Promise(r => setTimeout(r, 0)); });
  });

  it("keeps keys from App's shortcuts while active", async () => {
    await mountBar();
    await tapAlt();
    reachedWindow.mockReset();
    await press("Delete");
    await press("ArrowDown");
    await press("Delete");
    expect(reachedWindow).not.toHaveBeenCalled();
  });

  it("a click opens a menu without taking focus from the pane; closing gives it back", async () => {
    await mountBar();
    await click(titleEl("Edit"));
    expect(openTitle()).toBe("Edit");
    expect(highlighted()).toEqual([]);
    await press("ArrowDown");
    expect(highlighted()).toEqual([firstLabel("Edit")]);
    await click(titleEl("Edit"));
    expect(openTitle()).toBeNull();
    expect(document.activeElement).toBe(before);
  });

  it("closes on a click outside", async () => {
    await mountBar();
    await click(titleEl("File"));
    await act(async () => { document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); });
    expect(openTitle()).toBeNull();
    expect(document.activeElement).toBe(before);
  });

  it("View's toggles show the settings as they are, which Preferences… also sets", async () => {
    const tweaks = { hidden: true, showExtensions: false, showGitGutters: true } as TweakState;
    await act(async () => root.render(<Menubar onOpenPalette={() => {}} onCommand={onCommand} toggles={{ tweaks }} />));
    await click(titleEl("View"));
    const ticked = (label: string) => {
      const row = [...host.querySelectorAll(".mi")].find(m => labelOf(m) === label);
      return row?.querySelector(".ic")?.textContent === "✓";
    };
    expect(ticked("Show Hidden Files")).toBe(true);
    expect(ticked("Show File Extensions")).toBe(false);
    expect(ticked("Show Git Gutters")).toBe(true);
    // The floating Tweaks panel is gone, and its menu item with it.
    expect([...host.querySelectorAll(".mi")].map(labelOf)).not.toContain("Tweaks");
  });

  it("View → Sort By ticks the active tab's sort, and Descending when it's descending", async () => {
    const tweaks = { foldersFirst: true } as TweakState;
    const render = (toggles: MenuToggleState) =>
      act(async () => root.render(<Menubar onOpenPalette={() => {}} onCommand={onCommand} toggles={toggles} />));
    await render({ tweaks, sortKey: "modified", sortDir: "desc" });
    await click(titleEl("View"));
    await hover(mi("Sort By"));
    expect(ticked(true)).toEqual(["Modified", "Descending", "Folders First"]);
    await render({ tweaks, sortKey: "type", sortDir: "asc" });
    expect(ticked(true)).toEqual(["Type / Extension", "Folders First"]);
  });

  it("the panel toggles tick what's shown", async () => {
    await act(async () => root.render(<Menubar onOpenPalette={() => {}} onCommand={onCommand} toggles={{ sidebarVisible: false, inspectorVisible: true, statusBarVisible: false }} />));
    await click(titleEl("View"));
    expect(ticked().filter(l => ["Sidebar", "Inspector", "Status Bar"].includes(l!))).toEqual(["Inspector"]);
  });

  it("leaves out what would do nothing now: the split commands unsplit, Copy as UNC off a network drive", async () => {
    const render = (hidden: ReadonlySet<string>, toggles: MenuToggleState = {}) =>
      act(async () => root.render(<Menubar onOpenPalette={() => {}} onCommand={onCommand} toggles={toggles} hidden={hidden} />));
    const subItems = () => [...host.querySelectorAll(".mi .dropdown .mi")].map(labelOf);
    await render(hiddenCommands({ split: false, unc: false }));
    await click(titleEl("View"));
    await hover(mi("Split"));
    // No separator left over a part with nothing in it.
    expect(subItems()).toEqual(["Split Side by Side", "Split Top and Bottom"]);
    expect(host.querySelectorAll(".mi .dropdown .sep, .mi .dropdown .menu-sep").length).toBe(0);

    // Split: they're all there, and Zoom Pane says whether it's on.
    await render(hiddenCommands({ split: true, unc: false }), { split: "row", paneZoom: true });
    await hover(mi("Split"));
    expect(subItems()).toEqual(["Split Side by Side", "Split Top and Bottom", "Focus Other Pane", "Zoom Pane", "Swap Panes", "Close Split"]);
    expect(ticked(true)).toEqual(["Split Side by Side", "Zoom Pane"]);
    await render(hiddenCommands({ split: true, unc: false }), { split: "row", paneZoom: false });
    await hover(mi("Split"));
    expect(ticked(true)).toEqual(["Split Side by Side"]);
  });

  it("Full Screen is ticked while the window is full screen", async () => {
    const render = (fullScreen: boolean) =>
      act(async () => root.render(<Menubar onOpenPalette={() => {}} onCommand={onCommand} toggles={{ fullScreen }} />));
    await render(true);
    await click(titleEl("View"));
    expect(ticked()).toContain("Full Screen");
    await render(false);
    expect(ticked()).not.toContain("Full Screen");
  });

  it("Display Mode ticks the saved mode, and what an old name became", async () => {
    await act(async () => root.render(<Menubar onOpenPalette={() => {}} onCommand={onCommand} />));
    await click(titleEl("View"));
    const modes = async (saved: string | null) => {
      if (saved === null) localStorage.removeItem("glasshouse.displayMode");
      else localStorage.setItem("glasshouse.displayMode", saved);
      // Closing and opening the submenu draws it again.
      await hover(mi("Layout"));
      await hover(mi("Display Mode"));
      return ticked(true);
    };
    try {
      expect(await modes(null)).toEqual(["Details (rows)"]);
      expect(await modes("Tiles")).toEqual(["Tiles"]);
      expect(await modes("Grid (thumbs)")).toEqual(["Grid"]);
      expect(await modes("Tree Flat")).toEqual(["Compact List"]);
      expect(await modes("no such mode")).toEqual(["Details (rows)"]);
    } finally {
      localStorage.removeItem("glasshouse.displayMode");
    }
    expect([...host.querySelectorAll(".mi .dropdown .mi")].map(labelOf)).toEqual([
      "Details (rows)", "Compact List", "Icons", "Tiles", "Grid", "Miller Columns (ranger)",
    ]);
  });
});

describe("the sort's ✓ in the context menu", () => {
  it("the empty area's Sort By ticks the active tab's sort", async () => {
    await act(async () => root.render(<ContextMenu items={CONTEXT_EMPTY} x={0} y={0} onClose={() => {}} toggles={{ sortKey: "git", sortDir: "asc" }} />));
    await hover(mi("Sort By"));
    expect(ticked(true)).toEqual(["Git Column"]);
  });

  it("without the toggles, nothing but the static hints", () => {
    const name = { kind: "item", label: "Name", check: true } as const;
    expect(resolveChecked(name, {}, "Sort By")).toBe(true);
    expect(resolveChecked(name, { sortKey: "size" }, "Sort By")).toBe(false);
    expect(resolveChecked({ kind: "item", label: "Size" }, { sortKey: "size" }, "Sort By")).toBe(true);
    // Only under Sort By: another menu's "Size" is not the sort.
    expect(resolveChecked({ kind: "item", label: "Size" }, { sortKey: "size" }, "Columns")).toBe(false);
  });
});

// ─── for screen readers ─────────────────────────────────────────────────────

/** What the focused container's aria-activedescendant names, or null. */
const activeOf = (el: Element | null) => {
  const id = el?.getAttribute("aria-activedescendant");
  return id ? document.getElementById(id) : null;
};
const nameOf = (el: Element | null) => el?.getAttribute("aria-label") ?? null;
/** Presses ↓ until `label` is highlighted in the innermost open list. */
async function downTo(label: string) {
  for (let i = 0; i < 40 && highlighted().at(-1) !== label; i++) await press("ArrowDown");
  expect(highlighted().at(-1)).toBe(label);
}

describe("the menubar for a screen reader", () => {
  it("is a named menubar of the titles only; the palette button and version sit beside it", async () => {
    await mountBar();
    const mb = bar();
    expect(host.querySelectorAll("[role=menubar]").length).toBe(1);
    expect(mb.getAttribute("aria-label")).toBe("Menu");
    expect([...mb.children].map(c => c.getAttribute("role"))).toEqual(TITLES.map(() => "menuitem"));
    expect([...mb.children].map(nameOf)).toEqual(TITLES);
    expect(mb.querySelector("button")).toBeNull();
    const palette = host.querySelector(".menubar-right button")!;
    expect(palette.getAttribute("aria-label")).toBe("Command palette (Ctrl+P)");
    expect(host.querySelector(".menubar")!.contains(palette)).toBe(true);
    // The classes the e2e suite and the site's demo find.
    expect(host.querySelectorAll(".menubar .menubar-item").length).toBe(TITLES.length);
  });

  it("gives each title its Alt letter as a key shortcut, and says it opens a menu", async () => {
    await mountBar();
    const keys = Object.fromEntries(TITLES.map(t => [t, titleEl(t).getAttribute("aria-keyshortcuts")]));
    expect(keys).toMatchObject({ File: "Alt+F", Edit: "Alt+E", View: "Alt+V", Go: "Alt+G", Git: "Alt+I", Terminal: "Alt+R" });
    for (const t of TITLES) {
      expect(titleEl(t).getAttribute("aria-haspopup")).toBe("menu");
      expect(titleEl(t).getAttribute("aria-expanded")).toBe("false");
    }
  });

  it("names the highlighted title, then the item, as the keys move; Esc goes back to the title", async () => {
    await mountBar();
    expect(bar().hasAttribute("aria-activedescendant")).toBe(false);
    await press("F10");
    expect(activeOf(bar())).toBe(titleEl(TITLES[0]));
    await press("ArrowRight");
    expect(activeOf(bar())).toBe(titleEl(TITLES[1]));
    await press("ArrowDown");
    expect(titleEl(TITLES[1]).getAttribute("aria-expanded")).toBe("true");
    expect(activeOf(bar())).toBe(mi(firstLabel(TITLES[1])));
    expect(activeOf(bar())?.classList.contains("hover")).toBe(true);
    await press("ArrowDown");
    expect(activeOf(bar())).toBe(host.querySelector(".mi.hover"));
    // Esc closes the menu and names the title; a second Esc leaves.
    await press("Escape");
    expect(activeOf(bar())).toBe(host.querySelector(".menubar-item.hot"));
    expect(activeOf(bar())).toBe(titleEl(TITLES[1]));
    await press("Escape");
    expect(bar().hasAttribute("aria-activedescendant")).toBe(false);
  });

  it("goes into a submenu and back out with the item named at each step", async () => {
    await mountBar();
    await altLetter("v");
    await downTo("Sort By");
    expect(nameOf(activeOf(bar()))).toBe("Sort By");
    expect(activeOf(bar())?.getAttribute("aria-expanded")).toBe("false");
    await press("ArrowRight");
    const inner = activeOf(bar());
    expect(nameOf(inner)).toBe("Name");
    expect(inner?.parentElement?.closest("[role=menu]")?.getAttribute("aria-label")).toBe("Sort By");
    expect(mi("Sort By").getAttribute("aria-expanded")).toBe("true");
    await press("ArrowDown");
    expect(nameOf(activeOf(bar()))).toBe("Size");
    await press("Escape");
    expect(nameOf(activeOf(bar()))).toBe("Sort By");
    await press("Escape");
    expect(activeOf(bar())).toBe(titleEl("View"));
  });

  it("a menu opened by a click names its title until an item is highlighted; a submenu the pointer opened names its item", async () => {
    await mountBar();
    await click(titleEl("View"));
    expect(activeOf(bar())).toBe(titleEl("View"));
    await hover(mi("Sort By"));
    expect(highlighted()).toEqual(["Sort By"]);
    expect(nameOf(activeOf(bar()))).toBe("Sort By");
    await hover(mi("Modified"));
    expect(nameOf(activeOf(bar()))).toBe("Modified");
    // Another title under the pointer: its menu opens, its title is named.
    await hover(titleEl("Go"));
    expect(activeOf(bar())).toBe(titleEl("Go"));
  });

  it("marks the settings as checkboxes and the one-of-a-set items as radios, with their state", async () => {
    const tweaks = { hidden: true, showExtensions: false } as TweakState;
    await act(async () => root.render(<Menubar onOpenPalette={() => {}} onCommand={onCommand} toggles={{ tweaks, sortKey: "size", sortDir: "desc", sidebarVisible: false }} />));
    await click(titleEl("View"));
    const state = (label: string) => [mi(label).getAttribute("role"), mi(label).getAttribute("aria-checked")];
    expect(state("Show Hidden Files")).toEqual(["menuitemcheckbox", "true"]);
    expect(state("Show File Extensions")).toEqual(["menuitemcheckbox", "false"]);
    expect(state("Sidebar")).toEqual(["menuitemcheckbox", "false"]);
    expect(state("Full Screen")).toEqual(["menuitemcheckbox", "false"]);
    expect(state("Zoom In")).toEqual(["menuitem", null]);
    expect(state("Sort By")).toEqual(["menuitem", null]);
    await hover(mi("Sort By"));
    expect(state("Name")).toEqual(["menuitemradio", "false"]);
    expect(state("Size")).toEqual(["menuitemradio", "true"]);
    expect(state("Descending")).toEqual(["menuitemcheckbox", "true"]);
    await hover(mi("Display Mode"));
    const modes = [...host.querySelectorAll(".mi .dropdown .mi")];
    expect(new Set(modes.map(m => m.getAttribute("role")))).toEqual(new Set(["menuitemradio"]));
    expect(modes.filter(m => m.getAttribute("aria-checked") === "true").length).toBe(1);
  });

  it("names items in words: the label and shortcut, no glyphs; the icon and arrow are hidden", async () => {
    await mountBar();
    await click(titleEl("View"));
    expect(nameOf(mi("Sidebar"))).toBe("Sidebar, Ctrl+B");
    expect(nameOf(mi("Sort By"))).toBe("Sort By");
    for (const m of host.querySelectorAll(".mi")) {
      expect(m.querySelector(":scope > .ic")!.getAttribute("aria-hidden")).toBe("true");
      expect(m.querySelector(":scope > .chev")!.getAttribute("aria-hidden")).toBe("true");
    }
    expect(host.querySelector(".dropdown")!.getAttribute("aria-label")).toBe("View");
    expect(itemName({ kind: "item", label: "Status", kb: "Ctrl+G S" })).toBe("Status, Ctrl+G then S");
    expect(itemName({ kind: "item", label: "* main", action: "git-branch:main" })).toBe("main, current branch");
    expect(itemName({ kind: "item", label: "  dev", action: "git-branch:dev" })).toBe("dev");
  });
});

describe("a context menu for a screen reader", () => {
  it("opened from the keyboard names its first item, and follows the keys into a submenu", async () => {
    await act(async () => root.render(<CtxHost keyboard />));
    const menu = ctxMenu()!;
    expect(menu.getAttribute("role")).toBe("menu");
    expect(nameOf(activeOf(menu))).toBe("Open");
    await press("End");
    expect(nameOf(activeOf(menu))).toBe("Rename");
    await press("ArrowUp");
    await press("ArrowRight");
    expect(nameOf(activeOf(menu))).toBe("Desktop");
    await press("ArrowLeft");
    expect(nameOf(activeOf(menu))).toBe("Send to");
  });

  it("opened by the mouse names nothing until something is highlighted", async () => {
    await act(async () => root.render(<CtxHost />));
    expect(ctxMenu()!.hasAttribute("aria-activedescendant")).toBe(false);
    await press("ArrowDown");
    expect(nameOf(activeOf(ctxMenu()))).toBe("Open");
  });

  it("puts a group label's items in a named group, and shows `check` items as checkboxes", async () => {
    const items: MenuItemDef[] = [
      { kind: "item", label: "Show Files", check: false },
      { kind: "item", label: "Pinned Only", check: true },
      { kind: "sep" },
      { kind: "grouplabel", label: "PINNED" },
      item("Home"),
      item("Projects"),
      { kind: "sep" },
      item("Manage"),
    ];
    await act(async () => root.render(<CtxHost keyboard items={items} />));
    const menu = ctxMenu()!;
    expect([...menu.children].map(c => c.getAttribute("role")))
      .toEqual(["menuitemcheckbox", "menuitemcheckbox", "separator", "group", "separator", "menuitem"]);
    const group = menu.querySelector("[role=group]")!;
    expect(group.getAttribute("aria-label")).toBe("Pinned");
    expect(group.querySelector(".group-label")!.getAttribute("aria-hidden")).toBe("true");
    expect([...group.querySelectorAll("[role=menuitem]")].map(nameOf)).toEqual(["Home", "Projects"]);
    expect([...menu.querySelectorAll("[role=menuitemcheckbox]")].map(m => m.getAttribute("aria-checked"))).toEqual(["false", "true"]);
    // The keys walk through the group as before.
    await press("ArrowDown");
    await press("ArrowDown");
    expect(nameOf(activeOf(menu))).toBe("Home");
    await press("ArrowDown");
    await press("ArrowDown");
    expect(nameOf(activeOf(menu))).toBe("Manage");
  });
});

// ─── lists that arrive while the menu is open ──────────────────────────────

/** A load that ends when the test says. */
function heldBack<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>(r => { resolve = r; });
  return { promise, resolve };
}
const sshHost = (label: string): ShellProfile => ({ id: `ssh:${label}`, label, kind: "ssh", exec: "ssh", args: [label] });
/** Ends a held-back load and lets the menu take the list. */
const arrive = <T,>(load: { resolve: (v: T) => void }, v: T) => act(async () => {
  load.resolve(v);
  await new Promise(r => setTimeout(r, 0));
});
const shown = () => [...host.querySelectorAll(".mi")].map(labelOf);
// Go's shape: the SSH hosts load as the menu opens, above Trash.
const WITH_HOSTS: MenuItemDef[] = [
  item("Open"),
  { kind: "dynamic", source: "ssh-hosts" },
  { kind: "sep" },
  item("Trash"),
  item("Previous Location"),
];

describe("a menu whose list arrives while it's open", () => {
  it("keeps the keyboard highlight on its item as entries arrive above it, and Enter runs that item", async () => {
    const hosts = heldBack<ShellProfile[]>();
    loads.profiles = () => hosts.promise;
    await act(async () => root.render(<CtxHost keyboard items={WITH_HOSTS} />));
    await press("End");
    await press("ArrowUp");
    expect(highlighted()).toEqual(["Trash"]);
    const node = mi("Trash");
    await arrive(hosts, [sshHost("alpha"), sshHost("beta"), sshHost("gamma")]);
    expect(shown()).toEqual(["Open", "alpha", "beta", "gamma", "Trash", "Previous Location"]);
    expect(highlighted()).toEqual(["Trash"]);
    // The same node still shows Trash, and the menu names it.
    expect(mi("Trash")).toBe(node);
    expect(ctxMenu()!.getAttribute("aria-activedescendant")).toBe(node.id);
    await press("Enter");
    expect(onCommand).toHaveBeenCalledTimes(1);
    expect(onCommand).toHaveBeenCalledWith("Trash");
  });

  it("keeps a highlight the pointer set", async () => {
    const hosts = heldBack<ShellProfile[]>();
    loads.profiles = () => hosts.promise;
    await act(async () => root.render(<CtxHost items={WITH_HOSTS} />));
    const node = mi("Trash");
    await hover(node);
    expect(highlighted()).toEqual(["Trash"]);
    await arrive(hosts, [sshHost("alpha"), sshHost("beta")]);
    expect(highlighted()).toEqual(["Trash"]);
    expect(mi("Trash")).toBe(node);
    expect(node.classList.contains("hover")).toBe(true);
    await press("Enter");
    expect(onCommand).toHaveBeenCalledWith("Trash");
  });

  it("keeps each item in its node, and a group in its node", async () => {
    const hosts = heldBack<ShellProfile[]>();
    const pins = heldBack<string[]>();
    loads.profiles = () => hosts.promise;
    loads.pins = () => pins.promise;
    const items: MenuItemDef[] = [
      { kind: "dynamic", source: "ssh-hosts" },
      item("Manage"),
      { kind: "grouplabel", label: "PINNED" },
      { kind: "dynamic", source: "bookmarks-pinned" },
      { kind: "grouplabel", label: "LATER" },
      item("Last"),
    ];
    await act(async () => root.render(<CtxHost items={items} />));
    const manage = mi("Manage");
    const last = mi("Last");
    const group = () => ctxMenu()!.querySelector("[role=group][aria-label=Later]");
    const later = group();
    expect(later).toBeTruthy();
    await act(async () => { hosts.resolve([sshHost("alpha")]); });
    await arrive(pins, ["/home/u/a", "/home/u/b"]);
    expect(shown()).toEqual(["alpha", "Manage", "/home/u/a", "/home/u/b", "Last"]);
    expect(mi("Manage")).toBe(manage);
    expect(mi("Last")).toBe(last);
    expect(group()).toBe(later);
  });

  it("in the menubar: Go's Trash stays highlighted when the SSH hosts come back empty", async () => {
    const hosts = heldBack<ShellProfile[]>();
    loads.profiles = () => hosts.promise;
    await mountBar();
    await altLetter("g");
    expect(openTitle()).toBe("Go");
    await press("t");
    expect(highlighted()).toEqual(["Trash"]);
    const node = mi("Trash");
    // No hosts: the list loses the placeholder above Trash.
    await arrive(hosts, []);
    expect(highlighted()).toEqual(["Trash"]);
    expect(mi("Trash")).toBe(node);
    expect(bar().getAttribute("aria-activedescendant")).toBe(node.id);
    await press("Enter");
    expect(onCommand).toHaveBeenCalledWith("Trash");
  });

  it("in the menubar: Go's Trash stays highlighted when SSH hosts arrive above it", async () => {
    const hosts = heldBack<ShellProfile[]>();
    loads.profiles = () => hosts.promise;
    await mountBar();
    await altLetter("g");
    await press("t");
    const node = mi("Trash");
    await arrive(hosts, [sshHost("alpha"), sshHost("beta")]);
    expect(mi("alpha")).toBeTruthy();
    expect(highlighted()).toEqual(["Trash"]);
    expect(mi("Trash")).toBe(node);
    await press("ArrowDown");
    expect(highlighted()).toEqual(["Previous Location"]);
    await press("ArrowUp");
    await press("Enter");
    expect(onCommand).toHaveBeenCalledWith("Trash");
  });

  it("a new set of items (another right-click) starts on its own first item", async () => {
    const first: MenuItemDef[] = [item("One"), item("Two"), item("Three")];
    const second: MenuItemDef[] = [item("Alpha"), item("Beta")];
    const close = () => {};
    await act(async () => root.render(<ContextMenu items={first} x={10} y={10} keyboard onClose={close} onCommand={onCommand} />));
    await press("ArrowDown");
    expect(highlighted()).toEqual(["Two"]);
    await act(async () => root.render(<ContextMenu items={second} x={10} y={10} keyboard onClose={close} onCommand={onCommand} />));
    expect(highlighted()).toEqual(["Alpha"]);
    expect(shown()).toEqual(["Alpha", "Beta"]);
  });
});
