//! Preferences → Integration → "add glasshouse to the app menu" (Linux,
//! from an AppImage), and the integration following an AppImage that
//! moves.
//!
//! - **The menu entry:** an AppImage isn't installed, so the desktop has no
//!   menu entry or icon for it. Turning this on writes
//!   `$XDG_DATA_HOME/applications/glasshouse.desktop`, starting the
//!   AppImage file, and glasshouse's icon in
//!   `$XDG_DATA_HOME/icons/hicolor/<size>/apps/glasshouse.png`. The entry
//!   has the .deb's keys (`src-tauri/linux/glasshouse.desktop`) and its
//!   name, which is the window's app id, so docks put the window with it.
//!   The icons written are recorded in `menu.json`; turning off removes the
//!   entry (if it's still ours) and those icons.
//! - **Following the AppImage** (`repoint`): each setting's file names the
//!   program it starts. When that program is gone and glasshouse runs from
//!   an AppImage (moved, renamed, or a new one under another name), the
//!   files are pointed at this one.
//!
//! The text work is pure and tested on every platform. See
//! docs/decisions/2026-12-04-appimage-menu-entry-follow.md.
//! (Unused on Windows: `commands.rs` allows dead code on its `mod` line.)

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use super::integration_xdg::{checked_path, exec_arg, is_ours, read_or_empty, remove_ours, write_atomic, write_atomic_bytes, Places};
use super::xdg_apps::parse_entry;

/// The menu entry's desktop file ID: the window's app id, as the .deb's.
pub(crate) const MENU_ID: &str = "glasshouse.desktop";
const MENU_MARK: &str = "X-Glasshouse-Integration=menu";
/// What every entry of ours carries (`menu`, `folders`).
const OUR_MARKS: &str = "X-Glasshouse-Integration=";
/// `bundle.shortDescription` in tauri.conf.json, the .deb's `Comment`.
const COMMENT: &str = "A file manager for Windows and Linux";
const ICON_NAME: &str = "glasshouse.png";
/// The icon in each size, as the .deb installs them.
const ICONS: [(&str, &[u8]); 3] = [
    ("32x32", include_bytes!("../../icons/32x32.png")),
    ("128x128", include_bytes!("../../icons/128x128.png")),
    ("256x256", include_bytes!("../../icons/128x128@2x.png")),
];

pub(crate) fn entry_path(p: &Places) -> PathBuf {
    p.xdg.data_home.join("applications").join(MENU_ID)
}

fn icons_dir(p: &Places) -> PathBuf {
    p.xdg.data_home.join("icons/hicolor")
}

fn icon_path(p: &Places, size: &str) -> PathBuf {
    icons_dir(p).join(size).join("apps").join(ICON_NAME)
}

fn state_path(p: &Places) -> PathBuf {
    p.state_dir.join("menu.json")
}

/// The menu entry that starts `exe`. `TryExec`: when the AppImage is gone,
/// menus leave the entry out instead of showing one that starts nothing.
pub(crate) fn menu_entry(exe: &Path) -> Result<String, String> {
    let s = checked_path(exe)?;
    Ok(format!(
        "# Written by glasshouse (Preferences → Integration → add glasshouse to the app menu).\n\
         # Turning that off removes this file and glasshouse's icon.\n\
         [Desktop Entry]\n\
         Type=Application\n\
         Name=glasshouse\n\
         GenericName=File Manager\n\
         Comment={COMMENT}\n\
         Exec={} %U\n\
         TryExec={}\n\
         Icon=glasshouse\n\
         Terminal=false\n\
         StartupNotify=true\n\
         StartupWMClass=glasshouse\n\
         Categories=System;FileTools;FileManager;\n\
         Keywords=folder;files;explorer;\n\
         {MENU_MARK}\n",
        exec_arg(s),
        s.replace('\\', "\\\\"),
    ))
}

// ---------- state ----------

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct State {
    /// The icons turning on wrote, which turning off removes.
    #[serde(default)]
    icons: Vec<PathBuf>,
}

fn read_state(p: &Places) -> State {
    std::fs::read_to_string(state_path(p))
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_default()
}

