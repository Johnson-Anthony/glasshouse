# Changelog

What changed in each release, for people using glasshouse. Downloads are on the [Releases page](https://github.com/Johnson-Anthony/glasshouse/releases).

## [Unreleased]

## [0.3.0] - 2026-12-19

This release makes glasshouse work with the rest of your desktop: copy, paste and drag files to and from other apps, open several windows and split views, let glasshouse open folders for other apps (and on Linux be their open and save dialog), and use all of it from the keyboard or a screen reader. It also brings installers for Windows on Arm, an update check that stays off until you turn it on, 39 themes, pictures in the Grid view, zip files you can browse like folders, and many fixes found by new tests that run the app itself on Linux and Windows. glasshouse's settings folders have a new name, and the first start moves them for you.

### Upgrading from 0.2.0

- **glasshouse's folders have a new name, and the first start moves them.** They were named `sh.glasshouse.viles`, a name left over from the project's start, and are now `io.github.johnson-anthony.glasshouse`. The first start of 0.3.0 moves your pins, tags, recent folders, window size, settings and tabs into the new folders, and your saved remotes from `~/.glasshouse` into the same place. There's nothing to do, but quit 0.2.0 before you start 0.3.0 the first time: anything an open 0.2.0 window saves after the move stays in the old folder. If you go back to 0.2.0 afterwards, it starts with its defaults, because it looks in the old folders.
- **Windows: run the new installer of the same kind as the one you have.** 0.2.0 can't update itself, so download 0.3.0's setup.exe or MSI and run it.
  - An MSI install of 0.2.0 is upgraded in place.
  - Over a 0.2.0 setup.exe install, the new setup's "Uninstall before installing" may stop with "Unable to uninstall!". If it does, run the setup again and choose "Do not uninstall", which installs over 0.2.0.
  - Use one kind of installer, not both. To switch, uninstall the one you have first (your settings stay).
  - Settings → Apps and the installers now name the publisher as Anthony Johnson (it was "glasshouse").
- **The installers still aren't signed.** Windows SmartScreen warns the first time you run one: choose More info → Run anyway. The MSI's admin prompt says "Unknown publisher" for the same reason. Each release now has a `SHA256SUMS` file to check a download against.
- **Linux:** install the new .deb as before (`sudo apt install ./glasshouse_0.3.0_amd64.deb`); apt now also installs git, 7-Zip and xdg-utils by default. For the AppImage, replace the file with the new one.
- **Updates are off until you turn them on.** From 0.3.0, Help → Check for Updates checks once, and Preferences → Updates → "check for updates automatically" checks at most once a day. A check asks github.com for the latest release's details and sends nothing about you or your computer. Nothing is installed until you choose Install.
- **Things that work differently:**
  - **Ctrl+drag copies and Shift+drag moves,** as in Explorer and Nautilus; in 0.2.0 Shift copied. A plain drag still moves. The label next to the pointer says which, and changes as you press Ctrl. Ctrl+drag into the folder the files are already in makes copies of them ("name (copy)"), as Copy then Paste does.
  - **Double-clicking a zip opens it inside glasshouse.** Preferences → files → open archives → "with the default app" brings back the old behaviour.
  - **On Linux, sizes count in 1,000s,** as in GNOME Files, so they read a few percent larger than in 0.2.0: a file of 5,452,595 bytes is 5.5 MB, where it was 5.2 MB. On Windows sizes still count in 1,024s, as Explorer shows them.
  - **Dates, numbers and the order of names follow your system's regional format.** To keep 2026-11-23 14:05, set Preferences → Files → dates to "ISO".
  - **Zoom (Ctrl+= / Ctrl+- / Ctrl+0) scales the whole window,** where it used to change only the Inspector's text, so a zoom set in 0.2.0 starts at 100% again.
  - **Custom Command… no longer runs a shell.** Shell operators such as `|`, `;` or `>` are refused (see "Fixed: data safety and security").
  - **Your theme stays, slightly changed:** dim text in the original eight themes is lighter, so it's easier to read, and Solarized Dark's accent is a shade lighter.
  - **A folder opened through a link stays under the link's path.** Opening a subfolder of a symlinked folder (on Windows also a mapped drive, a `subst` drive or a junction) used to jump to where the folder really is; the path bar, the tree, tabs, recent folders and pins now keep the path you came by. Tags you put on files inside such a folder in 0.2.0 show when the folder is opened by its real path.
  - **Windows: names starting with a dot are shown,** as in Explorer; hidden means the Hidden attribute. Pins, tags, recent folders and tabs that 0.2.0 saved with `\\?\` paths are converted at the first start.
- **Removed:**
  - The floating Tweaks panel and its ◉ button. Its settings are in Edit → Preferences… (Ctrl+,), and yours carry over.
  - Menu items that didn't work: Clipboard Stack, File Queue, Expand Selection to Folder, and the Tree Flat display mode. If Tree Flat was your saved mode, the folder opens in Compact List, and Ctrl+6 now does nothing.
  - On Windows, the items that only work on Linux: Change Owner, Batch Permissions (and Ctrl+Shift+P), New → Script (.sh) and Go → Root /.
  - Renamed: "Grid (thumbs)" is now "Grid", "New Private Session" is "New Private Tab", and "Find File by Name (fuzzy)" is "Find File by Name". On Windows, "Trash" reads "Recycle Bin" in every menu.

### Fixed: data safety and security

- **Windows: deleting a file too big for the Recycle Bin no longer deletes it for good.** It stays where it is, and glasshouse says why.
- **Windows: Move to Trash on a network or removable drive,** which has no Recycle Bin, now asks before deleting permanently instead of deleting with no warning.
- **Dropping or pasting a file into the folder it's already in, reached by another path** (a link and its target, a mapped drive and its share), says it's already there. Choosing Replace used to send the file itself to the trash.
- **Names Windows can't keep are refused with a reason** when you create or rename: `a:b` (which made a hidden stream), a trailing dot or space, `CON`, `NUL` and the other device names, and `* ? " < > |`. On Linux the same goes for FAT, exFAT and SMB drives, where names that differ only in case also count as taken, as the drive treats them.
- **A hidden text-direction character in a file name is shown** as a small red mark with its code (U+202E) in the file list, tabs, the path bar, the status bar, the Inspector, Properties, the open and save dialog's title and every message about the file. A program named to look like "invoiceexe.txt" reads "invoice[U+202E]txt.exe".
- **Custom Command… never runs a shell.** It splits the command into a program and arguments (quotes group words; `{}` stands for the file, otherwise the file goes last), finds a bare program name on PATH and runs in the tab's folder. Shell operators such as `|`, `;` or `>`, and passing the file to `sh -c`, cmd or PowerShell as a script, are refused as you type.
- **Shred (srm) is now Shred…, and says what it does:** the file is overwritten 3 times, then deleted. It also says overwriting can't promise the old data is gone on SSDs, on file systems such as Btrfs, ZFS, APFS and ReFS, or in snapshots and backups, and tells you when the file is on one of those or on a network share.
- **Dependencies are up to date,** with every known security advisory against them cleared. Compare Files can show slightly different, more git-like hunks for large or messy differences.

### New

#### Working with other apps

- **Copy, Cut and Paste work with other apps:** files copied or cut in glasshouse paste in Explorer, Nautilus, Dolphin and other file managers, and into mail and chat apps that take files; files copied or cut there paste in glasshouse. A cut file stays dimmed only while it can still be pasted: copying anything else, in any app, ends the cut. Paste says why when there is nothing to paste (no files on the clipboard, files no longer there, or files not on this computer). On Linux, pasting copied files into a terminal or an editor gives their paths.
- **Drag files out into other apps.** Drag files past the edge of the window and drop them into a browser's upload field, a terminal (which types the path) or another file manager, also from a maximized, full-screen or edge-snapped window. They're always copied.
- **Drop files in from other apps.** Files dragged from a file manager or a browser's downloads onto a folder, the file list, a tab, a breadcrumb or a sidebar folder are copied there, and the folder under the pointer lights up while you drag. You're asked before anything is replaced, and Ctrl+Z undoes it.
- **glasshouse can be the file manager other apps hand off to.** Two settings, both off by default, are under Edit → Preferences → Integration:
  - **Open folders with glasshouse** makes it the folder default: on Linux in `mimeapps.list` (desktop-specific lists included), on Windows as the open verb for folders and drives.
  - **Show files for other apps** (Linux) makes a browser's "Show in folder" open glasshouse with the file selected.

  Turning either off puts back the app that was there before. `glasshouse --integration-on folders file-manager` and `glasshouse --integration-off` do the same from a terminal. On Windows, Explorer's own "Show in folder" and Win+E still open Explorer, and the uninstallers turn "Open folders with glasshouse" off, so folders go back to Explorer. See [docs/INTEGRATION.md](docs/INTEGRATION.md).
- **glasshouse can be the open and save dialog other apps show** (Linux). One switch, off by default, makes glasshouse's window the Open, Save As, attach and upload dialog of every app it can reach, with no per-app setup: Edit → Preferences → Integration → "Use glasshouse for open and save dialogs", or `glasshouse --integration-on dialogs`. Flatpak and Snap apps, Chromium, Chrome and Electron apps, GTK 4.18 and recent Firefox-based browsers switch at once; GTK 3, Qt and other Firefox releases from the next login. Turning it off puts the desktop's dialog back (`glasshouse --integration-off dialogs` turns off just this one). Windows' own dialogs can't be replaced. See [docs/INTEGRATION.md](docs/INTEGRATION.md).
- **The dialog** is glasshouse's file pane, sidebar and search, with the app's file types and options. It appears with the folder already listed (a folder that takes long to list shows the dialog at once, with the folder loading), without the stutter some graphics drivers caused. A typed path goes there, the extension follows the file type, saving over a file asks first, and it opens where you last picked for that app.
- **`glasshouse PATH…` opens folders,** or a file's folder with the file selected. It also takes `file://` URIs, `--select` and `--properties`. Windows opened this way don't restore or overwrite your saved tabs, and if glasshouse isn't running, it doesn't open your saved windows; starting glasshouse normally afterwards opens them beside it. The Linux menu entry accepts paths and is listed as a file manager, but doesn't claim folders until "Open folders with glasshouse" is on.
- **Reveal in File Manager selects the item in the current window** when glasshouse is the desktop's file manager.
- **Run from an AppImage, Preferences → Integration can add glasshouse to the app menu,** with its icon; turning it off removes them. The first start from an AppImage says so once. Moving, renaming or updating the AppImage doesn't break the integration settings: start it once from its new place (or leave glasshouse running in the background), and the menu entry, "open folders with glasshouse", "show files for other apps" and the dialogs setting follow it.
- **Open With lists the apps installed for the file's type** (on Linux from the desktop entries and `mimeapps.list`, on Windows the handlers Explorer recommends), with the default first, and leaves out apps meant only for another desktop. **Choose App…** offers the same list plus "Choose a program…" for any program file.
- **Open in Terminal finds current default terminals** (Ptyxis, GNOME Console, COSMIC Terminal, MATE, LXQt, xdg-terminal-exec and more), accepts a `$TERMINAL` with options, and says when `$TERMINAL` can't be run. Preferences → terminal can pick one.
- **Apps opened from glasshouse open focused** on GNOME and KDE Wayland.
- **Windows: Command Prompt is a terminal profile,** and PowerShell comes first. The bash profile is Git for Windows' bash, found even when it isn't on PATH, and never WSL's launcher.
- **Windows: Copy as UNC** gives the share path (`\\server\share\…`) of a file on a mapped network drive, and is offered only there. It used to give `\\localhost\C$\…` on every drive.

#### Windows, tabs and split view

- **Every window in one app, as in a browser.** File → New Window (Ctrl+N), Open in New Window and starting glasshouse again open a window in the glasshouse that's running, in front, instead of starting a second copy. Folders opened from other apps, and on Linux "Show in folder", do the same.
- **Settings change in every window at once:** a theme, the zoom or any other setting changed in one window applies in the others, and pins, tags and saved remotes show up in every window. Files copied or cut in one window paste in another.
- **glasshouse remembers where you left off.** Quit (Ctrl+Q) closes every window, not just the one it was chosen in, and the next start reopens all of them with their tabs (folder, sort, the tab you were on), splits and sizes, positions on Windows and X11, whether each was maximized, and whether the sidebar, Inspector and status bar were shown. Closing one window of several forgets it; closing the last one keeps it. A folder that's gone opens its nearest parent instead, or your home folder. Private tabs are never saved.
- **Split view:** View → Split → Split Side by Side (Ctrl+\\) or Split Top and Bottom shows two panes in one window, each with its own tabs. Ctrl+F6 moves between them, the divider can be dragged (a double-click centers it), and Swap Panes and Close Split are in the same menu. The toolbar, path bar and search follow the pane you're in. On keyboard layouts that type \\ with AltGr, such as German and Nordic ones, Ctrl+\\ is the key that has \\ on a US keyboard.
- **Zoom Pane** (View → Split): in split view, shows only the focused pane until you turn it off or press the "zoomed" button in its tab bar.
- **Copy to Other Pane and Move to Other Pane** in the Edit menu and the file context menu, with undo and the usual questions before anything is replaced. A tab's context menu has Move to Other Pane too. Split-view commands appear only when the view is split, in the menus and in the palette.
- **Tabs can be dragged:** to reorder them, into the other pane's tabs or file list, or to the edge of the file list to split with that tab. Dragging a window's only tab moves the window. Esc cancels.
- **Tabs can be dragged out of a window:** drop one on another glasshouse window to move it there, onto its tabs or its file list (the edge splits), or anywhere else to open it in a new window. It keeps its folder, sort, history and filters. A tab's context menu has **Move to New Window**.
- **Dragging files from one glasshouse window to another moves them,** as a drag inside one window does. Hold Ctrl as the drag leaves the window to copy instead, and Ctrl+Z in the window you dropped on undoes the move. Files dragged in from other apps are still copied.
- **Duplicate Tab keeps the tab's back and forward history and its filter,** and a new tab starts with the sort of the tab it was opened from.
- **Full screen:** View → Full Screen or F11 makes the window cover the whole screen (it used to only maximize it). A button in the title bar leaves full screen, even with the window controls hidden. A window quit while full screen, glasshouse's or the desktop's own, comes back at its earlier size.
- **Terminal → Open in New Window** opens a new window on the current folder with its terminal open. It used to open a plain window at your home folder.

#### Files, archives and drives

- **A .zip opens as a read-only folder inside glasshouse.** Browse it, preview and open its files, and copy, drag or extract them out. Commands that would change it say why they can't, and links can't be made to files inside it. Dragging a file over 64 MB out of a zip is refused with a hint to copy or extract it.
- **Extract Here and Extract to Folder…** on a zip, or on files inside one, ask the copy's questions about names already taken. The progress tray shows them, and Undo takes them back. Enter on a tar.gz, tar.zst or 7z offers Extract Here, Extract To… or the default app.
- **The Inspector shows what's inside a zip:** how many files and folders, the unpacked size and the first entries, and its type as a zip archive.
- **Grid, Icons and Tiles show a small picture of each image file** (png, jpeg, gif, webp, bmp, ico, svg) instead of its icon, and the Inspector shows one for an image too large to preview in full. Pictures are made in the background, only for files near the screen, and kept in the app's cache folder. **Preferences → files → thumbnails:** on local drives (the default), everywhere, or off, with "clear thumbnail cache" beside it. Network drives get thumbnails only with "everywhere"; cloud files never get one. A private tab adds nothing to the cache.
- **Properties adds up a folder's size as it opens:** the total to the byte, how many files and folders, and on Linux the space it takes on disk. Its progress shows in the operations tray with a cancel, and closing the dialog stops it. The Inspector counts the selected folder's size with its "count" button. A folder's size says what it couldn't count: folders it couldn't read, other drives mounted inside, and cloud folders. Cloud folders are counted only when you ask, because reading them goes over the network.
- **A folder copy or move asks about an item it can't write where it's going** (a link, a name the drive doesn't allow, a pipe or device, a file that can't be read): skip it, skip all of that kind, copy what a link points to, or cancel. The same from Paste, drops, Copy to… and Move to…. This fixes copying a folder that holds a symlink on Windows without Developer Mode, and copying a folder to a FAT, exFAT or SMB drive on Linux: both used to fail at the first such item and remove the copy.
- **A copy or move that skipped anything says how many of each kind,** in a message that stays until you dismiss it, with "show skipped" to list them; a move leaves them where they were. The operations tray shows the count while it runs. Undo of such a move puts back what moved, beside what stayed, and Redo repeats the same answers without asking.
- **Move to Trash can be undone:** Ctrl+Z restores the items, and Ctrl+Y trashes them again. Undo refuses, saying why, if a name is taken again or an item has left the trash.
- **Go → Trash** shows what's in the Trash (the Recycle Bin on Windows): each item's name, original folder, deletion time and size, with Restore, Delete Permanently and Empty Trash. Restore can be undone. A taken name is refused, never replaced.
- **Tags follow their files:** rename, move, paste, drag, Bulk Rename and Paste Special take an item's tags along (a folder's include everything in it), and undo and redo take them back. A copy starts untagged. Move to Trash, Delete Permanently and Shred remove an item's tags; undo of Move to Trash, or Restore in the Trash view before the app restarts, puts them back.
- **Cloud files are marked.** On Windows: files that aren't downloaded. On Linux: files on rclone, onedriver, Google Drive and WebDAV mounts. Screen readers read the mark with the name. Previews of cloud files wait for "show preview". Find in Files leaves them out and counts them, with "search them too". Find & Replace leaves them unchanged and says how many.
- **The sidebar's Devices list keeps itself up to date:** a drive that is plugged in, mounted, ejected or removed shows up or goes away by itself, in every window. Tabs showing the folders of a drive that's ejected or removed go to the home folder.
- **Eject for removable drives,** from a button on the drive's row or its right-click menu. glasshouse says when the drive can be removed safely, and names the program that is using it when it can't be ejected.
- **On Linux, drives that aren't mounted are listed too:** click one to mount and open it. Mounted drives have Unmount. Network shares (NFS, SMB, sshfs), shares and phones connected through GNOME Files, and discs appear under Devices.
- **Typed paths work:** Go to Path…, Open… and the palette's "Go to" row expand `~`, resolve relative paths and `..`, open http(s) and mailto links in the browser, and open a file's folder with the file selected. A path that doesn't exist is reported in the prompt instead of opening an error pane.
- **Search results open in place.** A Find in Files result opens its folder with the file selected. Find File by Name lists its matches to pick from, instead of in an alert.
- **Miller columns (Ctrl+7) catch up with the file list.** The middle column is the file pane, with its context menus (right-click, the Menu key, Shift+F10), Ctrl/Shift multi-select, the marquee, Ctrl+A, Esc to clear the selection, type-ahead, and drag and drop (Ctrl copies). It follows the sort column and direction, Folders First, and the filter box and tag filter. The parent and preview columns sort the same way, take drops onto their folder or a folder row, have a right-click menu, and update when their folder changes. The Keybindings sheet lists Esc and Miller's h/j/k/l keys.
- **The status bar shows the selected files' size** when something is selected, and the free space on the folder's drive.

