//! An archive as a place: a `.zip` opens inside glasshouse as a read-only
//! folder. See `docs/decisions/2026-12-04-archive-open-*.md`.
//!
//! **The path.** A path inside an archive is the archive file's own path
//! with the entry's path joined on (`/home/u/photos.zip/2026-08/a.jpg`).
//! It's told from a real folder by the file system, not by its text: a
//! regular file has no children, so `locate` stats each prefix whose name
//! ends in `.zip` and takes the first that is a regular file. Nothing can
//! be written through such a path, because the OS refuses every one;
//! `AppError::io` says so in words (`read_only_reason`).
//!
//! **The index.** The zip's central directory is read once, in this
//! process, into a tree (`Index`), kept for the last few archives and
//! reused while the file's size and time are the same. Going from folder to
//! folder is a lookup. Entry names that could lead out of a folder are
//! never in it.
//!
//! **Getting files out.** `copy_path` (fs_ops.rs) calls `extract_path` for
//! a source inside an archive, so a copy, a paste and a drop from one are
//! the copy every other source gets: `Items::decide` asks about a name or a
//! link the destination can't hold, the tray shows it, Cancel removes what
//! was made. One entry for a preview or an open goes to the cache
//! (`read_entry`), within `READ_CAP`.

use std::collections::HashMap;
use std::io::{BufReader, Read, Seek, SeekFrom, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::SystemTime;

use serde::Serialize;
use tauri::State;

use super::archive::{link_stays_inside, outside_reason};
use super::copy_items::{stops_the_copy, Items, Kind as ItemKind, Policy, Report};
use super::fs_ops::{copying, open_regular, remove_created_tree, settle, transfer_err, Made};
use super::listing::{canonicalize_soft, kind_from_ext, FileEntry};
use crate::error::{Action, AppError, Kind};
use crate::lock;
use crate::ops::{Op, OpRegistry};

/// The most one entry (or one dragged selection) may hold to be copied into
/// the cache for a preview, an open or a drag out. Counted in bytes really
/// written, not the size the archive states.
pub const READ_CAP: u64 = 256 * 1024 * 1024;

/// The most reading an archive's central directory may take, and the most
/// entries it may list. A crafted zip can state millions of entries in a
/// few megabytes of file; above either limit it isn't listed.
const INDEX_READ_CAP: u64 = 64 * 1024 * 1024;
const MAX_ENTRIES: usize = 500_000;

/// How many archives' indexes are kept. Tests share the one cache and run
/// side by side, so there it holds enough that none pushes out another's.
const KEPT: usize = if cfg!(test) { 256 } else { 4 };

/// The most bytes of a link entry's target that are read.
const LINK_TARGET_MAX: u64 = 4096;

/// Whether a file of this name opens as a place. Only `.zip`: a `.docx`,
/// `.jar` or `.epub` is a zip inside, but belongs to its own app.
pub fn is_zip_name(name: &str) -> bool {
    name.len() > 4 && name.is_char_boundary(name.len() - 4) && name[name.len() - 4..].eq_ignore_ascii_case(".zip")
}

/// Where a path through an archive leads.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Located {
    /// The archive file.
    pub archive: PathBuf,
    /// The names from the archive's root to the entry; empty for the root.
    pub inner: Vec<String>,
}

impl Located {
    fn key(&self) -> String {
        self.inner.join("/")
    }
}

/// The archive `path` goes through, if any: the first prefix named `*.zip`
/// that is a regular file (links followed), and what comes after it. A
/// folder named like an archive is a folder. Costs nothing for a path with
/// no such name in it.
pub fn locate(path: &Path) -> Option<Located> {
    let mut prefix = PathBuf::new();
    let mut comps = path.components();
    while let Some(c) = comps.next() {
        prefix.push(c);
        let Component::Normal(name) = c else { continue };
        if !name.to_str().is_some_and(is_zip_name) {
            continue;
        }
        match std::fs::metadata(&prefix) {
            Ok(m) if m.is_file() => {
                let mut inner = Vec::new();
                for c in comps {
                    match c {
                        Component::Normal(n) => inner.push(n.to_string_lossy().into_owned()),
                        Component::CurDir => {}
                        // Climbing above the archive's root isn't inside it.
                        Component::ParentDir => {
                            inner.pop()?;
                        }
                        _ => return None,
                    }
                }
                return Some(Located { archive: prefix, inner });
            }
            Ok(_) => {}
            // Nothing is there, so nothing is below it either.
            Err(_) => return None,
        }
    }
    None
}

/// `locate`, for a path that is below an archive's root.
pub fn locate_inside(path: &Path) -> Option<Located> {
    locate(path).filter(|l| !l.inner.is_empty())
}

/// For `AppError::io`: `path` can't be written because it's inside an
/// archive. The words that finish "Couldn't … because ".
pub fn read_only_reason(path: &Path) -> Option<String> {
    let at = locate_inside(path)?;
    let name = at.archive.file_name().unwrap_or(at.archive.as_os_str()).to_string_lossy();
    Some(format!("it's inside the archive “{name}”, and archives are read-only"))
}

/// Refuse to do `action` to `path` when it's inside an archive, with the
/// read-only sentence: for a command whose own error would be about
/// another path (a copy's is about its source).
pub fn refuse_write(action: Action, path: &Path) -> Result<(), AppError> {
    match locate_inside(path) {
        Some(_) => Err(AppError::io(action, path, &std::io::ErrorKind::NotADirectory.into())),
        None => Ok(()),
    }
}

// ---------- the index ----------

/// An entry of an archive, or a folder that exists only as the start of
/// other entries' names.
#[derive(Debug, Clone)]
pub struct Node {
    pub name: String,
    pub dir: bool,
    pub link: bool,
    pub encrypted: bool,
    /// The size the archive states.
    pub size: u64,
    pub modified_ms: i64,
    pub mode: Option<u32>,
    /// Its place in the zip; `None` for a folder no entry names.
    pub index: Option<usize>,
    pub children: Vec<u32>,
}

type Stamp = (u64, Option<SystemTime>);

fn stamp_of(meta: &std::fs::Metadata) -> Stamp {
    (meta.len(), meta.modified().ok())
}

