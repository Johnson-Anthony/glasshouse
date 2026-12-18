//! The sidebar's DEVICES group: what's listed, keeping it current in every
//! window, and Mount, Unmount and Eject.
//!
//! - **The list** (`list`, the `drives` command). Linux: the mounts a person
//!   would call a drive (`mounts.rs`), joined with what udisks2 knows
//!   (`udisks.rs`: labels, removable drives, volumes that aren't mounted).
//!   Windows: the drive letters (`commands/drive_letters.rs`). Free space
//!   is read per mount on its own thread with a deadline, so a share whose
//!   server is gone shows without numbers instead of holding up the list.
//! - **The watch** (`DeviceWatch`). A window subscribes while its DEVICES
//!   group is on show and its page is visible (`devices_watch`), and leaves
//!   when it isn't (`devices_unwatch`, or the window closing). Both run on
//!   the main thread, in the order the page called them, and only note who
//!   is subscribed; a thread then starts or stops the watcher to match. One
//!   watcher serves the process and runs only while some window is subscribed. It
//!   never polls: Linux sleeps on the kernel's mount table and on udisks2's
//!   and GVfs's D-Bus signals (`watch_linux.rs`), Windows on a hidden
//!   window's messages (`win32.rs`). A change is debounced, the list read
//!   again, and sent (`devices-changed`) to the subscribed windows only if
//!   it differs. Mount points that went are sent to every window
//!   (`device-gone`), whose tabs on them go home.
//! - **Mount, Unmount, Eject** go to udisks2 over D-Bus or to Win32, never
//!   through a shell: a label is user data. Ids from the page are checked
//!   for shape first. Nothing is ever mounted except by these commands.
//!
//! See docs/decisions/2026-11-23-devices-*.md.

#[cfg(target_os = "linux")]
pub(crate) mod mounts;
#[cfg(target_os = "linux")]
pub(crate) mod udisks;
#[cfg(target_os = "linux")]
mod watch_linux;
#[cfg(windows)]
mod win32;
#[cfg(any(windows, test))]
pub(crate) mod win_logic;

use std::collections::{BTreeSet, HashMap};
use std::sync::mpsc;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::{AppHandle, Emitter, EventTarget, Manager, State, WebviewWindow};

use crate::commands::system::{path_space, Drive, Space};
use crate::error::{AppError, Kind as ErrorKind};
use crate::lock;

#[cfg(target_os = "linux")]
use watch_linux::Watcher;
#[cfg(windows)]
use win32::Watcher;

/// How long a mount gets to say how full it is.
const SPACE_WITHIN: Duration = Duration::from_millis(1500);
/// A burst of device events becomes one new list: this long after the last
/// one, and no later than `SETTLE_AT_MOST` after the first.
const QUIET: Duration = Duration::from_millis(400);
const SETTLE_AT_MOST: Duration = Duration::from_secs(2);

// ---------- questions that may never be answered ----------

/// The questions still out: a dead share's `statvfs` can block for minutes,
/// and asking again each time the list is read would pile up threads.
static WAITING: Mutex<BTreeSet<String>> = Mutex::new(BTreeSet::new());

/// Asks each question on its own thread and returns the answers that came
/// within `within`, by key. A question whose earlier asking (same key)
/// hasn't returned yet isn't asked again. Nothing here blocks longer than
/// `within`, whatever the file system behind a question does. A listing
/// asks a folder's mount points through this too (`listing.rs`).
pub(crate) fn answers<T: Send + 'static>(questions: Vec<(String, Box<dyn FnOnce() -> T + Send>)>, within: Duration) -> HashMap<String, T> {
    let (tx, rx) = mpsc::channel();
    let mut asked = 0;
    for (key, ask) in questions {
        if !lock(&WAITING).insert(key.clone()) {
            continue;
        }
        let tx = tx.clone();
        let spawned = std::thread::Builder::new().name("device-question".into()).spawn({
            let key = key.clone();
            move || {
                let answer = ask();
                lock(&WAITING).remove(&key);
                let _ = tx.send((key, answer));
            }
        });
        match spawned {
            Ok(_) => asked += 1,
            Err(_) => {
                lock(&WAITING).remove(&key);
            }
        }
    }
    let deadline = Instant::now() + within;
    let mut out = HashMap::new();
    for _ in 0..asked {
        match rx.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
            Ok((key, answer)) => {
                out.insert(key, answer);
            }
            Err(_) => break,
        }
    }
    out
}

