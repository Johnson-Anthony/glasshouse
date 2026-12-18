// The release smoke flow: a short look at an installed copy of the app, run
// by release.yml before a release is published (scripts/release-smoke-linux.sh
// for the .deb and the AppImage, scripts/release-smoke-windows.ps1 for the
// NSIS setup and the MSI). It starts the app at E2E_APP, as installed, and
// checks that the window renders with nothing failed, that the log's start
// line names the version being released (E2E_EXPECT_VERSION, when set) with
// no error after it, that Go to Path lists a folder, that the sidebar shows
// the drives and home, and that the page threw nothing.
//
// Unlike smoke.test.mjs, nothing here needs a debug build, so it runs on the
// release binary. It uses the same harness: on Linux, under `xvfb-run` with a
// scratch home and a private bus; on Windows, with a msedgedriver that matches
// the WebView2 Runtime (e2e/edgedriver.ps1), tauri-driver started without
// admin rights. Artifacts go to E2E_ARTIFACTS (default e2e/artifacts/).
//
//   E2E_APP=/usr/bin/glasshouse E2E_EXPECT_VERSION=0.2.0 \
//     xvfb-run -a -s "-screen 0 1920x1080x24" node --test e2e/release-smoke.test.mjs
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename as posixBasename, join, win32 } from "node:path";
import { after, afterEach, before, test } from "node:test";

import { ARTIFACTS, IS_WINDOWS, SESSION_DEADLINE_MS, appEnv, appPath, capabilities, captureDesktop, makeFixture, makeScratch, startDriver } from "./harness.mjs";
import { Keys, Session, WebDriverError, waitFor } from "./webdriver.mjs";

const basename = IS_WINDOWS ? win32.basename : posixBasename;
const samePath = (a, b) => (IS_WINDOWS ? a.toLowerCase() === b.toLowerCase() : a === b);
const APP_ID = "io.github.johnson-anthony.glasshouse";
const expectVersion = process.env.E2E_EXPECT_VERSION || null;

let scratch, home, fixture, driver, session;
const notes = [];
const browserLog = [];

/** Collects uncaught errors, unhandled rejections and console.error calls
 *  from the moment the app's page is there (as in smoke.test.mjs). */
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

before(async () => {
  rmSync(ARTIFACTS, { recursive: true, force: true });
  mkdirSync(ARTIFACTS, { recursive: true });
  console.log(`app: ${appPath()}\nartifacts: ${ARTIFACTS}`);
  scratch = makeScratch();
  const { env, home: appHome, wrap } = appEnv(scratch);
  home = appHome;
  fixture = makeFixture(scratch);
  driver = await startDriver({ env, wrap, logFile: join(ARTIFACTS, "driver-and-app.log") });
  const start = { deadlineMs: SESSION_DEADLINE_MS };
  try {
    session = await Session.create(driver.base, capabilities(appPath()), start).catch(async e => {
      if (!(e instanceof WebDriverError && e.error === "invalid argument" && IS_WINDOWS)) throw e;
      notes.push(`browser log not available: ${e.message}`);
      return Session.create(driver.base, capabilities(appPath(), { browserLog: false }), start);
    });
  } catch (e) {
    throw new Error(`no session with the installed app: ${e.message}. The drivers' and the app's output is in driver-and-app.log`);
  }
  writeFileSync(join(ARTIFACTS, "session.json"), JSON.stringify({ app: appPath(), driver: { bin: driver.bin, native: driver.native }, capabilities: session.capabilities }, null, 2) + "\n");
  await waitFor("the page to run scripts", () => session.execute(installErrorListeners), { timeoutMs: 30_000 });
}, { timeout: SESSION_DEADLINE_MS + 60_000 });

afterEach(async t => {
  if (!session) return;
  const name = t.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  try {
    writeFileSync(join(ARTIFACTS, `webview-${name}.png`), await session.screenshot());
  } catch (e) {
    notes.push(`webview screenshot after "${t.name}" failed: ${e.message}`);
  }
});

after(async () => {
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
      await session.delete();
    } catch (e) {
      notes.push(`deleting the session failed: ${e.message}`);
    }
  }
  if (driver) await driver.stop();
  if (notes.length) writeFileSync(join(ARTIFACTS, "notes.txt"), notes.join("\n") + "\n");
  if (scratch) rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

test("the installed app's window renders", { timeout: 60_000 }, async () => {
  const shell = await waitFor("the app's shell and its first listing", () => session.execute(() => {
    const has = sel => !!document.querySelector(sel);
    const parts = { titlebar: has(".app .titlebar"), sidebar: has(".app .sidebar"), pane: has(".app .pane"), statusbar: has(".app .statusbar") };
    const listed = has(".pane .row") || [...document.querySelectorAll(".pane .pane-notice")].some(n => n.textContent !== "loading…");
    return Object.values(parts).every(Boolean) && listed ? { ...parts, title: document.title } : null;
  }), { timeoutMs: 45_000 });
  assert.equal(shell.title, "glasshouse");
});

