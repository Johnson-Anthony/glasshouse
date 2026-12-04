// What the page does with archives (archivePlace.ts): the gate, the
// transfer check, and opening an archive or a file inside one.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as api from "./api";
import type { FileEntry, TransferReport } from "./api";

vi.mock("./api", async importOriginal => ({
  ...(await importOriginal<typeof import("./api")>()),
  archiveLocate: vi.fn(async () => null),
  archiveReadEntry: vi.fn(),
  archiveMeasure: vi.fn(async () => ({ files: 1, folders: 0, bytes: 10 })),
  pathSpace: vi.fn(async () => ({ free: 1e12, total: 2e12 })),
  listPlace: vi.fn(),
  openWithDefaultStrict: vi.fn(async () => ({ opened: true, file_type: null })),
  archiveExtract: vi.fn(),
}));
vi.mock("./ops", async importOriginal => ({
  ...(await importOriginal<typeof import("./ops")>()),
  runOp: vi.fn(async (_label: string, work: (track: () => string) => Promise<unknown>) => work(() => "op-1")),
}));
const dialogs = vi.hoisted(() => ({
  showPrompt: vi.fn(async (): Promise<string | null> => null),
  showAlert: vi.fn(async () => {}),
  showConfirm: vi.fn(async () => false),
  showChoice: vi.fn(async (_o: { message: string; choices: Array<{ id: string; label: string }> }): Promise<string | null> => null),
  showPick: vi.fn(async (): Promise<number | null> => null),
  showToast: vi.fn(),
}));
vi.mock("./dialogs/DialogHost", () => ({ dialogs }));

import { forgetArchives, noteArchive, setOpenArchives, withoutRefused, bannerLines } from "./archivePlace";
import { archiveGate } from "./handlers/archiveGate";
import type { HandlerCtx } from "./handlers/types";
import { cmdState } from "./commandState";
import { checkArchives } from "./transferUi";
import { runTransfer, type TransferDeps } from "./transfer";
import { openFile } from "./openWith";
import { CONTEXT_EMPTY, CONTEXT_FILE, type MenuItemDef } from "./data";
import { BackendError } from "./errors";

const ZIP = "/h/photos.zip";
const place = (file: string, inner: string) => ({ file, inner, cloud: false });
const info = { file: ZIP, inner: "2026", leftOut: 0, duplicates: false, encrypted: 0 };

beforeEach(() => {
  vi.clearAllMocks();
  setOpenArchives("here");
});
afterEach(() => {
  forgetArchives();
  cmdState.contextTarget = null;
});

function ctx(archive: typeof info | null): HandlerCtx {
  return { activeHandle: { state: { archive } } } as unknown as HandlerCtx;
}

describe("the gate", () => {
  it("refuses what would write inside an archive, with the reason", async () => {
    expect(await archiveGate("Rename", ctx(info))).toBe(true);
    expect(dialogs.showToast).toHaveBeenCalledWith(expect.objectContaining({
      message: expect.stringContaining("“photos.zip” is an archive, which is read-only"),
    }));
    expect(await archiveGate("Find in Files", ctx(info))).toBe(true);
  });

  it("lets reading, copying out and navigating through", async () => {
    for (const l of ["Copy", "Open", "Extract Here", "Back", "Properties"]) expect(await archiveGate(l, ctx(info)), l).toBe(false);
    expect(dialogs.showToast).not.toHaveBeenCalled();
  });

  it("does nothing in a real folder", async () => {
    expect(await archiveGate("Rename", ctx(null))).toBe(false);
  });

  it("goes by a context menu's row: inside an archive refused, the archive file itself not", async () => {
    noteArchive(ZIP);
    cmdState.contextTarget = { kind: "sidebar", path: `${ZIP}/2026/a.jpg`, rowKind: "tree-file" };
    expect(await archiveGate("Move to Trash", ctx(null))).toBe(true);
    expect(cmdState.contextTarget).toBeNull();
    cmdState.contextTarget = { kind: "sidebar", path: ZIP, rowKind: "pinned-file" };
    expect(await archiveGate("Move to Trash", ctx(info))).toBe(false);
    cmdState.contextTarget = { kind: "tab", tabIndex: 0 };
    expect(await archiveGate("Close Tab", ctx(info))).toBe(false);
  });
});

