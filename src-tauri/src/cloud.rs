//! Files whose contents may not be on this device: reading one makes the
//! system fetch it, which can take minutes, use a metered connection, or
//! fail offline. A listing marks them (`FileEntry::cloud`), and nothing
//! reads one unless the user asks for that file: previews, Find in Files
//! and Find & Replace leave them alone.
//!
//! What can be known without reading anything differs by platform:
//! - Windows knows per file: OneDrive (and any other sync provider) sets
//!   attributes on a file that isn't on the PC, and a folder enumeration
//!   returns them with the names.
//! - Linux knows per mount: a FUSE mount of a cloud drive looks like any
//!   folder, and whether one file is cached is the mounting program's
//!   secret. So every file on such a mount is marked, and the wording says
//!   "on a cloud mount", not "not downloaded".
//!
//! A file's contents are never read to decide.
//! See `docs/decisions/2026-12-04-transfers-and-cloud-cloud-flag.md`.

use std::path::{Path, PathBuf};

/// `FILE_ATTRIBUTE_OFFLINE`: the data isn't immediately available (older
/// hierarchical storage, and some sync providers).
pub const ATTR_OFFLINE: u32 = 0x0000_1000;
/// `FILE_ATTRIBUTE_RECALL_ON_OPEN`: opening the file fetches it.
pub const ATTR_RECALL_ON_OPEN: u32 = 0x0004_0000;
/// `FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS`: reading its data fetches it
/// (OneDrive's "online-only" files).
pub const ATTR_RECALL_ON_DATA_ACCESS: u32 = 0x0040_0000;

/// Whether Windows file attributes say the contents aren't on this PC.
/// "Always keep on this device" and already-downloaded files have none of
/// the three.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn attrs_cloud(attrs: u32) -> bool {
    attrs & (ATTR_OFFLINE | ATTR_RECALL_ON_OPEN | ATTR_RECALL_ON_DATA_ACCESS) != 0
}

/// Linux file system types that are a cloud drive, whole: every one is a
/// FUSE program that fetches a file's contents when they're read.
const CLOUD_FS: &[&str] =
    &["fuse.rclone", "fuse.onedriver", "fuse.google-drive-ocamlfuse", "fuse.s3fs", "fuse.gcsfuse"];

/// GVfs' one FUSE mount (`/run/user/<uid>/gvfs`), which holds a folder per
/// mounted location, named `<backend>:<details>`.
const GVFS_FS: &str = "fuse.gvfsd-fuse";

/// The GVfs backends that are cloud drives. The rest are devices and
/// machines on the local network (`smb-share`, `sftp`, `ftp`, `nfs`, `mtp`,
/// `gphoto2`, `afc`, `afp-volume`, and `dav+sd`/`davs+sd`, WebDAV servers
/// found on the LAN), which are left unmarked, as kernel `cifs` and `nfs`
/// mounts are: slow, maybe, but there's no "download" to speak of.
const GVFS_CLOUD: &[&str] = &["google-drive", "onedrive", "dav", "davs"];

/// Whether a Linux file system type is a cloud drive as a whole.
pub fn fs_is_cloud(fs_type: &str) -> bool {
    let t = fs_type.trim().to_ascii_lowercase();
    CLOUD_FS.contains(&t.as_str())
}

