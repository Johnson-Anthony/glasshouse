import { stepZoom, ZOOM_DEFAULT } from "../zoom";
import type { HandlerCtx, Handler } from "./types";
import type { SortKey } from "../state";

/** Zoom In / Out / Reset: the zoom is a saved tweak, which App applies. */
function setZoom(ctx: HandlerCtx, zoom: (z: number) => number): void {
  if (ctx.tweaks && ctx.setTweaks) ctx.setTweaks({ ...ctx.tweaks, zoom: zoom(ctx.tweaks.zoom) });
}

export const DISPLAY_MODE_KEY = "glasshouse.displayMode";
export const DISPLAY_MODE_DEFAULT = "Details (rows)";
/** The View → Display Mode items (the cases below). */
export const DISPLAY_MODES: readonly string[] = [
  "Details (rows)", "Compact List", "Icons", "Tiles", "Grid", "Miller Columns (ranger)",
];
/** What a mode saved under an old name opens as. "Grid (thumbs)" never had
 *  thumbnails and is Grid; "Tree Flat" was only denser rows, which is what
 *  Compact List is. */
const OLD_DISPLAY_MODES: Readonly<Record<string, string>> = {
  "Grid (thumbs)": "Grid",
  "Tree Flat": "Compact List",
};

/** The display mode a saved value names: a current mode as itself, an old
 *  name as what it became, anything else as the default. */
export function displayModeOf(saved: string | null): string {
  if (saved === null) return DISPLAY_MODE_DEFAULT;
  const mode = OLD_DISPLAY_MODES[saved] ?? saved;
  return DISPLAY_MODES.includes(mode) ? mode : DISPLAY_MODE_DEFAULT;
}

/** The saved display mode (every window shares it). */
export function savedDisplayMode(): string {
  return displayModeOf(localStorage.getItem(DISPLAY_MODE_KEY));
}

/** Where earlier builds kept View → Layout. A saved "Single Pane" becomes
 *  the two panel settings once (App.tsx). */
export const LAYOUT_KEY = "glasshouse.layout";

/** A Display Mode or Layout label as its <html> attribute value. */
export function slugify(label: string): string {
  return label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
}

function setDisplayMode(mode: string): void {
  localStorage.setItem(DISPLAY_MODE_KEY, mode);
  document.documentElement.setAttribute("data-display-mode", slugify(mode));
  // Most modes are pure CSS off the attribute above, but Miller columns wraps
  // the pane in more columns — App listens for this to re-render.
  window.dispatchEvent(new CustomEvent("glasshouse:display-mode", { detail: mode }));
}

/** View → Layout: Single Pane hides the sidebar and the Inspector, Tree +
 *  Pane + Inspector shows both. They're the same settings View → Sidebar and
 *  View → Inspector change, so the menus and Preferences agree. */
function setLayout(ctx: HandlerCtx, layout: string): void {
  const shown = layout !== "Single Pane";
  if (ctx.tweaks && ctx.setTweaks) ctx.setTweaks({ ...ctx.tweaks, showSidebar: shown, showInspector: shown });
}

/** The Layout item a window's panels match, for the menu's ✓: none when
 *  only one of the two shows. */
export function layoutOf(panels: { sidebar: boolean; inspector: boolean }): string | null {
  if (panels.sidebar && panels.inspector) return "Tree + Pane + Inspector";
  if (!panels.sidebar && !panels.inspector) return "Single Pane";
  return null;
}

/** The Sort By items and the key each sets (the cases below), for the
 *  menus' ✓. */
export const SORT_KEY_OF: Readonly<Record<string, SortKey>> = {
  "Name": "name",
  "Size": "size",
  "Modified": "modified",
  "Type": "type",
  "Type / Extension": "type",
  "Tag / Color": "tag",
  "Git Column": "git",
};

export const viewHandler: Handler = (label, ctx) => {
  switch (label) {
    case "Zoom In":
      setZoom(ctx, z => stepZoom(z, 1));
      return true;
    case "Zoom Out":
      setZoom(ctx, z => stepZoom(z, -1));
      return true;
    case "Reset Zoom":
      setZoom(ctx, () => ZOOM_DEFAULT);
      return true;

    case "Name":
      ctx.activeHandle?.actions.setSortKey("name");
      return true;
    case "Size":
      ctx.activeHandle?.actions.setSortKey("size");
      return true;
    case "Modified":
      ctx.activeHandle?.actions.setSortKey("modified");
      return true;
    case "Type":
    case "Type / Extension":
      ctx.activeHandle?.actions.setSortKey("type");
      return true;
    case "Tag / Color":
      ctx.activeHandle?.actions.setSortKey("tag");
      return true;
    case "Git Column":
      ctx.activeHandle?.actions.setSortKey("git");
      return true;

    case "Descending": {
      const dir = ctx.activeHandle?.state.sortDir;
      ctx.activeHandle?.actions.setSortDir(dir === "desc" ? "asc" : "desc");
      return true;
    }

    case "Folders First": {
      if (ctx.tweaks && ctx.setTweaks) {
        ctx.setTweaks({ ...ctx.tweaks, foldersFirst: !ctx.tweaks.foldersFirst });
      }
      return true;
    }

    case "Follow Folder": {
      if (ctx.tweaks && ctx.setTweaks) {
        ctx.setTweaks({ ...ctx.tweaks, termFollow: !ctx.tweaks.termFollow });
      }
      return true;
    }

    case "Show File Extensions":
      if (ctx.tweaks && ctx.setTweaks) {
        ctx.setTweaks({ ...ctx.tweaks, showExtensions: !ctx.tweaks.showExtensions });
      }
      return true;
    case "Show Git Gutters":
      if (ctx.tweaks && ctx.setTweaks) {
        ctx.setTweaks({ ...ctx.tweaks, showGitGutters: !ctx.tweaks.showGitGutters });
      }
      return true;

    case "Compact List":
    case "Details (rows)":
    case "Grid":
    case "Icons":
    case "Tiles":
    case "Miller Columns (ranger)":
      setDisplayMode(label);
      return true;

    case "Tree + Pane + Inspector":
    case "Single Pane":
      setLayout(ctx, label);
      return true;

    case "Sidebar":
      ctx.toggleSidebar();
      return true;

    case "Status Bar":
      if (ctx.toggleStatusBar) ctx.toggleStatusBar();
      else document.documentElement.classList.toggle("no-status");
      return true;

    default:
      return false;
  }
};
