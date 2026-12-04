import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CONTEXT_BREADCRUMB,
  CONTEXT_EMPTY,
  CONTEXT_FILE,
  CONTEXT_SIDEBAR,
  CONTEXT_SIDEBAR_DRIVE,
  CONTEXT_SIDEBAR_FOLDER,
  CONTEXT_SIDEBAR_REMOTE,
  CONTEXT_TAB,
  MENUS,
  PALETTE_ONLY,
  stripForPlatform,
  type MenuItemDef,
} from "./data";
import { IS_WINDOWS } from "./platform";

const item = (label: string, action?: string): MenuItemDef =>
  action ? { kind: "item", label, action } : { kind: "item", label };
const sep: MenuItemDef = { kind: "sep" };
const sub = (label: string, children: MenuItemDef[]): MenuItemDef => ({ kind: "sub", label, children });

function labels(list: MenuItemDef[]): string[] {
  return list.map(it =>
    it.kind === "sep" ? "—" : it.kind === "sub" ? `${it.label}[${labels(it.children).join(",")}]` : "label" in it ? it.label : it.kind,
  );
}

const WIN_ONLY = ["Copy Path (WSL)", "Copy as WSL Path", "Copy as UNC", "Go to WSL Distro…", "Paste as Shortcut", "Verify Signature…"];
const UNIX_ONLY = ["Batch Permissions…", "Change Owner (chown)…", "Script (.sh)", "Root  /"];

function walk(list: MenuItemDef[], visit: (list: MenuItemDef[]) => void): void {
  visit(list);
  for (const it of list) if (it.kind === "sub") walk(it.children, visit);
}

/** Every label and dispatched command in the trees, at any depth. */
function everyName(trees: Record<string, MenuItemDef[]>): Set<string> {
  const out = new Set<string>();
  for (const tree of Object.values(trees)) {
    walk(tree, list => {
      for (const it of list) {
        if (it.kind !== "item" && it.kind !== "sub") continue;
        out.add(it.label);
        if (it.kind === "item" && it.action) out.add(it.action);
      }
    });
  }
  return out;
}

function expectTidy(trees: Record<string, MenuItemDef[]>): void {
  for (const [name, tree] of Object.entries(trees)) {
    walk(tree, list => {
      list.forEach((it, i) => {
        if (it.kind === "sep") {
          expect(i, `${name}: leading/trailing separator`).toBeGreaterThan(0);
          expect(i, `${name}: leading/trailing separator`).toBeLessThan(list.length - 1);
          expect(list[i - 1].kind, `${name}: doubled separator`).not.toBe("sep");
        }
        if (it.kind === "sub") expect(it.children.length, `${name}: ${it.label}`).toBeGreaterThan(0);
      });
    });
  }
}

describe("stripForPlatform, off Windows", () => {
  it("removes Windows-only items at any depth", () => {
    const menu = [item("Open"), item("Copy as UNC"), sub("Copy →", [item("Copy Path"), item("Copy as WSL Path")])];
    stripForPlatform(menu, false);
    expect(labels(menu)).toEqual(["Open", "Copy →[Copy Path]"]);
  });

  it("keeps what only Unix has", () => {
    const menu = [item("Batch Permissions…"), item("Change Owner (chown)…"), sub("New", [item("Folder"), item("Script (.sh)")]), item("Root  /")];
    stripForPlatform(menu, false);
    expect(labels(menu)).toEqual(["Batch Permissions…", "Change Owner (chown)…", "New[Folder,Script (.sh)]", "Root  /"]);
  });

  it("renames Explorer wording but keeps dispatching the original label", () => {
    const menu = [item("Reveal in Explorer"), item("Move to Trash")];
    stripForPlatform(menu, false);
    expect(menu).toEqual([{ kind: "item", label: "Reveal in File Manager", action: "Reveal in Explorer" }, item("Move to Trash")]);
    // An item that already has an action keeps it untouched.
    const routed = [item("Reveal in Explorer", "Something Else")];
    stripForPlatform(routed, false);
    expect(routed).toEqual([{ kind: "item", label: "Reveal in Explorer", action: "Something Else" }]);
  });

  it("drops separators left leading, trailing or doubled", () => {
    const menu = [
      item("Paste as Shortcut"), sep,
      item("A"), sep, item("Verify Signature…"), sep, item("B"),
      sep, item("Go to WSL Distro…"),
    ];
    stripForPlatform(menu, false);
    expect(labels(menu)).toEqual(["A", "—", "B"]);
    const onlySeps = [sep, item("Copy as UNC"), sep];
    stripForPlatform(onlySeps, false);
    expect(onlySeps).toEqual([]);
  });

  it("is idempotent", () => {
    const menu = [item("A"), sep, item("Reveal in Explorer"), sub("S", [item("Copy as UNC"), item("B")])];
    stripForPlatform(menu, false);
    const once = structuredClone(menu);
    stripForPlatform(menu, false);
    expect(menu).toEqual(once);
  });
});

