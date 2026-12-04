# a11y-rest (survey-3 task 53)

Branch: `claude/a11y-rest`, from `main` at 316c1e7. Frontend only: no Rust is built in this worktree.
Scope: "## 53. a11y-rest" in `survey-3.md` and its "for 53" lines (task 38's follow-ups, the device rows, the toasts that now stay, menu-honesty's notes).

## Status
Done (2026-12-04). Every §53 item is built except the WebKitGTK tree check as a CI step (after the release, as the section says). Decisions: `docs/decisions/2026-12-04-a11y-rest-keyboard-route.md` and `2026-12-04-a11y-rest-contrast.md`. Hand checks: `docs/testing/linux.md` L16.20–L16.32 (L16.16's known gaps rewritten), `docs/testing/windows.md` W17.21–W17.33 (W17.16 likewise).

### What was done
- **Keyboard route** (`regions.ts`, `App.tsx`): F6/Shift+F6 round every region in screen order; Tab inside the toolbar, tab bars, Inspector, status bar and notifications, Escape back to the list; Tab in the sidebar, file lists and terminal unchanged. In the terminal plain F6 stays the program's and Shift+F6 leaves (a follow-up the lead asked for after the merge; at first xterm passed both F6 keys on). Escape in the find field now returns to the list.
- **Toasts** (`DialogHost.tsx`): a region named "Notifications", a stop only while a toast shows; a toast with the focus doesn't time out; one that goes hands the focus on.
- **Sidebar** (`Sidebar.tsx`): one tree "Places"; group headers are level-1 items labelled in words; rows with levels, set size and place, `aria-current`; roving focus; Shift+F10/Menu opens a header's group menu (the shared `ContextMenu`, named "<group> group") or a row's menu (a device's has Eject); header buttons and eject are named buttons out of the Tab order.
- **Menubar and menus** (`menus.tsx`): `role="menubar"` holds only the titles; `aria-activedescendant` names the highlighted title or item; checkbox and radio items; glyphs hidden; shortcuts in names; Alt letters as `aria-keyshortcuts`; context menus can be named.
- **Miller Columns** (`Miller.tsx`): "Parent folder, <name>" list, "Contents of …" list or "Details of …" group, glyphs hidden.
- **Terminal**: Preferences → terminal → screen reader mode (off by default), applied to open terminals at once.
- **WebKitGTK**: empty-cell dashes drawn by CSS (`.dash`); card folders labelled "<name>, folder".
- **Contrast**: colored text at 4.5:1 on `--bg-0/1/2` (some on `--bg-3`) in all 39 themes by lightness only (27 themes moved); colored text on selected rows takes the row's color; a danger item's hover keeps the menu background with a red ring. The accent warning in Preferences and the theme editor's note now say 4.5:1.
- **Chooser**: the page takes the window's title; open starts with the focus in the list; a repeated problem is read again.

### Checks (2026-12-04, after merging main at 23ea3ac)
- `pnpm build`: passes. `pnpm test`: 112 files, 1639 passed, 2 skipped. `pnpm check:wiring`: 329 sent labels, 223 cases, 0 problems. `pnpm notices --check`: up to date.
- `pnpm site:build`: demo rebuilt and committed; a second build changes nothing. `pnpm site:capture check`: 25 passed. `pnpm site:capture a11y`: 47 passed (21 new: the tree, F6 order, the sidebar's keys and menus, Tab in the toolbar, a focused toast staying, the menubar, Miller).
- Not run: Rust builds and e2e (frontend only); any real screen reader; WebKitGTK's tree (the two fixes for it follow task 38's reading, unverified); WebView2 itself; Windows.

### Left for later
- The terminal's own tab strip (tabs, +, ×, the profile menu) has no roles and no keyboard reach.
- Miller's side-column rows open on a click only; their right-click menus have no keyboard way in.
- The chooser's search hint is a `role=status` added with its first message, so that first one may not be read.
- After the release: the WebKitGTK tree check as a script and CI step.

## Steps
1. **Keyboard route** (decision `docs/decisions/2026-12-04-a11y-rest-keyboard-route.md`):
   - F6 / Shift+F6 go to the next or previous region in screen order: tab bar, toolbar, sidebar, each file pane (its tab bar in split view), Inspector, terminal, status bar, and the notifications while one is shown. Regions are marked `data-region` in the DOM; a region gets back the control it had last.
   - Tab inside the toolbar, a tab bar, the Inspector, the status bar and the notifications moves between that region's controls and wraps; Escape goes back to the file list.
   - Tab in the file list, the sidebar and the terminal keeps its job (the next pane), so the arrow keys stay the list's. In the terminal Tab stays the shell's, and so does plain F6 (follow-up); Shift+F6 leaves.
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
