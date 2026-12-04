# a11y-rest (survey-3 task 53)

Branch: `claude/a11y-rest`, from `main` at 316c1e7. Frontend only: no Rust is built in this worktree.
Scope: "## 53. a11y-rest" in `survey-3.md` and its "for 53" lines (task 38's follow-ups, the device rows, the toasts that now stay, menu-honesty's notes).

## Status
Started 2026-12-04.

## Steps
1. **Keyboard route** (decision `docs/decisions/2026-12-04-a11y-rest-keyboard-route.md`):
   - F6 / Shift+F6 go to the next or previous region in screen order: tab bar, toolbar, sidebar, each file pane (its tab bar in split view), Inspector, terminal, status bar, and the notifications while one is shown. Regions are marked `data-region` in the DOM; a region gets back the control it had last.
   - Tab inside the toolbar, a tab bar, the Inspector, the status bar and the notifications moves between that region's controls and wraps; Escape goes back to the file list.
   - Tab in the file list, the sidebar and the terminal keeps its job (the next pane), so the arrow keys stay the list's. F6 leaves the terminal too; Tab stays the shell's.
   - Toasts: their buttons become reachable through the notifications stop; a toast with the focus in it doesn't time out, and closing it puts the focus somewhere useful.
2. **Sidebar as a tree** (`Sidebar.tsx`): one `tree`; the group headers are level-1 items named in words (Pinned, Tree, Tags, Devices, Remote) with their expanded state; rows are items below them with level, expanded state and `aria-current` for the shown folder. Real focus moves from row to row (roving `tabIndex`). The +, ⋯ and eject controls become named buttons of their own; the ⋯ menu becomes the shared context menu (a real `menu`); Shift+F10 or the Menu key opens a row's menu (a device row's has Eject) and a header's (its actions, Move Up/Down).
3. **Menubar and menus** (`menus.tsx`): the palette button out of `role="menubar"`; the highlighted title or item named with `aria-activedescendant`; check items as `menuitemcheckbox`; icons hidden; the Alt letters as `aria-keyshortcuts`.
4. **Miller Columns** (`Miller.tsx`): roles and names for the parent and preview columns.
5. **Terminal**: xterm's screen-reader mode as a setting (off by default: it costs work on every output).
6. **WebKitGTK differences** (`components.tsx`): the placeholder dash drawn by CSS, not text; a card item names its folder kind in a form WebKitGTK reads.
7. **Contrast**: colored text (error red, git letters, the danger item and its hover) at 4.5:1 in all 39 themes, by lightness only as task 38 did; `themes.test.ts` checks it.
8. **Chooser** (`src/chooser/`): review its own controls (names, roles, focus, keys).
9. **Checks and docs**: happy-dom tests per item; `pnpm site:capture a11y` extended (the sidebar tree, F6 stops, toasts, menubar, Miller); hand checks added to `docs/testing/linux.md` L16 and `windows.md` W17; ARCHITECTURE.md where structure changed.

Not in this task: the WebKitGTK tree check as a repo script and CI step (after the release).