describe("context menus inside an archive", () => {
  const labels = (items: MenuItemDef[]): string[] =>
    items.flatMap(it => (it.kind === "item" ? [it.label] : it.kind === "sub" ? [it.label, ...labels(it.children)] : []));

  it("leave out what's refused, and the submenus that leaves empty", () => {
    const file = labels(withoutRefused(CONTEXT_FILE));
    for (const gone of ["Cut", "Rename", "Move to Trash", "Duplicate", "Compress →", "Tag →", "Git: Stage"]) expect(file).not.toContain(gone);
    for (const kept of ["Open", "Copy", "Copy Path", "Extract →", "Properties"]) expect(file).toContain(kept);
    const empty = labels(withoutRefused(CONTEXT_EMPTY));
    expect(empty).not.toContain("New");
    expect(empty).not.toContain("Paste");
    expect(empty).toContain("Refresh");
  });

  it("never start or end with a separator, nor show two in a row", () => {
    const items = withoutRefused(CONTEXT_FILE);
    expect(items[0].kind).not.toBe("sep");
    expect(items[items.length - 1].kind).not.toBe("sep");
    items.forEach((it, i) => { if (it.kind === "sep") expect(items[i - 1].kind).not.toBe("sep"); });
  });
});

describe("the pane's banner", () => {
  it("says it's read-only, and what the listing left out", () => {
    expect(bannerLines(info)).toEqual({ title: "Read-only: inside “photos.zip”. Copy, drag or extract files to use them.", notes: [] });
    expect(bannerLines({ ...info, leftOut: 2, duplicates: true, encrypted: 1 }).notes).toEqual([
      "2 entries left out: their names lead outside the archive.",
      "Some names are used by more than one entry: one of each is shown.",
      "1 entry protected with a password, which glasshouse can't open.",
    ]);
  });
});

describe("transfers and archives", () => {
  const inZip = (p: string) => (p.startsWith(`${ZIP}/`) ? place(ZIP, p.slice(ZIP.length + 1)) : p === ZIP ? place(ZIP, "") : null);

  it("refuse anything into an archive", async () => {
    vi.mocked(api.archiveLocate).mockImplementation(async p => inZip(p));
    expect(await checkArchives([{ path: "/h/a.txt" }], `${ZIP}/2026`, "copy")).toBeNull();
    expect(dialogs.showToast).toHaveBeenCalledWith(expect.objectContaining({
      message: "“photos.zip” is an archive, which is read-only: nothing can be copied or moved into it.",
    }));
  });

  it("make a move out of an archive a copy, and leave others alone", async () => {
    vi.mocked(api.archiveLocate).mockImplementation(async p => inZip(p));
    expect(await checkArchives([{ path: `${ZIP}/2026/a.jpg` }], "/h/out", "move")).toBe("copy");
    expect(await checkArchives([{ path: "/h/a.txt" }], "/h/out", "move")).toBe("move");
    // The zip file itself is a file like any other.
    expect(await checkArchives([{ path: ZIP }], "/h/out", "move")).toBe("move");
    expect(dialogs.showConfirm).not.toHaveBeenCalled();
  });

  it("ask before a very large extraction, or one bigger than the free space", async () => {
    vi.mocked(api.archiveLocate).mockImplementation(async p => inZip(p));
    vi.mocked(api.archiveMeasure).mockResolvedValue({ files: 3, folders: 1, bytes: 5000 });
    vi.mocked(api.pathSpace).mockResolvedValue({ free: 100, total: 1000 } as Awaited<ReturnType<typeof api.pathSpace>>);
    expect(await checkArchives([{ path: `${ZIP}/big` }], "/h/out", "copy")).toBeNull();
    expect(dialogs.showConfirm).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining("Extract anyway?") }));
    dialogs.showConfirm.mockResolvedValueOnce(true);
    expect(await checkArchives([{ path: `${ZIP}/big` }], "/h/out", "copy")).toBe("copy");
  });

  it("run what the check says, and the result says so for undo", async () => {
    const copied: string[] = [];
    const deps: TransferDeps = {
      list: async () => [],
      ask: async () => "keep-both",
      copy: async (src): Promise<TransferReport | void> => { copied.push(src); },
      move: async () => { throw new Error("a move out of an archive"); },
      trash: async () => {},
      check: async () => "copy",
      windows: false,
    };
    const res = await runTransfer([{ path: `${ZIP}/a.jpg` }], "/h/out", "move", deps);
    expect(copied).toEqual([`${ZIP}/a.jpg`]);
    expect(res?.op).toBe("copy");
    expect(res?.done).toEqual([{ src: `${ZIP}/a.jpg`, dst: "/h/out/a.jpg" }]);
    expect(await runTransfer([{ path: "/h/a" }], "/h/out", "copy", { ...deps, check: async () => null })).toBeNull();
  });
});

