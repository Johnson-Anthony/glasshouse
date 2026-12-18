//! View → Full Screen (F11): the window's own full screen, and what keeps a
//! window that was full screen when it closed from coming back the size of
//! the screen.
//!
//! The window-state plugin saves each window's size and place
//! (`app_windows::register_geometry`). It follows every resize, the one into
//! full screen too, so a window closed or quit while full screen was saved
//! at the screen's size, and came back as a window that big. Its cache is
//! private, so this works on its file:
//!
//! - going full screen, the plugin saves (the window as it was), and the
//!   window's entry in that file is kept here;
//! - when the app exits, after the plugin has written the file for the last
//!   time, the entries of the windows that were still full screen are put
//!   back (`restore_entries`);
//! - a window made later in the same run with the label of one closed full
//!   screen starts from the plugin's cache, the screen's size: it's given
//!   the kept size and place instead (`reopened`).
//!
//! A window made full screen by the window manager's own shortcut (GNOME,
//! Plasma, X11 window managers) is known here only once it has been resized,
//! when the plugin has already taken the screen's size. So each window's
//! last size and place while it isn't full screen is noted as it changes
//! (`Windowed`), and a window found full screen that the app didn't put
//! there is kept with that, as one the app did.

use std::collections::HashMap;
use std::sync::Mutex;

use serde_json::Value;
use tauri::{AppHandle, Manager, PhysicalPosition, PhysicalSize, WebviewWindow};

use crate::lock;

/// A window that went full screen: its entry in the plugin's file from just
/// before, and whether it has been seen full screen since (the window
/// manager takes a moment, and may refuse).
struct Kept {
    entry: Value,
    seen: bool,
}

/// The windows that went full screen and haven't come back, by label; and
/// each window's last size and place while it wasn't full screen.
#[derive(Default)]
pub struct Fullscreen(Mutex<HashMap<String, Kept>>, Mutex<HashMap<String, Windowed>>);

/// A window's last size and place while it wasn't full screen, as the
/// plugin would save it: the inner size and outer place of the window when
/// it was last neither maximized nor full screen, and whether it is
/// maximized now.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
struct Windowed {
    width: u32,
    height: u32,
    x: i32,
    y: i32,
    maximized: bool,
}

/// What a window looks like at one resize or move, for `Windowed::note`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Shape {
    width: u32,
    height: u32,
    x: i32,
    y: i32,
    maximized: bool,
    /// It covers its whole monitor: full screen, or about to be (the window
    /// manager's resize can come before its full-screen state does).
    covers_monitor: bool,
}

impl Windowed {
    /// `self` after the window was seen as `shape` (not full screen). A
    /// maximized window keeps its earlier size, as the plugin does; a
    /// window covering its monitor tells nothing, since it may be on its
    /// way into full screen.
    fn note(prev: Option<Windowed>, shape: Shape) -> Option<Windowed> {
        if shape.covers_monitor {
            return prev;
        }
        if shape.maximized {
            return prev.map(|w| Windowed { maximized: true, ..w });
        }
        if shape.width == 0 || shape.height == 0 {
            return prev;
        }
        Some(Windowed { width: shape.width, height: shape.height, x: shape.x, y: shape.y, maximized: false })
    }

    /// The plugin's entry for this window: `template` (what the plugin's
    /// file has for it, if anything) with this size and place.
    fn entry(&self, template: Option<Value>) -> Value {
        let mut e = template.filter(Value::is_object).unwrap_or_else(|| {
            serde_json::json!({ "prev_x": 0, "prev_y": 0, "visible": true, "decorated": false, "fullscreen": false })
        });
        let m = e.as_object_mut().expect("an object");
        m.insert("width".into(), self.width.into());
        m.insert("height".into(), self.height.into());
        m.insert("x".into(), self.x.into());
        m.insert("y".into(), self.y.into());
        m.insert("maximized".into(), self.maximized.into());
        m.insert("fullscreen".into(), false.into());
        e
    }
}

