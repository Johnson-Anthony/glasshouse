// An archive as a place: a `.zip` opens inside glasshouse as a read-only
// folder. A path inside one is the archive file's path with the entry's
// path joined on (`/home/u/photos.zip/2026-08/a.jpg`); the backend tells
// it from a real folder (commands/archive_view.rs), and a tab learns it
// from its listing (`TabState.archive`). This module holds what the page
// decides: which commands an archive refuses and in what words, where the
// commands that need a real folder go, and what opening an entry does.
// See docs/decisions/2026-12-04-archive-open-*.md.
import { archiveLocate, archiveMeasure, listDir, listPlace, mayBeArchivePath, pathSpace, placeKind, type ArchiveInfo, type FileEntry } from "./api";
import { shownName } from "./bidi";
import type { MenuItemDef } from "./data";
import { formatSize } from "./locale";
import { basename, normalizePath, parentPath } from "./paths";

/** Preferences → files → "open archives": in glasshouse, or with the
 *  desktop's default app. */
export type OpenArchives = "here" | "default";

export function validOpenArchives(v: unknown): OpenArchives {
  return v === "default" ? "default" : "here";
}

// The setting as this window has it; App sets it on every render, as it
// does the date style.
let openArchives: OpenArchives = "here";

export function setOpenArchives(v: OpenArchives): void {
  openArchives = v;
}

/** Whether Enter and a double-click open archives in glasshouse. */
export function opensArchivesHere(): boolean {
  return openArchives === "here";
}

/** Whether a file of this name opens as a place. Only `.zip`: a `.docx`,
 *  `.jar` or `.epub` is a zip inside, but belongs to its own app. The
 *  backend's copy is `is_zip_name`. */
export function isZipName(name: string): boolean {
  return name.length > 4 && name.toLowerCase().endsWith(".zip");
}

/** The archives tar and 7-Zip unpack, which aren't places: opening one
 *  offers Extract instead. */
export function isOtherArchiveName(name: string): boolean {
  return /\.(?:7z|tar|tgz|tbz2|txz|tzst|tar\.(?:gz|bz2|xz|zst))$/i.test(name);
}

// The archive files this window's listings have shown to be archives, by
// normalized path. A row inside an archive is always under one of them,
// because its listing came first.
const known = new Set<string>();

export function noteArchive(file: string): void {
  known.add(normalizePath(file));
}

/** For tests. */
export function forgetArchives(): void {
  known.clear();
}

/** The archive file `path` is or is inside, going by the listings so far. */
export function knownArchiveOf(path: string): string | null {
  for (let p = path; p; ) {
    if (known.has(normalizePath(p))) return p;
    const up = parentPath(p);
    if (!up || up === p) return null;
    p = up;
  }
  return null;
}

/** `knownArchiveOf`, asking the backend (a stat or two) about a path no
 *  listing has covered: a pin, a recent folder, a typed path. */
export async function archiveOf(path: string): Promise<string | null> {
  const hit = knownArchiveOf(path);
  if (hit) return hit;
  const at = await archiveLocate(path);
  if (!at) return null;
  noteArchive(at.file);
  return at.file;
}

/** Whether `path` is below an archive's root: an entry, not the archive
 *  file itself. */
export async function isInsideArchive(path: string): Promise<boolean> {
  const file = await archiveOf(path);
  return file !== null && normalizePath(file) !== normalizePath(path);
}

/** The real folder for a tab: its own, or for a tab inside an archive the
 *  folder that holds the archive file. The terminal, Open in Terminal, the
 *  watcher and anything else that needs a folder on disk go there. */
export function realFolder(tab: { path: string; archive?: ArchiveInfo | null }): string {
  return tab.archive ? parentPath(tab.archive.file) : path0(tab.path);
}

const path0 = (path: string): string => {
  const file = knownArchiveOf(path);
  return file ? parentPath(file) : path;
};

/** `realFolder` for a bare path, by the listings so far. */
export const realFolderOf = path0;

// False in the file chooser (src/chooser/), where an archive is a file the
// app asked for, never a place: what's picked must be a real path.
let places = true;

/** The file chooser's start: no archive is a place in this page. */
export function noArchivePlaces(): void {
  places = false;
}

/** Whether a zip opens as a place in this page. */
export function archivesArePlaces(): boolean {
  return places;
}

/** `listDir` for any place: a folder inside a zip, or a zip's root, is
 *  listed there. Like listDir, it never rejects (no entries on failure). */
