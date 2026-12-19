// Flow 1: the real app starts in a window that fits the screen, renders,
// lists a folder typed into Go to Path, and shows drives and known folders
// in the sidebar (on Linux, also the pins a first run starts with), with no
// uncaught errors. Flow 2: split view. Flow 3: a second window in the same
// process. Flow 4: a tab moved to a new window. Flow 5: Copy, Cut and Paste
// through the OS clipboard, with another app on the other side (xclip on
// Linux, PowerShell on Windows). Flow 6 (Linux): a folder reached through a
// symlink. Flow 7 (Linux, where FUSE can be used): a mount that comes and
// goes while the app runs. Flow 8 (Linux): a folder copied and moved onto a
// drive that can't hold its links or some of its names, with the questions
// that asks. Flow 9: menu items only a real window can prove: Zoom Pane,
// the arrow keys in the Icons mode, Terminal → Open in New Window, and
// F11's full screen (with a window manager; on Linux `E2E_WM=marco` starts
// one on the Xvfb display). Flow 10 (Linux): an app started with Open gets a
// startup ID. Flow 11 (Linux): a zip opened as a read-only folder. Flow 12:
// a folder's size, added up in Properties and on a click in the Inspector.
// Flow 13: thumbnails in the Grid mode (and, with E2E_THUMB_BENCH_DIR,
// their scrolling benchmark). Flow 14 (Linux): dates in the regional
// format. Flows 15 to 23, what a release must not break, each checked on
// disk: new items and rename with undo; copy and move onto taken names and
// to another drive; the trash and Restore; the terminal; git; menus by
// keys, the palette, Preferences and zoom; search; Open With; and the app
// restarted on the same profile, with its tabs and split back. Linux:
// `pnpm e2e` (Xvfb and a private bus). Windows: run
// this file directly with `node --test` in an interactive session, with a
// msedgedriver that matches the WebView2 Runtime (e2e/edgedriver.ps1).
// Artifacts go to e2e/artifacts/ whatever the outcome.
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { basename as posixBasename, dirname as posixDirname, join, win32 } from "node:path";
import { pathToFileURL } from "node:url";
import zlib from "node:zlib";
import { after, afterEach, before, beforeEach, test } from "node:test";

import { ARTIFACTS, IS_WINDOWS, ROOT, SESSION_DEADLINE_MS, appEnv, appPath, capabilities, captureDesktop, makeFatFolder, makeFixture, makeScratch, osClipboard, startDriver, startWindowManager, writeZip } from "./harness.mjs";
import { Keys, Session, WebDriverError, waitFor } from "./webdriver.mjs";

const basename = IS_WINDOWS ? win32.basename : posixBasename;
const dirname = IS_WINDOWS ? win32.dirname : posixDirname;
const samePath = (a, b) => (IS_WINDOWS ? a.toLowerCase() === b.toLowerCase() : a === b);

let scratch, home, fixture, fat, wm, driver, session;
/** The environment the app was started with (Linux: its scratch XDG folders). */
let appVars;
const notes = [];
/** Uncaught errors from an app the suite has since restarted (flow 23):
 *  "no uncaught errors" counts them with the running app's. */
const earlierErrors = [];
/** Every browser-log entry read so far: the driver hands each out once. */
const browserLog = [];

async function readBrowserLog() {
  browserLog.push(...((await session.browserLog()) ?? []));
  return browserLog;
}

/** Collects what goes wrong in the page from session start: uncaught
 *  errors, unhandled rejections and console.error calls. Not before the
 *  app's page is there: msedgedriver can attach while the webview still
 *  shows about:blank, and listeners put there go when the app loads. */
function installErrorListeners() {
  if (location.protocol === "about:") return false;
  if (window.__e2e) return true;
  const seen = (window.__e2e = { errors: [], consoleErrors: [] });
  const text = v => (v instanceof Error ? v.stack || String(v) : typeof v === "string" ? v : JSON.stringify(v));
  window.addEventListener("error", e => { seen.errors.push(`uncaught: ${e.error ? text(e.error) : e.message} (${e.filename}:${e.lineno})`); });
  window.addEventListener("unhandledrejection", e => { seen.errors.push(`unhandled rejection: ${text(e.reason)}`); });
  const consoleError = console.error.bind(console);
  console.error = (...args) => {
    seen.consoleErrors.push(args.map(text).join(" "));
    consoleError(...args);
  };
  return true;
}

/** The first window's handle, once the page has run a script. */
let mainWindow = null;

/** What's open over the window, as a short description, or null: a menu,
 *  a context menu, a prompt, a dialog (every one has role="dialog" or
 *  "alertdialog", dialogPanel.ts), the palette. */
function openOverlay() {
  const el = document.querySelector('[role="dialog"], [role="alertdialog"], .ctx-menu, .dropdown, .menubar-item.hot, .menubar-item.open');
  if (!el) return null;
  return `${el.getAttribute("role") ?? el.className}: ${(el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 80)}`;
}

/** The state every flow starts from, whatever the one before it left: the
 *  first window only, with the focus, one pane, and nothing open over it.
 *  A flow that failed half-way used to leave its second window or its
 *  alert open, and the next flow then failed too ("the Go to Path
 *  prompt" on Windows at 23ea3ac, behind a "copy failed" alert). */
async function toKnownState() {
  const handles = await session.windowHandles();
  for (const h of handles.filter(h => h !== mainWindow)) {
    await session.switchToWindow(h);
    await session.execute(() => document.querySelector(".wc.close")?.click()).catch(() => { /* closing already */ });
  }
  if (handles.length > 1) {
    await waitFor("the other windows closed", async () => (await session.windowHandles()).length === 1, { timeoutMs: 30_000 });
  }
  await session.switchToWindow(mainWindow);
  // Escape closes a level at a time; an alert that arrived unasked takes
  // no answer in its first half second, so this looks again until nothing
  // is open, and only then presses nothing more.
  await waitFor("nothing open over the window", async () => {
    if ((await session.execute(openOverlay)) === null) return true;
    await session.chord([Keys.ESCAPE]);
    return false;
  });
  if ((await session.execute(() => document.querySelectorAll(".split-pane").length)) > 1) {
    await session.chord([Keys.CONTROL, "\\"]);
    await waitFor("one pane", async () => (await session.execute(() => document.querySelectorAll(".split-pane").length)) <= 1);
  }
  // A sticky toast stays until its "dismiss" (flow 8 leaves two), and the
  // stack covered the middle of the window (the Trash dialog's ×, flow 16
  // on ubuntu-22.04).
  if (await session.execute(() => {
    const dismiss = [...document.querySelectorAll(".toasts [data-toast-id] button")].filter(b => b.textContent.trim() === "dismiss");
    for (const b of dismiss) b.click();
    return dismiss.length > 0;
  })) {
    await waitFor("no sticky toast", () => session.execute(() =>
      ![...document.querySelectorAll(".toasts [data-toast-id] button")].some(b => b.textContent.trim() === "dismiss")));
  }
  // The terminal drawer (flow 18) takes rows from the list.
  if (await session.execute(() => !!document.querySelector(".term-drawer.open"))) {
    await session.execute(() => document.querySelector(".pane")?.focus());
    await session.chord([Keys.CONTROL, "`"]);
    await waitFor("the terminal drawer closed", () => session.execute(() => !document.querySelector(".term-drawer.open")));
  }
}

/** Clicks the row `name` (in split pane `pane`, or anywhere) and waits until
 *  its pane shows it as the one selected row. A key pressed in the same
 *  instant as the click acts on the selection the page has drawn, which can
 *  still be the old one: Enter then opened the wrong row (flow 6, "the
 *  folder opened from the linked one"), and Delete found none. */
async function selectRow(name, pane = null) {
  const scope = pane === null ? ".pane .row" : `.split-pane[data-tab-pane="${pane}"] .pane .row`;
  const row = await waitFor(`${name} in the list`, () => session.execute((sel, n) =>
    [...document.querySelectorAll(sel)].find(r => r.querySelector(".name")?.textContent.trim() === n) ?? null, scope, name));
  await session.click(row);
  await waitFor(`${name} selected`, () => session.execute((sel, n) => {
    const r = [...document.querySelectorAll(sel)].find(x => x.querySelector(".name")?.textContent.trim() === n);
    const list = r?.closest(".pane");
    if (!list) return false;
    const selected = [...list.querySelectorAll(".row.selected, .row[aria-selected=true]")].map(x => x.querySelector(".name")?.textContent.trim());
    return selected.length === 1 && selected[0] === n;
  }, scope, name));
  return row;
}

/** A new WebDriver session, which starts the app. */
function startSession(app) {
  const start = { deadlineMs: SESSION_DEADLINE_MS };
  return Session.create(driver.base, capabilities(app), start).catch(async e => {
    // The log preference is a nice-to-have; a driver that refuses it
    // shouldn't stop the run.
    if (!(e instanceof WebDriverError && e.error === "invalid argument" && IS_WINDOWS)) throw e;
    notes.push(`browser log not available: ${e.message}`);
    return Session.create(driver.base, capabilities(app, { browserLog: false }), start);
  });
}

before(async () => {
  rmSync(ARTIFACTS, { recursive: true, force: true });
  mkdirSync(ARTIFACTS, { recursive: true });
  console.log(`artifacts: ${ARTIFACTS}`);
  const app = appPath();
  scratch = makeScratch();
  const { env, home: appHome, wrap } = appEnv(scratch);
  home = appHome;
  appVars = env;
  fixture = makeFixture(scratch);
  // A GTK bookmark, which a first run pins (Linux's scratch home makes it
  // one; on Windows the runner's profile has Quick Access instead).
  if (!IS_WINDOWS) {
    mkdirSync(join(env.XDG_CONFIG_HOME, "gtk-3.0"), { recursive: true });
    writeFileSync(join(env.XDG_CONFIG_HOME, "gtk-3.0", "bookmarks"), `${pathToFileURL(fixture.path).href} fixture\nsftp://example.com/x remote\n`);
    // The "FAT drive" of flow 8: the app has to hear of it as it starts.
    fat = makeFatFolder(scratch, env);
  }
  wm = await startWindowManager(env, join(ARTIFACTS, "window-manager.log"));
  if (wm) notes.push(`window manager: ${wm.name}`);
  driver = await startDriver({ env, wrap, logFile: join(ARTIFACTS, "driver-and-app.log") });
  try {
    session = await startSession(app);
  } catch (e) {
    const hint = IS_WINDOWS
      ? "a msedgedriver that doesn't match the WebView2 Runtime hangs here (e2e/edgedriver.ps1), and an elevated app fails with \"DevToolsActivePort file doesn't exist\" (e2e/unelevated.ps1)"
      : "check that WebKitWebDriver (apt webkit2gtk-driver) is the same version as the WebKitGTK the app uses";
    throw new Error(`no session: ${e.message}. ${hint}; the drivers' and the app's output is in driver-and-app.log`);
  }
  writeFileSync(join(ARTIFACTS, "session.json"), JSON.stringify({ driver: { bin: driver.bin, native: driver.native }, capabilities: session.capabilities }, null, 2) + "\n");
  await waitFor("the page to run scripts", () => session.execute(installErrorListeners), { timeoutMs: 30_000 });
  mainWindow = await session.windowHandle();
}, { timeout: SESSION_DEADLINE_MS + 60_000 });

/** Set once the first window has rendered: the flows after that each
 *  start from `toKnownState`. */
let rendered = false;

beforeEach(async () => {
  if (session && rendered) await toKnownState();
}, { timeout: 60_000 });

/** Set when a screenshot got no answer. WebKitWebDriver on ubuntu-22.04
 *  (WebKitGTK 2.50) often never answers one, and each then took the
 *  command's 30 s: about 5 minutes of the suite's 8 at 7082203, and the
 *  10-minute step ran out once flows 15 to 23 came. */
let screenshotsStall = false;

afterEach(async t => {
  if (!session) return;
  // After one stalled, only a failed flow's screenshot is worth the wait.
  if (screenshotsStall && t.passed) return;
  const name = t.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  try {
    writeFileSync(join(ARTIFACTS, `webview-${name}.png`), await session.screenshot());
  } catch (e) {
    notes.push(`webview screenshot after "${t.name}" failed: ${e.message}`);
    if (/no answer in/.test(e.message) && !screenshotsStall) {
      screenshotsStall = true;
      notes.push("screenshots stall here: from now on only a failed flow's is taken");
    }
  }
});

