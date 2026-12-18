// Most of these tests are unix-only, so on Windows some imports go unused.
#![cfg_attr(not(unix), allow(unused_imports))]

use super::*;
use crate::commands::integration_portal::{self as portal, HealPaths};
use crate::commands::integration_xdg::{self as xdg};
use crate::commands::testing::{put, read, tree, Scratch};
use crate::commands::xdg_apps::{exec_argvs, XdgDirs};
use crate::APP_ID;

fn places(root: &Scratch) -> Places {
    Places {
        xdg: XdgDirs {
            data_home: root.join("data"),
            data_dirs: vec![root.join("sys")],
            config_home: root.join("config"),
            config_dirs: vec![root.join("etc")],
            desktops: vec![],
        },
        state_dir: root.join("config").join(APP_ID),
    }
}

/// `[Desktop Entry]`'s keys and values, comments and other groups left out.
fn keys(text: &str) -> Vec<(String, String)> {
    let mut out: Vec<(String, String)> = text
        .lines()
        .skip_while(|l| l.trim() != "[Desktop Entry]")
        .skip(1)
        .take_while(|l| !l.starts_with('['))
        .filter(|l| !l.trim_start().starts_with('#'))
        .filter_map(|l| l.split_once('=').map(|(k, v)| (k.trim().to_string(), v.trim().to_string())))
        .collect();
    out.sort();
    out
}

#[test]
fn the_entry_has_the_packages_keys_and_starts_the_appimage() {
    // The .deb's entry, as tauri-bundler fills in its template.
    let conf: serde_json::Value = serde_json::from_str(include_str!("../../tauri.conf.json")).unwrap();
    let comment = conf["bundle"]["shortDescription"].as_str().unwrap();
    let template = include_str!("../../linux/glasshouse.desktop");
    let deb: String = template
        .lines()
        .filter(|l| !l.starts_with("{{"))
        .map(|l| {
            l.replace("{{name}}", "glasshouse")
                .replace("{{comment}}", comment)
                .replace("{{exec}}", "glasshouse")
                .replace("{{icon}}", "glasshouse")
                + "\n"
        })
        .collect();

    let ours = menu_entry(Path::new("/home/u/Apps/glasshouse_0.3.0_amd64.AppImage")).unwrap();
    let mut want = keys(&deb);
    for (k, v) in want.iter_mut() {
        if k == "Exec" {
            *v = "/home/u/Apps/glasshouse_0.3.0_amd64.AppImage %U".into();
        }
    }
    want.push(("TryExec".into(), "/home/u/Apps/glasshouse_0.3.0_amd64.AppImage".into()));
    want.push(("X-Glasshouse-Integration".into(), "menu".into()));
    want.sort();
    assert_eq!(keys(&ours), want);
    // Docks match the window by its app id, which is the entry's name and
    // its StartupWMClass.
    assert_eq!(MENU_ID, "glasshouse.desktop");
    assert!(ours.contains("\nStartupWMClass=glasshouse\n"));
    assert!(!ours.contains("MimeType"));
}

#[test]
fn a_path_with_spaces_and_quotes_is_quoted_for_the_exec_line() {
    let exe = "/home/u/My Apps/it's \"gh\".AppImage";
    let text = menu_entry(Path::new(exe)).unwrap();
    let entry = parse_entry(MENU_ID, Path::new(MENU_ID), &text, &[]);
    assert_eq!(entry.try_exec.as_deref(), Some(exe));
    let argv = exec_argvs(&entry, &["/tmp/x".into()]).unwrap();
    assert_eq!(argv, vec![vec![exe.to_string(), "/tmp/x".to_string()]]);
    assert!(menu_entry(Path::new("/a\nb")).is_err());
}

