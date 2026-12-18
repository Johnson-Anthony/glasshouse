# small-fixes (task 52)

Task 52 of `docs/plans/active/survey-3.md`: its own three items, and every "Found by tasks" line marked for 52. The rule: a bug in something this release ships is fixed, with a test; a new feature, or something that needs hardware this machine doesn't have, waits until after the release, with the reason here.

Branch `claude/small-fixes`, from main at `03746cb`.

## Items

### Menu items that do what they say
1. **Layout → Single Pane (F7) only sets an attribute.** *Fix.* Single Pane hides the sidebar and the Inspector through the same settings View → Sidebar and View → Inspector change, and Tree + Pane + Inspector (F3) shows both; the ✓ follows those settings. The `data-layout` attribute, its CSS and its localStorage key go (a saved "Single Pane" is applied once and dropped).
2. **File → Connect to Server… only saves a remote.** *Fix.* From the menu the dialog's button is "connect": it saves the remote and opens its ssh session in the terminal, as a click on a saved remote does. From the sidebar's + and Manage Remotes it stays "save".
3. **Copy Path with several files selected copies one path.** *Fix.* It copies every selected path, one per line (Copy Path (WSL) too).
4. **Full screen made by the window manager's own shortcut, then quit, reopens screen-sized.** *Fix.* `fullscreen.rs` keeps each window's last size and place while it isn't full screen, and a window seen full screen that the app didn't put there gets that kept like one it did.

### Archives
5. **Paste as Symlink / Hard Link with clipboard paths inside an archive** makes broken links or fails with the system's error. *Fix.* Refused first with the read-only sentence; Create Symlink… with a target inside an archive too.
6. **A pin inside an archive reads that archive when the sidebar checks its pins, even on a cloud mount.** *Fix.* Pins inside an archive are checked with `place_kind` without `explicit`, which leaves a cloud archive unread.
7. **Dragging out of an archive waits for the cache copies**, so a big entry holds the drag. *Fix.* The entries are measured first (the index only); over a limit the drag isn't handed to the OS and a toast says to copy or extract. If the button was let go before the copies were ready, no OS drag starts.

### Names, paths and text
8. **On a Linux FAT, exFAT or SMB folder a taken name is matched case-sensitively.** *Fix.* `NameSet` ignores case wherever Windows' name rules apply.
9. **Name rules are enforced in the page only.** *Fix.* `make_dir`, `rename_entry` and a creating `write_text` refuse a name the target drive can't take (`winpath::name_ok`, on Windows and on a Linux folder with Windows' rules).
10. **Find and Find & Replace skip dot-names on Windows.** *Fix.* On Windows the walkers skip the Hidden and System attributes instead of a leading dot, as the listing does. Type-checked only here.
11. **Tags saved under a link's target don't show through the link.** *After the release:* it needs a tag store that knows which link the user came through, a design change the windows-paths decision deliberately left out.
12. **`shownName` isn't at every message site.** *Fix.* The remaining toasts, dialog messages and tray labels that put a name in a sentence go through it.
13. **The status bar's path and the window title aren't isolated.** *Fix.* The status bar draws the path with `<FileName>`; the dialog's window title is passed through `defused`. (The main window's title never holds a path.)
14. **Two hand-typed size labels.** *Fix.* The hex preview's "first 4 KB" and the sample rows in Preferences → Appearance go through `formatSize`.
15. **The tray's "skipped N" note is reformatted by regex.** *Fix.* The backend sends the note as a kind and a count; the page words it.

### Keyboard and screen readers
16. **The terminal's own tab strip has no roles and no keyboard reach.** *Fix.* A `tablist` of tabs with close buttons beside them, a + button with a menu of profiles, and the strip a stop of its own in the F6 order, before the terminal's screen.
17. **Miller's side-column rows need a mouse to open or to get their menu.** *Fix.* The rows take the focus from a click or a screen reader's cursor; Enter opens, Shift+F10 or the Menu key opens the row's menu, Escape goes back to the file list.
18. **The chooser's first search hint may not be read.** *Fix.* The live region is in the page from the start.

### The window and the listing
19. **A long path makes the page wider than a narrow window.** *Fix.* Reproduced in the demo at 760 pixels: the search box ended at 1595 and the Inspector at 1667. The window's grid had an implicit auto column, which grew to the toolbar's min-content (every crumb side by side); it's now `minmax(0, 1fr)`. `site:capture check` checks it.
20. **A drag from a window flush with the screen's edge may never hand off to the OS.** *Fix.* cross-window-file-drag saw it under Xvfb: a pointer at x=0 or y=0 never reached the page's handoff. An edge that touches the screen's edge (all of them when maximized or full screen, otherwise from the window's place on the screen) now hands off within 6 pixels, past tao's 5-pixel resize border. Unit-tested; not driven with a real pointer here (WebDriver's pointer is synthesized inside the page).
21. **A folder holding a dead mount point waits on it.** *Fix.* A listing reads a mount point's details on a thread with a short deadline and shows the row without them when it doesn't answer (Linux).

## Tests
Each fix gets a vitest or cargo test; hand checks go into the existing sections of `docs/testing/linux.md` and `windows.md`.

## Status
- 12-04: plan written; two helpers started, both stopped by the usage limit with their work uncommitted.
- 12-18: their work checked (clippy, cargo test, vitest) and committed by item; main merged at d209c9f. Done: 1, 2, 3, 5, 6, 7, 8, 9, 10, 12, 13, 14, 15, 16, 17, 18, 21. Left: 4, 19, 20, then docs/testing hand checks and the full checks.
- 12-18: 4, 19 and 20 done; hand checks added (L3.9, L9.19, L15.7, L16.33–35, L17.19, L18.15–16, L19.11, L21.17–19, L23.13–16; W4.9, W8.18, W13.24, W17.34, W18.16, W21.9, W22.10). Item 11 waits until after the release. Next: merge main, the full checks.
- 12-18: main merged at fd26750. The a11y check found that a closed terminal drawer was still in the accessibility tree (its new tab list showed up); the closed drawer is now `aria-hidden`, and the check's Shift+F6 step expects the terminal's tab strip. Done: every item but 11.
- Not built or run here: the Windows half of item 10 (`search_walk.rs`, type-checked for `x86_64-pc-windows-msvc` in a scratch crate only), item 9's name rules on a real Windows drive, item 20 with a real pointer at a screen's edge (WebDriver's pointer is synthesized inside the page), and item 4 under a real window manager's own full screen.
- Checks at the end: pnpm build, check:wiring, notices --check pass; vitest 1714 passed, 2 skipped (120 files); clippy -D warnings clean; cargo test 681 passed, 6 ignored; site:capture check 26/26, a11y 50/50; debug build; pnpm e2e 22/22.
