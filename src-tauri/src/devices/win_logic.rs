//! The decisions behind the Windows drive list and Eject, with no Windows in
//! them: which drive letters get Eject, how one is ejected, and what the
//! system's answers mean. `win32.rs` and `commands/drive_letters.rs` make the
//! calls and bring the numbers here, so this file is compiled on Windows and,
//! for its tests, on every platform.
//!
//! Every item here is used by the Windows code and by a test. One that only
//! a test uses is dead code on Windows, one that only Windows uses is dead
//! code in the Linux test build, and clippy fails on either.
//!
//! The numbers are the Windows SDK's: WinBase.h (drive types), winioctl.h
//! (bus types), Dbt.h (device changes), cfg.h and cfgmgr32.h (ejecting a
//! device) and winerror.h.

/// Why a drive wasn't ejected. The text is the system's own detail, for the
/// log and "Show details"; it isn't worded for the user.
#[derive(Debug)]
pub(crate) enum EjectError {
    /// Something still has it open.
    InUse(String),
    /// Not a drive that can be ejected.
    NotEjectable,
    Failed(String),
}

/// `E:\` (upper-cased) if `id` is exactly a drive root, a letter then `:\`;
/// `None` for anything else. The page's id goes through this before any
/// call, so nothing but a drive letter ever reaches a device path.
pub(crate) fn drive_root(id: &str) -> Option<String> {
    match id.as_bytes() {
        [letter, b':', b'\\'] if letter.is_ascii_alphabetic() => {
            Some(format!("{}:\\", letter.to_ascii_uppercase() as char))
        }
        _ => None,
    }
}

/// The path that opens a drive's volume: `\\.\E:` for `E:\`. Without the
/// last backslash it's the volume itself, not its top folder.
pub(crate) fn volume_path(root: &str) -> String {
    format!(r"\\.\{}", root.trim_end_matches('\\'))
}

/// A UTF-16 buffer's text up to its first NUL, or all of it without one.
pub(crate) fn text(buf: &[u16]) -> String {
    String::from_utf16_lossy(buf.split(|&c| c == 0).next().unwrap_or_default())
}

/// The strings in a list as cfgmgr32 writes one: each ends with a NUL, and
/// an empty one ends the list.
pub(crate) fn multi_sz(buf: &[u16]) -> impl Iterator<Item = &[u16]> {
    buf.split(|&c| c == 0).take_while(|s| !s.is_empty())
}

// GetDriveTypeW's results.
const DRIVE_REMOVABLE: u32 = 2;
const DRIVE_FIXED: u32 = 3;
const DRIVE_REMOTE: u32 = 4;
const DRIVE_CDROM: u32 = 5;

// STORAGE_BUS_TYPE.
const BUS_1394: u32 = 4;
const BUS_USB: u32 = 7;

/// A disk on one of these buses is plugged in and pulled out by hand: USB
/// and FireWire. SD and MMC aren't here. A card in a reader is a removable
/// drive whatever its bus, and a fixed disk on those two is storage soldered
/// into a tablet or a small laptop, often the system drive.
fn hot_plug(bus: Option<u32>) -> bool {
    matches!(bus, Some(BUS_USB | BUS_1394))
}

/// What the drive list says about a drive: its kind ("disk", "removable",
/// "optical", "network" or "other") and whether it gets Eject. `bus` is
/// asked only for a fixed disk, the one case it settles: an external hard
/// disk is a fixed disk on a hot-plug bus. `None` from it (the drive won't
/// say) leaves a plain disk with no Eject.
pub(crate) fn drive_kind(
    drive_type: u32,
    bus: impl FnOnce() -> Option<u32>,
) -> (&'static str, bool) {
    match drive_type {
        DRIVE_REMOVABLE => ("removable", true),
        DRIVE_CDROM => ("optical", true),
        DRIVE_REMOTE => ("network", false),
        DRIVE_FIXED => {
            if hot_plug(bus()) {
                ("removable", true)
            } else {
                ("disk", false)
            }
        }
        // A RAM disk, and the two "no such drive" answers.
        _ => ("other", false),
    }
}

