import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  CONTEXT_BREADCRUMB,
  CONTEXT_EMPTY,
  CONTEXT_FILE,
  CONTEXT_SIDEBAR,
  CONTEXT_SIDEBAR_DRIVE,
  CONTEXT_SIDEBAR_FOLDER,
  CONTEXT_SIDEBAR_REMOTE,
  CONTEXT_TAB,
  GIT_CHORDS,
  MENUS,
  MUTATING_LABELS,
  PALETTE_ONLY,
  SPLIT_ONLY,
  THEMES,
  hiddenCommands,
  visibleItems,
  type MenuItemDef,
} from "./data";

const TREES: MenuItemDef[][] = [
  ...Object.values(MENUS),
  CONTEXT_FILE,
  CONTEXT_SIDEBAR,
  CONTEXT_SIDEBAR_FOLDER,
  CONTEXT_SIDEBAR_DRIVE,
  CONTEXT_SIDEBAR_REMOTE,
  CONTEXT_TAB,
  CONTEXT_BREADCRUMB,
  CONTEXT_EMPTY,
  PALETTE_ONLY,
];

function items(list: MenuItemDef[]): Array<Extract<MenuItemDef, { kind: "item" }>> {
  return list.flatMap(it =>
    it.kind === "item" ? [it] : it.kind === "sub" ? items(it.children) : [],
  );
}

const ALL_ITEMS = TREES.flatMap(items);
const DISPATCHABLE = new Set(ALL_ITEMS.map(it => it.action ?? it.label));

describe("MUTATING_LABELS", () => {
  it("covers the selection-writing ops", () => {
    for (const label of [
      // Edit / keyboard
      "Cut", "Copy", "Rename", "Bulk Rename…", "Move to Trash", "Delete Permanently",
      "Shred…", "Paste Text into Filename", "Duplicate", "Move to…",
      // Tools
      "Batch Permissions…", "Change Owner (chown)…", "Run Script on Selection…",
      "Zip (.zip)", "Tar + gzip (.tar.gz)", "Tar + zstd (.tar.zst)", "7-zip (.7z)",
      "ZIP (bundled)", "ZIP (each individually)", "TAR.GZ", "7-Zip",
      "Extract Here", "Extract to Folder…",
      // Git
      "Stage Selected", "Unstage Selected", "Discard Changes",
      "Git: Stage", "Git: Unstage", "Git: Discard changes",
      // dispatched from code (Inspector compress chip)
      "Compress to ZIP…",
    ]) {
      expect(MUTATING_LABELS, label).toContain(label);
    }
  });

  it("contains only labels that something actually dispatches", () => {
    for (const label of MUTATING_LABELS) {
      if (label === "Compress to ZIP…") continue; // code-dispatched, see data.ts
      expect(DISPATCHABLE, label).toContain(label);
    }
  });

  it("drops the old misspelled labels", () => {
    // "Shred (srm)" was the item's name until it stopped naming a tool it
    // never ran.
    for (const label of ["Batch Rename…", "Shred (srm)", "Compress to Zip", "Compress to Zip…"]) {
      expect(MUTATING_LABELS).not.toContain(label);
    }
  });

  it("leaves read-only and clipboard-sourced ops alone", () => {
    for (const label of [
      "Open", "Copy Path", "Properties", "Checksum SHA256", "Blame Selected",
      "Paste", "Paste as Link (symlink)", "Paste as Hard Link",
    ]) {
      expect(MUTATING_LABELS).not.toContain(label);
    }
  });
});

describe("GIT_CHORDS", () => {
  it("maps every Ctrl+G hint in the Git menu", () => {
    expect(GIT_CHORDS).toEqual({
      s: "Status",
      a: "Stage Selected",
      c: "Commit…",
      p: "Pull",
    });
  });
});

describe("shortcut hints", () => {
  it("only the palette toggle advertises Ctrl+P", () => {
    expect(ALL_ITEMS.filter(it => it.kb === "Ctrl+P").map(it => it.label)).toEqual(["Command Palette"]);
  });

  it("nothing advertises F6, which cycles panes", () => {
    expect(ALL_ITEMS.filter(it => it.kb === "F6").map(it => it.label)).toEqual([]);
  });
});

