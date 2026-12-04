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
- e2e flow 10 (Linux): Enter on a zip, into a folder, preview a file, extract a selection onto a taken name, undo.
- Hand checks: L21, W21.

## Status

Handed off unfinished on 2026-12-04 (the owner moved task agents to another model). Branch `claude/archive-open`, from `main` at 4ecd930; `main` has since moved to 79fb5d1 and isn't merged in yet. Commits: 3966350 (plan), e653681 (backend), 3cb07dd (clipboard, tab state, the gate's lists started), then this one.

- [x] backend listing and index
- [x] single-entry read and cache
- [x] extraction through copy_entry
- [ ] frontend place, gate, menus (started)
- [ ] open, preview, Inspector, setting
- [ ] drag out, big-extraction question (helpers written, not called)
- [ ] tests (cargo done; vitest, e2e not started), hand checks, docs
- [ ] tar.gz / tar.zst / 7z listing: not this pass; opening one offers Extract (not built yet either)

### Done and checked

- **Backend, complete for zip** (`src-tauri/src/commands/archive_view.rs`, tests in `archive_view_tests.rs`): `locate`, the index (`index_of`, 4 kept, stamp-checked, limits `MAX_ENTRIES` 500,000 and `INDEX_READ_CAP` 64 MiB, zip64 tested), commands `archive_list`, `archive_locate`, `place_kind`, `archive_measure`, `archive_summary`, `archive_read_entry` (all in `permissions/app.toml` under `files-read` and registered in `lib.rs`), `read_entry` (cap `READ_CAP` 256 MiB, cache budget 1 GiB), `extract_path` reached from `fs_ops::copy_path`, `search_names` reached from `commands/search.rs`, `entry_is_dir` for the clipboard, the per-process cache folder with its lock (`sweep_cache` at `RunEvent::Ready`, `drop_cache` at `Exit`), `refuse_write` in `copy_path`/`move_path`, and the read-only sentence in `AppError::io` (`error.rs`).
- `commands/clipboard.rs`: Copy accepts paths inside an archive; a cut of them is refused.
- Checks run: `heavy-job -m 5G cargo test -j 2 --lib archive_view`: 23 passed (after 3cb07dd's backend edits). `RUSTFLAGS="-D warnings" cargo clippy -j 4 --all-targets` passed at e653681, **not rerun** since the clipboard edit. `pnpm exec tsc -b` passes at 3cb07dd. Nothing else has been run: no full `cargo test`, no `pnpm test`, `check:wiring`, `notices --check`, debug build, e2e, or site build.
- Measured, for the report: a 100,000-entry zip (12.8 MB) lists in 534 ms the first time, then 200 folder listings take 1.94 ms in all (unoptimized test build).

### Half-done (compiles, nothing calls it yet unless said)

- `src/api.ts`: wrappers `listPlace`, `archiveLocate`, `placeKind`, `archiveMeasure`, `archiveSummary`, `archiveReadEntry`, `readable`, `mayBeArchivePath`; `readText`, `readImageB64`, `readHexDump`, `diffFiles` and the three hashes go through `readable()` (an entry is copied to the cache first). In use.
- `src/state.ts`: `TabState.archive`; `list()` uses `listPlace` with an op id (the superseded listing is cancelled); no tag pruning or git status in an archive; the watcher watches the folder holding the archive; a failed quiet relist inside a known archive sends the tab to that folder with a toast (point 8); `go()` presets `archive` from `knownArchiveOf`. Type-checked, **never run**: no vitest covers it yet, and `Up` from an archive's root goes to the holder folder without revealing the archive file (wanted: reveal it).
- `src/archivePlace.ts`: name tests, the known-archive registry, `realFolder`/`realFolderOf`, `ARCHIVE_REFUSED` with its five reasons and `refusalText`, `bigExtractQuestion`/`extractQuestion`. **`ARCHIVE_OK` is an empty placeholder.** Nothing imports the gate lists yet.

### Not started

1. **The gate.** `src/handlers/archiveGate.ts`, first in `COMMAND_CHAIN` (`handlers/index.ts`). Subject: `cmdState.contextTarget.path` when set (refuse only if it's strictly inside an archive: a pinned zip itself is a real file); a tab target is never refused; otherwise the active tab (`ctx.activeHandle.state.archive` set, root included). A refused label toasts `refusalText` and returns true. Classification decided while reading the handlers, to put in the lists:
   - add to `git`: "Select Modified (Git)", "Select Untracked"; add to `tags`: "Select by Tag →"; add to `extract`: "Open in VS Code" (Open With's "VS Code" dispatches it);
   - "Open in Terminal" (and Open With → "Terminal", which dispatches it) stays allowed and must open `realFolderOf(cwd)`: `handlers/fileOps.ts:346` and `handlers/target.ts:144`; the terminal drawer's `cwd` props (`App.tsx` ~1447) and Terminal → "Open in New Window" likewise;
   - "Properties" on a sidebar target lists the parent with `listDir` (`target.ts:238`): use `listPlace`; check what the Properties dialog reads for an entry inside an archive;
   - "Default App" and "Text Editor (.txt)" go through `openFile` and are fine once `openFile` is archive-aware; "Choose App…", "Custom Command…" refused (already listed);
   - the `open-with-app` payload (`App.tsx` `handleMenuPayload`) launches with the inner path: pass `await readable(path)` and say it's a read-only copy;
   - everything else in `MENUS`, the context menus, `PALETTE_ONLY`, the keymap's `send:` labels ("Back", "Forward", "Up", "Toggle Hidden Files", "New Terminal Tab", "Prev Tab") and the code-sent "Compress to ZIP…" (refuse, readonly) goes in `ARCHIVE_OK` or a refused list. `src/archivePlace.test.ts` should walk those sources and fail on an unclassified label; its first run prints what's missing.
   - `App.tsx` `onContext`: inside an archive, drop the items in `ARCHIVE_REFUSED` from `CONTEXT_FILE`/`CONTEXT_EMPTY` (items can't be disabled), and show Extract → for a selection there.
2. **Transfers.** Extraction already works from any `runTransfer` call because `copy_path` dispatches. Still needed on the page: `performDrop` (`App.tsx` ~1078) and Paste turn a move from an archive into a copy (the backend refuses the move); a drop or paste onto an archive path is refused with the read-only sentence before `transferDeps.list` fails; `extractQuestion(paths, dst)` asked before drops, Paste, Copy to Other Pane and Extract. A `check` hook at the start of `runTransfer` (`transfer.ts:319`) fed by `transferDeps` was the plan, so all eight call sites get it.
3. **Extract Here / Extract to Folder…** (`handlers/archive.ts`): on a zip file, its root entries; inside an archive, the selection or everything; through `runTransfer(items, dst, "copy", transferDeps)`, `pushTransferUndo`, `reportTransfer`. Inside an archive "Here" is the folder holding it. tar and 7z keep the staging path.
4. **Open** (`openWith.ts` `openFile`, `App.tsx` `onOpen` at ~1191, 1369, 1425, `target.ts:133`, `fileOps.ts:176`, `tools.ts:65`): a zip with the setting "here" → `goTo`; an entry inside one → `archiveReadEntry`, the default app, and a toast that it's a read-only copy whose changes aren't saved into the archive; over the cap, password-protected or a nested archive → say so and offer Extract To…; tar/7z → a choice of Extract Here / Extract To… / default app, with the reason. Setting `openArchives: "here" | "default"` in `TweakState` (`components.tsx`) and Preferences → files. Open With on an archive file is unchanged, so the desktop's archive manager stays listed.
5. **Explicit opens and restore:** `session.ts` `restorePath` with `placeKind(path, false)` (a cloud archive's tab is restored at its holder); `helpers.openTyped`, pin clicks, recents and launch paths with `placeKind(path, true)`. The chooser (`src/chooser/`) keeps `pathKind` and never treats a zip as a place.
6. **Preview and Inspector:** `FilePreview.tsx` (reads near lines 193, 312, 390, 471, 496) shows `readable()`'s error instead of a blank; `Inspector.tsx:54` takes the type from `archiveSummary().mime` and shows count, total size and first entries; neither reads an `entry.cloud` archive until asked. Miller's side columns list through `listPlace`; its preview column never lists an archive.
7. **Drag out** (`App.tsx` `onDragOut` ~1223): `archiveReadEntry` each entry, then `startDragOut(cachePaths, true)`; over the cap, say so.
8. **Copy's feedback** says once that paths inside an archive paste only in glasshouse. Find in Files is refused by the gate; Find File by Name already works through the backend. Reveal in File Manager on an inner path reveals the archive file. A pane banner: read-only, inside which archive, plus the left-out, duplicate and password notes from `TabState.archive`.
9. **Site demo:** `site/demo/mock/backend.ts` has no handlers for the six new commands and the demo's file system holds `photos-2026-10.zip` (`mock/content.ts:207`), so the demo breaks on it until they're added. Then `pnpm site:build` and commit `docs/demo`.
10. **Tests and docs:** vitest (archivePlace, state, open decisions, Inspector, classification); e2e flow 10 in `e2e/smoke.test.mjs` (Enter on a zip, list, into a subfolder, copy a file to the other pane, a refused write command with its sentence); hand checks L21 (`docs/testing/linux.md`) and W21 (`windows.md`); `docs/ARCHITECTURE.md`; decision files `docs/decisions/2026-12-04-archive-open-<topic>.md` (none written yet).
11. Merge `main`, run every check in the worker rules (`cargo test` as `heavy-job -m 5G cargo test -j 2`), move this plan to `completed/`, report.

### The lead's ten points

1. Clipboard keeps inner paths: **backend built**; the one-time wording in Copy's feedback isn't.
2. Only `.zip` is a place: **built** in the backend (`is_zip_name`) and `isZipName`.
3. The chooser: **nothing to change so far** (`path_kind` is untouched; `place_kind` is separate). Check `src/chooser/` doesn't call `listPlace`.
4. The setting and Open With: not built.
5. Cache per process, 0700, lock, sweep of dead ones: **built and tested**. The over-cap sentence exists; the Extract To offer beside it isn't built.
6. Cloud: `place_kind(path, explicit)` and `archive_locate().cloud` **built**; the page side (session restore, Inspector, previews, Miller) isn't.
7. Index limits and zip64: **built and tested**. The Extract To / default app offer when over the limit isn't.
8. A vanished archive: written in `state.ts`, **never run**.
9. Find: name search **built**; the Find in Files refusal is listed, the gate isn't wired.
10. Checks: cargo tests for hostile names and the cap exist; e2e, the classification vitest and L21/W21 don't.

### Learned, and not written elsewhere

- `Cargo.toml` gained `chrono` (clock only). It was already in `Cargo.lock` with those features, but the lock's dependency list for glasshouse changed: run `pnpm notices --check`, and `pnpm notices` with `src/assets/third-party.json` committed if it differs.
- "One dep swapped" (task 42's decision file suggested replacing `deps.copy` in `runTransfer` by an `extractEntry` call): not done that way. `copy_path` itself hands a source inside an archive to `archive_view::extract_path`, so the page's copy is unchanged and Paste, drops, the tray, Cancel, the closing count and Undo/Redo come for free. Say so in the report.
- The zip crate (9.5.1) reports a stored entry longer than its stated size itself ("File is larger than its declared uncompressed size"); our byte count is the net for deflate. It decodes names as UTF-8 when valid, else CP437, and gives DOS local times.
- Not built here (`cfg(windows)`): `make_link`'s Windows branch, the `mark_extracted` (mark of the web) calls, backslash as a separator in entry names, the link target's `/` to `\`. The read-only copy in the cache is marked read-only on unix only.
- Disk was 24 GB free at handoff; the lead asked for no release builds.
- In this worktree agent, Bash refuses compound heredoc commands; edit scripts written to the scratchpad and run with `python3 script.py <worktree>` work, as does `pnpm exec tsc -b` (there is no `npx`).
