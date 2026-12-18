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
| wayland (weston-x11, mutter, kwin, sway) | ubuntu-24.04, the x64 build | The app on Wayland, which no other job covers. See "Wayland" below. |
| linux (ubuntu-latest) | ubuntu-latest (26.04) | The newest Ubuntu's WebKitGTK and GTK. |
| linux (debian-12) | debian:12 container | The oldest Debian the README's system requirements name (glibc 2.35 and up). |
| linux (fedora) | fedora:latest container | An RPM distribution with a newer WebKitGTK. Fedora ships WebKitWebDriver only in `webkitgtk6.0` (the GTK 4 build of the same release); whether it drives the 4.1 app is unverified until the first run. |
| linux-arm64 | ubuntu-24.04-arm, its own build | arm64 Linux, which the release ships. |
| windows (arm64-debug) | windows-11-arm, its own build | arm64 Windows, which the release ships; `e2e/edgedriver.ps1` already picks the arm64 driver. |
| windows (x64-release) | windows-latest, release build | The exe users run. The debug exe is a console program, so child processes and the cold start differ (survey-3 "Found by tasks"). |

The containers run as root without user namespaces, so WebKit's bubblewrap sandbox can't start there; those two legs set `WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS=1`. They have no FUSE, so the devices flow skips itself with a note. The new legs don't set `E2E_NEED_FUSE`: `e2e.yml` already makes FUSE a must on 22.04, and here a missing FUSE should be a note, not a red leg.

### Wayland
RESULTS-PLACEHOLDER

## Not done
- `ci.yml`'s `backend` and `installers` jobs still save cache entries from every branch and pull request (no `save-if`); that's the main reason the cache is over its limit. Adding `save-if: ${{ github.ref == 'refs/heads/main' }}` there is a one-line change per job, left out because this task doesn't edit `ci.yml`.
- macOS isn't a goal (survey-3 D6).
