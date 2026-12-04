//! Which of Linux's mounts the sidebar lists as devices. Pure: the text of
//! `/proc/self/mountinfo` and the names in GVfs's folder go in, rows come
//! out, so the rules are tested against fixture tables (`mounts_tests.rs`).
//!
//! A row is something a person would call a drive: the root and home
//! volumes, other disks, removable and optical media, network mounts, FUSE
//! mounts in a place the user made, phones. Not the kernel's own file
//! systems, containers' overlays, snaps' loops, bind mounts, the boot and
//! system partitions, or the FUSE mounts programs keep for themselves.
//! See docs/decisions/2026-11-23-devices-linux-list.md.

/// One line of `/proc/self/mountinfo`.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Mount {
    /// `major:minor` of the file system's device.
    pub dev: String,
    /// The folder of the file system that is mounted: `/` for a whole one,
    /// a subvolume's path on btrfs, anything else for a bind mount.
    pub root: String,
    pub point: String,
    pub fs: String,
    pub source: String,
    pub super_options: String,
}

/// What a row is, for its icon and for what it can do.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Kind {
    Disk,
    Removable,
    Optical,
    Network,
    Phone,
    Other,
}

impl Kind {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Kind::Disk => "disk",
            Kind::Removable => "removable",
            Kind::Optical => "optical",
            Kind::Network => "network",
            Kind::Phone => "phone",
            Kind::Other => "other",
        }
    }
}

/// A mount that shows.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Shown {
    pub point: String,
    pub fs: String,
    pub source: String,
    pub kind: Kind,
    /// A name to show when nothing better is known (a GVfs mount's); "" for
    /// kernel mounts, whose label comes from the device.
    pub label: String,
    /// The root or the home volume: always listed, never unmounted from here.
    pub system: bool,
}

