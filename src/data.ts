// Menu, palette and context-menu definitions for glasshouse file manager

import { IS_WINDOWS } from "./platform";

export const TAURI_VERSION = "2";

/** Theme ids, in "Switch Theme" order. Each is a `[data-theme]` block in
 *  styles/themes.css; themes.ts has their names and schemes. */
export { THEME_IDS as THEMES } from "./themes";

export type FileKind = "folder" | "text" | "code" | "img" | "archive" | "exec";
export type GitStatus = "M" | "A" | "D" | "U" | "?";

export interface FileRow {
  name: string;
  kind: FileKind;
  size: string;
  date: string;
  tag: string | null;
  git: GitStatus | null;
  hidden: boolean;
  ext: string;
  /** The entry is a symbolic link (kind/size describe its target). */
  link: boolean;
  /** Its contents may have to be fetched before they can be read
   *  (`FileEntry.cloud`): the row shows the cloud mark. */
  cloud?: boolean;
}

/** Runtime payload attached to dynamically-generated items so the menu
 *  can dispatch an intent instead of echoing a brittle label string. */
export type DynamicPayload =
  | { type: "open-path"; path: string }
  | { type: "run-profile"; profile: import("./api").ShellProfile }
  | { type: "open-with-app"; app: { id: string; name: string }; path: string };

export type MenuItemDef =
  | {
      kind: "item";
      label: string;
      ic?: string;
      kb?: string;
      danger?: boolean;
      check?: boolean;
      /** When present, onclick bypasses label-string dispatch and calls the
       *  payload-specific runner. Populated at render time for dynamic nodes. */
      payload?: DynamicPayload;
      /** If set, dispatched instead of `label` when the item is invoked. */
      action?: string;
      /** Writes to the files in the current selection. Collected into
       *  MUTATING_LABELS, which App.tsx refuses for lossy (non-UTF-8) names. */
      mutates?: boolean;
    }
  | {
      kind: "sub";
      label: string;
      ic?: string;
      children: MenuItemDef[];
    }
  | { kind: "sep" }
  | { kind: "grouplabel"; label: string }
  | {
      kind: "dynamic";
      /** Which runtime loader to use for expanding this node. */
      source: DynamicSource;
      /** The file an `open-with-apps` list is for; App sets it when it
       *  opens the menu (`withOpenWithPath`). */
      path?: string;
    };

export type DynamicSource =
  | "recent" | "bookmarks-pinned" | "terminal-profiles" | "ssh-hosts" | "git-branches" | "open-with-apps";

export type MenusData = Record<string, MenuItemDef[]>;