#### Git

- **Git → Checkout…, Merge… and Rebase onto… pick from a list of branches,** filterable, remote ones included. A remote-only branch is checked out as a new local tracking branch; a name that matches nothing (a tag, a commit) is used as typed.
- **Commit… and Commit Amend open a dialog** that lists the staged files and takes a multi-line message (Ctrl+Enter commits). Amend starts from the last commit's message and keeps it exactly when left empty or unchanged.
- **Pull, Push and Fetch All show git's progress in the ops tray and can be cancelled,** as can every git menu command. A remote that sends nothing for two minutes is stopped.

#### Keyboard and screen readers

- **Screen readers can read glasshouse.** The file list is announced row by row with each file's kind, name, size and date; tabs, dialogs, the command palette and notifications are announced too. The sidebar reads as a tree; the menu bar and menus are followed, check marks and shortcuts included; Miller Columns' side columns are named; and the open and save dialog's title, first focus and messages are read. A screen reader mode for the terminal is in Preferences, off by default.
- **F6 moves between the parts of the window:** tab bar, toolbar, sidebar, files, Inspector, terminal, status bar and notifications. Tab moves between the controls inside a part, and Escape goes back to the files. In the terminal, F6 stays with the program running there; Shift+F6 leaves it. The terminal's own tab strip is one of the parts, and takes the arrow keys. A notification you move to with the keyboard stays until you leave it.
- **Menus work from the keyboard:** arrow keys, Home/End, Enter and Esc, → and ← into and out of submenus, and a letter jumps to the next item starting with it. Alt alone or F10 opens the menubar, and ← → move between menus. Each menu has its own underlined letter for Alt+letter (Git is now G*i*t, Terminal Te*r*minal). The Menu key or Shift+F10 opens the context menu of the selection, or the New/Paste menu when nothing is selected; in the sidebar it opens a group's or a row's menu, and a device's menu has Eject. Focus goes back where it was when a menu closes.
- **The command palette (Ctrl+P) finds every menu command** (about 155, up from 19), each once, with where it lives in the menus and its shortcut. Typing a path such as `/etc` or `~/src` offers to go there.
- **Type-ahead in the file list:** typing a name's first letters jumps to it, and repeating a letter cycles through the names starting with it.
- **Arrow keys in Icons, Tiles and Grid move in two dimensions:** Up and Down go a row, Left and Right go to the next file in reading order, and Home, End, Page Up and Page Down work too. Shift+arrows select; Ctrl+arrows move the focus without changing the selection, and Ctrl+Space selects or unselects the focused file.
- **Column headers can be reached from the keyboard:** press Up from the first row, move with Left and Right, and press Enter to sort.
- **Tabs can be switched with Left, Right, Home and End** when a tab has the focus.
- **Miller Columns' side rows** open with Enter and take Shift+F10 for their menu.
- **Shortcuts work on other keyboard layouts.** On Russian, Greek, Hebrew and Arabic layouts, Ctrl+C, Ctrl+V and the rest work from the same keys as on a US keyboard. On German, French and Nordic keyboards the terminal (Ctrl+`), Previous and Next Location, and Split have keys; on AZERTY the view modes work from the digit row without Shift. Typing a character with AltGr no longer sets off a shortcut (Windows).
- **The file list has the keyboard focus as soon as a window opens,** and clicking a tab or a toolbar button no longer takes the arrow keys away from it.

#### Look and settings

- **Preferences… (Ctrl+, or Edit → Preferences…) is a proper settings dialog,** with categories, a filter and presets, and changes apply as you make them. It replaces the floating Tweaks panel.
- **39 themes, up from 8:** 12 new light themes, 16 new dark ones, a high-contrast pair and Amber CRT, each checked for readable contrast (WCAG AA). Secondary, muted and colored text meets a contrast of 4.5:1 in every theme, and a highlighted danger item gets a red ring.
- **The theme can follow the system** (the default for new installs): pick a light and a dark theme, and glasshouse switches with the OS's light or dark setting, and to the high-contrast pair when the OS asks for more contrast. The window's own title bar and menus follow too, so parts the system draws (such as GTK popup menus) match a dark theme instead of opening white.
- **Make your own themes:** an editor under Preferences → Appearance with a live preview and a contrast report, muted text included. Custom themes are saved with your settings and can be shared as small JSON files; an imported file can only set colors.
- **Much more of the look is yours to set** in Preferences → Appearance:
  - an accent color, and separate fonts for the interface, the file list and code (any installed family), with text size and line spacing;
  - the window: window buttons (Windows, GNOME, macOS-style dots or none), edge, corners, borders, shadows, tab style, sidebar width and icons, toolbar buttons, path bar and panels;
  - the file list: colored, minimal or Nerd Font icons by file type, five row heights, stripes, grid lines, selection and git badge styles, and name colors;
  - effects, all off by default: scanlines, glow, vignette and frosted menus. Animations stop when the OS asks for reduced motion, and Windows High Contrast is followed.

  A Reset can be undone, and a theme is previewed while the pointer is over it.
- **Zoom (Ctrl+= / Ctrl+- / Ctrl+0) scales the whole window,** from 50% to 200%, and is remembered.
- **Dates, sizes and counts follow your system's regional format.** With German formats the Modified column reads 23.11.2026, 14:05 and sizes 5,2 kB; with US formats 11/23/2026, 2:05 PM and 5.2 kB, whatever language the system is in. A system with no format set keeps 2026-11-23 14:05. **Preferences → Files → dates: "system" or "ISO",** for anyone who prefers 2026-11-23 14:05. The Modified and Size columns are as wide as your format needs.
- **Names sort the way people read them:** file2 before file10, accented letters beside their plain ones, upper and lower case together, by your system's rules. The sidebar tree, Miller Columns, the folder picker, previews and the trash use the same order.
- **Sizes are written one way everywhere,** with your system's digits and unit names ("5.2 kB", "1.5 GB"), and Properties adds the exact byte count. "3 item(s)" is now "3 items", everywhere.
- **New installs start lean:** the System theme and the system's interface font; a status bar with items, selection, size and free space on the drive (CPU, memory, network, uptime, the clock and the rest can be switched on one by one in Preferences → Status bar); generic tags (important, todo, work, personal, archive); and pins for your home and standard folders plus your desktop's bookmarks (GTK, KDE Dolphin, Windows Quick Access). Settings, status bar items and tags saved before keep what they had.
- **The status bar no longer shows a made-up i/o graph or a READY badge,** and it stops polling while the window is hidden or the bar is off, fetching only what it shows.
- **The name is "glasshouse" everywhere,** About included.

#### Updates, downloads and help

- **Update checks, off until you ask.** Help → Check for Updates checks once, and Preferences → Updates → "check for updates automatically" checks at most once a day. A check is one request to github.com for the latest release's latest.json: nothing about you or your computer is sent.
- **Updates install from the app when you choose Install.** The setup.exe and the MSI download and run the new installer of the same kind, so a per-user install stays per user. An AppImage in a folder you can write to replaces itself and restarts with your tabs. A .deb install gets a notice with a link to the new .deb. An update must be signed with glasshouse's release key for the version announced. The dialog shows the release notes first.
- **Windows on Arm:** native arm64 installers (setup.exe and MSI).
- **Checking a download:** each release has a `SHA256SUMS` file, and `gh attestation verify` checks that the release workflow built a file. Each package also has a `.sig` beside it, and the release a latest.json, for the update check.
- **The .deb recommends git, 7-Zip and xdg-utils,** so apt installs them with glasshouse.
- **Every release is tried before it's published:** each package is installed as a user installs it, started, checked, and uninstalled with nothing left behind, and the AppImage is checked not to force X11. Every change also runs the app itself on Linux and Windows: it opens the window, lists a folder, checks the sidebar's drives and known folders, and fails on any error.
- **Help → Open Log Folder.** glasshouse keeps a log, glasshouse.log: errors, crashes, each start's version and system, and how long each open and save dialog took to show its files (with a warning over a second). It stays on your computer.
- **Report Bug… fills in the bug form** with the version, OS, desktop and display scale, and the WebKitGTK or WebView2 version, after showing you exactly those lines. No paths, user name or computer name.
- **If glasshouse crashes or can't start, a box says so** and shows where the log is, instead of the window just vanishing. On Windows without the WebView2 Runtime, the box links to Microsoft's download. A window that fails to render shows a crash screen with Reload, Open Log Folder and Report Bug…, instead of going blank.
- **Error messages are sentences:** "Couldn't move “notes.txt” to the trash because it isn't there anymore." instead of text like `move_to_trash(…): …`. The raw error is under Show details. Alerts are titled with the command, not "error". This covers opening folders, new folder, rename, copy, move, delete, trash, permissions, links, archives, the terminal, VS Code and links.
- **The README is a user guide:** which download to pick, system requirements, privacy, where your data lives and how to remove it, and checking a download. Building from source moved to CONTRIBUTING.md. Security reports go through GitHub's private reporting (SECURITY.md), and bugs through an issue form.

### Changed

- **Speed:**
  - **Big folders are fast.** In Details, Compact List and Tree the file list only draws the rows on screen, so a 10,000-file folder opens in about 0.1 s instead of 0.7 s. Arrow keys, End, box selection and filtering stay instant at any size, and sorting a large folder is about 4× faster. Folders with tens of thousands of files list about 3× faster.
  - A big paste or another burst of changes re-lists the folder about twice a second, plus once at the end, instead of on every change. Tabs in the background wait until they're shown, and a folder check that finds nothing new no longer redraws the window.
  - **Refreshing in a large git repo is faster.** At the repo's root a refresh scans the repo once instead of twice, and moving between folders reuses the last change count (up to 30 s old) unless HEAD or the index moved.
  - The app starts with less to load: the terminal loads the first time you open it.
  - The sidebar loads drives and WSL distros alongside the home folder. The WSL list has a 5 s time limit and is kept for 5 minutes.
- **Menus that do what they say:**
  - **File → Connect to Server… now connects:** it saves the server and opens an ssh session to it in the terminal.
  - **View → Sort By shows the tab's actual sort,** with a ✓ on Descending when it is; so does the file list's right-click Sort By.
  - **Text Editor (.txt) opens the file with your plain-text app,** whatever its type; it used to do the same as Default App.
  - The palette no longer advertises things it can't do (`:mode`, `:go`, `/find`, `?help`, `!shell`, Tab autocomplete, Ctrl+` to run in the terminal).
  - Some shortcut hints in menus didn't do anything; they're gone.
