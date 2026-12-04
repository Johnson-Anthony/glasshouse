//! The environment of every process the app starts. Nothing else in the
//! crate calls `Command::new`, `CommandBuilder::new` or `std::env::set_var`:
//! a test here scans the source and fails on one that does.
//!
//! - `command`: another program (git, tar, xdg-open, a script).
//! - `app_command`: another program that opens a window (Open With, a
//!   terminal, an editor). As `command`, plus an activation token, so the
//!   window opens focused.
//! - `own_command`: glasshouse itself (a window process, the resident, the
//!   chooser, the fatal dialog).
//! - `pty_command`: the drawer's shell. As `command`, plus what tells
//!   programs which terminal they run in.
//! - `set_for_self`: a variable for this process alone.
//!
//! What another program must not get, on Linux:
//! - **What the app set for itself** (`set_for_self`): it gets what was
//!   there before.
//! - **A used activation token** (`DESKTOP_STARTUP_ID`,
//!   `XDG_ACTIVATION_TOKEN`).
//! - **An AppImage's own environment.** The AppImage starts through Tauri's
//!   `AppRun` and the linuxdeploy GTK hook, which point GTK, GLib, Python and
//!   the loader at the image (`GTK_THEME`, `GTK_PATH`, `LD_LIBRARY_PATH`,
//!   `XDG_DATA_DIRS`…) and move into `$APPDIR/usr`. Another app started with
//!   those loads the image's libraries and theme. Only `$OWD`, the folder
//!   the AppImage was started in, is saved; the rest is undone by value
//!   (`appimage::cleaned`).
//!
//! On Windows the commands are plain: nothing is changed. See
//! docs/decisions/2026-12-04-linux-launch-env-child-env.md.

use std::ffi::OsStr;
use std::process::Command;

use portable_pty::CommandBuilder;

/// A command for another program, with the environment it should get.
pub(crate) fn command(program: impl AsRef<OsStr>) -> Command {
    #[cfg_attr(not(target_os = "linux"), allow(unused_mut))]
    let mut cmd = Command::new(program);
    #[cfg(target_os = "linux")]
    linux::changes(true).apply(&mut cmd);
    cmd
}

/// A command for another program that opens a window. `startup_notify` is
/// its desktop entry's `StartupNotify`: on X11 only such an app gets a
/// startup ID, since one that never answers it leaves a busy pointer for
/// half a minute. On Wayland every app gets a token.
pub(crate) fn app_command(program: impl AsRef<OsStr>, startup_notify: bool) -> Command {
    #[cfg_attr(not(target_os = "linux"), allow(unused_mut))]
    let mut cmd = command(&program);
    #[cfg(target_os = "linux")]
    if let Some(token) = activation_token(program.as_ref(), startup_notify) {
        // GTK 3 and older toolkits read the first, GTK 4 and Qt 6 the second.
        cmd.env("DESKTOP_STARTUP_ID", &token).env("XDG_ACTIVATION_TOKEN", &token);
    }
    #[cfg(not(target_os = "linux"))]
    let _ = startup_notify;
    cmd
}

/// A command for glasshouse itself, `exe` being `startup::self_exe`. It
/// gets the environment this process was started with: what the app set
/// for itself and the used token go, as for any child (the caller sets a
/// new token). An AppImage's environment stays when `exe` is the binary
/// inside the image's folder, which needs it to find its libraries. When
/// `exe` is anywhere else (the AppImage file, where it was moved to,
/// another copy), it's undone first: an AppImage's launcher builds it
/// again, and left in, each generation would stack its paths on the last
/// one's, and the launcher's own helpers would run with the first image's
/// libraries.
pub(crate) fn own_command(exe: impl AsRef<OsStr>) -> Command {
    #[cfg_attr(not(target_os = "linux"), allow(unused_mut))]
    let mut cmd = Command::new(&exe);
    #[cfg(target_os = "linux")]
    linux::changes(linux::outside_image(exe.as_ref())).apply(&mut cmd);
    cmd
}

