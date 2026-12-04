# chooser-open-stutter: why the dialog stuttered, and the dialog drawn without the GPU

Date: 2026-12-04. Task: `chooser-open-stutter` (survey-3 task 54). Supersedes the "First paint" figures in `2026-11-20-file-chooser-backend.md`.

## The problem
The owner reported a noticeable stutter each time a browser opened glasshouse's file dialog. The dialog's own log put its first paint in three bands about a second apart: about 440, 1400 and 2400 ms after the portal call.

## What the waits were
Both one-second waits were the GPU, not throttled timers of a hidden page and not the compositor's frame callbacks.
- On the owner's laptop (Adreno X1-85, kernel `7.3.0-sl7`), the GPU's runtime suspend, 66 ms after its last use, usually takes 2 ms and sometimes exactly 1000 ms. A GPU request that arrives during a slow suspend waits for it to end. The kernel side is written up outside the repo, in the owner's `~/sl7-gpu-suspend-stall/`.
- **Wait 1:** WebKit's web process opens the GPU as it starts (`eglInitialize`, seen blocked inside Mesa's screen creation with gdb on two stalled starts). The UI process touched the GPU about 100 ms earlier, so the web process lands in the suspend that touch set off.
- **Wait 2:** the page's first composited frame is the next GPU use, and can land in the next slow suspend. It wasn't backtraced, but the times fit, and it never happened in 28 runs without the GPU.
- The 1.6–2.5 s "in a nested niri" in the 11-20 decision was this, plus a nested compositor the host showed at one frame a second, not the cost of a nested compositor.

## Chosen
- **The dialog draws without the GPU.** `glasshouse --chooser` sets `WEBKIT_DISABLE_DMABUF_RENDERER=1` first thing (`chooser::run`, while the process has one thread). WebKit reads it once, when it sets up the window's web process, inside Tauri's `RunEvent::Ready`. The dialog's Ready handler (`chooser::on_ready`) then takes it out of the environment, so nothing the dialog starts inherits it. A value the user set is left as it is, and `WEBKIT_DISABLE_DMABUF_RENDERER=0` keeps the GPU. The one place the variable is set and removed is `gpu_env::set_dmabuf_renderer_off` in `chooser.rs`. With it, no process of the dialog opened the GPU's render node (strace on `/dev/dri/*`), and the start was about 90 ms faster.
  - Software rendering is fast enough for the dialog: scrolling and key repeat through 10,000 files stayed under 34 ms a frame on X11 and on niri, at 1x and 2x (`docs/plans/completed/chooser-open-stutter.md` has the figures).
- **One call for the first render.** `chooser_start` replaces `chooser_request`, `home_dir` and the page's locale call. It returns the request, home, the locale, the start folder (the rule moved from `chooserLogic.ts` into `chooser.rs` `start_folder`) and, when they come within 120 ms, the start folder's rows. Slower rows (a network mount) come through `chooser_first_listing`, from the listing `chooser_start` began. The page hands either to `useTabState` as a seed (`TabSeed.listed`), so the first render has the rows and the tab neither lists again nor waits for its 60 ms debounce.
- **Shown when the rows are there.** The page calls `chooser_ready` once it has its rows and its load event has fired (WebKit draws nothing before load, so a window shown at commit sat blank about 140 ms). If that takes more than 250 ms from the page's first render, the backend shows the window anyway, so a slow folder shows the dialog with the folder loading rather than nothing. The cap is in Rust because a hidden page's timers may be throttled.
- **A first-paint line that tells the truth.** The old line was logged two frames after mount, before the listing was even asked for. Now the page sends the time of its first frame with the rows, and the backend logs at the first GTK draw of the window at or after it. The line gives each step's time from the portal call (process, window, page, rendered, shown, first draw, rows frame, drawn), whether the window was shown with the rows or at the cap, and how it was drawn. Over 1 s it's a warning, so a slow open stands out in a bug report's log. A dialog closed before that frame logs what it got to at exit.

## Measured (debug build; niri nested inside Xvfb, so the compositor is software-rendered and WebKit still reaches the real GPU through the render node; X11 is Xvfb itself; ms from the portal call to the first frame with the rows)
Before and after ran alternately, run by run, on the same machine and load (other sessions were building at the time). "Before" is the build from before the fix, whose own line was logged before its rows were drawn, so its figures are a little low.

| Setup | Folder | Before (min / median / max) | After (min / median / max) | After: rows in the first frame |
|---|---|---|---|---|
| niri | 40 files | 568 / 596 / 682 (11 runs; 1 logged nothing) | 466 / 482 / 523 (12) | 12 of 12 |
| niri | 10,000 files | 729 / 762 / 774 (10) | 554 / 594 / 633 (10) | 10 of 10 |
| X11 | 40 files | 564 / 580 / 620 (10) | 470 / 485 / 547 (10) | 10 of 10 |
| X11 | 10,000 files | 724 / 750 / 774 (10) | 561 / 594 / 625 (10) | 10 of 10 |

- None of the 84 "before" runs in two such batches hit the one-second wait; the investigation's runs, earlier the same day, had it in 7 of 20 (median 599, slow ones 1565–1601 ms). Whether the GPU's suspend is slow depends on what else is using it. The proof that the wait can't happen now is that no process of the dialog opens the render node: strace in 3 of 3 runs saw one open of `/dev/dri/card1` (mode queries, by the UI process) and none of `renderD128`, with the variable removed again at Ready.
- After the fix, the window is shown about 50 ms after the page rendered (the load event) and the rows frame is drawn 90–120 ms after that: the web process's first paint once it's told it's visible, which it doesn't do while hidden. The window is blank for that long, down from about 140 ms when it was shown at commit.
- A folder of 150,000 files (rows after 3–4 s) showed the dialog 250 ms after the page rendered, with the folder loading, and logged a warning.
- The target was under 500 ms to the rows on screen: 10 of 12 small-folder runs on niri and 6 of 10 on X11 made it in this debug build, and none of the 10,000-file ones (rendering that many rows takes about 120 ms more). A release build is faster. The owner's real session, on the real GPU, is hand check L7.12 in `docs/testing/linux.md`.

## Rejected
- **`WEBKIT_DISABLE_COMPOSITING_MODE=1`, or the app's hardware-acceleration setting** (`hardware-acceleration-policy=never` is its per-webview form): the UI and web processes still opened the render node and made about 490 GPU ioctls at start, and Wayland starts took 605–886 ms. The setting is applied after wry has made the webview, so it can't keep the GPU out of start-up either.
- **Showing the window from the start, or at commit:** 12 of 20 starts still stalled with the window visible from the start, and a window shown at commit is blank for about 120 ms, until the page can paint.
- **A warm chooser process:** it would hide the start-up cost, but costs memory all session; with the GPU out the cold start is under half a second.
- **The same change for the main window,** decided by the lead: see the follow-up below.

## Follow-up: the main window (not changed here)
The main window's start has the same wait 1 on this machine: 6 of 12 starts took 1575–1664 ms to the first frame with rows instead of 621–708, and the window is on screen and empty for that second. New windows (Ctrl+N, 443–527 ms) and tabs moved to a new window (437–624 ms) showed no wait in 12 runs each, as the process's GPU is already open. With `WEBKIT_DISABLE_DMABUF_RENDERER=1` the start took 514–545 ms in 10 of 10. The lead's ruling: don't turn the GPU off for every window, for every user, because of one kernel's suspend path; the main window is long-lived and shows previews, so it needs its own look. The hardware-acceleration setting doesn't help (above). Until then, a user who sees it can start glasshouse with `WEBKIT_DISABLE_DMABUF_RENDERER=1`.
