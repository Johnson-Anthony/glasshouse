# Task 25: folder-size

Spec (survey-2 §25): Properties shows "—" for a folder's size, and nothing can add one up. Add a cancellable folder-size op through the op-progress tray. Notes from earlier tasks: sizes come from metadata and never open files; on a Linux cloud mount each stat is a network call, so the walk has a cancel and never starts by itself on a cloud place; sizes inside a zip come from its index (`archive_measure`); sizes are shown only through `formatSize`; long work goes through `ops.rs` and the tray.

## Design
- **Backend** `commands/folder_size.rs`, a new module: `folder_size(paths, cloud, op_id) -> FolderSize { files, folders, links, bytes, on_disk, unreadable, cloud_left, other_drives }`.
  - Walks with `read_dir` and each entry's own metadata (`DirEntry::metadata`: lstat on Unix, the enumeration's find data on Windows). Opens no file. Follows no link (a link counts as a link; a junction is a link on Windows). The root itself is followed if it is a link.
  - Stays on the root's file system on Unix (a mount point inside is counted in `other_drives`, not entered): `/` doesn't walk `/proc`, and home doesn't walk an rclone mount inside it.
  - Unix: a file with several hard links adds its bytes once (by device and inode); `on_disk` is the allocated blocks. Windows: `on_disk` is `None` (the enumeration doesn't give it, and asking per file is a call per file).
  - Cloud: with `cloud == false`, a cloud folder is not entered (`cloud_left`): Linux, a folder on a cloud mount (`CloudMounts::holds`); Windows, a folder with the recall or offline attributes. A root on a cloud place gives `cloud_left = 1` and no walk. With `cloud == true` it walks them (the user asked).
  - A path inside a zip is measured from the archive's index (`archive_view::locate` + the index's `measure`), never by stat.
  - Progress: `done` = bytes counted so far, `note` = "N files"; cancel through `cancel_op`.
  - Registered in `lib.rs` and in `permissions/app.toml` (files-read).
- **Frontend**
  - `api.ts` `folderSize`; `src/folderSize.ts`: the call through `runOp` ("adding up <name>"), and the text for a result (`folderSizeText`: size, exact bytes, counts, what wasn't counted) through `formatSize`/`formatCount`/`count`.
  - Properties: a folder's size row counts on open (tray op, live bytes so far in the row), unless the folder is a cloud place: then a "count (on a cloud mount…)" button. Closing the dialog cancels. A result with cloud folders left offers "count those too". An "on disk" row when known.
  - Inspector: a folder's size row gets a "count" button (no automatic walk while arrowing through folders).
  - Demo mock: a `folder_size` handler.
- **Tests:** cargo (counts, links not followed, hard links once, unreadable folder, cancel, zip inner path, cloud root left alone with fake mounts); vitest (result text, the Properties flow logic); e2e flow 12 (Properties on a fixture folder shows its total and counts).
- **Docs:** decision `docs/decisions/2026-12-04-folder-size-walk.md`; ARCHITECTURE; hand checks L24, W24.

## Status
- [x] plan committed
- [x] backend + cargo tests (13 in `folder_size_tests.rs`)
- [x] frontend + vitest (`FolderSizeValue.dom.test.tsx`, 12)
- [x] demo mock (`folder_size` handler, checked in `mock.test.ts`), site build
- [x] e2e flow 12
- [x] decision, ARCHITECTURE, hand checks L24 and W24
- [x] found on the way: Alt+Enter with the file list focused opened the focused row instead of Properties (FilePane took every Enter); fixed, with a vitest and e2e flow 12 using it
- [x] final checks (after merging main at afd4f77): pnpm build, pnpm test 1610 passed / 2 skipped, check:wiring 0 findings, notices up to date, site:build, site:capture check 25 PASS, clippy -D warnings clean, cargo test 635 passed / 6 ignored, debug build, pnpm e2e 21 of 21
- [x] after merging main again at 23ea3ac (Rust only): clippy clean, debug build, pnpm e2e 21 of 21, cargo test 635 passed in most runs. main's `archive_view::tests::going_between_folders_reads_the_archive_once_until_it_changes` still fails now and then ("the index was read again"): 1 of 40 runs with this branch's tests skipped, 2 of 40 with them, so it isn't this branch's
- [x] after merging main at 86afe5e (a11y-rest; frontend only): pnpm build, pnpm test 1652 passed / 2 skipped, check:wiring 0, notices up to date, demo rebuilt, site:capture check 25 PASS, debug build, pnpm e2e 21 of 21
- [x] handoff: done

Not built: the Windows branches compile only on CI; they were type-checked through a scratch crate (`--target x86_64-pc-windows-msvc`). Left for later (in the decision): a "Folder Size" menu command for several selected folders, parallel walkers.
