// @vitest-environment happy-dom
// useTabState against a fake backend: re-reads that find nothing new render
// nothing, re-lists keep the selection on its files, navigating drops the
// old folder's rows at once, bursts of reports are spaced out, a tab in
// the background waits until it's shown, and a tab on a device that went
// goes home.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FileEntry, GitInfo } from "./api";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Every read returns fresh objects, as the backend does.
const fake = vi.hoisted(() => ({
  dirs: {} as Record<string, FileEntry[]>,
  git: null as GitInfo | null,
  onFsChanged: [] as Array<(e: { payload: string }) => void>,
  onDeviceGone: [] as Array<(e: { payload: unknown }) => void>,
  // Folders inside zips, by path: their listing says which archive.
  archives: {} as Record<string, string>,
  copy: <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T,
}));
vi.mock("./api", () => {
  const readDir = vi.fn(async (p: string, _hidden?: boolean) => fake.copy(fake.dirs[p] ?? []));
  return {
  readDir,
  // A real folder's listing, as the app's listPlace gives one.
  listPlace: vi.fn(async (p: string, hidden: boolean) => {
    const entries = await readDir(p, hidden);
    const file = fake.archives[p];
    if (file === "gone") throw new Error("it isn't a zip archive that can be read here");
    return { archive: file ? { file, inner: p.slice(file.length + 1), leftOut: 0, duplicates: false, encrypted: 0 } : null, entries };
  }),
  cancelOp: vi.fn(async () => {}),
  gitStatus: vi.fn(async () => fake.copy(fake.git)),
  watchDir: vi.fn(async () => {}),
  unwatchDir: vi.fn(async () => {}),
  appendRecent: vi.fn(async () => {}),
  homeDir: vi.fn(async () => "/home/ann"),
  };
});
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (name: string, cb: (e: { payload: unknown }) => void) => {
    if (name === "device-gone") {
      fake.onDeviceGone.push(cb);
      return () => { fake.onDeviceGone = fake.onDeviceGone.filter(f => f !== cb); };
    }
    fake.onFsChanged.push(cb);
    return () => { fake.onFsChanged = fake.onFsChanged.filter(f => f !== cb); };
  }),
}));

import { gitStatus, homeDir, readDir, watchDir } from "./api";
import { forgetArchives } from "./archivePlace";
import { REFRESH_GAP_MS } from "./refreshGate";
import { useTabState, type TabSeed, type UseTabResult } from "./state";
import type { TabSort } from "./session";

const entry = (dir: string, name: string): FileEntry => ({
  name, path: `${dir}/${name}`, kind: "text", size: 1, modified_ms: 0,
  hidden: false, ext: "", is_symlink: false, lossy: false, git: null,
});

let tab: UseTabResult;
let renders = 0;
let shown = true;
let startSort: TabSort | undefined;
let seed: TabSeed | undefined;
function Host() {
  tab = useTabState("/w", true, shown, startSort, seed);
  renders++;
  return null;
}

let host: HTMLDivElement;
let root: Root;
// Past the hook's 60 ms fetch debounce, and the fetch's own promises.
const settle = () => act(async () => { await new Promise(r => setTimeout(r, 90)); });
const wait = (ms: number) => act(async () => { await new Promise(r => setTimeout(r, ms)); });
const report = (path: string) => { for (const cb of fake.onFsChanged) cb({ payload: path }); };
// A watcher report, then long enough for its listing and the gap after it,
// so the next report lists at once (see refreshGate.ts).
const fsChanged = async (path: string) => {
  act(() => report(path));
  await wait(REFRESH_GAP_MS + 60);
};
const reads = () => vi.mocked(readDir).mock.calls.length;

beforeEach(async () => {
  fake.dirs = { "/w": ["a", "b", "c"].map(n => entry("/w", n)), "/x": [entry("/x", "z")] };
  fake.git = { repo_root: "/w", branch: "main", ahead: 0, behind: 0, dirty: 1 };
  fake.onFsChanged = [];
  fake.onDeviceGone = [];
  fake.archives = {};
  forgetArchives();
  renders = 0;
  shown = true;
  host = document.createElement("div");
  root = createRoot(host);
  act(() => root.render(<Host />));
  await settle();
});
afterEach(() => {
  act(() => root.unmount());
  vi.mocked(readDir).mockClear();
  vi.mocked(gitStatus).mockClear();
  vi.mocked(homeDir).mockClear();
});