/// A command for a shell in the drawer's terminal.
pub(crate) fn pty_command(program: impl AsRef<OsStr>) -> CommandBuilder {
    #[cfg_attr(not(unix), allow(unused_mut))]
    let mut cmd = CommandBuilder::new(program);
    #[cfg(target_os = "linux")]
    linux::changes(true).apply_pty(&mut cmd);
    #[cfg(unix)]
    for (key, value) in PTY_VARS {
        cmd.env(key, value);
    }
    cmd
}

/// What the drawer's terminal says it is, whatever started the app: with
/// none of it (a start from the menu) programs draw without color or refuse
/// to run full-screen, and with another terminal's `TERM` (a start from
/// kitty or foot) they send sequences the drawer doesn't know. A shell
/// profile that sets its own still wins, since it runs afterwards. Not on
/// Windows, where consoles don't read `TERM` and Git Bash and WSL choose
/// their own.
#[cfg(unix)]
const PTY_VARS: [(&str, &str); 4] = [
    ("TERM", "xterm-256color"),
    ("COLORTERM", "truecolor"),
    ("TERM_PROGRAM", "glasshouse"),
    ("TERM_PROGRAM_VERSION", env!("CARGO_PKG_VERSION")),
];

/// Sets (or with None removes) an environment variable for this process
/// alone: every command made here gets what was there before. Call it
/// before anything starts a thread, as with `std::env::set_var`.
#[cfg(target_os = "linux")]
pub(crate) fn set_for_self(key: &str, value: Option<&OsStr>) {
    let mut own = crate::lock(&linux::SELF_VARS);
    if !own.iter().any(|(k, _)| k == key) {
        own.push((key.into(), std::env::var_os(key)));
    }
    match value {
        Some(v) => std::env::set_var(key, v),
        None => std::env::remove_var(key),
    }
}

/// In an AppImage, keeps the descriptors this process was started with
/// (past stdin, stdout and stderr) from passing to the programs it starts.
/// The AppImage runtime leaves a pipe open that keeps the image mounted
/// while anyone holds it, so every program started from here held
/// glasshouse's mount after glasshouse quit, and a resident or window
/// process kept the mount of the process that started it: one more mount
/// per generation. Call it first thing, before anything opens a file.
#[cfg(target_os = "linux")]
pub(crate) fn keep_inherited_fds() {
    if appimage::roots().is_none() {
        return;
    }
    let Ok(dir) = std::fs::read_dir("/proc/self/fd") else { return };
    let fds: Vec<i32> = dir.flatten().filter_map(|e| e.file_name().to_str()?.parse().ok()).filter(|&fd| fd > 2).collect();
    linux::close_on_exec(&fds);
}

/// Whether this process runs from an AppImage's folder (`$APPDIR` holds
/// this program), mounted or extracted. An `APPDIR` or `APPIMAGE`
/// inherited from another AppImage (a terminal started from one) doesn't
/// count.
#[cfg(target_os = "linux")]
pub(crate) fn in_appimage() -> bool {
    appimage::roots().is_some()
}

/// Whether `path` is inside the folder of the AppImage this process runs
/// from (its mount): the launcher puts `$APPDIR/usr/share` first in
/// `XDG_DATA_DIRS`, so the image's own files look installed.
#[cfg(target_os = "linux")]
pub(crate) fn inside_image(path: &std::path::Path) -> bool {
    use std::os::unix::ffi::OsStrExt;
    appimage::roots().is_some_and(|roots| appimage::under(path.as_os_str().as_bytes(), roots).is_some())
}

// ---------- activation tokens ----------

/// What mints a token for a launch: the running app, on its main thread
/// (`app_windows.rs`). Unset in the processes without a window (the
/// resident, the fatal dialog) and in tests.
#[cfg(target_os = "linux")]
type TokenSource = Box<dyn Fn(&OsStr, bool) -> Option<String> + Send + Sync>;

#[cfg(target_os = "linux")]
static TOKEN_SOURCE: std::sync::OnceLock<TokenSource> = std::sync::OnceLock::new();

/// Sets what `activation_token` asks. The first call wins.
#[cfg(target_os = "linux")]
pub(crate) fn set_token_source(source: impl Fn(&OsStr, bool) -> Option<String> + Send + Sync + 'static) {
    let _ = TOKEN_SOURCE.set(Box::new(source));
}