test("it starts with no error, crash screen or launch notice", { timeout: 30_000 }, async () => {
  const shown = await session.execute(() => ({
    notice: [...document.querySelectorAll("div")].map(d => d.textContent).find(t => t.startsWith("●couldn't open")) ?? null,
    paneError: document.querySelector(".pane-notice.error")?.textContent ?? null,
    crash: document.querySelector(".crash-screen")?.textContent ?? null,
  }));
  assert.deepEqual(shown, { notice: null, paneError: null, crash: null });
});

test("its log names the version being released, and no error", { timeout: 30_000 }, async () => {
  // diagnostics.rs: "glasshouse <version> started: …". On Windows the log
  // folder is the profile's, shared by the NSIS and MSI rounds, so only this
  // run's lines count, from its start line on.
  const dir = IS_WINDOWS
    ? join(process.env.LOCALAPPDATA ?? join(home, "AppData", "Local"), APP_ID, "logs")
    : join(home, ".local", "share", APP_ID, "logs");
  const started = / INFO +\S+: glasshouse (\S+) started: /;
  const lines = await waitFor("the log's start line", () => {
    let all;
    try {
      all = readFileSync(join(dir, "glasshouse.log"), "utf8").split("\n");
    } catch {
      return null;
    }
    const at = all.findLastIndex(l => started.test(l));
    return at >= 0 ? all.slice(at) : null;
  });
  writeFileSync(join(ARTIFACTS, "glasshouse.log"), lines.join("\n"));
  notes.push(`log: ${lines[0]}`);
  const version = started.exec(lines[0])[1];
  if (expectVersion) assert.equal(version, expectVersion, `the installed app is ${version}, not the ${expectVersion} being released`);
  assert.deepEqual(lines.filter(l => / ERROR |panic/.test(l)), []);
});

test("Go to Path lists a folder", { timeout: 60_000 }, async () => {
  await session.chord([Keys.CONTROL, "l"]);
  const input = await waitFor("the Go to Path prompt", () => session.execute(() => {
    const message = [...document.querySelectorAll("div")].find(d => d.textContent === "path to navigate to:");
    return message?.parentElement?.querySelector("input") ?? null;
  }));
  await session.sendKeys(input, `${Keys.CONTROL}a${Keys.CONTROL}${fixture.path}${Keys.ENTER}`);
  const listed = await waitFor(`a listing of ${fixture.path}`, () => session.execute(want => {
    const names = [...document.querySelectorAll(".pane .row .name")].map(n => n.textContent.trim());
    const crumb = document.querySelector(".breadcrumb .crumb.last")?.textContent ?? null;
    return want.every(w => names.includes(w)) ? { names, crumb } : null;
  }, fixture.names));
  assert.deepEqual([...listed.names].sort(), [...fixture.names].sort());
  assert.equal(listed.crumb, basename(fixture.path));
});

test("the sidebar shows the drives and home", { timeout: 30_000 }, async () => {
  const sidebar = await waitFor("drives and the home folder's tree in the sidebar", () => session.execute(() => {
    const devices = document.querySelector('[data-sb-group-title="DEVICES"]')?.closest(".sb-group");
    const drives = devices ? [...devices.querySelectorAll(".sb-item[title]")].map(e => e.getAttribute("title")) : [];
    const tree = [...document.querySelectorAll(".sidebar .tree-row[title]")].map(e => e.getAttribute("title"));
    return drives.length > 0 && tree.length > 0 ? { drives, tree } : null;
  }));
  const root = IS_WINDOWS ? /^[A-Z]:\\?$/i : /^\/$/;
  assert.ok(sidebar.drives.some(d => root.test(d)), `no ${IS_WINDOWS ? "drive letter" : "/"} among the drives: ${JSON.stringify(sidebar.drives)}`);
  assert.ok(samePath(sidebar.tree[0], home), `the tree's root is ${sidebar.tree[0]}, not home (${home})`);
});

test("no uncaught errors", { timeout: 30_000 }, async () => {
  const seen = await session.execute(() => window.__e2e ?? null);
  assert.ok(seen, "the page was replaced after the error listeners went in, so what happened since went unwatched");
  const errors = [...seen.errors];
  // msedgedriver's log: errors from before the listeners, and Content
  // Security Policy violations.
  browserLog.push(...((await session.browserLog()) ?? []));
  for (const entry of browserLog) {
    if (/Uncaught/.test(entry.message) || entry.source === "security") errors.push(`browser log: ${entry.message}`);
  }
  if (IS_WINDOWS) writeFileSync(join(ARTIFACTS, "browser-log.json"), JSON.stringify(browserLog, null, 2) + "\n");
  assert.deepEqual(errors, []);
});