describe("useTabState re-reads", () => {
  it("render nothing when the folder hasn't changed", async () => {
    expect(tab.state.entries.map(e => e.name)).toEqual(["a", "b", "c"]);
    expect(tab.state.gitInfo?.dirty).toBe(1);
    // TabShell hands the hook's result to App whenever it's a new object, and
    // App then re-renders every pane.
    const result = tab;
    const before0 = reads();
    await fsChanged("/w");
    expect(tab).toBe(result);
    // React may render once to find the state unchanged; after that, none.
    const before = renders;
    await fsChanged("/w");
    await fsChanged("/w");
    expect(reads()).toBe(before0 + 3);
    expect(renders).toBe(before);
    expect(tab).toBe(result);
  });

  it("keep the selection and focus on the same files when one appears before them", async () => {
    act(() => { tab.actions.setSelected([1, 2]); tab.actions.setFocusIndex(1); });
    fake.dirs["/w"].unshift(entry("/w", "0-new"));
    await fsChanged("/w");
    const { entries, selected, focusIndex } = tab.state;
    expect(entries.map(e => e.name)).toEqual(["0-new", "a", "b", "c"]);
    expect(selected.map(i => entries[i].name)).toEqual(["b", "c"]);
    expect(entries[focusIndex].name).toBe("b");
  });

  it("show a changed git status", async () => {
    const { gitInfo } = tab.state;
    fake.git = { ...fake.git!, dirty: 2 };
    await fsChanged("/w");
    expect(tab.state.gitInfo).not.toBe(gitInfo);
    expect(tab.state.gitInfo?.dirty).toBe(2);
  });

  it("list once at once and once more after a burst of reports, showing the last change", async () => {
    await wait(REFRESH_GAP_MS);
    const before = reads();
    act(() => {
      for (const n of ["d", "e", "f", "g"]) {
        fake.dirs["/w"].push(entry("/w", n));
        report("/w");
      }
    });
    await wait(20);
    expect(reads()).toBe(before + 1);
    await wait(REFRESH_GAP_MS + 60);
    expect(reads()).toBe(before + 2);
    expect(tab.state.entries.map(e => e.name)).toEqual(["a", "b", "c", "d", "e", "f", "g"]);
  });

  it("list at once on an explicit refresh, even right after a report's listing", async () => {
    act(() => report("/w"));
    await wait(20);
    const before = reads();
    fake.dirs["/w"].push(entry("/w", "renamed"));
    act(() => tab.actions.refresh());
    await settle();
    expect(reads()).toBe(before + 1);
    expect(tab.state.entries.map(e => e.name)).toContain("renamed");
    // The rows stayed on screen meanwhile.
    expect(tab.state.loading).toBe(false);
  });

  it("ask git status for a count since the refresh began", async () => {
    await fsChanged("/w");
    const [path, maxAge] = vi.mocked(gitStatus).mock.calls.at(-1)!;
    expect(path).toBe("/w");
    expect(maxAge).toBeLessThan(REFRESH_GAP_MS);
  });
});

describe("useTabState sort", () => {
  afterEach(() => { startSort = undefined; });

  it("starts with Name ascending, or the sort it's given", async () => {
    expect([tab.state.sortKey, tab.state.sortDir]).toEqual(["name", "asc"]);
    act(() => root.unmount());
    startSort = { key: "modified", dir: "desc" };
    root = createRoot(host);
    act(() => root.render(<Host />));
    await settle();
    expect([tab.state.sortKey, tab.state.sortDir]).toEqual(["modified", "desc"]);
  });
});