/// An archive's entries as a tree. `nodes[0]` is the root.
pub struct Index {
    pub nodes: Vec<Node>,
    by_path: HashMap<String, u32>,
    /// Entries left out because their name is absolute, has a drive, climbs
    /// with `..` or holds a NUL.
    pub left_out: u32,
    /// Some name is used by more than one entry; one of each is listed.
    pub duplicates: bool,
    pub encrypted: u32,
    pub files: u64,
    pub folders: u64,
    /// The total size the entries state.
    pub size: u64,
    meta: Arc<zip::read::ZipArchiveMetadata>,
    stamp: Stamp,
}

/// An entry's name as text: UTF-8 when the bytes are, else code page 437,
/// which is what the format says an unmarked name is. Every byte sequence
/// gives one name, the same on every run.
fn entry_name(entry: &zip::read::ZipFileEntry<'_>) -> String {
    match entry.name() {
        Ok(name) => name.into_owned(),
        Err(_) => String::from_utf8_lossy(entry.name_raw()).into_owned(),
    }
}

/// The folder and file names of an entry's path, or `None` for one that
/// must not be listed: empty, absolute (`/x`, `\x`), with a drive (`C:x`),
/// with a `..`, or holding a NUL. `\` separates names on Windows only;
/// elsewhere it's a character of the name.
pub fn safe_parts(name: &str, backslash_separates: bool) -> Option<Vec<String>> {
    let b = name.as_bytes();
    if name.contains('\0')
        || matches!(b, [b'/' | b'\\', ..])
        || matches!(b, [d, b':', ..] if d.is_ascii_alphabetic())
    {
        return None;
    }
    let mut parts = Vec::new();
    for part in name.split(|c| c == '/' || (backslash_separates && c == '\\')) {
        match part {
            "" | "." => {}
            ".." => return None,
            p => parts.push(p.to_string()),
        }
    }
    (!parts.is_empty()).then_some(parts)
}

/// A zip's MS-DOS time is local time with no zone: read it in this
/// machine's.
fn dos_local_ms(t: zip::DateTime) -> Option<i64> {
    use chrono::TimeZone;
    let day = chrono::NaiveDate::from_ymd_opt(i32::from(t.year()), u32::from(t.month()), u32::from(t.day()))?;
    let at = day.and_hms_opt(u32::from(t.hour()), u32::from(t.minute()), u32::from(t.second()))?;
    chrono::Local.from_local_datetime(&at).earliest().map(|d| d.timestamp_millis())
}

impl Index {
    fn build(meta: Arc<zip::read::ZipArchiveMetadata>, stamp: Stamp) -> Index {
        let root = Node { name: String::new(), dir: true, link: false, encrypted: false, size: 0, modified_ms: 0, mode: None, index: None, children: Vec::new() };
        let mut ix = Index {
            nodes: vec![root],
            by_path: HashMap::from([(String::new(), 0)]),
            left_out: 0,
            duplicates: meta.has_duplicate_names(),
            encrypted: 0,
            files: 0,
            folders: 0,
            size: 0,
            meta: Arc::clone(&meta),
            stamp,
        };
        for i in 0..meta.len() {
            let Ok(entry) = meta.entry(i) else { continue };
            let Some(parts) = safe_parts(&entry_name(&entry), cfg!(windows)) else {
                ix.left_out += 1;
                continue;
            };
            let is_dir = entry.is_dir();
            let made = Node {
                name: String::new(),
                dir: is_dir,
                link: !is_dir && entry.is_symlink(),
                encrypted: !is_dir && entry.encrypted(),
                size: if is_dir { 0 } else { entry.size() },
                modified_ms: entry.last_modified().and_then(dos_local_ms).unwrap_or(0),
                mode: entry.unix_mode(),
                index: Some(i),
                children: Vec::new(),
            };
            ix.add(&parts, made);
        }
        for node in &ix.nodes[1..] {
            if node.dir {
                ix.folders += 1;
            } else {
                ix.files += 1;
                ix.size = ix.size.saturating_add(node.size);
                ix.encrypted += u32::from(node.encrypted);
            }
        }
        ix
    }

    /// Put `entry` at `parts`, making the folders above it. A name that's
    /// taken keeps one entry: the later of two files, the folder of a file
    /// and a folder. An entry under a file's name is left out.
    fn add(&mut self, parts: &[String], entry: Node) {
        let mut at = 0u32;
        let mut path = String::new();
        for (k, part) in parts.iter().enumerate() {
            if !path.is_empty() {
                path.push('/');
            }
            path.push_str(part);
            let leaf = k + 1 == parts.len();
            match self.by_path.get(&path).copied() {
                Some(id) if !leaf => {
                    if !self.nodes[id as usize].dir {
                        self.duplicates = true;
                        return;
                    }
                    at = id;
                }
                Some(id) => {
                    let had = &mut self.nodes[id as usize];
                    match (had.dir, entry.dir) {
                        // A folder met first as part of a name gets its own entry's details.
                        (true, true) if had.index.is_none() => {
                            had.index = entry.index;
                            had.modified_ms = entry.modified_ms;
                            had.mode = entry.mode;
                        }
                        (false, false) => {
                            let name = std::mem::take(&mut had.name);
                            *had = Node { name, ..entry };
                            self.duplicates = true;
                        }
                        _ => self.duplicates = true,
                    }
                    return;
                }
                None => {
                    let node = if leaf {
                        Node { name: part.clone(), ..entry.clone() }
                    } else {
                        Node { name: part.clone(), dir: true, link: false, encrypted: false, size: 0, modified_ms: 0, mode: None, index: None, children: Vec::new() }
                    };
                    let id = self.nodes.len() as u32;
                    self.nodes.push(node);
                    self.nodes[at as usize].children.push(id);
                    self.by_path.insert(path.clone(), id);
                    at = id;
                }
            }
        }
    }

    pub fn find(&self, inner: &[String]) -> Option<u32> {
        self.by_path.get(&inner.join("/")).copied()
    }

    pub fn node(&self, id: u32) -> &Node {
        &self.nodes[id as usize]
    }

