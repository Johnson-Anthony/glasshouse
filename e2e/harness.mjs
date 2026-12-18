// What the e2e suite runs on: the app binary, tauri-driver and the native
// WebDriver, a scratch environment and fixture, and the artifacts kept from
// each run. See "End-to-end tests" in docs/ARCHITECTURE.md.
//
// Environment overrides:
//   E2E_APP            the app binary (default: the debug build)
//   E2E_TAURI_DRIVER   tauri-driver (default: ~/.cargo/bin, then PATH)
//   E2E_NATIVE_DRIVER  WebKitWebDriver / msedgedriver (default: PATH on
//                      Linux, $EDGEWEBDRIVER\msedgedriver.exe on Windows)
//   E2E_ARTIFACTS      where artifacts go (default: e2e/artifacts)
//   E2E_SESSION_DEADLINE_MS  how long the app may take to start (120 s)
//   E2E_WM             Linux: a window manager to start on the Xvfb display
//                      first (`marco`, say), for the steps only a window
//                      manager can answer, such as full screen. Without one
//                      those steps are noted and skipped.
//   E2E_COMPOSITOR     Linux: run the app on a Wayland compositor instead of
//                      the Xvfb display: weston, mutter, kwin or sway
//                      (startCompositor, through startWindowManager). The OS
//                      clipboard is then wl-clipboard's. Not with E2E_WM.
import { execFileSync, spawn } from "node:child_process";
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { connect, createServer } from "node:net";
import { homedir, tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const IS_WINDOWS = process.platform === "win32";
export const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
export const ARTIFACTS = resolve(process.env.E2E_ARTIFACTS ?? join(ROOT, "e2e", "artifacts"));
export const SESSION_DEADLINE_MS = Number(process.env.E2E_SESSION_DEADLINE_MS) || 120_000;

const exe = name => (IS_WINDOWS ? `${name}.exe` : name);

export function appPath() {
  const app = resolve(process.env.E2E_APP ?? join(ROOT, "src-tauri", "target", "debug", exe("glasshouse")));
  if (!existsSync(app)) throw new Error(`no app at ${app}: build it with \`pnpm tauri build --debug --no-bundle\` (or set E2E_APP)`);
  return app;
}

function tauriDriverPath() {
  if (process.env.E2E_TAURI_DRIVER) return process.env.E2E_TAURI_DRIVER;
  const cargoBin = join(process.env.CARGO_HOME ?? join(homedir(), ".cargo"), "bin", exe("tauri-driver"));
  return existsSync(cargoBin) ? cargoBin : exe("tauri-driver");
}

function nativeDriverPath() {
  if (process.env.E2E_NATIVE_DRIVER) return process.env.E2E_NATIVE_DRIVER;
  if (IS_WINDOWS && process.env.EDGEWEBDRIVER) return join(process.env.EDGEWEBDRIVER, "msedgedriver.exe");
  return null; // tauri-driver looks on PATH
}

/** The capabilities for New Session. On Windows the browser log is asked
 *  for too: it's the only place an error from before the session shows. */
export function capabilities(app, { browserLog = IS_WINDOWS } = {}) {
  return {
    "tauri:options": { application: app },
    ...(browserLog ? { "ms:loggingPrefs": { browser: "ALL" } } : {}),
  };
}

/** Linux: the LC_TIME the app is started with, for the dates flow, or null.
 *  `E2E_LC_TIME` if it's set; else de_DE.UTF-8 when `locale -a` lists it
 *  (CI makes it with locale-gen). Only an installed locale is picked by
 *  default: with one the C library lacks, GTK's setlocale(LC_ALL, "")
 *  fails and the whole process falls back to the "C" locale. Windows takes
 *  the regional format from the user's profile, so there's nothing to set. */
export function timeLocale() {
  if (IS_WINDOWS) return null;
  if (process.env.E2E_LC_TIME) return process.env.E2E_LC_TIME;
  try {
    const installed = execFileSync("locale", ["-a"], { encoding: "utf8", timeout: 10_000 }).split("\n");
    return installed.some(l => /^de_DE\.utf-?8$/i.test(l.trim())) ? "de_DE.UTF-8" : null;
  } catch {
    return null;
  }
}

/** The known folders the Linux scratch home gets, as XDG names them. */
const XDG_USER_DIRS = { DESKTOP: "Desktop", DOCUMENTS: "Documents", DOWNLOAD: "Downloads", PICTURES: "Pictures" };

/** A fresh scratch folder for this run: on Linux it's also the app's home. */
export function makeScratch() {
  return realpathSync.native(mkdtempSync(join(tmpdir(), "glasshouse-e2e-")));
}

/** The environment tauri-driver, the native driver and the app run in, and
 *  the command to start tauri-driver through (`wrap`).
 *
 *  Linux: only what a session needs to reach this run's own display, plus
 *  a scratch HOME and XDG dirs, so a local run never reads or writes the
 *  user's settings, and never opens on their Wayland desktop. tauri-driver
 *  runs under its own session bus (sessionBus), started in that same env.
 *  Windows has no such redirect (known folders come from the profile), so
 *  it runs as the runner's user, without admin rights (startDriver). */
export function appEnv(scratch) {
  if (IS_WINDOWS) return { env: { ...process.env }, home: homedir(), wrap: [] };
  if (!process.env.DISPLAY) throw new Error("no DISPLAY: run the suite through `pnpm e2e` (xvfb-run)");
  const keep = ["PATH", "LANG", "LANGUAGE", "TZ", "USER", "LOGNAME", "SHELL", "DISPLAY", "XAUTHORITY", "RUST_BACKTRACE", "RUST_LOG"];
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (keep.includes(k) || k.startsWith("LC_") || k.startsWith("WEBKIT_")) env[k] = v;
  }
  // Dates in another country's format than the ISO one a "C" or C.UTF-8
  // run gives: LC_ALL would decide for every category, so it goes.
  const lcTime = timeLocale();
  if (lcTime) {
    env.LC_TIME = lcTime;
    delete env.LC_ALL;
  }
  const home = join(scratch, "home");
  const runtime = join(scratch, "runtime");
  Object.assign(env, {
    HOME: home,
    XDG_CONFIG_HOME: join(home, ".config"),
    XDG_DATA_HOME: join(home, ".local", "share"),
    XDG_STATE_HOME: join(home, ".local", "state"),
    XDG_CACHE_HOME: join(home, ".cache"),
    XDG_RUNTIME_DIR: runtime,
    GDK_BACKEND: "x11",
    // No accessibility bus to start, and nothing left running from one.
    NO_AT_BRIDGE: "1",
    // WebKitGTK's DMA-BUF renderer can draw blank with no GPU (Xvfb).
    WEBKIT_DISABLE_DMABUF_RENDERER: env.WEBKIT_DISABLE_DMABUF_RENDERER ?? "1",
    LIBGL_ALWAYS_SOFTWARE: "1",
  });
  for (const k of ["XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME", "XDG_CACHE_HOME"]) mkdirSync(env[k], { recursive: true });
  mkdirSync(runtime, { mode: 0o700 });
  const dirs = Object.entries(XDG_USER_DIRS).map(([key, name]) => {
    mkdirSync(join(home, name));
    return `XDG_${key}_DIR="$HOME/${name}"`;
  });
  writeFileSync(join(env.XDG_CONFIG_HOME, "user-dirs.dirs"), dirs.join("\n") + "\n");
  return { env, home, wrap: sessionBus(scratch, env) };
}

