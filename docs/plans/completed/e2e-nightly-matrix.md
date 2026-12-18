# e2e-nightly-matrix (task 45)

The spec is "45. e2e-nightly-matrix" in `docs/plans/active/survey-3.md`, with the "Found by tasks" lines that name 45.

## Goal
A scheduled workflow, `.github/workflows/e2e-nightly.yml`, that runs the e2e suite on more systems than `e2e.yml` does. It runs nightly and by hand, never on a push or a tag, so it can't block a push or a release. Each leg may fail without failing or cancelling the others. Free runners only: GitHub's docs (checked 2026-12-18) list `ubuntu-24.04-arm`, `ubuntu-26.04`, `ubuntu-26.04-arm` and `windows-11-arm` as standard runners, free for public repos.

## Legs (first draft; the local tries decide the compositor legs)
- Linux x64 under Wayland compositors, run headless: weston, mutter (`--headless --virtual-monitor`) and kwin_wayland (`--virtual`). Whether tauri-driver works under them is the open question.
- `ubuntu-24.04-arm` (arm64 Linux, which the release ships) and `ubuntu-26.04` (the newest Ubuntu), under Xvfb as `e2e.yml` does.
- `windows-11-arm` (arm64 Windows, which the release ships), and the Windows release exe on `windows-latest` (the debug exe is a console program).
- debian:12 and Fedora containers on an x64 runner, under Xvfb.

## Steps
1. Harness: an `E2E_COMPOSITOR` option beside `E2E_WM`. It starts the named compositor headless in the scratch environment and private bus, waits for its socket, and runs the app on it with `GDK_BACKEND=wayland`. The OS clipboard helper uses wl-clipboard there. Default runs don't change.
2. Try each compositor locally: headless or inside Xvfb only, from the harness's scratch environment, never on the real screen. Write down what worked.
3. The workflow: one job per leg family, `fail-fast: false`, `continue-on-error` per leg, clear step names, artifacts always uploaded, step timeouts, no cache saves (`save-if: false`).
4. `actionlint` clean. Default `pnpm e2e` still passes here.
5. Docs: ARCHITECTURE's e2e and CI sections, a decision file, and a recommendation on making e2e blocking (in the report).

## Not in scope
`ci.yml`, `e2e.yml` and `release.yml` stay as they are (task 46 edits `release.yml`; task 26 edits the tests). Branch protection is the owner's setting.

## Status
Done 2026-12-18. The decision, with every local result, is `docs/decisions/2026-12-18-e2e-nightly-matrix-legs.md`.
- `.github/workflows/e2e-nightly.yml`: nightly (03:17 UTC) and `workflow_dispatch`; legs: wayland (weston, mutter, kwin, sway), linux (ubuntu-latest, debian-12, fedora), linux-arm64, windows (arm64-debug, x64-release). `actionlint` 1.7.12 is clean. The newest Ubuntu is `ubuntu-latest`, because that actionlint doesn't know the `ubuntu-26.04` label.
- `e2e/harness.mjs`: `E2E_COMPOSITOR` (weston on its X11 backend inside Xvfb; mutter, kwin and sway headless); `osClipboard` uses wl-clipboard there; the desktop screenshot is grim's on sway. The default run is unchanged.
- Run here after merging main: default `pnpm e2e` passed 22 of 22. The four Wayland legs, with the workflow's command on Node 22.24 and the GPU hidden, all passed (sway and kwin 20 passed, weston and mutter 19, each with the FUSE flow skipping itself inside `bwrap`).
- Not run here: everything on GitHub's runners. The first nightly run tells whether the apt package names hold on ubuntu-24.04 and ubuntu-latest, whether Fedora's WebKitWebDriver (from webkitgtk6.0) drives the 4.1 app, whether `container: ""` runs the ubuntu-latest leg on the host, the arm64 and release Windows legs, and whether kwin 5.27 on Ubuntu 24.04 takes the same options as 6.3.
- First run (50405291704): four legs failed, all from setup, now fixed (decision, "The first run"). Debian 12 and Fedora passed their tests but failed in setup-node's cache save. Ubuntu 26.04 renamed `webkit2gtk-driver` to `webkitgtk-webdriver`. Weston 13 on ubuntu-24.04 dropped the app during a tab drag, so weston moved to ubuntu-latest (weston 14).
- Follow-ups: the clipboard flow on Wayland needs its keys typed through the compositor (test code); `ci.yml`'s `backend` and `installers` jobs need `save-if` on their Rust cache; making e2e a required check is the owner's call (the decision has the record and the steps).
