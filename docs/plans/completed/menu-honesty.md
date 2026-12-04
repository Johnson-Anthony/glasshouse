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
**Done** on 2026-12-04. Started by one agent, finished by a second in the same worktree.

Commits: `fa3b933` plan · `e4fdb3f` frontend (cuts, renames, platform strip, hidden commands) · `7bd42f5` `new_window` terminal, `mapped_shares` · `4b63210` merge main · `d13a83c` full screen, grid keys, shares · `4b4f281` merge main · `1c226f0` e2e flow 9 · `8f685d5` point 9's small fixes · `f833f30`, `8407f27` decisions, ARCHITECTURE, hand checks · `eede42d` merge main (cff406d) · then the demo and this handoff.

### The nine points
1. Cuts and renames: **done**, tested (`handlers/view.test.ts`, `keymap.test.ts`, `data.test.ts`, `routing.test.ts`).
2. Platform strip: **done**, tested (`data.platform.test.ts`). `scripts/audit-wiring.mjs` loads `data.ts` as both platforms.
3. Hidden-by-state commands: **done**, tested (`data.test.ts`, `Palette.dom.test.tsx`, `menus.dom.test.tsx`).
4. Zoom Pane: **done** (`App.tsx` `paneZoom`, `.tab-btn.zoom-on`), routing tested, e2e flow 9.
5. Full screen: **done** with Rust commands (`src-tauri/src/fullscreen.rs`), not the JS window API: on Linux tao's `is_fullscreen` is only the app's last request. Quitting while full screen keeps the earlier size (6 unit tests). e2e flow 9 proves it with a window manager (`E2E_WM=marco`); CI has none, so there it checks the window doesn't claim full screen. **Not covered:** full screen made by the window manager's own shortcut (a window quit that way reopens screen-sized); recorded with the reason in `docs/decisions/2026-12-04-menu-honesty-full-screen.md`, hand check L23.5.
6. Terminal → Open in New Window: **done**, cargo test, e2e flow 9.
7. Copy as UNC: **done** (`paths.ts` `uncPath`, `mapped_shares`). The `cfg(windows)` line isn't built here.
8. Grid keys: **done**, tested (`gridKeys.test.ts`, `FilePane.a11y.dom.test.tsx`), e2e flow 9.
9. Small honesty fixes: **done**: the label renames and hint removals; Shred… with no selection, Paste as Link / Hard Link / Shortcut and ZIP (each individually) with failures (warning or error with the first reason), Open in Terminal with no terminal (both callers), Select Modified (Git) / Select Untracked toasts, Create Symlink… starting from the selection with a free link name (`handlers/menuHonesty.test.ts`, `selection.test.ts`). Task 42's items checked: they do what they say. The larger findings left for later are listed in `docs/decisions/2026-12-04-menu-honesty-platform-and-state.md`.

### Docs
Decisions `docs/decisions/2026-12-04-menu-honesty-{full-screen,platform-and-state,grid-keys}.md`; ARCHITECTURE (`data.ts`, `gridKeys.ts`, `fullscreen.rs`, `app_windows.rs`, e2e flow 9 and `E2E_WM`); hand checks L23 and W22; "New Private Session" → "New Private Tab" and the Tree Flat note fixed in L9.16, L13.6, L18.9, W8.15, W15.7, W18.10.

### Checks (2026-12-04, after merging main at cff406d)
All pass: `pnpm build`; `pnpm test` 106 files, 1556 passed, 2 skipped; `pnpm check:wiring` 328 sent labels, 223 cases, 0 problems; `pnpm notices --check` up to date; `RUSTFLAGS="-D warnings" cargo clippy --all-targets` clean; `cargo test` 563 passed, 6 ignored; `pnpm tauri build --debug --no-bundle`; `pnpm e2e` 16 of 16 (flow 9 notes that full screen wasn't checked: no window manager) and `E2E_WM=marco pnpm e2e` 16 of 16 (full screen checked); `pnpm site:build` (demo committed); `pnpm site:capture check` 25 passed; `pnpm site:capture a11y` 26 passed.

### Not built or run here
- Everything `cfg(windows)`: `mapped_shares`'s call to `drive_letters::mapped_shares`, and full screen, the platform strip and flow 9 on Windows. Hand checks W22.
- Full screen on a real desktop (GNOME, Plasma, X11): only under Xvfb with marco. Hand checks L23.1–L23.5.

### Learned
- Under Xvfb with no window manager, GDK never reports FULLSCREEN, so CI can't prove full screen; `E2E_WM=marco pnpm e2e` can (marco is installed here, and needs only `GSETTINGS_BACKEND=memory`).
- After Escape closes a menu, the menu bar keeps a highlight (`.menubar-item.hot`) that takes the keys until a second Escape: an e2e step that closes a menu has to wait for that to go too.
- The exit button renders a frame after `data-fullscreen` changes (`useHtmlFlag`), so wait for both together.
