import React, { useState, useEffect, useId, useRef, useMemo } from "react";
import { listenHere } from "./events";
import { FileName } from "./FileName";
import { devicesUnwatch, devicesWatch, drives as apiDrives, homeDir as apiHomeDir, listDir, listWslDistros, mayBeArchivePath, pathKind, pickDirectory, readDir, unwatchDir, watchDir, type Drive, type FileEntry, type WslDistro } from "./api";
import { archivesArePlaces, placeKindOf } from "./archivePlace";
import { checkedDrives, deviceActions, deviceDescription, deviceDetail, deviceIcon, deviceName, displayText, removeAction, wantsDevices, type DeviceAction } from "./devices";
import { mountDevice, removeDevice } from "./deviceActions";
import { usePageVisible } from "./usePageVisible";
import { basename, joinPath, normalizePath, parentPath, pathSegments } from "./paths";
import { isModalOpen } from "./dialogs/modal";
import { RefreshGate } from "./refreshGate";
import { dropTree, pruneUnder } from "./treeRefresh";
import { pruneGoneTags } from "./tags";
import { count, inNameOrder } from "./locale";
import { ContextMenu } from "./menus";
import { isContextMenuKey, type MenuAnchor } from "./menuNav";
import type { MenuItemDef } from "./data";

// ============= Sidebar =============
interface TreeNodeState {
  path: string;
  name: string;
  depth: number;
  open: boolean;
  hasChildren: boolean;
  // children are stored in a sibling map keyed by path
}

/** Which tags the sidebar and the tag picker always offer, used or not:
 *  a generic set for new users; settings saved before it keep the
 *  original five (TweakState.tagSet). */
export type TagSet = "standard" | "classic";

export const TAG_SETS: Record<TagSet, readonly { color: string; label: string }[]> = {
  standard: [
    { color: "var(--red)",     label: "important" },
    { color: "var(--yellow)",  label: "todo"      },
    { color: "var(--blue)",    label: "work"      },
    { color: "var(--green)",   label: "personal"  },
    { color: "var(--cyan)",    label: "archive"   },
  ],
  classic: [
    { color: "var(--magenta)", label: "project" },
    { color: "var(--green)",   label: "school"  },
    { color: "var(--red)",     label: "secret"  },
    { color: "var(--yellow)",  label: "review"  },
    { color: "var(--cyan)",    label: "archive" },
  ],
};

/** The tag set of saved settings (null: none saved, a new user). */
export function loadTagSet(saved: Record<string, unknown> | null): TagSet {
  if (!saved) return "standard";
  return saved.tagSet === "standard" || saved.tagSet === "classic" ? saved.tagSet : "classic";
}

/** Every label of both sets keeps its color, whichever set is offered. */
export const TAG_COLOR_MAP: Record<string, string> = Object.fromEntries(
  [...TAG_SETS.classic, ...TAG_SETS.standard].map(t => [t.label, t.color]),
);

export interface SavedRemote {
  label: string;
  host: string;
  path: string;
}

export type SidebarRowKind = "pinned" | "pinned-file" | "tree-folder" | "tree-file" | "drive" | "remote" | "wsl";

/** Which pins are files rather than folders, from one listing per parent
 *  folder. A pin that isn't found (unreadable parent, gone) counts as a folder.
 *  A pin whose folder may be inside an archive (`archive.inside`) is asked
 *  about on its own instead (`archive.kind`), which leaves an archive on a
 *  cloud mount unread: the sidebar checking its pins isn't the person
 *  opening the archive. */
export async function pinnedFiles(
  pins: string[],
  list: (dir: string) => Promise<FileEntry[]>,
  archive?: { inside: (dir: string) => boolean; kind: (path: string) => Promise<string | null> },
): Promise<Set<string>> {
  const byParent = new Map<string, string[]>();
  const asked: string[] = [];
  for (const p of pins) {
    const dir = parentPath(p);
    if (!dir || normalizePath(dir) === normalizePath(p)) continue;
    if (archive?.inside(dir)) asked.push(p);
    else byParent.set(dir, [...(byParent.get(dir) ?? []), p]);
  }
  const files = new Set<string>();
  await Promise.all(asked.map(async p => {
    if ((await archive?.kind(p).catch(() => null)) === "file") files.add(p);
  }));
  await Promise.all([...byParent].map(async ([dir, want]) => {
    const entries = await list(dir).catch((): FileEntry[] => []);
    const kinds = new Map(entries.map(e => [normalizePath(e.path), e.kind]));
    for (const p of want) {
      if ((kinds.get(normalizePath(p)) ?? "folder") !== "folder") files.add(p);
    }
  }));
  return files;
}

export interface SidebarProps {
  activePath: string;
  onGoTo: (path: string) => void;
  /** A file row (tree "Show files", a pinned file) was clicked or entered. */
  onOpenFile?: (path: string) => void;
  /** A row was right-clicked. A DEVICES row comes with its device (whose
   *  path is "" while it isn't mounted). */
  onRowContext?: (e: MenuAnchor, path: string, kind: SidebarRowKind, device?: Drive) => void;
  pins: string[];
  onAddPin: () => void;
  tags: Record<string, string[]>;
  /** The tags offered whether used or not. */
  tagSet?: TagSet;
  onTagFilter?: (tag: string) => void;
  activeTagFilter?: string | null;
  savedRemotes: SavedRemote[];
  onOpenConnectDialog: () => void;
  onRemoteClick: (r: SavedRemote) => void;
  sidebarRootRef?: React.Ref<HTMLElement>;
  onActivate?: () => void;
  /** Requests the host to show the themed FolderPickerDialog. The current
   *  tree root is forwarded as `initialPath` and the picked path is handed
   *  back so Sidebar can swap its own rootPath state. Keeps the native Tauri
   *  dialog off-screen. */
  onPickTreeRoot?: (initialPath: string | undefined, onPicked: (p: string) => void) => void;
}

interface TreePrefs {
  showHidden: boolean;
  showFiles: boolean;
  followActive: boolean;
}

const TREE_PREFS_KEY = "glasshouse.tree.prefs";
const TREE_PREFS_DEFAULT: TreePrefs = { showHidden: false, showFiles: false, followActive: false };