- On Linux, files open with the default app your desktop has set for their type, read straight from the MIME and desktop-entry files; xdg-open is only used when there's no MIME database.
- On Linux, Devices shows a drive's label or folder name, with the full path in the tooltip. System partitions such as `/boot/efi`, Docker and snap mounts, bind mounts and the AppImage's own mount are no longer listed as drives.
- A dialog opened while another is showing waits its turn. It used to replace the first, which never finished.
- **The window fits the screen:** the first window opens centered at a size that fits small and scaled screens (it was 1400×900 whatever the screen), and a saved window too big for the current screen shrinks to fit.

### Fixed

- **Notifications no longer cover a dialog's buttons.** While a dialog is open they sit behind it; at most four show at once (ones you must answer always stay); a repeated message replaces the earlier one; and only a notification's own buttons take clicks.
- **Letters typed quickly into the toolbar's folder filter are no longer lost.** On a slow or busy computer the box could empty itself between two keys, so typing "apr" left only "r".
- **In menus that load part of their list as they open** (Go's SSH hosts, Bookmarks, Terminal profiles), **the highlighted item no longer changes when the list arrives**, so Enter runs the item you chose instead of its neighbour.
- Running a command from the palette with Enter could also confirm the dialog it opened (New Folder created "new-folder" without asking). The palette's arrow keys now follow its rows as shown, and the highlighted row stays in view.
- **View → Layout → Single Pane (F7) hides the sidebar and the Inspector**, and Tree + Pane + Inspector (F3) shows them; the ✓ follows View → Sidebar and View → Inspector.
- **Copy Path and Copy Path (WSL) copy every selected file's path**, one per line, not just the first. Copy Path and the other copy commands (Copy as Command, Copy as UNC, checksums, the preview's copy button) no longer fail silently: they use the system clipboard directly and show an error if the copy fails.
- **Alt+Enter in the file list opens Properties.** It used to open the selected folder or file instead.
- **The file list no longer jumps back to the focused file** when something else in the window updates.
- **A long path no longer pushes the search box, the Inspector and the window buttons out of a narrow window.**
- **The sidebar tree follows changes on disk.** A deleted, renamed or new folder shows up in the tree without a manual Refresh, and clicking a folder that no longer exists removes its row instead of opening an error.
- **Hebrew and Arabic file names no longer pull the extension, quotation marks or the words beside them out of order,** and stay at the left of their cell.
- **Reversing the name sort now also reverses names that differ only in case.**
- Opening a file that no app is set to open, or whose app won't start, did nothing; now it says so and offers Choose App…. The Inspector's VS Code button says why when it fails.
- Open in Terminal did nothing when no terminal could be started. It now says so.
- Paste as Link and ZIP (each individually) showed success when some or all of the items failed. They now say how many failed, and why.
- Shred… with no selection, and Select Modified (Git) and Select Untracked with no match, gave no response. Each now shows a message.
- A copy to a drive that can't store permissions or times could fail.
- Commit Amend with an empty message did nothing; it now keeps the last message. git never waits on a password or passphrase prompt it can't show: it fails at once, with a hint (credential helper, ssh-agent, or the terminal drawer).
- Tags of files deleted or renamed outside glasshouse are dropped when their folder is listed or the sidebar's Tags section is shown, so its counts no longer include files that are gone (files on a drive that isn't plugged in keep theirs). A new file at a tagged file's old path no longer inherits its tags. The Tag Picker and Select by Tag use the app's current tags, and the Tag Picker saves only the file it was opened for.
- Go → Desktop, Documents, Downloads and Pictures open the folders the OS names: OneDrive-redirected folders on Windows, localised folders on Linux.
- **Open in New Window** on a sidebar or path-bar folder opened a tab; it now opens a new window on that folder.
- Closing a window ends its terminals, and reloading a window (Import Layout) no longer leaves its folder watches and terminals running.
- After closing the command palette or splitting the view, the arrow keys work in the file list at once, without a click. Ctrl+G then Delete (or an arrow key) acted on the file list instead of cancelling the git chord, and a click on the menubar no longer leaves the file list without keyboard focus.
- Tab no longer leaves an open dialog for the window behind it. Closing the terminal with Ctrl+` while typing in it puts the keyboard focus back on the file list, and a closed terminal is no longer read by screen readers.
- A box selection with Shift or Ctrl held keeps the files it started with if the folder changes mid-drag.
- With striped rows on, a selected odd row showed the stripe instead of the selection.
- The maximize button says Restore when the window is maximized.
- The Inspector showed zip files as application/octet-stream.
- **Linux: opening a subfolder could close glasshouse** (a crash in the folder watcher, rare).
- **Linux: a folder holding a mount point whose server doesn't answer lists at once**, with that row's size and date left blank. A network share that has stopped responding no longer holds up the Devices list.
- **Linux AppImage: programs glasshouse starts** (Open With apps, terminals, scripts, git, archive tools, the terminal panel's shell) **now get your session's environment instead of the AppImage's,** so they use your theme and system libraries and start in the right folder. Apps started from glasshouse no longer keep its image mounted after it quits.
- **The terminal panel had no `TERM` when glasshouse was started from the app menu,** so colors and full-screen programs didn't work. It now sets `TERM=xterm-256color` and `COLORTERM=truecolor`.
- **Windows: rename, copy, move and Find & Replace work in folders deeper than 260 characters,** without the system's long-path setting.
- **Windows: network and long paths look like paths.** `\\?\UNC\server\share\…` and `\\?\C:\…` no longer show up in the path bar; a mapped drive stays `Z:\…`.
- **Windows: Find in Files and Find & Replace search dot-folders like `.config` and skip files with the Hidden attribute**, as the file list does.
- **Windows: Reveal in Explorer selects the file when its path has a comma.**
- **Windows: moving from the setup.exe to the MSI** no longer puts the MSI's per-machine install in your user folder: uninstalling the setup.exe version now forgets its install folder.
- On Windows, 7-Zip is found in its install folder even when it isn't on PATH.
- On Windows, an empty card reader or CD drive no longer shows a "no disk" dialog, and a disconnected network drive no longer stalls the drive list. A drive that takes over 2 s to answer is left out.
- On Windows, the app's Content Security Policy blocked its own connection to the backend, so every call between the window and the backend fell back to a slower path and logged an error.

### Known issues

- **The installers aren't signed.** Windows SmartScreen warns the first time you run one: choose More info → Run anyway. The MSI's admin prompt says "Unknown publisher".
- **No macOS version,** and the interface is in English only.
- **Only tested automatically so far.** Tests drive the real app on Linux and Windows, and every release package is installed and started before it's published, but these haven't yet been tried by a person:
  - real screen readers (NVDA, Narrator, Orca): what they're given was checked, not what they say;
  - on Windows: upgrading over 0.2.0's installers, installing an update from the app, keeping a file too big for the Recycle Bin, Find in Files in dot-folders, the clipboard with other apps, dragging files and tabs between windows with a real mouse, Eject, OneDrive files, mapped drives, `subst` drives and junctions, regional formats and other keyboard layouts;
  - on Linux: GNOME and KDE (the open and save dialogs and the file manager settings were tried with many apps, on one Wayland compositor), dragging tabs and files between windows and the clipboard on Wayland, ejecting real drives, phones, discs and network shares, cloud mounts, real FAT and exFAT drives, the AppImage's menu entry in a real desktop's menu, and updating an x86-64 AppImage.
- **The Back and Forward buttons look enabled** when there's nowhere to go.
- **A notification that goes away by itself can go unseen** if it arrives while a dialog is open, since it waits behind the dialog. Undo is also Ctrl+Z.
- **If a restore from the trash fails,** an empty file with the item's name can be left in its original folder; the item itself stays in the trash.
- **A tag shows only under the path it was added by:** tags added to files inside a linked folder don't show when the folder is opened by its real path, and the other way round.
- **Terminal → Follow Folder can type its `cd` into a program running in the terminal,** such as ssh or Python, when you change folders.
- **Grid, Icons and Tiles draw every file,** so a folder with thousands of files is slow and uses a lot of memory in those views. Details, Compact List and Tree don't have this problem.
- **Thumbnails:** only png, jpeg, gif, webp, bmp, ico and svg get one. A picture that crashes the decoder closes glasshouse; the next time, that file gets its icon instead (except in a private tab, which remembers nothing).
- **Archives:** only a .zip opens as a folder. A .tar.gz, .tar.zst or .7z can be extracted but not browsed, nothing can be written into a zip, and encrypted entries can't be opened.
- **Drives:** network, FUSE and GVfs mounts have no Unmount, and encrypted volumes can't be unlocked. On Windows, Eject isn't offered for Thunderbolt and other enclosures that report a fixed disk.
- **Cloud files on Linux are marked by mount,** so files already downloaded are marked too, a WebDAV server on your own network is marked as cloud, and davfs2 and other FUSE clients aren't recognized. Find & Replace has no way to include cloud files.
- **Other apps:** Files in Ubuntu 22.04 and older (Nautilus 42 and earlier) can't paste files copied in glasshouse, though glasshouse pastes theirs. Files cut in glasshouse and pasted in Explorer stay dimmed in glasshouse until the next copy or paste.
- **Linux:** removing the .deb can't remove what the integration settings wrote in your home folder, so turn them off first (Preferences → Integration, or `glasshouse --integration-off`). After updating the AppImage, other apps' "Show in folder" and open and save dialogs keep using the old version until you log out, or turn the setting off and on.
- **Wayland:** a window's position isn't restored, only its size. A glasshouse window opened from a terminal may only ask for attention instead of coming to the front. A file or tab dragged near the left or top edge of a window that isn't maximized leaves it a few pixels early.
- **A window restored maximized** whose earlier normal size doesn't fit the screen comes out of maximized too big.
- **Some keyboard layouts have no key for a shortcut,** because the key types another shortcut's character: Ctrl+] (Next Location) on German, Spanish and Italian, Ctrl+[ (Previous Location) on Portuguese, and Ctrl+` (the terminal) on Italian and Portuguese. The menu items work.
- **PDF previews above 100% zoom** are slightly soft.
- On Windows:
  - a custom date format or 12/24-hour setting isn't followed; Preferences → Files → dates → "ISO" is the way out. Sizes read "kB" where Explorer writes "KB";
  - with long paths turned off for the system, programs started in a folder deeper than 260 characters, the Recycle Bin and watching for changes still stop at that limit;
  - Find & Replace in a file that has other hard links gives it its own copy instead of changing every link;
  - copy progress counts whole files, so one big file shows no progress until it's done;
  - a file whose name differs only in case from git's index has no git status;
  - New Symlink with a relative target can pick the wrong link type.
