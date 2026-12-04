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
| Find in Files | refused: it doesn't look inside archives |
| Find File by Name | searches the index's names |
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
- `src/archivePlace.ts`: the setting, name tests, the known-archive registry (`noteArchive`, `knownArchiveOf`), `realFolder`/`realFolderOf`, `listAnyDir`, the command classification (`ARCHIVE_REFUSED`, `ARCHIVE_OK`, `withoutRefused`, `refusalText`), the big-extraction question. The gate is `src/handlers/archiveGate.ts`; opening is in `src/openWith.ts`; the pane's line is `src/ArchiveBanner.tsx`.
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
- e2e flow 10 (Linux): Enter on a zip, into a folder, preview a file, extract a selection onto a taken name, undo.
- Hand checks: L21, W21.

## Status

**Done** on 2026-12-04. Branch `claude/archive-open`, with `main` merged in at 316c1e7 (merge commit 83284d2). Decisions: `docs/decisions/2026-12-04-archive-open-places.md`, `-commands.md`, `-safety.md`.

- [x] backend: locating, the index and its limits, listing, single-entry reads and the per-process cache, extraction through `copy_path`, name search, the read-only sentence
- [x] the page: a zip as a place (`TabState.archive`, `listPlace`, Up to the zip selected, the watcher on its folder, a vanished archive), the pane's read-only line, the gate and every label classified, the filtered context menus
- [x] transfers: nothing goes into an archive, a move out is a copy, the big-extraction question; Extract Here and Extract to Folder… through the copy
- [x] opening: an entry to the cache and its default app with a toast; over the cap, nested archives, a zip that can't be indexed and tar/7z each offer Extract To… (tar/7z also Extract Here and the default app); the setting `openArchives` in Preferences → files; Open With unchanged
- [x] the Inspector (contents, type `application/zip`, "read it" for cloud files), the preview pane, Quick Look, checksums and diff through `readable()`
- [x] drag out (entries copied to the cache first), Copy's one-time note, Reveal in File Manager, Open in Terminal, the terminal drawer and Terminal → Open in New Window on the archive's folder
- [x] session restore, pins, typed paths, recents and launch paths through `place_kind`; the file chooser never treats an archive as a place
- [x] site demo: the mock backend lists and extracts `photos-2026-10.zip`; `docs/demo` rebuilt
- [x] tests and docs: vitest, e2e flow 10, hand checks L21 and W21, ARCHITECTURE.md, three decision files

The lead's ten points: all built (each is described above, under "The lead's points").

After the release (not built, as agreed): real files on the clipboard for other apps; listing tar.gz, tar.zst and 7z in place; passwords for encrypted entries; writing into an archive.

### Checks (at the branch tip, after the merge)

- `pnpm build`: passed. `pnpm check:wiring`: 0 unwired, 0 shadowed, 0 theater, 0 unsent. `pnpm notices --check`: up to date.
- `pnpm test`: 108 files, 1589 passed, 2 skipped.
- `pnpm site:build` (docs/demo committed) and `pnpm site:capture check`: every check PASS.
- `RUSTFLAGS="-D warnings" cargo clippy --all-targets`: passed. `cargo test`: 586 passed, 6 ignored. One full run failed `ops::tests::a_window_that_goes_cancels_its_waiting_ops_and_silences_the_rest` (main's code, untouched here); it passed six runs alone and the next full run.
- Debug build, then `pnpm e2e`: 17 of 17, with "a zip opened as a folder".

### Not built or run here

- `cfg(windows)` code: `make_link`'s Windows branch, the mark-of-the-web calls (`mark_extracted`), `\` as a separator in entry names, a link target's `/` to `\`. The windows-latest CI job is their first compile. Windows e2e skips flow 10.
- Hand checks L21 and W21 haven't been done.

### For review

- Paste as Symlink or Hard Link with clipboard paths inside an archive makes dangling links or fails with the OS's error.
- A tab's first watch of an inner path happens before its listing says it's in an archive (it fails quietly; the next watch is the archive's folder).
- Dragging out waits for the cache copies before the OS drag starts; a big entry delays the drag.
- A pin inside an archive reads the archive when the Sidebar checks its pins, a cloud archive too.

### Learned

- "One dep swapped" (task 42's suggestion) wasn't done that way: `copy_path` hands a source inside an archive to `archive_view::extract_path`, so the page's copy is unchanged.
- The zip crate (9.5.1) checks a stored entry's stated size itself; our byte count covers deflate. It decodes names as UTF-8 when valid, else CP437.
- Helpers that tests must be able to mock (`listAnyDir`) live outside `api.ts`: a `vi.mock("./api")` doesn't reach calls made inside api.ts.
- A 100,000-entry zip (12.8 MB) lists in 534 ms the first time; 200 folder listings after that take 1.94 ms in all (unoptimized test build).
