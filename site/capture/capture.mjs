// Records the project site's images from the built demo (docs/demo): serves
// docs/ the way GitHub Pages does (under /glasshouse/), drives headless
// Chromium over the DevTools protocol, runs demo scenes and saves stills to
// docs/media/. Needs chromium and ffmpeg on PATH; run `pnpm site:build` first.
//
//   pnpm site:capture            all stills
//   pnpm site:capture hero       only the jobs whose name starts with "hero"
//   pnpm site:capture clip-git   one tour clip
//   pnpm site:capture page <dir> screenshots of the landing page itself, for
//                                review (desktop and phone), saved to <dir>
//   pnpm site:capture check      behavior checks of the landing page
//   pnpm site:capture a11y       checks of the demo's accessibility tree (what
//                                a screen reader is given); `a11y dump [keys]`
//                                prints the tree, after pressing the keys
//   pnpm site:capture themes <dir> the demo in some of the themes and looks
//                                (Preferences → presets), for review, saved
//                                to <dir>
import { spawn, execFileSync } from "node:child_process";
import { createReadStream, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const DOCS = join(ROOT, "docs");
const MEDIA = join(DOCS, "media");
const W = 1280;
const H = 800;
const THEMES = ["tokyo-night", "catppuccin-mocha", "gruvbox-dark", "rose-pine", "everforest", "solarized-dark", "green-crt", "synthwave"];

// ---- jobs ----
/** @type {Array<{ name: string, theme: string, scene: string, out: string, og?: boolean }>} */
const JOBS = THEMES.map(theme => ({ name: `hero-${theme}`, theme, scene: "hero", out: `hero-${theme}`, og: theme === "tokyo-night" }));

/** Tour clips: one scene each, recorded in the default theme. */
const CLIPS = ["terminal", "tabs", "git", "quicklook", "paste", "palette"]
  .map(scene => ({ name: `clip-${scene}`, scene, out: `tour-${scene}` }));
const CLIP_W = 1600; // encoded width; captured at 2x and scaled down
const FPS = 30;

/** Landing-page review shots; not part of the site. */
const PAGE_JOBS = [
  { name: "page-desktop", width: 1440, height: 900, mobile: false, theme: "tokyo-night", full: true },
  { name: "page-desktop-synthwave-demo", width: 1440, height: 900, mobile: false, theme: "synthwave", startDemo: true },
  { name: "page-phone", width: 390, height: 844, mobile: true, theme: "tokyo-night", full: true },
];

/** Theme review shots: the demo's hero scene in a theme and a look preset
 *  (site/demo/mock/install.ts reads ?look=), and Preferences open on one. */
const THEME_SHOTS = [
  { theme: "glasshouse-light", look: "standard" },
  { theme: "glasshouse-dark", look: "standard" },
  { theme: "catppuccin-latte", look: "standard" },
  { theme: "github-light", look: "compact" },
  { theme: "nord", look: "standard" },
  { theme: "dracula", look: "compact" },
  { theme: "high-contrast-dark", look: "contrast" },
  { theme: "high-contrast-light", look: "contrast" },
  { theme: "amber-crt", look: "retro" },
  { theme: "glasshouse-light", look: "standard", prefs: true },
  { theme: "tokyo-night", look: "terminal", prefs: true },
];

// ---- static server for docs/ at /glasshouse/ ----
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json",
  ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".txt": "text/plain" };

function serve() {
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    let rel = decodeURIComponent(url.pathname);
    if (!rel.startsWith("/glasshouse/")) { res.writeHead(404).end(); return; }
    rel = rel.slice("/glasshouse/".length);
    let file = normalize(join(DOCS, rel));
    if (!file.startsWith(DOCS)) { res.writeHead(403).end(); return; }
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
    if (!existsSync(file)) { res.writeHead(404).end(); return; }
    res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" });
    createReadStream(file).pipe(res);
  });
  return new Promise(r => server.listen(0, "127.0.0.1", () => r(server)));
}

// ---- minimal DevTools protocol client ----
// One Chromium start: the process, its profile and its DevTools port, or an
// error with the end of its stderr. Chromium writes DevToolsActivePort in two
// steps, so wait for the port line, not just the file.
async function startChromium(waitMs) {
  const profile = mkdtempSync(join(tmpdir(), "glasshouse-capture-"));
  const proc = spawn("chromium", [
    "--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`,
    "--no-first-run", "--no-default-browser-check", "--hide-scrollbars", "--mute-audio",
    "--disable-gpu", "--font-render-hinting=none", "about:blank",
  ], { stdio: ["ignore", "ignore", "pipe"] });
  let stderr = "";
  proc.stderr.on("data", d => { stderr += d; });
  const portFile = join(profile, "DevToolsActivePort");
  let port = "";
  for (let t = 0; t < waitMs && proc.exitCode === null && !port; t += 50) {
    await sleep(50);
    if (existsSync(portFile)) port = readFileSync(portFile, "utf8").split("\n")[0].trim();
  }
  if (port) return { proc, profile, port };
  proc.kill("SIGKILL");
  rmSync(profile, { recursive: true, force: true });
  throw new Error(`chromium didn't start (${proc.exitCode === null ? `no DevTools port after ${waitMs / 1000} s` : `exit ${proc.exitCode}`}):\n${stderr.slice(-2000)}`);
}

async function launchChromium() {
  // On the GitHub runner Chromium sometimes never opens its DevTools port
  // (it once held CI for 3 hours); a fresh process usually starts at once.
  let started;
  for (let attempt = 1; !started; attempt++) {
    try {
      started = await startChromium(20_000);
    } catch (e) {
      if (attempt === 3 || /\(exit \d+\)/.test(e.message)) throw e;
      console.error(`${e.message.split("\n")[0].replace(/:$/, "")}; trying again (${attempt + 1} of 3)`);
    }
  }
  const { proc, profile, port } = started;
  // However node ends (process.exit on an error included), don't leave a
  // headless Chromium running: one orphan sat at ~340 MB until found.
  process.on("exit", () => { if (proc.exitCode === null) proc.kill("SIGKILL"); });
  const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const page = pages.find(p => p.type === "page");
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0;
  const pending = new Map();
  const listeners = new Map();
  ws.onmessage = ev => {
    const msg = JSON.parse(String(ev.data));
    if (msg.id && pending.has(msg.id)) {
      const { resolve: ok, reject: fail } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) fail(new Error(`${msg.error.message} ${msg.error.data ?? ""}`));
      else ok(msg.result);
    } else if (msg.method) {
      for (const fn of listeners.get(msg.method) ?? []) fn(msg.params);
    }
  };
  const send = (method, params = {}) => new Promise((ok, fail) => {
    const n = ++id;
    pending.set(n, { resolve: ok, reject: fail });
    ws.send(JSON.stringify({ id: n, method, params }));
  });
  const once = method => new Promise(r => {
    const fn = p => { listeners.get(method).delete(fn); r(p); };
    if (!listeners.has(method)) listeners.set(method, new Set());
    listeners.get(method).add(fn);
  });
  const on = (method, fn) => {
    if (!listeners.has(method)) listeners.set(method, new Set());
    listeners.get(method).add(fn);
    return () => listeners.get(method).delete(fn);
  };
  const close = () => { ws.close(); proc.kill(); setTimeout(() => rmSync(profile, { recursive: true, force: true }), 500); };
  return { send, once, on, close };
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function evaluate(cdp, expression) {
  const r = await cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result.value;
}

