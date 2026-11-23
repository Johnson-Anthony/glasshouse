# devices (survey-3 task 41)

Branch `claude/devices`. Scope: "## 41. devices" in `survey-3.md`, plus the Found-by-tasks line "for 41" (an AppImage's own FUSE mount in Devices).

## What changes for users
- The sidebar's DEVICES group follows the machine: a stick plugged in, a share mounted or a drive ejected shows without a restart, in every window.
- Linux lists what a person would call a drive: the root and home volumes, other disks, removable and optical media, network mounts (NFS, CIFS, sshfs…), GVfs mounts (smb, MTP phones) and WSL's Windows drives. It leaves out Docker overlays, snaps' loops, bind mounts, system partitions (`/boot/efi`), the GVfs and portal FUSE roots and an AppImage's own mount.
- Unmounted volumes udisks2 knows show too, dimmed: a click (or Mount) mounts and opens them. Mounted ones get Unmount, and removable drives Eject (unmount everything on the drive, then eject or power off). Windows gets Eject for removable, optical and USB drives.

## Design
- `src-tauri/src/devices.rs`: the list for every platform (`drives` stays the command, with more fields), the commands `devices_watch`/`devices_unwatch` (a window subscribes while its DEVICES group is on show and its page is visible) and `device_mount`/`device_unmount`/`device_eject`, and `DeviceWatch`: the set of subscribed windows, one watcher for the process, running only while the set isn't empty. A change is debounced, the list read again, and `devices-changed` (the new list) sent to each subscribed window only when it differs from the last one sent. A window that closes or reloads is dropped (`app_windows::forget_backend`).
- `devices/mounts.rs` (Linux, pure): parses `/proc/self/mountinfo` text and decides which mounts show and as what kind; GVfs folder names to labels. Tested with fixture tables.
- `devices/udisks.rs` (Linux): UDisks2 over the system bus with zbus, no shell and no helper programs: `GetManagedObjects` for labels, drives and unmounted volumes; `Filesystem.Mount`/`Unmount`, `Drive.Eject`/`PowerOff`. The merge of mounts and udisks objects is a pure function. An id is a udisks block object path, checked for shape before any call.
- `devices/watch_linux.rs`: no polling. One thread sleeps in `poll()` on `/proc/self/mountinfo` (the kernel flags it on any mount change) and a wake socket; two more sleep on D-Bus signals (UDisks2's object manager on the system bus, GVfs's mount tracker on the session bus) on connections of their own, closed to stop them.
- `devices/win32.rs` + `devices/win_logic.rs` (Windows): a hidden top-level window on its own thread hears `WM_DEVICECHANGE` and the shell's drive notifications; Eject is `CM_Request_Device_EjectW` on the disk's removable parent, or lock/dismount/`IOCTL_STORAGE_EJECT_MEDIA` for media in a fixed reader or an optical drive. The decisions are pure functions tested on Linux; the Win32 calls are type-checked through a scratch crate and first compiled by CI.
- Frontend: `src/devices.ts` (pure: row labels, which menu items a device gets, when to subscribe) and `Sidebar.tsx`'s DEVICES group (subscribe on show + visible, re-list on focus, mount on click, a row menu built from the device's flags). `App.tsx` gets the three menu cases through `handlers/target.ts`.

## Steps
1. Plan, lead summary.
2. `mounts.rs` + fixtures + tests.
3. `udisks.rs` (list, merge, ops) + tests; hand test with a loop file (`udisksctl loop-setup`) and a FUSE mount.
4. `DeviceWatch`, `watch_linux.rs`, commands, permissions, `forget_backend`.
5. Windows half (`win32.rs`, `win_logic.rs`, `drive_letters.rs` kinds), scratch-crate check.
6. Frontend + vitest; e2e flow where a real window is the only proof.
7. Docs: ARCHITECTURE, decisions, `docs/testing/{windows,linux}.md`; checks; handoff.

## Status
- 2026-11-23: started.