describe("THEMES", () => {
  it("lists exactly the [data-theme] blocks in themes.css", () => {
    // Read from disk: vitest stubs CSS imports, ?raw included.
    const themesCss = readFileSync(new URL("./styles/themes.css", import.meta.url), "utf8");
    const inCss = new Set([...themesCss.matchAll(/\[data-theme="([^"]+)"\]/g)].map(m => m[1]));
    expect(new Set(THEMES)).toEqual(inCss);
    expect(new Set(THEMES).size).toBe(THEMES.length);
  });
});

describe("commands left out in the window's present state", () => {
  const dispatched = (list: MenuItemDef[]) => items(list).map(it => it.action ?? it.label);
  const unsplit = hiddenCommands({ split: false, unc: false });

  it("unsplit: every command that needs the other pane; split: none of them", () => {
    expect([...unsplit].sort()).toEqual([...SPLIT_ONLY, "Copy as UNC"].sort());
    expect([...hiddenCommands({ split: true, unc: true })]).toEqual([]);
    expect([...hiddenCommands({ split: true, unc: false })]).toEqual(["Copy as UNC"]);
    // Each one is a command a menu really has.
    for (const label of SPLIT_ONLY) expect(DISPATCHABLE, label).toContain(label);
  });

  it("goes from the menu bar, at any depth, with the separator it leaves behind", () => {
    const view = visibleItems(MENUS.View, unsplit);
    const split = view.find(it => it.kind === "sub" && it.label === "Split");
    expect(split?.kind === "sub" && split.children.map(it => (it.kind === "item" ? it.label : it.kind))).toEqual([
      "Split Side by Side", "Split Top and Bottom",
    ]);
    for (const label of unsplit) expect(dispatched(view), label).not.toContain(label);
    // The menu itself is untouched: split, everything is back.
    expect(dispatched(MENUS.View)).toEqual(expect.arrayContaining(["Focus Other Pane", "Zoom Pane", "Swap Panes", "Close Split"]));
  });

  it("goes from the file menu's Copy to / Move to Other Pane, and not from the tab menu's Move to Other Pane", () => {
    const file = dispatched(visibleItems(CONTEXT_FILE, unsplit));
    expect(file).not.toContain("Copy to Other Pane");
    expect(file).not.toContain("Move to Other Pane");
    expect(dispatched(CONTEXT_FILE)).toEqual(expect.arrayContaining(["Copy to Other Pane", "Move to Other Pane"]));
    // The tab's item sends "Move Tab to Other Pane", which splits an unsplit
    // window: it stays, though its label is the same.
    const tab = visibleItems(CONTEXT_TAB, unsplit);
    expect(tab).toBe(CONTEXT_TAB);
    expect(items(tab).some(it => it.label === "Move to Other Pane")).toBe(true);
  });

  it("gives back the same array when nothing goes, so a menu that didn't change isn't drawn again", () => {
    expect(visibleItems(MENUS.Git, unsplit)).toBe(MENUS.Git);
    expect(visibleItems(MENUS.View, new Set())).toBe(MENUS.View);
    expect(visibleItems(MENUS.View, unsplit)).not.toBe(MENUS.View);
  });

  it("drops a submenu left with nothing in it, and tidies the separators", () => {
    const it0 = (label: string): MenuItemDef => ({ kind: "item", label });
    const menu: MenuItemDef[] = [
      it0("A"), { kind: "sep" },
      { kind: "sub", label: "Panes", children: [it0("Zoom Pane"), { kind: "sep" }, it0("Swap Panes")] },
      { kind: "sep" }, it0("B"), { kind: "sep" }, it0("Close Split"),
    ];
    expect(visibleItems(menu, unsplit)).toEqual([it0("A"), { kind: "sep" }, it0("B")]);
  });

  it("leaves a dynamic list's rows alone, whatever they're called", () => {
    const row: MenuItemDef = { kind: "item", label: "Zoom Pane", payload: { type: "open-path", path: "/Zoom Pane" } };
    expect(visibleItems([row], unsplit)).toEqual([row]);
  });
});

describe("the cut commands", () => {
  it("are in no menu, context menu or palette list", () => {
    const names = new Set(ALL_ITEMS.flatMap(it => [it.label, it.action ?? it.label]));
    for (const gone of [
      "Clipboard Stack", "File Queue", "Expand Selection to Folder", "Tree Flat", "Grid (thumbs)",
      "New Private Session", "Switch Theme →", "Find File by Name (fuzzy)", "Select by Tag →", "Select by Extension →",
    ]) expect(names, gone).not.toContain(gone);
  });

  it("Zoom Pane is where the other split commands are, not in the Terminal menu", () => {
    expect(items(MENUS.Terminal).map(it => it.label)).not.toContain("Zoom Pane");
    expect(items(MENUS.View).map(it => it.label)).toContain("Zoom Pane");
  });
});