/// `window` as it is now, for `Windowed::note`.
fn shape_of(window: &WebviewWindow) -> Option<Shape> {
    let size = window.inner_size().ok()?;
    let at = window.outer_position().unwrap_or_default();
    let covers_monitor = window.current_monitor().ok().flatten().is_some_and(|m| {
        let (ms, mp) = (m.size(), m.position());
        size.width >= ms.width && size.height >= ms.height && at.x <= mp.x && at.y <= mp.y
    });
    Some(Shape {
        width: size.width,
        height: size.height,
        x: at.x,
        y: at.y,
        maximized: window.is_maximized().unwrap_or(false),
        covers_monitor,
    })
}

/// Whether `window` is full screen now. On Linux this is the window
/// manager's answer: tao only remembers what the app last asked for, so a
/// window the compositor's own shortcut took out of full screen (or one it
/// refused to make full screen) would still say yes.
pub fn is_fullscreen_now(window: &WebviewWindow) -> bool {
    #[cfg(target_os = "linux")]
    {
        use gtk::prelude::*;
        if let Some(w) = window.gtk_window().ok().and_then(|w| w.window()) {
            return w.state().contains(gtk::gdk::WindowState::FULLSCREEN);
        }
    }
    window.is_fullscreen().unwrap_or(false)
}

/// Whether this window is full screen: what the menu's ✓ and the title
/// bar's exit button follow. Not async: GTK is asked on the main thread.
#[tauri::command]
pub fn is_fullscreen(window: WebviewWindow) -> bool {
    is_fullscreen_now(&window)
}

/// View → Full Screen, F11 and the title bar's exit button. Not async: the
/// plugin's save runs on the main thread here, as it does when the app
/// exits, so no window event can come between its lock and its questions
/// to the window.
#[tauri::command]
pub fn set_fullscreen(app: AppHandle, window: WebviewWindow, on: bool) -> Result<(), String> {
    if on && !is_fullscreen_now(&window) {
        remember(&app, window.label());
    }
    window.set_fullscreen(on).map_err(|e| e.to_string())
}

/// The plugin's file, when the plugin is registered in this process.
fn state_file(app: &AppHandle) -> Option<std::path::PathBuf> {
    use tauri_plugin_window_state::AppHandleExt;
    if !crate::app_windows::owns_geometry(app) {
        return None;
    }
    app.path().app_config_dir().ok().map(|dir| dir.join(app.filename()))
}

/// `label` is about to go full screen: has the plugin save, and keeps what
/// it saved for the window.
fn remember(app: &AppHandle, label: &str) {
    use tauri_plugin_window_state::AppHandleExt;
    let Some(file) = state_file(app) else {
        return;
    };
    if let Err(e) = app.save_window_state(crate::app_windows::geometry_flags()) {
        log::warn!("full screen: saving the window's size first: {e}");
        return;
    }
    let entry = std::fs::read_to_string(&file).ok().and_then(|text| entry_of(&text, label));
    if let Some(entry) = entry {
        lock(&app.state::<Fullscreen>().0).insert(label.to_string(), Kept { entry, seen: false });
    }
}

/// Window events from the app's run loop (`app_windows::on_window_event`).
pub fn on_window_event(app: &AppHandle, label: &str, event: &tauri::WindowEvent) {
    let Some(state) = app.try_state::<Fullscreen>() else {
        return;
    };
    match event {
        tauri::WindowEvent::Resized(_) | tauri::WindowEvent::Moved(_) | tauri::WindowEvent::CloseRequested { .. } => {
            let window = app.get_webview_window(label);
            let now = window.as_ref().is_some_and(is_fullscreen_now);
            let mut kept = lock(&state.0);
            let Some(k) = kept.get_mut(label) else {
                // Not one the app made full screen: note its windowed size,
                // or, if the window manager made it full screen, keep it.
                drop(kept);
                if let Some(w) = window.filter(|_| !matches!(event, tauri::WindowEvent::CloseRequested { .. })) {
                    follow_windowed(app, state.inner(), &w, now);
                }
                return;
            };
            match step(k.seen, now) {
                Step::Seen => k.seen = true,
                Step::Left => {
                    kept.remove(label);
                }
                Step::Wait => {}
            }
        }
        // Closed before it was ever full screen: nothing to put back.
        tauri::WindowEvent::Destroyed => {
            let mut kept = lock(&state.0);
            if kept.get(label).is_some_and(|k| !k.seen) {
                kept.remove(label);
            }
            lock(&state.1).remove(label);
        }
        _ => {}
    }
}