export const MENUS: MenusData = {
  File: [
    { kind: "item", ic: "", label: "New Tab",            kb: "Ctrl+T" },
    { kind: "item", ic: "", label: "New Window",         kb: "Ctrl+N" },
    { kind: "item", ic: "", label: "New Private Session",kb: "Ctrl+Shift+N" },
    { kind: "sub",  ic: "", label: "New",
      children: [
        { kind: "item", label: "Folder",         kb: "Ctrl+Shift+D" },
        { kind: "item", label: "Text File" },
        { kind: "item", label: "Markdown Note" },
        { kind: "item", label: "Script (.sh)" },
        { kind: "item", label: "Python Module" },
        { kind: "item", label: "From Template…" },
      ] },
    { kind: "sep" },
    { kind: "item", ic: "", label: "Open…",              kb: "Ctrl+O" },
    { kind: "item", ic: "", label: "Open in Terminal" },
    { kind: "item", ic: "", label: "Open in VS Code",    kb: "Ctrl+Shift+E" },
    { kind: "item", ic: "", label: "Open Parent",        kb: "Alt+↑" },
    { kind: "sub",  ic: "", label: "Open Recent",
      children: [
        { kind: "dynamic", source: "recent" },
        { kind: "sep" },
        { kind: "item", label: "Clear History" },
      ] },
    { kind: "sep" },
    { kind: "item", ic: "", label: "Export Layout (.glasshouserc)" },
    { kind: "item", ic: "", label: "Import Layout (.glasshouserc)" },
    { kind: "sep" },
    { kind: "item", ic: "", label: "Close Tab",          kb: "Ctrl+W" },
    { kind: "item", ic: "", label: "Close Other Tabs" },
    { kind: "item", ic: "", label: "Quit",               kb: "Ctrl+Q", danger: true },
  ],
  Edit: [
    { kind: "item", ic: "", label: "Undo",                kb: "Ctrl+Z" },
    { kind: "item", ic: "", label: "Redo",                kb: "Ctrl+Shift+Z" },
    { kind: "sep" },
    { kind: "item", ic: "", label: "Cut",                 kb: "Ctrl+X", mutates: true },
    { kind: "item", ic: "", label: "Copy",                kb: "Ctrl+C", mutates: true },
    { kind: "item", ic: "", label: "Copy Path",           kb: "Ctrl+Shift+C" },
    { kind: "item", ic: "", label: "Copy Path (WSL)",     kb: "Ctrl+Alt+C" },
    { kind: "item", ic: "", label: "Copy as UNC" },
    { kind: "item", ic: "", label: "Paste",               kb: "Ctrl+V" },
    { kind: "sub",  ic: "", label: "Paste Special",
      children: [
        { kind: "item", label: "Paste as Link (symlink)" },
        { kind: "item", label: "Paste as Hard Link" },
        { kind: "item", label: "Paste as Copy (verify SHA256)" },
        { kind: "item", label: "Paste Text into Filename", mutates: true },
      ] },
    { kind: "item", ic: "", label: "Copy to Other Pane",  mutates: true },
    { kind: "item", ic: "", label: "Move to Other Pane",  mutates: true },
    { kind: "sep" },
    { kind: "item", ic: "", label: "Rename",              kb: "F2", mutates: true },
    { kind: "item", ic: "", label: "Bulk Rename…",        kb: "Ctrl+Shift+R", mutates: true },
    { kind: "item", ic: "", label: "Move to Trash",       kb: "Del", mutates: true },
    { kind: "item", ic: "", label: "Delete Permanently",  kb: "Shift+Del", danger: true, mutates: true },
    { kind: "item", ic: "", label: "Shred…",              danger: true, mutates: true },
    { kind: "sep" },
    { kind: "item", ic: "", label: "Preferences…",        kb: "Ctrl+," },
  ],
  Select: [
    { kind: "item", ic: "", label: "Select All",          kb: "Ctrl+A" },
    { kind: "item", ic: "", label: "Invert Selection",    kb: "Ctrl+I" },
    { kind: "item", ic: "", label: "Deselect",            kb: "Esc" },
    { kind: "sep" },
    { kind: "item", ic: "", label: "Select by Pattern…",  kb: "*" },
    { kind: "item", ic: "", label: "Select by Regex…" },
    { kind: "item", ic: "", label: "Select by Tag →" },
    { kind: "item", ic: "", label: "Select by Extension →" },
    { kind: "item", ic: "", label: "Select Modified (Git)" },
    { kind: "item", ic: "", label: "Select Untracked" },
    { kind: "sep" },
    { kind: "item", ic: "", label: "Expand Selection to Folder" },
    { kind: "item", ic: "", label: "Extend to Line End (Visual)" },
    // no kb hint: Ctrl+D belongs to Bookmark This Folder (Go menu)
    { kind: "item", ic: "", label: "Add Next Match" },
  ],
  View: [
    { kind: "sub",  ic: "", label: "Layout",
      children: [
        { kind: "item", label: "Tree + Pane + Inspector", kb: "F3" },
        { kind: "item", label: "Single Pane"             ,kb: "F7" },
      ] },
    { kind: "sub",  ic: "", label: "Split",
      children: [
        { kind: "item", label: "Split Side by Side",      kb: "Ctrl+\\" },
        { kind: "item", label: "Split Top and Bottom" },
        { kind: "sep" },
        { kind: "item", label: "Focus Other Pane",        kb: "Ctrl+F6" },
        { kind: "item", label: "Swap Panes" },
        { kind: "item", label: "Close Split" },
      ] },
    { kind: "sub",  ic: "", label: "Display Mode",
      children: [
        { kind: "item", label: "Details (rows)",          kb: "Ctrl+1" },
        { kind: "item", label: "Compact List",            kb: "Ctrl+2" },
        { kind: "item", label: "Icons",                   kb: "Ctrl+3" },
        { kind: "item", label: "Tiles",                   kb: "Ctrl+4" },
        { kind: "item", label: "Grid (thumbs)",           kb: "Ctrl+5" },
        { kind: "item", label: "Tree Flat",               kb: "Ctrl+6" },
        { kind: "item", label: "Miller Columns (ranger)", kb: "Ctrl+7" },
      ] },
    { kind: "sub",  ic: "", label: "Sort By",
      children: [
        { kind: "item", label: "Name",                    check: true },
        { kind: "item", label: "Size" },
        { kind: "item", label: "Modified" },
        { kind: "item", label: "Type / Extension" },
        { kind: "item", label: "Git Column" },
        { kind: "item", label: "Tag / Color" },
        { kind: "sep" },
        { kind: "item", label: "Descending" },
        { kind: "item", label: "Folders First",           check: true },
      ] },
    { kind: "sep" },
    { kind: "item", ic: "", label: "Show Hidden Files",   kb: "Ctrl+H" },
    { kind: "item", ic: "", label: "Show File Extensions", check: true },
    { kind: "item", ic: "", label: "Show Git Gutters",    check: true },
    { kind: "sep" },
    { kind: "item", ic: "", label: "Sidebar",             kb: "Ctrl+B", check: true },
    { kind: "item", ic: "", label: "Inspector",           kb: "Ctrl+J", check: true },
    { kind: "item", ic: "", label: "Status Bar",          check: true },
    { kind: "sep" },
    { kind: "item", ic: "", label: "Zoom In",             kb: "Ctrl+=" },
    { kind: "item", ic: "", label: "Zoom Out",            kb: "Ctrl+-" },
    { kind: "item", ic: "", label: "Reset Zoom",          kb: "Ctrl+0" },
    { kind: "item", ic: "", label: "Full Screen",         kb: "F11" },
  ],
  Go: [
    { kind: "item", ic: "", label: "Refresh",             kb: "F5" },
    { kind: "sep" },
    { kind: "item", ic: "", label: "Home",                kb: "Ctrl+Home" },
    { kind: "item", ic: "", label: "Root  /" },
    { kind: "item", ic: "", label: "Desktop" },
    { kind: "item", ic: "", label: "Documents" },
    { kind: "item", ic: "", label: "Downloads" },
    { kind: "item", ic: "", label: "Pictures" },
    { kind: "sep" },
    { kind: "item", ic: "", label: "Go to Path…",         kb: "Ctrl+L" },
    { kind: "item", ic: "", label: "Go to WSL Distro…" },
    { kind: "item", ic: "", label: "Connect to Server…",  kb: "Ctrl+Shift+G" },
    { kind: "item", ic: "", label: "Manage Remotes…" },
    { kind: "dynamic", source: "ssh-hosts" },
    { kind: "sep" },
    { kind: "item", ic: "", label: "Trash" },
    { kind: "item", ic: "", label: "Previous Location",   kb: "Ctrl+[" },
    { kind: "item", ic: "", label: "Next Location",       kb: "Ctrl+]" },
  ],
  Bookmarks: [
    { kind: "item", ic: "", label: "Bookmark This Folder",kb: "Ctrl+D" },
    { kind: "item", ic: "", label: "Manage Bookmarks…" },
    { kind: "sep" },
    { kind: "grouplabel", label: "PINNED" },
    { kind: "dynamic", source: "bookmarks-pinned" },
    { kind: "grouplabel", label: "RECENT" },
    { kind: "dynamic", source: "recent" },
  ],
  Tools: [
    { kind: "item", ic: "", label: "Bulk Rename…",        kb: "Ctrl+Shift+R", mutates: true },
    { kind: "item", ic: "", label: "Batch Permissions…",  kb: "Ctrl+Shift+P", mutates: true },
    { kind: "item", ic: "", label: "Change Owner (chown)…", mutates: true },
    { kind: "item", ic: "", label: "Find & Replace in Files", kb: "Ctrl+Shift+H" },
    { kind: "sep" },
    { kind: "sub",  ic: "", label: "Compress",
      children: [
        { kind: "item", label: "Zip (.zip)", mutates: true },
        { kind: "item", label: "Tar + gzip (.tar.gz)", mutates: true },
        { kind: "item", label: "Tar + zstd (.tar.zst)", mutates: true },
        { kind: "item", label: "7-zip (.7z)", mutates: true },
      ] },
    { kind: "sub",  ic: "", label: "Extract",
      children: [
        { kind: "item", label: "Extract Here", mutates: true },
        { kind: "item", label: "Extract to Folder…", mutates: true },
      ] },
    { kind: "sep" },
    { kind: "item", ic: "", label: "Checksum (SHA256)" },
    { kind: "item", ic: "", label: "Verify Signature…" },
    { kind: "item", ic: "", label: "Compare Files (diff)" },
    { kind: "sep" },
    { kind: "item", ic: "", label: "Screenshot → Auto-sort" },
    // no kb hint: Ctrl+Shift+V belongs to Paste Special
    { kind: "item", ic: "", label: "Clipboard Stack" },
    { kind: "item", ic: "", label: "File Queue" },
    { kind: "item", ic: "", label: "Run Script on Selection…", mutates: true },
  ],
  Git: [
    { kind: "item", ic: "", label: "Status",              kb: "Ctrl+G S" },
    { kind: "item", ic: "", label: "Stage Selected",      kb: "Ctrl+G A", mutates: true },
    { kind: "item", ic: "", label: "Unstage Selected", mutates: true },
    { kind: "item", ic: "", label: "Commit…",             kb: "Ctrl+G C" },
    { kind: "item", ic: "", label: "Commit Amend" },
    { kind: "sep" },
    { kind: "item", ic: "", label: "Pull",                kb: "Ctrl+G P" },
    { kind: "item", ic: "", label: "Push" },
    { kind: "item", ic: "", label: "Fetch All" },
    { kind: "sub",  ic: "", label: "Branches",
      children: [
        { kind: "dynamic", source: "git-branches" },
        { kind: "sep" },
        { kind: "item", label: "New Branch…" },
        { kind: "item", label: "Checkout…" },
        { kind: "item", label: "Merge…" },
        { kind: "item", label: "Rebase onto…" },
      ] },
    { kind: "item", ic: "", label: "Log (graph)" },
    { kind: "item", ic: "", label: "Blame Selected" },
    { kind: "item", ic: "", label: "Stash" },
    { kind: "sep" },
    { kind: "item", ic: "", label: "Discard Changes", danger: true, mutates: true },
    { kind: "item", ic: "", label: "Clean Untracked…", danger: true },
  ],
  Terminal: [
    { kind: "item", ic: "", label: "Toggle Drawer",       kb: "Ctrl+`" },
    { kind: "item", ic: "", label: "Open in New Window" },
    // "New Tab" here means a *terminal* tab; the action key keeps it from
    // colliding with the file-pane "New Tab" dispatch.
    { kind: "item", ic: "", label: "New Tab", action: "New Terminal Tab", kb: "Ctrl+Shift+`" },
    { kind: "sub",  ic: "", label: "Profile",
      children: [
        { kind: "dynamic", source: "terminal-profiles" },
      ] },
    { kind: "item", ic: "", label: "Follow Folder",       check: true },
    { kind: "sep" },
    // Split Horizontal/Vertical removed: never implemented, and their
    // advertised shortcuts collided with Paste Special. Re-add with the
    // real feature.
    { kind: "item", ic: "", label: "Zoom Pane" },
  ],
  Help: [
    { kind: "item", ic: "", label: "Command Palette",     kb: "Ctrl+P" },
    { kind: "item", ic: "", label: "Keybindings Cheatsheet",kb: "Ctrl+?" },
    { kind: "item", ic: "", label: "Documentation" },
    { kind: "item", ic: "", label: "Release Notes" },
    { kind: "sep" },
    { kind: "item", ic: "", label: "Report Bug…" },
    { kind: "item", ic: "", label: "Open Log Folder" },
    { kind: "item", ic: "", label: "Check for Updates" },
    { kind: "item", ic: "", label: "About" },
    { kind: "item", ic: "", label: "Third-party Notices" },
  ],
};

