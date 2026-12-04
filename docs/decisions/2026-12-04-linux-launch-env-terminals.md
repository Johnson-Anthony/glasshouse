# linux-launch-env: which terminal "Open in Terminal" starts, and how

Date: 2026-12-04. Task 37 of `docs/plans/active/survey-3.md`. Code: `src-tauri/src/commands/terminals.rs` (the table and the order), `commands/launch.rs` (`spawn_terminal`, `spawn_terminal_profile`, `external_terminals`), `commands/xdg_apps.rs` (`Terminal=true` entries), `src/dialogs/Preferences.tsx` (`ExternalTerminalRow`), `src/api.ts` (`setExternalTerminal`).

## Context
The old probe list was `$TERMINAL`, then kitty, alacritty, foot, wezterm, konsole, gnome-terminal, xfce4-terminal, x-terminal-emulator and xterm. It missed the defaults of current releases: Ptyxis (Fedora 41+, Ubuntu 25.10+), GNOME Console (`kgx`), COSMIC's, MATE's, LXQt's and others, and xdg-terminal-exec, which is how a user or desktop now says which terminal is theirs. A `$TERMINAL` with arguments (`kitty --single-instance`) didn't match a program on `PATH`, so it was skipped and some other terminal opened, with no word why. And a failure to start any terminal was swallowed by the page.

## Decisions

**One table, one row per terminal.** Each row says how the terminal takes a folder (`--working-directory=DIR`, `--workdir DIR`, or none: the process's folder), how it takes a command (bare, or after `--`, `-e` or `-x`), what it needs first (`wezterm start`, `ptyxis --new-window`), and which desktops (`XDG_CURRENT_DESKTOP` names) it belongs to. A test lists every row's arguments for a folder, a command, and both, so a new row needs its own line. Every terminal is also started in the folder, which is all a terminal that makes one window per process needs.

**Automatic order:**
1. **xdg-terminal-exec**, when installed: it knows the default the user or desktop set (GLib uses it for `Terminal=true` entries too). The command follows it bare; the terminal it starts takes the folder from the process.
2. **`$TERMINAL`**, split into words as a shell would (quotes and backslashes), so its arguments are kept and go before the folder and the command. Words the row adds anyway (`wezterm start`, a trailing `-e`) aren't repeated. A program that isn't in the table gets the folder from the process and the command after `-e`. **A `$TERMINAL` that names no program on `PATH`, or can't be split, is an error that says so**, not skipped: the user set it, and another terminal opening instead would hide the mistake.
3. **The desktop's own**: the first installed row whose desktops include a name in `XDG_CURRENT_DESKTOP`, in that variable's order (GNOME: Ptyxis, then Console, then GNOME Terminal).
4. **x-terminal-emulator** (Debian's alternative; policy says it takes `-e`).
5. **The rest of the table**, in its order.

**A Preferences choice comes before all of that.** Preferences → terminal → "external terminal" lists "automatic" (with what it picks now, or why it finds nothing) and the table's terminals that are installed. The choice is saved with the other settings (`extTerminal`) and sent with each launch command as `terminal`, so the backend keeps no state of its own. A saved terminal that's no longer installed stays on show as "(not installed)", and starting it is an error that says to pick another. Only the table's ids are accepted, so the page can't name an arbitrary program.

**Failures show.** `spawnTerminal` and `spawnTerminalProfile` now throw, and "Open in Terminal" (menu, context menu, the drawer's ↗ button) shows the error as other launch failures do.

**Not on Windows.** Windows keeps its own order (Windows Terminal, pwsh, Windows PowerShell); `external_terminals` returns an empty list there and Preferences hides the row.

## Not checked
The argument forms come from each terminal's documentation and `--help`; none of the terminals was started here except through the tests' stand-ins. Hand check L22 in `docs/testing/linux.md` covers the common ones.
