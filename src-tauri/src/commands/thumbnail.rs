//! Thumbnails: a small picture of an image file, for the card modes (Grid,
//! Icons, Tiles) and the Inspector. See
//! docs/decisions/2026-12-04-thumbnails-decoding.md and
//! docs/decisions/2026-12-04-thumbnails-cache.md.
//!
//! - **Off the UI thread, newest first, cancellable.** `thumbnail` does the
//!   cheap part (the checks, the disk cache) on a blocking thread. A decode
//!   goes into one queue served by `WORKERS` threads, newest request first,
//!   because the newest is what's in view; `thumbnail_cancel` takes back
//!   the requests of cards that scrolled away. Two requests for one file
//!   share one decode.
//! - **Bounded.** At most `SOURCE_CAP` bytes are read; the header's size is
//!   checked before any pixels are (`MAX_PIXELS`, `MAX_SIDE`), and the
//!   decoders' own allocation limit is set. A file that fails any check, or
//!   doesn't decode, gets `None`: the page keeps the file-type icon.
//! - **Never unasked, never out of the folder.** Cloud files (`cloud.rs`)
//!   aren't read, nor files on a network drive unless the caller allows
//!   it. A link is followed only to a file in the same folder tree.
//! - **The cache** is our own: `<cache>/<APP_ID>/thumbnails/<2 hex>/<hex>`,
//!   the hex a SHA-256 of the path, size and modified time. An empty file
//!   means "no thumbnail", so a broken file isn't decoded again until it
//!   changes. Before a decode a `<hex>.decoding` marker holding our pid is
//!   written, and removed after: release builds abort on a panic, so a
//!   marker whose process is gone means that file's decode ended the app,
//!   and it becomes "no thumbnail". A private tab reads the cache and writes
//!   nothing (`save` false).
//! - svg isn't drawn here: its source, capped, goes back as a `data:` URL,
//!   and the page draws it in an `<img>`, where scripts and outside loads
//!   don't run.

use std::collections::HashMap;
use std::io::{Cursor, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex};
use std::time::SystemTime;

use base64::{engine::general_purpose::STANDARD, Engine as _};
use image::{DynamicImage, ImageDecoder, ImageEncoder, ImageFormat, ImageReader, Limits};
use serde::Serialize;
use sha2::{Digest, Sha256};
use tauri::State;

use super::fs_ops::open_regular;
use crate::lock;

/// The longest side of a thumbnail, in pixels: sharp in a Grid card on a
/// screen at twice the usual density.
pub const SIDE: u32 = 256;
/// The most of a file that's read to make one.
pub const SOURCE_CAP: u64 = 64 * 1024 * 1024;
/// The most of an svg that's sent to the page.
pub const SVG_CAP: u64 = 512 * 1024;
/// The most pixels a picture may have: a 61-megapixel camera's fit.
pub const MAX_PIXELS: u64 = 64_000_000;
/// The longest side a picture may have.
pub const MAX_SIDE: u32 = 16_384;
/// What a decoder may allocate at once: a picture at `MAX_PIXELS` with an
/// alpha channel, and room for the work.
const MAX_ALLOC: u64 = 320 * 1024 * 1024;
/// Decoding threads. Each can hold up to `MAX_ALLOC`, so memory, not cores,
/// sets this.
const WORKERS: usize = 2;
/// The cache is trimmed to this at start, oldest first.
const CACHE_CAP: u64 = 300 * 1024 * 1024;
/// A JPEG thumbnail's quality.
const JPEG_QUALITY: u8 = 85;

/// Extensions of the files a thumbnail is made for, lower case. The page
/// has the same list (`thumbs.ts`).
pub const RASTER_EXTS: &[&str] = &["png", "jpg", "jpeg", "jpe", "jfif", "gif", "webp", "bmp", "ico"];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Kind {
    Raster,
    Svg,
}

fn kind_of(path: &Path) -> Option<Kind> {
    let ext = path.extension()?.to_str()?.to_ascii_lowercase();
    if ext == "svg" {
        Some(Kind::Svg)
    } else if RASTER_EXTS.contains(&ext.as_str()) {
        Some(Kind::Raster)
    } else {
        None
    }
}

// ---------- the cache ----------

