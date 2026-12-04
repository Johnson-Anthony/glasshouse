//! An AppImage's environment, undone (`appimage::cleaned`).

use std::collections::BTreeMap;
use std::ffi::{OsStr, OsString};
use std::path::Path;

use super::appimage::{appdir_roots, cleaned, OVERWRITTEN_VARS, RUNTIME_VARS};
use super::linux::{child_vars, diff};

const APPDIR: &str = "/tmp/.mount_glassAbCdEf";

fn vars(list: &[(&str, &str)]) -> Vec<(OsString, OsString)> {
    list.iter().map(|(k, v)| (k.into(), v.into())).collect()
}

fn roots() -> Vec<Vec<u8>> {
    vec![APPDIR.as_bytes().to_vec()]
}

/// As text, sorted, for a readable failure.
fn shown(env: Vec<(OsString, OsString)>) -> Vec<String> {
    let mut lines: Vec<String> = env.iter().map(|(k, v)| format!("{}={}", k.to_string_lossy(), v.to_string_lossy())).collect();
    lines.sort();
    lines
}

/// What an AppImage's launcher does to the environment it's started with,
/// written out from its two parts: Tauri's linuxdeploy GTK hook (its
/// `export` lines, as built on Ubuntu 22.04), then `AppRun` (AppImageKit's
/// AppRun.c, whose format strings are in the binary Tauri ships). The
/// recorded environment below is the check that this is what they do.
fn launched(session: &[(&str, &str)], appdir: &str) -> Vec<(OsString, OsString)> {
    let mut env: BTreeMap<String, String> = session.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect();
    let a = appdir;
    let old = |env: &BTreeMap<String, String>, key: &str| env.get(key).cloned().unwrap_or_default();
    // The runtime.
    env.insert("APPIMAGE".into(), "/home/u/Apps/glasshouse.AppImage".into());
    env.insert("APPDIR".into(), a.into());
    env.insert("ARGV0".into(), "./glasshouse.AppImage".into());
    env.insert("OWD".into(), "/home/u/Apps".into());
    // The GTK hook.
    env.insert("GTK_DATA_PREFIX".into(), a.into());
    env.insert("GTK_THEME".into(), "Adwaita:dark".into());
    let v = format!("{a}/usr/share:/usr/share:{}", old(&env, "XDG_DATA_DIRS"));
    env.insert("XDG_DATA_DIRS".into(), v);
    env.insert("GSETTINGS_SCHEMA_DIR".into(), format!("{a}//usr/share/glib-2.0/schemas"));
    env.insert("GI_TYPELIB_PATH".into(), format!("{a}//usr/lib/girepository-1.0"));
    env.insert("GIO_MODULE_DIR".into(), format!("{a}//usr/lib/gio/modules"));
    env.insert("GTK_EXE_PREFIX".into(), format!("{a}//usr"));
    env.insert("GTK_PATH".into(), format!("{a}//usr/lib/gtk-3.0"));
    env.insert("GTK_IM_MODULE_FILE".into(), format!("{a}//usr/lib/gtk-3.0/3.0.0/immodules.cache"));
    env.insert("GDK_PIXBUF_MODULE_FILE".into(), format!("{a}//usr/lib/gdk-pixbuf-2.0/2.10.0/loaders.cache"));
    // AppRun.
    env.insert("PYTHONHOME".into(), format!("{a}/usr/"));
    let v = format!("{a}/usr/bin/:{a}/usr/sbin/:{a}/usr/games/:{a}/bin/:{a}/sbin/:{}", old(&env, "PATH"));
    env.insert("PATH".into(), v);
    let v = format!(
        "{a}/usr/lib/:{a}/usr/lib/i386-linux-gnu/:{a}/usr/lib/x86_64-linux-gnu/:{a}/usr/lib32/:{a}/usr/lib64/:{a}/lib/:{a}/lib/i386-linux-gnu/:{a}/lib/x86_64-linux-gnu/:{a}/lib32/:{a}/lib64/:{}",
        old(&env, "LD_LIBRARY_PATH")
    );
    env.insert("LD_LIBRARY_PATH".into(), v);
    let v = format!("{a}/usr/share/pyshared/:{}", old(&env, "PYTHONPATH"));
    env.insert("PYTHONPATH".into(), v);
    let v = format!("{a}/usr/share/:{}", env.get("XDG_DATA_DIRS").cloned().unwrap_or("/usr/local/share/:/usr/share/".into()));
    env.insert("XDG_DATA_DIRS".into(), v);
    let v = format!("{a}/usr/share/perl5/:{a}/usr/lib/perl5/:{}", old(&env, "PERLLIB"));
    env.insert("PERLLIB".into(), v);
    let v = format!("{a}/usr/share/glib-2.0/schemas/:{}", old(&env, "GSETTINGS_SCHEMA_DIR"));
    env.insert("GSETTINGS_SCHEMA_DIR".into(), v);
    let v = format!(
        "{a}/usr/lib/qt4/plugins/:{a}/usr/lib/i386-linux-gnu/qt4/plugins/:{a}/usr/lib/x86_64-linux-gnu/qt4/plugins/:{a}/usr/lib32/qt4/plugins/:{a}/usr/lib64/qt4/plugins/:{a}/usr/lib/qt5/plugins/:{a}/usr/lib/i386-linux-gnu/qt5/plugins/:{a}/usr/lib/x86_64-linux-gnu/qt5/plugins/:{a}/usr/lib32/qt5/plugins/:{a}/usr/lib64/qt5/plugins/:{}",
        old(&env, "QT_PLUGIN_PATH")
    );
    env.insert("QT_PLUGIN_PATH".into(), v);
    let v = format!("{a}/usr/lib/gstreamer:{}", old(&env, "GST_PLUGIN_SYSTEM_PATH"));
    env.insert("GST_PLUGIN_SYSTEM_PATH".into(), v);
    let v = format!("{a}/usr/lib/gstreamer-1.0:{}", old(&env, "GST_PLUGIN_SYSTEM_PATH_1_0"));
    env.insert("GST_PLUGIN_SYSTEM_PATH_1_0".into(), v);
    env.insert("PYTHONDONTWRITEBYTECODE".into(), "1".into());
    env.into_iter().map(|(k, v)| (k.into(), v.into())).collect()
}