// Commands the palette lists that no menu holds (the rest of its entries come
// from the menus; see palette.ts). The "→" ones stand in for a menu's dynamic
// list, which the palette can't open: they prompt with a numbered list.
export const PALETTE_ONLY: MenuItemDef[] = [
  { kind: "item", label: "Find in Files",             kb: "Ctrl+Shift+F" },
  { kind: "item", label: "Find File by Name (fuzzy)" },
  { kind: "item", label: "Open Recent →" },
  { kind: "item", label: "Jump to Bookmark →" },
  { kind: "item", label: "Next Tab",                  kb: "Ctrl+Tab" },
  { kind: "item", label: "Previous Tab", action: "Prev Tab", kb: "Ctrl+Shift+Tab" },
  { kind: "item", label: "Paste Special…",            kb: "Ctrl+Shift+V" },
  { kind: "item", label: "Hash SHA256 of Selection" },
  { kind: "item", label: "Git: Checkout Branch →" },
  { kind: "item", label: "Switch Theme →" },
];

export const CONTEXT_FILE: MenuItemDef[] = [
  { kind: "item", ic: "", label: "Open",              kb: "Enter" },
  { kind: "sub",  ic: "", label: "Open With →",
    children: [
      { kind: "item", label: "Default App" },
      { kind: "dynamic", source: "open-with-apps" },
      { kind: "item", label: "Choose App…" },
      { kind: "sep" },
      { kind: "item", label: "VS Code" },
      { kind: "item", label: "Terminal" },
      { kind: "item", label: "Text Editor (.txt)" },
      { kind: "item", label: "Custom Command…" },
    ] },
  { kind: "item", ic: "", label: "Add Bookmark" },
  { kind: "sep" },
  { kind: "item", ic: "", label: "Cut",               kb: "Ctrl+X", mutates: true },
  { kind: "item", ic: "", label: "Copy",              kb: "Ctrl+C", mutates: true },
  { kind: "item", ic: "", label: "Copy Path" },
  { kind: "item", ic: "", label: "Copy as WSL Path" },
  { kind: "item", ic: "", label: "Duplicate",         kb: "Ctrl+U", mutates: true },
  { kind: "sep" },
  { kind: "item", ic: "", label: "Rename",            kb: "F2", mutates: true },
  // no kb hint: F6 cycles panes (App.tsx)
  { kind: "item", ic: "", label: "Move to…",          mutates: true },
  // Split view only (App leaves them out unsplit).
  { kind: "item", ic: "", label: "Copy to Other Pane", mutates: true },
  { kind: "item", ic: "", label: "Move to Other Pane", mutates: true },
  { kind: "item", ic: "", label: "Create Symlink…" },
  { kind: "sub",  ic: "", label: "Tag →",
    children: [
      { kind: "item", label: "Add Tag…" },
      { kind: "item", label: "Remove Tag…" },
      { kind: "item", label: "Clear All Tags" },
    ] },
  { kind: "sep" },
  { kind: "sub",  ic: "", label: "Compress →",
    children: [
      { kind: "item", label: "ZIP (bundled)", mutates: true },
      { kind: "item", label: "ZIP (each individually)", mutates: true },
      { kind: "item", label: "TAR.GZ", mutates: true },
      { kind: "item", label: "7-Zip", mutates: true },
    ] },
  // Shown only when the selection is a single extractable archive —
  // App.tsx filters this sub out otherwise (same pattern as the git items).
  { kind: "sub",  ic: "", label: "Extract →",
    children: [
      { kind: "item", label: "Extract Here", mutates: true },
      { kind: "item", label: "Extract to Folder…", mutates: true },
    ] },
  { kind: "item", ic: "", label: "Checksum SHA256" },
  { kind: "item", ic: "", label: "Diff with Clipboard" },
  { kind: "sep" },
  { kind: "item", ic: "", label: "Git: Stage", mutates: true },
  { kind: "item", ic: "", label: "Git: Unstage", mutates: true },
  { kind: "item", ic: "", label: "Git: Discard changes", danger: true, mutates: true },
  { kind: "item", ic: "", label: "Git: Blame" },
  { kind: "sep" },
  { kind: "item", ic: "", label: "Properties",        kb: "Alt+Enter" },
  { kind: "item", ic: "", label: "Move to Trash",     kb: "Del", danger: true, mutates: true },
];