after(async () => {
  // While the app is still open; also when the session never started, which
  // is when the desktop (and on Windows, who's logged on) tells the most.
  if (driver) {
    const desktop = captureDesktop(ARTIFACTS);
    if (desktop) notes.push(desktop);
  }
  if (session) {
    try {
      const page = await session.execute(() => ({ seen: window.__e2e ?? null, text: document.body.innerText }));
      writeFileSync(join(ARTIFACTS, "page.txt"), page.text);
      writeFileSync(join(ARTIFACTS, "page-errors.json"), JSON.stringify(page.seen, null, 2) + "\n");
    } catch (e) {
      notes.push(`reading the page failed: ${e.message}`);
    }
    try {
      if (IS_WINDOWS) writeFileSync(join(ARTIFACTS, "browser-log.json"), JSON.stringify(await readBrowserLog(), null, 2) + "\n");
    } catch (e) {
      notes.push(`reading the browser log failed: ${e.message}`);
    }
    try {
      await session.delete();
    } catch (e) {
      notes.push(`deleting the session failed: ${e.message}`);
    }
  }
  if (driver) await driver.stop();
  if (wm) await wm.stop();
  if (notes.length) writeFileSync(join(ARTIFACTS, "notes.txt"), notes.join("\n") + "\n");
  if (fat) rmSync(fat.path, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  if (scratch) rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

test("the window renders", { timeout: 60_000 }, async () => {
  const shell = await waitFor("the app's shell and its first listing", () => session.execute(() => {
    const has = sel => !!document.querySelector(sel);
    const parts = { titlebar: has(".app .titlebar"), sidebar: has(".app .sidebar"), pane: has(".app .pane"), statusbar: has(".app .statusbar") };
    const listed = has(".pane .row") || [...document.querySelectorAll(".pane .pane-notice")].some(n => n.textContent !== "loading…");
    return Object.values(parts).every(Boolean) && listed ? { ...parts, title: document.title } : null;
  }), { timeoutMs: 45_000 });
  assert.equal(shell.title, "glasshouse");
  rendered = true;
});

test("the window fits the screen's work area", { timeout: 30_000 }, async () => {
  const fit = await session.execute(() => ({
    x: window.screenX, y: window.screenY, w: window.innerWidth, h: window.innerHeight,
    ax: screen.availLeft ?? 0, ay: screen.availTop ?? 0, aw: screen.availWidth, ah: screen.availHeight,
  }));
  // A pixel or two of rounding at fractional scales.
  const slack = 2;
  const where = JSON.stringify(fit);
  assert.ok(fit.w <= fit.aw + slack && fit.h <= fit.ah + slack, `the window is bigger than the work area: ${where}`);
  assert.ok(fit.x >= fit.ax - slack && fit.y >= fit.ay - slack, `the window starts off the work area: ${where}`);
  assert.ok(fit.x + fit.w <= fit.ax + fit.aw + slack && fit.y + fit.h <= fit.ay + fit.ah + slack, `the window runs off the work area: ${where}`);
});

test("it starts with no notice, error or dialog", { timeout: 30_000 }, async () => {
  const shown = await session.execute(() => ({
    // A toast for launch arguments it couldn't use (App.tsx, launch.ts):
    // a driver passing its own switches to the app would show here.
    notice: [...document.querySelectorAll("div")].map(d => d.textContent).find(t => t.startsWith("●couldn't open")) ?? null,
    paneError: document.querySelector(".pane-notice.error")?.textContent ?? null,
    dialog: [...document.querySelectorAll("button")].some(b => /^(ok|cancel)$/.test(b.textContent.trim()) && b.offsetParent !== null),
    // The error boundary's screen (CrashScreen.tsx): a render that threw.
    crash: document.querySelector(".crash-screen")?.textContent ?? null,
  }));
  assert.deepEqual(shown, { notice: null, paneError: null, dialog: false, crash: null });
});

test("it logs what it started on, and no error", { timeout: 30_000 }, async () => {
  // diagnostics.rs: the app's log folder. On Windows it's the profile's own,
  // so earlier runs' lines can be there: only this run's, from its start
  // line on, count.
  const appId = "io.github.johnson-anthony.glasshouse";
  const dir = IS_WINDOWS
    ? join(process.env.LOCALAPPDATA ?? join(home, "AppData", "Local"), appId, "logs")
    : join(home, ".local", "share", appId, "logs");
  const started = / INFO +\S+: glasshouse \S+ started: /;
  const lines = await waitFor("the log's start line", () => {
    const all = readFileSync(join(dir, "glasshouse.log"), "utf8").split("\n");
    const at = all.findLastIndex(l => started.test(l));
    return at >= 0 ? all.slice(at) : null;
  });
  writeFileSync(join(ARTIFACTS, "glasshouse.log"), lines.join("\n"));
  notes.push(`log: ${lines[0]}`);
  assert.deepEqual(lines.filter(l => / ERROR |panic/.test(l)), []);
});

test("Go to Path lists a fixture folder", { timeout: 60_000 }, async () => {
  await session.chord([Keys.CONTROL, "l"]);
  const input = await waitFor("the Go to Path prompt", () => session.execute(() => {
    const message = [...document.querySelectorAll("div")].find(d => d.textContent === "path to navigate to:");
    return message?.parentElement?.querySelector("input") ?? null;
  }));
  // The prompt opens holding the current folder: select it and type over it.
  await session.sendKeys(input, `${Keys.CONTROL}a${Keys.CONTROL}${fixture.path}${Keys.ENTER}`);
  const listed = await waitFor(`a listing of ${fixture.path}`, () => session.execute(want => {
    const names = [...document.querySelectorAll(".pane .row .name")].map(n => n.textContent.trim());
    const crumb = document.querySelector(".breadcrumb .crumb.last")?.textContent ?? null;
    return want.every(w => names.includes(w)) ? { names, crumb } : null;
  }, fixture.names));
  assert.deepEqual([...listed.names].sort(), [...fixture.names].sort());
  assert.equal(listed.crumb, basename(fixture.path));
});

test("the sidebar shows drives and known folders", { timeout: 30_000 }, async () => {
  const sidebar = await waitFor("drives and the home folder's tree in the sidebar", () => session.execute(() => {
    const devices = document.querySelector('[data-sb-group-title="DEVICES"]')?.closest(".sb-group");
    const drives = devices ? [...devices.querySelectorAll(".sb-item[title]")].map(e => e.getAttribute("title")) : [];
    const tree = [...document.querySelectorAll(".sidebar .tree-row[title]")].map(e => e.getAttribute("title"));
    return drives.length > 0 && tree.length > 1 ? { drives, tree } : null;
  }));
  const root = IS_WINDOWS ? /^[A-Z]:\\?$/i : /^\/$/;
  assert.ok(sidebar.drives.some(d => root.test(d)), `no ${IS_WINDOWS ? "drive letter" : "/"} among the drives: ${JSON.stringify(sidebar.drives)}`);
  if (IS_WINDOWS) assert.ok(sidebar.drives.some(d => /^C:/i.test(d)), `no C: among ${JSON.stringify(sidebar.drives)}`);
  assert.ok(samePath(sidebar.tree[0], home), `the tree's root is ${sidebar.tree[0]}, not home (${home})`);
  const children = sidebar.tree.slice(1).map(p => basename(p));
  for (const name of ["Documents", "Downloads"]) {
    assert.ok(children.includes(name), `no ${name} under home in the tree: ${JSON.stringify(children)}`);
  }
});

test("a first run pins the known folders and the desktop's bookmarks", { timeout: 30_000, skip: IS_WINDOWS && "the runner's profile may not be a first run" }, async () => {
  const pins = await waitFor("the first run's pins", () => session.execute(() => {
    const group = document.querySelector('[data-sb-group-title="PINNED"]')?.closest(".sb-group");
    const titles = group ? [...group.querySelectorAll(".sb-item[title]")].map(e => e.getAttribute("title")) : [];
    return titles.length > 0 ? titles : null;
  }));
  // The harness makes Desktop, Documents, Downloads and Pictures, and no
  // Music or Videos; the sftp:// bookmark can't be listed, so it's left out.
  const want = [home, ...["Desktop", "Documents", "Downloads", "Pictures"].map(n => join(home, n)), fixture.path];
  assert.deepEqual(pins, want);
});

// Split view (src/tabLayout.ts): two panes with their own tabs, the
// focused one driving the breadcrumb, tabs moving between them by drag and
// by the tab menu, a copy into the other pane's folder, and Close Split
// putting every tab back in the title bar. Starts where Go to Path left the
// window: one tab, on the fixture.
test("split view", { timeout: 120_000 }, async () => {
  /** Each pane's tab labels and the names it lists, and which has focus. */
  const panes = () => session.execute(() => [...document.querySelectorAll(".split-pane")].map(p => ({
    pane: Number(p.getAttribute("data-tab-pane")),
    focused: p.classList.contains("focused"),
    tabs: [...(p.querySelector("[data-tab-bar]") ?? document.querySelector(".titlebar [data-tab-bar]")).querySelectorAll("[data-tab-index]")]
      .map(t => t.querySelector(".label").textContent),
    names: [...p.querySelectorAll(".pane .row .name")].map(n => n.textContent.trim()),
  })));
  const crumb = () => session.execute(() => document.querySelector(".breadcrumb .crumb.last")?.textContent ?? null);
  const lists = (p, names) => names.every(n => p.names.includes(n));
  const fixtureName = basename(fixture.path);

  // Ctrl+\ splits, the new pane on the same folder and focused.
  await session.chord([Keys.CONTROL, "\\"]);
  let now = await waitFor("two panes listing the fixture", async () => {
    const ps = await panes();
    return ps.length === 2 && ps.every(p => lists(p, fixture.names)) ? ps : null;
  });
  assert.deepEqual(now.map(p => p.focused), [false, true]);

  // Ctrl+F6 moves the focus; the breadcrumb follows the focused pane.
  await session.chord([Keys.CONTROL, Keys.F6]);
  await waitFor("the first pane focused", async () => (await panes())[0]?.focused);
  await session.chord([Keys.CONTROL, "l"]);
  const input = await waitFor("the Go to Path prompt", () => session.execute(() => {
    const message = [...document.querySelectorAll("div")].find(d => d.textContent === "path to navigate to:");
    return message?.parentElement?.querySelector("input") ?? null;
  }));
  await session.sendKeys(input, `${Keys.CONTROL}a${Keys.CONTROL}${join(fixture.path, "alpha")}${Keys.ENTER}`);
  await waitFor("the first pane in alpha", async () => (await crumb()) === "alpha");
  now = await panes();
  assert.ok(lists(now[1], fixture.names), `the second pane moved too: ${JSON.stringify(now[1])}`);
  await session.chord([Keys.CONTROL, Keys.F6]);
  await waitFor("the breadcrumb on the second pane's folder", async () => (await crumb()) === fixtureName);

  // A second tab in the second pane, dragged onto the first pane's tab bar.
  await session.click(await session.find('.split-pane[data-tab-pane="1"] .tab-btn'));
  await waitFor("two tabs in the second pane", async () => (await panes())[1]?.tabs.length === 2);
  const boxes = await session.execute(() => {
    const r = el => { const b = el.getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2, b.right]; };
    const tab = document.querySelectorAll('.split-pane[data-tab-pane="1"] [data-tab-index]')[1];
    const bar = document.querySelector('.split-pane[data-tab-pane="0"] [data-tab-bar]');
    const last = [...bar.querySelectorAll("[data-tab-index]")].pop();
    return { tab: r(tab), after: [r(last)[2] + 20, r(last)[1]] };
  });
  await session.drag(boxes.tab.slice(0, 2), [boxes.tab[0] - 40, boxes.tab[1]], boxes.after);
  now = await waitFor("the dragged tab in the first pane", async () => {
    const ps = await panes();
    return ps[0]?.tabs.length === 2 && ps[1]?.tabs.length === 1 ? ps : null;
  });
  assert.equal(now[0].tabs[1], fixture.path);
  assert.ok(now[0].focused, "the pane a tab is dropped in takes the focus");

  // The tab menu's Move to Other Pane sends it back.
  await session.execute(() => {
    const tab = document.querySelectorAll('.split-pane[data-tab-pane="0"] [data-tab-index]')[1];
    const b = tab.getBoundingClientRect();
    tab.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: b.left + 5, clientY: b.top + 5 }));
  });
  const item = await waitFor("Move to Other Pane in the tab menu", () => session.execute(() =>
    [...document.querySelectorAll(".mi")].find(m => m.textContent.includes("Move to Other Pane")) ?? null));
  await session.click(item);
  await waitFor("the tab back in the second pane", async () => {
    const ps = await panes();
    return ps[0]?.tabs.length === 1 && ps[1]?.tabs.length === 2;
  });

  // Copy to Other Pane: beta.txt from the second pane into alpha.
  await selectRow("beta.txt", 1);
  await session.click(await session.execute(() => [...document.querySelectorAll(".menubar-item")].find(m => m.textContent.trim() === "Edit")));
  await session.click(await waitFor("Copy to Other Pane in the Edit menu", () => session.execute(() =>
    [...document.querySelectorAll(".mi")].find(m => m.textContent.includes("Copy to Other Pane")) ?? null)));
  await waitFor("beta.txt copied into alpha", async () => lists((await panes())[0], ["beta.txt"]));

  // Ctrl+\ again closes the split: every tab in the title bar, the focused
  // pane's shown tab still shown.
  await session.chord([Keys.CONTROL, "\\"]);
  const merged = await waitFor("one pane again", async () => {
    const ps = await panes();
    return ps.length === 1 ? ps[0] : null;
  });
  assert.equal(merged.tabs.length, 3);
  assert.equal(await crumb(), fixtureName);
});

// One process, many windows (src-tauri/src/app_windows.rs): File → New
// Window opens a second window in the same app (the driver, which started
// one process, sees it), labelled main-2, which lists its home folder. A
// setting changed in it reaches the first window. Closing it leaves the
// first one open.
test("new window", { timeout: 120_000 }, async () => {
  const first = await session.windowHandle();
  assert.deepEqual(await session.windowHandles(), [first]);
  const label = () => session.execute(() => window.__TAURI_INTERNALS__?.metadata?.currentWindow?.label ?? null);
  assert.equal(await label(), "main");
  const tabCount = () => session.execute(() => document.querySelectorAll(".titlebar [data-tab-bar] [data-tab-index]").length);
  const firstTabs = await tabCount();

  await session.chord([Keys.CONTROL, "n"]);
  const second = await waitFor("a second window", async () => (await session.windowHandles()).find(h => h !== first), { timeoutMs: 30_000 });
  await session.switchToWindow(second);
  await waitFor("the second window's page to run scripts", () => session.execute(installErrorListeners), { timeoutMs: 30_000 });
  assert.equal(await label(), "main-2");
  const listed = await waitFor("the second window's listing of home", () => session.execute(() => {
    const names = [...document.querySelectorAll(".pane .row .name")].map(n => n.textContent.trim());
    const tabs = document.querySelectorAll(".titlebar [data-tab-bar] [data-tab-index]").length;
    return names.includes("Documents") && names.includes("Downloads") ? { names, tabs } : null;
  }), { timeoutMs: 45_000 });
  assert.equal(listed.tabs, 1, "a new window opens one tab");

  // A theme picked in the second window is the first window's too.
  const theme = "gruvbox-dark";
  await session.execute(t => window.dispatchEvent(new CustomEvent("glasshouse:set-theme", { detail: t })), theme);
  await waitFor("the second window in the new theme", () => session.execute(t => document.documentElement.getAttribute("data-theme") === t, theme));
  await session.switchToWindow(first);
  await waitFor("the first window in the theme the second picked", () => session.execute(t => document.documentElement.getAttribute("data-theme") === t, theme));
  // The first window kept its own tabs.
  assert.equal(await tabCount(), firstTabs);

  // The second window's own close button closes it alone.
  await session.switchToWindow(second);
  const seen = await session.execute(() => window.__e2e ?? null);
  assert.deepEqual(seen?.errors ?? [], [], "uncaught errors in the second window");
  await session.execute(() => document.querySelector(".wc.close").click());
  await waitFor("one window again", async () => (await session.windowHandles()).length === 1, { timeoutMs: 30_000 });
  await session.switchToWindow(first);
  assert.equal(await label(), "main");
});

// Tear-off without a drag (src/tabMoves.ts, src-tauri/src/tab_drag.rs): the
// tab menu's Move to New Window. The tab leaves the first window, and a
// second window opens with it, listing its folder, with its Back history.
test("move to new window", { timeout: 120_000 }, async () => {
  const first = await session.windowHandle();
  assert.deepEqual(await session.windowHandles(), [first]);
  const titleTabs = () => session.execute(() =>
    [...document.querySelectorAll(".titlebar [data-tab-bar] [data-tab-index] .label")].map(l => l.textContent));
  // Split view leaves three tabs, one on the fixture. After a failure there,
  // this makes what it needs: a tab on the fixture and one more.
  let before = await titleTabs();
  if (!before.some(l => samePath(l, fixture.path))) {
    await session.chord([Keys.CONTROL, "l"]);
    const input = await waitFor("the Go to Path prompt", () => session.execute(() => {
      const message = [...document.querySelectorAll("div")].find(d => d.textContent === "path to navigate to:");
      return message?.parentElement?.querySelector("input") ?? null;
    }));
    await session.sendKeys(input, `${Keys.CONTROL}a${Keys.CONTROL}${fixture.path}${Keys.ENTER}`);
    before = await waitFor("a tab on the fixture", async () => {
      const now = await titleTabs();
      return now.some(l => samePath(l, fixture.path)) ? now : null;
    });
  }
  if (before.length < 2) {
    await session.chord([Keys.CONTROL, "t"]);
    before = await waitFor("a second tab", async () => {
      const now = await titleTabs();
      return now.length >= 2 ? now : null;
    });
  }
  const index = before.findIndex(l => samePath(l, fixture.path));
  assert.ok(index >= 0, `a tab on the fixture: ${JSON.stringify(before)}`);
  // Give it a Back history: alpha opened in it, so Back goes to the fixture.
  await session.execute(i => document.querySelectorAll(".titlebar [data-tab-index]")[i].click(), index);
  await selectRow("alpha");
  await session.chord([Keys.ENTER]);
  await waitFor("the tab in alpha", async () => (await titleTabs())[index]?.endsWith("alpha"));
  const staying = (await titleTabs()).filter((_, i) => i !== index);

  await session.execute(i => {
    const tab = document.querySelectorAll(".titlebar [data-tab-index]")[i];
    const b = tab.getBoundingClientRect();
    tab.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: b.left + 5, clientY: b.top + 5 }));
  }, index);
  await session.click(await waitFor("Move to New Window in the tab menu", () => session.execute(() =>
    [...document.querySelectorAll(".mi")].find(m => m.textContent.includes("Move to New Window")) ?? null)));

  const second = await waitFor("a window for the tab", async () => (await session.windowHandles()).find(h => h !== first), { timeoutMs: 30_000 });
  // It left the first window.
  const left = await waitFor("the tab gone from the first window", async () => {
    const now = await titleTabs();
    return now.length === before.length - 1 ? now : null;
  });
  assert.deepEqual(left, staying, "the other tabs stay");

  await session.switchToWindow(second);
  await waitFor("the new window's page to run scripts", () => session.execute(installErrorListeners), { timeoutMs: 30_000 });
  const listed = await waitFor("the new window's listing of alpha", () => session.execute(() => {
    const names = [...document.querySelectorAll(".pane .row .name")].map(n => n.textContent.trim());
    const tabs = [...document.querySelectorAll(".titlebar [data-tab-bar] [data-tab-index] .label")].map(l => l.textContent);
    return names.includes("beta.txt") ? { names, tabs } : null;
  }), { timeoutMs: 45_000 });
  assert.equal(listed.tabs.length, 1, "the new window has the one tab");
  assert.ok(listed.tabs[0].endsWith("alpha"), `its tab: ${listed.tabs[0]}`);
  // Its history came with it: Back goes to the fixture.
  await session.chord([Keys.ALT, Keys.ARROW_LEFT]);
  await waitFor("Back in the new window to the fixture", () => session.execute(name =>
    [...document.querySelectorAll(".pane .row .name")].some(n => n.textContent.trim() === name), "Gamma notes.md"));

  const seen = await session.execute(() => window.__e2e ?? null);
  assert.deepEqual(seen?.errors ?? [], [], "uncaught errors in the new window");
  await session.execute(() => document.querySelector(".wc.close").click());
  await waitFor("one window again", async () => (await session.windowHandles()).length === 1, { timeoutMs: 30_000 });
  await session.switchToWindow(first);
});

