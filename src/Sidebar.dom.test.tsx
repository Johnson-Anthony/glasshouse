// @vitest-environment happy-dom
// The sidebar tree against a fake disk: it watches the open folders on show,
// lists a folder again when the watcher reports it, drops what it kept for a
// folder that's gone, and a row whose folder is gone goes away when clicked
// instead of opening. And the DEVICES group: it's told about changes only
// while it's on show, and nothing is mounted except by a click.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Drive, FileEntry } from "./api";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The disk is a set of folder paths under /h.
const fake = vi.hoisted(() => ({
  folders: new Set<string>(),
  onFsChanged: [] as Array<(e: { payload: string }) => void>,
  onDevices: [] as Array<(e: { payload: unknown }) => void>,
}));
// Over the real module: the group menus (menus.tsx) bring in modules that
// read other api functions as they load.
vi.mock("./api", async importOriginal => {
  const real = await importOriginal<typeof import("./api")>();
  const parentOf = (p: string) => p.slice(0, p.lastIndexOf("/")) || "/";
  const readDir = vi.fn(async (p: string): Promise<FileEntry[]> => {
    if (!fake.folders.has(p)) throw new Error(`read_dir(${p}): No such file or directory (os error 2)`);
    return [...fake.folders].filter(f => f !== p && parentOf(f) === p).sort().map(path => ({
      name: path.slice(path.lastIndexOf("/") + 1), path, kind: "folder", size: 0, modified_ms: 0,
      hidden: false, ext: "", is_symlink: false, lossy: false, git: null,
    }));
  });
  return {
    ...real,
    readDir,
    listDir: vi.fn(async (p: string) => readDir(p).catch(() => [])),
    pathKind: vi.fn(async (p: string) => (fake.folders.has(p) ? "folder" : null)),
    homeDir: vi.fn(async () => "/h"),
    drives: vi.fn(async () => []),
    devicesWatch: vi.fn(async () => {}),
    devicesUnwatch: vi.fn(async () => {}),
    listWslDistros: vi.fn(async () => []),
    pickDirectory: vi.fn(async () => null),
    watchDir: vi.fn(async () => {}),
    unwatchDir: vi.fn(async () => {}),
    // The TAGS group prunes the tag store when shown (tags.ts).
    readTags: vi.fn(async () => ({})),
    writeTags: vi.fn(async () => {}),
  };
});
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (name: string, cb: (e: { payload: unknown }) => void) => {
    if (name === "devices-changed") {
      fake.onDevices.push(cb);
      return () => { fake.onDevices = fake.onDevices.filter(f => f !== cb); };
    }
    fake.onFsChanged.push(cb);
    return () => { fake.onFsChanged = fake.onFsChanged.filter(f => f !== cb); };
  }),
}));
// Mounting and ejecting themselves are the backend's.
vi.mock("./deviceActions", () => ({
  mountDevice: vi.fn(async () => "/run/media/ann/DATA"),
  removeDevice: vi.fn(async () => true),
}));

import { devicesUnwatch, devicesWatch, drives, readDir, unwatchDir, watchDir } from "./api";
import { mountDevice, removeDevice } from "./deviceActions";
import { REFRESH_GAP_MS } from "./refreshGate";
import { Sidebar } from "./Sidebar";

let host: HTMLDivElement;
let root: Root;
const goTo = vi.fn();
const noop = () => {};

