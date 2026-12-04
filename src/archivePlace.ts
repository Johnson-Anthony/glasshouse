// An archive as a place: a `.zip` opens inside glasshouse as a read-only
// folder. A path inside one is the archive file's path with the entry's
// path joined on (`/home/u/photos.zip/2026-08/a.jpg`); the backend tells
// it from a real folder (commands/archive_view.rs), and a tab learns it
// from its listing (`TabState.archive`). This module holds what the page
// decides: which commands an archive refuses and in what words, where the
// commands that need a real folder go, and what opening an entry does.
// See docs/decisions/2026-12-04-archive-open-*.md.
import { archiveLocate, archiveMeasure, pathSpace, placeKind, type ArchiveInfo } from "./api";
import { shownName } from "./bidi";
import { formatSize } from "./locale";
import { basename, normalizePath, parentPath } from "./paths";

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
  return at ? at.file : null;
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

/** What a path is, for the session, pins, recents and typed paths: as
 *  `pathKind`, with a zip (and a folder inside one) a "folder". `explicit`:
 *  the person asked for this path now; without it a cloud archive is left
 *  unread and counts as a file. */
export function placeKindOf(path: string, explicit: boolean): Promise<"folder" | "file" | "unknown" | null> {
  return placeKind(path, explicit);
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
    "Screenshot → Auto-sort",
  ],
  // They hand the file itself to another program.
  extract: ["Verify Signature…", "Run Script on Selection…", "Choose App…", "VS Code", "Custom Command…"],
  git: [
    "Status", "Stage Selected", "Unstage Selected", "Commit…", "Commit Amend", "Pull", "Push", "Fetch All",
    "New Branch…", "Checkout…", "Merge…", "Rebase onto…", "Log (graph)", "Blame Selected", "Stash",
    "Discard Changes", "Clean Untracked…", "Git: Checkout Branch →",
    "Git: Stage", "Git: Unstage", "Git: Discard changes", "Git: Blame",
  ],
  tags: ["Add Tag…", "Remove Tag…", "Clear All Tags"],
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
  // (filled in below)
]);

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

/** The question for copying `paths` out of archives into `dstDir`, or null
 *  when none is inside one or it's small enough. */
export async function extractQuestion(paths: readonly string[], dstDir: string): Promise<string | null> {
  const inside = paths.filter(p => knownArchiveOf(p) !== null);
  if (inside.length === 0) return null;
  const m = await archiveMeasure(inside);
  const space = await pathSpace(dstDir).catch(() => null);
  return bigExtractQuestion(m, space ? space.free : null);
}
