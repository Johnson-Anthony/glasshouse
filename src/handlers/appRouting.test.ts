import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Drive, FileEntry } from "../api";
import * as api from "../api";
import { cmdState, type ContextTarget } from "../commandState";
import {
  CONTEXT_BREADCRUMB, CONTEXT_SIDEBAR, CONTEXT_SIDEBAR_DRIVE, CONTEXT_SIDEBAR_FILE, CONTEXT_SIDEBAR_FOLDER,
  CONTEXT_SIDEBAR_REMOTE, CONTEXT_TAB, type MenuItemDef,
} from "../data";
import { BackendError } from "../errors";
import { undoStack, type UseTabResult } from "../state";
import { COMMAND_CHAIN, HANDLERS, type AppCommands, type Handler, type HandlerCtx } from "./index";
import { appHandler } from "./app";
import { deleteConfirmText, fileOpsHandler } from "./fileOps";
import { targetHandler } from "./target";
import { archiveGate } from "./archiveGate";

// The handlers moved out of App.tsx, routed the way App's router does. Every
// backend call is a no-op mock and dialogs answer like a user who cancels.
vi.mock("../api");
const dialogs = vi.hoisted(() => ({
  showPrompt: vi.fn(async (): Promise<string | null> => null),
  showAlert: vi.fn(async () => {}),
  showConfirm: vi.fn(async () => false),
  showChoice: vi.fn(async (): Promise<string | null> => null),
  showToast: vi.fn(),
}));
vi.mock("../dialogs/DialogHost", () => ({ dialogs }));

function entry(name: string, extra: Partial<FileEntry> = {}): FileEntry {
  return { name, path: `/w/${name}`, kind: "text", size: 1, modified_ms: 0, hidden: false, ext: "", is_symlink: false, lossy: false, git: null, ...extra } as FileEntry;
}

const device = (over: Partial<Drive>): Drive => ({
  letter: "/run/media/ann/STICK", label: "STICK", total: 16e9, free: 4e9, fs: "vfat", id: "/org/freedesktop/UDisks2/block_devices/sdb1",
  kind: "removable", mounted: true, can_mount: false, can_unmount: true, can_eject: true, ...over,
});
const STICK = device({});
const UNMOUNTED = device({ letter: "", label: "DATA", id: "/org/freedesktop/UDisks2/block_devices/sdc1", mounted: false, can_mount: true, can_unmount: false });

/** ctx.app with plain values for its state and a vi.fn for every function. */
function appCommands(over: Record<string, unknown> = {}): AppCommands {
  const values: Record<string, unknown> = {
    activeTab: 0, pins: ["/w"], savedRemotes: [{ host: "example.com", label: "ex" }], tagStore: {},
    state: { theme: "tokyo-night", hidden: false }, ...over,
  };
  const fns = new Map<string, ReturnType<typeof vi.fn>>();
  return new Proxy({}, {
    get: (_t, k: string) => k in values ? values[k] : (fns.get(k) ?? fns.set(k, vi.fn()).get(k)),
  }) as AppCommands;
}

function makeCtx(entries: FileEntry[] | null, selected: number[] = [], app: Record<string, unknown> = {}): HandlerCtx {
  const handle = entries && ({
    state: { path: "/w", entries, selected, private: false },
    actions: new Proxy({}, { get: () => vi.fn() }),
  } as unknown as UseTabResult);
  const selectedPaths = entries ? selected.map(i => entries[i].path) : [];
  return {
    activeHandle: handle ?? undefined,
    cwd: "/w",
    selectedPaths,
    firstPath: selectedPaths[0],
    firstEntry: entries && selected.length ? entries[selected[0]] : undefined,
    visibleRows: () => (entries ?? []).map((_, i) => i),
    dispatch: vi.fn(), toggleSidebar: vi.fn(), pinPath: vi.fn(), tabs: [{}], activeTab: 0,
    setActiveTab: vi.fn(), setBlame: vi.fn(), refresh: vi.fn(),
    app: appCommands(app),
  };
}

/** App's router: plain booleans synchronously, promises awaited; a throw
 *  means the handler took the label (App reports the error and stops). */
async function owner(label: string, ctx: HandlerCtx): Promise<Handler | null> {
  for (const h of COMMAND_CHAIN) {
    try {
      const r = h(label, ctx);
      if (typeof r === "boolean" ? r : await r) return h;
    } catch {
      return h;
    }
  }
  return null;
}

