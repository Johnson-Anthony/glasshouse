# menu-honesty: menus that fit the platform and the window's state, and what was cut

Date: 2026-12-04. Task 16 of `docs/plans/active/survey-2.md`. Code: `src/data.ts` (`stripForPlatform`, `hiddenCommands`, `visibleItems`), `src/keymap.ts`, `src/palette.ts`, `src/menus.tsx`, `src/App.tsx`, `src/paths.ts` (`uncPath`), `src-tauri/src/commands/system.rs` (`mapped_shares`), `src/handlers/view.ts` (`displayModeOf`).

## Context
The survey found menu items that did nothing, or something else: stubs that showed an alert (Clipboard Stack, File Queue), Expand Selection to Folder selecting everything, a display mode that was only denser rows (Tree Flat), Unix-only commands on Windows (Change Owner always failed; Batch Permissions asked for an octal mode and only toggled read-only), Copy as UNC giving `\\localhost\C$\…` on every drive, and split-view commands offered with no split. The rule the lead set on 2026-11-23: build what people expect of a file manager, cut what only pretends.

## Decisions

**Cut:** Clipboard Stack, File Queue, Expand Selection to Folder and the Tree Flat mode, with their handlers, Ctrl+6, CSS and tests. A saved "Tree Flat" opens as Compact List, the closest real mode. "Grid (thumbs)" is "Grid" until thumbnails exist (task 51), and a saved "Grid (thumbs)" opens as Grid. Ctrl+7 stays Miller Columns, so muscle memory for it holds.

**One platform pass at load.** `stripForPlatform(items, windows)` runs once on every menu tree (menu bar, context menus, palette-only list). Off Windows it drops the Windows-only items, as `stripWinOnly` did; on Windows it drops Change Owner, Batch Permissions, New → Script (.sh) and Go → Root /, and renames Trash to Recycle Bin. Because it's done to the trees themselves, the menus, the palette and the cheatsheet all agree, and `KEYMAP` drops a binding whose command was stripped (Ctrl+Shift+P on Windows). `scripts/audit-wiring.mjs` loads `data.ts` as both platforms.

**Items that need a state are left out, not greyed.** `hiddenCommands(state)` is the set of commands this window can't run now: the split-only ones (Focus Other Pane, Zoom Pane, Swap Panes, Close Split, Copy and Move to Other Pane) when the view isn't split, and Copy as UNC unless the target is on a mapped network drive. The menu bar, every context menu and the palette filter through it (`visibleItems`). Leaving out matches what the context menus already did, and the palette can't show greyed rows. It replaces `OTHER_PANE_LABELS`.

**Zoom Pane** moved to View → Split: while split and on, only the focused pane shows; the other stays mounted (scroll position, terminals) but hidden. A ✓ on the item, and a "zoomed" button in the shown pane's tab bar to show both. Focus Other Pane shows the other pane, still zoomed. It ends with the split and isn't saved in the session.

**Copy as UNC** comes from the system's own mapping: the new `mapped_shares` command (Windows: `drive_letters::mapped_shares`, through `WNetGetConnection`; empty elsewhere). The pure `uncPath(path, shares)` decides both whether the item is offered and the text. App reloads the shares at start, when the window gets the focus and when drives change. The `\\localhost\C$` guess is gone: it named an admin share that needs admin rights and is wrong on any mapped drive.

**Terminal → Open in New Window** opens a window on the tab's folder with its terminal drawer open (`new_window(paths, terminal)`, `Start::Launch { terminal }`). It sends "Terminal in New Window", kept apart from the sidebar's Open in New Window. From a private tab it opens an ordinary window, as File → New Window does.

**Smaller honesty fixes:** labels that promised a list or a session they don't have (Switch Theme, Select by Tag/Extension lost their "→"; New Private Session is New Private Tab; Find File by Name lost "(fuzzy)"); shortcut hints that did nothing (the sidebar menus', Copy Path (WSL)'s Ctrl+Alt+C); the palette footer. Commands now say what happened where they were silent or claimed success: Shred… with no selection, Paste as Link / Hard Link / Shortcut and ZIP (each individually) when some failed (a warning or an error with the first reason, not a green "created 0 of 2"), Open in Terminal when no terminal started, Select Modified (Git) and Select Untracked when nothing matched. Create Symlink… starts from the selection and offers a link name that's free in the folder.

## Left as they are (found in the audit, for later)
- View → Layout → Single Pane (F7) only sets `data-layout`, which the CSS barely uses.
- File → Connect to Server… saves a remote; it doesn't mount or browse it.
- File → Open… reveals a typed path (deliberate: it's a "go to" that also takes URLs).
- Many commands do nothing, silently, with no selection.
- Paste as Copy (verify SHA256) skips folders; Select → Add Next Match means "same extension"; Extend to Line End (Visual) is a vim term.
- Tools → Screenshot → Auto-sort moves files without asking.
- Wording: Python Module makes a package; Git → Stash has no pop; Git Status says "(no output)" when clean; Bookmark This Folder gives no feedback; Clear History also clears each tab's Back history.
- Task 42's new items (the copy questions, "show skipped", the cloud mark's "show preview", Find in Files' "search them too") were checked and do what they say.

## Not built or run here
The `cfg(windows)` side of `mapped_shares` (a call to `drive_letters::mapped_shares`) and everything on Windows: hand checks W22 in `docs/testing/windows.md`.
