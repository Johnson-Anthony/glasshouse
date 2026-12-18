// Opening files with other apps: the default one (double-click, Enter,
// Open, Default App), a chooser of the installed apps for the type, and a
// program picked from disk. Every failure is shown, with Choose App… as the
// way on. The backend is commands/open_with.rs.

import {
  archiveLocate, archiveReadEntry, listPlace, mayBeArchivePath,
  openWithApp, openWithApps, openWithDefaultStrict, openWithProgram, pickFile, type AppChoice,
} from "./api";
import { isOtherArchiveName, isZipName, opensArchivesHere } from "./archivePlace";
import { extractItems, extractStaged, stripArchiveExt } from "./handlers/archive";
import { isCancelled, runOp } from "./ops";
import { shownName } from "./bidi";
import type { MenuItemDef } from "./data";
import { dialogs } from "./dialogs/DialogHost";
import { errKind, errText } from "./errors";
import { showError } from "./errorDialog";
import { basename, parentPath } from "./paths";
import { IS_WINDOWS } from "./platform";

/** The most apps the Open With submenu lists; Choose App… has them all. */
export const MENU_APPS_MAX = 12;

export interface OpenOptions {
  /** The plain-text app instead of the default one. */
  asText?: boolean;
  /** Set where opening is Enter or a double-click in a place that can go
   *  somewhere (a pane, the sidebar): with "open archives" set to in
   *  glasshouse, a .zip opens as a folder there, and a tar or 7z archive
   *  offers Extract. Without it, archives open with their default app. */
  goTo?: (path: string) => void;
}

/** Open `path` with its default app (`asText`: the plain-text app). When
 *  no app is set for its type, or the app won't start, say so and offer
 *  Choose App…. A file inside a zip is opened as a read-only copy, and an
 *  archive as `opts.goTo` says. Never throws. */
export async function openFile(path: string, opts: OpenOptions = {}): Promise<void> {
  if (mayBeArchivePath(path)) {
    const at = await archiveLocate(path);
    if (at && at.inner) return openArchiveEntry(path, at.file, opts);
  }
  if (opts.goTo && opensArchivesHere()) {
    const name = basename(path);
    if (isZipName(name) && await openZipHere(path, opts.goTo)) return;
    if (isOtherArchiveName(name) && !(await openOtherArchive(path))) return;
  }
  await openWithDefault(path, opts);
}

/** Open the zip `path` as a folder through `goTo`, once it's been read.
 *  False when it can't be, and the person chose its default app instead. */
async function openZipHere(path: string, goTo: (path: string) => void): Promise<boolean> {
  try {
    // The index is kept, so the tab's own listing after this is quick.
    await runOp(`reading ${shownName(basename(path))}`, track => listPlace(path, false, track()), "items");
  } catch (e) {
    if (isCancelled(e)) return true;
    const name = shownName(basename(path));
    const pick = await dialogs.showChoice({
      title: "open archive",
      message: `Couldn't show what's in “${name}”: ${errText(e)}`,
      choices: [
        { id: "extract", label: "Extract To…" },
        { id: "default", label: "Open with Default App", primary: true },
      ],
    });
    if (pick === "extract") {
      await extractStaged(path, parentPath(path), true, () => {});
      return true;
    }
    return pick !== "default";
  }
  goTo(path);
  return true;
}

/** Enter on a tar or 7z archive, which glasshouse doesn't show inside:
 *  extract it here or to a folder, or open it with its default app (true). */
async function openOtherArchive(path: string): Promise<boolean> {
  const name = shownName(basename(path));
  const pick = await dialogs.showChoice({
    title: "open archive",
    message: `glasshouse shows what's inside .zip archives only. Extract “${name}” to see its files, or open it with its default app.`,
    choices: [
      { id: "default", label: "Open with Default App" },
      { id: "to", label: "Extract To…" },
      { id: "here", label: "Extract Here", primary: true },
    ],
  });
  if (pick === "default") return true;
  if (pick === "here" || pick === "to") await extractStaged(path, parentPath(path), pick === "to", () => {});
  return false;
}

/** Open the entry `path` inside the zip `archive`: its copy in the cache,
 *  with its default app. An archive inside an archive isn't opened in
 *  place; it can be extracted. */