/// A fresh token for starting `program`: an xdg-activation token on
/// Wayland, a startup-notification ID on X11 (see `app_command` for
/// `startup_notify`). None when there's nothing to ask or it has none.
/// `app_command` sets it; this is for a launch that isn't a process of
/// ours (the FileManager1 call).
#[cfg(target_os = "linux")]
pub(crate) fn activation_token(program: &OsStr, startup_notify: bool) -> Option<String> {
    TOKEN_SOURCE.get()?(program, startup_notify).filter(|t| !t.is_empty())
}

// ---------- what a child's environment loses ----------

#[cfg(target_os = "linux")]
mod linux {
    use std::ffi::{OsStr, OsString};
    use std::path::PathBuf;
    use std::process::Command;
    use std::sync::Mutex;

    use portable_pty::CommandBuilder;

    use super::appimage;

    /// What `set_for_self` changed, with the value before.
    pub(super) static SELF_VARS: Mutex<Vec<(OsString, Option<OsString>)>> = Mutex::new(Vec::new());

    /// The launcher's token for this process's own first window
    /// (`startup::take_activation_token`): spent, so never passed on.
    const USED_TOKENS: [&str; 2] = ["DESKTOP_STARTUP_ID", "XDG_ACTIVATION_TOKEN"];

    /// How a child's environment differs from this process's.
    #[derive(Debug, Default, PartialEq, Eq)]
    pub(super) struct Changes {
        remove: Vec<OsString>,
        set: Vec<(OsString, OsString)>,
        /// The folder to start in, when this process's own is in the image.
        cwd: Option<PathBuf>,
    }

    impl Changes {
        pub fn apply(&self, cmd: &mut Command) {
            for key in &self.remove {
                cmd.env_remove(key);
            }
            for (key, value) in &self.set {
                cmd.env(key, value);
            }
            if let Some(dir) = &self.cwd {
                cmd.current_dir(dir);
            }
        }

        /// No folder: portable-pty starts in the home folder by itself.
        pub fn apply_pty(&self, cmd: &mut CommandBuilder) {
            for key in &self.remove {
                cmd.env_remove(key);
            }
            for (key, value) in &self.set {
                cmd.env(key, value);
            }
        }
    }

    /// Whether this process runs from an AppImage and `exe` is somewhere
    /// outside the image's folder: the AppImage file, where it was moved
    /// to, another copy, or an installed glasshouse. Each of those builds
    /// its own environment (or needs none); only the binary inside the
    /// image needs the image's.
    pub(super) fn outside_image(exe: &OsStr) -> bool {
        use std::os::unix::ffi::OsStrExt;
        appimage::roots().is_some_and(|roots| appimage::under(exe.as_bytes(), roots).is_none())
    }

    /// The changes for a child of this process. `undo_image`: also take an
    /// AppImage's environment back out.
    pub(super) fn changes(undo_image: bool) -> Changes {
        let now: Vec<(OsString, OsString)> = std::env::vars_os().collect();
        let roots = appimage::roots().filter(|_| undo_image);
        let vars = child_vars(now.clone(), &crate::lock(&SELF_VARS), roots);
        let mut changes = diff(&now, vars);
        if let Some(roots) = roots {
            changes.cwd = appimage::start_dir(roots);
        }
        changes
    }

    /// The environment a child gets, from this process's (`now`).
    pub(super) fn child_vars(
        now: Vec<(OsString, OsString)>,
        own: &[(OsString, Option<OsString>)],
        roots: Option<&[Vec<u8>]>,
    ) -> Vec<(OsString, OsString)> {
        let mut vars = now;
        for (key, before) in own {
            vars.retain(|(k, _)| k != key);
            if let Some(value) = before {
                vars.push((key.clone(), value.clone()));
            }
        }
        vars.retain(|(k, _)| !USED_TOKENS.iter().any(|t| k == t));
        match roots {
            Some(roots) => appimage::cleaned(vars, roots),
            None => vars,
        }
    }