async function load(cdp, url) {
  const loaded = cdp.once("Page.loadEventFired");
  await cdp.send("Page.navigate", { url });
  await loaded;
  // The app is ready once the first folder listing has rendered.
  for (let i = 0; i < 100; i++) {
    if (await evaluate(cdp, `!!document.querySelector(".row") && !!window.glasshouseDemo`)) return;
    await sleep(100);
  }
  throw new Error(`demo did not render: ${url}`);
}

function toWebp(png, out, quality = 82) {
  execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-i", png, "-c:v", "libwebp", "-quality", String(quality), "-compression_level", "6", out]);
}

async function shootPages(cdp, base, outDir) {
  mkdirSync(outDir, { recursive: true });
  for (const job of PAGE_JOBS) {
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: job.width, height: job.height, deviceScaleFactor: job.mobile ? 2 : 1, mobile: job.mobile });
    const loaded = cdp.once("Page.loadEventFired");
    await cdp.send("Page.navigate", { url: `${base}?review=${job.name}` });
    await loaded;
    await evaluate(cdp, `(() => { localStorage.setItem("glasshouse-site.theme", ${JSON.stringify(job.theme)}); document.querySelector('[data-choice=${JSON.stringify(job.theme)}]').click(); return document.fonts.ready.then(() => true); })()`);
    if (job.startDemo) {
      await evaluate(cdp, `(() => { const f = document.querySelector(".demo-frame"); f.scrollIntoView({ block: "center" }); document.getElementById("demo-start").click(); return true; })()`);
      for (let i = 0; i < 100 && !(await evaluate(cdp, `document.querySelector(".demo-frame")?.dataset.state === "running" && !!document.querySelector(".demo-frame iframe").contentDocument.querySelector(".row")`)); i++) await sleep(100);
      await evaluate(cdp, `document.querySelector(".demo-frame iframe").contentWindow.glasshouseDemo.runScene("hero", { speed: 0.5, cursor: false })`);
      await evaluate(cdp, `window.scrollBy(0, -120), true`);
    }
    await sleep(800);
    let params = { format: "png" };
    if (job.full) {
      const h = await evaluate(cdp, `document.documentElement.scrollHeight`);
      params = { ...params, captureBeyondViewport: true, clip: { x: 0, y: 0, width: job.width, height: h, scale: 1 } };
    }
    const shot = await cdp.send("Page.captureScreenshot", params);
    writeFileSync(join(outDir, `${job.name}.png`), Buffer.from(shot.data, "base64"));
    console.log(`${job.name}: ${join(outDir, `${job.name}.png`)}`);
  }
}