async function openArchiveEntry(path: string, archive: string, opts: OpenOptions): Promise<void> {
  const name = shownName(basename(path));
  const outer = shownName(basename(archive));
  const extractTo = async () => {
    await extractItems(archive, [{ path, isDir: false }], parentPath(archive), stripArchiveExt(basename(archive)), () => {});
  };
  if (isZipName(basename(path)) || isOtherArchiveName(basename(path))) {
    const pick = await dialogs.showChoice({
      title: "open",
      message: `“${name}” is an archive inside “${outer}”. Extract it to open it.`,
      choices: [{ id: "extract", label: "Extract To…", primary: true }],
    });
    if (pick === "extract") await extractTo();
    return;
  }
  let copy: string;
  try {
    copy = await runOp(`opening ${name}`, track => archiveReadEntry(path, track()), "bytes");
  } catch (e) {
    if (isCancelled(e)) return;
    const message = `Couldn't open “${name}”: ${errText(e)}`;
    if (errKind(e) === "tooLarge") {
      const pick = await dialogs.showChoice({
        title: "open", message, choices: [{ id: "extract", label: "Extract To…", primary: true }],
      });
      if (pick === "extract") await extractTo();
    } else {
      void showError({ title: "open", err: e, message });
    }
    return;
  }
  dialogs.showToast({
    message: `Opened a read-only copy of “${name}”: changes to it aren't saved into “${outer}”.`,
    variant: "info",
  });
  await openWithDefault(copy, opts);
}

async function openWithDefault(path: string, opts: OpenOptions): Promise<void> {
  const name = shownName(basename(path) || path);
  let message: string;
  try {
    const r = await openWithDefaultStrict(path, opts.asText === true);
    if (!r || r.opened) return;
    message = `No app is set to open "${name}"${r.file_type ? ` (${r.file_type})` : ""}.`;
  } catch (e) {
    message = `Couldn't open "${name}": ${errText(e)}`;
  }
  const pick = await dialogs.showChoice({
    title: "open",
    message,
    choices: [{ id: "choose", label: "Choose App…", primary: true }],
  });
  if (pick === "choose") await chooseApp(path);
}

/** The rows a chooser shows for `apps`: the default one marked. */
export function appLabels(apps: readonly AppChoice[]): string[] {
  return apps.map(a => (a.is_default ? `${a.name} (default)` : a.name));
}

export const CHOOSE_PROGRAM = "Choose a program…";

/** Pick an app for `path` from the ones installed for its type, or browse
 *  for a program, and open it with that. */
export async function chooseApp(path: string): Promise<void> {
  const name = shownName(basename(path) || path);
  let apps: AppChoice[] = [];
  let message = `Open "${name}" with:`;
  try {
    apps = (await openWithApps(path)) ?? [];
    if (apps.length === 0) message = `No installed app says it opens "${name}". Choose a program to open it with:`;
  } catch (e) {
    message = `Couldn't list the apps for "${name}": ${errText(e)}`;
  }
  const i = await dialogs.showPick({
    title: "open with",
    message,
    items: [...appLabels(apps), CHOOSE_PROGRAM],
    okLabel: "open",
  });
  if (i == null) return;
  if (i < apps.length) await launchApp(apps[i], [path]);
  else await openWithPickedProgram(path);
}

/** Open `paths` with `app`, showing why if it won't start. */
export async function launchApp(app: { id: string; name: string }, paths: string[]): Promise<void> {
  try {
    await openWithApp(app.id, paths);
  } catch (e) {
    void showError({ title: `couldn't start ${app.name}`, err: e });
  }
}

/** Browse for a program and open `path` with it. */
export async function openWithPickedProgram(path: string): Promise<void> {
  let program: string | null;
  try {
    program = await pickFile({
      title: `open ${shownName(basename(path) || path)} with…`,
      ...(IS_WINDOWS
        ? { filters: [{ name: "Programs", extensions: ["exe", "com", "bat", "cmd"] }] }
        : { defaultPath: "/usr/bin" }),
    });
  } catch (e) {
    void showError({ title: "choose a program", err: e });
    return;
  }
  if (!program) return;
  try {
    await openWithProgram(program, [path]);
  } catch (e) {
    void showError({ title: `couldn't start ${shownName(basename(program) || program)}`, err: e });
  }
}

/** `items` with each `open-with-apps` list pointed at `path` (the file a
 *  context menu is for), or dropped when there's none. */
export function withOpenWithPath(items: MenuItemDef[], path: string | undefined): MenuItemDef[] {
  return items.flatMap<MenuItemDef>(it => {
    if (it.kind === "dynamic" && it.source === "open-with-apps") return path ? [{ ...it, path }] : [];
    if (it.kind === "sub") return [{ ...it, children: withOpenWithPath(it.children, path) }];
    return [it];
  });
}

/** The Open With submenu's rows for `apps`: one click opens `path`. */
export function openWithMenuItems(apps: readonly AppChoice[], path: string): MenuItemDef[] {
  const labels = appLabels(apps);
  return apps.slice(0, MENU_APPS_MAX).map<MenuItemDef>((a, i) => ({
    kind: "item",
    label: labels[i],
    payload: { type: "open-with-app", app: { id: a.id, name: a.name }, path },
  }));
}
