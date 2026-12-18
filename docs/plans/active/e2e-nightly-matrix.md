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
Started 2026-12-18.