    /// Marks each of `fds` close-on-exec. One that's gone (the listing's
    /// own) is skipped.
    pub(super) fn close_on_exec(fds: &[i32]) {
        for &fd in fds {
            // SAFETY: F_GETFD and F_SETFD only read and set the descriptor's
            // flags; a closed one fails with EBADF, which is ignored.
            unsafe {
                let flags = libc::fcntl(fd, libc::F_GETFD);
                if flags >= 0 && flags & libc::FD_CLOEXEC == 0 {
                    libc::fcntl(fd, libc::F_SETFD, flags | libc::FD_CLOEXEC);
                }
            }
        }
    }

    pub(super) fn diff(now: &[(OsString, OsString)], then: Vec<(OsString, OsString)>) -> Changes {
        let remove = now.iter().filter(|(k, _)| !then.iter().any(|(t, _)| t == k)).map(|(k, _)| k.clone()).collect();
        let set = then.into_iter().filter(|pair| !now.contains(pair)).collect();
        Changes { remove, set, cwd: None }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        fn vars(list: &[(&str, &str)]) -> Vec<(OsString, OsString)> {
            list.iter().map(|(k, v)| (k.into(), v.into())).collect()
        }

        #[test]
        fn a_child_gets_what_was_there_before_the_app_set_it() {
            let now = vars(&[
                ("HOME", "/home/u"),
                ("WEBKIT_X", "1"),
                ("LANG", "C"),
                ("DESKTOP_STARTUP_ID", "tok"),
                ("XDG_ACTIVATION_TOKEN", "tok"),
            ]);
            // WEBKIT_X wasn't set before; LANG was something else; GONE
            // was removed for the app and comes back.
            let own = vec![
                ("WEBKIT_X".into(), None),
                ("LANG".into(), Some("de_DE.UTF-8".into())),
                ("GONE".into(), Some("back".into())),
            ];
            let then = child_vars(now.clone(), &own, None);
            assert_eq!(then, vars(&[("HOME", "/home/u"), ("LANG", "de_DE.UTF-8"), ("GONE", "back")]));
            let changes = diff(&now, then);
            let removed: Vec<&str> = changes.remove.iter().filter_map(|k| k.to_str()).collect();
            assert_eq!(removed, ["WEBKIT_X", "DESKTOP_STARTUP_ID", "XDG_ACTIVATION_TOKEN"]);
            assert_eq!(changes.set, vars(&[("LANG", "de_DE.UTF-8"), ("GONE", "back")]));
        }

        /// A descriptor marked by `close_on_exec` doesn't reach a child; an
        /// unmarked one does. The child lists its own descriptors.
        #[test]
        fn marked_descriptors_stay_with_this_process() {
            // High numbers, so the listing's own descriptor in the child
            // (the lowest free one) can't be taken for one of these.
            let open_pipe = || {
                let mut fds = [0; 2];
                // SAFETY: pipe writes two descriptors into the array;
                // F_DUPFD copies one (without close-on-exec) to the lowest
                // free number from 900, and the original is closed.
                unsafe {
                    assert_eq!(libc::pipe(fds.as_mut_ptr()), 0);
                    fds.map(|fd| {
                        let high = libc::fcntl(fd, libc::F_DUPFD, 900);
                        assert!(high >= 900);
                        libc::close(fd);
                        high
                    })
                }
            };
            let (marked, kept) = (open_pipe(), open_pipe());
            close_on_exec(&marked);
            close_on_exec(&[-1, 1_000_000]);
            let out = super::super::command("ls").arg("/proc/self/fd").output().unwrap();
            let seen: Vec<i32> = String::from_utf8(out.stdout).unwrap().lines().filter_map(|l| l.parse().ok()).collect();
            for fd in marked {
                assert!(!seen.contains(&fd), "{fd} reached the child: {seen:?}");
            }
            for fd in kept {
                assert!(seen.contains(&fd), "{fd} didn't reach the child: {seen:?}");
            }
            for fd in marked.into_iter().chain(kept) {
                // SAFETY: closes the descriptors this test opened.
                unsafe { libc::close(fd) };
            }
        }

        /// The changes reach a real child: `env` prints what it was given.
        #[test]
        fn the_changes_are_what_a_started_program_sees() {
            let now = vars(&[("KEEP", "1"), ("DROP", "x"), ("CHANGE", "old"), ("PATH", "/usr/bin:/bin")]);
            let then = vars(&[("KEEP", "1"), ("CHANGE", "new"), ("PATH", "/usr/bin:/bin"), ("ADDED", "a b")]);
            let mut cmd = super::super::command("env");
            cmd.env_clear().envs(now.iter().cloned());
            diff(&now, then.clone()).apply(&mut cmd);
            let out = cmd.output().unwrap();
            let mut got: Vec<String> = String::from_utf8(out.stdout).unwrap().lines().map(String::from).collect();
            got.sort();
            let mut want: Vec<String> =
                then.iter().map(|(k, v)| format!("{}={}", k.to_str().unwrap(), v.to_str().unwrap())).collect();
            want.sort();
            assert_eq!(got, want);
        }
    }
}

