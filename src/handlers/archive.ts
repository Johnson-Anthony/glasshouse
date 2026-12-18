import type { Handler, HandlerCtx } from "./types";
import { selectedOrFirst } from "./helpers";
import {
  archiveCreate,
  archiveExtract,
  archiveDiscardStaging,
  archiveCanHandle,
  deleteEntry,
  listPlace,
  makeDir,
  moveEntry,
  readDir,
  type ArchiveFormat,
  type ArchiveSkip,
  type StagedExtract,
} from "../api";
import { dialogs } from "../dialogs/DialogHost";
import { showError } from "../errorDialog";
import { errText } from "../errors";
import { basename, joinPath, parentPath } from "../paths";
import { IS_WINDOWS } from "../platform";
import { failureDetails, leftDetails, runTransfer, type TransferItem, type TransferResult } from "../transfer";
import { namesIn, reportTransfer, transferDeps } from "../transferUi";
import { pushUndo } from "../state";
import { copyUndo, emptyFolderUndo, groupUndo, madeUndo, type PathPair } from "../undoActions";
import { isZipName } from "../archivePlace";
import { count } from "../locale";
import { shownName } from "../bidi";

// Extensions the backend archive_extract command can actually unpack —
// keep in sync with the dispatch in `extract_into` (src-tauri/src/commands/archive.rs).
export const EXTRACT_EXTS = [
  ".zip", ".7z", ".tar",
  ".tar.gz", ".tgz",
  ".tar.bz2", ".tbz2",
  ".tar.xz", ".txz",
  ".tar.zst", ".tzst",
];

export function canExtractArchive(name: string): boolean {
  const lower = name.toLowerCase();
  return EXTRACT_EXTS.some((ext) => lower.endsWith(ext));
}

export function stripArchiveExt(name: string): string {
  const lower = name.toLowerCase();
  const longs = [".tar.gz", ".tar.zst", ".tar.bz2", ".tar.xz"];
  for (const ext of longs) {
    if (lower.endsWith(ext)) return name.slice(0, -ext.length);
  }
  const shorts = [".zip", ".7z", ".tgz", ".tzst", ".tbz2", ".txz", ".tar"];
  for (const ext of shorts) {
    if (lower.endsWith(ext)) return name.slice(0, -ext.length);
  }
  return name;
}

async function doCreate(
  ctx: HandlerCtx,
  format: ArchiveFormat,
  ext: string,
): Promise<void> {
  const paths = selectedOrFirst(ctx);
  if (paths.length === 0) {
    dialogs.showToast({ message: "no selection", variant: "info" });
    return;
  }
  const firstName = basename(paths[0]);
  const dest = joinPath(ctx.cwd, firstName + ext);
  try {
    const report = await archiveCreate(paths, dest, format);
    const remake = async () => { await archiveCreate(paths, dest, format); };
    pushUndo(madeUndo(`compress to ${basename(dest)}`, [dest], remake, { verb: "created" }));
    ctx.refresh();
    showLeftOut(report.skipped, "left out of the archive");
  } catch (e) {
    console.log(`[archive] create failed:`, e);
    void showError({ title: "archive failed", err: e });
  }
}

/** The folder name Extract to Folder… asks for, or null when cancelled. */
async function askFolderName(archive: string): Promise<string | null> {
  const defName = stripArchiveExt(basename(archive));
  const name = await dialogs.showPrompt({
    title: "extract to folder",
    message: "folder name:",
    initialValue: defName,
    placeholder: defName,
    validate: (v) => (v.trim() ? null : "name required"),
  });
  return name || null;
}

async function doExtract(ctx: HandlerCtx, promptFolder: boolean): Promise<void> {
  // Inside an archive: the selection, or everything here, into the folder
  // that holds the archive (archivePlace.ts).
  const inside = ctx.activeHandle?.state.archive;
  if (inside) {
    const st = ctx.activeHandle!.state;
    const picked = st.selected.length > 0 ? st.selected.map(i => st.entries[i]) : st.entries;
    const items = picked.filter(e => !!e).map(e => ({ path: e.path, isDir: e.kind === "folder" }));
    if (items.length === 0) {
      dialogs.showToast({ message: "nothing to extract", variant: "info" });
      return;
    }
    const name = promptFolder ? await askFolderName(inside.file) : null;
    if (promptFolder && !name) return;
    await extractItems(inside.file, items, parentPath(inside.file), name, ctx.refresh);
    return;
  }
  const archive = ctx.firstPath;
  if (!archive) {
    dialogs.showToast({ message: "no archive selected", variant: "info" });
    return;
  }
  // A zip is read here, and its entries come out through the copy, with
  // its questions; one the index can't hold (too many entries, say) takes
  // the staging path below like the other formats.
  if (isZipName(basename(archive))) {
    let items: TransferItem[] | null = null;
    try {
      items = (await listPlace(archive, true)).entries.map(e => ({ path: e.path, isDir: e.kind === "folder" }));
    } catch (e) {
      console.log(`[archive] listing ${archive} failed, extracting it whole:`, e);
    }
    if (items) {
      const name = promptFolder ? await askFolderName(archive) : null;
      if (promptFolder && !name) return;
      await extractItems(archive, items, ctx.cwd, name, ctx.refresh);
      return;
    }
  }
  await extractStaged(archive, ctx.cwd, promptFolder, ctx.refresh);
}

