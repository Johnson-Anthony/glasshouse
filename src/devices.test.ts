import { describe, expect, it } from "vitest";
import type { Drive } from "./api";
import { checkedDrives, deviceActions, deviceDescription, deviceDetail, deviceIcon, deviceName, displayText, onGoneDevice, removeAction, wantsDevices } from "./devices";

const GB = 1000 ** 3;

function drive(over: Partial<Drive>): Drive {
  return { letter: "/mnt/data", label: "", total: 100 * GB, free: 40 * GB, fs: "ext4", id: "mount:/mnt/data", kind: "disk", mounted: true, can_mount: false, can_unmount: false, can_eject: false, ...over };
}

/** A character by its code point, so this file holds no invisible ones. */
const ch = (code: number) => String.fromCharCode(code);

describe("displayText", () => {
  it("drops control characters and the marks that reorder text", () => {
    // "USB" + right-to-left override + "gnp.exe" would read as "USBexe.png".
    expect(displayText(`USB${ch(0x202e)}gnp.exe`)).toBe("USBgnp.exe");
    expect(displayText(`a${ch(0x0a)}b${ch(0x09)}c${ch(0x00)}${ch(0x1b)}[31m`)).toBe("abc[31m");
    expect(displayText(`${ch(0x2066)}x${ch(0x2069)}${ch(0x200f)}${ch(0x200e)}${ch(0x061c)}`)).toBe("x");
    expect(displayText(`one${ch(0x2028)}two${ch(0x2029)}${ch(0xfeff)}${ch(0x85)}`)).toBe("onetwo");
  });

  it("leaves ordinary text alone, trimmed", () => {
    expect(displayText("  Données 写真 📷 ")).toBe("Données 写真 📷");
    expect(displayText("<img src=x onerror=alert(1)>")).toBe("<img src=x onerror=alert(1)>"); // text, never markup
  });
});

describe("deviceName", () => {
  it("is the label where there is one", () => {
    expect(deviceName(drive({ letter: "/run/media/ann/USB STICK", label: "USB STICK" }), false)).toBe("USB STICK");
    expect(deviceName(drive({ letter: "/run/user/1000/gvfs/smb-share:server=nas,share=media", label: "media on nas" }), false)).toBe("media on nas");
  });

  it("is the folder's name for an unlabelled mount, and / for the root", () => {
    expect(deviceName(drive({ letter: "/mnt/data" }), false)).toBe("data");
    expect(deviceName(drive({ letter: "/" }), false)).toBe("/");
    expect(deviceName(drive({ letter: "/", label: "parrot-root" }), false)).toBe("/ parrot-root");
  });

  it("keeps the drive letter in front on Windows", () => {
    expect(deviceName(drive({ letter: "C:\\", label: "Windows" }), true)).toBe("C: Windows");
    expect(deviceName(drive({ letter: "E:\\", label: "" }), true)).toBe("E:");
  });

  it("goes by size for an unmounted volume with no label", () => {
    expect(deviceName(drive({ letter: "", label: "", mounted: false, total: 32 * GB }), false)).toBe("32.0 GB volume");
    expect(deviceName(drive({ letter: "", label: "DATA", mounted: false }), false)).toBe("DATA");
  });

  it("cleans the label and the path", () => {
    expect(deviceName(drive({ letter: "/x", label: `A${ch(0x202e)}B` }), false)).toBe("AB");
    expect(deviceName(drive({ letter: `/mnt/a${ch(0x07)}b` }), false)).toBe("ab");
  });
});

describe("deviceDetail", () => {
  it("says how full a mounted volume is", () => {
    expect(deviceDetail(drive({}))).toBe("60.0 GB / 100 GB · ext4");
  });

  it("shows no numbers for a mount that didn't answer", () => {
    expect(deviceDetail(drive({ total: 0, free: 0, fs: "nfs4" }))).toBe("nfs4");
    expect(deviceDetail(drive({ total: 0, free: 0, fs: "" }))).toBe("no size reported");
  });

  it("says a volume isn't mounted, and what's being done to one", () => {
    expect(deviceDetail(drive({ letter: "", mounted: false, fs: "ntfs" }))).toBe("not mounted · ntfs");
    expect(deviceDetail(drive({ letter: "", mounted: false, fs: "" }))).toBe("not mounted");
    expect(deviceDetail(drive({}), "Eject")).toBe("ejecting…");
    expect(deviceDetail(drive({}), "Unmount")).toBe("unmounting…");
    expect(deviceDetail(drive({ letter: "", mounted: false }), "Mount")).toBe("mounting…");
  });
});

