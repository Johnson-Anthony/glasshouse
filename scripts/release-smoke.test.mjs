// The release smoke scripts' logic, on fakes: scripts/release-smoke-linux.sh
// (sourced, so only its functions run) and scripts/release-smoke-lib.ps1
// (with pwsh, where it's installed). The installs themselves run only in
// release.yml and in ci.yml's installers job.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const ROOT = resolve(import.meta.dirname, "..");
const LINUX = join(ROOT, "scripts", "release-smoke-linux.sh");
const LIB = join(ROOT, "scripts", "release-smoke-lib.ps1");
const has = cmd => spawnSync("sh", ["-c", `command -v ${cmd}`]).status === 0;

/** Runs `script` in bash with the Linux script's functions defined. */
const bash = (script, env = {}) =>
  execFileSync("bash", ["-c", `set -euo pipefail; source "$1"; ${script}`, "bash", LINUX],{ encoding: "utf8", env: { ...process.env, ...env } });

let dir;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "release-smoke-test-")); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const touch = (...parts) => {
  const p = join(dir, ...parts);
  mkdirSync(join(p, ".."), { recursive: true });
  writeFileSync(p, "");
  return p;
};

describe.runIf(process.platform !== "win32")("release-smoke-linux.sh", () => {
  it("lists the paths named glasshouse under each root, any case, sorted", () => {
    touch("a", "glasshouse.desktop");
    touch("a", "other.txt");
    touch("b", "GlassHouse", "inner.txt");
    touch("b", "deep", "io.github.johnson-anthony.glasshouse", "x");
    const out = bash(`named_paths "${dir}/a" "${dir}/b" "${dir}/missing"`).trim().split("\n");
    expect(out).toEqual([
      join(dir, "a", "glasshouse.desktop"),
      join(dir, "b", "GlassHouse"),
      join(dir, "b", "deep", "io.github.johnson-anthony.glasshouse"),
    ].sort());
  });

  it("says which lines appeared and which went", () => {
    writeFileSync(join(dir, "before"), "/a\n/b\n/c\n");
    writeFileSync(join(dir, "after"), "/a\n/c\n/d\n");
    expect(bash(`list_changes "${dir}/before" "${dir}/after"`)).toBe("+ /d\n- /b\n");
    expect(bash(`list_changes "${dir}/before" "${dir}/before"`)).toBe("");
  });

  it("reads the program an Exec line starts", () => {
    writeFileSync(join(dir, "e.desktop"), "[Desktop Entry]\nName=glasshouse\nExec=/usr/bin/glasshouse %U\n");
    writeFileSync(join(dir, "s.service"), '[D-BUS Service]\nExec="/usr/bin/glasshouse" --dbus file-chooser\n');
    expect(bash(`exec_program "${dir}/e.desktop"`).trim()).toBe("/usr/bin/glasshouse");
    expect(bash(`exec_program "${dir}/s.service"`).trim()).toBe("/usr/bin/glasshouse");
  });

  it("reads a tar listing with or without ./ as absolute paths", () => {
    // dpkg-deb --build writes "./usr/…"; the Tauri bundler writes "usr/…".
    const listing = "./\n./usr/\n./usr/bin/\n./usr/bin/a\nusr\nusr/share/\nusr/share/b.desktop\n.\n";
    writeFileSync(join(dir, "listing"), listing);
    expect(bash(`tar_paths < "${dir}/listing"`).trim().split("\n")).toEqual(["/usr", "/usr/bin", "/usr/bin/a", "/usr/share", "/usr/share/b.desktop"]);
  });

  it.runIf(has("dpkg-deb"))("lists a .deb's paths as absolute paths", () => {
    const pkg = join(dir, "pkg");
    mkdirSync(join(pkg, "DEBIAN"), { recursive: true });
    writeFileSync(join(pkg, "DEBIAN", "control"), "Package: fake\nVersion: 1.2.3\nArchitecture: all\nMaintainer: x <x@example.com>\nDescription: fake\n");
    mkdirSync(join(pkg, "usr", "bin"), { recursive: true });
    writeFileSync(join(pkg, "usr", "bin", "fake"), "");
    mkdirSync(join(pkg, "usr", "share", "applications"), { recursive: true });
    writeFileSync(join(pkg, "usr", "share", "applications", "fake.desktop"), "");
    execFileSync("dpkg-deb", ["--root-owner-group", "--build", pkg, join(dir, "fake.deb")], { stdio: "ignore" });
    expect(bash(`deb_paths "${dir}/fake.deb"`).trim().split("\n")).toEqual([
      "/usr", "/usr/bin", "/usr/bin/fake", "/usr/share", "/usr/share/applications", "/usr/share/applications/fake.desktop",
    ]);
  });

  it("finds a glasshouse AppImage's mount, and nothing else", () => {
    const info = join(dir, "mountinfo");
    writeFileSync(info, [
      "22 1 259:6 / / rw,relatime shared:1 - ext4 /dev/nvme0n1p6 rw",
      "98 30 0:61 / /tmp/.mount_glassh1aB2c ro,nosuid,nodev,relatime shared:50 - fuse.glasshouse_0.2.0_amd64.AppImage glasshouse_0.2.0_amd64.AppImage ro,user_id=1000,group_id=1000",
      "99 30 0:62 / /tmp/.mount_otherXY ro,nosuid,nodev,relatime shared:51 - fuse.other.AppImage other.AppImage ro",
      "",
    ].join("\n"));
    const proc = join(dir, "proc");
    const img = join(dir, "glasshouse_0.2.0_amd64.AppImage");
    const cmdline = (pid, ...args) => touch("proc", String(pid), "cmdline") && writeFileSync(join(proc, String(pid), "cmdline"), args.join("\0") + "\0");
    cmdline(100, img, "--automation");
    cmdline(101, "/tmp/.mount_glassh1aB2c/usr/bin/glasshouse", "--dbus");
    cmdline(102, "/usr/bin/bash", "scripts/release-smoke-linux.sh", "appimage", img, "0.2.0");
    cmdline(103, "/usr/bin/glasshouse");
    const out = bash(`appimage_leftovers "${img}"`, { MOUNTINFO: info, PROC: proc });
    expect(out).toBe([
      `process 100: ${img} --automation `,
      "process 101: /tmp/.mount_glassh1aB2c/usr/bin/glasshouse --dbus ",
      "mount /tmp/.mount_glassh1aB2c (fuse.glasshouse_0.2.0_amd64.AppImage)",
      "",
    ].join("\n"));
  });

  it("refuses a wrong mode or a missing file", () => {
    expect(spawnSync("bash", [LINUX, "rpm", "x", "1"]).status).toBe(2);
    expect(spawnSync("bash", [LINUX, "deb", "x"]).status).toBe(2);
    const missing = spawnSync("bash", [LINUX, "deb", join(dir, "none.deb"), "1.0.0"], { encoding: "utf8" });
    expect(missing.status).toBe(1);
    expect(missing.stdout).toContain("no file at");
  });
});