/** A private session bus for the run: `dbus-run-session` with a config of
 *  our own. The standard config would let anything the app or WebKitGTK
 *  asks for start on demand (xdg-desktop-portal, gvfs, the a11y bus, a
 *  keyring), and those would see the user's real runtime folder; one such
 *  start held the app's first window for 25 s here. This bus starts only
 *  services in the scratch home's dbus-1/services, which is empty unless a
 *  test puts one there. */
function sessionBus(scratch, env) {
  const xml = s => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const services = join(env.XDG_DATA_HOME, "dbus-1", "services");
  mkdirSync(services, { recursive: true });
  const config = join(scratch, "session-bus.conf");
  writeFileSync(config, `<!DOCTYPE busconfig PUBLIC "-//freedesktop//DTD D-Bus Bus Configuration 1.0//EN"
 "http://www.freedesktop.org/standards/dbus/1.0/busconfig.dtd">
<busconfig>
  <type>session</type>
  <listen>unix:dir=${xml(env.XDG_RUNTIME_DIR)}</listen>
  <auth>EXTERNAL</auth>
  <servicedir>${xml(services)}</servicedir>
  <policy context="default">
    <allow send_destination="*" eavesdrop="true"/>
    <allow eavesdrop="true"/>
    <allow own="*"/>
  </policy>
</busconfig>
`);
  return ["dbus-run-session", `--config-file=${config}`, "--"];
}

