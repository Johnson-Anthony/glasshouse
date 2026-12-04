//! The open and save dialog other apps get through xdg-desktop-portal
//! (Linux): `glasshouse --chooser`, one process per dialog.
//!
//! The resident's FileChooser backend (`portal.rs`) starts it with a
//! `ChooserRequest` as JSON on stdin. At start this process moves its stdout
//! aside (to a close-on-exec descriptor, so WebKit's helper processes never
//! hold it) and points fd 1 at stderr. It answers with one `ChooserAnswer`
//! line there, then exits. Closing the window, or the app's Esc and Cancel,
//! answer 1 (cancelled).
//!
//! The window is `chooser.html` (`src/chooser/`). Its first command,
//! `chooser_start`, returns the request, home, the locale, the start folder
//! and, when they come within `FIRST_LISTING_WAIT`, that folder's rows, so
//! the first render already has them. The window is made hidden and shown
//! once the page has its rows and has loaded (`chooser_ready`), or
//! `SHOW_WAIT` after it rendered, whichever is first. It's parented to the calling
//! app's window when the request names one and the display can (`x11:` XID,
//! `wayland:` xdg-foreign handle), else a free dialog.
//!
//! WebKitGTK draws this window without the GPU (`gpu_env`): on some GPUs
//! and kernels the GPU's first use in a new process can wait about a second,
//! and a dialog that opens on every Upload or Save As can't. The first-paint
//! line in the log says how long the dialog took, phase by phase, and is a
//! warning over `SLOW_OPEN_MS`. See
//! docs/decisions/2026-11-20-file-chooser-backend.md and
//! docs/decisions/2026-12-04-chooser-open-stutter-cause.md.
//!
//! The types and commands build everywhere (the main window's command list
//! is shared); only Linux ever runs a chooser.

use std::collections::HashMap;
use std::fs::File;
use std::sync::{mpsc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State};

use crate::commands::listing::{self, FileEntry};
use crate::commands::locale::{self, SystemLocale};
use crate::error::AppError;
use crate::lock;
use crate::ops::OpRegistry;

/// How long `chooser_start` waits for the start folder's rows. A folder that
/// takes longer (a slow network mount) is rendered as loading and listed
/// through `chooser_first_listing`.
const FIRST_LISTING_WAIT: Duration = Duration::from_millis(120);

/// How long the rendered page stays hidden waiting for its rows and its
/// load event; then the window is shown anyway (a slow folder shows as
/// loading).
const SHOW_WAIT: Duration = Duration::from_millis(250);

/// An open that takes longer than this, from the call to the first frame
/// with the rows, is logged as a warning.
const SLOW_OPEN_MS: u64 = 1000;

/// Which portal call this dialog answers.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ChooserKind {
    /// OpenFile: pick existing files, or folders with `directory`.
    Open,
    /// SaveFile: pick a folder and a name.
    Save,
    /// SaveFiles: pick a folder for the request's `files`.
    SaveFiles,
}

/// One pattern of a filter, as the portal gives it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Rule {
    /// A MIME type (`image/png`, `image/*`) rather than a glob (`*.png`).
    pub mime: bool,
    pub pattern: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Filter {
    pub name: String,
    pub rules: Vec<Rule>,
}

/// A choice the app adds to the dialog: a list of options, or a checkbox
/// (no options; its value is "true" or "false").
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Choice {
    pub id: String,
    pub label: String,
    pub options: Vec<(String, String)>,
    /// The option picked at first; "" lets the dialog decide.
    pub initial: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChooserRequest {
    pub kind: ChooserKind,
    /// The calling app's ID ("" for an app outside a sandbox), so the last
    /// folder can be remembered per app.
    pub app_id: String,
    pub title: String,
    pub accept_label: Option<String>,
    pub multiple: bool,
    pub directory: bool,
    pub modal: bool,
    pub filters: Vec<Filter>,
    /// Index into `filters`.
    pub current_filter: Option<usize>,
    pub choices: Vec<Choice>,
    /// Save: the suggested name.
    pub current_name: Option<String>,
    pub current_folder: Option<String>,
    /// Save: the file being saved again.
    pub current_file: Option<String>,
    /// SaveFiles: the names to save.
    pub files: Vec<String>,
    /// `x11:<xid>`, `wayland:<handle>` or "".
    pub parent_window: String,
    /// When the call reached the resident, in ms since the epoch (0: unknown).
    pub requested_ms: u64,
}

/// What the dialog answers: 0 picked (`paths`), 1 cancelled, 2 ended
/// otherwise.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChooserAnswer {
    pub response: u32,
    #[serde(default)]
    pub paths: Vec<String>,
    /// (choice id, value) for every choice.
    #[serde(default)]
    pub choices: Vec<(String, String)>,
    /// Index into the request's `filters`.
    #[serde(default)]
    pub current_filter: Option<usize>,
}

impl ChooserAnswer {
    #[cfg_attr(not(target_os = "linux"), allow(dead_code))]
    pub fn cancelled() -> Self {
        ChooserAnswer { response: 1, paths: vec![], choices: vec![], current_filter: None }
    }
}

/// A filter's patterns as the page matches them: the globs, plus the globs
/// of each MIME type and its subtypes (shared-mime-info).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Glob {
    pub pattern: String,
    /// The portal's own globs are case-sensitive (its spec says so); most
    /// shared-mime-info ones aren't.
    pub case_sensitive: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChooserView {
    pub request: ChooserRequest,
    /// One list per filter, in order.
    pub globs: Vec<Vec<Glob>>,
}

