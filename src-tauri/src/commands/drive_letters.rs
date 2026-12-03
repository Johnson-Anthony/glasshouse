//! The sidebar's drive letters on Windows (`system::drives`).
//!
//! Asking about a drive can block or bring up a system dialog:
//! - an empty removable or CD drive shows "There is no disk in the drive"
//!   unless the process has turned critical-error boxes off;
//! - a disconnected or unreachable network drive can keep
//!   `GetDiskFreeSpaceExW` waiting for the network's timeout.
//!
//! So startup turns those boxes off, a mapped drive that Windows already knows
//! is disconnected isn't asked at all, and each of the rest is asked on its
//! own thread, leaving out any that doesn't answer in time.
//!
//! Each drive also says what kind it is and whether it gets Eject. For a
//! fixed disk that turns on the bus it's on (an external hard disk is a
//! fixed disk on USB), which is asked on the drive's own thread too; the
//! rule itself is `devices/win_logic.rs`'s, and `devices/win32.rs` ejects.
//!
//! Only std and `windows` are used here, so the file can be type-checked on
//! Linux through a scratch crate (`~/.claude/environment.md`).

use std::sync::mpsc;
use std::time::{Duration, Instant};

use windows::core::{PCWSTR, PWSTR};
use windows::Win32::Foundation::{CloseHandle, ERROR_CONNECTION_UNAVAIL, ERROR_NO_NETWORK, HANDLE, NO_ERROR};
use windows::Win32::NetworkManagement::WNet::WNetGetConnectionW;
use windows::Win32::Storage::FileSystem::{
    CreateFileW, GetDiskFreeSpaceExW, GetDriveTypeW, GetLogicalDrives, GetVolumeInformationW,
    FILE_FLAGS_AND_ATTRIBUTES, FILE_SHARE_DELETE, FILE_SHARE_READ, FILE_SHARE_WRITE, OPEN_EXISTING,
};
use windows::Win32::System::Diagnostics::Debug::{SetErrorMode, SEM_FAILCRITICALERRORS};
use windows::Win32::System::Ioctl::{
    PropertyStandardQuery, StorageDeviceProperty, IOCTL_STORAGE_QUERY_PROPERTY,
    STORAGE_DEVICE_DESCRIPTOR, STORAGE_PROPERTY_QUERY,
};
use windows::Win32::System::IO::DeviceIoControl;

use crate::devices::win_logic::{drive_kind, volume_path};

/// One drive letter that answered.
pub(crate) struct Letter {
    /// `C:\`
    pub root: String,
    pub label: String,
    pub total: u64,
    pub free: u64,
    pub fs: String,
    /// "disk", "removable", "optical", "network" or "other".
    pub kind: &'static str,
    /// Whether the drive gets Eject: removable and optical drives, and
    /// disks on a hot-plug bus.
    pub ejectable: bool,
}

/// How long a drive gets to answer before the list goes on without it.
const ANSWER_WITHIN: Duration = Duration::from_secs(2);

// GetDriveTypeW's results (WinBase.h).
const DRIVE_UNKNOWN: u32 = 0;
const DRIVE_NO_ROOT_DIR: u32 = 1;
const DRIVE_REMOTE: u32 = 4;

/// Make a failed drive access return an error instead of showing the system's
/// critical-error box ("There is no disk in the drive"), for the whole
/// process. Microsoft's advice is that every app does this at startup. Any
/// mode already set is kept.
pub(crate) fn no_critical_error_boxes() {
    unsafe {
        let old = SetErrorMode(SEM_FAILCRITICALERRORS);
        SetErrorMode(old | SEM_FAILCRITICALERRORS);
    }
}

/// Every drive letter that answers within `ANSWER_WITHIN`, in letter order.
pub(crate) fn letters() -> Vec<Letter> {
    let mask = unsafe { GetLogicalDrives() };
    let (tx, rx) = mpsc::channel();
    let mut asked = 0;
    for i in 0..26u8 {
        if (mask >> i) & 1 == 0 {
            continue;
        }
        let root = format!("{}:\\", (b'A' + i) as char);
        if !worth_asking(&root) {
            continue;
        }
        let tx = tx.clone();
        asked += 1;
        // A drive that never answers keeps its thread until the system call
        // gives up; the list doesn't wait for it.
        std::thread::spawn(move || {
            let _ = tx.send((i, ask(root)));
        });
    }
    let deadline = Instant::now() + ANSWER_WITHIN;
    let mut found = Vec::new();
    for _ in 0..asked {
        match rx.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
            Ok((i, Some(letter))) => found.push((i, letter)),
            Ok((_, None)) => {}
            Err(_) => break,
        }
    }
    found.sort_by_key(|(i, _)| *i);
    found.into_iter().map(|(_, letter)| letter).collect()
}

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(Some(0)).collect()
}

/// False for a letter with no root, and for a mapped network drive that
/// Windows already knows is disconnected, or when there's no network: asking
/// those would only wait for a timeout.
fn worth_asking(root: &str) -> bool {
    let root_w = wide(root);
    match unsafe { GetDriveTypeW(PCWSTR(root_w.as_ptr())) } {
        DRIVE_UNKNOWN | DRIVE_NO_ROOT_DIR => false,
        DRIVE_REMOTE => {
            // `X:`, without the backslash.
            let local = wide(root.trim_end_matches('\\'));
            let mut remote = [0u16; 512];
            let mut len = remote.len() as u32;
            let r = unsafe {
                WNetGetConnectionW(PCWSTR(local.as_ptr()), PWSTR(remote.as_mut_ptr()), &mut len)
            };
            r != ERROR_CONNECTION_UNAVAIL && r != ERROR_NO_NETWORK
        }
        _ => true,
    }
}