- On network file systems (NFS) and some FUSE mounts, a rename made at the same moment by another program can still be replaced.
- Saved ssh remotes need ASCII host names.

## [0.2.0] - 2026-11-12

This release is mostly about safety: several ways to lose files are fixed, and the app is harder to misuse. Linux packages now also come for arm64 and run on older distributions.

### Upgrading from 0.1.0

- **Your settings reset once.** Theme, font and the other Tweaks are saved under a new key, so 0.2.0 starts with the defaults. Set them again once.
- **Layout files are now `.glasshouserc`.** File → Export/Import Layout uses that name. To import a layout exported by 0.1.0, rename the file to `.glasshouserc`.
- **Three menu items are gone,** because they did nothing: View → Show Ignored (.gitignore), View → Show Checksums, and Extract → Browse archive in place. The git column's "!" (ignored) badge went with them.

### Fixed: ways to lose data

- **Pasting a copy into the same folder** emptied the file (every file, for a folder), and undoing that paste deleted the original. Pasting onto an existing name silently replaced it. Paste, drag and drop, and Move to… now never copy or move onto an existing name or onto the item itself. They ask whether to replace, keep both or skip.
- **New File, New Folder and Rename** replaced an existing item with the same name, and undoing a New Folder could delete a folder that was already there. They now refuse a name that's taken, and the backend refuses it too, so a file created at the same moment isn't replaced either.
- **Extracting an archive** overwrote existing files, and a failed extraction left half the files behind. Extraction now asks the same replace / keep both / skip question, and a failure or cancel leaves nothing behind.
- **Creating an archive** replaced an existing file of that name. A failed archive is now removed instead of being left incomplete. Zip files over 4 GiB work, and an archive that leaves something out (a link, an unreadable file) says what it skipped. So does an extraction.
- **Git → Discard Changes** deleted untracked folders outright, along with ignored files and staged files that were never committed, and it followed links. It now restores tracked files from the last commit and moves untracked ones to the trash. It leaves ignored, staged-only and nested-repository files alone and lists what it skipped.
- **Git → Checkout…** with a folder name (such as `docs` or `.`) restored those files from git, discarding your changes. It now only switches branches.
- **Shred** followed symbolic links: it overwrote the file a link pointed to, then deleted only the link. It now removes the link and never touches its target.
- **Copying a folder that contains symbolic links** copied what they pointed to, and failed partway on a link to a folder. Links are now copied as links. Copying or moving a folder into itself is refused.
- **A failed folder copy** left a half-made folder behind. It's now removed, read-only subfolders included, and the error names the item that failed. When a move to another drive copies a folder but can't remove all of the original, it keeps the complete copy and says what was left behind, so nothing is lost.
- **A move that failed for any reason** fell back to copy and delete. Only a move to another drive does that now.
- **Undoing a copy** deleted the copies even if you had edited them since. It now refuses when they've changed.
- **Redo** (Ctrl+Y) failed after any undo. It now redoes the action.
- **The selection moved to a different file** when the folder changed while you worked: if another program added or removed a file, the highlight shifted to its neighbour, and Delete, Rename or a drag acted on that file. The selection, the keyboard focus and a drag in progress now follow their files.
- **Commands acted on hidden or stale files.** Select All, Invert and Select by… also picked files a search filter was hiding, and while a slow folder loaded, the previous folder's files stayed on screen and could be opened or deleted. Selection commands now only see the files shown, the filter belongs to its tab and clears when you change folder, and the old folder's files go away as soon as you leave it.
- **Find & Replace in Files** could permanently garble files in other encodings (Latin-1, cp1252) and overwrote them in place. It now changes only UTF-8 text, byte for byte around the matches, and replaces each file atomically, keeping its permissions (and on Windows its attributes and downloaded-file mark). It never writes through a link or outside the searched folder, and lists the files it left alone and why: another encoding, binary, over 16 MiB, read-only or hard-linked.
- **Tabs:** closing a tab in the middle mixed up the other tabs' folders and history, and closing the last tab left none. Each tab now keeps its own state, and there's always at least one.