/// A desktop session's environment, with nothing of the launcher's kind
/// set by the user.
const SESSION: &[(&str, &str)] = &[
    ("HOME", "/home/u"),
    ("LANG", "en_GB.UTF-8"),
    ("PATH", "/home/u/.local/bin:/usr/local/bin:/usr/bin:/bin"),
    ("XDG_DATA_DIRS", "/home/u/.local/share/flatpak/exports/share:/usr/local/share:/usr/share"),
    ("XDG_CURRENT_DESKTOP", "GNOME"),
    ("WAYLAND_DISPLAY", "wayland-0"),
    ("DBUS_SESSION_BUS_ADDRESS", "unix:path=/run/user/1000/bus"),
    ("SSH_AUTH_SOCK", "/run/user/1000/keyring/ssh"),
];

#[test]
fn a_session_comes_back_as_it_was() {
    let polluted = launched(SESSION, APPDIR);
    assert!(polluted.len() > SESSION.len() + 15, "the launcher adds a lot");
    assert_eq!(shown(cleaned(polluted, &roots())), shown(vars(SESSION)));
}

#[test]
fn an_almost_empty_environment_comes_back_empty() {
    // Nothing the launcher prepends to was set: each is left as its own
    // entries and an empty one, and goes. No `PATH=""`, and no
    // `XDG_DATA_DIRS=/usr/share`, which would hide /usr/local/share.
    let session = [("HOME", "/home/u")];
    let polluted = launched(&session, APPDIR);
    let path = polluted.iter().find(|(k, _)| k == "PATH").unwrap().1.to_string_lossy().into_owned();
    assert!(path.ends_with("/sbin/:"), "the launcher leaves an empty entry: {path}");
    assert_eq!(shown(cleaned(polluted, &roots())), shown(vars(&session)));
}

#[test]
fn the_users_own_paths_stay_and_empty_entries_go() {
    let session = [
        ("HOME", "/home/u"),
        ("PATH", "/opt/tools/bin:/usr/bin"),
        ("LD_LIBRARY_PATH", "/opt/tools/lib"),
        ("PYTHONPATH", "/home/u/py"),
        ("PERLLIB", "/home/u/perl"),
        ("QT_PLUGIN_PATH", "/opt/qt/plugins"),
        ("GST_PLUGIN_SYSTEM_PATH_1_0", "/opt/gst"),
        ("GSETTINGS_SCHEMA_DIR", "/home/u/schemas"),
        ("XDG_DATA_DIRS", "/usr/share"),
    ];
    let cleaned_env = cleaned(launched(&session, APPDIR), &roots());
    // GSETTINGS_SCHEMA_DIR is one the GTK hook overwrites before AppRun
    // prepends to it, so the user's is gone: nothing brings it back.
    let want: Vec<(&str, &str)> = session.iter().copied().filter(|(k, _)| *k != "GSETTINGS_SCHEMA_DIR").collect();
    assert_eq!(shown(cleaned_env), shown(vars(&want)));

    // An empty entry among the image's (the current folder, to the loader
    // and the shell) goes with them.
    let env = vars(&[("LD_LIBRARY_PATH", &format!("{APPDIR}/usr/lib/::/opt/lib:")), ("PATH", &format!(":{APPDIR}/usr/bin/"))]);
    assert_eq!(shown(cleaned(env, &roots())), ["LD_LIBRARY_PATH=/opt/lib"]);
}

