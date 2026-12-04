# linux-launch-env: the environment of the programs glasshouse starts

Date: 2026-12-04. Task 37 of `docs/plans/active/survey-3.md`. Code: `src-tauri/src/child_env.rs` and `child_env_tests.rs`, every spawn site (listed in `docs/plans/completed/linux-launch-env.md`), `app_windows.rs` (`activation::mint_for_launches`), `commands/xdg_apps.rs` (`OnlyShowIn`, `NotShowIn`, `StartupNotify`), `scripts/appimage-hooks-check.sh` and its step in `.github/workflows/release.yml`.

## Context
An AppImage starts through three layers, and each changes the environment the app, and so every program it starts, gets:
1. **The runtime** sets `APPIMAGE` (the file), `APPDIR` (its mount, `/tmp/.mount_glass…`), `ARGV0` and `OWD` (the folder it was started in).
2. **linuxdeploy's `AppRun`** (a bash script) sources Tauri's GTK hook, `apprun-hooks/linuxdeploy-plugin-gtk.sh`, which sets `GTK_THEME=Adwaita:light` or `:dark`, `GTK_DATA_PREFIX`, `GTK_EXE_PREFIX`, `GTK_PATH`, `GTK_IM_MODULE_FILE`, `GDK_PIXBUF_MODULE_FILE`, `GIO_MODULE_DIR`, `GI_TYPELIB_PATH` and `GSETTINGS_SCHEMA_DIR` to paths in the image, and `XDG_DATA_DIRS="$APPDIR/usr/share:/usr/share:$XDG_DATA_DIRS"`.
3. **`AppRun.wrapped`** (AppImageKit's AppRun.c) prepends the image's folders to `PATH`, `LD_LIBRARY_PATH`, `PYTHONPATH`, `XDG_DATA_DIRS`, `PERLLIB`, `GSETTINGS_SCHEMA_DIR`, `QT_PLUGIN_PATH`, `GST_PLUGIN_SYSTEM_PATH` and `GST_PLUGIN_SYSTEM_PATH_1_0`, sets `PYTHONHOME` and `PYTHONDONTWRITEBYTECODE=1`, and changes into `$APPDIR/usr`.

Every program glasshouse started inherited all of it: an editor opened with Open With loaded the image's GTK modules and libraries and was forced into Adwaita; a terminal started in `$APPDIR/usr`; git, tar and 7-Zip ran with the image's `LD_LIBRARY_PATH`; another AppImage or Electron app read `APPIMAGE` and took itself for glasshouse when restarting or updating. The survey also said the hook forces X11 (`GDK_BACKEND=x11`).

## Decisions

**One module starts every process.** `child_env.rs` is the only place that calls `Command::new` or `CommandBuilder::new`, and the only place that changes this process's own environment. `every_process_starts_through_this_module` scans `src/` and fails on `Command::new(`, `CommandBuilder::new(`, `env::set_var(` or `env::remove_var(` anywhere else outside test code (`*_tests.rs`, `tests.rs`, `testing.rs`, and inline `#[cfg(test)]` modules up to the `}` in the first column that closes them). The API is small on purpose, since other branches add spawns:
- `command(program)`: another program (git, tar, 7-Zip, xdg-open as a fallback, a script).
- `app_command(program, startup_notify)`: another program that opens a window (Open With, a terminal, VS Code, xdg-open). As `command`, plus a fresh activation token.
- `own_command(exe)`: glasshouse itself (`startup::self_exe`): a window process, the resident, the chooser, the fatal dialog.
- `pty_command(program)`: the drawer's shell. As `command`, plus the terminal variables below.
- `set_for_self(key, value)` (Linux): a variable for this process alone; children get what was there before.
- `activation_token(program, startup_notify)` (Linux): a token for a launch that isn't a process of ours (the `FileManager1.ShowItems` call of Reveal).

**An AppImage's additions are undone by value, not by name** (`appimage::cleaned`, a pure function). The launcher keeps no copy of what it changes, but it only ever prepends paths in the image. So in every variable, whatever its name, the `:`-separated entries inside `$APPDIR` go, with the empty entries the prepending leaves when a variable wasn't set (an empty `PATH` or `LD_LIBRARY_PATH` entry means the current folder). What's left is what was there before; a variable with nothing left is unset. Variables that aren't path lists can't be told apart by value, so they're named:
- `RUNTIME_VARS`: `APPIMAGE`, `APPDIR`, `ARGV0`, `OWD`.
- `OVERWRITTEN_VARS`: `GTK_THEME` (the hook's `Adwaita:…`), `PYTHONDONTWRITEBYTECODE` (AppRun's `1`), and `GST_REGISTRY_REUSE_PLUGIN_SCANNER` (the GStreamer hook's, only in an image built with `bundleMediaFramework`, which this one isn't).

`$APPDIR` counts only when this program's own executable is inside it (`appdir_roots`), as given and with links resolved: an `APPDIR` inherited from another AppImage that started glasshouse isn't ours to undo. A child whose folder would be the image's (`AppRun` moved there) starts in `$OWD`, else the home folder.

**`XDG_DATA_DIRS`:** the hook writes `<image>/usr/share:/usr/share:` before the old value. `cleaned` drops the image's entry and the `/usr/share` right after it, so an unset `XDG_DATA_DIRS` comes back unset (a child then gets the spec's default, `/usr/local/share:/usr/share`) and a set one comes back as it was. This replaces the fallback the lead asked about ("unset it if left as exactly `/usr/share`"): that would also unset a `/usr/share` the user set themselves, while dropping the hook's own pair catches the hook's addition exactly. A tested case keeps a session's own `XDG_DATA_DIRS=/usr/share`.