const caseLabels = (file: string) =>
  [...readFileSync(new URL(`./${file}.ts`, import.meta.url), "utf8").matchAll(/^\s*case "([^"]+)":/gm)].map(m => m[1]);

beforeEach(() => {
  vi.clearAllMocks();
  // Every drive has a Recycle Bin unless a test says otherwise.
  vi.mocked(api.trashUnsupported).mockResolvedValue([]);
  // A trashing reports where the item went, as the backend does.
  vi.mocked(api.moveToTrash).mockImplementation(async p => ({ original: p, from: 1, to: 1 }));
  undoStack.length = 0;
  cmdState.contextTarget = null;
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("COMMAND_CHAIN", () => {
  it("puts the archive gate, then the context-menu target, app and file-op handlers before the feature handlers", () => {
    expect(COMMAND_CHAIN).toEqual([archiveGate, targetHandler, appHandler, fileOpsHandler, ...HANDLERS]);
  });

  it("routes every app.ts case to appHandler", async () => {
    for (const label of caseLabels("app")) {
      expect(await owner(label, makeCtx([entry("a.txt")], [0])), label).toBe(appHandler);
    }
  });

  it("routes every fileOps.ts case not taken earlier to fileOpsHandler", async () => {
    const app = new Set(caseLabels("app"));
    for (const label of caseLabels("fileOps").filter(l => !app.has(l))) {
      expect(await owner(label, makeCtx([entry("a.txt")], [0])), label).toBe(fileOpsHandler);
    }
  });

  it("runs app commands within the call, without a promise", () => {
    const ctx = makeCtx(null);
    expect(appHandler("Inspector", ctx)).toBe(true);
    expect(ctx.app!.setShowInspector).toHaveBeenCalled();
    expect(targetHandler("Inspector", ctx)).toBe(false);
  });

  it("Zoom Pane toggles the split's zoom, and Full Screen the window's own full screen", () => {
    const toggleZoom = vi.fn();
    const ctx = makeCtx(null, [], { panes: { toggleZoom } });
    expect(appHandler("Zoom Pane", ctx)).toBe(true);
    expect(toggleZoom).toHaveBeenCalledOnce();
    expect(appHandler("Full Screen", ctx)).toBe(true);
    expect(api.winToggleFullscreen).toHaveBeenCalledOnce();
  });
});

describe("fileOpsHandler", () => {
  /** makeCtx, with a refresh that can be checked. */
  function withRefresh(ctx: HandlerCtx): ReturnType<typeof vi.fn> {
    const refresh = vi.fn();
    ctx.activeHandle = { ...ctx.activeHandle!, actions: { refresh } } as unknown as UseTabResult;
    return refresh;
  }

  it("Delete Permanently deletes folders whole, carries on past a failure, reports it and refreshes", async () => {
    const ctx = makeCtx([entry("a.txt"), entry("dir", { kind: "folder" }), entry("b.txt")], [0, 1, 2]);
    const refresh = withRefresh(ctx);
    dialogs.showConfirm.mockResolvedValueOnce(true);
    vi.mocked(api.deleteEntry)
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("Permission denied (os error 13)"))
      .mockResolvedValueOnce(undefined);
    await owner("Delete Permanently", ctx);
    expect(dialogs.showConfirm).toHaveBeenCalledWith(expect.objectContaining({
      message: "Permanently delete 3 items, including 1 folder and everything in them? This cannot be undone.",
    }));
    expect(vi.mocked(api.deleteEntry).mock.calls).toEqual([["/w/a.txt", true], ["/w/dir", true], ["/w/b.txt", true]]);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(dialogs.showAlert).toHaveBeenCalledWith(expect.objectContaining({
      title: "couldn't delete 1 of 3 items",
      message: "dir: Permission denied (os error 13)",
    }));
  });

  it("Move to Trash asks before deleting what has no Recycle Bin, and Cancel does nothing", async () => {
    const ctx = makeCtx([entry("a.txt"), entry("b.txt")], [0, 1]);
    const refresh = withRefresh(ctx);
    vi.mocked(api.trashUnsupported).mockResolvedValue([{ path: "/w/b.txt", reason: "it's on a network drive" }]);
    await owner("Move to Trash", ctx);
    expect(dialogs.showConfirm).toHaveBeenCalledWith(expect.objectContaining({
      okLabel: "delete permanently",
      message: expect.stringContaining("1 of the 2 items can't go to the Recycle Bin:\nb.txt: it's on a network drive"),
    }));
    expect(api.moveToTrash).not.toHaveBeenCalled();
    expect(api.deleteEntry).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();

    dialogs.showConfirm.mockResolvedValueOnce(true);
    vi.mocked(api.moveToTrash).mockResolvedValueOnce({ original: "/w/a.txt", from: 1, to: 1 });
    await owner("Move to Trash", ctx);
    expect(vi.mocked(api.moveToTrash).mock.calls).toEqual([["/w/a.txt"]]);
    expect(vi.mocked(api.deleteEntry).mock.calls).toEqual([["/w/b.txt", true]]);
    // Ctrl+Z restores a.txt, then says the deletion can't be undone.
    expect(undoStack.map(e => [e.label, Boolean(e.irreversible)])).toEqual([
      ["delete 1 item permanently", true],
      ["move 1 item to the Trash", false],
    ]);
  });

  it("Delete Permanently deletes nothing when the question is cancelled", async () => {
    const ctx = makeCtx([entry("a.txt")], [0]);
    const refresh = withRefresh(ctx);
    await owner("Delete Permanently", ctx);
    expect(api.deleteEntry).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("Move to Trash carries on past a failure, reports it and refreshes", async () => {
    const ctx = makeCtx([entry("a.txt"), entry("b.txt"), entry("c.txt")], [0, 1, 2]);
    const refresh = withRefresh(ctx);
    dialogs.showConfirm.mockResolvedValueOnce(true);
    vi.mocked(api.moveToTrash)
      .mockRejectedValueOnce(new Error("busy"))
      .mockResolvedValueOnce({ original: "/w/b.txt", from: 1, to: 1 })
      .mockRejectedValueOnce("gone");
    await owner("Move to Trash", ctx);
    expect(vi.mocked(api.moveToTrash).mock.calls).toEqual([["/w/a.txt"], ["/w/b.txt"], ["/w/c.txt"]]);
    // One undo entry, for the one that went.
    expect(undoStack.map(e => e.label)).toEqual(["move 1 item to the Trash"]);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(dialogs.showAlert).toHaveBeenCalledWith(expect.objectContaining({
      title: "couldn't move 2 of 3 items to the Trash",
      message: "a.txt: busy\nc.txt: gone",
    }));
  });

  it("asks before deleting permanently, and says folders go with their contents", () => {
    expect(deleteConfirmText(2, 0)).toBe("Permanently delete 2 items? This cannot be undone.");
    expect(deleteConfirmText(1, 1)).toBe("Permanently delete 1 folder and everything in it? This cannot be undone.");
    expect(deleteConfirmText(4, 2)).toBe(
      "Permanently delete 4 items, including 2 folders and everything in them? This cannot be undone.");
  });

  it("doesn't count a link to a folder as a folder to delete", async () => {
    const ctx = makeCtx([entry("link", { kind: "folder", is_symlink: true })], [0]);
    await owner("Delete Permanently", ctx);
    expect(dialogs.showConfirm).toHaveBeenCalledWith(expect.objectContaining({
      message: "Permanently delete 1 item? This cannot be undone.",
    }));
  });

  it("takes every label silently when no tab is open, so nothing later runs", async () => {
    const ctx = makeCtx(null);
    expect(await owner("Select All", ctx)).toBe(fileOpsHandler);
    expect(await owner("No Such Command", ctx)).toBe(fileOpsHandler);
    expect(dialogs.showToast).not.toHaveBeenCalled();
  });

  it("refuses a mutating command on a lossy name before any handler acts", async () => {
    const ctx = makeCtx([entry("bad�.txt", { lossy: true })], [0]);
    expect(await owner("Move to Trash", ctx)).toBe(fileOpsHandler);
    expect(dialogs.showAlert).toHaveBeenCalledWith(expect.objectContaining({ title: "invalid filename encoding" }));
    expect(api.moveToTrash).not.toHaveBeenCalled();
  });

  it("passes unknown labels on to the feature handlers", async () => {
    expect(await fileOpsHandler("Select All", makeCtx([entry("a.txt")], [0]))).toBe(false);
  });
});

describe("targetHandler", () => {
  it("acts on the right-clicked tab and consumes the target", async () => {
    const ctx = makeCtx([entry("a.txt")]);
    cmdState.contextTarget = { kind: "tab", tabIndex: 2, pane: 1 };
    expect(await owner("Close Tab", ctx)).toBe(targetHandler);
    expect(ctx.app!.closeTabAt).toHaveBeenCalledWith(2, 1);
    expect(cmdState.contextTarget).toBeNull();
  });

  it("leaves labels without a target to the app handler", async () => {
    expect(await owner("Close Tab", makeCtx([entry("a.txt")]))).toBe(appHandler);
  });

  it("opens an ssh terminal for a right-clicked saved remote", async () => {
    const ctx = makeCtx(null);
    cmdState.contextTarget = { kind: "sidebar", rowKind: "remote", path: "example.com" };
    expect(await owner("Connect", ctx)).toBe(targetHandler);
    expect(ctx.app!.setTermProfile).toHaveBeenCalledWith(expect.objectContaining({ kind: "ssh", args: ["example.com"] }));
    expect(ctx.app!.setTermOpen).toHaveBeenCalledWith(true);
  });

  it("Copy as Command quotes the right-clicked folder so pasting it runs nothing else", async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    cmdState.contextTarget = { kind: "breadcrumb", path: "/w/$(touch PWNED)'`x`" };
    expect(await owner("Copy as Command", makeCtx([entry("a.txt")]))).toBe(targetHandler);
    expect(writeText).toHaveBeenCalledWith("cd '/w/$(touch PWNED)'\\''`x`'");
    expect(cmdState.contextTarget).toBeNull();
  });

  it("refreshes after a right-clicked Move to Trash, even one that failed", async () => {
    const ctx = makeCtx([entry("a.txt")], [0]);
    const refresh = vi.fn();
    Object.assign(ctx.activeHandle!, { actions: { refresh } });
    vi.mocked(api.moveToTrash).mockRejectedValueOnce(new Error("busy"));
    cmdState.contextTarget = { kind: "sidebar", rowKind: "tree-file", path: "/w/t.txt" };
    expect(await owner("Move to Trash", ctx)).toBe(targetHandler);
    await vi.waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(dialogs.showAlert).toHaveBeenCalledWith(expect.objectContaining({
      title: "couldn't move 1 of 1 item to the Trash",
      message: "t.txt: busy",
    }));
  });

  it("Copy as Command copies nothing for a path with control characters", async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    cmdState.contextTarget = { kind: "sidebar", path: "/w/a\nrm -rf ~" };
    expect(await owner("Copy as Command", makeCtx([entry("a.txt")]))).toBe(targetHandler);
    expect(writeText).not.toHaveBeenCalled();
    expect(dialogs.showToast).toHaveBeenCalled();
  });
});

describe("context-menu targets", () => {
  // The real listDir answers [] when it can't list.
  beforeEach(() => { vi.mocked(api.listDir).mockResolvedValue([]); });
  const labels = (menu: MenuItemDef[]): string[] => menu.flatMap(it =>
    it.kind === "item" ? [it.action ?? it.label] : it.kind === "sub" ? labels(it.children) : []);
  const pinExtras = ["Unpin", "Move pin up", "Move pin down"];
  const MENUS: Array<[string, ContextTarget, string[]]> = [
    ["tree folder", { kind: "sidebar", rowKind: "tree-folder", path: "/w/sub" }, labels(CONTEXT_SIDEBAR_FOLDER)],
    ["tree file", { kind: "sidebar", rowKind: "tree-file", path: "/w/t.txt" }, labels(CONTEXT_SIDEBAR_FILE)],
    ["pinned folder", { kind: "sidebar", rowKind: "pinned", path: "/w" }, [...pinExtras, ...labels(CONTEXT_SIDEBAR_FOLDER)]],
    ["pinned file", { kind: "sidebar", rowKind: "pinned-file", path: "/w/t.txt" }, [...pinExtras, ...labels(CONTEXT_SIDEBAR_FILE)]],
    ["drive", { kind: "sidebar", rowKind: "drive", path: "/" }, labels(CONTEXT_SIDEBAR_DRIVE)],
    ["removable drive", { kind: "sidebar", rowKind: "drive", path: STICK.letter, device: STICK }, [...labels(CONTEXT_SIDEBAR_DRIVE), "Unmount", "Eject"]],
    ["unmounted drive", { kind: "sidebar", rowKind: "drive", path: "", device: UNMOUNTED }, ["Mount", "Eject"]],
    ["wsl", { kind: "sidebar", rowKind: "wsl", path: "/wsl" }, labels(CONTEXT_SIDEBAR)],
    ["remote", { kind: "sidebar", rowKind: "remote", path: "example.com" }, labels(CONTEXT_SIDEBAR_REMOTE)],
    ["breadcrumb", { kind: "breadcrumb", path: "/w" }, labels(CONTEXT_BREADCRUMB)],
    ["tab", { kind: "tab", tabIndex: 0 }, labels(CONTEXT_TAB)],
  ];

  it.each(MENUS)("runs every %s menu item on the right-clicked target", async (_name, target, items) => {
    expect(items.length).toBeGreaterThan(0);
    for (const label of items) {
      cmdState.contextTarget = { ...target };
      expect(await owner(label, makeCtx([entry("a.txt")], [0])), label).toBe(targetHandler);
      expect(dialogs.showToast, label).not.toHaveBeenCalledWith(expect.objectContaining({ variant: "warning" }));
    }
  });

  it("mounts the right-clicked device by its id and opens it", async () => {
    const ctx = makeCtx([entry("a.txt")], [0]);
    const goTo = vi.fn();
    Object.assign(ctx.activeHandle!, { actions: { goTo, refresh: vi.fn() } });
    vi.mocked(api.deviceMount).mockResolvedValueOnce("/run/media/ann/DATA");
    cmdState.contextTarget = { kind: "sidebar", rowKind: "drive", path: "", device: UNMOUNTED };
    expect(await owner("Mount", ctx)).toBe(targetHandler);
    expect(cmdState.contextTarget).toBeNull();
    expect(api.deviceMount).toHaveBeenCalledWith(UNMOUNTED.id);
    await vi.waitFor(() => expect(goTo).toHaveBeenCalledWith("/run/media/ann/DATA"));
  });

  it("says quietly that a device wasn't mounted when the approval was declined", async () => {
    const ctx = makeCtx([entry("a.txt")], [0]);
    const goTo = vi.fn();
    Object.assign(ctx.activeHandle!, { actions: { goTo, refresh: vi.fn() } });
    // A closed password prompt, or no agent to show one (devices.rs).
    const declined = new BackendError({ kind: "cancelled", path: null, message: "“DATA” wasn't mounted: it needs an administrator's approval.", detail: "org.freedesktop.UDisks2.Error.NotAuthorizedDismissed" });
    vi.mocked(api.deviceMount).mockRejectedValueOnce(declined);
    cmdState.contextTarget = { kind: "sidebar", rowKind: "drive", path: "", device: UNMOUNTED };
    expect(await owner("Mount", ctx)).toBe(targetHandler);
    await vi.waitFor(() => expect(dialogs.showToast).toHaveBeenCalledWith({ message: declined.message, variant: "info" }));
    expect(dialogs.showAlert).not.toHaveBeenCalled();
    expect(goTo).not.toHaveBeenCalled();
  });

  it("ejects and unmounts the right-clicked device, and says when it's safe to remove", async () => {
    const ctx = makeCtx([entry("a.txt")], [0]);
    cmdState.contextTarget = { kind: "sidebar", rowKind: "drive", path: STICK.letter, device: STICK };
    expect(await owner("Eject", ctx)).toBe(targetHandler);
    expect(cmdState.contextTarget).toBeNull();
    expect(api.deviceEject).toHaveBeenCalledWith(STICK.id);
    expect(api.deviceUnmount).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(dialogs.showToast).toHaveBeenCalledWith({ message: "STICK can be removed safely", variant: "success" }));

    cmdState.contextTarget = { kind: "sidebar", rowKind: "drive", path: STICK.letter, device: STICK };
    expect(await owner("Unmount", ctx)).toBe(targetHandler);
    expect(api.deviceUnmount).toHaveBeenCalledWith(STICK.id);
    await vi.waitFor(() => expect(dialogs.showToast).toHaveBeenCalledWith({ message: "STICK is unmounted", variant: "success" }));
    expect(dialogs.showAlert).not.toHaveBeenCalled();
  });

  it("says why a device couldn't be ejected", async () => {
    const busy = new BackendError({ kind: "inUse", path: null, message: "Couldn't eject “STICK” because vlc is using it. Close it and try again.", detail: "org.freedesktop.UDisks2.Error.DeviceBusy: target is busy" });
    vi.mocked(api.deviceEject).mockRejectedValueOnce(busy);
    cmdState.contextTarget = { kind: "sidebar", rowKind: "drive", path: STICK.letter, device: STICK };
    expect(await owner("Eject", makeCtx([entry("a.txt")], [0]))).toBe(targetHandler);
    await vi.waitFor(() => expect(dialogs.showAlert).toHaveBeenCalledWith({ title: "eject failed", variant: "error", message: busy.message, detail: busy.detail }));
    expect(dialogs.showToast).not.toHaveBeenCalledWith(expect.objectContaining({ variant: "success" }));
  });

  it("refuses Eject for a row that came with no device", async () => {
    cmdState.contextTarget = { kind: "sidebar", rowKind: "drive", path: "/" };
    expect(await owner("Eject", makeCtx([entry("a.txt")], [0]))).toBe(targetHandler);
    expect(api.deviceEject).not.toHaveBeenCalled();
    expect(dialogs.showToast).toHaveBeenCalledWith(expect.objectContaining({ variant: "warning" }));
  });

  it("opens a sidebar file with the default app instead of navigating into it", async () => {
    const ctx = makeCtx([entry("a.txt")], [0]);
    const goTo = vi.fn();
    Object.assign(ctx.activeHandle!, { actions: { goTo, refresh: vi.fn() } });
    cmdState.contextTarget = { kind: "sidebar", rowKind: "tree-file", path: "/w/t.txt" };
    await owner("Open", ctx);
    expect(api.openWithDefaultStrict).toHaveBeenCalledWith("/w/t.txt", false);
    expect(goTo).not.toHaveBeenCalled();

    cmdState.contextTarget = { kind: "sidebar", rowKind: "pinned-file", path: "/w/t.txt" };
    await owner("Open", ctx);
    expect(api.openWithDefaultStrict).toHaveBeenCalledTimes(2);
    expect(goTo).not.toHaveBeenCalled();

    cmdState.contextTarget = { kind: "sidebar", rowKind: "pinned", path: "/w/sub" };
    await owner("Open", ctx);
    expect(goTo).toHaveBeenCalledWith("/w/sub");
  });

  it("refuses a command it has no case for, rather than running it on the pane's selection", async () => {
    // Git: Discard on a tree file used to discard the pane's selected files.
    const ctx = makeCtx([entry("a.txt", { git: "M" })], [0]);
    cmdState.contextTarget = { kind: "sidebar", rowKind: "tree-file", path: "/w/t.txt" };
    expect(await owner("Git: Discard changes", ctx)).toBe(targetHandler);
    expect(api.gitDiscard).not.toHaveBeenCalled();
    expect(dialogs.showToast).toHaveBeenCalledWith(expect.objectContaining({ variant: "warning" }));
    expect(cmdState.contextTarget).toBeNull();
  });

  it("removes tags from the right-clicked row, not the selection", async () => {
    const ctx = makeCtx([entry("a.txt")], [0], { tagStore: { "/w/t.txt": ["red", "blue"], "/w/a.txt": ["red"] } });
    dialogs.showPrompt.mockResolvedValueOnce("red");
    cmdState.contextTarget = { kind: "sidebar", rowKind: "tree-file", path: "/w/t.txt" };
    expect(await owner("Remove Tag…", ctx)).toBe(targetHandler);
    await vi.waitFor(() => expect(ctx.app!.setTagStore).toHaveBeenCalled());
    const update = vi.mocked(ctx.app!.setTagStore).mock.calls[0][0] as (p: Record<string, string[]>) => Record<string, string[]>;
    expect(update({ "/w/t.txt": ["red", "blue"], "/w/a.txt": ["red"] })).toEqual({ "/w/t.txt": ["blue"], "/w/a.txt": ["red"] });

    dialogs.showConfirm.mockResolvedValueOnce(true);
    cmdState.contextTarget = { kind: "sidebar", rowKind: "tree-folder", path: "/w/t.txt" };
    expect(await owner("Clear All Tags", ctx)).toBe(targetHandler);
    await vi.waitFor(() => expect(ctx.app!.setTagStore).toHaveBeenCalledTimes(2));
    const clear = vi.mocked(ctx.app!.setTagStore).mock.calls[1][0] as (p: Record<string, string[]>) => Record<string, string[]>;
    expect(clear({ "/w/t.txt": ["blue"], "/w/a.txt": ["red"] })).toEqual({ "/w/a.txt": ["red"] });
  });
});
