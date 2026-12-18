import { gitBlame, gitDiscard, gitStage, gitUnstage, homeDir, openUrl, placeKind, revealInExplorer, winToWsl, type BlameLine, type FileEntry, type GitDiscardResult } from "../api";
import { isKnownInside, knownArchiveOf } from "../archivePlace";
import { dialogs } from "../dialogs/DialogHost";
import { isModalOpen } from "../dialogs/modal";
import { errText } from "../errors";
import { copyText } from "../clipboard";
import { showError } from "../errorDialog";
import { discardReport, gitTargets, type GitAction } from "../gitTargets";
import { basename } from "../paths";
import { shownName } from "../bidi";
import { markIrreversible, type RevealResult, type UseTabResult } from "../state";
import { winPathToWsl } from "../shellCd";
import { parseTyped } from "../typedPath";
import type { AppCommands, HandlerCtx } from "./types";
import { count } from "../locale";
import { IS_WINDOWS } from "../platform";

type TagAccess = Pick<AppCommands, "tagStore" | "setTagStore">;

/** The selected paths, or the first entry's path when nothing else is. */
export function selectedOrFirst(ctx: HandlerCtx): string[] {
  if (ctx.selectedPaths.length) return ctx.selectedPaths;
  return ctx.firstPath ? [ctx.firstPath] : [];
}

/** Palette stand-in for a submenu: prompt with the first `shown` items as a
 *  numbered list and return the one picked (undefined if cancelled). Any
 *  number up to the full list is accepted, shown or not. */
export async function pickNumbered<T>(
  title: string,
  items: readonly T[],
  label: (item: T) => string,
  shown: number = Infinity,
): Promise<T | undefined> {
  const picked = await dialogs.showPrompt({
    title,
    message: items.slice(0, shown).map((item, i) => `${i + 1}. ${label(item)}`).join("\n"),
    placeholder: "1",
    validate: (v) => {
      const n = parseInt(v.trim(), 10);
      return (Number.isFinite(n) && n >= 1 && n <= items.length)
        ? null
        : `enter 1..${Math.min(items.length, shown)}`;
    },
  });
  if (picked == null) return undefined;
  return items[parseInt(picked.trim(), 10) - 1];
}

/** Opens `path`'s folder in the tab with it selected (`reveal`; several
 *  paths: all of them in the first one's folder), then puts the keyboard on
 *  the file pane, which scrolls to it. Says so when the listing doesn't
 *  have it: hidden files are off, or it's gone. */
export async function revealPath(handle: UseTabResult | undefined, path: string | readonly string[]): Promise<RevealResult | undefined> {
  if (!handle) return undefined;
  const result = await handle.actions.reveal(path);
  if (result === "selected") {
    if (!isModalOpen()) document.querySelector<HTMLElement>("section.pane")?.focus();
  } else if (result === "not-listed") {
    const name = shownName(basename(typeof path === "string" ? path : path[0] ?? ""));
    dialogs.showToast({
      message: handle.state.showHidden
        ? `${name} is no longer in this folder`
        : `${name} isn't listed: hidden files are off (Ctrl+H)`,
      variant: "info",
    });
  }
  return result;
}

/** Reveal in File Manager: the desktop's file manager, or this window
 *  when that's glasshouse (Preferences → Integration). */
export async function revealInFileManager(handle: UseTabResult | undefined, path: string): Promise<void> {
  // Another file manager can't look inside an archive: it shows the archive.
  if (isKnownInside(path)) path = knownArchiveOf(path) ?? path;
  if ((await revealInExplorer(path)) === "inApp") await revealPath(handle, path);
}

/** Opens what was typed into Go to Path…, Open… or the palette's "Go to"
 *  row (see typedPath.ts): a link in the browser, a folder in the tab, or a
 *  file's folder with the file selected. Returns what's wrong, or null. */
export async function openTyped(text: string, ctx: HandlerCtx): Promise<string | null> {
  const typed = parseTyped(text, ctx.cwd, await homeDir());
  if (typed.kind === "error") return typed.message;
  if (typed.kind === "url") {
    await openUrl(typed.url);
    return null;
  }
  // "unknown": the stat itself failed, so let the listing say why.
  // A zip, and a folder inside one, are places (archivePlace.ts).
  const kind = await placeKind(typed.path, true);
  if (kind === null) return `no such file or folder: ${shownName(typed.path)}`;
  if (kind === "file") void revealPath(ctx.activeHandle, typed.path);
  else ctx.activeHandle?.actions.goTo(typed.path);
  return null;
}