/// The mapped network drives that are connected now: each letter (`Z:`) with
/// the share it stands for (`\\server\share`). The lookup is local, with no
/// network access. For `winpath::saved_form`.
pub(crate) fn mapped_shares() -> Vec<(String, String)> {
    let mask = unsafe { GetLogicalDrives() };
    let mut out = Vec::new();
    for i in 0..26u8 {
        if (mask >> i) & 1 == 0 {
            continue;
        }
        let letter = format!("{}:", (b'A' + i) as char);
        let root_w = wide(&format!("{letter}\\"));
        if unsafe { GetDriveTypeW(PCWSTR(root_w.as_ptr())) } != DRIVE_REMOTE {
            continue;
        }
        let local = wide(&letter);
        let mut remote = [0u16; 1024];
        let mut len = remote.len() as u32;
        let r = unsafe { WNetGetConnectionW(PCWSTR(local.as_ptr()), PWSTR(remote.as_mut_ptr()), &mut len) };
        if r != NO_ERROR {
            continue;
        }
        let end = remote.iter().position(|&c| c == 0).unwrap_or(0);
        let share = String::from_utf16_lossy(&remote[..end]);
        if share.starts_with(r"\\") {
            out.push((letter, share));
        }
    }
    out
}

/// A drive's size, label, file system and kind; `None` when its size can't
/// be read (an empty removable or CD drive, an unreachable share).
fn ask(root: String) -> Option<Letter> {
    let root_w = wide(&root);
    let (mut avail, mut total, mut free) = (0u64, 0u64, 0u64);
    unsafe {
        GetDiskFreeSpaceExW(
            PCWSTR(root_w.as_ptr()),
            Some(&mut avail),
            Some(&mut total),
            Some(&mut free),
        )
    }
    .ok()?;
    let mut label = [0u16; 256];
    let mut fs = [0u16; 64];
    let _ = unsafe {
        GetVolumeInformationW(
            PCWSTR(root_w.as_ptr()),
            Some(&mut label),
            None,
            None,
            None,
            Some(&mut fs),
        )
    };
    let text = |buf: &[u16]| {
        String::from_utf16_lossy(&buf[..buf.iter().position(|&c| c == 0).unwrap_or(0)])
    };
    // SAFETY: `root_w` is NUL-terminated and lives through the call.
    let drive_type = unsafe { GetDriveTypeW(PCWSTR(root_w.as_ptr())) };
    let (kind, ejectable) = drive_kind(drive_type, || bus_type(&root));
    Some(Letter {
        label: text(&label),
        fs: text(&fs),
        kind,
        ejectable,
        root,
        total,
        free,
    })
}

/// The bus a drive's disk is on (winioctl.h's `STORAGE_BUS_TYPE`: 7 is USB),
/// or `None` when the drive won't say; that's never an error. The volume is
/// opened with no access rights, which needs no administrator and reads
/// nothing from the disk, so it doesn't wake a sleeping one.
pub(crate) fn bus_type(root: &str) -> Option<u32> {
    let path = wide(&volume_path(root));
    // SAFETY: `path` is NUL-terminated and lives through the call.
    let volume = unsafe {
        CreateFileW(
            PCWSTR(path.as_ptr()),
            0,
            FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
            None,
            OPEN_EXISTING,
            FILE_FLAGS_AND_ATTRIBUTES(0),
            HANDLE::default(),
        )
    }
    .ok()?;
    let query = STORAGE_PROPERTY_QUERY {
        PropertyId: StorageDeviceProperty,
        QueryType: PropertyStandardQuery,
        AdditionalParameters: [0],
    };
    // The descriptor is followed by the device's name strings, so it gets
    // room for them. u64s keep the struct at the start aligned.
    let mut out = [0u64; 128];
    let mut returned = 0u32;
    // SAFETY: the handle is open; `query` and `out` live through the call
    // and are passed with their real sizes.
    let asked = unsafe {
        DeviceIoControl(
            volume,
            IOCTL_STORAGE_QUERY_PROPERTY,
            Some((&query as *const STORAGE_PROPERTY_QUERY).cast()),
            std::mem::size_of::<STORAGE_PROPERTY_QUERY>() as u32,
            Some(out.as_mut_ptr().cast()),
            std::mem::size_of_val(&out) as u32,
            Some(&mut returned),
            None,
        )
    };
    // SAFETY: the handle CreateFileW gave, closed once, on the only path.
    let _ = unsafe { CloseHandle(volume) };
    asked.ok()?;
    let bus_end = std::mem::offset_of!(STORAGE_DEVICE_DESCRIPTOR, BusType) + 4;
    if (returned as usize) < bus_end {
        return None;
    }
    // SAFETY: `out` is larger than the struct, aligned for it, and filled
    // at least as far as the field read here.
    let descriptor = unsafe { &*(out.as_ptr() as *const STORAGE_DEVICE_DESCRIPTOR) };
    u32::try_from(descriptor.BusType.0).ok()
}