/// What `chooser_start` gives the page.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChooserStart {
    pub view: ChooserView,
    pub home: Option<String>,
    pub locale: SystemLocale,
    /// The folder the dialog opens in.
    pub folder: String,
    /// Its rows, when they came within `FIRST_LISTING_WAIT`; else null, and
    /// the page asks `chooser_first_listing`.
    pub entries: Option<Vec<FileEntry>>,
}

/// How WebKitGTK draws this dialog.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub enum Renderer {
    /// Not a dialog (a normal window), or not known.
    #[default]
    Unknown,
    /// Without the GPU: this process set `WEBKIT_DISABLE_DMABUF_RENDERER`.
    Software,
    /// As the user's `WEBKIT_DISABLE_DMABUF_RENDERER` says (`0` keeps the
    /// GPU).
    AsSet(String),
}

/// When each step of opening the dialog happened, in ms since the epoch
/// (the page's frame times are in the same clock).
#[derive(Debug, Clone, Default)]
struct Timeline {
    /// When the call reached the resident (0: unknown).
    requested: u64,
    process: u64,
    /// Tauri made the window and its webview.
    window: Option<u64>,
    /// The page's script ran (its `chooser_start`).
    page: Option<u64>,
    /// The page rendered (its first `chooser_ready`).
    rendered: Option<u64>,
    shown: Option<u64>,
    /// GTK's first draw of the window after it was shown (with whatever
    /// the page had drawn by then).
    first_draw: Option<u64>,
    /// The window was shown when the page said it was ready (its rows in,
    /// and loaded), not at the cap.
    rows_at_show: bool,
    /// The frame the page drew with its rows settled.
    frame: Option<u64>,
    /// The first time GTK drew the window at or after that frame.
    drawn: Option<u64>,
    renderer: Renderer,
}

/// The timeline, the window's draws since it was shown, and whether the
/// line is out.
#[derive(Debug, Default)]
struct Paint {
    t: Timeline,
    draws: Vec<u64>,
    show_asked: bool,
    cap_started: bool,
    logged: bool,
}

/// The most draw times kept while waiting for the page's frame.
const MAX_DRAWS: usize = 256;

/// The start folder's listing, still running or done, for
/// `chooser_first_listing`.
struct FirstListing {
    path: String,
    hidden: bool,
    rx: mpsc::Receiver<Result<Vec<FileEntry>, AppError>>,
}

/// This process's dialog, or none in a normal window.
pub struct Chooser {
    request: Option<ChooserRequest>,
    answer: Mutex<Option<File>>,
    paint: Mutex<Paint>,
    first: Mutex<Option<FirstListing>>,
}

impl Chooser {
    pub fn none() -> Self {
        Chooser::new(None, None, 0, Renderer::Unknown)
    }

    fn new(request: Option<ChooserRequest>, answer: Option<File>, process: u64, renderer: Renderer) -> Self {
        let requested = request.as_ref().map_or(0, |r| r.requested_ms);
        Chooser {
            request,
            answer: Mutex::new(answer),
            paint: Mutex::new(Paint { t: Timeline { requested, process, renderer, ..Timeline::default() }, ..Paint::default() }),
            first: Mutex::new(None),
        }
    }

    /// The window's title: the app's, else what the dialog does.
    #[cfg(target_os = "linux")]
    pub fn title(&self) -> &str {
        match &self.request {
            Some(r) if !r.title.trim().is_empty() => &r.title,
            Some(r) => match (r.kind, r.directory) {
                (ChooserKind::Open, true) => "Select Folder",
                (ChooserKind::Open, false) => "Open File",
                (ChooserKind::Save, _) => "Save File",
                (ChooserKind::SaveFiles, _) => "Save Files",
            },
            None => "glasshouse",
        }
    }

    fn request(&self) -> Result<&ChooserRequest, String> {
        self.request.as_ref().ok_or_else(|| "this window isn't a file chooser".to_string())
    }

    /// Sends `answer`, once; later calls do nothing.
    fn send(&self, answer: &ChooserAnswer) -> Result<(), String> {
        use std::io::Write;
        let Some(mut out) = lock(&self.answer).take() else { return Ok(()) };
        let mut line = serde_json::to_string(answer).map_err(|e| e.to_string())?;
        line.push('\n');
        out.write_all(line.as_bytes()).map_err(|e| format!("answering the portal: {e}"))
    }

    /// Starts listing the start folder; `first_rows` waits for it.
    fn start_listing(&self, path: &str, hidden: bool) -> FirstListing {
        FirstListing { path: path.to_string(), hidden, rx: list_in_background(path.to_string(), hidden) }
    }

