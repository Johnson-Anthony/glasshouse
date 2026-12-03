# locale-and-names: what Shred says

Date: 2026-11-23 (written 2026-12-03). Task: `locale-and-names` (survey-3 task 39). Plan: `docs/plans/completed/locale-and-names.md`. Code: `src/shred.ts`, the `Shred…` case in `src/handlers/misc.ts`, `src/data.ts`; the backend is `shred` in `src-tauri/src/commands/fs_ops.rs`, unchanged.

## Context
The Edit menu had "Shred (srm)", and its confirmation said the file "will be overwritten with random bytes and deleted". Neither was true:
- it never ran `srm` or any other tool;
- the backend writes fixed patterns (0xFF, 0x00, 0xAA, one per pass), not random bytes;
- and no overwrite, random or not, can promise the old data is gone. An SSD's or flash drive's controller writes new data to other cells and keeps the old ones until it erases them. Copy-on-write and log-structured file systems (Btrfs, ZFS, bcachefs, APFS, ReFS, F2FS) write changed blocks to a new place by design. Snapshots, shadow copies, backups and synced copies hold their own copy. NTFS keeps small files inside its file table and writes compressed files to new clusters.

The task was to pick honest wording or hide the item.

## Chosen

**Keep the item, renamed "Shred…", with a confirmation that says what is done and what isn't promised.**

- The label ends in "…" because it asks before it acts, and no longer names a tool.
- The question (`shredMessage`), in order: the file; "Its contents are overwritten 3 times, then the file is deleted. This can't be undone."; then "Overwriting can't promise the old data is gone", with the reasons in one sentence (SSDs and flash drives; Btrfs, ZFS, APFS, ReFS) and what isn't touched (snapshots, backups, synced copies).
- **When the file system is known to defeat it, the question says so about this file.** `path_fs_type` already tells the page the file system on both platforms. On Btrfs, ZFS, bcachefs, APFS, ReFS, F2FS or NILFS2: "This file is on Btrfs, which writes changed data to a new place: the old contents will most likely stay on the disk until that space is used again." On NFS, SMB, 9p, sshfs and the like: what an overwrite does "is up to the server". It says "most likely" because Btrfs with `nodatacow` and ZFS in some setups do overwrite in place, and the page can't tell.
- It still runs there. Refusing on Btrfs would take away the one thing it does do everywhere: the file's contents can no longer be read through the file system, by an undelete tool that follows the file's old block list, or from a trash folder.
- The button says "shred", and the toast afterwards says "overwrote and deleted <name>", not "shredded".
- The file's path in the question goes through `shownName` (the bidi decision), so a name can't be drawn as another one in the one dialog where that would do the most harm.

**Not hidden.** On a hard disk with ext4, XFS or NTFS (and a file that isn't compressed, sparse or tiny), an in-place overwrite does what people expect, and the item was already in the menu, marked as dangerous and never undoable. Hiding it would remove a working feature for those disks to avoid explaining its limit on the others. Hiding it only where the file system is copy-on-write was the other option; the per-file line above tells the same people the same thing without an item that comes and goes.

**The backend is unchanged.** Random bytes instead of fixed patterns would make the old text true and the promise no better: on the media where an overwrite reaches the data, one pass of anything is enough, and on the rest none is. Three passes stay because they were the behavior, and the question now gives the number.

## Not done
- **SSDs aren't detected.** The page could ask whether the disk is rotational (`/sys/block/*/queue/rotational`, `IOCTL_STORAGE_QUERY_PROPERTY`), and say "this is an SSD". It needs a new backend command on both platforms, and the general sentence already covers it. A follow-up if wanted.
- **A Windows network share isn't recognized**: there the volume reports the server's file system ("NTFS"), so only the general text shows.
- **Hard links.** The overwrite goes through to the file's data, so every other name for the same file is left pointing at the overwritten bytes, and only this name is removed. The question doesn't say so. The backend could refuse a file with more than one link, as it refuses a symbolic link.
- **A folder or several files.** Shred takes the first selected file only, and the backend refuses folders. Unchanged.