// The OS clipboard (src/clipboard.ts, src-tauri/src/commands/clipboard.rs).
// Another app reads what glasshouse copied and fills what glasshouse pastes.
// A cut shows as cut only while it's what the clipboard holds: another
// app's copy ends it, and so does its paste, here in a second window.
test("the OS clipboard", { timeout: 180_000 }, async () => {
  const first = await session.windowHandle();
  assert.deepEqual(await session.windowHandles(), [first]);
  // Its own folder, so what earlier flows left behind doesn't matter.
  const dir = join(scratch, "clipboard flow");
  const to = join(dir, "to");
  mkdirSync(to, { recursive: true });
  const [one, two, three] = ["one.txt", "naïve two.txt", "three.txt"];
  for (const name of [one, two, three]) writeFileSync(join(dir, name), `${name}\n`);

  const names = () => session.execute(() => [...document.querySelectorAll(".pane .row .name")].map(n => n.textContent.trim()));
  const cutRows = () => session.execute(() => [...document.querySelectorAll(".pane .row.clip-cut .name")].map(n => n.textContent.trim()));
  const goTo = async (path, want) => {
    await session.chord([Keys.CONTROL, "l"]);
    const input = await waitFor("the Go to Path prompt", () => session.execute(() => {
      const message = [...document.querySelectorAll("div")].find(d => d.textContent === "path to navigate to:");
      return message?.parentElement?.querySelector("input") ?? null;
    }));
    await session.sendKeys(input, `${Keys.CONTROL}a${Keys.CONTROL}${path}${Keys.ENTER}`);
    await waitFor(`a listing of ${path}`, async () => {
      const crumb = await session.execute(() => document.querySelector(".breadcrumb .crumb.last")?.textContent ?? null);
      const listed = await names();
      return crumb === basename(path) && want.every(w => listed.includes(w));
    }, { timeoutMs: 45_000 });
  };
  const select = name => selectRow(name);
  const sameFiles = (clip, cut, paths) =>
    clip !== null && clip.cut === cut && clip.paths.length === paths.length && clip.paths.every((p, i) => samePath(p, paths[i]));
  // Windows hears of another app's copy when a window next gets the focus.
  const refocus = () => (IS_WINDOWS ? session.execute(() => { window.dispatchEvent(new Event("focus")); }) : null);

  // Copy: every app can paste it.
  await goTo(dir, [one, two, three]);
  await select(two);
  await session.chord([Keys.CONTROL, "c"]);
  await waitFor("the copied file on the OS clipboard", () => sameFiles(osClipboard.files(), false, [join(dir, two)]));
  if (!IS_WINDOWS) {
    const uri = pathToFileURL(join(dir, two)).href;
    assert.match(uri, /na%C3%AFve%20two\.txt$/);
    const targets = (osClipboard.target("TARGETS") ?? "").split("\n");
    for (const t of ["text/uri-list", "x-special/gnome-copied-files", "application/x-kde-cutselection", "UTF8_STRING", "text/plain;charset=utf-8"]) {
      assert.ok(targets.includes(t), `${t} offered: ${JSON.stringify(targets)}`);
    }
    assert.equal(osClipboard.target("text/uri-list"), `${uri}\r\n`);
    assert.equal(osClipboard.target("x-special/gnome-copied-files"), `copy\n${uri}`);
    assert.equal(osClipboard.target("application/x-kde-cutselection"), "0");
    assert.equal(osClipboard.target("UTF8_STRING"), join(dir, two));
  }
  assert.deepEqual(await cutRows(), []);

  // Copy Path: text, in place of the files.
  await session.chord([Keys.CONTROL, Keys.SHIFT, "c"]);
  await waitFor("the path on the OS clipboard", () => osClipboard.text() === join(dir, two) && osClipboard.files() === null);

  // Cut: the row dims, and other apps see a cut. Another app's copy ends
  // it: the row is no longer shown as cut, and the file stays.
  await select(one);
  await session.chord([Keys.CONTROL, "x"]);
  await waitFor("the cut file on the OS clipboard", () => sameFiles(osClipboard.files(), true, [join(dir, one)]));
  await waitFor("the cut row dimmed", async () => (await cutRows()).join() === one);
  if (!IS_WINDOWS) assert.equal(osClipboard.target("application/x-kde-cutselection"), "1");
  osClipboard.putText("copied in another app");
  await refocus();
  await waitFor("the cut ended by another app's copy", async () => (await cutRows()).length === 0);
  assert.ok(existsSync(join(dir, one)));

  // Cut here, Paste in a second window: the file moves, and the cut is over
  // in both windows and on the clipboard.
  await session.chord([Keys.CONTROL, "x"]);
  await waitFor("the cut row dimmed again", async () => (await cutRows()).join() === one);
  await session.chord([Keys.CONTROL, "n"]);
  const second = await waitFor("a second window", async () => (await session.windowHandles()).find(h => h !== first), { timeoutMs: 30_000 });
  await session.switchToWindow(second);
  await waitFor("the second window's page to run scripts", () => session.execute(installErrorListeners), { timeoutMs: 30_000 });
  await waitFor("the second window's listing of home", async () => (await names()).includes("Documents"), { timeoutMs: 45_000 });
  await goTo(to, []);
  await session.chord([Keys.CONTROL, "v"]);
  await waitFor("the cut file pasted in the second window", async () => (await names()).includes(one));
  assert.ok(existsSync(join(to, one)), "the file is in the folder it was pasted into");
  assert.ok(!existsSync(join(dir, one)), "a cut moves: the file left its folder");
  await waitFor("the clipboard emptied of the pasted cut", () => osClipboard.files() === null);
  await session.switchToWindow(first);
  await waitFor("the first window without the moved file or a cut row", async () =>
    (await cutRows()).length === 0 && !(await names()).includes(one));

  // Another app's Copy pastes here as a copy, and its Cut as a move.
  await session.switchToWindow(second);
  osClipboard.putFiles([join(dir, three)], { as: "text/uri-list" });
  await session.chord([Keys.CONTROL, "v"]);
  await waitFor("another app's copied file pasted", async () => (await names()).includes(three));
  assert.ok(existsSync(join(dir, three)), "a copy leaves the file where it was");
  osClipboard.putFiles([join(dir, two)], { cut: true });
  await session.chord([Keys.CONTROL, "v"]);
  await waitFor("another app's cut file pasted", async () => (await names()).includes(two));
  assert.ok(existsSync(join(to, two)));
  assert.ok(!existsSync(join(dir, two)), "another app's cut moves");
  assert.deepEqual(await cutRows(), [], "another app's cut isn't shown as glasshouse's");

  const seen = await session.execute(() => window.__e2e ?? null);
  assert.deepEqual(seen?.errors ?? [], [], "uncaught errors in the second window");
  await session.execute(() => document.querySelector(".wc.close").click());
  await waitFor("one window again", async () => (await session.windowHandles()).length === 1, { timeoutMs: 30_000 });
  await session.switchToWindow(first);
});

// A folder reached through a link. A listing's rows keep the path it was
// asked for (src-tauri/src/commands/listing.rs), so everything keyed by
// path goes by the link's: a folder opened from it, the watcher, git
// status, tags, a pin, rename, cut and paste, the trash and their undos,
// a paste into the same folder by its other path,
// and the saved session and recents.
test("a folder reached through a link", { timeout: 180_000, skip: IS_WINDOWS && "a symlink needs a privilege there; junctions and mapped drives are hand checks (docs/testing/windows.md)" }, async () => {
  const real = join(scratch, "real place");
  const link = join(scratch, "linked");
  mkdirSync(join(real, "sub"), { recursive: true });
  writeFileSync(join(real, "sub", "inner.txt"), "inner\n");
  writeFileSync(join(real, "note.txt"), "note\n");
  symlinkSync(real, link, "dir");
  // A repository, for the status column: everything in it is untracked.
  const git = spawnSync("git", ["init", "-q", real], { env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } });
  const haveGit = git.status === 0;
  assert.ok(haveGit || !process.env.CI, "git isn't installed, and CI has it");
  if (!haveGit) notes.push("no git here: the linked folder's status column went unchecked");

  const config = join(home, ".config", JSON.parse(readFileSync(join(ROOT, "src-tauri", "tauri.conf.json"), "utf8")).identifier);
  const saved = name => {
    try { return JSON.parse(readFileSync(join(config, name), "utf8")); } catch { return null; }
  };
  const tagKeys = () => Object.keys(saved("tags.json") ?? {});
  const rows = () => session.execute(() => [...document.querySelectorAll(".pane .row")].map(r => ({
    name: r.querySelector(".name").textContent.trim(),
    path: r.getAttribute("data-drop-path"),
    git: r.getAttribute("data-git"),
    tag: r.querySelector(".c-tag").textContent.trim(),
  })));
  const listing = (what, test) => waitFor(what, async () => {
    const now = await rows();
    return test(now.map(r => r.name)) ? now : null;
  });
  const row = name => waitFor(`the row ${name}`, () => session.execute(want =>
    [...document.querySelectorAll(".pane .row")].find(r => r.querySelector(".name").textContent.trim() === want) ?? null, name));
  const prompt = message => waitFor(`the prompt "${message}"`, () => session.execute(want => {
    const div = [...document.querySelectorAll("div")].find(d => d.textContent === want);
    return div?.parentElement?.querySelector("input") ?? null;
  }, message));
  const menuItem = label => waitFor(`${label} in the menu`, () => session.execute(want =>
    [...document.querySelectorAll(".mi")].find(m => m.children[1]?.textContent.startsWith(want)) ?? null, label));
  const contextMenu = async name => {
    await row(name);
    await session.execute(want => {
      const r = [...document.querySelectorAll(".pane .row")].find(x => x.querySelector(".name").textContent.trim() === want);
      const b = r.getBoundingClientRect();
      r.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: b.left + 40, clientY: b.top + 5 }));
    }, name);
  };
  const where = async () => {
    await session.chord([Keys.CONTROL, "l"]);
    const input = await prompt("path to navigate to:");
    const at = await session.execute(el => el.value, input);
    await session.sendKeys(input, Keys.ESCAPE);
    await waitFor("the prompt to close", async () => !(await session.execute(() =>
      [...document.querySelectorAll("div")].some(d => d.textContent === "path to navigate to:"))));
    return at;
  };

  await session.chord([Keys.CONTROL, "l"]);
  await session.sendKeys(await prompt("path to navigate to:"), `${Keys.CONTROL}a${Keys.CONTROL}${link}${Keys.ENTER}`);
  let now = await listing("the linked folder's listing", names => names.includes("sub") && names.includes("note.txt"));
  assert.equal(now.find(r => r.name === "sub").path, join(link, "sub"), "a row's path goes through the link");
  assert.equal(await session.execute(() => document.querySelector(".breadcrumb .crumb.last")?.textContent ?? null), "linked");
  if (haveGit) {
    now = await waitFor("the status column", async () => {
      const rs = await rows();
      return rs.find(r => r.name === "note.txt")?.git ? rs : null;
    });
    assert.equal(now.find(r => r.name === "note.txt").git, "?", "untracked, found through the real folder's repository");
  }

  // The watcher: a file made in the real folder shows up.
  writeFileSync(join(real, "arrived.txt"), "arrived\n");
  await listing("the watcher's refresh", names => names.includes("arrived.txt"));

  // A tag, saved under the link's path.
  await contextMenu("note.txt");
  await session.click(await menuItem("Tag"));
  await session.click(await menuItem("Add Tag"));
  const picker = await waitFor("the tag picker", () => session.execute(() => {
    const box = [...document.querySelectorAll("span")].find(s => s.textContent === "# tag picker")?.parentElement?.parentElement;
    const check = box?.querySelector('input[type="checkbox"]');
    return check ? { path: box.children[1].textContent, check, save: [...box.querySelectorAll("button")].find(b => b.textContent === "save") } : null;
  }));
  assert.equal(picker.path, join(link, "note.txt"));
  await session.click(picker.check);
  await session.click(picker.save);
  await waitFor("the tag on the row", async () => (await rows()).find(r => r.name === "note.txt")?.tag !== "—");
  await waitFor("the tag saved", () => tagKeys().length === 1);
  assert.deepEqual(tagKeys(), [join(link, "note.txt")]);

  // A pin, likewise.
  await contextMenu("sub");
  await session.click(await menuItem("Add Bookmark"));
  await waitFor("the pin in the sidebar", () => session.execute(want => {
    const group = document.querySelector('[data-sb-group-title="PINNED"]')?.closest(".sb-group");
    return !!group && [...group.querySelectorAll(".sb-item[title]")].some(e => e.getAttribute("title") === want);
  }, join(link, "sub")));
  await waitFor("the pin saved", () => (saved("pins.json") ?? []).includes(join(link, "sub")));

  // Rename, and Undo: the file and its tag go there and back.
  await selectRow("note.txt");
  await session.chord([Keys.F2]);
  await session.sendKeys(await prompt('rename "note.txt" to:'), `${Keys.CONTROL}a${Keys.CONTROL}renamed.txt${Keys.ENTER}`);
  await listing("the renamed row", names => names.includes("renamed.txt") && !names.includes("note.txt"));
  assert.ok(existsSync(join(real, "renamed.txt")));
  await waitFor("the tag on the new name", () => tagKeys().join() === join(link, "renamed.txt"));
  await session.chord([Keys.CONTROL, "z"]);
  await listing("the rename undone", names => names.includes("note.txt") && !names.includes("renamed.txt"));
  await waitFor("the tag back on the old name", () => tagKeys().join() === join(link, "note.txt"));

  // Cut, open the folder (its path goes through the link too), paste, Undo.
  await selectRow("note.txt");
  await session.chord([Keys.CONTROL, "x"]);
  await selectRow("sub");
  await session.chord([Keys.ENTER]);
  await listing("the folder opened from the linked one", names => names.includes("inner.txt"));
  assert.equal(await where(), join(link, "sub"));
  await selectRow("inner.txt");
  await session.chord([Keys.CONTROL, "v"]);
  await listing("the pasted row", names => names.includes("note.txt"));
  assert.ok(existsSync(join(real, "sub", "note.txt")) && !existsSync(join(real, "note.txt")));
  await waitFor("the tag moved with it", () => tagKeys().join() === join(link, "sub", "note.txt"));
  await session.chord([Keys.CONTROL, "z"]);
  await listing("the move undone", names => !names.includes("note.txt"));
  assert.ok(existsSync(join(real, "note.txt")));
  await waitFor("the tag moved back", () => tagKeys().join() === join(link, "note.txt"));
  await session.chord([Keys.ALT, Keys.ARROW_LEFT]);
  await listing("Back in the linked folder", names => names.includes("sub") && names.includes("note.txt"));
  assert.equal(await where(), link);

  // The trash records the real path. Undo brings the file and its tag
  // back, and Redo, which trashes by the recorded path, takes both again.
  await selectRow("note.txt");
  await session.chord([Keys.DELETE]);
  await listing("the row gone to the trash", names => !names.includes("note.txt"));
  assert.ok(!existsSync(join(real, "note.txt")));
  await waitFor("its tag gone", () => tagKeys().length === 0);
  await session.chord([Keys.CONTROL, "z"]);
  await listing("the row back from the trash", names => names.includes("note.txt"));
  await waitFor("its tag back", () => tagKeys().join() === join(link, "note.txt"));
  await session.chord([Keys.CONTROL, "y"]);
  await listing("the row trashed again by Redo", names => !names.includes("note.txt"));
  await waitFor("its tag gone again", () => tagKeys().length === 0);
  await session.chord([Keys.CONTROL, "z"]);
  await listing("the row back again", names => names.includes("note.txt"));
  await waitFor("its tag back again", () => tagKeys().join() === join(link, "note.txt"));
  assert.ok(existsSync(join(real, "note.txt")));

  // What's saved by path holds the link's.
  const strings = v => (typeof v === "string" ? [v] : v && typeof v === "object" ? Object.values(v).flatMap(strings) : []);
  await waitFor("the session saved in the linked folder", () => strings(saved("session.json")).includes(link));
  assert.ok(!strings(saved("session.json")).some(s => s.startsWith(real)), "no tab is saved under the real folder");
  const recent = saved("recent.json") ?? [];
  assert.ok(recent.includes(link) && recent.includes(join(link, "sub")), `recents: ${JSON.stringify(recent)}`);
  assert.ok(!recent.some(p => p.startsWith(real)), `recents: ${JSON.stringify(recent)}`);

  // The same folder by its real path: a cut from the link's side pasted there
  // is already where it is going. Compared as strings it was a move onto a
  // taken name, whose Replace would have trashed the file itself.
  await selectRow("note.txt");
  await session.chord([Keys.CONTROL, "x"]);
  await session.chord([Keys.CONTROL, "l"]);
  await session.sendKeys(await prompt("path to navigate to:"), `${Keys.CONTROL}a${Keys.CONTROL}${real}${Keys.ENTER}`);
  await waitFor("the real folder's listing", async () => (await rows()).find(r => r.name === "sub")?.path === join(real, "sub"));
  await selectRow("arrived.txt");
  await session.chord([Keys.CONTROL, "v"]);
  await waitFor("the paste to find the item already there", () => session.execute(() => document.body.innerText.includes("already there")));
  assert.equal(await session.execute(() => document.body.innerText.includes("already exists")), false, "no question about a taken name");
  assert.deepEqual(readdirSync(real).filter(n => n.startsWith("note")), ["note.txt"]);
});

// Flow 7. The mounts are FUSE ones in the scratch home, which need no root:
// fuse-overlayfs (it comes with podman) or rclone, whichever is installed.
test("a mount that comes and goes", { timeout: 180_000, skip: IS_WINDOWS && "drives coming and going are hand checks there (docs/testing/windows.md)" }, async t => {
  const have = name => spawnSync("sh", ["-c", `command -v ${name}`]).status === 0;
  const unmounter = ["fusermount3", "fusermount"].find(have);
  const tool = ["fuse-overlayfs", "rclone"].find(have);
  if (!tool || !unmounter || !existsSync("/dev/fuse")) {
    assert.ok(!process.env.E2E_NEED_FUSE, "E2E_NEED_FUSE is set, and there's no FUSE tool to mount with");
    notes.push("no FUSE here (fuse-overlayfs or rclone, fusermount, /dev/fuse): the devices flow didn't run");
    t.skip("no FUSE tool to make a mount with");
    return;
  }
  // Not in a folder the app lists: a stopped server's mount point holds up
  // whoever looks at it, and this flow is about the devices list alone.
  const base = join(home, "e2e mounts");
  const servers = [];
  /** Mounts a folder of `files` at `<base>/<name>`; null if it can't be. */
  const mount = async (name, files) => {
    const point = join(base, name);
    const [lower, upper, work] = ["lower", "upper", "work"].map(d => join(scratch, "fuse", name, d));
    for (const d of [point, lower, upper, work]) mkdirSync(d, { recursive: true });
    for (const f of files) writeFileSync(join(lower, f), `${f}\n`);
    const args = tool === "fuse-overlayfs"
      ? ["-f", "-o", `lowerdir=${lower},upperdir=${upper},workdir=${work}`, point]
      : ["mount", lower, point, "--config", "/dev/null"];
    const server = spawn(tool, args, { stdio: "ignore" });
    servers.push({ server, point });
    const mounted = () => readFileSync("/proc/self/mountinfo", "utf8").split("\n").some(l => l.split(" ")[4] === point.replace(/ /g, "\\040"));
    try {
      await waitFor(`${tool} to mount ${point}`, () => mounted() || (server.exitCode !== null ? Promise.reject(new Error(`${tool} exited ${server.exitCode}`)) : null), { timeoutMs: 20_000 });
      return point;
    } catch (e) {
      notes.push(`${tool} couldn't mount here (${e.message}): the devices flow didn't run`);
      return null;
    }
  };
  const unmount = point => spawnSync(unmounter, ["-u", "-z", point]);
  t.after(() => {
    for (const { server, point } of servers) {
      try { server.kill("SIGCONT"); } catch { /* gone */ }
      unmount(point);
      try { server.kill(); } catch { /* gone */ }
    }
  });
  /** The DEVICES rows: where each is and its small line. */
  const devices = () => session.execute(() => {
    const group = document.querySelector('[data-sb-group-title="DEVICES"]')?.closest(".sb-group");
    return group ? [...group.querySelectorAll(".sb-device")].map(r => ({ title: r.getAttribute("title"), detail: r.querySelector(".sb-device-detail")?.textContent ?? "" })) : [];
  });
  const deviceAt = (point, what = `a device at ${point}`) => waitFor(what, async () => (await devices()).find(d => d.title === point) ?? null, { timeoutMs: 20_000 });
  const crumb = () => session.execute(() => document.querySelector(".breadcrumb .crumb.last")?.textContent ?? null);

  // It shows up by itself: nothing reloads the page or touches the window.
  const first = await mount("first", ["on-the-first.txt"]);
  if (!first) {
    assert.ok(!process.env.E2E_NEED_FUSE, "E2E_NEED_FUSE is set, and the mount failed");
    t.skip("FUSE mounts can't be made here");
    return;
  }
  const row = await deviceAt(first, "the new mount among the devices");
  assert.match(row.detail, / \/ /, `the mount says how full it is: ${row.detail}`);

  // A click opens it.
  await session.click(await session.execute(point => {
    const group = document.querySelector('[data-sb-group-title="DEVICES"]').closest(".sb-group");
    return [...group.querySelectorAll(".sb-device")].find(r => r.getAttribute("title") === point);
  }, first));
  await waitFor("the mount's folder in the pane", () => session.execute(() =>
    [...document.querySelectorAll(".pane .row .name")].some(n => n.textContent.trim() === "on-the-first.txt")));
  assert.equal(await crumb(), "first");

  // Its server stops answering (a share whose machine went away). The list
  // still follows the next change, within a few seconds, and the dead mount
  // stays in it without its numbers.
  servers[0].server.kill("SIGSTOP");
  const began = Date.now();
  const second = await mount("second", []);
  assert.ok(second, "the second mount");
  await deviceAt(second, "the second mount among the devices, with the first one's server stopped");
  const waited = Date.now() - began;
  assert.ok(waited < 15_000, `the list took ${waited} ms with a dead mount in it`);
  const dead = await waitFor("the dead mount without numbers", async () => {
    const d = (await devices()).find(d => d.title === first);
    return d && !/ \/ /.test(d.detail) ? d : null;
  });
  assert.ok(dead.detail.length > 0, "its small line still says what it is");
  servers[0].server.kill("SIGCONT");

  // Unmounted from outside the app: the row goes, and the tab that was on
  // it goes home.
  assert.equal(unmount(first).status, 0, "unmounting the first mount");
  await waitFor("the first mount to leave the devices", async () => !(await devices()).some(d => d.title === first));
  await waitFor("the tab to go home", async () => (await crumb()) === basename(home));
  assert.ok((await devices()).some(d => d.title === second), "the other mount is still listed");
  assert.equal(unmount(second).status, 0, "unmounting the second mount");
  await waitFor("the second mount to leave the devices", async () => !(await devices()).some(d => d.title === second));
  const dialog = await session.execute(() => [...document.querySelectorAll("button")].some(b => /^(ok|cancel)$/.test(b.textContent.trim()) && b.offsetParent !== null));
  assert.equal(dialog, false, "no dialog about any of it");
});