    /// The listing's rows, if they come by `deadline`. Otherwise (still
    /// running, or failed) it's kept for `take_first_listing`, and the
    /// page's first listing gets it there.
    fn first_rows(&self, listing: FirstListing, deadline: Instant) -> Option<Vec<FileEntry>> {
        let kept = match listing.rx.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
            Ok(Ok(entries)) => return Some(entries),
            Ok(Err(e)) => {
                let (tx, rx) = mpsc::channel();
                let _ = tx.send(Err(e));
                FirstListing { rx, ..listing }
            }
            Err(mpsc::RecvTimeoutError::Timeout) => listing,
            Err(mpsc::RecvTimeoutError::Disconnected) => return None,
        };
        *lock(&self.first) = Some(kept);
        None
    }

    /// The kept listing of `path`, waited for; any other folder (or a
    /// second call) is listed afresh.
    fn take_first_listing(&self, path: String, hidden: bool) -> Result<Vec<FileEntry>, AppError> {
        let kept = lock(&self.first).take();
        if let Some(first) = kept.filter(|f| f.path == path && f.hidden == hidden) {
            if let Ok(result) = first.rx.recv() {
                return result;
            }
        }
        listing::list_dir(path, hidden)
    }

    /// GTK drew the window.
    #[cfg_attr(not(target_os = "linux"), allow(dead_code))]
    fn on_draw(&self, at: u64) {
        let mut p = lock(&self.paint);
        if p.logged || p.t.shown.is_none() {
            return;
        }
        if p.draws.len() >= MAX_DRAWS {
            p.draws.remove(0);
        }
        p.draws.push(at);
        p.t.first_draw.get_or_insert(at);
        if p.t.frame.is_some_and(|f| at >= f) {
            p.t.drawn = Some(at);
            log_paint(&mut p);
        }
    }
}

/// Logs the first-paint line, once.
fn log_paint(p: &mut Paint) {
    if p.logged || p.t.drawn.is_none() {
        return;
    }
    p.logged = true;
    let (level, line) = first_paint_line(&p.t);
    log::log!(level, "{line}");
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

/// The folder the dialog opens in: the parent of the file being saved
/// again, else the folder the app asked for, else the last one picked for
/// this app, else home, else the root.
fn start_folder(req: &ChooserRequest, last: Option<&str>, home: Option<&str>) -> String {
    let given = |s: &Option<String>| s.as_deref().filter(|s| !s.is_empty()).map(str::to_string);
    if let Some(file) = given(&req.current_file) {
        if let Some(parent) = std::path::Path::new(&file).parent().filter(|p| !p.as_os_str().is_empty()) {
            return parent.to_string_lossy().into_owned();
        }
    }
    given(&req.current_folder)
        .or_else(|| last.filter(|s| !s.is_empty()).map(str::to_string))
        .or_else(|| home.filter(|s| !s.is_empty()).map(str::to_string))
        .unwrap_or_else(|| "/".into())
}

/// Lists `path` on a thread of its own; the result comes on the receiver.
fn list_in_background(path: String, hidden: bool) -> mpsc::Receiver<Result<Vec<FileEntry>, AppError>> {
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let _ = tx.send(listing::list_dir(path, hidden));
    });
    rx
}

// ---------- the page's commands ----------

/// Everything the page needs for its first render, or null in a normal
/// window. `last_folders` is the page's last folder per app ID;
/// `show_hidden`, the main window's Show Hidden setting.
#[tauri::command(async)]
pub fn chooser_start(
    state: State<'_, Chooser>,
    last_folders: HashMap<String, String>,
    show_hidden: bool,
) -> Option<ChooserStart> {
    let request = state.request.clone()?;
    let began = Instant::now();
    lock(&state.paint).t.page.get_or_insert(now_ms());
    let home = listing::home_dir();
    let folder = start_folder(&request, last_folders.get(&request.app_id).map(String::as_str), home.as_deref());
    let deadline = began + FIRST_LISTING_WAIT;
    let listing = state.start_listing(&folder, show_hidden);
    let globs = filter_globs(&request.filters);
    let locale = locale::system_locale();
    let entries = state.first_rows(listing, deadline);
    Some(ChooserStart { view: ChooserView { request, globs }, home, locale, folder, entries })
}

/// The start folder's rows when `chooser_start` answered without them: the
/// listing it started, else a new one.
#[tauri::command(async)]
pub fn chooser_first_listing(
    state: State<'_, Chooser>,
    path: String,
    show_hidden: bool,
) -> Result<Vec<FileEntry>, AppError> {
    state.take_first_listing(path, show_hidden)
}

/// The page has rendered. `settled`: its folder's rows (or the error) are
/// in it and it has loaded; then the window is parented to the caller's
/// and shown. Otherwise it's shown `SHOW_WAIT` later, or when the page
/// calls again settled, whichever is first. Left out (the crash screen),
/// it's shown now.
#[tauri::command]
pub fn chooser_ready(window: tauri::WebviewWindow, state: State<'_, Chooser>, settled: Option<bool>) -> Result<(), String> {
    state.request()?;
    let settled = settled.unwrap_or(true);
    {
        let mut p = lock(&state.paint);
        p.t.rendered.get_or_insert(now_ms());
        if p.show_asked {
            return Ok(());
        }
        if !settled {
            if !p.cap_started {
                p.cap_started = true;
                let w = window.clone();
                std::thread::spawn(move || {
                    std::thread::sleep(SHOW_WAIT);
                    let _ = show(&w, false);
                });
            }
            return Ok(());
        }
    }
    show(&window, true)
}

/// Shows the dialog, once.
fn show(window: &tauri::WebviewWindow, rows: bool) -> Result<(), String> {
    let state = window.state::<Chooser>();
    let req = state.request()?;
    {
        let mut p = lock(&state.paint);
        if p.show_asked {
            return Ok(());
        }
        p.show_asked = true;
        p.t.rows_at_show = rows;
    }
    let parent = req.parent_window.clone();
    let modal = req.modal;
    let w = window.clone();
    window.run_on_main_thread(move || show_dialog(&w, &parent, modal)).map_err(|e| e.to_string())
}