    /// The files, folders and stated bytes at and under `id`.
    pub fn measure(&self, id: u32) -> Measure {
        let mut m = Measure::default();
        let mut todo = vec![id];
        while let Some(id) = todo.pop() {
            let node = self.node(id);
            if node.dir {
                m.folders += 1;
                todo.extend(&node.children);
            } else {
                m.files += 1;
                m.bytes = m.bytes.saturating_add(node.size);
            }
        }
        m
    }

    /// The archive, opened for reading entries. Fails if the file isn't
    /// the one this index was read from anymore.
    fn open(&self, archive: &Path) -> std::io::Result<zip::ZipArchive<BufReader<std::fs::File>>> {
        let file = open_regular(archive)?;
        if stamp_of(&file.metadata()?) != self.stamp {
            return Err(std::io::Error::other("the archive changed while it was being read"));
        }
        // SAFETY: not a memory-safety contract. The metadata must describe
        // the reader's file, which the size and time just checked say it
        // does; if the file changes after this, reads fail or a checksum
        // doesn't match, which is an error like any other.
        Ok(unsafe { zip::ZipArchive::unsafe_new_with_metadata(BufReader::new(file), Arc::clone(&self.meta)) })
    }
}

/// Counts for a part of an archive.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Measure {
    pub files: u64,
    pub folders: u64,
    pub bytes: u64,
}

/// The file being read for its central directory: stops when the op is
/// cancelled, and when the reading passes `INDEX_READ_CAP`.
struct Guarded<'a> {
    file: std::fs::File,
    op: &'a Op,
    read: u64,
    cap: u64,
    over: &'a AtomicBool,
}

impl Read for Guarded<'_> {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        self.op.check_io()?;
        if self.read > self.cap {
            self.over.store(true, Ordering::Relaxed);
            return Err(std::io::Error::other("the archive's index is too large"));
        }
        let n = self.file.read(buf)?;
        self.read += n as u64;
        Ok(n)
    }
}

impl Seek for Guarded<'_> {
    fn seek(&mut self, pos: SeekFrom) -> std::io::Result<u64> {
        self.file.seek(pos)
    }
}

static CACHE: Mutex<Vec<(PathBuf, Arc<Index>)>> = Mutex::new(Vec::new());

fn too_many(archive: &Path, detail: String) -> AppError {
    let name = archive.file_name().unwrap_or(archive.as_os_str()).to_string_lossy();
    AppError::new(
        Kind::TooLarge,
        Some(archive),
        format!("“{name}” has too many entries to list here. Extract it, or open it with another app."),
        detail,
    )
}

/// The index of the zip at `archive`: the kept one while the file's size
/// and time are the same, else read now (`op` can cancel that).
pub fn index_of(archive: &Path, op: &Op) -> Result<Arc<Index>, AppError> {
    index_with(archive, op, MAX_ENTRIES, INDEX_READ_CAP)
}

/// `index_of` with the limits given, for tests.
fn index_with(archive: &Path, op: &Op, max_entries: usize, read_cap: u64) -> Result<Arc<Index>, AppError> {
    let fail = |e: &std::io::Error| AppError::io(Action::Open, archive, e);
    let file = open_regular(archive).map_err(|e| fail(&e))?;
    let stamp = stamp_of(&file.metadata().map_err(|e| fail(&e))?);
    {
        let mut kept = lock(&CACHE);
        if let Some(i) = kept.iter().position(|(p, ix)| p == archive && ix.stamp == stamp) {
            let hit = kept.remove(i);
            let ix = Arc::clone(&hit.1);
            kept.push(hit);
            return Ok(ix);
        }
    }
    let over = AtomicBool::new(false);
    let reader = BufReader::new(Guarded { file, op, read: 0, cap: read_cap, over: &over });
    let zip = match zip::ZipArchive::new(reader) {
        Ok(zip) => zip,
        Err(_) if op.cancelled() => return Err(AppError::cancelled()),
        Err(e) if over.load(Ordering::Relaxed) => return Err(too_many(archive, format!("{}: {e} (over {read_cap} bytes of index)", archive.display()))),
        Err(zip::result::ZipError::Io(e)) => return Err(fail(&e)),
        Err(e) => return Err(AppError { detail: format!("{}: {e}", archive.display()), ..AppError::other(Action::Open, archive, "it isn't a zip archive that can be read here") }),
    };
    let meta = zip.metadata();
    if meta.len() > max_entries {
        return Err(too_many(archive, format!("{}: {} entries (the limit is {max_entries})", archive.display(), meta.len())));
    }
    let ix = Arc::new(Index::build(meta, stamp));
    let mut kept = lock(&CACHE);
    kept.retain(|(p, _)| p != archive);
    kept.push((archive.to_path_buf(), Arc::clone(&ix)));
    if kept.len() > KEPT {
        kept.remove(0);
    }
    Ok(ix)
}

// ---------- listing ----------

/// What a listing says about the archive it's in.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArchiveInfo {
    /// The archive file.
    pub file: String,
    /// The folder inside it that was listed, with `/` between names.
    pub inner: String,
    pub left_out: u32,
    pub duplicates: bool,
    pub encrypted: u32,
}

/// `archive_list`'s answer. `archive` is `None` when the path was a real
/// folder, listed as `list_dir` lists it.
#[derive(Debug, Serialize)]
pub struct Listing {
    pub archive: Option<ArchiveInfo>,
    pub entries: Vec<FileEntry>,
}

#[cfg(windows)]
fn hidden_name(_name: &str) -> bool {
    false
}

#[cfg(not(windows))]
fn hidden_name(name: &str) -> bool {
    name.starts_with('.')
}

fn row(folder: &Path, node: &Node) -> FileEntry {
    let ext = if node.dir { String::new() } else { Path::new(&node.name).extension().map(|e| e.to_string_lossy().into_owned()).unwrap_or_default() };
    FileEntry {
        name: node.name.clone(),
        path: folder.join(&node.name).to_string_lossy().into_owned(),
        kind: kind_from_ext(&ext, node.dir).to_string(),
        size: node.size,
        modified_ms: node.modified_ms,
        hidden: hidden_name(&node.name),
        ext,
        is_symlink: node.link,
        lossy: false,
        git: None,
        cloud: false,
    }
}

