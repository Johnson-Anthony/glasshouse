# archive-open: what works inside an archive, and how files come out

Date: 2026-12-04. Task 55 of `docs/plans/active/survey-3.md`. Code: `src/archivePlace.ts` (`ARCHIVE_REFUSED`, `ARCHIVE_OK`, `refusalText`, `withoutRefused`, `extractQuestion`), `src/handlers/archiveGate.ts`, `src/transfer.ts` (`TransferDeps.check`, `TransferResult.op`), `src/transferUi.ts` (`checkArchives`), `src/handlers/archive.ts` (`extractItems`), `src/openWith.ts`, `src-tauri/src/commands/archive_view.rs` (`extract_path`, `read_entry`), `commands/fs_ops.rs` (`copy_path` hands archive sources over).

## Decisions

**Every command is classified, and a gate refuses the ones that can't work.** `ARCHIVE_REFUSED` holds the commands with their reason: they'd write there ("readonly"), hand the file itself to another program ("extract": VS Code, Choose App…, Custom Command…, Copy as Command), use git, tags, or Find in Files. `ARCHIVE_OK` holds the rest. `archivePlace.test.ts` collects every label the menus, context menus, palette, keymap and code send, and fails on one in neither list, so a new command can't reach an archive unconsidered. The gate runs first in `COMMAND_CHAIN` and is synchronous, like the handlers after it; it goes by the tab's listing or, for a sidebar or breadcrumb row, by the archives the window has seen. A pinned zip itself is a real file and can be renamed or trashed. The context menus inside an archive leave the refused items out (an item can't be shown disabled), and Ctrl+Shift+F says Find in Files doesn't look inside archives.

**Extraction is the copy.** `copy_path` hands a source inside an archive to `archive_view::extract_path`, which walks the index as `copy_item` walks a folder and asks the same per-entry questions (`Items::decide`). So Paste, drops, Copy to Other Pane, Extract Here and Extract to Folder… all go through `runTransfer`, with its conflict question, the tray's progress and Cancel, the closing message, and Undo and Redo. Task 42's suggestion was to swap one dependency in `runTransfer` for an extract call; dispatching in the backend instead left the page's copy unchanged.

**Around the copy, one check** (`TransferDeps.check`, `checkArchives`): nothing goes into an archive (a drop on a tab inside one, a paste there), with the read-only sentence; a move out of an archive becomes a copy, because the archive keeps its files, and the result says so (`TransferResult.op`) so Undo deletes the copies instead of moving them back; an extraction over 1 GB, or bigger than the free space where it's going, is asked about first.

**Extract on a zip** copies its root entries; inside an archive, the selection or everything in the folder shown, into the folder holding the archive ("Here") or a new folder there. A folder made for it goes again with Undo, if it's empty. tar and 7z keep the staging extraction, and so does a zip glasshouse can't index (too many entries).

**Opening a file inside** copies that entry alone to the cache and opens the copy with its default app; a toast says it's a read-only copy whose changes aren't saved into the archive. Over the 256 MiB cap, it says so and offers Extract To…. The preview, Quick Look, checksums and diff read the same copy (`readable()` in `api.ts`).

**The clipboard keeps the paths inside the archive**, which only glasshouse can paste. Copy says so the first time in a window. Real files on the clipboard for other apps are after the release. Cut is refused. Dragging out to another app copies the entries to the cache first and drags those, as a copy.

**The Inspector** shows a zip's entry count, folders, unpacked size and first entries, and its type from its first bytes (`application/zip`), instead of a hex dump; the preview pane shows the first entries. A cloud-flagged archive is read only when asked (the Inspector's "read it"), or when it's opened.

**Find File by Name** inside an archive searches the index's names. Find in Files is refused.

**Not built, after the release:** real files on the clipboard for other apps; listing tar.gz, tar.zst and 7z in place; passwords for encrypted entries; writing into an archive.