// Flow 8. A folder going to a drive that can't hold all of it (copy_items.rs). The
// copy or move stops at each such entry and asks; what's skipped is counted
// when it ends, and Undo and Redo keep to what was done. The drive is a
// folder the debug build takes for FAT (makeFatFolder).
test("a folder with entries its destination can't hold", { timeout: 180_000, skip: IS_WINDOWS && "an NTFS folder can't hold these names, and a symlink needs a privilege there: hand checks (docs/testing/windows.md)" }, async () => {
  const dir = join(scratch, "items flow");
  const things = join(dir, "things");
  const there = join(fat.path, "things");
  mkdirSync(join(things, "sub"), { recursive: true });
  mkdirSync(join(dir, "target folder"));
  writeFileSync(join(dir, "target.txt"), "target\n");
  writeFileSync(join(dir, "target folder", "deep.txt"), "deep\n");
  writeFileSync(join(things, "plain.txt"), "plain\n");
  writeFileSync(join(things, "bad:name.txt"), "bad\n");
  writeFileSync(join(things, "sub", "inner.txt"), "inner\n");
  writeFileSync(join(things, "sub", "also?bad.txt"), "also bad\n");
  symlinkSync(join(dir, "target.txt"), join(things, "shortcut.txt"));
  symlinkSync(join(dir, "target folder"), join(things, "sub", "linked folder"), "dir");
  /** Every entry under `root` as "sub/inner.txt", sorted; a link ends in "@". */
  const tree = (root, under = "") => readdirSync(join(root, under)).sort().flatMap(name => {
    const rel = under ? `${under}/${name}` : name;
    const st = lstatSync(join(root, rel));
    return st.isSymbolicLink() ? [`${rel}@`] : st.isDirectory() ? [rel, ...tree(root, rel)] : [rel];
  });
  const whole = ["bad:name.txt", "plain.txt", "shortcut.txt@", "sub", "sub/also?bad.txt", "sub/inner.txt", "sub/linked folder@"];
  const stayed = ["bad:name.txt", "shortcut.txt@", "sub", "sub/also?bad.txt", "sub/linked folder@"];
  const went = ["plain.txt", "sub", "sub/inner.txt"];
  assert.deepEqual(tree(things), whole);

  const names = () => session.execute(() => [...document.querySelectorAll(".pane .row .name")].map(n => n.textContent.trim()));
  const goTo = async (path, want) => {
    await session.chord([Keys.CONTROL, "l"]);
    const input = await waitFor("the Go to Path prompt", () => session.execute(() => {
      const message = [...document.querySelectorAll("div")].find(d => d.textContent === "path to navigate to:");
      return message?.parentElement?.querySelector("input") ?? null;
    }));
    await session.sendKeys(input, `${Keys.CONTROL}a${Keys.CONTROL}${path}${Keys.ENTER}`);
    await waitFor(`a listing of ${path}`, async () => {
      const crumb = await session.execute(() => document.querySelector(".breadcrumb .crumb.last")?.textContent ?? null);
      const listed = await names();
      return crumb === basename(path) && want.every(w => listed.includes(w));
    }, { timeoutMs: 45_000 });
  };
  const select = name => selectRow(name);
  /** The question or alert that's open: its title, text and buttons. */
  const dialog = () => session.execute(() => {
    const panel = document.querySelector('[role="alertdialog"]');
    const message = panel?.querySelector("#dialog-message")?.textContent ?? null;
    return message === null ? null : {
      title: panel.querySelector("span").textContent,
      message,
      buttons: [...panel.querySelectorAll("button")].map(b => b.textContent),
    };
  });
  const press = async label => session.click(await waitFor(`the button "${label}"`, () => session.execute(want =>
    [...document.querySelectorAll('[role="alertdialog"] button, .toasts button')].find(b => b.textContent === want) ?? null, label)));
  /** Answers `count` questions, each by its title, and returns them. */
  const answer = async (count, byTitle) => {
    const asked = [];
    for (let i = 0; i < count; i++) {
      const q = await waitFor(`question ${i + 1} of ${count}`, async () => {
        const now = await dialog();
        return now && !asked.some(a => a.message === now.message) ? now : null;
      });
      asked.push(q);
      const label = byTitle[q.title];
      assert.ok(label, `a question nobody expected: ${JSON.stringify(q)}`);
      // It arrived unasked, so it takes no answer in its first half second
      // (UNASKED_GUARD_MS in src/dialogs/DialogHost.tsx): pressed until it
      // does. Each press is followed by a look, so none lands on the next
      // question.
      await waitFor(`"${label}" to answer question ${i + 1}`, async () => {
        const button = await session.execute(want =>
          [...document.querySelectorAll('[role="alertdialog"] button')].find(b => b.textContent === want) ?? null, label);
        if (button) await session.click(button);
        return (await dialog())?.message !== q.message;
      });
    }
    await waitFor(`no question after the ${count} expected`, async () => (await dialog()) === null);
    return asked;
  };
  const toast = text => waitFor(`a toast saying "${text}"`, () => session.execute(want =>
    [...document.querySelectorAll(".toasts > div")].some(t => t.textContent.includes(want)), text));

  // Copy. Each link's target goes in its place, each name is skipped: four
  // questions, one entry at a time.
  await goTo(dir, ["things"]);
  await select("things");
  await session.chord([Keys.CONTROL, "c"]);
  await goTo(fat.path, []);
  await session.chord([Keys.CONTROL, "v"]);
  let asked = await answer(4, { "can't copy a link": "copy target", "can't copy this name": "skip" });
  assert.deepEqual(asked.map(q => q.title).sort(), ["can't copy a link", "can't copy a link", "can't copy this name", "can't copy this name"]);
  const link = asked.find(q => q.message.startsWith('"shortcut.txt"'));
  assert.match(link.message, /^"shortcut\.txt" is a link, and the drive it's going to can't hold links\./);
  assert.deepEqual(link.buttons, ["×", "cancel copy", "skip all links", "copy all targets", "copy target", "skip"]);
  assert.ok(asked.some(q => q.message.startsWith('"bad:name.txt": ')), JSON.stringify(asked.map(q => q.message)));
  await toast("copied what 2 links point to, skipped 2 with a name not allowed there");
  await waitFor("the copy in the listing", async () => (await names()).includes("things"));
  assert.deepEqual(tree(there), ["plain.txt", "shortcut.txt", "sub", "sub/inner.txt", "sub/linked folder", "sub/linked folder/deep.txt"]);
  assert.equal(readFileSync(join(there, "shortcut.txt"), "utf8"), "target\n", "the link's target, as a file of its own");
  assert.deepEqual(tree(things), whole, "a copy leaves the folder as it was");
  // The list of what was skipped, from the toast.
  await press("show skipped");
  const list = await waitFor("the list of skipped entries", async () => {
    const now = await dialog();
    return now?.title === "skipped 2 items" ? now : null;
  });
  assert.match(list.message, /^Skipped 2 with a name not allowed there\. The originals are untouched\./);
  for (const path of [join(things, "bad:name.txt"), join(things, "sub", "also?bad.txt")]) {
    assert.ok(list.message.includes(`name: ${path}`), list.message);
  }
  await press("ok");
  await waitFor("the list to close", async () => (await dialog()) === null);
  // Undo takes the copy away.
  await session.chord([Keys.CONTROL, "z"]);
  await waitFor("the copy undone", () => !existsSync(there));
  await waitFor("the listing without it", async () => !(await names()).includes("things"));

  // Move. "Skip all" answers for every link and every such name: two
  // questions for four entries, which stay in a folder that otherwise left.
  if (!fat.otherDevice) {
    assert.ok(!process.env.CI, "CI has /dev/shm on a device of its own");
    notes.push("no /dev/shm on another device here: the move that leaves entries behind went unchecked");
    return;
  }
  await goTo(dir, ["things"]);
  await select("things");
  await session.chord([Keys.CONTROL, "x"]);
  await goTo(fat.path, []);
  await session.chord([Keys.CONTROL, "v"]);
  asked = await answer(2, { "can't move a link": "skip all links", "can't move this name": "skip all such names" });
  assert.deepEqual(asked.map(q => q.title).sort(), ["can't move a link", "can't move this name"]);
  await toast("skipped 2 links, 2 with a name not allowed there (still where they were)");
  assert.deepEqual(tree(there), went);
  assert.deepEqual(tree(things), stayed, "what was skipped is where it was, and nothing else is");
  // Undo puts the rest back beside it, and the folder it went to is gone.
  await session.chord([Keys.CONTROL, "z"]);
  await waitFor("the move undone", () => !existsSync(there) && existsSync(join(things, "plain.txt")));
  assert.deepEqual(tree(things), whole);
  assert.equal(readFileSync(join(things, "sub", "inner.txt"), "utf8"), "inner\n");
  // Redo moves the same entries again, and asks nothing.
  await session.chord([Keys.CONTROL, "y"]);
  await waitFor("the move redone", () => existsSync(join(there, "sub", "inner.txt")) && !existsSync(join(things, "plain.txt")));
  assert.equal(await dialog(), null, "Redo asks nothing: the answers were given");
  assert.deepEqual(tree(there), went);
  assert.deepEqual(tree(things), stayed);
  await session.chord([Keys.CONTROL, "z"]);
  await waitFor("the move undone again", () => !existsSync(there) && existsSync(join(things, "plain.txt")));
  assert.deepEqual(tree(things), whole);
  // The cut is over as far as later flows go.
  osClipboard.putText("flow 8 is done");
});

// Flow 9. Menu items that only a real window can prove do what they say
// (survey-2 task 16, docs/decisions/2026-12-04-menu-honesty-*.md):
// - View → Split → Zoom Pane is left out until the view is split; then only
//   the focused pane shows, Focus Other Pane swaps which, and the tab bar's
//   button shows both again;
// - in the Icons mode the arrow keys move through the cards in two
//   dimensions (src/gridKeys.ts), by the layout on screen;
// - Terminal → Open in New Window opens a window on the folder with its
//   terminal shown;
// - F11 makes the window full screen, the View menu's item is ticked, and
//   the title bar's button leaves it. Only a window manager can make a
//   window full screen: on Linux without one (Xvfb alone, as in CI) the
//   window must not claim it is, and the step is noted.
test("menu items that need a window", { timeout: 180_000 }, async () => {
  const first = await session.windowHandle();
  assert.deepEqual(await session.windowHandles(), [first]);
  const dir = join(scratch, "menu flow");
  mkdirSync(dir, { recursive: true });
  const files = Array.from({ length: 40 }, (_, i) => `file-${String(i + 1).padStart(2, "0")}.txt`);
  for (const name of files) writeFileSync(join(dir, name), `${name}\n`);

  const names = () => session.execute(() => [...document.querySelectorAll(".pane .row .name")].map(n => n.textContent.trim()));
  await session.chord([Keys.CONTROL, "l"]);
  const input = await waitFor("the Go to Path prompt", () => session.execute(() => {
    const message = [...document.querySelectorAll("div")].find(d => d.textContent === "path to navigate to:");
    return message?.parentElement?.querySelector("input") ?? null;
  }));
  await session.sendKeys(input, `${Keys.CONTROL}a${Keys.CONTROL}${dir}${Keys.ENTER}`);
  // The list draws only the rows in view (and a few past them), so a short
  // window never has all forty: the folder's name and its first rows do.
  await waitFor(`a listing of ${dir}`, async () => {
    const crumb = await session.execute(() => document.querySelector(".breadcrumb .crumb.last")?.textContent ?? null);
    const listed = await names();
    return crumb === basename(dir) && files.slice(0, 3).every(f => listed.includes(f));
  }, { timeoutMs: 45_000 });

  // Menus: an item is found by its own label (a submenu's item holds its
  // open submenu's text too), and a submenu opens when its item is hovered,
  // which a click does.
  const openMenu = async name => session.click(await waitFor(`the ${name} menu`, () => session.execute(n =>
    [...document.querySelectorAll(".menubar-item")].find(m => m.textContent.trim() === n) ?? null, name)));
  const item = label => session.execute(l => {
    const m = [...document.querySelectorAll(".dropdown .mi")].find(e => e.querySelector(":scope > span:nth-child(2)")?.textContent === l);
    return m ? { el: m, checked: m.querySelector(":scope > .ic").textContent === "✓" } : null;
  }, label);
  const click = async label => session.click((await waitFor(`${label} in the menu`, () => item(label))).el);
  // Escape closes a level at a time, and then leaves the menu bar's
  // highlight, which holds the keys until it goes.
  const closeMenus = () => waitFor("the menus closed", async () => {
    if (!(await session.execute(() => !!document.querySelector(".dropdown, .menubar-item.hot, .menubar-item.open")))) return true;
    await session.chord([Keys.ESCAPE]);
    return false;
  });
  const shownPanes = () => session.execute(() =>
    [...document.querySelectorAll(".split-pane")].filter(p => !p.hidden).map(p => Number(p.getAttribute("data-tab-pane"))));

  // Zoom Pane: not offered unsplit.
  await openMenu("View");
  await click("Split");
  await waitFor("the Split submenu", () => item("Split Side by Side"));
  assert.equal(await item("Zoom Pane"), null, "Zoom Pane is left out when the view isn't split");
  await closeMenus();
  // Split: the new pane has the focus; zoomed, it's the only one shown.
  await session.chord([Keys.CONTROL, "\\"]);
  await waitFor("two panes", async () => (await shownPanes()).length === 2);
  await openMenu("View");
  await click("Split");
  assert.equal((await waitFor("Zoom Pane in the Split submenu", () => item("Zoom Pane"))).checked, false);
  await click("Zoom Pane");
  assert.deepEqual(await waitFor("one pane shown", async () => {
    const shown = await shownPanes();
    return shown.length === 1 ? shown : null;
  }), [1]);
  await openMenu("View");
  await click("Split");
  assert.equal((await waitFor("Zoom Pane in the Split submenu", () => item("Zoom Pane"))).checked, true, "Zoom Pane is ticked while zoomed");
  await closeMenus();
  // Focus Other Pane shows the other pane, still zoomed.
  await session.chord([Keys.CONTROL, Keys.F6]);
  await waitFor("the other pane shown alone", async () => (await shownPanes()).join() === "0");
  // The tab bar's button shows both.
  await session.click(await waitFor("the show-both button", () => session.find(".split-pane:not([hidden]) .tab-btn.zoom-on")));
  await waitFor("both panes shown", async () => (await shownPanes()).length === 2);
  assert.equal(await session.find(".tab-btn.zoom-on"), null);
  await session.chord([Keys.CONTROL, "\\"]);
  await waitFor("one pane again", async () => (await session.execute(() => document.querySelectorAll(".split-pane").length)) === 1);

  // Icons: the cards wrap into rows, and the arrow keys follow them.
  await openMenu("View");
  await click("Display Mode");
  await click("Icons");
  await waitFor("the Icons mode", () => session.execute(() => document.documentElement.getAttribute("data-display-mode") === "icons"));
  const grid = () => session.execute(() => {
    const cards = [...document.querySelectorAll(".pane .row")];
    const tops = cards.map(c => c.getBoundingClientRect().top);
    const focused = document.querySelector(".pane .row.focused");
    return {
      cols: tops.filter(t => Math.abs(t - tops[0]) < 1).length,
      count: cards.length,
      focused: focused?.querySelector(".name")?.textContent.trim() ?? null,
      box: focused ? (b => ({ left: Math.round(b.left), top: Math.round(b.top) }))(focused.getBoundingClientRect()) : null,
    };
  });
  await session.click(await waitFor("the first card", () => session.execute(n =>
    [...document.querySelectorAll(".pane .row")].find(r => r.querySelector(".name")?.textContent.trim() === n) ?? null, files[0])));
  const shape = await waitFor("the first card focused, in a grid of more than one row", async () => {
    const g = await grid();
    return g.focused === files[0] && g.cols > 1 && g.cols < g.count ? g : null;
  });
  const focusAfter = async (key, want) => {
    await session.chord([key]);
    return waitFor(`the focus on ${want}`, async () => {
      const g = await grid();
      return g.focused === want ? g : null;
    });
  };
  const second = await focusAfter(Keys.ARROW_RIGHT, files[1]);
  const below = await focusAfter(Keys.ARROW_DOWN, files[1 + shape.cols]);
  assert.equal(below.box.left, second.box.left, "Down stays in the column");
  assert.ok(below.box.top > second.box.top, "Down goes to the row below");
  await focusAfter(Keys.ARROW_UP, files[1]);
  await focusAfter(Keys.ARROW_LEFT, files[0]);
  await focusAfter(Keys.END, files.at(-1));
  await focusAfter(Keys.HOME, files[0]);
  await openMenu("View");
  await click("Display Mode");
  await click("Details (rows)");
  await waitFor("the Details mode", () => session.execute(() => document.documentElement.getAttribute("data-display-mode") === "details-rows"));

  // Terminal → Open in New Window: a second window on this folder, with
  // its terminal shown.
  await openMenu("Terminal");
  await click("Open in New Window");
  const other = await waitFor("a second window", async () => (await session.windowHandles()).find(h => h !== first), { timeoutMs: 30_000 });
  await session.switchToWindow(other);
  await waitFor("the second window's page to run scripts", () => session.execute(installErrorListeners), { timeoutMs: 30_000 });
  await waitFor("the folder listed, and the terminal shown", async () => {
    const listed = await names();
    return listed.includes(files[0]) && (await session.execute(() => !!document.querySelector(".term-drawer.open")));
  }, { timeoutMs: 45_000 });
  const seen = await session.execute(() => window.__e2e ?? null);
  assert.deepEqual(seen?.errors ?? [], [], "uncaught errors in the terminal's window");
  await session.execute(() => document.querySelector(".wc.close").click());
  await waitFor("one window again", async () => (await session.windowHandles()).length === 1, { timeoutMs: 30_000 });
  await session.switchToWindow(first);

  // F11: full screen, if there's a window manager to make it so.
  const shapeNow = () => session.execute(() => ({
    fullscreen: document.documentElement.getAttribute("data-fullscreen"),
    exit: !!document.querySelector(".titlebar .fs-exit"),
    w: window.innerWidth, h: window.innerHeight, sw: screen.width, sh: screen.height,
  }));
  const before = await shapeNow();
  assert.deepEqual([before.fullscreen, before.exit], ["off", false]);
  // The list has the focus, as a person's F11 would find it.
  await selectRow(files[0]);
  await session.chord([Keys.F11]);
  const canFullscreen = IS_WINDOWS || !!wm;
  if (canFullscreen) {
    // Full screen, and the title bar has a way out.
    const on = await waitFor("the window full screen", async () => {
      const s = await shapeNow();
      return s.fullscreen === "on" && s.exit ? s : null;
    }, { timeoutMs: 10_000 });
    assert.deepEqual([on.w, on.h], [on.sw, on.sh], "a full-screen window covers the screen");
    await openMenu("View");
    assert.equal((await waitFor("Full Screen in the View menu", () => item("Full Screen"))).checked, true, "Full Screen is ticked");
    await closeMenus();
    await session.click(await session.find(".titlebar .fs-exit"));
    const off = await waitFor("the window out of full screen", async () => {
      const s = await shapeNow();
      return s.fullscreen === "off" && !s.exit ? s : null;
    }, { timeoutMs: 10_000 });
    assert.deepEqual([off.w, off.h], [before.w, before.h], "the window is its earlier size again");
  } else {
    // The request goes to a window manager that isn't there. What the app
    // shows has to be the window's real state: not full screen. Its answer
    // comes back by the time a second command does.
    await session.execute(() => window.__TAURI_INTERNALS__.invoke("is_fullscreen"));
    const s = await shapeNow();
    assert.deepEqual([s.fullscreen, s.exit], ["off", false], "no window manager made it full screen, so the window doesn't say it is");
    notes.push("full screen not checked: no window manager on the display (E2E_WM=marco starts one)");
    // The app's own request is still remembered: take it back.
    await session.execute(() => window.__TAURI_INTERNALS__.invoke("set_fullscreen", { on: false }));
  }
});