/// Fills in each mounted row's size and free space, where its mount answers.
#[cfg_attr(windows, allow(dead_code))] // Windows asks each drive itself (drive_letters.rs)
fn fill_space(rows: &mut [Drive]) {
    let questions = rows
        .iter()
        .filter(|r| r.mounted)
        .map(|r| {
            let path = r.letter.clone();
            (format!("space:{path}"), Box::new(move || path_space(path)) as Box<dyn FnOnce() -> Option<Space> + Send>)
        })
        .collect();
    let mut found = answers(questions, SPACE_WITHIN);
    for r in rows.iter_mut().filter(|r| r.mounted) {
        if let Some(Some(space)) = found.remove(&format!("space:{}", r.letter)) {
            r.total = space.total;
            r.free = space.free;
        }
    }
}

// ---------- the list ----------

/// The mounts that show, GVfs's included (Linux).
#[cfg(target_os = "linux")]
fn shown_now() -> Vec<mounts::Shown> {
    let text = std::fs::read_to_string("/proc/self/mountinfo").unwrap_or_default();
    let table = mounts::parse_mountinfo(&text);
    let home = dirs::home_dir().map(|h| h.to_string_lossy().into_owned()).unwrap_or_default();
    let mut shown = mounts::shown_mounts(&table, &mounts::Viewer { home });
    // GVfs's mounts are the folders of its one FUSE mount. Reading it asks
    // GVfs's daemon, so it gets a deadline like any other FUSE mount.
    if let Some(gvfs) = table.iter().rev().find(|m| m.fs == "fuse.gvfsd-fuse") {
        let dir = gvfs.point.clone();
        let read = Box::new(move || -> Vec<String> {
            std::fs::read_dir(dir).map(|rd| rd.flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect()).unwrap_or_default()
        }) as Box<dyn FnOnce() -> Vec<String> + Send>;
        let names = answers(vec![(format!("gvfs:{}", gvfs.point), read)], SPACE_WITHIN).into_values().next().unwrap_or_default();
        shown.extend(mounts::gvfs_rows(&gvfs.point, &names));
    }
    shown
}

/// Every device row, as the sidebar shows them.
#[cfg(target_os = "linux")]
pub(crate) fn list() -> Vec<Drive> {
    let shown = shown_now();
    let snap = udisks::snapshot();
    // Without udisks2 (or for a device it has no label for), udev's links.
    let labels = std::cell::OnceCell::new();
    let label_of = |device: &str| {
        let by_label = labels.get_or_init(|| crate::commands::system::labels_by_device(std::path::Path::new("/dev/disk/by-label")));
        dunce::canonicalize(device).ok().and_then(|d| by_label.get(&d).cloned()).unwrap_or_default()
    };
    let mut rows = udisks::rows(&shown, snap.as_ref(), &label_of);
    fill_space(&mut rows);
    rows
}

#[cfg(windows)]
pub(crate) fn list() -> Vec<Drive> {
    crate::commands::drive_letters::letters()
        .into_iter()
        .map(|l| Drive {
            id: l.root.clone(),
            letter: l.root,
            label: display_text(&l.label),
            total: l.total,
            free: l.free,
            fs: l.fs,
            kind: l.kind.to_string(),
            mounted: true,
            can_mount: false,
            can_unmount: false,
            can_eject: l.ejectable,
        })
        .collect()
}

/// Other Unixes (a developer's macOS build): sysinfo's disks, as before.
#[cfg(not(any(windows, target_os = "linux")))]
pub(crate) fn list() -> Vec<Drive> {
    let disks = sysinfo::Disks::new_with_refreshed_list();
    let mut seen = std::collections::HashSet::new();
    let mut out: Vec<Drive> = disks
        .list()
        .iter()
        .filter_map(|d| {
            let mount = d.mount_point().to_string_lossy().into_owned();
            seen.insert(mount.clone()).then(|| Drive {
                id: format!("mount:{mount}"),
                letter: mount,
                label: display_text(&d.name().to_string_lossy()),
                total: d.total_space(),
                free: d.available_space(),
                fs: d.file_system().to_string_lossy().into_owned(),
                kind: if d.is_removable() { "removable" } else { "disk" }.to_string(),
                mounted: true,
                can_mount: false,
                can_unmount: false,
                can_eject: false,
            })
        })
        .collect();
    out.sort_by(|a, b| a.letter.cmp(&b.letter));
    out
}