async function shootThemes(cdp, base, outDir) {
  mkdirSync(outDir, { recursive: true });
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  for (const job of THEME_SHOTS) {
    const name = `${job.prefs ? "prefs" : "app"}-${job.theme}-${job.look}`;
    await load(cdp, `${base}demo/?theme=${job.theme}&look=${job.look}`);
    await evaluate(cdp, `document.fonts.ready.then(() => true)`);
    if (job.prefs) {
      await evaluate(cdp, `document.body.dispatchEvent(new KeyboardEvent("keydown", { key: ",", code: "Comma", ctrlKey: true, bubbles: true })), true`);
      for (let i = 0; i < 50 && !(await evaluate(cdp, `!!document.querySelector(".prefs")`)); i++) await sleep(100);
      if (!(await evaluate(cdp, `!!document.querySelector(".prefs")`))) throw new Error(`${name}: Preferences didn't open`);
    } else {
      const ok = await evaluate(cdp, `window.glasshouseDemo.runScene("hero", { speed: 0.5, cursor: false })`);
      if (!ok) throw new Error("scene hero did not finish");
    }
    await sleep(700);
    const theme = await evaluate(cdp, `document.documentElement.dataset.theme`);
    if (theme !== job.theme) throw new Error(`${name}: the demo shows ${theme}`);
    const shot = await cdp.send("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(outDir, `${name}.png`), Buffer.from(shot.data, "base64"));
    console.log(`${name}: ${join(outDir, `${name}.png`)}`);
  }
}

/** Record one scene with the DevTools screencast and encode it with ffmpeg:
 *  WebM (VP9) and MP4 (H.264, for Safari) plus a WebP poster. */
async function recordClip(cdp, base, job, tmp) {
  await load(cdp, `${base}demo/?theme=tokyo-night`);
  await evaluate(cdp, `document.fonts.ready.then(() => true)`);
  const dir = mkdtempSync(join(tmp, `${job.out}-`));
  const frames = [];
  const off = cdp.on("Page.screencastFrame", p => {
    const file = join(dir, `f${String(frames.length).padStart(5, "0")}.jpg`);
    writeFileSync(file, Buffer.from(p.data, "base64"));
    frames.push({ file, t: p.metadata.timestamp ?? Date.now() / 1000 });
    void cdp.send("Page.screencastFrameAck", { sessionId: p.sessionId });
  });
  await cdp.send("Page.startScreencast", { format: "jpeg", quality: 92, maxWidth: W * 2, maxHeight: H * 2, everyNthFrame: 1 });
  await sleep(700);
  const ok = await evaluate(cdp, `window.glasshouseDemo.runScene(${JSON.stringify(job.scene)}, { speed: 1 })`);
  if (!ok) throw new Error(`scene ${job.scene} did not finish`);
  await sleep(1600);
  const end = Date.now() / 1000;
  await cdp.send("Page.stopScreencast");
  off();
  if (frames.length < 2) throw new Error(`${job.name}: no frames recorded`);
  // Frames arrive only when the page changes: each lasts until the next one.
  const lines = ["ffconcat version 1.0"];
  frames.forEach((f, i) => {
    const next = i + 1 < frames.length ? frames[i + 1].t : Math.max(end, f.t + 1);
    lines.push(`file '${f.file}'`, `duration ${Math.max(0.001, next - f.t).toFixed(4)}`);
  });
  lines.push(`file '${frames[frames.length - 1].file}'`);
  const list = join(dir, "list.txt");
  writeFileSync(list, lines.join("\n") + "\n");
  const vf = `fps=${FPS},scale=${CLIP_W}:-2:flags=lanczos,format=yuv420p`;
  const ff = args => execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", list, ...args]);
  const webm = join(MEDIA, `${job.out}.webm`);
  const mp4 = join(MEDIA, `${job.out}.mp4`);
  ff(["-vf", vf, "-c:v", "libvpx-vp9", "-crf", "38", "-b:v", "0", "-row-mt", "1", "-deadline", "good", "-cpu-used", "2", "-an", webm]);
  ff(["-vf", vf, "-c:v", "libx264", "-crf", "26", "-preset", "slow", "-tune", "animation", "-movflags", "+faststart", "-an", mp4]);
  // Poster: the clip's last frame, which shows the scene's result.
  toWebp(frames[frames.length - 1].file, join(MEDIA, `${job.out}.webp`), 80);
  rmSync(dir, { recursive: true, force: true });
  const kb = f => Math.round(statSync(f).size / 1024);
  console.log(`${job.name}: ${frames.length} frames, ${(end - frames[0].t).toFixed(1)} s, webm ${kb(webm)} KB, mp4 ${kb(mp4)} KB`);
}

/** Behavior checks of the landing page in a real (headless) browser. */
async function checkPage(cdp, base) {
  const results = [];
  const errors = [];
  const ok = (name, pass, detail = "") => { results.push({ name, pass, detail }); };
  cdp.on("Runtime.exceptionThrown", p => errors.push(p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text));
  cdp.on("Runtime.consoleAPICalled", p => { if (p.type === "error") errors.push(p.args.map(a => a.value ?? a.description).join(" ")); });
  cdp.on("Log.entryAdded", p => { if (p.entry.level === "error") errors.push(`${p.entry.text} ${p.entry.url ?? ""}`); });
  await cdp.send("Log.enable");
  const open = async (opts) => {
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: opts.width, height: opts.height, deviceScaleFactor: 1, mobile: !!opts.mobile });
    await cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: opts.reduce ? "reduce" : "no-preference" }] });
    const loaded = cdp.once("Page.loadEventFired");
    await cdp.send("Page.navigate", { url: `${base}?check=${Date.now()}` });
    await loaded;
    await evaluate(cdp, `localStorage.clear(), true`);
  };
  const js = expr => evaluate(cdp, expr);
  const video = `document.querySelector("#tour-stage video")`;

  // Desktop: tour plays when on screen, tabs switch clips.
  await open({ width: 1440, height: 900 });
  await js(`document.getElementById("tour-stage").scrollIntoView({ block: "center" }), true`);
  await sleep(3000);
  const t1 = await js(`${video}.currentTime`);
  ok("tour clip plays when on screen", t1 > 0.5 && !(await js(`${video}.paused`)), `t=${t1.toFixed(1)}`);
  await js(`document.querySelector('.tour-tab[data-scene="git"]').click(), true`);
  await sleep(2000);
  const src = await js(`${video}.currentSrc`);
  ok("tour tab switches the clip", src.includes("tour-git") && (await js(`${video}.currentTime`)) > 0.3, src);
  await js(`document.getElementById("tour-pause").click(), true`);
  await sleep(300);
  ok("tour pause button pauses", await js(`${video}.paused && document.getElementById("tour-pause").textContent === "Play"`));
  await js(`window.scrollTo(0, 0), true`);
  await sleep(500);

  // Theme picker.
  await js(`document.querySelector('[data-choice="everforest"]').click(), true`);
  ok("theme chip recolors page and hero",
    await js(`document.documentElement.dataset.theme === "everforest" && document.getElementById("hero-shot").getAttribute("src") === "media/hero-everforest.webp" && localStorage.getItem("glasshouse-site.theme") === "everforest"`));

  // "Run it in the live demo" starts the demo and runs the scene.
  await js(`document.querySelector('.tour-tab[data-scene="terminal"]').click(), document.getElementById("tour-run").click(), true`);
  let running = false;
  for (let i = 0; i < 80 && !running; i++) {
    await sleep(100);
    running = await js(`document.querySelector(".demo-frame").dataset.state === "running" && !!document.querySelector(".demo-frame iframe").contentDocument.querySelector(".row")`);
  }
  ok("live demo starts on demand", running);
  ok("live demo gets the page's theme", await js(`document.querySelector(".demo-frame iframe").contentDocument.documentElement.dataset.theme === "everforest"`));
  for (let i = 0; i < 150; i++) {
    await sleep(100);
    if (await js(`(document.querySelector(".demo-frame iframe").contentDocument.querySelector(".xterm-rows")?.textContent ?? "").includes("git log")`)) break;
  }
  const walk = await js(`(() => { const d = document.querySelector(".demo-frame iframe").contentDocument; return { xterm: !!d.querySelector(".xterm"), text: (d.querySelector(".xterm-rows")?.textContent ?? "").slice(0, 300), tab: d.querySelector(".tab.active")?.textContent ?? "" }; })()`);
  ok("walkthrough runs in the live demo", walk.xterm && walk.text.includes("git log"), JSON.stringify(walk));
  // Esc twice inside the demo hands keyboard focus back to the page.
  await js(`document.querySelector(".demo-frame iframe").focus(), document.querySelector(".demo-frame iframe").contentDocument.querySelector(".pane")?.focus(), true`);
  for (let i = 0; i < 2; i++) {
    await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await sleep(120);
  }
  await sleep(300);
  ok("Esc twice leaves the demo", await js(`document.activeElement && document.activeElement.id === "demo-fullscreen"`));
  await js(`document.querySelector('[data-choice="green-crt"]').click(), true`);
  await sleep(300);
  ok("theme chip recolors the running demo", await js(`document.querySelector(".demo-frame iframe").contentDocument.documentElement.dataset.theme === "green-crt"`));

  // Reduced motion: nothing plays by itself.
  await open({ width: 1440, height: 900, reduce: true });
  await js(`document.getElementById("tour-stage").scrollIntoView({ block: "center" }), true`);
  await sleep(2000);
  ok("reduced motion: tour doesn't autoplay", await js(`${video}.paused && ${video}.currentTime === 0 && document.getElementById("tour-pause").textContent === "Play"`));
  ok("reduced motion: no transitions", await js(`getComputedStyle(document.body).transitionDuration.split(",").every(d => parseFloat(d) === 0)`));

  // Phones: no sideways scrolling, demo replaced by a link.
  for (const width of [320, 375, 414]) {
    await open({ width, height: 800, mobile: true });
    const over = await js(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
    ok(`phone ${width}px: no horizontal scroll`, over <= 0, `overflow=${over}`);
  }
  ok("phone: live demo frame hidden, link shown", await js(`getComputedStyle(document.querySelector(".demo-frame")).display === "none" && getComputedStyle(document.querySelector(".demo-small")).display !== "none"`));

  // The demo's file pane: what the selection and filter act on. Opened on its
  // own, the demo page has no favicon, so Chromium's request for one 404s.
  const errorsBefore = errors.length;
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await load(cdp, `${base}demo/`);
  const pane = await js(`(async () => {
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const until = async (cond, ms = 3000) => { for (let t = 0; t < ms && !cond(); t += 50) await sleep(50); return cond(); };
    const rows = () => [...document.querySelectorAll(".pane .row")];
    const names = () => rows().map(r => r.querySelector(".name").textContent);
    const selected = () => rows().filter(r => r.classList.contains("selected")).map(r => r.querySelector(".name").textContent);
    const row = name => rows().find(r => r.querySelector(".name").textContent === name);
    const box = () => document.querySelector("input[placeholder*='find in current']");
    const type = v => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(box(), v); box().dispatchEvent(new Event("input", { bubbles: true })); };
    const status = () => document.querySelector(".statusbar")?.textContent.match(/sel(\\d+)/)?.[1];
    const invoke = window.__TAURI_INTERNALS__.invoke;
    const out = {};
    row("Pictures").dispatchEvent(new MouseEvent("click", { bubbles: true }));
    // Another program adds a folder that sorts before it, then removes one.
    await invoke("make_dir", { path: "/home/demo/Notes" });
    await until(() => names().includes("Notes"));
    out.added = selected();
    await invoke("delete_entry", { path: "/home/demo/Notes" });
    await until(() => !names().includes("Notes"));
    out.removed = selected();
    type("Mus");
    await until(() => names().length === 1);
    document.querySelector(".pane").focus();
    document.querySelector(".pane").dispatchEvent(new KeyboardEvent("keydown", { key: "i", code: "KeyI", ctrlKey: true, bubbles: true }));
    await until(() => selected().length > 0);
    await sleep(100);
    out.inverted = [selected(), status()];
    type("zzz");
    await until(() => names().length === 0);
    out.notice = document.querySelector(".pane .pane-notice")?.textContent;
    type("pro");
    await until(() => names().length === 1);
    row("projects").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    // Read as soon as React has rendered the click, well before the new
    // folder's listing (debounced 60 ms): the old rows must already be gone.
    await sleep(0);
    out.leaving = [names(), document.querySelector(".pane .pane-notice")?.textContent, box().value];
    await until(() => names().includes("website"));
    out.arrived = names();
    // Drag website onto a folder while another program adds one before it.
    await invoke("make_dir", { path: "/home/demo/projects/zz" });
    await until(() => names().includes("zz"));
    const at = (type, el, dy = 0) => {
      const r = el.getBoundingClientRect();
      window.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: r.left + 30, clientY: r.top + r.height / 2 + dy, button: 0, pointerId: 1 }));
    };
    const src = row("website");
    src.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, clientX: src.getBoundingClientRect().left + 30, clientY: src.getBoundingClientRect().top + 5, button: 0, pointerId: 1 }));
    at("pointermove", src, 20);
    await invoke("make_dir", { path: "/home/demo/projects/apps" });
    await until(() => names().includes("apps"));
    at("pointermove", row("zz"));
    at("pointerup", row("zz"));
    await until(() => !names().includes("website"));
    out.dropped = (await invoke("list_dir", { path: "/home/demo/projects/zz", showHidden: false })).map(e => e.name);
    // Go to Path (Ctrl+L) with a file: its folder opens with the file
    // selected and the keyboard on the pane.
    document.querySelector(".pane").focus();
    document.querySelector(".pane").dispatchEvent(new KeyboardEvent("keydown", { key: "l", code: "KeyL", ctrlKey: true, bubbles: true }));
    const prompt = () => document.querySelector("input[placeholder='/… or ~/…']");
    await until(() => !!prompt());
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(prompt(), "~/Documents/recipes/../todo.txt");
    prompt().dispatchEvent(new Event("input", { bubbles: true }));
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await until(() => selected().includes("todo.txt"));
    out.revealed = [selected(), names().includes("recipes"), document.activeElement === document.querySelector(".pane")];
    // Miller columns (Ctrl+7): the middle column is the pane, so Ctrl+click
    // adds to the selection, a right-click opens the file menu for both
    // rows, Esc closes the menu and a second Esc deselects.
    const key = (k, init = {}) => (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init }));
    key("7", { code: "Digit7", ctrlKey: true });
    await until(() => !!document.querySelector(".miller > .pane .row"));
    document.querySelector(".miller > .pane").focus();
    // Each click in its own task, as a person's are, so the second sees
    // the first's selection.
    row("budget-2026.ods").dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await sleep(50);
    row("todo.txt").dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true }));
    await sleep(50);
    const picked = selected();
    row("todo.txt").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 400, clientY: 200 }));
    await until(() => !!document.querySelector(".ctx-menu"));
    const menu = [...document.querySelectorAll(".ctx-menu .mi")].some(m => m.textContent.includes("Bulk Rename…"));
    key("Escape");
    await until(() => !document.querySelector(".ctx-menu"));
    const kept = selected();
    key("Escape");
    await sleep(50);
    const parent = document.querySelector(".miller > .mcol .mrow.hilite .mname")?.textContent;
    out.miller = [picked, menu, kept, selected(), parent];
    key("1", { code: "Digit1", ctrlKey: true });
    await until(() => !document.querySelector(".miller"));
    return out;
  })()`);
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  ok("demo: selection stays on its file when the folder re-lists", same(pane.added, ["Pictures"]) && same(pane.removed, ["Pictures"]), JSON.stringify([pane.added, pane.removed]));
  ok("demo: Invert under a filter selects only visible rows", same(pane.inverted, [["Music"], "1"]), JSON.stringify(pane.inverted));
  ok("demo: a filter that hides every row says so", pane.notice === `no matches for "zzz"`, pane.notice);
  ok("demo: navigating drops the old rows and the filter at once", same(pane.leaving, [[], "loading…", ""]) && pane.arrived.includes("website"), JSON.stringify([pane.leaving, pane.arrived]));
  ok("demo: a drag drops the files it picked up, after a re-list", same(pane.dropped, ["website"]), JSON.stringify(pane.dropped));
  ok("demo: Go to Path with a file opens its folder with the file selected", same(pane.revealed, [["todo.txt"], true, true]), JSON.stringify(pane.revealed));
  ok("demo: Miller columns multi-select, file menu, Esc closes then deselects",
    same(pane.miller, [["budget-2026.ods", "todo.txt"], true, ["budget-2026.ods", "todo.txt"], [], "Documents"]), JSON.stringify(pane.miller));
  // A narrow window in a deep folder with long names: the path bar shrinks,
  // and the search box, the Inspector and the window buttons stay on screen.
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 760, height: 600, deviceScaleFactor: 1, mobile: false });
  const narrow = await js(`(async () => {
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const until = async (cond, ms = 3000) => { for (let t = 0; t < ms && !cond(); t += 50) await sleep(50); return cond(); };
    const invoke = window.__TAURI_INTERNALS__.invoke;
    let dir = "/home/demo";
    for (const name of ["a-folder-with-a-rather-long-name", "another-folder-whose-name-goes-on-and-on", "quarterly-reports-and-their-attachments-2026", "the-last-one-in-this-long-chain"]) {
      dir += "/" + name;
      await invoke("make_dir", { path: dir });
    }
    await invoke("write_text", { path: dir + "/a-file-whose-name-is-also-long-enough-to-matter.txt", content: "x", create: true }).catch(() => {});
    document.querySelector(".pane").focus();
    document.querySelector(".pane").dispatchEvent(new KeyboardEvent("keydown", { key: "l", code: "KeyL", ctrlKey: true, bubbles: true }));
    const prompt = () => document.querySelector("input[placeholder='/… or ~/…']");
    await until(() => !!prompt());
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(prompt(), dir);
    prompt().dispatchEvent(new Event("input", { bubbles: true }));
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await until(() => document.querySelector(".breadcrumb .crumb.last")?.textContent === "the-last-one-in-this-long-chain");
    await sleep(100);
    const right = sel => Math.round(document.querySelector(sel)?.getBoundingClientRect().right ?? -1);
    return { width: innerWidth, app: right(".app"), search: right(".search"), inspector: right(".inspector"), close: right(".wc.close"), status: right(".statusbar"),
      crumb: document.querySelector(".breadcrumb .crumb.last")?.textContent };
  })()`);
  const inside = ["app", "search", "inspector", "close", "status"].every(k => narrow[k] > 0 && narrow[k] <= narrow.width);
  ok("demo: a long path in a narrow window keeps the page to the window's width", inside && narrow.crumb === "the-last-one-in-this-long-chain", JSON.stringify(narrow));
  errors.push(...errors.splice(errorsBefore).filter(e => !e.includes("/favicon.ico")));

  ok("no console errors", errors.length === 0, errors.slice(0, 5).join(" | "));

  // Jekyll (GitHub Pages) skips names starting with these, outside _config.yml.
  const skipped = [];
  const scan = dir => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (full === join(DOCS, "_config.yml")) continue;
      if (/^[_.#~]/.test(name)) skipped.push(full.slice(DOCS.length + 1));
      if (statSync(full).isDirectory()) scan(full);
      // Text files that open with front matter get processed by Jekyll.
      else if (/\.(html|css|js|mjs|json|txt|md|svg|xml)$/.test(name) && readFileSync(full, "utf8").startsWith("---")) {
        skipped.push(`${full.slice(DOCS.length + 1)} (front matter)`);
      }
    }
  };
  for (const d of ["index.html", "favicon.png", "assets", "media", "demo"]) {
    const full = join(DOCS, d);
    if (statSync(full).isDirectory()) scan(full);
    else if (readFileSync(full).subarray(0, 3).toString() === "---") skipped.push(`${d} (front matter)`);
  }
  ok("Jekyll copies the site as is (no _/. names, no front matter)", skipped.length === 0, skipped.join(", "));

  // Page weight: what a first visit downloads before the visitor does anything.
  const size = f => statSync(join(DOCS, f)).size;
  const first = ["index.html", "assets/site.css", "assets/site.js", "assets/themes.css", "media/hero-tokyo-night.webp", "favicon.png"];
  const kb = Math.round(first.reduce((n, f) => n + size(f), 0) / 1024);
  ok("first view under 200 KB", kb < 200, `${kb} KB uncompressed`);
  for (const r of results) console.log(`${r.pass ? "PASS" : "FAIL"}  ${r.name}${r.detail ? `  (${r.detail})` : ""}`);
  if (results.some(r => !r.pass)) process.exitCode = 1;
}

