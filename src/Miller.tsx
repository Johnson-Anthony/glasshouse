// Miller columns (ranger-style): parent | current | preview. The middle
// column is the file pane itself (App passes it as `children`, with
// `millerKeys`), so it has the pane's selection, menus, drag, sort and
// filter. Miller adds the outer columns: they list with the pane's sort and
// hidden-files setting, their rows navigate, and each column and folder row
// takes drops and has the per-path menu of the folder or file it shows.
// See docs/decisions/2026-11-13-miller-parity-design.md.
//
// To a screen reader the parent column is a list named for the parent folder,
// with the current folder's row marked current. The right column is a list
// named "Contents of <folder>" for a focused folder, or a group named
// "Details of <file>" for a focused file. The outer columns aren't in the
// Tab order: the keys move in the middle column. An outer row takes the
// focus from a click or a screen reader's cursor; there Enter (or Space)
// opens it as a click does, Shift+F10 or the Menu key opens its menu, and
// Escape goes back to the file list. At the root there's no parent column
// to read, so it's hidden from assistive technology.
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { isContextMenuKey, type MenuAnchor } from "./menuNav";
import { goHome } from "./regions";
import { FileName } from "./FileName";
import { listenHere } from "./events";
import { unwatchDir, watchDir, type FileEntry } from "./api";
import { listAnyDir, realFolderOf } from "./archivePlace";
import { normalizePath, parentPath, splitBreadcrumb } from "./paths";
import { RefreshGate } from "./refreshGate";
import { CloudMark, LinkMark } from "./components";
import { formatDateLong, formatSize, inNameOrder } from "./locale";
import { entryName, viewRows } from "./viewRows";
import type { FileKind, FileRow, GitStatus } from "./data";
import type { SortDir, SortKey } from "./state";

export interface MillerViewProps {
  cwd: string;
  /** The pane's focused entry, which the preview column shows. */
  focused: FileEntry | undefined;
  showHidden: boolean;
  sortKey: SortKey;
  sortDir: SortDir;
  foldersFirst: boolean;
  tagStore?: Record<string, string[]>;
  onNavigate: (path: string) => void;
  /** A right-click in an outer column: on a row, its path; elsewhere, the
   *  folder the column lists. Also a row's menu from the keyboard. */
  onPathContext?: (e: MenuAnchor, path: string, isFolder: boolean) => void;
  /** The middle column: the file pane. */
  children: ReactNode;
}

/** A listing entry as `viewRows` sorts it. */
function sortRow(e: FileEntry): FileRow & { entry: FileEntry } {
  return {
    ...entryName(e), kind: e.kind as FileKind, size: "", date: "", tag: null,
    git: e.git as GitStatus | null, hidden: e.hidden, link: e.is_symlink, ...(e.cloud ? { cloud: true } : {}), entry: e,
  };
}

/** An outer column's order: the pane's sort, without its filters, which are
 *  about the current folder. */
export function columnOrder(
  entries: FileEntry[],
  opts: { sortKey: SortKey; sortDir: SortDir; foldersFirst: boolean; tagStore?: Record<string, string[]> },
): FileEntry[] {
  return viewRows(entries.map(sortRow), opts).map(r => r.file.entry);
}

function rowIcon(e: FileEntry): string {
  return e.kind === "folder" ? "▸" : "·";
}

/** A folder's name as the breadcrumb shows it; the root is its path. */
function folderLabel(path: string): string {
  return splitBreadcrumb(path).pop()?.label ?? path;
}

/** What a git status letter means, in a focused file's details. */
const GIT_WORDS: Record<string, string> = { M: "modified", A: "added", D: "deleted", U: "conflicted", "?": "untracked" };

/** A folder's entries, tagged with the folder, so a column never shows one
 *  folder's rows under another's path while the new listing is on its way. */
type Column = { path: string; entries: FileEntry[] };

/** `path`'s entries; null while they haven't arrived, or with no path. The
 *  folder is watched while it's shown, and re-listed when the watcher reports
 *  it (through a RefreshGate, as the tab and the sidebar tree do), so a drop
 *  into a column, or a rename from its menu, shows there. */
function useColumn(path: string | null, showHidden: boolean): FileEntry[] | null {
  const [col, setCol] = useState<Column | null>(null);
  useEffect(() => {
    if (path === null) return;
    let live = true;
    let unlisten: (() => void) | null = null;
    const gate = new RefreshGate<void>(async () => {
      // A folder inside a zip is listed there (archivePlace.ts).
      const entries = inNameOrder(await listAnyDir(path, showHidden));
      if (live) setCol({ path, entries });
    });
    gate.start();
    // Inside an archive, the folder that holds it reports its changes.
    const watched = realFolderOf(path);
    void watchDir(watched);
    const target = normalizePath(watched);
    void listenHere<string>("fs-changed", evt => {
      if (normalizePath(typeof evt.payload === "string" ? evt.payload : "") === target) gate.refresh();
    }).then(fn => {
      if (live) unlisten = fn;
      else fn();
    }).catch(() => { /* no Tauri: nothing reports */ });
    return () => {
      live = false;
      gate.cancel();
      unlisten?.();
      void unwatchDir(watched);
    };
  }, [path, showHidden]);
  return path !== null && col?.path === path ? col.entries : null;
}