// WM_DEVICECHANGE's events, and the device type in the header they carry.
const DBT_DEVICEARRIVAL: usize = 0x8000;
const DBT_DEVICEREMOVECOMPLETE: usize = 0x8004;
const DBT_DEVTYP_VOLUME: u32 = 2;

/// Whether a `WM_DEVICECHANGE` says a volume came or went: a drive plugged
/// in or taken away, or media put in a drive or out of it. `event` is the
/// message's wparam. `device_type` reads the type from the header the
/// lparam points to (`None` for no header); it's called only for an arrival
/// or a removal, because the other events' lparam is no such pointer.
pub(crate) fn volume_came_or_went(event: usize, device_type: impl FnOnce() -> Option<u32>) -> bool {
    matches!(event, DBT_DEVICEARRIVAL | DBT_DEVICEREMOVECOMPLETE)
        && device_type() == Some(DBT_DEVTYP_VOLUME)
}

/// How a drive is ejected.
#[derive(Debug, PartialEq)]
pub(crate) enum EjectPlan {
    /// Ask Windows to eject the device the disk hangs off, as Safely Remove
    /// Hardware does: a USB stick, an external disk.
    Device,
    /// Lock and dismount the volume, then have the drive let go of its
    /// media: a disc, a card in a built-in reader. The drive itself stays.
    Media,
    Neither,
}

/// Picks the way to eject a drive from its type. `bus` (the disk's bus) and
/// `removable_parent` (whether the device the disk hangs off can be
/// unplugged) are each asked only when the answer turns on them.
///
/// - An optical drive lets go of its disc, even an external one: Eject
///   opens the tray; it doesn't unplug the drive.
/// - A removable drive under a device that can be unplugged (a stick, an
///   external card reader) is unplugged whole, as Explorer does. Under one
///   that can't (a built-in reader), only the media goes: the reader ejected
///   as a device would be gone until the next restart.
/// - A fixed disk is ejected only on a hot-plug bus and under a device that
///   can be unplugged. `drive_kind` offers Eject by the same bus rule, so a
///   call for a drive the list never offered it on is refused here.
pub(crate) fn eject_plan(
    drive_type: u32,
    bus: impl FnOnce() -> Option<u32>,
    removable_parent: impl FnOnce() -> bool,
) -> EjectPlan {
    match drive_type {
        DRIVE_CDROM => EjectPlan::Media,
        DRIVE_REMOVABLE => {
            if removable_parent() {
                EjectPlan::Device
            } else {
                EjectPlan::Media
            }
        }
        DRIVE_FIXED => {
            if hot_plug(bus()) && removable_parent() {
                EjectPlan::Device
            } else {
                EjectPlan::Neither
            }
        }
        _ => EjectPlan::Neither,
    }
}

// CONFIGRET.
const CR_SUCCESS: u32 = 0;
const CR_REMOVE_VETOED: u32 = 0x17;

/// PNP_VETO_TYPE's names, by number.
const VETOES: [&str; 14] = [
    "PNP_VetoTypeUnknown",
    "PNP_VetoLegacyDevice",
    "PNP_VetoPendingClose",
    "PNP_VetoWindowsApp",
    "PNP_VetoWindowsService",
    "PNP_VetoOutstandingOpen",
    "PNP_VetoDevice",
    "PNP_VetoDriver",
    "PNP_VetoIllegalDeviceRequest",
    "PNP_VetoInsufficientPower",
    "PNP_VetoNonDisableable",
    "PNP_VetoLegacyDriver",
    "PNP_VetoInsufficientRights",
    "PNP_VetoAlreadyRemoved",
];
const VETO_NONE: i32 = 0;
const VETO_ILLEGAL_REQUEST: i32 = 8;
const VETO_INSUFFICIENT_POWER: i32 = 9;
const VETO_NON_DISABLEABLE: i32 = 10;
const VETO_INSUFFICIENT_RIGHTS: i32 = 12;
const VETO_ALREADY_REMOVED: i32 = 13;

