// The open and save dialog other apps get through the portal (Linux):
// `glasshouse --chooser` started as the resident starts it, a request on
// stdin, in the suite's Xvfb, scratch home and private bus. It checks the
// dialog's first-paint line (src-tauri/src/chooser.rs): the window was
// shown with the folder's rows in its first frame, and it was drawn without
// the GPU unless WEBKIT_DISABLE_DMABUF_RENDERER was already set. No time
// limit: CI runners are slow, and the GPU's waits this guards against only
// happen on real GPUs (docs/testing/linux.md L7.12 is the hand check).
// It must run after e2e/smoke.test.mjs, whose start empties the artifacts
// folder: `pnpm e2e` runs one file at a time, and node's test runner runs
// them in name order, hence the name.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";

import { ARTIFACTS, IS_WINDOWS, appEnv, appPath, makeFixture, makeScratch } from "./harness.mjs";

const LINE_DEADLINE_MS = 60_000;

let scratch, fixture, app;

before(() => {
  if (IS_WINDOWS) return;
  mkdirSync(ARTIFACTS, { recursive: true });
  app = appPath();
  scratch = makeScratch();
  fixture = makeFixture(scratch);
});

after(() => {
  if (scratch) rmSync(scratch, { recursive: true, force: true });
});

function request(folder) {
  return {
    kind: "open", appId: "", title: "", acceptLabel: null, multiple: false, directory: false, modal: true,
    filters: [], currentFilter: null, choices: [], currentName: null, currentFolder: folder, currentFile: null,
    files: [], parentWindow: "", requestedMs: Date.now(),
  };
}

/** Starts a chooser in its own scratch home and process group, and returns
 *  its first-paint line (or the exit-time line) and all it wrote on stderr.
 *  The dialog is stopped once the line is out. */
async function openChooser(name, extraEnv) {
  const { env, wrap } = appEnv(join(scratch, name));
  delete env.WEBKIT_DISABLE_DMABUF_RENDERER;
  Object.assign(env, extraEnv);
  const proc = spawn(wrap[0], [...wrap.slice(1), app, "--chooser"], { env, detached: true, stdio: ["pipe", "pipe", "pipe"] });
  let stderr = "";
  let answer = "";
  let exited = null;
  proc.stderr.on("data", d => { stderr += d; });
  proc.stdout.on("data", d => { answer += d; });
  proc.on("exit", (code, signal) => { exited = signal ?? code; });
  proc.stdin.end(JSON.stringify(request(fixture.path)));
  const kill = sig => { try { process.kill(-proc.pid, sig); } catch { /* gone */ } };
  try {
    const end = Date.now() + LINE_DEADLINE_MS;
    let line = null;
    while (!line && exited === null && Date.now() < end) {
      await new Promise(r => setTimeout(r, 100));
      line = stderr.split("\n").find(l => l.includes("glasshouse --chooser: first paint")) ?? null;
    }
    return { line, stderr, answer, exited };
  } finally {
    kill("SIGTERM");
    for (let i = 0; i < 30 && exited === null; i++) await new Promise(r => setTimeout(r, 100));
    kill("SIGKILL");
    writeFileSync(join(ARTIFACTS, `chooser-${name}.log`), stderr);
  }
}

test("the dialog opens with the folder's rows in its first frame, drawn without the GPU", { skip: IS_WINDOWS && "the file chooser is Linux only" }, async () => {
  const { line, stderr, exited } = await openChooser("software", {});
  assert.ok(line, `no first-paint line (exit ${exited}); stderr:\n${stderr.slice(-3000)}`);
  assert.match(line, /first paint \d+ ms after the call/);
  assert.match(line, /the rows were in the first frame/);
  assert.match(line, /drawn without the GPU/);
});

test("the user's WEBKIT_DISABLE_DMABUF_RENDERER is left as set", { skip: IS_WINDOWS && "the file chooser is Linux only" }, async () => {
  const { line, stderr, exited } = await openChooser("as-set", { WEBKIT_DISABLE_DMABUF_RENDERER: "1" });
  assert.ok(line, `no first-paint line (exit ${exited}); stderr:\n${stderr.slice(-3000)}`);
  assert.match(line, /WEBKIT_DISABLE_DMABUF_RENDERER=1 as set/);
});
