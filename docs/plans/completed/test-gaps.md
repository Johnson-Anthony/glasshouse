# test-gaps (task 26)

Spec: `docs/plans/active/survey-2.md` §26, and the "(for 26)" lines in survey-2 and survey-3. The release needs CI to be trustworthy, so tests that fail now and then come first.

## 1. Tests that fail now and then
Each one is fixed at its cause, in the test or in the code when the test found a real race. No retries, no longer timeouts.

| Test | Cause | Fix |
|---|---|---|
| `archive_view::tests::going_between_folders_reads_the_archive_once_until_it_changes` | `names_in_an_old_code_page_and_invalid_utf8_get_one_stable_name` clears the whole shared index cache (`lock(&CACHE).clear()`). When it runs between this test's two reads, the index is read again. | That test forgets only its own archive's index. |
| `launch::tests::run_capped_kills_the_whole_tree_at_the_timeout` | `testing::process_alive` took only Z (zombie) as dead. While the orphan's reaper reaps it, `/proc/<pid>/stat` shows X for a moment before the entry goes (a C probe saw X in 934 of 3000 reaps). The test saw Z, left its wait loop, then its final check saw X: "outlived the timeout", though the process was gone microseconds later (every reproduced failure's diagnostic read of /proc found nothing). The failing run took 3.3 s, less than the test's 5 s wait, which is what gave it away. | `process_alive` counts Z and X as gone. |
| `ops::tests::a_window_that_goes_cancels_its_waiting_ops_and_silences_the_rest` | Fixed by the lead before this task (mark all, then wake). | Confirmed: 0 failures in 400 runs. |
| Windows e2e clipboard flow, then the menu flow | The app opened the clipboard for no window (`OpenClipboard(NULL)`). Such an open doesn't keep out another opener that gives no window either, so the test's PowerShell read, made while Copy was writing, took the clipboard in the middle of the write. The files went on without "Preferred DropEffect", the rest of the write failed with "Thread does not have a clipboard open", and a "copy failed" alert stayed open, which blocked Ctrl+Shift+C and then the next flow's Ctrl+L. A real bug: a clipboard manager can do the same. | `win32.rs` opens the clipboard for a message-only window of its own. Type-checked here through a scratch crate; the e2e run at `a95ab7f` on main (after the first merge) passed on windows-latest with both flows. |
| e2e: a key sent right after a click | Enter, F2, Ctrl+X, Ctrl+C or Delete pressed before the page drew the click's selection acts on the old selection. Flow 6's "folder to open after Enter" failure is this. | `selectRow` clicks a row and waits for it to be the pane's only selected row; every click-then-key step uses it. |
| e2e: a failed flow breaks the next | Flows start from what the last one left. | Each flow starts by closing extra windows, menus, prompts and dialogs, and a split (`toKnownState`). A deliberate failure left a second window, a split and Properties open, and every later flow still passed. |

## 2. The spec's gaps (survey-2 §26)
- `create_symlink`, `create_hard_link`, `change_owner`: new tests in `fs_ops_tests.rs` (links point where asked, never replace a name, report both paths; `change_owner` takes numeric ids only and says so for the rest; Windows says it isn't supported).
- `set_permissions` and `write_text` with overwrite already had tests (`fs_ops_tests.rs`, `fs_ops.rs`).
- A copy failing partway: covered by `failed_folder_copy_leaves_nothing_behind` and the `copy_items` tests.
- A delete or trash batch that partly fails: `src/handlers/removeBatch.test.ts` (the alert's title and lines, Undo restores only what moved, a permanent delete stays irreversible).

## 3. The "(for 26)" notes
- e2e flow 14 checks the date column under `LC_TIME=de_DE.UTF-8` (Linux; CI installs the locale; skipped where it isn't installed, as on this machine, unless `E2E_LC_TIME` names one).
- The demo still has no file with a direction control and no `system_locale`. Adding them changes the demo and every captured picture, so it's left as a follow-up; vitest covers the marks and the locale formats.

## Status
- Done. Commits on `claude/test-gaps`; the clipboard fix and the known-state step were merged to main ahead of the rest (`7ba6c28`).
- Repeat runs, after the fixes:
  - cargo, full suite: before the fixes, 2 failures in 100 runs (one of each). With the archive fix: 120 runs alone and 200 with two at once, 0 failures. With both fixes: 61 runs, 0 failures.
  - The `run_capped` tests, eight loops at once: 5 failures in 1200 runs with the old `process_alive`, 0 in 2400 with the new one.
  - The ops test: 0 failures in 400 runs.
  - vitest: 5 runs, 0 failures.
  - e2e: 5 runs on the final code, 0 failures (22 pass; flow 14 skips here, where de_DE isn't installed). Before that: 2 green runs after the first merge of main, one with `E2E_LC_TIME=de_DE.UTF-8` where flow 14 ran and passed, and one with a deliberately failing flow where every later flow passed.
- After main's `c29f679` (the nightly matrix) was merged: flow 14 fails on a missing locale only where `E2E_NEED_LOCALE` is set (e2e.yml), because the nightly legs don't install de_DE. Then 2 more e2e runs, and one with `E2E_LC_TIME=de_DE.UTF-8 E2E_NEED_LOCALE=1` (23 pass, flow 14 included).
- Main merged once more at `713c9c1` (small-fixes); 2 more e2e runs after it, 0 failures.
- Checks on the final, merged code: `pnpm build`, `pnpm test`, `pnpm check:wiring`, `pnpm notices --check`, `actionlint`, `pnpm site:build` (the demo rebuilt and committed), `pnpm site:capture check`, clippy with `-D warnings`, `cargo test`, the debug build and `pnpm e2e` all pass.
- Not run here: anything Windows. `win32.rs` was only type-checked; the Windows hard-link and `change_owner` tests run first on CI.
- Follow-ups: the demo file with a direction control and a `system_locale` capture; a hand check of the date column under a non-default Windows regional format.