/// A window the app didn't make full screen was resized or moved: note its
/// windowed size and place, or, when it's full screen now (the window
/// manager's own shortcut), keep it with the last of those, so it's saved
/// at that size if it's closed or quit that way.
fn follow_windowed(app: &AppHandle, state: &Fullscreen, window: &WebviewWindow, fullscreen_now: bool) {
    let label = window.label();
    if !fullscreen_now {
        if let Some(shape) = shape_of(window) {
            let mut windowed = lock(&state.1);
            match Windowed::note(windowed.get(label).copied(), shape) {
                Some(w) => windowed.insert(label.to_string(), w),
                None => windowed.remove(label),
            };
        }
        return;
    }
    let Some(w) = lock(&state.1).get(label).copied() else {
        return;
    };
    let template = state_file(app).and_then(|f| std::fs::read_to_string(f).ok()).and_then(|t| entry_of(&t, label));
    lock(&state.0).insert(label.to_string(), Kept { entry: w.entry(template), seen: true });
    log::info!("full screen: {label} was made full screen by the window manager; its earlier size is kept");
}

/// What a resize or a close request says about a window that asked for
/// full screen.
#[derive(Debug, PartialEq, Eq)]
enum Step {
    /// It is full screen.
    Seen,
    /// It was, and no longer is: the plugin has its real size again.
    Left,
    /// Not yet (the window manager hasn't answered), or still.
    Wait,
}

fn step(seen: bool, fullscreen_now: bool) -> Step {
    match (seen, fullscreen_now) {
        (false, true) => Step::Seen,
        (true, false) => Step::Left,
        _ => Step::Wait,
    }
}

/// The app is exiting, and the plugin has written its file (plugins hear
/// `RunEvent::Exit` before the app's own handler does): the windows that
/// are full screen, or were when they closed, get their entries back.
pub fn at_exit(app: &AppHandle) {
    let Some(state) = app.try_state::<Fullscreen>() else {
        return;
    };
    // A window the window manager made full screen whose last resize came
    // before its full-screen state did: kept now, from its windowed size.
    for (label, w) in app.webview_windows() {
        if !lock(&state.0).contains_key(&label) && is_fullscreen_now(&w) {
            follow_windowed(app, state.inner(), &w, true);
        }
    }
    let back: Vec<(String, Value)> = lock(&state.0)
        .drain()
        .filter(|(label, k)| match app.get_webview_window(label) {
            Some(w) => is_fullscreen_now(&w),
            None => k.seen,
        })
        .map(|(label, k)| (label, k.entry))
        .collect();
    if back.is_empty() {
        return;
    }
    let Some(file) = state_file(app) else {
        return;
    };
    let written = std::fs::read_to_string(&file)
        .ok()
        .and_then(|text| restore_entries(&text, &back))
        .map(|text| std::fs::write(&file, text));
    match written {
        Some(Ok(())) => log::info!("full screen: {} window(s) saved at the size they had before", back.len()),
        Some(Err(e)) => log::warn!("full screen: saving the windows' earlier sizes: {e}"),
        None => log::warn!("full screen: the window-state file couldn't be read"),
    }
}

/// A window was made with `label`. One closed full screen had it before in
/// this run: the plugin restored the screen's size from its cache, so the
/// window gets the size and place kept from before full screen. `sized`:
/// the window was given a size of its own (a torn-off tab's), which stays.
pub fn reopened(app: &AppHandle, window: &WebviewWindow, sized: bool) {
    let Some(state) = app.try_state::<Fullscreen>() else {
        return;
    };
    let Some(k) = lock(&state.0).remove(window.label()) else {
        return;
    };
    if sized || !k.seen {
        return;
    }
    let Some(g) = geometry_of(&k.entry) else {
        return;
    };
    let _ = window.set_size(PhysicalSize::new(g.width, g.height));
    let _ = window.set_position(PhysicalPosition::new(g.x, g.y));
    if g.maximized {
        let _ = window.maximize();
    }
}

/// `label`'s entry in the plugin's file.
fn entry_of(text: &str, label: &str) -> Option<Value> {
    serde_json::from_str::<Value>(text).ok()?.get(label).filter(|e| e.is_object()).cloned()
}

