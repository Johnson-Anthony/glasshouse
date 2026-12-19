// The app's side of transfer.ts and names.ts: the real fs calls, the conflict
// question, the toasts and undo entries every copy/move-into-a-folder shares,
// and the name checks before creating or renaming.
import { copyEntry, isAlreadyExists, moveEntry, pathFsType, readDir, realPath } from "./api";
import { archiveOf, extractQuestion, intoArchiveText, isInsideArchive } from "./archivePlace";
import type { AskHandler } from "./opStore";
import { dialogs } from "./dialogs/DialogHost";
import { NameSet, nameProblem, takenProblem } from "./names";
import { runOp } from "./ops";
import { count } from "./locale";
import { basename } from "./paths";
import { shownName } from "./bidi";
import { IS_WINDOWS } from "./platform";
import { pushUndo } from "./state";
import { movingTags, trashPath } from "./tags";
import { hasWindowsNames } from "./winNames";
import { askAboutItem, askAboutItemOver } from "./itemQuestion";
import {
  conflictMessage,
  failureDetails,
  leftDetails,
  summarize,
  type TransferDeps,
  type TransferItem,
  type TransferOp,
  type TransferResult,
} from "./transfer";
import { copyUndo, moveUndo } from "./undoActions";

// Each copy is an op in the tray, with a Cancel; runTransfer stops there.
// An entry the destination can't hold is asked about through `ask`
// (itemQuestion.ts).
const copyAsking = (ask: AskHandler): TransferDeps["copy"] => (src, dst, policy) =>
  runOp(`copying ${shownName(basename(src))}`, track => copyEntry(src, dst, track(), policy), "bytes", ask);

// A move takes the item's tags along (those of what it leaves behind stay);
// a copy starts untagged, and an item replaced (trashed) loses its tags
// (tags.ts). Within a drive it's a rename, over before the tray would show
// it; across drives it's a copy, with the same questions.
const moveAsking = (ask: AskHandler): TransferDeps["move"] => (src, dst, policy) =>
  movingTags(src, dst, () =>
    runOp(`moving ${shownName(basename(src))}`, track => moveEntry(src, dst, track(), policy), "bytes", ask));

/** Copy and move for a dialog that runs them itself and stays open (Paste
 *  Special): as `transferDeps`', with the questions shown over the dialog. */
export const dialogTransfer = { copy: copyAsking(askAboutItemOver), move: moveAsking(askAboutItemOver) };

/** Copy/move into a folder goes through runTransfer with these, so nothing
 *  lands on an existing name (or on itself) without the user choosing. */
export const transferDeps: TransferDeps = {
  // readDir rejects on error, so an unreadable destination aborts.
  list: (dir) => readDir(dir, true),
  ask: async (names, dstDir) => {
    const id = await dialogs.showChoice({
      title: "already exists",
      message: conflictMessage(names, dstDir, IS_WINDOWS),
      choices: [
        { id: "skip", label: "skip" },
        { id: "replace", label: "replace" },
        { id: "keep-both", label: "keep both", primary: true },
      ],
    });
    return id === "skip" || id === "replace" || id === "keep-both" ? id : null;
  },
  copy: copyAsking(askAboutItem),
  move: moveAsking(askAboutItem),
  trash: async p => { await trashPath(p); },
  real: realPath,
  check: checkArchives,
  windows: IS_WINDOWS,
};

/** `TransferDeps.check` for archives (archivePlace.ts): nothing goes into
 *  one, a move out of one is a copy (the archive keeps its files), and a
 *  very large extraction, or one bigger than the free space, is asked
 *  about first. */
export async function checkArchives(items: readonly TransferItem[], dstDir: string, op: TransferOp): Promise<TransferOp | null> {
  const into = await archiveOf(dstDir);
  if (into) {
    dialogs.showToast({ message: intoArchiveText(into), variant: "warning" });
    return null;
  }
  const inside = items.map(it => it.path);
  const flags = await Promise.all(inside.map(isInsideArchive));
  if (!flags.some(Boolean)) return op;
  const question = await extractQuestion(inside.filter((_, i) => flags[i]), dstDir);
  if (question) {
    const ok = await dialogs.showConfirm({ title: "extract", message: question, okLabel: "extract" });
    if (!ok) return null;
  }
  return "copy";
}