// Flow 10 (Linux): an app glasshouse starts. A desktop entry with
// StartupNotify=true, set as the default for text files, records what it
// was started with. Opening a file with it gives it a startup ID that the
// app's GDK display made (X11 here; an activation token on Wayland), as
// both DESKTOP_STARTUP_ID and XDG_ACTIVATION_TOKEN, and starts it in the
// file's folder. Only a real display makes such an ID
// (src-tauri/src/child_env.rs, app_windows.rs).
test("an app it starts gets a startup ID", { timeout: 120_000, skip: IS_WINDOWS && "desktop entries are Linux's; Windows starts apps through the shell" }, async () => {
  const dir = join(scratch, "launch flow");
  mkdirSync(dir);
  writeFileSync(join(dir, "note.txt"), "note\n");
  const out = join(scratch, "launched.txt");
  const script = join(scratch, "record-launch.sh");
  writeFileSync(script, `#!/bin/sh\n{ pwd; printf '%s\\n' "$1"; env; } > '${out}.part' && mv '${out}.part' '${out}'\n`, { mode: 0o755 });
  const apps = join(appVars.XDG_DATA_HOME, "applications");
  mkdirSync(apps, { recursive: true });
  writeFileSync(join(apps, "glasshouse-e2e-record.desktop"),
    `[Desktop Entry]\nType=Application\nName=Record launch\nExec="${script}" %f\nMimeType=text/plain;\nStartupNotify=true\n`);
  writeFileSync(join(appVars.XDG_CONFIG_HOME, "mimeapps.list"), "[Default Applications]\ntext/plain=glasshouse-e2e-record.desktop\n");

  await session.chord([Keys.CONTROL, "l"]);
  const input = await waitFor("the Go to Path prompt", () => session.execute(() => {
    const message = [...document.querySelectorAll("div")].find(d => d.textContent === "path to navigate to:");
    return message?.parentElement?.querySelector("input") ?? null;
  }));
  await session.sendKeys(input, `${Keys.CONTROL}a${Keys.CONTROL}${dir}${Keys.ENTER}`);
  await selectRow("note.txt");
  await session.chord([Keys.ENTER]);

  const text = await waitFor("the app to start", () => (existsSync(out) ? readFileSync(out, "utf8") : null), { timeoutMs: 20_000 });
  const [cwd, arg, ...lines] = text.split("\n");
  const vars = Object.fromEntries(lines.filter(l => l.includes("=")).map(l => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
  assert.equal(arg, join(dir, "note.txt"));
  assert.equal(cwd, dir, "it starts in the file's folder");
  assert.ok(vars.DESKTOP_STARTUP_ID, `no startup ID: ${JSON.stringify(Object.keys(vars).sort())}`);
  assert.equal(vars.XDG_ACTIVATION_TOKEN, vars.DESKTOP_STARTUP_ID);
  assert.equal(vars.HOME, home);
  // A second launch gets an ID of its own.
  rmSync(out);
  await session.chord([Keys.ENTER]);
  const again = await waitFor("the app to start again", () => (existsSync(out) ? readFileSync(out, "utf8") : null), { timeoutMs: 20_000 });
  const id = again.split("\n").find(l => l.startsWith("DESKTOP_STARTUP_ID="))?.slice("DESKTOP_STARTUP_ID=".length);
  assert.ok(id && id !== vars.DESKTOP_STARTUP_ID, `the second ID: ${id}`);
});

// Flow 11. A zip opens as a read-only folder (archivePlace.ts,
// commands/archive_view.rs): Enter on it lists it, a folder in it opens, a
// file in it previews, a file copies out to the other pane, a command that
// would write there is refused with its reason, and Extract Here onto a
// taken name asks, as a copy does, and is undone whole.
test("a zip opened as a folder", { timeout: 180_000, skip: IS_WINDOWS && "the Windows leg runs the first flows only; W21 in docs/testing/windows.md is the hand check" }, async () => {
  const dir = join(scratch, "archive flow");
  const out = join(dir, "out");
  const zip = join(dir, "photos.zip");
  mkdirSync(out, { recursive: true });
  writeZip(zip, [
    ["2026/", ""],
    ["2026/alpha.txt", "alpha from the archive\n"],
    ["2026/beta.txt", "beta\n"],
    ["readme.txt", "the archive's readme\n"],
  ]);
  // A name the extraction will find taken.
  writeFileSync(join(dir, "readme.txt"), "the folder's own readme\n");

  const names = (pane = null) => session.execute(p => [...document.querySelectorAll(p === null ? ".pane .row .name" : `.split-pane[data-tab-pane="${p}"] .pane .row .name`)]
    .map(n => n.textContent.trim()), pane);
  const crumb = () => session.execute(() => document.querySelector(".breadcrumb .crumb.last")?.textContent ?? null);
  const goTo = async (path, want) => {
    await session.chord([Keys.CONTROL, "l"]);
    const input = await waitFor("the Go to Path prompt", () => session.execute(() => {
      const message = [...document.querySelectorAll("div")].find(d => d.textContent === "path to navigate to:");
      return message?.parentElement?.querySelector("input") ?? null;
    }));
    await session.sendKeys(input, `${Keys.CONTROL}a${Keys.CONTROL}${path}${Keys.ENTER}`);
    await waitFor(`a listing of ${path}`, async () => {
      const listed = await names();
      return (await crumb()) === basename(path) && want.every(w => listed.includes(w));
    }, { timeoutMs: 45_000 });
  };
  const select = (name, pane = null) => selectRow(name, pane);
  const toast = text => waitFor(`a toast saying "${text}"`, () => session.execute(want =>
    [...document.querySelectorAll(".toasts > div")].some(t => t.textContent.includes(want)), text));
  const dialog = () => session.execute(() => {
    const panel = document.querySelector('[role="alertdialog"]');
    const message = panel?.querySelector("#dialog-message")?.textContent ?? null;
    return message === null ? null : { title: panel.querySelector("span").textContent, message };
  });

  // Enter on the zip: its entries, the read-only line, and Up's way back.
  await goTo(dir, ["photos.zip", "out", "readme.txt"]);
  await select("photos.zip");
  await session.chord([Keys.ENTER]);
  await waitFor("the zip listed as a folder", async () =>
    (await crumb()) === "photos.zip" && JSON.stringify((await names()).sort()) === JSON.stringify(["2026", "readme.txt"]), { timeoutMs: 45_000 });
  const banner = await waitFor("the read-only line", () => session.execute(() => document.querySelector(".archive-banner")?.textContent ?? null));
  assert.match(banner, /^Read-only: inside “photos\.zip”\./);

  // A folder inside it, and a file's preview.
  await select("2026");
  await session.chord([Keys.ENTER]);
  await waitFor("the folder inside the zip", async () =>
    (await crumb()) === "2026" && (await names()).includes("alpha.txt"), { timeoutMs: 45_000 });
  await select("alpha.txt");
  await waitFor("the file's preview, read out of the zip", () => session.execute(() =>
    document.querySelector(".inspector .file-preview")?.textContent.includes("alpha from the archive") ?? false), { timeoutMs: 30_000 });

  // A command that would write there says why, and does nothing.
  await session.chord([Keys.F2]);
  await toast("“photos.zip” is an archive, which is read-only");
  assert.equal(await dialog(), null, "no rename prompt");

  // Copy to Other Pane: the other pane on the out folder.
  await session.chord([Keys.CONTROL, "\\"]);
  await waitFor("two panes", () => session.execute(() => document.querySelectorAll(".split-pane").length === 2));
  await session.chord([Keys.CONTROL, Keys.F6]);
  // Go to Path goes to the focused pane: the first, once it has the focus.
  await waitFor("the first pane focused", () => session.execute(() =>
    document.querySelector('.split-pane[data-tab-pane="0"]')?.classList.contains("focused") ?? false));
  await goTo(out, []);
  await session.chord([Keys.CONTROL, Keys.F6]);
  await waitFor("the zip's pane focused", async () => (await crumb()) === "2026");
  await select("alpha.txt", 1);
  await session.click(await session.execute(() => [...document.querySelectorAll(".menubar-item")].find(m => m.textContent.trim() === "Edit")));
  await session.click(await waitFor("Copy to Other Pane in the Edit menu", () => session.execute(() =>
    [...document.querySelectorAll(".mi")].find(m => m.textContent.includes("Copy to Other Pane")) ?? null)));
  await waitFor("alpha.txt copied out of the zip", () => existsSync(join(out, "alpha.txt")));
  assert.equal(readFileSync(join(out, "alpha.txt"), "utf8"), "alpha from the archive\n");
  await waitFor("the copy in the other pane", async () => (await names(0)).includes("alpha.txt"));
  await session.chord([Keys.CONTROL, "\\"]);
  await waitFor("one pane again", () => session.execute(() => document.querySelectorAll(".split-pane").length === 1));

  // Up from the zip's root shows its folder with the zip selected.
  await session.chord([Keys.BACKSPACE]);
  await waitFor("the zip's root", async () => (await crumb()) === "photos.zip");
  await select("readme.txt");
  // Extract Here, from the palette: into the folder holding the zip, where
  // the name is taken. The copy's question; keep both.
  await session.chord([Keys.CONTROL, "p"]);
  const pal = await waitFor("the palette", () => session.execute(() => document.querySelector(".palette input")));
  await session.sendKeys(pal, `Extract Here${Keys.ENTER}`);
  const asked = await waitFor("the already-exists question", dialog);
  assert.equal(asked.title, "already exists");
  assert.match(asked.message, /^"readme\.txt" already exists in archive flow\./);
  await waitFor("keep both pressed", async () => {
    const button = await session.execute(() => [...document.querySelectorAll('[role="alertdialog"] button')].find(b => b.textContent === "keep both") ?? null);
    if (button) await session.click(button);
    return (await dialog()) === null;
  });
  const copy = join(dir, "readme (copy).txt");
  await waitFor("the extracted copy beside the taken name", () => existsSync(copy));
  assert.equal(readFileSync(copy, "utf8"), "the archive's readme\n");
  assert.equal(readFileSync(join(dir, "readme.txt"), "utf8"), "the folder's own readme\n", "the taken name is untouched");
  await toast("extracted 1 item");
  // Undo takes the extracted file away again.
  await session.chord([Keys.CONTROL, "z"]);
  await waitFor("the extraction undone", () => !existsSync(copy));
  assert.ok(existsSync(zip) && existsSync(join(dir, "readme.txt")));

  // Up from the root: the folder, with the zip selected.
  await session.chord([Keys.BACKSPACE]);
  await waitFor("the zip's folder, with the zip selected", () => session.execute(() =>
    document.querySelector(".breadcrumb .crumb.last")?.textContent === "archive flow" &&
    [...document.querySelectorAll(".pane .row.selected .name, .pane .row[aria-selected=true] .name")].map(n => n.textContent.trim()).join() === "photos.zip"));
});

test("a folder's size", { timeout: 120_000 }, async () => {
  // 1000 + 2345 + 55 bytes in three files under two folders. On Linux also
  // a link to a big file (counted, not followed) and a second hard link to
  // a.bin (a file more, no bytes more).
  const dir = join(scratch, "size flow");
  const stuff = join(dir, "stuff");
  mkdirSync(join(stuff, "sub", "deeper"), { recursive: true });
  writeFileSync(join(stuff, "a.bin"), "a".repeat(1000));
  writeFileSync(join(stuff, "sub", "b.bin"), "b".repeat(2345));
  writeFileSync(join(stuff, "sub", "deeper", "c.txt"), "c".repeat(55));
  if (!IS_WINDOWS) {
    writeFileSync(join(dir, "big.bin"), "x".repeat(100_000));
    symlinkSync(join(dir, "big.bin"), join(stuff, "link-to-big"));
    linkSync(join(stuff, "a.bin"), join(stuff, "sub", "a-again.bin"));
  }
  const want = IS_WINDOWS ? /^3 files, 2 folders$/ : /^4 files, 2 folders, 1 link \(not followed\)$/;
  // "3,400 bytes" in whatever grouping the locale has.
  const total = /\(3\D?400 bytes\)$/;

  const crumb = () => session.execute(() => document.querySelector(".breadcrumb .crumb.last")?.textContent ?? null);
  await session.chord([Keys.CONTROL, "l"]);
  const input = await waitFor("the Go to Path prompt", () => session.execute(() => {
    const message = [...document.querySelectorAll("div")].find(d => d.textContent === "path to navigate to:");
    return message?.parentElement?.querySelector("input") ?? null;
  }));
  await session.sendKeys(input, `${Keys.CONTROL}a${Keys.CONTROL}${dir}${Keys.ENTER}`);
  await waitFor("the size flow's folder", async () => (await crumb()) === "size flow", { timeoutMs: 45_000 });
  // Properties (Alt+Enter, in the file list) adds it up as it opens. The
  // list used to take Alt+Enter as Enter and open the folder.
  await selectRow("stuff");
  await session.chord([Keys.ALT, Keys.ENTER]);
  const shown = await waitFor("the folder's size in Properties", () => session.execute(() => {
    const cell = document.querySelector('[role="dialog"][aria-label="Properties"] .folder-size');
    if (cell?.getAttribute("data-state") !== "done") return null;
    return {
      total: cell.querySelector(".folder-size-total")?.textContent ?? "",
      lines: [...cell.querySelectorAll(".folder-size-line")].map(l => l.textContent),
      left: cell.querySelector(".folder-size-left")?.textContent ?? null,
    };
  }), { timeoutMs: 30_000 });
  assert.match(shown.total, total);
  assert.match(shown.lines[0], want);
  if (!IS_WINDOWS) assert.match(shown.lines[1] ?? "", / on disk$/);
  assert.equal(shown.left, null, "nothing left out");
  await session.chord([Keys.ESCAPE]);
  await waitFor("Properties closed", () => session.execute(() => !document.querySelector('[role="dialog"][aria-label="Properties"]')));

  // The Inspector counts it on a click only.
  const inspector = () => session.execute(() => {
    const cell = document.querySelector(".inspector .folder-size");
    return cell ? { state: cell.getAttribute("data-state"), total: cell.querySelector(".folder-size-total")?.textContent ?? null } : null;
  });
  const before = await waitFor("the Inspector's size row", inspector);
  if (before.state === "idle") {
    await session.click(await session.execute(() => document.querySelector(".inspector .folder-size button")));
  }
  const after = await waitFor("the Inspector's count", async () => {
    const now = await inspector();
    return now?.state === "done" ? now : null;
  }, { timeoutMs: 30_000 });
  assert.match(after.total, total);
});

/** A PNG of `w` x `h` pixels in one color, written by hand (zlib only). */
function writePng(path, w, h, [r, g, b]) {
  const row = Buffer.alloc(1 + w * 3);
  for (let x = 0; x < w; x++) row.set([r, g, b], 1 + x * 3);
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  const chunk = (kind, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(kind, "latin1"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(body));
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  writeFileSync(path, Buffer.concat([
    Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0)),
  ]));
}

// Flow 13. Thumbnails in the card modes (Thumb.tsx, commands/thumbnail.rs):
// Grid shows a picture for each image card near the screen and none far
// from it, a broken picture, a text file and (Linux) a link out of the
// folder keep their icons, scrolling to the end loads the last cards and
// drops the first ones' pictures, the cache is written (private, on Linux),
// and the setting turned off takes every picture away. With
// E2E_THUMB_BENCH_DIR set to a folder of pictures, it also measures
// scrolling there and writes e2e/artifacts/thumbs-bench.json.
test("thumbnails in the card modes", { timeout: 300_000 }, async () => {
  const dir = join(scratch, "thumbs flow");
  const outside = join(scratch, "thumbs outside");
  mkdirSync(dir, { recursive: true });
  mkdirSync(outside, { recursive: true });
  const pics = Array.from({ length: 300 }, (_, i) => `pic-${String(i).padStart(3, "0")}.png`);
  pics.forEach((name, i) => writePng(join(dir, name), 64 + (i % 5) * 40, 48 + (i % 3) * 30, [(i * 37) % 256, (i * 91) % 256, 160]));
  writeFileSync(join(dir, "aaa-broken.png"), "this is not a picture");
  writeFileSync(join(dir, "aaa-notes.txt"), "text\n");
  if (!IS_WINDOWS) {
    writePng(join(outside, "secret.png"), 40, 40, [255, 0, 0]);
    symlinkSync(join(outside, "secret.png"), join(dir, "aaa-link-out.png"));
  }

  const crumb = () => session.execute(() => document.querySelector(".breadcrumb .crumb.last")?.textContent ?? null);
  const goTo = async (path, want) => {
    await session.chord([Keys.CONTROL, "l"]);
    const input = await waitFor("the Go to Path prompt", () => session.execute(() => {
      const message = [...document.querySelectorAll("div")].find(d => d.textContent === "path to navigate to:");
      return message?.parentElement?.querySelector("input") ?? null;
    }));
    await session.sendKeys(input, `${Keys.CONTROL}a${Keys.CONTROL}${path}${Keys.ENTER}`);
    await waitFor(`a listing of ${path}`, async () => (await crumb()) === basename(path) &&
      (await session.execute(w => [...document.querySelectorAll(".pane .row .name")].some(n => n.textContent.trim() === w), want)), { timeoutMs: 45_000 });
  };
  // Each card's name (without a link's ↪ mark) and whether its icon holds a picture.
  const cards = () => session.execute(() => [...document.querySelectorAll(".split-pane:not([hidden]) .pane .row")].map(r => ({
    name: r.querySelector(".name").textContent.trim().replace(/\s*↪$/, ""),
    pic: r.querySelector(".ic img.thumb")?.getAttribute("src")?.slice(0, 22) ?? null,
  })));
  const pictured = async () => (await cards()).filter(c => c.pic).map(c => c.name);

  await goTo(dir, "pic-000.png");
  // Grid (Ctrl+5).
  await session.chord([Keys.CONTROL, "5"]);
  await waitFor("the Grid mode", () => session.execute(() => document.documentElement.getAttribute("data-display-mode") === "grid"));
  const first = await waitFor("pictures in the first cards", async () => {
    const shown = await pictured();
    return shown.includes("pic-000.png") && shown.includes("pic-005.png") ? shown : null;
  }, { timeoutMs: 60_000 });
  const all = await cards();
  assert.equal(all.length, 300 + 2 + (IS_WINDOWS ? 0 : 1));
  assert.match(all.find(c => c.name === "pic-000.png").pic, /^data:image\/(jpeg|png);/);
  for (const name of ["aaa-broken.png", "aaa-notes.txt", ...(IS_WINDOWS ? [] : ["aaa-link-out.png"])]) {
    const card = all.find(c => c.name === name);
    assert.ok(card, `${name} is listed (first cards: ${all.slice(0, 5).map(c => c.name).join(", ")})`);
    assert.equal(card.pic, null, `${name} keeps its icon`);
  }
  assert.ok(first.length < 300, `only the cards near the screen have pictures, not all 300 (${first.length})`);
  assert.equal(all.find(c => c.name === "pic-299.png").pic, null, "the last card, far below, has none yet");

  // To the end: the last cards get theirs, the first ones' go.
  await session.execute(() => { const r = document.querySelector(".split-pane:not([hidden]) .pane .rows"); r.scrollTop = r.scrollHeight; });
  await waitFor("pictures in the last cards, none in the first", async () => {
    const shown = await pictured();
    return shown.includes("pic-299.png") && !shown.includes("pic-000.png");
  }, { timeoutMs: 60_000 });

  if (!IS_WINDOWS) {
    const cache = join(appVars.XDG_CACHE_HOME, "io.github.johnson-anthony.glasshouse", "thumbnails");
    assert.ok(existsSync(cache), "the thumbnail cache is in the app's cache folder");
    assert.equal(lstatSync(cache).mode & 0o777, 0o700, "and only its user can read it");
    assert.ok(readdirSync(cache).length > 0);
  }

  // Preferences → files → thumbnails: off takes every picture away.
  const setThumbs = v => session.execute(value => {
    const raw = localStorage.getItem("glasshouse.tweaks");
    const t = raw ? JSON.parse(raw) : {};
    localStorage.setItem("glasshouse.tweaks", JSON.stringify({ ...t, thumbnails: value }));
    window.dispatchEvent(new StorageEvent("storage", { key: "glasshouse.tweaks", newValue: localStorage.getItem("glasshouse.tweaks") }));
  }, v);
  await setThumbs("off");
  await waitFor("no pictures with thumbnails off", async () => (await pictured()).length === 0);
  await setThumbs("local");
  await waitFor("pictures again", async () => (await pictured()).includes("pic-299.png"), { timeoutMs: 30_000 });

  const bench = process.env.E2E_THUMB_BENCH_DIR;
  if (bench) await benchThumbs(bench, goTo, pictured);

  // Back to Details for whatever runs next.
  await session.chord([Keys.CONTROL, "1"]);
  await waitFor("the Details mode, with no pictures", async () =>
    (await session.execute(() => document.documentElement.getAttribute("data-display-mode"))) === "details-rows" && (await pictured()).length === 0);
});

/** Resident memory of the app's processes, in MB: the app itself and its
 *  web view processes (Linux only). */
function appMemory() {
  if (IS_WINDOWS) return null;
  const app = basename(appPath());
  const rss = pid => Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${pid}/status`, "utf8"))?.[1] ?? 0) / 1024;
  const out = { app: 0, web: 0 };
  for (const pid of readdirSync("/proc").filter(p => /^\d+$/.test(p))) {
    try {
      const cmd = readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0")[0];
      const env = readFileSync(`/proc/${pid}/environ`, "utf8");
      if (!env.includes(`HOME=${home}\0`)) continue;
      if (basename(cmd) === app) out.app += rss(pid);
      else if (/WebKitWebProcess/.test(cmd)) out.web += rss(pid);
    } catch { /* gone, or not ours */ }
  }
  return { app: Math.round(out.app), web: Math.round(out.web) };
}

/** The scrolling benchmark: a cold folder of pictures in Grid. */
async function benchThumbs(dir, goTo, pictured) {
  const names = readdirSync(dir).filter(n => /\.(jpe?g|png)$/i.test(n)).sort();
  const result = { folder: dir, pictures: names.length, memoryBefore: appMemory() };
  await session.cmd("POST", "/timeouts", { script: 120_000 });
  const started = Date.now();
  await goTo(dir, names[0]);
  result.listedMs = Date.now() - started;
  await waitFor("the first screen of pictures", async () => (await pictured()).length >= 24, { timeoutMs: 120_000 });
  result.firstScreenMs = Date.now() - started;
  // Scroll through at a steady pace, one step a frame, and time the frames.
  result.scroll = await session.executeAsync(done => {
    const rows = document.querySelector(".split-pane:not([hidden]) .pane .rows");
    const frames = [];
    let last = performance.now();
    const step = 60;
    const tick = now => {
      frames.push(now - last);
      last = now;
      rows.scrollTop += step;
      if (rows.scrollTop + rows.clientHeight < rows.scrollHeight - 1 && frames.length < 3000) requestAnimationFrame(tick);
      else {
        const sorted = frames.slice(1).sort((a, b) => a - b);
        const at = q => Math.round(sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] * 10) / 10;
        done({ frames: sorted.length, p50: at(0.5), p95: at(0.95), p99: at(0.99), max: at(1), over50ms: sorted.filter(f => f > 50).length, pictures: rows.querySelectorAll("img.thumb").length });
      }
    };
    requestAnimationFrame(tick);
  });
  result.memoryAfterScroll = appMemory();
  // Let the last screen fill, then the memory again.
  await waitFor("the last screen of pictures", async () => (await pictured()).includes(names.at(-1)), { timeoutMs: 120_000 });
  result.lastScreenMs = Date.now() - started;
  result.memoryFilled = appMemory();
  writeFileSync(join(ARTIFACTS, "thumbs-bench.json"), JSON.stringify(result, null, 2) + "\n");
  notes.push(`thumbnail bench: ${JSON.stringify(result)}`);
}

// Flow 14 (Linux): dates follow LC_TIME, the regional format, not the UI's
// language (docs/decisions/2026-11-23-locale-and-names-formats.md). The
// harness starts the app with LC_TIME=de_DE.UTF-8 where that locale is
// installed (timeLocale); without it every date is ISO, and the flow is
// skipped, except on CI, which installs it. Windows reads the profile's
// regional format: a hand check there.
test("dates in the system's regional format", { timeout: 60_000, skip: IS_WINDOWS && "the regional format comes from the runner's profile: a hand check (docs/testing/windows.md)" }, async t => {
  const lcTime = appVars.LC_TIME ?? null;
  if (lcTime === null) {
    assert.ok(!process.env.E2E_NEED_LOCALE, "E2E_NEED_LOCALE is set, and de_DE.UTF-8 isn't installed (locale -a)");
    notes.push("no de_DE.UTF-8 locale here (locale -a): the dates flow didn't run; E2E_LC_TIME=de_DE.UTF-8 forces it");
    t.skip("no de_DE.UTF-8 locale installed");
    return;
  }
  assert.match(lcTime, /^de_DE\b/, "the flow expects German dates");
  const dir = join(scratch, "dates flow");
  mkdirSync(dir);
  const file = join(dir, "dated.txt");
  writeFileSync(file, "dated\n");
  // 4 March 2026, 15:06 local time: the day before the month, both with
  // two digits, a 24-hour clock.
  const when = new Date(2026, 2, 4, 15, 6, 30);
  utimesSync(file, when, when);

  await session.chord([Keys.CONTROL, "l"]);
  const input = await waitFor("the Go to Path prompt", () => session.execute(() => {
    const message = [...document.querySelectorAll("div")].find(d => d.textContent === "path to navigate to:");
    return message?.parentElement?.querySelector("input") ?? null;
  }));
  await session.sendKeys(input, `${Keys.CONTROL}a${Keys.CONTROL}${dir}${Keys.ENTER}`);
  const shown = await waitFor("the file's date in the list", () => session.execute(() => {
    const row = [...document.querySelectorAll(".pane .row")].find(r => r.querySelector(".name")?.textContent.trim() === "dated.txt");
    return row?.querySelector(".c-date")?.textContent.trim() || null;
  }), { timeoutMs: 45_000 });
  assert.match(shown, /^04\.03\.2026,? 15:06$/, `the list's date under LC_TIME=${lcTime}`);
});