function loadTreePrefs(): TreePrefs {
  try {
    const raw = localStorage.getItem(TREE_PREFS_KEY);
    if (!raw) return TREE_PREFS_DEFAULT;
    const parsed = JSON.parse(raw) as Partial<TreePrefs>;
    return { ...TREE_PREFS_DEFAULT, ...parsed };
  } catch { return TREE_PREFS_DEFAULT; }
}

type SbGroupKey = "PINNED" | "TREE" | "TAGS" | "DEVICES" | "REMOTE";
const SB_GROUP_DEFAULTS: SbGroupKey[] = ["PINNED", "TREE", "TAGS", "DEVICES", "REMOTE"];
/** Each group's name, in words (the header draws it in capitals). */
const GROUP_NAMES: Record<SbGroupKey, string> = { PINNED: "Pinned", TREE: "Tree", TAGS: "Tags", DEVICES: "Devices", REMOTE: "Remote" };
/** What a group's menu offers. Run here, not through App's command router. */
const GROUP_ACTIONS = {
  pin: "Pin current folder",
  addRemote: "Add remote server…",
  showHidden: "Show hidden",
  showFiles: "Show files",
  followActive: "Follow active tab",
  collapseAll: "Collapse all",
  refresh: "Refresh",
  changeRoot: "Change root…",
  moveUp: "Move group up",
  moveDown: "Move group down",
} as const;
const SB_COLLAPSED_KEY = "glasshouse.sb.collapsed";
const SB_ORDER_KEY = "glasshouse.sb.order";

function loadSbCollapsed(): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(SB_COLLAPSED_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return (parsed && typeof parsed === "object") ? (parsed as Record<string, boolean>) : {};
  } catch { return {}; }
}

function loadSbOrder(): SbGroupKey[] {
  try {
    const raw = localStorage.getItem(SB_ORDER_KEY);
    if (!raw) return SB_GROUP_DEFAULTS;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return SB_GROUP_DEFAULTS;
    const seen = new Set<SbGroupKey>();
    const out: SbGroupKey[] = [];
    for (const entry of parsed) {
      if (typeof entry !== "string") continue;
      const key = entry as SbGroupKey;
      if (!SB_GROUP_DEFAULTS.includes(key)) continue;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(key);
    }
    // Append any groups missing from storage so the user always sees every
    // section; protects against older saved orders missing a newer group.
    for (const key of SB_GROUP_DEFAULTS) if (!seen.has(key)) out.push(key);
    return out;
  } catch { return SB_GROUP_DEFAULTS; }
}

