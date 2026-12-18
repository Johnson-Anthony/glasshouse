# e2e nightly matrix: which legs, and how they run

Task 45, 2026-12-18. The workflow is `.github/workflows/e2e-nightly.yml`.

## Context
`e2e.yml` runs the suite on ubuntu-22.04 (Xvfb, X11) and windows-latest (debug exe) on every push to main. Users also run glasshouse on Wayland, on arm64, on newer and other distributions, and from the Windows release exe. The survey (task 45) asked for those, in a workflow that can't block a push or a release and costs nothing.

## Decisions

### Triggers: nightly and by hand only
`schedule` (03:17 UTC) and `workflow_dispatch`. No `push`, `pull_request` or tag trigger, so the workflow can never hold up a merge or a release, whatever its legs do. `fail-fast: false` everywhere, so one leg's failure never cancels another. A failed leg shows as a failed job: no `continue-on-error`, because that would turn a real failure green and the run would stop telling the truth. GitHub turns scheduled workflows off after 60 days without repository activity; a push turns them back on.

### Runners
GitHub's runner docs (read on 2026-12-18) list these as standard runners, free and unlimited for public repositories: `ubuntu-24.04-arm`, `ubuntu-22.04-arm`, `ubuntu-26.04`, `ubuntu-26.04-arm`, `windows-11-arm`, besides the x64 ones. The pinned actionlint 1.7.12 (CI's `actionlint` job) doesn't know `ubuntu-26.04` yet, so the newest-Ubuntu leg uses `ubuntu-latest`, which is 26.04 on that date and keeps meaning "the newest" as images move. Each leg writes its OS and WebKitGTK versions to the job summary.

### One x64 Linux build, reused
`linux-x64-build` builds the debug app once on ubuntu-22.04, as `e2e.yml` and the release's Linux packages do, and passes it (with tauri-driver, in a tarball, because artifacts drop executable bits) to every x64 Linux leg. A binary built against 22.04's glibc runs on everything newer, which is how the .deb and the AppImage reach Debian 12, Fedora and newer Ubuntus. So those legs test what users run, and only one leg pays for a build. It reads `e2e.yml`'s Rust cache entry (`shared-key: e2e`) and never saves one (`save-if: false`): the repository's Actions cache is over its 10 GB limit. The other builds (arm64 Linux, both Windows legs) use no cache: there's no matching entry to read, and saving one would push older entries out.

### The legs
| Leg | Runner | Why |
|---|---|---|
| wayland (weston, mutter, kwin, sway) | ubuntu-24.04 (weston: ubuntu-latest, see "The first run"), the x64 build | The app on Wayland, which no other job covers. See "Wayland" below. |
| linux (ubuntu-latest) | ubuntu-latest (26.04) | The newest Ubuntu's WebKitGTK and GTK. |
| linux (debian-12) | debian:12 container | The oldest Debian the README's system requirements name (glibc 2.35 and up). |
| linux (fedora) | fedora:latest container | An RPM distribution with a newer WebKitGTK. Fedora ships WebKitWebDriver only in `webkitgtk6.0` (the GTK 4 build of the same release); whether it drives the 4.1 app is unverified until the first run. |
| linux-arm64 | ubuntu-24.04-arm, its own build | arm64 Linux, which the release ships. |
| windows (arm64-debug) | windows-11-arm, its own build | arm64 Windows, which the release ships; `e2e/edgedriver.ps1` already picks the arm64 driver. |
| windows (x64-release) | windows-latest, release build | The exe users run. The debug exe is a console program, so child processes and the cold start differ (survey-3 "Found by tasks"). `release.yml` runs a short flow on the installed release app at a tag (task 46); this leg runs the whole suite on a release exe every night. |

The containers run as root without user namespaces, so WebKit's bubblewrap sandbox can't start there; those two legs set `WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS=1`. They have no FUSE, so the devices flow skips itself with a note. The new legs don't set `E2E_NEED_FUSE`: `e2e.yml` already makes FUSE a must on 22.04, and here a missing FUSE should be a note, not a red leg.