/// What `CM_Request_Device_EjectW` answered: its return value, and the veto
/// type and name it filled in. Windows can return success and still name a
/// veto, so both are read. A veto by something holding the device (an app, a
/// service, a driver, an open handle) is "in use"; a device that doesn't
/// take the request isn't ejectable; one that's gone already is ejected.
pub(crate) fn device_eject_result(cr: u32, veto: i32, name: &str) -> Result<(), EjectError> {
    let detail = || {
        let veto_name = usize::try_from(veto)
            .ok()
            .and_then(|i| VETOES.get(i))
            .copied()
            .unwrap_or("an unknown veto");
        format!("CM_Request_Device_EjectW: CONFIGRET {cr:#x}, {veto_name} ({veto}), \"{name}\"")
    };
    match veto {
        VETO_NONE if cr == CR_SUCCESS => Ok(()),
        VETO_NONE if cr != CR_REMOVE_VETOED => Err(EjectError::Failed(detail())),
        VETO_ALREADY_REMOVED => Ok(()),
        VETO_ILLEGAL_REQUEST | VETO_NON_DISABLEABLE => Err(EjectError::NotEjectable),
        VETO_INSUFFICIENT_POWER | VETO_INSUFFICIENT_RIGHTS => Err(EjectError::Failed(detail())),
        _ => Err(EjectError::InUse(detail())),
    }
}

// Win32 error codes.
const ERROR_ACCESS_DENIED: u32 = 5;
const ERROR_NOT_READY: u32 = 21;
const ERROR_SHARING_VIOLATION: u32 = 32;
const ERROR_LOCK_VIOLATION: u32 = 33;
const ERROR_BUSY: u32 = 170;
const ERROR_NO_MEDIA_IN_DRIVE: u32 = 1112;

/// Why a volume couldn't be locked.
#[derive(Debug, PartialEq)]
pub(crate) enum LockRefusal {
    /// Files are open on it. Asking again shortly can work: a scanner or an
    /// indexer lets go on its own.
    InUse,
    /// Nothing is in the drive, so there's no volume to protect.
    NoMedia,
    Other,
}

/// What a failed `FSCTL_LOCK_VOLUME` means, from its Win32 error code. A
/// file system refuses the lock with "access denied" while anything on the
/// volume is open.
pub(crate) fn lock_refusal(code: u32) -> LockRefusal {
    match code {
        ERROR_ACCESS_DENIED | ERROR_SHARING_VIOLATION | ERROR_LOCK_VIOLATION | ERROR_BUSY => {
            LockRefusal::InUse
        }
        ERROR_NOT_READY | ERROR_NO_MEDIA_IN_DRIVE => LockRefusal::NoMedia,
        _ => LockRefusal::Other,
    }
}