/// The page drew its first frame with the folder's rows settled, at
/// `frame_ms` (ms since the epoch): the line is logged at the first time
/// GTK draws the window at or after it.
#[tauri::command]
pub fn chooser_painted(state: State<'_, Chooser>, frame_ms: u64) -> Result<(), String> {
    state.request()?;
    let mut p = lock(&state.paint);
    if p.t.frame.is_some() {
        return Ok(());
    }
    p.t.frame = Some(frame_ms);
    if let Some(at) = first_draw_from(&p.draws, frame_ms) {
        p.t.drawn = Some(at);
        log_paint(&mut p);
    }
    Ok(())
}

/// The first of `draws` at or after `frame`.
fn first_draw_from(draws: &[u64], frame: u64) -> Option<u64> {
    draws.iter().copied().find(|&d| d >= frame)
}

/// The first-paint line and its level: a warning over `SLOW_OPEN_MS`.
/// Times are from the call when the resident gave it, else from this
/// process's start.
fn first_paint_line(t: &Timeline) -> (log::Level, String) {
    let (zero, from) = if t.requested > 0 { (t.requested, "the call") } else { (t.process, "this process started") };
    let ms = |at: u64| at.saturating_sub(zero);
    let mut steps = Vec::new();
    if t.requested > 0 {
        steps.push(format!("process {}", ms(t.process)));
    }
    for (name, at) in [
        ("window", t.window),
        ("page", t.page),
        ("rendered", t.rendered),
        ("shown", t.shown),
        ("first draw", t.first_draw),
        ("rows frame", t.frame),
        ("drawn", t.drawn),
    ] {
        if let Some(at) = at {
            steps.push(format!("{name} {}", ms(at)));
        }
    }
    let total = t.drawn.map(ms);
    let renderer = match &t.renderer {
        Renderer::Software => "drawn without the GPU".to_string(),
        Renderer::AsSet(v) => format!("WEBKIT_DISABLE_DMABUF_RENDERER={v} as set"),
        Renderer::Unknown => "renderer unknown".to_string(),
    };
    let rows = if t.rows_at_show { "the rows were in the first frame" } else { "shown at the cap, before the page was ready" };
    let head = match total {
        Some(total) => format!("first paint {total} ms after {from}"),
        None => "closed before a frame with the rows was drawn".to_string(),
    };
    let slow = total.is_some_and(|ms| ms > SLOW_OPEN_MS);
    let line = format!(
        "glasshouse --chooser: {head}{} (ms after {from}: {}); {rows}; {renderer}",
        if slow { ", over 1 s" } else { "" },
        steps.join(", "),
    );
    (if slow { log::Level::Warn } else { log::Level::Info }, line)
}

/// Answers the portal and closes the dialog.
#[tauri::command]
pub fn chooser_finish(app: AppHandle, state: State<'_, Chooser>, answer: ChooserAnswer) -> Result<(), String> {
    state.request()?;
    state.send(&answer)?;
    app.exit(0);
    Ok(())
}

/// Files and folders under `root` whose name contains `pattern` (any
/// case), for the dialog's search: at most `limit`, staying on `root`'s
/// file system, hidden ones only with `show_hidden`. Ignore files don't
/// apply: a build output is still a file to attach.
#[tauri::command(async)]
pub fn chooser_search(
    window: tauri::WebviewWindow,
    ops: State<'_, OpRegistry>,
    root: String,
    pattern: String,
    show_hidden: bool,
    limit: u32,
    op_id: Option<String>,
) -> Result<Vec<FileEntry>, String> {
    let op = ops.start(op_id, &window);
    let needle = pattern.trim().to_lowercase();
    if needle.is_empty() {
        return Ok(Vec::new());
    }
    let cap = (limit as usize).clamp(1, 2000);
    let walk = ignore::WalkBuilder::new(&root)
        .standard_filters(false)
        .hidden(!show_hidden)
        .same_file_system(true)
        .follow_links(false)
        .build();
    let mut out = Vec::new();
    let cloud = crate::cloud::CloudWalk::new(std::path::Path::new(&root));
    for entry in walk {
        op.check()?;
        let Ok(entry) = entry else { continue };
        if entry.depth() == 0 {
            continue;
        }
        op.advance(1);
        let name = entry.file_name().to_string_lossy();
        if !name.to_lowercase().contains(&needle) {
            continue;
        }
        if let Some(e) = crate::commands::listing::entry_at(entry.path(), &cloud) {
            out.push(e);
            if out.len() >= cap {
                break;
            }
        }
    }
    Ok(out)
}

// ---------- filters ----------

/// Each filter's globs, MIME types turned into theirs.
fn filter_globs(filters: &[Filter]) -> Vec<Vec<Glob>> {
    let needs_db = filters.iter().any(|f| f.rules.iter().any(|r| r.mime));
    let db = needs_db.then(mime_db).flatten();
    filters
        .iter()
        .map(|f| {
            let mut out: Vec<Glob> = Vec::new();
            let mut add = |g: Glob| {
                if !out.contains(&g) {
                    out.push(g);
                }
            };
            for r in &f.rules {
                if !r.mime {
                    add(Glob { pattern: r.pattern.clone(), case_sensitive: true });
                    continue;
                }
                for (pattern, case_sensitive) in mime_globs(db.as_ref(), &r.pattern) {
                    add(Glob { pattern, case_sensitive });
                }
            }
            out
        })
        .collect()
}

use crate::commands::xdg_apps::{MimeDb, XdgDirs};

fn mime_db() -> Option<MimeDb> {
    XdgDirs::from_env().map(|dirs| MimeDb::load(&dirs))
}