fn not_there(path: &Path) -> AppError {
    AppError::io(Action::Open, path, &std::io::ErrorKind::NotFound.into())
}

/// The folder `path` names inside its archive, and that archive's index.
fn folder_in(path: &Path, at: &Located, op: &Op) -> Result<(Arc<Index>, u32), AppError> {
    let ix = index_of(&at.archive, op)?;
    let id = ix.find(&at.inner).ok_or_else(|| not_there(path))?;
    if !ix.node(id).dir {
        return Err(AppError::io(Action::Open, path, &std::io::ErrorKind::NotADirectory.into()));
    }
    Ok((ix, id))
}

pub fn list_place(path: &str, show_hidden: bool, op: &Op) -> Result<Listing, AppError> {
    let p = Path::new(path);
    let Some(at) = locate(p) else {
        return super::listing::list_dir(path.to_string(), show_hidden).map(|entries| Listing { archive: None, entries });
    };
    let (ix, id) = folder_in(p, &at, op)?;
    let entries = ix
        .node(id)
        .children
        .iter()
        .map(|c| ix.node(*c))
        .filter(|n| show_hidden || !hidden_name(&n.name))
        .map(|n| row(p, n))
        .collect();
    let info = ArchiveInfo {
        file: at.archive.to_string_lossy().into_owned(),
        inner: at.key(),
        left_out: ix.left_out,
        duplicates: ix.duplicates,
        encrypted: ix.encrypted,
    };
    Ok(Listing { archive: Some(info), entries })
}

/// List `path`: a folder inside a zip, a zip's root, or (the page asks this
/// for any path with a `.zip` name in it) a real folder. Off the main
/// thread; a cancel of `op_id` stops the reading of a large archive.
#[tauri::command(async)]
pub fn archive_list(
    window: tauri::WebviewWindow,
    ops: State<'_, OpRegistry>,
    path: String,
    show_hidden: bool,
    op_id: Option<String>,
) -> Result<Listing, AppError> {
    list_place(&path, show_hidden, &ops.start(op_id, &window))
}

/// Whether reading `file` may fetch it from somewhere else (cloud.rs).
/// Stats only.
fn file_is_cloud(file: &Path) -> bool {
    let Ok(meta) = std::fs::symlink_metadata(file) else { return false };
    let mounts = crate::cloud::CloudMounts::current();
    let folder = file.parent().is_some_and(|d| mounts.holds(&canonicalize_soft(d)));
    mounts.entry_is_cloud(folder, file, &meta)
}

/// `archive_locate`'s answer.
#[derive(Debug, Serialize)]
pub struct Place {
    pub file: String,
    pub inner: String,
    /// The archive file is a cloud file: nothing reads it unasked.
    pub cloud: bool,
}

/// The archive `path` is, or goes through, if any. Stats only: the archive
/// isn't opened.
#[tauri::command(async)]
pub fn archive_locate(path: String) -> Option<Place> {
    let at = locate(Path::new(&path))?;
    Some(Place { cloud: file_is_cloud(&at.archive), file: at.archive.to_string_lossy().into_owned(), inner: at.key() })
}

/// `path_kind` for the main window, where a zip is a place: "folder" for a
/// zip and for a folder inside one, "file" for a file inside one. A cloud
/// archive is read only when `explicit` (the person opened it): otherwise
/// it's a "file", and nothing inside it is known.
#[tauri::command(async)]
pub fn place_kind(path: String, explicit: bool) -> Option<&'static str> {
    let p = Path::new(&path);
    let Some(at) = locate(p) else { return super::listing::path_kind(path) };
    if !explicit && file_is_cloud(&at.archive) {
        return at.inner.is_empty().then_some("file");
    }
    if at.inner.is_empty() {
        return Some("folder");
    }
    let ix = index_of(&at.archive, &Op::untracked()).ok()?;
    ix.find(&at.inner).map(|id| if ix.node(id).dir { "folder" } else { "file" })
}

/// Whether the entry `path` names inside an archive is a folder; `None`
/// when `path` isn't inside one, or names nothing there. For the
/// clipboard, whose files are checked to be there.
pub fn entry_is_dir(path: &Path) -> Option<bool> {
    let at = locate_inside(path)?;
    let ix = index_of(&at.archive, &Op::untracked()).ok()?;
    ix.find(&at.inner).map(|id| ix.node(id).dir)
}

/// How many files and folders, and how many bytes, extracting `paths`
/// would write: for the question before a very large extraction. Paths
/// that aren't in an archive count as nothing.
#[tauri::command(async)]
pub fn archive_measure(paths: Vec<String>) -> Result<Measure, AppError> {
    let mut total = Measure::default();
    for path in &paths {
        let Some(at) = locate(Path::new(path)) else { continue };
        let ix = index_of(&at.archive, &Op::untracked())?;
        let Some(id) = ix.find(&at.inner) else { continue };
        let m = ix.measure(id);
        total.files += m.files;
        // The root isn't a folder that gets made.
        total.folders += m.folders - u64::from(at.inner.is_empty());
        total.bytes = total.bytes.saturating_add(m.bytes);
    }
    Ok(total)
}

/// Names under the folder `root` (inside an archive) that contain
/// `pattern`, as `find_file_by_name` matches. `None` when `root` isn't in
/// an archive.
pub fn search_names(root: &str, pattern: &str, cap: usize, op: &Op) -> Option<Result<Vec<String>, String>> {
    let p = Path::new(root);
    let at = locate(p)?;
    Some((|| -> Result<Vec<String>, String> {
        let (ix, id) = folder_in(p, &at, op).map_err(|e| e.message)?;
        let needle = pattern.to_ascii_lowercase();
        let mut out = Vec::new();
        let mut todo = vec![(id, p.to_path_buf())];
        while let Some((id, folder)) = todo.pop() {
            op.check()?;
            for c in &ix.node(id).children {
                let node = ix.node(*c);
                let path = folder.join(&node.name);
                if node.name.to_ascii_lowercase().contains(&needle) {
                    out.push(path.to_string_lossy().into_owned());
                    if out.len() >= cap {
                        return Ok(out);
                    }
                }
                if node.dir {
                    todo.push((*c, path));
                }
            }
        }
        Ok(out)
    })())
}

