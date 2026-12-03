// What Shred asks before it runs. The backend (`shred` in
// commands/fs_ops.rs) writes over the file's bytes where the file system
// says they are, three times with fixed patterns, then deletes the file.
// Whether that reaches the old data is up to the disk and the file system,
// so the question says what is done and what can't be promised.
// See docs/decisions/2026-11-23-locale-and-names-shred.md.
import { shownName } from "./bidi";

export const SHRED_PASSES = 3;

/** File systems that write changed data to a new place (copy-on-write and
 *  log-structured ones), by the type `path_fs_type` gives: /proc/self/mounts
 *  on Linux, the volume's file system name on Windows. */
const WRITES_ELSEWHERE: Record<string, string> = {
  btrfs: "Btrfs",
  zfs: "ZFS",
  bcachefs: "bcachefs",
  apfs: "APFS",
  refs: "ReFS",
  f2fs: "F2FS",
  nilfs2: "NILFS2",
};

/** Mounts whose bytes are somewhere else: network shares and remote FUSE
 *  mounts. (A Windows share reports the server's file system, so it can't be
 *  told here.) */
const REMOTE = /^(?:nfs4?|cifs|smb3|smbfs|9p|ceph|afs|davfs2?|fuse\.(?:sshfs|rclone|davfs2?|gvfsd-fuse|s3fs))$/;

/** What is known about this file's file system, when it makes an overwrite
 *  unlikely to reach the old data; null when nothing is known. */
export function shredWarning(fsType: string): string | null {
  const fs = fsType.trim().toLowerCase();
  const name = WRITES_ELSEWHERE[fs];
  if (name) {
    return `This file is on ${name}, which writes changed data to a new place: the old contents will most likely stay on the disk until that space is used again.`;
  }
  if (REMOTE.test(fs)) {
    return "This file is on a network share or a remote mount: what an overwrite does there is up to the server.";
  }
  return null;
}

/** Shred's question for the file at `path`, on a file system of `fsType`
 *  ("" when it can't be told). */
export function shredMessage(path: string, fsType: string): string {
  const warning = shredWarning(fsType);
  return [
    `Shred ${shownName(path)}?`,
    `Its contents are overwritten ${SHRED_PASSES} times, then the file is deleted. This can't be undone.`,
    ...(warning ? [warning] : []),
    "Overwriting can't promise the old data is gone. SSDs and flash drives, and file systems such as Btrfs, ZFS, APFS and ReFS, "
      + "often write new data somewhere else and leave the old data on the disk. "
      + "Snapshots, backups and synced copies of the file aren't touched.",
  ].join("\n\n");
}