/// Whether a folder directly inside the GVfs mount is a cloud drive, by
/// the backend its name starts with: `google-drive:host=gmail.com,user=me`.
pub fn gvfs_backend_is_cloud(folder: &str) -> bool {
    folder.split_once(':').is_some_and(|(backend, _)| GVFS_CLOUD.contains(&backend))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Spot {
    /// A cloud drive: everything under it.
    Whole,
    /// GVfs: the folders of its cloud backends.
    Gvfs,
    /// Some other file system mounted inside one of the above.
    Plain,
}

/// The cloud places among the mounted file systems, read once and asked
/// about many paths (a listing's folder, every file of a search).
#[derive(Debug, Default)]
pub struct CloudMounts {
    /// Mount points, links resolved, as the kernel lists them.
    spots: Vec<(PathBuf, Spot)>,
}

impl CloudMounts {
    /// From each mount's point and file system type, in the kernel's order
    /// (a later mount on the same point is the one on top).
    #[cfg_attr(not(target_os = "linux"), allow(dead_code))]
    pub fn from_points<'a>(mounts: impl IntoIterator<Item = (&'a str, &'a str)>) -> Self {
        let all: Vec<(PathBuf, Spot)> = mounts
            .into_iter()
            .map(|(point, fs)| {
                let spot = if fs_is_cloud(fs) {
                    Spot::Whole
                } else if fs == GVFS_FS {
                    Spot::Gvfs
                } else {
                    Spot::Plain
                };
                (PathBuf::from(point), spot)
            })
            .collect();
        // Only the cloud mounts matter, and what's mounted inside them or
        // over them (which isn't theirs).
        let cloud: Vec<PathBuf> = all.iter().filter(|(_, s)| *s != Spot::Plain).map(|(p, _)| p.clone()).collect();
        let spots = all
            .into_iter()
            .filter(|(p, s)| *s != Spot::Plain || cloud.iter().any(|c| p.starts_with(c)))
            .collect();
        CloudMounts { spots }
    }

    /// From the text of `/proc/self/mountinfo`, read by the parser the
    /// devices list uses (`devices/mounts.rs`), so the table's escapes are
    /// undone in one place.
    #[cfg(target_os = "linux")]
    pub fn from_mountinfo(text: &str) -> Self {
        let mounts = crate::devices::mounts::parse_mountinfo(text);
        Self::from_points(mounts.iter().map(|m| (m.point.as_str(), m.fs.as_str())))
    }

    /// The mounts as they are now. Nothing outside Linux: Windows knows
    /// per file (`attrs_cloud`).
    pub fn current() -> Self {
        #[cfg(target_os = "linux")]
        {
            std::fs::read_to_string("/proc/self/mountinfo").map(|t| Self::from_mountinfo(&t)).unwrap_or_default()
        }
        #[cfg(not(target_os = "linux"))]
        {
            Self::default()
        }
    }

    /// No cloud mount at all: nothing to ask per path.
    #[cfg_attr(windows, allow(dead_code))]
    pub fn is_empty(&self) -> bool {
        self.spots.is_empty()
    }

    /// Whether `real`, a path with its links resolved, is on a cloud
    /// mount. The deepest mount point holding it decides; of several on
    /// one point, the last listed is the one on top.
    pub fn holds(&self, real: &Path) -> bool {
        let mut best: Option<&(PathBuf, Spot)> = None;
        for spot in &self.spots {
            if real.starts_with(&spot.0) && best.is_none_or(|b| spot.0.as_os_str().len() >= b.0.as_os_str().len()) {
                best = Some(spot);
            }
        }
        match best {
            Some((_, Spot::Whole)) => true,
            Some((point, Spot::Gvfs)) => real
                .strip_prefix(point)
                .ok()
                .and_then(|rest| rest.components().next())
                .is_some_and(|first| gvfs_backend_is_cloud(&first.as_os_str().to_string_lossy())),
            _ => false,
        }
    }

    /// Whether reading the entry at `path` may fetch its contents.
    /// `link_meta` is its own metadata (links not followed), which a folder
    /// enumeration gives without opening anything; `folder_cloud` is
    /// `holds` of the folder it's in, asked once per folder.
    ///
    /// Windows: the entry's attributes, for files and folders alike.
    /// Elsewhere: a file in a cloud folder, or a link that leads to a file
    /// on a cloud mount. Folders aren't marked: listing one downloads
    /// nothing.
    pub fn entry_is_cloud(&self, folder_cloud: bool, path: &Path, link_meta: &std::fs::Metadata) -> bool {
        #[cfg(windows)]
        {
            use std::os::windows::fs::MetadataExt;
            let _ = (folder_cloud, path);
            attrs_cloud(link_meta.file_attributes())
        }
        #[cfg(not(windows))]
        {
            if self.is_empty() {
                return false;
            }
            if !link_meta.file_type().is_symlink() {
                return folder_cloud && !link_meta.is_dir();
            }
            // Where the link leads; then one stat there, only for a link
            // that does lead to a cloud mount.
            match std::fs::canonicalize(path) {
                Ok(target) if self.holds(&target) => std::fs::metadata(&target).is_ok_and(|m| !m.is_dir()),
                _ => false,
            }
        }
    }
}