/// A label as text to show (see `mounts::display_text`, the same rule).
#[cfg(not(target_os = "linux"))]
fn display_text(s: &str) -> String {
    let shown: String = s
        .chars()
        .filter(|c| !c.is_control() && !matches!(*c, '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}' | '\u{200E}' | '\u{200F}' | '\u{061C}' | '\u{FEFF}' | '\u{2028}' | '\u{2029}'))
        .take(120)
        .collect();
    shown.trim().to_string()
}

// ---------- the watch ----------

/// Which windows want the list kept current, and the watcher that does it.
#[derive(Default)]
pub struct DeviceWatch {
    inner: Mutex<Subscribers>,
    running: Mutex<Option<Running>>,
}

/// The windows subscribed and the list they last got.
#[derive(Default)]
struct Subscribers {
    windows: BTreeSet<String>,
    last: Option<Vec<Drive>>,
}

/// What a new list means for the windows.
#[derive(Debug, PartialEq)]
struct Update {
    /// The windows to send the list to; empty when it's the one they have.
    to: Vec<String>,
    /// Mount points (or drive letters) in the last list and not in this one.
    gone: Vec<String>,
}

impl Subscribers {
    /// True when `label` is the first: the watcher has to start.
    fn subscribe(&mut self, label: &str) -> bool {
        let first = self.windows.is_empty();
        self.windows.insert(label.to_string());
        first
    }

    /// True when `label` was the last: the watcher has to stop.
    fn unsubscribe(&mut self, label: &str) -> bool {
        let stop = self.windows.remove(label) && self.windows.is_empty();
        if stop {
            // The next watch starts from what it lists itself.
            self.last = None;
        }
        stop
    }

    /// Takes the list just read.
    fn update(&mut self, list: &[Drive]) -> Update {
        let gone = match &self.last {
            Some(last) => last.iter().filter(|d| d.mounted && !list.iter().any(|n| n.mounted && n.letter == d.letter)).map(|d| d.letter.clone()).collect(),
            None => Vec::new(),
        };
        let changed = self.last.as_deref() != Some(list);
        if changed {
            self.last = Some(list.to_vec());
        }
        Update { to: if changed { self.windows.iter().cloned().collect() } else { Vec::new() }, gone }
    }
}

struct Running {
    /// Dropped to end the debounce thread (once the watcher's copy is gone too).
    kick: mpsc::Sender<()>,
    watcher: Option<Watcher>,
}

impl Running {
    fn start(app: &AppHandle) -> Option<Running> {
        let (kick, kicks) = mpsc::channel();
        let for_debounce = app.clone();
        let spawned = std::thread::Builder::new().name("devices-debounce".into()).spawn(move || debounce(kicks, QUIET, SETTLE_AT_MOST, || refresh(&for_debounce)));
        if let Err(e) = spawned {
            log::warn!("devices: no debounce thread: {e}");
            return None;
        }
        let from_watcher = kick.clone();
        let watcher = Watcher::start(move || {
            let _ = from_watcher.send(());
        });
        if watcher.is_none() {
            log::warn!("devices: no watcher; the list updates when the window is focused");
        }
        // One look once it's listening: what changed while it started.
        let _ = kick.send(());
        Some(Running { kick, watcher })
    }

    /// Ends the watcher's threads and waits for them; the debounce thread
    /// ends when the last sender goes.
    fn stop(self) {
        if let Some(w) = self.watcher {
            w.stop();
        }
        drop(self.kick);
    }
}

