# archive-open (task 55): an archive opens inside glasshouse

Backlog: `survey-3.md` §55. Branch `claude/archive-open`, from local `main` at 4ecd930.
Decisions: `docs/decisions/2026-12-04-archive-open-*.md`.

## The spelling
A path inside an archive is the archive file's own path with the entry's path joined on, in the platform's separator: `/home/u/photos.zip/2026-08/a.jpg`, `C:\Users\u\photos.zip\2026-08\a.jpg`. The archive's root as a place is the archive file's path itself.

- **Told from a real folder by the file system, not by the text.** A regular file can't have children, so `<file>/<more>` names nothing real. The backend's `archive_view::locate(path)` takes each prefix of the path whose name ends in `.zip`, shortest first, and stats it: the first that is a regular file is the archive, and the rest is the path inside. A folder that happens to be called `x.zip` stays a folder.
- **Only `.zip`, by extension, is a place.** `.docx`, `.xlsx`, `.odt`, `.epub`, `.jar`, `.apk` and the like are zips inside but keep opening with their own app, and are never an archive prefix. tar and 7z archives aren't places in this pass.
- **Why no marker or scheme** (`zip://`, `x.zip!/`): the path bar is to read `…/photos.zip/2026-08/`, people type and paste such paths, and every helper that carries a path (`parentPath`, `basename`, `joinPath`, the breadcrumb, history, the session, recents, pins) then works unchanged.
- **Nothing can write through one,** by construction: the OS refuses every `<file>/<more>` path. What's left is to say so plainly instead of "Not a directory", and to keep the UI from offering it.
- An archive inside an archive is a file. Opening it offers Extract To… and says why; it isn't browsed in place.

