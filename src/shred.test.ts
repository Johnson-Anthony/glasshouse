import { describe, expect, it } from "vitest";
import { shredMessage, shredWarning } from "./shred";

describe("Shred's question", () => {
  it("says what is done, and what can't be promised", () => {
    const text = shredMessage("/home/u/notes.txt", "ext4");
    expect(text.split("\n\n")).toEqual([
      "Shred /home/u/notes.txt?",
      "Its contents are overwritten 3 times, then the file is deleted. This can't be undone.",
      "Overwriting can't promise the old data is gone. SSDs and flash drives, and file systems such as Btrfs, ZFS, APFS and ReFS, "
        + "often write new data somewhere else and leave the old data on the disk. "
        + "Snapshots, backups and synced copies of the file aren't touched.",
    ]);
    // What the old text claimed and the backend never did.
    expect(text).not.toMatch(/random|secure|srm/i);
  });

  it("says so when the file system is known to write changes elsewhere", () => {
    for (const [fs, name] of [["btrfs", "Btrfs"], ["zfs", "ZFS"], ["bcachefs", "bcachefs"], ["f2fs", "F2FS"], ["ReFS", "ReFS"], ["APFS", "APFS"]]) {
      expect(shredWarning(fs), fs).toBe(
        `This file is on ${name}, which writes changed data to a new place: the old contents will most likely stay on the disk until that space is used again.`,
      );
    }
    const parts = shredMessage("/data/a.bin", "btrfs").split("\n\n");
    expect(parts.length).toBe(4);
    expect(parts[2]).toContain("This file is on Btrfs");
  });

  it("says so on a network share or a remote mount", () => {
    for (const fs of ["nfs", "nfs4", "cifs", "smb3", "fuse.sshfs", "fuse.rclone", "9p"]) {
      expect(shredWarning(fs), fs).toContain("network share or a remote mount");
    }
  });

  it("adds nothing for a file system it knows nothing against, or none", () => {
    for (const fs of ["ext4", "xfs", "NTFS", "vfat", "exfat", "tmpfs", "fuse.portal", "", "  "]) expect(shredWarning(fs), fs).toBeNull();
    expect(shredMessage("C:\\Users\\u\\a.txt", "").split("\n\n").length).toBe(3);
  });

  it("writes a direction control in the path out", () => {
    const spoof = `/w/invoice${String.fromCodePoint(0x202E)}txt.exe`;
    expect(shredMessage(spoof, "ext4").split("\n\n")[0]).toBe(`Shred ${String.fromCodePoint(0x2068)}/w/invoice[U+202E]txt.exe${String.fromCodePoint(0x2069)}?`);
  });
});
