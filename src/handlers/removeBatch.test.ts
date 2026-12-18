import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FileEntry } from "../api";
import * as api from "../api";
import { BackendError } from "../errors";
import { undoLast, undoStack, type UseTabResult } from "../state";
import { COMMAND_CHAIN, type AppCommands, type HandlerCtx } from "./index";

// A batch of deletes or moves to the trash where some items fail: the rest
// still go, the list is refreshed once, one alert names what failed, and
// the undo history holds what was done (survey-2 task 26, "partial delete
// batches"). The backend is mocked; dialogs answer yes.
vi.mock("../api");
const dialogs = vi.hoisted(() => ({
  showPrompt: vi.fn(async (_o?: unknown): Promise<string | null> => null),
  showAlert: vi.fn(async (_o?: unknown) => {}),
  showConfirm: vi.fn(async (_o?: unknown) => true),
  showChoice: vi.fn(async (_o?: unknown): Promise<string | null> => null),
  showToast: vi.fn(),
}));
vi.mock("../dialogs/DialogHost", () => ({ dialogs }));

function entry(name: string): FileEntry {
  return { name, path: `/w/${name}`, kind: "text", size: 1, modified_ms: 0, hidden: false, ext: "", is_symlink: false, lossy: false, git: null } as FileEntry;
}

/** The context for `names`, all selected, and the tab's refresh. */
function makeCtx(names: string[]): { ctx: HandlerCtx; refresh: ReturnType<typeof vi.fn> } {
  const entries = names.map(entry);
  const selected = entries.map((_, i) => i);
  const refresh = vi.fn();
  const handle = {
    state: { path: "/w", entries, selected, private: false },
    actions: new Proxy({}, { get: (_t, k) => (k === "refresh" ? refresh : vi.fn()) }),
  } as unknown as UseTabResult;
  const app = new Proxy({}, { get: (_t, k: string) => (k === "pins" ? [] : k === "tagStore" ? {} : vi.fn()) }) as AppCommands;
  const selectedPaths = entries.map(e => e.path);
  const ctx: HandlerCtx = {
    activeHandle: handle, cwd: "/w", selectedPaths, firstPath: selectedPaths[0], firstEntry: entries[0],
    visibleRows: () => selected, dispatch: vi.fn(), toggleSidebar: vi.fn(), pinPath: vi.fn(), tabs: [{}], activeTab: 0,
    setActiveTab: vi.fn(), setBlame: vi.fn(), setGitOutput: vi.fn(), refresh: vi.fn(), app,
  };
  return { ctx, refresh };
}

async function run(label: string, ctx: HandlerCtx): Promise<void> {
  for (const h of COMMAND_CHAIN) {
    const r = h(label, ctx);
    if (typeof r === "boolean" ? r : await r) return;
  }
  throw new Error(`nobody took ${label}`);
}

/** A backend error for `path`, as the api module rejects with one. */
const denied = (path: string) => new BackendError({ kind: "permission", path, message: `Couldn't remove “${path.slice(3)}”: permission denied.`, detail: `${path}: EACCES` });

beforeEach(() => {
  undoStack.length = 0;
  vi.mocked(api.trashUnsupported).mockResolvedValue([]);
});

afterEach(() => {
  vi.clearAllMocks();
  undoStack.length = 0;
});

describe("a batch where some items fail", () => {
  it("Move to Trash moves the rest, says which failed, and undoes only what went", async () => {
    vi.mocked(api.moveToTrash).mockImplementation(async (path: string) => {
      if (path === "/w/b.txt") throw denied(path);
      return { original: path, from: 1, to: 2 };
    });
    vi.mocked(api.trashRestore).mockResolvedValue({ done: ["/w/a.txt", "/w/c.txt"], failed: [] } as unknown as Awaited<ReturnType<typeof api.trashRestore>>);
    const { ctx, refresh } = makeCtx(["a.txt", "b.txt", "c.txt"]);
    await run("Move to Trash", ctx);

    expect(vi.mocked(api.moveToTrash).mock.calls.map(c => c[0])).toEqual(["/w/a.txt", "/w/b.txt", "/w/c.txt"]);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(dialogs.showAlert).toHaveBeenCalledTimes(1);
    const alert = dialogs.showAlert.mock.calls[0][0] as { title: string; message: string; detail: string; variant: string };
    expect(alert.title).toMatch(/^couldn't move 1 of 3 items to the (Trash|Recycle Bin)$/);
    expect(alert.message).toBe("Couldn't remove “b.txt”: permission denied.");
    expect(alert.detail).toBe("/w/b.txt: EACCES");
    expect(alert.variant).toBe("error");

    // One entry for the two that went; Undo asks the trash for those two.
    expect(undoStack.map(e => e.label)).toEqual([expect.stringMatching(/^move 2 items to the (Trash|Recycle Bin)$/)]);
    await undoLast();
    const keys = vi.mocked(api.trashRestore).mock.calls[0][0].map(k => k.original);
    expect(keys).toEqual(["/w/a.txt", "/w/c.txt"]);
  });

  it("Move to Trash pushes nothing when every item failed", async () => {
    vi.mocked(api.moveToTrash).mockImplementation(async (path: string) => { throw denied(path); });
    const { ctx } = makeCtx(["a.txt", "b.txt"]);
    await run("Move to Trash", ctx);
    expect(undoStack).toEqual([]);
    const alert = dialogs.showAlert.mock.calls[0][0] as { title: string; message: string };
    expect(alert.title).toMatch(/^couldn't move 2 of 2 items to the/);
    expect(alert.message.split("\n")).toHaveLength(2);
  });

  it("Delete Permanently deletes the rest and lists at most five failures", async () => {
    const names = Array.from({ length: 8 }, (_, i) => `f${i}.txt`);
    vi.mocked(api.deleteEntry).mockImplementation(async (path: string) => {
      if (path !== "/w/f0.txt") throw denied(path);
    });
    const { ctx, refresh } = makeCtx(names);
    await run("Delete Permanently", ctx);

    expect(vi.mocked(api.deleteEntry)).toHaveBeenCalledTimes(8);
    expect(refresh).toHaveBeenCalledTimes(1);
    const alert = dialogs.showAlert.mock.calls[0][0] as { title: string; message: string; detail: string };
    expect(alert.title).toBe("couldn't delete 7 of 8 items");
    const lines = alert.message.split("\n");
    expect(lines).toHaveLength(6);
    expect(lines.at(-1)).toBe("…and 2 more");
    // The detail keeps every one, for the log and "Show details".
    expect(alert.detail.split("\n")).toHaveLength(7);
    // What was deleted can't come back: Undo stops there.
    expect(await undoLast()).toEqual({ status: "irreversible", label: "delete 8 items permanently" });
  });
});