/** Copy `items` (entries of the zip `archive`) into `parent`, or into a
 *  folder `folder` there, made for them when it isn't there yet. The copy's
 *  own questions (a taken name, an entry that can't be written) and the
 *  big-extraction question apply; one undo step takes it all back. */
export async function extractItems(
  archive: string,
  items: TransferItem[],
  parent: string,
  folder: string | null,
  refresh: () => void,
): Promise<void> {
  const label = `extract ${basename(archive)}`;
  let dest = parent;
  let made = false;
  if (folder) {
    dest = joinPath(parent, folder);
    // When the check fails, the folder is taken to be there already, so
    // undo never removes one that may hold older things.
    const there = await namesIn(parent).then(n => n.has(folder), () => true);
    if (!there) {
      try {
        await makeDir(dest);
      } catch (e) {
        void showError({ title: "extract failed", err: e });
        return;
      }
      made = true;
    }
  }
  const res = await runTransfer(items, dest, "copy", transferDeps);
  if (made && (!res || res.done.length === 0)) {
    // Cancelled, or nothing landed: the folder made for it is empty.
    await deleteEntry(dest, false).catch(e => console.log(`[archive] remove ${dest} failed:`, e));
  }
  refresh();
  if (!res) {
    dialogs.showToast({ message: "extract cancelled: nothing changed", variant: "info" });
    return;
  }
  if (res.done.length > 0) {
    const copies = copyUndo(label, res.done);
    pushUndo(made ? groupUndo(label, [emptyFolderUndo(label, dest), copies]) : copies);
  }
  if (leftDetails(res, "copy")) {
    // What the user chose to skip: the copy's own message, with the list.
    reportTransfer(res, "copy");
    return;
  }
  dialogs.showToast(extractSummary(res, [], IS_WINDOWS));
  const details = failureDetails(res, IS_WINDOWS);
  if (details) void dialogs.showAlert({ title: "extract failed", variant: "error", message: details });
}

/** Extract `archive` whole through the backend's staging folder: tar, 7z,
 *  and a zip glasshouse can't list. */
export async function extractStaged(archive: string, cwd: string, promptFolder: boolean, refresh: () => void): Promise<void> {
  let destDir = cwd;
  if (promptFolder) {
    const name = await askFolderName(archive);
    if (!name) return;
    destDir = joinPath(cwd, name);
  }
  // A folder the extraction makes goes again on undo, whole. When the check
  // fails, it's taken to be there already: undo then removes only what
  // landed in it, never a folder that may hold older things.
  const newFolder = destDir !== cwd &&
    !(await namesIn(cwd).then(n => n.has(basename(destDir)), () => true));
  // The backend extracts into a staging folder inside destDir and writes
  // nothing else; moving the entries in goes through the paste planner, so
  // a taken name gets the same skip / replace / keep both question.
  let staged: StagedExtract;
  try {
    staged = await archiveExtract(archive, destDir);
  } catch (e) {
    console.log(`[archive] extract failed:`, e);
    void showError({ title: "extract failed", err: e });
    return;
  }
  let done: PathPair[] = [];
  try {
    const entries = await readDir(staged.staging, true);
    const items = entries.map(e => ({ path: e.path, isDir: e.kind === "folder" }));
    const res = await runTransfer(items, destDir, "move", transferDeps);
    if (!res) {
      dialogs.showToast({ message: "extract cancelled: nothing changed", variant: "info" });
    } else {
      done = res.done;
      dialogs.showToast(extractSummary(res, staged.skipped, IS_WINDOWS));
      const details = failureDetails(res, IS_WINDOWS);
      if (details) void dialogs.showAlert({ title: "extract failed", variant: "error", message: details });
    }
    showLeftOut(staged.skipped, "left out of the extraction");
  } catch (e) {
    console.log(`[archive] extract failed:`, e);
    void showError({ title: "extract failed", err: e });
  } finally {
    // Skipped and failed entries go with it.
    try {
      await archiveDiscardStaging(staged.staging);
    } catch (e) {
      console.log(`[archive] discard ${staged.staging} failed:`, e);
    }
    if (done.length > 0) {
      // After the discard, so a new folder's fingerprint doesn't include
      // the staging folder.
      pushExtractUndo(archive, destDir, newFolder, done);
    } else if (newFolder) {
      // Cancelled, or nothing landed: the folder made for it is empty.
      try {
        await deleteEntry(destDir, false);
      } catch (e) {
        console.log(`[archive] remove ${destDir} failed:`, e);
      }
    }
    refresh();
  }
}

/** Undo for an extraction: delete what landed (or the folder made for it),
 *  if unchanged since. Redo extracts the archive again and moves the same
 *  entries in under the same names. */
