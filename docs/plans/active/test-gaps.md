# test-gaps (task 26)

Spec: `docs/plans/active/survey-2.md` §26, and the "(for 26)" lines in survey-2 and survey-3. The release needs CI to be trustworthy, so tests that fail now and then come first.

## 1. Tests that fail now and then
Each one is fixed at its cause, in the test or in the code when the test found a real race. No retries, no longer timeouts.

| Test | Cause | Fix |
|---|---|---|
| `archive_view::tests::going_between_folders_reads_the_archive_once_until_it_changes` | `names_in_an_old_code_page_and_invalid_utf8_get_one_stable_name` clears the whole shared index cache (`lock(&CACHE).clear()`). When it runs between this test's two reads, the index is read again. | That test forgets only its own archive's index. |
| `launch::tests::run_capped_kills_the_whole_tree_at_the_timeout` | To find under load (repeat runs with the machine busy). | |
| `ops::tests::a_window_that_goes_cancels_its_waiting_ops_and_silences_the_rest` | Fixed by the lead (mark all, then wake). Confirm with a few hundred runs. | |
| Windows e2e clipboard flow, then the menu flow | The app opened the clipboard for no window (`OpenClipboard(NULL)`). Such an open doesn't keep out another opener that gives no window either, so the test's PowerShell read, made while Copy was writing, took the clipboard in the middle of the write. The files went on without "Preferred DropEffect", the rest of the write failed with "Thread does not have a clipboard open", and a "copy failed" alert stayed open, which blocked Ctrl+Shift+C and then the next flow's Ctrl+L. A real bug: a clipboard manager can do the same. | `win32.rs` opens the clipboard for a message-only window of its own. Type-checked here through a scratch crate; CI's Windows jobs are its first build. |
| e2e: a key sent right after a click | Enter, F2, Ctrl+X, Ctrl+C or Delete pressed before the page drew the click's selection acts on the old selection. Flow 6's "folder to open after Enter" failure is this. | One helper clicks a row and waits for it to be selected; every click-then-key step uses it. |
| e2e: a failed flow breaks the next | Flows start from what the last one left. | Each flow starts by closing extra windows, menus, prompts and dialogs (`toKnownState`). |

Then: 10+ full `cargo test` runs (some with the machine busy), 5 `pnpm test`, 5 `pnpm e2e`, with every failure and its cause in the report.

## 2. The spec's gaps (survey-2 §26)
- Rust commands with no test: `create_symlink`, `create_hard_link`, `change_owner`; `set_permissions` and `write_text` with overwrite already have some (check, add what's missing).
- Failure paths: a copy failing partway, a delete batch that partly fails (task 8 added tests; check them and add what's missing).

## 3. The "(for 26)" notes
- No e2e flow checks the date format under a set `LC_TIME`.
- The demo has no file with a direction control and no `system_locale`, so no capture covers the mark or a non-ISO date column.

Anything the size of its own task goes in the report instead.

## Status
- Plan written.