### Fixed: security

- **Commands from the window are limited.** The app's interface can only call the app's own commands, with their arguments checked, and release builds have no developer tools.
- **Windows:** file names and URLs containing `&`, `|` or `^` could run commands, because they went through `cmd`. Programs are now started directly.
- **Linux:** a crafted `wsl` terminal profile could run any program.
- **Terminal:** the `cd` the terminal sends to follow the current folder is quoted for each shell, so a folder name can't run commands. It's only typed at an empty prompt, and Terminal → Follow Folder turns it off.
- **Archives:**
  - a file name starting with `-` can't be read as a `tar` option;
  - a link inside a zip, tar or 7z archive can't point outside the folder it's extracted to (such links are skipped and listed);
  - extracted files lose setuid and setgid bits;
  - on Windows, files extracted from a downloaded archive keep its "downloaded from the internet" mark.
- **Permissions in the Inspector:** the permission grid showed a made-up `rwxr----- 0740` for every file, and one click ran chmod from that value (owner-exec on a private key made it group-readable). It now shows the file's real mode, including setuid, setgid and sticky, and changes it only after you edit, apply and confirm the old and new modes. On Windows it shows read-only.
- **Scripts:** a script that times out is stopped together with every program it started.
- **Security updates:** the zip library (2.4 → 9.5) and Tauri (2.10 → 2.12), plus zstd, quick-xml, crossbeam-epoch, libz-sys and serde_with, are updated past their published advisories, among them a critical one where a crafted zip looks different to different readers. Building from source now needs Rust 1.90.
- **No requests to Google:** the font picker's fonts are bundled, so the app makes no Google Fonts request at startup.