describe("useTabState seed", () => {
  afterEach(() => { seed = undefined; });

  it("starts with a copied tab's history and filters, and Back goes there", async () => {
    act(() => root.unmount());
    seed = { back: ["/x"], forward: ["/w/a"], search: "b", tagFilter: "work" };
    root = createRoot(host);
    act(() => root.render(<Host />));
    await settle();
    expect([tab.state.path, tab.state.historyBack, tab.state.historyForward]).toEqual(["/w", ["/x"], ["/w/a"]]);
    expect([tab.state.searchQuery, tab.state.tagFilter]).toEqual(["b", "work"]);
    act(() => tab.actions.back());
    await settle();
    expect(tab.state.path).toBe("/x");
    // The seed's lists aren't the tab's: navigating left them as they were.
    expect(seed.back).toEqual(["/x"]);
  });

  const remount = (s: TabSeed) => {
    act(() => root.unmount());
    vi.mocked(readDir).mockClear();
    seed = s;
    root = createRoot(host);
    act(() => root.render(<Host />));
  };
  const blank = { back: [], forward: [], search: "", tagFilter: null };

  it("with the rows already listed, renders them at once and doesn't list again", async () => {
    remount({ ...blank, listed: { hidden: true, entries: [entry("/w", "seeded")] } });
    // The first render, before any timer or promise.
    expect(tab.state.entries.map(e => e.name)).toEqual(["seeded"]);
    expect([tab.state.loading, tab.state.showHidden]).toEqual([false, true]);
    await settle();
    expect(reads()).toBe(0);
    expect(tab.state.entries.map(e => e.name)).toEqual(["seeded"]);
    // A refresh lists as usual, with the seed's Show Hidden.
    act(() => tab.actions.refresh());
    await settle();
    expect(vi.mocked(readDir).mock.calls).toEqual([["/w", true]]);
    expect(tab.state.entries.map(e => e.name)).toEqual(["a", "b", "c"]);
  });

  it("with the listing still running, shows the folder loading and takes that listing, with no debounce", async () => {
    let done!: (rows: FileEntry[]) => void;
    const pending = new Promise<FileEntry[]>(r => { done = r; });
    remount({ ...blank, listed: { hidden: false, pending } });
    expect([tab.state.loading, tab.state.entries.length]).toEqual([true, 0]);
    await act(async () => { done([entry("/w", "late")]); await pending; });
    // Before the 60 ms debounce could have run.
    expect(tab.state.entries.map(e => e.name)).toEqual(["late"]);
    expect(tab.state.loading).toBe(false);
    await settle();
    expect(reads()).toBe(0);
  });

  it("shows a seeded listing's error as the tab's own", async () => {
    remount({ ...blank, listed: { hidden: false, pending: Promise.reject(new Error("no such folder")) } });
    await settle();
    expect(tab.state.loading).toBe(false);
    expect(tab.state.error).toContain("no such folder");
    expect(reads()).toBe(0);
  });

  it("lists afresh once Show Hidden or the folder changes", async () => {
    remount({ ...blank, listed: { hidden: false, entries: [entry("/w", "seeded")] } });
    act(() => tab.actions.setShowHidden(true));
    await settle();
    expect(vi.mocked(readDir).mock.calls).toEqual([["/w", true]]);
    act(() => tab.actions.setShowHidden(false));
    await settle();
    expect(vi.mocked(readDir).mock.calls).toEqual([["/w", true], ["/w", false]]);
    expect(tab.state.entries.map(e => e.name)).toEqual(["a", "b", "c"]);
  });
});

describe("useTabState in a background tab", () => {
  it("doesn't re-list on reports, and lists once when shown again", async () => {
    shown = false;
    act(() => root.render(<Host />));
    const before = reads();
    fake.dirs["/w"].push(entry("/w", "d"));
    await fsChanged("/w");
    await fsChanged("/w");
    expect(reads()).toBe(before);
    expect(tab.state.entries.map(e => e.name)).toEqual(["a", "b", "c"]);
    shown = true;
    act(() => root.render(<Host />));
    await wait(20);
    expect(reads()).toBe(before + 1);
    expect(tab.state.entries.map(e => e.name)).toEqual(["a", "b", "c", "d"]);
    // Nothing missed since: showing it again lists nothing.
    shown = false;
    act(() => root.render(<Host />));
    shown = true;
    act(() => root.render(<Host />));
    await wait(20);
    expect(reads()).toBe(before + 1);
  });
});

describe("useTabState navigation", () => {
  it("drops the old folder's rows and selection at once, then lists the new one", async () => {
    act(() => tab.actions.setSelected([0, 2]));
    act(() => tab.actions.goTo("/x"));
    expect(tab.state.entries).toEqual([]);
    expect(tab.state.selected).toEqual([]);
    expect(tab.state.loading).toBe(true);
    await settle();
    expect(tab.state.path).toBe("/x");
    expect(tab.state.entries.map(e => e.name)).toEqual(["z"]);
    expect(tab.state.loading).toBe(false);
    // A navigation takes a dirty count up to one poll old.
    expect(vi.mocked(gitStatus).mock.calls.at(-1)).toEqual(["/x", 30000]);
  });
});