/// Calls `fire` once per burst of kicks: `QUIET` after the last, at most
/// `SETTLE_AT_MOST` after the first. Returns when every sender is gone.
fn debounce(kicks: mpsc::Receiver<()>, quiet: Duration, at_most: Duration, fire: impl Fn()) {
    while kicks.recv().is_ok() {
        let first = Instant::now();
        loop {
            match kicks.recv_timeout(quiet) {
                Ok(()) if first.elapsed() < at_most => continue,
                Ok(()) | Err(mpsc::RecvTimeoutError::Timeout) => break,
                Err(mpsc::RecvTimeoutError::Disconnected) => return,
            }
        }
        fire();
    }
}

fn emit_to(app: &AppHandle, labels: impl IntoIterator<Item = String>, event: &str, payload: impl serde::Serialize + Clone) {
    for label in labels {
        if let Err(e) = app.emit_to(EventTarget::webview_window(&label), event, payload.clone()) {
            log::warn!("{event} to {label}: {e}");
        }
    }
}

/// Tells every window that these mount points are gone, so no tab stays on one.
fn announce_gone(app: &AppHandle, gone: Vec<String>) {
    if !gone.is_empty() {
        emit_to(app, app.webview_windows().into_keys(), "device-gone", gone);
    }
}

/// Reads the list and sends it on if it changed (the watcher's thread).
fn refresh(app: &AppHandle) {
    let list = list();
    let update = lock(&app.state::<DeviceWatch>().inner).update(&list);
    emit_to(app, update.to, "devices-changed", list);
    announce_gone(app, update.gone);
}

impl DeviceWatch {
    /// Window `label` shows the devices (`on`) or stopped showing them. Only
    /// notes it: cheap enough for the main thread, where the calls arrive in
    /// the page's order. The watcher follows on a thread of its own.
    fn set(&self, app: &AppHandle, label: &str, on: bool) {
        let changed = {
            let mut inner = lock(&self.inner);
            if on { inner.subscribe(label) } else { inner.unsubscribe(label) }
        };
        if changed {
            let app = app.clone();
            let _ = std::thread::Builder::new().name("devices-watch".into()).spawn(move || app.state::<DeviceWatch>().reconcile(&app));
        }
    }

    /// Makes the watcher run exactly when a window is subscribed. Whatever
    /// order these run in, each acts on who is subscribed as it holds the
    /// lock, so the last one leaves things right.
    fn reconcile(&self, app: &AppHandle) {
        let mut running = lock(&self.running);
        let wanted = !lock(&self.inner).windows.is_empty();
        if wanted && running.is_none() {
            *running = Running::start(app);
        } else if !wanted {
            if let Some(r) = running.take() {
                r.stop();
            }
        }
    }

    /// Window `label` closed, or its page loaded again: it no longer listens.
    pub fn forget_window(&self, app: &AppHandle, label: &str) {
        self.set(app, label, false);
    }

    /// Asks for a fresh list soon (after this process changed something).
    fn kick(&self) {
        if let Some(r) = lock(&self.running).as_ref() {
            let _ = r.kick.send(());
        }
    }
}

/// This window shows the devices: it gets `devices-changed` with each new
/// list until `devices_unwatch` (or the window goes). The page reads the
/// list itself (`drives`) when it subscribes.
#[tauri::command]
pub fn devices_watch(window: WebviewWindow, watch: State<'_, DeviceWatch>) {
    watch.set(window.app_handle(), window.label(), true);
}

#[tauri::command]
pub fn devices_unwatch(window: WebviewWindow, watch: State<'_, DeviceWatch>) {
    watch.set(window.app_handle(), window.label(), false);
}

// ---------- mount, unmount, eject ----------

fn refused(kind: ErrorKind, message: String, detail: &str) -> AppError {
    log::info!("devices: {message} ({detail})");
    AppError::new(kind, None, message, detail)
}

/// "by bash and vlc", from the names of the programs in the way.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn by_whom(names: &[String]) -> String {
    match names {
        [] => "because a program has files open on it. Close them and try again.".to_string(),
        [one] => format!("because {one} is using it. Close it and try again."),
        [most @ .., last] => format!("because {} and {last} are using it. Close them and try again.", most.join(", ")),
    }
}

#[cfg(target_os = "linux")]
mod ops {
    use super::*;
    use udisks::OpError;