fn write_state(p: &Places, s: &State) -> Result<(), String> {
    let body = serde_json::to_string_pretty(s).map_err(|e| e.to_string())?;
    write_atomic(&state_path(p), &body)
}

// ---------- on and off ----------

/// An installed glasshouse's menu entry with the same name (a .deb's in
/// `/usr/share/applications`), which ours would hide.
pub(crate) fn installed_entry(p: &Places) -> Option<PathBuf> {
    p.xdg.data_dirs.iter().map(|d| d.join("applications").join(MENU_ID)).find(|e| e.is_file())
}

pub(crate) fn on(p: &Places, exe: &Path) -> Result<(), String> {
    let entry = entry_path(p);
    if entry.exists() && !is_ours(&entry, MENU_MARK) {
        return Err(format!("{} wasn't written by glasshouse; leaving it", entry.display()));
    }
    if let Some(installed) = installed_entry(p) {
        return Err(format!(
            "An installed glasshouse is in the app menu already ({}), and an entry for this AppImage would hide it.",
            installed.display()
        ));
    }
    let body = menu_entry(exe)?;
    let mut state = read_state(p);
    for (size, png) in ICONS {
        let path = icon_path(p, size);
        let ours = state.icons.contains(&path);
        // Someone else's icon by that name: theirs to keep.
        if path.exists() && !ours {
            continue;
        }
        write_atomic_bytes(&path, png)?;
        if !ours {
            state.icons.push(path);
        }
    }
    // Recorded before the entry, so off removes the icons whatever happens next.
    write_state(p, &state)?;
    write_atomic(&entry, &body)?;
    refresh_icon_cache(p);
    Ok(())
}

pub(crate) fn off(p: &Places) -> Result<(), String> {
    let mut errors = Vec::new();
    if let Err(e) = remove_ours(&entry_path(p), MENU_MARK) {
        errors.push(e);
    }
    let mut state = read_state(p);
    state.icons.retain(|icon| match std::fs::remove_file(icon) {
        Ok(()) => false,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => false,
        Err(e) => {
            errors.push(format!("{}: {e}", icon.display()));
            true
        }
    });
    if state.icons.is_empty() {
        match std::fs::remove_file(state_path(p)) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => errors.push(format!("{}: {e}", state_path(p).display())),
            _ => {}
        }
    } else if let Err(e) = write_state(p, &state) {
        errors.push(e);
    }
    refresh_icon_cache(p);
    if errors.is_empty() { Ok(()) } else { Err(errors.join("\n")) }
}

pub(crate) fn enabled(p: &Places) -> bool {
    is_ours(&entry_path(p), MENU_MARK)
}

/// The program our menu entry starts (its `TryExec`), when it's ours.
pub(crate) fn program(p: &Places) -> Option<String> {
    let path = entry_path(p);
    let text = std::fs::read_to_string(&path).ok().filter(|t| t.contains(MENU_MARK))?;
    parse_entry(MENU_ID, &path, &text, &[]).try_exec
}

/// Other menu entries in the user's folder that start `appimage`: what
/// AppImageLauncher, appimaged or Gear Lever wrote for it.
pub(crate) fn other_entries(p: &Places, appimage: &str) -> Vec<PathBuf> {
    let dir = p.xdg.data_home.join("applications");
    let Ok(list) = std::fs::read_dir(&dir) else { return Vec::new() };
    let mut out: Vec<PathBuf> = list
        .flatten()
        .map(|e| e.path())
        .filter(|path| path.extension().is_some_and(|x| x == "desktop") && *path != entry_path(p))
        // Not ours: the folders entry starts the AppImage too.
        .filter(|path| std::fs::read_to_string(path).is_ok_and(|t| !t.contains(OUR_MARKS) && starts(&t, appimage)))
        .collect();
    out.sort();
    out
}

/// Whether an entry's `Exec` or `TryExec` starts `program`.
fn starts(entry: &str, program: &str) -> bool {
    let parsed = parse_entry("x.desktop", Path::new("x.desktop"), entry, &[]);
    let first = parsed.exec.as_deref().map(|e| {
        let e = e.trim_start();
        match e.strip_prefix('"') {
            Some(rest) => rest.split('"').next().unwrap_or("").replace("\\\\", "\\").to_string(),
            None => e.split_whitespace().next().unwrap_or("").to_string(),
        }
    });
    parsed.try_exec.as_deref() == Some(program) || first.as_deref() == Some(program)
}

