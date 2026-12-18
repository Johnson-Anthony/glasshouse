// A folder's size, added up by the backend (`folder_size`) as an op in the
// tray with a Cancel, and the words for what it found. The walk reads only
// metadata, and leaves cloud folders alone until the person asks for them.
// docs/decisions/2026-12-04-folder-size-walk.md

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { folderSize, type FolderSize } from "./api";
import { errText } from "./errors";
import { count, formatSize, formatSizeExact } from "./locale";
import { isCancelled, opStore, runOp } from "./ops";
import type { OpNote } from "./opStore";
import { shownName } from "./bidi";

/** What a size row shows. */
export interface FolderSizeText {
  /** "1.2 GB (1,234,567,890 bytes)". */
  total: string;
  /** "4,512 files, 230 folders, 3 links". */
  contents: string;
  /** "1.3 GB", or null where the platform doesn't say. */
  onDisk: string | null;
  /** "2 unreadable folders, 1 other drive, 3 cloud folders", or null when
   *  everything was counted. */
  leftOut: string | null;
}

export function folderSizeText(r: FolderSize): FolderSizeText {
  const contents = [count(r.files, "file"), count(r.folders, "folder")];
  if (r.links > 0) contents.push(`${count(r.links, "link")} (not followed)`);
  const left: string[] = [];
  if (r.unreadable > 0) left.push(`${count(r.unreadable, "unreadable item")}`);
  if (r.other_drives > 0) left.push(`${count(r.other_drives, "other drive")} mounted inside`);
  if (r.cloud_left > 0) left.push(count(r.cloud_left, "cloud folder"));
  return {
    total: formatSizeExact(r.bytes),
    contents: contents.join(", "),
    onDisk: r.on_disk === null ? null : formatSize(r.on_disk),
    leftOut: left.length > 0 ? left.join(", ") : null,
  };
}

/** Nothing was walked because the folder asked about is itself on a cloud
 *  place: the person has to ask. */
export const onlyCloud = (r: FolderSize): boolean =>
  r.cloud_left > 0 && r.files === 0 && r.folders === 0 && r.links === 0 && r.unreadable === 0;

/** The tray's label for the op. */
export const sizeOpLabel = (name: string): string => `adding up ${shownName(name)}`;

export type FolderSizeState =
  | { kind: "idle" }
  | { kind: "running"; bytes: number; note: OpNote | null }
  | { kind: "done"; result: FolderSize }
  | { kind: "cancelled" }
  | { kind: "error"; message: string };

/** The size of the folder at `path`, counted on demand (`start`), or as
 *  soon as it's given when `auto` (Properties). `start(true)` counts cloud
 *  folders too. A new path, or the component going away, cancels a count
 *  still running. */
export function useFolderSize(path: string | null, name: string, auto: boolean) {
  const [state, setState] = useState<FolderSizeState>({ kind: "idle" });
  const [opKey, setOpKey] = useState<number | null>(null);
  // The run that's current: a stale one's result is dropped, and its op
  // cancelled.
  const run = useRef(0);
  const keyRef = useRef<number | null>(null);

  const drop = useCallback(() => {
    run.current++;
    if (keyRef.current !== null) opStore.cancel(keyRef.current);
    keyRef.current = null;
    setOpKey(null);
  }, []);

  const start = useCallback((cloud: boolean) => {
    if (!path) return;
    drop();
    const mine = run.current;
    setState({ kind: "running", bytes: 0, note: null });
    runOp(
      sizeOpLabel(name),
      track => folderSize([path], cloud, track()),
      "bytes",
      undefined,
      key => {
        if (run.current !== mine) return;
        keyRef.current = key;
        setOpKey(key);
      },
    ).then(
      result => { if (run.current === mine) setState({ kind: "done", result }); },
      err => {
        if (run.current !== mine) return;
        setState(isCancelled(err) ? { kind: "cancelled" } : { kind: "error", message: errText(err) });
      },
    ).finally(() => {
      if (run.current !== mine) return;
      keyRef.current = null;
      setOpKey(null);
    });
  }, [path, name, drop]);

  const stop = useCallback(() => { if (keyRef.current !== null) opStore.cancel(keyRef.current); }, []);

  useEffect(() => {
    setState({ kind: "idle" });
    if (path && auto) start(false);
    // A new path, or the window part going away: what runs isn't wanted.
    return drop;
  }, [path, auto, start, drop]);

  const ops = useSyncExternalStore(opStore.subscribe, opStore.snapshot);
  const live = opKey === null ? undefined : ops.find(o => o.key === opKey);
  const shown: FolderSizeState = state.kind === "running" && live
    ? { kind: "running", bytes: live.done, note: live.note }
    : state;
  return { state: shown, start, stop };
}