// ---- the app's accessibility tree ----
// What a screen reader is given, which the DOM tests can't see: the roles and
// names the browser computes, and the node the focus names. Read from the
// built demo over the DevTools protocol. Chromium's tree is also WebView2's
// (the app on Windows); WebKitGTK builds its own, which this doesn't check.
async function axTree(cdp) {
  const { nodes } = await cdp.send("Accessibility.getFullAXTree");
  const byId = new Map(nodes.map(n => [n.nodeId, n]));
  const prop = (n, name) => n.properties?.find(p => p.name === name)?.value;
  const wrap = n => ({
    role: n.role?.value ?? "",
    name: n.name?.value ?? "",
    description: n.description?.value ?? "",
    dom: n.backendDOMNodeId,
    is: name => String(prop(n, name)?.value) === "true",
    value: name => prop(n, name)?.value,
    /** The DOM nodes a relation (activedescendant, controls) points at. */
    points: name => (prop(n, name)?.relatedNodes ?? []).map(r => r.backendDOMNodeId),
    /** Descendants with one of these roles, through the nodes the tree leaves out. */
    find: (...roles) => {
      const out = [];
      const walk = id => {
        for (const c of byId.get(id)?.childIds ?? []) {
          const kid = byId.get(c);
          if (!kid) continue;
          if (!kid.ignored && roles.includes(kid.role?.value)) out.push(wrap(kid));
          walk(c);
        }
      };
      walk(n.nodeId);
      return out;
    },
  });
  const all = nodes.filter(n => !n.ignored).map(wrap);
  const outline = () => {
    const lines = [];
    const SKIP = new Set(["generic", "none", "StaticText", "InlineTextBox", "LineBreak"]);
    const walk = (id, depth) => {
      const n = byId.get(id);
      if (!n) return;
      const shown = !n.ignored && !SKIP.has(n.role?.value);
      if (shown) {
        const w = wrap(n);
        const flags = ["focused", "selected", "modal", "multiselectable", "expanded", "disabled"].filter(f => w.is(f));
        for (const rel of ["activedescendant", "controls"]) if (w.points(rel).length) flags.push(`${rel}→${w.points(rel).join(",")}`);
        if (w.value("live")) flags.push(`live=${w.value("live")}`);
        lines.push(`${"  ".repeat(depth)}${w.role} ${JSON.stringify(w.name)}${w.description ? ` (${w.description})` : ""}${flags.length ? ` [${flags.join(" ")}]` : ""} #${w.dom}`);
      }
      for (const c of n.childIds ?? []) walk(c, depth + (shown ? 1 : 0));
    };
    walk(nodes[0].nodeId, 0);
    return lines.join("\n");
  };
  return {
    all,
    role: (...roles) => all.filter(n => roles.includes(n.role)),
    focused: all.find(n => n.is("focused") && n.role !== "RootWebArea"),
    byDom: id => all.find(n => n.dom === id),
    outline,
  };
}