// ---------- the Inspector's summary ----------

/// A file's type from its first bytes, for the archive kinds.
pub fn sniff_mime(head: &[u8]) -> Option<&'static str> {
    let at = |off: usize, magic: &[u8]| head.get(off..off + magic.len()) == Some(magic);
    if at(0, b"PK\x03\x04") || at(0, b"PK\x05\x06") || at(0, b"PK\x07\x08") {
        Some("application/zip")
    } else if at(0, b"7z\xBC\xAF\x27\x1C") {
        Some("application/x-7z-compressed")
    } else if at(0, b"\x1F\x8B") {
        Some("application/gzip")
    } else if at(0, b"\x28\xB5\x2F\xFD") {
        Some("application/zstd")
    } else if at(0, b"BZh") {
        Some("application/x-bzip2")
    } else if at(0, b"\xFD7zXZ\x00") {
        Some("application/x-xz")
    } else if at(0, b"Rar!\x1A\x07") {
        Some("application/vnd.rar")
    } else if at(257, b"ustar") {
        Some("application/x-tar")
    } else {
        None
    }
}

/// How many of an archive's top entries the Inspector names.
const SUMMARY_FIRST: usize = 12;

/// What the Inspector shows for a selected archive.
#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    /// From the file's first bytes; `None` when they're no archive's.
    pub mime: Option<&'static str>,
    /// Its entries were read (a zip). The rest is zero otherwise.
    pub listed: bool,
    pub files: u64,
    pub folders: u64,
    pub size: u64,
    /// The first entries at its root; a folder's name ends in `/`.
    pub first: Vec<String>,
    /// How many more are at its root.
    pub more: u64,
    pub encrypted: u32,
    pub left_out: u32,
}

/// What's in the archive file at `path` (not a path inside one). Reads the
/// file, so the page asks only for a file that's here, or once asked.
#[tauri::command(async)]
pub fn archive_summary(path: String) -> Result<Summary, AppError> {
    let p = Path::new(&path);
    let mut head = Vec::new();
    open_regular(p)
        .and_then(|f| f.take(512).read_to_end(&mut head))
        .map_err(|e| AppError::io(Action::Open, p, &e))?;
    let mime = sniff_mime(&head);
    if mime != Some("application/zip") {
        return Ok(Summary { mime, ..Summary::default() });
    }
    let ix = index_of(p, &Op::untracked())?;
    let top = &ix.node(0).children;
    let first = top
        .iter()
        .take(SUMMARY_FIRST)
        .map(|c| {
            let n = ix.node(*c);
            if n.dir { format!("{}/", n.name) } else { n.name.clone() }
        })
        .collect();
    Ok(Summary {
        mime,
        listed: true,
        files: ix.files,
        folders: ix.folders,
        size: ix.size,
        first,
        more: top.len().saturating_sub(SUMMARY_FIRST) as u64,
        encrypted: ix.encrypted,
        left_out: ix.left_out,
    })
}

// ---------- reading entries ----------

const ENCRYPTED: &str = "it's protected with a password, which glasshouse can't open";

fn encrypted_err() -> std::io::Error {
    std::io::Error::new(std::io::ErrorKind::Unsupported, ENCRYPTED)
}

fn zip_io(e: zip::result::ZipError) -> std::io::Error {
    match e {
        zip::result::ZipError::Io(e) => e,
        zip::result::ZipError::UnsupportedArchive(why) if why == zip::result::ZipError::PASSWORD_REQUIRED => encrypted_err(),
        other => std::io::Error::new(std::io::ErrorKind::InvalidData, other.to_string()),
    }
}

/// Write the file entry `node` to the new file `dst` (never replacing
/// one), at most `limit` bytes of it: an entry that holds more than it
/// states, or than the cap, is an error and leaves nothing. Keeps the
/// entry's time and, on unix, its permission bits.
fn write_entry(
    zip: &mut zip::ZipArchive<BufReader<std::fs::File>>,
    node: &Node,
    dst: &Path,
    limit: u64,
    op: &Op,
) -> std::io::Result<()> {
    if node.encrypted {
        return Err(encrypted_err());
    }
    let index = node.index.ok_or_else(|| std::io::Error::other("not an entry"))?;
    let mut entry = zip.by_index(index).map_err(zip_io)?;
    let mut file = std::fs::OpenOptions::new().write(true).create_new(true).open(dst)?;
    let copied = (|| {
        let mut buf = vec![0u8; 64 * 1024];
        let mut written = 0u64;
        loop {
            op.check_io()?;
            let n = entry.read(&mut buf)?;
            if n == 0 {
                break;
            }
            written += n as u64;
            if written > limit {
                return Err(std::io::Error::new(
                    std::io::ErrorKind::InvalidData,
                    "it holds more data than the archive says it does",
                ));
            }
            file.write_all(&buf[..n])?;
            op.advance(n as u64);
        }
        file.flush()
    })();
    if let Err(e) = copied {
        drop(file);
        let _ = std::fs::remove_file(dst);
        return Err(e);
    }
    // Best effort, as for a copy: not every file system keeps them.
    if node.modified_ms > 0 {
        let _ = file.set_modified(SystemTime::UNIX_EPOCH + std::time::Duration::from_millis(node.modified_ms as u64));
    }
    #[cfg(unix)]
    if let Some(mode) = node.mode {
        use std::os::unix::fs::PermissionsExt;
        let _ = file.set_permissions(std::fs::Permissions::from_mode(mode & 0o777));
    }
    Ok(())
}

/// A link entry's target, as the archive stores it.
fn link_target(zip: &mut zip::ZipArchive<BufReader<std::fs::File>>, node: &Node) -> std::io::Result<String> {
    let index = node.index.ok_or_else(|| std::io::Error::other("not an entry"))?;
    let entry = zip.by_index(index).map_err(zip_io)?;
    let mut raw = Vec::new();
    entry.take(LINK_TARGET_MAX).read_to_end(&mut raw)?;
    String::from_utf8(raw).map_err(|_| std::io::Error::new(std::io::ErrorKind::InvalidData, "its target isn't valid UTF-8"))
}

