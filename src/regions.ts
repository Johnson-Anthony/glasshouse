// The window's regions, for the keyboard (docs/decisions/2026-12-04-a11y-rest-keyboard-route.md).
//
// F6 and Shift+F6 go to the next or previous region in screen order: the tab
// bar, the toolbar, the sidebar, each file pane (with its own tab bar in split
// view), the Inspector, the terminal's tab strip (a "tabs" region) and its
// screen, the status bar, and the notifications while one is shown. Each
// region is an element marked `data-region="<kind>"`.
//
// Inside the toolbar, a tab bar, the Inspector, the status bar and the
// notifications, Tab moves between the region's controls and wraps; Escape
// goes back to the file list. In the sidebar, the file lists and the terminal,
// Tab keeps its own job (App.tsx: the next pane; the shell's in the terminal).
//
// In the terminal, plain F6 is the program's (Midnight Commander, htop use
// it): only Shift+F6 leaves, to the previous region, and Ctrl+` still closes
// the drawer. F6 from any other region still visits the terminal in its place.

export type RegionKind = "tabs" | "toolbar" | "sidebar" | "files" | "inspector" | "terminal" | "status" | "toasts";

/** Regions where Tab moves to the next pane, not inside the region. */
export const PANE_REGIONS: ReadonlySet<string> = new Set<RegionKind>(["sidebar", "files", "terminal"]);

const TABBABLE = "button, input, select, textarea, a[href], [tabindex]";

/** The region an element is in. */
export function regionOf(el: EventTarget | null): HTMLElement | null {
  const node = el as Element | null;
  return node?.closest?.<HTMLElement>("[data-region]") ?? null;
}

export function regionKind(region: Element | null): RegionKind | null {
  return (region?.getAttribute("data-region") as RegionKind | null) ?? null;
}

/** Whether an element is drawn: not hidden, nor inside something hidden. */
function shown(el: Element): boolean {
  for (let e: Element | null = el; e; e = e.parentElement) {
    if (e.hasAttribute("hidden") || e.getAttribute("aria-hidden") === "true") return false;
    if (e instanceof HTMLElement && e.classList.contains("hidden")) return false;
    const style = getComputedStyle(e);
    if (style.display === "none" || style.visibility === "hidden") return false;
  }
  return true;
}

/** Whether a region counts as a stop now. The notifications count only
 *  while a toast is on show; the terminal's tab strip and its screen only
 *  while the drawer is open (it slides out of view, still in the page). */
function isStop(region: HTMLElement): boolean {
  if (!shown(region)) return false;
  if (regionKind(region) === "toasts") return region.children.length > 0;
  const drawer = region.closest(".term-drawer");
  return !drawer || drawer.classList.contains("open");
}

/** The regions that are stops, in screen (document) order. */
export function regions(root: ParentNode = document): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>("[data-region]")].filter(isStop);
}

/** The controls Tab reaches inside a region, in order. */
export function tabbables(region: HTMLElement): HTMLElement[] {
  return [...region.querySelectorAll<HTMLElement>(TABBABLE)].filter(el => {
    if (el.tabIndex < 0) return false;
    if ((el as HTMLButtonElement).disabled) return false;
    if (el.closest("[inert]")) return false;
    return shown(el);
  });
}

/** The control Tab (or Shift+Tab) moves to from `from` inside `region`,
 *  wrapping at either end. Null when the region has nothing to move to. */
export function nextInRegion(region: HTMLElement, from: Element | null, back: boolean): HTMLElement | null {
  const list = tabbables(region);
  if (list.length === 0) return null;
  let at = list.findIndex(el => el === from || el.contains(from));
  if (at < 0) return back ? list[list.length - 1] : list[0];
  at = (at + (back ? -1 : 1) + list.length) % list.length;
  return list[at];
}

/** The last element that had the focus in each region, to give it back. */
const lastFocus = new WeakMap<HTMLElement, HTMLElement>();

/** Remembers where the focus is in its region. App calls it on `focusin`. */
export function noteFocus(target: EventTarget | null): void {
  const el = target as HTMLElement | null;
  const region = regionOf(el);
  if (region && el && el !== region) lastFocus.set(region, el);
}

/** Where the focus goes when F6 reaches a region. */
export function regionTarget(region: HTMLElement): HTMLElement {
  const kind = regionKind(region);
  if (kind === "files" || kind === "sidebar") return region;
  if (kind === "toasts") {
    // The newest toast's first button, or the toast itself.
    const last = region.lastElementChild as HTMLElement | null;
    return (last && tabbables(last)[0]) ?? last ?? region;
  }
  const kept = lastFocus.get(region);
  if (kept && kept.isConnected && region.contains(kept) && shown(kept) && kept.tabIndex >= 0) return kept;
  if (kind === "terminal") return region.querySelector<HTMLElement>(".term-body:not(.hidden)") ?? region;
  if (kind === "tabs") return region.querySelector<HTMLElement>('[role="tab"][tabindex="0"]') ?? tabbables(region)[0] ?? region;
  return tabbables(region)[0] ?? region;
}

/** Where Escape in a control region, or a closed toast that had the focus,
 *  sends the focus: the file list. App sets it. */
let home: (() => void) | null = null;
export function setRegionHome(fn: (() => void) | null): void { home = fn; }
export function goHome(): void { home?.(); }

/** Whether F6 (Shift+F6 when `back`) pressed on `from` moves between
 *  regions. Plain F6 inside the terminal's screen goes to the program running
 *  there; Shift+F6 leaves. Terminal.tsx's key handler follows the same rule. */
export function f6Moves(from: Element | null, back: boolean): boolean {
  return back || !inTerminalScreen(from);
}

/** Whether an element is inside a terminal's screen (xterm). */
function inTerminalScreen(el: Element | null): boolean {
  return !!el?.closest?.(".xterm");
}

/** The region F6 (or Shift+F6) goes to from the one holding `from`. When
 *  the focus is in none, the first (or last) region. */
export function nextRegion(from: Element | null, back: boolean, root: ParentNode = document): HTMLElement | null {
  const list = regions(root);
  if (list.length === 0) return null;
  const here = regionOf(from);
  const at = here ? list.indexOf(here) : -1;
  if (at < 0) return back ? list[list.length - 1] : list[0];
  return list[(at + (back ? -1 : 1) + list.length) % list.length];
}