function pushExtractUndo(archive: string, destDir: string, newFolder: boolean, done: PathPair[]): void {
  // The staging folder's name changes each time; its entries' names don't.
  const names = done.map(({ src, dst }) => ({ name: basename(src), dst }));
  const remake = async () => {
    const again = await archiveExtract(archive, destDir);
    try {
      for (const { name, dst } of names) await moveEntry(joinPath(again.staging, name), dst);
    } finally {
      await archiveDiscardStaging(again.staging);
    }
  };
  const made = newFolder ? [destDir] : done.map(d => d.dst);
  pushUndo(madeUndo(`extract ${basename(archive)}`, made, remake, { verb: "extracted" }));
}

/** Toast for a finished extraction: what landed, what was replaced or
 *  skipped at the conflict question, what failed to move, and the archive
 *  entries the backend left out. */
export function extractSummary(
  res: TransferResult,
  leftOut: ArchiveSkip[],
  windows: boolean,
): { message: string; variant: "success" | "info" | "warning" } {
  const parts = [`extracted ${count(res.done.length, "item")}`];
  if (res.replaced.length) {
    parts.push(`replaced ${res.replaced.length} (old in the ${windows ? "Recycle Bin" : "Trash"})`);
  }
  const conflicts = res.skipped.filter(s => s.reason === "conflict").length;
  if (conflicts) parts.push(`skipped ${conflicts} that already exist`);
  if (res.failed.length) parts.push(`${res.failed.length} failed`);
  if (leftOut.length) parts.push(`left out ${leftOut.length} archive entr${leftOut.length === 1 ? "y" : "ies"}`);
  const variant = res.failed.length || leftOut.length
    ? "warning"
    : res.done.length ? "success" : "info";
  return { message: parts.join(", "), variant };
}

/** Alert text listing entries an archive operation left out. */
export function leftOutDetails(skipped: ArchiveSkip[]): string {
  const lines = skipped.slice(0, 5).map(s => `${shownName(s.path)}: ${s.reason}`);
  if (skipped.length > 5) lines.push(`…and ${skipped.length - 5} more`);
  return lines.join("\n");
}

/** Tell the user what was left out, if anything. */
export function showLeftOut(skipped: ArchiveSkip[], title: string): void {
  if (skipped.length === 0) return;
  void dialogs.showAlert({ title, variant: "warning", message: leftOutDetails(skipped) });
}

export const archiveHandler: Handler = async (label, ctx) => {
  switch (label) {
    case "Extract Here": {
      await doExtract(ctx, false);
      return true;
    }
    case "Extract to Folder…": {
      await doExtract(ctx, true);
      return true;
    }
    case "Zip (.zip)":
    case "ZIP (bundled)": {
      await doCreate(ctx, "zip", ".zip");
      return true;
    }
    case "Tar + gzip (.tar.gz)":
    case "TAR.GZ": {
      await doCreate(ctx, "tar.gz", ".tar.gz");
      return true;
    }
    case "Tar + zstd (.tar.zst)": {
      await doCreate(ctx, "tar.zst", ".tar.zst");
      return true;
    }
    case "7-zip (.7z)":
    case "7-Zip": {
      const ok = await archiveCanHandle("7z");
      if (!ok) {
        // As the backend says it (SEVEN_ZIP_MISSING in commands/archive.rs).
        void dialogs.showAlert({
          title: "7-Zip not found",
          message: IS_WINDOWS
            ? "This needs 7-Zip, which wasn't found. Install it from 7-zip.org, then try again."
            : "This needs 7-Zip, which isn't installed. Install your system's 7zip (or p7zip) package, then try again.",
          variant: "error",
        });
        return true;
      }
      await doCreate(ctx, "7z", ".7z");
      return true;
    }
    case "ZIP (each individually)": {
      const paths = selectedOrFirst(ctx);
      if (paths.length === 0) {
        dialogs.showToast({ message: "no selection", variant: "info" });
        return true;
      }
      const made: string[] = [];
      const leftOut: ArchiveSkip[] = [];
      let firstError: unknown;
      for (const p of paths) {
        try {
          leftOut.push(...(await archiveCreate([p], p + ".zip", "zip")).skipped);
          made.push(p);
        } catch (e) {
          console.log(`[archive] compress failed for ${p}:`, e);
          firstError ??= e;
        }
      }
      if (made.length > 0) {
        const remake = async () => {
          for (const p of made) await archiveCreate([p], p + ".zip", "zip");
        };
        pushUndo(madeUndo(`compress ${count(made.length, "item")} each to .zip`, made.map(p => p + ".zip"), remake, { verb: "created" }));
      }
      ctx.refresh();
      dialogs.showToast(made.length === paths.length
        ? { message: `compressed ${count(made.length, "item")}, each to its own .zip`, variant: "success" }
        : {
          message: `compressed ${made.length} of ${count(paths.length, "item")}: ${errText(firstError)}`,
          variant: made.length > 0 ? "warning" : "error",
        });
      showLeftOut(leftOut, "left out of the archives");
      return true;
    }
    default:
      return false;
  }
};