export const CONTEXT_SIDEBAR: MenuItemDef[] = [
  { kind: "item", ic: "", label: "Open" },
  { kind: "item", ic: "", label: "Open in New Tab" },
  { kind: "sep" },
  { kind: "item", ic: "", label: "Copy Path" },
];

// Big folder menu shown when right-clicking a tree folder or pinned folder
// (with extra Unpin appended). Mirrors CONTEXT_FILE where operations make
// sense for a directory, while dropping file-only actions.
export const CONTEXT_SIDEBAR_FOLDER: MenuItemDef[] = [
  { kind: "item", ic: "", label: "Open",                kb: "Enter" },
  { kind: "item", ic: "", label: "Open in New Tab" },
  { kind: "item", ic: "", label: "Open in New Window" },
  { kind: "sep" },
  { kind: "item", ic: "", label: "Copy Path" },
  { kind: "item", ic: "", label: "Copy as WSL Path" },
  { kind: "item", ic: "", label: "Copy as Command" },
  { kind: "sep" },
  { kind: "item", ic: "", label: "Rename",              kb: "F2" },
  // no kb hint: F6 cycles panes (App.tsx)
  { kind: "item", ic: "", label: "Move to…" },
  { kind: "sub",  ic: "", label: "Tag →",
    children: [
      { kind: "item", label: "Add Tag…" },
      { kind: "item", label: "Remove Tag…" },
      { kind: "item", label: "Clear All Tags" },
    ] },
  { kind: "sep" },
  { kind: "item", ic: "", label: "Pin" },
  { kind: "sep" },
  { kind: "item", ic: "", label: "Properties",          kb: "Alt+Enter" },
  { kind: "item", ic: "", label: "Move to Trash",       kb: "Del", danger: true },
];