// ===== Flows 15 to 23 (survey-3 task 44): what a release must not break,
// above all where files can be lost. Each works in a folder of its own and
// checks the disk, not only the window. They keep to the app's own
// clipboard (no osClipboard), so they run on the nightly Wayland legs too.

const BIN = IS_WINDOWS ? "Recycle Bin" : "Trash";

const crumbNow = () => session.execute(() => document.querySelector(".breadcrumb .crumb.last")?.textContent ?? null);

/** The names the list shows, in split pane `pane` or in every pane. The
 *  list draws only the rows near the screen, so these flows keep their
 *  folders small. */
const rowNames = (pane = null) => session.execute(p => [...document.querySelectorAll(p === null ? ".pane .row .name" : `.split-pane[data-tab-pane="${p}"] .pane .row .name`)]
  .map(n => n.textContent.trim()), pane);

/** The input of the open prompt that asks `message`. */
const promptFor = message => waitFor(`the prompt "${message}"`, () => session.execute(want => {
  const div = [...document.querySelectorAll("div")].find(d => d.textContent === want);
  return div?.parentElement?.querySelector("input") ?? null;
}, message));

/** Types `text` over what the prompt `message` holds, and presses Enter. */
async function answerPrompt(message, text) {
  await session.sendKeys(await promptFor(message), `${Keys.CONTROL}a${Keys.CONTROL}${text}${Keys.ENTER}`);
}

/** Go to Path in the focused pane, until it lists `path` with `want` in it. */
async function goToPath(path, want = []) {
  await session.chord([Keys.CONTROL, "l"]);
  await answerPrompt("path to navigate to:", path);
  await waitFor(`a listing of ${path}`, async () => {
    const listed = await rowNames();
    return (await crumbNow()) === basename(path) && want.every(w => listed.includes(w));
  }, { timeoutMs: 45_000 });
}

/** The question that's open: its title, text and buttons; or null. */
const questionNow = () => session.execute(() => {
  const panel = document.querySelector('[role="alertdialog"]');
  const message = panel?.querySelector("#dialog-message")?.textContent ?? null;
  return message === null ? null : {
    title: panel.querySelector("span").textContent,
    message,
    buttons: [...panel.querySelectorAll("button")].map(b => b.textContent),
  };
});

/** Waits for a question and answers it with `label`, pressed until the
 *  question goes: one that arrives unasked takes no answer in its first
 *  half second (flow 8). Returns the question. */
async function answerQuestion(label) {
  const q = await waitFor("a question", questionNow);
  await waitFor(`"${label}" to answer "${q.title}"`, async () => {
    const button = await session.execute(want =>
      [...document.querySelectorAll('[role="alertdialog"] button')].find(b => b.textContent === want) ?? null, label);
    if (button) await session.click(button);
    return (await questionNow())?.message !== q.message;
  });
  return q;
}

const toastSays = text => waitFor(`a toast saying "${text}"`, () => session.execute(want =>
  [...document.querySelectorAll(".toasts > div")].some(t => t.textContent.includes(want)), text));

/** Opens the menu bar's `menu` and clicks through `path` (a submenu opens
 *  on its item's click). Only for items that keep their place: a menu with
 *  a list it loads as it opens (Go's SSH hosts, Bookmarks, Terminal's
 *  profiles) draws its fixed items first, and React gives their nodes to
 *  other items once the list is in, so a node found at once can be another
 *  item by the time it's clicked (Go → Trash clicked Previous Location).
 *  Those go through the palette (paletteRun). */
async function menuRun(menu, ...path) {
  await session.click(await waitFor(`the ${menu} menu`, () => session.execute(n =>
    [...document.querySelectorAll(".menubar-item")].find(m => m.textContent.trim() === n) ?? null, menu)));
  for (const label of path) {
    await session.click(await waitFor(`${label} in the ${menu} menu`, () => session.execute(l =>
      [...document.querySelectorAll(".dropdown .mi")].find(e => e.querySelector(":scope > span:nth-child(2)")?.textContent === l) ?? null, label)));
  }
}

/** Runs `label` (from the menu `where`, as the palette names it: "Go",
 *  "View › Display Mode") through the palette. Enter goes only once that
 *  entry is the highlighted one, so a near match never runs instead. */
async function paletteRun(label, where) {
  await session.chord([Keys.CONTROL, "p"]);
  const input = await waitFor("the palette", () => session.execute(() => document.querySelector(".palette input")));
  await session.sendKeys(input, label);
  await waitFor(`${where} › ${label} highlighted in the palette`, () => session.execute((l, w) => {
    const row = document.querySelector('.palette [role="option"][aria-selected="true"]');
    return row?.querySelector(".name > span:first-child")?.textContent === l && row.querySelector(".where")?.textContent === w;
  }, label, where));
  await session.sendKeys(input, Keys.ENTER);
  await waitFor("the palette closed", () => session.execute(() => !document.querySelector(".palette")));
}

/** Clicks the button with the text `text` among `selector`'s, scrolled into
 *  view first: the driver doesn't scroll a dialog's own scroll box. */
async function clickButton(selector, text) {
  const button = await waitFor(`the button "${text}"`, () => session.execute((sel, t) => {
    const b = [...document.querySelectorAll(sel)].find(x => x.textContent.trim() === t);
    b?.scrollIntoView({ block: "center" });
    return b ?? null;
  }, selector, text));
  await session.click(button);
}

/** A text file's contents, as UTF-8 or (with its mark) UTF-16, which
 *  Windows PowerShell 5 writes. */
function readText(path) {
  const buf = readFileSync(path);
  if (buf[0] === 0xff && buf[1] === 0xfe) return buf.subarray(2).toString("utf16le");
  return buf.toString("utf8").replace(/^\uFEFF/, "");
}

/** Whether `path` is a file holding `text`. A restore from the trash
 *  first makes an empty file at the original path, to claim the name, then
 *  renames the trashed file over it (the trash crate's restore_all), so a
 *  file that exists may still be empty for a moment. */
function holds(path, text) {
  try {
    return readFileSync(path, "utf8") === text;
  } catch {
    return false;
  }
}

/** Linux: whether the scratch XDG_DATA_HOME's trash holds an item that
 *  came from `original` (its .trashinfo's Path). */
