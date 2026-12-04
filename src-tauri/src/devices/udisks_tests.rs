//! The rows and the Eject plan from a made-up udisks2 snapshot.

use super::*;
use crate::commands::testing::temp_dir;

fn block(name: &str, label: &str, drive: &str, mounts: Option<&[&str]>) -> Block {
    Block {
        path: format!("{BLOCKS}{name}"),
        device: format!("/dev/{name}"),
        label: label.into(),
        usage: if mounts.is_some() { "filesystem".into() } else { "other".into() },
        fs: "ext4".into(),
        size: 32_000_000_000,
        drive: drive.into(),
        ignore: false,
        is_loop: false,
        mount_points: mounts.map(|m| m.iter().map(|p| p.to_string()).collect()),
    }
}

fn shown(point: &str, kind: Kind, system: bool) -> Shown {
    Shown { point: point.into(), fs: "ext4".into(), source: format!("/dev/x{}", point.len()), kind, label: String::new(), system }
}

const NVME: &str = "/org/freedesktop/UDisks2/drives/nvme";
const STICK: &str = "/org/freedesktop/UDisks2/drives/stick";
const DVD: &str = "/org/freedesktop/UDisks2/drives/dvd";
const SSD: &str = "/org/freedesktop/UDisks2/drives/ssd";
const READER: &str = "/org/freedesktop/UDisks2/drives/reader";

/// A laptop: an internal disk (root, EFI, a data partition, an unmounted
/// Windows partition, swap), a USB stick with one partition mounted and one
/// not, a DVD, a disc image on a loop device, an external SSD that holds
/// `/home` and a backup partition, and a card in a built-in reader.
fn laptop() -> Snapshot {
    let usb = |path: &str| DriveInfo { path: path.into(), removable: true, ejectable: true, can_power_off: true, bus: "usb".into(), ..Default::default() };
    Snapshot {
        blocks: vec![
            block("nvme0n1p6", "root", NVME, Some(&["/"])),
            Block { ignore: true, ..block("nvme0n1p1", "EFI", NVME, Some(&["/boot/efi"])) },
            block("nvme0n1p8", "", NVME, Some(&["/mnt/data"])),
            Block { fs: "ntfs".into(), ..block("nvme0n1p3", "Windows", NVME, Some(&[])) },
            block("nvme0n1p5", "", NVME, None),
            Block { ignore: true, ..block("nvme0n1p4", "Recovery", NVME, Some(&[])) },
            block("sdb1", "USB\u{202E} STICK", STICK, Some(&["/run/media/ann/USB STICK"])),
            block("sdb2", "DATA", STICK, Some(&[])),
            block("sr0", "Film", DVD, Some(&["/media/cdrom0"])),
            Block { is_loop: true, ..block("loop8", "Ubuntu", "/", Some(&["/run/media/ann/Ubuntu"])) },
            Block { is_loop: true, size: 0, ..block("loop0", "", "/", None) },
            block("sdc1", "home", SSD, Some(&["/home"])),
            block("sdc2", "Backup", SSD, Some(&["/media/ann/Backup"])),
            block("mmcblk0p1", "CARD", READER, Some(&["/run/media/ann/CARD"])),
            Block { device: "/dev/zram0".into(), ..block("zram0", "", "/", Some(&[])) },
        ],
        drives: vec![
            DriveInfo { path: NVME.into(), ..Default::default() },
            usb(STICK),
            DriveInfo { path: DVD.into(), media_removable: true, ejectable: true, optical: true, ..Default::default() },
            usb(SSD),
            DriveInfo { path: READER.into(), media_removable: true, bus: "sdio".into(), ..Default::default() },
        ],
    }
}

fn laptop_shown() -> Vec<Shown> {
    vec![
        shown("/", Kind::Disk, true),
        shown("/home", Kind::Disk, true),
        shown("/media/ann/Backup", Kind::Removable, false),
        shown("/media/cdrom0", Kind::Optical, false),
        shown("/mnt/data", Kind::Disk, false),
        Shown { fs: "nfs4".into(), source: "nas:/export".into(), ..shown("/mnt/nas", Kind::Network, false) },
        shown("/run/media/ann/CARD", Kind::Removable, false),
        shown("/run/media/ann/USB STICK", Kind::Removable, false),
        shown("/run/media/ann/Ubuntu", Kind::Disk, false),
    ]
}

fn row<'a>(rows: &'a [Drive], label: &str) -> &'a Drive {
    rows.iter().find(|r| r.label == label).unwrap_or_else(|| panic!("no row {label:?}"))
}

/// `(mounted, mount, unmount, eject)`
fn can(d: &Drive) -> (bool, bool, bool, bool) {
    (d.mounted, d.can_mount, d.can_unmount, d.can_eject)
}

