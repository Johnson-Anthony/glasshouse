import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FileEntry } from "../api";
import * as api from "../api";
import type { UseTabResult } from "../state";
import { COMMAND_CHAIN, type AppCommands, type HandlerCtx } from "./index";

// Menu items say what happened, not that something worked when it didn't
// (survey-2 task 16, point 9): an empty selection, a link or an archive
// that couldn't be made, a terminal that couldn't start.
vi.mock("../api");
type PromptOpts = { initialValue?: string };
const dialogs = vi.hoisted(() => ({
  showPrompt: vi.fn(async (_o?: PromptOpts): Promise<string | null> => null),
  showAlert: vi.fn(async (_o?: unknown) => {}),
  showConfirm: vi.fn(async (_o?: unknown) => false),
  showChoice: vi.fn(async (_o?: unknown): Promise<string | null> => null),
  showToast: vi.fn(),
}));
vi.mock("../dialogs/DialogHost", () => ({ dialogs }));
const clipboard = vi.hoisted(() => ({ copyText: vi.fn(async (_t: string) => true) }));
vi.mock("../clipboard", async orig => ({ ...(await orig<typeof import("../clipboard")>()), ...clipboard }));

function entry(name: string): FileEntry {
  return { name, path: `/w/${name}`, kind: "text", size: 1, modified_ms: 0, hidden: false, ext: "", is_symlink: false, lossy: false, git: null } as FileEntry;
}

function makeCtx(entries: FileEntry[], selected: number[], extra: Partial<HandlerCtx> = {}): HandlerCtx {
  const handle = {
    state: { path: "/w", entries, selected, private: false },
    actions: new Proxy({}, { get: () => vi.fn() }),
  } as unknown as UseTabResult;
  const fns = new Map<string, ReturnType<typeof vi.fn>>();
  const app = new Proxy({}, {
    get: (_t, k: string) => fns.get(k) ?? fns.set(k, vi.fn()).get(k),
  }) as AppCommands;
  const selectedPaths = selected.map(i => entries[i].path);
  return {
    activeHandle: handle, cwd: "/w", selectedPaths, firstPath: selectedPaths[0],
    firstEntry: selected.length ? entries[selected[0]] : undefined,
    visibleRows: () => entries.map((_, i) => i),
    dispatch: vi.fn(), toggleSidebar: vi.fn(), pinPath: vi.fn(), tabs: [{}], activeTab: 0,
    setActiveTab: vi.fn(), setBlame: vi.fn(), setGitOutput: vi.fn(), refresh: vi.fn(),
    app, ...extra,
  };
}

async function run(label: string, ctx: HandlerCtx): Promise<void> {
  for (const h of COMMAND_CHAIN) {
    const r = h(label, ctx);
    if (typeof r === "boolean" ? r : await r) return;
  }
  throw new Error(`nobody took ${label}`);
}

const lastToast = () => dialogs.showToast.mock.lastCall?.[0];

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.readDir).mockResolvedValue([]);
});