### New

- **Undo covers more:** Find & Replace in Files (as one step, and only if no file was edited since), Bulk Rename, New from Template, Paste as Symlink / Hard Link / Shortcut, Paste Special, Compress, Extract, Export Layout, Screenshot Auto-sort, Batch Permissions and the Inspector's permission changes can be undone with Ctrl+Z and redone with Ctrl+Y. Actions that can't be undone (Delete Permanently, Shred, git commands, Change Owner, scripts) clear the undo history, and Ctrl+Z then says so instead of undoing something from before them.
- **Miller columns** (View → Display Mode, Ctrl+7): a column view in the style of ranger.
- **Previews:**
  - the Inspector previews text, images, PDF pages, audio and binary files by type;
  - Space opens a selected file in Quick Look.
- **Progress and Cancel** for hashing, copying and Find in Files. Long operations no longer freeze the window.
- **Extract** in the file's right-click menu. Zip extraction is built in.
- **Symbolic links** are marked in the file list, and on Linux a link to a folder opens as a folder.
- **Help → Third-party Notices** lists the licenses of the bundled fonts and of every npm and Rust dependency.
- **Linux:**
  - Reveal in File Manager selects the file;
  - the terminal starts your `$SHELL`;
  - VSCodium and `7zz` are found as well as `code` and `7z`;
  - the trash follows `XDG_DATA_HOME`.
