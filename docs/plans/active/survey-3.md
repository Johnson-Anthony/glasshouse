# Third survey: consumer readiness (2026-11-20)

The user wants glasshouse to be a production app for anyone, not a tool tuned to the one machine it's built on (arm64 Debian 13, niri, WebKitGTK 4.1). On Windows, CI compiles it and runs the Rust unit tests, but no window has ever opened there. Three read-only agents surveyed it on 2026-11-20:
- assumptions tied to the platform, desktop, filesystem or locale (18 findings);
- consumer readiness, from install to uninstall (14 findings);
- what end-to-end testing on Windows and other Linux desktops would take.

Nothing here repeats `survey-2.md` or its tasks 30–31 (folder handler, file chooser), which stay in that file. File references are as of `07e7f03`. The agents read code but ran nothing; claims about Windows behavior are unverified until task 32's CI job runs.

The scan for the user's own paths and names found none in app code. The gaps are tools, environment, filesystems, defaults and polish.

## Status
| # | Task | Area | Size | Status |
|---|---|---|---|---|
| **Wave 7a: see it run, and make failures reportable** |||||
| 32 | e2e-smoke | CI + test code | S–M | merged (`gifted-bun-817ccd`, 11-20) |
| 33 | diagnostics-and-errors | both | M | merged 11-20 (`claude/unruffled-pascal-d0c30d`; plan in `docs/plans/completed/diagnostics-and-errors.md`, with the errors left as plain text) |
| 34 | windows-paths | Rust + a little frontend | M | merged 11-23 (`claude/windows-paths`; plan in `docs/plans/completed/windows-paths.md`) |
| 35 | release-identity | Rust + config + CI | M | merged 11-20 (`claude/stoic-hermann-165fd0`; Tauri rejects `_`, so the id is `io.github.johnson-anthony.glasshouse`, with `johnson_anthony` only in D-Bus interface names and paths; `docs/decisions/2026-11-20-release-identity-id-form.md`) |
| **Wave 7b: works like other file managers** |||||
| 36 | os-clipboard | both | M–L | merged 11-23 (`claude/os-clipboard`; plan in `docs/plans/completed/os-clipboard.md`) |
| 37 | linux-launch-env | Rust + CI | M | merged 12-04 (`claude/linux-launch-env`; plan in `docs/plans/completed/linux-launch-env.md`; notes for task 49 below) |
| 38 | a11y | frontend | M–L | merged 11-23 (`claude/a11y`; plan in `docs/plans/completed/a11y.md`; the rest is task 53) |
| 39 | locale-and-names | frontend (+ a little Rust) | S–M | merged 12-04 (`claude/locale-and-names`; plan in `docs/plans/completed/locale-and-names.md`) |
| 40 | first-run-defaults | frontend | S–M | merged 11-20 (`claude/nice-ishizaka-1d4fec`; plan in `docs/plans/completed/first-run-defaults.md`) |
| 47 | themes-and-cosmetics | frontend | L | merged 11-20 (`claude/elegant-euler-fb95a5`; plan in `docs/plans/completed/themes-and-cosmetics.md`) |
| 48 | updater | both + CI | M | merged 11-20 (`claude/eloquent-chebyshev-4e12bf`; plan in `docs/plans/completed/updater.md`; releases wait for the two signing secrets) |
| **Wave 7c: devices, transfers, docs** |||||
| 41 | devices | both | M–L | merged 12-04 (`claude/devices`; plan in `docs/plans/completed/devices.md`) |
| 42 | transfers-and-cloud | both | M | merged 12-04 (`claude/transfers-and-cloud`; plan in `docs/plans/completed/transfers-and-cloud.md`; notes for tasks 25, 51 and 55 in its decision files) |
| 43 | docs-and-community | docs + repo files | S–M | merged 11-20 (`claude/elegant-jemison-47aa69`; plan in `docs/plans/completed/docs-and-community.md`) |
| **Wave 7d: more testing** |||||
| 44 | e2e-core-flows | test code | M | after 32 |
| 45 | e2e-nightly-matrix | CI | S–M | running (12-18, release push) |
| 46 | release-smoke | CI + docs | M | running (12-18, release push) |
| 49 | appimage-menu-entry | both | M | merged 12-18 (`claude/appimage-menu-entry`; plan in `docs/plans/completed/appimage-menu-entry.md`) |
| 50 | split-and-tear-off | both | L | merged 11-21: phase 1 split view (11-20), phase 2 one process with many windows, phase 3 tear-off (user request 11-20: "split view for tabs" and dragging tabs into their own window "like you can with browsers"; one process with many windows, in three phases) |
| 51 | thumbnails | both | M | merged 12-04 (`claude/thumbnails`; plan in `docs/plans/completed/thumbnails.md`) |
| 52 | small-fixes | both | S | running (12-04, release push; 11-23: the long-path overflow and the screen-edge drag handoff from Found by tasks) |
| 53 | a11y-rest | frontend | M | merged 12-04 (`claude/a11y-rest`; plan in `docs/plans/completed/a11y-rest.md`) |
| 54 | chooser-open-stutter | both | S–M | merged 12-04 (`claude/chooser-open-stutter`; plan in `docs/plans/completed/chooser-open-stutter.md`; the owner's report) |
| 55 | archive-open | both | M–L | merged 12-04 (`claude/archive-open`; plan in `docs/plans/completed/archive-open.md`; the owner's report) |

Run at most two Rust tasks at once (RAM). Tasks 33, 34, 36 and 37 all touch `src-tauri/src/commands/`, so keep diffs narrow.

## Owner decisions
- **D1. Windows code signing.** *Decided 11-20: skip for now.* The README explains the SmartScreen warning (task 43). Unsigned installers trip SmartScreen, and the MSI's UAC prompt says "Unknown publisher". Options:
  - SignPath Foundation: free for open source, needs an application.
  - Azure Artifact Signing: paid; sign-up for individuals is limited to some countries (unverified).
  - A standard OV certificate.
- **D2. Updates.** *Decided 11-20: add it* (task 48), off until the user turns it on; Check for Updates is a manual check. There's no updater, and `release.yml:134` has `includeUpdaterJson: false`. Check for Updates only opens the Releases page (`handlers/misc.ts:243-247`). Adding `tauri-plugin-updater` (with a free minisign key) means the app's first network call. Choose between opt-in, ask on first run, or none.
- **D3. App identity.** *Decided 11-20: fix it now, while the owner is the only user* (task 35). New identifier `io.github.johnson_anthony.glasshouse`: the user's GitHub Pages domain reversed, with `_` for the hyphen, because D-Bus interface names can't contain `-`. The name is lowercase "glasshouse" everywhere, with a migration of the old data.
  - **Identifier:** `sh.glasshouse.viles` is left over from the scaffold (`8abaa0c`). Changing it later abandons everyone's settings, tags and pins unless the data is migrated.
  - **Name:** the product is called "glasshouse" in tauri.conf.json but "Glasshouse" in About. Pick one.
  - **Pin the MSI upgrade code now** whatever is chosen (task 35). Tauri derives it from the name, so a rename means duplicate installs.
- **D4. Look and defaults.** *Decided 11-20: one agent expands the themes and cosmetic options massively* (task 47). The remaining defaults are task 40.
  - Add a light theme and make "System" the default (today every theme is dark, and the default is gruvbox-dark in a monospace Nerd Font).
  - Windows-style window controls on the right, which also brings Snap Layouts, or keep the macOS-style dots.
  - How lean the status bar is by default.
- **D5. Translation.** *Decided 11-20: skip.* Labels route commands (ARCHITECTURE.md), so translating needs stable command IDs plus a string table: an L task. Is it a goal?
- **D6. macOS** *Decided 11-20: skip; not a goal for now.* (already an open question in the SPEC). Cheap fixes exist, but are they wanted?
- **D7. Repo settings.** *Done 11-20: private vulnerability reporting is on.* Dependabot alerts are still open. Private vulnerability reporting, plus the Dependabot alerts that are still open.

## 32. e2e-smoke (CI + test code, S–M)
The first look at the real app on Windows. Use Tauri's `tauri-driver` 2.1.0 (pin it; it needs Rust 1.90+) with a small W3C WebDriver client of our own in `e2e/` (`node:test`, no new dependencies, like `capture.mjs`'s CDP client). It drives WebKitWebDriver on Linux and msedgedriver on Windows. The app needs no changes: `tauri-driver` sets `TAURI_WEBVIEW_AUTOMATION=true`, which wry reads at runtime.
- **The job:** `e2e.yml`, run on pushes to main and `workflow_dispatch`, not blocking at first. It doesn't run on PRs from task branches; the lead watches the first runs after the merge.
  - **Linux:** `ubuntu-22.04` with `webkit2gtk-driver`, under `xvfb-run -s "-screen 0 1920x1080x24"`, with a scratch HOME and XDG dirs.
  - **Windows:** `windows-latest`. Run `tauri-driver --native-driver "$env:EDGEWEBDRIVER\msedgedriver.exe"`, but first compare that driver's version with the WebView2 runtime's (registry `pv`); a mismatch hangs the suite.
  - **Build:** `pnpm tauri build --debug --no-bundle`.
  - **Limits:** `timeout-minutes: 25` and a deadline on session creation.
- **Flow 1:** the window renders with no uncaught errors, a fixture folder lists, and the sidebar shows drives and known folders.
- **Artifacts, always:** a webview screenshot, a full-desktop screenshot, the app's stderr, and on Windows `query user` and the screen resolution.
- **Locally:** it needs `webkit2gtk-driver` (apt) and `tauri-driver` (`cargo install`). Both are installs the user approves. Xvfb is already installed.
- **Watch for:**
  - the windows-latest D: drive turning ReFS on 2026-11-30;
  - the repo's Actions cache, already 11.75 GB against the 10 GB limit (`save-if: main`, one shared key per OS);
  - WebKitGTK drawing blank without a GPU (`WEBKIT_DISABLE_DMABUF_RENDERER=1`; unverified).
- Refs: https://v2.tauri.app/develop/tests/webdriver/ and its `ci/` page.

## 33. diagnostics-and-errors (both, M)
- **Silent failures:**
  - `src/main.tsx:7-11` has no error boundary, so one render exception blanks the window.
  - `Cargo.toml:102` sets `panic = "abort"` with no panic hook.
  - On Windows, `windows_subsystem = "windows"` sends stderr nowhere. All backend logging is 13 `eprintln!` calls.
  - `lib.rs:120` ends startup with `.expect(…)`, so a missing WebView2 just closes the app.
- **Add:**
  - an error boundary with Reload and Open Log Folder;
  - `tauri-plugin-log` writing to the app's log folder (a lockfile change, so run `pnpm notices`);
  - a panic hook that logs before the abort;
  - a native message box when startup fails;
  - Help → Open Log Folder.
- **Developer-style errors:**
  - Function-name prefixes: `read_dir({}): {}` (`listing.rs:71`, shown as is at `components.tsx:980`), `move_to_trash(` (`fs_ops.rs:591`), `set_permissions(` (`:787`) and `openpty:` (`pty.rs:148`).
  - 52 bare `map_err(|e| e.to_string())`, and 28 alerts that show the raw error.
  - An alert titled "error" (`App.tsx:907-910`) and a `— not yet wired` toast (`:902`).
  - "…not found on PATH (tried 7z, 7zz…)" (`launch.rs:302`).
- **Fix:** a structured backend error (kind, path, detail), shown as a plain sentence with the raw detail under "Show details".
- **Report Bug…** opens a blank issue (`misc.ts:250`). Pre-fill the version, OS and desktop.

## 34. windows-paths (Rust + a little frontend, M)
- **Listings return canonical paths.** `listing.rs:69` runs every path through `dunce::canonicalize`, and `paths.ts` has no `\\?\` handling.
  - On Windows, a mapped `Z:` drive turns into `\\?\UNC\server\share\…` (breadcrumbs show `?` and `UNC`, and tags, pins and recents get keyed differently), and subst drives and junctions jump to their targets.
  - On Linux, Fedora Atomic's `/home` → `/var/home` makes child folders open as `/var/home/…`, and the tree stops following (`Sidebar.tsx:330`).
  - Fix: build entry paths from the requested path, canonicalize only for the git lookup, and add a frontend guard that strips `\\?\`.
- **Long paths:** plain wide strings go to `MoveFileExW` (`fs_ops.rs:109`), `CopyFileW` (`:390`) and `ReplaceFileW` (`replace.rs:505`), and there's no `longPathAware` manifest. Add a `to_verbatim()` helper for every raw Win32 call, plus a custom manifest (`longPathAware`, `supportedOS`) through `WindowsAttributes::app_manifest`.
- **Name rules:** `names.ts:42-44` refuses only `/` and `\`.
  - On Windows: `a:b` creates an alternate data stream, `notes.` loses its dot, and CON or NUL give cryptic errors.
  - Fix: per-platform rules in `nameProblem` and Bulk Rename. On Linux, also apply them for FAT, exFAT and SMB targets, using `path_fs_type`.
- **Tool lookup and defaults:**
  - 7-Zip is found on PATH only (`archive.rs:354-359`), and its installer doesn't add itself there. Also check `HKLM\SOFTWARE\7-Zip` → `Path` and `%ProgramFiles%\7-Zip`.
  - The default shell probes bash.exe first (`profiles.rs:155-161`), which is WSL's launcher. Put PowerShell first and offer cmd.
  - Dotfiles are hidden on Windows (`listing.rs:153`); show them, as Explorer does.
  - `explorer /select,` (`launch.rs:39`) breaks on commas. Use SHOpenFolderAndSelectItems.
- **Tests:** tool-dependent Rust tests return early and pass (`archive_tests.rs:47-48`, `:91-92`; `git_tests.rs:162`); make them fail on CI when the tool is missing. Add Windows tests for verbatim and UNC listing paths, long-path rename and copy, and reserved names.

## 35. release-identity (config + CI, S–M; coordinate with task 30's bundle edits)
- **Pin the MSI upgrade code** now (`tauri inspect wix-upgrade-code`).
- **Fill in the bundle metadata** (`tauri.conf.json:31-44`): publisher, copyright, homepage, category, short description and the NSIS `installMode`.
- **The two Windows installers:** the README should recommend the setup.exe (per user) to consumers and label the MSI (per machine) for IT.
- **NSIS leaves its install-folder key behind:** a silent NSIS uninstall without "Delete application data" keeps `HKCU\Software\glasshouse\glasshouse`. Tauri's MSI then reads that key for its own INSTALLDIR (main.wxs `PrevInstallDirNoName`), so someone who switches from the setup.exe to the MSI gets a per-machine install in `%LOCALAPPDATA%` (seen in CI's installers job on 11-20; clearing the key fixed the MSI round in 3d70a30). Decide whether the NSIS uninstaller should always clear that key (an uninstaller hook) and list what each uninstaller leaves.
- **Linux packaging:**
  - With no `category`, the desktop entry gets an empty `Categories=` (unverified).
  - The .deb should Recommend `git`, `7zip` and `xdg-utils`.
  - The AppImage has no desktop integration or update information.
- **Release assets:** add a SHA256SUMS file and `actions/attest-build-provenance`, and a Windows ARM64 build (`windows-11-arm` runners are free for public repos).
- **User data in three places:** remotes are in `~/.glasshouse/remotes.json` (`App.tsx:526,549`), pins and tags in the config folder, and settings and tabs in localStorage. Move remotes into the config folder, with migration.
- **Unused plugins:** `lib.rs:28-30` registers the fs, os and shell plugins, and `capabilities/default.json:19-22` grants them, but the frontend uses only the dialog plugin. Drop them, then run `pnpm notices`.
- **The identity change (D3):**
  - **Rename:** `identifier` becomes `io.github.johnson_anthony.glasshouse` everywhere it's used: tauri.conf.json, `APP_ID` in `commands/integration_xdg.rs`, `CONTROL_IFACE` and the `#[zbus::interface]` name in `resident.rs`, and anything task 31 adds, plus docs/INTEGRATION.md and ARCHITECTURE.md. Keep the product name lowercase "glasshouse" everywhere, About included.
  - **Publisher:** set `publisher` explicitly (the LICENSE holder, Anthony Johnson), because Tauri otherwise takes the identifier's second part ("github") as the manufacturer. Update `scripts/installers-check.ps1`'s `HKCU:\Software\<manufacturer>\<product>` path to match.
  - **Migration:** on first start, if the new config and data folders don't exist but the old `sh.glasshouse.viles` ones do, move or copy them. That covers pins, tags, recents, window state, `integration.json`, and the webview's localStorage (settings, tabs; on Linux under `~/.local/share/<identifier>`, on Windows under EBWebView in `%LOCALAPPDATA%\<identifier>`). Unit-test it on scratch folders. The owner's own session runs the integration from the old binary path, so `glasshouse --integration-off` then `--integration-on` after the switch (the lead does this).
  - **Upgrade code:** pin the MSI upgrade code to the one the current name derives, so existing MSI installs upgrade in place.

## 36. os-clipboard (both, M–L)
Copy in glasshouse then Paste in Explorer, Nautilus, Dolphin, a mail or chat app does nothing, nor does the reverse, nor does it work between two glasshouse windows (one process each). The clipboard lives only in the app (`commandState.ts:26`), and Copy Path just logs when the webview refuses the write (`handlers/tools.ts:35-44`).
- **Write the native formats:**
  - Windows: CF_HDROP plus Preferred DropEffect.
  - Linux: `text/uri-list`, `x-special/gnome-copied-files` (GNOME, Caja, Nemo, Thunar) and `application/x-kde-cutselection`, through gtk.
- **On Paste,** read the same formats, so files copied in other apps paste in glasshouse.
- **Copy Path** uses the native clipboard too.

## 37. linux-launch-env (Rust + CI, M)
- **The AppImage forces X11 and leaks its environment.**
  - Tauri's linuxdeploy-plugin-gtk hook exports `GDK_BACKEND=x11`. It also sets `GTK_THEME`, `GTK_PATH`, `GTK_EXE_PREFIX`, `GTK_IM_MODULE_FILE`, `GDK_PIXBUF_MODULE_FILE`, `GIO_EXTRA_MODULES` and `GSETTINGS_SCHEMA_DIR`, and prepends `$APPDIR` to `XDG_DATA_DIRS`.
  - Every child inherits them: Open With apps, xdg-open, terminals, git, the drawer's shells.
  - Fix: patch the hook in `release.yml` (Tauri's documented cached-script workaround), plus one `child_env()` used by every spawn and by the pty, which drops these variables when `$APPIMAGE` is set.
- **Terminal detection misses current defaults.** The probe list (`launch.rs:115-125`) has no ptyxis (Fedora 41+, Ubuntu 25.10+), kgx, xdg-terminal-exec, mate-terminal, qterminal, lxterminal, tilix or cosmic-term. A `$TERMINAL` with arguments is skipped silently.
  - Fix, in order: xdg-terminal-exec, then `$TERMINAL` split into words, then a default for `XDG_CURRENT_DESKTOP`, then x-terminal-emulator, then the rest. Add a Preferences choice.
- **The embedded terminal has no TERM** when the app is launched from a menu (`pty.rs:102`). Set `TERM=xterm-256color`, `COLORTERM=truecolor` and `TERM_PROGRAM`.
- **Open With** ignores `OnlyShowIn`/`NotShowIn` (`xdg_apps.rs` `parse_entry`).
- **Activation:** apps glasshouse launches get no `XDG_ACTIVATION_TOKEN`, so they may open unfocused on GNOME or KDE Wayland. Task 30 handles activation in the other direction; reuse its code.
- **macOS (D6):** if wanted, `open`, `open -R` and `open -a Terminal` instead of xdg-open (`launch.rs:27,89`, `open_with.rs:58`).

## 38. a11y (frontend, M–L)
- **File list:** rows are bare `<div>`s with no role or `aria-selected` (`components.tsx:336-343`). DOM focus stays on the `<section>`, with no `aria-activedescendant`. Use listbox or grid semantics.
- **Column headers:** `<div onClick>`, not focusable and without `aria-sort` (`:951-958`).
- **Controls that aren't buttons:**
  - tabs and their close buttons are `div`/`span` (`:46-61`);
  - the window controls are 12px `<span>`s with only a `title` (`:40-42`);
  - the Inspector's edit/apply links are `<span role="button">` with no `tabIndex` (`Inspector.tsx:116-120,178`).
- **Dialogs and toasts:** DialogHost and About have no `role="dialog"` or `aria-modal`. Use one shared dialog wrapper, and a polite live region for toasts.
- **Contrast and motion:** `--fg-3` is 2.7–3.4:1 in every theme (WCAG AA needs 4.5:1). Add `prefers-reduced-motion` and `forced-colors` (Windows High Contrast) support.

## 39. locale-and-names (frontend, S–M)
- **Sorting:** names sort neither naturally nor by locale (`viewRows.ts:76,95,106`; `listing.rs:132` uses `to_ascii_lowercase`). Use one `Intl.Collator(undefined, {numeric: true, sensitivity: "base"})` (`menuNav.ts:79` already builds one), benchmarked with `viewRows.bench.ts` at 100k rows.
- **Formatting:**
  - There are four size formatters; `App.tsx:340-349` gives "5.2 K" but "52.0K". Use one `Intl` formatter.
  - The file list shows dates as fixed `YYYY-MM-DD HH:MM`; use locale dates.
  - Use `PluralRules` for the 47 "item(s)" strings.
- **Shortcuts on other keyboard layouts:** `keymap.ts:55,64-65` match `e.key`, so Ctrl+` (a dead key on German, French and Nordic layouts) and Ctrl+[ / Ctrl+] (AltGr there) fail. Match punctuation on `e.code`.
- **Bidi spoofing:** U+202E makes `invoice‮txt.exe` show as `invoiceexe.txt`. Isolate name cells (`<bdi>` or `unicode-bidi: isolate`) and make bidi controls visible.
- **Shred:** "random bytes" (`misc.ts:329`) is wrong, since `fs_ops.rs:907` writes fixed patterns, and overwriting doesn't reach old data on SSDs, btrfs, ZFS or NTFS with shadow copies. Fix the wording, or hide Shred on copy-on-write filesystems. This also belongs to task 16's honesty list; do it here.
- **D5** (a string table) is out of scope.
- **Decided by the lead on 2026-11-23:** dates, numbers and the sort follow the system's regional format (`LC_TIME`, `LC_NUMERIC`, `LC_COLLATE` on Linux; `GetUserDefaultLocaleName` on Windows), not the UI language, through a small backend command, because an English UI with a non-US region is common and today's ISO dates are at least unambiguous. A setting keeps ISO dates for those who want them; with no usable locale (`C`, `POSIX`) dates stay ISO.
- **Decided by the lead on 2026-12-04:** a size's multiple matches its unit name: 1000 everywhere except Windows, which keeps 1024 as Explorer does. KiB was not an option, since Intl has no such unit to localize.

## 40. first-run-defaults (frontend, S–M; after 47)
The theme, font and window-control items moved to task 47.
- **Status bar:** a lean default (items, selection, free space), with cpu, mem, net, uptime and the clock opt-in. Remove the fake `i/o ▁▂▃▅▂▁` graph (`components.tsx:1110`), and stop the 2 s polling while it's hidden (`:1057`).
- **First run:**
  - Seed the pins with the known folders. Today the sidebar says "no pins yet" (`Sidebar.tsx:747`).
  - Read GTK bookmarks, KDE places and Quick Access.
  - The 1400×900 window (`tauri.conf.json:15-18`) runs off-screen at 1920×1080 with 150% scaling: size it from the monitor's work area and center it.

## 41. devices (both, M–L)
- **The Devices list never refreshes** (`Sidebar.tsx:307`), on either platform. Re-list on window focus plus a slow poll, or use udisks2 signals on Linux and WM_DEVICECHANGE on Windows.
- **sysinfo's filter** drops iso9660, cifs, nfs and everything under `/run` except `/run/media`, so GVfs (smb, MTP phones) never shows. Docker overlays probably do show (unverified). Filter overlay, loop and bind mounts.
- **Mount and eject:** add Eject/Unmount, plus Mount for unmounted drives through udisks2 (needed on sway, Hyprland and niri, which have no automounter), and CM_Request_Device_Eject on Windows.

## 42. transfers-and-cloud (both, M)
- **One unsupported item aborts a whole folder copy,** and the partial copy is deleted: a `?` in the walk (`fs_ops.rs:321`), and links recreated as links (`:434`). It fails on:
  - symlinks and names with `: ? * " < > |` or a trailing dot when copying to FAT, exFAT or SMB from Linux;
  - any symlink on Windows without Developer Mode (error 1314).
  - Cross-drive moves fail the same way.
  - Fix: Skip, Skip all or Cancel per item through the existing conflict dialog, plus "copy the link's target".
- **Cloud placeholders download when browsed.** Only HIDDEN and SYSTEM are read (`listing.rs:152-158`). Previews read the file on selection (`FilePreview.tsx:448`), and Find in Files reads everything. OneDrive backs up Desktop, Documents and Pictures by default on Windows 11; rclone, onedriver and GVfs mounts on Linux behave the same.
  - Fix: return a `cloud` flag (attributes 0x400000 | 0x40000 | 0x1000) and badge it. Skip those files in previews, search, hash and folder size (task 25) unless the user asks.

## 43. docs-and-community (docs + repo files, S–M)
- **README:** write it for users first: install per platform, which installer to pick, system requirements, known limitations, where data lives and how to remove it, and privacy (no network calls; the CSP is `connect-src 'self' ipc:`). Build-from-source goes lower down or into CONTRIBUTING.
- **Repo files:** SECURITY.md (private reporting is D7), CONTRIBUTING and issue forms. GitHub's community profile scores 42% today.
- **Manual checklists** in `docs/testing/` for what CI can't drive:
  - **Windows:** install, upgrade and uninstall of both installers; the native pickers; drag out and in; Alt, F10 and Shift+F10; Snap at 150%; terminal profiles including WSL; Reveal; Recycle Bin restore as Explorer sees it.
  - **Linux:** GNOME Wayland, KDE Wayland and one X11 desktop; portal and GTK pickers; drag to and from Nautilus and Dolphin; Reveal; default apps; fractional scaling; `gio trash --list`; the .deb and AppImage on Ubuntu 22.04 and Debian 12.

## 44. e2e-core-flows (test code, M; after 32)
Flows 2–8 from the testing survey:
- file ops with undo, checked on disk, including a cross-volume move on Windows (C: and D:);
- Trash and Restore, with a scratch `XDG_DATA_HOME` on Linux and the Recycle Bin on Windows;
- the terminal: ConPTY with pwsh, and bash;
- git on a fixture repo;
- menus, the palette, Preferences and zoom;
- session restore across a relaunch;
- Open With: Notepad on Windows, a scratch `.desktop` on Linux.

Poll; don't sleep (watcher refreshes are asynchronous). Use unique names, because runner state carries over between tests in a job.

## 45. e2e-nightly-matrix (CI, S–M; after 32)
- **Linux compositors:** headless mutter (`--headless --virtual-monitor`), `kwin_wayland --virtual` and weston (whether `tauri-driver` works under them is unverified).
- **Other runners:** `ubuntu-24.04-arm`, `ubuntu-26.04` and `windows-11-arm`; the Windows release binary (the debug exe is a console program, so child processes behave differently); debian:12 and Fedora containers.
- **CI hygiene:** cache `save-if`. Make e2e blocking after about two green weeks.

## 46. release-smoke (CI + docs, M; after 32 and task 30)
In `release.yml`, before publishing:
- install the MSI and the NSIS setup silently, run the smoke flow, uninstall, and check nothing is left behind, task 30's registry keys included;
- smoke-test the .deb and the AppImage.

## 47. themes-and-cosmetics (frontend, L; user request 2026-11-20)
The owner wants the themes and cosmetic options expanded massively. Today there are 8 themes in `src/styles/themes.css`, every one `color-scheme: dark`; the default is gruvbox-dark (`App.tsx:95`) in a monospace Nerd Font. Preferences → Appearance (`src/dialogs/Preferences.tsx`) offers theme, font, density, scanlines and zoom, saved under `glasshouse.tweaks`.
- **Themes:**
  - Many more, light and dark, covering the well-known editor and terminal palettes and high-contrast ones.
  - "System" follows the OS light/dark setting (`prefers-color-scheme`, plus the window's `setTheme`), as the default for new users, with separate light and dark picks.
  - An accent color picker, with live preview in Preferences.
  - Forced-colors (Windows High Contrast) support.
  - Keep the existing theme names working.
- **Custom themes:** a theme editor for the color tokens, saved as user themes, with import/export as a small JSON file. Validate imports, and check contrast (warn under WCAG AA).
- **Typography:** a system-UI font option next to the monospace ones, with a separate UI font and file-list font, size and line height. The bundled fonts work offline; Iosevka and Berkeley Mono get "if installed" labels or go.
- **Chrome:**
  - Window-control style: native-looking on Windows (right side, so Snap Layouts works on hover if the WebView allows), GNOME-style, macOS-style dots, or hidden.
  - Corner radius, borders and shadows; the tab style; the sidebar width and icon size; the toolbar, breadcrumb and status-bar visibility and layout; transparency where the platform supports it (unverified on WebKitGTK; check before offering).
- **File list:** icon sets (Nerd Font glyphs, colored file-type icons, minimal), row density beyond the three current steps, zebra rows, grid lines, a selection style, git-badge style, and colors by file type or tag.
- **Effects:** scanlines and similar effects stay opt-in. Respect `prefers-reduced-motion`.
- **Coordination:** task 38 (a11y) owns contrast of the shipped themes and ARIA, so every new theme must pass WCAG AA for body text. Task 40 (first-run defaults) follows this task. The demo (`pnpm site:build`) and the landing page's theme screenshots must keep working; re-capture as needed.

## 48. updater (both + CI, M; after 35; D2)
- **Plugin:** `tauri-plugin-updater` for the NSIS, MSI and AppImage builds (the .deb updates through the package manager, so it gets a "download the new .deb" notice instead). Set `includeUpdaterJson: true` in `release.yml`, and have it sign the builds with `TAURI_SIGNING_PRIVATE_KEY`.
- **The signing key:** the lead generates the key pair (`pnpm tauri signer generate`). The private key goes only into a GitHub Actions secret and the owner's password manager, never into the repo or a log; the public key goes into tauri.conf.json.
- **Off by default:** Preferences → "Check for updates automatically" (daily at most). Help → Check for Updates checks once when clicked. Both say what they contact (the GitHub release's latest.json) and send nothing else. Show what's new from the release notes, and install only when the user says so.
- **Docs:** a privacy line in the README (task 43).
- **AppImage updates** are this task's too (split from 35): the Tauri updater covers the AppImage, so no zsync update information is embedded.

## 49. appimage-menu-entry (both, M; split from 35 on 2026-11-20)
- An AppImage that isn't installed has no menu entry or icon. Add a Preferences → Integration switch, "Add glasshouse to the app menu", shown only when running from an AppImage (`$APPIMAGE`): it writes a desktop entry pointing at `$APPIMAGE`, plus the icon, under `~/.local/share`, and removes them when turned off. Follow how `integration.rs` keeps and restores what it changes, with tests and the UI.
- Handle the AppImage moving or being deleted (the entry should not point at nothing), and keep it consistent with the folder-default and file-manager entries, which today start the binary path.
- *(found by 35)* tauri-bundler's AppImage carries glasshouse.desktop and the icons inside the image only. The integration files already record `$APPIMAGE` (the image's real path) rather than the `/tmp/.mount_*` copy, through `startup.rs`'s `self_exe()`; the menu entry should start the same path. Keep `StartupWMClass=glasshouse` so docks match the window. Moving or deleting the image leaves every one of those entries (the existing ones and the new one) pointing at nothing.

## 50. split-and-tear-off (both, L; user request 2026-11-20)
The owner asked for "split view for tabs and also to be able to drag drop tabs into their own window like you can with browsers".
- **Split view:** two panes side by side (and top/bottom as an option), each with its own tab bar, like editor groups. Drag a tab onto the other pane's tab bar to move it there, or to the left/right edge of the file area to split. View → Split, a shortcut, a Close Split that merges the tabs back, and a keyboard way to switch panes. The pane with focus drives the menus, the status bar, the Inspector and the terminal's Follow Folder. Copy and move between the two panes by drag already works through the file drag; add "Copy to/Move to the other pane" commands. Split state is part of the saved session.
- **Tear off:** drag a tab out of the window and drop it where no glasshouse tab bar takes it, and it opens in a new window there (a new process, as File → New Window is), keeping its folder, sort, view and history, and closes in the old window. Drop it on another glasshouse window's tab bar and it moves there. A tab bar context menu gets "Move to New Window". Windows are separate processes (`spawn_new_window` in `commands/launch.rs`, `session.rs`), so the move between windows needs a way across processes: the OS drag (`commands/drag_out.rs` already starts native drags) or a local channel. The plan should choose one and say why.
- **Where it applies:** Linux (X11 and Wayland, where windows can't place themselves) and Windows. Private tabs stay private when they move.
- **Changed 11-20, on the owner's question "why do we do it that way if browsers dont":** glasshouse moves to one process with many windows, as browsers do, so tabs move between windows in memory. Three phases, each merged on its own: (1) split view; (2) one process, many windows: New Window, the command line, a second launch and the FileManager1 resident open windows in the running app; backend events scoped per window; the session saves every window; (3) tear-off. The file-chooser dialog may stay a process per dialog. Trade-off: a Rust panic closes every window (web content still runs in separate WebKit/WebView2 processes).

## 51. thumbnails (both, M; split from survey-2 task 16 on 2026-11-23)
- The Grid mode shows file-type icons only. Show real thumbnails for images (at least png, jpeg, gif, webp, bmp, svg; say what's left out), in Grid and wherever a large icon is drawn (Icons, Tiles, the Inspector's preview if it has none).
- Made in the backend, off the UI thread, cancellable when the folder changes, capped in source size and pixel count, never following a link out of the folder, and cached on disk under the app's cache folder keyed by path, size and modified time (follow the freedesktop thumbnail spec's ideas, but keep our own cache). A broken or huge image gets the icon, not an error.
- Only what's on screen is requested (the list is windowed since task 13); scrolling a 10,000-image folder stays smooth. Benchmark it.
- A setting to turn thumbnails off, and off by default on network drives.
- New crates need `pnpm notices`; prefer one well-kept decoder over many.

## 52. small-fixes (both, S; 2026-11-23)
- A long path makes the page wider than a narrow window, pushing the Inspector, search box and window buttons off screen: the path bar should shrink or scroll, never widen the page.
- A file or tab drag from a window whose edge touches the screen's edge (a maximized window's top) may never hand off to the OS, because the pointer can't cross the edge (seen under Xvfb). Check on a virtual display with a maximized window, and hand off at the edge when the pointer is pinned there and still moving outward, if that can be told apart from resting at the edge.
- *(from devices)* A folder listing that contains a dead mount point (a network share that stopped answering) still waits on it; only the Devices list is guarded. The listing must not hold the window: give up on that entry's details after a short wait and show the row without them.

## 53. a11y-rest (frontend, M; 2026-11-23, what task 38 left)
- **Sidebar:** rows are plain `div`s. Make it a tree (roles, levels, expanded state, the active row) that arrow keys walk. Group headers are read as glyphs ("▾ PINNED +") and hold their + and ⋯ actions inside the header button: name them in words and make the actions buttons of their own. The ⋯ menu's rows are `div`s.
- **Tab stops:** Tab and F6 move between the sidebar, the file lists and the terminal only. Decide and record how the toolbar, tab bar, Inspector and status bar are reached from the keyboard (F6 between regions and Tab inside one is the usual desktop pattern), and build it without taking the arrow keys from the file list.
- **Miller Columns:** the parent and preview columns (`src/Miller.tsx`) have no roles or names.
- **Menubar:** the palette button sits inside `role="menubar"`; review the menus' roles, names and keys.
- **Terminal:** xterm's screen-reader mode is off. Turn it on when it costs nothing, or add a setting.
- **WebKitGTK differences:** a cell's text includes the placeholder dash, and a card-mode item's name lacks ", folder".
- **Colored text** (error red, git letters) is held to 3:1 only, and the danger item's red on hover is unchecked: hold text to 4.5:1 in every theme.
- **Toasts** (12-04, from task 42's follow-up): a toast's buttons ("show skipped", "dismiss", the update toast's "what's new") can't be reached from the keyboard, and the skipped-items message now stays until dismissed. Give toasts a stop in the F6 cycle, as part of the tab-stops decision above.
- **Device rows** (task 41): the eject button and the row's menu can't be reached from the keyboard, and the rows have no role, like the other sidebar rows.
- **`chooser/`** (glasshouse as the open and save dialog) inherits the file list's and toolbar's roles; review its own controls.
- After the release: a WebKitGTK tree check as a repo script and CI step (needs `gir1.2-webkit2-4.1`, `gir1.2-atspi-2.0`, `at-spi2-core`); the recipe is in `docs/decisions/2026-11-23-a11y-roles-and-focus.md`.

## 54. chooser-open-stutter (both, S–M; the owner's report, 2026-12-04)
- "each time the browser file picker opens theres a notable stutter" (niri 26.04, release build). The chooser's own log that day: first paint about 2.4 s after the call on five opens in a row, 0.44 s on one and 1.4 s on one; on 11-22 the same binary gave 0.44–0.48 s and one 1.4 s. The times fall in bands about a second apart: one wait of about a second before the window is shown, and one between showing it and the first frame, during which the window is on screen and empty.
- Find what each wait is waiting for (a hidden page's throttled timers and frames, and the compositor's throttled frame callbacks, are the suspects), and fix it: a first frame with the folder listed within about 500 ms of the call on Wayland every time, and no empty window on screen for more than about 100 ms.
- Check the main window, a new window and a torn-off tab's window for the same pattern.
- The decision file's "1.6–2.5 s in a nested niri" (11-20) was probably this bug, not the nested compositor.

## 55. archive-open (both, M–L; the owner's report, 2026-12-04; after 42)
- "attempting to open zip files via double clicking opened this seperate app which i would consider undesired behavior" (it opened the desktop's archive manager, the default app for the type).
- **Decided by the lead on 2026-12-04:** opening an archive (double-click or Enter) shows its contents inside glasshouse, as a read-only folder, the way Explorer and Dolphin do. The archive is a place in the path bar (`…/photos.zip/2026-08/`), with Back, Up, tabs, sorting, the filter and Quick Look working as in a folder.
  - Files come out by copy, drag or Extract (Here, To…, the selection or all), through the transfer code and its conflict and skip questions (task 42), with task 34's name rules for the target drive.
  - Opening a file inside extracts that one file to the app's cache and opens it with its default app; it's read-only, and the window says so. Nothing writes into an archive (after the release).
  - zip is read in-process. For tar.gz, tar.zst and 7z (external tools today) listing must be cancellable and must not hold the window; where a format can't be listed, opening offers Extract instead.
  - Safety: entry paths that climb out (`..`, absolute, drive letters), links inside archives, encrypted entries (say so, don't fail oddly), names in old code pages, archives with huge entry counts or sizes that expand far beyond the file (cap what a preview or a single open extracts, and ask before a very large extraction).
  - The Inspector shows an archive's contents (count, total size, the first entries) instead of a hex dump, and its type as `application/zip`, not `application/octet-stream` (seen in the owner's screenshot).
  - Open With still offers the desktop's archive manager, and a setting ("open archives: in glasshouse / with the default app") keeps the old behavior for those who want it.

## Found by tasks
- *(from e2e-smoke, for 44)* Reuse `e2e/harness.mjs` and its `waitFor`, not sleeps. Fixtures are made per run in a scratch dir, but on Windows the run uses the runner's real profile, so use unique names. Put the Trash fixture under the scratch `XDG_DATA_HOME`. A task that needs a D-Bus service in the test drops its `.service` file into the scratch `$XDG_DATA_HOME/dbus-1/services`.
- *(from e2e-smoke, for 45)* ubuntu-22.04 retires on 2027-04-17, with brownouts before that (runner-images#14254). release.yml builds Linux there too, so move both together. The windows-latest D: drive becomes ReFS from 2026-11-30 (#15315); the checkout and build are on D:, the fixture on C:. Add the release exe (the debug exe is a console program). Make e2e blocking after about two green weeks.
- *(from e2e-smoke, for 46)* `E2E_APP` in `e2e/harness.mjs` can point the suite at an installed binary.
- *(from e2e-smoke, for 40)* The seeded tags are project/school/secret/review/archive (`SEED_TAGS`, `src/Sidebar.tsx:31`); "school" reads as one user's. Use a generic set.
- *(from e2e-smoke, for 33)* WebKitWebDriver reports wry's version (0.57.2) as `browserVersion`, not WebKitGTK's. If bug reports want the WebKitGTK version, About or the log has to supply it.
- *(from themes-and-cosmetics)* The landing page offers only the original eight themes; light chips and hero shots in the new default look would show the range.
- *(from themes-and-cosmetics)* A "transparent window" setting (Mica on Windows 11) and Snap Layouts on the maximize button both need Rust (`docs/decisions/2026-11-20-themes-transparency.md`).
- *(from themes-and-cosmetics, for 38)* The new window buttons are real `<button>`s kept out of the Tab order; Preferences' category nav and filter want the a11y review too.
- *(from themes-and-cosmetics)* Not checked on Windows: forced-colors, the Windows-style window buttons, and the window following the OS theme (`setTheme(null)`). On Linux the System switch was checked in WebKitGTK alone, not inside glasshouse.
- *(from e2e-windows)* Fixed and merged: the Windows leg now runs (GitHub's runner runs steps elevated, and an elevated WebView2 ignores msedgedriver's `WEBVIEW2_*` variables, so `e2e/unelevated.ps1` starts tauri-driver unelevated; `docs/decisions/2026-11-20-e2e-windows-elevation.md`), and the CSP's `https://ipc.localhost` became `http://` (Windows serves Tauri's IPC there).
- *(from e2e-windows, for 40)* The first window doesn't fit a small screen: on the runner's 1024x768 (work area 1024x720) it asks for 1400x900 and gets 1044x788, so the status bar is under the taskbar and the preview column is cut off. The first window should fit the monitor's work area.
- *(from e2e-windows, for 45)* Cold start on the Windows runner took 13–19 s from launch to the first listing (2.4 s warm), possibly Defender scanning the 37 MB debug exe and a new WebView2 profile. The release exe would show whether users see it.
- *(from e2e-windows, for 45)* `driver-and-app.log` is empty on Windows: tauri-driver discards msedgedriver's output, and the debug app prints nothing.
- *(for 45)* On 11-20 the Linux e2e leg's `apt-get update`/install step took 13 min (run 44731257806; the tests themselves took 11 s). Consider caching the apt packages or a step timeout.
- *(from release-identity, for 46)* Upgrading over 0.2.0's setup.exe is untested: the publisher change means the new installer can't find 0.2.0's install-folder key, so its "uninstall first" may fail (installing over it works). See `docs/decisions/2026-11-20-release-identity-installers.md`.
- *(from release-identity, for 45/46)* Not run yet: the release workflow's Windows arm64 build, SHA256SUMS and `attest-build-provenance`, and CI's new `windows-11-arm` leg.
- *(from release-identity)* The Tauri `opener` plugin is no longer registered (Rust still calls its functions), and fs, os and shell are gone. The theme names are "glasshouse Light/Dark".
- *(from first-run-defaults)* The site's hero images and tour clips in `docs/media` still show the old status bar (READY, the i/o graph); `pnpm site:capture` re-records them.
- *(from first-run-defaults)* A window restored maximized whose saved normal size doesn't fit the screen still un-maximizes too big.
- *(from first-run-defaults, for 45)* Not run: Windows (Quick Access, `GetDiskFreeSpaceExW`, the window fit), a second window's fit on Linux, and the fit under a real window manager or Wayland compositor (positions are ignored there). KDE's and GNOME's bookmark files were tested as files.
- *(from docs-and-community, for 34; done by 33: 7-Zip is now found in Program Files too)* On Windows, .7z support needed 7-Zip on PATH: `find_tool` looks only on PATH, and 7-Zip's installer doesn't add itself there. Also look in `%ProgramFiles%\7-Zip` (and the x86 one); the README now tells users to add it to PATH by hand.
- *(from docs-and-community, for 34)* On Windows, the terminal's "bash" profile is the first `bash.exe` on PATH, usually `System32\bash.exe` (WSL's launcher), not Git Bash. Unverified on a real PC; `docs/testing/windows.md` W9.1 checks it.
- *(from docs-and-community, for 48; done by 48)* When the updater lands, update README "Privacy" (the "Update checks (planned)" paragraph), "Known limitations" ("No automatic updates yet") and the .deb and AppImage update sentences under "Linux".
- *(from docs-and-community, for 33; settled by 33)* README "Getting help" says "Help → Open Log Folder (planned)", with no log path, and the bug form's intro and README say Report Bug… pre-fills `version`, `os`, `desktop` and `webview` (`?template=bug_report.yml&…`). Both are true only once 33 lands.
- *(from docs-and-community, for 49)* README "Linux" says an AppImage doesn't add itself to the app menu; so does `docs/testing/linux.md` L2.3.
- *(from docs-and-community)* No code of conduct yet: it needs a contact for reports, and the owner hasn't picked one.
- *(from diagnostics-and-errors)* Commands that still return plain-text errors (convert with `AppError::io`/`other` when next touched): git, find/replace and search, config, integration, file_info, read_image_b64, shred, change_owner, create_shortcut, run_script, spawn_terminal, reveal_in_explorer, spawn_new_window, the trash list/restore/purge, start_drag_out, pty_kill, the chooser commands, net_rate, path_fs_type.
- *(from diagnostics-and-errors, for 45)* Not run on Windows: the MessageBoxW box, the WebView2 check before `build()`, the 7-Zip Program Files lookup, and the trash's HRESULT→Win32 mapping ("in use" for errors 32/33). No real release-build panic or failed `build()` has been triggered; the box was checked through `--fatal-dialog`.
- *(from updater, for 41)* On Linux, the sidebar's DEVICES lists an AppImage's own FUSE mount (`/tmp/.mount_glass…`, type `fuse.glasshouse_…AppImage`) for anyone running the AppImage. Hide it.
- *(from updater, for 45/46)* Not run: anything on Windows (NSIS and MSI updates, UAC and cancelling it, Restart Manager closing other windows, `/R` restarting), a real GitHub release with release.yml's new publish step, and the x64 Linux packages. `docs/testing` has W14 and L12 for them. `includeUpdaterJson` stays off: the publish job verifies every .sig and writes latest.json itself (`scripts/updater-json.mjs`), because tauri-action's parallel jobs race on it.
- *(from split-and-tear-off phase 1)* On Windows only CI's e2e has run it: "split view" passed on windows-latest at 3d78f89, including a WebDriver pointer drag of a tab into the other pane and Ctrl+F6. A real mouse drag (WebView2's pointer capture) is still the hand check, W8.8 and W8.9. Not run under a real window manager: dragging a window's only tab moves the window (L9.10).
- *(from split-and-tear-off phase 1, for 38)* Ctrl+\\ for Split Side by Side may be out of reach on AltGr layouts (German, Nordic) where `\` needs AltGr; View → Split works everywhere.
- *(from split-and-tear-off phase 2)* Not built on Windows: the pipe handoff and every `cfg(windows)` path first compile in CI (hand checks W15.1–W15.11). Wayland focus of a handed-off window wasn't checked (L13.2); a launch from a terminal on Wayland has no activation token, so the window may only ask for attention (L13.3). A real update restart with several windows open wasn't run (W15.11, L12.3).
- *(from split-and-tear-off phase 2)* Accepted edge cases: `update-progress` still goes to every window (only the one with the Updates dialog shows it); a launch that gives up on a slow, not frozen, app can end with two windows; windows a path-started process had before it took over the session don't get their size and position saved.
- *(from split-and-tear-off phase 3)* Not built on Windows: `tab_drag.rs`'s Windows half (WindowFromPoint) and the full app; hand checks W8.9–W8.15, W15.12. Wayland not confirmed: nested niri with a virtual pointer can't finish any drag between two apps, plain GTK3 file drags included, so the drag-failed mapping (NO_TARGET and Wayland's ERROR open a window; USER_CANCELLED, GRAB_BROKEN, TIMEOUT leave the tab) comes from GTK3's source; real-mouse checks L9.11–L9.16 on GNOME and KDE. `docs/decisions/2026-11-21-split-and-tear-off-tear-off.md`.
- *(owner, 11-22; merged 11-22 as `cross-window-file-drag`, with the drag_out stuck-button follow-up below; plan in `docs/plans/completed/cross-window-file-drag.md`)* A file dragged from one glasshouse window to another copies, though inside one window it moves: the handoff record that makes a drag coming back a move lives in one window's page, so another window treats the drop as one from another app. The fix moves the record to the backend for the drag's life, and takes the follow-up below too.
- *(from split-and-tear-off phase 3, new task)* Dragging files out to other apps (`commands/drag_out.rs`) starts its OS drag the same way as the tab drag, so it likely leaves WebKit without the button release too: the next drag in that window doesn't start. Phase 3's fix is `tab_drag/gtk_dnd.rs`'s `release()`; drag_out probably needs the same.
- *(from split-and-tear-off phase 3, new task)* A long path makes the page wider than a narrow window, pushing the Inspector, search box and window buttons off screen (there before task 50).
- *(from cross-window-file-drag)* Not built on Windows: drag_out's Windows end (DoDragDrop returning) and the record's clear there. Hand checks W8.16 (WebView2's Ctrl state at the window edge) and W8.17 (a stuck button after a drag-out on Windows), L9.17–L9.18 on Linux. Wayland not run.
- *(from cross-window-file-drag, existed before)* Under Xvfb, a window touching the screen's edge never hands a file drag off past that edge; a maximized window's top edge on a real desktop may do the same.
- *(from os-clipboard)* Windows CI built `clipboard/win32.rs` and passed e2e flow 5 at 819d2c6 (11-23). Not run: Windows by hand (W16), Wayland (L14, every line a first check), a real file manager on the other side (xclip stood in), and `gtk_clipboard_store` with a clipboard manager running (L14.11).
- *(from os-clipboard, for 45)* A Wayland leg for `pnpm e2e` (headless sway with wl-clipboard as the other app) would cover the clipboard and the drag tasks' "Wayland not run".
- *(from os-clipboard, for 52)* Copy Path with several files selected copies one path.
- *(from os-clipboard, after the release)* No menu, palette or context-menu item can be shown disabled today, so Paste stays enabled and says "nothing to paste" on use. Nautilus 3.30–42 (Ubuntu 20.04 and 22.04) can't paste glasshouse's copies, because it reads only its own text form; glasshouse pastes theirs. Explorer pasting glasshouse's cut isn't signalled back (the cut ends at the next Paste or copy); offering the files as an OLE data object would fix that.
- *(from windows-paths)* Windows CI confirmed at 819d2c6 (11-23): the crate's `cfg(windows)` code builds, Windows accepts the manifest (longPathAware, supportedOS), and the Windows cargo tests pass (dotfiles and the Hidden attribute, verbatim and trailing-dot listings, file operations past MAX_PATH). Only a person on Windows: W9.1, W10.1, W13.2–W13.11 (a mapped drive, `subst` and a junction staying under their own paths; 0.2.0's `\\?\UNC\…` pins, tags, recents and tabs converting; Reveal with a comma; shell profiles; long paths with `LongPathsEnabled` off). Linux hand checks: L15 (linked folders, FAT drives).
- *(from windows-paths, for 52)* Tags saved under a link's target don't show through the link (not migrated, `docs/decisions/2026-11-23-windows-paths-forms.md`). On a Linux FAT/exFAT/SMB folder a taken name is still matched case-sensitively. Name rules are enforced in the page only, not the backend. Find and Find & Replace still skip dot-names on Windows unless hidden items are on.
- *(from windows-paths, for 28)* notify-debouncer-full 0.4.0 panics on a path-less inotify event while holding its lock (`watcher.rs`'s `PathEvents` now drops those); check whether a newer version fixes it upstream.
- *(from windows-paths, after the release)* With long paths off system-wide, programs started in a long folder, the Recycle Bin and the watcher still stop at MAX_PATH. An elevated glasshouse can't see mapped drives, so it migrates share paths to `\\server\share\…`.
- *(from a11y)* Not run: any real screen reader (NVDA, Narrator, Orca: hand checks W17 and L16), and anything in WebView2 itself; CI reads Chromium's tree for the demo, and WebKitGTK's tree was read by a scratch script once.
- *(from a11y, for the release prep)* `docs/media` images and clips show the old muted colors: re-record them.
- *(from a11y, for 53)* Everything in section 53 above.
- *(from devices)* Not run: every Win32 call (the watcher window, Eject, drive kinds: type-checked only, hand checks W13.12–W13.23); on Linux, eject and power-off of real hardware, the polkit prompt and cancelling it, optical drives, GVfs shares and phones, NFS and SMB (hand checks L17). The Windows half was unsure of: old-style shell notifications with `SHCNRF_ShellLevel`, checking only the direct parent for "removable", which lock errors mean "in use", and RDP sessions.
- *(from devices, for 26)* e2e flow 6 ("a folder reached through a link") failed once in three runs, waiting for a folder to open after Enter. `commands::launch::tests::run_capped_kills_the_whole_tree_at_the_timeout` failed once in three `cargo test` runs on the locale-and-names branch ("background child outlived the timeout"), with other builds running. Make both hold under load.
- *(from devices, for 53)* The eject button and the row menu from the keyboard (in section 53).
- *(from devices, after the release)* Unmount for network, FUSE and GVfs mounts; unlocking an encrypted volume; Eject on Windows for Thunderbolt and other hot-plug enclosures that report a fixed disk; device rows as drop targets.
- *(from locale-and-names)* Not run: Windows (the `GetUserDefaultLocaleName` half is type-checked only; hand checks W18), a real keyboard or layout (`getModifierState("AltGraph")` is taken from the spec), another locale by hand, and nothing was looked at by eye in a real window (the mark, a long right-to-left name's ellipsis, the column widths): hand checks L18.
- *(from locale-and-names)* Layouts left without a key for one shortcut, because the key types another binding's character: Ctrl+] on German, Spanish and Italian and Ctrl+[ on Portuguese (the key types +, Zoom In); Ctrl+6 on AZERTY (it types -, Zoom Out); Ctrl+` on Italian and Portuguese (it types \, Split). The menu items work. On Windows the size label is Intl's "kB" where Explorer writes "KB".
- *(from locale-and-names, for 26)* The toast test in `a11y.dom.test.tsx` failed once (a toast with a 5 ms timeout was gone before the check), and again in CI at 75881b3: fixed by the lead on 12-04, the test now runs on fake timers. No e2e flow asserts the date format under a set `LC_TIME`; the demo has no file with a direction control and no `system_locale`, so no capture covers the mark or a non-ISO date column.
- *(from locale-and-names, for 52)* `shownName` is not at every message site, and the status bar's path and the window title are not isolated (the dialog host's net covers dialogs and toasts). Two hand-typed size labels don't go through the formatter: the hex preview's "first 4 KB" and the sample rows in Preferences → Appearance.
- *(from locale-and-names, after the release)* Windows custom date patterns and the 12/24-hour override are not read (the ISO setting is the way out). Shred does not detect SSDs, and does not mention or refuse hard-linked files.
- *(from the owner, 12-04; fixed by the lead in abe6142)* After Tools → Screenshot → Auto-sort, Pictures showed its last two entries under two rows of blank space. The windowed list's stored scroll position was left over from the longer list: the folder shrank while scrolled down and the keyboard focus was outside the file list, so nothing corrected it. `rowWindow` now clamps the scroll position to where the list can scroll (`paneWindow.ts`, with a test in `FilePane.dom.test.tsx` that fails on the old code with exactly the rows the screenshot shows).
- *(from transfers-and-cloud)* Not run: Windows (only `cloud.rs`, `winpath.rs` and `remove_non_folder` were type-checked; the error 1314 link path, the name check on every destination and reading attributes from a real OneDrive folder first compile and run in CI or by hand: W19, W20), a real FAT/exFAT drive, SMB share, OneDrive folder or rclone/onedriver/Online Accounts mount (L19, L20), and a screen reader on the cloud mark.
- *(from transfers-and-cloud, for 25)* Folder sizes come from metadata, so never open files; on a Linux cloud mount each `stat` is a network call, so walk with a cancel. *(for 51)* Never thumbnail an entry with `cloud` set unless the user asked for that file's preview; walks ask `CloudWalk::is_cloud`. *(for 55)* Extraction reuses the questions through a command shaped like `copy_entry` with its own walk over entries; the "For task 55" section of `docs/decisions/2026-12-04-transfers-and-cloud-item-questions.md` has the entry points.
- *(from transfers-and-cloud, for 52)* The skipped list was reachable only from a toast that stayed 15 seconds: fixed on 12-04, the message stays until dismissed (its keyboard reach is in §53). The tray's "skipped N" note is reformatted by regex in `OpsTray.tsx`.
- *(from transfers-and-cloud, after the release)* Find & Replace has no "include cloud files"; git status and the inspector's git details aren't gated on cloud mounts; on Linux the flag is per mount, so cached files are flagged too, davfs2 and unlisted FUSE clients aren't detected, and a LAN WebDAV server shows as `dav:` and is flagged; on Windows a symlink to a cloud file isn't flagged. Undo refuses a move where a followed folder link's target had skips.
- *(from menu-honesty, for 52)* Layout → Single Pane (F7) only sets an attribute, and Connect to Server… only saves a remote: make each do what it says or remove it (the other audit findings are in `docs/decisions/2026-12-04-menu-honesty-platform-and-state.md`). Full screen made by the window manager's own shortcut isn't covered by the quit-size fix on Linux: a window quit in that state reopens screen-sized.
- *(from menu-honesty)* Not run: Windows (`mapped_shares`' `cfg(windows)` line first compiles in CI; e2e flow 9 expects real full screen there), full screen on a real desktop (hand checks L23, W22). CI's Linux e2e has no window manager, so it checks only that the window doesn't claim full screen; `E2E_WM=marco pnpm e2e` checks it locally. *(for 51)* The mode is "Grid" (slug `grid`). *(for 53)* The full-screen button has `tabIndex -1`; commands hidden by state are left out, not greyed. *(for 44)* Menu and key notes are in the plan.
- *(process)* Sibling agents share one scratchpad folder: each should keep its logs in a subfolder of its own.
- *(from linux-launch-env)* Not run: a real desktop (no terminal emulator, no real Open With app, no Wayland activation token; hand checks L22), and Windows (the routed call sites first compile in CI; W23). Checked against a real debug AppImage (aarch64): the hook, three recorded environments now in `src-tauri/testdata/appimage-run/`, the resident through `$APPIMAGE`, one mount per process. A user's own `GTK_THEME` and `GSETTINGS_SCHEMA_DIR` don't reach programs started from an AppImage (the hook overwrites them). *(for 49)* Every process of ours starts through the `$APPIMAGE` file and the D-Bus service file names it: moving or replacing the AppImage while a resident runs probably breaks its next window start (read from the code, not tried). Each such start mounts the image again (not timed).
- *(from archive-open)* Not run: Windows (`make_link`'s Windows branch, the mark of the web on extracted files, `\` in entry names; e2e flow 11 is Linux only; hand checks L21, W21). After the release: real files on the clipboard for other apps, listing tar.gz, tar.zst and 7z in place, passwords, writing into an archive. *(for 52)* Paste as Symlink or Hard Link with clipboard paths from inside an archive makes broken links or fails with the system's error: refuse it with the read-only sentence. A pin inside an archive reads that archive when the sidebar checks its pins, even on a cloud mount. Dragging out waits for the cache copies, so a big entry delays the drag. *(for 25)* Sizes inside an archive come from its index (`archive_measure`). *(for 51)* Read entries through `readable()` or `archiveReadEntry`; leave cloud-flagged archives unread.
- *(for 26)* `ops::tests::a_window_that_goes_cancels_its_waiting_ops_and_silences_the_rest` failed once in a full run on the archive-open branch ("!running.can_ask()") and passed six times alone: a timing-dependent test in main's code.
- *(from CI, 12-04)* e2e flow 9 timed out on Windows at 316c1e7: it waited for all forty rows of a folder, and the list draws only the rows in view. It now waits for the folder's name and first rows. Next free hand-check sections: L24, W24.
- *(from chooser-open-stutter)* The one-second wait is the GPU's runtime suspend on the owner's kernel (notes in `~/sl7-gpu-suspend-stall/`); it didn't occur in 84 before-runs on the day of the fix, so the proof is that no process of the dialog opens the render node (strace, 3 of 3). Real-GPU timings are hand check L7.12. Not measured: a release build. *(after the release, the owner may overrule)* The main window's start has the same wait on that machine (6 of 12 starts at 1575–1664 ms instead of 621–708; 514–545 with the renderer off); the lead decided not to turn the GPU renderer off for every window. The hardware-acceleration setting doesn't avoid it. `e2e/xdg-chooser.test.mjs` runs after `smoke.test.mjs` by name; Windows runs smoke only.
- *(from CI and the merge checks, 12-04; fixed by the lead)* Three `archive_view` tests failed on Windows at a401efc: they expected `/` inside paths the code gives back with `\` (the tests now build the expected path one name at a time). Two tests failed now and then when the suite ran side by side: the zip index cache held four archives for every test together (it holds 256 under test), and `orphan_window` woke a waiting op before it had marked the window's other ops (it now marks all, then wakes).
- *(from a11y-rest)* Not checked: a real screen reader, WebKitGTK's tree, WebView2 (hand checks L16.20–L16.32, W17.21–W17.33). The contrast pass changed 142 theme values by lightness. *(for 52)* The terminal's own tab strip (tabs, +, ×, the profile menu) has no roles and no keyboard reach; Miller's side-column rows need a mouse to open or to get their menu; the chooser's first search hint may not be read. *(decided by the lead, 12-04)* F6 pressed in the terminal stays with the program running there (mc, htop use it); Shift+F6 and Ctrl+` leave the terminal.
- *(from folder-size)* Not run: Windows (its branches were type-checked in a scratch crate; e2e flow 12 runs on the Windows leg for the first time in CI), a real cloud mount or OneDrive (L24.4, W24.3). After the release: a Folder Size command for a multi-selection, parallel walkers. *(for 26)* `archive_view::tests::going_between_folders_reads_the_archive_once_until_it_changes` still failed 1 or 2 runs in 40 on that branch after the cache was enlarged under test: find the cause. The e2e linked-folder flow pressed Delete in the same instant as the click and found no selection once the sidebar became a tree (3 failures in 6 runs); it now waits for the row to be selected. The Windows e2e clipboard flow timed out once at 23ea3ac ("the path on the OS clipboard") and passed on a rerun.
- *(from thumbnails)* Not run: Windows (only `thumbnail_win.rs` was type-checked; e2e flow 13 first runs there in CI), a release build's decode speed (a debug build takes about 1 s per 6 MP JPEG per worker), hand checks L25 and W25. Release builds abort on a decoder panic: the crash marker makes that happen at most once per file, except in a private tab, which writes no marker. After the release: tiff, avif, heic, psd, xcf and camera raw (most need C libraries); the card modes still render every row (3000 cards put the web view near 1 GB).
- *(from appimage-menu-entry)* Checked on a real debug AppImage (aarch64) in a scratch home: on/off, moved, replaced in place, deleted, a new copy under another name. After an update the resident stays on the old version until it ends (logout, or the setting off and on). An AppImage start costs about 170 ms, and a window from the resident about 270 ms more than from an installed copy. Not run: a real desktop's menu or dock (L26), the updater's own download, an x86_64 AppImage. From an AppImage, reading the integration status can rewrite the files it follows.
- *(from CI, 12-04)* The Windows e2e leg failed at 6fb453d in the clipboard flow and every flow after it (the cause task 26 found: the clipboard opened without an owner window, and the "copy failed" alert left open). The release push stopped on 12-04 at a usage limit and resumed on 12-18.