export function listAnyDir(path: string, showHidden: boolean): Promise<FileEntry[]> {
  if (!places || !mayBeArchivePath(path)) return listDir(path, showHidden);
  return listPlace(path, showHidden).then(l => l.entries, () => []);
}

/** What a path is, for the session, pins, recents and typed paths: as
 *  `pathKind`, with a zip (and a folder inside one) a "folder". `explicit`:
 *  the person asked for this path now; without it a cloud archive is left
 *  unread and counts as a file. */
export function placeKindOf(path: string, explicit: boolean): Promise<"folder" | "file" | "unknown" | null> {
  return placeKind(path, explicit);
}

// ---------- the pane's banner ----------

/** What the banner over a pane inside an archive says: that it's
 *  read-only, and what its listing left out. */
export function bannerLines(info: ArchiveInfo): { title: string; notes: string[] } {
  const notes: string[] = [];
  const entries = (n: number) => `${n.toLocaleString()} ${n === 1 ? "entry" : "entries"}`;
  if (info.leftOut > 0) notes.push(`${entries(info.leftOut)} left out: ${info.leftOut === 1 ? "its name leads" : "their names lead"} outside the archive.`);
  if (info.duplicates) notes.push("Some names are used by more than one entry: one of each is shown.");
  if (info.encrypted > 0) notes.push(`${entries(info.encrypted)} protected with a password, which glasshouse can't open.`);
  return {
    title: `Read-only: inside “${shownName(basename(info.file))}”. Copy, drag or extract files to use them.`,
    notes,
  };
}

// ---------- which commands an archive refuses ----------

/** Why a command is refused inside an archive. */
export type Refusal = "readonly" | "extract" | "git" | "tags" | "search";

const REFUSED: Record<Refusal, readonly string[]> = {
  // They would write into the archive.
  readonly: [
    "Folder", "Text File", "Markdown Note", "Script (.sh)", "Python Module", "From Template…",
    "Cut", "Paste", "Paste Special…", "Paste as Link (symlink)", "Paste as Symlink", "Paste as Hard Link",
    "Paste as Shortcut", "Paste as Copy (verify SHA256)", "Paste Text into Filename",
    "Move to Other Pane", "Rename", "Bulk Rename…", "Move to Trash", "Delete Permanently", "Shred…",
    "Duplicate", "Move to…", "Create Symlink…",
    "Batch Permissions…", "Change Owner (chown)…", "Find & Replace in Files",
    "Zip (.zip)", "ZIP (bundled)", "ZIP (each individually)", "Tar + gzip (.tar.gz)", "TAR.GZ",
    "Tar + zstd (.tar.zst)", "7-zip (.7z)", "7-Zip",
    "Screenshot → Auto-sort", "Compress to ZIP…",
  ],
  // They hand the file itself to another program.
  extract: [
    "Verify Signature…", "Run Script on Selection…", "Choose App…", "VS Code", "Open in VS Code", "Custom Command…",
    // A shell can't `cd` into an archive.
    "Copy as Command",
  ],
  git: [
    "Status", "Stage Selected", "Unstage Selected", "Commit…", "Commit Amend", "Pull", "Push", "Fetch All",
    "New Branch…", "Checkout…", "Merge…", "Rebase onto…", "Log (graph)", "Blame Selected", "Stash",
    "Discard Changes", "Clean Untracked…", "Git: Checkout Branch →",
    "Git: Stage", "Git: Unstage", "Git: Discard changes", "Git: Blame",
    "Select Modified (Git)", "Select Untracked",
  ],
  tags: ["Add Tag…", "Remove Tag…", "Clear All Tags", "Select by Tag…"],
  search: ["Find in Files"],
};

/** Every command an archive refuses, with why. Keyed by what a menu item
 *  dispatches (its `action`, else its label). */
export const ARCHIVE_REFUSED: ReadonlyMap<string, Refusal> = new Map(
  (Object.entries(REFUSED) as [Refusal, readonly string[]][]).flatMap(([why, labels]) => labels.map(l => [l, why] as const)),
);

/** The commands that work inside an archive: they read, copy out, or have
 *  nothing to do with the folder. `archivePlace.test.ts` holds every menu,
 *  context-menu and palette command to be here or in `ARCHIVE_REFUSED`, so
 *  a new command can't reach an archive unconsidered. */
