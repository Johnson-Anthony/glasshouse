# appimage-menu-entry (survey-3 task 49)

Branch `claude/appimage-menu-entry`, from local `main` at a401efc. Scope: "## 49. appimage-menu-entry" in `survey-3.md`, its "(for 49)" notes under "Found by tasks", and the lead's points from task 37 (a moved or replaced AppImage while a resident runs; the cost of a mount per own-process start).

## What changes for users
- Run from an AppImage, Preferences → Integration has a switch "add glasshouse to the app menu". It writes a menu entry that starts the AppImage file, and glasshouse's icon, in the user's own folders, and turning it off removes them. `glasshouse.AppImage --integration-on menu` does the same from a terminal.
- Move or rename the AppImage, or download a new one under another name, and start it once: the menu entry, "open folders with glasshouse", "show files for other apps" and the dialogs setting all follow it, without turning anything off and on.
- A moved AppImage keeps answering "Show in folder" and other apps' dialogs while glasshouse's background process is running: it starts windows from where the file is now.
- When the AppImage is gone, the menu hides its entry (as the folders entry already is).

## Design
- **Menu entry:** `$XDG_DATA_HOME/applications/glasshouse.desktop` (the window's app id, so docks match it; decision 35's table), the same keys as `src-tauri/linux/glasshouse.desktop` (a test keeps them in step), `Exec`/`TryExec` the AppImage, a mark line so turning off only removes our own file. Refused when a `glasshouse.desktop` that isn't ours is in the way (a user's own, or an installed package's, which ours would hide).
- **Icon:** the PNGs from `src-tauri/icons` (32, 128, 256), built into the binary, written to `$XDG_DATA_HOME/icons/hicolor/<size>/apps/glasshouse.png`; the ones written are recorded in `integration.json` and only those are removed. An icon already there that we didn't write is left alone.
- **Where the row shows:** from an AppImage, or whenever our entry exists (so another copy can still turn it off); its warning says when the entry starts a file that's gone or another copy, or when another tool (AppImageLauncher, appimaged, Gear Lever) already put this AppImage in the menu.
- **Following the file:** `startup::self_exe` holds an `O_PATH` descriptor of `$APPIMAGE` from the start, so a rename while running is seen (`/proc/self/fd`), and it only honours `$APPIMAGE` when this process runs from that image (not one inherited from another AppImage). A new `integration::follow` repoints every file of ours whose program is gone at this AppImage: at each window start from an AppImage (a thread), in the integration status, and in the resident when its own file moved. Only from an AppImage: packages and built binaries don't move by hand.
- **The resident:** before each window or dialog it starts, the program is looked up again: the path it started with if still a file (an in-place update gives the new version), else where its own file moved, else the program the integration files name now (a newer copy has repointed them), else an error that says what to do.
- **`own_command`:** undoes the image's environment for any program outside this image's folder, not only `$APPIMAGE` itself (a moved or other copy).
- **Measure** the mount per own-process start (window from the resident, AppImage vs the extracted binary) and record it.

## Steps
1. Baseline: debug AppImage of main, move it while a resident runs, record what breaks.
2. `self_exe` (descriptor, own-image check), `own_command` rule; tests.
3. `integration_menu.rs` (entry, icons, state, follow) + `integration.rs` wiring + CLI `menu`; tests.
4. Resident and chooser program lookup; tests.
5. Preferences row, api.ts, demo mock; vitest.
6. Real AppImage run (scripted, Xvfb, private bus, scratch HOME): menu on/off, move with resident, replace, delete, new name, timings.
7. Docs: decision, ARCHITECTURE, INTEGRATION.md, README, L26 hand checks, L2.3/L2.5 updated.
8. Checks, handoff.

## Status
- 2026-12-04: started. Code and docs written (commits ebbb9e1, then the enum rename); main merged at 23ea3ac. The session restarted mid-task and lost the scratchpad; the scripts are now kept in `src-tauri/target/t49-run/scripts/` (outside git, on disk).

### Baseline (main at a401efc, debug AppImage, before this branch's changes)
Run under Xvfb on a private bus with a scratch home (`env -i`), the AppImage at `~/Apps/glasshouse.AppImage`:
- `--integration-on folders file-manager` wrote both files naming the AppImage, and started the resident from its own mount. A `ShowFolders` call opened a window in 519 ms.
- The AppImage moved to `~/Moved/gh.AppImage` while the resident ran: `ShowFolders` failed with `starting a window: No such file or directory (os error 2)`, and no window opened.
- Starting the moved AppImage by hand opened a window, but changed nothing: both files still named the old place, and the resident's next `ShowFolders` failed the same way. Only turning the settings off (and on) fixed it.
- The AppImage runtime that serves a mount isn't a child of the app: it runs outside the app's session (the resident's parent was the user's service manager), so the image's current path can't be read from a child process; hence the `O_PATH` descriptor.