/// The cache folder. Tests pass their own; this is the real one.
fn cache_root() -> Option<PathBuf> {
    #[cfg(test)]
    return None;
    #[cfg(not(test))]
    dirs::cache_dir().map(|d| d.join(crate::APP_ID).join("thumbnails"))
}

/// Make `root` (and its parents), readable by this user only on Unix.
fn make_root(root: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(root)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(root, std::fs::Permissions::from_mode(0o700))?;
    }
    Ok(())
}

/// The cache key of a file: its path as the page names it, its size and
/// its modified time (or, inside an archive, the archive's stamp).
fn key_of(path: &str, size: u64, stamp: &str) -> String {
    let mut h = Sha256::new();
    h.update(b"glasshouse-thumb-v1\0");
    h.update(path.as_bytes());
    h.update(b"\0");
    h.update(size.to_le_bytes());
    h.update(b"\0");
    h.update(stamp.as_bytes());
    h.finalize().iter().map(|b| format!("{b:02x}")).collect()
}

fn time_stamp(meta: &std::fs::Metadata) -> String {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(SystemTime::UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_nanos())
        .to_string()
}

/// Where a key's files go: the thumbnail, and its decoding marker.
struct Slot {
    dir: PathBuf,
    file: PathBuf,
    marker: PathBuf,
}

fn slot(root: &Path, key: &str) -> Slot {
    let dir = root.join(&key[..2]);
    Slot { file: dir.join(key), marker: dir.join(format!("{key}.decoding")), dir }
}

/// What the cache says about a key.
#[derive(Debug, PartialEq)]
enum Cached {
    Picture(String),
    NoPicture,
    Unknown,
}

fn read_cached(slot: &Slot) -> Cached {
    match std::fs::read(&slot.file) {
        Ok(b) if b.is_empty() => Cached::NoPicture,
        Ok(b) => data_url(&b).map_or(Cached::Unknown, Cached::Picture),
        Err(_) => Cached::Unknown,
    }
}

/// Write `bytes` as the slot's file, through a temp file and a rename, so
/// a reader never sees half of one.
fn write_slot(root: &Path, slot: &Slot, bytes: &[u8]) -> std::io::Result<()> {
    make_root(root)?;
    std::fs::create_dir_all(&slot.dir)?;
    let tmp = slot.dir.join(format!(".{}.{}.tmp", std::process::id(), NEXT_TMP.fetch_add(1, std::sync::atomic::Ordering::Relaxed)));
    let res = (|| {
        let mut f = std::fs::File::create(&tmp)?;
        f.write_all(bytes)?;
        drop(f);
        std::fs::rename(&tmp, &slot.file)
    })();
    if res.is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
    res
}

static NEXT_TMP: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

/// The pid a decoding marker holds.
fn marker_pid(marker: &Path) -> Option<u32> {
    std::fs::read_to_string(marker).ok()?.trim().parse().ok()
}

/// Whether process `pid` is running. Off Unix, only this one is known to
/// be: Windows has one glasshouse process (the file chooser is Linux only).
fn alive(pid: u32) -> bool {
    if pid == std::process::id() {
        return true;
    }
    #[cfg(unix)]
    {
        let Ok(p) = libc::pid_t::try_from(pid) else { return false };
        if p <= 0 {
            return false;
        }
        // SAFETY: signal 0 checks the process exists; nothing is sent.
        let r = unsafe { libc::kill(p, 0) };
        r == 0 || std::io::Error::last_os_error().raw_os_error() == Some(libc::EPERM)
    }
    #[cfg(not(unix))]
    false
}

/// A marker left by a process that's gone: that decode ended the app.
/// The key becomes "no thumbnail" (when `save`), so it can't happen twice.
fn settle_marker(root: &Path, slot: &Slot, save: bool) -> bool {
    let Some(pid) = marker_pid(&slot.marker) else {
        return slot.marker.exists() && settle_marker_anyway(root, slot, save);
    };
    if alive(pid) {
        return false;
    }
    settle_marker_anyway(root, slot, save)
}

fn settle_marker_anyway(root: &Path, slot: &Slot, save: bool) -> bool {
    if save {
        log::warn!("thumbnails: a picture's decoding ended glasshouse before; that file gets its icon from now on");
        let _ = write_slot(root, slot, b"");
        let _ = std::fs::remove_file(&slot.marker);
    }
    true
}

