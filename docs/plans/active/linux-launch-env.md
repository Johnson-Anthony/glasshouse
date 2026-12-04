# linux-launch-env (survey-3 task 37)

Branch `claude/linux-launch-env`, from local `main` at 4ecd930. Scope: "## 37. linux-launch-env" in `survey-3.md` (no "Found by tasks" line names 37). macOS is out (D6).

## What changes for users
- Apps started from an AppImage of glasshouse (Open With, the default app, Reveal, terminals, git, archive tools, scripts, the drawer's shells) get the session's environment, not the AppImage's: no `GTK_THEME=Adwaita…`, no bundled libraries or GTK modules, no `$APPDIR` paths, and not the AppImage's folder as their working folder.
- "Open terminal here" finds today's default terminals (xdg-terminal-exec, Ptyxis, GNOME Console, COSMIC Terminal…), takes a `$TERMINAL` with arguments, says when `$TERMINAL` can't be run, and Preferences → terminal can pick one.
- The drawer's terminal says what it is (`TERM=xterm-256color`, `COLORTERM=truecolor`, `TERM_PROGRAM=glasshouse`), so colors and full-screen programs work when glasshouse was started from a menu.
- Open With leaves out apps meant for another desktop (`OnlyShowIn`/`NotShowIn`).
- Apps glasshouse starts get an activation token, so they open focused on GNOME and KDE Wayland.

## Spawn sites (the audit)
Other programs, which get the cleaned environment (`child_env::command`, or `app_command` for one that opens a window and should get a token):
1. `commands/launch.rs`: `xdg_open` (default-app fallback), `open_parent` (Reveal fallback), `open_url`, `spawn_vscode`, `run_script`, the external terminal (`spawn_terminal`, `spawn_terminal_profile`, `Terminal=true` entries); Windows: `explorer.exe /select`, `wt.exe`, `cmd /C start pwsh|powershell`.
2. `commands/open_with.rs`: `open_with_program`. `commands/xdg_apps.rs`: `launch_entry` (Open With, the default app).
3. `commands/git.rs`: `build_git_command` (every git run).
4. `commands/archive.rs`: `run_archive_tool`, `PipedTar::spawn`.
5. `commands/integration_xdg.rs`: `update-desktop-database`. `commands/integration_portal.rs`: `version_of` (another copy's `--version`).
6. `fatal.rs`: `xdg-open` for the log folder and the bug-report link.
7. `pty.rs`: `pty_spawn`, the drawer's shell (`child_env::pty_command`).
8. Windows only: `commands/wsl.rs` (`wsl.exe --list`), `commands/file_info.rs` and `commands/fs_ops.rs` (PowerShell).

glasshouse's own processes, which keep the environment as it is (`child_env::own_command`):
9. `resident.rs`: `window_command` (a window process), `start` (the resident). `portal.rs`: `run_chooser`. `fatal.rs`: `show` (`--fatal-dialog`).
10. `update.rs`: `app.restart()` is Tauri's own relaunch of `$APPIMAGE`; not a `Command` of ours, left as it is.

No process is started by `devices/` (udisks2 and GVfs over D-Bus), `commands/copy_items.rs`, the clipboard, drag-out or the watcher. On Windows, `ShellExecuteExW` (`win_open_with.rs`, `win_reveal.rs`, the opener plugin) starts apps through the shell with no environment of ours. Reveal on Linux is a D-Bus call (`FileManager1.ShowItems`), which gets the token as its startup ID.

## Design
- `src-tauri/src/child_env.rs` (new): the only place that calls `Command::new` or `CommandBuilder::new`. A test scans `src/` and fails on any other call outside test code.
  - What the AppImage's launcher did is undone by value, not by name: every variable loses the entries that point into `$APPDIR` (the launcher prepends them, so what's left is what was there before); the runtime's own (`APPIMAGE`, `APPDIR`, `ARGV0`, `OWD`) and the two it overwrites with a value that can't be told apart (`GTK_THEME`, `PYTHONDONTWRITEBYTECODE`) are removed. The working folder goes back to `$OWD`, which the runtime saved, when it's inside the AppDir. Pure function, tested against the real launcher's format (`AppRun` + Tauri's GTK hook).
  - Linux only. On Windows the functions are `Command::new`.
- **AppImage and X11:** the Tauri CLI this repo pins (2.12.4) embeds its GTK hook, with `export GDK_BACKEND=x11` already commented out, and rewrites the cached copy when it differs, so there's nothing to patch and the documented cached-script patch wouldn't apply. `release.yml` gets a check instead: the built AppImage's hook must not export `GDK_BACKEND`, or the build fails and the release stays a draft.
- **Terminals** (`commands/terminals.rs`, new): one table (program, label, how it takes a folder, how it takes a command, which desktops it's the default for). Order: the Preferences choice, xdg-terminal-exec, `$TERMINAL` (split into words), the desktop's default, x-terminal-emulator, the rest. `external_terminals` lists what's installed for Preferences; the choice travels as an argument.
- **pty:** `TERM`, `COLORTERM`, `TERM_PROGRAM`, `TERM_PROGRAM_VERSION` always set (the drawer is the terminal, whatever started the app).
- **Open With:** `OnlyShowIn`/`NotShowIn` parsed, applied to the list as `NoDisplay` is.
- **Activation:** a token per launch from `GdkAppLaunchContext` on the main thread (`app_windows.rs` `activation`), set as `XDG_ACTIVATION_TOKEN` and `DESKTOP_STARTUP_ID`. On X11 only for entries with `StartupNotify=true`.

## Steps
1. `child_env.rs`, every site routed, the scan test. 2. pty variables. 3. `OnlyShowIn`/`NotShowIn`. 4. Terminal table, detection, Preferences. 5. Activation tokens. 6. `release.yml`, docs (ARCHITECTURE, decision, `docs/testing/linux.md`, `windows.md`). 7. Checks, handoff.

## Status
- 2026-12-04: started.
- 2026-12-04, handed off mid-task to another agent (same worktree and branch). **Nothing below has been through clippy, `cargo test`, vitest or e2e.** The Rust lib compiled once in a debug AppImage build and `tsc -b` passed; the test modules have never compiled, so expect fixes. Branch is from main `4ecd930`; main is now `79fb5d1` and not merged in.

### Written (steps 1–5), unverified
- `src-tauri/src/child_env.rs` (new). API, kept small on purpose because tasks 55, 16 and 54 add spawns:
  - `command(program)`, `app_command(program, startup_notify)` (adds `DESKTOP_STARTUP_ID` and `XDG_ACTIVATION_TOKEN`), `own_command(exe)`, `pty_command(program)` (unix: `TERM`, `COLORTERM`, `TERM_PROGRAM=glasshouse`, `TERM_PROGRAM_VERSION`), Linux-only `set_for_self(key, value)`, `set_token_source`, `activation_token(program, startup_notify)`.
  - `mod appimage`: `cleaned(vars, roots)` is the pure function (environment in, AppDir roots in, environment out). `appdir_roots(appdir, exe)` only trusts `$APPDIR` when this exe is under it.
  - The scan test forbids `Command::new(`, `CommandBuilder::new(`, `env::set_var(` and `env::remove_var(` outside `child_env.rs` and test code. It skips `*_tests.rs`, `tests.rs`, `testing.rs`, and inline `#[cfg(test)]` modules up to a `}` in column 0; a nested test module may trip it.
- `src-tauri/src/child_env_tests.rs` (new): a simulated launcher built from the hook's and AppRun's formats, and a real `env` child. No recorded real environment yet.
- Every spawn site routed: `commands/{launch,open_with,xdg_apps,git,archive,integration_xdg,integration_portal,wsl,file_info,fs_ops}.rs`, `fatal.rs`, `pty.rs`, `resident.rs`, `portal.rs`; `startup.rs` uses `set_for_self`. The Windows branches were converted by reading only, never built.
- `commands/terminals.rs` + `terminals_tests.rs` (new, not Windows): the table, `pick`, `split_words`, `command`, `list`. `commands/launch_tests.rs` is deleted; its terminal tests moved here. New command `external_terminals` (registered in `lib.rs`, listed in `permissions/app.toml` under files-read).
- `xdg_apps.rs`: `only_show_in`, `not_show_in`, `startup_notify`, `shown_in`; three new tests in `xdg_apps_tests.rs`.
- Activation: `app_windows.rs` (`mint_launch_tokens`, `activation::mint_for_launches`, `launch_token`), called from `lib.rs` at Ready on Linux. The token is minted on the main thread through `run_on_main_thread` and a channel with a 300 ms wait. Reveal passes it as the `ShowItems` startup ID. Never run.
- Frontend: `src/api.ts` (`externalTerminals`, `setExternalTerminal`; `spawnTerminal` and `spawnTerminalProfile` now throw, and five commands pass `terminal`), `components.tsx` and `App.tsx` (`extTerminal` tweak), `handlers/fileOps.ts`, `handlers/target.ts`, `Terminal.tsx` (shows the error), `dialogs/Preferences.tsx` (`ExternalTerminalRow`) and its dom test. No new vitest tests yet; handler tests may need changes because `spawnTerminal` throws now.

### The lead's seven points
1. `set_for_self` remembering the old value, restored by `command`/`app_command`/`pty_command`; scan test covers `set_var`; `startup.rs` converted: written.
2. Cleanup by value, empty entries dropped, a variable left empty is unset: written. The "`XDG_DATA_DIRS` left as only `/usr/share` → unset" fallback was **left out on purpose**: the hook always writes `<appdir>/usr/share:/usr/share:` as a pair, `cleaned` drops that pair, and a `/usr/share` the user set themselves stays. Put this in the report for review. Reading a built AppImage's hooks for anything set that isn't a path into `$APPDIR`: **not done** (the list so far is from the hook source in the Tauri CLI and AppRun.c: `GTK_THEME`, `PYTHONDONTWRITEBYTECODE`, and `GST_REGISTRY_REUSE_PLUGIN_SCANNER` from the GStreamer hook, which this app doesn't bundle).
3. Pure function with cargo tests: written against the simulated launcher. The test on an environment recorded from a real AppImage run: **not done**.
4. What `own_command` starts from an AppImage: read, not run. `startup::self_exe()` returns `$APPIMAGE` when it's a file, so the resident, windows, chooser and fatal dialog each start through the AppImage file with their own mount, and a resident outlives the first process's mount. `own_command` undoes the image environment only when `exe` is the AppImage file (so mounts don't stack their variables) and keeps it for the inner binary (an extracted run). **Not checked against a real run.**
5. Windows plain, per-site flags kept: written by reading. Check every Linux-only item for the dead-code rule before handoff.
6. `docs/testing/linux.md` section **L22**: not written.
7. Small API: see above.

### Not started
- `release.yml`: a Linux-only step after tauri-action that extracts `apprun-hooks/*` from the built AppImage (`--appimage-extract`) and fails on an uncommented `export GDK_BACKEND` (`^[[:space:]]*export[[:space:]]+GDK_BACKEND\b`), or when no hook is found, on both the x64 and arm64 legs. Then `actionlint`, and try the script on a local debug AppImage. Don't trigger the workflow.
- Docs: `docs/ARCHITECTURE.md`, decisions `docs/decisions/2026-12-04-linux-launch-env-child-env.md` and `…-terminals.md`, L22, maybe a CLAUDE.md gotcha line (start processes through `child_env`).
- An e2e flow (planned, optional): a scratch `.desktop` with `StartupNotify=true` set as the default for `text/plain`, whose script dumps its environment; open `beta.txt` and assert the startup ID is there and nothing hangs.

### Learned, not written elsewhere
- Tauri CLI 2.12.4 embeds `linuxdeploy-plugin-gtk.sh` in its binary with `export GDK_BACKEND=x11` already commented out, and rewrites the cached copy when it differs. Checked in the CLI binary in `node_modules` and in the source at that tag.
- Launch chain: AppImage runtime (sets `APPIMAGE`, `APPDIR`, `ARGV0`, `OWD`) → linuxdeploy's bash `AppRun`, which sources the GTK hook (`GTK_DATA_PREFIX`, `GTK_THEME`, `XDG_DATA_DIRS`, `GSETTINGS_SCHEMA_DIR`, `GI_TYPELIB_PATH`, `GIO_MODULE_DIR`, `GTK_EXE_PREFIX`, `GTK_PATH`, `GTK_IM_MODULE_FILE`, `GDK_PIXBUF_MODULE_FILE`; its paths look like `$APPDIR//usr/...`) → `AppRun.wrapped` (AppImageKit's AppRun.c, cached at `~/.cache/tauri/AppRun-aarch64`: prepends to `PATH`, `LD_LIBRARY_PATH`, `PYTHONPATH`, `XDG_DATA_DIRS`, `PERLLIB`, `GSETTINGS_SCHEMA_DIR`, `QT_PLUGIN_PATH`, `GST_PLUGIN_SYSTEM_PATH(_1_0)`; sets `PYTHONHOME`; changes to `$APPDIR/usr`). Only `$OWD` is saved. A user's own `GTK_THEME` is lost for children, since the hook overwrites it.
- The harness refuses heredocs, inline python and `cd` to the shared checkout: write scripts to the scratchpad and run them by path.

### Next steps, in order
1. A debug AppImage build (`heavy-job -m 5G pnpm tauri build --debug --bundles appimage -- -j 4`) was still bundling at handoff; look for `src-tauri/target/debug/bundle/appimage/glasshouse_0.2.0_aarch64.AppImage`. `child_env.rs` changed after its compile started, so rebuild before using it for a real-run check. Disk was 24 GB free; don't build release.
2. `RUSTFLAGS="-D warnings" heavy-job cargo clippy --all-targets -j 4`, then `heavy-job -m 5G cargo test -j 2`, in `src-tauri`; fix what fails. `pnpm test`.
3. Record a real AppImage environment (scratch `HOME`/`XDG_*`, private bus as `e2e/harness.mjs` does; never the owner's installed app or services), add it as a cargo test, read the built hooks (point 2), check the resident → window environment (point 4).
4. `release.yml` check, docs, L22, the e2e flow.
5. Merge `main`, run every check in `release-push.md`'s worker rules, hand off with the report and CHANGELOG lines. For review: the dropped `XDG_DATA_DIRS` fallback, `own_command`'s rule, pty variables being unix-only, `spawnTerminal` now showing errors, the lost `GTK_THEME`.