// A file row in the sidebar: a tree file ("Show files") or a pinned file.
// Every command runs on the right-clicked path (handlers/target.ts), so this
// holds only what that handler implements; nothing falls through to the
// pane's selection.
export const CONTEXT_SIDEBAR_FILE: MenuItemDef[] = [
  { kind: "item", ic: "", label: "Open" },
  { kind: "item", ic: "", label: "Open in VS Code" },
  { kind: "item", ic: "", label: "Reveal in Explorer" },
  { kind: "sep" },
  { kind: "item", ic: "", label: "Copy Path" },
  { kind: "item", ic: "", label: "Copy as WSL Path" },
  { kind: "sep" },
  { kind: "item", ic: "", label: "Rename" },
  { kind: "item", ic: "", label: "Move to…" },
  { kind: "sub",  ic: "", label: "Tag →",
    children: [
      { kind: "item", label: "Add Tag…" },
      { kind: "item", label: "Remove Tag…" },
      { kind: "item", label: "Clear All Tags" },
    ] },
  { kind: "sep" },
  { kind: "item", ic: "", label: "Pin" },
  { kind: "sep" },
  { kind: "item", ic: "", label: "Properties" },
  { kind: "item", ic: "", label: "Move to Trash",       danger: true },
];

// Drive-specific sidebar menu for drive letters in the DEVICES section.
export const CONTEXT_SIDEBAR_DRIVE: MenuItemDef[] = [
  { kind: "item", ic: "", label: "Open" },
  { kind: "item", ic: "", label: "Open in New Tab" },
  { kind: "sep" },
  { kind: "item", ic: "", label: "Copy Path" },
  { kind: "sep" },
  { kind: "item", ic: "", label: "Properties",          kb: "Alt+Enter" },
];