/// The cache's size and where it is, for Preferences.
#[derive(Debug, Serialize, PartialEq)]
pub struct CacheInfo {
    pub folder: String,
    pub bytes: u64,
    pub files: u64,
}

/// Every file in the cache: (path, size, modified).
fn cache_files(root: &Path) -> Vec<(PathBuf, u64, SystemTime)> {
    let mut out = Vec::new();
    let Ok(dirs) = std::fs::read_dir(root) else { return out };
    for d in dirs.flatten() {
        if !d.file_type().is_ok_and(|t| t.is_dir()) {
            continue;
        }
        let Ok(files) = std::fs::read_dir(d.path()) else { continue };
        for f in files.flatten() {
            let Ok(meta) = f.metadata() else { continue };
            if meta.is_file() {
                out.push((f.path(), meta.len(), meta.modified().unwrap_or(SystemTime::UNIX_EPOCH)));
            }
        }
    }
    out
}

fn info_of(root: &Path) -> CacheInfo {
    let files = cache_files(root);
    CacheInfo {
        folder: root.to_string_lossy().into_owned(),
        bytes: files.iter().map(|f| f.1).sum(),
        files: files.iter().filter(|f| !is_marker(&f.0) && !is_tmp(&f.0)).count() as u64,
    }
}

fn is_marker(p: &Path) -> bool {
    p.extension().is_some_and(|e| e == "decoding")
}

fn is_tmp(p: &Path) -> bool {
    p.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.starts_with('.') && n.ends_with(".tmp"))
}

/// At start: markers of processes that are gone become "no thumbnail",
/// their temp files go, and the cache is trimmed to `cap`, oldest first.
fn sweep(root: &Path, cap: u64) {
    if !root.is_dir() {
        return;
    }
    let _ = make_root(root);
    for (path, _, _) in cache_files(root) {
        if is_marker(&path) {
            let Some(key) = path.file_stem().and_then(|s| s.to_str()) else { continue };
            if key.len() < 2 {
                let _ = std::fs::remove_file(&path);
                continue;
            }
            settle_marker(root, &slot(root, key), true);
        } else if is_tmp(&path) {
            let pid = path.file_name().and_then(|n| n.to_str()).and_then(|n| n[1..].split('.').next()?.parse().ok());
            if !pid.is_some_and(alive) {
                let _ = std::fs::remove_file(&path);
            }
        }
    }
    trim(root, cap);
}

fn trim(root: &Path, cap: u64) {
    let mut files: Vec<_> = cache_files(root).into_iter().filter(|f| !is_marker(&f.0) && !is_tmp(&f.0)).collect();
    let mut total: u64 = files.iter().map(|f| f.1).sum();
    if total <= cap {
        return;
    }
    // Down to three quarters, so the next starts don't trim again at once.
    let goal = cap / 4 * 3;
    files.sort_by_key(|f| f.2);
    for (path, size, _) in files {
        if total <= goal {
            break;
        }
        if std::fs::remove_file(&path).is_ok() {
            total = total.saturating_sub(size);
        }
    }
}

/// Remove every thumbnail; a decode running now leaves its marker.
fn clear(root: &Path) {
    for (path, _, _) in cache_files(root) {
        if !is_marker(&path) {
            let _ = std::fs::remove_file(&path);
        }
    }
}

// ---------- where a file is ----------

/// The mounts, read at most every few seconds: a screen of thumbnails asks
/// about the same folder many times.
#[cfg(target_os = "linux")]
struct Mounts {
    cloud: crate::cloud::CloudMounts,
    all: Vec<crate::devices::mounts::Mount>,
}

#[cfg(target_os = "linux")]
fn mounts() -> Arc<Mounts> {
    use std::time::Instant;
    static MOUNTS: std::sync::OnceLock<Mutex<Option<(Instant, Arc<Mounts>)>>> = std::sync::OnceLock::new();
    let mut m = lock(MOUNTS.get_or_init(Default::default));
    if let Some((at, mounts)) = m.as_ref() {
        if at.elapsed().as_secs() < 5 {
            return Arc::clone(mounts);
        }
    }
    let text = std::fs::read_to_string("/proc/self/mountinfo").unwrap_or_default();
    let fresh = Arc::new(Mounts {
        cloud: crate::cloud::CloudMounts::from_mountinfo(&text),
        all: crate::devices::mounts::parse_mountinfo(&text),
    });
    *m = Some((Instant::now(), Arc::clone(&fresh)));
    fresh
}

