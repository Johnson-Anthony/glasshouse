# Windows checklist

For a release build on Windows 10 or 11. Run it on x64, and the installer and first-run sections on Windows on Arm too. [README.md](README.md) says how to set up and report. Each item: what to do → what should happen.

Note before you start: Windows version (`winver`), x64 or Arm, display scale (Settings → System → Display), whether WSL, Git for Windows, PowerShell 7, Windows Terminal and 7-Zip are installed, and whether the account is an administrator.

## W1. Download and SmartScreen

- [ ] **W1.1** Download the setup.exe, the MSI and `SHA256SUMS`. `Get-FileHash <file>` in PowerShell → the same hash as the file's line in `SHA256SUMS`.
- [ ] **W1.2** With the GitHub CLI: `gh attestation verify <file> --repo Johnson-Anthony/glasshouse` → "Verification succeeded".
- [ ] **W1.3** Run the downloaded setup.exe → SmartScreen's "Windows protected your PC"; More info shows "Unknown publisher"; Run anyway starts the installer.
- [ ] **W1.4** The README's [Windows install notes](../../README.md#windows) match what you saw, word for word where they quote Windows.

## W2. The setup.exe (per user)

Use a standard (non-administrator) account if you can.

- [ ] **W2.1** Install with the defaults → no admin prompt; glasshouse is in `%LOCALAPPDATA%\glasshouse`, in the Start menu, and in Settings → Apps with publisher Anthony Johnson and the right version.
- [ ] **W2.2** On a PC or VM without the WebView2 Runtime (if you have one): install → it downloads and installs WebView2, then glasshouse starts. Without a network connection → the installer says it couldn't download WebView2.
- [ ] **W2.3** Start it from the Start menu → the window opens; its taskbar icon is glasshouse's.
- [ ] **W2.4** Silent: `glasshouse_<version>_x64-setup.exe /S` → installs with no window.
- [ ] **W2.5** Install the same version again → the "Already Installed" page offers "Add/Reinstall components" and "Uninstall".
- [ ] **W2.6** **Upgrade:** install the previous release, change the theme, pin a folder, tag a file and open a few tabs; then install the new one → one glasshouse in Settings → Apps, the new version in Help → About, and the theme, pins, tags and tabs kept.
- [ ] **W2.7** **Upgrade over 0.2.0:** with 0.2.0's setup.exe installed, run the new setup and choose "Uninstall before installing" → note what happens ("Unable to uninstall!" is possible). Then "Do not uninstall" → it installs over 0.2.0. Your data moved from `%APPDATA%\sh.glasshouse.viles` and `%LOCALAPPDATA%\sh.glasshouse.viles` to the `io.github.johnson-anthony.glasshouse` folders, and saved remotes from `%USERPROFILE%\.glasshouse` into the first.
- [ ] **W2.8** **Uninstall** (Settings → Apps) with "Delete the application data" unticked → the program is gone; `%APPDATA%\io.github.johnson-anthony.glasshouse` and `%LOCALAPPDATA%\io.github.johnson-anthony.glasshouse` stay; `HKCU\Software\Anthony Johnson\glasshouse` is gone (regedit).
- [ ] **W2.9** Reinstall, then uninstall with "Delete the application data" ticked → both folders are gone.
- [ ] **W2.10** With "Open folders with glasshouse" on, uninstall → double-clicking a folder in Explorer opens Explorer again.

## W3. The MSI (per machine)

- [ ] **W3.1** Install → the admin prompt (UAC) says "Unknown publisher"; glasshouse is in `C:\Program Files\glasshouse` and in the Start menu; Settings → Apps shows publisher Anthony Johnson.
- [ ] **W3.2** Another user account on the same PC → glasshouse is in its Start menu and starts, with its own settings.
- [ ] **W3.3** Silent: `msiexec /i glasshouse_<version>_x64_en-US.msi /qn` from an admin prompt → installs with no window.
- [ ] **W3.4** **Upgrade** from the previous release's MSI (0.2.0 included) → an in-place upgrade: one entry in Settings → Apps, settings kept.
- [ ] **W3.5** **Uninstall** → the program is gone and the data folders stay. With "Open folders with glasshouse" on for the uninstalling user, folders open in Explorer again.
- [ ] **W3.6** **Switching:** install the setup.exe, uninstall it, then install the MSI → the MSI installs in `Program Files\glasshouse`, not in `%LOCALAPPDATA%`.
- [ ] **W3.7** On Windows on Arm: the arm64 MSI and setup.exe install and start. Task Manager → Details, with the Architecture column added → glasshouse.exe is ARM64.

## W4. First run and the window

Delete (or rename) both data folders first, so it's a first run.

- [ ] **W4.1** First start → the window fits the screen, centered, with the status bar above the taskbar. Try at 1366×768 if you can.
- [ ] **W4.2** The sidebar pins Home, Desktop, Documents, Downloads, Music, Pictures and Videos, then your Quick Access folders. With Desktop or Documents in OneDrive → the pins and Go → Desktop/Documents open the OneDrive folders.
- [ ] **W4.3** The status bar shows the item count, the selection, the size and the drive's free space, and nothing else.
- [ ] **W4.4** The window buttons are on the right, Windows style. Minimize, maximize, restore and close work; double-clicking the title bar maximizes.
- [ ] **W4.5** Close and restart → the same size, position and maximized state, the same tabs.
- [ ] **W4.6** **Theme:** with the System theme, switch Windows between light and dark (Settings → Personalization → Colors) → glasshouse follows while running, title bar and menus included.
- [ ] **W4.7** Turn on a contrast theme (Settings → Accessibility → Contrast themes) → glasshouse switches to its high-contrast theme and stays readable; turning it off goes back.
- [ ] **W4.8** Cold start after a reboot, then a second start → note both times from the click to the first listing.
- [ ] **W4.9** Make the window narrow (about 760 pixels wide, sidebar and Inspector showing) and open a folder five or more levels deep with long names → the path bar shrinks and cuts the path off; the search box, the Inspector and the window buttons stay in the window.

## W5. Snap and scaling at 150%

Set the display to 150% (and try 125% and 175% if you can).

- [ ] **W5.1** Text, icons and the file list are sharp, and nothing is cut off at the edges.
- [ ] **W5.2** Drag the window to the left and right edges, and to a corner → it snaps to half or quarter. Win+← and Win+→ do the same; Win+↑ maximizes.
- [ ] **W5.3** Win+Z → note whether Snap Layouts appears (hovering the maximize button isn't expected to show it).
- [ ] **W5.4** With two monitors at different scales: move the window across → it re-scales, and menus and dialogs open on the right monitor at the right size.
- [ ] **W5.5** Drag a file inside the window at 150% → it drops on the row under the pointer, not beside it. Same with Zoom at 125% (Ctrl+=).

## W6. Keyboard and menus

- [ ] **W6.1** Press and release Alt → the menubar opens with the first menu highlighted, and no system window menu appears. Esc closes it and focus goes back to the file list.
- [ ] **W6.2** F10 → the same. ← and → move between menus; ↓ opens one.
- [ ] **W6.3** Alt+F, Alt+E, Alt+V, Alt+G, Alt+I (Git), Alt+R (Terminal) → open their menus.
- [ ] **W6.4** In a menu: ↑ ↓ Home End move; a letter jumps to the next item starting with it; → and ← enter and leave submenus; Enter runs the item.
- [ ] **W6.5** With files selected, Shift+F10 and the Menu key → the selection's context menu. With nothing selected → the New/Paste menu.
- [ ] **W6.6** Ctrl+P (palette), Ctrl+, (Preferences), Ctrl+L (Go to Path), F2 (rename), Ctrl+Z and Ctrl+Y work, and none of them is taken by WebView2 (no browser find bar, no print dialog, no reload).
- [ ] **W6.7** Type a file's first letters in the file list → it jumps there.

## W7. Native pickers

These use Windows' own dialogs.

- [ ] **W7.1** Open With → Choose App… → "Choose a program…" → the Windows Open dialog; pick an .exe → the file opens with it.
- [ ] **W7.2** Preferences → Appearance → "import a file…" → the Open dialog filtered to `.json`; importing an exported theme works.
- [ ] **W7.3** A custom theme's "export…" → the Save As dialog with a suggested name; saving over a file asks first (Windows' prompt).
- [ ] **W7.4** Each dialog opens in front of glasshouse and at the right scale, and Cancel does nothing.

