import React, { useState, useEffect, useId, useLayoutEffect, useMemo, useRef } from "react";
import { MENUS, visibleItems, type MenuItemDef, type DynamicPayload, type DynamicSource } from "./data";
import { gitBranchList, listShellProfiles, openWithApps, readPins, readRecent } from "./api";
import { openWithMenuItems } from "./openWith";
import { getVersion } from "@tauri-apps/api/app";
import type { TweakState } from "./components";
import { SORT_KEY_OF, layoutOf, savedDisplayMode } from "./handlers/view";
import type { SortDir, SortKey } from "./state";
import type { SplitDir } from "./tabLayout";
import { isModalOpen } from "./dialogs/modal";
import { firstIndex, fitPath, itemKeys, keepPath, lastIndex, menuKey, mnemonics, titleForKey, type MenuPath } from "./menuNav";

// ─── dynamic menu expansion ────────────────────────────────────────────────
// Menu trees include `{ kind: "dynamic", source: … }` sentinel nodes. When a
// dropdown renders, we swap each sentinel for a fresh set of real `item`
// nodes with a `payload` field so the click handler knows whether to open a
// path or run a terminal profile. Results are cached per-mount in component
// state, so the menu only fetches once per open.

// Git branch resolver needs cwd; loadDynamic is cwd-agnostic, so App sets
// this module-level ref on tab change. Hacky but avoids threading cwd
// through every menu prop.
let currentCwdForBranches = "";
export function setDynamicGitCwd(cwd: string): void {
  currentCwdForBranches = cwd;
}

async function loadDynamic(source: DynamicSource, path?: string): Promise<MenuItemDef[]> {
  switch (source) {
    case "open-with-apps": {
      if (!path) return [];
      return openWithMenuItems((await openWithApps(path)) ?? [], path);
    }
    case "recent": {
      const paths = await readRecent();
      return paths.map<MenuItemDef>((p) => ({
        kind: "item",
        label: p,
        payload: { type: "open-path", path: p },
      }));
    }
    case "bookmarks-pinned": {
      const pins = await readPins();
      return pins.map<MenuItemDef>((p) => ({
        kind: "item",
        label: p,
        payload: { type: "open-path", path: p },
      }));
    }
    case "terminal-profiles": {
      const profs = await listShellProfiles();
      return profs.map<MenuItemDef>((profile) => ({
        kind: "item",
        label: profile.label,
        payload: { type: "run-profile", profile },
      }));
    }
    case "ssh-hosts": {
      const profs = await listShellProfiles();
      return profs
        .filter((p) => p.kind === "ssh")
        .map<MenuItemDef>((profile) => ({
          kind: "item",
          label: profile.label,
          payload: { type: "run-profile", profile },
        }));
    }
    case "git-branches": {
      if (!currentCwdForBranches) return [];
      try {
        const branches = await gitBranchList(currentCwdForBranches);
        return branches.map<MenuItemDef>((b) => ({
          kind: "item",
          // show * prefix on current; dispatch via action so handler can
          // identify the target without parsing cosmetic prefixes.
          label: `${b.current ? "* " : "  "}${b.name}`,
          action: `git-branch:${b.name}`,
        }));
      } catch {
        return [];
      }
    }
  }
}

