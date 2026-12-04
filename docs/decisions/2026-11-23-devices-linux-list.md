# devices: what the sidebar lists on Linux

Date: 2026-11-23 (finished 2026-12-03). Task 41 of `docs/plans/completed/survey-3.md`. Code: `src-tauri/src/devices/mounts.rs` (the rules, pure functions over the text of `/proc/self/mountinfo`), `devices/udisks.rs` (`rows`: the join with what udisks2 knows), `devices.rs` (`list`).

## Context
The list came from sysinfo, which keeps what it takes for a disk and drops the rest. It dropped iso9660, cifs and nfs, and everything under `/run` except `/run/media`, so a GVfs share or phone never showed; it kept anything with a block device behind it, so a snap's loop file, a bind mount and `/boot/efi` did. An AppImage's own FUSE mount showed as a drive in the AppImage build.

## Decisions

**The app reads the mount table itself and decides with one pure function.** `shown_mounts(mounts, viewer)` takes the parsed table and the viewer's home folder and returns the rows; the fixture tables in `mounts_tests.rs` are a desktop, WSL, a btrfs layout, an image-based system, a container, stacked mounts, NFS homes and ZFS. The rules, in order:

1. Of several mounts on one point, only the last (the one on top) is there.
2. `/` and the volume the home folder is on always show, whatever they're made of (a container's overlay root, an NFS home). They're marked `system`: no Unmount, no Eject, and `device_unmount` refuses them whatever id it's sent.
3. Never shown: pseudo file systems (proc, tmpfs, overlay, squashfs, the GVfs and portal FUSE roots…), an AppImage's own mount (a `fuse.…AppImage` type, or a `.mount_*` mount point), and any mount inside a dot-folder.
4. Never shown: a mount on or under a folder the system owns (`/boot`, `/efi`, `/var`, `/usr`, `/snap`, `/nix`, `/sysroot`, `/tmp`, `/run`…). A separate `/boot/efi` or `/var` is part of how the machine is set up, not a place to browse; it's still reachable by path. The exceptions are where people's mounts go under those folders: `/run/media/<user>/…`, `/var/mnt/…`, `/var/home/…`, and anything under the viewer's own home wherever that is.
5. A network file system (nfs, cifs, 9p, sshfs, rclone…) shows.
6. Any other FUSE mount shows only at a place a person mounts things: under home, `/mnt`, `/media`, `/run/media`. A program's FUSE mount elsewhere is its own business.
7. A mount of a block device shows once per device and only when it's the whole file system (or a btrfs subvolume): a bind mount of a folder of it doesn't. A loop device shows only at a place a person mounts things, which leaves out snaps and container images.
8. Anything else (a file system with no device, of a kind not known here) shows only at such a place.

Docker's overlays are rule 3, snaps rules 3 and 7, bind mounts rule 7, `/boot/efi` rule 4. WSL's Windows drives (`/mnt/c`, 9p or drvfs) are rule 5; `/mnt/wsl` and `/mnt/wslg` are in rule 4's list.

**GVfs mounts are the folders of GVfs's FUSE mount.** An smb share, an MTP phone or an sftp server mounted from GNOME's Files is not a kernel mount but a folder of `/run/user/<uid>/gvfs`. Those folders become rows, with the name spelled from the folder's (`smb-share:server=nas,share=media` → "media on nas") and the kind from its scheme. The folder is read on a thread with a deadline, like every other question to a FUSE or network mount (see the watch decision).

**udisks2 adds what the mount table can't say; without it the list still works.** One `GetManagedObjects` call (3 s limit) gives labels, which drive a volume is on and whether that drive is removable, optical or can be powered off, and the volumes that aren't mounted. Those show too, dimmed: a file system udisks2 doesn't mark to be ignored (it marks the EFI and recovery partitions), with a size, not zram. Without udisks2 (a minimal system, a container) the rows are the mounts alone, labelled from `/dev/disk/by-label`, with nothing to mount, unmount or eject.

**What each row offers.** Mount: a volume that isn't mounted. Unmount: a mounted block device that isn't `system`. Eject: the same, when its drive is removable, optical or hot-pluggable and nothing on that drive is `system`. Network, FUSE and GVfs mounts get neither for now (follow-ups: `umount`/`fusermount -u` need the right helper per kind, GVfs its own D-Bus call, and an encrypted volume needs an unlock step before it has a file system to mount).

**A row's name.** The label where there is one; the root is `/`; an unlabelled mount goes by its folder's name, with the full path in the tooltip. Before, every row began with its mount path, which for `/run/media/<user>/<label>` left no room for the label.

**Labels are text from outside.** A label, a share's name and a mount path lose control characters and the marks that reorder text (bidi overrides and isolates) before they're shown, in the backend (`display_text`) and again in the page (`displayText`), are cut to 120 characters, and are only ever rendered as text. None is ever part of a command line: nothing here starts a program.
