// Thumbnails, on the page's side: which rows get one, the setting, the
// requests and the pictures kept in memory. The backend makes them
// (src-tauri/src/commands/thumbnail.rs); `Thumb.tsx` draws them in the
// card modes and asks only for cards in view.
// See docs/decisions/2026-12-04-thumbnails-*.md.
import { thumbnail, thumbnailCancel, type FileEntry } from "./api";

/** Preferences → files → "thumbnails": on local drives only (the
 *  default: a network drive would send every picture over the network),
 *  everywhere, or off. */
export type ThumbSetting = "local" | "on" | "off";

export function validThumbSetting(v: unknown): ThumbSetting {
  return v === "on" || v === "off" ? v : "local";
}

/** Extensions a thumbnail is made for, lower case. The backend has the
 *  same list (`RASTER_EXTS`, and svg). */
export const THUMB_EXTS: ReadonlySet<string> = new Set(["png", "jpg", "jpeg", "jpe", "jfif", "gif", "webp", "bmp", "ico", "svg"]);

/** The part of a row a thumbnail needs. */
export interface ThumbRow {
  kind: string;
  ext: string;
  cloud?: boolean;
  entry?: Pick<FileEntry, "path" | "size" | "modified_ms" | "lossy">;
}

/** Whether `row` may have a thumbnail: a picture by its extension (the
 *  row's `ext`, which a dot file like `.png` doesn't have), not a folder,
 *  not a cloud file (nothing reads one unasked), and with a name that can
 *  address the file. */
export function thumbnailable(row: ThumbRow): boolean {
  const e = row.entry;
  if (!e || typeof e.path !== "string" || row.kind === "folder" || row.cloud || e.lossy) return false;
  return THUMB_EXTS.has((row.ext ?? "").toLowerCase());
}

/** A row's key: its path, size and time, so a changed file is asked again. */
export function thumbKey(row: ThumbRow): string | null {
  const e = row.entry;
  return e && thumbnailable(row) ? `${e.path}\u0000${e.size}\u0000${e.modified_ms}` : null;
}

// ---- the setting ----

let setting: ThumbSetting = "local";
const listeners = new Set<() => void>();

/** App sets it on every render; a change tells the thumbnails, not the rows. */
export function setThumbSetting(v: ThumbSetting): void {
  if (v === setting) return;
  setting = v;
  // What was answered under the old setting (null on a network drive)
  // may not be the answer now.
  remembered.clear();
  for (const l of [...listeners]) l();
}

export function thumbSetting(): ThumbSetting {
  return setting;
}

export function subscribeThumbSetting(l: () => void): () => void {
  listeners.add(l);
  return () => { listeners.delete(l); };
}

// The Inspector shows the focused pane's selection: whether that pane's
// tab is private, so its thumbnail writes nothing to the cache.
let previewPrivate = false;

export function setPreviewPrivate(v: boolean): void {
  previewPrivate = v;
}

export function isPreviewPrivate(): boolean {
  return previewPrivate;
}

// ---- pictures kept in memory ----

/** How many answers the page keeps: a `data:` URL is 10–40 KB, so this is
 *  about 10 MB of strings at most. The pictures drawn are only those near
 *  the screen (`Thumb.tsx` drops the rest). */
export const KEEP = 400;

const remembered = new Map<string, string | null>();

/** What was answered for `key` (a URL, or null for "the icon"), or
 *  undefined when it hasn't been asked. */
export function rememberedThumb(key: string): string | null | undefined {
  const v = remembered.get(key);
  if (v === undefined) return undefined;
  remembered.delete(key);
  remembered.set(key, v);
  return v;
}

function remember(key: string, v: string | null): void {
  remembered.delete(key);
  remembered.set(key, v);
  while (remembered.size > KEEP) {
    const oldest = remembered.keys().next().value;
    if (oldest === undefined) break;
    remembered.delete(oldest);
  }
}

// ---- requests ----

/** Requests sent to the backend at once; the rest wait here, newest first. */
export const IN_FLIGHT = 6;

interface Want {
  key: string;
  path: string;
  save: boolean;
  ticket: string;
  done: ((url: string | null) => void) | null;
}

const waiting: Want[] = [];
const sent = new Map<string, Want>();
let toCancel: string[] = [];
const prefix = Math.random().toString(36).slice(2, 10);
let next = 0;

function pump(): void {
  while (sent.size < IN_FLIGHT && waiting.length > 0) {
    const w = waiting.pop()!;
    sent.set(w.ticket, w);
    void thumbnail(w.path, w.ticket, setting === "on", w.save).then(url => {
      sent.delete(w.ticket);
      if (w.done) {
        remember(w.key, url);
        const done = w.done;
        w.done = null;
        done(url);
      }
      pump();
    });
  }
}

function flushCancels(): void {
  const tickets = toCancel;
  toCancel = [];
  if (tickets.length > 0) void thumbnailCancel(tickets);
}

/** Ask for the thumbnail of `row`'s file. `done` gets the URL, or null for
 *  "show the icon", unless the returned function is called first, which
 *  takes the request back. `save` false (a private tab) writes nothing to
 *  the cache. A key asked before answers at once. */
export function requestThumb(row: ThumbRow, save: boolean, done: (url: string | null) => void): () => void {
  const key = thumbKey(row);
  if (!key || setting === "off") {
    done(null);
    return () => {};
  }
  const known = rememberedThumb(key);
  if (known !== undefined) {
    done(known);
    return () => {};
  }
  const w: Want = { key, path: row.entry!.path, save, ticket: `${prefix}-${next++}`, done };
  waiting.push(w);
  pump();
  return () => {
    if (!w.done) return;
    w.done = null;
    const at = waiting.indexOf(w);
    if (at >= 0) {
      waiting.splice(at, 1);
      return;
    }
    if (sent.has(w.ticket)) {
      // Batched: a fast scroll takes back many at once.
      if (toCancel.length === 0) queueMicrotask(flushCancels);
      toCancel.push(w.ticket);
    }
  };
}

/** For tests: how many requests wait, and how many were sent. */
export function thumbQueueSizes(): { waiting: number; sent: number } {
  return { waiting: waiting.length, sent: sent.size };
}

/** For tests: forget everything. */
export function resetThumbs(): void {
  remembered.clear();
  waiting.length = 0;
  sent.clear();
  toCancel = [];
  setting = "local";
  previewPrivate = false;
}