describe("what a device offers", () => {
  it("follows what the backend says it can do", () => {
    expect(deviceActions(drive({}))).toEqual([]);
    expect(deviceActions(drive({ can_unmount: true }))).toEqual(["Unmount"]);
    expect(deviceActions(drive({ can_unmount: true, can_eject: true }))).toEqual(["Unmount", "Eject"]);
    expect(deviceActions(drive({ letter: "", mounted: false, can_mount: true, can_eject: true }))).toEqual(["Mount", "Eject"]);
    // Flags that contradict the state offer nothing.
    expect(deviceActions(drive({ can_mount: true }))).toEqual([]);
    expect(deviceActions(drive({ letter: "", mounted: false, can_unmount: true }))).toEqual([]);
  });

  it("gives the row's button the fullest way out", () => {
    expect(removeAction(drive({ can_unmount: true, can_eject: true }))).toBe("Eject");
    expect(removeAction(drive({ can_unmount: true }))).toBe("Unmount");
    expect(removeAction(drive({}))).toBeNull();
    expect(removeAction(drive({ letter: "", mounted: false, can_mount: true }))).toBeNull();
  });

  it("has an icon and a description for every kind", () => {
    const kinds = ["disk", "removable", "optical", "network", "phone", "other", "something-new"];
    for (const kind of kinds) expect(deviceIcon(drive({ kind }))).toHaveLength(1);
    expect(deviceDescription(drive({ letter: "/run/media/ann/STICK", label: "STICK", kind: "removable" }), false)).toBe("STICK, removable drive, /run/media/ann/STICK");
    expect(deviceDescription(drive({ letter: "", label: "DATA", mounted: false, kind: "something-new" }), false)).toBe("DATA, volume, not mounted");
  });
});

describe("wantsDevices", () => {
  it("is only while the group shows in a window that's in view", () => {
    expect(wantsDevices(true, true)).toBe(true);
    expect(wantsDevices(false, true)).toBe(false); // collapsed
    expect(wantsDevices(true, false)).toBe(false); // minimized or hidden
    expect(wantsDevices(false, false)).toBe(false);
  });
});

describe("onGoneDevice", () => {
  it("is true for the mount point and everything under it", () => {
    const gone = ["/run/media/ann/STICK"];
    expect(onGoneDevice("/run/media/ann/STICK", gone, false)).toBe(true);
    expect(onGoneDevice("/run/media/ann/STICK/", gone, false)).toBe(true);
    expect(onGoneDevice("/run/media/ann/STICK/photos/2026", gone, false)).toBe(true);
  });

  it("is false beside it, above it, and for nothing", () => {
    const gone = ["/run/media/ann/STICK"];
    expect(onGoneDevice("/run/media/ann/STICK2", gone, false)).toBe(false);
    expect(onGoneDevice("/run/media/ann", gone, false)).toBe(false);
    expect(onGoneDevice("/home/ann", gone, false)).toBe(false);
    expect(onGoneDevice("", gone, false)).toBe(false);
    expect(onGoneDevice("/home/ann", [], false)).toBe(false);
  });

  it("never takes a tab off the root, whatever the list says", () => {
    expect(onGoneDevice("/home/ann", ["/", ""], false)).toBe(false);
    expect(onGoneDevice("/", ["/"], false)).toBe(false);
  });

  it("compares drive letters as Windows does", () => {
    expect(onGoneDevice("E:\\photos", ["E:\\"], true)).toBe(true);
    expect(onGoneDevice("e:/photos/x", ["E:\\"], true)).toBe(true);
    expect(onGoneDevice("E:\\", ["E:\\"], true)).toBe(true);
    expect(onGoneDevice("C:\\Users", ["E:\\"], true)).toBe(false);
    expect(onGoneDevice("/mnt/STICK/x", ["/mnt/stick"], false)).toBe(false); // case matters elsewhere
  });
});

describe("checkedDrives", () => {
  it("keeps well-formed rows and repairs the rest", () => {
    const rows = checkedDrives([
      { letter: "/", label: "root", total: 10, free: 4, fs: "ext4", id: "mount:/", kind: "disk", mounted: true, can_mount: false, can_unmount: false, can_eject: false },
      { letter: 5, label: null, total: "big", free: -1, id: {}, can_eject: "yes" },
      null,
      "row",
    ]);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual({ letter: "/", label: "root", total: 10, free: 4, fs: "ext4", id: "mount:/", kind: "disk", mounted: true, can_mount: false, can_unmount: false, can_eject: false });
    expect(rows[1]).toEqual({ letter: "", label: "", total: 0, free: 0, fs: "", id: "", kind: "disk", mounted: false, can_mount: false, can_unmount: false, can_eject: false });
  });

  it("reads a list from before the new fields as mounted rows", () => {
    expect(checkedDrives([{ letter: "C:\\", label: "", total: 1, free: 1, fs: "NTFS" }])[0]).toMatchObject({ mounted: true, can_eject: false, kind: "disk" });
  });

  it("is empty for anything that isn't a list", () => {
    expect(checkedDrives(null)).toEqual([]);
    expect(checkedDrives({ length: 1 })).toEqual([]);
    expect(checkedDrives("[]")).toEqual([]);
  });
});
