// The sidebar's DEVICES rows: what each shows and offers. Pure; the list
// itself, the watch and Mount, Unmount and Eject are the backend's
// (src-tauri/src/devices.rs).

import type { Drive } from "./api";
import { IS_WINDOWS } from "./platform";
import { basename } from "./paths";

/** Text that came from a device (a stick's label, a share's name, a mount
 *  path) as it's shown: user data, so control characters and the marks that
 *  reorder text are dropped. It's only ever rendered as text. */
export function displayText(s: string): string {
  // eslint-disable-next-line no-control-regex
  return s.replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u061c\u202a-\u202e\u2066-\u2069\u2028\u2029\ufeff]/g, "").trim();
}

function bytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "0B";
  const units = ["B", "K", "M", "G", "T", "P"];
  let v = n;
  let u = 0;
  while (v >= 1024 && u < units.length - 1) { v /= 1024; u++; }
  return `${v >= 100 ? v.toFixed(0) : v.toFixed(1)}${units[u]}`;
}

/** A row's name: the label where there is one. Windows keeps the letter in
 *  front (`E: PHOTOS`); elsewhere the root is `/`, and an unlabelled mount
 *  goes by its folder's name. A volume that isn't mounted and has no label
 *  goes by its size. */
export function deviceName(d: Drive, windows = IS_WINDOWS): string {
  const label = displayText(d.label);
  if (!d.mounted) return label || `${bytes(d.total)} volume`;
  const where = displayText(d.letter);
  if (windows) {
    const letter = where.replace(/\\$/, "");
    return label && label !== letter ? `${letter} ${label}` : letter;
  }
  if (where === "/") return label ? `/ ${label}` : "/";
  return label || basename(where) || where;
}

/** The small line under the name: how full it is and its file system. A
 *  mount that didn't say how big it is (a share that isn't answering) shows
 *  no numbers. */
export function deviceDetail(d: Drive, busy?: DeviceAction): string {
  const fs = displayText(d.fs);
  if (busy) return busy === "Mount" ? "mounting…" : busy === "Unmount" ? "unmounting…" : "ejecting…";
  if (!d.mounted) return fs ? `not mounted · ${fs}` : "not mounted";
  if (d.total <= 0) return fs || "no size reported";
  const used = d.total > d.free ? d.total - d.free : 0;
  return `${bytes(used)} / ${bytes(d.total)}${fs ? " · " + fs : ""}`;
}

const KIND_WORDS: Record<string, string> = {
  disk: "disk",
  removable: "removable drive",
  optical: "disc",
  network: "network share",
  phone: "phone or camera",
  other: "volume",
};

/** The row said in full, for the tooltip and for assistive technology. */
export function deviceDescription(d: Drive, windows = IS_WINDOWS): string {
  const kind = KIND_WORDS[d.kind] ?? "volume";
  const where = d.mounted ? displayText(d.letter) : "not mounted";
  return `${deviceName(d, windows)}, ${kind}, ${where}`;
}

/** The row's icon (Nerd Font): a disk, a USB plug, a disc, a server, a phone. */
export function deviceIcon(d: Drive): string {
  switch (d.kind) {
    case "removable": return "\uf287";
    case "optical": return "\uf192";
    case "network": return "\uf233";
    case "phone": return "\uf10b";
    default: return "\uf0a0";
  }
}

export type DeviceAction = "Mount" | "Unmount" | "Eject";

/** What can be done to a device, in menu order. Nothing here is ever done
 *  without the user asking: a click on an unmounted row, or the menu. */
export function deviceActions(d: Drive): DeviceAction[] {
  const out: DeviceAction[] = [];
  if (d.can_mount && !d.mounted) out.push("Mount");
  if (d.can_unmount && d.mounted) out.push("Unmount");
  if (d.can_eject) out.push("Eject");
  return out;
}

/** The one a row's button does: taking it out, the whole drive if that's
 *  possible. */
export function removeAction(d: Drive): "Unmount" | "Eject" | null {
  return d.can_eject ? "Eject" : d.can_unmount && d.mounted ? "Unmount" : null;
}

/** Whether this window should be told about device changes: only while the
 *  DEVICES group is on show in a window that's in view. With no window
 *  subscribed the backend watches nothing. */
export function wantsDevices(groupShown: boolean, pageVisible: boolean): boolean {
  return groupShown && pageVisible;
}

/** Whether `path` is on one of the mount points (or drives) that just went. */
export function onGoneDevice(path: string, gone: readonly string[], windows = IS_WINDOWS): boolean {
  if (!path) return false;
  // Its own rule, not paths.ts's, so both platforms' can be tested anywhere.
  const norm = (p: string) => (windows ? p.replace(/\//g, "\\").toLowerCase() : p).replace(/[\\/]+$/, "");
  const here = norm(path);
  return gone.some(g => {
    if (typeof g !== "string" || !g) return false;
    const root = norm(g);
    // `/` never goes, and an empty root would match everything.
    if (!root) return false;
    return here === root || here.startsWith(root + (windows ? "\\" : "/"));
  });
}

/** A drive list from the backend, or from an event, with only well-formed
 *  rows: an event's payload is checked like any other outside data. */
export function checkedDrives(value: unknown): Drive[] {
  if (!Array.isArray(value)) return [];
  const text = (v: unknown) => (typeof v === "string" ? v : "");
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);
  return value.filter((d): d is Record<string, unknown> => !!d && typeof d === "object").map(d => ({
    letter: text(d.letter),
    label: text(d.label),
    total: num(d.total),
    free: num(d.free),
    fs: text(d.fs),
    id: text(d.id),
    kind: text(d.kind) || "disk",
    // A list from before these fields: every row is a mounted one.
    mounted: d.mounted !== false && text(d.letter) !== "",
    can_mount: d.can_mount === true,
    can_unmount: d.can_unmount === true,
    can_eject: d.can_eject === true,
  }));
}
