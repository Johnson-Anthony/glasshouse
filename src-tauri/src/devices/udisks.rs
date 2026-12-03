//! UDisks2, the service every Linux desktop mounts drives through, over
//! the system bus: what it knows about the block devices (labels, which
//! drive each is on, the volumes that aren't mounted), and Mount, Unmount,
//! Eject and Power Off. Calls go straight to the bus: no shell and no helper
//! program ever sees a label or a device name. udisks2 itself asks polkit
//! whether the user may (a password prompt for an internal disk, if a
//! polkit agent is running).
//!
//! What to list and what an Eject does are pure functions over a snapshot
//! (`rows`, `eject_plan`), tested in `udisks_tests.rs`.

use std::collections::HashMap;
use std::path::Path;
use std::time::Duration;

use zbus::blocking::Connection;
use zbus::zvariant::{OwnedValue, Value};

use super::mounts::{display_text, within, Kind, Shown};
use crate::commands::system::Drive;

const SERVICE: &str = "org.freedesktop.UDisks2";
const ROOT: &str = "/org/freedesktop/UDisks2";
/// Every block device's object is `<this><name>`.
pub(crate) const BLOCKS: &str = "/org/freedesktop/UDisks2/block_devices/";
const IF_BLOCK: &str = "org.freedesktop.UDisks2.Block";
const IF_FS: &str = "org.freedesktop.UDisks2.Filesystem";
const IF_DRIVE: &str = "org.freedesktop.UDisks2.Drive";
const IF_LOOP: &str = "org.freedesktop.UDisks2.Loop";

/// How long udisks2 gets to answer a question about what there is. Mount
/// and the rest wait as long as they take (a password prompt may be up).
const LIST_WITHIN: Duration = Duration::from_secs(3);

/// One block device, as far as the list and Eject need it.
#[derive(Debug, Clone, Default, PartialEq)]
pub(crate) struct Block {
    /// Its object path, which is the row's id.
    pub path: String,
    /// `/dev/sdb1`
    pub device: String,
    pub label: String,
    /// "filesystem", "crypto", "raid", "other" or "".
    pub usage: String,
    pub fs: String,
    pub size: u64,
    /// The drive's object path, `/` for none (a loop device, a mapped one).
    pub drive: String,
    /// udev marked it as not for showing (an EFI or recovery partition).
    pub ignore: bool,
    pub is_loop: bool,
    /// None when it holds no file system udisks2 can mount.
    pub mount_points: Option<Vec<String>>,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub(crate) struct DriveInfo {
    pub path: String,
    pub removable: bool,
    pub media_removable: bool,
    pub ejectable: bool,
    pub can_power_off: bool,
    pub optical: bool,
    /// "usb", "sdio", "ieee1394" or "".
    pub bus: String,
}

impl DriveInfo {
    /// A drive, or its medium, that's made to be taken out.
    fn comes_out(&self) -> bool {
        self.removable || self.media_removable || matches!(self.bus.as_str(), "usb" | "ieee1394" | "sdio")
    }
}

#[derive(Debug, Clone, Default, PartialEq)]
pub(crate) struct Snapshot {
    pub blocks: Vec<Block>,
    pub drives: Vec<DriveInfo>,
}

impl Snapshot {
    fn drive_of(&self, b: &Block) -> Option<&DriveInfo> {
        self.drives.iter().find(|d| d.path == b.drive)
    }

    fn mounted_at(&self, point: &str) -> Option<&Block> {
        self.blocks.iter().find(|b| b.mount_points.as_ref().is_some_and(|m| m.iter().any(|p| p == point)))
    }

    /// Whether everything mounted from `b`'s drive is one of the rows on
    /// show that can be unmounted: a drive that also holds `/`, the home
    /// folder or `/boot/efi` isn't one to eject.
    fn drive_is_free(&self, b: &Block, shown: &[Shown]) -> bool {
        self.blocks.iter().filter(|o| o.drive == b.drive).flat_map(|o| o.mount_points.iter().flatten()).all(|p| shown.iter().any(|s| s.point == *p && !s.system))
    }

