// The demo's stand-in for the Rust backend: one handler per Tauri command the
// frontend calls, over the virtual filesystem. Unknown commands resolve to
// null, like a command that has nothing to report.
import { BASE_TIME, HOME, PINS, RECENT, REMOTES, REPO, SEED, TAGS } from "./content";
import { GitRepo } from "./git";
import { FakeShell } from "./shell";
import { Vfs, basename, join, parent, type VNode } from "./vfs";

// What the app lists on Linux: the system's own partitions (/boot/efi) don't show.
const fixed = { kind: "disk", mounted: true, can_mount: false, can_unmount: false, can_eject: false };
const DRIVES = [
  { ...fixed, letter: "/", label: "", total: 512e9, free: 301e9, fs: "ext4", id: "mount:/" },
  { ...fixed, letter: "/mnt/data", label: "data", total: 2e12, free: 1.1e12, fs: "btrfs", id: "mount:/mnt/data" },
];

/** The drive a path is on: the longest mount point holding it. */
function driveOf(path: string) {
  const holds = (m: string) => m === "/" || path === m || path.startsWith(`${m}/`);
  return DRIVES.filter(d => holds(d.letter)).sort((a, b) => b.letter.length - a.letter.length)[0];
}

/** Tauri's BaseDirectory numbers for the folders the app asks for. */
const USER_DIRS: Record<number, string> = { 6: "Documents", 7: "Downloads", 8: "Pictures", 18: "Desktop", 21: "~" };

type Args = Record<string, unknown>;
type Handler = (a: Args) => unknown;

/** Preferences → Integration in the demo: every setting off. */
const DEMO_INTEGRATION = {
  supported: true,
  program: "/usr/bin/glasshouse",
  folders: { on: false, detail: "Folders open with Files (org.example.Files.desktop, set in ~/.config/mimeapps.list).", warning: null },
  // The demo plays an installed glasshouse, which has a menu entry of its own.
  menu: null,
  fileManager: { on: false, detail: "Files (pid 1234) answers \"Show in folder\" from other apps.", warning: null },
  dialogs: {
    on: false,
    detail: "Apps that ask xdg-desktop-portal for open and save dialogs get the gtk backend's.",
    warning: null,
    rootCommand: null,
    pendingLogin: false,
    toolkits: [
      { key: "gtk3", label: "GTK 3 apps, and Firefox", on: true, sets: "GTK_USE_PORTAL=1", note: "GTK 3 apps ask the portal when this is set, and so do Firefox and its forks (LibreWolf, Thunderbird) in their default \"auto\" mode. Recent releases may ask on their own.", warning: null },
      { key: "gtk4", label: "GTK 4 apps", on: true, sets: null, note: "GTK 4.18 and later ask the portal on their own when it's there (this system has 4.18.6), so nothing is set.", warning: null },
      { key: "qt", label: "Qt apps", on: true, sets: "QT_QPA_PLATFORMTHEME=xdgdesktopportal", note: "Qt apps ask the portal with this platform theme. It also changes how they look: they lose the theme they'd get from the desktop.", warning: null },
    ],
  },
  limits: [
    "Apps that don't use GTK, Qt or a browser engine keep their own open and save dialogs: Java (Swing) and Tk apps, Wine and terminal programs.",
    "So do GTK and Qt apps that build their own dialog instead of the toolkit's standard one.",
  ],
};

export interface BackendHooks {
  /** Emit a Tauri event to the app (pty output, fs changes). */
  emit(event: string, payload: unknown): void;
  /** Show a note in the app for things the demo can't do (open a real app). */
  notice(message: string): void;
  /** Read a file served next to the demo as a data URL (image previews). */
  fetchDataUrl(url: string): Promise<string>;
  openExternal(url: string): void;
}

export function kindFromExt(ext: string, dir: boolean): string {
  if (dir) return "folder";
  switch (ext.toLowerCase()) {
    case "md": case "txt": case "log": case "env": case "gitignore": case "ini": case "toml": case "cfg":
      return "text";
    case "rs": case "py": case "js": case "ts": case "tsx": case "jsx": case "json": case "yaml": case "yml":
    case "go": case "c": case "cpp": case "h": case "hpp": case "java": case "cs": case "html": case "css":
    case "scss": case "sh": case "ps1":
      return "code";
    case "png": case "jpg": case "jpeg": case "gif": case "webp": case "svg": case "bmp": case "ico":
      return "img";
    case "zip": case "tar": case "gz": case "zst": case "7z": case "rar": case "xz": case "bz2":
      return "archive";
    case "exe": case "bat": case "cmd": case "msi":
      return "exec";
    default:
      return "bin";
  }
}

/** Like Rust's Path::extension: none for dotfiles such as ".bashrc". */
export function extOf(name: string): string {
  const i = name.lastIndexOf(".");
  return i > 0 ? name.slice(i + 1) : "";
}