const settle = () => act(async () => { await new Promise(r => setTimeout(r, 20)); });
const wait = (ms: number) => act(async () => { await new Promise(r => setTimeout(r, ms)); });
// The tree's rows, by path.
const rows = () => [...host.querySelectorAll<HTMLElement>(".tree-row")].map(r => r.title);
const rowOf = (path: string) => host.querySelector<HTMLElement>(`.tree-row[title="${path}"]`)!;
const click = async (el: Element) => {
  act(() => { el.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
  await settle();
};
const toggle = (path: string) => click(rowOf(path).querySelector(".chev")!);
const report = async (path: string) => {
  act(() => { for (const cb of fake.onFsChanged) cb({ payload: path }); });
  await settle();
};
const listings = (path: string) => vi.mocked(readDir).mock.calls.filter(([p]) => p === path).length;
const watchCalls = (fn: typeof watchDir) => vi.mocked(fn).mock.calls.map(([p]) => p);

beforeEach(async () => {
  localStorage.clear();
  fake.folders = new Set(["/h", "/h/a", "/h/a/x", "/h/b"]);
  fake.onFsChanged = [];
  fake.onDevices = [];
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root.render(
    <Sidebar activePath="/elsewhere" onGoTo={goTo} pins={[]} onAddPin={noop} tags={{}}
             savedRemotes={[]} onOpenConnectDialog={noop} onRemoteClick={noop} />,
  ));
  await settle();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.clearAllMocks();
});

describe("the sidebar tree", () => {
  it("lists home at startup and watches it", () => {
    expect(rows()).toEqual(["/h", "/h/a", "/h/b"]);
    expect(watchCalls(watchDir)).toEqual(["/h"]);
  });

  it("watches a folder while it's open, and unwatches it when it's collapsed", async () => {
    await toggle("/h/a");
    expect(rows()).toEqual(["/h", "/h/a", "/h/a/x", "/h/b"]);
    expect(watchCalls(watchDir)).toEqual(["/h", "/h/a"]);
    await toggle("/h/a");
    expect(rows()).toEqual(["/h", "/h/a", "/h/b"]);
    expect(watchCalls(unwatchDir)).toEqual(["/h/a"]);
  });

  it("lists just the reported folder again, and a folder deleted from it goes with what was kept for it", async () => {
    await toggle("/h/a");
    fake.folders.delete("/h/a/x");
    fake.folders.delete("/h/a");
    const before = vi.mocked(readDir).mock.calls.length;
    await report("/h");
    expect(vi.mocked(readDir).mock.calls.slice(before).map(([p]) => p)).toEqual(["/h"]);
    expect(rows()).toEqual(["/h", "/h/b"]);
    expect(watchCalls(unwatchDir)).toEqual(["/h/a"]);

    // A new folder of that name starts out closed, and opens to what's in it now.
    fake.folders.add("/h/a");
    fake.folders.add("/h/a/y");
    await wait(REFRESH_GAP_MS);
    await report("/h");
    expect(rows()).toEqual(["/h", "/h/a", "/h/b"]);
    await toggle("/h/a");
    expect(rows()).toEqual(["/h", "/h/a", "/h/a/y", "/h/b"]);
  });

  it("drops an open folder that's gone when it's reported, and lists its parent again", async () => {
    await toggle("/h/a");
    fake.folders.delete("/h/a/x");
    fake.folders.delete("/h/a");
    const before = listings("/h");
    await report("/h/a");
    expect(listings("/h")).toBe(before + 1);
    expect(rows()).toEqual(["/h", "/h/b"]);
    expect(watchCalls(unwatchDir)).toEqual(["/h/a"]);
  });

  it("spaces out a burst of reports for one folder", async () => {
    const before = listings("/h");
    for (let i = 0; i < 5; i++) await report("/h");
    expect(listings("/h")).toBe(before + 1);
    await wait(REFRESH_GAP_MS + 60);
    expect(listings("/h")).toBe(before + 2);
  });

  it("ignores reports for folders it doesn't show open", async () => {
    const before = vi.mocked(readDir).mock.calls.length;
    await report("/h/a");
    await report("/somewhere/else");
    expect(vi.mocked(readDir).mock.calls.length).toBe(before);
  });

  it("lists a folder again when it's opened after a while closed", async () => {
    await toggle("/h/a");
    await toggle("/h/a");
    fake.folders.add("/h/a/y");
    await toggle("/h/a");
    expect(rows()).toEqual(["/h", "/h/a", "/h/a/x", "/h/a/y", "/h/b"]);
  });

  it("opens a folder row that's there", async () => {
    await click(rowOf("/h/b"));
    expect(goTo).toHaveBeenCalledWith("/h/b");
  });

  it("removes a clicked row whose folder is gone instead of opening it", async () => {
    fake.folders.delete("/h/b");
    await click(rowOf("/h/b"));
    expect(goTo).not.toHaveBeenCalled();
    expect(rows()).toEqual(["/h", "/h/a"]);
  });

  it("does the same for Enter on such a row", async () => {
    fake.folders.delete("/h/b");
    // The focus starts on the first row (/h); /h/b is two down.
    act(() => rowOf("/h").focus());
    const key = (k: string) => act(() => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })); });
    key("ArrowDown");
    key("ArrowDown");
    expect(document.activeElement).toBe(rowOf("/h/b"));
    key("Enter");
    await settle();
    expect(goTo).not.toHaveBeenCalled();
    expect(rows()).toEqual(["/h", "/h/a"]);
  });

  it("drops a pruned folder from a Refresh pass instead of listing it", async () => {
    await toggle("/h/a");
    await toggle("/h/a");
    fake.folders.delete("/h/a/x");
    fake.folders.delete("/h/a");
    const before = vi.mocked(readDir).mock.calls.length;
    await click(host.querySelector("[title='Tree options']")!);
    const refresh = [...host.querySelectorAll<HTMLElement>("div")].find(d => d.textContent === "Refresh")!;
    await click(refresh);
    expect(vi.mocked(readDir).mock.calls.slice(before).map(([p]) => p)).toEqual(["/h"]);
    expect(rows()).toEqual(["/h", "/h/b"]);
  });

  it("unwatches everything when it goes", async () => {
    await toggle("/h/a");
    act(() => root.unmount());
    expect(watchCalls(unwatchDir).sort()).toEqual(["/h", "/h/a"]);
    root = createRoot(host);
  });
});

