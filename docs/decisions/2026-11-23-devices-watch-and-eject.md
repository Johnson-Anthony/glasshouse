# devices: keeping the list current, and Mount, Unmount and Eject

Date: 2026-11-23 (finished 2026-12-03). Task 41 of `docs/plans/active/survey-3.md`. Code: `src-tauri/src/devices.rs` (`DeviceWatch`, the commands), `devices/watch_linux.rs`, `devices/udisks.rs`, `devices/win32.rs` and `win_logic.rs`, `src/Sidebar.tsx`, `src/devices.ts`, `src/deviceActions.ts`. What Linux lists is in `2026-11-23-devices-linux-list.md`.

## Context
The sidebar read the drives once, when it was first shown. A stick plugged in later, a share mounted or a drive ejected never showed until the app was restarted, on either platform, and there was no way to mount, unmount or eject from the app.

## Decisions

**One watcher for the process, running only while a window wants it.** Every window is in one process, so a watcher per window would be several doing the same work. A window subscribes (`devices_watch`) while its DEVICES group is open and its page is in view (`wantsDevices`, the rule the status bar's poller follows through the same `usePageVisible` hook), and leaves (`devices_unwatch`) when the group is collapsed, the window is hidden or minimized, or the window closes or reloads (`app_windows::forget_backend`). The watcher starts with the first subscriber and stops, joining its threads, with the last.

**Subscribing only notes who is subscribed.** The two commands are plain (main-thread) commands, so they run in the order the page called them, and they only change a set. A thread then starts or stops the watcher to match whatever the set says when it holds the lock (`reconcile`). As async commands they ran on worker threads in no fixed order, and a quick collapse and expand could end with the watcher stopped while a window was subscribed. The page reads the list itself when it subscribes.

**It never polls.** Linux: one thread sleeps in `poll()` on `/proc/self/mountinfo`, which the kernel flags on any mount change, and two more sleep on D-Bus signals, each on a connection of its own that is closed to stop it: udisks2's objects on the system bus (a stick plugged in but not mounted, a disc put in) and GVfs's mount tracker on the session bus (its shares and phones aren't kernel mounts). Windows: a hidden top-level window on its own thread hears `WM_DEVICECHANGE` and the shell's drive notifications (a mapped drive, a card put in a reader). Nothing runs on a timer, so an idle laptop is not kept awake, and with every window hidden nothing runs at all.

**Free space is not watched.** It changes with no device event. The list is read again when the window is used again (its `focus`, at most every 5 s) and after each mount, unmount or eject.

**A burst of events is one new list, sent only if it differs.** A stick with three partitions makes a dozen events. The list is read 400 ms after the last one, and no later than 2 s after the first; it goes to the subscribed windows (`devices-changed`) only when it isn't the list they have.

**Nothing that may never answer is asked on a thread that matters.** `statvfs` on a share whose server is gone, or a FUSE mount whose program stopped, can block for minutes. Each mount's size is asked on a thread of its own, and the list takes the answers that come within 1.5 s; a mount that doesn't answer shows without numbers. While a question is still out, the same one isn't asked again, so re-reading the list doesn't leave a thread behind each time. GVfs's folder is read the same way. udisks2's listing call has a 3 s limit (Mount, Unmount and Eject have none: the user may be at a password prompt, and they run on a command's own thread). The e2e flow stops a FUSE server with SIGSTOP and checks the list still follows the next mount.

**A device that goes takes its tabs home.** When a list no longer has a mount point the last one had, or this app unmounted or ejected it, every window is told which (`device-gone`, to all windows, subscribed or not), and each tab showing a folder on it goes to the home folder. Back still leads to where it was. The session's restore already opens the nearest folder that exists when a saved one is gone (`restorePath`); a test now covers a mount point that went.

**Nothing mounts by itself.** Only a click on a row that isn't mounted, or its Mount item, calls `device_mount`. Listing, watching and restoring a session never do.

**Mount, Unmount and Eject go to udisks2 over D-Bus (zbus), with no shell and no helper program.** A label is user data, and `udisksctl mount -b <device>` through a shell would put a name into a command line. The id the page sends is a udisks2 block object path, checked for shape (`/org/freedesktop/UDisks2/block_devices/<name>` with a plain name) before any call; on Windows it's a drive root (`E:\`). Eject unmounts every mounted volume on the drive, then powers the drive off where it can be (a USB stick or disk, as "Safely Remove" does) and ejects the medium otherwise (a disc, a card).

**A declined password prompt is not an error.** Mounting an internal volume can need an administrator's approval (polkit). A prompt the user closed, or no agent to show one, comes back as `NotAuthorized…`; the command fails with kind `cancelled`, the page shows a quiet "wasn't mounted: it needs an administrator's approval" notice and no dialog, and the reason is logged.

**A refusal says why.** "In use" from udisks2 becomes "Couldn't eject "STICK" because vlc is using it": the programs are found by reading `/proc/<pid>/cwd` and `/proc/<pid>/fd` for paths on the mount point (only the user's own processes can be read, so sometimes no name is known and the message says a program has files open). On Windows the lock that failed or `CM_Request_Device_EjectW`'s veto says the drive is in use; the veto's name goes in the details. The app lets go of its own folder watches under the drive first, and takes them back if the eject is refused.

**Windows offers Eject where pulling the drive is expected.** Removable and optical drives, and fixed disks on USB or FireWire. Removable hardware is ejected as a device (`CM_Request_Device_EjectW` on the disk's removable parent), which takes all its partitions; media in a fixed reader or an optical drive is locked, dismounted and ejected (`IOCTL_STORAGE_EJECT_MEDIA`). Mount and Unmount aren't offered: Windows mounts volumes itself. Not offered yet: Thunderbolt and other hot-plug enclosures that report a fixed NVMe or SATA disk.

**The app says "can be removed safely" itself.** Neither udisks2 nor `CM_Request_Device_EjectW`, called this way, shows the desktop's own notice.

## What couldn't be checked here
The Windows code was type-checked for `x86_64-pc-windows-msvc` in a scratch crate (devices.rs with a stand-in for tauri, win32.rs, win_logic.rs, drive_letters.rs; clippy with warnings denied), and its decisions are pure functions tested on Linux. None of it has run: the hand checks are W13.12–W13.23 in `docs/testing/windows.md`. On Linux, Mount, Unmount and Eject ran only against fixtures, because this machine's real volumes are the owner's; the hand checks are L17 in `docs/testing/linux.md`.