const VK = { ArrowDown: 40, ArrowUp: 38, ArrowLeft: 37, ArrowRight: 39, Escape: 27, Enter: 13, Delete: 46, Home: 36, End: 35, F2: 113, F6: 117, F10: 121, Tab: 9, " ": 32, ",": 188, "\\": 220, "`": 192 };
const CODE = { " ": "Space", ",": "Comma", "\\": "Backslash", "`": "Backquote" };
async function press(cdp, key, { ctrl = false, shift = false } = {}) {
  const letter = key.length === 1 && !(key in VK);
  const ev = {
    key,
    code: CODE[key] ?? (letter ? (/[0-9]/.test(key) ? `Digit${key}` : `Key${key.toUpperCase()}`) : key),
    windowsVirtualKeyCode: letter ? key.toUpperCase().charCodeAt(0) : VK[key],
    modifiers: (ctrl ? 2 : 0) | (shift ? 8 : 0),
  };
  await cdp.send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...ev });
  await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...ev });
  await sleep(150);
}

/** "ctrl+shift+P" as a key and its modifiers. */
function combo(text) {
  const parts = text.split("+");
  const key = parts.pop() || "+";
  const mods = parts.map(p => p.toLowerCase());
  return [key === "Space" ? " " : key, { ctrl: mods.includes("ctrl"), shift: mods.includes("shift") }];
}

/** `pnpm site:capture a11y`: checks of the tree. `a11y dump [keys…]` prints
 *  it instead, after pressing the keys (`a11y dump F2`, `a11y dump ctrl+p`). */