## What each path-taking part does with an archive path
| Part | Inside an archive |
|---|---|
| Listing (tab, Miller's side columns) | `archive_list`: the entries of that folder from a cached index; implied folders are folders |
| Session restore, pin click, typed path, recents | `placeKind` (the main window only; `path_kind` itself is unchanged): "folder" for a zip and for a folder inside one. A zip whose file is cloud-flagged isn't read for this: its tab is restored at the folder holding it |
| The file chooser (`src/chooser/`) | an archive is a file, never a place: it uses `list_dir` and `path_kind`, which don't know archives |
| Tabs, history, Back, Up, breadcrumb, recents, pins, Open in New Tab/Window | work: plain paths. Up from the archive's root opens its folder with the archive selected |
| Watching | the folder that holds the archive file; a report re-lists, and the index is rebuilt only when the file's size or time changed |
| git status, git commands, git column | none: refused with the read-only sentence |
| Tags | not offered; pruning skips archive listings |
| Terminal's folder, Open in Terminal, Open in VS Code | the folder that holds the archive |
| New, Rename, Delete, Trash, Shred, Cut, Paste into, Paste Special, drops onto, Duplicate, Move to…, Compress, Bulk Rename, permissions, owner, Find & Replace, Run Script, Create Symlink | absent from the context menus; from the menubar, palette or a key they say "“x.zip” is an archive, which is read-only" and do nothing. The backend's own errors for such a path say the same (`AppError::io`) |
| Copy, Paste elsewhere, drop elsewhere, Copy to Other Pane | `copy_entry` itself takes a source inside an archive and extracts it, so the conflict question, the per-item questions, the count, the tray's progress and Cancel, Undo and Redo are the copy's own. A move from an archive is a copy |
| Drag to another app or window | the dragged entries are copied to the cache first (within the size cap), and the OS drag carries those |
| Extract Here / Extract to Folder… | on a zip: the root's entries (or, inside it, the selection) through the same transfer. tar and 7z keep today's staging path |
| Open, Enter, double-click on a file inside | that entry alone to the cache, then its default app; a toast says it's a read-only copy |
| Quick Look, preview pane, checksum, diff | the read commands get the cached copy (`readable()` in `api.ts`) |
| Find in Files, Find File by Name | say they don't look inside archives |
| Inspector | an archive selected in a folder shows its entry count, total size and first entries, and its type from its first bytes |

## Backend (`src-tauri/src/commands/archive_view.rs`, new)
- `locate`, `Format` (by extension), `sniff_mime` (magic bytes).
- `Index`: built once from the zip's central directory (`ZipArchive::metadata()`, no local headers read), cached by path and validated by size and mtime (4 archives kept). Children per folder are a map lookup. Names: UTF-8 when valid, else CP437; `\` is a separator on Windows only; entries that are absolute, have a drive, climb with `..`, or hold a NUL are left out and counted; a repeated name keeps one entry and is noted.
- Commands: `archive_locate`, `archive_list` (async, op id, cancel checked in the reader), `archive_summary`, `archive_measure` (count and bytes under some paths), `archive_read_entry` (one entry into the cache, capped at 256 MiB of real bytes), `archive_cache_clear`.
- Extraction: `extract_path`, called by `copy_path` when the source is inside an archive: the walk of `copy_item` over the index, with `Items::decide` (name, link, error). Links are made last, only when their target stays inside the item being extracted; otherwise the link question (skip, skip all, cancel). An entry may not write more bytes than the archive states. Encrypted entries are the `error` kind with their own sentence.
- Cache: `<cache dir>/<APP_ID>/archive-open/<pid>-<n>/…`, one folder per process, mode 0700, holding a `.lock` file the process keeps locked. Removed when the process quits; at start only folders whose lock can be taken (their process is gone) are removed.
- Limits: the central directory may take 64 MiB of reads and hold 500,000 entries; above either the archive isn't listed, and the sentence offers Extract To… or the default app. Zip64 is read by the zip crate (tested).
- `AppError::io`: a path through an archive gets "… is inside the archive “x.zip”, which is read-only."
- tar.gz, tar.zst, 7z: not listed in this pass; Enter on one offers Extract Here / Extract To… / the default app and says why.

## Frontend
- `src/archivePlace.ts`: the textual guess, the confirmed-roots cache, `locateArchive`, `holderOf` (the real folder), `placeKind`, the command classification (`ARCHIVE_REFUSED`), the gate handler, `openEntry`.
- `state.ts`: `TabState.archive`; `list` through `listPlace`; watch the holder; no git, no tag pruning.
- `handlers/index.ts`: `archiveGate` first in `COMMAND_CHAIN`. `App.tsx`: context menus filtered; drops onto an archive refused; a drop or paste from one is a copy; the big-extraction question.
- `openWith.ts`: `openFile` materializes an inner path; the setting `openArchives: "here" | "default"` in `TweakState`, in Preferences → files.
- `preview/`: archive summary instead of the hex dump; held for cloud files.
- Pane banner: "read-only: inside x.zip", with what the listing left out.

## The lead's points (2026-12-04), all taken
1. Copy inside an archive keeps the inner paths on the clipboard; the limit (other apps can't paste them) is said in Copy's own feedback. Real files for other apps: after the release.
2. Only `.zip` is a place (above). 3. The chooser never treats an archive as a place (above).
4. The setting is `openArchives` in `TweakState` (Preferences → files → "open archives"); Open With on an archive file is unchanged, so it still lists the desktop's archive manager.
5. The cache is per process with a lock (above). An entry over the cap says so and offers Extract To….
6. A cloud-flagged archive is read only on an explicit open (Enter, double-click, a pin click, a typed path): not by Miller's selection, the Inspector, previews, session restore or pruning.
7. Index limits (above). 8. An archive that goes away or stops being readable while a tab is inside it: the tab goes to the folder holding it, with a message.
9. Find File by Name inside an archive searches the index's names; Find in Files says it doesn't look inside archives.
10. e2e: Enter on a zip, list, into a subfolder, preview, copy a file out to the other pane, a write command refused with its sentence, extract onto a taken name, undo.

## After the release
- Real files on the clipboard for other apps when copying inside an archive.
- Listing tar.gz, tar.zst and 7z in place.
- Passwords for encrypted entries; writing into an archive.

## Tests
- cargo (`archive_view_tests.rs`): archives written by the tests, raw bytes where the zip writer won't (climbing names, duplicates, lying sizes, CP437 and invalid UTF-8 names, the encrypted flag, links); listing, implied folders, cache reuse, 100,000 entries timed; single-entry reads and the cap; extraction with each question; `copy_path` from an archive; `path_kind`.
- vitest: `archivePlace.test.ts` (paths, classification covers every label), state, openEntry decisions, the Inspector.
- e2e flow 9 (Linux): Enter on a zip, into a folder, preview a file, extract a selection onto a taken name, undo.
- Hand checks: L21, W21.

## Status
- [ ] backend listing and index
- [ ] single-entry read and cache
- [ ] extraction through copy_entry
- [ ] frontend place, gate, menus
- [ ] open, preview, Inspector, setting
- [ ] drag out, big-extraction question
- [ ] tests (cargo, vitest, e2e), hand checks, docs
- [ ] tar.gz / tar.zst / 7z listing (follow-up if it doesn't fit)
