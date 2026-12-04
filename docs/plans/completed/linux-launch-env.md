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
- 2026-12-04: started; handed off mid-task (nothing had been through a check) to a second agent in the same worktree.
- 2026-12-04: **done.** Main merged twice (last at `316c1e7`). Checks in the worktree: see the handoff report to the lead (clippy, cargo test, vitest, wiring, notices, actionlint, site build and capture check, debug build, e2e).

### What was built
- Everything in "Design" above, plus:
- `child_env::keep_inherited_fds` (first call in `lib.rs` `run`): from an AppImage, the descriptors the process started with are marked close-on-exec, so children don't hold the image mounted (found in the real run below).
- `scripts/appimage-hooks-check.sh` and its step in `release.yml` (after tauri-action, Linux legs, x64 and arm64): fails on `export GDK_BACKEND`, on a hook variable that isn't a path in the image and isn't in its `KNOWN` list, or on no hooks. A cargo test keeps `KNOWN` in step with `child_env.rs`.
- Tests: `child_env.rs` (scan, set_for_self, close-on-exec, real `env` child), `child_env_tests.rs` (simulated launcher, three recorded real environments in `src-tauri/testdata/appimage-run/`), `terminals_tests.rs`, `xdg_apps_tests.rs` (OnlyShowIn/NotShowIn/StartupNotify), `src/externalTerminal.test.ts`, the Preferences row in `Preferences.dom.test.tsx`, e2e flow 10 (a desktop entry with `StartupNotify=true` gets a startup ID, twice, and starts in the file's folder).
- Docs: `docs/decisions/2026-12-04-linux-launch-env-child-env.md` and `…-terminals.md`, ARCHITECTURE (child_env, terminals, the convention, the release check), CLAUDE.md gotcha, hand checks L22 (`docs/testing/linux.md`) and W23 (`windows.md`; W22 was taken by menu-honesty at the merge).

### The lead's seven points
1. `set_for_self` remembers the old value; `command`/`app_command`/`own_command`/`pty_command` give it back; the scan test covers `set_var`/`remove_var`. Built.
2. Empty entries dropped, variables left empty unset: built. `XDG_DATA_DIRS`: the hook's own `<image>/usr/share:/usr/share` pair is dropped instead of "unset when exactly `/usr/share`", so a user's own `/usr/share` stays (decision file; flagged for review). The built hook was read: the only non-path variable it sets is `GTK_THEME` (and `APPDIR` when missing); `AppRun.wrapped` adds `PYTHONDONTWRITEBYTECODE=1`. Both are named in `OVERWRITTEN_VARS`.
3. Pure function with cargo tests, including environments recorded from a real AppImage run. Built.
4. Checked in a real run: the resident, window processes, the chooser and the fatal dialog start through `$APPIMAGE`, each with its own mount; a resident outlives the process that started it; a window started by the resident names only its own mount. Found and fixed: children held the starter's mount (the runtime's keep-mounted pipe); after the fix each mount went when its own process ended. Findings for task 49 below.
5. Windows: plain `Command::new`. `child_env.rs` passes `cargo clippy --target x86_64-pc-windows-msvc -D warnings` (lib and tests) in a scratch crate; the routed Windows call sites weren't built.
6. L22 written.
7. API: `command`, `app_command`, `own_command`, `pty_command`; Linux: `set_for_self`, `activation_token`, `set_token_source` (app_windows only), `keep_inherited_fds` (lib only).

### Real AppImage run
Debug AppImage of this branch, run under `xvfb-run` on a private bus (own service dir), `env -i` with scratch HOME/XDG and a short runtime dir; scripts kept outside the repo. Steps: a window on a git folder; close it; `--integration-on file-manager` (starts the resident and exits); `FileManager1.ShowFolders` (the resident starts a window); Ctrl+` in it through xdotool (the drawer's shell was `$SHELL`, a script saving its environment); stop the resident. Results are in the decision file. Opening a folder runs no git process (status is libgit2), and `--integration-on file-manager` runs no `update-desktop-database`, so `command` itself was checked through the drawer's shell (same code path) and the cargo test with a real `env` child.

### For task 49 (appimage-menu-entry)
- Every process of ours started from an AppImage goes through `$APPIMAGE` (`startup::self_exe`), so it needs that file to stay where it is: moving or replacing the AppImage while a resident runs leaves the resident running from its old mount, and its next window start fails or starts the new file (read from the code, not tried). The D-Bus service file also names `$APPIMAGE`.
- Each such start mounts the image again; a window from the resident pays that each time (not timed).
- Mesa opens `/dev/udmabuf` and a memfd without close-on-exec after start-up (seen as fds 10 and 11 in the app); `keep_inherited_fds` runs before them, so children still inherit those two. Harmless for mounts.

### For review
- The `XDG_DATA_DIRS` rule above, and that a user's own `GTK_THEME` and `GSETTINGS_SCHEMA_DIR` are lost for children of an AppImage (the hook overwrites them).
- `own_command` undoes the image only when `exe` is the AppImage file.
- pty variables are Unix only.
- `spawnTerminal` now rejects (main's menu-honesty made the same change; merged to `mustInvoke`).
- `keep_inherited_fds` marks every inherited descriptor above 2, not just the runtime's pipe (AppImage only).
- The terminal argument forms come from documentation; none was run.