describe("useTabState inside an archive", () => {
  const open = async (path: string) => {
    act(() => tab.actions.goTo(path));
    await settle();
  };
  beforeEach(() => {
    fake.dirs["/w"].push(entry("/w", "p.zip"));
    fake.dirs["/w/p.zip"] = [entry("/w/p.zip", "d")];
    fake.dirs["/w/p.zip/d"] = [entry("/w/p.zip/d", "f.txt")];
    fake.archives = { "/w/p.zip": "/w/p.zip", "/w/p.zip/d": "/w/p.zip" };
  });

  it("knows the archive, asks no git status, and watches the folder holding it", async () => {
    vi.mocked(gitStatus).mockClear();
    vi.mocked(watchDir).mockClear();
    await open("/w/p.zip/d");
    expect(tab.state.archive?.file).toBe("/w/p.zip");
    expect(tab.state.entries.map(e => e.name)).toEqual(["f.txt"]);
    expect(tab.state.gitInfo).toBeNull();
    expect(gitStatus).not.toHaveBeenCalled();
    // Once its listing says it's inside an archive (the first watch, before
    // that, finds no folder to watch).
    expect(vi.mocked(watchDir).mock.calls.at(-1)).toEqual(["/w"]);
    await open("/x");
    expect(tab.state.archive).toBeNull();
  });

  it("goes Up from the archive's root to its folder, with the archive selected", async () => {
    await open("/w/p.zip/d");
    act(() => tab.actions.up());
    await settle();
    expect(tab.state.path).toBe("/w/p.zip");
    act(() => tab.actions.up());
    await settle();
    expect(tab.state.path).toBe("/w");
    const { entries, selected } = tab.state;
    expect(selected.map(i => entries[i].name)).toEqual(["p.zip"]);
  });

  it("goes to the folder that held an archive that can't be read anymore", async () => {
    await open("/w/p.zip/d");
    fake.archives["/w/p.zip/d"] = "gone";
    await fsChanged("/w");
    await settle();
    expect(tab.state.path).toBe("/w");
    expect(tab.state.error).toBeNull();
  });
});

describe("useTabState when a device goes", () => {
  // The backend names the mount points that went, to every window.
  const gone = async (payload: unknown) => {
    act(() => { for (const cb of fake.onDeviceGone) cb({ payload }); });
    await settle();
  };
  const open = async (path: string) => {
    act(() => tab.actions.goTo(path));
    await settle();
  };

  it("goes home from a folder on it", async () => {
    await open("/run/media/ann/STICK/photos");
    await gone(["/run/media/ann/STICK"]);
    expect(tab.state.path).toBe("/home/ann");
    // Back still leads where it was: the stick may be plugged in again.
    expect(tab.state.historyBack.at(-1)).toBe("/run/media/ann/STICK/photos");
  });

  it("goes home from the mount point itself", async () => {
    await open("/run/media/ann/STICK");
    await gone(["/mnt/other", "/run/media/ann/STICK"]);
    expect(tab.state.path).toBe("/home/ann");
  });

  it("stays where it is when another device goes", async () => {
    await gone(["/run/media/ann/STICK"]);
    expect(tab.state.path).toBe("/w");
    await open("/run/media/ann/STICK2/x");
    await gone(["/run/media/ann/STICK"]);
    expect(tab.state.path).toBe("/run/media/ann/STICK2/x");
    expect(vi.mocked(homeDir)).not.toHaveBeenCalled();
  });

  it("goes home in a background tab too", async () => {
    await open("/run/media/ann/STICK");
    shown = false;
    act(() => root.render(<Host />));
    await gone(["/run/media/ann/STICK"]);
    expect(tab.state.path).toBe("/home/ann");
  });

  it("takes a report that isn't a list of paths as nothing", async () => {
    await open("/run/media/ann/STICK");
    await gone("/run/media/ann/STICK");
    await gone([7, null, { path: "/run/media/ann/STICK" }, "", "/"]);
    await gone(null);
    expect(tab.state.path).toBe("/run/media/ann/STICK");
  });

  it("stops listening when the tab closes", () => {
    expect(fake.onDeviceGone).toHaveLength(1);
    act(() => root.unmount());
    expect(fake.onDeviceGone).toHaveLength(0);
    root = createRoot(host);
  });
});