export const ARCHIVE_OK: ReadonlySet<string> = new Set<string>([
  // Reading, and copying out (a copy from an archive extracts: copy_entry).
  "Open", "Default App", "Text Editor (.txt)", "Copy", "Copy Path", "Copy to Other Pane",
  "Extract Here", "Extract to Folder…", "Properties", "Checksum SHA256", "Checksum (SHA256)",
  "Hash SHA256 of Selection", "Compare Files (diff)", "Diff with Clipboard", "Find File by Name…",
  "Reveal in Explorer",
  // These go to the folder that holds the archive (realFolderOf).
  "Open in Terminal", "Terminal in New Window", "Terminal", "New Terminal Tab", "Toggle Drawer", "Follow Folder", "Zoom Pane",
  // Windows paths of the same text.
  "Copy Path (WSL)", "Copy as WSL Path", "Copy as UNC",
  // Selection.
  "Select All", "Invert Selection", "Deselect", "Select by Pattern…", "Select by Regex…", "Select by Extension…",
  "Extend to Line End (Visual)", "Add Next Match",
  // Places: an archive and the folders inside it are places like any other.
  "Back", "Forward", "Up", "Open Parent", "Previous Location", "Next Location", "Home", "Root  /", "Desktop",
  "Documents", "Downloads", "Pictures", "Go to Path…", "Go to WSL Distro…", "Trash", "Open Recent →",
  "Jump to Bookmark →", "Clear History", "Bookmark This Folder", "Bookmark Folder", "Add Bookmark", "Pin", "Unpin",
  "Move pin up", "Move pin down", "Manage Bookmarks…", "Open in New Tab", "Open in New Window",
  "Connect to Server…", "Manage Remotes…", "Connect", "Edit…", "Remove", "Mount", "Unmount", "Eject",
  // Tabs, windows and panes.
  "New Tab", "New Window", "New Private Tab", "Open…", "Close Tab", "Close Other Tabs", "Duplicate Tab",
  "Move Tab to Other Pane", "Move Tab to New Window", "Next Tab", "Prev Tab", "Quit",
  "Tree + Pane + Inspector", "Single Pane", "Split Side by Side", "Split Top and Bottom", "Focus Other Pane",
  "Swap Panes", "Close Split",
  // The view.
  "Details (rows)", "Compact List", "Icons", "Tiles", "Grid", "Miller Columns (ranger)",
  "Name", "Size", "Modified", "Type", "Type / Extension", "Git Column", "Tag / Color", "Descending", "Folders First",
  "Show Hidden Files", "Toggle Hidden Files", "Show File Extensions", "Show Git Gutters", "Sidebar", "Inspector",
  "Status Bar", "Zoom In", "Zoom Out", "Reset Zoom", "Full Screen", "Refresh", "Next Theme",
  // The app: undo and redo act on their own paths, which a write never has here.
  "Undo", "Redo", "Preferences…", "Command Palette", "Keybindings Cheatsheet", "Documentation", "Release Notes",
  "Report Bug…", "Open Log Folder", "Check for Updates", "About", "Third-party Notices",
  "Export Layout (.glasshouserc)", "Import Layout (.glasshouserc)",
]);

/** A context menu for a place inside an archive: without what it refuses
 *  (a menu item can't be greyed out here), and without separators and
 *  submenus that leaves empty. */
export function withoutRefused(items: readonly MenuItemDef[]): MenuItemDef[] {
  const kept = items.flatMap<MenuItemDef>(it => {
    if (it.kind === "item") return ARCHIVE_REFUSED.has(it.action ?? it.label) ? [] : [it];
    if (it.kind === "sub") {
      const children = withoutRefused(it.children);
      return children.some(c => c.kind === "item" || c.kind === "sub" || c.kind === "dynamic") ? [{ ...it, children }] : [];
    }
    return [it];
  });
  return kept.filter((it, i) => it.kind !== "sep" || (i > 0 && i < kept.length - 1 && kept[i - 1].kind !== "sep"));
}

/** Whether `path` is below an archive's root, by the listings so far: an
 *  entry, not the archive file itself. */
export function isKnownInside(path: string): boolean {
  const file = knownArchiveOf(path);
  return file !== null && normalizePath(file) !== normalizePath(path);
}

/** Why nothing can be dropped, pasted or moved into `archive`. */
export function intoArchiveText(archive: string): string {
  return `“${shownName(basename(archive))}” is an archive, which is read-only: nothing can be copied or moved into it.`;
}

/** Why a link to `targets` can't be made, or null when it can: a link to an
 *  entry inside an archive would point at a path no program can open (the
 *  OS sees a file with more path after it), and a hard link fails with the
 *  system's error. For Paste as Symlink / Hard Link / Shortcut and Create
 *  Symlink…. Asks the backend about paths no listing has covered. */