/// The globs for a MIME filter. Every file is an `application/octet-stream`
/// (and `*/*`); otherwise the types it names and their subtypes, by name
/// only: a file no glob types (a `README`) matches only those two.
fn mime_globs(db: Option<&MimeDb>, mime: &str) -> Vec<(String, bool)> {
    if mime == "application/octet-stream" || mime == "*/*" || mime == "*" {
        return vec![("*".into(), false)];
    }
    db.map(|db| db.globs_for(mime)).unwrap_or_default()
}

// ---------- the process ----------

/// `glasshouse --chooser`: reads the request and runs the dialog. The exit
/// code is 0 once it has answered, 2 for a bad request.
#[cfg(target_os = "linux")]
pub fn run() -> i32 {
    let process = now_ms();
    // First, while this process has one thread: the variable is read when
    // WebKit sets up the window's web process.
    let renderer = gpu_env::start();
    let (request, answer) = match take_request() {
        Ok(r) => r,
        Err(e) => {
            eprintln!("glasshouse --chooser: {e}");
            return 2;
        }
    };
    crate::run_chooser(Chooser::new(Some(request), Some(answer), process, renderer));
    0
}

/// `RunEvent::Ready`: Tauri has made the window and its webview, so WebKit
/// has read `WEBKIT_DISABLE_DMABUF_RENDERER`. It goes from the environment
/// again, so nothing the dialog starts inherits it.
#[cfg(target_os = "linux")]
pub fn on_ready(state: &Chooser) {
    let renderer = {
        let mut p = lock(&state.paint);
        p.t.window.get_or_insert(now_ms());
        p.t.renderer.clone()
    };
    if renderer == Renderer::Software {
        gpu_env::end();
    }
}

/// WebKitGTK's DMA-BUF renderer is its GPU path. On some GPUs and kernels
/// (an Adreno whose runtime suspend sometimes takes a second, 2026-12) the
/// first GPU use in a new process can wait that long, twice per open: see
/// docs/decisions/2026-12-04-chooser-open-stutter-cause.md. The dialog is a
/// short-lived window of rows and text, so it draws in software, which kept
/// scrolling 10,000 files under 34 ms a frame at 1x and 2x. A value the
/// user set is left as it is (`0` keeps the GPU).
#[cfg(target_os = "linux")]
mod gpu_env {
    use super::Renderer;

    const KEY: &str = "WEBKIT_DISABLE_DMABUF_RENDERER";

    /// Turns the GPU renderer off for this process unless the user set the
    /// variable; says which.
    pub(super) fn start() -> Renderer {
        let renderer = renderer_for(std::env::var_os(KEY).as_deref());
        if renderer == Renderer::Software {
            set_dmabuf_renderer_off(true);
        }
        renderer
    }

    /// The renderer, given the variable as the user set it (or not).
    pub(super) fn renderer_for(set: Option<&std::ffi::OsStr>) -> Renderer {
        match set {
            Some(v) => Renderer::AsSet(v.to_string_lossy().into_owned()),
            None => Renderer::Software,
        }
    }

    /// Takes the variable `start` set out of the environment again.
    pub(super) fn end() {
        set_dmabuf_renderer_off(false);
    }

    /// The one place the chooser changes its own environment.
    ///
    /// Set with `putenv` and a static string, which libc keeps without
    /// copying and never frees, so a `getenv` on another thread (WebKit's,
    /// GTK's) reads valid memory whenever the entry goes. `start` runs
    /// while the process has one thread; `end` runs on the main thread,
    /// and unsetting a `putenv` entry frees nothing on glibc or musl.
    fn set_dmabuf_renderer_off(off: bool) {
        if off {
            const ENTRY: &std::ffi::CStr = c"WEBKIT_DISABLE_DMABUF_RENDERER=1";
            // SAFETY: a static, NUL-terminated string that libc only reads;
            // no other thread runs yet.
            unsafe { libc::putenv(ENTRY.as_ptr().cast_mut()) };
        } else {
            std::env::remove_var(KEY);
        }
    }
}

/// Moves stdout aside for the answer and reads the request from stdin.
#[cfg(target_os = "linux")]
fn take_request() -> Result<(ChooserRequest, File), String> {
    use std::io::Read;
    use std::os::fd::FromRawFd;
    // SAFETY: plain fd calls on this process's own descriptors, before any
    // other thread runs; the new descriptor is owned by the File.
    let answer = unsafe {
        let fd = libc::fcntl(1, libc::F_DUPFD_CLOEXEC, 3);
        if fd < 0 {
            return Err(format!("no answer pipe: {}", std::io::Error::last_os_error()));
        }
        libc::dup2(2, 1);
        File::from_raw_fd(fd)
    };
    let mut text = String::new();
    std::io::stdin().read_to_string(&mut text).map_err(|e| format!("reading the request: {e}"))?;
    let request = serde_json::from_str(&text).map_err(|e| format!("bad request: {e}"))?;
    Ok((request, answer))
}

/// What the window does at exit: a dialog closed without an answer (the
/// window's close button) answers "cancelled". One closed before its rows
/// were drawn still logs its timeline.
#[cfg(target_os = "linux")]
pub fn at_exit(state: &Chooser) {
    if state.request.is_some() {
        let _ = state.send(&ChooserAnswer::cancelled());
        let mut p = lock(&state.paint);
        if !p.logged {
            p.logged = true;
            let (level, line) = first_paint_line(&p.t);
            log::log!(level, "{line}");
        }
    }
}