describe("the sidebar's tags", () => {
  const tagRows = () => {
    const group = host.querySelector('[data-sb-group-title="TAGS"]')!.closest(".sb-group")!;
    // Label and count (the first span is the icon).
    return [...group.querySelectorAll(".sb-item")].map(r => `${r.children[1].textContent}${r.children[2].textContent}`);
  };
  const show = async (props: { tags: Record<string, string[]>; tagSet?: "standard" | "classic" }) => {
    act(() => root.render(
      <Sidebar activePath="/elsewhere" onGoTo={goTo} pins={[]} onAddPin={noop} {...props}
               savedRemotes={[]} onOpenConnectDialog={noop} onRemoteClick={noop} />,
    ));
    await settle();
  };

  it("offers a generic set to new users, then the tags in use", async () => {
    await show({ tags: { "/h/a": ["work", "zines"] } });
    expect(tagRows()).toEqual(["important0", "todo0", "work1", "personal0", "archive0", "zines1"]);
  });

  it("keeps the original five for settings saved before", async () => {
    await show({ tags: { "/h/a": ["school"] }, tagSet: "classic" });
    expect(tagRows()).toEqual(["project0", "school1", "secret0", "review0", "archive0"]);
  });
});

describe("the sidebar's devices", () => {
  const GB = 1000 ** 3;
  const device = (over: Partial<Drive>): Drive => ({
    letter: "/", label: "", total: 100 * GB, free: 40 * GB, fs: "ext4", id: "mount:/", kind: "disk",
    mounted: true, can_mount: false, can_unmount: false, can_eject: false, ...over,
  });
  const ROOT = device({});
  const STICK = device({ letter: "/run/media/ann/STICK", label: "STICK", fs: "vfat", id: "/org/freedesktop/UDisks2/block_devices/sdb1", kind: "removable", can_unmount: true, can_eject: true });
  const DATA = device({ letter: "", label: "DATA", fs: "ntfs", id: "/org/freedesktop/UDisks2/block_devices/sdc1", kind: "removable", mounted: false, can_mount: true });

  const group = () => host.querySelector('[data-sb-group-title="DEVICES"]')!.closest(".sb-group")!;
  const deviceRows = () => [...group().querySelectorAll<HTMLElement>(".sb-device")];
  const names = () => deviceRows().map(r => r.querySelector(".sb-device-name")!.textContent);
  const rowNamed = (name: string) => deviceRows().find(r => r.querySelector(".sb-device-name")!.textContent === name)!;
  // The backend's new list, as its watcher sends it.
  const announce = async (list: unknown) => {
    act(() => { for (const cb of fake.onDevices) cb({ payload: list }); });
    await settle();
  };
  const setVisibility = async (state: "visible" | "hidden") => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    await settle();
  };
  afterEach(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
  });

  it("asks to be told about changes while the group is on show, and reads the list once", () => {
    expect(vi.mocked(devicesWatch)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(drives)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(devicesUnwatch)).not.toHaveBeenCalled();
    expect(fake.onDevices).toHaveLength(1);
  });

  it("shows each new list the backend sends", async () => {
    await announce([ROOT, STICK, DATA]);
    expect(names()).toEqual(["/", "STICK", "DATA"]);
    expect(rowNamed("STICK").querySelector(".sb-device-detail")!.textContent).toBe("60.0 GB / 100 GB · vfat");
    expect(rowNamed("DATA").querySelector(".sb-device-detail")!.textContent).toBe("not mounted · ntfs");
    expect(rowNamed("DATA").classList.contains("unmounted")).toBe(true);
    // A mounted row's tooltip is where it is.
    expect(rowNamed("STICK").title).toBe("/run/media/ann/STICK");
    // The stick is pulled out.
    await announce([ROOT]);
    expect(names()).toEqual(["/"]);
  });

  it("stops being told while the group is collapsed", async () => {
    await click(host.querySelector('[data-sb-group-title="DEVICES"]')!);
    expect(vi.mocked(devicesUnwatch)).toHaveBeenCalledTimes(1);
    expect(fake.onDevices).toHaveLength(0);
    expect(deviceRows()).toHaveLength(0);
    await click(host.querySelector('[data-sb-group-title="DEVICES"]')!);
    expect(vi.mocked(devicesWatch)).toHaveBeenCalledTimes(2);
    expect(vi.mocked(drives)).toHaveBeenCalledTimes(2); // what changed meanwhile
    expect(fake.onDevices).toHaveLength(1);
  });

  it("stops being told while the window is hidden, and catches up when it's back", async () => {
    await setVisibility("hidden");
    expect(vi.mocked(devicesUnwatch)).toHaveBeenCalledTimes(1);
    expect(fake.onDevices).toHaveLength(0);
    vi.mocked(drives).mockResolvedValueOnce([ROOT, STICK]);
    await setVisibility("visible");
    expect(vi.mocked(devicesWatch)).toHaveBeenCalledTimes(2);
    expect(names()).toEqual(["/", "STICK"]);
  });

  it("stops being told when the sidebar goes", () => {
    act(() => root.unmount());
    expect(vi.mocked(devicesUnwatch)).toHaveBeenCalledTimes(1);
    expect(fake.onDevices).toHaveLength(0);
    root = createRoot(host);
  });

  it("opens a mounted device on a click, mounting nothing", async () => {
    await announce([ROOT, STICK, DATA]);
    await click(rowNamed("STICK"));
    expect(goTo).toHaveBeenCalledWith("/run/media/ann/STICK");
    expect(vi.mocked(mountDevice)).not.toHaveBeenCalled();
  });

  it("mounts a device that isn't mounted only when its row is clicked, then opens it", async () => {
    await announce([ROOT, STICK, DATA]);
    // Listing it, and every list after, mounts nothing.
    await announce([ROOT, DATA]);
    expect(vi.mocked(mountDevice)).not.toHaveBeenCalled();
    await click(rowNamed("DATA"));
    expect(vi.mocked(mountDevice)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(mountDevice)).toHaveBeenCalledWith(DATA);
    expect(goTo).toHaveBeenCalledWith("/run/media/ann/DATA");
  });

  it("goes nowhere when the mount was declined", async () => {
    vi.mocked(mountDevice).mockResolvedValueOnce(null);
    await announce([ROOT, DATA]);
    await click(rowNamed("DATA"));
    expect(vi.mocked(mountDevice)).toHaveBeenCalledTimes(1);
    expect(goTo).not.toHaveBeenCalled();
  });

  it("offers nothing to click on a volume that can't be mounted from here", async () => {
    await announce([ROOT, { ...DATA, can_mount: false }]);
    await click(rowNamed("DATA"));
    expect(vi.mocked(mountDevice)).not.toHaveBeenCalled();
    expect(goTo).not.toHaveBeenCalled();
  });

  it("has a button that ejects a removable drive without opening it", async () => {
    await announce([ROOT, STICK, device({ letter: "/mnt/share", id: "mount:/mnt/share", kind: "network", fs: "nfs4" })]);
    expect(rowNamed("/").querySelector(".sb-eject")).toBeNull();
    expect(rowNamed("share").querySelector(".sb-eject")).toBeNull();
    const button = rowNamed("STICK").querySelector<HTMLButtonElement>(".sb-eject")!;
    expect(button.getAttribute("aria-label")).toBe("Eject STICK");
    await click(button);
    expect(vi.mocked(removeDevice)).toHaveBeenCalledWith(STICK, "Eject");
    expect(goTo).not.toHaveBeenCalled();
    // The list is read again once it's done.
    expect(vi.mocked(drives)).toHaveBeenCalledTimes(2);
  });

  it("unmounts with the button where the drive can't be ejected", async () => {
    const part = { ...STICK, can_eject: false };
    await announce([ROOT, part]);
    const button = rowNamed("STICK").querySelector<HTMLButtonElement>(".sb-eject")!;
    expect(button.getAttribute("aria-label")).toBe("Unmount STICK");
    await click(button);
    expect(vi.mocked(removeDevice)).toHaveBeenCalledWith(part, "Unmount");
  });

  it("shows a label as text, whatever it holds", async () => {
    const markup = '<img src=x onerror="window.pwned=1"><b>bold</b>';
    await announce([ROOT, { ...STICK, label: markup }, { ...DATA, label: `A${String.fromCharCode(0x202e)}B${String.fromCharCode(0x07)}` }]);
    expect(names()).toEqual(["/", markup, "AB"]);
    expect(group().querySelector("img, b")).toBeNull();
    expect((window as { pwned?: number }).pwned).toBeUndefined();
  });

  it("takes a list that isn't one as no devices", async () => {
    await announce([ROOT, STICK]);
    await announce("not a list");
    expect(deviceRows()).toHaveLength(0);
    await announce([null, 7, { letter: "/mnt/x" }]);
    expect(names()).toEqual(["x"]);
  });

  it("passes the device to the row's menu", async () => {
    const onRowContext = vi.fn();
    act(() => root.render(
      <Sidebar activePath="/elsewhere" onGoTo={goTo} pins={[]} onAddPin={noop} tags={{}} onRowContext={onRowContext}
               savedRemotes={[]} onOpenConnectDialog={noop} onRemoteClick={noop} />,
    ));
    await announce([ROOT, DATA]);
    act(() => { rowNamed("DATA").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); });
    expect(onRowContext).toHaveBeenCalledTimes(1);
    expect(onRowContext.mock.calls[0].slice(1)).toEqual(["", "drive", DATA]);
  });

  it("is a tree item named by the device, its line the description; Shift+F10 opens its menu, with Eject", async () => {
    const onRowContext = vi.fn();
    act(() => root.render(
      <Sidebar activePath="/elsewhere" onGoTo={goTo} pins={[]} onAddPin={noop} tags={{}} onRowContext={onRowContext}
               savedRemotes={[]} onOpenConnectDialog={noop} onRemoteClick={noop} />,
    ));
    await announce([ROOT, STICK]);
    const row = rowNamed("STICK");
    expect(row.getAttribute("role")).toBe("treeitem");
    expect(document.getElementById(row.getAttribute("aria-labelledby")!)!.textContent).toBe("STICK");
    expect(document.getElementById(row.getAttribute("aria-describedby")!)!.textContent).not.toBe("");
    // The eject button is named and out of the Tab order.
    expect(row.querySelector(".sb-eject")!.getAttribute("tabindex")).toBe("-1");
    act(() => row.focus());
    act(() => { row.dispatchEvent(new KeyboardEvent("keydown", { key: "F10", shiftKey: true, bubbles: true, cancelable: true })); });
    expect(onRowContext).toHaveBeenCalledTimes(1);
    const [at, path, kind, dev] = onRowContext.mock.calls[0];
    expect([path, kind, dev]).toEqual([STICK.letter, "drive", STICK]);
    expect(at.keyboard).toBe(true);
    act(() => { row.dispatchEvent(new KeyboardEvent("keydown", { key: "ContextMenu", bubbles: true, cancelable: true })); });
    expect(onRowContext).toHaveBeenCalledTimes(2);
  });
});