**What's lost:** a `GTK_THEME` or `GSETTINGS_SCHEMA_DIR` the user set before starting the AppImage, since the hook overwrites both and nothing keeps the old value. Children get neither, which is the desktop's default; an Adwaita theme forced on every app would be worse.

**What the app sets for itself goes back.** `startup::take_activation_token` moves the launcher's token between `XDG_ACTIVATION_TOKEN` and `DESKTOP_STARTUP_ID` for GTK through `set_for_self`, which remembers the value before. Children get the value before, and never `DESKTOP_STARTUP_ID` or `XDG_ACTIVATION_TOKEN` from this process: a token is spent once used.

**glasshouse's own processes.** `startup::self_exe` is `$APPIMAGE` in an AppImage, so a window process, the resident, the chooser and the fatal dialog start through the AppImage file, each with a mount of its own: a resident outlives the process that started it and its mount. Such a start goes through the launcher again, so `own_command` undoes the image's environment first; left in, each generation would stack its paths on the last one's. When `exe` is the binary inside an extracted AppDir (no `$APPIMAGE` file), the environment is kept, since that binary needs it to find the image's libraries.

**An AppImage's mount isn't passed on.** The AppImage runtime (type2) leaves a pipe open in the app (fd 3, without close-on-exec) that keeps the image mounted while any process holds it. Every process glasshouse started inherited it, so an editor opened with Open With kept glasshouse's mount after glasshouse quit, and in the real run below the resident kept the mount of the `--integration-on` process that started it, and the window the resident started kept the resident's: one more squashfs mount per generation. `keep_inherited_fds`, the first call in `run`, marks every descriptor above 2 that the process was started with close-on-exec, only when running from an AppImage. glasshouse itself keeps them open, so its own mount stays for as long as it runs; its own processes start through the AppImage file and get a mount of their own.

**Activation tokens.** `app_command` asks the running app for a token (`app_windows.rs`): GDK's `AppLaunchContext` on the main thread, through `run_on_main_thread` and a channel with a 300 ms wait, so a busy main thread makes a launch go without a token rather than late. On Wayland it's an xdg-activation token tied to the newest input (GTK 3.24.30+); on X11 a startup-notification ID, only for desktop entries with `StartupNotify=true`, since one that never answers leaves a busy pointer for up to 30 s. It's set as both `DESKTOP_STARTUP_ID` (GTK 3, older toolkits) and `XDG_ACTIVATION_TOKEN` (GTK 4, Qt 6). Processes without a window (the resident, the fatal dialog) have no source and start programs without one.

