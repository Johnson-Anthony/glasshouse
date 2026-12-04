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
- 2026-11-23: started. Stopped the same day by the account's usage limit, with the Linux filter, udisks2, the watch and the Windows half written and not wired in.
- 2026-12-03/04: resumed, `main` merged twice (the last at `db61fc8`), finished. **Done.**

What was built, beyond the design above:
- The lead's four conditions. (1) Every question to a mount that may not answer (`statvfs`, GVfs's folder) runs on its own thread with a 1.5 s deadline and isn't asked again while it's out; the e2e flow stops a FUSE server and checks the list still follows. (2) Only a click on an unmounted row or its Mount item mounts; a declined or impossible password prompt is a quiet notice (`cancelled`), logged. (3) A refusal names the program in the way where `/proc` shows it (Windows: says the drive is in use, the veto in the details); tabs on a device that went go home in every window (`device-gone`); a session test covers a vanished mount point. (4) Labels lose control characters and reordering marks in the backend and the page, are rendered as text only, and nothing here starts a program.
- `devices_watch`/`devices_unwatch` became plain commands that only note the subscription, with a thread reconciling the watcher, after the async version could end up stopped with a window subscribed.
- A mount under the viewer's home shows wherever the home is (found by the e2e flow, whose scratch home is under `/tmp`).
- The folder picker lists mounted volumes only. The demo's drives are what the app now lists.

Checks on 2026-12-04, after the last merge of `main`:
- `pnpm build`: clean. `pnpm test`: 93 files, 1382 passed, 2 skipped. `pnpm check:wiring`: 333 labels, 227 cases, nothing unwired. `pnpm notices --check`: up to date (no lockfile change).
- `RUSTFLAGS="-D warnings" cargo clippy --all-targets`: clean. `cargo test`: 515 passed, 0 failed, 6 ignored (57 of the passing ones are in the devices modules, and one of the ignored is their hand test).
- `pnpm tauri build --debug --no-bundle`, then `pnpm e2e`: 14 of 14, the new flow 7 included. The run before it failed once in flow 6 ("a folder reached through a link", waiting for a folder to open after Enter), which passed on the rerun; nothing in it touches devices.
- `pnpm site:build` (demo committed), `pnpm site:capture check`: 25 pass. `pnpm site:capture a11y`: 26 pass. `actionlint`: clean.
- Windows: devices.rs (with a stand-in for tauri), win32.rs, win_logic.rs and drive_letters.rs pass clippy with warnings denied for `x86_64-pc-windows-msvc`, lib and tests, in a scratch crate. Nothing Windows has been built or run.
- The ignored test `a_scratch_loop_device_mounts_refuses_while_in_use_and_unmounts` passed against udisks2 on a scratch loop device.

Not built or run: every Win32 call (first compiled by windows-latest CI; hand checks W13.12–W13.23); aarch64 Windows; on Linux, Eject and power-off of real hardware, the polkit prompt, optical drives, GVfs shares and phones, NFS and SMB (hand checks L17). The site's images in `docs/media` were not recorded again.

Follow-ups, not done: Unmount for network, FUSE and GVfs mounts; unlocking an encrypted volume; Eject for Thunderbolt and other hot-plug enclosures on Windows; keyboard reach of a row's eject button and menu (with task 53); device rows as drop targets; a folder listing that holds a dead mount point still waits on it; the Windows points the helper wasn't sure of (old-style shell notifications with `SHCNRF_ShellLevel`, only the direct parent checked for "removable", which lock errors mean "in use", RDP sessions).