// ---------- extraction: a copy whose source is in an archive ----------

/// One extraction's walk. Links wait until everything else of the item is
/// made, so nothing is ever written through one.
struct Extract<'a> {
    ix: &'a Index,
    zip: zip::ZipArchive<BufReader<std::fs::File>>,
    /// Each link entry: its node, its made-up source path, where it goes,
    /// and that place relative to the folder the item is extracted into.
    links: Vec<(u32, PathBuf, PathBuf, PathBuf)>,
}

impl Extract<'_> {
    /// `copy_item` (fs_ops.rs) for an entry: the name first, then by kind.
    /// `rel` is `dst` from the folder the picked item goes into.
    fn item(&mut self, id: u32, src: &Path, dst: &Path, rel: &Path, top: bool, items: &mut Items) -> std::io::Result<Made> {
        use std::io::ErrorKind;
        let ix = self.ix;
        let node = ix.node(id);
        if items.rules.win_names && !dst.file_name().and_then(|n| n.to_str()).is_some_and(crate::winpath::name_ok) {
            let why = std::io::Error::new(ErrorKind::InvalidFilename, "the drive it's going to can't hold this name");
            return settle(items, ItemKind::Name, src, dst, why);
        }
        if node.link {
            self.links.push((id, src.to_path_buf(), dst.to_path_buf(), rel.to_path_buf()));
            return Ok(Made::Yes);
        }
        if node.dir {
            return self.dir(id, src, dst, rel, top, items);
        }
        match write_entry(&mut self.zip, node, dst, node.size, items.op) {
            Ok(()) => Ok(Made::Yes),
            Err(e) if top || items.op.cancelled() || stops_the_copy(&e) => Err(copying(src, e)),
            Err(e) => settle(items, ItemKind::Error, src, dst, e),
        }
    }

    /// `copy_dir`: the folder must be new, and one that stops partway
    /// removes what it made.
    fn dir(&mut self, id: u32, src: &Path, dst: &Path, rel: &Path, top: bool, items: &mut Items) -> std::io::Result<Made> {
        match std::fs::create_dir(dst) {
            Ok(()) => {}
            Err(e) if top || items.op.cancelled() || stops_the_copy(&e) => return Err(copying(src, e)),
            Err(e) => return settle(items, ItemKind::Error, src, dst, e),
        }
        let before = self.links.len();
        let ix = self.ix;
        let filled = ix.node(id).children.iter().try_for_each(|c| {
            items.op.check_io()?;
            let name = &ix.node(*c).name;
            self.item(*c, &src.join(name), &dst.join(name), &rel.join(name), false, items).map(drop)
        });
        if let Err(e) = filled {
            self.links.truncate(before);
            items.cleaned_up(remove_created_tree(dst));
            return Err(e);
        }
        Ok(Made::Yes)
    }

    /// Make the links that waited. One whose target would leave the folder
    /// being extracted into, or that the drive can't hold, is asked about
    /// (skip, skip all, cancel): there's no target to copy in its place.
    /// True when the picked item itself was a link that got made.
    fn make_links(&mut self, items: &mut Items) -> std::io::Result<bool> {
        use std::io::ErrorKind;
        let mut top_made = true;
        for (id, src, dst, rel) in std::mem::take(&mut self.links) {
            items.op.check_io()?;
            let top = rel.components().count() == 1;
            let ix = self.ix;
            let made = link_target(&mut self.zip, ix.node(id)).and_then(|target| {
                #[cfg(windows)]
                let target = target.replace('/', "\\");
                let target = PathBuf::from(target);
                if items.rules.no_links {
                    return Err(std::io::Error::new(ErrorKind::Unsupported, "the drive it's going to can't hold links"));
                }
                if !link_stays_inside(&rel, &target) {
                    return Err(std::io::Error::new(ErrorKind::InvalidInput, outside_reason(&target)));
                }
                make_link(&target, &dst)
            });
            let why = match made {
                Ok(()) => continue,
                Err(e) if items.op.cancelled() || stops_the_copy(&e) => return Err(copying(&src, e)),
                Err(e) if e.kind() == ErrorKind::AlreadyExists && top => return Err(copying(&src, e)),
                Err(e) => e,
            };
            let kind = if why.kind() == ErrorKind::AlreadyExists { ItemKind::Error } else { ItemKind::Link };
            items.decide(kind, &src, &dst, why, None).map_err(|e| copying(&src, e))?;
            if top {
                top_made = false;
            }
        }
        Ok(top_made)
    }
}

fn make_link(target: &Path, at: &Path) -> std::io::Result<()> {
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(target, at)
    }
    #[cfg(windows)]
    {
        let points_at = at.parent().map(|d| d.join(target));
        if points_at.is_some_and(|p| p.is_dir()) {
            std::os::windows::fs::symlink_dir(target, at)
        } else {
            std::os::windows::fs::symlink_file(target, at)
        }
    }
}

/// `copy_path` for a source inside an archive: extract the entry `from`
/// names (a folder with everything in it) to `to`, which must not exist.
/// Asks, reports and cleans up as a copy does (copy_items.rs).
pub fn extract_path(from: &str, at: &Located, to: &str, op: &Op, policy: Policy) -> Result<Report, AppError> {
    let mut items = Items::new(op, Action::Copy, Path::new(to), policy);
    let done = extract_as(from, at, to, &mut items)?;
    Ok(items.report(done))
}

