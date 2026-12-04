//! A folder's size: the files under it added up from their metadata.
//!
//! The walk reads folders (`read_dir`) and each entry's own metadata, which
//! the enumeration gives without opening anything (lstat on Unix, the find
//! data on Windows). It opens no file and follows no link, stays on the
//! root's file system, and leaves cloud folders alone unless asked. A path
//! inside a zip is measured from the archive's index. See
//! docs/decisions/2026-12-04-folder-size-walk.md.

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::State;

use crate::cloud::CloudMounts;
use crate::commands::archive_view;
use crate::error::{Action, AppError};
use crate::ops::{Op, OpRegistry};

/// What a folder-size walk counted, and what it left out.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct FolderSize {
    /// Files (and special files) under the folders, each name once.
    pub files: u64,
    /// Folders under them, not the folders asked about.
    pub folders: u64,
    /// Links (symbolic links, and junctions on Windows), not followed.
    pub links: u64,
    /// The files' own sizes added up; a file with several hard links once.
    pub bytes: u64,
    /// The space the files take on the drive (Unix: allocated blocks).
    /// `None` where the platform doesn't give it in the walk (Windows), or
    /// for a part measured from a zip's index.
    pub on_disk: Option<u64>,
    /// Folders and entries that couldn't be read, so aren't counted.
    pub unreadable: u64,
    /// Cloud folders left out, each a network call or a download to read
    /// (walk again with `cloud` to count them).
    pub cloud_left: u64,
    /// Other file systems mounted inside, not entered (Unix).
    pub other_drives: u64,
}

impl FolderSize {
    fn add(&mut self, o: &FolderSize) {
        self.files += o.files;
        self.folders += o.folders;
        self.links += o.links;
        self.bytes = self.bytes.saturating_add(o.bytes);
        self.on_disk = match (self.on_disk, o.on_disk) {
            (Some(a), Some(b)) => Some(a.saturating_add(b)),
            _ => None,
        };
        self.unreadable += o.unreadable;
        self.cloud_left += o.cloud_left;
        self.other_drives += o.other_drives;
    }
}

/// The size of each of `paths` added up, from metadata only. With `cloud`
/// false, a folder on a cloud place isn't walked and is counted in
/// `cloud_left`. Reports the bytes counted so far as progress, with the
/// file count as its note, and stops on a cancel.
#[tauri::command(async)]
pub fn folder_size(
    window: tauri::WebviewWindow,
    ops: State<'_, OpRegistry>,
    paths: Vec<String>,
    cloud: bool,
    op_id: Option<String>,
) -> Result<FolderSize, AppError> {
    let op = ops.start(op_id, &window);
    measure_all(&paths, cloud, &op, &CloudMounts::current())
}

pub(crate) fn measure_all(paths: &[String], cloud: bool, op: &Op, mounts: &CloudMounts) -> Result<FolderSize, AppError> {
    let mut total = FolderSize { on_disk: on_disk_known(), ..FolderSize::default() };
    let mut walk = Walk { op, mounts, cloud, seen: HashSet::new(), note_at: None, files: 0 };
    for path in paths {
        let part = walk.measure(Path::new(path))?;
        total.add(&part);
    }
    walk.note(true);
    Ok(total)
}

/// Whether the walk can say what the files take on the drive.
fn on_disk_known() -> Option<u64> {
    if cfg!(unix) {
        Some(0)
    } else {
        None
    }
}

/// How often the note ("1204 files") is brought up to date: each update
/// sends an event.
const NOTE_EVERY: Duration = Duration::from_millis(200);

struct Walk<'a> {
    op: &'a Op,
    /// Linux's cloud mounts; Windows asks each folder's attributes.
    #[cfg_attr(windows, allow(dead_code))]
    mounts: &'a CloudMounts,
    cloud: bool,
    /// Files with more than one hard link already counted (device, inode).
    seen: HashSet<(u64, u64)>,
    note_at: Option<Instant>,
    /// Files counted by this walk so far, for the note.
    files: u64,
}