/** The fixture folder Go to Path opens. A space in its name, and entries of
 *  each kind, one with a non-ASCII name. Nothing hidden: what's hidden
 *  differs between the platforms, and isn't this flow's question. */
export function makeFixture(scratch) {
  const dir = join(scratch, "e2e fixture");
  mkdirSync(dir);
  mkdirSync(join(dir, "alpha"));
  writeFileSync(join(dir, "beta.txt"), "beta\n");
  writeFileSync(join(dir, "Gamma notes.md"), "# gamma\n");
  writeFileSync(join(dir, "naïve café.json"), "{}\n");
  return { path: dir, names: ["alpha", "beta.txt", "Gamma notes.md", "naïve café.json"] };
}

/** Write a zip of stored (uncompressed) entries to `path`, for the archive
 *  flow, with no tool but Node. `files`: [name, text], a name ending in "/"
 *  a folder. Names are UTF-8 (flag bit 11). */
export function writeZip(path, files) {
  const crc32 = buf => {
    let crc = ~0;
    for (const b of buf) {
      crc ^= b;
      for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
    return ~crc >>> 0;
  };
  const parts = [];
  const central = [];
  let offset = 0;
  for (const [name, text] of files) {
    const data = Buffer.from(name.endsWith("/") ? "" : text, "utf8");
    const nameBytes = Buffer.from(name, "utf8");
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(0x21, 12); // 1980-01-01
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    parts.push(local, nameBytes, data);
    const head = Buffer.alloc(46);
    head.writeUInt32LE(0x02014b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(20, 6);
    head.writeUInt16LE(0x0800, 8);
    head.writeUInt16LE(0x21, 14);
    head.writeUInt32LE(crc, 16);
    head.writeUInt32LE(data.length, 20);
    head.writeUInt32LE(data.length, 24);
    head.writeUInt16LE(nameBytes.length, 28);
    head.writeUInt32LE(name.endsWith("/") ? 0x10 : 0, 38);
    head.writeUInt32LE(offset, 42);
    central.push(head, nameBytes);
    offset += 30 + nameBytes.length + data.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  writeFileSync(path, Buffer.concat([...parts, dir, end]));
}

/** Linux: a folder the debug build takes for a FAT drive, which holds no
 *  links and no name with `: ? * " < > |` in it. `env` gets the variable
 *  that says so (GLASSHOUSE_DEBUG_FS_TYPE, read by fs_type_of in
 *  src-tauri/src/commands/system.rs, in debug builds only). Mounting a real
 *  FAT image needs root, which a test must never use.
 *
 *  The folder is on /dev/shm when that's another device than the scratch
 *  folder, so a move into it has to copy and delete; `otherDevice` says
 *  whether it is. The caller removes `path`. */
export function makeFatFolder(scratch, env) {
  let path = null;
  try {
    path = realpathSync.native(mkdtempSync("/dev/shm/glasshouse-e2e-fat-"));
    if (statSync(path).dev === statSync(scratch).dev) {
      rmSync(path, { recursive: true, force: true });
      path = null;
    }
  } catch {
    path = null; // no /dev/shm, or it isn't ours to write
  }
  const otherDevice = path !== null;
  if (path === null) {
    path = join(scratch, "fat drive");
    mkdirSync(path);
  }
  env.GLASSHOUSE_DEBUG_FS_TYPE = `${path}=vfat`;
  return { path, otherDevice };
}

const xclip = (args, options) => execFileSync("xclip", ["-selection", "clipboard", ...args], { timeout: 10_000, ...options });

/** With E2E_COMPOSITOR: the environment that reaches the compositor (set by
 *  startCompositor), for wl-clipboard and the desktop screenshot. */
let wayland = null;

/** Linux on a compositor: wl-paste or wl-copy on this run's Wayland display. */
const wlClip = (bin, args, options) => {
  try {
    return execFileSync(bin, args, { timeout: 10_000, env: wayland.env, ...options });
  } catch (e) {
    if (e.code === "ENOENT") throw new Error(`${bin} isn't installed: the clipboard flow needs it on Wayland (apt install wl-clipboard)`);
    throw e;
  }
};

/** Runs e2e/windows-clipboard.ps1, which reads and fills the clipboard as
 *  Explorer and Notepad do, and returns what it printed. */
function winClipboard(args) {
  const script = join(ROOT, "e2e", "windows-clipboard.ps1");
  const out = execFileSync("powershell.exe", ["-NoProfile", "-STA", "-ExecutionPolicy", "Bypass", "-File", script, ...args],
    { encoding: "utf8", timeout: 60_000, stdio: ["ignore", "pipe", "inherit"] });
  return out.replace(/^\uFEFF/, "").trim();
}

/** The OS clipboard as another app sees it and fills it: xclip on this
 *  run's X display, PowerShell on Windows. */
export const osClipboard = {
  /** The files a file manager would paste and whether it would move them;
   *  null when the clipboard holds no files. */
  files() {
    if (IS_WINDOWS) {
      const { cut, paths } = JSON.parse(winClipboard(["-Read"]));
      return paths.length > 0 ? { cut, paths } : null;
    }
    const lines = (this.target("x-special/gnome-copied-files") ?? "").split("\n").filter(Boolean);
    if (lines.length < 2 || !["cut", "copy"].includes(lines[0])) return null;
    return { cut: lines[0] === "cut", paths: lines.slice(1).map(uri => fileURLToPath(uri)) };
  },

  /** Its text; null when it holds none. */
  text() {
    return IS_WINDOWS ? JSON.parse(winClipboard(["-Read"])).text : this.target("UTF8_STRING");
  },

  /** Linux: what one target holds, as text; null when it isn't offered.
   *  "TARGETS" lists them, one a line. */
  target(name) {
    if (wayland) {
      try {
        const args = name === "TARGETS" ? ["--list-types"] : ["--no-newline", "--type", name];
        return wlClip("wl-paste", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
      } catch (e) {
        if (e.message.includes("isn't installed")) throw e;
        return null;
      }
    }
    try {
      return xclip(["-o", "-t", name], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    } catch (e) {
      if (e.code === "ENOENT") throw new Error("xclip isn't installed: the clipboard flow needs it (apt install xclip)");
      return null;
    }
  },

  /** Another app's Copy (or Cut) of files. Linux: `as` is the one target
   *  offered (xclip offers one): GNOME's, which says cut or copy, or
   *  text/uri-list, which is always a copy. */
  putFiles(paths, { cut = false, as = "x-special/gnome-copied-files" } = {}) {
    if (IS_WINDOWS) {
      const list = join(ARTIFACTS, "clipboard-files.txt");
      writeFileSync(list, paths.join("\n") + "\n");
      winClipboard(["-FilesFrom", list, ...(cut ? ["-Cut"] : [])]);
      return;
    }
    const uris = paths.map(p => pathToFileURL(p).href);
    if (as === "text/uri-list" && cut) throw new Error("text/uri-list alone can't say cut");
    const data = as === "text/uri-list" ? uris.map(u => `${u}\r\n`).join("") : [cut ? "cut" : "copy", ...uris].join("\n");
    this.put(as, data);
  },

  /** Another app's copy of text. */
  putText(text) {
    if (IS_WINDOWS) winClipboard(["-Text", text]);
    else this.put("UTF8_STRING", text);
  },

  /** Linux: offers `data` as the one target `name`. xclip (or wl-copy)
   *  stays behind to answer for it; with its output not a pipe, this
   *  returns once it has the data. */
  put(name, data) {
    if (wayland) wlClip("wl-copy", ["--type", name], { input: data, stdio: ["pipe", "ignore", "ignore"] });
    else xclip(["-i", "-t", name], { input: data, stdio: ["pipe", "ignore", "ignore"] });
  },
};

function freePort() {
  return new Promise((ok, fail) => {
    const srv = createServer();
    srv.unref();
    srv.on("error", fail);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => ok(port));
    });
  });
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

/** Whether `bin` is a file, or a name found on the env's PATH. */
function found(bin, env) {
  if (bin.includes("/") || bin.includes("\\")) return existsSync(bin);
  return (env.PATH ?? env.Path ?? "").split(delimiter).some(dir => dir && existsSync(join(dir, bin)));
}

/** One argument as the Windows C runtime parses a command line. */
function quoteWindowsArg(arg) {
  if (arg && !/[\s"]/.test(arg)) return arg;
  let out = '"';
  let slashes = 0;
  for (const ch of arg) {
    if (ch === "\\") { slashes++; continue; }
    out += "\\".repeat(ch === '"' ? slashes * 2 + 1 : slashes) + ch;
    slashes = 0;
  }
  return out + "\\".repeat(slashes * 2) + '"';
}

/** Starts tauri-driver (through `wrap`, if any) on free ports, its output
 *  and the native driver's (and so the app's stderr) going to `logFile`,
 *  and waits until it answers /status. On Linux it leads its own process
 *  group, which `stop` ends, so the bus, the native driver and the app go
 *  with it whatever state they're in.
 *
 *  On Windows it starts through e2e/unelevated.ps1, so the driver and the
 *  app run without admin rights even when the suite runs elevated, as on
 *  GitHub's runners: an elevated WebView2 ignores the WEBVIEW2_* variables
 *  msedgedriver turns remote debugging on with, and no session starts. */
export async function startDriver({ env, wrap = [], logFile }) {
  const port = await freePort();
  const nativePort = await freePort();
  const args = ["--port", String(port), "--native-port", String(nativePort)];
  const native = nativeDriverPath();
  if (native) args.push("--native-driver", native);
  const bin = tauriDriverPath();
  for (const need of [bin, ...wrap.slice(0, 1)]) {
    if (!found(need, env)) throw new Error(`${need} not found${need === bin ? " (install it with `cargo install tauri-driver --version 2.1.0 --locked`)" : ""}`);
  }
  let command = [...wrap, bin, ...args];
  if (IS_WINDOWS) {
    env = { ...env, E2E_UNELEVATED_COMMAND: command.map(quoteWindowsArg).join(" ") };
    command = ["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(ROOT, "e2e", "unelevated.ps1")];
  }
  const log = openSync(logFile, "w");
  const proc = spawn(command[0], command.slice(1), { env, stdio: ["ignore", log, log], detached: !IS_WINDOWS });
  closeSync(log);
  let exited = null;
  let spawnError = null;
  proc.on("exit", (code, signal) => { exited = signal ?? code; });
  proc.on("error", e => { spawnError = e; });

  const killTree = sig => {
    try {
      if (IS_WINDOWS) execFileSync("taskkill", ["/PID", String(proc.pid), "/T", "/F"], { stdio: "ignore" });
      else process.kill(-proc.pid, sig);
    } catch { /* already gone */ }
  };
  // However node ends, leave nothing running.
  const onExit = () => killTree("SIGKILL");
  process.on("exit", onExit);

  const stop = async () => {
    killTree("SIGTERM");
    for (let i = 0; i < 50 && exited === null; i++) await sleep(100);
    if (!IS_WINDOWS) {
      // The group outlives tauri-driver if the app or the native driver
      // ignored SIGTERM.
      await sleep(300);
      killTree("SIGKILL");
    }
    process.off("exit", onExit);
  };

  const base = `http://127.0.0.1:${port}`;
  const end = Date.now() + 30_000;
  let failure = null;
  while (!failure) {
    await sleep(200);
    if (spawnError) failure = `couldn't start ${command[0]}: ${spawnError.message}`;
    else if (exited !== null) failure = `tauri-driver exited (${exited}) before answering; see ${logFile}`;
    else {
      try {
        const res = await fetch(`${base}/status`, { signal: AbortSignal.timeout(2_000) });
        if (res.ok) break;
      } catch { /* not listening yet */ }
      if (Date.now() > end) failure = `tauri-driver didn't answer /status in 30 s; see ${logFile}`;
    }
  }
  if (failure) {
    await stop();
    throw new Error(failure);
  }
  return { base, bin, native, stop };
}

/** Linux, with E2E_WM set: that window manager, started on the run's
 *  display in the app's scratch environment (no settings service: GSettings
 *  stays in memory), once it has said it's there (`_NET_SUPPORTING_WM_CHECK`
 *  on the root window, read with xprop). Null without E2E_WM. Its output
 *  goes to `logFile`. */
export async function startWindowManager(env, logFile) {
  const wm = process.env.E2E_WM;
  if (!IS_WINDOWS && process.env.E2E_COMPOSITOR) {
    if (wm) throw new Error("E2E_WM and E2E_COMPOSITOR can't both be set");
    return startCompositor(env, logFile);
  }
  if (IS_WINDOWS || !wm) return null;
  const log = openSync(logFile, "w");
  const proc = spawn(wm, [], { env: { ...env, GSETTINGS_BACKEND: "memory" }, stdio: ["ignore", log, log] });
  closeSync(log);
  let exited = null;
  proc.on("exit", (code, signal) => { exited = signal ?? code; });
  proc.on("error", e => { exited = e.message; });
  const onExit = () => proc.kill("SIGKILL");
  process.on("exit", onExit);
  const stop = async () => {
    proc.kill("SIGTERM");
    for (let i = 0; i < 30 && exited === null; i++) await sleep(100);
    if (exited === null) proc.kill("SIGKILL");
    process.off("exit", onExit);
  };
  const end = Date.now() + 15_000;
  for (;;) {
    await sleep(200);
    if (exited !== null) throw new Error(`${wm} exited (${exited}); see ${logFile}`);
    try {
      const said = execFileSync("xprop", ["-root", "_NET_SUPPORTING_WM_CHECK"], { env, encoding: "utf8", timeout: 5_000 });
      if (/window id/.test(said)) return { name: wm, stop };
    } catch { /* xprop failed: try again */ }
    if (Date.now() > end) {
      await stop();
      throw new Error(`${wm} didn't take the display in 15 s; see ${logFile}`);
    }
  }
}

/** The Wayland compositors E2E_COMPOSITOR can name, each with a 1920x1080
 *  output, listening on `socket` in the scratch XDG_RUNTIME_DIR (sway picks
 *  its own name). All run headless but weston: its headless backend has no
 *  seat (no keyboard or pointer), and GTK can't take keys or the clipboard
 *  without one, so weston runs on its X11 backend, in a window on the run's
 *  Xvfb display (`x11`). Sway's headless seat has no keyboard either, and
 *  mutter's acts the same: the app's windows get no keyboard focus there,
 *  and Wayland refuses their clipboard, so the clipboard flow can't pass.
 *  (A virtual keyboard from wtype doesn't help: its keymap holds only the
 *  keys it types, and GTK maps WebDriver's keys through it.) */
const COMPOSITORS = {
  weston: socket => ({ argv: ["weston", "--backend=x11", "--renderer=pixman", "--width=1920", "--height=1080", `--socket=${socket}`, "--idle-time=0", "--no-config"], x11: true }),
  mutter: socket => ({ argv: ["mutter", "--headless", "--virtual-monitor", "1920x1080", "--wayland", "--no-x11", "--sm-disable", "--wayland-display", socket] }),
  // KWIN_COMPOSE=Q: its software (QPainter) compositing.
  kwin: socket => ({ env: { KWIN_COMPOSE: "Q" }, argv: ["kwin_wayland", "--virtual", "--width", "1920", "--height", "1080", "--socket", socket, "--no-lockscreen", "--no-global-shortcuts", "--no-kactivities"] }),
  sway: (socket, scratch) => {
    const config = join(scratch, "sway.conf");
    writeFileSync(config, "output HEADLESS-1 resolution 1920x1080\n");
    return { argv: ["sway", "--config", config], env: { WLR_BACKENDS: "headless", WLR_RENDERER: "pixman", WLR_LIBINPUT_NO_DEVICES: "1" }, ownSocket: true };
  },
};

/** The Wayland sockets in a runtime folder. */
const waylandSockets = dir => readdirSync(dir).filter(n => /^wayland-[^.]+$/.test(n));

/** Whether a Unix socket takes a connection. */
const answers = path => new Promise(ok => {
  const s = connect(path);
  s.once("connect", () => { s.destroy(); ok(true); });
  s.once("error", () => ok(false));
});

/** Linux, with E2E_COMPOSITOR set: that compositor, started headless in the
 *  app's scratch environment, on a private bus of its own (`sessionBus`'s
 *  config: mutter and kwin want one), once its socket takes a connection.
 *  Then `env` is changed so the app can only use it: WAYLAND_DISPLAY set,
 *  GDK_BACKEND=wayland, DISPLAY and XAUTHORITY gone. Its output goes to
 *  `logFile`. */
async function startCompositor(env, logFile) {
  const name = process.env.E2E_COMPOSITOR;
  const make = COMPOSITORS[name];
  if (!make) throw new Error(`E2E_COMPOSITOR=${name}: not one of ${Object.keys(COMPOSITORS).join(", ")}`);
  const runtime = env.XDG_RUNTIME_DIR;
  const scratch = resolve(env.HOME, "..");
  const socket = "wayland-e2e";
  const { argv, env: extra = {}, ownSocket = false, x11 = false } = make(socket, scratch);
  const compEnv = { ...env, ...extra, GSETTINGS_BACKEND: "memory", XDG_SESSION_TYPE: "wayland" };
  for (const k of [...(x11 ? [] : ["DISPLAY", "XAUTHORITY"]), "WAYLAND_DISPLAY", "GDK_BACKEND"]) delete compEnv[k];
  if (!found(argv[0], compEnv)) throw new Error(`${argv[0]} not found: install it to run E2E_COMPOSITOR=${name}`);
  const before = new Set(waylandSockets(runtime));
  const command = [...sessionBus(scratch, env), ...argv];
  const log = openSync(logFile, "w");
  const proc = spawn(command[0], command.slice(1), { env: compEnv, stdio: ["ignore", log, log], detached: true });
  closeSync(log);
  let exited = null;
  proc.on("exit", (code, signal) => { exited = signal ?? code; });
  proc.on("error", e => { exited = e.message; });
  const kill = sig => { try { process.kill(-proc.pid, sig); } catch { /* gone */ } };
  const onExit = () => kill("SIGKILL");
  process.on("exit", onExit);
  const stop = async () => {
    wayland = null;
    kill("SIGTERM");
    for (let i = 0; i < 50 && exited === null; i++) await sleep(100);
    kill("SIGKILL");
    process.off("exit", onExit);
  };
  const end = Date.now() + 30_000;
  for (;;) {
    await sleep(200);
    if (exited !== null) throw new Error(`${name} exited (${exited}); see ${logFile}`);
    const got = ownSocket ? waylandSockets(runtime).find(n => !before.has(n)) : waylandSockets(runtime).find(n => n === socket);
    if (got && await answers(join(runtime, got))) {
      for (const k of ["DISPLAY", "XAUTHORITY"]) delete env[k];
      Object.assign(env, { WAYLAND_DISPLAY: got, GDK_BACKEND: "wayland", XDG_SESSION_TYPE: "wayland" });
      wayland = { name, x11, env: { ...env } };
      return { name: `${name} (Wayland, ${x11 ? "in a window on the X display" : "headless"})`, stop };
    }
    if (Date.now() > end) {
      await stop();
      throw new Error(`${name} didn't open a Wayland socket in 30 s; see ${logFile}`);
    }
  }
}

/** A screenshot of the whole screen, taken while the app is open: on Xvfb
 *  with ImageMagick, on Windows with CopyFromScreen (windows-desktop.ps1,
 *  which also writes who's logged on, the screens and the app's window).
 *  Returns what it couldn't do, or null. */
export function captureDesktop(dir) {
  try {
    if (IS_WINDOWS) {
      execFileSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(ROOT, "e2e", "windows-desktop.ps1"), "-OutDir", dir], { stdio: "inherit", timeout: 60_000 });
    } else if (wayland && !wayland.x11) {
      // grim needs wlr-screencopy, which sway has and the others don't.
      if (wayland.name !== "sway") return `no desktop screenshot on ${wayland.name}`;
      execFileSync("grim", [join(dir, "desktop.png")], { env: wayland.env, stdio: "inherit", timeout: 30_000 });
    } else {
      execFileSync("import", ["-display", process.env.DISPLAY, "-window", "root", join(dir, "desktop.png")], { stdio: "inherit", timeout: 30_000 });
    }
    return null;
  } catch (e) {
    return `desktop screenshot failed: ${e.message}`;
  }
}