// What a DEVICES row can also offer, by what the device can do
// (devices.ts's deviceActions): App.tsx puts the ones that apply on top.
export const CONTEXT_SIDEBAR_DEVICE: MenuItemDef[] = [
  { kind: "item", ic: "\uf0a0", label: "Mount" },
  { kind: "item", ic: "\uf052", label: "Unmount" },
  { kind: "item", ic: "\uf052", label: "Eject" },
];

// Sidebar menu for saved-remote rows under the REMOTE section.
export const CONTEXT_SIDEBAR_REMOTE: MenuItemDef[] = [
  { kind: "item", ic: "", label: "Connect" },
  { kind: "item", ic: "", label: "Edit…" },
  { kind: "item", ic: "", label: "Remove",              danger: true },
  { kind: "sep" },
  { kind: "item", ic: "", label: "Manage Remotes…" },
];

export const CONTEXT_TAB: MenuItemDef[] = [
  { kind: "item", ic: "", label: "Close Tab",         kb: "Ctrl+W" },
  { kind: "item", ic: "", label: "Close Other Tabs" },
  { kind: "item", ic: "", label: "Duplicate Tab" },
  { kind: "sep" },
  { kind: "item", ic: "", label: "Move to Other Pane",  action: "Move Tab to Other Pane" },
  { kind: "item", ic: "", label: "Move to New Window",  action: "Move Tab to New Window" },
];