/** Blame `path` into the Blame dialog, or alert why it couldn't be. */
export async function showBlame(
  path: string,
  setBlame: (b: { path: string; lines: BlameLine[] }) => void,
): Promise<void> {
  try {
    const lines = await gitBlame(path, 2000);
    setBlame({ path, lines });
  } catch (err) {
    console.error("git blame:", errText(err));
    void showError({ title: "git blame failed", err });
  }
}

/** Stage, Unstage or Discard the selection, for the Git menu and the
 *  context menu alike: the same filter (`gitTargets`), the same confirm and
 *  the same report. */
export async function runGitAction(
  action: GitAction,
  selected: string[],
  entries: FileEntry[],
  refresh: () => void,
): Promise<void> {
  if (selected.length === 0) return;
  const targets = gitTargets(action, selected, entries);
  if (targets.length === 0) {
    dialogs.showToast({ message: `nothing to ${action} in the selection`, variant: "info" });
    return;
  }
  // git's changes aren't in the undo history (see runAndShow in git.ts).
  if (action === "stage") {
    await gitStage(targets);
    markIrreversible(`git stage ${count(targets.length, "item")}`);
  } else if (action === "unstage") {
    await gitUnstage(targets);
    markIrreversible(`git unstage ${count(targets.length, "item")}`);
  } else {
    const ok = await dialogs.showConfirm({
      title: "discard changes",
      message:
        `Discard local changes to ${count(targets.length, "item")}? Tracked files go back to the last ` +
        "commit, and untracked ones move to the trash. Staged new files and ignored files are left alone.",
      danger: true,
      okLabel: "discard",
    });
    if (!ok) return;
    let report: GitDiscardResult;
    try {
      report = await gitDiscard(targets);
    } finally {
      markIrreversible(`git discard ${count(targets.length, "item")}`);
    }
    const { message, leftAlone } = discardReport(report);
    refresh();
    if (leftAlone) void dialogs.showAlert({ title: "discard changes", variant: "info", message });
    else dialogs.showToast({ message, variant: "info" });
    return;
  }
  refresh();
}

/** Copy `path` as a WSL path: the backend's conversion, or the local mapping
 *  when that fails or comes back empty. */
export async function copyWslPath(path: string): Promise<void> {
  await copyWslPaths([path]);
}

/** `paths` as WSL paths, one per line (`pathLines`). */
export async function copyWslPaths(paths: readonly string[]): Promise<void> {
  const wsl = await Promise.all(paths.map(async p => {
    let w = "";
    try { w = await winToWsl(p); } catch { w = ""; }
    return w || winPathToWsl(p);
  }));
  await copyText(pathLines(wsl));
}

/** Several paths as clipboard text: one per line, with the platform's line
 *  ending (Windows apps paste "\n" alone as one line in places). */
export function pathLines(paths: readonly string[]): string {
  return paths.join(IS_WINDOWS ? "\r\n" : "\n");
}

/** Asks which of `path`'s tags to remove, then removes it. */
export async function removeTagPrompt(path: string, { tagStore, setTagStore }: TagAccess): Promise<void> {
  const existing = tagStore[path] ?? [];
  if (existing.length === 0) return;
  const raw = await dialogs.showPrompt({
    title: "remove tag",
    message: `Remove which tag? (current: ${existing.join(", ")})`,
    initialValue: existing[0],
    placeholder: "tag",
    validate: (v) => existing.includes(v.trim()) ? null : `not a current tag`,
  });
  if (raw === null) return;
  const tag = raw.trim();
  if (!tag || !existing.includes(tag)) return;
  setTagStore(prev => {
    const cur = prev[path] ?? [];
    const filtered = cur.filter(t => t !== tag);
    const next = { ...prev };
    if (filtered.length === 0) delete next[path];
    else next[path] = filtered;
    return next;
  });
}

/** Asks, then removes every tag from `paths`. "none" when none had tags. */
export async function clearAllTags(paths: string[], { tagStore, setTagStore }: TagAccess): Promise<"none" | "cancelled" | "cleared"> {
  const tagged = paths.filter(p => (tagStore[p]?.length ?? 0) > 0);
  if (tagged.length === 0) return "none";
  const ok = await dialogs.showConfirm({
    title: "Remove all tags",
    message: `Remove all tags from ${count(tagged.length, "item")}?`,
    danger: true,
    okLabel: "remove",
  });
  if (!ok) return "cancelled";
  setTagStore(prev => {
    const next = { ...prev };
    for (const p of tagged) delete next[p];
    return next;
  });
  return "cleared";
}