/** Toast the outcome (unless `onlyIfNotable` and it all just worked) and
 *  alert any failures. */
export function reportTransfer(res: TransferResult, asked: TransferOp, onlyIfNotable = false) {
  const op = res.op ?? asked;
  const clean = res.skipped.length + res.left.length + res.followed + res.failed.length + res.replaced.length === 0;
  const left = leftDetails(res, op);
  if (left) {
    // What the user chose to skip, one question at a time or by "skip
    // all": the toast counts it by kind and opens the list. It stays until
    // it's dismissed, because it's the only way to that list, and whoever
    // answered "skip all" early in a long copy may be back much later.
    let listOpen = false;
    dialogs.showToast({
      ...summarize(res, op, IS_WINDOWS),
      sticky: true,
      action: {
        label: "show skipped",
        run: () => {
          // A second press while the list is open doesn't line up another.
          if (listOpen) return;
          listOpen = true;
          const title = `skipped ${count(res.left.length, "item")}`;
          void dialogs.showAlert({ title, variant: "warning", message: left }).finally(() => { listOpen = false; });
        },
      },
    });
  } else if (!(onlyIfNotable && clean)) dialogs.showToast(summarize(res, op, IS_WINDOWS));
  const details = failureDetails(res, IS_WINDOWS);
  if (details) {
    void dialogs.showAlert({ title: `${op} failed`, variant: "error", message: details });
  }
}

/** Undo for a finished transfer: delete the new copies, or move items back
 *  (into what's left of a folder that was moved in part). Redo copies or
 *  moves them again, leaving out what was left out. Replaced entries stay
 *  in the trash. */
export function pushTransferUndo(res: TransferResult, asked: TransferOp, label: string) {
  const op = res.op ?? asked;
  const done = res.done.map(item => ({ ...item }));
  if (done.length === 0) return;
  pushUndo(op === "copy" ? copyUndo(label, done) : moveUndo(label, done, "move"));
}

/** Transfer items from parallel path/kind lists (kinds as FileEntry.kind). */
export const asItems = (paths: string[], kinds?: string[]): TransferItem[] =>
  paths.map((path, i) => ({ path, isDir: kinds?.[i] === undefined ? undefined : kinds[i] === "folder" }));

/** Every name in `dir` right now, hidden ones included. Rejects if `dir`
 *  can't be read, so callers never create or rename blind. */
export async function listNames(dir: string): Promise<string[]> {
  return (await readDir(dir, true)).map(e => e.name);
}

/** Whether `dir` takes only names Windows allows: any folder on Windows,
 *  and on Linux one on a FAT, exFAT or SMB file system, where a name like
 *  `a:b` fails with a bare I/O error or is changed without a word. A file
 *  system that can't be told counts as taking any name. */
export async function winNamesIn(dir: string): Promise<boolean> {
  if (IS_WINDOWS) return true;
  // Whatever the backend sends that isn't a type name counts as "can't be told".
  const fsType: unknown = await pathFsType(dir);
  return typeof fsType === "string" && hasWindowsNames(fsType);
}

/** `listNames` as a NameSet for this platform and `dir`'s file system. */
export async function namesIn(dir: string): Promise<NameSet> {
  const [names, winNames] = await Promise.all([listNames(dir), winNamesIn(dir)]);
  return new NameSet(names, IS_WINDOWS, winNames);
}

/** Throws if `name` can't be used in `dir`. Called right before writing,
 *  since a prompt may have been open for a while. */
export async function assertFree(dir: string, name: string, self?: string): Promise<void> {
  const problem = nameProblem(name, await namesIn(dir), self);
  if (problem) throw new Error(problem);
}

/** For a name prompt's `submit`: runs `op`, the write that creates or
 *  renames to `name`. When the backend refuses because the name was taken
 *  after the prompt listed the folder, returns `nameProblem`'s message, so
 *  the prompt stays open with it. Other errors propagate. */
export async function unlessTaken(name: string, op: () => Promise<void>): Promise<string | null> {
  try {
    await op();
    return null;
  } catch (err) {
    if (isAlreadyExists(err)) return takenProblem(name);
    throw err;
  }
}