export function entryOf(path: string, n: VNode) {
  const ext = n.dir ? "" : extOf(n.name);
  return {
    name: n.name,
    path,
    kind: kindFromExt(ext, n.dir),
    size: n.dir ? 0 : n.size ?? 0,
    modified_ms: n.mtime,
    hidden: n.name.startsWith("."),
    ext,
    is_symlink: false,
    lossy: false,
    git: n.git ?? null,
  };
}

function globToRegExp(glob: string): RegExp {
  const esc = glob.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
  return new RegExp(`^${esc}$`, "i");
}

/** Find & Replace's rule: the query as literal text, case-sensitive unless asked. */
function literalRegExp(request: Args): RegExp {
  const esc = String(request.query ?? "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(esc, request.caseInsensitive ? "giu" : "gu");
}

function crc32(text: string): string {
  let c = ~0;
  for (const b of new TextEncoder().encode(text)) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ((~c) >>> 0).toString(16).padStart(8, "0");
}

function hexDump(bytes: Uint8Array): string {
  const lines: string[] = [];
  for (let off = 0; off < bytes.length; off += 16) {
    const row = bytes.slice(off, off + 16);
    const hex = [...row].map(b => b.toString(16).padStart(2, "0")).join(" ").padEnd(47);
    const ascii = [...row].map(b => (b >= 32 && b < 127 ? String.fromCharCode(b) : ".")).join("");
    lines.push(`${off.toString(16).padStart(8, "0")}  ${hex}  |${ascii}|`);
  }
  return lines.join("\n");
}

/** Deterministic stand-in bytes for files that have no text. */
function fakeBytes(n: VNode, len: number): Uint8Array {
  const out = new Uint8Array(len);
  let s = n.name.length * 2654435761;
  for (let i = 0; i < len; i++) {
    s = (s * 1103515245 + 12345) >>> 0;
    out[i] = s >>> 24;
  }
  return out;
}

function lineDiff(a: string, b: string, an: string, bn: string): string {
  const al = a.split("\n");
  const bl = b.split("\n");
  const out = [`--- ${an}`, `+++ ${bn}`, `@@ -1,${al.length} +1,${bl.length} @@`];
  const max = Math.max(al.length, bl.length);
  for (let i = 0; i < max; i++) {
    if (al[i] === bl[i]) out.push(` ${al[i] ?? ""}`);
    else {
      if (al[i] !== undefined) out.push(`-${al[i]}`);
      if (bl[i] !== undefined) out.push(`+${bl[i]}`);
    }
  }
  return out.join("\n");
}

export function createBackend(hooks: BackendHooks) {
  const started = Date.now();
  // Clock: starts at the seed's base time and runs in real time from there.
  const now = () => BASE_TIME + (Date.now() - started);
  const vfs = new Vfs(SEED, BASE_TIME);
  const repo = new GitRepo(vfs, REPO);
  const trash = `${HOME}/.local/share/Trash/files`;
  // What Move to Trash put there, for the Trash dialog and undo: where each
  // item came from, when (unix seconds) and where it sits in `trash`.
  type Binned = { id: string; original: string; deleted: number; at: string };
  let bin: Binned[] = [];
  type Key = { original: string; from: number; to: number; id?: string };
  // The one item a key names, as the real backend matches (commands/trash.rs).
  const binned = (k: Key) => {
    const found = bin.filter(b => b.original === k.original && b.deleted >= k.from - 1 && b.deleted <= k.to + 1
      && (k.id === undefined || k.id === b.id));
    return found.length === 1 ? found[0] : null;
  };
  let pins = [...PINS];
  let tags: Record<string, string[]> = structuredClone(TAGS);
  let recent = [...RECENT];
  let remotes: unknown[] = structuredClone(REMOTES);
  const shells = new Map<string, FakeShell>();
  // The demo's clipboard is its own, like the app's before it used the
  // OS's: files copied here paste here.
  let clipFiles: { cut: boolean; paths: string[] } | null = null;
  let clipText: string | null = null;
  const setClipFiles = (next: typeof clipFiles) => {
    const cutBefore = clipFiles?.cut ?? false;
    clipFiles = next;
    if (cutBefore || next?.cut) hooks.emit("clipboard-cut", next?.cut ? next.paths : []);
  };
  // Modes set from the Inspector; everything else is 0644, or 0755 for a folder.
  const modes = new Map<string, number>();
  let nextSession = 1;

  const must = (p: string) => {
    const n = vfs.get(p);
    if (!n) throw `No such file or directory (os error 2): ${p}`;
    return n;
  };
  const changed = (dir: string) => hooks.emit("fs-changed", dir);
  const str = (v: unknown) => String(v ?? "");
  const notInDemo = (what: string) => () => { hooks.notice(`${what} isn't available in the browser demo.`); return null; };

  // Archives as places (commands/archive_view.rs): a path through a zip
  // file in the demo's file system is read from `/.archives/<zip name>`.
  const zipOf = (p: string): { file: string; inner: string } | null => {
    const parts = p.split("/");
    for (let i = 2; i <= parts.length; i++) {
      const file = parts.slice(0, i).join("/");
      if (!/.\.zip$/i.test(file)) continue;
      const n = vfs.get(file);
      if (n && !n.dir) return { file, inner: parts.slice(i).join("/") };
    }
    return null;
  };
  const stored = (at: { file: string; inner: string }) =>
    `/.archives/${basename(at.file)}${at.inner ? `/${at.inner}` : ""}`;
  const listed = (shown: string, real: string, hidden: unknown) => (vfs.get(real)?.dir ? vfs.list(real) : [])
    .filter(n => hidden || !n.name.startsWith("."))
    .map(n => entryOf(join(shown, n.name), n))
    .sort((x, y) => (x.kind === "folder") === (y.kind === "folder")
      ? x.name.toLowerCase().localeCompare(y.name.toLowerCase())
      : x.kind === "folder" ? -1 : 1);
  const measure = (real: string) => {
    let files = 0, folders = 0, bytes = 0;
    for (const [, n] of vfs.walk(real)) {
      if (n.dir) folders++;
      else { files++; bytes += n.size ?? 0; }
    }
    return { files, folders, bytes };
  };

  const handlers: Record<string, Handler> = {
    home_dir: () => HOME,
    archive_list: a => {
      const p = str(a.path);
      const at = zipOf(p);
      if (!at) return { archive: null, entries: handlers.list_dir(a) };
      const real = stored(at);
      if (at.inner && !vfs.get(real)?.dir) throw `No such file or directory (os error 2): ${p}`;
      return {
        archive: { file: at.file, inner: at.inner, leftOut: 0, duplicates: false, encrypted: 0 },
        entries: listed(p, real, a.showHidden),
      };
    },
    archive_locate: a => {
      const at = zipOf(str(a.path));
      return at ? { ...at, cloud: false } : null;
    },
    place_kind: a => {
      const at = zipOf(str(a.path));
      if (!at) return handlers.path_kind(a);
      if (!at.inner) return "folder";
      const n = vfs.get(stored(at));
      return n ? (n.dir ? "folder" : "file") : null;
    },
    archive_measure: a => {
      const total = { files: 0, folders: 0, bytes: 0 };
      for (const p of (a.paths as string[]) ?? []) {
        const at = zipOf(p);
        if (!at) continue;
        const real = stored(at);
        const m = vfs.get(real)?.dir ? measure(real) : { files: 1, folders: 0, bytes: vfs.get(real)?.size ?? 0 };
        total.files += m.files; total.folders += m.folders; total.bytes += m.bytes;
      }
      return total;
    },
    // The demo has no links, mounts or cloud folders, and reports no size on
    // disk: what's left out is always nothing.
    folder_size: a => {
      const total = { files: 0, folders: 0, links: 0, bytes: 0, on_disk: null, unreadable: 0, cloud_left: 0, other_drives: 0 };
      for (const p of (a.paths as string[]) ?? []) {
        const at = zipOf(p);
        const real = at ? stored(at) : p;
        const n = must(real);
        const m = n.dir ? measure(real) : { files: 1, folders: 0, bytes: n.size ?? 0 };
        total.files += m.files; total.folders += m.folders; total.bytes += m.bytes;
      }
      return total;
    },
    archive_summary: a => {
      const p = str(a.path);
      must(p);
      if (!/\.zip$/i.test(p)) {
        return { mime: null, listed: false, files: 0, folders: 0, size: 0, first: [], more: 0, encrypted: 0, leftOut: 0 };
      }
      const real = stored({ file: p, inner: "" });
      const root = vfs.get(real)?.dir ? vfs.list(real) : [];
      const m = vfs.get(real)?.dir ? measure(real) : { files: 0, folders: 0, bytes: 0 };
      const first = root.map(n => n.name + (n.dir ? "/" : "")).sort().slice(0, 20);
      return {
        mime: "application/zip", listed: true, files: m.files, folders: m.folders, size: m.bytes,
        first, more: m.files + m.folders - first.length, encrypted: 0, leftOut: 0,
      };
    },
    // The demo has no cache folder: the stored entry is read where it is.
    archive_read_entry: a => {
      const p = str(a.path);
      const at = zipOf(p);
      if (!at || !at.inner || !vfs.get(stored(at))) throw `No such file or directory (os error 2): ${p}`;
      return stored(at);
    },
    list_dir: a => {
      const p = str(a.path);
      return vfs.list(p)
        .filter(n => a.showHidden || !n.name.startsWith("."))
        .map(n => entryOf(join(p, n.name), n))
        .sort((x, y) => (x.kind === "folder") === (y.kind === "folder")
          ? x.name.toLowerCase().localeCompare(y.name.toLowerCase())
          : x.kind === "folder" ? -1 : 1);
    },
    path_kind: a => {
      const n = vfs.get(str(a.path));
      return n ? (n.dir ? "folder" : "file") : null;
    },
    // The demo has no links: every path is its own.
    real_path: a => str(a.path),
    drives: () => DRIVES,
    // No drive letters, so no network drive to name by its share.
    mapped_shares: () => [],
    list_wsl_distros: () => [],
    path_fs_type: a => driveOf(str(a.path)).fs,
    path_space: a => {
      const d = driveOf(str(a.path));
      return { free: d.free, total: d.total };
    },
    // A first run's pins don't come up: the demo starts with settings.
    desktop_places: () => [],
    system_info: () => {
      const t = (Date.now() - started) / 1000;
      return {
        cpu_pct: 4 + 3 * Math.abs(Math.sin(t / 7)),
        mem_pct: 37 + Math.sin(t / 30),
        mem_used: 5.9e9,
        mem_total: 16e9,
        uptime_s: 9_740 + Math.floor(t),
        host: "glasshouse",
      };
    },
    net_rate: () => {
      const t = (Date.now() - started) / 1000;
      return { down_bps: 24_000 + 20_000 * Math.abs(Math.sin(t / 3)), up_bps: 3_000 + 2_000 * Math.abs(Math.cos(t / 5)) };
    },
    trash_dir: () => trash,
    win_to_wsl: a => a.path,
    watch_dir: () => null,
    unwatch_dir: () => null,

    read_text: a => {
      const n = must(str(a.path));
      if (n.dir) throw `Is a directory (os error 21)`;
      if (n.text === undefined) throw `stream did not contain valid UTF-8`;
      const max = Number(a.maxBytes) || 0;
      return max > 0 ? n.text.slice(0, max) : n.text;
    },
    read_image_b64: a => {
      const n = must(str(a.path));
      if (!n.asset) throw "this file has no preview in the demo";
      return hooks.fetchDataUrl(n.asset);
    },
    // The demo's pictures are small: the picture itself stands in for its
    // thumbnail, and anything else gets its icon, as a broken file would.
    thumbnail: async a => {
      try {
        const n = must(str(a.path));
        return n.asset ? await hooks.fetchDataUrl(n.asset) : null;
      } catch {
        return null;
      }
    },
    thumbnail_cancel: () => null,
    thumbnail_cache_info: () => ({ folder: "~/.cache/io.github.johnson-anthony.glasshouse/thumbnails", bytes: 0, files: 0 }),
    thumbnail_cache_clear: () => ({ folder: "~/.cache/io.github.johnson-anthony.glasshouse/thumbnails", bytes: 0, files: 0 }),
    read_hex_dump: a => {
      const n = must(str(a.path));
      const len = Math.min(Number(a.length) || 512, 4096);
      const bytes = n.text !== undefined ? new TextEncoder().encode(n.text).slice(0, len) : fakeBytes(n, Math.min(len, n.size ?? len));
      return hexDump(bytes);
    },
    file_stat_extended: a => {
      const p = str(a.path);
      const n = must(p);
      const mode = modes.get(p) ?? (n.dir ? 0o755 : 0o644);
      return { created_ms: n.mtime - 86_400_000, modified_ms: n.mtime, owner: "demo", file_index: null, readonly: false, mode, is_symlink: false, symlink_target: null };
    },
    hash_sha256: async a => {
      const n = must(str(a.path));
      const data = new TextEncoder().encode(n.text ?? n.name + n.size);
      const d = await crypto.subtle.digest("SHA-256", data);
      return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, "0")).join("");
    },
    hash_md5: a => crc32(str(a.path)).repeat(4),
    hash_crc32: a => { const n = must(str(a.path)); return crc32(n.text ?? n.name); },
    // Demo hashes, copies and searches finish at once, so there's nothing to cancel.
    cancel_op: () => null,
    // The demo's drives take any name and any link, so a copy never asks,
    // never skips, and no move leaves part of a folder for move_back.
    answer_op: () => null,
    move_back: a => {
      const from = str(a.from);
      const to = str(a.to);
      if (vfs.exists(to)) throw `${to} already exists`;
      vfs.transfer(from, to, true, now());
      changed(parent(from));
      changed(parent(to));
      return null;
    },
    diff_files: a => {
      const x = must(str(a.a));
      const y = must(str(a.b));
      return lineDiff(x.text ?? "", y.text ?? "", str(a.a), str(a.b));
    },
    verify_signature: () => "No signature information (the demo has no real files).",

    make_dir: a => { const p = str(a.path); vfs.mkdir(p, now()); changed(parent(p)); return null; },
    write_text: a => { const p = str(a.path); vfs.write(p, str(a.content), now()); changed(parent(p)); return null; },
    rename_entry: a => {
      const from = str(a.from);
      const to = str(a.to);
      if (vfs.exists(to)) throw `${to} already exists`;
      vfs.transfer(from, to, true, now());
      changed(parent(from));
      return null;
    },
    copy_entry: a => {
      const to = str(a.to);
      // A copy out of an archive extracts it.
      const from = str(a.from);
      const at = zipOf(from);
      vfs.transfer(at && at.inner ? stored(at) : from, to, false, now());
      changed(parent(to));
      return null;
    },
    move_entry: a => {
      const from = str(a.from);
      const to = str(a.to);
      vfs.transfer(from, to, true, now());
      changed(parent(from));
      changed(parent(to));
      return null;
    },
    delete_entry: a => { const p = str(a.path); vfs.remove(p); changed(parent(p)); return null; },
    shred: a => { const p = str(a.path); vfs.remove(p); changed(parent(p)); return null; },
    move_to_trash: a => {
      const p = str(a.path);
      let dst = join(trash, basename(p));
      for (let i = 2; vfs.exists(dst); i++) dst = join(trash, `${basename(p)}.${i}`);
      vfs.transfer(p, dst, true, now());
      const deleted = Math.floor(now() / 1000);
      bin.push({ id: dst, original: p, deleted, at: dst });
      changed(parent(p));
      return { original: p, from: deleted, to: deleted };
    },
    trash_unsupported: () => [],
    trash_list: () => bin.flatMap(b => {
      const n = vfs.get(b.at);
      if (!n) return [];
      return [{
        id: b.id, name: basename(b.original), original_parent: parent(b.original), original: b.original,
        deleted: b.deleted, size: n.dir ? null : n.size ?? 0, entries: n.dir ? n.children?.size ?? 0 : null,
      }];
    }),
    trash_restore: a => {
      const keys = a.keys as Key[];
      const problems: Array<{ path: string; reason: string }> = [];
      const picked: Binned[] = [];
      for (const k of keys) {
        const b = binned(k);
        if (!b) problems.push({ path: k.original, reason: "isn't in the trash any more" });
        else if (vfs.exists(b.original)) problems.push({ path: b.original, reason: "something with that name is there now" });
        else picked.push(b);
      }
      if (a.allOrNothing && problems.length > 0) return { done: [], problems };
      for (const b of picked) {
        vfs.transfer(b.at, b.original, true, now());
        changed(parent(b.original));
      }
      bin = bin.filter(b => !picked.includes(b));
      return { done: picked.map(b => b.original), problems };
    },
    trash_purge: a => {
      const done: string[] = [];
      const problems: Array<{ path: string; reason: string }> = [];
      for (const k of a.keys as Key[]) {
        const b = binned(k);
        if (!b) { problems.push({ path: k.original, reason: "isn't in the trash any more" }); continue; }
        if (vfs.exists(b.at)) vfs.remove(b.at);
        bin = bin.filter(x => x !== b);
        done.push(b.original);
      }
      return { done, problems };
    },
    create_symlink: a => { const p = str(a.linkPath); vfs.write(p, `-> ${str(a.target)}\n`, now()); changed(parent(p)); return null; },
    create_hard_link: a => { vfs.transfer(str(a.target), str(a.linkPath), false, now()); changed(parent(str(a.linkPath))); return null; },
    create_shortcut: a => { const p = str(a.linkPath); vfs.write(p, `[Desktop Entry]\nExec=${str(a.target)}\n`, now()); changed(parent(p)); return null; },
    set_permissions: a => { modes.set(str(a.path), Number(a.mode)); return null; },
    change_owner: () => null,

    archive_can_handle: () => true,
    archive_create: a => {
      const dest = str(a.dest);
      const paths = (a.paths as string[]) ?? [];
      const size = paths.reduce((s, p) => s + (vfs.get(p)?.size ?? 4096), 0);
      vfs.write(dest, "", now());
      const n = vfs.get(dest)!;
      delete n.text;
      n.size = Math.max(1024, Math.round(size * 0.6));
      changed(parent(dest));
      return { skipped: [] };
    },
    // As the real backend: everything goes into a staging folder inside the
    // destination, which the frontend empties and then discards.
    archive_extract: a => {
      const archive = str(a.archive);
      const dest = str(a.destDir);
      const stem = basename(archive).replace(/\.(tar\.gz|tar\.zst|zip|7z|gz|zst)$/i, "");
      if (!vfs.exists(dest)) vfs.mkdir(dest, now());
      let staging = join(dest, ".glasshouse-extract-0");
      for (let i = 1; vfs.exists(staging); i++) staging = join(dest, `.glasshouse-extract-${i}`);
      vfs.mkdir(staging, now());
      const dir = join(staging, stem);
      vfs.mkdir(dir, now());
      vfs.write(join(dir, "README.txt"), `Extracted from ${basename(archive)} (demo content).\n`, now());
      vfs.write(join(dir, "data.csv"), "id,name,value\n1,alpha,0.42\n2,beta,0.17\n3,gamma,0.93\n", now());
      changed(dest);
      return { staging, skipped: [] };
    },
    archive_discard_staging: a => {
      const p = str(a.staging);
      if (vfs.exists(p)) vfs.remove(p);
      changed(parent(p));
      return null;
    },

    find_in_files: a => {
      const q = str(a.query);
      const ci = !!a.caseInsensitive;
      const max = Number(a.maxResults) || 200;
      const needle = ci ? q.toLowerCase() : q;
      const out: Array<{ path: string; line_no: number; line: string }> = [];
      for (const [p, n] of vfs.walk(str(a.root))) {
        if (n.dir || n.text === undefined || p.includes("/.git/")) continue;
        n.text.split("\n").forEach((line, i) => {
          if (out.length < max && (ci ? line.toLowerCase() : line).includes(needle)) out.push({ path: p, line_no: i + 1, line });
        });
      }
      return out;
    },
    // Demo files are all UTF-8 text, so nothing is skipped for encoding.
    replace_preview: a => {
      const r = (a.request ?? {}) as Args;
      const re = literalRegExp(r);
      const bytes = (s: string) => new TextEncoder().encode(s).length;
      const files: Array<{ path: string; matches: number; bytes: number; new_bytes: number }> = [];
      for (const [p, n] of vfs.walk(str(r.root))) {
        if (n.dir || n.text === undefined || p.includes("/.git/")) continue;
        const matches = n.text.match(re)?.length ?? 0;
        if (matches > 0) files.push({ path: p, matches, bytes: bytes(n.text), new_bytes: bytes(n.text.replace(re, () => str(r.replacement))) });
      }
      return { files, skipped: [], capped: false, cap: 500, undoable: true };
    },
    replace_apply: a => {
      const r = (a.request ?? {}) as Args;
      const re = literalRegExp(r);
      const keep = !!a.keepContent;
      const done: Array<{ path: string; matches: number; before: string | null; after: string | null }> = [];
      const skipped: Array<{ path: string; reason: string }> = [];
      for (const p of (a.paths as string[]) ?? []) {
        const n = vfs.get(p);
        const before = n && !n.dir ? n.text : undefined;
        const matches = before?.match(re)?.length ?? 0;
        if (before === undefined || matches === 0) {
          skipped.push({ path: p, reason: "no longer has a match" });
          continue;
        }
        const after = before.replace(re, () => str(r.replacement));
        vfs.write(p, after, now());
        changed(parent(p));
        done.push({ path: p, matches, before: keep ? before : null, after: keep ? after : null });
      }
      return { changed: done, skipped, cancelled: false };
    },
    rewrite_text: a => {
      const p = str(a.path);
      if (must(p).dir) throw "a folder, not a regular file";
      vfs.write(p, str(a.content), now());
      changed(parent(p));
      return null;
    },
    find_file_by_name: a => {
      const re = globToRegExp(str(a.pattern).includes("*") || str(a.pattern).includes("?") ? str(a.pattern) : `*${str(a.pattern)}*`);
      const max = Number(a.maxResults) || 500;
      const out: string[] = [];
      for (const [p, n] of vfs.walk(str(a.root))) {
        if (out.length < max && re.test(n.name) && !p.includes("/.git")) out.push(p);
      }
      return out;
    },

    git_status: a => {
      const p = str(a.path);
      if (!vfs.repoOf(p)) return null;
      const changes = repo.changes();
      return {
        repo_root: REPO + "/",
        branch: repo.branch,
        ahead: repo.ahead,
        behind: 0,
        dirty: changes.length,
      };
    },
    git_branch_list: a => {
      if (!vfs.repoOf(str(a.cwd))) throw "not a git repository";
      const local = repo.branches.map(name => ({
        name,
        current: name === repo.branch,
        upstream: name === "main" ? "origin/main" : null,
        ahead: name === repo.branch ? repo.ahead : 0,
        behind: 0,
        upstream_gone: false,
        remote: false,
      }));
      const remote = a.remotes ? repo.remoteBranches.map(name => ({
        name, current: false, upstream: null, ahead: 0, behind: 0, upstream_gone: false, remote: true,
      })) : [];
      return [...local, ...remote];
    },
    git_commit_info: a => {
      if (!vfs.repoOf(str(a.cwd))) throw "not a git repo: could not find repository";
      const staged = repo.staged().map(path => ({ code: "A", path, old_path: null }));
      return {
        branch: repo.branch,
        staged,
        staged_total: staged.length,
        unstaged: repo.changes().length - staged.length,
        head_message: repo.commits[0] ? `${repo.commits[0].subject}\n` : null,
      };
    },
    git_file_info: a => {
      const p = str(a.path);
      if (!vfs.repoOf(p)) return null;
      const n = vfs.get(p);
      if (n?.git === "?") return { last_commit_ago: null, author: null, sha: null, added: 0, removed: 0 };
      const c = repo.commits[(p.length * 7) % repo.commits.length];
      const hours = Math.max(1, Math.round((now() - c.when) / 3600_000));
      return {
        last_commit_ago: hours < 24 ? `${hours} hours ago` : `${Math.round(hours / 24)} days ago`,
        author: c.author,
        sha: c.sha,
        added: n?.git === "M" ? 6 : 0,
        removed: n?.git === "M" ? 2 : 0,
      };
    },
    git_blame: a => {
      const n = must(str(a.path));
      const lines = (n.text ?? "").split("\n");
      if (lines[lines.length - 1] === "") lines.pop();
      const max = Number(a.maxLines) || lines.length;
      return lines.slice(0, max).map((content, i) => {
        const c = repo.commits[Math.floor(i / 4) % repo.commits.length];
        return { line_no: i + 1, sha: c.sha, author: c.author, content, timestamp_ms: c.when };
      });
    },
    git_stage: a => {
      for (const p of (a.paths as string[]) ?? []) {
        const n = vfs.get(p);
        if (n && (n.git === "?" || n.git === "M")) n.git = "A";
      }
      changed(REPO);
      return null;
    },
    git_unstage: a => {
      for (const p of (a.paths as string[]) ?? []) {
        const n = vfs.get(p);
        if (n?.git === "A") n.git = "M";
      }
      changed(REPO);
      return null;
    },
    git_discard: a => {
      // Like the real one: untracked items go (to the trash, there), staged
      // new files stay, and the rest go back to the last commit.
      const res = { restored: 0, trashed: 0, skipped: [] as Array<{ path: string; reason: string }> };
      for (const p of (a.paths as string[]) ?? []) {
        const n = vfs.get(p);
        if (n?.git === "?") { vfs.remove(p); res.trashed++; }
        else if (n?.git === "A") {
          res.skipped.push({ path: p.slice(REPO.length + 1), reason: "staged but never committed; unstage it first" });
        } else if (n?.git) { delete n.git; res.restored++; }
      }
      changed(REPO);
      return res;
    },
    git_run: a => {
      const cwd = str(a.cwd);
      if (!vfs.repoOf(cwd)) return { ok: false, stdout: "", stderr: "fatal: not a git repository\n", exit: 128 };
      const r = repo.run((a.args as string[]) ?? [], now());
      changed(cwd);
      return { ...r, exit: r.ok ? 0 : 1 };
    },

    read_pins: () => pins,
    write_pins: a => { pins = (a.pins as string[]) ?? []; return null; },
    read_tags: () => tags,
    write_tags: a => { tags = (a.tags as Record<string, string[]>) ?? {}; return null; },
    read_remotes: () => remotes,
    write_remotes: a => { remotes = (a.remotes as unknown[]) ?? []; return null; },
    read_recent: () => recent,
    append_recent: a => { const p = str(a.path); recent = [p, ...recent.filter(r => r !== p)].slice(0, 20); return null; },
    clear_recent: () => { recent = []; return null; },

    list_shell_profiles: () => [
      { id: "shell:bash", label: "bash", kind: "shell", exec: "/usr/bin/bash", args: [] },
      { id: "shell:zsh", label: "zsh", kind: "shell", exec: "/usr/bin/zsh", args: [] },
      { id: "shell:fish", label: "fish", kind: "shell", exec: "/usr/bin/fish", args: [] },
      { id: "ssh:homelab", label: "SSH: homelab", kind: "ssh", exec: "ssh", args: ["homelab"] },
    ],
    pty_spawn: a => {
      const id = `demo-${nextSession++}`;
      const sh = new FakeShell(
        { vfs, repo, now, changed },
        str(a.cwd) || HOME,
        data => hooks.emit("pty-data", { session_id: id, data }),
      );
      shells.set(id, sh);
      setTimeout(() => sh.start(), 30);
      return id;
    },
    pty_write: a => { shells.get(str(a.sessionId))?.write(str(a.data)); return null; },
    pty_resize: () => null,
    pty_kill: a => {
      const id = str(a.sessionId);
      if (shells.delete(id)) hooks.emit("pty-exit", { session_id: id, exit_code: 0 });
      return null;
    },
    run_script: a => `ran "${str(a.script)}" on ${((a.targets as string[]) ?? []).length} item(s) (simulated in the demo)\n`,

    open_url: a => { hooks.openExternal(str(a.url)); return null; },
    open_with_default: notInDemo("Opening files in other apps"),
    log_dir: notInDemo("The log folder"),
    // Open With's list, so its submenu and chooser have something to show.
    open_with_apps: a => {
      const p = str(a.path);
      const text = /\.(md|txt|ts|tsx|json|rs|toml|ya?ml|css|html)$/i.test(p) || !p.split("/").pop()?.includes(".");
      return text
        ? [
            { id: "org.example.Scratchpad.desktop", name: "Scratchpad", is_default: true },
            { id: "codium.desktop", name: "VSCodium", is_default: false },
          ]
        : [{ id: "org.example.Viewer.desktop", name: "Viewer", is_default: true }];
    },
    open_with_app: notInDemo("Opening files in other apps"),
    open_with_program: notInDemo("Opening files in other apps"),
    reveal_in_explorer: notInDemo("Revealing files in another file manager"),
    spawn_terminal: notInDemo("Opening an external terminal"),
    spawn_terminal_profile: notInDemo("Opening an external terminal"),
    spawn_vscode: notInDemo("Opening VS Code"),
    new_window: notInDemo("Opening a second window"),
    quit_app: notInDemo("Quitting"),
    // The demo is a page in a browser tab; the browser's own F11 works.
    set_fullscreen: notInDemo("Full screen"),
    is_fullscreen: () => false,
    // Saves the tabs as the app does (src/session.ts), into the demo's
    // in-memory storage (install.ts), so no visit reopens another's tabs.
    session_owner: () => true,
    // The demo starts as the app's first window does before it has a
    // session file: no paths from another app, the tabs in the v1 key.
    window_start: () => ({ owner: true, start: { kind: "legacy" } }),
    // The one window's tabs, which the backend would keep for the session.
    session_report: () => null,
    // Nor is it another app's open or save dialog.
    chooser_start: () => null,
    // Preferences → Integration, as on a desktop where it's off; the
    // switches explain instead of changing anything.
    integration_status: () => DEMO_INTEGRATION,
    integration_set: () => {
      hooks.notice("Making glasshouse the desktop's file manager isn't available in the browser demo.");
      return DEMO_INTEGRATION;
    },
    start_drag_out: notInDemo("Dragging files into other apps"),
    // Nor does any drag come back from the OS as the app's own.
    drag_out_own: () => null,
    // Copy, Cut and Paste (src/clipboard.ts), on the demo's own clipboard.
    clipboard_write_files: a => {
      clipText = null;
      setClipFiles({ cut: Boolean(a.cut), paths: [...((a.paths as string[]) ?? [])] });
      return null;
    },
    clipboard_read_files: () => clipFiles && {
      cut: clipFiles.cut,
      items: clipFiles.paths.filter(p => vfs.exists(p)).map(p => ({ path: p, folder: vfs.get(p)?.dir === true })),
      gone: clipFiles.paths.filter(p => !vfs.exists(p)).length,
      other: 0,
      stamp: 0,
    },
    clipboard_cut_paths: () => (clipFiles?.cut ? clipFiles.paths : []),
    // A cut whose files have all moved is over, as in the app.
    clipboard_cut_pasted: () => {
      if (clipFiles?.cut && clipFiles.paths.every(p => !vfs.exists(p))) setClipFiles(null);
      return null;
    },
    // Text is kept here, and offered to the browser's clipboard, which may
    // refuse a page that isn't focused.
    clipboard_write_text: a => {
      clipText = str(a.text);
      setClipFiles(null);
      try { void navigator.clipboard?.writeText(clipText).catch(() => {}); } catch { /* no clipboard */ }
      return null;
    },
    clipboard_read_text: () => clipText,
    // A tab dragged out of its window, or Move to New Window (src/tabMoves.ts):
    // the demo has one window. The tab stays where it was.
    tab_drop_zones: () => null,
    tab_drag_start: notInDemo("Moving a tab to another window"),
    tab_drag_hover: () => null,
    tab_drag_release: () => "cancelled",
    tab_drag_cancel: () => null,
    tab_to_new_window: () => { throw "Moving a tab to a new window isn't available in the browser demo."; },
    // Preferences → Updates and Help → Check for Updates: the demo contacts
    // nothing. With no info, Preferences shows the switch and what a check
    // would send; a check says it's the app's.
    update_info: () => null,
    update_check: () => { throw "Checking for updates is the app's job; the browser demo doesn't."; },
    update_install: () => { throw "The browser demo has nothing to install."; },
    update_cancel: () => null,
    // The app zooms its whole webview. A page can't zoom itself that way (CSS
    // `zoom` would misplace menus and drags), so the demo leaves it to the
    // browser.
    "plugin:webview|set_webview_zoom": a => {
      if (Number(a.value) !== 1) hooks.notice("Zoom scales the whole window in the app. In the browser demo, use the browser's zoom.");
      return null;
    },

    // @tauri-apps/api/path's documentDir() and the rest (Go → Documents…),
    // by BaseDirectory number. Tauri rejects a folder the OS has none for.
    "plugin:path|resolve_directory": a => {
      const name = USER_DIRS[Number(a.directory)];
      if (!name) throw "unknown path";
      return name === "~" ? HOME : join(HOME, name);
    },
    "plugin:app|version": () => __DEMO_VERSION__,
    "plugin:app|name": () => "glasshouse",
    "plugin:app|tauri_version": () => "2",
    "plugin:dialog|open": () => null,
  };

  async function invoke(cmd: string, args: Args = {}): Promise<unknown> {
    const h = handlers[cmd];
    if (!h) {
      if (cmd.startsWith("plugin:window|is_")) return false;
      return null;
    }
    try {
      return await h(args);
    } catch (e) {
      // The real backend rejects with a plain string.
      throw e instanceof Error ? e.message : e;
    }
  }

  /** The newest open shell, which the scenes type into. */
  const latestShell = () => [...shells.values()].pop();

  return {
    invoke,
    vfs,
    repo,
    now,
    typeIntoShell: (data: string) => latestShell()?.write(data),
    shellReady: () => !!latestShell()?.started,
  };
}