/// One walk's cloud check (Find in Files, Find & Replace, a search by
/// name): the mounts are read once, and each file the walk gives is asked
/// about without another system call. The walks don't follow links, so a
/// file's real folder is the root's real path plus the way down to it.
pub struct CloudWalk {
    mounts: CloudMounts,
    root: PathBuf,
    real_root: PathBuf,
}

impl CloudWalk {
    pub fn new(root: &Path) -> Self {
        let real_root = std::fs::canonicalize(root).unwrap_or_else(|_| root.to_path_buf());
        CloudWalk { mounts: CloudMounts::current(), root: root.to_path_buf(), real_root }
    }

    /// `new` with the mounts given, for tests (which only Unix has: on
    /// Windows the mounts decide nothing).
    #[cfg(all(test, unix))]
    pub fn with_mounts(root: &Path, mounts: CloudMounts) -> Self {
        CloudWalk { mounts, ..CloudWalk::new(root) }
    }

    /// Whether reading the walked entry `path` may fetch its contents;
    /// `link_meta` is its own metadata, links not followed.
    pub fn is_cloud(&self, path: &Path, link_meta: &std::fs::Metadata) -> bool {
        #[cfg(not(windows))]
        if self.mounts.is_empty() {
            return false;
        }
        let folder = path.parent().unwrap_or(path);
        let real_folder = match folder.strip_prefix(&self.root) {
            Ok(rest) => self.real_root.join(rest),
            Err(_) => folder.to_path_buf(),
        };
        self.mounts.entry_is_cloud(self.mounts.holds(&real_folder), path, link_meta)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_three_attributes_mean_not_on_this_pc() {
        // An online-only OneDrive file: ARCHIVE | SPARSE | REPARSE_POINT |
        // RECALL_ON_DATA_ACCESS, as `attrib` and fsutil show it.
        assert!(attrs_cloud(0x0040_0620));
        assert!(attrs_cloud(ATTR_OFFLINE));
        assert!(attrs_cloud(ATTR_RECALL_ON_OPEN));
        assert!(attrs_cloud(ATTR_RECALL_ON_DATA_ACCESS | 0x20));
        // A downloaded OneDrive file (still a reparse point), a file kept
        // on the device (PINNED, 0x80000), "free up space" asked for but
        // still here (UNPINNED, 0x100000), and ordinary files and folders.
        assert!(!attrs_cloud(0x0000_0420));
        assert!(!attrs_cloud(0x0008_0020));
        assert!(!attrs_cloud(0x0010_0020));
        assert!(!attrs_cloud(0x20));
        assert!(!attrs_cloud(0x10));
        assert!(!attrs_cloud(0));
    }

    #[test]
    fn cloud_file_systems_are_named_ones_only() {
        for fs in ["fuse.rclone", "fuse.onedriver", "fuse.google-drive-ocamlfuse", "fuse.s3fs", "fuse.gcsfuse", " FUSE.Rclone "] {
            assert!(fs_is_cloud(fs), "{fs}");
        }
        // Local disks, network shares (slow, but not a download), and FUSE
        // programs that aren't cloud drives.
        for fs in ["ext4", "btrfs", "vfat", "exfat", "ntfs3", "cifs", "nfs", "nfs4", "fuse.sshfs", "fuse", "fuseblk", "fuse.gvfsd-fuse", "fuse.portal", "tmpfs", ""] {
            assert!(!fs_is_cloud(fs), "{fs}");
        }
    }

    #[test]
    fn gvfs_backends_are_cloud_by_name() {
        for folder in [
            "google-drive:host=gmail.com,user=someone",
            "onedrive:host=outlook.com,user=someone",
            "dav:host=cloud.example.com,ssl=true,prefix=%2Fremote.php%2Fwebdav",
            "davs:host=cloud.example.com",
        ] {
            assert!(gvfs_backend_is_cloud(folder), "{folder}");
        }
        for folder in [
            "smb-share:server=nas,share=media",
            "sftp:host=box.local,user=me",
            "ftp:host=printer.local",
            "nfs:host=nas,prefix=%2Fexport",
            "mtp:host=Google_Pixel_8",
            "gphoto2:host=Canon_EOS",
            "afc:host=00008110-000A",
            "afp-volume:host=mac.local,volume=Shared",
            "dav+sd:host=NAS%2520WebDAV._webdav._tcp.local",
            "davs+sd:host=nas",
            // No backend at all, or a name that only looks like one.
            "google-drive",
            "davs-backup",
            "",
        ] {
            assert!(!gvfs_backend_is_cloud(folder), "{folder}");
        }
    }

    /// (mount point, type), in the kernel's order.
    const MOUNTS: &[(&str, &str)] = &[
        ("/proc", "proc"),
        ("/", "ext4"),
        ("/run/user/1000", "tmpfs"),
        ("/run/user/1000/gvfs", "fuse.gvfsd-fuse"),
        ("/run/user/1000/doc", "fuse.portal"),
        ("/home/me/My Drive", "fuse.rclone"),
        ("/home/me/My Drive/usb", "vfat"),
        ("/home/me/OneDrive", "fuse.onedriver"),
        ("/mnt/nas", "cifs"),
        ("/mnt/box", "fuse.sshfs"),
    ];

    #[test]
    fn a_path_is_cloud_by_the_deepest_mount_that_holds_it() {
        let m = CloudMounts::from_points(MOUNTS.iter().copied());
        assert!(!m.is_empty());
        // rclone and onedriver: the whole mount, the mount point too.
        assert!(m.holds(Path::new("/home/me/My Drive")));
        assert!(m.holds(Path::new("/home/me/My Drive/docs/report.odt")));
        assert!(m.holds(Path::new("/home/me/OneDrive/Pictures")));
        // A USB stick mounted inside the cloud folder is not cloud.
        assert!(!m.holds(Path::new("/home/me/My Drive/usb/photo.jpg")));
        // A folder whose name only starts the same.
        assert!(!m.holds(Path::new("/home/me/My Drive backup/a.txt")));
        assert!(!m.holds(Path::new("/home/me/OneDriveOld")));
        // Local disk, a share, sshfs.
        assert!(!m.holds(Path::new("/home/me/Documents/a.txt")));
        assert!(!m.holds(Path::new("/mnt/nas/film.mkv")));
        assert!(!m.holds(Path::new("/mnt/box/notes")));
        // GVfs: by the backend's folder.
        assert!(m.holds(Path::new("/run/user/1000/gvfs/google-drive:host=gmail.com,user=me/Docs/a.txt")));
        assert!(m.holds(Path::new("/run/user/1000/gvfs/dav:host=cloud.example.com,ssl=true")));
        assert!(!m.holds(Path::new("/run/user/1000/gvfs/smb-share:server=nas,share=media/film.mkv")));
        assert!(!m.holds(Path::new("/run/user/1000/gvfs/mtp:host=Pixel/DCIM/a.jpg")));
        // The GVfs folder itself only lists the backends.
        assert!(!m.holds(Path::new("/run/user/1000/gvfs")));
    }

    #[test]
    fn a_mount_on_top_of_another_wins_and_no_cloud_mount_means_nothing_to_ask() {
        // The same point twice: the later line is what's there now.
        let hidden = CloudMounts::from_points([("/mnt/x", "fuse.rclone"), ("/mnt/x", "ext4")]);
        assert!(!hidden.holds(Path::new("/mnt/x/a")));
        let shown = CloudMounts::from_points([("/mnt/x", "ext4"), ("/mnt/x", "fuse.rclone")]);
        assert!(shown.holds(Path::new("/mnt/x/a")));

        let none = CloudMounts::from_points([("/", "ext4"), ("/mnt/a", "cifs")]);
        assert!(none.is_empty());
        assert!(!none.holds(Path::new("/mnt/a/b")));
        assert!(CloudMounts::default().is_empty());
    }

    /// The kernel's table, through the devices list's parser: a space in
    /// a mount point is written `\040` there.
    #[cfg(target_os = "linux")]
    #[test]
    fn the_mount_table_is_read_with_its_escapes_undone() {
        let m = CloudMounts::from_mountinfo(
            "29 1 259:6 / / rw,relatime shared:1 - ext4 /dev/nvme0n1p6 rw\n\
             71 29 0:52 / /home/me/My\\040Drive rw,nosuid,nodev shared:40 - fuse.rclone gdrive: rw,user_id=1000\n\
             not a mountinfo line\n",
        );
        assert!(m.holds(Path::new("/home/me/My Drive/docs/report.odt")));
        assert!(!m.holds(Path::new("/home/me/Documents")));
        assert!(CloudMounts::from_mountinfo("29 1 259:6 / / rw - ext4 /dev/sda1 rw\n").is_empty());
        // The machine's own table reads without a fuss.
        let _ = CloudMounts::current();
    }

    /// The listing's rule, on real files: with no cloud mount nothing is
    /// marked; in a cloud folder files are and folders aren't.
    #[cfg(unix)]
    #[test]
    fn in_a_cloud_folder_files_are_marked_and_folders_are_not() {
        use crate::commands::testing::{put, Scratch};
        let d = Scratch::new("cloud-entry");
        put(&d.join("drive/a.txt"), "a");
        put(&d.join("drive/sub/b.txt"), "b");
        put(&d.join("local/c.txt"), "c");
        std::os::unix::fs::symlink(d.join("drive/a.txt"), d.join("local/to-file")).unwrap();
        std::os::unix::fs::symlink(d.join("drive/sub"), d.join("local/to-folder")).unwrap();
        std::os::unix::fs::symlink(d.join("local/c.txt"), d.join("local/to-local")).unwrap();
        std::os::unix::fs::symlink("nowhere", d.join("local/broken")).unwrap();
        let real = std::fs::canonicalize(d.path()).unwrap();
        let drive = real.join("drive").to_string_lossy().into_owned();
        let m = CloudMounts::from_points([(drive.as_str(), "fuse.rclone")]);
        let cloud = |p: &Path, folder: &str| {
            let folder_cloud = m.holds(&real.join(folder));
            m.entry_is_cloud(folder_cloud, p, &std::fs::symlink_metadata(p).unwrap())
        };
        assert!(cloud(&d.join("drive/a.txt"), "drive"));
        assert!(!cloud(&d.join("drive/sub"), "drive"));
        assert!(cloud(&d.join("drive/sub/b.txt"), "drive/sub"));
        assert!(!cloud(&d.join("local/c.txt"), "local"));
        // Links in a local folder: by where they lead.
        assert!(cloud(&d.join("local/to-file"), "local"));
        assert!(!cloud(&d.join("local/to-folder"), "local"));
        assert!(!cloud(&d.join("local/to-local"), "local"));
        assert!(!cloud(&d.join("local/broken"), "local"));

        let none = CloudMounts::default();
        assert!(!none.entry_is_cloud(true, &d.join("drive/a.txt"), &std::fs::symlink_metadata(d.join("drive/a.txt")).unwrap()));

        // A walk from a folder above, and one that came in through a link.
        std::os::unix::fs::symlink(d.path(), d.join("by-link")).unwrap();
        for root in [d.path().to_path_buf(), d.join("by-link")] {
            let walk = CloudWalk::with_mounts(&root, CloudMounts::from_points([(drive.as_str(), "fuse.rclone")]));
            let cloud = |rel: &str| walk.is_cloud(&root.join(rel), &std::fs::symlink_metadata(root.join(rel)).unwrap());
            assert!(cloud("drive/a.txt"), "{root:?}");
            assert!(cloud("drive/sub/b.txt"), "{root:?}");
            assert!(!cloud("drive/sub"), "{root:?}");
            assert!(!cloud("local/c.txt"), "{root:?}");
            assert!(cloud("local/to-file"), "{root:?}");
        }
    }
}