/// Whether the folder `real` (links resolved) is on a network drive: the
/// deepest mount holding it is a network file system, or it's in one of
/// GVfs's network folders (`…/gvfs/smb-share:server=…`).
#[cfg(target_os = "linux")]
fn network_place(all: &[crate::devices::mounts::Mount], real: &Path) -> bool {
    use crate::devices::mounts::{gvfs_rows, is_network_fs, Kind as MountKind};
    let Some(m) = all
        .iter()
        .filter(|m| real.starts_with(&m.point))
        .max_by_key(|m| m.point.len())
    else {
        return false;
    };
    if is_network_fs(&m.fs) {
        return true;
    }
    if m.fs == "fuse.gvfsd-fuse" {
        let first = real.strip_prefix(&m.point).ok().and_then(|r| r.components().next());
        if let Some(first) = first {
            let name = first.as_os_str().to_string_lossy().into_owned();
            return gvfs_rows(&m.point, &[name]).first().is_some_and(|r| r.kind == MountKind::Network);
        }
    }
    false
}

/// Whether reading `path` may fetch it from somewhere else (`cloud.rs`).
fn is_cloud(path: &Path, real_folder: &Path, link_meta: &std::fs::Metadata) -> bool {
    #[cfg(target_os = "linux")]
    {
        let m = mounts();
        m.cloud.entry_is_cloud(m.cloud.holds(real_folder), path, link_meta)
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = real_folder;
        crate::cloud::CloudMounts::default().entry_is_cloud(false, path, link_meta)
    }
}

/// Whether the folder `real` (links resolved) is on a network drive.
fn on_network(real: &Path) -> bool {
    #[cfg(target_os = "linux")]
    {
        network_place(&mounts().all, real)
    }
    #[cfg(windows)]
    {
        win::on_network(real)
    }
    #[cfg(not(any(target_os = "linux", windows)))]
    {
        let _ = real;
        false
    }
}

#[cfg(windows)]
mod win {
    use std::os::windows::ffi::OsStrExt;
    use std::path::Path;

    use windows::core::PCWSTR;
    use windows::Win32::Storage::FileSystem::{GetDriveTypeW, GetVolumePathNameW};

    /// GetDriveTypeW's answer for a network drive (WinBase.h).
    const DRIVE_REMOTE: u32 = 4;

    /// A UNC path (`\\server\share`, `\\?\UNC\server\share`), or a volume
    /// Windows calls remote (a mapped drive).
    pub(super) fn on_network(real: &Path) -> bool {
        let s = real.as_os_str().to_string_lossy();
        if s.starts_with(r"\\?\UNC\") || (s.starts_with(r"\\") && !s.starts_with(r"\\?\") && !s.starts_with(r"\\.\")) {
            return true;
        }
        let wide: Vec<u16> = real.as_os_str().encode_wide().chain(Some(0)).collect();
        let mut root = vec![0u16; 1024];
        // SAFETY: `wide` is NUL-terminated and `root` is a writable buffer
        // whose length the call is given.
        if unsafe { GetVolumePathNameW(PCWSTR(wide.as_ptr()), &mut root) }.is_err() {
            return false;
        }
        // SAFETY: `root` holds the NUL-terminated volume path just written.
        unsafe { GetDriveTypeW(PCWSTR(root.as_ptr())) == DRIVE_REMOTE }
    }
}

// ---------- the request ----------

/// Where the bytes come from.
#[derive(Debug, Clone)]
enum Source {
    /// A file, by the path to open (a link's target).
    File(PathBuf),
    /// An entry inside a zip, by the path through it.
    Entry(PathBuf),
}