describe("the sidebar as a tree", () => {
  const tree = () => host.querySelector<HTMLElement>("[role=tree]")!;
  const header = (key: string) => host.querySelector<HTMLElement>(`[data-sb-group-title="${key}"]`)!.closest<HTMLElement>("[role=treeitem]")!;
  const nameOf = (item: HTMLElement) => item.getAttribute("aria-label");
  const press = (key: string, init: KeyboardEventInit = {}) =>
    act(() => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init })); });

  it("is one named tree; each group's header is a level-1 item named in words, with its rows in a group below it", () => {
    expect(tree().getAttribute("aria-label")).toBe("Places");
    const headers = [...tree().querySelectorAll<HTMLElement>("[aria-level='1']")];
    expect(headers.map(nameOf)).toEqual(["Pinned", "Tree", "Tags", "Devices", "Remote"]);
    expect(headers.every(h => h.getAttribute("role") === "treeitem" && h.getAttribute("aria-expanded") === "true")).toBe(true);
    const root = rowOf("/h");
    expect(root.getAttribute("role")).toBe("treeitem");
    expect(root.getAttribute("aria-level")).toBe("2");
    expect(root.closest("[role=group]")!.parentElement).toBe(header("TREE"));
    // Glyphs aren't read.
    expect(root.querySelector(".chev")!.getAttribute("aria-hidden")).toBe("true");
    expect(root.querySelector(".ic")!.getAttribute("aria-hidden")).toBe("true");
  });

  it("gives tree rows their level, place among siblings and expanded state, and marks the shown folder", async () => {
    act(() => root.render(
      <Sidebar activePath="/h/a" onGoTo={goTo} pins={[]} onAddPin={noop} tags={{}}
               savedRemotes={[]} onOpenConnectDialog={noop} onRemoteClick={noop} />,
    ));
    await toggle("/h/a");
    const a = rowOf("/h/a");
    expect([a.getAttribute("aria-level"), a.getAttribute("aria-posinset"), a.getAttribute("aria-setsize")]).toEqual(["3", "1", "2"]);
    expect(a.getAttribute("aria-expanded")).toBe("true");
    expect(a.getAttribute("aria-current")).toBe("location");
    expect(rowOf("/h/a/x").getAttribute("aria-level")).toBe("4");
    expect(rowOf("/h/b").getAttribute("aria-current")).toBeNull();
    // Only one item is in the Tab order: the shown folder's.
    expect([...tree().querySelectorAll("[tabindex='0']")]).toEqual([a]);
  });

  it("names the header's buttons in words, outside the header's own name", () => {
    const pinned = header("PINNED");
    expect(nameOf(pinned)).toBe("Pinned");
    const buttons = [...host.querySelectorAll<HTMLButtonElement>(".sb-title button")].map(b => b.getAttribute("aria-label"));
    expect(buttons).toEqual(["Pin current folder", "Tree options", "Add remote server"]);
    expect([...host.querySelectorAll(".sb-title button")].every(b => b.getAttribute("tabindex") === "-1")).toBe(true);
  });

  it("walks headers and rows with the arrow keys, the focus on each item", async () => {
    // The sidebar given the focus (F6, Tab) puts it on an item.
    act(() => host.querySelector<HTMLElement>("aside")!.focus());
    expect(document.activeElement).toBe(header("PINNED"));
    press("ArrowDown"); // no pins: on to the Tree header
    expect(document.activeElement).toBe(header("TREE"));
    press("ArrowRight"); // open: to its first row
    expect(document.activeElement).toBe(rowOf("/h"));
    press("ArrowLeft"); // /h is open: collapses it
    await settle();
    expect(rowOf("/h").getAttribute("aria-expanded")).toBe("false");
    press("ArrowLeft"); // closed: up to the header
    expect(document.activeElement).toBe(header("TREE"));
    press("ArrowLeft"); // collapses the group
    expect(header("TREE").getAttribute("aria-expanded")).toBe("false");
    expect(rows()).toEqual([]);
    press("Enter"); // and opens it again
    expect(header("TREE").getAttribute("aria-expanded")).toBe("true");
    press("End");
    expect(document.activeElement).toBe(header("REMOTE"));
    press("Home");
    expect(document.activeElement).toBe(header("PINNED"));
  });

  it("moves a group with Alt+Down, keeping the focus on its header", async () => {
    act(() => header("PINNED").focus());
    press("ArrowDown", { altKey: true });
    await settle();
    expect([...tree().querySelectorAll<HTMLElement>("[aria-level='1']")].map(nameOf).slice(0, 2)).toEqual(["Tree", "Pinned"]);
    expect(document.activeElement).toBe(header("PINNED"));
  });

  it("opens a header's menu with Shift+F10: its actions and moving the group, as a menu", async () => {
    act(() => header("TREE").focus());
    press("F10", { shiftKey: true });
    await settle();
    const menu = host.querySelector<HTMLElement>("[role=menu]")!;
    expect(menu).not.toBeNull();
    expect(document.activeElement).toBe(menu);
    expect(menu.getAttribute("aria-label")).toBe("Tree group");
    const items = [...menu.querySelectorAll<HTMLElement>("[role^=menuitem]")];
    expect(items.map(i => i.textContent)).toEqual(["Show hidden", "Show files", "Follow active tab", "Collapse all", "Refresh", "Change root…", "Move group up", "Move group down"]);
    expect(items[0].getAttribute("role")).toBe("menuitemcheckbox");
    expect(items[0].getAttribute("aria-checked")).toBe("false");
    // Enter on the first item turns Show hidden on, and the focus goes back.
    press("Enter");
    await settle();
    expect(host.querySelector("[role=menu]")).toBeNull();
    expect(document.activeElement).toBe(header("TREE"));
    press("F10", { shiftKey: true });
    await settle();
    expect(host.querySelector("[role=menuitemcheckbox]")!.getAttribute("aria-checked")).toBe("true");
  });

  it("runs Pin current folder from the Pinned header's menu", async () => {
    const onAddPin = vi.fn();
    act(() => root.render(
      <Sidebar activePath="/elsewhere" onGoTo={goTo} pins={[]} onAddPin={onAddPin} tags={{}}
               savedRemotes={[]} onOpenConnectDialog={noop} onRemoteClick={noop} />,
    ));
    act(() => header("PINNED").focus());
    press("ContextMenu");
    await settle();
    press("Enter");
    expect(onAddPin).toHaveBeenCalledTimes(1);
  });
});