    /// What to call block device `id` in a message: its label, or `/dev/sdb1`.
    fn name_of(id: &str) -> String {
        let block = udisks::snapshot().and_then(|s| s.blocks.into_iter().find(|b| b.path == id));
        let name = block.map(|b| if b.label.is_empty() { b.device } else { b.label }).unwrap_or_default();
        let name = mounts::display_text(&name);
        if name.is_empty() { "the volume".to_string() } else { format!("“{name}”") }
    }

    fn checked(id: &str) -> Result<(), AppError> {
        if udisks::valid_block_path(id) {
            Ok(())
        } else {
            Err(AppError::new(ErrorKind::Other, None, "That device can't be mounted or ejected from here.", format!("not a udisks2 block device: {id:?}")))
        }
    }

    fn failed(doing: &str, id: &str, points: &[String], e: OpError) -> AppError {
        let name = name_of(id);
        match e {
            // The password prompt was cancelled, or there's no polkit agent
            // to show one: not a failure to report, just not done.
            OpError::NotAuthorized(detail) => refused(ErrorKind::Cancelled, format!("{name} wasn't {}: it needs an administrator's approval.", past(doing)), &detail),
            OpError::Busy(detail) => {
                let users: Vec<String> = points.iter().flat_map(|p| udisks::apps_using(std::path::Path::new("/proc"), p)).collect();
                refused(ErrorKind::InUse, format!("Couldn't {doing} {name} {}", by_whom(&users)), &detail)
            }
            OpError::Failed(detail) => refused(ErrorKind::Other, format!("Couldn't {doing} {name}."), &detail),
            OpError::AlreadyMounted | OpError::NotMounted => refused(ErrorKind::Other, format!("Couldn't {doing} {name}."), "it changed meanwhile"),
        }
    }

    fn past(doing: &str) -> &'static str {
        match doing {
            "mount" => "mounted",
            "unmount" => "unmounted",
            _ => "ejected",
        }
    }

    pub(super) fn mount(id: &str) -> Result<String, AppError> {
        checked(id)?;
        match udisks::mount(id) {
            Ok(point) => Ok(point),
            // Something else mounted it first: that's where it is.
            Err(OpError::AlreadyMounted) => udisks::snapshot()
                .and_then(|s| s.blocks.into_iter().find(|b| b.path == id))
                .and_then(|b| b.mount_points.and_then(|m| m.into_iter().next()))
                .ok_or_else(|| failed("mount", id, &[], OpError::Failed("mounted, but udisks2 doesn't say where".into()))),
            Err(e) => Err(failed("mount", id, &[], e)),
        }
    }

    /// The mount points that went.
    pub(super) fn unmount(id: &str) -> Result<Vec<String>, AppError> {
        checked(id)?;
        let points: Vec<String> = udisks::snapshot()
            .and_then(|s| s.blocks.into_iter().find(|b| b.path == id))
            .and_then(|b| b.mount_points)
            .unwrap_or_default();
        // Only what's on show is unmounted from here: never `/`, the home
        // volume or a system partition, whatever id the page sends.
        let shown = shown_now();
        if points.iter().any(|p| !shown.iter().any(|s| s.point == *p && !s.system)) {
            return Err(refused(ErrorKind::Other, format!("{} is in use by the system and can't be unmounted.", name_of(id)), "a mount point that isn't a row"));
        }
        match udisks::unmount(id) {
            Ok(()) | Err(OpError::NotMounted) => Ok(points),
            Err(e) => Err(failed("unmount", id, &points, e)),
        }
    }

    pub(super) fn eject(id: &str) -> Result<Vec<String>, AppError> {
        checked(id)?;
        let not_one = || refused(ErrorKind::Other, format!("{} isn't a drive that can be ejected.", name_of(id)), "no eject plan");
        let snap = udisks::snapshot().ok_or_else(not_one)?;
        let plan = udisks::eject_plan(&snap, id, &shown_now()).ok_or_else(not_one)?;
        let mut gone = Vec::new();
        for (block, point) in &plan.unmount {
            match udisks::unmount(block) {
                Ok(()) | Err(OpError::NotMounted) => gone.push(point.clone()),
                Err(e) => return Err(failed("eject", id, std::slice::from_ref(point), e)),
            }
        }
        // Everything is unmounted: what's left is the tray or the power.
        udisks::finish(&plan.drive, plan.then).map_err(|e| failed("eject", id, &[], e))?;
        Ok(gone)
    }
}

