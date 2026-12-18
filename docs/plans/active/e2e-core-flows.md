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
Started 2026-12-18.