/// Makes the window a dialog of the caller's, where the display allows,
/// and shows it. Runs on the main thread.
#[cfg(target_os = "linux")]
fn show_dialog(window: &tauri::WebviewWindow, parent: &str, modal: bool) {
    use gtk::prelude::*;
    let Ok(gtk_window) = window.gtk_window() else {
        let _ = window.show();
        lock(&window.state::<Chooser>().paint).t.shown.get_or_insert(now_ms());
        return;
    };
    // A dialog type: window managers place and float it as one (X11; on
    // Wayland the parent does that).
    gtk_window.set_type_hint(gtk::gdk::WindowTypeHint::Dialog);
    gtk_window.set_modal(modal);
    gtk_window.realize();
    let how = match gtk_window.window() {
        Some(gdk_window) => parent::attach(&gdk_window, parent),
        None => Err("no window yet".into()),
    };
    match how {
        Ok(how) => log::info!("glasshouse --chooser: parented to {parent} ({how})"),
        Err(why) if parent.is_empty() => {
            let _ = why;
        }
        Err(why) => log::warn!("glasshouse --chooser: not parented to {parent}: {why}"),
    }
    // Every draw from here on, for the first-paint line.
    let app = window.app_handle().clone();
    gtk_window.connect_draw(move |_, _| {
        app.state::<Chooser>().on_draw(now_ms());
        gtk::glib::Propagation::Proceed
    });
    let _ = window.show();
    lock(&window.state::<Chooser>().paint).t.shown.get_or_insert(now_ms());
}

#[cfg(not(target_os = "linux"))]
fn show_dialog(window: &tauri::WebviewWindow, _parent: &str, _modal: bool) {
    let _ = window.show();
}

/// Setting a foreign window as the parent. GDK's X11 and Wayland calls are
/// looked up at run time, so a GTK built without one of those backends
/// still starts.
#[cfg(target_os = "linux")]
mod parent {
    use std::ffi::{c_char, c_int, c_ulong, c_void, CString};

    use gtk::gdk;
    use gtk::glib::object::ObjectType;
    use gtk::glib::translate::{FromGlibPtrFull, ToGlibPtr};
    use gtk::prelude::*;

    fn symbol(name: &std::ffi::CStr) -> Option<*mut c_void> {
        // SAFETY: dlsym with RTLD_DEFAULT only looks a name up.
        let p = unsafe { libc::dlsym(libc::RTLD_DEFAULT, name.as_ptr()) };
        (!p.is_null()).then_some(p)
    }

    /// The XID in an `x11:` handle (hex, as the portal spec has it).
    pub(super) fn parse_xid(s: &str) -> Option<c_ulong> {
        let hex = s.strip_prefix("0x").or_else(|| s.strip_prefix("0X")).unwrap_or(s);
        c_ulong::from_str_radix(hex, 16).ok().filter(|x| *x != 0)
    }