/** Runs `script` in pwsh with the PowerShell helpers defined; returns its
 *  JSON output parsed. */
const pwsh = script => JSON.parse(execFileSync("pwsh", ["-NoProfile", "-NonInteractive", "-Command", `. '${LIB}'; ${script}`], {
  encoding: "utf8",
  env: { ...process.env, POWERSHELL_TELEMETRY_OPTOUT: "1" },
}));

describe.runIf(has("pwsh"))("release-smoke-lib.ps1", () => {
  it("snapshots the matching entries of each root, recursing only where asked", () => {
    touch("local", "glasshouse", "glasshouse.exe");
    touch("local", "io.github.johnson-anthony.glasshouse", "logs", "glasshouse.log");
    touch("local", "other", "glasshouse-deep.txt");
    touch("start", "Programs", "glasshouse.lnk");
    const lines = pwsh(`ConvertTo-Json -Compress @(Get-FileSnapshot -Roots @(@{ Path = '${dir}/local' }, @{ Path = '${dir}/start'; Recurse = $true }, @{ Path = '${dir}/none' }))`);
    expect(lines).toEqual([
      `file:${dir}/local/glasshouse`,
      `file:${dir}/local/io.github.johnson-anthony.glasshouse`,
      `file:${dir}/start/Programs/glasshouse.lnk`,
    ]);
  });

  it("tells kept app data from what an uninstall left and what it removed", () => {
    const diff = pwsh(`
      $before = @('file:C:\\Users\\u\\Desktop\\notes.txt', 'reg:HKEY_CURRENT_USER\\Software\\Classes\\Directory\\shell|=standin')
      $after = @(
        'file:C:\\Users\\u\\AppData\\Local\\io.github.johnson-anthony.glasshouse',
        'FILE:c:\\users\\u\\desktop\\NOTES.TXT',
        'file:C:\\Users\\u\\AppData\\Local\\glasshouse',
        'reg:HKEY_CURRENT_USER\\Software\\Classes\\Drive\\shell\\glasshouse'
      )
      $allowed = @('^file:' + [regex]::Escape('C:\\Users\\u\\AppData\\Local\\io.github.johnson-anthony.glasshouse') + '$')
      Compare-Snapshot -Before $before -After $after -Allowed $allowed | ConvertTo-Json -Compress`);
    expect(diff).toEqual({
      Kept: ["file:C:\\Users\\u\\AppData\\Local\\io.github.johnson-anthony.glasshouse"],
      Left: ["file:C:\\Users\\u\\AppData\\Local\\glasshouse", "reg:HKEY_CURRENT_USER\\Software\\Classes\\Drive\\shell\\glasshouse"],
      Removed: ["reg:HKEY_CURRENT_USER\\Software\\Classes\\Directory\\shell|=standin"],
      Cleared: [],
    });
  });

  it("lets an empty key go, but not a key that held something", () => {
    // As release-smoke-windows.ps1 calls it: CI's first run had an empty
    // Directory key (made by installers-check.ps1) that the uninstall removed.
    const diff = pwsh(`
      $before = @(
        'reg:HKEY_CURRENT_USER\\Software\\Classes\\Directory (empty)',
        'reg:HKEY_CURRENT_USER\\Software\\Classes\\Drive',
        'reg:HKEY_CURRENT_USER\\Software\\Classes\\Drive\\shell|=other'
      )
      Compare-Snapshot -Before $before -After @() -HarmlessGone @('^reg:[^|]* \\(empty\\)$') | ConvertTo-Json -Compress`);
    expect(diff).toEqual({
      Kept: [],
      Left: [],
      Removed: ["reg:HKEY_CURRENT_USER\\Software\\Classes\\Drive", "reg:HKEY_CURRENT_USER\\Software\\Classes\\Drive\\shell|=other"],
      Cleared: ["reg:HKEY_CURRENT_USER\\Software\\Classes\\Directory (empty)"],
    });
  });

  it("takes an empty first snapshot for no lines, not for one blank line", () => {
    // CI's second run, on a clean runner: nothing matched before the NSIS
    // install, the snapshot function returned $null, and Compare-Snapshot
    // reported a blank line as "gone".
    mkdirSync(join(dir, "clean"));
    const diff = pwsh(`
      $before = Get-FileSnapshot -Roots @(@{ Path = '${dir}/clean' })
      if ($null -ne $before) { throw "expected nothing from an empty folder, got: $before" }
      Compare-Snapshot -Before $before -After @('file:${dir}/clean/io.github.johnson-anthony.glasshouse') -Allowed @('io\\.github') | ConvertTo-Json -Compress`);
    expect(diff).toEqual({ Kept: [`file:${dir}/clean/io.github.johnson-anthony.glasshouse`], Left: [], Removed: [], Cleared: [] });
    expect(pwsh(`Compare-Snapshot -Before $null -After $null | ConvertTo-Json -Compress`)).toEqual({ Kept: [], Left: [], Removed: [], Cleared: [] });
  });

  it("ignores blank lines in either snapshot", () => {
    const diff = pwsh(`Compare-Snapshot -Before @('', 'reg:A', '  ', $null) -After @('reg:A', '', 'reg:B', [string]::Empty) | ConvertTo-Json -Compress`);
    expect(diff).toEqual({ Kept: [], Left: ["reg:B"], Removed: [], Cleared: [] });
  });

  it("finds no change between equal snapshots, empty ones included", () => {
    expect(pwsh(`Compare-Snapshot -Before @() -After @() | ConvertTo-Json -Compress`)).toEqual({ Kept: [], Left: [], Removed: [], Cleared: [] });
    expect(pwsh(`Compare-Snapshot -Before @('a', 'b') -After @('B', 'a') | ConvertTo-Json -Compress`)).toEqual({ Kept: [], Left: [], Removed: [], Cleared: [] });
  });
});