function useExpandedItems(items: MenuItemDef[], trigger: unknown): MenuItemDef[] {
  // Tagged with the items it was made from: a new set of items shows at once,
  // not the last set's entries until its own load ends.
  const [state, setState] = useState({ from: items, list: items });
  const setExpanded = (list: MenuItemDef[]) => setState({ from: items, list });

  useEffect(() => {
    let cancelled = false;
    // One load per source and path (only Open With's list has a path).
    const keyOf = (it: { source: DynamicSource; path?: string }) => `${it.source}\0${it.path ?? ""}`;
    const sources = new Map<string, { source: DynamicSource; path?: string }>();
    const collect = (list: MenuItemDef[]) => {
      for (const it of list) {
        if (it.kind === "dynamic") sources.set(keyOf(it), it);
        else if (it.kind === "sub") collect(it.children);
      }
    };
    collect(items);
    if (sources.size === 0) {
      setExpanded(items);
      return;
    }
    void (async () => {
      const resolved = new Map<string, MenuItemDef[]>();
      await Promise.all(
        [...sources].map(async ([key, s]) => {
          try { resolved.set(key, await loadDynamic(s.source, s.path)); }
          catch { resolved.set(key, []); }
        }),
      );
      if (cancelled) return;
      const expand = (list: MenuItemDef[]): MenuItemDef[] => {
        const out: MenuItemDef[] = [];
        for (const it of list) {
          if (it.kind === "dynamic") {
            const got = resolved.get(keyOf(it)) ?? [];
            out.push(...got);
          } else if (it.kind === "sub") {
            out.push({ ...it, children: expand(it.children) });
          } else {
            out.push(it);
          }
        }
        return out;
      };
      setExpanded(expand(items));
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trigger, items]);

  return state.from === items ? state.list : items;
}

/** Keeps the highlight on its item when the menu's list changes under it,
 *  as when its loaded entries arrive: `path` is by position. Before paint,
 *  so a key can't act on the old position. */
function useKeepHighlight(list: MenuItemDef[], path: MenuPath, setPath: (path: MenuPath) => void): void {
  const shown = useRef(list);
  useLayoutEffect(() => {
    const from = shown.current;
    shown.current = list;
    if (from === list) return;
    const next = keepPath(from, list, path);
    if (next.length !== path.length || next.some((n, i) => n !== path[i])) setPath(next);
    // Only a change of list moves the highlight.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list]);
}

// ============= Menu items =============

/** Toggle-state fed into the menubar and context menus so resolveChecked
 *  can reflect live UI state (tweaks, panel visibility, the active tab's
 *  sort) rather than stale static `check: true` hints. `undefined` means
 *  "use the static hint on the item". */
export interface MenuToggleState {
  /** How the window is split, or null when it isn't. */
  split?: SplitDir | null;
  /** Zoom Pane is on: only the focused pane of the split shows. */
  paneZoom?: boolean;
  /** The window is full screen. */
  fullScreen?: boolean;
  tweaks?: TweakState;
  sidebarVisible?: boolean;
  statusBarVisible?: boolean;
  inspectorVisible?: boolean;
  sortKey?: SortKey;
  sortDir?: SortDir;
}

const NO_TOGGLES: MenuToggleState = {};
const MenuToggleContext = React.createContext<MenuToggleState>(NO_TOGGLES);

type ItemDef = Extract<MenuItemDef, { kind: "item" }>;
type SubDef = Extract<MenuItemDef, { kind: "sub" }>;

/** The items that show a setting, by label, and whether it's on now. */
const TOGGLED: Readonly<Record<string, (t: MenuToggleState, item: ItemDef) => boolean>> = {
  "Split Side by Side": t => t.split === "row",
  "Split Top and Bottom": t => t.split === "column",
  "Zoom Pane": t => !!t.paneZoom,
  "Full Screen": t => !!t.fullScreen,
  "Show Hidden Files": t => !!t.tweaks?.hidden,
  "Show Hidden": t => !!t.tweaks?.hidden,
  "Show File Extensions": t => !!t.tweaks?.showExtensions,
  "Show Git Gutters": t => !!t.tweaks?.showGitGutters,
  "Folders First": t => !!t.tweaks?.foldersFirst,
  "Follow Folder": t => !!t.tweaks?.termFollow,
  "Sidebar": (t, it) => t.sidebarVisible ?? !!it.check,
  "Status Bar": (t, it) => t.statusBarVisible ?? !!it.check,
  "Inspector": (t, it) => t.inspectorVisible ?? !!it.check,
};

/** Resolve whether this menu item should render a ✓ mark. Checks live toggle
 *  state first (tweaks, panels, the sort), then the display mode stored in
 *  localStorage, the layout the sidebar and Inspector make, then the static
 *  `check: true` flag on the data.ts entry. */
export function resolveChecked(item: MenuItemDef, toggles: MenuToggleState, parentLabel?: string): boolean {
  if (item.kind !== "item") return false;
  if (parentLabel === "Sort By" && toggles.sortKey !== undefined) {
    const key = SORT_KEY_OF[item.label];
    if (key) return key === toggles.sortKey;
    if (item.label === "Descending") return toggles.sortDir === "desc";
  }
  if (parentLabel === "Display Mode") return item.label === savedDisplayMode();
  if (parentLabel === "Layout") {
    return item.label === layoutOf({ sidebar: toggles.sidebarVisible ?? true, inspector: toggles.inspectorVisible ?? true });
  }
  const on = TOGGLED[item.label];
  return on ? on(toggles, item) : !!item.check;
}

/** The role that tells a screen reader an item can show a ✓: a radio when
 *  it's one of a set (a display mode, a layout, a sort column), a checkbox
 *  when it's a setting on its own, and a plain menuitem otherwise. An item
 *  with `check` set, even to false, is a checkbox. */
export function itemRole(item: MenuItemDef, parentLabel?: string): "menuitem" | "menuitemcheckbox" | "menuitemradio" {
  if (item.kind !== "item") return "menuitem";
  if (parentLabel === "Display Mode" || parentLabel === "Layout") return "menuitemradio";
  if (parentLabel === "Sort By") return SORT_KEY_OF[item.label] ? "menuitemradio" : "menuitemcheckbox";
  return item.check !== undefined || TOGGLED[item.label] ? "menuitemcheckbox" : "menuitem";
}

/** An item's name for a screen reader: its label, then its shortcut. The
 *  shortcut is part of the name rather than `aria-keyshortcuts`, because
 *  every reader reads a name while support for `aria-keyshortcuts` is uneven
 *  (Orca on WebKitGTK), and the attribute can't say a two-step key like
 *  Ctrl+G S. A branch's "*" mark is said in words. */
export function itemName(item: ItemDef | SubDef): string {
  let label = item.label;
  if (item.kind === "item" && item.action?.startsWith("git-branch:")) {
    label = item.action.slice("git-branch:".length) + (item.label.startsWith("*") ? ", current branch" : "");
  }
  const kb = item.kind === "item" ? item.kb : undefined;
  return kb ? `${label}, ${kb.split(" ").join(" then ")}` : label;
}

// ============= Keyboard focus =============
// A menu takes the keyboard focus while it's open, so keys move in it rather
// than reaching the file pane or App's shortcuts, and gives it back when it
// closes.

/** What has focus now; null when nothing does. */
function focusOwner(): HTMLElement | null {
  const a = document.activeElement;
  return a instanceof HTMLElement && a !== document.body ? a : null;
}

/** Gives focus back to `prev` as a menu closes, unless it has already moved
 *  out of the menu (the command focused a field or opened a dialog). */
function giveBackFocus(prev: HTMLElement | null, menu: HTMLElement | null): void {
  const a = document.activeElement;
  if (a && a !== document.body && !menu?.contains(a)) return;
  if (prev?.isConnected) prev.focus({ preventScroll: true });
  else if (a instanceof HTMLElement && a !== document.body) a.blur();
}

/** Alt and F10 leave these alone: the terminal (its shell has F10 and the
 *  Alt+letters), the palette and an open context menu. */
const KEEPS_KEYS = ".term-drawer, .palette, .ctx-menu";

// ============= Menu lists =============
// The menubar and a context menu keep the focus on themselves and name the
// highlighted title or item with aria-activedescendant. An item's id is its
// menu's id base plus its path, so the highlighted path gives the id.

const itemId = (base: string, path: MenuPath) => `${base}-${path.join("-")}`;

/** The id of the deepest highlighted item of `path` (already fitted to the
 *  menu, so each item on it is drawn), or null when nothing is highlighted.
 *  A submenu the pointer opened, with nothing highlighted in it, names the
 *  item it hangs from. */
function activeItemId(base: string, path: MenuPath): string | null {
  const p = path.at(-1) === -1 ? path.slice(0, -1) : path;
  return p.length ? itemId(base, p) : null;
}

/** A group label's name: "PINNED" is read as "Pinned". */
const groupName = (label: string) =>
  /\p{Ll}/u.test(label) ? label : label.charAt(0) + label.slice(1).toLowerCase();

interface MenuListProps {
  items: MenuItemDef[];
  /** The highlighted item at each open level (see menuNav.ts). */
  path: MenuPath;
  /** The level of `path` this list shows. */
  level: number;
  setPath: (path: MenuPath) => void;
  onRun: (item: ItemDef) => void;
  parentLabel?: string;
  /** The menu's id base, for the items' ids. */
  idBase: string;
}

/** One list of a menu: a dropdown, a context menu or a submenu. The mouse
 *  moves the same highlight the keys do. The items after a group label, up
 *  to the next separator or label, are a group named by it. Each item keeps
 *  its node when entries arrive around it. */
function MenuList(props: MenuListProps) {
  const keys = itemKeys(props.items);
  const out: React.ReactNode[] = [];
  let group: { key: string; label: string; items: React.ReactNode[] } | null = null;
  const endGroup = () => {
    if (!group) return;
    out.push(
      <div key={group.key} role="group" aria-label={groupName(group.label)}>
        <div className="group-label" aria-hidden="true">{group.label}</div>
        {group.items}
      </div>,
    );
    group = null;
  };
  props.items.forEach((it, i) => {
    if (it.kind === "grouplabel") {
      endGroup();
      group = { key: keys[i], label: it.label, items: [] };
      return;
    }
    if (it.kind === "sep") endGroup();
    const node = <MenuItem key={keys[i]} {...props} item={it} index={i} />;
    if (group) group.items.push(node);
    else out.push(node);
  });
  endGroup();
  return <>{out}</>;
}

function MenuItem({ item, index, path, level, setPath, onRun, parentLabel, idBase }: MenuListProps & { item: MenuItemDef; index: number }) {
  const toggles = React.useContext(MenuToggleContext);
  const ref = useRef<HTMLDivElement>(null);
  const hot = path[level] === index;
  // A long context menu scrolls: keep the highlighted item in view.
  useEffect(() => {
    if (hot) ref.current?.scrollIntoView?.({ block: "nearest" });
  }, [hot]);
  if (item.kind === "sep") return <div className="sep" role="separator" />;
  // MenuList draws group labels; one here has no group.
  if (item.kind === "grouplabel") return <div className="group-label" role="presentation">{item.label}</div>;
  if (item.kind === "dynamic") {
    // Should have been expanded upstream; render an empty sentinel if not.
    return null;
  }
  const isSub = item.kind === "sub";
  const subOpen = isSub && hot && path.length > level + 1;
  const danger = item.kind === "item" && item.danger;
  const check = resolveChecked(item, toggles, parentLabel);
  const role = itemRole(item, parentLabel);
  const kb = item.kind === "item" ? item.kb : undefined;
  return (
    <div
      ref={ref}
      id={itemId(idBase, [...path.slice(0, level), index])}
      className={"mi" + (danger ? " danger" : "") + (hot ? " hover" : "")}
      role={role}
      aria-label={itemName(item)}
      aria-checked={role === "menuitem" ? undefined : check}
      aria-haspopup={isSub ? "menu" : undefined}
      aria-expanded={isSub ? subOpen : undefined}
      onMouseEnter={() => {
        // Back on an open submenu's item: keep what's highlighted inside.
        if (subOpen) return;
        const at = [...path.slice(0, level), index];
        setPath(isSub ? [...at, -1] : at);
      }}
      onClick={() => {
        if (item.kind === "item") onRun(item);
      }}
    >
      <span className="ic" aria-hidden="true">{check ? "✓" : item.ic || ""}</span>
      <span>{item.label}</span>
      <span className="kb">{kb || ""}</span>
      <span className="chev" aria-hidden="true">{isSub ? "›" : ""}</span>
      {item.kind === "sub" && subOpen && (
        <SubDropdown item={item} path={path} level={level + 1} setPath={setPath} onRun={onRun} idBase={idBase} />
      )}
    </div>
  );
}

/** A submenu. Its children came expanded with the menu it belongs to. */
function SubDropdown({ item, ...list }: Omit<MenuListProps, "items" | "parentLabel"> & { item: SubDef }) {
  const ref = useRef<HTMLDivElement>(null);
  const [style, setStyle] = useState<React.CSSProperties>({ left: "calc(100% + 2px)", top: -4, minWidth: 240 });
  // The menu is DOM inside the webview, so a submenu near a window edge just
  // clips — flip to the parent's left edge / shift up when the natural spot
  // runs off-screen. Anchored on the parent .mi rect so re-runs (dynamic
  // children arriving) stay stable regardless of the current placement.
  useLayoutEffect(() => {
    const el = ref.current;
    const anchor = el?.parentElement;
    if (!el || !anchor) return;
    const M = 6;
    const a = anchor.getBoundingClientRect();
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const next: React.CSSProperties = { left: "calc(100% + 2px)", minWidth: 240 };
    if (a.right + 2 + w > window.innerWidth - M && a.left - 2 - w > M) {
      next.left = "auto";
      next.right = "calc(100% + 2px)";
    }
    let top = -4;
    const overflow = a.top + top + h - (window.innerHeight - M);
    if (overflow > 0) top -= overflow;
    if (a.top + top < M) top = M - a.top;
    next.top = top;
    setStyle(next);
  }, [item.children.length]);
  return (
    <div ref={ref} className="dropdown" role="menu" aria-label={item.label} style={style}>
      <MenuList {...list} items={item.children} parentLabel={item.label} />
    </div>
  );
}

// ============= Menu bar =============

export interface MenubarProps {
  onOpenPalette: () => void;
  onCommand: (label: string) => void;
  onPayload?: (payload: DynamicPayload) => void;
  toggles?: MenuToggleState;
  /** Commands to leave out in the window's present state (data.ts's
   *  `hiddenCommands`). Keep it the same set while that state holds. */
  hidden?: ReadonlySet<string>;
}

const NOTHING_HIDDEN: ReadonlySet<string> = new Set();

const TITLES = Object.keys(MENUS);
/** Each title's underlined letter (an index into it). */
const MARKS = mnemonics(TITLES);

interface BarState {
  /** The title whose menu is open. */
  open: string | null;
  /** The title highlighted from the keyboard, its menu closed (after Alt or F10). */
  hot: string | null;
  /** The highlighted item in the open menu. */
  path: MenuPath;
}
const IDLE: BarState = { open: null, hot: null, path: [] };

function MenubarDropdown({
  items,
  itemsRef,
  title,
  onActive,
  ...list
}: Omit<MenuListProps, "level" | "parentLabel"> & {
  /** Gets the menu's items once its dynamic entries are expanded, for the
   *  menubar's key handler. */
  itemsRef: React.MutableRefObject<MenuItemDef[]>;
  title: string;
  /** Gets the highlighted item's id (null for none) for the menubar's
   *  aria-activedescendant; only this menu knows which items are drawn. */
  onActive: (id: string | null) => void;
}) {
  const expanded = useExpandedItems(items, items);
  useLayoutEffect(() => { itemsRef.current = expanded; }, [expanded, itemsRef]);
  useKeepHighlight(expanded, list.path, list.setPath);
  const path = fitPath(expanded, list.path);
  const active = activeItemId(list.idBase, path);
  useLayoutEffect(() => {
    onActive(active);
    return () => onActive(null);
  }, [active, onActive]);
  return (
    <div className="dropdown" role="menu" aria-label={title} onClick={(e) => e.stopPropagation()}>
      <MenuList {...list} items={expanded} path={path} level={0} />
    </div>
  );
}

export function Menubar({ onOpenPalette, onCommand, onPayload, toggles, hidden = NOTHING_HIDDEN }: MenubarProps) {
  // Each menu as it is now: without the commands this state leaves out.
  const menus = useMemo(
    () => Object.fromEntries(TITLES.map(k => [k, visibleItems(MENUS[k], hidden)])) as Record<string, MenuItemDef[]>,
    [hidden],
  );
  const [bar, setBarState] = useState<BarState>(IDLE);
  // The key handlers read the state as of the last key, not the last render.
  const barRef = useRef(bar);
  const setBar = (b: BarState) => { barRef.current = b; setBarState(b); };
  const [version, setVersion] = useState<string>("");
  const ref = useRef<HTMLDivElement>(null);
  const itemsRef = useRef<MenuItemDef[]>([]);
  // What had focus before the menubar took it, to give back as it closes.
  const engaged = useRef(false);
  const prevFocus = useRef<HTMLElement | null>(null);
  const ctxValue = toggles ?? {};
  // The highlighted title, or the open menu's highlighted item, for
  // aria-activedescendant. The open menu reports its item.
  const base = useId();
  const titleId = (k: string) => `${base}t${TITLES.indexOf(k)}`;
  const menuBase = (k: string) => `${base}m${TITLES.indexOf(k)}`;
  const [activeItem, setActiveItem] = useState<string | null>(null);
  const active = bar.open
    ? (activeItem?.startsWith(menuBase(bar.open) + "-") ? activeItem : titleId(bar.open))
    : bar.hot ? titleId(bar.hot) : undefined;

  const engage = () => {
    if (!engaged.current) prevFocus.current = focusOwner();
    engaged.current = true;
    ref.current?.focus({ preventScroll: true });
  };
  const leave = () => {
    if (!engaged.current) return;
    engaged.current = false;
    setBar(IDLE);
    giveBackFocus(prevFocus.current, ref.current);
    prevFocus.current = null;
  };
  const openMenu = (k: string, path: MenuPath) => { engage(); setBar({ open: k, hot: null, path }); };
  const highlight = (k: string) => { engage(); setBar({ open: null, hot: k, path: [] }); };
  const neighbour = (k: string, d: number) => TITLES[(TITLES.indexOf(k) + d + TITLES.length) % TITLES.length];
  const openOnFirst = (k: string) => openMenu(k, [firstIndex(menus[k])]);
  const run = (it: ItemDef) => {
    // Focus goes back first, so a command that moves it (a field, a dialog) wins.
    leave();
    if (it.payload) onPayload?.(it.payload);
    else onCommand(it.action ?? it.label);
  };

  // For the window listeners below, which are installed once.
  const live = useRef({ leave, highlight, openOnFirst });
  live.current = { leave, highlight, openOnFirst };

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) live.current.leave();
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  // Alt pressed and released alone, or F10, highlights the first title (or
  // leaves the menubar); Alt+letter opens the menu with that underlined
  // letter. In the capture phase, so they work whichever widget has focus.
  useEffect(() => {
    let altAlone = false;
    const free = () =>
      !isModalOpen() && !(document.activeElement as HTMLElement | null)?.closest?.(KEEPS_KEYS);
    const toggle = () => {
      if (engaged.current) live.current.leave();
      else live.current.highlight(TITLES[0]);
    };
    const down = (e: KeyboardEvent) => {
      if (e.key === "Alt") {
        if (!e.repeat) altAlone = !e.ctrlKey && !e.shiftKey && !e.metaKey;
        return;
      }
      altAlone = false;
      if (!free()) return;
      if (e.key === "F10" && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
        e.preventDefault();
        e.stopPropagation();
        toggle();
        return;
      }
      if (e.altKey && !e.ctrlKey && !e.shiftKey && !e.metaKey) {
        const k = titleForKey(TITLES, MARKS, e);
        if (!k) return;
        e.preventDefault();
        e.stopPropagation();
        live.current.openOnFirst(k);
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.key !== "Alt" || !altAlone) return;
      altAlone = false;
      if (!free()) return;
      e.preventDefault();
      toggle();
    };
    // Alt with a click, a scroll or a switch to another window isn't a tap.
    const cancel = () => { altAlone = false; };
    const blur = () => { altAlone = false; live.current.leave(); };
    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", up, true);
    window.addEventListener("pointerdown", cancel, true);
    window.addEventListener("wheel", cancel, { capture: true, passive: true });
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("keyup", up, true);
      window.removeEventListener("pointerdown", cancel, true);
      window.removeEventListener("wheel", cancel, { capture: true });
      window.removeEventListener("blur", blur);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const v = await getVersion();
        if (!cancelled) setVersion(v);
      } catch {
        // tauri unavailable (e.g. vite dev without tauri host)
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const onKeyDown = (e: React.KeyboardEvent) => {
    const s = barRef.current;
    if (!s.open && !s.hot) return;
    // The menubar has the keyboard while it's active.
    e.stopPropagation();
    if (e.key === "Tab") { e.preventDefault(); leave(); return; }
    if (s.open) {
      const items = itemsRef.current;
      const r = menuKey(items, fitPath(items, s.path), e);
      if (!r) return;
      e.preventDefault();
      if ("path" in r) setBar({ ...s, path: r.path });
      else if ("run" in r) run(r.run);
      // Esc goes back to the title; a second Esc leaves.
      else if (r.exit === "close") setBar({ open: null, hot: s.open, path: [] });
      else openOnFirst(neighbour(s.open, r.exit === "next" ? 1 : -1));
      return;
    }
    const hot = s.hot!;
    switch (e.key) {
      case "ArrowLeft":
      case "ArrowRight":
        e.preventDefault();
        highlight(neighbour(hot, e.key === "ArrowRight" ? 1 : -1));
        return;
      case "ArrowDown":
      case "Enter":
      case " ":
        e.preventDefault();
        openOnFirst(hot);
        return;
      case "ArrowUp":
        e.preventDefault();
        openMenu(hot, [lastIndex(menus[hot])]);
        return;
      case "Escape":
        e.preventDefault();
        leave();
        return;
    }
    const k = !e.ctrlKey && !e.altKey && !e.metaKey ? titleForKey(TITLES, MARKS, e) : undefined;
    if (k) { e.preventDefault(); openOnFirst(k); }
  };

  return (
    <MenuToggleContext.Provider value={ctxValue}>
      <div
        className="menubar"
        // A press here leaves focus where it was, for the menu to give back.
        onMouseDown={(e) => e.preventDefault()}
      >
        {/* The menubar role holds only the titles: the palette button and the
            version sit beside it. */}
        <div
          className="menubar-menus"
          ref={ref}
          role="menubar"
          aria-label="Menu"
          tabIndex={-1}
          aria-activedescendant={active}
          onKeyDown={onKeyDown}
        >
          {TITLES.map((k, ki) => (
            <div
              key={k}
              id={titleId(k)}
              className={"menubar-item" + (bar.open === k ? " open" : "") + (bar.hot === k ? " hot" : "")}
              role="menuitem"
              aria-label={k}
              aria-keyshortcuts={MARKS[ki] < 0 ? undefined : `Alt+${k[MARKS[ki]].toUpperCase()}`}
              aria-haspopup="menu"
              aria-expanded={bar.open === k}
              onClick={() => (bar.open === k ? leave() : openMenu(k, []))}
              onMouseEnter={() => {
                if (bar.open && bar.open !== k) openMenu(k, []);
                else if (bar.hot && bar.hot !== k) highlight(k);
              }}
            >
              <span>
                {MARKS[ki] < 0 ? k : (
                  <>{k.slice(0, MARKS[ki])}<span className="u">{k[MARKS[ki]]}</span>{k.slice(MARKS[ki] + 1)}</>
                )}
              </span>
              {bar.open === k && (
                <MenubarDropdown
                  items={menus[k]}
                  itemsRef={itemsRef}
                  title={k}
                  idBase={menuBase(k)}
                  onActive={setActiveItem}
                  path={bar.path}
                  setPath={(path) => setBar({ ...barRef.current, path })}
                  onRun={run}
                />
              )}
            </div>
          ))}
        </div>
        <div className="menubar-right">
          <button type="button" className="plain-btn" onClick={onOpenPalette} aria-label="Command palette (Ctrl+P)">
            <span className="kbd">Ctrl</span>&nbsp;<span className="kbd">P</span>&nbsp;palette
          </button>
          {version && <span><span aria-hidden="true">· </span>glasshouse v{version}</span>}
        </div>
      </div>
    </MenuToggleContext.Provider>
  );
}

// ============= Context menu =============
export interface ContextMenuProps {
  items: MenuItemDef[];
  x: number;
  y: number;
  /** Opened from the keyboard: the first item starts highlighted. */
  keyboard?: boolean;
  onClose: () => void;
  onCommand?: (label: string) => void;
  onPayload?: (payload: DynamicPayload) => void;
  toggles?: MenuToggleState;
  /** What the menu is for, read when it opens ("Tree group"). */
  label?: string;
}

export function ContextMenu({ items, x, y, keyboard, onClose, onCommand, onPayload, toggles, label }: ContextMenuProps) {
  const expanded = useExpandedItems(items, items);
  const [path, setPath] = useState<MenuPath>([]);
  useKeepHighlight(expanded, path, setPath);
  // Another right-click while the menu is open starts the new menu over.
  useLayoutEffect(() => { setPath(keyboard ? [firstIndex(items)] : []); }, [items, keyboard]);
  const ref = useRef<HTMLDivElement>(null);
  // A right-click near the bottom/right window edge would push the menu tail
  // outside the webview, where it simply clips (it's DOM, not an OS popup).
  // Measure at natural size pre-paint and shift into view; if the menu is
  // taller than the window, pin it to the top edge and let it scroll.
  const [pos, setPos] = useState<{ left: number; top: number; maxHeight?: number }>({ left: x, top: y });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const M = 6;
    // Measure at 0,0 so proximity to the right/bottom edge can't shrink the
    // natural size (fixed-position boxes shrink-to-fit against the viewport).
    el.style.left = "0px";
    el.style.top = "0px";
    el.style.maxHeight = "none";
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const fitH = Math.min(h, window.innerHeight - 2 * M);
    const left = Math.max(M, Math.min(x, window.innerWidth - M - w));
    const top = Math.max(M, Math.min(y, window.innerHeight - M - fitH));
    const maxHeight = h > fitH ? fitH : undefined;
    // Write the result straight to the DOM: React's style diff skips values
    // it saw last render, so it would leave the measurement position behind.
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
    el.style.maxHeight = maxHeight ? `${maxHeight}px` : "";
    el.style.overflowY = maxHeight ? "auto" : "";
    setPos({ left, top, maxHeight });
  }, [x, y, expanded.length]);
  // The menu takes focus for its keys and gives it back when it closes:
  // after the commit that removes it, since React drops the focus events of
  // one, and the pane draws its focused row from its own focus handler.
  const prevFocus = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    prevFocus.current = focusOwner();
    ref.current?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    const el = ref.current;
    return () => giveBackFocus(prevFocus.current, el);
  }, []);
  useEffect(() => {
    const h = () => onClose();
    setTimeout(() => document.addEventListener("mousedown", h, { once: true }), 0);
    return () => document.removeEventListener("mousedown", h);
  }, [onClose]);

  const run = (it: ItemDef) => {
    if (it.payload) onPayload?.(it.payload);
    else onCommand?.(it.action ?? it.label);
    onClose();
  };
  const live = fitPath(expanded, path);
  const base = useId();
  const active = activeItemId(base, live);
  const onKeyDown = (e: React.KeyboardEvent) => {
    // The menu has the keyboard while it's open: no key reaches the pane or
    // App's shortcuts behind it.
    e.stopPropagation();
    if (e.key === "Tab") { e.preventDefault(); onClose(); return; }
    const r = menuKey(expanded, live, e);
    if (!r) return;
    e.preventDefault();
    if ("path" in r) setPath(r.path);
    else if ("run" in r) run(r.run);
    else if (r.exit === "close") onClose();
  };

  const menu = (
    <div
      ref={ref}
      className="ctx-menu"
      role="menu"
      tabIndex={-1}
      aria-activedescendant={active ?? undefined}
      aria-label={label}
      style={{left: pos.left, top: pos.top, maxHeight: pos.maxHeight, overflowY: pos.maxHeight ? "auto" : undefined}}
      onKeyDown={onKeyDown}
      onClick={(e) => e.stopPropagation()}
      // Stop mousedown so the document-level close listener below doesn't
      // fire → state update → re-render before the click reaches MenuItem.
      // Without this, every ctx-menu item appears to do nothing: the menu
      // closes on mousedown and the click lands on nothing.
      onMouseDown={(e) => e.stopPropagation()}
      // The Menu key's own context menu event can arrive after the menu has
      // taken focus (Windows sends it on key up): it does nothing here.
      onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); }}
    >
      <MenuList items={expanded} path={live} level={0} setPath={setPath} onRun={run} idBase={base} />
    </div>
  );
  return <MenuToggleContext.Provider value={toggles ?? NO_TOGGLES}>{menu}</MenuToggleContext.Provider>;
}