impl Walk<'_> {
    fn measure(&mut self, root: &Path) -> Result<FolderSize, AppError> {
        if let Some(at) = archive_view::locate(root) {
            return self.measure_archive(root, &at);
        }
        let mut out = FolderSize { on_disk: on_disk_known(), ..FolderSize::default() };
        // The root is what was asked about: a link to a folder is followed.
        let meta = std::fs::metadata(root).map_err(|e| AppError::io(Action::Open, root, &e))?;
        if !meta.is_dir() {
            self.count_file(&meta, &mut out);
            return Ok(out);
        }
        let real_root = std::fs::canonicalize(root).unwrap_or_else(|_| root.to_path_buf());
        if !self.cloud && self.is_cloud_folder(&real_root, &meta) {
            out.cloud_left += 1;
            return Ok(out);
        }
        let root_dev = device(&meta);
        // Folders to read, each with its real path (the walk follows no
        // link, so that's the real root plus the way down).
        let mut todo: Vec<(PathBuf, PathBuf)> = vec![(root.to_path_buf(), real_root)];
        let mut first = true;
        while let Some((dir, real)) = todo.pop() {
            self.op.check_io().map_err(|_| AppError::cancelled())?;
            let entries = match std::fs::read_dir(&dir) {
                Ok(e) => e,
                Err(e) if first => return Err(AppError::io(Action::Open, &dir, &e)),
                Err(_) => {
                    out.unreadable += 1;
                    continue;
                }
            };
            first = false;
            for entry in entries {
                self.op.check_io().map_err(|_| AppError::cancelled())?;
                let entry = match entry {
                    Ok(e) => e,
                    Err(_) => {
                        out.unreadable += 1;
                        continue;
                    }
                };
                let meta = match entry.metadata() {
                    Ok(m) => m,
                    // Gone since the folder was read: nothing to count.
                    Err(e) if e.kind() == std::io::ErrorKind::NotFound => continue,
                    Err(_) => {
                        out.unreadable += 1;
                        continue;
                    }
                };
                let ft = meta.file_type();
                if ft.is_symlink() {
                    out.links += 1;
                } else if ft.is_dir() {
                    let sub_real = real.join(entry.file_name());
                    if device(&meta) != root_dev {
                        out.other_drives += 1;
                    } else if !self.cloud && self.is_cloud_folder(&sub_real, &meta) {
                        out.cloud_left += 1;
                    } else {
                        out.folders += 1;
                        todo.push((entry.path(), sub_real));
                    }
                } else {
                    self.count_file(&meta, &mut out);
                }
            }
        }
        Ok(out)
    }

    /// A path inside a zip: the archive's index says, nothing is stat'ed.
    fn measure_archive(&mut self, path: &Path, at: &archive_view::Located) -> Result<FolderSize, AppError> {
        let mut out = FolderSize::default();
        // The archive itself, not yet opened, on a cloud place: reading its
        // index would fetch it.
        if at.inner.is_empty() && !self.cloud && self.is_cloud_file(&at.archive) {
            out.cloud_left += 1;
            return Ok(out);
        }
        let ix = archive_view::index_of(&at.archive, self.op)?;
        let Some(id) = ix.find(&at.inner) else {
            let e = std::io::Error::from(std::io::ErrorKind::NotFound);
            return Err(AppError::io(Action::Open, path, &e));
        };
        let m = ix.measure(id);
        out.files = m.files;
        // The folder asked about isn't one of the folders under it.
        out.folders = m.folders.saturating_sub(u64::from(ix.node(id).dir));
        out.bytes = m.bytes;
        self.files += m.files;
        self.op.advance(m.bytes);
        Ok(out)
    }

    fn count_file(&mut self, meta: &std::fs::Metadata, out: &mut FolderSize) {
        out.files += 1;
        self.files += 1;
        if let Some(key) = hard_link_key(meta) {
            if !self.seen.insert(key) {
                self.note(false);
                return;
            }
        }
        out.bytes = out.bytes.saturating_add(meta.len());
        out.on_disk = out.on_disk.map(|n| n.saturating_add(allocated(meta)));
        self.op.advance(meta.len());
        self.note(false);
    }

    /// The file count as the op's note, at most every `NOTE_EVERY`, and at
    /// the end (`last`).
    fn note(&mut self, last: bool) {
        if !last && self.note_at.is_some_and(|t| t.elapsed() < NOTE_EVERY) {
            return;
        }
        self.note_at = Some(Instant::now());
        let n = self.files;
        self.op.set_note(&format!("{n} {}", if n == 1 { "file" } else { "files" }));
    }

    /// Whether reading the folder may go over the network or download:
    /// Linux, a folder on a cloud mount (by its real path, no call made);
    /// Windows, a folder with the recall or offline attributes.
    fn is_cloud_folder(&self, real: &Path, meta: &std::fs::Metadata) -> bool {
        #[cfg(windows)]
        {
            use std::os::windows::fs::MetadataExt;
            let _ = real;
            crate::cloud::attrs_cloud(meta.file_attributes())
        }
        #[cfg(not(windows))]
        {
            let _ = meta;
            self.mounts.holds(real)
        }
    }

    /// `is_cloud_folder` for a file (an archive not yet opened).
    fn is_cloud_file(&self, path: &Path) -> bool {
        #[cfg(windows)]
        {
            use std::os::windows::fs::MetadataExt;
            std::fs::symlink_metadata(path).is_ok_and(|m| crate::cloud::attrs_cloud(m.file_attributes()))
        }
        #[cfg(not(windows))]
        {
            let real = std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
            self.mounts.holds(&real)
        }
    }
}

/// The file system an entry is on, to stay on the root's. Windows has
/// nothing to compare here: a mounted volume in a folder is a junction,
/// which the walk counts as a link and doesn't enter.
fn device(meta: &std::fs::Metadata) -> u64 {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        meta.dev()
    }
    #[cfg(not(unix))]
    {
        let _ = meta;
        0
    }
}

/// (device, inode) for a file with more than one hard link, so its bytes
/// count once. Windows: `None` (the enumeration doesn't give the file id;
/// Explorer counts each link too).
fn hard_link_key(meta: &std::fs::Metadata) -> Option<(u64, u64)> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        (meta.nlink() > 1).then(|| (meta.dev(), meta.ino()))
    }
    #[cfg(not(unix))]
    {
        let _ = meta;
        None
    }
}

/// The bytes the file takes on the drive (Unix: 512-byte blocks).
fn allocated(meta: &std::fs::Metadata) -> u64 {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        meta.blocks().saturating_mul(512)
    }
    #[cfg(not(unix))]
    {
        let _ = meta;
        0
    }
}

#[cfg(test)]
#[path = "folder_size_tests.rs"]
mod tests;