#[test]
fn what_the_launcher_sets_outright_is_removed() {
    // A GTK_THEME of the user's own can't be told from the hook's.
    let session = [("HOME", "/home/u"), ("GTK_THEME", "Yaru-dark"), ("PYTHONDONTWRITEBYTECODE", "1")];
    assert_eq!(shown(cleaned(launched(&session, APPDIR), &roots())), ["HOME=/home/u"]);
    // The GStreamer hook's switch (an image built with bundleMediaFramework).
    let env = vars(&[("GST_REGISTRY_REUSE_PLUGIN_SCANNER", "no"), ("GST_PLUGIN_SCANNER_1_0", &format!("{APPDIR}/usr/lib/x"))]);
    assert!(cleaned(env, &roots()).is_empty());
    // GDK_BACKEND isn't the launcher's (release.yml checks the hook
    // doesn't set it), so one that's there is the user's.
    let env = vars(&[("GDK_BACKEND", "x11")]);
    assert_eq!(shown(cleaned(env, &roots())), ["GDK_BACKEND=x11"]);
}

/// release.yml's hook check lets a hook set a variable to something that
/// isn't a path in the image only when it's named here, since `cleaned`
/// can't take such a value out by itself.
#[test]
fn the_release_check_allows_only_what_cleaned_removes_by_name() {
    let script = include_str!("../../scripts/appimage-hooks-check.sh");
    let known = script
        .lines()
        .find_map(|l| l.strip_prefix("KNOWN=\"")?.strip_suffix('"'))
        .expect("KNOWN=\"…\" in scripts/appimage-hooks-check.sh");
    assert!(!known.trim().is_empty());
    for name in known.split_whitespace() {
        assert!(RUNTIME_VARS.contains(&name) || OVERWRITTEN_VARS.contains(&name), "{name} is in KNOWN but child_env keeps it");
    }
}

#[test]
fn xdg_data_dirs_loses_what_the_hook_put_around_it() {
    let after = |session: &[(&str, &str)]| -> Option<String> {
        let out = cleaned(launched(session, APPDIR), &roots());
        out.into_iter().find(|(k, _)| k == "XDG_DATA_DIRS").map(|(_, v)| v.to_string_lossy().into_owned())
    };
    // Unset: the hook leaves `<image>:/usr/share:`. A child gets no
    // variable, so the default (/usr/local/share:/usr/share) applies.
    assert_eq!(after(&[]), None);
    // The hook's /usr/share goes; the session's own order stays.
    assert_eq!(after(&[("XDG_DATA_DIRS", "/usr/local/share:/usr/share")]).as_deref(), Some("/usr/local/share:/usr/share"));
    assert_eq!(after(&[("XDG_DATA_DIRS", "/opt/share")]).as_deref(), Some("/opt/share"));
    // AppRun alone (an image without the GTK hook): its default comes back.
    let env = vars(&[("XDG_DATA_DIRS", &format!("{APPDIR}/usr/share/:/usr/local/share/:/usr/share/"))]);
    assert_eq!(shown(cleaned(env, &roots())), ["XDG_DATA_DIRS=/usr/local/share/:/usr/share/"]);
    // A session that had exactly /usr/share keeps it: only the hook's own
    // copy, the one right after its entry, goes.
    assert_eq!(after(&[("XDG_DATA_DIRS", "/usr/share")]).as_deref(), Some("/usr/share"));
}