- **Linux arm64** packages (`.AppImage` and `.deb`). The Linux packages now run on Ubuntu 22.04, Debian 12 and newer.

### Changed

- **Keys and menus act on what has focus:**
  - Enter in a dialog no longer also opens the selected file behind it;
  - Delete, F2 and the copy and paste keys act only while the file list has focus;
  - Ctrl+C copies selected text, such as text in a preview, instead of the selected files.
- **Dialogs:** Tab to Cancel, then Enter, now cancels (it used to confirm), and a dialog gives focus back when it closes.
- **Find in Files:** Ctrl+Shift+F no longer closes it; Esc does.
- **Sidebar:** a file in the sidebar (a pinned file, or the folder tree with Show files on) opens with its default app and has its own right-click menu. A right-click on empty space in the file list shows the New / Paste menu, even when something is selected.
- **Git → Stage** works on folders, as `git add` does.
- **Delete Permanently** deletes folders that aren't empty (it used to fail on them), and its confirmation says the contents go too. Delete Permanently and Move to Trash carry on past an item that fails, then list what couldn't be removed.
- **Copies keep modification times** on Linux, and folders keep their permissions.
- **Screenshot Auto-sort:** Cancel stops the whole sort instead of skipping to the next month.
- **Export Layout** asks before replacing an existing `.glasshouserc`.
- **Find & Replace in Files** matches case exactly, in the counts and in the replace (the search used to ignore case while the replace didn't). It lists each file with its match count before replacing, and its report covers skipped files, a cancel and the 500-file cap. A replace too large to undo (over 8 MiB of text) says so before it starts.
- **Every shortcut shown in a menu now works,** including the Ctrl+G git chords and Ctrl+Shift+C (Copy Path).
- **Copy as Command** on Windows gives PowerShell syntax.
- **Moving a folder onto an existing empty folder** fails. On Linux it used to replace the empty folder.
- **Other fixes:**
  - the file list shows an error for a folder it can't read, instead of an empty list;
  - named pipes, sockets and devices no longer freeze the app when previewed, hashed, copied or compressed; they're refused, or left out of a zip with a note;
  - settings are flushed to disk before they replace the old file, so a crash while saving can't empty them;
  - a cancelled Extract to Folder no longer leaves an empty folder;
  - read-only folders from a tar archive can be extracted;
  - with two tabs open on the same folder, leaving one no longer stops the other from updating when files change;
  - on Windows, opening a folder with tens of thousands of files, or one on a network share, no longer freezes the window while it starts watching for changes;
  - a folder with a dot in its name (`foo.d`) shows its whole name;
  - Miller columns no longer show `README.md.md`;
  - Bulk Rename's digits field pads `{n}`;
  - chmod rejects partial octal input;
  - Git Blame and Diff refuse files over 16 MiB instead of reading them whole;
  - About shows the real version and build date;
  - pasting a lot of text into a busy terminal no longer freezes the app;
  - context menus stay inside the window;
  - narrow panes drop columns before they cut off names.

### Known issues

- The installers are not signed. Windows SmartScreen warns the first time you run one: choose More info → Run anyway.
- Esc doesn't clear the selection in Miller columns.
- The Back and Forward buttons look enabled when there's nowhere to go.
- With the file list focused, it can scroll back to the focused row when the window updates.
- On Windows:
  - copy progress counts whole files, so one big file shows no progress until it's done;
  - a file whose name differs only in case from git's index has no git status;
  - New Symlink with a relative target can pick the wrong link type.
- On network file systems (NFS) and some FUSE mounts, a rename made at the same moment by another program can still be replaced.
- Saved ssh remotes need ASCII host names.
- macOS isn't built or tested.

## [0.1.0] - 2026-07-16

First release: Windows installers (`.msi`, `.exe`) and Linux x64 packages (`.AppImage`, `.deb`).