#[cfg(windows)]
mod ops {
    use super::*;
    use win_logic::EjectError;

    fn unsupported() -> AppError {
        AppError::new(ErrorKind::Other, None, "Windows mounts and unmounts drives itself.", "not offered on Windows")
    }

    pub(super) fn mount(_id: &str) -> Result<String, AppError> {
        Err(unsupported())
    }

    pub(super) fn unmount(_id: &str) -> Result<Vec<String>, AppError> {
        Err(unsupported())
    }

    pub(super) fn eject(app: &AppHandle, id: &str) -> Result<Vec<String>, AppError> {
        let Some(root) = win_logic::drive_root(id) else {
            return Err(AppError::new(ErrorKind::Other, None, "That isn't a drive that can be ejected.", format!("not a drive root: {id:?}")));
        };
        let name = root.trim_end_matches('\\').to_string();
        // This app's own folder watches hold the volume open: let go of
        // them for the eject, and take them back if it's refused.
        let watches = app.state::<crate::watcher::WatcherState>();
        let paused = watches.pause_under(std::path::Path::new(&root));
        match win32::eject(&root) {
            Ok(()) => Ok(vec![root]),
            Err(e) => {
                watches.resume(&paused);
                Err(match e {
                    EjectError::InUse(detail) => refused(ErrorKind::InUse, format!("Couldn't eject {name} because a program is using it. Close what's open on it and try again."), &detail),
                    EjectError::NotEjectable => refused(ErrorKind::Other, format!("{name} isn't a drive that can be ejected."), "not ejectable"),
                    EjectError::Failed(detail) => refused(ErrorKind::Other, format!("Couldn't eject {name}."), &detail),
                })
            }
        }
    }
}

#[cfg(not(any(windows, target_os = "linux")))]
mod ops {
    use super::*;

    fn unsupported() -> AppError {
        AppError::new(ErrorKind::Other, None, "Mounting and ejecting aren't supported on this system.", "")
    }

    pub(super) fn mount(_id: &str) -> Result<String, AppError> {
        Err(unsupported())
    }

    pub(super) fn unmount(_id: &str) -> Result<Vec<String>, AppError> {
        Err(unsupported())
    }

    pub(super) fn eject(_id: &str) -> Result<Vec<String>, AppError> {
        Err(unsupported())
    }
}

/// After this process unmounted or ejected: tabs leave, lists catch up.
fn left(app: &AppHandle, gone: Vec<String>) {
    announce_gone(app, gone);
    app.state::<DeviceWatch>().kick();
}

/// Mounts the volume `id` (a row that isn't mounted) and returns where.
/// Only ever called for a click on the row or its Mount item.
#[tauri::command(async)]
pub fn device_mount(app: AppHandle, id: String) -> Result<String, AppError> {
    let point = ops::mount(&id)?;
    app.state::<DeviceWatch>().kick();
    Ok(point)
}

#[tauri::command(async)]
pub fn device_unmount(app: AppHandle, id: String) -> Result<(), AppError> {
    let gone = ops::unmount(&id)?;
    left(&app, gone);
    Ok(())
}

/// Unmounts everything on the drive that `id` is on, then ejects its
/// medium or powers it off.
#[tauri::command(async)]
pub fn device_eject(app: AppHandle, id: String) -> Result<(), AppError> {
    #[cfg(windows)]
    let gone = ops::eject(&app, &id)?;
    #[cfg(not(windows))]
    let gone = ops::eject(&id)?;
    left(&app, gone);
    Ok(())
}

#[cfg(not(any(windows, target_os = "linux")))]
struct Watcher;

#[cfg(not(any(windows, target_os = "linux")))]
impl Watcher {
    fn start(_kick: impl Fn() + Send + 'static) -> Option<Watcher> {
        None
    }

    fn stop(self) {}
}

#[cfg(test)]
#[path = "devices/tests.rs"]
mod tests;