function trashedFrom(original) {
  const info = join(appVars.XDG_DATA_HOME, "Trash", "info");
  if (!existsSync(info)) return false;
  return readdirSync(info).some(name => {
    const path = /^Path=(.*)$/m.exec(readFileSync(join(info, name), "utf8"))?.[1];
    return path !== undefined && decodeURIComponent(path) === original;
  });
}

/** Go → Trash (Recycle Bin on Windows): the item that came from
 *  `original` is listed there with its folder, and Restore puts it back,
 *  holding `text`. */
async function restoreFromTrash(original, text) {
  await paletteRun(BIN, "Go");
  const row = await waitFor(`${basename(original)} in the ${BIN} dialog`, () => session.execute((o, win) =>
    [...document.querySelectorAll('[role="dialog"] [data-trash-row]')].find(r => (win ? r.title.toLowerCase() === o.toLowerCase() : r.title === o)) ?? null,
  original, IS_WINDOWS), { timeoutMs: 30_000 });
  const shown = await session.execute(r => r.innerText, row);
  assert.ok(shown.includes(basename(original)) && shown.includes(dirname(original)), `the row names the item and its folder: ${shown}`);
  await session.click(row);
  await clickButton('[role="dialog"] button:not([disabled])', "restore");
  await waitFor(`${original} restored`, () => holds(original, text));
  await toastSays("restored 1 item");
  await clickButton('[role="dialog"] button', "×");
  await waitFor(`the ${BIN} dialog closed`, () => session.execute(b => !document.querySelector(`[role="dialog"][aria-label="${b}"]`), BIN));
}

/** A folder on another drive than the scratch folder, for a move that has
 *  to copy and delete: on Linux in /dev/shm when that's another device, on
 *  Windows on D: (GitHub's runners have one). Null when there's none. */
function otherDriveFolder() {
  try {
    const path = IS_WINDOWS
      ? (existsSync("D:\\") && !/^D:/i.test(scratch) ? mkdtempSync("D:\\glasshouse-e2e-") : null)
      : realpathSync.native(mkdtempSync("/dev/shm/glasshouse-e2e-move-"));
    if (path && statSync(path).dev === statSync(scratch).dev) {
      rmSync(path, { recursive: true, force: true });
      return null;
    }
    return path;
  } catch {
    return null;
  }
}

// Flow 15. New Folder and New Text File by their prompts, which refuse a
// taken name, then Rename, each with Undo and Redo, checked on disk.
test("new folder, new file and rename, with undo", { timeout: 90_000 }, async () => {
  const dir = join(scratch, "new items flow");
  mkdirSync(dir);
  writeFileSync(join(dir, "taken.txt"), "taken\n");
  const folder = join(dir, "made folder");
  const made = join(dir, "made note.txt");
  const renamed = join(dir, "renamed note.txt");
  await goToPath(dir, ["taken.txt"]);

  // New Folder (Ctrl+Shift+D). A name that's taken is refused in the
  // prompt, and the file with it is left alone.
  await session.chord([Keys.CONTROL, Keys.SHIFT, "d"]);
  await answerPrompt("folder name:", "taken.txt");
  await waitFor("the prompt to refuse the taken name", () => session.execute(() =>
    document.querySelector('[role="dialog"]')?.innerText.includes('"taken.txt" already exists here') ?? false));
  assert.equal(readFileSync(join(dir, "taken.txt"), "utf8"), "taken\n");
  await answerPrompt("folder name:", "made folder");
  await waitFor("the new folder on disk", () => existsSync(folder) && statSync(folder).isDirectory());
  await waitFor("the new folder listed", async () => (await rowNames()).includes("made folder"));

  // File → New → Text File: an empty file.
  await menuRun("File", "New", "Text File");
  await answerPrompt("file name:", "made note.txt");
  await waitFor("the new file on disk", () => existsSync(made));
  assert.equal(statSync(made).size, 0);
  await waitFor("the new file listed", async () => (await rowNames()).includes("made note.txt"));

  // Rename (F2), Undo, Redo.
  await selectRow("made note.txt");
  await session.chord([Keys.F2]);
  await answerPrompt('rename "made note.txt" to:', "renamed note.txt");
  await waitFor("the rename on disk", () => existsSync(renamed) && !existsSync(made));
  await waitFor("the renamed row", async () => (await rowNames()).includes("renamed note.txt"));
  await session.chord([Keys.CONTROL, "z"]);
  await waitFor("the rename undone", () => existsSync(made) && !existsSync(renamed));
  await session.chord([Keys.CONTROL, "y"]);
  await waitFor("the rename redone", () => existsSync(renamed) && !existsSync(made));

  // Undo, in turn: the rename, the new file, the new folder.
  await session.chord([Keys.CONTROL, "z"]);
  await waitFor("the rename undone again", () => existsSync(made) && !existsSync(renamed));
  await session.chord([Keys.CONTROL, "z"]);
  await waitFor("the new file undone", () => !existsSync(made));
  await session.chord([Keys.CONTROL, "z"]);
  await waitFor("the new folder undone", () => !existsSync(folder));
  assert.deepEqual(readdirSync(dir), ["taken.txt"]);
  await waitFor("the list as it began", async () => (await rowNames()).join() === "taken.txt");
});

// Flow 16. A paste onto a taken name asks (transfer.ts,
// docs/decisions/2026-11-08-paste-conflicts-policy.md): "keep both" makes a
// "(copy)"; "replace" puts the old file in the trash first, never
// overwriting it, and Undo of that paste takes the new one away and leaves
// the old one in the trash, from which it's restored. A cut pasted on
// another drive moves (a copy and a delete), and Undo moves it back.
test("copy and move onto taken names, and to another drive", { timeout: 120_000 }, async t => {
  const dir = join(scratch, "conflicts flow");
  const into = join(dir, "into");
  mkdirSync(into, { recursive: true });
  writeFileSync(join(dir, "report.txt"), "the new report\n");
  writeFileSync(join(dir, "moving.txt"), "moving\n");
  const old = join(into, "report.txt");
  writeFileSync(old, "the old report\n");
  const copy = join(into, "report (copy).txt");

  await goToPath(dir, ["into", "report.txt", "moving.txt"]);
  await selectRow("report.txt");
  await session.chord([Keys.CONTROL, "c"]);
  await selectRow("into");
  await session.chord([Keys.ENTER]);
  await waitFor("into opened", async () => (await crumbNow()) === "into" && (await rowNames()).includes("report.txt"));

  // Keep both.
  await session.chord([Keys.CONTROL, "v"]);
  const asked = await answerQuestion("keep both");
  assert.equal(asked.title, "already exists");
  assert.match(asked.message, /^"report\.txt" already exists in into\./);
  assert.deepEqual(asked.buttons, ["×", "cancel", "skip", "replace", "keep both"]);
  await waitFor("the copy beside the taken name", () => holds(copy, "the new report\n"));
  assert.equal(readFileSync(old, "utf8"), "the old report\n", "keep both leaves the old file as it was");
  await session.chord([Keys.CONTROL, "z"]);
  await waitFor("the copy undone", () => !existsSync(copy));
  assert.equal(readFileSync(old, "utf8"), "the old report\n");

  // Replace: the old file to the trash, then the copy in its place.
  await session.chord([Keys.CONTROL, "v"]);
  await answerQuestion("replace");
  await waitFor("the new contents under the old name", () => existsSync(old) && readFileSync(old, "utf8") === "the new report\n");
  await toastSays(`replaced 1 (old in the ${BIN})`);
  if (!IS_WINDOWS) assert.ok(trashedFrom(old), "the replaced file is in the scratch trash");
  assert.ok(!existsSync(copy), "replace makes no (copy)");
  // Undo takes the copy away. The old file stays in the trash, by the
  // decision above, and comes back from there whole.
  await session.chord([Keys.CONTROL, "z"]);
  await waitFor("the replacing copy undone", () => !existsSync(old));
  await restoreFromTrash(old, "the old report\n");
  assert.equal(readFileSync(join(dir, "report.txt"), "utf8"), "the new report\n", "a copy leaves its source");
  await waitFor("the restored file listed", async () => (await rowNames()).includes("report.txt"));

  // A cut pasted on another drive.
  const other = otherDriveFolder();
  if (!other) {
    assert.ok(!process.env.CI, "CI has another drive (/dev/shm on Linux, D: on Windows)");
    notes.push("no other drive here: the move across drives went unchecked");
    return;
  }
  t.after(() => rmSync(other, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  await goToPath(dir, ["moving.txt"]);
  await selectRow("moving.txt");
  await session.chord([Keys.CONTROL, "x"]);
  await goToPath(other);
  await session.chord([Keys.CONTROL, "v"]);
  await waitFor("the file moved to the other drive", () => holds(join(other, "moving.txt"), "moving\n") && !existsSync(join(dir, "moving.txt")), { timeoutMs: 30_000 });
  await waitFor("the moved file listed", async () => (await rowNames()).includes("moving.txt"));
  await session.chord([Keys.CONTROL, "z"]);
  await waitFor("the move undone", () => holds(join(dir, "moving.txt"), "moving\n") && !existsSync(join(other, "moving.txt")), { timeoutMs: 30_000 });
});

// Flow 17. Move to Trash (Delete) puts the file in the trash: the scratch
// XDG_DATA_HOME's on Linux, the Recycle Bin on Windows. Undo brings it
// back; Go → Trash lists it with its folder, and Restore brings it back
// too; Undo and Redo of that Restore trash it and restore it again.
test("the trash, and Restore", { timeout: 90_000 }, async () => {
  const dir = join(scratch, "trash flow");
  mkdirSync(dir);
  const file = join(dir, "precious.txt");
  writeFileSync(file, "precious\n");
  writeFileSync(join(dir, "neighbour.txt"), "neighbour\n");
  await goToPath(dir, ["precious.txt", "neighbour.txt"]);

  await selectRow("precious.txt");
  await session.chord([Keys.DELETE]);
  await waitFor("the file gone to the trash", () => !existsSync(file));
  await waitFor("its row gone", async () => !(await rowNames()).includes("precious.txt"));
  if (!IS_WINDOWS) assert.ok(trashedFrom(file), "it's in the scratch trash");
  assert.ok(existsSync(join(dir, "neighbour.txt")), "only the selected file went");
  await session.chord([Keys.CONTROL, "z"]);
  await waitFor("the trashing undone, the file whole", () => holds(file, "precious\n"));
  if (!IS_WINDOWS) assert.ok(!trashedFrom(file), "the trash no longer holds it");

  await selectRow("precious.txt");
  await session.chord([Keys.DELETE]);
  await waitFor("the file in the trash again", () => !existsSync(file));
  await restoreFromTrash(file, "precious\n");
  await waitFor("its row back", async () => (await rowNames()).includes("precious.txt"));
  await session.chord([Keys.CONTROL, "z"]);
  await waitFor("the restore undone", () => !existsSync(file));
  await session.chord([Keys.CONTROL, "y"]);
  await waitFor("the restore redone, the file whole", () => holds(file, "precious\n"));
  if (!IS_WINDOWS) assert.ok(!trashedFrom(file));
});

// Flow 18. The terminal drawer (Ctrl+`) runs the platform's shell (bash on
// Linux here, PowerShell through ConPTY on Windows) in the pane's folder: a
// typed command writes a file there. With Follow Folder (on by default) the
// shell goes where the pane goes.
test("the terminal runs commands in the pane's folder", { timeout: 90_000 }, async () => {
  const dir = join(scratch, "terminal flow");
  const sub = join(dir, "sub folder");
  mkdirSync(sub, { recursive: true });
  writeFileSync(join(dir, "here.txt"), "here\n");
  await goToPath(dir, ["here.txt", "sub folder"]);

  await session.chord([Keys.CONTROL, "`"]);
  const shellText = () => session.execute(() => document.querySelector(".term-drawer.open .xterm-rows")?.textContent ?? "");
  // Typed once the shell has drawn something (its prompt).
  const typing = await waitFor("the shell in the drawer", async () => ((await shellText()).trim()
    ? session.execute(() => document.querySelector(".term-drawer.open textarea")) : null), { timeoutMs: 30_000 });
  // One word: PowerShell's echo puts each argument on a line of its own.
  await session.sendKeys(typing, `echo terminal-was-here > from-terminal.txt${Keys.ENTER}`);
  const made = join(dir, "from-terminal.txt");
  await waitFor("the command's file in the pane's folder", () => existsSync(made) && readText(made).trim() === "terminal-was-here", { timeoutMs: 30_000 });
  await waitFor("the file listed", async () => (await rowNames()).includes("from-terminal.txt"));

  // The pane opens a folder; the shell follows (its cd shows in the
  // drawer), and the next command runs there.
  await selectRow("sub folder");
  await session.chord([Keys.ENTER]);
  await waitFor("the pane in the sub folder", async () => (await crumbNow()) === "sub folder");
  await waitFor("the shell to follow", async () => (await shellText()).includes("sub folder"), { timeoutMs: 30_000 });
  await session.sendKeys(typing, `echo followed > followed.txt${Keys.ENTER}`);
  await waitFor("the next command's file in the sub folder", () => existsSync(join(sub, "followed.txt")), { timeoutMs: 30_000 });
  assert.ok(!existsSync(join(dir, "followed.txt")));

  await session.execute(() => document.querySelector(".pane")?.focus());
  await session.chord([Keys.CONTROL, "`"]);
  await waitFor("the drawer closed", () => session.execute(() => !document.querySelector(".term-drawer.open")));
});

// Flow 19. Git on a repository the test makes: the branch in the
// breadcrumb, the status column, Git → Stage Selected and Unstage
// Selected, and Git → Commit…, which commits only what's staged; each
// checked with git itself.
test("git on a fixture repository", { timeout: 90_000 }, async t => {
  const dir = join(scratch, "git flow");
  mkdirSync(dir);
  // The test's own git reads no user config; the app's reads the repo's.
  const emptyConfig = join(scratch, "empty.gitconfig");
  writeFileSync(emptyConfig, "");
  const git = (...args) => {
    const r = spawnSync("git", ["-c", "init.defaultBranch=main", ...args], {
      cwd: dir, encoding: "utf8", env: { ...process.env, GIT_CONFIG_GLOBAL: emptyConfig, GIT_CONFIG_NOSYSTEM: "1" },
    });
    if (r.error) return null;
    assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
    return r.stdout;
  };
  if (git("--version") === null) {
    assert.ok(!process.env.CI, "git isn't installed, and CI has it");
    notes.push("no git here: the git flow didn't run");
    t.skip("no git");
    return;
  }
  git("init", "-q");
  git("config", "user.name", "glasshouse e2e");
  git("config", "user.email", "e2e@example.invalid");
  writeFileSync(join(dir, "tracked.txt"), "one\n");
  git("add", "tracked.txt");
  git("commit", "-q", "-m", "first");
  // A change of size: an edit of the same size in the commit's second can
  // look unchanged to git.
  writeFileSync(join(dir, "tracked.txt"), "one\ntwo\n");
  writeFileSync(join(dir, "new.txt"), "new\n");
  const status = () => git("status", "--porcelain").split("\n").filter(Boolean).sort();
  const marks = () => session.execute(() => Object.fromEntries([...document.querySelectorAll(".pane .row")]
    .map(r => [r.querySelector(".name").textContent.trim(), r.getAttribute("data-git")])));

  await goToPath(dir, ["tracked.txt", "new.txt"]);
  await waitFor("the status column", async () => {
    const m = await marks();
    return m["tracked.txt"] === "M" && m["new.txt"] === "?";
  });
  assert.match(await session.execute(() => document.querySelector(".git-branch")?.textContent ?? ""), /^⎇ main\b/);

  await selectRow("tracked.txt");
  await menuRun("Git", "Stage Selected");
  await waitFor("tracked.txt staged", () => status().includes("M  tracked.txt"));
  await menuRun("Git", "Unstage Selected");
  await waitFor("tracked.txt unstaged", () => status().includes(" M tracked.txt"));

  await selectRow("new.txt");
  await menuRun("Git", "Stage Selected");
  await waitFor("new.txt staged", () => status().includes("A  new.txt"));
  await waitFor("the status column says added", async () => (await marks())["new.txt"] === "A");
  await menuRun("Git", "Commit…");
  const box = await waitFor("the commit message box", () => session.execute(() => document.querySelector('[aria-label="commit message"]')));
  const shown = await session.execute(() => document.querySelector('[role="dialog"]')?.innerText ?? "");
  assert.match(shown, /staged \(1\)/);
  assert.match(shown, /1 change not staged/);
  await session.sendKeys(box, "add new.txt from the e2e flow");
  await session.chord([Keys.CONTROL, Keys.ENTER]);
  await waitFor("the commit", () => git("log", "-1", "--format=%s").trim() === "add new.txt from the e2e flow");
  assert.equal(git("show", "--name-only", "--format=", "HEAD").trim(), "new.txt", "only what was staged");
  assert.deepEqual(status(), [" M tracked.txt"]);
  await waitFor("new.txt clean in the status column", async () => {
    const m = await marks();
    return !m["new.txt"] && m["tracked.txt"] === "M";
  });
});

// Flow 20. A menu run by keys alone (Alt+letter, the arrows, Enter), a
// command from the palette, a setting changed in Preferences (applied at
// once and saved), and Zoom In and Reset Zoom (the webview's own zoom, by
// exactly one step: a second zoom from WebView2's own keys would show).
test("menus by keys, the palette, Preferences and zoom", { timeout: 90_000 }, async t => {
  const dir = join(scratch, "look flow");
  mkdirSync(dir);
  for (const name of ["a.txt", "b.txt", "c.txt"]) writeFileSync(join(dir, name), `${name}\n`);
  await goToPath(dir, ["a.txt"]);
  const mode = () => session.execute(() => document.documentElement.getAttribute("data-display-mode"));

  // View → Display Mode → Compact List. The pointer goes to the status
  // bar first: a submenu that opens under it takes the highlight from the
  // keys (a run failed with Compact List highlighted before Down).
  await session.moveMouse(await session.execute(() => [4, window.innerHeight - 4]));
  await session.chord([Keys.ALT, "v"]);
  const hot = () => session.execute(() => [...document.querySelectorAll(".dropdown .mi.hover")]
    .map(m => m.querySelector(":scope > span:nth-child(2)")?.textContent).join(" › "));
  await waitFor("the View menu open on its first item", async () => (await hot()) === "Layout");
  for (const [key, want] of [[Keys.ARROW_DOWN, "Split"], [Keys.ARROW_DOWN, "Display Mode"], [Keys.ARROW_RIGHT, "Display Mode › Details (rows)"], [Keys.ARROW_DOWN, "Display Mode › Compact List"]]) {
    await session.chord([key]);
    await waitFor(`${want} highlighted`, async () => (await hot()) === want);
  }
  await session.chord([Keys.ENTER]);
  await waitFor("the Compact List mode", async () => (await mode()) === "compact-list");
  assert.equal(await session.execute(() => !!document.querySelector(".dropdown")), false, "the menu closed");

  // The palette.
  await paletteRun("Tiles", "View › Display Mode");
  await waitFor("the Tiles mode", async () => (await mode()) === "tiles");
  await session.chord([Keys.CONTROL, "1"]);
  await waitFor("the Details mode", async () => (await mode()) === "details-rows");

  // Preferences (Ctrl+,): one theme, Dracula.
  await session.chord([Keys.CONTROL, ","]);
  await clickButton('.prefs [role="group"][aria-label="theme mode"] button', "one theme");
  await clickButton('.prefs [role="group"][aria-label="theme"] button', "Dracula");
  await waitFor("the theme applied", () => session.execute(() => document.documentElement.getAttribute("data-theme") === "dracula"));
  const saved = await session.execute(() => JSON.parse(localStorage.getItem("glasshouse.tweaks") ?? "{}").theme ?? null);
  assert.equal(saved, "dracula", "the setting is saved");
  await session.chord([Keys.ESCAPE]);
  await waitFor("Preferences closed", () => session.execute(() => !document.querySelector(".prefs")));

  // Zoom In (Ctrl+=), one step: 110%. Reset Zoom (Ctrl+0). Engines show
  // page zoom differently: WebKitGTK 2.54 raises devicePixelRatio and
  // narrows the width in CSS pixels, WebKitGTK 2.50 (ubuntu-22.04) only
  // narrows the width, and WebView2 (windows-latest) raised
  // devicePixelRatio but didn't narrow the width by a step. So either
  // signal confirms the step, each exact, and a double step by either
  // fails (WebView2's own Ctrl+= on top of the app's would be one).
  const size = () => session.execute(() => ({ w: window.innerWidth, dpr: window.devicePixelRatio }));
  const zoomSaved = () => session.execute(() => JSON.parse(localStorage.getItem("glasshouse.tweaks") ?? "{}").zoom ?? null);
  t.after(async () => {
    // A failed step leaves the zoom on for the flows after this one.
    if (session && (await zoomSaved()) !== 1) await session.chord([Keys.CONTROL, "0"]);
  });
  const before = await size();
  const steps = now => ({ dpr: now.dpr / before.dpr, width: before.w / now.w });
  const grown = now => steps(now).dpr > 1.05 || steps(now).width > 1.05;
  // The keydowns the page sees from here, for a failure's report: where
  // each went, and whether a handler took it (preventDefault, as the
  // keymap does). windows-latest once saw no zoom at all from Ctrl+=.
  await session.execute(() => {
    const log = (window.__e2eKeys = []);
    document.addEventListener("keydown", e => {
      const t = e.target;
      const entry = { key: e.key, code: e.code, ctrl: e.ctrlKey, target: t?.tagName ? `${t.tagName.toLowerCase()}${t.id ? `#${t.id}` : ""}${t.getAttribute("class") ? `.${t.getAttribute("class").split(/\s+/).join(".")}` : ""}` : String(t) };
      log.push(entry);
      setTimeout(() => { entry.taken = e.defaultPrevented; }, 0);
    }, true);
  });
  const report = async () => ({
    size: await size(),
    savedZoom: await zoomSaved(),
    overlay: await session.execute(openOverlay),
    page: await session.execute(() => {
      const a = document.activeElement;
      return {
        focus: a ? `${a.tagName.toLowerCase()}${a.getAttribute("class") ? `.${a.getAttribute("class").split(/\s+/).join(".")}` : ""}${a.getAttribute("aria-label") ? ` "${a.getAttribute("aria-label")}"` : ""}` : null,
        documentHasFocus: document.hasFocus(),
        modalPanels: document.querySelectorAll('[aria-modal="true"], .prefs, .prefs-backdrop').length,
        keys: window.__e2eKeys,
      };
    }),
  });
  let last = before;
  await session.chord([Keys.CONTROL, "="]);
  const zoomed = await waitFor("the window zoomed in", async () => {
    last = await size();
    return grown(last) ? last : null;
  }).catch(async e => {
    // Where the chain broke, in one run: no keydown (the key never reached
    // the page), a keydown not taken (the keymap passed: a modal, a text
    // field), taken with the saved zoom unchanged (the command), or the
    // saved zoom at 1.1 with the window as it was (applying it). Then the
    // same key once more, with the file list focused.
    const first = await report();
    await session.execute(() => document.querySelector(".pane")?.focus());
    await session.chord([Keys.CONTROL, "="]);
    await waitFor("a zoom from the second Ctrl+=", async () => grown(await size()) || (await zoomSaved()) === 1.1, { timeoutMs: 5_000 }).catch(() => null);
    const second = await report();
    throw new Error(`${e.message}: ${JSON.stringify({ before, first, afterCtrlEqualsWithTheListFocused: second })}`);
  });
  const s = steps(zoomed);
  const shown = JSON.stringify({ before, zoomed });
  assert.ok(Math.abs(s.dpr - 1.1) < 0.02 || Math.abs(s.width - 1.1) < 0.01, `one step of zoom, 110%, by devicePixelRatio or by width: ${shown}`);
  assert.ok(s.dpr < 1.15 && s.width < 1.15, `not two steps by either: ${shown}`);
  assert.equal(await zoomSaved(), 1.1);
  await session.chord([Keys.CONTROL, "0"]);
  await waitFor("the zoom reset", async () => {
    const now = await size();
    return now.dpr === before.dpr && now.w === before.w;
  });
  assert.equal(await zoomSaved(), 1);
});

// Flow 21. The folder filter (/) narrows the list as it's typed and Escape
// clears it; Find in Files (Ctrl+Shift+F) finds a file by a word in it,
// folders down, and a click on the line opens its folder with it selected.
test("search", { timeout: 90_000 }, async () => {
  const dir = join(scratch, "search flow");
  const deeper = join(dir, "deep", "deeper");
  mkdirSync(deeper, { recursive: true });
  for (const name of ["apple.txt", "apricot.txt", "banana.txt", "cherry.md"]) writeFileSync(join(dir, name), `${name}\n`);
  writeFileSync(join(deeper, "needle.txt"), "line one\nthe quokka is here\n");
  const all = ["deep", "apple.txt", "apricot.txt", "banana.txt", "cherry.md"];
  await goToPath(dir, all);

  await session.chord(["/"]);
  const filter = await waitFor("the folder filter focused", () => session.execute(() =>
    document.activeElement?.getAttribute("aria-label") === "Find in this folder" ? document.activeElement : null));
  await session.sendKeys(filter, "apr");
  await waitFor("the list narrowed to apricot.txt", async () => (await rowNames()).join() === "apricot.txt");
  await session.chord([Keys.ESCAPE]);
  await waitFor("every row back", async () => (await rowNames()).length === all.length);
  assert.equal(await crumbNow(), "search flow");

  await session.chord([Keys.CONTROL, Keys.SHIFT, "f"]);
  const query = await waitFor("Find in Files", () => session.execute(() => document.querySelector('[role="dialog"] input[placeholder="search text…"]')));
  await session.sendKeys(query, "quokka");
  const line = await waitFor("the matching line", () => session.execute(() => {
    const d = document.querySelector('[role="dialog"]');
    if (!d?.innerText.includes(["deep", "deeper", "needle.txt"].join("/")) && !d?.innerText.includes(["deep", "deeper", "needle.txt"].join("\\"))) return null;
    return [...d.querySelectorAll("div")].find(e => e.children.length === 2 && e.children[1].textContent === "the quokka is here") ?? null;
  }), { timeoutMs: 30_000 });
  assert.equal(await session.execute(el => el.children[0].textContent.trim(), line), "2", "the line's number");
  await session.click(line);
  await waitFor("the file's folder, with the file selected", async () => (await crumbNow()) === "deeper" &&
    (await session.execute(() => [...document.querySelectorAll(".pane .row.selected .name")].map(n => n.textContent.trim()).join())) === "needle.txt");
});

/** Windows: the Notepad processes whose command line names `path`. */
function notepadsWith(path) {
  const out = execFileSync("powershell.exe", ["-NoProfile", "-Command",
    "@(Get-CimInstance Win32_Process -Filter \"Name='notepad.exe'\" | Select-Object ProcessId, CommandLine) | ConvertTo-Json -Compress"],
  { encoding: "utf8", timeout: 60_000 }).trim();
  const list = out ? [JSON.parse(out)].flat() : [];
  return list.filter(p => (p.CommandLine ?? "").toLowerCase().includes(path.toLowerCase())).map(p => p.ProcessId);
}

// Flow 22. Open With, from the file's menu: on Linux a desktop entry the
// test puts in the scratch XDG_DATA_HOME, which records what it was
// started with; on Windows Notepad, found by its command line, then closed.
test("open with", { timeout: 90_000 }, async t => {
  const dir = join(scratch, "open with flow");
  mkdirSync(dir);
  const file = join(dir, "letter.txt");
  writeFileSync(file, "dear reader\n");
  let app, started;
  if (IS_WINDOWS) {
    app = "Notepad";
    started = async () => {
      const pids = await waitFor("Notepad with the file", () => {
        const found = notepadsWith(file);
        return found.length > 0 ? found : null;
      }, { timeoutMs: 30_000 });
      return { pids };
    };
    t.after(() => {
      for (const pid of notepadsWith(file)) spawnSync("taskkill", ["/PID", String(pid), "/F"]);
    });
  } else {
    app = "E2E Recorder";
    const out = join(scratch, "opened-with.txt");
    const script = join(scratch, "record-open-with.sh");
    writeFileSync(script, `#!/bin/sh\n{ pwd; printf '%s\\n' "$@"; } > '${out}.part' && mv '${out}.part' '${out}'\n`, { mode: 0o755 });
    const apps = join(appVars.XDG_DATA_HOME, "applications");
    mkdirSync(apps, { recursive: true });
    writeFileSync(join(apps, "glasshouse-e2e-open-with.desktop"),
      `[Desktop Entry]\nType=Application\nName=${app}\nExec="${script}" %f\nMimeType=text/plain;\n`);
    started = async () => {
      const text = await waitFor("the app to start", () => (existsSync(out) ? readFileSync(out, "utf8") : null), { timeoutMs: 20_000 });
      const [cwd, arg] = text.split("\n");
      assert.equal(arg, file, "it gets the file");
      assert.equal(cwd, dir, "it starts in the file's folder");
      return { cwd, arg };
    };
  }

  await goToPath(dir, ["letter.txt"]);
  await selectRow("letter.txt");
  await session.execute(() => {
    const r = document.querySelector(".pane .row.selected");
    const b = r.getBoundingClientRect();
    r.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: b.left + 40, clientY: b.top + 5 }));
  });
  await session.click(await waitFor("Open With in the file's menu", () => session.execute(() =>
    [...document.querySelectorAll(".ctx-menu .mi")].find(m => m.querySelector(":scope > span:nth-child(2)")?.textContent === "Open With →") ?? null)));
  // The apps are listed once they're read; an entry found then stays put.
  const entry = await waitFor(`${app} among the apps`, () => session.execute(name =>
    [...document.querySelectorAll(".ctx-menu .mi")].find(m => {
      const label = m.querySelector(":scope > span:nth-child(2)")?.textContent ?? "";
      return label === name || label.startsWith(`${name} (`);
    }) ?? null, app), { timeoutMs: 30_000 });
  await session.click(entry);
  await started();
  assert.equal(readFileSync(file, "utf8"), "dear reader\n");
});