pub(super) fn extract_as(from: &str, at: &Located, to: &str, items: &mut Items) -> Result<bool, AppError> {
    let op = items.op;
    let (src, dst) = (Path::new(from), Path::new(to));
    let ix = index_of(&at.archive, op)?;
    let id = ix.find(&at.inner).ok_or_else(|| AppError::other(Action::Copy, src, "it isn't in the archive anymore"))?;
    let fail = |e: std::io::Error| if op.cancelled() { AppError::cancelled() } else { transfer_err(Action::Copy, from, to, &e) };
    let zip = ix.open(&at.archive).map_err(|e| AppError::io(Action::Open, &at.archive, &e))?;
    op.set_total(ix.measure(id).bytes);
    let mut x = Extract { ix: &ix, zip, links: Vec::new() };
    let rel = PathBuf::from(dst.file_name().unwrap_or(dst.as_os_str()));
    let walked = x.item(id, src, dst, &rel, true, items).and_then(|made| {
        let links = x.make_links(items);
        if links.is_err() && ix.node(id).dir {
            items.cleaned_up(remove_created_tree(dst));
        }
        Ok(made == Made::Yes && links?)
    });
    let done = walked.map_err(|e| {
        let mut err = fail(e);
        if let (Some(re), false) = (items.take_left_behind(), err.kind == Kind::Cancelled) {
            err.message = format!("{} Part of the copy is still at {}.", err.message, to);
            err.detail = format!("{} (the partial copy at {} couldn't be removed: {})", err.detail, to, re);
        }
        err
    })?;
    #[cfg(windows)]
    if done {
        super::archive::mark_extracted(&at.archive, dst);
    }
    Ok(done)
}

// ---------- the cache ----------

/// This process's cache folder, made on first use: private (0700), with a
/// `.lock` file this process keeps locked for as long as it runs, which is
/// how another glasshouse tells the folder is in use (`sweep_cache`).
struct CacheDir {
    path: PathBuf,
    _lock: std::fs::File,
}

static CACHE_DIR: OnceLock<Option<CacheDir>> = OnceLock::new();

/// Where every glasshouse process's cache folder is.
fn cache_root() -> Option<PathBuf> {
    // Tests never touch the real cache folder.
    #[cfg(test)]
    return Some(std::env::temp_dir().join("glasshouse-test-archive-open"));
    #[cfg(not(test))]
    dirs::cache_dir().map(|d| d.join(crate::APP_ID).join("archive-open"))
}

fn make_private_dir(dir: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(dir)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700))?;
    }
    Ok(())
}

fn new_cache_dir(root: &Path) -> std::io::Result<CacheDir> {
    make_private_dir(root)?;
    for n in 0..1000u32 {
        let path = root.join(format!("{}-{n}", std::process::id()));
        match std::fs::create_dir(&path) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(e),
        }
        make_private_dir(&path)?;
        let lock = std::fs::OpenOptions::new().write(true).create_new(true).open(path.join(".lock"))?;
        lock.try_lock().map_err(std::io::Error::other)?;
        return Ok(CacheDir { path, _lock: lock });
    }
    Err(std::io::Error::other("no free cache folder name"))
}

fn cache_dir() -> std::io::Result<&'static Path> {
    CACHE_DIR
        .get_or_init(|| cache_root().and_then(|root| new_cache_dir(&root).ok()))
        .as_ref()
        .map(|c| c.path.as_path())
        .ok_or_else(|| std::io::Error::other("the cache folder couldn't be made"))
}

/// Remove the cache folders of glasshouse processes that are gone: those
/// whose `.lock` can be taken. A folder in use by another running
/// glasshouse (a second window process, the file chooser) is left alone.
/// Called once at start, off the main thread.
pub fn sweep_cache() {
    let Some(root) = cache_root() else { return };
    sweep(&root);
}

fn sweep(root: &Path) {
    let Ok(entries) = std::fs::read_dir(root) else { return };
    for entry in entries.flatten() {
        let dir = entry.path();
        if !entry.file_type().is_ok_and(|t| t.is_dir()) {
            continue;
        }
        // No lock file: a folder that was never finished, or isn't ours to
        // judge. One that can't be opened or locked is in use.
        let free = match std::fs::OpenOptions::new().write(true).open(dir.join(".lock")) {
            Ok(lock) => lock.try_lock().is_ok(),
            Err(e) => e.kind() == std::io::ErrorKind::NotFound && entry.metadata().and_then(|m| m.modified()).is_ok_and(|t| t.elapsed().is_ok_and(|d| d.as_secs() > 3600)),
        };
        if free {
            let _ = remove_created_tree(&dir);
        }
    }
}

/// Remove this process's cache folder. Called when the app quits.
pub fn drop_cache() {
    if let Some(Some(dir)) = CACHE_DIR.get() {
        let _ = remove_created_tree(&dir.path);
    }
}

static NEXT_COPY: AtomicU32 = AtomicU32::new(0);

/// The most the cached copies of files may take together; past it the
/// oldest go, the newest always stays.
const CACHE_BUDGET: u64 = 1024 * 1024 * 1024;

/// A file entry's copy in the cache.
struct Cached {
    archive: PathBuf,
    inner: String,
    stamp: Stamp,
    path: PathBuf,
    size: u64,
}

/// The copies of file entries made so far, oldest first, so previewing a
/// file twice reads the archive once.
static COPIES: Mutex<Vec<Cached>> = Mutex::new(Vec::new());

fn cached_copy(archive: &Path, inner: &str, stamp: Stamp) -> Option<PathBuf> {
    let mut copies = lock(&COPIES);
    let i = copies.iter().position(|c| c.archive == archive && c.inner == inner && c.stamp == stamp)?;
    let hit = copies.remove(i);
    if !hit.path.is_file() {
        return None;
    }
    let path = hit.path.clone();
    copies.push(hit);
    Some(path)
}

fn remember_copy(copy: Cached) {
    let mut copies = lock(&COPIES);
    copies.push(copy);
    while copies.len() > 1 && copies.iter().map(|c| c.size).sum::<u64>() > CACHE_BUDGET {
        let old = copies.remove(0);
        if let Some(dir) = old.path.parent() {
            let _ = remove_created_tree(dir);
        }
    }
}

fn over_cap(path: &Path, size: u64) -> AppError {
    let name = path.file_name().unwrap_or(path.as_os_str()).to_string_lossy();
    AppError::new(
        Kind::TooLarge,
        Some(path),
        format!(
            "“{name}” is {} MB, more than the {} MB that's read out of an archive to show or open it. Extract it instead.",
            size / (1024 * 1024),
            READ_CAP / (1024 * 1024)
        ),
        format!("{}: {size} bytes stated, the cap is {READ_CAP}", path.display()),
    )
}

