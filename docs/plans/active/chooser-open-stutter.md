# Task 54: chooser-open-stutter

The owner's report (2026-12-04): "each time the browser file picker opens theres a notable stutter". The dialog's own log showed first-paint times in three bands about a second apart (about 440, 1400 and 2400 ms).

Branch: `claude/chooser-open-stutter`, from local `main`; `main` merged in at 28f3642.

## What the waits are (measured)
Both one-second waits are the GPU on this laptop, not hidden-page throttling and not the compositor's frame callbacks. Details, numbers and the reproduction are in `docs/decisions/2026-12-04-chooser-open-stutter-cause.md`.
- The Adreno GPU's runtime suspend (66 ms after its last use) usually takes 2 ms and sometimes exactly 1000 ms. A GPU request that arrives during a slow suspend waits for it to end.
- Wait 1: WebKit's web process opens the GPU as it starts (for the DMA-BUF renderer), before the page loads. When that lands in a slow suspend, the page starts a second late.
- Wait 2: the page's first composited frame is the next GPU use, a few hundred ms after the first, and can land in the slow suspend the first one set off.
- With the GPU out of the chooser's rendering both waits are gone, and every start is about 90 ms faster.

## Steps
1. [x] Reproduce and measure (nested niri inside Xvfb, X11, timeline marks).
2. [x] Find what each wait waits for (backtraces, a GPU probe, runs with the suspect removed).
3. [ ] Fix:
   - [ ] the chooser's webview renders without the GPU (`chooser.rs`, `lib.rs`);
   - [ ] the first listing is fetched before the first render and seeds the tab state, so the first frame shown has the folder's rows (`src/chooser/main.tsx`, `Chooser.tsx`, `state.ts`);
   - [ ] the window is shown once that render is committed.
4. [ ] Main window, new window, torn-off tab: measure in the nested niri, report.
5. [ ] Keep it from coming back:
   - [ ] the first-paint line measures the first frame GTK draws after the rows are in the page, with the phases before it;
   - [ ] a warning when it takes over a second;
   - [ ] tests: cargo (phase line), vitest (the seeded tab state, the start listing), `e2e/chooser.test.mjs` (a dialog under Xvfb paints, with rows, without a warning);
   - [ ] the hand check in `docs/testing/linux.md` (L7).
6. [ ] Remove the investigation marks (`src/chooser/timeline.ts`, `GH_T_VISIBLE`, the `TL` lines on stderr).

## Status
2026-12-04: steps 1 and 2 done and sent to the lead. WIP marks are committed (bc09bf5) and still in the tree: they come out in step 6. The fix isn't started.

## How to measure
The harness is in the session scratchpad (it may be gone after a reboot); what it does:
- `env -i` with a scratch `HOME`, `XDG_*` and `XDG_RUNTIME_DIR` (a short path: Wayland and D-Bus socket paths are capped at 108 bytes), then `dbus-run-session --config-file=` a bus config whose only `<servicedir>` is an empty scratch folder, then `xvfb-run -a`.
- Wayland: `niri -c <scratch config>` inside that Xvfb (winit's X11 backend), then the chooser with `WAYLAND_DISPLAY` set to the socket niri logs. A nested niri on the owner's screen is not a valid test bed when its window is out of view (the host gives it one frame a second), and it renders on the GPU.
- Each run: a request as JSON on stdin with `requestedMs` set to now, `setsid glasshouse --chooser`, read the first-paint line from stderr, kill the process group.
