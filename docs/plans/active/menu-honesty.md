# menu-honesty (survey-2 task 16)

Branch `claude/menu-honesty`, from local `main` at 548a635. Spec: the "Decided by the lead on 2026-11-23" bullet of section 16 in `survey-2.md`, plus the lead's brief of 2026-12-04.

## What changes
1. **Cut what only pretends.** Clipboard Stack, File Queue, Expand Selection to Folder and the Tree Flat display mode go: menu items, handler cases, the keymap's Ctrl+6, CSS, tests. A saved "Tree Flat" opens as Compact List (the closest real mode). "Grid (thumbs)" is "Grid" (slug `grid`), and a saved "Grid (thumbs)" opens as Grid. Ctrl+7 stays Miller Columns.
2. **Platform items in one place** (`data.ts`). `stripWinOnly` becomes `stripForPlatform(items, windows)`: off Windows it drops the Windows-only labels as now; on Windows it drops the Unix-only ones (Change Owner, Batch Permissions, New → Script (.sh), Go → Root /) and renames Trash wording to Recycle Bin. It runs once at load on every tree, so the menu bar, context menus, palette and cheatsheet follow. `keymap.ts` drops bindings whose command was stripped (Ctrl+Shift+P on Windows).
3. **Items that need a state** (`data.ts`: `hiddenCommands`, `visibleItems`). A set of dispatch labels to leave out, built by App from the window's state: the split-only commands when the view isn't split (Zoom Pane, Focus Other Pane, Swap Panes, Close Split, Copy/Move to Other Pane), and Copy as UNC unless the target is on a mapped network drive. The menu bar, every context menu and the palette filter through it. Replaces `OTHER_PANE_LABELS`.
4. **Zoom Pane** moves to View → Split. App state `paneZoom`: while split and on, only the focused pane shows (the other stays mounted, hidden); a ✓ on the item, and a button in the pane's tab bar to show both again. Ends with the split. Focus Other Pane shows the other pane zoomed. Not saved in the session.
5. **Full Screen / F11.** `getCurrentWindow().setFullscreen` (capability: `core:window:allow-set-fullscreen`, `allow-is-fullscreen`). `html[data-fullscreen]` kept by `useLook` beside `data-maximized`; the item shows ✓; F11 works in text fields and the terminal (xterm lets it through); Escape is untouched. A mouse way out: an "exit full screen" button in the title bar while full screen, whatever the window-controls style (hidden included).
6. **Terminal → Open in New Window.** `new_window(paths, terminal)`: `Start::Launch { launch, terminal }`; the page opens the terminal drawer when its start says so. The item sends "Terminal in New Window" (the sidebar's Open in New Window is a different command).
7. **Copy as UNC.** New command `mapped_shares` (exposes `drive_letters::mapped_shares`; empty off Windows). Pure `uncPath(path, shares)` in `paths.ts` decides both whether it's offered and the text. App keeps the shares on Windows (start, window focus, drive change). `winToUnc` (the `\\localhost\C$` guess) goes.
8. **2-D arrow keys in the card modes** (`gridKeys.ts`, FilePane). Columns are measured from the rows' `offsetTop` at each key. Left/Right step one item in reading order; Up/Down a row (Down from the row above a short last row goes to the last item); Home/End first and last; Page Up/Down by the rows in view. Shift extends the range from the anchor in reading order, as Explorer and Nautilus do; Ctrl moves the focus and leaves the selection, Ctrl+Space toggles the focused item (all modes). Alt+arrows are left to the keymap. `aria-activedescendant` follows as before.
9. **Small honesty fixes found on the way** (audit of every menu item; the rest go in the report): labels that promise a list or a session they aren't (Switch Theme →, Select by Tag/Extension →, New Private Session, Find File by Name (fuzzy)), sidebar menu shortcut hints that do nothing, Copy Path (WSL)'s unbound Ctrl+Alt+C, commands that only `console.log` with no selection, the palette footer.

## Files
- `src/data.ts`, `data.platform.test.ts`, `data.test.ts`; `src/keymap.ts`, `keymap.test.ts`; `src/palette.ts`, `palette.test.ts`; `src/menus.tsx`, `menus.dom.test.tsx`
- `src/handlers/{nav,view,app,tools,selection,types}.ts` and their tests; `src/App.tsx`; `src/components.tsx` (FilePane keys, TabStrip, Titlebar, Palette); `src/gridKeys.ts` (+ test); `src/FilePane.a11y.dom.test.tsx`
- `src/api.ts`, `src/useLook.ts`, `src/paths.ts` (+ test), `src/Terminal.tsx`, `src/styles/app.css`
- `src-tauri/src/app_windows.rs`, `commands/system.rs`, `lib.rs`, `permissions/app.toml`, `capabilities/default.json`
- `e2e/smoke.test.mjs` (full screen under Xvfb if the WM allows; the terminal window), `docs/testing/{windows,linux}.md`, `docs/ARCHITECTURE.md`, `docs/decisions/2026-12-04-menu-honesty-*.md`, `docs/demo` (rebuilt)

## Steps
1. Removals and renames (1), platform pass (2). Commit.
2. Hidden commands, Zoom Pane, full screen (3–5). Commit.
3. New window with a terminal, Copy as UNC (6–7), Rust checks. Commit.
4. Grid keys (8). Commit.
5. Small fixes (9), docs, hand checks, demo, full checks, handoff.

## Tests
- vitest: platform strip both ways and its idempotence; keymap without stripped commands; `visibleItems`/`hiddenCommands`; palette rows hidden by state; saved display modes migrate; `uncPath`; `gridKeys` (pure) and FilePane card-mode keys with stubbed layout (Shift, Ctrl, Page, Home/End, activedescendant, the two-row re-render count); routing tests for the new and removed commands.
- cargo: `Start::Launch` with `terminal`; `new_window` start choice.
- e2e: F11 toggles `data-fullscreen` and the exit button brings it back (if Xvfb's WM-less display reports it; else hand checks); Terminal → Open in New Window opens a second window with the drawer shown.
- Not buildable here: `mapped_shares` on Windows (type-checked through a scratch crate); hand checks in `docs/testing/windows.md`.

## Status
In progress; handed to another agent on 2026-12-04 (same worktree and branch). The tree was clean at the handoff: nothing half-edited.

Commits: `fa3b933` plan · `e4fdb3f` frontend (cuts, renames, platform strip, hidden commands) · `7bd42f5` `new_window` terminal, `mapped_shares` · `4b63210` merge main · `d13a83c` full screen, grid keys, shares · `4b4f281` merge main (79fb5d1).

### The nine points
1. Cuts and renames: **done**, tested (`handlers/view.test.ts`, `keymap.test.ts`, `data.test.ts`).
2. Platform strip: **done**, tested (`data.platform.test.ts`). `scripts/audit-wiring.mjs` loads `data.ts` as both platforms.
3. Hidden-by-state commands: **done**, tested (`data.test.ts`, `Palette.dom.test.tsx`, `menus.dom.test.tsx`).
4. Zoom Pane: **done** in `App.tsx` (`paneZoom`, `.tab-btn.zoom-on`), routing tested (`handlers/appRouting.test.ts`). No e2e step yet.
5. Full screen: **done, differently from point 5 above.** Not the JS window API: Rust commands `set_fullscreen(on)` / `is_fullscreen()` in `src-tauri/src/fullscreen.rs` (in the `settings` permission group; `capabilities/default.json` is unchanged). Reason: on Linux tao's `is_fullscreen` is only the app's last request, so `is_fullscreen_now` reads the gdk window state there. Quitting while full screen is covered too: on entering, the window-state plugin's entry is saved and kept; `at_exit` puts it back for windows still full screen, and `reopened` gives a reused label the kept size (6 unit tests). Not covered: full screen made by the window manager's own shortcut. No e2e step yet.
6. Terminal → Open in New Window: **done** (`handlers/nav.ts` "Terminal in New Window", `app_windows.rs` `requested_start`, cargo test). From a private tab it opens a normal window. No e2e step yet.
7. Copy as UNC: **done** (`paths.ts` `uncPath`, `api.ts` `mappedShares`, `commands/system.rs`). The `cfg(windows)` branch is a one-line call to `drive_letters::mapped_shares`; not built here.
8. Grid keys: **done** (`gridKeys.ts`, FilePane `onKeyDown` in `components.tsx`), tested (`gridKeys.test.ts`, 9 tests in `FilePane.a11y.dom.test.tsx`). No e2e step yet.
9. Small honesty fixes: **partly done** (the label renames, hint removals). Still open, small: Shred… with no selection only `console.log`s (`handlers/misc.ts`); Create Symlink…'s default target; Open in Terminal fails silently; success-coloured toasts on a failed Paste as Link / ZIP each; Select Modified/Untracked clears silently. For the report, not small: Layout "Single Pane"/F7 only sets `data-layout`; "Connect to Server…" only saves a remote; Open… reveals (deliberate); many commands silent with no selection; "Paste as Copy (verify SHA256)" skips folders and name mismatches; "Add Next Match" means same extension; "Extend to Line End (Visual)"; Screenshot → Auto-sort moves without asking; wording (Python Module makes a package, Stash has no pop, Git Status "(no output)" when clean, ellipsis use, Bookmark This Folder gives no feedback, Clear History also clears tab history). **Not looked at yet:** task 42's new items (the `DialogHost.tsx` queue, rows' cloud mark, cloud previews' "show preview", Find in Files "search them too").

### Checks so far (before the last merge, which only touched `src/a11y.dom.test.tsx` and docs)
`tsc -b` clean; `pnpm check:wiring` 328 sent labels, 223 cases, 0 problems; clippy `-D warnings --all-targets` clean; `heavy-job -m 5G cargo test -j 2` 563 passed, 6 ignored; vitest only in parts (14 files/325, then 3 files/73). **Not run:** a full `pnpm test`, `pnpm notices --check`, the debug build, `pnpm e2e`, `pnpm site:build`, `site:capture check`.

### Learned, not written elsewhere
- Under Xvfb with no window manager, gdk never reports FULLSCREEN for a mapped window (the request goes to a WM that isn't there), so `pnpm e2e` can't prove real full screen. `marco` is installed here (`/bin/marco`): a local run with it started on the Xvfb display could. CI has no WM.
- After a failed full-screen request tao still remembers "requested"; an e2e step that presses F11 without a WM should end with `invoke("set_fullscreen", { on: false })`.
- Submenus open on `mouseenter`, and a `.mi` holds its open submenu, so in e2e find an item by its own label (`:scope > span:nth-child(2)`) and click the parent `sub` item first (the click hovers it; the dropdown stops the click's propagation).
- `e2e/webdriver.mjs`'s `Keys` lacks the arrows other than Left, Home/End and F11: W3C codes are Up ``, Right ``, Down ``, End ``, Home ``, F11 ``.
- The terminal drawer is `.term-drawer.open`; a card mode is `html[data-display-mode="icons"]`, every row rendered, focus on `.row.focused`.
- The demo backend answers unknown commands with null: a new command the page calls needs an entry in `site/demo/mock/backend.ts` (the three new ones have one).

### Next steps
1. e2e, as a flow before "no uncaught errors" in `e2e/smoke.test.mjs`, in a folder of its own with about 40 files: Zoom Pane (absent from View → Split unsplit; split, zoom, one `.split-pane` without `hidden`, ✓ on the item, `.zoom-on` shows both, close the split); Icons through View → Display Mode, then Down lands on the card below and Right on the next, by `getBoundingClientRect`, End/Home, back to Details; Terminal → Open in New Window (second window lists the folder, `.term-drawer.open`, close it); F11 (with a WM: `data-fullscreen="on"`, `.fs-exit` leaves it; without: note it and reset). Update the file's header comment.
2. Docs: hand checks in `docs/testing/linux.md` and `windows.md` (full screen with quit-while-full-screen, the exit button and the WM-shortcut gap; Zoom Pane and the other pane's scroll; the terminal window; Copy as UNC on a mapped and a local drive; Unix-only items gone and Recycle Bin wording on Windows; grid keys; saved display modes), and "New Private Session" at L13.6 / W15.7 is now "New Private Tab"; `docs/ARCHITECTURE.md` (`fullscreen.rs`, `gridKeys.ts`, the platform strip, hidden commands); grep the docs for the cut names; decisions in `docs/decisions/2026-12-04-menu-honesty-*.md` (full-screen state and quit size; platform strip and hidden commands; grid keys, Ctrl as focus-only in every mode).
3. The small fixes of point 9 as time allows, and the look at task 42's items.
4. Merge `main` again if it moved, then every check through `heavy-job` in the background: `pnpm build`, `heavy-job -m 3G pnpm test`, `pnpm check:wiring`, `pnpm notices --check`, clippy, `heavy-job -m 5G cargo test -j 2`, `heavy-job pnpm tauri build --debug --no-bundle`, `heavy-job -m 2G pnpm e2e`, `pnpm site:build` (commit a changed `docs/demo`), `heavy-job -m 3G pnpm site:capture check`.
5. Handoff: fill this Status, move the plan to `docs/plans/completed/`, commit, and report to the lead with CHANGELOG lines (New / Changed / Fixed) and what wasn't built (all `cfg(windows)` code; nothing was run on Windows).
