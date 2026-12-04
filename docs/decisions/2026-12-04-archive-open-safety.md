# archive-open: reading zips safely

Date: 2026-12-04. Task 55 of `docs/plans/active/survey-3.md`. Code: `src-tauri/src/commands/archive_view.rs`, tests in `archive_view_tests.rs`.

## Decisions

**The index comes from the central directory only** (`ZipArchive::metadata()`); no entry's data or local header is read to list. It's kept for the last four archives, checked against the file's size and modification time. Above 500,000 entries, or 64 MiB of central directory, the archive isn't listed: the message offers Extract To… (the staging extraction) or the default app. Zip64 is read (tested). A 100,000-entry zip (12.8 MB) lists in about half a second the first time; folder listings after that take microseconds.

**Names.** UTF-8 when the bytes are valid UTF-8 (or the flag says so), else CP437, as the zip format says. `\` is a separator on Windows only. Entries that are absolute, carry a drive letter, climb with `..`, or hold a NUL are left out and counted; the pane's line and the Inspector say how many. When two entries have one name, one is listed, and the line says so. Folders that only appear inside entry names are listed as folders.

**Writing entries out.** An entry may not write more bytes than the archive states (the zip crate checks stored entries; our count checks deflated ones), so a lying size can't fill the disk. Links inside an archive are made last, only when their target stays inside what's being extracted; any other link gets the copy's link question (skip, skip all, cancel). Encrypted entries are listed and counted; reading or extracting one is the "error" question with "it's protected with a password, which glasshouse can't open". On Windows, extracted files carry the archive's mark of the web, as Explorer does.

**The cache** for opened entries is `<cache dir>/<APP_ID>/archive-open/<pid>-<n>/`, one folder per process, mode 0700, holding a `.lock` the process keeps locked. It's removed when the process quits; at start, folders whose lock can be taken (their process is gone) are removed. One entry may take at most 256 MiB, and the cache keeps at most 1 GiB, dropping the oldest copies. A copy is made read-only on Linux (not on Windows, where a read-only file can keep its folder from being removed).

**Cloud files** (`cloud.rs`): an archive whose file may have to be downloaded is read only on an explicit open (Enter, double-click, a pin, a typed path). Session restore puts such a tab on the folder that holds the archive; Miller's selection, the Inspector, previews and tag pruning don't read it.
