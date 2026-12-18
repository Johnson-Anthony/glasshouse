//! Whether a folder is on a network drive, on Windows (thumbnail.rs). Only
//! std and `windows` are used, so it can be type-checked on Linux through
//! a scratch crate (`~/.claude/environment.md`).

use std::os::windows::ffi::OsStrExt;
use std::path::Path;

use windows::core::PCWSTR;
use windows::Win32::Storage::FileSystem::{GetDriveTypeW, GetVolumePathNameW};

/// GetDriveTypeW's answer for a network drive (WinBase.h).
const DRIVE_REMOTE: u32 = 4;

/// A UNC path (`\\server\share`, `\\?\UNC\server\share`), or a volume
/// Windows calls remote (a mapped drive).
pub(crate) fn on_network(real: &Path) -> bool {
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
