# transfers-and-cloud (task 42)

Branch `claude/transfers-and-cloud`, from local `main` at 8131b85. Backlog: `survey-3.md`, section 42.

## What changes for users
1. **A folder copy no longer dies on one item.** When an entry can't be written where it's going (a link the drive can't hold, a name it can't hold, a named pipe, a file that can't be read), the copy stops at that entry and asks: Skip, Skip all, Cancel, and for a link also "copy what it points to" (once, or for all links). What's already copied stays. Cancel removes the copy, as Cancel in the tray does.
2. **A move across drives asks the same way,** and a skipped item stays where it was: the source folder keeps only what wasn't moved.
3. **Undo undoes what happened.** A copy with skips: the copy is deleted. A move with skips: what moved goes back into the source folder, next to what stayed. Redo repeats the same choices without asking.
4. **Cloud files are marked and left alone.** A row whose content isn't on this device gets a cloud mark (read to screen readers). Previews, Find in Files and Find & Replace don't read such a file unless the user asks for it.

## Design (details in the decision files)
**The question is asked by the copy itself, where it fails.** `copy_entry` and `move_entry` take a policy (what "…all" answers have settled) and return a report (what was skipped, how many links were followed, the policy as it ended). On an entry the policy doesn't cover, the backend sends `op-ask` to the window that started the op and waits for `answer_op` (or a cancel; a window that closes or reloads cancels its waiting ops). A call with no op id can't ask and fails as before, so undo/redo and other callers never block.

- Kinds: `link` (couldn't be made, or the file system never holds links), `name` (the target has Windows' name rules and the name breaks them: checked before writing, because FAT and Win32 change some names silently), `special` (pipe, socket, device), `error` (anything else on one entry). Disk full and a cancel still stop the whole copy.
- The top item asks only for `link` and `name`; its other errors stay in the end-of-batch failure list, as today.
- Following a link copies its target; a link that points back into what's being copied, or at something missing, can only be skipped.
- Name rules: `winpath.rs` gets the rest of task 34's rules (`name_ok`, `has_windows_names`), mirrored from `winNames.ts` with the same test vectors. The dialog's wording comes from `windowsNameProblem`.
- Keeping a copied file's or folder's mode becomes best effort (a file system that can't store it no longer fails the copy).
- Partial move: after the copy, the source is deleted except the skipped entries and the folders above them. Undo uses a new `move_back` command: every entry of the moved folder goes back into the source folder, never replacing anything (checked before anything moves).
- Dialogs queue: `DialogHost` showed only the latest dialog and dropped the one before it without resolving it. A question that arrives during a long copy must not replace a prompt the user is typing in, so a dialog opened while another shows now waits its turn.

**Cloud flag.** `FileEntry.cloud`.
- Windows: `FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS | RECALL_ON_OPEN | OFFLINE` from the directory enumeration (no file is opened). Pure function `cloud::attrs_cloud`, tested everywhere.
- Linux: the listing's folder is on a cloud mount (`fuse.rclone`, `fuse.onedriver`, `fuse.gvfsd-fuse` and a short list of the same kind), read from the mount table once per listing; every non-folder entry there is flagged. Per-file state isn't asked for (it would need a call per file, or reading it).
- Find in Files skips flagged files and says how many, with "search them too". Find & Replace lists them as left alone. Hashes are only ever computed for files the user picked, so they stay as they are.

## Files
- Rust: `ops.rs` (ask/answer), `commands/fs_ops.rs` (the walk, move, `move_back`), new `commands/copy_items.rs` (policy, report, kinds, the rules for a destination), `winpath.rs` (name rules), new `cloud.rs`, `commands/listing.rs`, `commands/search.rs`, `commands/replace.rs`, `commands/system.rs` (fs type helper, debug-only override for e2e), `app_windows.rs` (cancel a closed window's waiting ops), `lib.rs`, `permissions/app.toml`.
- Frontend: `api.ts`, `ops.ts`, `opStore.ts`, `transfer.ts`, `transferUi.ts`, `undoActions.ts`, `tags.ts`, `dialogs/DialogHost.tsx`, `dialogs/PasteSpecial.tsx`, `rows.ts`, `data.ts`, `components.tsx` (CloudMark), `preview/FilePreview.tsx`, `App.tsx` (find panel note), `styles/app.css`, the demo mock.
- Tests: cargo (walk with skips, follow, cycles, partial move and `move_back`, ask/answer/cancel, name rules, cloud attrs and mounts, search skip), vitest (transfer results and summary, undo of partial moves, dialog queue, cloud mark and row name, preview gate, re-render count), e2e flow 8 (below).
- Docs: ARCHITECTURE, two decision files, `docs/testing/windows.md` and `linux.md`.

## e2e flow 8 (Linux; flow 7 when planned, before task 41's devices flow took the number)
A folder holding a file, a subfolder, two symlinks (to a file and to a folder) and two names FAT can't hold. The destination is a folder on another device (`/dev/shm`), which the debug build is told to treat as FAT (`GLASSHOUSE_DEBUG_FS_TYPE=<dir>=vfat`, read only with `debug_assertions`). No mount, no sudo.
- Copy and paste: four questions; "copy target" for each link, Skip for each name. On disk: each link is a file or folder with the target's content, the bad names are absent, the rest is there. The toast counts them and its "show skipped" lists the paths. Undo removes the copy.
- Cut and paste: "skip all" twice, so two questions. The destination has the rest; the source folder holds exactly the links and the bad names. Undo puts everything back and removes the destination folder; Redo moves the same entries and asks nothing.

## Steps
1. Backend: name rules, `copy_items.rs`, ask/answer in `ops.rs`, the walk, move and `move_back`, tests.
2. Frontend: api, ops, transfer, the dialog, undo, tags, DialogHost queue, tests.
3. Cloud: backend flag and skips, frontend mark, preview gate, find note, tests.
4. e2e flow, docs, decisions, checks, handoff.

## Conditions from the lead (2026-11-23, with the plan's approval)
1. A copy or move that skipped anything ends by saying so: the count per kind, a way to see the skipped paths (capped, "and N more"), and for a move that they're still in the source. The ops tray shows the count while it runs.
2. GVfs is not all cloud: `fuse.gvfsd-fuse` is one mount whose first folder names the backend. Flag `google-drive:`, `onedrive:`, `dav:`, `davs:`; leave `smb-share:`, `sftp:`, `mtp:` and other LAN or device backends alone. rclone and onedriver mounts are flagged whole.
3. Wording true on each platform: "not downloaded" on Windows (known per file); on Linux only the mount is known ("on a cloud mount; may need downloading"), in the row's accessible name too.
4. The dialog queue keeps a11y's focus rules (`useDialogPanel`): the next queued dialog takes the focus when one closes, the focus ends in the file list after the last, and a question that arrives while the user types in another dialog waits its turn. A test in the style of `a11y.dom.test.tsx`.

For the report: how tasks 51 (thumbnails) and 25 (folder size) should use the cloud flag; names go into new dialog text the way the existing confirm dialogs put them (task 39 reconciles).

## Status
**Done, 2026-12-04.** Branch `claude/transfers-and-cloud`, from `main` at 8131b85.

- 2026-11-23: plan written and approved with the four conditions above; backend step started. Stopped by a usage limit with nothing committed.
- 2026-12-03: step 1 (backend): name rules in `winpath.rs`, `commands/copy_items.rs`, ask/answer in `ops.rs`, the walk, the partial move and `move_back` in `fs_ops.rs`, the fs-type helper and its debug override in `system.rs`. Redo passes the entries skipped one at a time by path (`Policy::paths`), so it repeats the choices exactly.
- 2026-12-04: step 2 (frontend: the question in the choice dialog, the dialog queue and `unasked`, the closing count and its list, undo of a partial move, the tray's note and "waiting for your answer"), step 3 (the cloud flag in listings and searches, the mark, the preview that waits, the counts in Find in Files and Find & Replace), step 4 (e2e flow 8, the two decision files, ARCHITECTURE, hand checks W19, W20, L19, L20).

- 2026-12-04, after `main` moved to c2dd4c7 (devices and locale-and-names merged): `main` merged into the branch, on the lead's word. What changed here for it: counts go through `locale.ts` (`count`, `formatCount`: "2 links", "skipped 2 items", the tray's note), names and paths in the question and in the skipped list through `shownName` (`bidi.ts`), and every dialog's text through main's `defused`, kept alongside the queue in `DialogHost.tsx`. `cloud.rs` no longer parses the mount table itself: it takes mount points and types, and reads `/proc/self/mountinfo` with the devices list's `parse_mountinfo`. The e2e flow is flow 8 (flow 7 is the devices flow), and the hand checks are W19, W20, L19 and L20.

- 2026-12-04, later: `main` merged again at 28f3642 (the list-gap fix in `paneWindow.ts`, task 55 in the backlog); no conflict, no Rust change. The frontend, e2e and site checks were run again on that tree and the demo rebuilt.

- 2026-12-04, after the merge into `main` (4ecd930), on the lead's word: the closing message of a copy or move that skipped something stays until it's dismissed (it went after 15 seconds), and "show skipped" works for as long as it's there. Frontend only: `sticky` toasts in `DialogHost.tsx`, `reportTransfer`, `transferUi.dom.test.tsx`. Checks: `pnpm build`, vitest, `site:build`, `site:capture check`; no Rust build and no e2e run, since nothing under `src-tauri` changed and the lead asked for none.

**The lead's conditions:** 1 (count per kind, the list from the toast, "still where they were", the tray's "skipped N"): `transfer.ts` `summarize`/`leftDetails`, `transferUi.ts` `reportTransfer`, `OpsTray.tsx`. 2 (GVfs by backend): `cloud.rs` `GVFS_CLOUD`, with the list and the reasons in the cloud-flag decision. 3 (wording per platform): `src/cloud.ts`, in the row's name through `CloudMark`. 4 (the queue keeps the focus rules): `dialogs/queue.dom.test.tsx`.

**Checks**, on the tree merged with `main` at 28f3642 (Rust on the tree merged at c2dd4c7; nothing in `src-tauri` changed between them): clippy with `-D warnings` clean; cargo test 556 passed, 6 ignored; `pnpm build` ok; vitest 102 files, 1485 passed, 2 skipped; `check:wiring` 0 problems; `notices --check` up to date; debug build ok; e2e 15 of 15; `site:build` ok; `site:capture check` 25 pass; `site:capture a11y` 26 pass.

**Not built or run:** anything on Windows. `cloud.rs`, `winpath.rs` and `remove_non_folder` pass clippy for `x86_64-pc-windows-msvc` in a scratch crate; the rest of the `cfg(windows)` code (links that need Developer Mode, the name check on every destination, the attributes from a real OneDrive folder) is first compiled by Windows CI and first run by hand checks W19 and W20. No real FAT drive, SMB share or cloud mount on Linux (L19, L20).

**Left for others:**
- Task 25 (folder size) and task 51 (thumbnails): how to use the cloud flag is in the cloud-flag decision's "For other tasks".
- Task 39 (names in dialog text): the question and the skipped list show names through `shownName`, and every dialog through `defused`. The backend's sentence in a question (`message`) gets `defused` only.
- Task 55 (archives open inside glasshouse): what an extraction needs from `copy_items.rs` and `runTransfer` to reuse the questions, the closing count and undo is in the item-questions decision's "For task 55".
- Known limits are listed at the end of each decision file. The two most likely to be met: Undo refuses a move in which a followed folder link's target had skips, and a toast's buttons can't be reached with Tab.
