# a11y-rest: how the keyboard reaches every part of the window

Date: 2026-12-04. Task: `a11y-rest` (survey-3 task 53). Plan: `docs/plans/completed/a11y-rest.md`. Code: `src/regions.ts`, `src/App.tsx` (the window's keydown listener), `src/Sidebar.tsx`, `src/dialogs/DialogHost.tsx` (toasts), `src/Terminal.tsx`. Task 38's choices are in `2026-11-23-a11y-roles-and-focus.md`.

## Context
Tab and F6 both moved between the sidebar, the file lists and the terminal, and nothing else. The toolbar, the tab bar, the Inspector and the status bar had real, named buttons (task 38), but the keyboard could reach them only through the menus, the palette and the shortcuts, and a screen reader only through its own navigation. A toast's buttons ("show skipped", "dismiss", "what's new") couldn't be reached at all, and since task 42's follow-up the skipped-items message stays until it's dismissed. The file list must keep the arrow keys, and Tab between the two panes of split view is how dual-pane file managers work.

The sidebar's rows were `div`s the arrow keys walked while the focus sat on the sidebar itself. Its group headers were buttons named by their glyphs ("▾ PINNED +"), with the + and ⋯ actions inside them, and a device's eject button and row menu were mouse-only.

## Chosen

**F6 and Shift+F6 go to the next or previous region, in screen order.** The regions: the tab bar (in the title bar, or each pane's in split view), the toolbar, the sidebar, each file pane, the Inspector, the terminal, the status bar, and the notifications while one is on screen. Hidden ones are skipped (a closed terminal, a hidden Inspector, no toasts). F6 works from anywhere outside a dialog or a menu, text fields included; in the terminal only Shift+F6 does (below).
- Each region is an element marked `data-region="<kind>"`; the order is the page's order, so a new layout needs no list kept in step.
- A region gets back the control it had last (a `focusin` listener notes it). The first time: the shown tab, the file list, the sidebar's current item, the open terminal, else the region's first control, else the region itself.
- The notifications land on the newest toast's first button.

**Tab inside the toolbar, a tab bar, the Inspector, the status bar and the notifications moves between that region's controls and goes round inside it; Escape goes back to the file list.** A tablist is one stop (its shown tab; the arrow keys move along the tabs, as before), and the tab close buttons and the window buttons stay out, as on a native title bar. Escape in the find field clears it and now also goes back to the list.

**Tab in the sidebar, the file lists and the terminal keeps its job.** From the sidebar or a file list it goes to the next pane (sidebar → pane 1 → pane 2 → terminal), as before; in the terminal it's the shell's. So the arrow keys stay the list's, and one Tab still switches panes in split view.

**In the terminal, F6 is the program's; Shift+F6 leaves.** Plain F6 goes to the program running there, as before this task: Midnight Commander's Move and htop's Sort use it. xterm passes only Shift+F6 to the window, which moves to the previous region, and Ctrl+` still closes the drawer, so the keyboard is never shut in. Closing the drawer while it has the focus now puts the focus back on the file list; before, it stayed on the hidden screen. F6 from any other region still visits the terminal in its place. Tab stays the shell's. (First built as "F6 leaves the terminal" too, as VS Code's terminal does; the lead changed it the same day so those programs keep their key.)

**Toasts.** A toast with the focus in it doesn't time out; it goes at its next look after the focus leaves. A toast that goes while it has the focus hands it to the next toast's first button, or back to the file list. The region is named "Notifications" and stays a polite live region, so messages are still read without moving the focus.

**The sidebar is one tree.** `role="tree"` named "Places". Each group's header is a level-1 item, named in words (Pinned, Tree, Tags, Devices, Remote), expanded or collapsed; the group's rows are in a `group` inside it, at level 2, and the folder tree's rows at their own levels with their place among their siblings.
- The focus moves from item to item (a roving `tabIndex`), not an active descendant: the sidebar isn't windowed, and real focus is what WebKitGTK and Orca follow best. The sidebar itself, given the focus by F6 or Tab, hands it to the last item the keys reached, else the shown folder's row.
- ↑ ↓ Home End walk every item, headers included. → opens a closed header or folder and moves into an open one; ← closes it, then goes up to the parent or the header. Enter opens a row or toggles a header. Alt+↑/↓ on a header moves its group, as before.
- The shown folder's row is `aria-current="location"`; the active tag filter `aria-current="true"`.
- A header's +, ⋯ and a device's eject are real `<button>`s named in words, out of the Tab order (like the tab close buttons). Their actions are reached from the keyboard through menus: **Shift+F10 or the Menu key** on a header opens the group's menu (Pin current folder; the tree's switches, Collapse all, Refresh, Change root…; Add remote server…; Move group up/down), and on a row opens the row's menu, as a right-click does (a device's has Mount, Unmount or Eject). The ⋯ button opens the same group menu, now the shared context menu (a `menu` with checkbox items) instead of `div`s.
- A header's name is an `aria-label`: Chromium reads the capitals CSS draws on the visible text.

## Not chosen
- **Tab as on a web page** (every control in page order). The file list would lose Tab between panes, and the Tab key would walk dozens of stops to get anywhere.
- **Tab stops for the sidebar's header buttons and eject buttons.** Tab in the sidebar would then stay in it, and leaving it would take several presses; the menus give the same actions on one key, as Explorer's navigation pane does.
- **Arrow keys inside the toolbar** (the ARIA toolbar pattern). The toolbar holds a text field and a breadcrumb; Tab inside the region is simpler and is what the other regions do.
- **F6 and Shift+F6 both leaving the terminal** (VS Code's default). Midnight Commander and htop would lose F6, with only their other keys (Esc 6, `>`) left.
- **A key other than Shift+F6 to leave the terminal** (Ctrl+F6 is Focus Other Pane). Shift+F6 is the previous-region key everywhere else, and few programs read it.

## Checked with
- happy-dom: `src/regions.dom.test.ts` (order, skipping, landing places, plain F6 kept in the terminal, Tab inside), `src/Terminal.dom.test.tsx` (which keys xterm hands to the window), `src/a11y.dom.test.tsx` (toasts), `src/Sidebar.dom.test.tsx` (the tree, keys, menus, device rows).
- `pnpm site:capture a11y` in Chromium: the tree's names and levels, F6 round the regions in order, Shift+F6 into the sidebar, its keys and menus, Tab inside the toolbar and Escape back, a toast that stays while focused, plain F6 kept in the terminal and Shift+F6 out of it, the menubar, Miller Columns.
- Not checked: any real screen reader, WebKitGTK's tree and WebView2 itself (hand checks L16.20 on, W17.21 on).