    fn can_eject(&self, b: &Block, shown: &[Shown]) -> bool {
        self.drive_of(b).is_some_and(|d| d.comes_out() && (d.ejectable || d.can_power_off)) && self.drive_is_free(b, shown)
    }

    fn kind(&self, b: &Block, fallback: Kind) -> Kind {
        match self.drive_of(b) {
            Some(d) if d.optical => Kind::Optical,
            Some(d) if d.comes_out() => Kind::Removable,
            Some(_) => Kind::Disk,
            None if b.is_loop && fallback == Kind::Disk => Kind::Removable,
            None => fallback,
        }
    }
}

/// Whether `id` could be a block device's object path: the prefix and a
/// name of letters, digits and `_` (how udisks2 encodes every device name).
/// Checked before an id from the page goes anywhere.
pub(crate) fn valid_block_path(id: &str) -> bool {
    id.strip_prefix(BLOCKS).is_some_and(|name| !name.is_empty() && name.len() <= 255 && name.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_'))
}

/// The sidebar's rows: the mounts that show, each with what udisks2 knows
/// about its device, then the volumes it could mount. Without udisks2
/// (`snap` is None) the mounts alone, with nothing to mount, unmount or eject.
/// `label_of` gives a label for a device (`/dev/sdb1`) udisks2 has none for.
pub(crate) fn rows(shown: &[Shown], snap: Option<&Snapshot>, label_of: &dyn Fn(&str) -> String) -> Vec<Drive> {
    let mut out = Vec::new();
    for s in shown {
        let block = snap.and_then(|sn| sn.mounted_at(&s.point).map(|b| (sn, b)));
        let mut label = block.map(|(_, b)| b.label.clone()).unwrap_or_default();
        if label.is_empty() {
            label = if s.label.is_empty() && s.source.starts_with("/dev/") { label_of(&s.source) } else { s.label.clone() };
        }
        out.push(Drive {
            letter: s.point.clone(),
            label: display_text(&label),
            total: 0,
            free: 0,
            fs: s.fs.clone(),
            id: block.map(|(_, b)| b.path.clone()).unwrap_or_else(|| format!("mount:{}", s.point)),
            kind: block.map_or(s.kind, |(sn, b)| if s.system { s.kind } else { sn.kind(b, s.kind) }).as_str().to_string(),
            mounted: true,
            can_mount: false,
            can_unmount: block.is_some() && !s.system,
            can_eject: block.is_some_and(|(sn, b)| !s.system && sn.can_eject(b, shown)),
        });
    }
    let Some(sn) = snap else { return out };
    let mut unmounted: Vec<&Block> = sn
        .blocks
        .iter()
        .filter(|b| b.usage == "filesystem" && b.mount_points.as_ref().is_some_and(Vec::is_empty) && !b.ignore && b.size > 0)
        .filter(|b| !b.device.starts_with("/dev/zram") && !b.device.starts_with("/dev/ram"))
        .collect();
    unmounted.sort_by(|a, b| (a.label.as_str(), a.device.as_str()).cmp(&(b.label.as_str(), b.device.as_str())));
    for b in unmounted {
        out.push(Drive {
            letter: String::new(),
            label: display_text(&b.label),
            total: b.size,
            free: 0,
            fs: b.fs.clone(),
            id: b.path.clone(),
            kind: sn.kind(b, Kind::Disk).as_str().to_string(),
            mounted: false,
            can_mount: true,
            can_unmount: false,
            can_eject: sn.can_eject(b, shown),
        });
    }
    out
}

/// What Eject does to a drive once nothing on it is mounted.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum After {
    /// Open the tray, or let go of the medium.
    Eject,
    /// Cut a USB drive's power, so it's safe to pull.
    PowerOff,
}

#[derive(Debug, Clone, PartialEq)]
pub(crate) struct EjectPlan {
    /// The block devices to unmount first, each with its mount point.
    pub unmount: Vec<(String, String)>,
    pub drive: String,
    pub then: After,
}

/// How to eject the drive that block `id` is on; None when it isn't one to
/// eject (an internal disk, a drive the system is running from, no drive).
/// An optical drive ejects its disc, powered or not; a drive that can be
/// powered off is, as "Safely Remove" does elsewhere; any other ejects.
pub(crate) fn eject_plan(snap: &Snapshot, id: &str, shown: &[Shown]) -> Option<EjectPlan> {
    let block = snap.blocks.iter().find(|b| b.path == id)?;
    let drive = snap.drive_of(block)?;
    if !snap.can_eject(block, shown) {
        return None;
    }
    let unmount = snap
        .blocks
        .iter()
        .filter(|b| b.drive == drive.path)
        .flat_map(|b| b.mount_points.iter().flatten().map(move |p| (b.path.clone(), p.clone())))
        .collect();
    let then = if drive.optical || !drive.can_power_off { After::Eject } else { After::PowerOff };
    Some(EjectPlan { unmount, drive: drive.path.clone(), then })
}

/// Why udisks2 refused.
#[derive(Debug, Clone, PartialEq)]
pub(crate) enum OpError {
    /// polkit said no: the prompt was cancelled, there's no agent to ask
    /// through, or the user isn't allowed.
    NotAuthorized(String),
    /// Something has files open on it.
    Busy(String),
    AlreadyMounted,
    NotMounted,
    Failed(String),
}

/// A D-Bus error from udisks2, by its name.
pub(crate) fn classify(name: &str, message: &str) -> OpError {
    let detail = format!("{name}: {message}");
    match name.strip_prefix("org.freedesktop.UDisks2.Error.") {
        Some("NotAuthorized" | "NotAuthorizedCanObtain" | "NotAuthorizedDismissed") => OpError::NotAuthorized(detail),
        Some("DeviceBusy") => OpError::Busy(detail),
        Some("AlreadyMounted") => OpError::AlreadyMounted,
        Some("NotMounted") => OpError::NotMounted,
        // Older udisks2 reports a busy target as a plain failure.
        Some("Failed") if message.contains("target is busy") || message.contains("device is busy") => OpError::Busy(detail),
        _ => OpError::Failed(detail),
    }
}

fn op_error(e: zbus::Error) -> OpError {
    match e {
        zbus::Error::MethodError(name, message, _) => classify(name.as_str(), message.as_deref().unwrap_or("")),
        other => OpError::Failed(other.to_string()),
    }
}

fn bus(answer_within: Option<Duration>) -> zbus::Result<Connection> {
    let mut b = zbus::blocking::connection::Builder::system()?;
    if let Some(t) = answer_within {
        b = b.method_timeout(t);
    }
    b.build()
}

type Props = HashMap<String, OwnedValue>;

fn text(p: &Props, key: &str) -> String {
    p.get(key).and_then(|v| v.downcast_ref::<&str>().ok()).unwrap_or_default().to_string()
}

fn flag(p: &Props, key: &str) -> bool {
    p.get(key).and_then(|v| v.downcast_ref::<bool>().ok()).unwrap_or(false)
}

fn object(p: &Props, key: &str) -> String {
    p.get(key).and_then(|v| v.downcast_ref::<zbus::zvariant::ObjectPath<'_>>().ok()).map(|o| o.to_string()).unwrap_or_else(|| "/".into())
}

/// A path udisks2 sends as bytes with a NUL at the end.
fn path_text(bytes: &[u8]) -> String {
    String::from_utf8_lossy(bytes.split(|c| *c == 0).next().unwrap_or_default()).into_owned()
}

/// Everything udisks2 manages, in one call; None when it isn't there or
/// doesn't answer in time.
pub(crate) fn snapshot() -> Option<Snapshot> {
    let conn = bus(Some(LIST_WITHIN)).ok()?;
    let objects = zbus::blocking::fdo::ObjectManagerProxy::builder(&conn)
        .destination(SERVICE)
        .ok()?
        .path(ROOT)
        .ok()?
        .build()
        .ok()?
        .get_managed_objects()
        .map_err(|e| log::debug!("udisks2 didn't answer: {e}"))
        .ok()?;
    let mut snap = Snapshot::default();
    for (path, interfaces) in &objects {
        let get = |name: &str| interfaces.iter().find(|(k, _)| k.as_str() == name).map(|(_, v)| v);
        if let Some(p) = get(IF_BLOCK) {
            let device = p.get("Device").and_then(|v| v.try_clone().ok()).and_then(|v| Vec::<u8>::try_from(v).ok()).unwrap_or_default();
            let mount_points = get(IF_FS).map(|fs| {
                let raw = fs.get("MountPoints").and_then(|v| v.try_clone().ok()).and_then(|v| Vec::<Vec<u8>>::try_from(v).ok());
                raw.unwrap_or_default().iter().map(|b| path_text(b)).collect()
            });
            snap.blocks.push(Block {
                path: path.to_string(),
                device: path_text(&device),
                label: text(p, "IdLabel"),
                usage: text(p, "IdUsage"),
                fs: text(p, "IdType"),
                size: p.get("Size").and_then(|v| v.downcast_ref::<u64>().ok()).unwrap_or(0),
                drive: object(p, "Drive"),
                ignore: flag(p, "HintIgnore"),
                is_loop: get(IF_LOOP).is_some(),
                mount_points,
            });
        }
        if let Some(p) = get(IF_DRIVE) {
            snap.drives.push(DriveInfo {
                path: path.to_string(),
                removable: flag(p, "Removable"),
                media_removable: flag(p, "MediaRemovable"),
                ejectable: flag(p, "Ejectable"),
                can_power_off: flag(p, "CanPowerOff"),
                optical: flag(p, "Optical"),
                bus: text(p, "ConnectionBus"),
            });
        }
    }
    snap.blocks.sort_by(|a, b| a.path.cmp(&b.path));
    Some(snap)
}

/// One method on one udisks2 object, with an empty options dictionary.
fn call(path: &str, interface: &str, method: &str) -> Result<zbus::Message, OpError> {
    let conn = bus(None).map_err(|e| OpError::Failed(format!("no system bus: {e}")))?;
    let options: HashMap<&str, Value<'_>> = HashMap::new();
    conn.call_method(Some(SERVICE), path, Some(interface), method, &(options,)).map_err(op_error)
}

/// Mounts block device `id`'s file system where udisks2 puts it
/// (`/run/media/<user>/<label>`); the mount point.
pub(crate) fn mount(id: &str) -> Result<String, OpError> {
    let reply = call(id, IF_FS, "Mount")?;
    reply.body().deserialize::<String>().map_err(|e| OpError::Failed(e.to_string()))
}

pub(crate) fn unmount(id: &str) -> Result<(), OpError> {
    call(id, IF_FS, "Unmount").map(drop)
}

pub(crate) fn finish(drive: &str, then: After) -> Result<(), OpError> {
    let method = match then {
        After::Eject => "Eject",
        After::PowerOff => "PowerOff",
    };
    call(drive, IF_DRIVE, method).map(drop)
}

/// The programs with their working folder, or a file open, on the volume
/// mounted at `point`: what an unmount that fails as "busy" is waiting for.
/// Read from `proc` (`/proc`), so only the user's own processes are seen.
/// At most three names, each once.
pub(crate) fn apps_using(proc: &Path, point: &str) -> Vec<String> {
    let mut names: Vec<String> = Vec::new();
    let Ok(entries) = std::fs::read_dir(proc) else { return names };
    let on_it = |link: &Path| std::fs::read_link(link).is_ok_and(|t| within(&t.to_string_lossy(), point));
    for entry in entries.flatten().take(8192) {
        let dir = entry.path();
        if !entry.file_name().to_string_lossy().bytes().all(|c| c.is_ascii_digit()) {
            continue;
        }
        let uses = on_it(&dir.join("cwd"))
            || std::fs::read_dir(dir.join("fd")).is_ok_and(|fds| fds.flatten().take(1024).any(|fd| on_it(&fd.path())));
        if !uses {
            continue;
        }
        let name = display_text(std::fs::read_to_string(dir.join("comm")).unwrap_or_default().trim());
        if !name.is_empty() && !names.contains(&name) {
            names.push(name);
            if names.len() == 3 {
                break;
            }
        }
    }
    names
}

#[cfg(test)]
#[path = "udisks_tests.rs"]
mod tests;