/// The result when a volume was locked and dismounted but its drive then
/// wouldn't let go of the media (`detail` says how). A disc that stays in is
/// a failure the user can see. A card or a stick has no tray to open:
/// dismounted with nothing open on it, it's safe to pull out, which is all
/// Eject means for one.
pub(crate) fn media_kept(drive_type: u32, detail: String) -> Result<(), EjectError> {
    if drive_type == DRIVE_CDROM {
        Err(EjectError::Failed(detail))
    } else {
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().collect()
    }

    /// Stands in for a question the decision mustn't need.
    fn unasked<T>() -> T {
        panic!("asked for something the answer doesn't turn on")
    }

    #[test]
    fn a_drive_root_is_a_letter_a_colon_and_a_backslash() {
        assert_eq!(drive_root("E:\\").as_deref(), Some("E:\\"));
        assert_eq!(drive_root("e:\\").as_deref(), Some("E:\\"));
        assert_eq!(drive_root("z:\\").as_deref(), Some("Z:\\"));
        for id in [
            "",
            "E:",
            "E",
            "E:/",
            "E:\\\\",
            "E:\\Users",
            " E:\\",
            "EE:\\",
            "1:\\",
            "é:\\",
            "\\\\server\\share",
            "\\\\.\\E:",
            "\\\\?\\E:\\",
            "/run/media/stick",
            "/org/freedesktop/UDisks2/block_devices/sdb1",
        ] {
            assert_eq!(drive_root(id), None, "{id:?}");
        }
    }

    #[test]
    fn a_volume_path_is_the_root_without_its_backslash() {
        assert_eq!(volume_path("E:\\"), "\\\\.\\E:");
        assert_eq!(volume_path("C:"), "\\\\.\\C:");
    }

    #[test]
    fn text_stops_at_the_first_nul() {
        assert_eq!(text(&wide("Backup\0\0\0")), "Backup");
        assert_eq!(text(&wide("STORAGE\\Volume\0left over")), "STORAGE\\Volume");
        assert_eq!(text(&wide("no end")), "no end");
        assert_eq!(text(&wide("\0")), "");
        assert_eq!(text(&[]), "");
    }

    #[test]
    fn a_list_ends_at_its_empty_string() {
        let strings = |s: &str| {
            multi_sz(&wide(s))
                .map(String::from_utf16_lossy)
                .collect::<Vec<_>>()
        };
        assert_eq!(
            strings("\\\\?\\usbstor#disk\0\\\\?\\scsi#disk\0\0"),
            ["\\\\?\\usbstor#disk", "\\\\?\\scsi#disk"]
        );
        assert_eq!(strings("one\0\0two\0\0"), ["one"]);
        // What cfgmgr32 writes for no interfaces, and a buffer cut short.
        assert!(strings("\0").is_empty());
        assert!(strings("").is_empty());
        assert_eq!(strings("one\0two"), ["one", "two"]);
    }

    #[test]
    fn removable_and_optical_drives_get_eject_without_asking_the_bus() {
        assert_eq!(drive_kind(DRIVE_REMOVABLE, unasked), ("removable", true));
        assert_eq!(drive_kind(DRIVE_CDROM, unasked), ("optical", true));
    }

    #[test]
    fn a_fixed_disk_gets_eject_only_on_a_hot_plug_bus() {
        assert_eq!(
            drive_kind(DRIVE_FIXED, || Some(BUS_USB)),
            ("removable", true)
        );
        assert_eq!(
            drive_kind(DRIVE_FIXED, || Some(BUS_1394)),
            ("removable", true)
        );
        // SCSI, ATA, RAID, SATA, NVMe and virtual disks, and a tablet's
        // built-in eMMC (SD is 12, MMC 13).
        for bus in [0, 1, 3, 8, 11, 12, 13, 14, 15, 16, 17] {
            assert_eq!(
                drive_kind(DRIVE_FIXED, || Some(bus)),
                ("disk", false),
                "bus {bus}"
            );
        }
        // The drive wouldn't say.
        assert_eq!(drive_kind(DRIVE_FIXED, || None), ("disk", false));
    }

    #[test]
    fn network_drives_and_ram_disks_get_no_eject() {
        assert_eq!(drive_kind(DRIVE_REMOTE, unasked), ("network", false));
        // DRIVE_RAMDISK, DRIVE_UNKNOWN, DRIVE_NO_ROOT_DIR, and a number
        // Windows doesn't use.
        for drive_type in [6, 0, 1, 99] {
            assert_eq!(
                drive_kind(drive_type, unasked),
                ("other", false),
                "type {drive_type}"
            );
        }
    }

    #[test]
    fn a_volume_arriving_or_removed_is_a_change() {
        assert!(volume_came_or_went(DBT_DEVICEARRIVAL, || Some(
            DBT_DEVTYP_VOLUME
        )));
        assert!(volume_came_or_went(DBT_DEVICEREMOVECOMPLETE, || Some(
            DBT_DEVTYP_VOLUME
        )));
    }

    #[test]
    fn other_devices_arriving_are_not() {
        // DBT_DEVTYP_OEM, PORT, DEVICEINTERFACE, HANDLE.
        for device_type in [0, 3, 5, 6] {
            for event in [DBT_DEVICEARRIVAL, DBT_DEVICEREMOVECOMPLETE] {
                assert!(
                    !volume_came_or_went(event, || Some(device_type)),
                    "type {device_type}"
                );
            }
        }
        // No header came with it.
        assert!(!volume_came_or_went(DBT_DEVICEARRIVAL, || None));
    }

    #[test]
    fn other_events_never_read_the_header() {
        // DBT_DEVNODES_CHANGED, QUERYCHANGECONFIG, CONFIGCHANGED,
        // DEVICEQUERYREMOVE, QUERYREMOVEFAILED, REMOVEPENDING,
        // DEVICETYPESPECIFIC, CUSTOMEVENT, USERDEFINED, and nothing.
        for event in [
            0x0007, 0x0017, 0x0018, 0x8001, 0x8002, 0x8003, 0x8005, 0x8006, 0xFFFF, 0,
        ] {
            assert!(!volume_came_or_went(event, unasked), "event {event:#x}");
        }
    }

    #[test]
    fn an_optical_drive_lets_go_of_its_disc_whatever_it_hangs_off() {
        assert_eq!(eject_plan(DRIVE_CDROM, unasked, unasked), EjectPlan::Media);
    }

    #[test]
    fn a_removable_drive_is_unplugged_or_gives_up_its_media() {
        // A stick, an external reader: the bus doesn't matter.
        assert_eq!(
            eject_plan(DRIVE_REMOVABLE, unasked, || true),
            EjectPlan::Device
        );
        // A card in a built-in reader: the reader stays.
        assert_eq!(
            eject_plan(DRIVE_REMOVABLE, unasked, || false),
            EjectPlan::Media
        );
    }

    #[test]
    fn a_fixed_disk_is_ejected_only_as_a_hot_plug_device() {
        assert_eq!(
            eject_plan(DRIVE_FIXED, || Some(BUS_USB), || true),
            EjectPlan::Device
        );
        assert_eq!(
            eject_plan(DRIVE_FIXED, || Some(BUS_1394), || true),
            EjectPlan::Device
        );
        // A USB disk on a port Windows says can't be unplugged.
        assert_eq!(
            eject_plan(DRIVE_FIXED, || Some(BUS_USB), || false),
            EjectPlan::Neither
        );
        // The system drive: its bus alone rules it out, hot-plug bay or not.
        for bus in [Some(11), Some(17), Some(13), Some(1), None] {
            assert_eq!(
                eject_plan(DRIVE_FIXED, || bus, unasked),
                EjectPlan::Neither,
                "bus {bus:?}"
            );
        }
    }

    #[test]
    fn nothing_else_is_ejected() {
        // A network drive, DRIVE_RAMDISK, DRIVE_UNKNOWN, DRIVE_NO_ROOT_DIR.
        for drive_type in [DRIVE_REMOTE, 6, 0, 1, 99] {
            assert_eq!(
                eject_plan(drive_type, unasked, unasked),
                EjectPlan::Neither,
                "type {drive_type}"
            );
        }
    }

    #[test]
    fn eject_offered_is_eject_planned() {
        // Whatever the list offers Eject on gets a plan when the device
        // above it can be unplugged, and what it doesn't offer never does.
        for drive_type in 0..8 {
            for bus in (0..20).map(Some).chain([None]) {
                let (_, offered) = drive_kind(drive_type, || bus);
                let planned = eject_plan(drive_type, || bus, || true) != EjectPlan::Neither;
                assert_eq!(offered, planned, "type {drive_type}, bus {bus:?}");
            }
        }
    }

    #[test]
    fn a_clean_answer_is_ejected() {
        assert!(device_eject_result(CR_SUCCESS, VETO_NONE, "").is_ok());
        // Gone before the request got there.
        assert!(device_eject_result(CR_REMOVE_VETOED, VETO_ALREADY_REMOVED, "").is_ok());
    }

    #[test]
    fn a_veto_by_a_holder_is_in_use() {
        // Legacy device, pending close, app, service, open handle, device,
        // driver, legacy driver; and types newer than this list.
        for veto in [1, 2, 3, 4, 5, 6, 7, 11, 14, 99, -1] {
            match device_eject_result(CR_REMOVE_VETOED, veto, "STORAGE\\Volume\\{1234}") {
                Err(EjectError::InUse(detail)) => {
                    assert!(detail.contains("STORAGE\\Volume\\{1234}"), "{detail}");
                    assert!(detail.contains(&format!("({veto})")), "{detail}");
                }
                other => panic!("veto {veto}: {other:?}"),
            }
        }
        // Windows can say success and still name a veto.
        match device_eject_result(CR_SUCCESS, 6, "USBSTOR\\Disk") {
            Err(EjectError::InUse(detail)) => {
                assert!(detail.contains("PNP_VetoDevice"), "{detail}")
            }
            other => panic!("{other:?}"),
        }
        // Vetoed, with no word on who.
        assert!(matches!(
            device_eject_result(CR_REMOVE_VETOED, VETO_NONE, ""),
            Err(EjectError::InUse(_))
        ));
    }

    #[test]
    fn a_device_that_does_not_take_the_request_is_not_ejectable() {
        for veto in [VETO_ILLEGAL_REQUEST, VETO_NON_DISABLEABLE] {
            assert!(
                matches!(
                    device_eject_result(CR_REMOVE_VETOED, veto, ""),
                    Err(EjectError::NotEjectable)
                ),
                "veto {veto}"
            );
        }
    }

    #[test]
    fn other_refusals_fail_with_the_detail() {
        match device_eject_result(CR_REMOVE_VETOED, VETO_INSUFFICIENT_RIGHTS, "") {
            Err(EjectError::Failed(detail)) => {
                assert!(detail.contains("PNP_VetoInsufficientRights"), "{detail}")
            }
            other => panic!("{other:?}"),
        }
        assert!(matches!(
            device_eject_result(CR_REMOVE_VETOED, VETO_INSUFFICIENT_POWER, ""),
            Err(EjectError::Failed(_))
        ));
        // CR_NO_SUCH_DEVNODE, CR_FAILURE, CR_ACCESS_DENIED: no veto, no eject.
        for cr in [0x0D, 0x13, 0x33] {
            match device_eject_result(cr, VETO_NONE, "") {
                Err(EjectError::Failed(detail)) => {
                    assert!(detail.contains(&format!("{cr:#x}")), "{detail}")
                }
                other => panic!("CONFIGRET {cr:#x}: {other:?}"),
            }
        }
    }

    #[test]
    fn a_refused_lock_is_in_use_no_media_or_something_else() {
        for code in [
            ERROR_ACCESS_DENIED,
            ERROR_SHARING_VIOLATION,
            ERROR_LOCK_VIOLATION,
            ERROR_BUSY,
        ] {
            assert_eq!(lock_refusal(code), LockRefusal::InUse, "error {code}");
        }
        for code in [ERROR_NOT_READY, ERROR_NO_MEDIA_IN_DRIVE] {
            assert_eq!(lock_refusal(code), LockRefusal::NoMedia, "error {code}");
        }
        // ERROR_INVALID_FUNCTION, ERROR_INVALID_HANDLE, ERROR_WRITE_PROTECT,
        // and no code at all.
        for code in [1, 6, 19, 0] {
            assert_eq!(lock_refusal(code), LockRefusal::Other, "error {code}");
        }
    }

    #[test]
    fn a_disc_kept_is_a_failure_and_a_card_kept_is_safe_to_pull() {
        match media_kept(DRIVE_CDROM, "IOCTL_STORAGE_EJECT_MEDIA: no".into()) {
            Err(EjectError::Failed(detail)) => assert_eq!(detail, "IOCTL_STORAGE_EJECT_MEDIA: no"),
            other => panic!("{other:?}"),
        }
        assert!(media_kept(DRIVE_REMOVABLE, "IOCTL_STORAGE_EJECT_MEDIA: no".into()).is_ok());
    }
}