/// GTK reads a folder's `icon-theme.cache` instead of the folder while the
/// cache is newer than the theme's folder, which adding an icon to a size
/// folder doesn't change. A cache that's there is rebuilt; none is made.
fn refresh_icon_cache(p: &Places) {
    let dir = icons_dir(p);
    if !dir.join("icon-theme.cache").is_file() {
        return;
    }
    let _ = crate::child_env::command("gtk-update-icon-cache")
        .args(["-q", "-t", "-f"])
        .arg(&dir)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status();
}

// ---------- following the AppImage ----------

/// One setting's file, and the program it starts now.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Setting {
    Menu,
    Folders,
    FileManager,
    Dialogs,
}

impl Setting {
    pub(crate) const ALL: [Setting; 4] = [Setting::Menu, Setting::Folders, Setting::FileManager, Setting::Dialogs];

    pub(crate) fn label(self) -> &'static str {
        match self {
            Setting::Menu => "the menu entry",
            Setting::Folders => "the folders entry",
            Setting::FileManager => "the FileManager1 service file",
            Setting::Dialogs => "the dialogs' service file",
        }
    }

    /// The program it starts, when the file is there and ours.
    pub(crate) fn program(self, p: &Places) -> Option<String> {
        use super::{integration_portal as portal, integration_xdg as xdg};
        match self {
            Setting::Menu => program(p),
            Setting::Folders => xdg::folders_program(p),
            Setting::FileManager => xdg::service_program(p),
            Setting::Dialogs => portal::service_program(p),
        }
    }

    /// Writes it again, starting `exe`, and changing nothing else.
    pub(crate) fn repoint(self, p: &Places, exe: &Path) -> Result<(), String> {
        use super::{integration_portal as portal, integration_xdg as xdg};
        match self {
            Setting::Menu => write_atomic(&entry_path(p), &menu_entry(exe)?),
            // Its MimeType is the same, so the mime cache stays right.
            Setting::Folders => write_atomic(&p.xdg.data_home.join("applications").join(xdg::DESKTOP_ID), &xdg::folders_entry(exe)?),
            Setting::FileManager => xdg::service_on(p, exe),
            Setting::Dialogs => {
                let path = portal::service_path(p);
                let old = portal::service_program(p).ok_or_else(|| format!("{}: no program in it", path.display()))?;
                let text = read_or_empty(&path)?.unwrap_or_default();
                write_atomic(&path, &dialogs_repointed(&text, &old, exe)?)
            }
        }
    }

    /// A D-Bus service file: the bus reads it again on ReloadConfig.
    pub(crate) fn on_bus(self) -> bool {
        matches!(self, Setting::FileManager | Setting::Dialogs)
    }
}

/// The dialogs' service file `text` with its program `old` replaced by
/// `exe` (its first argument; the paths after it stay).
pub(crate) fn dialogs_repointed(text: &str, old: &str, exe: &Path) -> Result<String, String> {
    let new = checked_path(exe)?;
    if new.contains('\\') {
        return Err(format!("glasshouse's path has a backslash: {new}"));
    }
    let q = |s: &str| format!("' glasshouse '{}' '", s.replace('\'', "'\\''"));
    let from = q(old);
    if !text.contains(&from) {
        return Err("the dialogs' service file isn't in the form glasshouse writes".into());
    }
    Ok(text.replacen(&from, &q(new), 1))
}

/// The settings whose file starts a program other than `me` that isn't
/// there any more, with that program.
pub(crate) fn stale(p: &Places, me: &str, exists: impl Fn(&str) -> bool) -> Vec<(Setting, String)> {
    Setting::ALL
        .into_iter()
        .filter_map(|f| f.program(p).map(|t| (f, t)))
        .filter(|(_, t)| t != me && !exists(t))
        .collect()
}

#[cfg(test)]
#[path = "integration_menu_tests.rs"]
mod tests;
