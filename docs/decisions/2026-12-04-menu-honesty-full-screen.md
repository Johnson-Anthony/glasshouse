# menu-honesty: full screen that is real, and a window quit full screen

Date: 2026-12-04. Task 16 of `docs/plans/active/survey-2.md`. Code: `src-tauri/src/fullscreen.rs`, `src/api.ts` (`onWinShape`, `winSetFullscreen`, `winToggleFullscreen`), `src/useLook.ts` (`data-fullscreen`), `src/components.tsx` (the title bar's `.fs-exit`), `src/keymap.ts` (F11), `e2e/smoke.test.mjs` flow 9.

## Context
View → Full Screen and F11 only maximised the window. The lead decided on 2026-11-23 that they should be real full screen.

## Decisions

**Rust commands, not the JS window API.** `set_fullscreen(on)` and `is_fullscreen()` (in the `settings` permission group; `capabilities/default.json` is unchanged). On Linux tao's `is_fullscreen` returns what the app last asked for, not what the window is: a window manager that refused, or a window the desktop's own shortcut took out of full screen, would still say yes. `is_fullscreen_now` reads the GDK window state there. On Windows and elsewhere it's tao's answer.

**What the page shows comes from the window.** `onWinShape` asks `is_fullscreen` at start, after every resize, right after a request and again 400 ms later (a window manager takes a moment). `useLook` sets `html[data-fullscreen]` beside `data-maximized`; the menu's ✓ and the title bar's "exit full screen" button follow it. F11 toggles the other of what the window is now, so it can't get out of step.

**A mouse way out, always.** Full screen has no desktop title bar, and the app's window controls can be hidden (Preferences), so the title bar shows "exit full screen" while full screen, whatever the controls style. Escape is left alone: it already closes dialogs, menus, Quick Look and the filter, and taking it for full screen would make one Escape do two things.

**F11 works everywhere in the window**, text fields and the terminal included (xterm lets F11 through), as in browsers and other file managers.

**A window quit while full screen comes back at its earlier size.** The window-state plugin saves each window's size on every resize, the one into full screen too, and once more at exit, so a window quit full screen came back as large as the screen. Its cache is private, so `fullscreen.rs` works on its file:
- going full screen through the app, it has the plugin save first (the window as it was) and keeps that window's entry;
- at exit, after the plugin's last write (plugins hear `RunEvent::Exit` before the app's own handler), it writes the kept entries back for windows still full screen, or closed while full screen;
- a window made later in the same run with the label of one closed full screen would start from the plugin's cache (the screen's size); `reopened` gives it the kept size and place (a torn-off tab's own size stays).
- A window that left full screen is forgotten (`step`): the plugin follows it again.

The window doesn't reopen full screen: the plugin's `FULLSCREEN` flag stays off, as it was (a window opening over everything is a surprise after a restart).

## Not covered: full screen by the window manager's own shortcut
GNOME, Plasma and X11 window managers can make any window full screen (a shortcut, or the window menu). The app hears of that only through the resize that comes with it, after the plugin has already cached the screen's size, so there's no earlier entry to keep. The page follows it (the ✓, the exit button, F11 leaves it), but a window quit in that state opens at the screen's size next time (not full screen, and it can be resized). Covering it would mean keeping every window's last windowed size beside the plugin, on every resize and move, which is a second copy of the plugin's work for a rare case. Left as a known limit; hand check L23.5. Windows has no such shortcut for ordinary windows.

## Testing
- `fullscreen.rs` unit tests: the kept entry put back over what the plugin wrote at exit, a maximized window, the follow-up steps, an entry's geometry, files that aren't the plugin's.
- e2e flow 9: F11, the ✓, the window the size of the screen, and `.fs-exit` back to the earlier size. Only a window manager makes a window full screen. Xvfb alone (CI) has none: there the test checks the window doesn't claim to be full screen, notes it, and takes the request back. `E2E_WM=marco pnpm e2e` starts one on the test display; it passed that way on 2026-12-04.
- Quitting while full screen, and the WM shortcut: hand checks L23.4, L23.5 and W22.3.