/// Mount points and sources escape space, tab, newline and backslash as
/// three octal digits (`\040`).
fn unescape(field: &str) -> String {
    let b = field.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'\\' && i + 4 <= b.len() && b[i + 1..i + 4].iter().all(|c| (b'0'..=b'7').contains(c)) {
            let v = b[i + 1..i + 4].iter().fold(0u32, |acc, c| acc * 8 + u32::from(c - b'0'));
            if let Ok(byte) = u8::try_from(v) {
                out.push(byte);
                i += 4;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// The mounts in `/proc/self/mountinfo` text, in its order (a later mount
/// on the same point is the one on top). Lines that don't parse are left out.
pub(crate) fn parse_mountinfo(text: &str) -> Vec<Mount> {
    let mut out = Vec::new();
    for line in text.lines() {
        // ID parent major:minor root point options [optional…] - fs source super
        let Some((before, after)) = line.split_once(" - ") else { continue };
        let mut head = before.split(' ');
        let (Some(_id), Some(_parent), Some(dev), Some(root), Some(point)) =
            (head.next(), head.next(), head.next(), head.next(), head.next())
        else {
            continue;
        };
        let mut tail = after.splitn(3, ' ');
        let (Some(fs), Some(source)) = (tail.next(), tail.next()) else { continue };
        out.push(Mount {
            dev: dev.to_string(),
            root: unescape(root),
            point: unescape(point),
            fs: fs.to_string(),
            source: unescape(source),
            super_options: tail.next().unwrap_or("").to_string(),
        });
    }
    out
}

/// Who is looking: rows under the home folder and `/run/media/<user>` are theirs.
#[derive(Debug, Clone)]
pub(crate) struct Viewer {
    pub home: String,
}

/// The kernel's own file systems, and ones that only ever hold a program's
/// private data. Never a device, wherever they're mounted (but `/` always shows).
const PSEUDO: &[&str] = &[
    "proc", "sysfs", "devtmpfs", "devpts", "tmpfs", "ramfs", "rootfs", "cgroup", "cgroup2", "pstore", "efivarfs", "bpf",
    "autofs", "mqueue", "tracefs", "debugfs", "hugetlbfs", "configfs", "fusectl", "binfmt_misc", "securityfs",
    "selinuxfs", "rpc_pipefs", "nfsd", "nsfs", "overlay", "overlayfs", "aufs", "composefs", "squashfs", "erofs", "cramfs",
    "fuse.gvfsd-fuse", "fuse.portal", "fuse.lxcfs", "fuse.snapfuse", "binder", "devfs", "sockfs", "pipefs", "anon_inodefs",
];

/// File systems served over a network, or by the machine a virtual one runs
/// on (WSL's Windows drives are `9p` or `drvfs`).
const NETWORK: &[&str] = &[
    "nfs", "nfs4", "cifs", "smb3", "smbfs", "ncpfs", "afs", "ceph", "glusterfs", "lustre", "beegfs", "9p", "virtiofs",
    "vboxsf", "drvfs", "prl_fs", "davfs", "fuse.sshfs", "fuse.rclone", "fuse.s3fs", "fuse.davfs2", "fuse.curlftpfs",
    "fuse.glusterfs", "fuse.ceph", "fuse.gcsfuse", "fuse.goofys", "fuse.juicefs", "fuse.vmhgfs-fuse", "fuse.smbnetfs",
];

/// Whether a file system of type `fs` is served over a network: thumbnails
/// stay off such drives unless the user asks for them everywhere.
pub(crate) fn is_network_fs(fs: &str) -> bool {
    NETWORK.contains(&fs)
}

/// FUSE file systems that are a phone or a camera.
const PHONE: &[&str] = &["fuse.jmtpfs", "fuse.simple-mtpfs", "fuse.go-mtpfs", "fuse.aft-mtp-mount", "fuse.ifuse", "fuse.gphotofs"];

/// Mount points that belong to the system: a separate `/boot` or `/var`
/// is part of how the machine is set up, not a place to browse. Each is the
/// point itself and everything under it.
const SYSTEM: &[&str] = &[
    "/boot", "/efi", "/proc", "/sys", "/dev", "/run", "/var", "/usr", "/etc", "/bin", "/sbin", "/lib", "/lib32", "/lib64",
    "/libx32", "/snap", "/nix", "/gnu", "/sysroot", "/ostree", "/tmp", "/recovery", "/init", "/mnt/wsl", "/mnt/wslg",
];

/// Places under a system folder where users' drives are mounted all the same:
/// udisks2's folders, and the image-based desktops' `/var/mnt` and `/var/home`.
const USER_UNDER_SYSTEM: &[&str] = &["/run/media", "/var/mnt", "/var/home"];

/// Whether `path` is `dir` or under it, by whole components.
pub(crate) fn within(path: &str, dir: &str) -> bool {
    dir == "/" || path == dir || (path.starts_with(dir) && path.as_bytes().get(dir.len()) == Some(&b'/'))
}

fn under_any(path: &str, dirs: &[&str]) -> bool {
    dirs.iter().any(|d| within(path, d))
}

/// A folder programs hide their mounts in: any component with a leading dot
/// (`/tmp/.mount_glassXXXX`, `~/.cache/…`).
fn in_dot_folder(point: &str) -> bool {
    point.split('/').any(|c| c.starts_with('.'))
}

/// Where a user (or udisks2 for them) mounts things by hand.
fn user_place(point: &str, viewer: &Viewer) -> bool {
    if in_dot_folder(point) || under_any(point, &["/mnt/wsl", "/mnt/wslg"]) {
        return false;
    }
    let strictly_under = |dir: &str| point != dir && within(point, dir);
    ["/media", "/run/media", "/mnt", "/var/mnt"].iter().any(|d| strictly_under(d))
        || (!viewer.home.is_empty() && viewer.home != "/" && strictly_under(&viewer.home))
}

fn is_fuse(fs: &str) -> bool {
    fs == "fuse" || fs.starts_with("fuse.")
}

/// A FUSE mount a program serves to itself: an AppImage's own image
/// (`fuse.glasshouse_0.3.0_amd64.AppImage` on `/tmp/.mount_glassXXXX`).
fn is_appimage(m: &Mount) -> bool {
    m.fs.to_ascii_lowercase().ends_with(".appimage") || m.point.rsplit('/').next().is_some_and(|n| n.starts_with(".mount_"))
}

/// Whether the mount is a whole file system (or a btrfs subvolume, the
/// usual way to mount btrfs), not one of its folders bound somewhere.
fn whole(m: &Mount) -> bool {
    if m.root == "/" {
        return true;
    }
    m.fs == "btrfs" && m.super_options.split(',').any(|o| o.strip_prefix("subvol=").is_some_and(|s| s == m.root))
}

fn on_block_device(m: &Mount) -> bool {
    m.source.starts_with("/dev/") || m.fs == "zfs" || m.fs == "bcachefs"
}

/// What a mount is, going by its file system and place alone.
fn kind_of(m: &Mount) -> Kind {
    let fs = m.fs.as_str();
    if NETWORK.contains(&fs) {
        Kind::Network
    } else if PHONE.contains(&fs) {
        Kind::Phone
    } else if fs == "iso9660" || m.source.starts_with("/dev/sr") {
        Kind::Optical
    } else if on_block_device(m) {
        if under_any(&m.point, &["/media", "/run/media"]) {
            Kind::Removable
        } else {
            Kind::Disk
        }
    } else {
        Kind::Other
    }
}

/// The mounts that show, sorted by mount point.
pub(crate) fn shown_mounts(mounts: &[Mount], viewer: &Viewer) -> Vec<Shown> {
    // Of several mounts on one point only the last, the one on top, is there.
    let top: Vec<&Mount> = mounts
        .iter()
        .enumerate()
        .filter(|(i, m)| !mounts[i + 1..].iter().any(|later| later.point == m.point))
        .map(|(_, m)| m)
        .collect();
    // The volume the home folder is on: the deepest mount point holding it.
    let home_volume = top
        .iter()
        .filter(|m| !viewer.home.is_empty() && m.point != "/" && within(&viewer.home, &m.point))
        .max_by_key(|m| m.point.len())
        .map(|m| m.point.clone());

    let mut out: Vec<Shown> = Vec::new();
    let mut seen: Vec<(&str, &str)> = Vec::new();
    // `/` and the home volume first, so a second mount of either is the one left out.
    let rank = |m: &Mount| if m.point == "/" { 0 } else if Some(&m.point) == home_volume.as_ref() { 1 } else { 2 };
    let mut ordered = top.clone();
    ordered.sort_by_key(|m| rank(m));
    for m in ordered {
        let always = rank(m) < 2;
        if !always && !shows(m, viewer) {
            continue;
        }
        // The same file system (or subvolume) mounted twice is one device.
        // Network and FUSE mounts share anonymous device numbers too rarely
        // to matter, and each of theirs is its own thing.
        if on_block_device(m) {
            let key = (m.dev.as_str(), m.root.as_str());
            if seen.contains(&key) {
                continue;
            }
            seen.push(key);
        }
        let kind = if always && !matches!(kind_of(m), Kind::Network) { Kind::Disk } else { kind_of(m) };
        out.push(Shown { point: m.point.clone(), fs: m.fs.clone(), source: m.source.clone(), kind, label: String::new(), system: always });
    }
    out.sort_by(|a, b| a.point.cmp(&b.point));
    out
}

/// The rules for every mount but `/` and the home volume.
fn shows(m: &Mount, viewer: &Viewer) -> bool {
    let fs = m.fs.as_str();
    if PSEUDO.contains(&fs) || is_appimage(m) || in_dot_folder(&m.point) {
        return false;
    }
    let user_place = user_place(&m.point, viewer);
    // What's under the viewer's own home is theirs, wherever the home is
    // (`/var/home/ann` on an image-based system, a service's under `/var/lib`).
    let in_home = !viewer.home.is_empty() && viewer.home != "/" && m.point != viewer.home && within(&m.point, &viewer.home);
    if under_any(&m.point, SYSTEM) && !in_home && !USER_UNDER_SYSTEM.iter().any(|d| m.point != *d && within(&m.point, d)) {
        return false;
    }
    if NETWORK.contains(&fs) {
        return true;
    }
    if is_fuse(fs) && fs != "fuseblk" && !on_block_device(m) {
        // sshfs in ~/remote is a drive; a program's FUSE mount elsewhere isn't.
        return user_place;
    }
    if on_block_device(m) {
        if !whole(m) {
            return false;
        }
        // A loop device is a file dressed as a disk: a snap or a container
        // image, unless the user mounted it where drives go.
        if m.source.starts_with("/dev/loop") {
            return user_place;
        }
        return true;
    }
    // An unknown kind of file system with no device behind it.
    user_place
}

/// `%41`-style escapes in a GVfs mount's name.
fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 3 <= b.len() {
            if let Some(v) = std::str::from_utf8(&b[i + 1..i + 3]).ok().and_then(|h| u8::from_str_radix(h, 16).ok()) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// The rows for GVfs's mounts (smb shares, MTP phones, sftp…), which aren't
/// kernel mounts but folders of one FUSE mount, `dir` (`/run/user/<uid>/gvfs`).
/// A folder's name is the mount's spec: `smb-share:server=nas,share=media`.
pub(crate) fn gvfs_rows(dir: &str, names: &[String]) -> Vec<Shown> {
    let mut out: Vec<Shown> = names
        .iter()
        .filter(|n| !n.is_empty() && !n.contains('/') && *n != "." && *n != "..")
        .map(|name| {
            let (scheme, rest) = name.split_once(':').unwrap_or((name.as_str(), ""));
            let get = |key: &str| {
                rest.split(',').find_map(|kv| kv.split_once('=').filter(|(k, _)| *k == key).map(|(_, v)| percent_decode(v)))
            };
            let host = get("host").or_else(|| get("server"));
            let kind = match scheme {
                "mtp" | "gphoto2" | "afc" => Kind::Phone,
                "cdda" => Kind::Optical,
                "smb-share" | "smb-server" | "sftp" | "ftp" | "ftps" | "ftpis" | "dav" | "davs" | "dav+sd" | "davs+sd" | "nfs"
                | "afp-volume" | "afp-server" | "google-drive" | "onedrive" => Kind::Network,
                _ => Kind::Other,
            };
            let label = match (scheme, host, get("share").or_else(|| get("volume"))) {
                ("smb-share" | "afp-volume", Some(h), Some(share)) => format!("{share} on {h}"),
                // A phone's host is its USB name: `SAMSUNG_SAMSUNG_Android_R58M…`.
                ("mtp" | "gphoto2" | "afc", Some(h), _) => h.replace('_', " ").trim().to_string(),
                ("google-drive" | "onedrive", Some(h), _) => get("user").map(|u| format!("{u}@{h}")).unwrap_or(h),
                (_, Some(h), _) => h,
                _ => percent_decode(name),
            };
            Shown { point: format!("{}/{}", dir.trim_end_matches('/'), name), fs: scheme.to_string(), source: name.clone(), kind, label, system: false }
        })
        .collect();
    out.sort_by(|a, b| a.point.cmp(&b.point));
    out
}

/// A label or device name as text to show: it's user data (a stick's label,
/// a share's name), so control characters and the marks that reorder text
/// (bidi overrides and isolates) are dropped, and it's kept to a line.
pub(crate) fn display_text(s: &str) -> String {
    let cleaned: String = s
        .chars()
        .filter(|c| !c.is_control() && !matches!(*c, '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}' | '\u{200E}' | '\u{200F}' | '\u{061C}' | '\u{FEFF}' | '\u{2028}' | '\u{2029}'))
        .take(120)
        .collect();
    cleaned.trim().to_string()
}

#[cfg(test)]
#[path = "mounts_tests.rs"]
mod tests;