/** The file commands that need a split, which menus built for an unsplit
 *  window leave out. */
export const OTHER_PANE_LABELS: ReadonlySet<string> = new Set(["Copy to Other Pane", "Move to Other Pane"]);

export const CONTEXT_BREADCRUMB: MenuItemDef[] = [
  { kind: "item", ic: "", label: "Copy Path" },
  { kind: "item", ic: "", label: "Open in New Tab" },
  { kind: "item", ic: "", label: "Reveal in Explorer" },
];

export const CONTEXT_EMPTY: MenuItemDef[] = [
  { kind: "sub",  ic: "", label: "New",
    children: [
      { kind: "item", label: "Folder" },
      { kind: "item", label: "Text File" },
      { kind: "item", label: "Markdown Note" },
      { kind: "item", label: "Script (.sh)" },
      { kind: "item", label: "From Template…" },
    ] },
  { kind: "item", ic: "", label: "Paste",             kb: "Ctrl+V" },
  { kind: "sub",  ic: "", label: "Paste Special →",
    children: [
      { kind: "item", label: "Paste as Symlink" },
      { kind: "item", label: "Paste as Hard Link" },
      { kind: "item", label: "Paste as Shortcut" },
      { kind: "item", label: "Paste as Copy (verify SHA256)" },
    ] },
  { kind: "sep" },
  { kind: "item", ic: "", label: "Bookmark Folder",   kb: "Ctrl+D" },
  { kind: "sep" },
  { kind: "sub",  ic: "", label: "Sort By",
    children: [
      { kind: "item", label: "Name" },
      { kind: "item", label: "Size" },
      { kind: "item", label: "Modified" },
      { kind: "item", label: "Type" },
      { kind: "item", label: "Git Column" },
    ] },
  { kind: "item", ic: "", label: "Refresh",           kb: "F5" },
];