async function checkA11y(cdp, base, dump) {
  const results = [];
  const ok = (name, pass, detail = "") => { results.push({ name, pass: !!pass, detail }); };
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await load(cdp, `${base}demo/`);
  await cdp.send("Accessibility.enable");
  await press(cdp, "ArrowDown");
  if (dump) {
    for (const k of dump) await press(cdp, ...combo(k));
    console.log((await axTree(cdp)).outline());
    return;
  }

  // The tree once `pass` holds for it: what a key starts takes a moment.
  const when = async pass => {
    let tree = await axTree(cdp);
    for (let i = 0; i < 20 && !pass(tree); i++) {
      await sleep(150);
      tree = await axTree(cdp);
    }
    return tree;
  };
  const fileRows = list => (list?.find("row") ?? []).filter(r => r.find("gridcell").length > 0);
  const active = (tree, of) => tree.byDom(of?.points("activedescendant")[0]);
  const onList = tree => tree.focused?.role === "grid";

  // The file list. No click and no focus() came first: the list has the
  // focus from the start, or the first Down wouldn't have selected a row.
  let t = await when(tree => active(tree, tree.role("grid")[0]));
  let list = t.role("grid")[0];
  ok("the file list is a multi-select grid named for its folder", list && /^Files in \S/.test(list.name) && list.is("multiselectable"), list?.name);
  const heads = list?.find("columnheader") ?? [];
  ok("its header is a row of named column headers", heads.length >= 4 && heads.every(h => h.name), heads.map(h => h.name).join(", "));
  let rows = fileRows(list);
  ok("each file is a row of cells, named from them, with no placeholder dash read out",
    rows.length > 0 && rows.every(r => r.find("gridcell").length >= 4 && /\w/.test(r.name) && !r.name.includes("—")), rows[0]?.name);
  const first = active(t, list);
  ok("the focus is on the grid from the start, and the grid names the focused row", t.focused?.dom === list?.dom && first?.role === "row" && first.is("selected"), first?.name);
  await press(cdp, "ArrowDown");
  t = await when(tree => active(tree, tree.role("grid")[0])?.dom !== first?.dom);
  list = t.role("grid")[0];
  rows = fileRows(list);
  ok("Down names the next row, the only one selected",
    active(t, list)?.role === "row" && active(t, list).dom !== first?.dom && active(t, list).is("selected") && rows.filter(r => r.is("selected")).length === 1, active(t, list)?.name);

  // Column headers.
  await press(cdp, "Home");
  await press(cdp, "ArrowUp");
  t = await when(tree => tree.focused?.role === "columnheader");
  ok("Up from the first row puts the focus on a column header", t.focused?.role === "columnheader", `${t.focused?.role} ${JSON.stringify(t.focused?.name)}`);
  const sort = () => evaluate(cdp, `document.activeElement?.getAttribute("aria-sort") ?? ""`);
  const sortWas = await sort();
  await press(cdp, "Enter");
  const sortNow = await sort();
  ok("Enter on it sorts the other way, and the header says which", ["ascending", "descending"].includes(sortWas) && ["ascending", "descending"].includes(sortNow) && sortWas !== sortNow, `${sortWas} → ${sortNow}`);
  await press(cdp, "Enter");
  await press(cdp, "ArrowDown");
  t = await when(onList);
  list = t.role("grid")[0];
  ok("Down goes back to the rows", t.focused?.dom === list?.dom && active(t, list)?.role === "row", t.focused?.role);

  // Another folder.
  const nameWas = list?.name;
  await press(cdp, "Enter");
  t = await when(tree => tree.role("grid")[0] && tree.role("grid")[0].name !== nameWas);
  list = t.role("grid")[0];
  await sleep(200);
  const said = await evaluate(cdp, `document.querySelector("[data-announce]")?.textContent ?? ""`);
  ok("opening a folder renames the grid and says what's listed", /^Files in \S/.test(list?.name ?? "") && list.name !== nameWas && /: (\d+ items|1 item|empty)$/.test(said), `${list?.name}; said ${JSON.stringify(said)}`);
  ok("the grid names no row that isn't in the page",
    await evaluate(cdp, `(() => { const id = document.querySelector(".pane").getAttribute("aria-activedescendant"); return !id || !!document.getElementById(id); })()`));
  const live = t.role("status").filter(s => s.value("live") === "polite");
  ok("toasts and announcements each have a polite live region", live.length >= 2, `${live.length}`);

  // Dialogs.
  await press(cdp, "ArrowDown");
  await press(cdp, "F2");
  t = await when(tree => tree.role("dialog").length > 0 && tree.focused?.role === "textbox");
  let dlg = t.role("dialog")[0];
  ok("Rename is a modal dialog with a name, its message read, the focus in its named field",
    dlg?.is("modal") && dlg.name && dlg.description && t.focused?.role === "textbox" && t.focused.name && dlg.find("textbox").some(x => x.dom === t.focused.dom),
    `${dlg?.name}: ${dlg?.description}`);
  ok("its close button has a name", dlg?.find("button").some(b => b.name === "Close"));
  await press(cdp, "Escape");
  t = await when(onList);
  ok("Escape closes the dialog and the focus goes back to the file list", t.role("dialog").length === 0 && onList(t), t.focused?.role);
  await press(cdp, "Delete", { shift: true });
  t = await when(tree => tree.role("alertdialog").length > 0 && tree.focused?.role === "button");
  dlg = t.role("alertdialog")[0];
  ok("Delete Permanently asks in an alert dialog that reads its question", dlg?.is("modal") && dlg.name && dlg.description && dlg.find("button").some(b => b.dom === t.focused?.dom), `${dlg?.name}: ${dlg?.description}`);
  await press(cdp, "Escape");
  await when(onList);
  await press(cdp, ",", { ctrl: true });
  t = await when(tree => tree.role("dialog").length > 0);
  dlg = t.role("dialog")[0];
  ok("Preferences is a modal dialog named in words", dlg?.is("modal") && dlg.name === "preferences" && dlg.find("navigation").length === 1, dlg?.name);
  await press(cdp, "Escape");
  await when(onList);

  // The palette.
  await press(cdp, "p", { ctrl: true });
  t = await when(tree => tree.focused?.role === "combobox");
  const box = t.focused;
  const option = active(t, box);
  ok("the palette is a combobox over a listbox, the highlighted command its active option",
    box?.role === "combobox" && box.name && t.byDom(box.points("controls")[0])?.role === "listbox" && option?.role === "option" && option.is("selected"), option?.name);
  await press(cdp, "Escape");
  t = await when(onList);
  ok("Escape closes the palette and the focus goes back to the file list", t.role("combobox").length === 0 && onList(t), t.focused?.role);

  // A card mode.
  await press(cdp, "3", { ctrl: true });
  const cardList = tree => tree.role("listbox").find(l => l.name.startsWith("Files in "));
  t = await when(cardList);
  const cards = cardList(t);
  ok("Icons is a listbox of options, the focused one named by the list",
    cards && t.role("grid").length === 0 && t.focused?.dom === cards.dom && cards.find("option").length > 1 && active(t, cards)?.role === "option" && active(t, cards).is("selected"), active(t, cards)?.name);
  await press(cdp, "1", { ctrl: true });
  await when(onList);

  // Tabs, the toolbar and the window buttons. A click from a script moves no
  // focus, so the list still has it afterwards.
  await evaluate(cdp, `document.querySelector(".tab-btn").click(), true`);
  t = await when(tree => (tree.role("tablist")[0]?.find("tab").length ?? 0) === 2);
  const bar = t.role("tablist")[0];
  const tabs = bar?.find("tab") ?? [];
  ok("the tab bar is a tablist with one selected tab", bar?.name === "Tabs" && tabs.length === 2 && tabs.filter(x => x.is("selected")).length === 1, tabs.map(x => x.name).join(" | "));
  ok("each tab has a named close button beside it", bar?.find("button").length === 2 && bar.find("button").every(b => b.name.startsWith("Close tab ")));
  const buttons = t.role("button").map(b => b.name);
  const missing = ["Minimize", "Maximize", "Close", "New tab", "Back", "Forward", "Up to the parent folder", "Refresh", "Show hidden files", "Inspector"].filter(n => !buttons.includes(n));
  ok("the window, tab bar and toolbar buttons have names in words", missing.length === 0, missing.join(", "));
  const crumbs = t.role("navigation").find(n => n.name === "Folder path");
  ok("the breadcrumb is a named nav of buttons", (crumbs?.find("button").length ?? 0) >= 2, crumbs?.find("button").map(b => b.name).join(" / "));
  const glyphs = buttons.filter(n => n && !/[\p{L}\p{N}]/u.test(n));
  ok("no button is named by a glyph alone", glyphs.length === 0, glyphs.join(" "));

  // The sidebar: one tree, its groups' headers named in words.
  const PRIVATE = /[-]|[\u{F0000}-\u{FFFFD}]/u;
  const places = t.role("tree").find(x => x.name === "Places");
  const items = places?.find("treeitem") ?? [];
  const groups = items.filter(x => x.value("level") === 1);
  ok("the sidebar is a tree whose groups are level-1 items named in words, expanded",
    groups.map(g => g.name).join(",") === "Pinned,Tree,Tags,Devices,Remote" && groups.every(g => g.is("expanded")), groups.map(g => g.name).join(","));
  ok("its rows are named items below them, no glyph read", items.length > groups.length + 5 && items.every(x => x.name && !PRIVATE.test(x.name)) && items.filter(x => x.value("level") >= 2).length === items.length - groups.length,
    items.filter(x => !x.name || PRIVATE.test(x.name)).map(x => JSON.stringify(x.name)).join(" "));
  const device = items.find(x => x.name === "/");
  ok("a device row is named by the device, its sizes and file system the description", device && /ext4/.test(device.description), `${device?.name}: ${device?.description}`);

  // F6 and Shift+F6: every region in screen order, from the file list.
  const regionNow = () => evaluate(cdp, `document.activeElement?.closest("[data-region]")?.getAttribute("data-region") ?? ""`);
  const visited = [];
  for (let i = 0; i < 6; i++) {
    await press(cdp, "F6");
    visited.push(await regionNow());
  }
  ok("F6 goes round the regions in screen order and back to the list", visited.join(" ") === "inspector status tabs toolbar sidebar files", visited.join(" "));
  t = await when(onList);
  ok("…where the grid has the focus again", onList(t), t.focused?.role);
  await press(cdp, "F6", { shift: true });
  t = await when(tree => tree.focused?.role === "treeitem");
  const firstItem = t.focused;
  ok("Shift+F6 from the list puts the focus on a sidebar item", firstItem?.role === "treeitem" && await regionNow() === "sidebar", `${firstItem?.role} ${JSON.stringify(firstItem?.name)}`);
  await press(cdp, "ArrowDown");
  t = await when(tree => tree.focused?.role === "treeitem" && tree.focused.dom !== firstItem?.dom);
  ok("Down moves the focus to the next item", t.focused?.role === "treeitem" && t.focused.dom !== firstItem?.dom, JSON.stringify(t.focused?.name));
  await press(cdp, "Home");
  t = await when(tree => tree.focused?.name === "Pinned");
  ok("Home goes to the first group's header", t.focused?.role === "treeitem" && t.focused.name === "Pinned" && t.focused.value("level") === 1);
  await press(cdp, "F10", { shift: true });
  t = await when(tree => tree.focused?.role === "menu");
  const groupMenu = t.focused;
  const pinItem = active(t, groupMenu);
  ok("Shift+F10 on a header opens its menu, the first action named", groupMenu?.role === "menu" && pinItem?.name === "Pin current folder", pinItem?.name);
  await press(cdp, "Escape");
  t = await when(tree => tree.focused?.name === "Pinned");
  ok("Escape closes it, the focus back on the header", t.focused?.role === "treeitem" && t.focused.name === "Pinned", t.focused?.name);
  await press(cdp, "ArrowDown");
  await press(cdp, "F10", { shift: true });
  t = await when(tree => tree.focused?.role === "menu");
  ok("Shift+F10 on a row opens the row's menu", t.focused?.role === "menu" && active(t, t.focused)?.role?.startsWith("menuitem"), active(t, t.focused)?.name);
  await press(cdp, "Escape");
  await when(tree => tree.focused?.role === "treeitem");
  await press(cdp, "Tab");
  t = await when(onList);
  ok("Tab from the sidebar goes to the file list, as before", onList(t), t.focused?.role);

  // Tab inside the toolbar, Escape back.
  await press(cdp, "F6", { shift: true });
  await press(cdp, "F6", { shift: true });
  const inToolbar = [await regionNow()];
  for (let i = 0; i < 3; i++) {
    await press(cdp, "Tab");
    inToolbar.push(await regionNow());
  }
  ok("Tab moves between the toolbar's controls and stays in it", inToolbar.every(r => r === "toolbar"), inToolbar.join(" "));
  await press(cdp, "Escape");
  t = await when(onList);
  ok("Escape there goes back to the file list", onList(t), t.focused?.role);

  // A toast: a stop while it shows, and it stays while the focus is in it.
  await press(cdp, "z", { ctrl: true });
  const toastText = () => evaluate(cdp, `document.querySelector(".toasts")?.textContent ?? ""`);
  const toastShown = await toastText();
  // After the Inspector and the status bar: the notifications, last.
  for (let i = 0; i < 3; i++) await press(cdp, "F6");
  const toastRegion = await regionNow();
  await sleep(3500);
  const stays = await toastText();
  ok("F6 reaches a shown toast after the status bar, and it stays while it has the focus",
    toastShown && toastRegion === "toasts" && stays === toastShown, `${toastRegion}: ${JSON.stringify(stays)}`);
  await press(cdp, "Escape");
  t = await when(onList);
  ok("Escape from the toast goes back to the list", onList(t), t.focused?.role);

  // The terminal: plain F6 is the program's there, Shift+F6 leaves, and F6
  // from elsewhere still visits it in its place.
  const inXterm = () => evaluate(cdp, `!!document.activeElement?.closest(".xterm")`);
  await press(cdp, "`", { ctrl: true });
  let opened = false;
  for (let i = 0; i < 30 && !(opened = await inXterm()); i++) await sleep(150);
  await press(cdp, "F6");
  const keptF6 = await inXterm();
  ok("in the terminal, plain F6 stays with the program", opened && keptF6, `opened ${opened}, after F6 ${await regionNow()}`);
  // The region before the terminal's screen is its own tab strip.
  await press(cdp, "F6", { shift: true });
  const leftTo = await regionNow();
  const onStrip = await evaluate(cdp, `!!document.activeElement?.closest(".term-head")`);
  await press(cdp, "F6");
  const backIn = await inXterm();
  ok("Shift+F6 leaves it for the terminal's tab strip, and F6 from there comes back in", leftTo === "tabs" && onStrip && backIn, `${leftTo}, strip ${onStrip}, back ${backIn}`);
  await press(cdp, "`", { ctrl: true });
  t = await when(onList);
  ok("Ctrl+` closes the terminal, the focus back on the list", onList(t) && !(await evaluate(cdp, `!!document.querySelector(".term-drawer.open")`)), t.focused?.role);

  // The menubar: titles only, and the highlighted one named.
  const menubar = t.role("menubar")[0];
  const titles = menubar?.find("menuitem") ?? [];
  ok("the menubar holds its titles only; the palette button is beside it",
    menubar?.name && titles.length >= 8 && menubar.find("button").length === 0 && t.role("button").some(b => /palette/i.test(b.name)), titles.map(x => x.name).join(","));
  await press(cdp, "F10");
  t = await when(tree => active(tree, tree.role("menubar")[0])?.role === "menuitem");
  ok("F10 highlights the first title, which the menubar names", active(t, t.role("menubar")[0])?.name === titles[0]?.name, active(t, t.role("menubar")[0])?.name);
  await press(cdp, "ArrowDown");
  t = await when(tree => { const a = active(tree, tree.role("menubar")[0]); return a && a.name !== titles[0]?.name; });
  const firstEntry = active(t, t.role("menubar")[0]);
  ok("Down opens the menu and names its first item", firstEntry?.role?.startsWith("menuitem") && t.role("menu").length === 1, firstEntry?.name);
  await press(cdp, "Escape");
  await press(cdp, "Escape");
  t = await when(onList);
  ok("two Escapes leave the menubar for the list", onList(t), t.focused?.role);

  // Miller Columns: the outer columns are named.
  await press(cdp, "7", { ctrl: true });
  t = await when(tree => tree.role("list").some(l => l.name.startsWith("Parent folder")));
  const parent = t.role("list").find(l => l.name.startsWith("Parent folder"));
  const right = [...t.role("list"), ...t.role("group")].find(l => /^(Contents|Details) of /.test(l.name));
  ok("Miller Columns names its parent and right-hand columns", parent && right && t.role("grid").length === 1, `${parent?.name} | ${right?.name}`);
  await press(cdp, "1", { ctrl: true });
  await when(onList);

  // Split view.
  await press(cdp, "\\", { ctrl: true });
  t = await when(tree => tree.role("grid").length === 2 && tree.role("grid").some(l => l.is("focused")));
  const bars = t.role("tablist").map(b => b.name), lists = t.role("grid");
  ok("split view has a tablist and a grid for each pane, each with its own name",
    bars.length === 2 && new Set(bars).size === 2 && lists.length === 2 && new Set(lists.map(l => l.name)).size === 2,
    [...bars, ...lists.map(l => l.name)].join(" | "));
  ok("splitting leaves the focus on one of the two grids", lists.filter(l => l.is("focused")).length === 1, t.focused?.role);

  for (const r of results) console.log(`${r.pass ? "PASS" : "FAIL"}  ${r.name}${r.detail ? `  (${r.detail})` : ""}`);
  if (results.some(r => !r.pass)) process.exitCode = 1;
}