/// The plugin's file `text` with each of `entries` in place of what the
/// plugin wrote for that label. `None` when the file isn't what the plugin
/// writes (an object of entries by label): it's then left as it is.
fn restore_entries(text: &str, entries: &[(String, Value)]) -> Option<String> {
    let mut all = serde_json::from_str::<Value>(text).ok()?;
    let map = all.as_object_mut()?;
    for (label, entry) in entries {
        map.insert(label.clone(), entry.clone());
    }
    serde_json::to_string_pretty(&all).ok()
}

/// What an entry says of a window: inner size and outer place, physical
/// pixels.
#[derive(Debug, PartialEq, Eq)]
struct Geometry {
    width: u32,
    height: u32,
    x: i32,
    y: i32,
    maximized: bool,
}

/// `None` for an entry with no size (the plugin's default for a window it
/// hasn't measured).
fn geometry_of(entry: &Value) -> Option<Geometry> {
    let num = |k: &str| entry.get(k).and_then(Value::as_i64).unwrap_or(0);
    let width = u32::try_from(num("width")).ok().filter(|w| *w > 0)?;
    let height = u32::try_from(num("height")).ok().filter(|h| *h > 0)?;
    Some(Geometry {
        width,
        height,
        x: i32::try_from(num("x")).unwrap_or(0),
        y: i32::try_from(num("y")).unwrap_or(0),
        maximized: entry.get("maximized").and_then(Value::as_bool).unwrap_or(false),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// An entry as tauri-plugin-window-state 2.5 writes it.
    fn entry(width: u32, height: u32, x: i32, y: i32, maximized: bool) -> Value {
        json!({
            "width": width, "height": height, "x": x, "y": y, "prev_x": 0, "prev_y": 0,
            "maximized": maximized, "visible": true, "decorated": true, "fullscreen": false
        })
    }

    #[test]
    fn a_window_quit_full_screen_is_saved_at_its_earlier_size() {
        // Going full screen, the plugin saved the window as it was.
        let before = json!({ "main": entry(1280, 800, 120, 90, false), "main-2": entry(900, 600, 40, 40, false) }).to_string();
        let kept = entry_of(&before, "main").unwrap();
        assert_eq!(kept, entry(1280, 800, 120, 90, false));
        // At exit it wrote the screen's size for it.
        let at_exit = json!({ "main": entry(2880, 1800, 0, 0, false), "main-2": entry(950, 640, 60, 50, false) }).to_string();
        let fixed = restore_entries(&at_exit, &[("main".to_string(), kept)]).unwrap();
        let fixed: Value = serde_json::from_str(&fixed).unwrap();
        assert_eq!(fixed["main"], entry(1280, 800, 120, 90, false));
        // The other window keeps what the plugin wrote at exit.
        assert_eq!(fixed["main-2"], entry(950, 640, 60, 50, false));
    }

    #[test]
    fn a_maximized_window_comes_back_maximized_over_its_earlier_size() {
        let before = json!({ "main": entry(1280, 800, 120, 90, true) }).to_string();
        let kept = entry_of(&before, "main").unwrap();
        let at_exit = json!({ "main": entry(2880, 1800, 0, 0, false) }).to_string();
        let fixed: Value = serde_json::from_str(&restore_entries(&at_exit, &[("main".to_string(), kept)]).unwrap()).unwrap();
        assert_eq!(fixed["main"]["maximized"], json!(true));
        assert_eq!(fixed["main"]["width"], json!(1280));
    }

    #[test]
    fn a_window_the_file_has_no_entry_for_gets_one() {
        // Closed full screen, and (not possible today, but harmless) dropped
        // from the plugin's file since.
        let fixed = restore_entries("{}", &[("main-3".to_string(), entry(800, 600, 10, 10, false))]).unwrap();
        assert_eq!(serde_json::from_str::<Value>(&fixed).unwrap(), json!({ "main-3": entry(800, 600, 10, 10, false) }));
    }

    #[test]
    fn a_file_that_isnt_the_plugins_is_left_alone() {
        let e = [("main".to_string(), entry(1, 1, 0, 0, false))];
        assert_eq!(restore_entries("", &e), None);
        assert_eq!(restore_entries("not json", &e), None);
        assert_eq!(restore_entries("[1, 2]", &e), None);
        assert_eq!(entry_of("not json", "main"), None);
        assert_eq!(entry_of("{}", "main"), None);
        assert_eq!(entry_of(r#"{ "main": 3 }"#, "main"), None);
    }

    #[test]
    fn a_window_is_followed_into_full_screen_and_out_of_it() {
        // Asked for, and the window manager hasn't answered: keep waiting.
        assert_eq!(step(false, false), Step::Wait);
        // It is full screen now.
        assert_eq!(step(false, true), Step::Seen);
        // Resized while full screen (a monitor change): still.
        assert_eq!(step(true, true), Step::Wait);
        // It left: the plugin follows its size again, nothing to put back.
        assert_eq!(step(true, false), Step::Left);
    }

    fn shape(width: u32, height: u32, x: i32, y: i32, maximized: bool, covers_monitor: bool) -> Shape {
        Shape { width, height, x, y, maximized, covers_monitor }
    }

    #[test]
    fn a_window_s_windowed_size_is_followed_until_the_window_manager_makes_it_full_screen() {
        let w = |width, height, x, y, maximized| Some(Windowed { width, height, x, y, maximized });
        // Resized and moved as a window.
        let mut now = Windowed::note(None, shape(1280, 800, 120, 90, false, false));
        assert_eq!(now, w(1280, 800, 120, 90, false));
        now = Windowed::note(now, shape(1300, 820, 100, 80, false, false));
        assert_eq!(now, w(1300, 820, 100, 80, false));
        // Maximized: the earlier size stays, as the plugin keeps it.
        now = Windowed::note(now, shape(2880, 1760, 0, 40, true, false));
        assert_eq!(now, w(1300, 820, 100, 80, true));
        // Back from maximized.
        now = Windowed::note(now, shape(1300, 820, 100, 80, false, false));
        assert_eq!(now, w(1300, 820, 100, 80, false));
        // The window manager's resize into full screen can come before its
        // full-screen state: a window covering the monitor tells nothing.
        now = Windowed::note(now, shape(2880, 1800, 0, 0, false, true));
        assert_eq!(now, w(1300, 820, 100, 80, false));
        // Nothing measured yet.
        assert_eq!(Windowed::note(None, shape(0, 0, 0, 0, false, false)), None);
        assert_eq!(Windowed::note(None, shape(900, 600, 0, 0, true, false)), None);
    }

    #[test]
    fn a_window_made_full_screen_by_the_window_manager_is_saved_at_its_windowed_size() {
        let w = Windowed { width: 1300, height: 820, x: 100, y: 80, maximized: false };
        // The plugin's own entry for it, with the screen's size, is the
        // template: what it holds besides the size stays.
        let plugin = entry(2880, 1800, 0, 0, false);
        let kept = w.entry(Some(plugin));
        assert_eq!(kept, entry(1300, 820, 100, 80, false));
        // At exit that's what goes back into the file.
        let at_exit = json!({ "main": entry(2880, 1800, 0, 0, false) }).to_string();
        let fixed: Value = serde_json::from_str(&restore_entries(&at_exit, &[("main".to_string(), kept)]).unwrap()).unwrap();
        assert_eq!(geometry_of(&fixed["main"]), Some(Geometry { width: 1300, height: 820, x: 100, y: 80, maximized: false }));
        // With nothing in the file yet, an entry the plugin can read.
        let fresh = Windowed { maximized: true, ..w }.entry(None);
        assert_eq!(geometry_of(&fresh), Some(Geometry { width: 1300, height: 820, x: 100, y: 80, maximized: true }));
        assert_eq!(fresh["fullscreen"], json!(false));
        assert_eq!(fresh["visible"], json!(true));
    }

    #[test]
    fn an_entry_gives_a_reopened_window_its_size_and_place() {
        assert_eq!(
            geometry_of(&entry(1280, 800, -40, 90, true)),
            Some(Geometry { width: 1280, height: 800, x: -40, y: 90, maximized: true })
        );
        // The plugin's default entry, for a window it never measured.
        assert_eq!(geometry_of(&entry(0, 0, 0, 0, false)), None);
        assert_eq!(geometry_of(&json!({})), None);
        assert_eq!(geometry_of(&json!({ "width": -5, "height": 600 })), None);
    }
}