// ─── Platform gating ───────────────────────────────────────────────────────
// Windows-only concepts (WSL, UNC, .lnk shortcuts, Authenticode) get stripped
// from every menu structure on other platforms, and Windows wording gets a
// display-label rename (dispatch key preserved via `action`). Runs once at
// module load, mutating the exported arrays in place.

const WIN_ONLY_LABELS = new Set([
  "Copy Path (WSL)",
  "Copy as WSL Path",
  "Copy as UNC",
  "Go to WSL Distro…",
  "Paste as Shortcut",
  "Verify Signature…",
]);

const NON_WIN_RENAMES: Record<string, string> = {
  "Reveal in Explorer": "Reveal in File Manager",
};

export function stripWinOnly(items: MenuItemDef[]): void {
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if ((it.kind === "item" || it.kind === "sub") && WIN_ONLY_LABELS.has(it.label)) {
      items.splice(i, 1);
      continue;
    }
    if (it.kind === "item" && NON_WIN_RENAMES[it.label] && !it.action) {
      it.action = it.label;
      it.label = NON_WIN_RENAMES[it.label];
    }
    if (it.kind === "sub") stripWinOnly(it.children);
  }
  // collapse separators left dangling by removals
  for (let i = items.length - 1; i >= 0; i--) {
    const isSep = items[i].kind === "sep";
    const prevSep = i > 0 && items[i - 1].kind === "sep";
    if (isSep && (prevSep || i === 0 || i === items.length - 1)) items.splice(i, 1);
  }
}

const CONTEXT_MENUS: MenuItemDef[][] = [
  CONTEXT_FILE,
  CONTEXT_SIDEBAR,
  CONTEXT_SIDEBAR_FOLDER,
  CONTEXT_SIDEBAR_FILE,
  CONTEXT_SIDEBAR_DRIVE,
  CONTEXT_SIDEBAR_DEVICE,
  CONTEXT_SIDEBAR_REMOTE,
  CONTEXT_TAB,
  CONTEXT_BREADCRUMB,
  CONTEXT_EMPTY,
];

if (!IS_WINDOWS) {
  Object.values(MENUS).forEach(stripWinOnly);
  CONTEXT_MENUS.forEach(stripWinOnly);
}

// ─── Derived lookups ───────────────────────────────────────────────────────
// Built after platform gating so they see the final dispatch keys.

const ALL_MENU_TREES: MenuItemDef[][] = [...Object.values(MENUS), ...CONTEXT_MENUS, PALETTE_ONLY];

function collectMutating(items: MenuItemDef[], out: Set<string>): void {
  for (const it of items) {
    if (it.kind === "item" && it.mutates) out.add(it.action ?? it.label);
    else if (it.kind === "sub") collectMutating(it.children, out);
  }
}

/** Selection-writing labels dispatched from code rather than a menu item. */
const MUTATING_CODE_LABELS = [
  "Compress to ZIP…", // Inspector compress chip (App.tsx)
];

/** Every dispatch label flagged `mutates`, plus MUTATING_CODE_LABELS. */
export const MUTATING_LABELS: ReadonlySet<string> = (() => {
  const out = new Set<string>(MUTATING_CODE_LABELS);
  ALL_MENU_TREES.forEach(t => collectMutating(t, out));
  return out;
})();

/** Second key → label for the Git menu's "Ctrl+G X" chord hints. */
export const GIT_CHORDS: Readonly<Record<string, string>> = (() => {
  const out: Record<string, string> = {};
  for (const it of MENUS.Git) {
    const m = it.kind === "item" ? /^Ctrl\+G ([A-Z])$/.exec(it.kb ?? "") : null;
    if (m && it.kind === "item") out[m[1].toLowerCase()] = it.action ?? it.label;
  }
  return out;
})();