### Wayland
The harness got `E2E_COMPOSITOR` (see ARCHITECTURE's e2e section): the compositor starts in the scratch environment on a private bus, and the app gets `GDK_BACKEND=wayland` and no `DISPLAY`, so a pass can't come from an X11 fallback (the app's log says `unknown desktop (wayland)`). Tried on this machine (Debian 13 arm64, WebKitGTK 2.54.0) on 2026-12-18, with weston 14.0.2, mutter 48.7, kwin 6.3.6 and sway 1.10.1, each started from the scratch environment with the GPU's device nodes hidden (`bwrap --tmpfs /dev/dri`; headless mutter opened the render node otherwise, and CI runners have no GPU):
- **tauri-driver and WebKitWebDriver work on all four.** Sessions start, scripts run, screenshots work, WebDriver's keys and pointer actions reach the app, new windows and tab tear-off work, F11 full screen works (a compositor is a window manager), and an app the user starts gets an `XDG_ACTIVATION_TOKEN` wherever the compositor has xdg-activation.
- **weston's headless backend has no seat** (no `wl_seat` global). GTK logged about a thousand `gdk_seat_get_keyboard` criticals and the app died on the first Ctrl+C. So weston runs on its X11 backend instead, in a window on the run's Xvfb display, which gives it Xvfb's keyboard and pointer. Weston has no xdg-activation, so the startup-ID flow can't pass there.
- **The OS clipboard flow can't pass on Wayland as the suite drives it.** A Wayland client may set the clipboard only with the serial of an input event the compositor sent it, and only while it has keyboard focus. WebDriver's keys are made inside the app's process and never pass through the compositor. On sway and mutter (no keyboard on the headless seat) and weston, the first Copy never reached the clipboard. On kwin, whose seat has a keyboard, Copy and Cut worked until wl-copy (another client) took the clipboard; after that the app's Cut was refused, which also broke later flows that cut and paste. A plain GTK 3 window setting the clipboard on a timer confirmed it (`wl-paste` saw nothing on sway, the text on kwin). Giving sway a virtual keyboard with `wtype` made it worse: wtype's keymap holds only the keys it types, and GTK maps WebDriver's keys through the seat's keymap, so every typed key broke.
- **mutter has no data-control protocol**, so `wl-copy` can't fill the clipboard there; flow 8 does that at its very end.
- **Results**, with the workflow's own command (Node 22.24, `--test-skip-pattern`) on this branch after merging main on 2026-12-18 (FUSE can't mount inside `bwrap`, so the devices flow skipped itself in every run; on the runners it runs):
  - sway and kwin: 21 tests run, 20 passed, and the FUSE flow skipped itself.
  - weston (X11 backend) and mutter: 20 tests run, 19 passed, and the FUSE flow skipped itself.
  - The default `pnpm e2e` (Xvfb, X11, no `bwrap`): 22 of 22 passed, the FUSE flow included.
  - Before main's merge of task 26's first part ("every e2e flow starts from a known state; a key after a click waits for the row to be selected"), sway failed 2 runs of 2 with the clipboard flow skipped: flow 6's F2 opened Rename for the wrong row, and every later flow failed behind the open dialog. With the clipboard flow run first (no skip), the same flows passed. That is most likely the click-then-key race task 26 fixed, which sway's timing hit every time.

So each Wayland leg skips (Node 22's `--test-skip-pattern`, listed in the job summary) the flows that can't pass there: the clipboard flow on all four, the startup ID on weston, flow 8 on mutter. Everything else must pass. Skipping beats letting them fail every night: a leg that's always red gets ignored, and on kwin the clipboard failure also broke the flows after it. To prove the clipboard on Wayland, a test would type its Ctrl+C, Ctrl+X and Ctrl+V through the compositor (a virtual keyboard with a full keymap, or the compositor's own input injection); that's a follow-up for the test code, not this workflow.

The default `pnpm e2e` (Xvfb, X11) doesn't change: the option is off unless set.

### The first run (run 50405291704, 2026-12-18, main at c29f679)
Seven legs passed: linux-x64-build, linux-arm64, both Windows legs, and wayland on sway, mutter and kwin. Four failed, none for a reason in the app:
- **linux (debian-12) and linux (fedora):** the suite passed (22 tests: 21 passed, the FUSE flow skipped itself; WebKitGTK 2.50.6 on Debian 12, 2.54.5 on Fedora 45, whose WebKitWebDriver from `webkitgtk6.0` drove the 4.1 app). The job then failed in setup-node's post step: setup-node v5 turns on a pnpm cache from package.json's `packageManager`, and in the container its save found no store to save ("Path Validation Error"). These legs install nothing, so the two jobs that don't run `pnpm install` now set `package-manager-cache: false`.
- **linux (ubuntu-latest):** apt had no `webkit2gtk-driver`. Ubuntu 26.04 renamed it `webkitgtk-webdriver` (same source and version as `libwebkit2gtk-4.1-0`, 2.52.6, checked in an ubuntu:26.04 container). The install steps now take `webkit2gtk-driver` when apt has a candidate for it and `webkitgtk-webdriver` otherwise.
- **wayland (weston):** weston 13.0.0 (Ubuntu 24.04) logged "Detected an unmapped surface or view in the layer list, which should not occur" during split view's tab drag (which starts a Wayland drag-and-drop; weston also logged the missing `dnd-move` cursors), and a second later the app lost its connection ("Error reading events from display: Broken pipe"), so every later flow failed. Weston 14.0.2 passed the same flows here, so the weston leg moved to ubuntu-latest, which has 14.0.2. This is a weston 13 bug as far as the evidence goes; it wasn't reproduced here, since the app would have to be built inside an Ubuntu 24.04 container.

### Making e2e blocking: a recommendation, not a change
This task changes no repository settings. The record on 2026-12-18:
- `e2e.yml` has run on main since 2026-11-20. From the end of its bring-up (11-20 12:43) to 12-04, 33 runs finished. The Linux leg passed in all 33. The Windows leg failed 3 times: the clipboard flow (11-23, 12-04), the menu-items flow (12-04 twice), and on 12-04 also thumbnails and folder size. Task 26 is fixing those waits.
- No e2e run happened between 12-04 and 12-18, so there are no two calendar weeks of green runs yet.
- main has no branch protection and no rulesets. `e2e.yml` runs only on pushes to main, so it can't be a required check for pull requests as it stands. Changes reach main as local merges pushed by the lead, which `merge-checks.sh` already runs e2e for before the push.

What the owner would change, when ready: add `pull_request` to `e2e.yml`'s triggers (a code change), then add a ruleset on main that requires the `smoke (ubuntu-22.04)` check, and `smoke (windows-latest)` once it has two green weeks after task 26. A required check also rejects direct pushes of commits that haven't passed it, so the owner would list themself as a bypass actor or move merges to pull requests. The Linux leg's record justifies requiring it now; the Windows leg's doesn't yet. The nightly workflow stays non-blocking: it runs after the fact, not on a commit, and none of its legs has a record yet. A leg that stays green for a few weeks can move into `e2e.yml`.

## Not done
- `ci.yml`'s `backend` and `installers` jobs still save cache entries from every branch and pull request (no `save-if`). On 2026-12-18 the repository's cache held 10.5 GB in 13 entries, and 5.8 GB of it came from two Dependabot pull requests (`refs/pull/21` and `22`). Adding `save-if: ${{ github.ref == 'refs/heads/main' }}` to those two jobs' `rust-cache` steps is a one-line change each, left out because this task doesn't edit `ci.yml`.
- macOS isn't a goal (survey-3 D6).
