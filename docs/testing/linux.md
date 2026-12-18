# Linux checklist

For a release package on a real login, not a nested or headless session. [README.md](README.md) says how to set up and report. Each item: what to do → what should happen.

**Where to run it.** Cover at least:
- **Packages (L1–L2, L12):** Ubuntu 22.04 and Debian 12, the oldest releases the packages support, on x86-64 and, if you can, arm64.
- **Desktops (L3–L11, L13, L14, L17):** GNOME on Wayland, KDE Plasma on Wayland, and one X11 session (Xfce, Cinnamon or MATE, or GNOME's or Plasma's X11 session where the release still has one).
- **Open and save dialogs (L7):** a release with xdg-desktop-portal 1.17 or newer, such as Ubuntu 24.04, Debian 13 or a current Fedora, plus Debian 12 or Ubuntu 22.04 to check that the switch stays off there.

Note before you start: the distribution and release, the processor (`uname -m`), the desktop and session (`echo $XDG_CURRENT_DESKTOP $XDG_SESSION_TYPE`), the display scale, the portal's version (`/usr/libexec/xdg-desktop-portal --version`; the path varies), and for the .deb the WebKitGTK version (`dpkg -s libwebkit2gtk-4.1-0 | grep Version`).

## L1. The .deb

- [ ] **L1.1** `sha256sum -c SHA256SUMS --ignore-missing` → `OK` for the .deb. `gh attestation verify <file> --repo Johnson-Anthony/glasshouse` → "Verification succeeded".
- [ ] **L1.2** `sudo apt install ./glasshouse_<version>_amd64.deb` → installs, with WebKitGTK 4.1, and also git, a 7-Zip package and xdg-utils (unless your apt skips Recommends).
- [ ] **L1.3** The app menu has glasshouse (GNOME's overview, KDE's launcher, the X11 desktop's menu), with its icon. Starting it opens the window, and the dock or task manager groups it with the menu entry, with the same icon.
- [ ] **L1.4** Installing changes nothing else: `xdg-mime query default inode/directory` names the same app as before, and "Show in folder" in a browser opens the same file manager as before.
- [ ] **L1.5** **Upgrade:** install the previous release's .deb, change the theme, pin a folder, tag a file and open a few tabs; then install the new .deb → Help → About shows the new version, and the theme, pins, tags and tabs are kept.
- [ ] **L1.6** **From 0.2.0:** with 0.2.0's data in `~/.config/sh.glasshouse.viles`, `~/.local/share/sh.glasshouse.viles` and `~/.glasshouse/remotes.json`, start the new version → they're moved to the `io.github.johnson-anthony.glasshouse` folders (remotes into `~/.config/io.github.johnson-anthony.glasshouse/remotes.json`), and nothing is lost.
- [ ] **L1.7** **Remove:** turn the integration settings off, then `sudo apt remove glasshouse` → the menu entry, `/usr/bin/glasshouse` and `/usr/share/xdg-desktop-portal/portals/glasshouse.portal` are gone, and `dpkg -s glasshouse` says it isn't installed. `~/.config/io.github.johnson-anthony.glasshouse` and `~/.local/share/io.github.johnson-anthony.glasshouse` stay.
- [ ] **L1.8** Remove it with an integration setting still on → nothing breaks: folders open in the previous app, and with the dialogs switch on, apps get the desktop's dialog again by the next login ([docs/INTEGRATION.md](../INTEGRATION.md#uninstalling)).

## L2. The AppImage

- [ ] **L2.1** `chmod +x`, then run it → the window opens. On a release without FUSE 2 → an error that names FUSE; with `--appimage-extract-and-run` → it starts.
- [ ] **L2.2** After installing FUSE 2 (`libfuse2`, or `libfuse2t64` on Ubuntu 24.04 and Debian 13) → it starts normally.
- [ ] **L2.3** It adds no menu entry of its own until you ask (L26). The first start says once that Preferences → Integration can add it. The window's icon in the dock or task manager is glasshouse's.
- [ ] **L2.4** Turn on "Open folders with glasshouse" → it points at the AppImage file, not at `/tmp/.mount_…`: `cat ~/.local/share/applications/glasshouse-folders.desktop`.
- [ ] **L2.5** Move or rename the AppImage and start it from the new place → the settings that were on now start it from there (`cat ~/.local/share/applications/glasshouse-folders.desktop`), with no warning in Preferences → Integration. With the old file still there too (a copy), Preferences warns that the settings start the other copy; turning them off and on points them here.
- [ ] **L2.6** On a portal older than 1.20.1 (Ubuntu 24.04 has 1.18): Preferences shows the one `sudo tee` command for `glasshouse.portal`, and the dialog switch works after it's run.

## L3. First run and the window

Move `~/.config/io.github.johnson-anthony.glasshouse` and `~/.local/share/io.github.johnson-anthony.glasshouse` aside first, so it's a first run.

- [ ] **L3.1** First start → the window fits the screen, centered, with the status bar visible above any panel. Try a 1366×768 screen if you can.
- [ ] **L3.2** The sidebar pins Home and the XDG folders that exist (Desktop, Documents, Downloads, Music, Pictures, Videos), with localized names when the session's language isn't English. Then the desktop's bookmarks: Nautilus's on GNOME (`~/.config/gtk-3.0/bookmarks`), Dolphin's Places on KDE.
- [ ] **L3.3** The status bar shows the item count, the selection, the size and the drive's free space, and nothing else.
- [ ] **L3.4** The window buttons are GNOME style, on the right. Minimize, maximize and close work. Dragging the title bar moves the window; double-clicking it maximizes. Edges and corners resize it.
- [ ] **L3.5** Close and restart → the same size and maximized state, the same tabs. (Wayland compositors don't let apps set their position, so only X11 restores it.)
- [ ] **L3.6** **Theme:** with the System theme, switch the desktop between light and dark (GNOME Settings → Appearance; KDE System Settings → Colors & Themes) → glasshouse follows while running. GTK-drawn parts (the native pickers, any popup menu) match.
- [ ] **L3.7** GNOME's High Contrast (Settings → Accessibility) → glasshouse switches to its high-contrast theme.
- [ ] **L3.8** Several windows (File → New Window) → each works; File → Quit and a restart restore all of them (L13).
- [ ] **L3.9** Make the window narrow (about 760 pixels wide, with the sidebar and the Inspector showing) and open a folder five or more levels deep with long names → the path bar shrinks and cuts the path off; the search box, the Inspector and the window buttons stay in the window, and the status bar ends at the window's right edge.

## L4. Scaling

GNOME: Settings → Displays → Scale (if 125% and 150% aren't offered, fractional scaling is behind mutter's `scale-monitor-framebuffer` experimental feature). KDE: System Settings → Display & Monitor → Scale. X11: the desktop's scale setting, or `GDK_SCALE=2`.

- [ ] **L4.1** At 125%, 150% and 200%: text, icons and the file list are sharp (not blurry, as an upscaled window would be), and nothing is cut off.
- [ ] **L4.2** Menus, context menus and dialogs open where they should (at the pointer, under the menubar), at the same scale.
- [ ] **L4.3** Drag a file inside the window at 150% → it drops on the row under the pointer. The same with glasshouse's own zoom at 125% (Ctrl+=), and with both.
- [ ] **L4.4** Drop a file from another app at 150% → it lands on the folder under the pointer.
- [ ] **L4.5** With two monitors at different scales: move the window across → it re-scales.

## L5. Keyboard and menus

- [ ] **L5.1** Press and release Alt → the menubar opens with the first menu highlighted. Esc closes it and focus goes back to the file list. (Some desktops use Alt for themselves; note it if the desktop takes it.)
- [ ] **L5.2** F10 → the same. ← and → move between menus.
- [ ] **L5.3** Alt+F, Alt+E, Alt+V, Alt+G, Alt+I (Git), Alt+R (Terminal) → open their menus.
- [ ] **L5.4** With files selected, Shift+F10 and the Menu key → the selection's context menu. With nothing selected → the New/Paste menu.
- [ ] **L5.5** Ctrl+P, Ctrl+, Ctrl+L, F2, Ctrl+Z and Ctrl+Y work, and none is taken by WebKitGTK or the desktop.

## L6. Native pickers: GTK and the portal

glasshouse's own Open and Save dialogs are GTK's (GtkFileChooserNative). GTK shows its own dialog, or the portal's when `GTK_USE_PORTAL=1` is set or glasshouse runs in a sandbox. The portal's dialog is the desktop's (GNOME's, KDE's, xdg-desktop-portal-gtk), or glasshouse's own with the switch in L7 on.

- [ ] **L6.1** Open With → Choose App… → "Choose a program…" → an Open dialog; picking a program opens the file with it.
- [ ] **L6.2** Preferences → Appearance → "import a file…" → an Open dialog filtered to `.json`. A custom theme's "export…" → a Save dialog with a suggested name; saving over a file asks first.
- [ ] **L6.3** Run L6.1–L6.2 started normally (GTK's own dialog), and started with `GTK_USE_PORTAL=1 glasshouse` (the desktop portal's: on KDE, KDE's dialog) → both work, open in front of glasshouse, and Cancel does nothing.
- [ ] **L6.4** On Wayland, each dialog stays on top of glasshouse's window and moves with it.

## L7. glasshouse as the open and save dialog

On a release with portal 1.17 or newer. See [docs/INTEGRATION.md](../INTEGRATION.md#open-and-save-dialogs) for what the switch changes.

- [ ] **L7.1** On Debian 12 or Ubuntu 22.04 → Preferences → Integration says the portal is too old, and the switch stays off.
- [ ] **L7.2** Turn on "Use glasshouse for open and save dialogs" → Preferences says which dialog apps get now. A screen share in progress ends (expected).
- [ ] **L7.3** At once, with no restart: Chromium or Chrome (Upload, Save As), an Electron app such as VS Code (Open Folder), a Flatpak app, and a GTK 4.18 or newer app → glasshouse's dialog.
- [ ] **L7.4** After logging out and back in: a GTK 3 app (such as gedit, Mousepad or Pluma) and a Qt app (on KDE, Kate or Okular) → glasshouse's dialog. Before the re-login they still show their old one.
- [ ] **L7.5** Firefox and Thunderbird → glasshouse's dialog: recent releases at once, ESR releases after the re-login. Note the version and which it was.
- [ ] **L7.6** **Open:** several files, a folder, a file-type filter, Enter and double-click accept, Esc cancels, a typed path (`~/Documents/notes.txt`, `../`) goes there. The app gets what you picked.
- [ ] **L7.7** **Save:** the suggested name and folder, changing the file type swaps the extension, saving over a file asks first, and the app's extra options (an encoding, for example) show and work.
- [ ] **L7.8** The dialog opens over the app's window and stays on top of it (X11, and Wayland compositors with xdg-foreign); it opens in the folder you last picked for that app.
- [ ] **L7.9** glasshouse's own pickers (L6) after the re-login → glasshouse's dialog, which works.
- [ ] **L7.10** Turn it off → the apps from L7.3 get the desktop's dialog at once, the rest after the next login. `~/.config/environment.d/60-glasshouse-dialogs.conf` and `~/.local/share/xdg-desktop-portal/portals/glasshouse.portal` are gone.
- [ ] **L7.11** Note the time from the app's request to glasshouse's dialog appearing.
- [ ] **L7.12** **Opening speed, on a real GPU session (Wayland, and X11 if you can).** Open the dialog ten times from a browser's Upload, a few seconds apart → each time it appears with the folder already listed, with no empty or half-drawn window first, and no pause before it. The log (Help → Open Log Folder) has one `glasshouse --chooser: first paint N ms after the call` line per open. Note the ten times. Each line should say "the rows were in the first frame" and "drawn without the GPU", and none should be a warning (the line says "over 1 s"). Times bunched about a second apart mean the GPU is still in the dialog's path: then, with a dialog open, run `pg=$(ps -o pgid= -p "$(pgrep -nf 'glasshouse --chooser')" | tr -d ' '); for p in $(pgrep -g "$pg"); do ls -l /proc/$p/fd 2>/dev/null; done | grep -c renderD` and note the count (0 expected).

## L8. Opening folders and "Show in folder"

- [ ] **L8.1** Turn on "Open folders with glasshouse" → `xdg-open ~/Documents`, `gio open ~/Documents` (GNOME, Cinnamon, MATE) or `kde-open ~/Documents` (KDE) opens it in glasshouse, and so does a folder opened from another app (a terminal's or an editor's "Open containing folder").
- [ ] **L8.2** Turn on "Show files for other apps" → with the desktop's file manager not running, a browser's downloads "Show in folder" (Firefox and Chromium) opens glasshouse with the file selected, in front. With glasshouse already running behind another window → the file opens in a new window of the running glasshouse, in front (one glasshouse window process: `pgrep -a glasshouse` shows it and the `--dbus` one).
- [ ] **L8.3** With Nautilus (or Dolphin) running → Preferences says which program holds the name, and "Show in folder" still goes to it (expected). After quitting it, or logging out and in → glasshouse.
- [ ] **L8.4** On the X11 desktop, follow the [per-desktop table](../INTEGRATION.md#per-desktop) for its file manager and xdg-open. Note anything the table doesn't say.
- [ ] **L8.5** Turn both off → the previous folder app is back (`xdg-mime query default inode/directory`), and "Show in folder" goes to the desktop's file manager.

## L9. Drag and drop with other apps

Run on GNOME Wayland (Nautilus), KDE Wayland (Dolphin) and the X11 desktop (its file manager).

- [ ] **L9.1** **Out:** drag a file from glasshouse past the window's edge into Nautilus or Dolphin → it's copied; the original stays.
- [ ] **L9.2** Drag several files, a folder, and a file whose name has spaces and accents → all copied, names intact.
- [ ] **L9.3** Drag into a browser's upload field (Firefox and Chromium) → it uploads. Into a terminal → it types the path.
- [ ] **L9.4** Drag out, then back into glasshouse before dropping → it behaves as a drag inside glasshouse (a move, unless Ctrl is held).
- [ ] **L9.5** **In:** drag files from Nautilus or Dolphin onto a folder row, the empty part of the list, a tab, a breadcrumb and a sidebar folder → copied there, and the target lights up while you hover.
- [ ] **L9.6** A drop onto a name that exists → asked whether to replace, keep both or skip. Ctrl+Z undoes the drop.
- [ ] **L9.7** Drag a download from the browser's downloads list into glasshouse → copied.
- [ ] **L9.8** Inside glasshouse: a plain drag moves, Ctrl+drag copies, and the label at the pointer changes as you press Ctrl.
- [ ] **L9.9** **Tabs and split view:** View → Split → Split Side by Side, then drag a tab within its tab bar, onto the other pane's tab bar, and onto the other pane's files → it reorders or moves there, and a line or a shaded pane shows where it will go. Unsplit with two tabs, drag one to the left, right, top or bottom quarter of the file list → the view splits that way with the tab in the new pane. Escape during a drag cancels it.
- [ ] **L9.10** With one tab open, drag the tab → the window moves, as dragging the title bar does (Wayland and X11).
- [ ] **L9.11** **Tab to another window:** two windows, each with a few tabs. Sort a tab's folder by size, go into a subfolder and type a filter, then drag that tab out of its window over the other window's tab bar → a line shows where it will go, and the tab's name follows the pointer. Let go → the tab is there with its folder, sort, filter and Back history, that window has the focus, and the tab is gone from the first one. Over the other window's file list, the outer quarter splits the view and the middle adds the tab to it (a shaded half or pane shows which). Over its sidebar or toolbar → a new window.
- [ ] **L9.12** **Tab to a new window:** drag a tab out and let go over the desktop, then over another app's window → each time a new window opens with that tab, the size of the first. On X11 the pointer is over its tab and the window is inside the screen, even near an edge or a panel; on Wayland the desktop places it. Drag the only tab of a split view's pane out → the view unsplits.
- [ ] **L9.13** **Escape:** drag a tab out of the window and press Escape while it's outside → the name and the mark go, and the tab stays where it was. Drag it out and back into its own window before letting go → it's a move inside the window, as in L9.9, never a new window.
- [ ] **L9.14** **On GNOME Wayland and on KDE Wayland,** run L9.11–L9.13 with the mouse. Be sure that a drop on the desktop opens a window and that Escape doesn't. If either goes the other way, attach the lines with `tab_drag` from the log (Help → Open Log Folder): they say what the desktop reported.
- [ ] **L9.15** After any tab drag out of a window, drag a file in that window at once → the drag starts the first time. No text is selected by the drag (in the preview pane or a field), and files from Nautilus or Dolphin still drop into every window (L9.5).
- [ ] **L9.16** **Move to New Window** on a tab's right-click menu → a new window opens in front with that tab, and the tab leaves the first window. The item isn't there for a window's only tab. A private tab (File → New Private Tab) moved by the menu or by a drag stays private.
- [ ] **L9.17** **Files to another window:** two windows. Drag a file from one window's list onto a folder in the other's, then another file onto the empty part of its list → the label at the pointer says "move …", the files move, and the first window's list drops them by itself. Ctrl+Z in the second window puts the last one back. Hold Ctrl as the drag leaves the first window → "copy …", and the original stays. Drag a folder to a window showing another drive or filesystem → it moves. A file from Nautilus or Dolphin still copies (L9.5).
- [ ] **L9.18** Right after a drag of files out of a window (into Nautilus, Dolphin or another glasshouse window), drag a file in that window → the drag starts the first time, and nothing is clicked where the drag ended.
- [ ] **L9.19** **A window at the screen's edge:** maximize glasshouse, then drag a file to the top edge of the screen and on to Nautilus or Dolphin, or a second glasshouse window, on another monitor or workspace if you have one → the drag leaves the window at the edge (the label at the pointer goes and the desktop's drag takes over). The same with the window tiled to the left half (Super+←) and dragged past the screen's left edge, and with a tab instead of a file. On a single screen, just check that the label at the pointer goes as you reach the edge.

## L10. Reveal, default apps and the trash

- [ ] **L10.1** Right-click a file → Reveal in File Manager, with glasshouse not the file manager → the desktop's file manager opens its folder with the file selected. With "Show files for other apps" on and no other file manager holding the name → the file is selected in glasshouse's current window.
- [ ] **L10.2** Enter on a file → it opens in the app `xdg-mime query default <type>` names. A type with no app → glasshouse says so and offers Choose App….
- [ ] **L10.3** Open With lists the apps installed for the type, Flatpak apps included, default first; choosing one opens the file in it.
- [ ] **L10.4** Move to Trash a file and a folder → `gio trash --list` lists them, and Nautilus's or Dolphin's Trash shows them with their original location.
- [ ] **L10.5** Restore one in glasshouse's Go → Trash → it's back, and gone from `gio trash --list`. Restore one from Nautilus or Dolphin → glasshouse's Trash view drops it.
- [ ] **L10.6** Move to Trash, then Ctrl+Z → restored. Empty Trash → `gio trash --list` prints nothing.
- [ ] **L10.7** Move to Trash on a USB stick → it goes to that drive's own trash, and the desktop's Trash shows it.

## L11. Terminal, git and archives

- [ ] **L11.1** The terminal drawer lists your login shell first, then the other shells installed, then one profile per host in `~/.ssh/config`. Each opens in the current folder and follows it.
- [ ] **L11.2** Open in Terminal on a folder → `$TERMINAL` if set, else the first of kitty, alacritty, foot, wezterm, konsole, gnome-terminal, xfce4-terminal, x-terminal-emulator and xterm that's installed, in that folder.
- [ ] **L11.3** Git Pull and Push with an ssh remote whose key is in the agent → work. With a key that needs a passphrase and no agent → fails at once with a hint; nothing hangs.
- [ ] **L11.4** Create and extract `.zip`, `.tar.gz`, `.tar.zst` and `.7z` → they work and the desktop's archive manager opens them. Without a 7-Zip installed, `.7z` → glasshouse says one is needed.

## L12. Updates

Needs two releases with the update check (any after 0.2.0): install the older one, while the newer one is the latest on GitHub.

- [ ] **L12.1** Edit → Preferences → Updates → "check for updates automatically" is off on a first run, and Preferences says what a check sends. Help → Check for Updates on the newest release → "glasshouse X is the newest version." With the network off → "Couldn't reach the update server…".
- [ ] **L12.2** **.deb** of the older release: Help → Check for Updates → "X is out" with the release notes, the .deb notice and its `sudo apt install ./…` line, and no Install button. Download opens the new .deb's link in the browser.
- [ ] **L12.3** **AppImage** of the older release, in a folder you own, with a second window open: Install and restart → progress, then both windows come back at the new version (Help → About) with their tabs; the file keeps its name and its `sha256sum` matches the new AppImage's line in `SHA256SUMS`.
- [ ] **L12.4** An AppImage in a folder you can't write to (copy it to `/opt` as root) → the dialog offers the download, not Install.
- [ ] **L12.5** The older release with the automatic check turned on: start it → within a minute, a "glasshouse X is out." toast. Start it again the same day → no toast.

## L13. Several windows and a second launch

Every glasshouse window is in one process, as a browser's are. `pgrep -a glasshouse` lists it (plus a `--dbus` process if L7 or L8 is on); WebKit's own processes are `WebKitWebProcess` and `WebKitNetworkProcess`.

- [ ] **L13.1** File → New Window (Ctrl+N) → a second window opens in front, at home. One glasshouse window process.
- [ ] **L13.2** **Focus, on each desktop (GNOME Wayland, KDE Wayland, X11):** with glasshouse open behind another window, start it again from the dock, the app grid or the launcher → a new window opens in front with the keyboard focus (type a letter: the file list jumps to it). Not expected: a "glasshouse is ready" notification, a window behind the others, or only a highlighted dock icon. Still one window process.
- [ ] **L13.3** From a terminal, with glasshouse running: `glasshouse ~/Documents` → the prompt comes back at once, and a window on Documents opens in the running app. Note whether it takes the focus (a terminal gives no startup ID, so on Wayland it may only ask for attention).
- [ ] **L13.4** **Restore:** three windows with different tabs, one of them split, each sized differently; focus the middle one, then File → Quit (Ctrl+Q) → all three close. Start glasshouse → all three come back with their tabs, split and size (and place on X11), and the one you focused last is in front.
- [ ] **L13.5** Close one of three windows with its close button, then Ctrl+Q, then start → the two that were left come back. Close the last window with its button and start → that window comes back.
- [ ] **L13.6** Private tabs (File → New Private Tab) aren't brought back; a window with only private tabs doesn't come back.
- [ ] **L13.7** With no glasshouse running, `glasshouse ~/Downloads` → one window on Downloads, and your saved windows don't open. Then start glasshouse from the launcher → the saved windows open beside it. Ctrl+Q and start → all of them come back, the Downloads window too.
- [ ] **L13.8** **Shared settings:** two windows. Change the theme and the zoom in one → the other follows at once. Pin a folder, tag a file and add a remote in one → the other's sidebar shows them.
- [ ] **L13.9** A terminal open in each of two windows. Close one window → its shell ends (`pgrep -a bash` or your shell), and the other window's terminal keeps working. A long copy with the progress tray in one window → the other window's tray doesn't show it.
- [ ] **L13.10** Move tabs between three windows (L9.11, L9.12), then Ctrl+Q and start → every tab comes back in the window it was moved to, once, and the private ones don't come back.

## L14. Copy, Cut and Paste with other apps

Copy, Cut and Paste use the desktop's clipboard, so they work with the file manager, with other apps and between glasshouse windows. Run on each desktop: the automated run covers X11 only (xclip under Xvfb), so **on Wayland every line is a first check**.

- [ ] **L14.1** **Out:** select two files and a folder (one name with spaces and accents), Ctrl+C, then Ctrl+V in Nautilus (GNOME 43 or later), Dolphin, and one of Thunar, Nemo or Caja → all copied, names intact; the originals stay.
- [ ] **L14.2** Ctrl+X on a file → its row dims. Ctrl+V in the file manager → the file moves. Back in glasshouse the file is gone from the list; Ctrl+V in another folder says "nothing to paste: 1 item no longer there".
- [ ] **L14.3** Copy a file in glasshouse and paste into a terminal and a text editor → its path. Into a mail or a chat app (Thunderbird, a browser's upload field with Ctrl+V) → it's attached where the app takes files.
- [ ] **L14.4** **In:** Ctrl+C on files in the file manager, Ctrl+V in glasshouse → copied. A name that exists → asked whether to replace, keep both or skip. Ctrl+Z undoes the paste.
- [ ] **L14.5** Ctrl+X in the file manager, Ctrl+V in glasshouse → the files move. Ctrl+V a second time → "nothing to paste: … no longer there".
- [ ] **L14.6** **Honest cut:** Ctrl+X on a file in glasshouse, then copy some text in another app → the row is no longer dimmed (on Wayland: at the latest when glasshouse has the focus again), and the file is where it was.
- [ ] **L14.7** **Between windows:** two glasshouse windows. Ctrl+X in one (the row dims in both, when both show the folder), Ctrl+V in the other → the file moves, no row is dimmed, and Ctrl+Z in the window that pasted moves it back. The same with Ctrl+C → a copy.
- [ ] **L14.8** Cut two files and paste where one of the names exists, then choose Skip → one moves; the skipped one is still dimmed and can be pasted elsewhere.
- [ ] **L14.9** **Text:** Copy Path (Ctrl+Shift+C), then paste in an editor → the path. The same for the right-click menu's Copy as Command, a checksum from Properties, and the preview pane's copy button.
- [ ] **L14.10** Copy files in a remote folder of the file manager (`sftp://`, `smb://`) or in its Trash, Ctrl+V in glasshouse → a note that the items aren't on this computer; nothing is pasted.
- [ ] **L14.11** **After closing:** copy files in glasshouse, close every glasshouse window, then Ctrl+V in the file manager. With a clipboard manager running (GNOME and KDE have one built in; on X11 xfce4-clipman, Klipper, clipit) the files should still paste: note the desktop where they don't.
- [ ] **L14.12** **Nautilus 42 or earlier** (Ubuntu 22.04): files copied there paste in glasshouse. Files copied in glasshouse don't paste there (a known limit: that Nautilus reads only its own text form); dragging works.

## L15. Linked folders and FAT drives

- [ ] **L15.1** `ln -s ~/Documents ~/docs-link`, then Go to Path `~/docs-link` and open a subfolder → the breadcrumb and the tab stay under `docs-link` (before, the subfolder opened under `Documents`). Back, Up and a new tab from there agree.
- [ ] **L15.2** In that linked folder: tag a file, pin a subfolder, rename a file, cut and paste one into a subfolder, Move to Trash; Ctrl+Z and Ctrl+Y after each → each works as in any folder, and the tag follows the file each time. A file made there from a terminal shows up without a refresh. In a linked git repository the status column fills in.
- [ ] **L15.3** Reveal in File Manager on a file in the linked folder → the file manager opens with the file selected.
- [ ] **L15.4** A file tagged in the linked folder by an earlier build → its tag shows when the folder is opened by its real path, and under TAGS in the sidebar; note that it does not show through the link.
- [ ] **L15.5** On a FAT or exFAT USB stick, and on an SMB share: New File, Rename and Bulk Rename to `a:b`, `what?`, `x.` and `CON` → each is refused with a reason ending "on this drive". The same names in the home folder → accepted.
- [ ] **L15.6** Split the view with one pane on `~/docs-link` and the other on `~/Documents`. Drag a file from one pane to the other → a toast says it is already there; no "already exists" question, and nothing goes to the trash. With Ctrl held → a copy named `… (copy)`.
- [ ] **L15.7** On the FAT or exFAT stick and the SMB share, with a file `Notes.txt` there: New File `NOTES.TXT`, Rename another file to `notes.txt`, and Bulk Rename two files to names that differ only in case → each is refused as already taken, before anything is tried. Paste a file named `notes.txt` there → the "already exists" question, not the drive's own error. In the home folder the same names are allowed.

## L16. Screen reader (Orca) and keyboard only

Orca on GNOME (Super+Alt+S turns it on and off) or `orca` in a terminal elsewhere; note Orca's and WebKitGTK's versions. WebKitGTK builds its own accessibility tree, and no automated check reads it: CI checks Chromium's tree for the same pages (`pnpm site:capture a11y`), and WebKitGTK's was read once by a script (`docs/plans/completed/a11y.md`), with no screen reader. So what's read here is the first real test on Linux. Use a folder of a few thousand files for L16.3.

- [ ] **L16.1** Start glasshouse with the screen reader running → it says the window, then the file list ("Files in <folder>", a grid or table) and the first row. No click is needed first.
- [ ] **L16.2** ↓ and ↑ in the file list → each row is read: its kind for a folder, name, size and date, and "selected". Shift+↓ → the added row is read as selected. Ctrl+A → no long silence or freeze in a folder of a few thousand files.
- [ ] **L16.3** A folder of a few thousand files: End, Home, Page Down → the row landed on is read each time, with its place ("row 3,000 of 3,001" or the like), not a wrong row or nothing.
- [ ] **L16.4** Enter on a folder → "<folder>: N items" is said, then rows read as before. Backspace or Alt+↑ → the parent is said the same way.
- [ ] **L16.5** Home, then ↑ → the focus goes to a column header, read with its sort ("name, sorted ascending"). ← and → read the other headers. Enter → "sorted by …, descending" and the header's sort changes. ↓ → back in the rows.
- [ ] **L16.6** Ctrl+3 (Icons), Ctrl+4 (Tiles), Ctrl+5 (Grid) → the list is read as a list of items; each item's name, ", folder" for a folder, and "selected". Ctrl+1 goes back.
- [ ] **L16.7** Ctrl+T twice, then Ctrl+Tab → the tab shown is said. Ctrl+\\ (split) → the focus is still in a file list, named "…, pane 1" or "pane 2"; Ctrl+F6 moves to the other and says its name.
- [ ] **L16.8** F2 → "rename" dialog, its question and the field are read; typing works; Esc closes it and the focus is back on the same row. An empty name and Enter → the error is read at once.
- [ ] **L16.9** Shift+Delete → the question is read without moving ("Permanently delete 1 item?"), the focus is on a button, Tab stays inside the dialog (it never reaches the file list behind), Esc cancels.
- [ ] **L16.10** Ctrl+P → "Command palette", an edit field; ↓ reads each command with its shortcut; typing filters and the number of results is said; Esc gives the focus back to the file list.
- [ ] **L16.11** Ctrl+, → "preferences" dialog. Tab reaches the filter, the categories and the settings; a category reads as current; a filter with no match says "No settings match …". Help → About and Help → Keybindings Cheatsheet read as dialogs with names.
- [ ] **L16.12** Copy a file (Ctrl+C, Ctrl+V in another folder), then delete it → each toast (what was copied, what went to the trash) is read once, without the focus moving.
- [ ] **L16.13** With the screen reader's own navigation (Orca's flat review, or structural navigation where it's on): the tab bar reads as tabs with "Close tab <name>" buttons and a "New tab" button; the window buttons read "Minimize", "Maximize" or "Restore", "Close"; the toolbar's buttons and the breadcrumb ("Folder path") have names in words; no control is read as a lone symbol. Note any that is.
- [ ] **L16.14** The same way, in the Inspector (View → Inspector, a file selected): "edit permissions" is a button; after it, each permission is a checkbox that Space toggles; "apply" and "cancel" are buttons.
- [ ] **L16.15** Keyboard only, no screen reader: after any dialog, the palette, a menu (Alt, Esc) or a split, ↓ moves in the file list at once. Note any step after which the arrow keys do nothing until a click.
- [ ] **L16.16** Known gaps, to note but not report: a row's buttons inside the sidebar are reached with the screen reader's own navigation, not the keys. (The terminal's tab strip and Miller's side-column rows were gaps until 12-18; see L16.33 and L16.34.) (Until 12-04 the toolbar, the Inspector, the status bar and toasts weren't reachable with keys; see L16.20 and on.)
- [ ] **L16.17** A German or Nordic keyboard layout (Settings → Keyboard): Ctrl+# (German: the key left of Enter) or Ctrl+' (Nordic) → the view splits, as Ctrl+\\ does on a US layout. Ctrl+AltGr+ß or Ctrl+AltGr++ may or may not; the menu item always does.
- [ ] **L16.18** Settings → Accessibility → High Contrast, with glasshouse's theme on System → a high-contrast theme is used; the focused row, the selected rows and the focused tab are each clearly marked.
- [ ] **L16.19** Settings → Accessibility → Reduce Animation, with Preferences → effects → motion on "system" → menus and dialogs appear at once, with no fade or slide.
- [ ] **L16.20** F6 from the file list → the focus goes, in turn, to the Inspector (when shown), the terminal (when open), the status bar, a notification (only while one is on screen), the tab bar, the toolbar, the sidebar and back to the file list; Orca says each place. In the terminal F6 is the program's, so the round stops there: Shift+F6 goes back out. Shift+F6 goes the other way. Each region gets back the control it had last.
- [ ] **L16.21** In the toolbar, the tab bar, the Inspector and the status bar, Tab and Shift+Tab move between that region's controls and go round inside it; Esc goes back to the file list. In the sidebar and the file list, Tab still goes to the next pane (sidebar → files → other pane → terminal), and the arrow keys still move in the list after each of these.
- [ ] **L16.22** Copy into a folder where something is skipped (a name the drive refuses) → the message stays. F6 to it → "show skipped" is read and Enter opens the list; Tab reaches "dismiss"; Enter on it closes the message and the focus goes back to the file list. A short message (Ctrl+Z with nothing to undo) doesn't time out while the focus is on it.
- [ ] **L16.23** The terminal open (Ctrl+`), the focus in it: Tab completes in the shell as before. F6 stays in the terminal and goes to the program: in Midnight Commander (`mc`): F6 opens its Move dialog, in `htop` it opens Sort. Shift+F6 leaves the terminal for the region before it (the Inspector when shown, else the file list), and F6 from there comes back in. Ctrl+` closes the terminal from inside it, and the focus goes back to the file list (↓ moves in it at once).
- [ ] **L16.24** The sidebar (Orca in focus mode): it reads as a tree, "Places". The group headers read "Pinned", "Tree", "Tags", "Devices", "Remote" with expanded or collapsed and level 1; ↑ ↓ walk headers and rows; → opens a closed header or folder and moves into an open one; ← closes, then goes up to the parent or the header; Enter opens the row (or toggles a header). The shown folder's row reads as current. Folder rows read their level and "2 of 5".
- [ ] **L16.25** The sidebar: on a header, Shift+F10 or the Menu key → its menu (Pinned: "Pin current folder"; Tree: the three switches as checkboxes, Collapse all, Refresh, Change root…; Remote: "Add remote server…"; every group: Move group up/down). Alt+↑ and Alt+↓ move the group; the focus stays on it. With the screen reader's own navigation, the header's +, ⋯ buttons read as "Pin current folder", "Tree options", "Add remote server".
- [ ] **L16.26** The sidebar's Devices: a USB stick's row reads its name, then its sizes and file system. Shift+F10 on it → its menu, with Eject (or Unmount); Eject from there works as the ⏏ button does. With the screen reader's own navigation, the button reads "Eject <name>".
- [ ] **L16.27** Menus: F10 → "File" is read as the menu bar's first item; → reads "Edit"; ↓ reads "Undo, Ctrl+Z"; Esc reads "Edit" again and a second Esc returns to the file list. In View, "Show Hidden Files" reads as a checkbox with its state, and Display Mode's modes as radio items, one checked. Shift+F10 on a file reads the menu's first item at once. The palette button isn't read as part of the menu bar.
- [ ] **L16.28** Miller Columns (Ctrl+7): the left column reads "Parent folder, <name>" with the current folder marked; moving onto a folder, the right column reads "Contents of <folder>"; onto a file, "Details of <file>". Ctrl+1 goes back.
- [ ] **L16.29** Preferences → terminal → screen reader mode on; open the terminal and run `ls` → the output is read. Turn it off with the terminal open → new output is no longer read, without a restart.
- [ ] **L16.30** The details view: a folder's size, an empty tag cell and an empty git cell are not read as a dash (they are drawn as one). Icons (Ctrl+3): a folder reads "<name>, folder".
- [ ] **L16.31** Colors: in Solarized Light, Nord and Tokyo Night Day, a modified file's git letter, an error message and a danger menu item (hover File → Delete Permanently: it keeps the menu's background, red text and a thin red ring) are all easy to read. Select a modified file: its name and letter take the row's text color.
- [ ] **L16.32** The open and save dialog (a portal app's File → Open): Orca says "Open File" or the app's title; ↓ reads the rows at once (the list has the focus). In Save, Enter with an empty name says "type a name", again on a second Enter; saving over a file reads the "replace" question.
- [ ] **L16.33** The terminal drawer open with two terminal tabs (the + button): F6 from the file list → the terminal's tab strip is its own stop, before the terminal's screen; Orca reads "Terminal tabs", a tab list, and the current tab as selected. ← and →, Home and End move between tabs and show each; Delete closes one, and the focus goes to the tab shown next. With Orca's own navigation, each tab has a "Close <name>" button after it. Tab reaches the + button. With more than one shell profile (Preferences → terminal), Enter or ↓ on it opens a menu of them: ↑ ↓ move in it, Enter opens a tab with that profile, Esc closes the menu and the focus goes back to +. With one profile, Enter on + opens a tab. With the drawer closed, F6 skips both.
- [ ] **L16.34** Miller Columns (Ctrl+7): click a row in the left or right column, or move Orca's cursor onto one → Enter or Space does what a click on the row does (a folder in the left column goes there), Shift+F10 or the Menu key opens that row's menu, Esc goes back to the file list. A focused row shows a ring.
- [ ] **L16.35** The open and save dialog: type in its search box at once after it opens → Orca reads the first result count ("N results"), not only from the second search on.

## L17. Devices in the sidebar

Have a USB stick, and if you can an external USB disk with two partitions, a card reader, a disc drive and a share on another machine. Use sticks and shares of your own with nothing on them you'd miss.

- [ ] **L17.1** With glasshouse open, plug in a USB stick → its row appears under DEVICES within a couple of seconds, in every open glasshouse window, with its label, how full it is and its file system. On a desktop that mounts sticks itself (GNOME, KDE) it's mounted; elsewhere (sway, Hyprland, niri) it's dimmed and says "not mounted". Pull it out → the row goes the same way.
- [ ] **L17.2** A row that says "not mounted" → nothing mounts it while you only look: wait a minute, refocus the window, restart glasshouse, and it's still not mounted (`findmnt` agrees). Click it → it mounts and its folder opens. Right-click → Mount does the same.
- [ ] **L17.3** The stick's row has a small eject button; click it (or right-click → Eject) → the row goes within a few seconds, a notice says the stick can be removed safely, and its light, if it has one, goes off. An external disk with two mounted partitions → Eject takes both rows at once.
- [ ] **L17.4** Right-click a mounted stick → Unmount → the row stays, dimmed, "not mounted", and a notice says so. Click it → mounted again.
- [ ] **L17.5** Open a terminal and `cd` into the stick, then Eject → a message that says it's in use and names the program (the shell), with no other dialog; the row stays. Leave the folder and Eject again → it goes.
- [ ] **L17.6** With a tab showing a folder on the stick, a second pane (Ctrl+\\) on another of its folders, and a second window (Ctrl+N) on it too → Eject, or pull the stick out: each of those tabs goes to the home folder, and tabs elsewhere stay where they are. Back in such a tab shows an error for the folder that's gone, not a hang.
- [ ] **L17.7** A volume that needs approval to mount (an internal partition that isn't mounted, such as a Windows partition on a dual-boot machine) → click it: the desktop asks for a password. Cancel → a quiet notice that it wasn't mounted, and no error dialog. On a session with no password prompt of its own (a bare sway or niri with no polkit agent) → the same quiet notice within a few seconds, and nothing hangs.
- [ ] **L17.8** What's listed with nothing plugged in: `/`, a separate `/home` or data disk if the machine has one. Not listed: `/boot`, `/boot/efi`, snaps (`/snap/…`), Flatpak's or the portal's mounts, `/run/user/…`. Start a Docker or Podman container → no row appears for it. In the AppImage build → no row for the AppImage's own mount (`/tmp/.mount_glass…`).
- [ ] **L17.9** Mount an NFS or SMB share under `/mnt` (as root), and an sshfs or rclone mount in a folder of your home → each appears as a row with the server icon without a restart, and opens. Unmount it → the row goes.
- [ ] **L17.10** In GNOME's Files (or `gio mount smb://server/share`), connect to an SMB share, and plug in an Android phone set to file transfer → a row for each appears ("share on server", the phone's name) and opens; disconnecting takes it away.
- [ ] **L17.11** With a network share's row showing, take its server off the network (or stop the sshfs server) → glasshouse keeps working. After the next device change (plug a stick in), or on coming back to the window, the list updates within a few seconds, with the dead share's row showing no numbers. Note how long a tab opened on the dead share itself takes to give up.
- [ ] **L17.12** A disc in a CD or DVD drive → a row with the disc icon; Eject opens the tray and the row goes.
- [ ] **L17.13** Minimize glasshouse, plug one stick in and pull another out, restore the window → DEVICES is right within a couple of seconds. The same with DEVICES collapsed (click its title), then expanded.
- [ ] **L17.14** On a laptop, leave glasshouse open with DEVICES showing and nothing happening → `top` shows it using no CPU, and the laptop dims, locks and suspends after its usual times.
- [ ] **L17.15** Give a stick an odd label (`sudo fatlabel /dev/sdX1 '<b>X</b>'`, or an 11-character one in another script) → it shows as that text, and the row and its menu work.
- [ ] **L17.16** With a tab on the stick, quit glasshouse, pull the stick out, start glasshouse → that tab opens on the nearest folder that's still there (`/run/media/<you>` or the mount point's parent), with no error.
- [ ] **L17.17** In WSL (WSLg): DEVICES lists `/` and the Windows drives (`/mnt/c`…) and not `/mnt/wsl` or `/mnt/wslg`.
- [ ] **L17.18** In the folder picker (Move to…, with a file selected) → its drives column lists the mounted rows only, and each opens.
- [ ] **L17.19** **A folder holding a dead mount:** `mkdir ~/mnt-test && sshfs server: ~/mnt-test`, then stop the server's ssh (or take it off the network) and open your home folder in glasshouse → the folder lists within about a second, with `mnt-test` as a folder with no size or date. Refresh and sort by size → no wait either. With the server back, refresh → its date shows. (Opening `mnt-test` itself still waits on the server.)

## L18. Regional formats, keyboard layouts and odd names

What follows the system: the order of names, how sizes, dates and counts are written, and which keys the shortcuts are on. The choices are in `docs/decisions/2026-11-23-locale-and-names-*.md`. None of it was tried on a real keyboard or with a real screen: the tests feed the page events and locales.

- [ ] **L18.1** Start it from a terminal as `LC_ALL= LC_TIME=de_DE.UTF-8 LANG=en_US.UTF-8 glasshouse` (the locale must be generated: `locale -a`) → the Modified column reads like "23.11.2026, 14:05" while sizes keep the English decimal point ("5.2 kB"). With `LANG=de_DE.UTF-8` alone → sizes read "5,2 kB" too.
- [ ] **L18.2** `LC_ALL=C glasshouse` → dates are ISO ("2026-11-23 14:05"), as before this change.
- [ ] **L18.3** `LC_TIME=en_US.UTF-8` → "11/23/2026, 2:05 PM": the whole date shows in the Modified column at the default window width, in List, Compact and Details, and at Preferences → Appearance → text size at its largest. The Size column shows "999 bytes" whole. Sizes count in 1000s: `truncate -s 1000000 f` → "1.0 MB", and `truncate -s 5452595 g` → "5.5 MB" in the list and "5.5 MB (5,452,595 bytes)" in Properties, as GNOME Files shows them.
- [ ] **L18.4** Preferences → Files → dates → ISO → every date goes back to "2026-11-23 14:05" at once: the file list, Properties, the Inspector, the trash and the status bar's clock. The example beside the setting shows the choice. Back on "system" after a restart → still the system's format.
- [ ] **L18.5** A folder with `file2.txt`, `file10.txt`, `File3.txt`, `émile.txt`, `Zoe.txt`, `a.txt`, `A.txt` → sorted by name: a.txt, A.txt, émile.txt, file2.txt, File3.txt, file10.txt, Zoe.txt. Click the Name header → exactly the reverse. The sidebar tree, Miller Columns (Ctrl+7) and the folder picker (Move to…) show folders in the same order.
- [ ] **L18.6** A folder of 50,000 or more files (`for i in $(seq 60000); do : > f$i; done`) → sorting by name and reversing it are no slower to the eye than sorting by size.
- [ ] **L18.7** Copy 1 file, then 2 → the toasts and the status bar count "1 item" and "2 items" (no "item(s)" or "file(s)" anywhere). A folder of 12,345 files → the count has the system's grouping ("12,345" or "12.345").
- [ ] **L18.8** A Russian layout (or Greek, Hebrew, Arabic) switched on in the desktop's settings: Ctrl+C, Ctrl+V, Ctrl+A, Ctrl+T, Ctrl+W, Ctrl+P and Ctrl+Z work from the same physical keys as on a US layout, and so does a git chord from the Git menu (Ctrl+G, then its letter). Typing in the filter or a rename field gives that script's letters.
- [ ] **L18.9** A German layout: Ctrl+^ (left of 1) → the terminal opens; Ctrl+ü → back; Ctrl++ (right of ü) → zooms in, not forward; Ctrl+# → split. A French layout: Ctrl+² → terminal; Ctrl+^ and Ctrl+$ → back and forward; the digit row without Shift (Ctrl+&, é, ", ', ( and è) → the view modes of Ctrl+1 to 5 and 7, and Ctrl+à → zoom reset. Ctrl+- on the 6 key zooms out.
- [ ] **L18.10** A layout with AltGr (German): in the filter field, AltGr+Q types @, AltGr+7 and AltGr+0 type { and }, AltGr+ß types \\ → each character appears and nothing else happens (no view-mode change, no split). Outside a text field, the same keys do nothing.
- [ ] **L18.11** `touch "$(printf 'invoice‮txt.exe')"` in a scratch folder → the row reads `invoice` then a small red boxed **U+202E** then `txt.exe`, with the `.exe` last; hovering the mark names it ("right-to-left override"). The same in the tab label after opening a folder named that way, the breadcrumb, the Inspector's title and Properties.
- [ ] **L18.12** That file: F2 → the question shows `invoice[U+202E]txt.exe`; Edit → Shred… and a paste over a file of the same name ("already exists") → the same. Nothing in any dialog reads "invoiceexe.txt".
- [ ] **L18.13** A file with a Hebrew or Arabic name and a long one (40+ characters) in a narrow window → the name starts at the left edge of its cell like its neighbours, the extension chip is after it, and the ellipsis is at the right. F2 → the question's quotation marks sit on both sides of the name.
- [ ] **L18.14** Edit → Shred… on a file → the question says the contents are overwritten 3 times and then deleted, that it can't be undone, and that it can't promise the old data is gone (SSDs, Btrfs and the like, snapshots and backups). On a Btrfs, ZFS or F2FS volume, or an NFS/SMB mount, it also says "This file is on …". Cancel leaves the file; "shred" removes it and the toast says "overwrote and deleted".
- [ ] **L18.15** The `invoice‮txt.exe` file of L18.11: select it → the status bar's path shows the marked name, with `.exe` last. Copy it and paste it twice (the second asks), Move to Trash and Ctrl+Z, Open With, Create Symlink…, Properties, the checksum dialog and a git "stage" on it → every toast, question and tray line shows the mark, never "invoiceexe.txt". The open and save dialog in a folder named that way → its window title (the task bar or Alt+Tab) shows the mark, not a reversed name.
- [ ] **L18.16** With `LANG=de_DE.UTF-8`: a binary file's preview in the Inspector says "binary · first 512 bytes", and in Quick Look (Space) "binary · first 4,1 kB"; Preferences → Appearance's sample rows read "4,2 kB", "2,0 kB" and "18,3 kB". With an English locale the same with points. Nothing says "KB".

## L19. A copy or move that can't take everything

CI runs this against a folder the debug build is told is a FAT drive (e2e flow 8); no real FAT or exFAT drive, and no SMB share, has been used. Make a test folder `mix` in your home: two files, a subfolder with a file, `ln -s` links to a file and to a folder outside it, a file named `a:b.txt` and one named `what?.txt`.

- [ ] **L19.1** Copy `mix` and paste it on a FAT or exFAT USB stick → it stops and asks, one entry at a time. For a link: "can't copy a link", that the drive it's going to can't hold links, and the buttons cancel copy, skip all links, copy all targets, copy target, skip. For a name: "can't copy this name" and the reason, ending "on the drive it's going to". Answer "copy target" for links and "skip" for names → the stick has files with the targets' contents where the links were, and neither bad name. The toast says "copied what 2 links point to, skipped 2 with a name not allowed there" and stays until you press "dismiss" (wait a minute or more to see); "show skipped" lists both paths, as often as it's pressed. A paste that skips nothing → its toast goes by itself after a few seconds.
- [ ] **L19.2** Ctrl+Z → the copy is gone from the stick. Ctrl+Y → it's back, the same as before, and nothing is asked.
- [ ] **L19.3** **Move:** cut `mix` and paste it on the stick, answering "skip all links" and "skip all such names" → two questions; the stick has the rest; `mix` is still in your home holding only the two links and the two names (in their subfolder, if they were in one). The toast ends "(still where they were)". Ctrl+Z → `mix` is whole again and gone from the stick. Ctrl+Y, Ctrl+Z → the same, with no question.
- [ ] **L19.4** **Cancel:** at a question choose "cancel copy", then try Esc and the × → nothing of `mix` is left on the stick. In a move → `mix` is whole.
- [ ] **L19.5** **An SMB share** (mounted with `mount -t cifs`, and one opened through the file manager's "Other Locations", which is under `/run/user/<uid>/gvfs/smb-share:…`): paste `mix` → note for each mount whether it asks about the names, and whether the links are made, asked about, or fail.
- [ ] **L19.6** In your home: add a named pipe (`mkfifo mix/pipe`) and a file you can't read (`chmod 000 mix/secret`), then copy `mix` to another folder in your home → "can't copy a special file" for the pipe and "can't copy one item" for the file; the links and the odd names copy without a question.
- [ ] **L19.7** **The other ways in:** drag `mix` onto the stick's folder in the other pane; right-click → Copy to… and Move to…; Edit → Paste Special → each asks the same question. In Paste Special the question shows over its dialog.
- [ ] **L19.8** **It waits its turn:** copy a large folder that has a link late in it to the stick, and while it runs press F2 on a file and start typing → the question doesn't appear over the rename, and the copy's row in the tray says "waiting for your answer". Finish or cancel the rename → the question appears. Press Enter the moment it does → it isn't answered by that key; Enter again a second later picks "skip".
- [ ] **L19.9** Two windows: start the copy in one and close that window while its question shows → the copy is cancelled and its half-made folder removed.
- [ ] **L19.10** With Orca: the question is read as it appears (its title, then the text), the buttons by name, and the closing toast.
- [ ] **L19.11** While the paste of L19.1 runs with "skip all links", and while a folder's size is counted (L24) → the progress tray's line says "skipped 2" or "1,234 files" in words and numbers of the system's format, never a raw note like "skipped=2".

## L20. Cloud mounts

No real cloud mount has been used: the rules were tested against mount tables written by hand. Any of these will do; note which you used. `rclone mount <remote>: ~/cloud --vfs-cache-mode full -v` (its log shows each file it opens); onedriver; a Google or Nextcloud account in GNOME's Online Accounts, which appears under `/run/user/<uid>/gvfs/`.

- [ ] **L20.1** Open the mount in glasshouse → every file has a cloud mark after its name; hovering it says "on a cloud mount; may need downloading". Folders have none. A file in your home has none.
- [ ] **L20.2** Browse: open subfolders, sort, switch views, scroll → rclone's log shows listings, and no file opened or downloaded.
- [ ] **L20.3** With the preview pane open (View → Inspector), select a text file there → "This file is on a cloud mount. A preview may download it." and a "show preview" button; the log shows nothing opened. Press it → the text shows. Space (Quick Look) on another file → it asks too; on the one already asked for → it shows at once.
- [ ] **L20.4** Find in Files (Ctrl+Shift+F) from a folder that holds both the mount (or a link to it) and ordinary files → matches from the ordinary files only, with a line "N files on a cloud mount weren't searched (they may need downloading)" and "search them too", which then searches them.
- [ ] **L20.5** Find & Replace from the same folder → the confirm says how many files weren't searched and won't be changed, and they aren't.
- [ ] **L20.6** **GVfs is not all cloud:** under `/run/user/<uid>/gvfs/`, a Google Drive or Nextcloud folder (`google-drive:…`, `dav:…` or `davs:…`) → its files are marked. A Windows share (`smb-share:…`), an SFTP server (`sftp:…`) and a phone (`mtp:…`) → not marked, and their previews show at once.
- [ ] **L20.7** `ln -s ~/cloud/<file> ~/to-cloud` → the link in your home has the cloud mark, and its preview asks. A link to a folder there has none.
- [ ] **L20.8** A USB stick mounted in a folder inside the cloud mount (if you can arrange it) → its files aren't marked.
- [ ] **L20.9** Unmount the drive and refresh → the marks are gone from links that pointed there, and the app doesn't stall.
- [ ] **L20.10** With Orca, ↓ onto a file on the mount → "<name>, on a cloud mount; may need downloading" is part of what's read for the row.
- [ ] **L20.11** davfs2 and other FUSE clients not on glasshouse's list aren't recognised (a known limit): if you use one, note its type in `/proc/mounts` so it can be added.

## L21. A zip opened as a folder

CI runs part of this (e2e flow 11). Make a test folder `zips` in your home with: `photos.zip` holding a folder of a few pictures and a text file (make one with `zip -r photos.zip <folder>`); a large zip (over 1 GB unpacked, or one bigger than the free space of a small USB stick); a zip with a password (`zip -e`); a zip made on Windows with non-English names (or one from an old Windows program, whose names are in a DOS code page); `src.tar.gz` and a `.7z`; a `.docx` or `.odt`; and a folder named `not-a.zip`.

- [ ] **L21.1** Double-click `photos.zip` → it opens in glasshouse: the path bar ends in `photos.zip`, its entries are listed, and the line above them says "Read-only: inside “photos.zip”". Open the folder inside, then Back, Forward and Up → each works as in a folder. Up from the zip's root → the `zips` folder, with `photos.zip` selected.
- [ ] **L21.2** Inside it: sort, filter, switch views (Icons, Miller Columns), Quick Look a picture (Space) and a text file → each works. The Inspector shows a preview; the size and date are the entry's.
- [ ] **L21.3** Select `photos.zip` in `zips` without opening it → the Inspector's mime says `application/zip`, and CONTENTS gives the count of files and folders, the unpacked size and the first entries.
- [ ] **L21.4** Inside it, try F2, Delete, Ctrl+X, Ctrl+V, New → Folder (Ctrl+Shift+D), Tag → Add Tag, Git: Stage, Find in Files (Ctrl+Shift+F) → each says why it isn't available ("…is an archive, which is read-only…", "…doesn't look inside archives…") and nothing changes. The right-click menus don't offer them.
- [ ] **L21.5** Enter on a picture inside → it opens in your image viewer, and glasshouse says it's a read-only copy whose changes aren't saved into the zip. Edit and save it in the viewer → the zip is unchanged.
- [ ] **L21.6** **Copy out:** Ctrl+C on two files inside, Ctrl+V in a folder → they're copied; the first time, the toast says other apps can't paste them. Drag a file from inside to another glasshouse pane, then to the desktop or another app's window → both get the file; the zip still has it. Split view, Edit → Copy to Other Pane → the same. Ctrl+Z → each copy is gone again.
- [ ] **L21.7** **Extract:** inside the zip, select a folder → right-click → Extract → Extract Here → it lands in `zips`. Do it again → "already exists", with skip, replace, keep both. Extract to Folder… with nothing selected → everything in the folder shown goes into a new folder; Ctrl+Z removes that folder. On `photos.zip` itself in `zips`: Extract Here and Extract to Folder… → its contents, with the same question for taken names.
- [ ] **L21.8** **Big:** extract the large zip onto the small USB stick → it asks first, saying how much it will write and how little is free; "cancel" writes nothing. A file inside over 256 MB → Enter says it's too large to open and offers Extract To….
- [ ] **L21.9** **Password:** open the zip with a password → it lists; the line above says how many entries are protected. Enter on one → it says it's protected with a password; extracting it asks about it (skip, or cancel).
- [ ] **L21.10** **Names:** the Windows zip's non-English names show as they did on Windows (no `?` or boxes).
- [ ] **L21.11** **Not places:** Enter on `src.tar.gz` and on the `.7z` → a question: Extract Here, Extract To…, or Open with Default App, and each does that. Enter on the `.docx` → it opens in your office app. `not-a.zip` opens as the folder it is.
- [ ] **L21.12** **The setting:** Preferences → files → open archives → "with the default app" → double-click on `photos.zip` opens your desktop's archive manager, as before. Right-click → Open With lists that app in either setting. Set it back.
- [ ] **L21.13** **Gone while open:** with a tab inside `photos.zip`, rename or delete it from a terminal → the tab goes to `zips` and says it can't be read anymore. Restart glasshouse with a tab inside a zip → it opens there again.
- [ ] **L21.14** In the terminal drawer and Open in Terminal from inside the zip → the shell starts in `zips`. Reveal in File Manager on an entry → the other file manager shows `photos.zip`.
- [ ] **L21.15** A zip on a cloud mount (L20): selecting it, the Inspector and restarting with a tab inside it read nothing (the Inspector offers "read it"); Enter reads it.
- [ ] **L21.16** With Orca: the read-only line is read when the zip opens, and the refusals' toasts are read.
- [ ] **L21.17** **Links into a zip:** Ctrl+C on a file inside `photos.zip`, then in `zips` Edit → Paste Special → Paste as Link (symlink), and again as a hard link → a message that a link can't point into an archive, and no link is made. Right-click → Create Symlink… inside the zip, or with a target typed inside it → the same.
- [ ] **L21.18** **Pins:** pin a folder inside a zip that's on the cloud mount (L20), quit, start glasshouse → the pin shows, and rclone's log shows the zip wasn't opened. Click the pin → it opens, reading the zip then.
- [ ] **L21.19** **Dragging out:** drag a file of over 64 MB from inside the large zip to the desktop or another app → no drag leaves the window; a message says it's too large to drag out and to copy and paste it or use Extract. Drag a few small files out and let go the moment the pointer leaves the window → either they're dropped, or a message says to drag again; no drag is left hanging on the pointer.

## L22. Programs glasshouse starts, and terminals

Run L22.1–L22.4 from the **AppImage**, started from a terminal in a folder of your own (`cd ~/Downloads && ./glasshouse_*.AppImage`), on GNOME Wayland, KDE Plasma Wayland and one X11 session. Run L22.5–L22.10 with either package. A local run against a debug AppImage under Xvfb checked L22.1 and L22.9 for git, the drawer's variables and the resident (see `docs/plans/completed/linux-launch-env.md`); no terminal emulator, editor or real desktop was used.

- [ ] **L22.1** **A terminal gets the session's environment:** in glasshouse, right-click a folder → Open in Terminal. In the terminal that opens: `pwd` → that folder. `env | grep -E 'APPIMAGE|APPDIR|ARGV0|OWD|\.mount_'` → nothing. `echo "$LD_LIBRARY_PATH|$GTK_THEME|$PYTHONHOME"` → the same as in the terminal you started the AppImage from (usually `||`). `echo $XDG_DATA_DIRS` → the same as there.
- [ ] **L22.2** **Not X11:** on a Wayland session, `xlsclients` (or `xwininfo -root -tree | grep -i glasshouse`) → glasshouse isn't listed. In the drawer's terminal (Ctrl+`), `echo $GDK_BACKEND` → empty.
- [ ] **L22.3** **Open With keeps the desktop's look:** open a text file with the desktop's text editor (Text Editor, gedit, Kate) through Open With → it has the same theme (dark or light, accent) as when started from the app menu, not plain Adwaita.
- [ ] **L22.4** **The resident from an AppImage:** Preferences → Integration → turn "Open folders with glasshouse" on, quit glasshouse, then run `xdg-open ~` → a glasshouse window opens. In it, Open in Terminal → `env | grep '\.mount_'` prints nothing. `ps -ef | grep -c '[.]mount_'` stays small (one mount per running glasshouse process, not a growing stack). Turn the setting off again.
- [ ] **L22.5** **The default terminal:** with no `$TERMINAL` set and nothing chosen in Preferences, Open in Terminal → GNOME 47+ (Fedora 41+, Ubuntu 25.10+): Ptyxis, or GNOME Console, or GNOME Terminal on older releases; KDE: Konsole; Xfce: Xfce Terminal; MATE, LXQt, Cinnamon, COSMIC: their own. Each opens in the folder. Note any desktop where it doesn't.
- [ ] **L22.6** **`$TERMINAL`:** start glasshouse with `TERMINAL="kitty --single-instance"` (or another installed terminal with an option) → Open in Terminal opens it in the folder, using the option. With `TERMINAL=nosuchterm` → an error naming `$TERMINAL` and Preferences, not some other terminal. (Where xdg-terminal-exec is installed, it comes before `$TERMINAL`; check with it removed or on a release without it.)
- [ ] **L22.7** **Preferences → terminal → external terminal:** it lists "automatic: <what it starts>" and the installed terminals glasshouse knows. Pick one → Open in Terminal, the drawer's ↗ button ("open in external terminal") and an app with `Terminal=true` (Open With → htop, if installed) all open in it. Uninstall the picked one (or pick one, quit, remove it) → the row shows it as "(not installed)" and Open in Terminal says to pick another.
- [ ] **L22.8** **The drawer's terminal** with glasshouse started from the app menu (not a terminal): `echo $TERM $COLORTERM $TERM_PROGRAM` → `xterm-256color truecolor glasshouse`. `htop` or `vim` run full-screen, in color. `ls --color` shows colors.
- [ ] **L22.9** **Apps for another desktop:** copy an app's entry to `~/.local/share/applications/test-kde-only.desktop`, give it `Name=KDE only test`, `OnlyShowIn=KDE;` and `MimeType=text/plain;`, then run `update-desktop-database ~/.local/share/applications`. On GNOME, Open With on a `.txt` file → it isn't listed; on KDE → it is. With `NotShowIn=GNOME;` instead → listed everywhere but GNOME. Delete the file afterwards.
- [ ] **L22.10** **Focus:** with another app's window in front, open a file in an app that isn't running (Open With, or double-click with the default app) → on GNOME and KDE Wayland its window opens in front and focused, with no "is ready" notification. Reveal in File Manager (right-click), with another file manager as the default → that file manager's window comes to the front. On X11, the busy pointer shown while an app with `StartupNotify=true` starts ends when its window appears, and no busy pointer shows for other apps.

## L23. Menu items that do what they say

CI checks Zoom Pane, the arrow keys in Icons and Terminal → Open in New Window in a real window (e2e flow 9); full screen only with a window manager started on the test display (`E2E_WM=marco`), never on a real desktop. Do these on GNOME on Wayland, Plasma on Wayland and one X11 session.

- [ ] **L23.1** **Full screen:** F11 → the window covers the whole screen, with no panel, dock or desktop title bar. View → Full Screen has a ✓, and the app's title bar shows an "exit full screen" button at the right. Press it → the window is back where it was, at the size it was. View → Full Screen does the same as F11.
- [ ] **L23.2** F11 in the Go to Path prompt (Ctrl+L), in the filter box and in the terminal drawer → full screen on and off, and the text typed there stays. Esc while full screen → closes what's open as usual, and doesn't leave full screen.
- [ ] **L23.3** Preferences → window controls hidden, then F11 → the "exit full screen" button is still there, and works.
- [ ] **L23.4** **Quit while full screen:** resize the window to about half the screen, F11, then Ctrl+Q → start glasshouse again → the window opens at the half-screen size, not full screen and not screen-sized. The same with a maximized window → it comes back maximized. With two windows: make the second full screen and close it with Ctrl+W on its last tab (or its close button), then File → New Window → the new window has the second window's earlier size.
- [ ] **L23.5** **The desktop's own full screen** (GNOME: set a shortcut in Settings → Keyboard → "Toggle fullscreen mode"; Plasma: the window menu, Alt+F3 → More Actions → Fullscreen; X11: the window menu) → the ✓ and the exit button appear too; the exit button and F11 leave it. Quitting while full screen this way is L23.13.
- [ ] **L23.6** **Zoom Pane:** unsplit, View → Split → Zoom Pane isn't there; the palette (Ctrl+P, "zoom", "swap", "other pane") doesn't offer Zoom Pane, Focus Other Pane, Swap Panes, Close Split, Copy to Other Pane or Move to Other Pane. Split (Ctrl+\), scroll the left pane halfway down, click in the right pane, then View → Split → Zoom Pane → only the right pane shows, the item has a ✓, and its tab bar has a "zoomed" button. Ctrl+F6 → the left pane shows alone, scrolled where it was. The "zoomed" button → both panes. Zoom again and close the split (Ctrl+\) → one pane; split again → both show.
- [ ] **L23.7** **Terminal → Open in New Window** in a folder whose name has a space → a new window on that folder with the terminal drawer open, its prompt in that folder. The first window's terminal is as it was. From a private tab → the new window is an ordinary one.
- [ ] **L23.8** **Arrow keys in Icons, Tiles and Grid** (View → Display Mode), in a folder of 50 or more files: Right and Left go through the files in reading order, on to the next row at a row's end; Down and Up move a row in the same column; Down from the row above a short last row goes to the last file; Home and End go to the first and last; Page Down and Page Up move a screenful. Resize the window so the columns change, and zoom to 150% (Ctrl+=) → the keys follow the new columns.
- [ ] **L23.9** In the same modes: Shift+arrows select from where you started to the focused file in reading order (a block of rows, as in a file list); Ctrl+arrows move the focus ring and leave the selection; Ctrl+Space adds or removes the focused file. With Orca, each move reads the focused file's name.
- [ ] **L23.10** **From 0.2.0:** with 0.2.0 set to "Grid (thumbs)" or "Tree Flat" before upgrading → the new version opens in Grid or Compact List. Ctrl+6 does nothing. The menus and the palette have no Clipboard Stack, File Queue, Expand Selection to Folder or Tree Flat; File → New Private Tab is what New Private Session was.
- [ ] **L23.11** Linux has no Copy as UNC, Copy Path (WSL) or Paste as Shortcut; it has Tools → Batch Permissions… and Change Owner (chown)…, File → New → Script (.sh) and Go → Root /.
- [ ] **L23.12** **They say what happened:** Edit → Shred… with nothing selected → "select a file to shred". Copy two files, then Edit → Paste Special → Paste as Link (symlink) in the folder they're in → a red toast "created 0 of 2 symlinks:" and the reason. Right-click a file → Create Symlink… → the target starts as that file, and the link's name is free in this folder ("name (2)"). Select → Select Modified (Git) in a folder with no changes → "nothing here has changes in git". File → Open in Terminal with no terminal installed that glasshouse knows (a minimal VM) → an error saying so, not nothing.
- [ ] **L23.13** **Quit from the desktop's own full screen:** resize the window to about half the screen and move it, make it full screen with the desktop's shortcut or window menu (L23.5), then Ctrl+Q → start glasshouse again → it opens at the half-screen size (and, on X11, place), not full screen and not screen-sized. The same from a maximized window → it comes back maximized. With two windows, the second made full screen this way and closed with its close button, then File → New Window → the new window has the second's earlier size.
- [ ] **L23.14** **Layout:** View → Layout → Single Pane (F7) → the sidebar and the Inspector both hide; View → Sidebar and View → Inspector lose their ✓, and Layout → Single Pane has it. Tree + Pane + Inspector (F3) → both show, and that item has the ✓. Show only the sidebar (View → Sidebar) → neither layout item has a ✓. Restart → it's as you left it. Upgrading from a build where Single Pane was chosen → it opens with the sidebar and the Inspector hidden, once.
- [ ] **L23.15** **Connect to Server:** File → Connect to Server… → the dialog is titled "connect to server" and its button says "connect". Fill in a server you can reach with ssh and press it → the server is saved under REMOTE in the sidebar, and the terminal drawer opens with an ssh session to it. The sidebar's REMOTE + and Manage Remotes → the dialog says "add a server" and its button "save", and nothing connects.
- [ ] **L23.16** **Copy Path** with three files selected → the clipboard holds the three paths, one per line, in the list's order (paste into a text editor). With one file → its path alone, no line break after it.

## L24. A folder's size

CI counts a small folder in Properties and in the Inspector (e2e flow 12). These need real disks, mounts and big folders.

- [ ] **L24.1** Right-click your home folder → Properties → the size row shows a growing "… so far · N files" and the tray (bottom left) shows "adding up home" with the same number and a cancel. When it ends: the total with its exact bytes, then "N files, N folders", then "… on disk". Compare with `du -sb --apparent-size ~` (the total) and `du -sB1 ~` (on disk); they agree, except for mounts inside home (below).
- [ ] **L24.2** Properties on `/` → the walk doesn't go into `/proc`, `/sys`, `/run` or other drives: "not counted: N other drives mounted inside". Folders you can't read (`/root`) show as "N unreadable items". Close the dialog while it counts → the tray row goes at once, and the CPU use drops.
- [ ] **L24.3** Press "stop" in the size row (and, another time, cancel in the tray) → the row says "stopped" with "count again"; that counts from the start.
- [ ] **L24.4** **Cloud:** with an rclone (or onedriver) mount, Properties on the mount's folder → no walk starts; the row says it's on a cloud mount, with "count". Press it → it counts (slowly; each folder is a network call). Properties on a folder that holds such a mount → the mount isn't counted ("other drive"). With GNOME Online Accounts' Google Drive (under `/run/user/<uid>/gvfs/google-drive:…`) → the same "on a cloud mount" row.
- [ ] **L24.5** A folder with a symlink to a big folder and a hard link of a big file → the link is counted as a link and not followed; the hard-linked file adds its size once (`du -sb` agrees).
- [ ] **L24.6** **Inside a zip:** open a zip (Enter on it), Properties on a folder inside → the total and counts come at once, from the archive's index; the Inspector's size row on a folder inside has "count", which gives the same.
- [ ] **L24.7** **The Inspector:** arrowing through folders starts no count (the tray stays empty); "count" counts the selected folder; moving to another folder while it counts stops that count.
- [ ] **L24.8** A screen reader on the size row: "count" and "stop" are read as buttons, and the result as text.
- [ ] **L24.9** Click a folder in the file list, then Alt+Enter → Properties opens for it (the folder doesn't open). Enter alone still opens it.

## L25. Thumbnails

CI checks Grid's pictures, the broken file, the link out of the folder, scrolling, the cache folder's mode and the setting turned off (e2e flow 13, under Xvfb). Do these on a real desktop, with a folder of your own photos (a few hundred, from a phone and a camera, some PNGs with transparency and an animated GIF).

- [ ] **L25.1** View → Display Mode → Grid in that folder → each picture's card shows a small image within a second or two of the folder opening; folders and other files keep their icons. Phone photos taken upright show upright. A PNG with transparency shows its shape without a black or white box.
- [ ] **L25.2** Icons (Ctrl+3) and Tiles (Ctrl+4) → the same pictures in those modes' icon boxes. The cards don't change size as the pictures arrive.
- [ ] **L25.3** **Scrolling:** a folder of 3,000 or more photos in Grid → scroll quickly with the scrollbar to the end and back → scrolling doesn't stall, cards show their icon until their picture arrives, and pictures you pass quickly don't hold up the ones where you stop. Watch glasshouse's memory in a system monitor while doing it → it rises while the first pictures are made and then stays level; it doesn't keep climbing as you scroll back and forth.
- [ ] **L25.4** Close glasshouse and open the same folder in Grid again → the pictures show at once (from the cache). Change a picture (rotate it in an image editor and save) → its card shows the new picture.
- [ ] **L25.5** **Bad files:** copy a text file and rename it `broken.jpg`; cut a JPEG short (`head -c 20000 photo.jpg > half.jpg`) → each keeps its icon (or a partial picture for the cut one), nothing shows an error, and the rest of the folder still gets its pictures.
- [ ] **L25.6** **The Inspector:** select a picture over 10 MB in Details → the preview shows its thumbnail above "large image" and "render anyway"; "render anyway" shows the full picture.
- [ ] **L25.7** **Network drives:** a folder on an SMB share (mounted with `cifs`, or through the file manager's GVfs "Other Locations") in Grid → icons only. Preferences → files → thumbnails → "everywhere" → pictures appear there. "off" → no pictures anywhere; back to "on local drives" → they come back. Changing the setting doesn't scroll the list or move the selection.
- [ ] **L25.8** **Cloud files:** a folder on an rclone or onedriver mount in Grid → icons only, and the mount's own log (or its network use) shows no reads.
- [ ] **L25.9** **Private tab:** Preferences → files → clear thumbnail cache. File → New Private Tab, open the photo folder in Grid → pictures show; `ls ~/.cache/io.github.johnson-anthony.glasshouse/thumbnails` → empty. Open it in a normal tab → the cache fills. The Preferences row shows its size and the folder, and "clear thumbnail cache" empties it.
- [ ] **L25.10** **Inside a zip:** a zip of photos opened in glasshouse, Grid → the entries show their pictures, and `~/.cache/io.github.johnson-anthony.glasshouse/archive-open/` gets no copies of them.
- [ ] **L25.11** With Orca in Grid: moving through cards reads each file's name as before; nothing is read for the pictures.

## L26. The AppImage in the app menu

Run these from the **AppImage**, on GNOME (Wayland), KDE Plasma (Wayland) and one X11 desktop (Xfce, MATE or Cinnamon), with no glasshouse package installed. A scripted run against a debug AppImage under Xvfb, on a private bus with a scratch home, checked the files, GLib's view of the entry, and the move, update, delete and new-name cases with a resident running (`docs/plans/completed/appimage-menu-entry.md`); no real desktop, menu or dock was used.

- [ ] **L26.1** **The hint:** start a fresh AppImage with no glasshouse settings (a new user, or `~/.config/io.github.johnson-anthony.glasshouse` and `~/.local/share/io.github.johnson-anthony.glasshouse` moved away) → a toast says glasshouse isn't in the app menu and Preferences → Integration can add it; its "preferences" button opens Preferences. Quit and start again → no toast. Nothing new is in `~/.local/share/applications` or `~/.local/share/icons`.
- [ ] **L26.2** **On:** Preferences → Integration → "add glasshouse to the app menu" → on → within a few seconds glasshouse is in the desktop's app menu (GNOME's app grid, Plasma's launcher, the Xfce menu under System), with its icon, and search finds it by "glasshouse", "files" or "folder". Start it from there → a window opens.
- [ ] **L26.3** **The dock:** with glasshouse started from the menu, the dock or task bar shows the window with glasshouse's icon, grouped with the menu entry (GNOME: right-click → Pin to Dash, then quit and start it from the dash). Note any desktop where the window gets a generic icon.
- [ ] **L26.4** **Off:** turn it off → the entry and icon leave the menu; `ls ~/.local/share/applications/glasshouse.desktop ~/.local/share/icons/hicolor/*/apps/glasshouse.png` → none there. An icon named `glasshouse.png` you put there yourself before turning it on is still there.
- [ ] **L26.5** **Moved:** turn the menu entry, "open folders with glasshouse" and "show files for other apps" on, quit glasshouse, and move the AppImage to another folder (same drive) → the menu entry is gone from the menu. Start the AppImage from its new folder → the entry is back and starts it from there; `grep -h Exec ~/.local/share/applications/glasshouse*.desktop ~/.local/share/dbus-1/services/org.freedesktop.FileManager1.service` → every line names the new place.
- [ ] **L26.6** **Moved while glasshouse runs in the background:** with "show files for other apps" on, close every glasshouse window, move the AppImage, then use a browser's "Show in folder" on a download → a glasshouse window opens (it may take a second longer than usual), and the files in L26.5 name the new place.
- [ ] **L26.7** **Updated:** Help → Check for Updates → Install on an older AppImage with the menu entry on → after the restart, the menu entry starts the new version (About), and "Show in folder" opens the new version once every window is closed.
- [ ] **L26.8** **A new version under another name:** download a newer AppImage next to the old one, delete the old one, and start the new one once → the menu entry and the other settings start the new file. Keep both instead → Preferences → Integration warns that the settings start the other copy.
- [ ] **L26.9** **Deleted:** delete the AppImage with the menu entry on → the menu leaves the entry out (it starts nothing). With glasshouse in the background for "Show in folder" and no window open, "Show in folder" fails; note whether the browser then opens the folder some other way. Remove what's left with another copy's `--integration-off`, or delete `~/.local/share/applications/glasshouse.desktop` and `~/.local/share/icons/hicolor/*/apps/glasshouse.png` by hand.
- [ ] **L26.10** **Another tool already added it:** with AppImageLauncher, Gear Lever or appimaged having integrated this AppImage → the row warns that it's in the menu already and turning on adds a second entry.
- [ ] **L26.11** **With the .deb installed:** install the .deb, start the AppImage → turning the switch on says an installed glasshouse is in the menu already, and nothing is written.
