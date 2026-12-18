# release-smoke (task 46)

Spec: `docs/plans/active/survey-3.md`, "46. release-smoke". Before a release is published, `release.yml` installs what it built the way users will, runs a short smoke flow on the installed app, uninstalls it, and checks that nothing is left behind. A failure fails the build job, so the publish job doesn't run and the release stays a draft.

## Files
- `e2e/release-smoke.test.mjs` (new): a short flow for an installed app, through the existing harness with `E2E_APP`. The window renders, nothing failed at start, the log's start line names the release's version (`E2E_EXPECT_VERSION`) with no error after it, Go to Path lists a fixture, the sidebar shows the root drive and home, no uncaught errors. Nothing in it depends on a debug build, unlike flow 8 of `smoke.test.mjs`.
- `scripts/release-smoke-linux.sh` (new): `deb FILE VERSION` installs the .deb with apt, checks its version, files, menu entry and D-Bus service, runs the flow on `/usr/bin/glasshouse`, purges it, and checks that every path the package added is gone and no other glasshouse-named path appeared. `appimage FILE VERSION` runs the flow on the AppImage itself, then checks that no process or FUSE mount of it is left and nothing glasshouse-named appeared in the real home or `/tmp`.
- `scripts/release-smoke-windows.ps1` (new): for the NSIS setup, then the MSI: snapshot the places an install writes (install folders, Start menu, desktops, uninstall entries, `HKCU\Software\<publisher>`, the `Directory`/`Drive` shell keys of task 30), install silently, run the flow on the installed exe, turn "Open folders with glasshouse" on, uninstall silently (the NSIS uninstaller without `_?=`, so it can delete its own folder), and compare. The app's own data folder (config, logs, WebView2 profile) may stay, as for any uninstall; anything else new is a failure.
- `scripts/release-smoke-lib.ps1` (new): the snapshot and compare functions, kept apart so they can be tested on Linux with `pwsh` on file trees.
- `scripts/release-smoke.test.mjs` (new, vitest): the bash script's pure parts and the PowerShell compare, with fakes; the PowerShell part skips without `pwsh`.
- `.github/workflows/ci.yml` (added at the lead's request): the installers job runs `release-smoke-windows.ps1` on its debug installers on every push, so the script doesn't run first at a release. Linux stays release-only: no CI job builds a .deb or an AppImage.
- `.github/workflows/release.yml`: on each build leg, after tauri-action (given an id): install tauri-driver 2.1.0 and the drivers (Linux: `webkit2gtk-driver`, `xvfb`, `dbus`, `libfuse2`, `fuse`, `desktop-file-utils`; Windows: `e2e/edgedriver.ps1`), then the smoke steps with their own timeouts, then keep the smoke artifacts. Linux runs the .deb and the AppImage steps independently once the build passed.
- Docs: ARCHITECTURE "Build, CI and release" and "End-to-end tests"; CONTRIBUTING "Releases" gets the list of what a release run checks; `docs/decisions/2026-12-18-release-smoke-design.md`.

## Testing here (Linux arm64)
- `actionlint` (with shellcheck), `pwsh` parse of both `.ps1` files, `pnpm build`, `pnpm test`.
- A debug AppImage and .deb built here (`heavy-job -m 5G pnpm tauri build --debug --bundles appimage,deb`): the AppImage mode run under `env -i` with a scratch home; the .deb mode run end to end in a rootless podman `debian:trixie` container (the host's glibc), never on the host.
- Windows: parse checks and the compare tested on file trees; nothing runs the installers here.

## Status
Done 2026-12-18.
- Plan, flow, scripts, workflows, docs and decision (`docs/decisions/2026-12-18-release-smoke-design.md`) committed.
- `actionlint` (with shellcheck) clean; both `.ps1` files parse (pwsh 7.7); `pnpm build` passes; `pnpm test` 117 files, 1684 passed, 2 skipped (10 new tests in `scripts/release-smoke.test.mjs`).
- AppImage mode, end to end, on a debug aarch64 AppImage built here: `env -i` with a scratch home and a short `TMPDIR` (dbus-daemon refuses a socket path over 108 bytes), the image mounted with FUSE 2. The flow's 6 tests passed, and nothing was left. A mount held open on purpose (`--appimage-mount`) was reported as a process and a mount.
- .deb mode, end to end, in a rootless podman `debian:trixie` container (Debian 13, as on the host) with the debug arm64 .deb: install, checks, flow (6/6), purge, nothing left. The first run found that the Tauri bundler's tar listing has no `./` prefix (fixed, with a test). A fake .deb whose postinst leaves `/opt/glasshouse-leftover`, run against the wrong version, gave the version, flow and leftover errors.
- Not run anywhere: `release-smoke-windows.ps1` past its parse check (its compare and file snapshot are tested with pwsh on Linux; the registry snapshot, the installs and the uninstalls need Windows). Its first run will be CI's installers job after the merge.
- Bundles and this worktree's `src-tauri/target` deleted (the disk was at 95%).