/// Copy the entry at `path` (inside an archive) into this process's cache
/// folder and return where: a file as a read-only file (the copy made
/// before, if the archive hasn't changed), a folder with everything in it.
/// Within `READ_CAP`. The copies go when the app quits.
pub fn read_entry(path: &str, op: &Op) -> Result<PathBuf, AppError> {
    let p = Path::new(path);
    let at = locate_inside(p).ok_or_else(|| not_there(p))?;
    let ix = index_of(&at.archive, op)?;
    let id = ix.find(&at.inner).ok_or_else(|| not_there(p))?;
    let node = ix.node(id);
    let size = ix.measure(id).bytes;
    if size > READ_CAP {
        return Err(over_cap(p, size));
    }
    if node.link {
        return Err(AppError::other(Action::Open, p, "it's a link inside the archive. Extract it to use it"));
    }
    if let Some(copy) = cached_copy(&at.archive, &at.key(), ix.stamp).filter(|_| !node.dir) {
        return Ok(copy);
    }
    let made = |e: std::io::Error| AppError::io(Action::Open, p, &e);
    let dir = cache_dir().map_err(made)?.join(NEXT_COPY.fetch_add(1, Ordering::Relaxed).to_string());
    std::fs::create_dir(&dir).map_err(made)?;
    let dst = dir.join(&node.name);
    let to = dst.to_string_lossy().into_owned();
    let res = if node.dir {
        // A folder (a drag out): the extraction's own walk. It can't ask,
        // so an entry the cache can't hold fails it.
        let quiet = Op::untracked();
        let mut items = Items::new(&quiet, Action::Copy, &dst, Policy::default());
        extract_as(path, &at, &to, &mut items).map(drop)
    } else {
        let mut zip = ix.open(&at.archive).map_err(|e| AppError::io(Action::Open, &at.archive, &e))?;
        op.set_total(node.size);
        write_entry(&mut zip, node, &dst, node.size.min(READ_CAP), op)
            .map_err(|e| if op.cancelled() { AppError::cancelled() } else { made(e) })
            .map(|()| {
                #[cfg(windows)]
                super::archive::mark_extracted(&at.archive, &dst);
                // Read-only: what an app saves here would be lost. (Not on
                // Windows, where a read-only file can keep its folder from
                // being removed at quit.)
                #[cfg(unix)]
                {
                    use std::os::unix::fs::PermissionsExt;
                    let _ = std::fs::set_permissions(&dst, std::fs::Permissions::from_mode(0o400));
                }
                remember_copy(Cached { archive: at.archive.clone(), inner: at.key(), stamp: ix.stamp, path: dst.clone(), size: node.size });
            })
    };
    match res {
        Ok(()) => Ok(dst),
        Err(e) => {
            let _ = remove_created_tree(&dir);
            Err(e)
        }
    }
}

/// What a thumbnail needs to know of the entry `path` names inside a zip
/// (`thumbnail.rs`), before reading it.
pub struct ThumbEntry {
    /// The size the archive states.
    pub size: u64,
    /// The archive file's size and time, for the thumbnail cache's key.
    pub stamp: String,
    /// The archive file is a cloud file: nothing reads it unasked, so its
    /// index isn't looked at either.
    pub cloud: bool,
}

/// `ThumbEntry` for `path`; `None` when it isn't a file entry inside an
/// archive that can be read (a folder, a link, a password-protected one).
pub fn thumb_entry(path: &Path) -> Option<ThumbEntry> {
    let at = locate_inside(path)?;
    if file_is_cloud(&at.archive) {
        return Some(ThumbEntry { size: 0, stamp: String::new(), cloud: true });
    }
    let ix = index_of(&at.archive, &Op::untracked()).ok()?;
    let node = ix.node(ix.find(&at.inner)?);
    if node.dir || node.link || node.encrypted || node.index.is_none() {
        return None;
    }
    let time = ix.stamp.1.and_then(|t| t.duration_since(SystemTime::UNIX_EPOCH).ok()).map_or(0, |d| d.as_nanos());
    Some(ThumbEntry { size: node.size, stamp: format!("{}:{time}", ix.stamp.0), cloud: false })
}

/// The bytes of the file entry `path` names, read into memory and not
/// into the cache folder: at most `cap`, and never more than the archive
/// states. For thumbnails, which read many small entries and keep none.
pub fn entry_bytes(path: &Path, cap: u64) -> std::io::Result<Vec<u8>> {
    let gone = || std::io::Error::from(std::io::ErrorKind::NotFound);
    let at = locate_inside(path).ok_or_else(gone)?;
    let ix = index_of(&at.archive, &Op::untracked()).map_err(|_| gone())?;
    let node = ix.node(ix.find(&at.inner).ok_or_else(gone)?);
    if node.dir || node.link || node.size > cap {
        return Err(std::io::Error::new(std::io::ErrorKind::InvalidInput, "not a file entry within the cap"));
    }
    if node.encrypted {
        return Err(encrypted_err());
    }
    let index = node.index.ok_or_else(gone)?;
    let mut zip = ix.open(&at.archive)?;
    let entry = zip.by_index(index).map_err(zip_io)?;
    let mut bytes = Vec::with_capacity(node.size as usize);
    entry.take(node.size + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > node.size {
        return Err(std::io::Error::new(std::io::ErrorKind::InvalidData, "it holds more data than the archive says it does"));
    }
    Ok(bytes)
}

/// `read_entry` for the page: the cached copy's path. Previews, Quick
/// Look, checksums, opening with an app and dragging out all read that.
#[tauri::command(async)]
pub fn archive_read_entry(
    window: tauri::WebviewWindow,
    ops: State<'_, OpRegistry>,
    path: String,
    op_id: Option<String>,
) -> Result<String, AppError> {
    read_entry(&path, &ops.start(op_id, &window)).map(|p| p.to_string_lossy().into_owned())
}

#[cfg(test)]
#[path = "archive_view_tests.rs"]
mod tests;