#[test]
fn rows_carry_what_each_device_can_do() {
    let rows = rows(&laptop_shown(), Some(&laptop()), &|_| String::new());
    // The root and the home volume: never unmounted or ejected from here,
    // even with the home volume on a USB disk.
    assert_eq!(can(row(&rows, "root")), (true, false, false, false));
    assert_eq!(can(row(&rows, "home")), (true, false, false, false));
    assert_eq!(row(&rows, "home").kind, "disk");
    // A partition beside it on that disk unmounts, but the disk stays.
    assert_eq!(can(row(&rows, "Backup")), (true, false, true, false));
    // An internal data partition unmounts (udisks2 asks for a password).
    let data = rows.iter().find(|r| r.letter == "/mnt/data").unwrap();
    assert_eq!((can(data), data.kind.as_str(), data.id.as_str()), ((true, false, true, false), "disk", "/org/freedesktop/UDisks2/block_devices/nvme0n1p8"));
    // A stick: unmount or eject; its other partition mounts, and ejects the stick too.
    assert_eq!((can(row(&rows, "USB STICK")), row(&rows, "USB STICK").kind.as_str()), ((true, false, true, true), "removable"));
    assert_eq!(can(row(&rows, "DATA")), (false, true, false, true));
    assert_eq!((row(&rows, "DATA").letter.as_str(), row(&rows, "DATA").total), ("", 32_000_000_000));
    assert_eq!((can(row(&rows, "Film")), row(&rows, "Film").kind.as_str()), ((true, false, true, true), "optical"));
    // A disc image and a card in a built-in reader unmount; there's nothing to eject.
    assert_eq!((can(row(&rows, "Ubuntu")), row(&rows, "Ubuntu").kind.as_str()), ((true, false, true, false), "removable"));
    assert_eq!((can(row(&rows, "CARD")), row(&rows, "CARD").kind.as_str()), ((true, false, true, false), "removable"));
    // The other system's partition can be mounted; it's on the internal disk.
    assert_eq!((can(row(&rows, "Windows")), row(&rows, "Windows").kind.as_str(), row(&rows, "Windows").fs.as_str()), ((false, true, false, false), "disk", "ntfs"));
    // A share isn't udisks2's to unmount.
    let nas = rows.iter().find(|r| r.letter == "/mnt/nas").unwrap();
    assert_eq!((can(nas), nas.id.as_str(), nas.kind.as_str()), ((true, false, false, false), "mount:/mnt/nas", "network"));
}

#[test]
fn rows_leave_out_what_is_not_a_volume_to_mount() {
    let rows = rows(&laptop_shown(), Some(&laptop()), &|_| String::new());
    // Mounted rows in the list's order, then the unmounted ones by label.
    let unmounted: Vec<&str> = rows.iter().filter(|r| !r.mounted).map(|r| r.label.as_str()).collect();
    assert_eq!(unmounted, ["DATA", "Windows"]); // not swap, Recovery (ignored), zram0, an empty loop device or the mounted EFI partition
    assert_eq!(rows.iter().filter(|r| r.mounted).count(), laptop_shown().len());
    assert!(rows.iter().all(|r| !r.letter.starts_with("/boot")));
}

#[test]
fn a_label_is_cleaned_and_a_missing_one_comes_from_the_fallback() {
    let rows = rows(&laptop_shown(), Some(&laptop()), &|dev| format!("label of {dev}"));
    assert!(rows.iter().any(|r| r.label == "USB STICK")); // the override mark is gone
    let data = rows.iter().find(|r| r.letter == "/mnt/data").unwrap();
    assert_eq!(data.label, "label of /dev/x9");
    // A share has no device to look a label up for.
    assert_eq!(rows.iter().find(|r| r.letter == "/mnt/nas").unwrap().label, "");
}

#[test]
fn without_udisks_the_mounts_show_and_nothing_can_be_done_to_them() {
    let rows = rows(&laptop_shown(), None, &|_| "L".into());
    assert_eq!(rows.len(), laptop_shown().len());
    assert!(rows.iter().all(|r| r.mounted && !r.can_mount && !r.can_unmount && !r.can_eject && r.id == format!("mount:{}", r.letter)));
    assert_eq!(rows.iter().find(|r| r.letter == "/media/cdrom0").unwrap().kind, "optical");
}