**The drawer's terminal says what it is.** `pty_command` always sets `TERM=xterm-256color`, `COLORTERM=truecolor`, `TERM_PROGRAM=glasshouse` and `TERM_PROGRAM_VERSION`: started from a menu, glasshouse has no `TERM`, and started from kitty or foot it has theirs, which the drawer (xterm.js) doesn't speak. A shell profile that sets its own still wins. Unix only: Windows consoles don't read `TERM`.

**Open With leaves out apps for another desktop.** `OnlyShowIn` and `NotShowIn` are parsed and applied with `XDG_CURRENT_DESKTOP`'s names in order, the first named one deciding, as GLib does; such an app is still used when it's the type's default, as `NoDisplay` ones are.

**X11 isn't forced, and a release checks it stays so.** The Tauri CLI this repo pins (2.12.4) embeds the GTK hook with `export GDK_BACKEND=x11` already commented out, and rewrites the cached copy whenever it differs, so the survey's fix (patching the cached hook in `release.yml`) has nothing to patch and wouldn't stick. Instead `release.yml` runs `scripts/appimage-hooks-check.sh` on each Linux build's AppImage: it extracts `apprun-hooks/` (`--appimage-extract`, no FUSE needed) and fails when a hook exports `GDK_BACKEND`, when a hook exports a variable whose value isn't a path in the image and isn't named in its `KNOWN` list, or when no hook is found. The publish job needs every build, so a failure leaves the release a draft. A cargo test checks `KNOWN` only names variables `cleaned` removes by name.

**Windows:** the four commands are plain `Command::new` (and `CommandBuilder::new`), with each site's own flags (`CREATE_NO_WINDOW`) kept. Nothing is changed there.

**The API also has** `keep_inherited_fds()` (Linux), called once from `run`.

## Checked against a real AppImage
A debug AppImage of this branch (aarch64, Tauri CLI 2.12.4) ran under Xvfb on a private session bus with a scratch home, started with `env -i` and a session list that had `PYTHONPATH`, `LD_LIBRARY_PATH` and `XDG_DATA_DIRS` of its own:
- Its hook (`apprun-hooks/linuxdeploy-plugin-gtk.sh`) has `export GDK_BACKEND=x11` commented out; the only variable it sets that isn't a path in the image is `GTK_THEME` (`APPDIR` is set only when it's missing). `AppRun.wrapped`'s strings match the list above. `scripts/appimage-hooks-check.sh` passes on it and fails on three made-up images (a `GDK_BACKEND` export, an unknown variable, no hooks).
- The app's environment (`/proc/<pid>/environ`) is in `src-tauri/testdata/appimage-run/launched.env`; `cleaned` turns it back into exactly what the AppImage was started with (a cargo test). The `XDG_DATA_DIRS` the app had was `<image>/usr/share/:<image>/usr/share:/usr/share:/usr/local/share:/usr/share`.
- `--integration-on file-manager` run from the AppImage started the resident through `$APPIMAGE`; it kept running after that process exited, from a mount of its own. A `FileManager1.ShowFolders` call made it start a window process, through `$APPIMAGE` again, whose environment named only its own mount (no stacking), and which kept running when the resident was stopped.
- The drawer's shell in that window (opened with Ctrl+` through xdotool) got the session's `PATH`, `LD_LIBRARY_PATH`, `PYTHONPATH` and `XDG_DATA_DIRS`, nothing pointing into the image, no `GTK_THEME` or `APPIMAGE`, the `TERM` variables, and the window's folder as its folder.
- Before `keep_inherited_fds`, the mount of the `--integration-on` process stayed after it exited, held by the resident, and the resident's stayed after it was stopped, held by its window. With it, the same run left one mount per running process: each went when its own process ended.

Not run: a real desktop session (GNOME or KDE Wayland), any terminal emulator, Open With of a real app, git through `git_run` (opening a folder reads status with libgit2, so no git process ran), the activation token on Wayland. The X11 startup ID is checked by e2e flow 10 with the debug binary, not the AppImage.
