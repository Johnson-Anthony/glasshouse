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
- 2026-12-04: **done.** Checks in the worktree: `pnpm build`, `pnpm test` (110 files, 1601 passed, 2 skipped), `pnpm check:wiring`, `pnpm notices --check`, `actionlint`, `pnpm site:build` (demo committed), `pnpm site:capture check` (25 pass), `RUSTFLAGS="-D warnings" cargo clippy --all-targets` (clean), `cargo test` (632 passed, 6 ignored), the debug build and `pnpm e2e` (20 passed), and the real AppImage run below.

### Baseline (main at a401efc, debug AppImage, before this branch's changes)
Run under Xvfb on a private bus with a scratch home (`env -i`), the AppImage at `~/Apps/glasshouse.AppImage`:
- `--integration-on folders file-manager` wrote both files naming the AppImage, and started the resident from its own mount. A `ShowFolders` call opened a window in 519 ms.
- The AppImage moved to `~/Moved/gh.AppImage` while the resident ran: `ShowFolders` failed with `starting a window: No such file or directory (os error 2)`, and no window opened.
- Starting the moved AppImage by hand opened a window, but changed nothing: both files still named the old place, and the resident's next `ShowFolders` failed the same way. Only turning the settings off (and on) fixed it.
- The AppImage runtime that serves a mount isn't a child of the app: it runs outside the app's session (the resident's parent was the user's service manager), so the image's current path can't be read from a child process; hence the `O_PATH` descriptor.

### What was built
- Everything in "Design" above, plus the lead's two points: the updater's in-place replacement is in the real run, and a first run from an AppImage shows one toast pointing at Preferences → Integration (`src/menuHint.ts`, hooked in `App.tsx` next to the first-run pins); nothing is written until the switch is turned on.
- Found by the real run and fixed: the image's launcher puts `$APPDIR/usr/share` first in `XDG_DATA_DIRS`, so the image's own `glasshouse.desktop` looked installed and turning the menu on was refused. The integration now leaves the running image's folders out of `Places` (`child_env::inside_image`). Our own folders entry was taken for another tool's entry; entries with our mark are skipped.
- Tests: `integration_menu_tests.rs` (the entry against the .deb's template and tauri.conf.json, Exec quoting, on/off with icons someone else owns, refusing a foreign or installed entry, other tools' entries, repointing all four settings including the dialogs' service file, settings that are off), `startup.rs` (`Held`: rename, in-place replacement, deletion), `Preferences.dom.test.tsx` (the row, flipping it, no row without it), `menuHint.test.ts`.
- No e2e step: the row and the following only exist when running from an AppImage, and e2e runs the plain debug binary. The real run below covers them.
- Docs: decision `docs/decisions/2026-12-04-appimage-menu-entry-follow.md` (with the timings and the run), ARCHITECTURE (`startup.rs`, `commands/`), INTEGRATION.md (AppImage section, the command line, the .deb entry sentence), README (Linux), hand checks L26 and L2.3/L2.5 in `docs/testing/linux.md`. Nothing for `windows.md`: on Windows `menu` is always `None`, and no Windows behaviour changed.

### Real AppImage run (this branch)
Scripts in `src-tauri/target/t49-run/scripts/` (`outer.sh` sets up `env -i`, a scratch home on disk, a short runtime dir, `xvfb-run` and `dbus-run-session` with the scratch home's service folder only; `inner-new.sh` is the scenario). Results, in short (full detail in the decision file):
- On: entry valid, GLib sees it with the icon and `StartupWMClass`; three icons and `menu.json`.
- Mount cost: a window from the resident takes about 390 ms from the AppImage against about 120 ms from the extracted image; a quick-exit process 235 ms against 50–60 ms. Not changed (reasons in the decision).
- Moved while the resident ran: the next window started from the new place, and all three files followed. Updated in place: the restarted window and the resident's next window ran the new file; the resident itself stays the old version until it ends. Deleted: a clear error, GLib drops the entry. A new name started once: all files followed, and the old resident started the new copy. Off: everything removed, no mount left.
- Baseline on main for comparison: above.

### For review
- The shared entry name `glasshouse.desktop`, and refusing to turn it on while a package's entry exists (decision file).
- `self_exe` now returns an error for an AppImage whose file is gone, instead of the binary in the mount; `fatal::show` then shows nothing (the mount goes with the crashing process anyway).
- `follow` writes files during `integration_status` (only from an AppImage, only for settings whose program is gone).
- A resident keeps its own version after an update until it ends.
- `cargo test`: `archive_view::tests::going_between_folders_reads_the_archive_once_until_it_changes` (from main's archive-open) failed once in a full run and passed when rerun; not touched here.