// ---------- the AppImage ----------

#[cfg(target_os = "linux")]
mod appimage {
    use std::ffi::{OsStr, OsString};
    use std::os::unix::ffi::{OsStrExt, OsStringExt};
    use std::path::{Path, PathBuf};
    use std::sync::OnceLock;

    /// Set by the AppImage runtime for the app itself. Another app that
    /// reads `APPIMAGE` takes itself for this AppImage (Tauri and Electron
    /// apps restart and update "themselves" through it).
    pub(super) const RUNTIME_VARS: [&str; 4] = ["APPIMAGE", "APPDIR", "ARGV0", "OWD"];

    /// Set by the launcher to a value that doesn't name the image, so what
    /// it set can't be told from what was there, and nothing is saved:
    /// - `GTK_THEME`: the GTK hook sets `Adwaita:dark` or `Adwaita:light`,
    ///   which would put every GTK app started from here in Adwaita. A
    ///   `GTK_THEME` of the user's own is lost to those apps.
    /// - `PYTHONDONTWRITEBYTECODE`: `AppRun` sets 1.
    /// - `GST_REGISTRY_REUSE_PLUGIN_SCANNER`: the GStreamer hook sets `no`
    ///   (only in an image built with `bundleMediaFramework`, which this
    ///   one isn't).
    pub(super) const OVERWRITTEN_VARS: [&str; 3] = ["GTK_THEME", "PYTHONDONTWRITEBYTECODE", "GST_REGISTRY_REUSE_PLUGIN_SCANNER"];