export async function linkIntoArchiveText(targets: readonly string[]): Promise<string | null> {
  for (const t of targets) {
    const file = await archiveOf(t);
    if (file && normalizePath(file) !== normalizePath(t)) {
      return `“${shownName(basename(t))}” is inside “${shownName(basename(file))}”, an archive, which is read-only: a link can't point into it. Extract the files first, then link to them.`;
    }
  }
  return null;
}

/** The sentence for a refused command. `archive` is the archive file. */
export function refusalText(label: string, why: Refusal, archive: string): string {
  const name = shownName(basename(archive));
  const what = label.replace(/…$/, "").replace(/\s*→$/, "");
  switch (why) {
    case "readonly": return `“${what}” isn't available here: “${name}” is an archive, which is read-only. Copy or extract the files to change them.`;
    case "extract": return `“${what}” needs the file itself: extract it from “${name}” first.`;
    case "git": return `“${what}” isn't available inside “${name}”: an archive isn't part of a git repository.`;
    case "tags": return `Tags aren't kept for what's inside “${name}”: tag the archive, or extract the files.`;
    case "search": return `Find in Files doesn't look inside archives. Extract “${name}” to search its contents, or use Find File by Name for names.`;
  }
}

// ---------- a very large extraction ----------

/** Extracting more than this is asked about first. */
export const BIG_EXTRACT_BYTES = 1_000_000_000;

/** What to ask before extracting `bytes` to a folder with `free` bytes
 *  left (null when that isn't known), or null to go ahead without asking. */
export function bigExtractQuestion(m: { files: number; bytes: number }, free: number | null): string | null {
  const over = free !== null && m.bytes > free;
  if (!over && m.bytes <= BIG_EXTRACT_BYTES) return null;
  const size = `${formatSize(m.bytes)} in ${m.files.toLocaleString()} ${m.files === 1 ? "file" : "files"}`;
  return over
    ? `This will write ${size}, but only ${formatSize(free)} is free where it's going. Extract anyway?`
    : `This will write ${size}${free !== null ? ` (${formatSize(free)} is free where it's going)` : ""}. Extract?`;
}

// ---------- dragging out of an archive ----------

/** Dragging entries out to another app hands it copies from the cache,
 *  made before the OS drag can start, while the button is held. Up to this
 *  much the wait is short; more is refused with a pointer to Copy and
 *  Extract, which run in the tray with progress. */
export const DRAG_OUT_MAX_BYTES = 64_000_000;

/** What dragging `paths` (entries inside an archive) out of the window
 *  comes to: the cache copies to hand the OS, or why not. `copyOut` makes
 *  one entry's copy (archiveReadEntry); `measure` reads the index only. The
 *  button let go while the copies were being made (a pointerup or mouseup
 *  on the window) means no drag: one started then would wait for a press. */
export async function dragOutOfArchive(
  paths: readonly string[],
  copyOut: (path: string) => Promise<string>,
  measure: (paths: string[]) => Promise<{ bytes: number }> = archiveMeasure,
): Promise<{ copies: string[] } | { refused: string }> {
  const { bytes } = await measure([...paths]);
  const what = paths.length === 1 ? `“${shownName(basename(paths[0]))}”` : `these ${paths.length} items`;
  if (bytes > DRAG_OUT_MAX_BYTES) {
    return { refused: `${what} (${formatSize(bytes)}) is too large to drag out of an archive: copy and paste it, or use Extract.` };
  }
  let released = false;
  const onUp = () => { released = true; };
  window.addEventListener("pointerup", onUp, true);
  window.addEventListener("mouseup", onUp, true);
  try {
    const copies = await Promise.all(paths.map(p => copyOut(p)));
    if (released) {
      return { refused: `${what} ${paths.length === 1 ? "wasn't" : "weren't"} ready before the button was let go: drag ${paths.length === 1 ? "it" : "them"} again.` };
    }
    return { copies };
  } finally {
    window.removeEventListener("pointerup", onUp, true);
    window.removeEventListener("mouseup", onUp, true);
  }
}

/** The question for copying `paths` out of archives into `dstDir`, or null
 *  when none is inside one or it's small enough. */
export async function extractQuestion(paths: readonly string[], dstDir: string): Promise<string | null> {
  const inside = paths.filter(p => knownArchiveOf(p) !== null);
  if (inside.length === 0) return null;
  const m = await archiveMeasure(inside);
  const space = await pathSpace(dstDir).catch(() => null);
  return bigExtractQuestion(m, space ? space.free : null);
}