#[cfg(unix)]
#[test]
fn on_writes_the_entry_and_icons_and_off_takes_them_back_out() {
    let root = Scratch::new("menu-on-off");
    let p = places(&root);
    // An icon that isn't ours, in one size: kept, and not recorded.
    let theirs = root.join("data/icons/hicolor/32x32/apps/glasshouse.png");
    put(&theirs, "their icon");
    on(&p, Path::new("/opt/gh.AppImage")).unwrap();
    assert!(enabled(&p));
    assert_eq!(program(&p).as_deref(), Some("/opt/gh.AppImage"));
    assert_eq!(read(&theirs), "their icon");
    let big = std::fs::read(root.join("data/icons/hicolor/256x256/apps/glasshouse.png")).unwrap();
    assert_eq!(big, include_bytes!("../../icons/128x128@2x.png"));
    assert_eq!(
        tree(&root.join("data")),
        [
            "applications/",
            "applications/glasshouse.desktop",
            "icons/",
            "icons/hicolor/",
            "icons/hicolor/128x128/",
            "icons/hicolor/128x128/apps/",
            "icons/hicolor/128x128/apps/glasshouse.png",
            "icons/hicolor/256x256/",
            "icons/hicolor/256x256/apps/",
            "icons/hicolor/256x256/apps/glasshouse.png",
            "icons/hicolor/32x32/",
            "icons/hicolor/32x32/apps/",
            "icons/hicolor/32x32/apps/glasshouse.png",
        ]
    );
    // On again (from another copy): the entry follows, the icons stay ours.
    on(&p, Path::new("/opt/new.AppImage")).unwrap();
    assert_eq!(program(&p).as_deref(), Some("/opt/new.AppImage"));
    assert_eq!(read_state(&p).icons.len(), 2);

    off(&p).unwrap();
    assert!(!enabled(&p));
    assert_eq!(
        tree(&root.join("data")),
        [
            "applications/",
            "icons/",
            "icons/hicolor/",
            "icons/hicolor/128x128/",
            "icons/hicolor/128x128/apps/",
            "icons/hicolor/256x256/",
            "icons/hicolor/256x256/apps/",
            "icons/hicolor/32x32/",
            "icons/hicolor/32x32/apps/",
            "icons/hicolor/32x32/apps/glasshouse.png",
        ]
    );
    assert!(!state_path(&p).exists());
    // Off again: nothing to do.
    off(&p).unwrap();
}

#[cfg(unix)]
#[test]
fn an_entry_that_isnt_ours_is_left_alone() {
    let root = Scratch::new("menu-not-ours");
    let p = places(&root);
    let entry = entry_path(&p);
    put(&entry, "[Desktop Entry]\nType=Application\nName=mine\nExec=/usr/bin/mine\n");
    assert!(on(&p, Path::new("/opt/gh.AppImage")).unwrap_err().contains("wasn't written by glasshouse"));
    assert!(!enabled(&p));
    assert_eq!(program(&p), None);
    assert!(off(&p).unwrap_err().contains("wasn't written by glasshouse"));
    assert!(entry.exists());
    // Nothing else was written either.
    assert!(!root.join("data/icons").exists());
}

#[cfg(unix)]
#[test]
fn an_installed_glasshouse_keeps_its_own_entry() {
    let root = Scratch::new("menu-installed");
    let p = places(&root);
    put(&root.join("sys/applications/glasshouse.desktop"), "[Desktop Entry]\nType=Application\nName=glasshouse\nExec=glasshouse %U\n");
    assert_eq!(installed_entry(&p), Some(root.join("sys/applications/glasshouse.desktop")));
    let e = on(&p, Path::new("/opt/gh.AppImage")).unwrap_err();
    assert!(e.contains("installed glasshouse is in the app menu already"), "{e}");
    assert!(!entry_path(&p).exists());
}

#[cfg(unix)]
#[test]
fn entries_other_tools_wrote_for_the_same_appimage_are_found() {
    let root = Scratch::new("menu-others");
    let p = places(&root);
    let me = "/home/u/Apps/glass house.AppImage";
    let apps = root.join("data/applications");
    put(&apps.join("appimagekit_0f3e-glasshouse.desktop"), &format!("[Desktop Entry]\nName=glasshouse\nExec=\"{me}\" %U\nTryExec={me}\n"));
    put(&apps.join("gearlever_glasshouse_12ab.desktop"), &format!("[Desktop Entry]\nName=glasshouse\nExec=\"{me}\"\n"));
    put(&apps.join("other.desktop"), "[Desktop Entry]\nName=x\nExec=/home/u/Apps/glass %U\n");
    put(&apps.join("notes.txt"), me);
    // Our own folders entry starts it too, and isn't another tool's.
    put(&apps.join(xdg::DESKTOP_ID), &xdg::folders_entry(Path::new(me)).unwrap());
    on(&p, Path::new(me)).unwrap();
    assert_eq!(other_entries(&p, me), [apps.join("appimagekit_0f3e-glasshouse.desktop"), apps.join("gearlever_glasshouse_12ab.desktop")]);
    assert!(other_entries(&p, "/elsewhere.AppImage").is_empty());
}

