// A folder's size where a size is shown (Properties, the Inspector): the
// running total while it's counted, the result with what was left out, and
// the buttons to count, stop and count cloud folders too. See folderSize.ts.

import type { FolderSize } from "./api";
import { folderSizeText, onlyCloud, useFolderSize, type FolderSizeState } from "./folderSize";
import { formatCount, formatSize } from "./locale";
import { IS_WINDOWS } from "./platform";

/** Why a folder on a cloud place waits to be asked. */
export function cloudFolderNote(windows: boolean): string {
  return windows
    ? "not downloaded; counting it downloads its folder lists"
    : "on a cloud mount; counting it reads each folder over the network";
}

const muted = { color: "var(--fg-3)" } as const;

export interface FolderSizeValueProps {
  path: string;
  name: string;
  /** Count as soon as shown (Properties). The walk still leaves cloud
   *  folders alone until asked. */
  auto: boolean;
  /** The size on disk as its own line (Properties). */
  onDisk?: boolean;
  /** The listing marked the folder as a cloud one (Windows): it isn't
   *  counted until asked, even with `auto`. */
  cloud?: boolean;
}

export function FolderSizeValue({ path, name, auto, onDisk = false, cloud = false }: FolderSizeValueProps) {
  const { state, start, stop } = useFolderSize(path, name, auto && !cloud);
  return <span className="folder-size" data-state={state.kind}>{body(state, start, stop, onDisk, cloud)}</span>;
}

function body(state: FolderSizeState, start: (cloud: boolean) => void, stop: () => void, onDisk: boolean, cloud: boolean) {
  const count = (label: string, cloud = false, aria?: string) => (
    <button type="button" className="link-btn" aria-label={aria} onClick={() => start(cloud)}>{label}</button>
  );
  switch (state.kind) {
    case "idle":
      return cloud
        ? <><span style={muted}>{cloudFolderNote(IS_WINDOWS)}</span> {count("count", true, "count the folder's size")}</>
        : count("count", false, "count the folder's size");
    case "running":
      return (
        <>
          <span className="folder-size-running">{formatSize(state.bytes)} so far{state.note ? ` · ${notePlain(state.note)}` : ""}</span>{" "}
          <button type="button" className="link-btn quiet" aria-label="stop counting" onClick={stop}>stop</button>
        </>
      );
    case "cancelled":
      return <><span style={muted}>stopped</span> {count("count again")}</>;
    case "error":
      return <><span style={{ color: "var(--red)" }}>{state.message}</span> {count("try again")}</>;
    case "done":
      return done(state.result, count, onDisk);
  }
}

function done(r: FolderSize, count: (label: string, cloud?: boolean, aria?: string) => JSX.Element, onDisk: boolean) {
  if (onlyCloud(r)) {
    return <><span style={muted}>{cloudFolderNote(IS_WINDOWS)}</span> {count("count", true, "count the folder's size")}</>;
  }
  const t = folderSizeText(r);
  return (
    <>
      <span className="folder-size-total">{t.total}</span>
      <span className="folder-size-line" style={{ display: "block", ...muted }}>{t.contents}</span>
      {onDisk && t.onDisk && (
        <span className="folder-size-line" style={{ display: "block", ...muted }}>{t.onDisk} on disk</span>
      )}
      {t.leftOut && (
        <span className="folder-size-left" style={{ display: "block", ...muted }}>
          not counted: {t.leftOut}
          {r.cloud_left > 0 && <> {count("count cloud folders too", true)}</>}
        </span>
      )}
    </>
  );
}

/** The backend's note ("1204 files") with the number in the locale's
 *  digits, as the tray shows it. */
function notePlain(note: string): string {
  return note.replace(/\d+/g, d => formatCount(Number(d)));
}