#[test]
fn only_entries_inside_the_image_are_touched() {
    let env = vars(&[
        // Another AppImage's folder, and a folder whose name starts alike.
        ("PATH", "/tmp/.mount_otherXyZ/usr/bin:/tmp/.mount_glassAbCdEfX/bin:/usr/bin"),
        // Not a path list: nothing in it is an entry inside the image.
        ("SOME_URL", "file:///tmp/.mount_glassAbCdEf/usr/share/doc"),
        ("NOTE", "started from /tmp/.mount_glassAbCdEf"),
        ("EMPTY", ""),
        ("LS_COLORS", "di=01;34:ln=01;36::ex=01;32"),
    ]);
    assert_eq!(shown(cleaned(env.clone(), &roots())), shown(env));
    // The image's folder itself, and anything under it, with either form
    // of its path.
    let two = vec![b"/tmp/.mount_glassAbCdEf".to_vec(), b"/private/tmp/.mount_glassAbCdEf".to_vec()];
    let env = vars(&[
        ("GTK_DATA_PREFIX", APPDIR),
        ("GTK_EXE_PREFIX", "/tmp/.mount_glassAbCdEf//usr"),
        ("PWD", "/private/tmp/.mount_glassAbCdEf/usr"),
        ("KEEP", "/private/tmp/elsewhere"),
    ]);
    assert_eq!(shown(cleaned(env, &two)), ["KEEP=/private/tmp/elsewhere"]);
}

#[test]
fn the_image_is_only_this_programs_own() {
    let t = crate::commands::testing::Scratch::new("child-env-appdir");
    let appdir = t.join("mount");
    std::fs::create_dir_all(appdir.join("usr/bin")).unwrap();
    let exe = appdir.join("usr/bin/glasshouse");
    let as_bytes = |p: &Path| p.to_string_lossy().into_owned().into_bytes();

    let roots = appdir_roots(Some(appdir.as_os_str()), Some(&exe)).unwrap();
    assert_eq!(roots[0], as_bytes(&appdir));
    // A trailing slash on $APPDIR doesn't matter.
    let slashed = format!("{}/", appdir.display());
    assert_eq!(appdir_roots(Some(OsStr::new(&slashed)), Some(&exe)).unwrap()[0], as_bytes(&appdir));
    // Reached through a link: both spellings count, since AppRun writes
    // the resolved one.
    let link = t.join("link");
    std::os::unix::fs::symlink(&appdir, &link).unwrap();
    let real = std::fs::canonicalize(&appdir).unwrap();
    let both = appdir_roots(Some(link.as_os_str()), Some(&real.join("usr/bin/glasshouse"))).unwrap();
    assert_eq!(both, [as_bytes(&link), as_bytes(&real)]);

    // Not ours: no $APPDIR, a relative one, or one this program isn't in
    // (inherited from an AppImage that started glasshouse).
    assert!(appdir_roots(None, Some(&exe)).is_none());
    assert!(appdir_roots(Some(OsStr::new("mount")), Some(&exe)).is_none());
    assert!(appdir_roots(Some(appdir.as_os_str()), Some(Path::new("/usr/bin/glasshouse"))).is_none());
    assert!(appdir_roots(Some(appdir.as_os_str()), None).is_none());
    assert!(appdir_roots(Some(OsStr::new("/")), Some(&exe)).is_none());
}

/// End to end: a program started from the launcher's environment with the
/// changes `command` makes sees the session's. `env` prints what it got.
#[test]
fn a_program_started_from_an_appimage_sees_the_session() {
    let mut session: Vec<(&str, &str)> = SESSION.to_vec();
    // `env` itself is found through the child's PATH.
    session.retain(|(k, _)| *k != "PATH");
    session.push(("PATH", "/usr/local/bin:/usr/bin:/bin"));
    let mut now = launched(&session, APPDIR);
    // The app's own doings: a spent token, and a variable for itself.
    now.push(("DESKTOP_STARTUP_ID".into(), "spent".into()));
    now.push(("WEBKIT_FOR_SELF".into(), "1".into()));
    let own = vec![("WEBKIT_FOR_SELF".into(), None)];
    let then = child_vars(now.clone(), &own, Some(&roots()));

    let mut cmd = std::process::Command::new("env");
    cmd.env_clear().envs(now.iter().cloned());
    diff(&now, then).apply(&mut cmd);
    let out = cmd.output().unwrap();
    assert!(out.status.success());
    let mut got: Vec<String> = String::from_utf8(out.stdout).unwrap().lines().map(String::from).collect();
    got.sort();
    assert_eq!(got, shown(vars(&session)));
}