impl Source {
    fn read(&self, cap: u64) -> std::io::Result<Vec<u8>> {
        match self {
            Source::File(p) => {
                let f = open_regular(p)?;
                let mut bytes = Vec::new();
                f.take(cap + 1).read_to_end(&mut bytes)?;
                if bytes.len() as u64 > cap {
                    return Err(std::io::Error::new(std::io::ErrorKind::InvalidData, "over the cap"));
                }
                Ok(bytes)
            }
            Source::Entry(p) => super::archive_view::entry_bytes(p, cap),
        }
    }
}

/// A decode to do.
#[derive(Debug, Clone)]
pub(crate) struct Work {
    key: String,
    source: Source,
    save: bool,
}

/// What the cheap part found.
#[derive(Debug)]
pub(crate) enum Step {
    Done(Option<String>),
    Decode(Work),
}

/// The cheap part of a request: the checks, and the cache. `any_drive`
/// allows a network drive; `save` false (a private tab) writes nothing.
pub(crate) fn prepare(path: &str, any_drive: bool, save: bool, root: Option<&Path>) -> Step {
    let none = Step::Done(None);
    let p = Path::new(path);
    let Some(kind) = kind_of(p) else { return none };
    if !p.is_absolute() {
        return none;
    }
    let (source, size, stamp) = if let Some(entry) = super::archive_view::thumb_entry(p) {
        if entry.cloud {
            return none;
        }
        let archive_folder = super::archive_view::locate(p).and_then(|at| at.archive.parent().map(Path::to_path_buf));
        if !any_drive && archive_folder.is_some_and(|f| on_network(&super::listing::canonicalize_soft(&f))) {
            return none;
        }
        (Source::Entry(p.to_path_buf()), entry.size, entry.stamp)
    } else {
        let Ok(link_meta) = std::fs::symlink_metadata(p) else { return none };
        let Some(folder) = p.parent() else { return none };
        let Ok(real_folder) = std::fs::canonicalize(folder) else { return none };
        let target = if link_meta.file_type().is_symlink() {
            // Followed only to a file in the same folder tree.
            match std::fs::canonicalize(p) {
                Ok(t) if t.starts_with(&real_folder) => t,
                _ => return none,
            }
        } else {
            p.to_path_buf()
        };
        let Ok(meta) = std::fs::metadata(&target) else { return none };
        if !meta.is_file() || is_cloud(p, &real_folder, &link_meta) {
            return none;
        }
        if !any_drive && on_network(&real_folder) {
            return none;
        }
        (Source::File(target), meta.len(), time_stamp(&meta))
    };
    match kind {
        Kind::Svg => {
            if size > SVG_CAP {
                return none;
            }
            // Not cached: the source is the picture, and the page draws it.
            Step::Done(source.read(SVG_CAP).ok().map(|b| format!("data:image/svg+xml;base64,{}", STANDARD.encode(b))))
        }
        Kind::Raster => {
            if size == 0 || size > SOURCE_CAP {
                return none;
            }
            let key = key_of(path, size, &stamp);
            if let Some(root) = root {
                let slot = slot(root, &key);
                match read_cached(&slot) {
                    Cached::Picture(url) => return Step::Done(Some(url)),
                    Cached::NoPicture => return none,
                    Cached::Unknown => {}
                }
                if settle_marker(root, &slot, save) {
                    return none;
                }
            }
            Step::Decode(Work { key, source, save })
        }
    }
}

/// Decode `work`, and keep the result in the cache when it may be saved.
pub(crate) fn decode(work: &Work, root: Option<&Path>) -> Option<String> {
    // A file that can't be read now may be readable later: nothing cached.
    let bytes = work.source.read(SOURCE_CAP).ok()?;
    let slot = root.map(|r| (r, slot(r, &work.key)));
    let saving = slot.as_ref().filter(|_| work.save);
    if let Some((root, s)) = saving {
        if make_root(root).and_then(|()| std::fs::create_dir_all(&s.dir)).is_ok() {
            let _ = std::fs::write(&s.marker, std::process::id().to_string());
        }
    }
    // Release builds abort on a panic, which the marker is for; elsewhere a
    // decoder's panic is caught here and counts as "no thumbnail".
    let made = std::panic::catch_unwind(|| render(&bytes)).unwrap_or(None);
    if let Some((root, s)) = saving {
        let _ = write_slot(root, s, made.as_deref().unwrap_or_default());
        let _ = std::fs::remove_file(&s.marker);
    }
    made.and_then(|b| data_url(&b))
}