describe("menu items say what happened", () => {
  it("Shred… with nothing selected says to select a file", async () => {
    await run("Shred…", makeCtx([entry("a.txt")], []));
    expect(lastToast()).toEqual({ message: "select a file to shred", variant: "info" });
    expect(api.shred).not.toHaveBeenCalled();
    expect(dialogs.showConfirm).not.toHaveBeenCalled();
  });

  it("Create Symlink… starts from the selection, and suggests a free name for the link", async () => {
    vi.mocked(api.readDir).mockResolvedValue([entry("real")]);
    dialogs.showPrompt.mockResolvedValueOnce("/w/real").mockResolvedValueOnce(null);
    await run("Create Symlink…", makeCtx([entry("real")], [0]));
    expect(dialogs.showPrompt.mock.calls[0][0]?.initialValue).toBe("/w/real");
    // The target's own name is taken here: the link isn't offered it.
    expect(dialogs.showPrompt.mock.calls[1][0]?.initialValue).toBe("/w/real (2)");
    expect(api.createSymlink).not.toHaveBeenCalled();
  });

  it("Paste as Symlink: a link that couldn't be made is a warning with the reason", async () => {
    vi.mocked(api.createSymlink).mockImplementation(async (_target, link) => {
      if (link === "/w/b") throw new Error("b is already here");
    });
    const ctx = makeCtx([], [], { clipboardPaths: async () => ["/t/a", "/t/b"] });
    await run("Paste as Symlink", ctx);
    expect(lastToast()).toEqual({ message: "created 1 of 2 symlinks: b is already here", variant: "warning" });
  });

  it("Paste as Symlink: none made is an error; all made is a success", async () => {
    vi.mocked(api.createSymlink).mockRejectedValue(new Error("not permitted"));
    await run("Paste as Symlink", makeCtx([], [], { clipboardPaths: async () => ["/t/a"] }));
    expect(lastToast()).toEqual({ message: "created 0 of 1 symlink: not permitted", variant: "error" });
    vi.mocked(api.createSymlink).mockResolvedValue(undefined);
    await run("Paste as Symlink", makeCtx([], [], { clipboardPaths: async () => ["/t/a", "/t/b"] }));
    expect(lastToast()).toEqual({ message: "created 2 symlinks", variant: "success" });
  });

  it("ZIP (each individually): an archive that failed is a warning with the reason", async () => {
    vi.mocked(api.archiveCreate).mockImplementation(async paths => {
      if (paths[0] === "/w/b.txt") throw new Error("disk full");
      return { skipped: [] } as unknown as Awaited<ReturnType<typeof api.archiveCreate>>;
    });
    const ctx = makeCtx([entry("a.txt"), entry("b.txt")], [0, 1]);
    await run("ZIP (each individually)", ctx);
    expect(lastToast()).toEqual({ message: "compressed 1 of 2 items: disk full", variant: "warning" });
    vi.mocked(api.archiveCreate).mockResolvedValue({ skipped: [] } as unknown as Awaited<ReturnType<typeof api.archiveCreate>>);
    await run("ZIP (each individually)", ctx);
    expect(lastToast()).toEqual({ message: "compressed 2 items, each to its own .zip", variant: "success" });
  });

  it("Open in Terminal says why when no terminal started", async () => {
    vi.mocked(api.spawnTerminal).mockRejectedValue(new Error("no terminal emulator was found"));
    await run("Open in Terminal", makeCtx([], []));
    expect(dialogs.showAlert).toHaveBeenCalledWith(expect.objectContaining({
      title: "open in terminal failed", variant: "error", message: "no terminal emulator was found",
    }));
  });
});

describe("menu items that do what they say (task 52)", () => {
  it("Copy Path copies every selected path, one per line", async () => {
    await run("Copy Path", makeCtx([entry("a.txt"), entry("b.txt"), entry("c.txt")], [0, 2]));
    expect(clipboard.copyText).toHaveBeenLastCalledWith("/w/a.txt\n/w/c.txt");
    await run("Copy Path", makeCtx([entry("a.txt")], [0]));
    expect(clipboard.copyText).toHaveBeenLastCalledWith("/w/a.txt");
  });

  it("Single Pane hides the sidebar and the Inspector; Tree + Pane + Inspector shows both", async () => {
    const setTweaks = vi.fn();
    const tweaks = { showSidebar: true, showInspector: true, showStatusBar: true } as unknown as HandlerCtx["tweaks"];
    await run("Single Pane", makeCtx([], [], { tweaks, setTweaks }));
    expect(setTweaks).toHaveBeenLastCalledWith(expect.objectContaining({ showSidebar: false, showInspector: false, showStatusBar: true }));
    await run("Tree + Pane + Inspector", makeCtx([], [], { tweaks, setTweaks }));
    expect(setTweaks).toHaveBeenLastCalledWith(expect.objectContaining({ showSidebar: true, showInspector: true }));
  });

  it("Connect to Server… opens the dialog that connects", async () => {
    const ctx = makeCtx([], []);
    await run("Connect to Server…", ctx);
    expect(ctx.app!.setConnectOpen).toHaveBeenCalledWith("connect");
  });

  it("Paste as Symlink and Hard Link refuse a path inside an archive, and make nothing", async () => {
    vi.mocked(api.archiveLocate).mockImplementation(async p =>
      p.startsWith("/t/a.zip/") ? { file: "/t/a.zip", inner: p.slice("/t/a.zip/".length), cloud: false } : null);
    for (const label of ["Paste as Symlink", "Paste as Hard Link"]) {
      await run(label, makeCtx([], [], { clipboardPaths: async () => ["/t/plain", "/t/a.zip/doc.txt"] }));
      expect(dialogs.showAlert).toHaveBeenLastCalledWith(expect.objectContaining({
        message: "“doc.txt” is inside “a.zip”, an archive, which is read-only: a link can't point into it. Extract the files first, then link to them.",
      }));
    }
    expect(api.createSymlink).not.toHaveBeenCalled();
    expect(api.createHardLink).not.toHaveBeenCalled();
  });
});