export function Sidebar({ activePath, onGoTo, onOpenFile, onRowContext, pins, onAddPin, tags, tagSet = "standard", onTagFilter, activeTagFilter, savedRemotes, onOpenConnectDialog, onRemoteClick, sidebarRootRef, onActivate, onPickTreeRoot }: SidebarProps) {
  const sidebarRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!sidebarRootRef) return;
    if (typeof sidebarRootRef === "function") sidebarRootRef(sidebarRef.current);
    else (sidebarRootRef as React.MutableRefObject<HTMLElement | null>).current = sidebarRef.current;
  });
  // Keyboard-navigation cursor: which visible row is selected. Mouse hover and
  // this cursor coexist — mouse never overwrites `selectedIdx`, and keyboard
  // changes don't touch hover state. -1 means "no key-selected row".
  const [selectedIdx, setSelectedIdx] = useState<number>(-1);
  const [home, setHome] = useState<string | null>(null);
  const [driveList, setDriveList] = useState<Drive[]>([]);
  const [wslDistros, setWslDistros] = useState<WslDistro[]>([]);

  // Pins can be files (Add Bookmark pins the selection): those open with the
  // default app and get the file menu instead of navigating.
  const [pinFiles, setPinFiles] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    let cancelled = false;
    // A pin inside a zip is asked about through the archive's index, never
    // reading one on a cloud mount (archivePlace.ts).
    void pinnedFiles(pins, d => listDir(d, true), { inside: d => archivesArePlaces() && mayBeArchivePath(d), kind: p => placeKindOf(p, false) })
      .then(s => { if (!cancelled) setPinFiles(s); });
    return () => { cancelled = true; };
  }, [pins]);
  const openRow = (path: string, isFile: boolean) => {
    if (isFile && onOpenFile) onOpenFile(path);
    else onGoTo(path);
  };

  // Tree: visible flattened list + map of children by path
  const [rootPath, setRootPath] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [children, setChildren] = useState<Record<string, FileEntry[]>>({});
  const [treePrefs, setTreePrefs] = useState<TreePrefs>(() => loadTreePrefs());

  // Sidebar group collapse + reorder state. Keys are SbGroupKey ("PINNED", …)
  // so the render loop can iterate `sbOrder` and look up the matching render
  // function. Both pieces persist to localStorage on change.
  const [sbCollapsed, setSbCollapsed] = useState<Record<string, boolean>>(() => loadSbCollapsed());
  const [sbOrder, setSbOrder] = useState<SbGroupKey[]>(() => loadSbOrder());
  const [sbDragging, setSbDragging] = useState<SbGroupKey | null>(null);
  const [sbDropIdx, setSbDropIdx] = useState<number | null>(null);

  useEffect(() => {
    try { localStorage.setItem(SB_COLLAPSED_KEY, JSON.stringify(sbCollapsed)); } catch { /* quota */ }
  }, [sbCollapsed]);
  // When the TAGS group is shown, its counts drop tagged items that are gone.
  const tagsShown = !sbCollapsed["TAGS"];
  useEffect(() => {
    if (tagsShown) void pruneGoneTags();
  }, [tagsShown]);
  useEffect(() => {
    try { localStorage.setItem(SB_ORDER_KEY, JSON.stringify(sbOrder)); } catch { /* quota */ }
  }, [sbOrder]);

  // The devices follow the machine while the group is on show in a window
  // that's in view: the backend then sends each new list (`devices-changed`),
  // from one watcher for every window, which stops when no window wants it.
  // Free space moves with no device event, so the list is also read again
  // when the window is used again. Hidden or collapsed, nothing runs.
  const pageVisible = usePageVisible();
  const watchDevices = wantsDevices(!sbCollapsed["DEVICES"], pageVisible);
  useEffect(() => {
    if (!watchDevices) return;
    let live = true;
    let unlisten: (() => void) | null = null;
    let lastRead = 0;
    const read = () => {
      lastRead = Date.now();
      void apiDrives().then(list => { if (live) setDriveList(list); });
    };
    void listenHere<unknown>("devices-changed", evt => {
      if (live) setDriveList(checkedDrives(evt.payload));
    }).then(fn => {
      if (live) unlisten = fn;
      else fn();
    }).catch(() => { /* no Tauri: nothing reports */ });
    void devicesWatch();
    read();
    const onFocus = () => { if (Date.now() - lastRead > 5000) read(); };
    window.addEventListener("focus", onFocus);
    return () => {
      live = false;
      unlisten?.();
      window.removeEventListener("focus", onFocus);
      void devicesUnwatch();
    };
  }, [watchDevices]);

  // What's being done to a device, by id, for its row to say so.
  const [deviceBusy, setDeviceBusy] = useState<Record<string, DeviceAction>>({});
  const withDevice = async <T,>(d: Drive, action: DeviceAction, run: () => Promise<T>): Promise<T | null> => {
    if (deviceBusy[d.id]) return null;
    setDeviceBusy(b => ({ ...b, [d.id]: action }));
    try {
      return await run();
    } finally {
      setDeviceBusy(b => { const { [d.id]: _done, ...rest } = b; return rest; });
      void apiDrives().then(setDriveList);
    }
  };
  // A click on a device opens it; one that isn't mounted is mounted first.
  // Nothing else ever mounts anything.
  const openDevice = async (d: Drive) => {
    if (d.mounted) { onGoTo(d.letter); return; }
    if (!deviceActions(d).includes("Mount")) return;
    const point = await withDevice(d, "Mount", () => mountDevice(d));
    if (point) onGoTo(point);
  };
  const takeOut = (d: Drive, action: "Unmount" | "Eject") => void withDevice(d, action, () => removeDevice(d, action));

  const toggleGroupCollapse = (key: SbGroupKey) => {
    setSbCollapsed(prev => ({ ...prev, [key]: !prev[key] }));
  };

  const moveGroup = (key: SbGroupKey, delta: number) => {
    setSbOrder(prev => {
      const idx = prev.indexOf(key);
      if (idx < 0) return prev;
      const next = idx + delta;
      if (next < 0 || next >= prev.length) return prev;
      const copy = prev.slice();
      copy.splice(idx, 1);
      copy.splice(next, 0, key);
      return copy;
    });
  };

  useEffect(() => {
    try { localStorage.setItem(TREE_PREFS_KEY, JSON.stringify(treePrefs)); } catch { /* quota */ }
  }, [treePrefs]);

  const filterKids = (kids: FileEntry[]): FileEntry[] => {
    return kids.filter(k => {
      if (!treePrefs.showHidden && k.hidden) return false;
      if (!treePrefs.showFiles && k.kind !== "folder") return false;
      return true;
    });
  };

  // The tree follows the disk. Each open folder on show is watched, and a
  // report for one lists just that folder again, one listing at a time with
  // a gap after each, as the pane does (refreshGate.ts). `watched` is keyed
  // by normalized path and keeps the path as watched, for `unwatchDir`.
  const watched = useRef(new Map<string, { path: string; gate: RefreshGate<string> }>());
  // Folders that stopped being watched (collapsed, or a parent was), so
  // their kept rows may be out of date when they're shown again.
  const unwatchedSince = useRef(new Set<string>());

  // List folder `p` for the tree. What the tree kept for a child folder
  // that's no longer there goes too (treeRefresh.ts). A folder that's gone
  // is forgotten and its parent listed again; one that's there but can't
  // be read shows empty. Its rows, or null when it's gone.
  const listTreeFolder = async (p: string): Promise<FileEntry[] | null> => {
    let kids: FileEntry[];
    try {
      kids = inNameOrder(filterKids(await readDir(p, treePrefs.showHidden)));
    } catch {
      const kind = await pathKind(p);
      if (kind === null || kind === "file") {
        forgetTreeFolder(p, false);
        return null;
      }
      kids = [];
    }
    unwatchedSince.current.delete(normalizePath(p));
    setChildren(prev => ({ ...pruneUnder(prev, p, kids), [p]: kids }));
    setExpanded(prev => pruneUnder(prev, p, kids));
    return kids;
  };

  // List every folder the tree keeps again, parents first, skipping any an
  // earlier listing in the pass found gone.
  const relistTree = async () => {
    let kept = children;
    const paths = Object.keys(children).sort((a, b) => pathSegments(a).length - pathSegments(b).length);
    for (const p of paths) {
      if (!(p in kept)) continue;
      const kids = await listTreeFolder(p);
      kept = kids ? pruneUnder(kept, p, kids) : dropTree(kept, p);
    }
  };
  const listTreeFolderRef = useRef(listTreeFolder);
  listTreeFolderRef.current = listTreeFolder;

  // Drop folder `p` and everything kept under it, then list its parent again
  // so its row goes: `now`, or as a quiet refresh. The root keeps its row.
  const forgetTreeFolder = (p: string, now: boolean) => {
    setChildren(prev => dropTree(prev, p));
    setExpanded(prev => dropTree(prev, p));
    if (!rootPath || normalizePath(p) === normalizePath(rootPath)) return;
    const parent = parentPath(p);
    const w = watched.current.get(normalizePath(parent));
    if (!w) void listTreeFolder(parent);
    else if (now) w.gate.start(w.path);
    else w.gate.refresh(w.path);
  };

  // A tree row was clicked or entered. A row whose file or folder is gone
  // (or a folder that's now a file) goes away instead of opening, and the
  // pane keeps what it shows.
  const openTreeRow = async (path: string, isFolder: boolean) => {
    const kind = await pathKind(path);
    if (kind === null || (kind !== "unknown" && (kind === "folder") !== isFolder)) {
      forgetTreeFolder(path, true);
      return;
    }
    openRow(path, !isFolder);
  };

  // Home, WSL and the devices (below) load side by side, so a slow drive or
  // WSL start doesn't hold up the tree. None of them rejects.
  useEffect(() => {
    void listWslDistros().then(setWslDistros);
    void (async () => {
      const h = await apiHomeDir();
      setHome(h);
      if (h) {
        setRootPath(h);
        if (await listTreeFolder(h)) setExpanded(prev => ({ ...prev, [h]: true }));
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Re-fetch / re-filter every already-loaded path when prefs change so the
  // tree reflects Show Hidden / Show Files immediately.
  useEffect(() => {
    if (Object.keys(children).length > 0) void relistTree();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [treePrefs.showHidden, treePrefs.showFiles]);

  // Follow active tab: ensure every ancestor of activePath is expanded.
  useEffect(() => {
    if (!treePrefs.followActive || !rootPath || !activePath) return;
    if (!activePath.startsWith(rootPath)) return;
    void (async () => {
      const parts = pathSegments(activePath.slice(rootPath.length));
      let cur = rootPath;
      for (let i = 0; i < parts.length - 1; i++) {
        const dir = cur = joinPath(cur, parts[i]);
        if (!children[dir] && !(await listTreeFolder(dir))) return;
        setExpanded(prev => ({ ...prev, [dir]: true }));
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [treePrefs.followActive, activePath, rootPath]);

  const toggleNode = async (path: string) => {
    const isOpen = expanded[path];
    if (isOpen) {
      setExpanded(prev => ({ ...prev, [path]: false }));
      return;
    }
    // Kept rows show at once; the watch below lists them again.
    if (!children[path] && !(await listTreeFolder(path))) return;
    setExpanded(prev => ({ ...prev, [path]: true }));
  };

  const collapseAll = async () => {
    if (!rootPath) return;
    // Rebuild the expanded map from scratch with only the root marked open so
    // no stale descendant entry can keep its own subtree visible. If the root
    // hasn't been listed yet (e.g. Collapse all is hit while still loading)
    // pull its children first so the tree doesn't flash empty.
    if (!children[rootPath] && !(await listTreeFolder(rootPath))) return;
    setExpanded({ [rootPath]: true });
  };

  const applyNewRoot = async (picked: string) => {
    setRootPath(picked);
    setExpanded({ [picked]: true });
    setChildren({});
    await listTreeFolder(picked);
  };

  const changeRoot = async () => {
    // Prefer the themed in-app folder picker when the host wires one up; it
    // matches the rest of the palette chrome. Without a handler we fall back
    // to the native Tauri dialog so the control still works in standalone
    // test harnesses.
    if (onPickTreeRoot) {
      onPickTreeRoot(rootPath ?? undefined, (picked) => { void applyNewRoot(picked); });
      return;
    }
    const picked = await pickDirectory(rootPath ?? undefined);
    if (!picked) return;
    void applyNewRoot(picked);
  };

  const treeRows = useMemo(() => {
    // `pos` and `size`: the row's place among its siblings, for a screen
    // reader (the rows are flat in the page, so it can't count them).
    const out: { path: string; name: string; depth: number; open: boolean; kind: "folder" | "file"; pos: number; size: number }[] = [];
    if (!rootPath) return out;
    const walk = (p: string, depth: number, kind: "folder" | "file", pos: number, size: number) => {
      const name = basename(p) || p;
      const open = !!expanded[p];
      out.push({ path: p, name, depth, open, kind, pos, size });
      if (open && kind === "folder") {
        const kids = children[p] ?? [];
        kids.forEach((k, i) => walk(k.path, depth + 1, k.kind === "folder" ? "folder" : "file", i + 1, kids.length));
      }
    };
    walk(rootPath, 0, "folder", 1, 1);
    return out;
  }, [rootPath, expanded, children]);

  // Watch the open folders on show. One that's shown again after a while
  // unwatched is listed again, since it may have changed meanwhile.
  const openKey = treeRows.filter(r => r.open && r.kind === "folder").map(r => r.path).join("\n");
  useEffect(() => {
    const want = new Map(openKey ? openKey.split("\n").map(p => [normalizePath(p), p] as const) : []);
    for (const [k, w] of watched.current) {
      if (want.has(k)) continue;
      w.gate.cancel();
      void unwatchDir(w.path);
      watched.current.delete(k);
      unwatchedSince.current.add(k);
    }
    for (const [k, p] of want) {
      if (watched.current.has(k)) continue;
      const gate = new RefreshGate<string>(async dir => { await listTreeFolderRef.current(dir); });
      watched.current.set(k, { path: p, gate });
      void watchDir(p);
      if (unwatchedSince.current.delete(k)) gate.refresh(p);
    }
  }, [openKey]);
  useEffect(() => () => {
    for (const w of watched.current.values()) {
      w.gate.cancel();
      void unwatchDir(w.path);
    }
    watched.current.clear();
  }, []);
  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | null = null;
    void listenHere<string>("fs-changed", evt => {
      const w = watched.current.get(normalizePath(typeof evt.payload === "string" ? evt.payload : ""));
      w?.gate.refresh(w.path);
    }).then(fn => {
      if (disposed) fn();
      else unlisten = fn;
    }).catch(() => { /* no Tauri: nothing reports */ });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  const tagCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const labels of Object.values(tags)) {
      if (!Array.isArray(labels)) continue;
      for (const label of labels) {
        if (!label) continue;
        counts[label] = (counts[label] ?? 0) + 1;
      }
    }
    const seed = TAG_SETS[tagSet];
    const seedLabels = new Set(seed.map(s => s.label));
    const rows: { label: string; color: string; count: number }[] = [];
    for (const s of seed) {
      rows.push({ label: s.label, color: s.color, count: counts[s.label] ?? 0 });
    }
    const userLabels = Object.keys(counts).filter(k => !seedLabels.has(k)).sort();
    for (const k of userLabels) {
      rows.push({ label: k, color: TAG_COLOR_MAP[k] ?? "var(--fg-2)", count: counts[k] });
    }
    return rows;
  }, [tags, tagSet]);

  // The sidebar is one tree (role "tree", named "Places"): each group's
  // header is a level-1 item, expanded or collapsed, and its rows are below
  // it, the folder tree's at their own levels. The keyboard walks every item
  // in render order, headers included; the focus is on the item itself
  // (roving tabIndex). Collapsed groups contribute their header only.
  type SbNavRow =
    | { kind: "header"; key: SbGroupKey }
    | { kind: "pin"; path: string }
    | { kind: "tree"; path: string; depth: number; open: boolean; isFolder: boolean; hasChildren: boolean }
    | { kind: "tag"; label: string }
    | { kind: "drive"; idx: number }
    | { kind: "wsl"; path: string }
    | { kind: "remote"; idx: number };
  const { navRows, navStart } = useMemo(() => {
    const out: SbNavRow[] = [];
    // Each group's header index; its rows follow it.
    const start: Record<SbGroupKey, number> = { PINNED: 0, TREE: 0, TAGS: 0, DEVICES: 0, REMOTE: 0 };
    for (const key of sbOrder) {
      start[key] = out.length;
      out.push({ kind: "header", key });
      if (sbCollapsed[key]) continue;
      switch (key) {
        case "PINNED":
          for (const p of pins) out.push({ kind: "pin", path: p });
          break;
        case "TREE":
          for (const n of treeRows) {
            const has = (children[n.path]?.length ?? 0) > 0 || !(n.path in children);
            out.push({ kind: "tree", path: n.path, depth: n.depth, open: n.open, isFolder: n.kind === "folder", hasChildren: has });
          }
          break;
        case "TAGS":
          for (const t of tagCounts) out.push({ kind: "tag", label: t.label });
          break;
        case "DEVICES":
          for (let i = 0; i < driveList.length; i++) out.push({ kind: "drive", idx: i });
          for (const w of wslDistros) out.push({ kind: "wsl", path: w.path });
          break;
        case "REMOTE":
          for (let i = 0; i < savedRemotes.length; i++) out.push({ kind: "remote", idx: i });
          break;
      }
    }
    return { navRows: out, navStart: start };
  }, [sbOrder, sbCollapsed, pins, treeRows, children, tagCounts, driveList, wslDistros, savedRemotes]);

  // The item the focus goes to when the sidebar gets it: the last one the
  // keys or a click reached, else the shown folder's row, else the first.
  const shownIdx = navRows.findIndex(r => (r.kind === "pin" || r.kind === "tree" || r.kind === "wsl") && r.path === activePath);
  const curIdx = selectedIdx >= 0 && selectedIdx < navRows.length ? selectedIdx : shownIdx >= 0 ? shownIdx : 0;
  const itemAt = (idx: number) => sidebarRef.current?.querySelector<HTMLElement>(`[data-sb-nav-idx="${idx}"]`) ?? null;
  const focusIdx = (idx: number) => {
    setSelectedIdx(idx);
    const el = itemAt(idx);
    el?.focus();
    el?.scrollIntoView?.({ block: "nearest" });
  };
  /** Props of a tree item the keyboard walks. */
  const navProps = (idx: number) => ({
    "data-sb-nav-idx": idx,
    tabIndex: idx === curIdx ? 0 : -1,
    onFocus: (e: React.FocusEvent) => { if (e.target === e.currentTarget) setSelectedIdx(idx); },
  });

  // A group moved from the keyboard (Alt+Up/Down or its menu) keeps the
  // focus on its header: moving the element in the page drops it.
  const refocusGroup = useRef<SbGroupKey | null>(null);
  useEffect(() => {
    const key = refocusGroup.current;
    if (!key) return;
    refocusGroup.current = null;
    focusIdx(navStart[key]);
  });
  const moveGroupKeepFocus = (key: SbGroupKey, delta: number) => {
    refocusGroup.current = key;
    moveGroup(key, delta);
  };

  // A group's menu: the header's own actions, and moving the group. The ⋯
  // button and Shift+F10 (or the Menu key) on a header open it.
  const [groupMenu, setGroupMenu] = useState<{ key: SbGroupKey; at: MenuAnchor } | null>(null);
  const groupMenuItems = (key: SbGroupKey): MenuItemDef[] => {
    const item = (label: string, check?: boolean): MenuItemDef => (check === undefined ? { kind: "item", label } : { kind: "item", label, check });
    const items: MenuItemDef[] = [];
    if (key === "PINNED") items.push(item(GROUP_ACTIONS.pin));
    if (key === "REMOTE") items.push(item(GROUP_ACTIONS.addRemote));
    if (key === "TREE") {
      items.push(
        item(GROUP_ACTIONS.showHidden, treePrefs.showHidden),
        item(GROUP_ACTIONS.showFiles, treePrefs.showFiles),
        item(GROUP_ACTIONS.followActive, treePrefs.followActive),
        { kind: "sep" },
        item(GROUP_ACTIONS.collapseAll),
        item(GROUP_ACTIONS.refresh),
        item(GROUP_ACTIONS.changeRoot),
      );
    }
    const at = sbOrder.indexOf(key);
    const moves: MenuItemDef[] = [];
    if (at > 0) moves.push(item(GROUP_ACTIONS.moveUp));
    if (at >= 0 && at < sbOrder.length - 1) moves.push(item(GROUP_ACTIONS.moveDown));
    if (moves.length > 0 && items.length > 0) items.push({ kind: "sep" });
    return [...items, ...moves];
  };
  const runGroupAction = (key: SbGroupKey, label: string) => {
    switch (label) {
      case GROUP_ACTIONS.pin: onAddPin(); return;
      case GROUP_ACTIONS.addRemote: onOpenConnectDialog(); return;
      case GROUP_ACTIONS.showHidden: setTreePrefs(p => ({ ...p, showHidden: !p.showHidden })); return;
      case GROUP_ACTIONS.showFiles: setTreePrefs(p => ({ ...p, showFiles: !p.showFiles })); return;
      case GROUP_ACTIONS.followActive: setTreePrefs(p => ({ ...p, followActive: !p.followActive })); return;
      case GROUP_ACTIONS.collapseAll: void collapseAll(); return;
      case GROUP_ACTIONS.refresh: void relistTree(); return;
      case GROUP_ACTIONS.changeRoot: void changeRoot(); return;
      case GROUP_ACTIONS.moveUp: moveGroupKeepFocus(key, -1); return;
      case GROUP_ACTIONS.moveDown: moveGroupKeepFocus(key, 1); return;
    }
  };
  // A press on ⋯ while its menu is open closes it (the menu goes on the
  // press), and the click that follows doesn't open it again.
  const menuOpenAtPress = useRef(false);
  const groupMenuButton = (key: SbGroupKey) => ({
    "data-sb-title-button": true,
    onMouseDown: (e: React.MouseEvent) => { menuOpenAtPress.current = groupMenu?.key === key; e.preventDefault(); },
    onClick: (e: React.MouseEvent) => {
      e.stopPropagation();
      if (menuOpenAtPress.current) { menuOpenAtPress.current = false; return; }
      const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
      setGroupMenu({ key, at: { clientX: box.left, clientY: box.bottom } });
    },
  });

  // A row's menu from the keyboard, as a right-click would open it.
  const openMenuFor = (idx: number) => {
    const row = navRows[idx];
    const box = itemAt(idx)?.getBoundingClientRect();
    const at: MenuAnchor = { clientX: (box?.left ?? 0) + 24, clientY: (box?.bottom ?? 0), keyboard: true };
    if (!row) return;
    if (row.kind === "header") {
      if (groupMenuItems(row.key).length > 0) setGroupMenu({ key: row.key, at });
      return;
    }
    if (!onRowContext) return;
    if (row.kind === "pin") onRowContext(at, row.path, pinFiles.has(row.path) ? "pinned-file" : "pinned");
    else if (row.kind === "tree") onRowContext(at, row.path, row.isFolder ? "tree-folder" : "tree-file");
    else if (row.kind === "drive") { const d = driveList[row.idx]; if (d) onRowContext(at, d.letter, "drive", d); }
    else if (row.kind === "wsl") onRowContext(at, row.path, "wsl");
    else if (row.kind === "remote") { const r = savedRemotes[row.idx]; if (r) onRowContext(at, r.host, "remote"); }
  };

  const activateRow = (row: SbNavRow) => {
    if (row.kind === "header") toggleGroupCollapse(row.key);
    else if (row.kind === "pin") openRow(row.path, pinFiles.has(row.path));
    else if (row.kind === "drive") { const d = driveList[row.idx]; if (d) void openDevice(d); }
    else if (row.kind === "wsl") onGoTo(row.path);
    else if (row.kind === "tree") void openTreeRow(row.path, row.isFolder);
    else if (row.kind === "tag") onTagFilter?.(row.label);
    else if (row.kind === "remote") onRemoteClick(savedRemotes[row.idx]);
  };

  /** The header of the group the item at `idx` is in. */
  const headerOf = (idx: number): number => {
    for (let i = idx; i >= 0; i--) if (navRows[i].kind === "header") return i;
    return 0;
  };

  const onSidebarKeyDown = (e: React.KeyboardEvent) => {
    if (isModalOpen()) return;
    // Fields and the buttons inside rows keep their own keys.
    const target = e.target as HTMLElement | null;
    if (target) {
      const tag = target.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "BUTTON") return;
      if (target.isContentEditable) return;
    }
    if (navRows.length === 0) return;
    const key = e.key;
    const hit = target?.closest<HTMLElement>("[data-sb-nav-idx]");
    const cur = hit ? Math.min(Number(hit.dataset.sbNavIdx), navRows.length - 1) : curIdx;
    const row = navRows[cur];
    if (!row) return;
    const menu = isContextMenuKey(e);
    const groupMove = row.kind === "header" && e.altKey && !e.ctrlKey && !e.shiftKey && !e.metaKey && (key === "ArrowUp" || key === "ArrowDown");
    if (!menu && !groupMove) {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      const walks = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Enter", "Home", "End"].includes(key);
      if (!walks && !(key === " " && row.kind === "header")) return;
    }
    e.preventDefault();
    e.stopPropagation();
    // App.tsx's window-level listener must not see it either (Enter would
    // also open the file pane's selection).
    e.nativeEvent.stopImmediatePropagation();
    if (menu) { openMenuFor(cur); return; }
    if (groupMove && row.kind === "header") { moveGroupKeepFocus(row.key, key === "ArrowUp" ? -1 : 1); return; }
    if (key === "ArrowDown") { focusIdx(Math.min(navRows.length - 1, cur + 1)); return; }
    if (key === "ArrowUp") { focusIdx(Math.max(0, cur - 1)); return; }
    if (key === "Home") { focusIdx(0); return; }
    if (key === "End") { focusIdx(navRows.length - 1); return; }
    if (key === "Enter" || key === " ") {
      setSelectedIdx(cur);
      activateRow(row);
      return;
    }
    if (row.kind === "header") {
      const open = !sbCollapsed[row.key];
      if (key === "ArrowRight") {
        if (!open) toggleGroupCollapse(row.key);
        else if (navRows[cur + 1] && navRows[cur + 1].kind !== "header") focusIdx(cur + 1);
      } else if (key === "ArrowLeft" && open) {
        toggleGroupCollapse(row.key);
      }
      return;
    }
    if (row.kind === "tree") {
      if (key === "ArrowRight") {
        if (row.isFolder && !row.open && row.hasChildren) {
          void toggleNode(row.path);
        } else if (row.open) {
          // To the first child (depth + 1) below this row.
          for (let i = cur + 1; i < navRows.length; i++) {
            const r = navRows[i];
            if (r.kind !== "tree" || r.depth <= row.depth) break;
            if (r.depth === row.depth + 1) { focusIdx(i); return; }
          }
        }
        return;
      }
      if (key === "ArrowLeft") {
        if (row.isFolder && row.open) { void toggleNode(row.path); return; }
        if (row.depth > 0) {
          // To the parent: the nearest row above with depth - 1.
          for (let i = cur - 1; i >= 0; i--) {
            const r = navRows[i];
            if (r.kind !== "tree") break;
            if (r.depth === row.depth - 1) { focusIdx(i); return; }
          }
        }
        focusIdx(headerOf(cur));
      }
      return;
    }
    // A group's own rows: Left goes up to its header.
    if (key === "ArrowLeft") focusIdx(headerOf(cur));
  };

  // Pointer-based drag: pressing an `.sb-title` starts tracking; while
  // dragging we compute the drop index from the mouse's y-position relative
  // to each title bar's rect. Release commits the reorder.
  const onTitlePointerDown = (key: SbGroupKey) => (e: React.PointerEvent) => {
    // Only left button, and ignore clicks on buttons (+/⋯) inside the title.
    if (e.button !== 0) return;
    const tgt = e.target as HTMLElement;
    if (tgt.closest("[data-sb-title-button]")) return;
    const startY = e.clientY;
    const startX = e.clientX;
    let dragging = false;

    const computeDropIdx = (clientY: number): number => {
      const titles = sidebarRef.current?.querySelectorAll<HTMLElement>("[data-sb-group-title]");
      if (!titles || titles.length === 0) return 0;
      for (let i = 0; i < titles.length; i++) {
        const rect = titles[i].getBoundingClientRect();
        if (clientY < rect.top + rect.height / 2) return i;
      }
      return titles.length;
    };

    const onMove = (me: PointerEvent) => {
      if (!dragging) {
        if (Math.abs(me.clientY - startY) < 4 && Math.abs(me.clientX - startX) < 4) return;
        dragging = true;
        setSbDragging(key);
      }
      setSbDropIdx(computeDropIdx(me.clientY));
    };
    const onUp = (me: PointerEvent) => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      if (dragging) {
        const dropIdx = computeDropIdx(me.clientY);
        setSbOrder(prev => {
          const idx = prev.indexOf(key);
          if (idx < 0) return prev;
          // Dropping onto own slot is a no-op; splice at the adjusted index
          // so "drop above self" and "drop below self" behave consistently.
          const target = dropIdx > idx ? dropIdx - 1 : dropIdx;
          if (target === idx) return prev;
          const copy = prev.slice();
          copy.splice(idx, 1);
          copy.splice(target, 0, key);
          return copy;
        });
      }
      setSbDragging(null);
      setSbDropIdx(null);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const uid = useId();

  /** A group: its header, a tree item that holds the group's rows. The
   *  header's name is its label alone; its buttons are named in words and
   *  stay out of the Tab order (Shift+F10 opens the same actions). */
  const renderGroup = (key: SbGroupKey, actions: React.ReactNode, rows: React.ReactNode) => {
    const open = !sbCollapsed[key];
    return (
      <div
        key={key}
        role="treeitem"
        aria-level={1}
        aria-expanded={open}
        // A label, not the drawn text: Chromium reads the capitals CSS draws.
        aria-label={GROUP_NAMES[key]}
        {...navProps(navStart[key])}
        className={"sb-group" + (sbDragging === key ? " sb-group-dragging" : "")}
      >
        <div
          className="sb-title"
          data-sb-group-title={key}
          style={{ position: "relative", cursor: "pointer", userSelect: "none" }}
          onClick={() => toggleGroupCollapse(key)}
          onPointerDown={onTitlePointerDown(key)}
        >
          <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <span aria-hidden="true" style={{ display: "inline-block", width: 10, textAlign: "center", color: "var(--fg-3)" }}>
              {open ? "▾" : "▸"}
            </span>
            <span>{GROUP_NAMES[key]}</span>
          </span>
          {actions && <span className="sb-title-actions">{actions}</span>}
        </div>
        {open && <div role="group">{rows}</div>}
      </div>
    );
  };

  /** A row with nothing to open: "no pins yet" and the like. */
  const emptyRow = (text: string) => (
    <div className="sb-item" role="treeitem" aria-level={2} aria-disabled="true" style={{color:"var(--fg-3)", cursor:"default", gridTemplateColumns:"16px 1fr"}}>
      <span className="ic" aria-hidden="true">·</span>
      <span style={{fontStyle:"italic"}}>{text}</span>
    </div>
  );

  const renderPinned = () => renderGroup("PINNED", (
    <button type="button" tabIndex={-1} className="sb-title-btn" data-sb-title-button
      title="Pin current folder" aria-label="Pin current folder"
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => { e.stopPropagation(); onAddPin(); }}>+</button>
  ), (<>
    {pins.length === 0 && emptyRow("no pins yet")}
    {pins.map((p, i) => {
      const navIdx = navStart.PINNED + 1 + i;
      return (
        <div key={i}
             role="treeitem"
             aria-level={2}
             aria-current={p === activePath ? "location" : undefined}
             {...navProps(navIdx)}
             data-drop-path={pinFiles.has(p) ? undefined : p}
             className={"sb-item" + (p === activePath ? " active" : "")}
             onClick={() => openRow(p, pinFiles.has(p))}
             onContextMenu={(e) => {
               if (!onRowContext) return;
               e.preventDefault();
               e.stopPropagation();
               onRowContext(e, p, pinFiles.has(p) ? "pinned-file" : "pinned");
             }}
             title={p}
             style={{cursor:"pointer"}}>
          <span className="ic" aria-hidden="true">{home && p === home ? "󰋜" : ""}</span>
          <span style={{overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap"}}><FileName name={basename(p) || p} /></span>
          <span className="badge" aria-hidden="true"></span>
        </div>
      );
    })}
  </>));

  const renderTree = () => renderGroup("TREE", (
    <button type="button" tabIndex={-1} className="sb-title-btn" title="Tree options" aria-label="Tree options"
      aria-haspopup="menu" aria-expanded={groupMenu?.key === "TREE"} {...groupMenuButton("TREE")}>⋯</button>
  ), treeRows.map((n, ti) => {
    const hasChildren = (children[n.path]?.length ?? 0) > 0 || !(n.path in children);
    const navIdx = navStart.TREE + 1 + ti;
    return (
      <div key={n.path}
           role="treeitem"
           aria-level={2 + n.depth}
           aria-setsize={n.size}
           aria-posinset={n.pos}
           aria-expanded={n.kind === "folder" && hasChildren ? n.open : undefined}
           aria-current={n.path === activePath ? "location" : undefined}
           {...navProps(navIdx)}
           data-drop-path={n.kind === "folder" ? n.path : undefined}
           className={"tree-row" + (n.path === activePath ? " active" : "")}
           style={{paddingLeft: 12 + n.depth * 10, cursor:"pointer"}}
           onClick={() => void openTreeRow(n.path, n.kind === "folder")}
           onContextMenu={(e) => {
             if (!onRowContext) return;
             e.preventDefault();
             e.stopPropagation();
             onRowContext(e, n.path, n.kind === "folder" ? "tree-folder" : "tree-file");
           }}
           title={n.path}>
        <span
          className="chev"
          aria-hidden="true"
          onClick={(e) => { e.stopPropagation(); void toggleNode(n.path); }}
          style={{cursor:"pointer"}}
        >{hasChildren ? (n.open ? "" : "") : ""}</span>
        <span className="ic" aria-hidden="true">{n.open ? "" : ""}</span>
        <span style={{overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap"}}><FileName name={n.name} /></span>
        <span className="git" aria-hidden="true"></span>
      </div>
    );
  }));

  const renderTags = () => renderGroup("TAGS", null, tagCounts.map((t, i) => {
    const navIdx = navStart.TAGS + 1 + i;
    return (
      <div key={i}
           role="treeitem"
           aria-level={2}
           aria-label={`${t.label}, ${count(t.count, "item")}`}
           aria-current={activeTagFilter === t.label ? "true" : undefined}
           {...navProps(navIdx)}
           className={"sb-item" + (activeTagFilter === t.label ? " active" : "")}
           title={`filter by tag: ${t.label}`}
           style={{cursor:"pointer"}}
           onClick={() => onTagFilter && onTagFilter(t.label)}>
        <span className="ic" aria-hidden="true" style={{color: t.color}}></span>
        <span>{t.label}</span>
        <span className="badge">{t.count}</span>
      </div>
    );
  }));

  const renderDevices = () => renderGroup("DEVICES", null, (<>
    {driveList.length === 0 && emptyRow("no drives")}
    {driveList.map((d, i) => {
      const navIdx = navStart.DEVICES + 1 + i;
      const busy = deviceBusy[d.id];
      const remove = busy ? null : removeAction(d);
      const name = deviceName(d);
      const nameId = `${uid}-dev${i}`;
      return (
        <div key={d.id + "|" + d.letter}
             role="treeitem"
             aria-level={2}
             aria-labelledby={nameId}
             aria-describedby={`${nameId}-detail`}
             aria-current={d.mounted && d.letter === activePath ? "location" : undefined}
             {...navProps(navIdx)}
             data-device-kind={d.kind}
             className={"sb-item sb-device" + (d.mounted ? "" : " unmounted") + (d.mounted && d.letter === activePath ? " active" : "")}
             onClick={() => void openDevice(d)}
             onContextMenu={(e) => {
               if (!onRowContext) return;
               e.preventDefault();
               e.stopPropagation();
               onRowContext(e, d.letter, "drive", d);
             }}
             style={{gridTemplateColumns: remove ? "16px 1fr auto" : "16px 1fr"}}
             title={d.mounted ? displayText(d.letter) : deviceDescription(d)}>
          <span className="ic" aria-hidden="true">{deviceIcon(d)}</span>
          <div className="sb-device-text">
            <div className="sb-device-name" id={nameId}>{name}</div>
            <div className="sb-device-detail" id={`${nameId}-detail`}>{deviceDetail(d, busy)}</div>
          </div>
          {/* Out of the Tab order, like the tab close buttons: the row's
              menu (Shift+F10 or the Menu key) has the same action. */}
          {remove && (
            <button type="button" className="sb-eject" tabIndex={-1}
                    aria-label={`${remove} ${name}`} title={remove}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={(e) => { e.stopPropagation(); takeOut(d, remove); }}>{""}</button>
          )}
        </div>
      );
    })}
    {wslDistros.map((w, i) => {
      const navIdx = navStart.DEVICES + 1 + driveList.length + i;
      return (
        <div key={"w" + i}
             role="treeitem"
             aria-level={2}
             aria-current={w.path === activePath ? "location" : undefined}
             {...navProps(navIdx)}
             className={"sb-item" + (w.path === activePath ? " active" : "")}
             onClick={() => onGoTo(w.path)}
             onContextMenu={(e) => {
               if (!onRowContext) return;
               e.preventDefault();
               e.stopPropagation();
               onRowContext(e, w.path, "wsl");
             }}
             style={{cursor:"pointer", gridTemplateColumns:"16px 1fr"}}
             title={w.path}>
          <span className="ic" aria-hidden="true"></span>
          <div>
            <div>{w.name}</div>
            <div style={{color:"var(--fg-3)", fontSize:10}}>wsl · {w.path}</div>
          </div>
        </div>
      );
    })}
  </>));

  const renderRemote = () => renderGroup("REMOTE", (
    <button type="button" tabIndex={-1} className="sb-title-btn" data-sb-title-button
      title="Add remote server" aria-label="Add remote server"
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => { e.stopPropagation(); onOpenConnectDialog(); }}>+</button>
  ), (<>
    {savedRemotes.length === 0 && emptyRow("no saved remotes")}
    {savedRemotes.map((r, i) => {
      const navIdx = navStart.REMOTE + 1 + i;
      return (
        <div key={"r" + i}
             role="treeitem"
             aria-level={2}
             {...navProps(navIdx)}
             className="sb-item"
             style={{gridTemplateColumns: "16px 1fr", cursor:"pointer"}}
             title={`ssh ${r.host}${r.path ? " — " + r.path : ""}`}
             onClick={() => onRemoteClick(r)}
             onContextMenu={(e) => {
               if (!onRowContext) return;
               e.preventDefault();
               onRowContext(e, r.host, "remote");
             }}>
          <span className="ic" aria-hidden="true"></span>
          <div>
            <div>{r.label}</div>
            <div style={{color:"var(--fg-3)", fontSize:10}}>{r.host}{r.path ? " · " + r.path : ""}</div>
          </div>
        </div>
      );
    })}
  </>));

  const groupRenderers: Record<SbGroupKey, () => React.ReactNode> = {
    PINNED: renderPinned,
    TREE: renderTree,
    TAGS: renderTags,
    DEVICES: renderDevices,
    REMOTE: renderRemote,
  };

  return (
    <aside
      ref={sidebarRef}
      className="sidebar"
      aria-label="Sidebar"
      data-region="sidebar"
      tabIndex={-1}
      onMouseDown={() => { if (onActivate) onActivate(); }}
      onFocus={(e) => {
        if (onActivate) onActivate();
        // The sidebar itself was given the focus (F6, Tab): it goes on to
        // the item the keys last reached.
        if (e.target === e.currentTarget && navRows.length > 0) focusIdx(curIdx);
      }}
      onKeyDown={onSidebarKeyDown}
    >
      <div role="tree" aria-label="Places">
        {sbOrder.map((key, idx) => (
          <React.Fragment key={key}>
            {sbDragging && sbDropIdx === idx && <div className="sb-drop-indicator" aria-hidden="true" />}
            {groupRenderers[key]()}
          </React.Fragment>
        ))}
        {sbDragging && sbDropIdx === sbOrder.length && <div className="sb-drop-indicator" aria-hidden="true" />}
      </div>
      {groupMenu && (
        <ContextMenu
          items={groupMenuItems(groupMenu.key)}
          x={groupMenu.at.clientX}
          y={groupMenu.at.clientY}
          keyboard={groupMenu.at.keyboard}
          onClose={() => setGroupMenu(null)}
          onCommand={(label) => runGroupAction(groupMenu.key, label)}
          label={`${GROUP_NAMES[groupMenu.key]} group`}
        />
      )}
    </aside>
  );
}