    /// The image this process runs from, if any: `appdir_roots` of
    /// `$APPDIR` and this program.
    pub(super) fn roots() -> Option<&'static [Vec<u8>]> {
        static ROOTS: OnceLock<Option<Vec<Vec<u8>>>> = OnceLock::new();
        ROOTS
            .get_or_init(|| appdir_roots(std::env::var_os("APPDIR").as_deref(), std::env::current_exe().ok().as_deref()))
            .as_deref()
    }

    /// `$APPDIR` as the launcher may have written it, if `exe` (this
    /// program) is inside it: as given, and with links resolved (`AppRun`
    /// builds its entries from the resolved path). An `APPDIR` inherited
    /// from another AppImage, a terminal's say, isn't ours to undo.
    pub(super) fn appdir_roots(appdir: Option<&OsStr>, exe: Option<&Path>) -> Option<Vec<Vec<u8>>> {
        let given = Path::new(appdir?);
        if !given.is_absolute() {
            return None;
        }
        let trimmed = |p: &Path| {
            let mut b = p.as_os_str().as_bytes().to_vec();
            while b.len() > 1 && b.ends_with(b"/") {
                b.pop();
            }
            b
        };
        let mut roots = vec![trimmed(given)];
        if let Ok(real) = std::fs::canonicalize(given) {
            let real = trimmed(&real);
            if !roots.contains(&real) {
                roots.push(real);
            }
        }
        roots.retain(|r| r.len() > 1);
        let exe = exe?.as_os_str().as_bytes();
        under(exe, &roots).map(|_| roots)
    }

    /// What's left of `entry` after the root it's inside (`""` for the root
    /// itself), or None when it's somewhere else.
    pub(super) fn under<'a>(entry: &'a [u8], roots: &[Vec<u8>]) -> Option<&'a [u8]> {
        roots.iter().find_map(|root| {
            let rest = entry.strip_prefix(root.as_slice())?;
            (rest.is_empty() || rest.starts_with(b"/")).then_some(rest)
        })
    }

    /// Where a child starts when this process's folder is inside the image
    /// (`AppRun` moves into `$APPDIR/usr`): `$OWD`, where the runtime saves
    /// the folder the AppImage was started in, else the home folder.
    pub(super) fn start_dir(roots: &[Vec<u8>]) -> Option<PathBuf> {
        let here = std::env::current_dir().ok()?;
        under(here.as_os_str().as_bytes(), roots)?;
        let saved = ["OWD", "HOME"].into_iter().filter_map(std::env::var_os).map(PathBuf::from);
        saved.chain([PathBuf::from("/")]).find(|d| d.is_absolute() && d.is_dir() && under(d.as_os_str().as_bytes(), roots).is_none())
    }

    /// `vars` with what the AppImage's launcher did undone, for an image at
    /// `roots`: the environment the AppImage was started with, as far as
    /// it can be told.
    ///
    /// The launcher keeps no copy of what it changes, but it only prepends.
    /// `AppRun` builds `PATH`, `LD_LIBRARY_PATH`, `XDG_DATA_DIRS`,
    /// `PYTHONPATH`, `PERLLIB`, `GSETTINGS_SCHEMA_DIR`, `QT_PLUGIN_PATH` and
    /// the GStreamer paths as `<image entries>:<what was there>`, and sets
    /// `PYTHONHOME`; the GTK hook sets `GTK_PATH`, `GTK_EXE_PREFIX`,
    /// `GTK_DATA_PREFIX`, `GTK_IM_MODULE_FILE`, `GDK_PIXBUF_MODULE_FILE`,
    /// `GIO_MODULE_DIR` (`GIO_EXTRA_MODULES` in later versions) and
    /// `GI_TYPELIB_PATH` to paths in the image. So in every variable, by
    /// value and whatever its name, the entries inside the image go, and
    /// with them the empty entries the prepending leaves around a variable
    /// that wasn't set (an empty `PATH` or `LD_LIBRARY_PATH` entry means
    /// the current folder). What's left is what was there before; a
    /// variable with nothing left is removed. The variables that can't be
    /// told by value are named: `RUNTIME_VARS`, `OVERWRITTEN_VARS`.
    pub(super) fn cleaned(vars: Vec<(OsString, OsString)>, roots: &[Vec<u8>]) -> Vec<(OsString, OsString)> {
        let mut out = Vec::with_capacity(vars.len());
        for (key, value) in vars {
            let name = key.to_str().unwrap_or("");
            if RUNTIME_VARS.contains(&name) || OVERWRITTEN_VARS.contains(&name) {
                continue;
            }
            let entries: Vec<&[u8]> = value.as_bytes().split(|&b| b == b':').collect();
            if !entries.iter().any(|e| under(e, roots).is_some()) {
                out.push((key, value));
                continue;
            }
            let mut kept: Vec<&[u8]> = Vec::new();
            let mut i = 0;
            while i < entries.len() {
                match under(entries[i], roots) {
                    // The GTK hook's line is
                    // `XDG_DATA_DIRS="$APPDIR/usr/share:/usr/share:$XDG_DATA_DIRS"`:
                    // the `/usr/share` after its entry is its own too.
                    Some(b"/usr/share") if name == "XDG_DATA_DIRS" && entries.get(i + 1) == Some(&&b"/usr/share"[..]) => {
                        i += 1
                    }
                    Some(_) => {}
                    None if entries[i].is_empty() => {}
                    None => kept.push(entries[i]),
                }
                i += 1;
            }
            // Nothing left: it wasn't set. A child then gets the default,
            // which for `XDG_DATA_DIRS` is `/usr/local/share:/usr/share`.
            if !kept.is_empty() {
                out.push((key, OsString::from_vec(kept.join(&b':'))));
            }
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    /// The lines of `text` that aren't in a test module: from a
    /// `#[cfg(test)]` (or `#[cfg(all(test, …))]`) `mod name {` to the `}` in
    /// the first column that closes it.
    fn production_lines(text: &str) -> Vec<(usize, &str)> {
        let lines: Vec<&str> = text.lines().collect();
        let mut out = Vec::new();
        let mut in_tests = false;
        for (i, line) in lines.iter().enumerate() {
            if in_tests {
                in_tests = *line != "}";
            } else if line.starts_with("#[cfg(test)]") || line.starts_with("#[cfg(all(test") {
                // The attribute's item: an inline module opens a test block.
                let item = lines[i + 1..].iter().find(|l| !l.trim_start().starts_with("#[")).copied().unwrap_or("");
                in_tests = item.starts_with("mod ") && item.trim_end().ends_with('{');
            } else {
                out.push((i + 1, *line));
            }
        }
        out
    }

    #[test]
    fn production_lines_leave_out_test_modules_only() {
        let text = "fn a() {}\n#[cfg(test)]\nmod tests {\n    fn t() {\n    }\n}\nfn b() {}\n#[cfg(test)]\n#[path = \"x_tests.rs\"]\nmod x_tests;\nfn c() {}\n#[cfg(all(test, unix))]\nmod more {\n}\n";
        let kept: Vec<&str> = production_lines(text).into_iter().map(|(_, l)| l).collect();
        assert_eq!(kept, ["fn a() {}", "fn b() {}", "#[path = \"x_tests.rs\"]", "mod x_tests;", "fn c() {}"]);
    }

    /// A process started with `Command::new` anywhere else inherits the
    /// app's whole environment, an AppImage's included: start it with
    /// `child_env::command` (or `app_command`, `own_command`,
    /// `pty_command`). A variable set with `std::env::set_var` reaches
    /// every child: set it with `child_env::set_for_self`.
    #[test]
    fn every_process_starts_through_this_module() {
        const CALLS: [&str; 4] = ["Command::new(", "CommandBuilder::new(", "env::set_var(", "env::remove_var("];
        fn walk(dir: &Path, found: &mut Vec<String>) {
            for entry in std::fs::read_dir(dir).unwrap().flatten() {
                let path = entry.path();
                let name = entry.file_name().to_string_lossy().into_owned();
                if path.is_dir() {
                    walk(&path, found);
                    continue;
                }
                let test_file = name.ends_with("_tests.rs") || name == "tests.rs" || name == "testing.rs";
                if !name.ends_with(".rs") || test_file || name == "child_env.rs" {
                    continue;
                }
                let text = std::fs::read_to_string(&path).unwrap();
                for (n, line) in production_lines(&text) {
                    let code = line.split("//").next().unwrap_or("");
                    if CALLS.iter().any(|c| code.contains(c)) {
                        found.push(format!("{}:{n}: {}", path.display(), line.trim()));
                    }
                }
            }
        }
        let mut found = Vec::new();
        walk(&Path::new(env!("CARGO_MANIFEST_DIR")).join("src"), &mut found);
        assert!(
            found.is_empty(),
            "these go around child_env (use its command, app_command, own_command, pty_command or set_for_self):\n{}",
            found.join("\n")
        );
    }

    #[cfg(unix)]
    #[test]
    fn the_drawer_shell_is_told_its_terminal() {
        let cmd = super::pty_command("sh");
        let get = |key: &str| cmd.get_env(key).and_then(|v| v.to_str()).map(String::from);
        assert_eq!(get("TERM").as_deref(), Some("xterm-256color"));
        assert_eq!(get("COLORTERM").as_deref(), Some("truecolor"));
        assert_eq!(get("TERM_PROGRAM").as_deref(), Some("glasshouse"));
        assert_eq!(get("TERM_PROGRAM_VERSION").as_deref(), Some(env!("CARGO_PKG_VERSION")));
    }
}

#[cfg(all(test, target_os = "linux"))]
#[path = "child_env_tests.rs"]
mod appimage_tests;