/// The thumbnail of the picture in `bytes`, encoded: JPEG, or PNG where
/// it has see-through pixels. `None` for anything that isn't a picture of
/// a supported format within the caps.
pub(crate) fn render(bytes: &[u8]) -> Option<Vec<u8>> {
    let reader = ImageReader::new(Cursor::new(bytes)).with_guessed_format().ok()?;
    if !matches!(
        reader.format(),
        Some(ImageFormat::Png | ImageFormat::Jpeg | ImageFormat::Gif | ImageFormat::WebP | ImageFormat::Bmp | ImageFormat::Ico)
    ) {
        return None;
    }
    let mut reader = reader;
    let mut limits = Limits::default();
    limits.max_image_width = Some(MAX_SIDE);
    limits.max_image_height = Some(MAX_SIDE);
    limits.max_alloc = Some(MAX_ALLOC);
    reader.limits(limits);
    let mut decoder = reader.into_decoder().ok()?;
    let (w, h) = decoder.dimensions();
    if w == 0 || h == 0 || w > MAX_SIDE || h > MAX_SIDE || u64::from(w) * u64::from(h) > MAX_PIXELS {
        return None;
    }
    let orientation = decoder.orientation().unwrap_or(image::metadata::Orientation::NoTransforms);
    let full = DynamicImage::from_decoder(decoder).ok()?;
    let mut small = if w > SIDE || h > SIDE { full.thumbnail(SIDE, SIDE) } else { full };
    small.apply_orientation(orientation);
    encode(&small)
}

fn encode(img: &DynamicImage) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    let see_through = img.color().has_alpha() && img.to_rgba8().pixels().any(|p| p.0[3] != 255);
    if see_through {
        let rgba = img.to_rgba8();
        image::codecs::png::PngEncoder::new(&mut out)
            .write_image(&rgba, rgba.width(), rgba.height(), image::ExtendedColorType::Rgba8)
            .ok()?;
    } else {
        let rgb = img.to_rgb8();
        image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, JPEG_QUALITY).encode_image(&rgb).ok()?;
    }
    Some(out)
}

/// A `data:` URL for a thumbnail we wrote, by its first bytes.
fn data_url(b: &[u8]) -> Option<String> {
    let mime = if b.starts_with(b"\xFF\xD8\xFF") {
        "image/jpeg"
    } else if b.starts_with(b"\x89PNG\r\n\x1a\n") {
        "image/png"
    } else {
        return None;
    };
    Some(format!("data:{mime};base64,{}", STANDARD.encode(b)))
}

// ---------- the queue ----------

type Reply = tauri::async_runtime::Sender<Option<String>>;

struct Job {
    work: Work,
    /// Who waits for it, by ticket.
    waiters: Vec<(String, Reply)>,
    running: bool,
}

#[derive(Default)]
struct Queue {
    /// Keys waiting for a worker, the newest last.
    order: Vec<String>,
    jobs: HashMap<String, Job>,
    /// Which job each ticket waits on.
    tickets: HashMap<String, String>,
    workers: usize,
}

struct Pool {
    queue: Mutex<Queue>,
    wake: Condvar,
    root: Option<PathBuf>,
}

impl Pool {
    fn new(root: Option<PathBuf>) -> Self {
        Pool { queue: Mutex::new(Queue::default()), wake: Condvar::new(), root }
    }

    /// Queue `work` for `ticket`; the answer goes to `reply`.
    fn submit(self: &Arc<Self>, ticket: String, work: Work, reply: Reply) {
        let mut q = lock(&self.queue);
        // One decode per file and kind of request (a private tab's and
        // another's write differently).
        let job_key = format!("{}:{}", work.key, work.save);
        q.tickets.insert(ticket.clone(), job_key.clone());
        if let Some(job) = q.jobs.get_mut(&job_key) {
            job.waiters.push((ticket, reply));
            let running = job.running;
            if !running {
                // Asked again: it's in view again, so it goes first.
                q.order.retain(|k| k != &job_key);
                q.order.push(job_key);
            }
            return;
        }
        q.jobs.insert(job_key.clone(), Job { work, waiters: vec![(ticket, reply)], running: false });
        q.order.push(job_key);
        if q.workers < WORKERS {
            q.workers += 1;
            let pool = Arc::clone(self);
            let started = std::thread::Builder::new().name("thumbnails".into()).spawn(move || pool.serve());
            if started.is_err() {
                q.workers -= 1;
            }
        }
        drop(q);
        self.wake.notify_one();
    }

