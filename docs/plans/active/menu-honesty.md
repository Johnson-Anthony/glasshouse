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
In progress.