/** Whether the app's process is still running: on Linux one with this
 *  run's scratch HOME, on Windows any glasshouse.exe. */
function appRunning() {
  const exeName = basename(appPath());
  if (IS_WINDOWS) {
    const out = execFileSync("tasklist", ["/FI", `IMAGENAME eq ${exeName}`, "/FO", "CSV", "/NH"], { encoding: "utf8", timeout: 30_000 });
    return out.toLowerCase().includes(`"${exeName.toLowerCase()}"`);
  }
  return readdirSync("/proc").filter(p => /^\d+$/.test(p)).some(pid => {
    try {
      return posixBasename(readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0")[0]) === exeName &&
        readFileSync(`/proc/${pid}/environ`, "utf8").includes(`HOME=${home}\0`);
    } catch {
      return false; // gone, or not ours
    }
  });
}

// Flow 23, the last before "no uncaught errors". The app is closed (the
// session deleted) and started again by a new session through the same
// tauri-driver, on the same profile: it comes back with its tabs, its
// split and their folders (session.json, src-tauri/src/session.rs). The
// setting (a theme, in localStorage) is checked on Linux only: on Windows
// msedgedriver gives each session a new WebView2 profile.
test("the app restarted on the same profile", { timeout: 180_000 }, async () => {
  const first = join(scratch, "restart flow", "first");
  const second = join(scratch, "restart flow", "second");
  mkdirSync(first, { recursive: true });
  mkdirSync(second, { recursive: true });
  writeFileSync(join(first, "in-first.txt"), "first\n");
  writeFileSync(join(second, "in-second.txt"), "second\n");
  const titleTabs = () => session.execute(() => document.querySelectorAll(".titlebar [data-tab-bar] [data-tab-index]").length);

  // A new tab on the first folder, a split with the second in its pane.
  const tabs = await titleTabs();
  await session.chord([Keys.CONTROL, "t"]);
  await waitFor("a new tab", async () => (await titleTabs()) === tabs + 1);
  await goToPath(first, ["in-first.txt"]);
  await session.chord([Keys.CONTROL, "\\"]);
  await waitFor("the split's pane focused", () => session.execute(() =>
    document.querySelectorAll(".split-pane").length === 2 && document.querySelector('.split-pane[data-tab-pane="1"]')?.classList.contains("focused")));
  await goToPath(second, ["in-second.txt"]);
  await session.execute(t => window.dispatchEvent(new CustomEvent("glasshouse:set-theme", { detail: t })), "nord");
  await waitFor("the theme set", () => session.execute(() => document.documentElement.getAttribute("data-theme") === "nord"));

  /** Each pane's tabs, which is shown, and whether it has the focus. */
  const layout = () => session.execute(() => [...document.querySelectorAll(".split-pane")].map(p => {
    const bar = p.querySelector("[data-tab-bar]") ?? document.querySelector(".titlebar [data-tab-bar]");
    const tabEls = [...bar.querySelectorAll("[data-tab-index]")];
    return {
      tabs: tabEls.map(t => t.querySelector(".label").textContent),
      shown: tabEls.findIndex(t => t.classList.contains("active")),
      focused: p.classList.contains("focused"),
    };
  }));
  const was = await layout();
  assert.equal(was.length, 2);
  assert.ok(was[0].tabs.some(l => samePath(l, first)) && was[1].tabs.some(l => samePath(l, second)), JSON.stringify(was));

  // Saved to session.json in the app's config folder.
  const appId = JSON.parse(readFileSync(join(ROOT, "src-tauri", "tauri.conf.json"), "utf8")).identifier;
  const sessionFile = join(IS_WINDOWS ? process.env.APPDATA : appVars.XDG_CONFIG_HOME, appId, "session.json");
  await waitFor("the session saved", () => {
    let saved;
    try { saved = JSON.parse(readFileSync(sessionFile, "utf8")); } catch { return false; }
    const s = saved.windows?.find(w => w.label === "main")?.session;
    return !!s?.split && s.tabs.some(t => samePath(t.path, first) && !t.pane) && s.tabs.some(t => samePath(t.path, second) && t.pane === 1);
  });

  // Close the app. What went wrong in it so far still counts.
  const seen = await session.execute(() => window.__e2e ?? null);
  earlierErrors.push(...(seen?.errors ?? []).map(e => `before the restart: ${e}`));
  if (IS_WINDOWS) await readBrowserLog();
  const closing = session;
  session = null;
  await closing.delete();
  // The next start would otherwise hand its window to this one and exit.
  await waitFor("the app to exit", () => !appRunning(), { timeoutMs: 30_000 });

  session = await startSession(appPath());
  await waitFor("the restarted page to run scripts", () => session.execute(installErrorListeners), { timeoutMs: 30_000 });
  mainWindow = await session.windowHandle();
  const now = await waitFor("the window as it was", async () => {
    const l = await layout();
    return JSON.stringify(l) === JSON.stringify(was) ? l : null;
  }, { timeoutMs: 45_000 });
  assert.deepEqual(now, was);
  await waitFor("each pane's folder listed", async () => (await rowNames(1)).includes("in-second.txt"), { timeoutMs: 45_000 });
  assert.equal(await crumbNow(), "second", "the focused pane drives the breadcrumb");
  if (IS_WINDOWS) {
    notes.push("restart: the theme wasn't checked (msedgedriver gives each session a new WebView2 profile)");
  } else {
    assert.equal(await session.execute(() => document.documentElement.getAttribute("data-theme")), "nord", "the setting came back");
  }
});

test("no uncaught errors", { timeout: 30_000 }, async () => {
  const seen = await session.execute(() => window.__e2e ?? null);
  assert.ok(seen, "the page was replaced after the error listeners went in, so what happened since went unwatched");
  const errors = [...earlierErrors, ...seen.errors];
  // msedgedriver's log has what happened before the listeners went in, and
  // Content Security Policy violations, which no page listener sees in time:
  // one blocked Tauri's IPC on Windows, where it's http://ipc.localhost.
  for (const entry of await readBrowserLog()) {
    if (/Uncaught/.test(entry.message) || entry.source === "security") errors.push(`browser log: ${entry.message}`);
  }
  assert.deepEqual(errors, []);
});