#[test]
fn eject_unmounts_the_whole_drive_then_powers_it_off_or_opens_the_tray() {
    let (snap, shown) = (laptop(), laptop_shown());
    let id = |name: &str| format!("{BLOCKS}{name}");
    let stick = eject_plan(&snap, &id("sdb1"), &shown).unwrap();
    assert_eq!(stick, EjectPlan { unmount: vec![(id("sdb1"), "/run/media/ann/USB STICK".into())], drive: STICK.into(), then: After::PowerOff });
    // From the stick's unmounted partition: the same.
    assert_eq!(eject_plan(&snap, &id("sdb2"), &shown), Some(stick));
    assert_eq!(eject_plan(&snap, &id("sr0"), &shown).map(|p| (p.unmount.len(), p.then)), Some((1, After::Eject)));
    // Not: an internal disk, a disk the home folder is on, a loop device, a
    // built-in reader, or an id udisks2 doesn't have.
    for name in ["nvme0n1p8", "nvme0n1p3", "sdc2", "loop8", "mmcblk0p1", "nope"] {
        assert_eq!(eject_plan(&snap, &id(name), &shown), None, "{name}");
    }
}

#[test]
fn a_drive_with_a_mount_that_is_not_on_show_is_not_ejected() {
    // The stick's second partition is mounted somewhere the list leaves out.
    let mut snap = laptop();
    snap.blocks.iter_mut().find(|b| b.device == "/dev/sdb2").unwrap().mount_points = Some(vec!["/var/lib/thing".into()]);
    assert_eq!(eject_plan(&snap, &format!("{BLOCKS}sdb1"), &laptop_shown()), None);
    assert!(!row(&rows(&laptop_shown(), Some(&snap), &|_| String::new()), "USB STICK").can_eject);
}

#[test]
fn only_a_block_device_path_is_an_id() {
    assert!(valid_block_path("/org/freedesktop/UDisks2/block_devices/sdb1"));
    assert!(valid_block_path("/org/freedesktop/UDisks2/block_devices/dm_2d0"));
    for bad in [
        "",
        "/org/freedesktop/UDisks2/block_devices/",
        "/org/freedesktop/UDisks2/block_devices/sdb1/x",
        "/org/freedesktop/UDisks2/block_devices/sd b1",
        "/org/freedesktop/UDisks2/block_devices/../drives/x",
        "/org/freedesktop/UDisks2/drives/stick",
        "/org/freedesktop/UDisks2/Manager",
        "mount:/mnt/nas",
        "sdb1; rm -rf ~",
    ] {
        assert!(!valid_block_path(bad), "{bad:?}");
    }
}

#[test]
fn udisks_errors_sort_into_why() {
    let e = |n: &str, m: &str| classify(&format!("org.freedesktop.UDisks2.Error.{n}"), m);
    assert!(matches!(e("NotAuthorizedDismissed", "x"), OpError::NotAuthorized(_)));
    assert!(matches!(e("NotAuthorizedCanObtain", "x"), OpError::NotAuthorized(_)));
    assert!(matches!(e("NotAuthorized", "x"), OpError::NotAuthorized(_)));
    assert_eq!(e("DeviceBusy", "Error unmounting /dev/sdb1: target is busy"), OpError::Busy("org.freedesktop.UDisks2.Error.DeviceBusy: Error unmounting /dev/sdb1: target is busy".into()));
    assert!(matches!(e("Failed", "umount: /mnt/x: target is busy."), OpError::Busy(_)));
    assert_eq!(e("AlreadyMounted", ""), OpError::AlreadyMounted);
    assert_eq!(e("NotMounted", ""), OpError::NotMounted);
    assert!(matches!(e("Failed", "wrong fs type"), OpError::Failed(_)));
    assert!(matches!(classify("org.freedesktop.DBus.Error.ServiceUnknown", "no udisks"), OpError::Failed(_)));
}

#[test]
fn the_programs_holding_a_volume_are_named() {
    let proc = temp_dir("proc-busy");
    let make = |pid: &str, comm: &str, cwd: &str, fds: &[&str]| {
        let dir = proc.join(pid);
        std::fs::create_dir_all(dir.join("fd")).unwrap();
        std::fs::write(dir.join("comm"), format!("{comm}\n")).unwrap();
        std::os::unix::fs::symlink(cwd, dir.join("cwd")).unwrap();
        for (i, fd) in fds.iter().enumerate() {
            std::os::unix::fs::symlink(fd, dir.join("fd").join(i.to_string())).unwrap();
        }
    };
    make("100", "bash", "/run/media/ann/STICK/photos", &[]);
    make("200", "vlc", "/home/ann", &["/dev/null", "/run/media/ann/STICK/film.mkv"]);
    make("300", "bash", "/run/media/ann/STICK", &[]);
    make("400", "editor", "/run/media/ann/STICKY", &["/run/media/ann/STICK2/x"]);
    std::fs::create_dir_all(proc.join("self")).unwrap();
    std::fs::write(proc.join("uptime"), "1").unwrap();
    let mut names = apps_using(&proc, "/run/media/ann/STICK");
    names.sort();
    assert_eq!(names, ["bash", "vlc"]);
    assert!(apps_using(&proc, "/mnt/other").is_empty());
    assert!(apps_using(&proc.join("missing"), "/").is_empty());
    let _ = std::fs::remove_dir_all(&proc);
}
