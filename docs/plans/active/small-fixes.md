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
19. **A long path makes the page wider than a narrow window.** *Fix.* The path bar shrinks and the page keeps its width (to be reproduced in the demo first).
20. **A drag from a window flush with the screen's edge may never hand off to the OS.** *Fix, if it reproduces under Xvfb:* hand off a few pixels inside an edge that touches the screen's edge. Otherwise recorded with what was seen.
21. **A folder holding a dead mount point waits on it.** *Fix.* A listing reads a mount point's details on a thread with a short deadline and shows the row without them when it doesn't answer (Linux).

## Tests
Each fix gets a vitest or cargo test; hand checks go into the existing sections of `docs/testing/linux.md` and `windows.md`.

## Status
- 12-04: plan written; two helpers started, both stopped by the usage limit with their work uncommitted.
- 12-18: their work checked (clippy, cargo test, vitest) and committed by item; main merged at d209c9f. Done: 1, 2, 3, 5, 6, 7, 8, 9, 10, 12, 13, 14, 15, 16, 17, 18, 21. Left: 4, 19, 20, then docs/testing hand checks and the full checks.