    pub(super) fn attach(window: &gdk::Window, parent: &str) -> Result<&'static str, String> {
        let display = window.display();
        let display_type = display.type_().name();
        if let Some(xid) = parent.strip_prefix("x11:") {
            if display_type != "GdkX11Display" {
                return Err("an X11 parent, but this window isn't on X11".into());
            }
            let xid = parse_xid(xid).ok_or("not an X window ID")?;
            let f = symbol(c"gdk_x11_window_foreign_new_for_display").ok_or("GDK has no X11 backend")?;
            // SAFETY: GDK's own signature; the display is an X11 one.
            let foreign = unsafe {
                let f: unsafe extern "C" fn(*mut gdk::ffi::GdkDisplay, c_ulong) -> *mut gdk::ffi::GdkWindow =
                    std::mem::transmute(f);
                f(display.to_glib_none().0, xid)
            };
            if foreign.is_null() {
                return Err("no such X window".into());
            }
            // SAFETY: a new reference GDK hands over.
            let foreign = unsafe { gdk::Window::from_glib_full(foreign) };
            window.set_transient_for(&foreign);
            return Ok("X11 transient-for");
        }
        if let Some(handle) = parent.strip_prefix("wayland:") {
            if display_type != "GdkWaylandDisplay" {
                return Err("a Wayland parent, but this window isn't on Wayland".into());
            }
            let f = symbol(c"gdk_wayland_window_set_transient_for_exported").ok_or("GDK has no Wayland backend")?;
            let handle = CString::new(handle).map_err(|_| "a bad handle")?;
            // SAFETY: GDK's own signature; the window is a Wayland one. GDK
            // copies the handle.
            let ok = unsafe {
                let f: unsafe extern "C" fn(*mut gdk::ffi::GdkWindow, *mut c_char) -> c_int = std::mem::transmute(f);
                f(window.as_ptr(), handle.as_ptr() as *mut c_char)
            };
            return if ok != 0 {
                Ok("xdg-foreign")
            } else {
                Err("the compositor has no xdg-foreign v1 (zxdg_importer_v1)".into())
            };
        }
        if parent.is_empty() {
            return Err("no parent given".into());
        }
        Err("an unknown kind of window handle".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_request_round_trips_as_the_page_reads_it() {
        let req = ChooserRequest {
            kind: ChooserKind::SaveFiles,
            app_id: "org.example.App".into(),
            title: "Save".into(),
            accept_label: Some("_Save".into()),
            multiple: false,
            directory: false,
            modal: true,
            filters: vec![Filter { name: "Images".into(), rules: vec![Rule { mime: true, pattern: "image/png".into() }] }],
            current_filter: Some(0),
            choices: vec![Choice { id: "enc".into(), label: "Encoding".into(), options: vec![("utf8".into(), "UTF-8".into())], initial: "utf8".into() }],
            current_name: None,
            current_folder: Some("/tmp".into()),
            current_file: None,
            files: vec!["a.txt".into()],
            parent_window: "x11:3a00004".into(),
            requested_ms: 5,
        };
        let json = serde_json::to_value(&req).unwrap();
        assert_eq!(json["kind"], "saveFiles");
        assert_eq!(json["acceptLabel"], "_Save");
        assert_eq!(json["choices"][0]["options"][0][1], "UTF-8");
        let back: ChooserRequest = serde_json::from_value(json).unwrap();
        assert_eq!(back, req);
    }

    #[test]
    fn an_answer_may_leave_out_what_it_has_none_of() {
        let a: ChooserAnswer = serde_json::from_str(r#"{"response":1}"#).unwrap();
        assert_eq!(a, ChooserAnswer::cancelled());
        let a: ChooserAnswer =
            serde_json::from_str(r#"{"response":0,"paths":["/a b"],"choices":[["x","true"]],"currentFilter":1}"#).unwrap();
        assert_eq!(a.paths, ["/a b"]);
        assert_eq!(a.choices, [("x".to_string(), "true".to_string())]);
        assert_eq!(a.current_filter, Some(1));
    }

    #[test]
    fn globs_stay_case_sensitive_and_octet_stream_takes_everything() {
        let filters = vec![
            Filter { name: "Text".into(), rules: vec![Rule { mime: false, pattern: "*.txt".into() }, Rule { mime: false, pattern: "*.txt".into() }] },
            Filter { name: "All".into(), rules: vec![Rule { mime: true, pattern: "application/octet-stream".into() }] },
        ];
        let g = filter_globs(&filters);
        assert_eq!(g[0], [Glob { pattern: "*.txt".into(), case_sensitive: true }]);
        assert_eq!(g[1], [Glob { pattern: "*".into(), case_sensitive: false }]);
    }

    fn req() -> ChooserRequest {
        ChooserRequest {
            kind: ChooserKind::Open,
            app_id: "org.example.App".into(),
            title: String::new(),
            accept_label: None,
            multiple: false,
            directory: false,
            modal: true,
            filters: vec![],
            current_filter: None,
            choices: vec![],
            current_name: None,
            current_folder: None,
            current_file: None,
            files: vec![],
            parent_window: String::new(),
            requested_ms: 0,
        }
    }

    #[test]
    fn the_start_folder_is_the_files_then_the_apps_then_the_last_then_home() {
        let saving_again = ChooserRequest { current_file: Some("/d/x.txt".into()), current_folder: Some("/e".into()), ..req() };
        assert_eq!(start_folder(&saving_again, Some("/last"), Some("/home/u")), "/d");
        let asked = ChooserRequest { current_folder: Some("/e".into()), ..req() };
        assert_eq!(start_folder(&asked, Some("/last"), Some("/home/u")), "/e");
        assert_eq!(start_folder(&req(), Some("/last"), Some("/home/u")), "/last");
        assert_eq!(start_folder(&req(), None, Some("/home/u")), "/home/u");
        assert_eq!(start_folder(&req(), None, None), "/");
        // Empty strings are nothing given.
        let empty = ChooserRequest { current_file: Some(String::new()), current_folder: Some(String::new()), ..req() };
        assert_eq!(start_folder(&empty, Some(""), Some("/home/u")), "/home/u");
        // A bare name has no folder to open.
        let bare = ChooserRequest { current_file: Some("x.txt".into()), ..req() };
        assert_eq!(start_folder(&bare, None, Some("/home/u")), "/home/u");
    }

    fn timeline() -> Timeline {
        Timeline {
            requested: 1000,
            process: 1018,
            window: Some(1081),
            page: Some(1153),
            rendered: Some(1246),
            shown: Some(1250),
            first_draw: Some(1254),
            rows_at_show: true,
            frame: Some(1380),
            drawn: Some(1394),
            renderer: Renderer::Software,
        }
    }

    #[test]
    fn the_first_paint_line_gives_each_step_from_the_call() {
        let (level, line) = first_paint_line(&timeline());
        assert_eq!(level, log::Level::Info);
        assert_eq!(
            line,
            "glasshouse --chooser: first paint 394 ms after the call (ms after the call: process 18, window 81, page 153, rendered 246, shown 250, first draw 254, rows frame 380, drawn 394); the rows were in the first frame; drawn without the GPU"
        );
    }

    #[test]
    fn an_open_over_a_second_is_a_warning() {
        let t = Timeline { drawn: Some(2001), ..timeline() };
        let (level, line) = first_paint_line(&t);
        assert_eq!(level, log::Level::Warn);
        assert!(line.starts_with("glasshouse --chooser: first paint 1001 ms after the call, over 1 s ("), "{line}");
        let t = Timeline { drawn: Some(2000), ..timeline() };
        assert_eq!(first_paint_line(&t).0, log::Level::Info);
    }

    #[test]
    fn the_line_says_what_it_doesnt_know() {
        // No call time: from this process's start.
        let t = Timeline { requested: 0, rows_at_show: false, renderer: Renderer::AsSet("0".into()), ..timeline() };
        let (_, line) = first_paint_line(&t);
        assert_eq!(
            line,
            "glasshouse --chooser: first paint 376 ms after this process started (ms after this process started: window 63, page 135, rendered 228, shown 232, first draw 236, rows frame 362, drawn 376); shown at the cap, before the page was ready; WEBKIT_DISABLE_DMABUF_RENDERER=0 as set"
        );
        // Closed before a frame with the rows: the steps it got to.
        let t = Timeline { shown: None, first_draw: None, frame: None, drawn: None, ..timeline() };
        let (level, line) = first_paint_line(&t);
        assert_eq!(level, log::Level::Info);
        assert!(line.starts_with("glasshouse --chooser: closed before a frame with the rows was drawn (ms after the call: process 18, window 81, page 153, rendered 246); "), "{line}");
    }

    #[test]
    fn the_rows_frame_is_the_first_draw_at_or_after_the_pages_frame() {
        assert_eq!(first_draw_from(&[10, 20, 30], 20), Some(20));
        assert_eq!(first_draw_from(&[10, 20, 30], 21), Some(30));
        assert_eq!(first_draw_from(&[10, 20, 30], 31), None);
        assert_eq!(first_draw_from(&[], 0), None);
    }

    #[test]
    fn a_draw_before_the_frame_doesnt_end_the_wait() {
        let c = Chooser::new(Some(req()), None, 1018, Renderer::Software);
        lock(&c.paint).t.shown = Some(1250);
        lock(&c.paint).t.frame = Some(1380);
        c.on_draw(1300);
        assert!(!lock(&c.paint).logged);
        c.on_draw(1394);
        let p = lock(&c.paint);
        assert!(p.logged);
        assert_eq!(p.t.drawn, Some(1394));
    }

    #[test]
    fn draws_before_the_window_is_shown_dont_count() {
        let c = Chooser::new(Some(req()), None, 1018, Renderer::Software);
        c.on_draw(1300);
        assert!(lock(&c.paint).draws.is_empty());
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn the_gpu_stays_as_the_user_set_it() {
        assert_eq!(gpu_env::renderer_for(None), Renderer::Software);
        assert_eq!(gpu_env::renderer_for(Some(std::ffi::OsStr::new("0"))), Renderer::AsSet("0".into()));
        assert_eq!(gpu_env::renderer_for(Some(std::ffi::OsStr::new("1"))), Renderer::AsSet("1".into()));
    }

    fn names(rows: &[FileEntry]) -> Vec<&str> {
        rows.iter().map(|e| e.name.as_str()).collect()
    }

    #[test]
    fn the_start_folders_rows_come_with_the_start_when_theyre_quick() {
        let dir = crate::commands::testing::Scratch::new("chooser-first-rows");
        std::fs::write(dir.join("a.txt"), "a").unwrap();
        let path = dir.path().to_string_lossy().into_owned();
        let c = Chooser::new(Some(req()), None, 0, Renderer::Software);
        let rows = c.first_rows(c.start_listing(&path, false), Instant::now() + Duration::from_secs(20));
        assert_eq!(names(&rows.unwrap()), ["a.txt"]);
        assert!(lock(&c.first).is_none());
    }

    #[test]
    fn rows_that_miss_the_wait_come_from_the_same_listing_later() {
        let dir = crate::commands::testing::Scratch::new("chooser-late-rows");
        std::fs::write(dir.join("a.txt"), "a").unwrap();
        let path = dir.path().to_string_lossy().into_owned();
        let c = Chooser::new(Some(req()), None, 0, Renderer::Software);
        // No wait at all: almost always kept for later.
        let rows = match c.first_rows(c.start_listing(&path, false), Instant::now()) {
            Some(rows) => rows,
            None => {
                assert!(lock(&c.first).is_some());
                c.take_first_listing(path.clone(), false).unwrap()
            }
        };
        assert_eq!(names(&rows), ["a.txt"]);
        // Taken once; another call lists the folder again.
        std::fs::write(dir.join("b.txt"), "b").unwrap();
        let mut again = c.take_first_listing(path, false).unwrap();
        again.sort_by(|a, b| a.name.cmp(&b.name));
        assert_eq!(names(&again), ["a.txt", "b.txt"]);
    }

    #[test]
    fn a_failed_first_listing_is_the_pages_to_report() {
        let dir = crate::commands::testing::Scratch::new("chooser-gone");
        let gone = dir.join("gone").to_string_lossy().into_owned();
        let c = Chooser::new(Some(req()), None, 0, Renderer::Software);
        assert!(c.first_rows(c.start_listing(&gone, false), Instant::now() + Duration::from_secs(20)).is_none());
        let err = c.take_first_listing(gone, false).unwrap_err();
        assert_eq!(err.kind, crate::error::Kind::NotFound);
    }

    #[test]
    fn a_kept_listing_of_another_folder_isnt_used() {
        let dir = crate::commands::testing::Scratch::new("chooser-other");
        std::fs::create_dir(dir.join("x")).unwrap();
        std::fs::create_dir(dir.join("y")).unwrap();
        std::fs::write(dir.join("y/in-y.txt"), "").unwrap();
        let x = dir.join("x").to_string_lossy().into_owned();
        let y = dir.join("y").to_string_lossy().into_owned();
        let c = Chooser::new(Some(req()), None, 0, Renderer::Software);
        *lock(&c.first) = Some(c.start_listing(&x, false));
        assert_eq!(names(&c.take_first_listing(y, false).unwrap()), ["in-y.txt"]);
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn x11_handles_are_hex() {
        assert_eq!(parent::parse_xid("3a00004"), Some(0x3a00004));
        assert_eq!(parent::parse_xid("0x1E"), Some(0x1e));
        assert_eq!(parent::parse_xid("0"), None);
        assert_eq!(parent::parse_xid("zz"), None);
    }
}
