// The first stop for every command: inside an archive (a zip open as a
// read-only folder, archivePlace.ts), a command that would write there, hand
// the file itself to another program, or use git, tags or Find in Files is
// refused with a sentence that says why, and nothing else runs.
//
// Synchronous on purpose: the handlers after it act within the click or
// keypress (handlers/index.ts). So it goes by what the window already knows
// (the tab's listing, `knownArchiveOf`); a path no listing has covered (a
// pin inside an archive, say) is refused by the backend instead, with the
// same sentence (`AppError::io`).
import type { Handler } from "./types";
import { ARCHIVE_REFUSED, knownArchiveOf, refusalText } from "../archivePlace";
import { cmdState } from "../commandState";
import { dialogs } from "../dialogs/DialogHost";
import { normalizePath } from "../paths";

/** The archive whose read-only rule applies to `label` here, or null. */
export function refusingArchive(label: string, ctx: Parameters<Handler>[1]): string | null {
  if (!ARCHIVE_REFUSED.has(label)) return null;
  const t = cmdState.contextTarget;
  if (t) {
    // A tab's own menu (close, duplicate, move) never writes in a folder.
    if ((t.kind !== "sidebar" && t.kind !== "breadcrumb") || !t.path) return null;
    // Only a path below an archive's root: a pinned zip is a real file
    // that can be renamed, tagged or trashed like any other.
    const file = knownArchiveOf(t.path);
    return file && normalizePath(file) !== normalizePath(t.path) ? file : null;
  }
  return ctx.activeHandle?.state.archive?.file ?? null;
}

export const archiveGate: Handler = (label, ctx) => {
  const archive = refusingArchive(label, ctx);
  if (!archive) return false;
  const why = ARCHIVE_REFUSED.get(label)!;
  cmdState.contextTarget = null;
  dialogs.showToast({ message: refusalText(label, why, archive), variant: "warning" });
  return true;
};