describe("stripForPlatform, on Windows", () => {
  it("removes Unix-only items at any depth and keeps Windows's own", () => {
    const menu = [
      item("Copy as UNC"), item("Batch Permissions…"), item("Change Owner (chown)…"),
      sub("New", [item("Folder"), item("Script (.sh)")]),
      sub("Go", [item("Home"), item("Root  /")]),
      item("Reveal in Explorer"),
    ];
    stripForPlatform(menu, true);
    expect(labels(menu)).toEqual(["Copy as UNC", "New[Folder]", "Go[Home]", "Reveal in Explorer"]);
  });

  it("says Recycle Bin, and still dispatches the Trash commands", () => {
    const menu = [item("Move to Trash"), item("Trash"), item("Empty Trash")];
    stripForPlatform(menu, true);
    expect(menu).toEqual([
      { kind: "item", label: "Move to Recycle Bin", action: "Move to Trash" },
      { kind: "item", label: "Recycle Bin", action: "Trash" },
      item("Empty Trash"),
    ]);
  });

  it("drops the separators a removal leaves, and is idempotent", () => {
    const menu = [item("Batch Permissions…"), sep, item("A"), sep, item("Change Owner (chown)…"), sep, item("B"), sep, item("Root  /")];
    stripForPlatform(menu, true);
    expect(labels(menu)).toEqual(["A", "—", "B"]);
    const once = structuredClone(menu);
    stripForPlatform(menu, true);
    expect(menu).toEqual(once);
  });
});

describe.skipIf(IS_WINDOWS)("menus off Windows", () => {
  const TREES: Record<string, MenuItemDef[]> = {
    ...Object.fromEntries(Object.entries(MENUS).map(([k, v]) => [`menu ${k}`, v])),
    CONTEXT_FILE, CONTEXT_SIDEBAR, CONTEXT_SIDEBAR_FOLDER,
    CONTEXT_SIDEBAR_DRIVE, CONTEXT_SIDEBAR_REMOTE, CONTEXT_TAB, CONTEXT_BREADCRUMB, CONTEXT_EMPTY, PALETTE_ONLY,
  };

  it("were stripped when data.ts loaded", () => {
    const names = everyName(TREES);
    for (const gone of WIN_ONLY) expect(names, gone).not.toContain(gone);
    for (const [name, tree] of Object.entries(TREES)) {
      walk(tree, list => {
        for (const it of list) if (it.kind === "item" || it.kind === "sub") expect(it.label, name).not.toBe("Reveal in Explorer");
      });
    }
    // What only Unix has is all still there.
    for (const kept of UNIX_ONLY) expect(names, kept).toContain(kept);
  });

  it("have no stray separators or empty submenus", () => {
    expectTidy(TREES);
  });
});

// The same module as a Windows WebView loads it (platform.ts reads the user
// agent): the menus, the palette, the keys and the cheatsheet all come from
// the stripped trees.
describe("menus on Windows", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  async function loadAsWindows() {
    vi.resetModules();
    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Edg/131.0.0.0" });
    const data = await import("./data");
    const palette = await import("./palette");
    const keymap = await import("./keymap");
    const trees: Record<string, MenuItemDef[]> = {
      ...Object.fromEntries(Object.entries(data.MENUS).map(([k, v]) => [`menu ${k}`, v])),
      CONTEXT_FILE: data.CONTEXT_FILE, CONTEXT_SIDEBAR: data.CONTEXT_SIDEBAR, CONTEXT_SIDEBAR_FOLDER: data.CONTEXT_SIDEBAR_FOLDER,
      CONTEXT_SIDEBAR_FILE: data.CONTEXT_SIDEBAR_FILE, CONTEXT_SIDEBAR_DRIVE: data.CONTEXT_SIDEBAR_DRIVE,
      CONTEXT_SIDEBAR_REMOTE: data.CONTEXT_SIDEBAR_REMOTE, CONTEXT_TAB: data.CONTEXT_TAB,
      CONTEXT_BREADCRUMB: data.CONTEXT_BREADCRUMB, CONTEXT_EMPTY: data.CONTEXT_EMPTY, PALETTE_ONLY: data.PALETTE_ONLY,
    };
    return { data, palette, keymap, trees };
  }

  it("have none of the Unix-only items, in the menu bar or any context menu", async () => {
    const { trees } = await loadAsWindows();
    const names = everyName(trees);
    for (const gone of UNIX_ONLY) expect(names, gone).not.toContain(gone);
    // Windows's own are all still there, and Explorer keeps its name.
    for (const kept of [...WIN_ONLY, "Reveal in Explorer"]) expect(names, kept).toContain(kept);
    expectTidy(trees);
  });

  it("say Recycle Bin wherever the other platforms say Trash", async () => {
    const { trees } = await loadAsWindows();
    for (const [name, tree] of Object.entries(trees)) {
      walk(tree, list => {
        for (const it of list) {
          if (it.kind !== "item") continue;
          expect(it.label, name).not.toBe("Move to Trash");
          expect(it.label, name).not.toBe("Trash");
          if (it.label === "Move to Recycle Bin") expect(it.action).toBe("Move to Trash");
        }
      });
    }
    expect(everyName(trees)).toContain("Move to Recycle Bin");
  });

  it("leave them out of the palette", async () => {
    const { palette } = await loadAsWindows();
    const sends = palette.PALETTE_ENTRIES.map(e => e.send);
    const shown = palette.PALETTE_ENTRIES.flatMap(e => e.names.map(n => n.label));
    for (const gone of UNIX_ONLY) {
      expect(sends, gone).not.toContain(gone);
      expect(shown, gone).not.toContain(gone);
    }
    expect(sends).toContain("Copy as UNC");
  });

  it("leave their keys unbound, and off the cheatsheet", async () => {
    const { keymap } = await loadAsWindows();
    expect(keymap.KEYMAP.some(b => b.send === "Batch Permissions…")).toBe(false);
    expect(keymap.CHEATSHEET.some(c => /permission|chown/i.test(c.label))).toBe(false);
    // Off Windows the key is bound.
    vi.unstubAllGlobals();
    vi.resetModules();
    const here = await import("./keymap");
    expect(here.KEYMAP.some(b => b.send === "Batch Permissions…")).toBe(true);
  });
});