#[test]
fn the_dialogs_service_file_gets_a_new_program_and_keeps_its_paths() {
    let heal = HealPaths {
        portal_file: Path::new("/d/portal"),
        service_file: Path::new("/d/svc"),
        env_file: Path::new("/d/env"),
        conf_copy: Path::new("/d/conf"),
    };
    let old = portal::chooser_service(Path::new("/old/it's.AppImage"), &heal).unwrap();
    let new = dialogs_repointed(&old, "/old/it's.AppImage", Path::new("/new/gh's.AppImage")).unwrap();
    assert_eq!(new, portal::chooser_service(Path::new("/new/gh's.AppImage"), &heal).unwrap());
    assert!(dialogs_repointed(&old, "/other", Path::new("/new/x")).is_err());
    assert!(dialogs_repointed(&old, "/old/it's.AppImage", Path::new("/new/a\\b")).is_err());
}

#[cfg(unix)]
#[test]
fn every_setting_that_starts_a_gone_program_is_pointed_at_the_new_one() {
    let root = Scratch::new("menu-follow");
    let p = places(&root);
    let gone = Path::new("/gone/glasshouse_0.2.AppImage");
    let me = "/home/u/Apps/glasshouse_0.3.AppImage";

    // Every setting on, from the old AppImage.
    on(&p, gone).unwrap();
    put(&root.join("data/applications").join(xdg::DESKTOP_ID), &xdg::folders_entry(gone).unwrap());
    xdg::service_on(&p, gone).unwrap();
    let svc = portal::service_path(&p);
    let heal = HealPaths {
        portal_file: &root.join("data/xdg-desktop-portal/portals/glasshouse.portal"),
        service_file: &svc,
        env_file: &portal::env_path(&p),
        conf_copy: &root.join("config/xdg-desktop-portal/portals.conf"),
    };
    put(&svc, &portal::chooser_service(gone, &heal).unwrap());

    let found = stale(&p, me, |_| false);
    assert_eq!(found.iter().map(|(f, _)| *f).collect::<Vec<_>>(), Setting::ALL);
    assert!(found.iter().all(|(_, t)| t == "/gone/glasshouse_0.2.AppImage"));
    // A program that's still there (another copy), or this one: left.
    assert!(stale(&p, me, |_| true).is_empty());
    assert!(stale(&p, "/gone/glasshouse_0.2.AppImage", |_| false).is_empty());

    for (f, _) in found {
        f.repoint(&p, Path::new(me)).unwrap();
    }
    for f in Setting::ALL {
        assert_eq!(f.program(&p).as_deref(), Some(me), "{}", f.label());
    }
    assert_eq!(read(&svc), portal::chooser_service(Path::new(me), &heal).unwrap());
    assert_eq!(read(&p.service_path()), xdg::service_file(Path::new(me)).unwrap());
    assert_eq!(read(&root.join("data/applications").join(xdg::DESKTOP_ID)), xdg::folders_entry(Path::new(me)).unwrap());
    assert_eq!(read(&entry_path(&p)), menu_entry(Path::new(me)).unwrap());
    // The icons weren't touched; off still removes them.
    off(&p).unwrap();
    assert!(!root.join("data/icons/hicolor/32x32/apps/glasshouse.png").exists());
}

#[cfg(unix)]
#[test]
fn settings_that_are_off_have_nothing_to_follow() {
    let root = Scratch::new("menu-follow-off");
    let p = places(&root);
    assert!(stale(&p, "/x", |_| false).is_empty());
    // Files of the same name that aren't ours don't count.
    put(&entry_path(&p), "[Desktop Entry]\nName=mine\nExec=/gone/x\nTryExec=/gone/x\n");
    put(&p.service_path(), "[D-BUS Service]\nName=org.freedesktop.FileManager1\nExec='/gone/x' --dbus file-manager\n");
    assert!(stale(&p, "/x", |_| false).is_empty());
}