// ---------- recorded from a real AppImage ----------
//
// testdata/appimage-run/ holds environments read from /proc/<pid>/environ
// in a run of a debug AppImage of this app (Tauri CLI 2.12.4, aarch64), on
// 2026-12-04, under Xvfb and a private session bus, with scratch HOME and
// XDG folders. Paths were then renamed (`/home/u`, `/run/user/1000`); the
// image's mount paths are as they were.
// - session.env: what the AppImage was started with (an `env -i` list, plus
//   DISPLAY and XAUTHORITY from xvfb-run, DBUS_SESSION_BUS_ADDRESS from
//   dbus-run-session, PWD and SHLVL from the bash scripts on the way).
// - launched.env: the app's own environment, after the runtime, AppRun and
//   the GTK hook.
// - window-from-resident.env: a window process the resident started
//   (FileManager1.ShowFolders); the resident was started by
//   `--integration-on` run from the AppImage. Both went through
//   `own_command` and `$APPIMAGE`, each with a mount of its own.
// - drawer-shell.env: the drawer's shell in that window (`$SHELL` was a
//   script that saved its environment), through `pty_command`.

fn recorded(name: &str) -> Vec<(OsString, OsString)> {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("testdata/appimage-run").join(name);
    let text = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
    text.lines()
        .filter(|l| !l.is_empty() && !l.starts_with('#'))
        .map(|l| {
            let (k, v) = l.split_once('=').unwrap_or_else(|| panic!("{name}: {l}"));
            (k.into(), v.into())
        })
        .collect()
}

fn get<'a>(env: &'a [(OsString, OsString)], key: &str) -> Option<&'a str> {
    env.iter().find(|(k, _)| k == key).and_then(|(_, v)| v.to_str())
}

/// The roots for a recorded environment's own `APPDIR`.
fn recorded_roots(env: &[(OsString, OsString)]) -> Vec<Vec<u8>> {
    vec![get(env, "APPDIR").expect("APPDIR").as_bytes().to_vec()]
}

#[test]
fn a_real_appimage_environment_comes_back_as_it_was_started() {
    let launched = recorded("launched.env");
    let session = recorded("session.env");
    assert!(get(&launched, "LD_LIBRARY_PATH").unwrap().contains("/tmp/.mount_"), "the recording is from inside the image");
    assert_eq!(shown(cleaned(launched, &recorded_roots(&recorded("launched.env")))), shown(session));
}

#[test]
fn a_window_from_the_resident_has_one_images_paths_and_comes_back_too() {
    let window = recorded("window-from-resident.env");
    let appdir = get(&window, "APPDIR").unwrap().to_string();
    // own_command undid the resident's image before the AppImage ran again:
    // every mount path in it is this process's own.
    for (k, v) in &window {
        let v = v.to_string_lossy();
        for (i, _) in v.match_indices("/tmp/.mount_") {
            assert!(v[i..].starts_with(&appdir), "{k:?} names another image: {v}");
        }
    }
    let session = recorded("session.env");
    let back = cleaned(window, &[appdir.into_bytes()]);
    for key in ["PATH", "LD_LIBRARY_PATH", "PYTHONPATH", "XDG_DATA_DIRS", "HOME", "XDG_RUNTIME_DIR", "GDK_BACKEND"] {
        assert_eq!(get(&back, key), get(&session, key), "{key}");
    }
    for key in RUNTIME_VARS.iter().chain(&OVERWRITTEN_VARS).chain(&["PYTHONHOME", "GTK_PATH", "GSETTINGS_SCHEMA_DIR", "PERLLIB"]) {
        assert_eq!(get(&back, key), None, "{key}");
    }
}

#[test]
fn the_real_drawer_shell_got_the_session_and_its_terminal() {
    let shell = recorded("drawer-shell.env");
    let session = recorded("session.env");
    for (k, v) in &shell {
        assert!(!v.to_string_lossy().contains(".mount_"), "{k:?} points into the image");
    }
    for key in RUNTIME_VARS.iter().chain(&OVERWRITTEN_VARS).chain(&["PYTHONHOME", "GTK_PATH", "DESKTOP_STARTUP_ID", "XDG_ACTIVATION_TOKEN"]) {
        assert_eq!(get(&shell, key), None, "{key}");
    }
    for key in ["PATH", "LD_LIBRARY_PATH", "PYTHONPATH", "XDG_DATA_DIRS", "HOME"] {
        assert_eq!(get(&shell, key), get(&session, key), "{key}");
    }
    assert_eq!(get(&shell, "TERM"), Some("xterm-256color"));
    assert_eq!(get(&shell, "COLORTERM"), Some("truecolor"));
    assert_eq!(get(&shell, "TERM_PROGRAM"), Some("glasshouse"));
    assert_eq!(get(&shell, "PWD"), Some("/home/u/repo"), "it started in the folder it was opened in");
}