export function MillerView({
  cwd,
  focused,
  showHidden,
  sortKey,
  sortDir,
  foldersFirst,
  tagStore,
  onNavigate,
  onPathContext,
  children,
}: MillerViewProps) {
  const parent = parentPath(cwd);
  const atRoot = normalizePath(parent) === normalizePath(cwd);
  const folder = focused?.kind === "folder" ? focused : undefined;

  const parentEntries = useColumn(atRoot ? null : parent, showHidden);
  const childEntries = useColumn(folder?.path ?? null, showHidden);

  const parentView = useMemo(
    () => (parentEntries ? columnOrder(parentEntries, { sortKey, sortDir, foldersFirst, tagStore }) : []),
    [parentEntries, sortKey, sortDir, foldersFirst, tagStore],
  );
  const childView = useMemo(
    () => (childEntries ? columnOrder(childEntries, { sortKey, sortDir, foldersFirst, tagStore }) : null),
    [childEntries, sortKey, sortDir, foldersFirst, tagStore],
  );

  const menu = (e: React.MouseEvent, path: string, isFolder: boolean) => {
    e.preventDefault();
    e.stopPropagation();
    onPathContext?.(e, path, isFolder);
  };

  // A focused outer row's keys: Enter and Space open it, the menu keys open
  // its menu under it, Escape goes back to the file list.
  const rowKey = (ev: React.KeyboardEvent<HTMLElement>, e: FileEntry, onClick: () => void) => {
    if (isContextMenuKey(ev)) {
      const box = ev.currentTarget.getBoundingClientRect();
      onPathContext?.({ clientX: box.left + 24, clientY: box.bottom, keyboard: true }, e.path, e.kind === "folder");
    } else if ((ev.key === "Enter" || ev.key === " ") && !ev.ctrlKey && !ev.altKey && !ev.metaKey && !ev.shiftKey) {
      onClick();
    } else if (ev.key === "Escape") {
      goHome();
    } else {
      return;
    }
    ev.preventDefault();
    ev.stopPropagation();
  };

  const cwdNorm = normalizePath(cwd);
  const row = (e: FileEntry, onClick: () => void, current = false) => (
    <div key={e.path}
         role="listitem"
         tabIndex={-1}
         aria-current={current || undefined}
         className={"mrow" + (current ? " hilite" : "") + (e.hidden ? " dim" : "")}
         data-drop-path={e.kind === "folder" ? e.path : undefined}
         onClick={onClick}
         onKeyDown={ev => rowKey(ev, e, onClick)}
         onContextMenu={ev => menu(ev, e.path, e.kind === "folder")}>
      <span className="mic" aria-hidden="true">{rowIcon(e)}</span>
      <span className="mname"><FileName name={e.name} /></span>
      {e.kind === "folder" && <span className="sr-only">, folder</span>}
      {e.is_symlink && <LinkMark />}
      {e.cloud && <CloudMark />}
    </div>
  );

  return (
    <section className="miller">
      <div className="mcol"
           role={atRoot ? undefined : "list"}
           aria-label={atRoot ? undefined : `Parent folder, ${folderLabel(parent)}`}
           aria-busy={!atRoot && parentEntries === null ? true : undefined}
           aria-hidden={atRoot || undefined}
           data-drop-path={atRoot ? undefined : parent}
           onContextMenu={e => { if (!atRoot) menu(e, parent, true); }}>
        {atRoot
          ? <div className="mrow dim">{cwd}</div>
          : parentView.map(e => row(
              e,
              () => { if (e.kind === "folder") onNavigate(e.path); },
              normalizePath(e.path) === cwdNorm,
            ))}
      </div>
      {children}
      <div className="mcol"
           role={folder ? (childView && childView.length > 0 ? "list" : "group") : focused ? "group" : undefined}
           aria-label={folder ? `Contents of ${folder.name}` : focused ? `Details of ${focused.name}` : undefined}
           aria-busy={folder && !childView ? true : undefined}
           data-drop-path={folder?.path}
           onContextMenu={e => { if (folder) menu(e, folder.path, true); }}>
        {folder && childView && (
          childView.length > 0
            ? childView.map(e => row(e, () => onNavigate(folder.path)))
            : <div className="mrow dim">empty</div>
        )}
        {focused && focused.kind !== "folder" && (
          <div className="mpreview">
            <div className="mp-name">{focused.name}</div>
            <div className="mp-line">kind <span>{focused.kind}</span></div>
            <div className="mp-line">size <span>{formatSize(focused.size)}</span></div>
            <div className="mp-line">modified <span>{formatDateLong(focused.modified_ms)}</span></div>
            {focused.git && <div className="mp-line">git <span>{GIT_WORDS[focused.git] ?? focused.git}</span></div>}
          </div>
        )}
      </div>
    </section>
  );
}
