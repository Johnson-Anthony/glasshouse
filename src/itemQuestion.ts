// The question a copy or move asks when it meets an entry it can't write
// where it's going: a link the drive can't hold, a name it can't hold, a
// named pipe, a file that can't be read. The backend stops at that entry
// and sends the question (copy_items.rs, as an `op-ask` event; ops.ts gives
// it to the op's handler, `askAboutItem`). The answer is one of
// "skip" | "skip-all" | "follow" | "follow-all" | "cancel".
//
// It's asked in the app's one choice dialog, the same from Paste, a drop and
// Copy to / Move to, since all three run through transferDeps.
// docs/decisions/2026-12-04-transfers-and-cloud-item-questions.md
import type { ItemKind } from "./api";
import { shownName } from "./bidi";
import { dialogs } from "./dialogs/DialogHost";
import { pathOps } from "./paths";
import { IS_WINDOWS } from "./platform";
import { windowsNameProblem } from "./winNames";

/** What the backend sends (`Items::ask`). */
export interface ItemQuestion {
  kind: ItemKind;
  action: "copy" | "move";
  /** The entry, where it is now. */
  path: string;
  /** Where it was going. */
  to: string;
  /** Why it can't be written, as a sentence; `detail` is the raw error. */
  message: string;
  detail: string;
  /** A link whose target can be copied in its place. */
  canFollow: boolean;
  /** The destination's file system holds no links at all. */
  noLinks: boolean;
}

const KINDS: readonly string[] = ["link", "name", "special", "error"];

/** `q` as a question, or null if it isn't one this page knows how to ask. */
export function parseItemQuestion(q: unknown): ItemQuestion | null {
  if (!q || typeof q !== "object") return null;
  const o = q as Record<string, unknown>;
  if (typeof o.kind !== "string" || !KINDS.includes(o.kind)) return null;
  if (typeof o.path !== "string" || typeof o.to !== "string") return null;
  return {
    kind: o.kind as ItemKind,
    action: o.action === "move" ? "move" : "copy",
    path: o.path,
    to: o.to,
    message: typeof o.message === "string" ? o.message : "",
    detail: typeof o.detail === "string" ? o.detail : "",
    canFollow: o.canFollow === true,
    noLinks: o.noLinks === true,
  };
}

export interface ItemDialog {
  title: string;
  message: string;
  choices: Array<{ id: string; label: string; primary?: boolean }>;
  cancelLabel: string;
}

const SKIP_ALL: Record<ItemKind, string> = {
  link: "skip all links",
  name: "skip all such names",
  special: "skip all special files",
  error: "skip all that fail",
};

/** The dialog for `q`: what's wrong with which entry, what each answer
 *  does, and the answers. "skip" is the one Enter picks: it changes least. */
export function itemDialog(q: ItemQuestion, windows: boolean): ItemDialog {
  const { basename, parentPath } = pathOps(windows);
  const raw = basename(q.path) || q.path;
  const name = shownName(raw);
  const moving = q.action === "move";
  const verb = moving ? "move" : "copy";
  const lines: string[] = [];
  let title: string;
  if (q.kind === "link") {
    title = `can't ${verb} a link`;
    if (q.noLinks) {
      lines.push(`"${name}" is a link, and the drive it's going to can't hold links.`);
    } else {
      lines.push(`"${name}" is a link, and it couldn't be made there. ${q.message}`.trim());
      if (windows) lines.push("Windows makes links only with Developer Mode on, or for an app run as administrator.");
    }
  } else if (q.kind === "name") {
    title = `can't ${verb} this name`;
    const problem = windowsNameProblem(raw, windows ? "on Windows" : "on the drive it's going to");
    lines.push(problem ? `"${name}": ${problem}.` : `"${name}" can't be written there. ${q.message}`.trim());
  } else if (q.kind === "special") {
    title = `can't ${verb} a special file`;
    lines.push(`"${name}" is a pipe, a socket or a device, not a file with contents.`);
  } else {
    title = `can't ${verb} one item`;
    lines.push(q.message || `"${name}" couldn't be ${moving ? "moved" : "copied"}.`);
  }
  lines.push(`In ${shownName(parentPath(q.path) || q.path)}`);
  lines.push("");
  const goesOn = `and the ${verb} goes on`;
  if (q.kind === "link") {
    if (q.canFollow) lines.push(`copy target: what it points to is ${moving ? "copied there" : "copied"} in its place, ${goesOn}.`);
    else lines.push("What it points to is missing, or holds this very folder, so it can't stand in for the link.");
  }
  lines.push(moving ? `skip: it stays where it is, ${goesOn}.` : `skip: it's left out, ${goesOn}.`);
  lines.push(moving
    ? "cancel move: stops here. Everything of this item stays where it was."
    : "cancel copy: stops here, and removes what was copied of this item.");
  const choices: ItemDialog["choices"] = [{ id: "skip-all", label: SKIP_ALL[q.kind] }];
  if (q.kind === "link" && q.canFollow) {
    choices.push({ id: "follow-all", label: "copy all targets" }, { id: "follow", label: "copy target" });
  }
  choices.push({ id: "skip", label: "skip", primary: true });
  return { title, message: lines.join("\n"), choices, cancelLabel: `cancel ${verb}` };
}

async function ask(question: unknown, unasked: boolean): Promise<string> {
  const q = parseItemQuestion(question);
  if (!q) return "";
  const id = await dialogs.showChoice({ ...itemDialog(q, IS_WINDOWS), unasked });
  return id ?? "cancel";
}

/** Ask the user about one entry, in the choice dialog. Closing it any other
 *  way cancels, as its cancel button does. A question this page can't read
 *  gets no answer, and the copy then fails on that entry as it used to.
 *
 *  The question arrives in the middle of whatever the user is doing, so it
 *  waits for any open dialog to close and takes no answer in its first
 *  moments (DialogHost's `unasked`). */
export const askAboutItem = (question: unknown): Promise<string> => ask(question, true);

/** `askAboutItem` for a dialog that runs the copy itself and stays open
 *  while it does (Paste Special): the question shows over it at once,
 *  since waiting for that dialog to close would wait for ever. */
export const askAboutItemOver = (question: unknown): Promise<string> => ask(question, false);