    /// Take back `tickets`: each gets `None` now, and a queued decode no
    /// one waits for anymore is dropped. A running one finishes (it's
    /// bounded) and is cached for next time.
    fn cancel(&self, tickets: &[String]) {
        let mut q = lock(&self.queue);
        for t in tickets {
            let Some(job_key) = q.tickets.remove(t) else { continue };
            let Some(job) = q.jobs.get_mut(&job_key) else { continue };
            if let Some(i) = job.waiters.iter().position(|(w, _)| w == t) {
                let (_, reply) = job.waiters.swap_remove(i);
                let _ = reply.try_send(None);
            }
            if job.waiters.is_empty() && !job.running {
                q.jobs.remove(&job_key);
                q.order.retain(|k| k != &job_key);
            }
        }
    }

    fn serve(self: Arc<Self>) {
        loop {
            let (job_key, work) = {
                let mut q = lock(&self.queue);
                loop {
                    if let Some(k) = q.order.pop() {
                        if let Some(job) = q.jobs.get_mut(&k) {
                            job.running = true;
                            let work = job.work.clone();
                            break (k, work);
                        }
                        continue;
                    }
                    q = self.wake.wait(q).unwrap_or_else(std::sync::PoisonError::into_inner);
                }
            };
            let made = decode(&work, self.root.as_deref());
            let mut q = lock(&self.queue);
            if let Some(job) = q.jobs.remove(&job_key) {
                for (t, reply) in job.waiters {
                    q.tickets.remove(&t);
                    let _ = reply.try_send(made.clone());
                }
            }
        }
    }

    #[cfg(test)]
    fn queued(&self) -> usize {
        lock(&self.queue).order.len()
    }
}

/// The thumbnail queue, one per process.
pub struct Thumbs {
    pool: Arc<Pool>,
}

impl Default for Thumbs {
    fn default() -> Self {
        Thumbs { pool: Arc::new(Pool::new(cache_root())) }
    }
}

/// A thumbnail of the image at `path`, as a `data:` URL, or `None` for
/// "show the icon". `ticket` names the request for `thumbnail_cancel`.
/// `any_drive` allows files on a network drive; `save` false (a private
/// tab) writes nothing to the cache.
#[tauri::command]
pub async fn thumbnail(
    thumbs: State<'_, Thumbs>,
    path: String,
    ticket: String,
    any_drive: bool,
    save: bool,
) -> Result<Option<String>, String> {
    let pool = Arc::clone(&thumbs.pool);
    let root = pool.root.clone();
    let step = tauri::async_runtime::spawn_blocking(move || prepare(&path, any_drive, save, root.as_deref()))
        .await
        .unwrap_or(Step::Done(None));
    match step {
        Step::Done(url) => Ok(url),
        Step::Decode(work) => {
            let (tx, mut rx) = tauri::async_runtime::channel(1);
            pool.submit(ticket, work, tx);
            Ok(rx.recv().await.flatten())
        }
    }
}

/// Take back requests whose cards left the screen.
#[tauri::command]
pub fn thumbnail_cancel(thumbs: State<'_, Thumbs>, tickets: Vec<String>) {
    thumbs.pool.cancel(&tickets);
}

/// The cache's folder and size, for Preferences.
#[tauri::command(async)]
pub fn thumbnail_cache_info() -> Option<CacheInfo> {
    cache_root().map(|r| info_of(&r))
}

/// Preferences → files → clear thumbnail cache.
#[tauri::command(async)]
pub fn thumbnail_cache_clear() -> Option<CacheInfo> {
    let root = cache_root()?;
    clear(&root);
    Some(info_of(&root))
}

/// At start, off the main thread: what a crashed decode left, and the trim.
pub fn sweep_cache() {
    if let Some(root) = cache_root() {
        sweep(&root, CACHE_CAP);
    }
}

#[cfg(test)]
#[path = "thumbnail_tests.rs"]
mod tests;