## W8. Drag and drop with other apps

- [ ] **W8.1** **Out:** drag a file from glasshouse into an Explorer window and onto the desktop → it's copied; the original stays.
- [ ] **W8.2** Drag a file into a browser's upload field (Edge, Chrome or Firefox) → it uploads. Into Windows Terminal → note what happens (the path typed, or nothing).
- [ ] **W8.3** Drag several files, and a folder → all copied.
- [ ] **W8.4** **In:** drag files from Explorer onto a folder in the file list, onto the empty part of the list, onto a tab, a breadcrumb and a sidebar folder → copied there, and the target lights up while you hover.
- [ ] **W8.5** Drop onto a folder that has a file of the same name → asked whether to replace, keep both or skip. Ctrl+Z undoes the drop.
- [ ] **W8.6** Drag a download from the browser's downloads list into glasshouse → copied.
- [ ] **W8.7** Inside glasshouse: a plain drag moves, Ctrl+drag copies, and the label at the pointer changes as you press Ctrl.
- [ ] **W8.8** **Tabs and split view:** View → Split → Split Side by Side, then drag a tab within its tab bar, onto the other pane's tab bar, and onto the other pane's files → it reorders or moves there, and a line or a shaded pane shows where it will go. Unsplit with two tabs, drag one to the left, right, top or bottom quarter of the file list → the view splits that way with the tab in the new pane. Escape during a drag cancels it.
- [ ] **W8.9** With one tab open, drag the tab → the window moves, as dragging the title bar does.
- [ ] **W8.10** **Tab to another window:** two windows, each with a few tabs. Sort a tab's folder by size, go into a subfolder and type a filter, then drag that tab out of its window over the other window's tab bar → a line shows where it will go, and that window draws the tab's name at the pointer. Let go → the tab is there with its folder, sort, filter and Back history, that window has the focus, and the tab is gone from the first one. Over the other window's file list, the outer quarter splits the view and the middle adds the tab to it (a shaded half or pane shows which). Over its sidebar or toolbar → a new window.
- [ ] **W8.11** **Tab to a new window:** drag a tab out and let go over the desktop, then over another app's window → each time a new window opens with that tab, the size of the first, with the pointer over its tab. Over the desktop no name follows the pointer (expected). Let go near a screen edge and over the taskbar → the window is inside the work area. With two monitors, let go on the other one → it opens there. Drag the only tab of a split view's pane out → the view unsplits.
- [ ] **W8.12** Another app's window lying over part of a glasshouse window: let go of a tab over the app, where it covers glasshouse → a new window, not the covered one.
- [ ] **W8.13** **Escape:** drag a tab out of the window and press Escape while it's outside → the name and the mark go, and the tab stays where it was. Drag it out and back into its own window before letting go → it's a move inside the window, as in W8.8, never a new window.
- [ ] **W8.14** Two monitors at different scales (100% and 150%), a window on each: drag a tab from one onto the other's tab bar and file list → the line and the shaded pane are under the pointer, and the tab lands where they showed.
- [ ] **W8.15** **Move to New Window** on a tab's right-click menu → a new window opens in front with that tab, and the tab leaves the first window. The item isn't there for a window's only tab. A private tab (File → New Private Tab) moved by the menu or by a drag stays private.
- [ ] **W8.16** **Files to another window:** two windows. Drag a file from one window's list onto a folder in the other's, then another file onto the empty part of its list → the label at the pointer says "move …", the files move, and the first window's list drops them by itself. Ctrl+Z in the second window puts the last one back. Hold Ctrl as the drag leaves the first window → "copy …", and the original stays. Drag a folder to a window showing another drive → it moves. Drag a file out of a window and back into it → a move, as in W8.7. A file from Explorer still copies (W8.4).
- [ ] **W8.17** Right after a drag of files out of a window (into Explorer or another glasshouse window), drag a file in that window → the drag starts the first time, and nothing is clicked or selected where the drag ended.
- [ ] **W8.18** **A window at the screen's edge:** maximize glasshouse and drag a file up past the top of the screen, then snap it to the left half (Win+←) and drag past the screen's left edge, toward Explorer on a second monitor if you have one → the drag leaves the window at the edge (the label at the pointer goes and Windows' drag takes over). The same with a tab.

## W9. Terminal

- [ ] **W9.1** Open the terminal drawer → note the profiles listed. Expected, in this order: PowerShell (7 if installed, else Windows PowerShell), Command Prompt, then bash, zsh or fish if installed, one per WSL distro, one per host in `%USERPROFILE%\.ssh\config`. A new terminal opens PowerShell. The bash profile is there only with a real bash (Git for Windows, even when its bash is not on PATH; MSYS2 on PATH), and it runs that one: `C:\Windows\System32\bash.exe`, the WSL launcher, is never it. On a PC with WSL and no other bash → no bash profile.
- [ ] **W9.2** PowerShell opens in the folder you're browsing, and follows it when you change folders (with "follow folder" on).
- [ ] **W9.3** **WSL:** each distro's profile opens a shell in the same folder under `/mnt/c/…`. A WSL distro that's stopped starts. With WSL not installed → no WSL profiles, and the sidebar doesn't stall.
- [ ] **W9.4** An ssh profile connects (with a key in ssh-agent) or asks for the password in the terminal.
- [ ] **W9.5** Several shell tabs; closing one leaves the others; typing `exit` closes its tab.
- [ ] **W9.6** Open in Terminal on a folder → Windows Terminal if installed, else PowerShell, in that folder. Repeat on a folder named `a&b;c` → it opens in that folder, and nothing else runs.

## W10. Reveal, open and Open With

- [ ] **W10.1** Right-click a file → Reveal in Explorer → Explorer opens its folder with the file selected. Repeat on a file named `a, b.txt` in a folder named `x, y` → the same (a comma used to open Documents instead).
- [ ] **W10.2** Enter on a file → it opens in its default app. A file type with no app → glasshouse says so and offers Choose App….
- [ ] **W10.3** Open With lists the apps Explorer recommends for the type, default first; choosing one opens the file in it.
- [ ] **W10.4** Open a link with `&` in it (from the palette or Go to Path, such as `https://example.com/?a=1&b=2`) → the browser gets the whole URL.
- [ ] **W10.5** Tools → Verify Signature… on a signed .exe, and on one named `Tom’s.exe` (with a curly apostrophe) → a result, not an error.

## W11. Recycle Bin

- [ ] **W11.1** Move to Trash a file and a folder → both are in Explorer's Recycle Bin, with the right original location and date deleted.
- [ ] **W11.2** Go → Trash in glasshouse → lists the same items, with original folder, deletion time and size.
- [ ] **W11.3** Restore one in glasshouse → it's back where it was, and gone from Explorer's Recycle Bin.
- [ ] **W11.4** Restore one from Explorer's Recycle Bin → glasshouse's Trash view no longer lists it (after a refresh).
- [ ] **W11.5** Move to Trash, then Ctrl+Z → restored. Ctrl+Y → trashed again.
- [ ] **W11.6** Empty Trash in glasshouse → Explorer's Recycle Bin is empty too.
- [ ] **W11.7** Move to Trash on a USB stick or a network drive (no Recycle Bin there) → glasshouse asks before deleting permanently.

## W12. Open folders with glasshouse

- [ ] **W12.1** Edit → Preferences → Integration → turn on "Open folders with glasshouse" → double-clicking a folder in Explorer, and a drive in This PC, opens glasshouse. Explorer's right-click menu (Show more options on Windows 11) has "Open in glasshouse".
- [ ] **W12.2** A folder opened by another app (an editor's "Open containing folder", `start .` in a terminal) → glasshouse.
- [ ] **W12.3** Expected to stay Explorer: a browser's "Show in folder", Win+E, This PC, the Recycle Bin, Control Panel.
- [ ] **W12.4** Turn it off → folders open in Explorer again.
- [ ] **W12.5** `glasshouse.exe --integration-on folders`, then `--integration-off` from a terminal → the same as the switch.

## W13. Drives, paths and archives

- [ ] **W13.1** An empty card reader or CD drive → no "no disk" dialog, and the drive list appears. A disconnected network drive → the drive list doesn't stall.
- [ ] **W13.2** With long paths off (the default: `LongPathsEnabled` is 0 under `HKLM\SYSTEM\CurrentControlSet\Control\FileSystem`): a folder path over 260 characters, and names with accents and emoji → listed, opened, copied, moved and renamed. Renaming to a name that is taken there → refused, and nothing is replaced. Find & Replace changes a text file in it, and Undo puts it back. Note what Move to Trash, Open in Terminal and a double-click on a file do that deep (limits of Windows and of the other program).
- [ ] **W13.3** Go to Path with a UNC path (`\\server\share`) → it lists, or says why not. Open a subfolder → the tab, the breadcrumb and Copy Path say `\\server\share\sub`, never `\\?\UNC\…`. Go to Path with `\\?\C:\Users` → the tab says `C:\Users`.
- [ ] **W13.4** Create and extract `.zip`, `.tar.gz` and `.tar.zst` (Windows' own tar) → they work, and Explorer opens the zip. `.7z` with 7-Zip's folder on PATH works. With 7-Zip installed but not on PATH (its installer's default) → note what glasshouse says.
- [ ] **W13.5** Git: Pull and Push on a repository with an HTTPS remote (Git Credential Manager) and an ssh remote → they work, or fail with a hint; none hangs.
- [ ] **W13.6** **Mapped drive:** `net use Z: \\server\share`, open `Z:\` and a subfolder → the tab, the breadcrumb, Copy Path and File → Open Recent stay `Z:\…` (they used to turn into `\\?\UNC\server\share\…`). Tag a file and pin a folder there → both show, and still do after a restart. Rename, move, Move to Trash and their Undo work there.
- [ ] **W13.7** **subst and junctions:** `subst S: C:\Users` and `mklink /J C:\j C:\Users` → opening a subfolder of `S:\` or `C:\j` stays under `S:\…` or `C:\j\…`, and a tag put on a file there shows on it.
- [ ] **W13.8** **Saved paths from an earlier release:** with 0.2.0 on the mapped drive, tag a file, pin a subfolder and leave a tab in one (0.2.0 saves these as `\\?\UNC\…`). Install the new build and start it → the tag shows on the file under `Z:\…`, the pin and the tab open `Z:\…`, and `pins.json`, `tags.json` and `recent.json` in `%APPDATA%\io.github.johnson-anthony.glasshouse` hold no `\\?\` path. With the drive unmapped before that first start → they read `\\server\share\…` instead, and work.
- [ ] **W13.9** **Names:** New File, New Folder, Rename and Bulk Rename to `a:b`, `what?`, `x.`, a name ending in a space, `CON`, `nul.txt` and `COM1` → each is refused with a reason ending "on Windows", and nothing is created (`a:b` used to make a file `a` with a hidden stream). `con1` and `.x` are accepted.
- [ ] **W13.10** **Dotfiles:** a folder holding `.gitignore` and `.github` → both are listed with Show Hidden off. A file with the Hidden attribute (`attrib +h x.txt`) → listed only with Show Hidden on.
- [ ] **W13.11** **One folder under two paths:** split the view with one pane on `Z:\photos` and the other on `\\server\share\photos` (the same folder). Drag a file from one pane to the other → a toast says it is already there; no "already exists" question, and nothing goes to the Recycle Bin. With Ctrl held → a copy named `… (copy)`.
- [ ] **W13.12** With glasshouse open, plug in a USB stick → its row appears in the sidebar's DEVICES within a couple of seconds, with its label and size, in every open glasshouse window, with no restart or refresh. Pull it out → the row goes the same way.
- [ ] **W13.13** Right-click the stick's row → Eject → the row goes within a few seconds, Explorer's This PC no longer lists the stick, and it's safe to pull out (its light, if it has one, goes off). glasshouse says the drive can be removed safely. Note whether Windows shows its own "Safe To Remove Hardware" notification too.
- [ ] **W13.14** Open a file on the stick in another app (a document in an editor, or a terminal `cd`'d into it), then Eject → a message that the drive is in use, within a few seconds and with no Windows dialog; the row stays, and the file still saves. Close the file and Eject again → the row goes.
- [ ] **W13.15** With a glasshouse tab showing a folder on the stick, and nothing else using it → Eject works as in W13.13, and that tab goes to the home folder, as do tabs on the stick in other glasshouse windows; Back in one shows an error for the folder that's gone. Pulling the stick out without Eject does the same.
- [ ] **W13.16** An external USB hard disk → its row has Eject, and Eject takes the rows of all its partitions away at once. The system drive (`C:`) and the other internal disks → no Eject in their menu.
- [ ] **W13.17** A CD or DVD drive with a disc in it → Eject opens the tray and the row goes; a USB drive opens its tray too and stays plugged in. With the disc open in a player → a message that it's in use, and the tray stays shut.
- [ ] **W13.18** A card in the laptop's built-in reader → Eject takes its row away. Take the card out and put it, or another one, back in → its row appears again, with no restart. (A card in an external USB reader takes the whole reader with it, as Explorer's Eject does: plug the reader in again to use it.)
- [ ] **W13.19** A card reader's empty slot and an empty CD drive, while sticks come and go (W13.12) and after an Eject (W13.17, W13.18) → never a "There is no disk in the drive" box; the empty drive has no row, or a row that says it's empty.
- [ ] **W13.20** Map a network drive in Explorer (This PC → Map network drive) → its row appears in glasshouse within a couple of seconds, with no Eject in its menu. Disconnect it in Explorer → the row goes.
- [ ] **W13.21** With a mapped drive's row showing, take its server off the network (or the PC off the Wi-Fi) → the sidebar and the rest of glasshouse keep answering. Click another app's window, then glasshouse's → the row is gone within a few seconds.
- [ ] **W13.22** Minimize glasshouse, plug one stick in and pull another out, then restore the window → DEVICES is right within a couple of seconds.
- [ ] **W13.23** On a laptop, leave glasshouse open with DEVICES showing → the laptop still goes to sleep after its usual time (Settings → System → Power), and `powercfg /requests` in an administrator terminal lists nothing for glasshouse. After it wakes, plug a stick in → its row appears.
- [ ] **W13.24** **Find skips what Explorer hides:** a folder holding `.config` (a plain folder, no Hidden attribute) with a file inside, and `secret` with `attrib +h` → Find in Files (Ctrl+Shift+F) and Find & Replace for a word in both → the match in `.config` is found and the one in `secret` isn't, with Show Hidden off. With Show Hidden on → both. Searching from inside `secret` itself → its files are searched.

## W14. Updates

Needs two releases with the update check (any after 0.2.0): install the older one, while the newer one is the latest on GitHub. Nothing here runs in CI.

- [ ] **W14.1** A new install, and one upgraded by W2.6 → Edit → Preferences → Updates → "check for updates automatically" is off, and Preferences says what a check sends.
- [ ] **W14.2** Help → Check for Updates on the newest release → "glasshouse X is the newest version." With the network off → "Couldn't reach the update server…", and Try again works once it's back.
- [ ] **W14.3** **setup.exe:** the older release installed, with a second glasshouse window open. Help → Check for Updates → "X is out" with the release notes; Install and restart → progress, then both windows close, no admin prompt, and glasshouse starts again at the new version (Help → About). Still in `%LOCALAPPDATA%\glasshouse`, one entry in Settings → Apps, settings and tabs kept.
- [ ] **W14.4** **MSI:** the older release installed. Install and restart → an admin (UAC) prompt, Windows Installer's progress, and glasshouse starts again at the new version, still in `Program Files\glasshouse`, one entry in Settings → Apps. Note what happens to a second open window.
- [ ] **W14.5** MSI as a standard user: Install, then cancel the admin prompt → note what the dialog says; the old version keeps running and stays installed.
- [ ] **W14.6** The older release with the automatic check turned on: start it → within a minute, a "glasshouse X is out." toast whose "what's new" opens the dialog. Start it again the same day → no toast.

## W15. Several windows and a second launch

Every glasshouse window is in one process, as a browser's are. In Task Manager → Details, `glasshouse.exe` is the app; the `msedgewebview2.exe` processes under it are WebView2's.

- [ ] **W15.1** File → New Window (Ctrl+N) → a second window opens in front, at home. Task Manager → one `glasshouse.exe`.
- [ ] **W15.2** **Focus:** with glasshouse open behind another app, start it again from the Start menu, then from its taskbar button's right-click menu → each time a new window opens in front with the keyboard focus (type a letter: the file list jumps to it), not just a flashing taskbar button. Still one `glasshouse.exe`.
- [ ] **W15.3** With "Open folders with glasshouse" on (W12) and glasshouse running behind another app, double-click a folder in Explorer → it opens in a new window of the running glasshouse, in front.
- [ ] **W15.4** `glasshouse.exe C:\Windows\notepad.exe` from a terminal, with glasshouse running → the terminal's prompt comes back at once, and a window on `C:\Windows` opens with notepad.exe selected.
- [ ] **W15.5** **Restore:** three windows with different tabs, one of them split, each moved and sized differently; focus the middle one, then File → Quit (Ctrl+Q) → all three close. Start glasshouse → all three come back with their tabs, split, size and place, and the one you focused last is in front.
- [ ] **W15.6** Close one of three windows with its close button, then Ctrl+Q, then start → the two that were left come back. Close the last window with its button and start → that window comes back.
- [ ] **W15.7** Private tabs (File → New Private Tab) aren't brought back; a window with only private tabs doesn't come back.
- [ ] **W15.8** **Shared settings:** two windows. Change the theme and the zoom in one → the other follows at once. Pin a folder, tag a file and add a remote in one → the other's sidebar shows them.
- [ ] **W15.9** A terminal open in each of two windows. Close one window → its shell's process ends (Task Manager), and the other window's terminal keeps working. A long copy with the progress tray in one window → the other window's tray doesn't show it.
- [ ] **W15.10** Two users signed in at once (Switch user), glasshouse running for both → a launch in each account opens in that account's own glasshouse.
- [ ] **W15.11** A setup.exe update (W14.3) with three windows open → after the restart, all three come back with their tabs.
- [ ] **W15.12** Move tabs between three windows (W8.10, W8.11), then Ctrl+Q and start → every tab comes back in the window it was moved to, once, and the private ones don't come back.

## W16. Copy, Cut and Paste with other apps

Copy, Cut and Paste use the Windows clipboard, so they work with Explorer, with other apps and between glasshouse windows. None of this has run on Windows before the first release that has it: note anything that differs.

- [ ] **W16.1** **Out:** select two files and a folder in glasshouse, Ctrl+C, then Ctrl+V in an Explorer window → all three are copied; the originals stay.
- [ ] **W16.2** Ctrl+X on a file in glasshouse → its row dims. Ctrl+V in Explorer → the file moves there. Back in glasshouse the file is gone from the list; Ctrl+V in another folder says "nothing to paste: 1 item no longer there".
- [ ] **W16.3** Copy a file in glasshouse, then paste into a mail or a chat app (Outlook, Teams, Slack, Discord) → it's attached.
- [ ] **W16.4** **In:** Ctrl+C on files in Explorer, Ctrl+V in glasshouse → copied. A name that exists → asked whether to replace, keep both or skip. Ctrl+Z undoes the paste.
- [ ] **W16.5** Ctrl+X on a file in Explorer (its icon fades), Ctrl+V in glasshouse → the file moves, and Explorer's icon is no longer faded or is gone. Ctrl+V again in Explorer → nothing is pasted, and no file is deleted.
- [ ] **W16.6** **Honest cut:** Ctrl+X on a file in glasshouse, then copy some text in Notepad and click back on glasshouse → the row is no longer dimmed, and the file is where it was. Ctrl+V in glasshouse says the clipboard holds no files.
- [ ] **W16.7** **Between windows:** two glasshouse windows. Ctrl+X in one (the row dims in both, when both show the folder), Ctrl+V in the other → the file moves, no row is dimmed, and Ctrl+Z in the window that pasted moves it back. The same with Ctrl+C → a copy.
- [ ] **W16.8** Cut two files and paste where one of the names exists, then choose Skip → one moves; the skipped one is still dimmed and can be pasted elsewhere.
- [ ] **W16.9** **Text:** Copy Path (Ctrl+Shift+C), then Ctrl+V in Notepad → the path. The same for the right-click menu's Copy as Command, a checksum from Properties, and the preview pane's copy button.
- [ ] **W16.10** A file with a long path (over 260 characters), one with accents and one on a network share (`\\server\share`) → each copies out to Explorer and back in.
- [ ] **W16.11** With a clipboard manager open (Win+V history on) → copies and cuts work as above, and nothing is pasted twice.
- [ ] **W16.12** Copy files in glasshouse, close every glasshouse window, then Ctrl+V in Explorer → the files are still pasted.

## W17. Screen readers (NVDA and Narrator) and keyboard only

Run it once with NVDA (current release) and once with Narrator (Ctrl+Win+Enter); note which, its version and WebView2's (Settings → Apps → "Microsoft Edge WebView2 Runtime"). CI checks the accessibility tree Chromium builds for these pages (`pnpm site:capture a11y`), and WebView2 is Chromium, but no automated check runs a screen reader. NVDA should be in focus mode in the file list (it switches by itself; NVDA+Space toggles). Use a folder of a few thousand files for W17.3.

- [ ] **W17.1** Start glasshouse with the screen reader running → it says the window, then the file list ("Files in <folder>", a grid or table) and the first row. No click is needed first.
- [ ] **W17.2** ↓ and ↑ in the file list → each row is read: its kind for a folder, name, size and date, and "selected". Shift+↓ → the added row is read as selected. Ctrl+A → no long silence or freeze in a folder of a few thousand files.
- [ ] **W17.3** A folder of a few thousand files: End, Home, Page Down → the row landed on is read each time, with its place ("row 3,000 of 3,001" or the like), not a wrong row or nothing.
- [ ] **W17.4** Enter on a folder → "<folder>: N items" is said, then rows read as before. Backspace or Alt+↑ → the parent is said the same way.
- [ ] **W17.5** Home, then ↑ → the focus goes to a column header, read with its sort ("name, sorted ascending"). ← and → read the other headers. Enter → "sorted by …, descending" and the header's sort changes. ↓ → back in the rows.
- [ ] **W17.6** Ctrl+3 (Icons), Ctrl+4 (Tiles), Ctrl+5 (Grid) → the list is read as a list of items; each item's name, ", folder" for a folder, and "selected". Ctrl+1 goes back.
- [ ] **W17.7** Ctrl+T twice, then Ctrl+Tab → the tab shown is said. Ctrl+\\ (split) → the focus is still in a file list, named "…, pane 1" or "pane 2"; Ctrl+F6 moves to the other and says its name.
- [ ] **W17.8** F2 → "rename" dialog, its question and the field are read; typing works; Esc closes it and the focus is back on the same row. An empty name and Enter → the error is read at once.
- [ ] **W17.9** Shift+Delete → the question is read without moving ("Permanently delete 1 item?"), the focus is on a button, Tab stays inside the dialog (it never reaches the file list behind), Esc cancels.
- [ ] **W17.10** Ctrl+P → "Command palette", an edit field; ↓ reads each command with its shortcut; typing filters and the number of results is said; Esc gives the focus back to the file list.
- [ ] **W17.11** Ctrl+, → "preferences" dialog. Tab reaches the filter, the categories and the settings; a category reads as current; a filter with no match says "No settings match …". Help → About and Help → Keybindings Cheatsheet read as dialogs with names.
- [ ] **W17.12** Copy a file (Ctrl+C, Ctrl+V in another folder), then delete it → each toast (what was copied, what went to the trash) is read once, without the focus moving.
- [ ] **W17.13** With the screen reader's own navigation (NVDA's browse mode, Narrator's scan mode): the tab bar reads as tabs with "Close tab <name>" buttons and a "New tab" button; the window buttons read "Minimize", "Maximize" or "Restore", "Close"; the toolbar's buttons and the breadcrumb ("Folder path") have names in words; no control is read as a lone symbol. Note any that is.
- [ ] **W17.14** The same way, in the Inspector (View → Inspector, a file selected): "edit permissions" is a button; after it, each permission is a checkbox that Space toggles; "apply" and "cancel" are buttons.
- [ ] **W17.15** Keyboard only, no screen reader: after any dialog, the palette, a menu (Alt, Esc) or a split, ↓ moves in the file list at once. Note any step after which the arrow keys do nothing until a click.
- [ ] **W17.16** Known gaps, to note but not report: a row's buttons inside the sidebar are reached with the screen reader's own navigation, not the keys. (The terminal's tab strip and Miller's side-column rows were gaps until 12-18; see W17.34.) (Until 12-04 the toolbar, the Inspector, the status bar and toasts weren't reachable with keys; see W17.21 and on.)
- [ ] **W17.17** A German or Nordic keyboard layout (Settings → Time & language): Ctrl+# (German: the key left of Enter) or Ctrl+' (Nordic) → the view splits, as Ctrl+\\ does on a US layout. Ctrl+AltGr+ß may or may not; the menu item always does.
- [ ] **W17.18** Settings → Accessibility → Contrast themes → pick one (Windows High Contrast) → the app takes the system's colors; the focused row, the selected rows, the focused tab and its close button, and a focused column header are each clearly marked, and no text disappears.
- [ ] **W17.19** Settings → Accessibility → Visual effects → Animation effects off, with Preferences → effects → motion on "system" → menus and dialogs appear at once.
- [ ] **W17.20** Maximize the window, then read the window buttons → the middle one says "Restore"; restore it → "Maximize".
- [ ] **W17.21** F6 from the file list → the focus goes, in turn, to the Inspector (when shown), the terminal (when open), the status bar, a notification (only while one is on screen), the tab bar, the toolbar, the sidebar and back to the file list; the screen reader says each place. In the terminal F6 is the program's, so the round stops there: Shift+F6 goes back out. Shift+F6 goes the other way. Each region gets back the control it had last.
- [ ] **W17.22** In the toolbar, the tab bar, the Inspector and the status bar, Tab and Shift+Tab move between that region's controls and go round inside it; Esc goes back to the file list. In the sidebar and the file list, Tab still goes to the next pane (sidebar → files → other pane → terminal), and the arrow keys still move in the list after each of these.
- [ ] **W17.23** Copy into a folder where something is skipped (a name the drive refuses) → the message stays. F6 to it → "show skipped" is read and Enter opens the list; Tab reaches "dismiss"; Enter on it closes the message and the focus goes back to the file list. A short message (Ctrl+Z with nothing to undo) doesn't time out while the focus is on it.
- [ ] **W17.24** The terminal open (Ctrl+`), the focus in it: Tab completes in the shell as before. F6 stays in the terminal and goes to the program: in Midnight Commander in a WSL tab (`mc`): F6 opens its Move dialog, in `htop` it opens Sort. Shift+F6 leaves the terminal for the region before it (the Inspector when shown, else the file list), and F6 from there comes back in. Ctrl+` closes the terminal from inside it, and the focus goes back to the file list (↓ moves in it at once).
- [ ] **W17.25** The sidebar (NVDA in focus mode, then Narrator): it reads as a tree, "Places". The group headers read "Pinned", "Tree", "Tags", "Devices", "Remote" with expanded or collapsed and level 1; ↑ ↓ walk headers and rows; → opens a closed header or folder and moves into an open one; ← closes, then goes up to the parent or the header; Enter opens the row (or toggles a header). The shown folder's row reads as current. Folder rows read their level and "2 of 5".
- [ ] **W17.26** The sidebar: on a header, Shift+F10 or the Menu key → its menu (Pinned: "Pin current folder"; Tree: the three switches as checkboxes, Collapse all, Refresh, Change root…; Remote: "Add remote server…"; every group: Move group up/down). Alt+↑ and Alt+↓ move the group; the focus stays on it. With the screen reader's own navigation, the header's +, ⋯ buttons read as "Pin current folder", "Tree options", "Add remote server".
- [ ] **W17.27** The sidebar's Devices: a USB stick's row reads its name, then its sizes and file system. Shift+F10 on it → its menu, with Eject (or Unmount); Eject from there works as the ⏏ button does. With the screen reader's own navigation, the button reads "Eject <name>".
- [ ] **W17.28** Menus: F10 → "File" is read as the menu bar's first item; → reads "Edit"; ↓ reads "Undo, Ctrl+Z"; Esc reads "Edit" again and a second Esc returns to the file list. In View, "Show Hidden Files" reads as a checkbox with its state, and Display Mode's modes as radio items, one checked. Shift+F10 on a file reads the menu's first item at once. The palette button isn't read as part of the menu bar.
- [ ] **W17.29** Miller Columns (Ctrl+7): the left column reads "Parent folder, <name>" with the current folder marked; moving onto a folder, the right column reads "Contents of <folder>"; onto a file, "Details of <file>". Ctrl+1 goes back.
- [ ] **W17.30** Preferences → terminal → screen reader mode on; open the terminal and run `ls` → the output is read. Turn it off with the terminal open → new output is no longer read, without a restart.
- [ ] **W17.31** The details view: a folder's size, an empty tag cell and an empty git cell are not read as a dash (they are drawn as one). Icons (Ctrl+3): a folder reads "<name>, folder".
- [ ] **W17.32** Colors: in Solarized Light, Nord and Tokyo Night Day, a modified file's git letter, an error message and a danger menu item (hover File → Delete Permanently: it keeps the menu's background, red text and a thin red ring) are all easy to read. Select a modified file: its name and letter take the row's text color.
- [ ] **W17.33** High contrast on (W17.18's setting): hover a danger menu item (File → Delete Permanently) → it takes the system highlight like the other items. Tab to a sidebar row with F6 → its focus ring is drawn in the system color.
- [ ] **W17.34** L16.33 (the terminal's tab strip) and L16.34 (Miller's side-column rows) in [linux.md](linux.md), with NVDA and with Narrator.

## W18. Regional formats, keyboard layouts and odd names

What follows the system: the order of names, how sizes, dates and counts are written, and which keys the shortcuts are on. The choices are in `docs/decisions/2026-11-23-locale-and-names-*.md`. The Windows half of `system_locale` (`GetUserDefaultLocaleName`) was type-checked on Linux and first compiled by CI: this section is its first run.

- [ ] **W18.1** Settings → Time & language → Language & region → Regional format → German (Germany), display language left on English; restart glasshouse → the Modified column reads like "23.11.2026, 14:05" and sizes "5,2 kB". Regional format → English (United States) → "11/23/2026, 2:05 PM" and "5.2 kB".
- [ ] **W18.2** With the US format: the whole date shows in the Modified column at the default window width, in List, Compact and Details, at 100% and 150% scaling, and at Preferences → Appearance → text size at its largest. The Size column shows "1,023 bytes" whole. Sizes count in 1024s, as Explorer does: a file of 5,452,595 bytes (`fsutil file createnew g 5452595`) → "5.2 MB" in the list and "5.2 MB (5,452,595 bytes)" in Properties, where Explorer's Properties says 5.19 MB; one of 1,048,576 bytes → "1.0 MB".
- [ ] **W18.3** Preferences → Files → dates → ISO → every date goes to "2026-11-23 14:05" at once: the file list, Properties, the Inspector, the Recycle Bin view and the status bar's clock. Back on "system" after a restart → the regional format again.
- [ ] **W18.4** Region → "Change formats" with a custom short date (say `yyyy-MM-dd`) → note that glasshouse still shows the locale's standard format: a known limit; the ISO setting is the way to get that look.
- [ ] **W18.5** A regional format with a sort variant (German phone book: `intl.cpl` → Additional settings → Sort) → glasshouse starts, and dates are still German (the tag's `_phoneb` suffix is dropped).
- [ ] **W18.6** A folder with `file2.txt`, `file10.txt`, `File3.txt`, `émile.txt`, `Zoe.txt` → sorted by name: émile.txt, file2.txt, File3.txt, file10.txt, Zoe.txt, the order Explorer shows. Click the Name header → exactly the reverse. The sidebar tree, Miller Columns (Ctrl+7) and the folder picker (Move to…) agree.
- [ ] **W18.7** A folder of 50,000 or more files → sorting by name and reversing it are no slower to the eye than sorting by size.
- [ ] **W18.8** Copy 1 file, then 2 → the toasts and the status bar count "1 item" and "2 items" (no "item(s)" or "file(s)" anywhere).
- [ ] **W18.9** Add a Russian keyboard (or Greek, Hebrew, Arabic) and switch to it (Win+Space): Ctrl+C, Ctrl+V, Ctrl+A, Ctrl+T, Ctrl+W, Ctrl+P and Ctrl+Z work from the same physical keys as on a US layout, and so does a git chord from the Git menu (Ctrl+G, then its letter). Typing in the filter gives that script's letters.
- [ ] **W18.10** A German keyboard: Ctrl+^ (left of 1) → the terminal; Ctrl+ü → back; Ctrl++ → zooms in; Ctrl+# → split. A French keyboard: Ctrl+² → terminal; Ctrl+^ and Ctrl+$ → back and forward; the digit row without Shift (Ctrl+&, é, ", ', ( and è) → the view modes of Ctrl+1 to 5 and 7, and Ctrl+à → zoom reset. Ctrl+- on the 6 key zooms out.
- [ ] **W18.11** **AltGr.** German keyboard, in the filter field: AltGr+Q types @, AltGr+7 and AltGr+0 type { and }, AltGr+ß types \\ → each character appears and nothing else happens (no view-mode change, no split, no palette). Then the left Ctrl and left Alt held together with P → the palette opens (a real Ctrl+Alt is still a shortcut). If AltGr+7 changes the view mode, WebView2 isn't reporting the AltGraph state: note its version.
- [ ] **W18.12** PowerShell, in a scratch folder: `New-Item ("invoice" + [char]0x202E + "txt.exe")` → Explorer shows "invoiceexe.txt"; glasshouse's row reads `invoice`, a small red boxed **U+202E**, `txt.exe`, with `.exe` last; hovering the mark names it. The same in the tab label of a folder named that way, the breadcrumb, the Inspector's title and Properties.
- [ ] **W18.13** That file: F2 → the question shows `invoice[U+202E]txt.exe`; Edit → Shred…, a paste over a file of the same name, and a delete on a drive with no Recycle Bin → the same. Nothing in any dialog reads "invoiceexe.txt".
- [ ] **W18.14** A file with a Hebrew or Arabic name and a long one (40+ characters) in a narrow window → the name starts at the left edge of its cell, the extension chip is after it, and the ellipsis is at the right.
- [ ] **W18.15** Edit → Shred… on a file → the question says the contents are overwritten 3 times and then deleted, that it can't be undone, and that it can't promise the old data is gone. On a ReFS volume (a Dev Drive) it also says "This file is on ReFS …". Cancel leaves the file; "shred" removes it, it isn't in the Recycle Bin, and the toast says "overwrote and deleted".
- [ ] **W18.16** L18.15 and L18.16 in [linux.md](linux.md) with the W18.12 file and the German regional format: the status bar's path, every toast and question about the file, and the sizes in the preview and in Preferences → Appearance.

## W19. A copy or move that can't take everything

None of this has run on Windows: the code that makes links and checks names there was first compiled by CI. Have Developer Mode **off** (Settings → System → For developers) and don't run glasshouse as administrator, except where a step says so. Make the test folders first:
- `links`: a folder with two files, a subfolder with a file, and two symlinks, one to a file and one to a folder outside it (`mklink` and `mklink /D` in an administrator prompt).
- `names`: from WSL, on a Windows drive (`cd /mnt/c/Users/<you>; mkdir names; cd names; touch 'trail.' aux.txt ok.txt`). Explorer can't make these; NTFS holds them.

- [ ] **W19.1** Copy `links` and paste it in another folder → the copy stops and asks "can't copy a link": the link's name, that Windows makes links only with Developer Mode on or as administrator, and the buttons cancel copy, skip all links, copy all targets, copy target, skip. "copy target" → asked again for the second link; "copy target" → the copy holds a file with the target's contents and a folder with the target folder's, where the links were. The toast says "copied what 2 links point to".
- [ ] **W19.2** Paste again, answering "skip" then "skip all links" → asked twice at most; the copy has everything but the links. The toast says "skipped 2 links" and has a "show skipped" button, which lists both links' paths and says the originals are untouched. Wait a minute or more → the toast is still there and "show skipped" still opens the list; "dismiss" closes it. A paste that skips nothing → its toast goes by itself after a few seconds. Ctrl+Z → the copy is gone. Ctrl+Y → it's back without the links, and nothing is asked.
- [ ] **W19.3** With Developer Mode on → the same paste asks nothing, and the copy holds links (`dir` shows `<SYMLINK>` and `<SYMLINKD>`).
- [ ] **W19.4** Copy `names` and paste it elsewhere → "can't copy this name" for `trail.` (it ends in a dot) and `aux.txt` (a device name), each with its reason. "skip all such names" on the first → not asked for the second; the copy holds `ok.txt` only, and the toast says "skipped 2 with a name not allowed there". Nothing named `trail` (without the dot) was made.
- [ ] **W19.5** Copy `aux.txt` alone (select it in `names`) and paste → the same question about it; skip → nothing is made, and the toast says it was skipped.
- [ ] **W19.6** **Move across drives:** cut `links` and paste it on another drive (a USB stick, `D:`) → "can't move a link"; "skip all links" → the other drive has the rest; `links` is still where it was, holding only the two links (and the subfolder, if a link is in it). The toast ends "(still where they were)". Ctrl+Z → everything is back in `links` and the folder on the other drive is gone. Ctrl+Y → moved again, nothing asked. Ctrl+Z again.
- [ ] **W19.7** **Cancel:** at a question choose "cancel copy" (then again with Esc, and with the ×) → nothing of the folder is left at the destination. In a move, "cancel move" → the source is whole and the destination has nothing.
- [ ] **W19.8** **A FAT32 or exFAT stick** with Developer Mode on: paste `links` onto it → it asks about each link (the stick can't hold them) instead of failing the copy.
- [ ] **W19.9** **The other ways in:** drag `links` onto a folder in the other pane; right-click → Copy to… and Move to…; Edit → Paste Special → each asks the same question. In Paste Special the question shows over its dialog.
- [ ] **W19.10** **It waits its turn:** copy a large folder that has a link late in it, and while it runs press F2 on a file and start typing → the question doesn't appear over the rename, and the copy's row in the tray says "waiting for your answer". Finish or cancel the rename → the question appears. Press Enter the moment it does → it isn't answered by that key; Enter again a second later picks "skip".
- [ ] **W19.11** Two windows: start the copy in one, and close that window while its question shows → the copy is cancelled and its half-made folder removed; the other window is unaffected.
- [ ] **W19.12** With NVDA or Narrator: the question is read as it appears (its title, then the text), the buttons read by name, and the closing toast is read.

## W20. OneDrive and other cloud files

Nothing here has run on Windows. Use a OneDrive folder with Files On-Demand on, holding text files, pictures and a PDF; right-click some → "Free up space" (Explorer shows a cloud beside them), and leave others downloaded (a green tick). Keep Explorer open on the same folder to see what gets downloaded.

- [ ] **W20.1** Open the folder in glasshouse → each online-only file has a cloud mark after its name; hovering it says "not downloaded". Downloaded files and ones set to "Always keep on this device" have none. Note whether online-only **folders** are marked, and what Explorer shows for them.
- [ ] **W20.2** Browse: open subfolders, sort by size and by type, switch to Icons, Tiles and Miller Columns, scroll → no file's cloud in Explorer turns into a tick.
- [ ] **W20.3** With the preview pane open (View → Inspector), select an online-only text file → "This file isn't downloaded. A preview would download it." and a "show preview" button; Explorer still shows the cloud. Press it → the text shows, and Explorer's cloud becomes a tick. The same for a picture and the PDF. Space (Quick Look) on another online-only file → it asks too; on the one already asked for → it shows at once.
- [ ] **W20.4** Find in Files (Ctrl+Shift+F) for a word that's in both kinds of file → only downloaded files are in the results, with a line "N files that aren't downloaded weren't searched" and "search them too". Explorer's clouds are unchanged. "search them too" → their matches appear, and they're downloaded.
- [ ] **W20.5** Find & Replace in that folder → the confirm says how many files weren't searched and won't be changed. After it, those files are still online-only and unchanged.
- [ ] **W20.6** Copy an online-only file to the Desktop, and open one with Enter → both work (Windows downloads it): asking for a file reads it.
- [ ] **W20.7** With NVDA or Narrator, ↓ onto an online-only file → "<name>, not downloaded" is part of what's read for the row.
- [ ] **W20.8** If you have another provider with online-only files (Dropbox, iCloud Drive, Google Drive for desktop in mirror or stream mode): note whether its online-only files get the mark. Google Drive's streamed `G:` drive may not set the attributes glasshouse reads; say what you see.

## W21. A zip opened as a folder

Nothing here has run on Windows; the code that marks extracted files as coming from the internet and makes links there wasn't built on Linux. Use the same test folder as L21, plus a zip downloaded with Edge (it carries "the mark of the web": Properties → General shows "This file came from another computer").

- [ ] **W21.1** Double-click a zip → it opens in glasshouse, not Explorer's zip folder: the path bar ends in `photos.zip`, the line above says "Read-only: inside “photos.zip”". Back, Up (to the folder with the zip selected) and a subfolder work. Paths show with `\`.
- [ ] **W21.2** L21.3 to L21.7 on Windows: the Inspector's CONTENTS and mime, the refused commands, Enter on a picture (Photos opens a read-only copy), Copy and Paste out, drag to the desktop and to Explorer, Extract Here and Extract to Folder… with the "already exists" question, and Ctrl+Z.
- [ ] **W21.3** **Mark of the web:** extract from the downloaded zip, and open a file inside it with Enter → the extracted file's Properties shows "This file came from another computer", as Explorer's extraction does. A zip from your own disk → no mark.
- [ ] **W21.4** A zip whose entries use `\` in their names (some Windows tools write them) → its folders show as folders.
- [ ] **W21.5** Quit glasshouse → `%LOCALAPPDATA%\<app id>\archive-open\` holds no folder from that run (the copies Enter opened go). Start two glasshouse processes (the debug build and the installed one), quit one → the other's copies stay.
- [ ] **W21.6** Preferences → files → open archives → "with the default app" → double-click opens Explorer's zip folder (or 7-Zip, if it's the default). Open With lists them in either setting.
- [ ] **W21.7** A zip in OneDrive that's online-only (W20) → selecting it and the Inspector don't download it; Enter does.
- [ ] **W21.8** With NVDA or Narrator: the read-only line and the refusals are read.
- [ ] **W21.9** L21.17 (links into a zip are refused, with Developer Mode on so links can be made at all) and L21.19 (a big file isn't dragged out; a let-go drag doesn't hang) in [linux.md](linux.md), with Explorer and the desktop as the drop targets.

## W22. Menu items that do what they say

The `cfg(windows)` code of these (Copy as UNC's mapped drives) has not been built or run on Windows yet. CI's Windows e2e runs Zoom Pane, the arrow keys in Icons, Terminal → Open in New Window and F11 (flow 9).

- [ ] **W22.1** **Full screen:** F11 → the window covers the screen and the taskbar. View → Full Screen has a ✓, and the app's title bar shows an "exit full screen" button at the right. Press it → the window is back where it was, at the size it was. With Preferences → window controls hidden → the button is still there.
- [ ] **W22.2** F11 in the Go to Path prompt (Ctrl+L) and in the terminal drawer → full screen on and off. Esc while full screen doesn't leave it.
- [ ] **W22.3** **Quit while full screen:** resize the window to about half the screen, F11, then Ctrl+Q → start again → the window opens at the half-screen size, not covering the screen. The same with a maximized window → it comes back maximized. On a second monitor → it comes back on that monitor.
- [ ] **W22.4** **Unix-only items are gone:** no Tools → Batch Permissions… or Change Owner (chown)…, no File → New → Script (.sh), no Go → Root /, in the menus, the right-click menus, the palette (Ctrl+P) or the shortcut list (Help → Keybindings Cheatsheet). Ctrl+Shift+P does nothing.
- [ ] **W22.5** **Recycle Bin wording:** Edit → Move to Recycle Bin (Del), the right-click menus' Move to Recycle Bin and Go → Recycle Bin; the palette finds them as "recycle". No menu says "Trash".
- [ ] **W22.6** **Copy as UNC:** map a share (`net use Z: \\<server>\<share>`, or Explorer → This PC → Map network drive) and open Z: in glasshouse. Select a file in a subfolder → Edit → Copy as UNC → the clipboard holds `\\<server>\<share>\<subfolder>\<file>`; paste it into Explorer's address bar → it opens. On C: → Copy as UNC isn't in the Edit menu or the palette.
- [ ] **W22.7** Map a second share while glasshouse runs, switch to another app and back, then open it → Copy as UNC is offered there. Disconnect it (`net use Y: /delete`) and come back → it isn't. A share mapped as a folder inside it (Y:\sub) → the path includes `sub`.
- [ ] **W22.8** **Zoom Pane, the terminal's window and the arrow keys:** L23.6 to L23.9 in [linux.md](linux.md), on Windows (Terminal → Open in New Window opens PowerShell, or the default shell profile, in the folder). With NVDA, each arrow key in Icons reads the focused file's name.
- [ ] **W22.9** **From 0.2.0:** as L23.10. Copy Path (WSL) shows no Ctrl+Alt+C hint, and Ctrl+Alt+C (AltGr+C on many layouts) types nothing odd into a text field.
- [ ] **W22.10** **Layout, Connect to Server and Copy Path:** L23.14 to L23.16 in [linux.md](linux.md). Copy Path with three files → pasted into Notepad, they're on three lines. Copy Path (WSL) with three files → three `/mnt/c/…` lines.
## W23. Programs glasshouse starts

Every process now starts through one module (`child_env.rs`), which changes nothing on Windows; this branch's Windows code wasn't built before CI. Check that nothing else changed:

- [ ] **W23.1** Right-click a folder → Open in Terminal → Windows Terminal opens there (or PowerShell, without Windows Terminal), with no console window flashing first.
- [ ] **W23.2** The drawer's ↗ button on a PowerShell, a Command Prompt and a WSL tab → each opens in an external terminal in the folder.
- [ ] **W23.3** Reveal in Explorer → Explorer selects the file. A git folder shows its status, a git command from the Git menu runs, and compressing a folder and extracting an archive work, none with a console window.
- [ ] **W23.4** Edit → Preferences → terminal has no "external terminal" row.

## W24. A folder's size

The walk's Windows side (folder attributes from the enumeration, junctions as links) wasn't built before CI. e2e flow 12 runs on the Windows leg too.

- [ ] **W24.1** Properties on `C:\Users\<you>` → the size row counts with a growing total, the tray shows "adding up <you>" with a cancel, and the result shows the total, exact bytes and the counts, and no "on disk" line. Compare with Explorer's Properties "Size" (not "Size on disk"); they agree within what Explorer can read.
- [ ] **W24.2** Junctions (`C:\Users\<you>\Application Data`, `My Documents` in the profile) are counted as links, not followed, so nothing is counted twice. A folder you can't read shows as "N unreadable items".
- [ ] **W24.3** **OneDrive:** with Files On-Demand, Properties on a OneDrive folder that is online-only → no walk; the row says it isn't downloaded, with "count". Press it → it counts, and the folders' lists may download; no file contents download (the files stay online-only, cloud icon in Explorer). Properties on the OneDrive root while it has online-only folders inside → "not counted: N cloud folders" with "count cloud folders too".
- [ ] **W24.4** Close the dialog, and (another time) press "stop", while it counts `C:\Windows` → the tray row goes, and the disk activity stops.
- [ ] **W24.5** A file with a second hard link (`fsutil hardlink create`) adds its size for each name, as Explorer does (Linux counts it once; Windows' folder listing doesn't say which names are the same file).
- [ ] **W24.6** Click a folder in the file list, then Alt+Enter → Properties opens for it (the folder doesn't open). Enter alone still opens it.

## W25. Thumbnails

The thumbnail code is the same on Windows except for telling a network drive (`GetDriveTypeW`, UNC paths), which hasn't been built or run on Windows yet. e2e flow 13 runs in CI's Windows job without the link and cache-folder steps.

- [ ] **W25.1** L25.1 to L25.6 in [linux.md](linux.md), with a folder of photos in `Pictures`.
- [ ] **W25.2** **Network drives:** map a share (`net use Z: \\<server>\<share>`) with photos, and open `\\<server>\<share>` by its UNC path too → icons only in Grid on both. Preferences → files → thumbnails → "everywhere" → pictures on both.
- [ ] **W25.3** **OneDrive:** a OneDrive folder with files that are online-only (the cloud mark) and some that are downloaded → online-only files keep their icons and stay online-only (Explorer's status column doesn't change to "Available on this device"); downloaded ones show pictures.
- [ ] **W25.4** **The cache:** `%LOCALAPPDATA%\io.github.johnson-anthony.glasshouse\thumbnails` fills as pictures show; a private tab adds nothing; "clear thumbnail cache" empties it. Uninstall with the setup.exe's "Delete the application data" ticked → the folder is gone.
- [ ] **W25.5** HEIC photos from an iPhone keep their icons (left out in this version), and nothing shows an error.
