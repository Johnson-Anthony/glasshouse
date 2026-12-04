# transfers-and-cloud: a copy or move asks about an entry it can't write

Date: 2026-12-04. Task 42 of `docs/plans/active/survey-3.md`. Code: `src-tauri/src/commands/copy_items.rs` (policy, report, the deciding), `commands/fs_ops.rs` (the walk, `move_path`, `move_back`), `ops.rs` (`Op::ask`, `answer_op`), `winpath.rs` (`name_ok`, `has_windows_names`, `never_holds_links`), `src/itemQuestion.ts` (the dialog), `src/transfer.ts` and `src/transferUi.ts` (the batch, the closing message), `src/undoActions.ts` (undo and redo), `src/dialogs/DialogHost.tsx` (the queue).

## Context
A folder copy stopped at the first entry it couldn't write and removed everything it had copied. One symlink in a project folder going to a FAT stick, one file named `notes: draft.txt` going to an SMB share, or any symlink on Windows without Developer Mode (error 1314) was enough. A move across drives did the same, since it's a copy and a delete. The error named the entry, but the only way on was to remove the entry by hand and start again.

## Decisions

**The copy itself asks, at the entry, and waits.** The alternatives were a scan before the copy (a second walk of the tree, and it can't know what only the attempt tells: whether Windows will make a link, whether a file can be read) and a list of failures at the end (the user can't then choose to copy a link's target, and a move would already have deleted around the holes). So `copy_entry` and `move_entry` take a `Policy` and return a `Report`, and where the policy has no answer the backend sends an `op-ask` event to the window that started the op and blocks on a condvar until `answer_op` arrives or the op is cancelled. The wait has no time limit, since the user may be away. What's copied so far stays.

**Four kinds, each with its own "…all".**
- `link`: the link couldn't be made, or the destination never holds one (FAT, exFAT: not tried at all).
- `name`: the destination has Windows' name rules and the name breaks them. This is checked before writing, because FAT and Win32 change some names without an error (`a.` becomes `a`), and the copy would then hold a file the source doesn't.
- `special`: a named pipe, a socket or a device.
- `error`: any other failure on one entry (unreadable, two names that differ only by case on a drive that doesn't tell them apart).

A full or read-only disk and a cancel are never about one entry, so they end the whole copy as before (`stops_the_copy`).

**The answers: skip, skip all of this kind, cancel; for a link also copy its target, or all targets.** "Copy target" copies what the link points to in its place, a folder with everything in it. It isn't offered when the target is missing, is a folder being copied right now (or one above it), or holds the copy being made: each of those would never end. Under "copy all targets" such a link is skipped and counted. Cancel is the op's cancel: a copy removes the half-made item, as Cancel in the tray does. Closing the dialog with Esc, the × or the backdrop is Cancel too: there's no answer that could be assumed safely, and a question that vanished while the copy went on would be worse.

**The item the user picked asks only about its link and its name.** Its other failures stay in the end-of-batch failure list, as they always were: that list already names the item, and there's nothing else of it to keep.

**A caller that can't ask gets the old behavior.** A copy with no op id, or whose window closed or reloaded (`OpRegistry::orphan_window`, called from `app_windows.rs`), fails on the entry with the entry's own error. A window that goes while its op waits on an answer cancels that op, which would otherwise wait for ever.

**A move leaves a skipped entry where it was.** After the copy, the source is removed except the skipped entries and the folders above them (`remove_moved`). The report's `done` is false only when the picked item itself stayed. A link that was followed, but whose target wasn't copied whole, stays as well.

**Undo undoes exactly what was done; Redo repeats the answers without asking.**
- Copy: undo deletes the copy, as before (the fingerprint check is unchanged).
- Move with entries left behind: undo is the new `move_back(from, to)`, which moves every entry of the moved folder back into the source folder, going into folders that are on both sides, and removes the emptied folders. It replaces nothing: if any entry's old place is taken by something else, it refuses before moving anything.
- Redo passes a policy made from the first run: `link: follow` if any link was followed, and the skipped entries by their source paths (`Policy::paths`). Paths, because "skip" answered one entry at a time is not "skip all": by kind, Redo would skip entries the user never saw a question for. A Redo therefore asks only about entries that weren't there the first time.

**Paste, drops and Copy to / Move to share one path.** All three run through `transferDeps` in `transferUi.ts`, so the question, the count and the undo are the same. Paste Special runs its copy while its own dialog is open, so its questions show over it at once (`askAboutItemOver`).

**The closing message counts what was skipped, by kind, and opens the list.** The toast says, for example, "copied 1 item, copied what 2 links point to, skipped 2 with a name not allowed there"; a move adds "(still where they were)". It stays until its "dismiss" button is pressed, with no timeout (a sticky toast, `DialogHost.tsx`): someone who answers "skip all" early in a long copy and walks away must still find it when they're back. Its "show skipped" button opens an alert with the paths (20 at most, then "…and N more"), as often as it's pressed while the toast is there. A copy or move that skipped nothing keeps the usual toast, which goes by itself. While the op runs, its row in the ops tray shows "skipped N", and "waiting for your answer" while a question is out.

**Dialogs queue.** `DialogHost` showed only the latest dialog and dropped the one before it without resolving its promise. A question that arrives in the middle of a long copy must not replace a prompt the user is typing in, so a dialog opened while another shows now waits its turn; each queued dialog gets a new panel element, so `useDialogPanel` moves the focus to it and a screen reader announces it, and the focus goes back to where it was (the file list) after the last. A question from a copy is marked `unasked`: it also waits for any other dialog panel to close (Preferences, Bulk Rename), and ignores answers for its first half second, so Enter or a click meant for something else doesn't answer it. "skip" is the answer Enter picks, because it changes least.

**Keeping a copied file's or folder's mode and times is best effort.** A file system that can't store them (FAT, a share) used to fail the copy at that step; such an entry is whole, so it now counts as copied.

**Names in the dialog text** go through task 39's helpers, since `main` was merged into the branch: the name and the folder in a question, and each path in the skipped list, through `shownName` (`bidi.ts`), and every dialog's text through `defused` in `DialogHost.tsx`. The backend's own sentence in a question (`message`, an `AppError` text that names the entry) gets `defused` only.

## Linux: which destinations
`Rules::for_dest` reads the file system type of the destination folder from `/proc/self/mounts` (`fs_type_of`): `vfat`, `msdos`, `exfat`, `fuse.exfat` have Windows' names and no links; `cifs`, `smb3`, `smbfs` have Windows' names, and a link is tried (it depends on the server and the mount options). NTFS mounted on Linux takes any name and holds links. On Windows every destination has Windows' names, and a link is always tried: whether it can be made depends on Developer Mode and elevation, which only the attempt tells.

## The end-to-end test's seam
Mounting a FAT image needs root, which a test that CI runs must not use. In a debug build only, `GLASSHOUSE_DEBUG_FS_TYPE=<folder>=<type>` makes `fs_type_of` report `<type>` for paths in `<folder>`. Flow 8 of `e2e/smoke.test.mjs` points it at a folder on `/dev/shm` (another device than the scratch folder, so a move has to copy). Release builds don't read the variable.

## For task 55 (archives open inside glasshouse)
Files taken out of an archive can get the questions, the closing count and undo from this code. What's there, and what a source that isn't a real folder has to bring:

**Today's Extract doesn't reach the questions.** `archive_extract` writes into a staging folder inside the destination, and `handlers/archive.ts` moves the entries in with `runTransfer(items, destDir, "move", transferDeps)`. That gives it the conflict question (skip, replace, keep both) and nothing more: the move is a rename on one volume, which never asks. A name or link the destination can't hold is met by the extractor while it writes the staging folder, and ends in `archive.rs`'s own `Skipped { path, reason }` list (shown by `showLeftOut`) or fails the extraction.

**Backend: a command shaped like `copy_entry`, whose walk calls `Items::decide`.** For zip, which `zip_extract` reads entry by entry in the app:
- Arguments as `copy_entry` has them: `window`, `ops: State<OpRegistry>`, `op_id: Option<String>`, `policy: Option<Policy>`; the `Op` comes from `ops.start(op_id, &window)`, and the command returns `copy_items::Report` (`items.report(done)`). List it in `permissions/app.toml`.
- `Items::new(op, Action::Copy, dst, policy)` reads the destination's rules itself (`Rules::for_dest`). The walk is the extractor's own: `copy_item` in `fs_ops.rs` is private and reads `std::fs`. It repeats that function's order for each entry: the name first (`items.rules.win_names` with `winpath::name_ok`, before anything is written), then a link (`items.rules.no_links`: don't try; otherwise try, and ask when it fails), then anything else that fails. An error for which `stops_the_copy` is true (cancel, disk full, read-only) is returned, never asked about; `op.check_io()` between entries and slices makes Cancel work; `op.set_total` and `op.advance` feed the tray.
- `decide(kind, src, dst, why, can_follow)` never touches the file system through `src`. It uses it as the key for `Policy::paths`, as the question's `path` and as `Skipped::path`. So the source gives each entry one made-up path that's the same on every run: the archive's path joined with the entry's path, with the platform's separator. Pass `can_follow: None`: `Verdict::Follow` carries a real path to copy, which an archive entry doesn't have, and the question then offers skip, skip all and cancel. Not for this source: `followable`, `enter_dir`, `leave_dir` (they `canonicalize`), `keep_in_source` and `staying` (moves).
- A folder that stops partway removes what it made, as `copy_dir` does (`remove_created_tree`, then `items.cleaned_up`).
- The question's `action` is "copy" or "move", so the dialog titles read "can't copy a link" and "can't copy this name". A word of its own for extracting means a new `Action` and a third case in `itemDialog` (`itemQuestion.ts`).
- tar and 7z are extracted by an outside program in one run, which can't stop and ask. For those: extract to a staging folder on a file system that takes every name and link (the cache folder, not the destination), then `copy_path` from there, which asks as any copy does. On Windows the staging folder itself can't hold such names, or links without Developer Mode, so there they stay in the extractor's own list.

**Frontend: `runTransfer` as it is, with one dep swapped.**
- `runTransfer(items, dstDir, "copy", deps)` needs of an item only `path` and `isDir`. It takes the name with `basename` and the folder with `parentPath`, and asks `deps.real` for the folder's real place; when that rejects, the path stays as written. So the made-up paths work as item paths; leave `real` out of the deps for them.
- `deps.copy` is the only part that reads the source: `(src, dst, policy) => runOp(label, track => extractEntry(src, dst, track(), policy), "bytes", askAboutItem)`. `runOp` and `askAboutItem` are exported; `list`, `ask`, `trash` and `windows` come from `transferDeps`. The conflict question, the policy passed from item to item, and Cancel stopping the rest are `runTransfer`'s.
- The closing count: `reportTransfer(res, "copy")` gives the toast and "show skipped". Use "copy" even if a staging folder is moved from: a move's wording says the skipped entries are "still where they were", which for an extraction should be the copy's "the originals are untouched". The verbs are "copied" and "moved" (`summarize` in `transfer.ts`); "extracted" would be a third.
- Undo: `pushTransferUndo` won't do, because its Redo calls `copyEntry` on the source path. Build the entry as `pushExtractUndo` does: `madeUndo(label, dsts, remake, { verb: "extracted" })`, where `remake` runs the extraction again for each `DoneItem` with `redoPolicy(item)`, which is the skipped entries by path. That's why the made-up paths have to be the same on both runs. Undo itself (delete what was made, refused once it has changed) needs nothing new.

## Known limits
- A move in which a link to a folder was followed and something inside the target was skipped can't be undone with Undo: the link stayed in the source under the name the copy has, so `move_back` finds the place taken and refuses, saying so. The copy and the source are both intact.
- Undo of a move that followed a link brings back the copy of the target, not the link (the link itself went with the move).
- The list of skipped paths is reachable from the closing toast until that's dismissed; it isn't kept anywhere after, or when the app is closed.
- A toast's buttons ("show skipped", "dismiss") can't be reached with Tab, which cycles the panes, as F6 does. That was so before for "show skipped" and for the update toast's "what's new"; a toast that stays makes it matter more.
- The name rules are checked for the destination folder's file system, not for each folder below it: a mount inside the tree being written to isn't looked for.
- Windows-only paths (error 1314 from `CreateSymbolicLinkW`, names from an ext4 drive mounted in WSL or a network share) weren't run here; see hand checks W19 in `docs/testing/windows.md`.