async function main() {
  const only = process.argv[2];
  if (only === "check") {
    const server = await serve();
    const cdp = await launchChromium();
    try {
      await cdp.send("Page.enable");
      await cdp.send("Runtime.enable");
      await checkPage(cdp, `http://127.0.0.1:${server.address().port}/glasshouse/`);
    } finally {
      cdp.close();
      server.close();
    }
    return;
  }
  if (only === "a11y") {
    const server = await serve();
    const cdp = await launchChromium();
    try {
      await cdp.send("Page.enable");
      await cdp.send("Runtime.enable");
      await checkA11y(cdp, `http://127.0.0.1:${server.address().port}/glasshouse/`, process.argv[3] === "dump" ? process.argv.slice(4) : null);
    } finally {
      cdp.close();
      server.close();
    }
    return;
  }
  if (only === "page" || only === "themes") {
    const server = await serve();
    const cdp = await launchChromium();
    try {
      await cdp.send("Page.enable");
      await cdp.send("Runtime.enable");
      const shoot = only === "page" ? shootPages : shootThemes;
      await shoot(cdp, `http://127.0.0.1:${server.address().port}/glasshouse/`, resolve(process.argv[3] ?? "site-review"));
    } finally {
      cdp.close();
      server.close();
    }
    return;
  }
  const jobs = JOBS.filter(j => !only || j.name.startsWith(only));
  if (!existsSync(join(DOCS, "demo", "index.html"))) throw new Error("docs/demo is missing: run `pnpm site:build` first");
  mkdirSync(MEDIA, { recursive: true });
  const server = await serve();
  const base = `http://127.0.0.1:${server.address().port}/glasshouse/`;
  const cdp = await launchChromium();
  try {
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 2, mobile: false });
    const tmp = mkdtempSync(join(tmpdir(), "glasshouse-shots-"));
    for (const job of CLIPS.filter(j => !only || j.name.startsWith(only))) {
      await recordClip(cdp, base, job, tmp);
    }
    for (const job of jobs) {
      await load(cdp, `${base}demo/?theme=${job.theme}`);
      await evaluate(cdp, `document.fonts.ready.then(() => true)`);
      const ok = await evaluate(cdp, `window.glasshouseDemo.runScene(${JSON.stringify(job.scene)}, { speed: 0.5, cursor: false })`);
      if (!ok) throw new Error(`scene ${job.scene} did not finish`);
      await sleep(700);
      const shot = await cdp.send("Page.captureScreenshot", { format: "png" });
      const png = join(tmp, `${job.out}.png`);
      writeFileSync(png, Buffer.from(shot.data, "base64"));
      toWebp(png, join(MEDIA, `${job.out}.webp`));
      if (job.og) {
        // Link previews (og:image) want a PNG around 1200 px wide.
        execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-i", png, "-vf", "scale=1200:-2", join(MEDIA, `${job.out}.png`)]);
      }
      console.log(`${job.name}: ${statSync(join(MEDIA, `${job.out}.webp`)).size} bytes`);
    }
    rmSync(tmp, { recursive: true, force: true });
  } finally {
    cdp.close();
    server.close();
  }
}

// Exit outright: an error before main's `finally` leaves the static server
// listening, which would keep node (and a CI job) running forever.
main().catch(e => { console.error(e); process.exit(1); });