describe("opening", () => {
  it("opens a file inside a zip as a read-only copy, and says so", async () => {
    vi.mocked(api.archiveLocate).mockResolvedValue(place(ZIP, "2026/a.jpg"));
    vi.mocked(api.archiveReadEntry).mockResolvedValue("/cache/1/a.jpg");
    await openFile(`${ZIP}/2026/a.jpg`);
    expect(api.archiveReadEntry).toHaveBeenCalledWith(`${ZIP}/2026/a.jpg`, "op-1");
    expect(api.openWithDefaultStrict).toHaveBeenCalledWith("/cache/1/a.jpg", false);
    expect(dialogs.showToast).toHaveBeenCalledWith(expect.objectContaining({
      message: "Opened a read-only copy of “a.jpg”: changes to it aren't saved into “photos.zip”.",
    }));
  });

  it("offers Extract To… for an entry too large to open", async () => {
    vi.mocked(api.archiveLocate).mockResolvedValue(place(ZIP, "big.iso"));
    vi.mocked(api.archiveReadEntry).mockRejectedValue(new BackendError({ kind: "tooLarge", path: null, message: "“big.iso” is 900 MB…", detail: "" }));
    await openFile(`${ZIP}/big.iso`);
    expect(dialogs.showChoice).toHaveBeenCalledWith(expect.objectContaining({ choices: [expect.objectContaining({ label: "Extract To…" })] }));
    expect(api.openWithDefaultStrict).not.toHaveBeenCalled();
  });

  it("doesn't open an archive inside an archive in place", async () => {
    vi.mocked(api.archiveLocate).mockResolvedValue(place(ZIP, "inner.zip"));
    await openFile(`${ZIP}/inner.zip`, { goTo: vi.fn() });
    expect(dialogs.showChoice.mock.calls[0][0].message).toBe("“inner.zip” is an archive inside “photos.zip”. Extract it to open it.");
    expect(api.archiveReadEntry).not.toHaveBeenCalled();
  });

  it("opens a zip as a folder from the pane, once it's been read", async () => {
    vi.mocked(api.archiveLocate).mockResolvedValue(place(ZIP, ""));
    vi.mocked(api.listPlace).mockResolvedValue({ archive: info, entries: [] as FileEntry[] });
    const goTo = vi.fn();
    await openFile(ZIP, { goTo });
    expect(goTo).toHaveBeenCalledWith(ZIP);
    expect(api.openWithDefaultStrict).not.toHaveBeenCalled();
  });

  it("opens a zip with the default app when the setting says so, or from Open With", async () => {
    vi.mocked(api.archiveLocate).mockResolvedValue(place(ZIP, ""));
    const goTo = vi.fn();
    await openFile(ZIP);
    setOpenArchives("default");
    await openFile(ZIP, { goTo });
    expect(goTo).not.toHaveBeenCalled();
    expect(api.openWithDefaultStrict).toHaveBeenCalledTimes(2);
  });

  it("offers the default app when the zip can't be read", async () => {
    vi.mocked(api.archiveLocate).mockResolvedValue(place(ZIP, ""));
    vi.mocked(api.listPlace).mockRejectedValue(new Error("it isn't a zip archive that can be read here"));
    dialogs.showChoice.mockResolvedValueOnce("default");
    const goTo = vi.fn();
    await openFile(ZIP, { goTo });
    expect(dialogs.showChoice.mock.calls[0][0].message).toContain("Couldn't show what's in “photos.zip”");
    expect(goTo).not.toHaveBeenCalled();
    expect(api.openWithDefaultStrict).toHaveBeenCalledWith(ZIP, false);
  });

  it("offers Extract or the default app for a tar or 7z archive", async () => {
    dialogs.showChoice.mockResolvedValueOnce("default");
    await openFile("/h/src.tar.gz", { goTo: vi.fn() });
    expect(dialogs.showChoice.mock.calls[0][0].choices.map(c => c.label)).toEqual(["Open with Default App", "Extract To…", "Extract Here"]);
    expect(api.openWithDefaultStrict).toHaveBeenCalledWith("/h/src.tar.gz", false);
    // Cancelled: nothing opens.
    await openFile("/h/src.7z", { goTo: vi.fn() });
    expect(api.openWithDefaultStrict).toHaveBeenCalledTimes(1);
  });
});
