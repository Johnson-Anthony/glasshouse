# e2e-core-flows (task 44)

The spec is "44. e2e-core-flows" in `docs/plans/active/survey-3.md`, with the "Found by tasks" lines that name 44. The suite's rules are in "End-to-end tests" in `docs/ARCHITECTURE.md` (task 26): every flow starts from `toKnownState`, `selectRow` before a key that acts on the selection, a wait for the focus after Ctrl+F6, and each flow makes the state it needs.

## Goal
E2e flows for what a release must not break, most of all where data can be lost. Each one checks the disk, not only the window, and runs on Linux (Xvfb) and is written to run on Windows (windows-latest is its first Windows run).

## Flows (numbered from 15, in `e2e/smoke.test.mjs`, before "no uncaught errors")
15. **New, rename and undo:** New Folder and New Text File by their prompts, Rename (F2), each checked on disk, then Undo and Redo of the rename.
16. **Copy and move onto taken names, and to another drive:** a paste onto a taken name asks; "keep both" makes a "(copy)", "replace" puts the old file in the trash and Undo brings it back with its old contents; a cut pasted onto another drive (Linux: a `/dev/shm` folder when that's another device; Windows: `D:\` when the runner has one) moves, and Undo moves it back.
17. **Trash and Restore:** Move to Trash puts the file in the scratch `XDG_DATA_HOME/Trash` (Linux) or the Recycle Bin (Windows); Go → Trash lists it with its folder; Restore puts it back with its contents; Undo of the restore trashes it again.
18. **The terminal:** the drawer (Ctrl+`) opens a shell in the pane's folder (bash on Linux, the default ConPTY shell on Windows); a typed command writes a file there, which the list shows.
19. **Git on a fixture repo:** the branch in the breadcrumb, the status column (modified, untracked), Git → Stage Selected and Unstage Selected, checked with `git status --porcelain`.
20. **Menus, the palette, Preferences and zoom:** a menu opened and run by keys alone, a palette command, a setting changed in Preferences and applied, Zoom In and Reset Zoom.
21. **Search:** the folder filter narrows and clears; Find in Files finds a file by its contents.
22. **Open With:** Linux: a scratch `.desktop` entry, picked from Open With, starts with the file. Windows: Notepad from Open With, seen by its command line, then closed.
23. **A restart:** tabs, a split and a setting, then the app closed and started again on the same scratch profile (a new WebDriver session through the same tauri-driver); the window comes back with the same tabs, split and folders. The setting is checked on Linux only: on Windows msedgedriver gives each session a new WebView2 profile, where localStorage starts empty.

Flows 15 to 22 each work in a folder of their own under the scratch folder (Windows: names with the run's id, since the runner's profile is shared). Flow 23 runs last before "no uncaught errors", which then checks the restarted window; the first window's errors are checked before the restart.

## Rules kept
- Poll with `waitFor`; no sleeps. Unique names. Every new flow keeps to the in-app clipboard (no `osClipboard`), so the Wayland legs of the nightly matrix need no new skip.
- A real app bug: a reproduction, a small fix with a unit test, or a report to the lead and a skipped step with its reason.
- The suite stays near a minute locally.

## Checks
`pnpm e2e` ten times in a row (count and time per run), `pnpm build`, `pnpm test`, `actionlint` if a workflow changes. ARCHITECTURE's e2e section lists the flows.

## What the flows found
No app bug that loses or changes data. Three things that look like bugs and aren't, now written into the flows:
- **Replace, then Undo, leaves the old file in the trash.** By the paste policy (`docs/decisions/2026-11-08-paste-conflicts-policy.md`): Undo takes the new file away, and the old one is restored from the trash. Flow 16 checks exactly that.
- **A restore from the trash leaves an empty file for a moment.** The trash crate's `restore_all` claims the original name with an empty file, then renames the trashed file over it. The flows wait for the contents, not the name. If that rename failed, an empty file would be left at the original path while the real one stays in the trash; nothing is lost, but it's worth knowing.
- **Menus with a list they load as they open reuse nodes.** `MenuList` keys its items by position, so when Go's SSH hosts (or Bookmarks', or Terminal's profiles) arrive, the node that showed Trash shows Previous Location. A person clicks what's under the pointer, so this only bites a test that finds an item at once; the flows run such items through the palette. A keyboard user's highlight is by position too, so it can move to the next item if the list arrives while they're in the menu; keys by label would fix the node reuse but not that.

Two test hazards, fixed in the test: a submenu that opens under the resting pointer takes the highlight from the keys (flow 20 moves the pointer to the status bar first), and a same-size edit made in the commit's second can look unchanged to git (flow 19's edit changes the size).

## Status
Done 2026-12-18. Flows 15 to 23 are in `e2e/smoke.test.mjs`, and ARCHITECTURE's "End-to-end tests" lists them.

What changed in the suite besides the flows:
- `toKnownState` also closes the terminal drawer.
- `startSession` is split out of `before()`, so flow 23 can start the app again.
- `Session.moveMouse` is in `e2e/webdriver.mjs`.
- New helpers: `paletteRun` (checks the highlighted label before Enter), `menuRun` (only for menus whose items keep their place), `restoreFromTrash`, `holds`, `answerQuestion`, `answerPrompt`, `goToPath`, `otherDriveFolder`, `appRunning`.
- "no uncaught errors" also counts the first window's errors from before flow 23's restart.

No app code changed.

Checks:
- `pnpm e2e`, ten runs in a row on the finished flows: 10 of 10 passed. Each run had 31 passes and 1 skip (flow 14, since this machine has no de_DE locale). Runs took 54 to 88 s, depending on what else the machine was running; the nine new flows take about 20 s of that when the machine is quiet. Before them the suite took about 41 s.
- After merging main at cef4461: 2 of 2 `pnpm e2e` runs passed (66 s each). The Wayland legs ran with `E2E_COMPOSITOR=sway` and `kwin`, and all nine new flows passed on both.
  - The clipboard flow failed on both, as ARCHITECTURE says it does on Wayland. Node 20 here has no `--test-skip-pattern`, so it ran.
  - On kwin, flows 6 and 8 failed after it. Main's own suite fails the same three on kwin with the same binary, so this isn't from this branch. The nightly leaves the clipboard flow out.
- After merging main at 1db90e0: the debug build passed with `-D warnings`, and `pnpm e2e` passed 2 of 2 (31 pass, 1 skip; 65 and 68 s).
- After merging main at 10bd3de (deps-bump: trash 5.4.2, git2 0.21, vite 7, vitest 4): `pnpm install`, the debug build and `pnpm test` passed, and `pnpm e2e` passed 3 of 3 (31 pass, 1 skip; 57, 62 and 67 s). trash 5.4.2 restores through the same empty placeholder as 5.2.5.
- `pnpm build` (part of the debug build) and `pnpm test` passed: 120 files, 1717 passed, 2 skipped. `pnpm check:wiring` is clean. No workflow changed, so actionlint wasn't needed.

Not run here:
- Windows. windows-latest is the first run of flows 15 to 23 there. That covers the `D:\` move across volumes (required when `CI` is set), the Recycle Bin restore, pwsh through ConPTY, git with the runner's autocrlf, Ctrl+= under WebView2, Notepad in Open With, and the restart through msedgedriver.

Follow-ups worth a task:
- Key `MenuList`'s items by label, and keep a keyboard highlight on its item when a loaded list arrives. (Done since, as menu-keys.)
- A note, or a check, for the trash crate's restore placeholder: if the rename fails, an empty file is left at the original path.

## The first CI run (e2e run 50534836996, main at c3e7e43)
Windows passed every new flow but 21. ubuntu-22.04 failed 20 and 21 and ran out of its 10-minute step before 22 and 23.
- **Flow 21, both systems: an app bug, fixed.** The Windows screenshot shows the folder filter holding "r" after "apr" was typed. The filter box is an input App draws from the tab's state, and `TabShell` passed that state up in a passive effect, whose update React runs a task later. React puts a controlled input back to its last drawn value when the event ends, so a key typed before App caught up landed in an emptied box. `TabShell` now passes its state up in a layout effect. `src/useTabLayout.dom.test.tsx` types into such a box outside `act()` and failed before the change. A 30% CPU cap didn't bring it out in e2e here, since it slows the keys as much as the page.
- **The 10-minute limit: the harness.** WebKitWebDriver on ubuntu-22.04 (WebKitGTK 2.50.4) often never answers a screenshot, and the screenshot after each test waited out its 30 s. That was 14 tests and about 7 minutes in the last green run (464 s in all), so the new flows' half minute was enough to run out. After one screenshot stalls, only failed tests get one. The leg should now take a few minutes, so the limit stays.
- **Flow 20 on ubuntu-22.04: the test, most likely.** Its 47 s is a 15 s wait plus a stalled screenshot, and the run ended before the error was printed. The likeliest wait is the zoom step, which waited for `devicePixelRatio` to rise; WebKitGTK 2.50 may not change it for page zoom (2.54 here does). The step is now measured by the width in CSS pixels, with `devicePixelRatio` allowed to stay or rise by one step. If it fails, Ctrl+0 resets the zoom for the flows after it. The next run prints the error whatever it is.

The second run (50538654271, main at 9be162f) passed flow 21 on both systems and flow 20 on ubuntu-22.04, and the ubuntu leg took about a minute and a half. Two failures were left:
- **Flow 20 on Windows:** the zoom wait timed out on the width. WebView2 raised `devicePixelRatio` (the old measure passed there) but didn't narrow the width by a step. Either measure now confirms the step, each exact, and two steps by either fail; a timed-out wait prints the sizes it saw.
- **Flow 16 on ubuntu-22.04:** "element click intercepted" on the Trash dialog's ×. The screenshot shows it under the toast stack: two sticky toasts from flow 8 plus the burst from flows 15 and 16, 14 in all, reaching below the window's middle. `Session.click` now waits until the element is what's at its own centre, for every flow, and `toKnownState` dismisses sticky toasts. A person can be blocked the same way: toasts are above dialogs (z-index 350), ordinary ones last 2.6 s, and sticky ones stay until dismissed. That went to the lead and isn't changed here.

The third run (50540531587, main at c53c02c) passed on ubuntu-22.04. On Windows, flow 20 saw no zoom at all: `{"before":{"dpr":1,"w":960},"last":{"dpr":1,"w":960}}`. The first run's flow 20 passed there, and between the two only menu-keys, the `TabShell` layout effect and the e2e changes came in; none of them touches the keymap, the zoom command or `applyZoom`. The artifacts can't tell where it stopped: the screenshot comes after the reset, and the test didn't look at console errors. So a timed-out zoom wait now reports, for the next run:
- each keydown the page saw, with its target and whether a handler took it;
- the focus and whether the document has it;
- any overlay or modal panel;
- the saved zoom and the sizes;
- the same report after one more Ctrl+= with the file list focused.

Checked here by skipping the first key in a scratch copy: the report showed the Shift keydown not taken, then the second Ctrl+= taken and the zoom at 1.1.

The next e2e run on main (50541521982, at be2b9d3, the same flow 20) passed on both systems, flow 20 in 1.1 s on Windows. So on Windows it is intermittent, not a steady regression: passed in runs 1 and 4, failed in 3, and unknown in 2 (that run measured the width only). One mechanism fits a key that comes and does nothing:
- Preferences stays mounted while closed, so its modal hold (`useModal(open)`) is released in an effect cleanup and then a `setTimeout(0)` (`src/dialogs/modal.ts`).
- Until that timer runs, App's keymap ignores every key, though `.prefs` is already gone, which is all the flow waits for.
- Chromium can hold back timers in a page it counts as hidden, which would stretch that moment on a runner.
- A person in a visible window wouldn't see it.

This is a hypothesis. If it fails again, the report decides it: a Ctrl+= received but not taken, with no overlay and the focus on the list, means the hold was still pending.

On main at be2b9d3 (toast-stack) after the merge: the debug build passed, and so did `pnpm test` (121 files, 1737 passed, 2 skipped). `pnpm e2e` passed 5 of 5 (56 to 68 s), and 5 of 5 before that merge with the report in.

After the second run's fixes, on main at 9be162f: `pnpm e2e` passed 10 of 10 (31 pass, 1 skip; 58 to 68 s per run). No app code changed, so no new build or vitest run was needed.

Checks after the first run's fixes, on main at 9b747f5 (with menu-keys): the debug build passed (`-D warnings`, including `pnpm build`), and so did `pnpm test` (120 files, 1730 passed, 2 skipped). `pnpm e2e` passed 10 of 10 (31 pass, 1 skip; 59 to 67 s per run). No workflow changed.