describe("useTabState reveal", () => {
  const sel = () => tab.state.selected.map(i => tab.state.entries[i].name);
  const at = (i: number) => tab.state.entries[i]?.name;

  it("opens the file's folder with the file alone selected, focused and anchored, and the filters cleared", async () => {
    fake.dirs["/x"] = ["y", "z"].map(n => entry("/x", n));
    act(() => { tab.actions.setSearchQuery("a"); tab.actions.setTagFilter("red"); });
    let shown!: Promise<string>;
    act(() => { shown = tab.actions.reveal("/x/z"); });
    await settle();
    await expect(shown).resolves.toBe("selected");
    expect(tab.state.path).toBe("/x");
    expect(sel()).toEqual(["z"]);
    expect([at(tab.state.focusIndex), at(tab.state.anchorIndex)]).toEqual(["z", "z"]);
    expect([tab.state.searchQuery, tab.state.tagFilter]).toEqual(["", null]);
    expect(tab.state.historyBack).toEqual(["/w"]);
  });

  it("re-lists the folder shown, so a file made since is found, without blanking the rows", async () => {
    act(() => tab.actions.setSelected([0]));
    fake.dirs["/w"].push(entry("/w", "new"));
    let shown!: Promise<string>;
    act(() => { shown = tab.actions.reveal("/w/new"); });
    expect(tab.state.entries.map(e => e.name)).toEqual(["a", "b", "c"]);
    await settle();
    await expect(shown).resolves.toBe("selected");
    expect(sel()).toEqual(["new"]);
    expect(tab.state.loading).toBe(false);
    expect(tab.state.historyBack).toEqual([]);
  });

  it("selects several items of one folder, focused on the first given, and skips the ones elsewhere or gone", async () => {
    fake.dirs["/x"] = ["y", "z", "q"].map(n => entry("/x", n));
    let shown!: Promise<string>;
    act(() => { shown = tab.actions.reveal(["/x/z", "/x/gone", "/w/a", "/x/y"]); });
    await settle();
    await expect(shown).resolves.toBe("selected");
    expect(tab.state.path).toBe("/x");
    expect(sel()).toEqual(["z", "y"]);
    expect([at(tab.state.focusIndex), at(tab.state.anchorIndex)]).toEqual(["z", "z"]);
  });

  it("says so when the listing doesn't have the file (hidden files off)", async () => {
    let shown!: Promise<string>;
    act(() => { shown = tab.actions.reveal("/x/.secret"); });
    await settle();
    await expect(shown).resolves.toBe("not-listed");
    expect(tab.state.path).toBe("/x");
    expect(tab.state.selected).toEqual([]);
  });

  it("gives way to a navigation that comes before the listing", async () => {
    let shown!: Promise<string>;
    act(() => { shown = tab.actions.reveal("/x/z"); });
    act(() => tab.actions.goTo("/w"));
    await expect(shown).resolves.toBe("dropped");
    await settle();
    expect(tab.state.path).toBe("/w");
    expect(tab.state.selected).toEqual([]);
  });

  it("gives up when the folder can't be listed", async () => {
    vi.mocked(readDir).mockImplementationOnce(async () => { throw "Permission denied (os error 13)"; });
    let shown!: Promise<string>;
    act(() => { shown = tab.actions.reveal("/locked/f"); });
    await settle();
    await expect(shown).resolves.toBe("dropped");
    expect(tab.state.error).toContain("Permission denied");
  });

  it("doesn't take a listing that began before it", async () => {
    // A report's listing is in flight when the reveal asks for a fresh one.
    let release!: () => void;
    vi.mocked(readDir).mockImplementationOnce(async () => {
      const before = fake.copy(fake.dirs["/w"]);
      await new Promise<void>(r => { release = r; });
      return before;
    });
    await wait(REFRESH_GAP_MS);
    act(() => report("/w"));
    await wait(10);
    fake.dirs["/w"].push(entry("/w", "late"));
    let shown!: Promise<string>;
    act(() => { shown = tab.actions.reveal("/w/late"); });
    act(() => release());
    await settle();
    await expect(shown).resolves.toBe("selected");
    expect(sel()).toEqual(["late"]);
  });
});
