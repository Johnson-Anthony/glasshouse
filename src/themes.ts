// The built-in themes: their ids (each a [data-theme] block in
// styles/themes.css), names, color scheme and group. No imports, so the
// demo's mock can read it before the app loads.

export type ThemeScheme = "light" | "dark";
export type ThemeGroup = "light" | "dark" | "contrast" | "retro";

export interface ThemeInfo {
  id: string;
  label: string;
  scheme: ThemeScheme;
  group: ThemeGroup;
}

const t = (id: string, label: string, scheme: ThemeScheme, group: ThemeGroup = scheme): ThemeInfo =>
  ({ id, label, scheme, group });

/** In the order Preferences shows them, group by group. */
export const THEME_LIST: readonly ThemeInfo[] = [
  t("glasshouse-light", "glasshouse Light", "light"),
  t("catppuccin-latte", "Catppuccin Latte", "light"),
  t("github-light", "GitHub Light", "light"),
  t("one-light", "One Light", "light"),
  t("solarized-light", "Solarized Light", "light"),
  t("gruvbox-light", "Gruvbox Light", "light"),
  t("rose-pine-dawn", "Rosé Pine Dawn", "light"),
  t("tokyo-night-day", "Tokyo Night Day", "light"),
  t("everforest-light", "Everforest Light", "light"),
  t("ayu-light", "Ayu Light", "light"),
  t("nord-light", "Nord Light", "light"),
  t("kanagawa-lotus", "Kanagawa Lotus", "light"),

  t("glasshouse-dark", "glasshouse Dark", "dark"),
  t("tokyo-night", "Tokyo Night", "dark"),
  t("tokyo-night-storm", "Tokyo Night Storm", "dark"),
  t("catppuccin-mocha", "Catppuccin Mocha", "dark"),
  t("catppuccin-macchiato", "Catppuccin Macchiato", "dark"),
  t("catppuccin-frappe", "Catppuccin Frappé", "dark"),
  t("gruvbox-dark", "Gruvbox Dark", "dark"),
  t("rose-pine", "Rosé Pine", "dark"),
  t("rose-pine-moon", "Rosé Pine Moon", "dark"),
  t("everforest", "Everforest Dark", "dark"),
  t("solarized-dark", "Solarized Dark", "dark"),
  t("dracula", "Dracula", "dark"),
  t("nord", "Nord", "dark"),
  t("one-dark", "One Dark", "dark"),
  t("monokai", "Monokai", "dark"),
  t("github-dark", "GitHub Dark", "dark"),
  t("github-dimmed", "GitHub Dimmed", "dark"),
  t("kanagawa", "Kanagawa", "dark"),
  t("ayu-dark", "Ayu Dark", "dark"),
  t("ayu-mirage", "Ayu Mirage", "dark"),
  t("night-owl", "Night Owl", "dark"),
  t("palenight", "Palenight", "dark"),

  t("high-contrast-light", "High Contrast Light", "light", "contrast"),
  t("high-contrast-dark", "High Contrast Dark", "dark", "contrast"),

  t("green-crt", "Green CRT", "dark", "retro"),
  t("amber-crt", "Amber CRT", "dark", "retro"),
  t("synthwave", "Synthwave", "dark", "retro"),
];

export const THEME_IDS: readonly string[] = THEME_LIST.map(x => x.id);

const BY_ID = new Map(THEME_LIST.map(x => [x.id, x]));
export function builtinTheme(id: string): ThemeInfo | undefined {
  return BY_ID.get(id);
}

/** System's picks for new users. */
export const DEFAULT_LIGHT = "glasshouse-light";
export const DEFAULT_DARK = "glasshouse-dark";
/** What System uses when the OS asks for more contrast. */
export const CONTRAST_LIGHT = "high-contrast-light";
export const CONTRAST_DARK = "high-contrast-dark";

/** The color tokens a theme sets, in the theme editor's order. */
export const THEME_TOKENS = [
  "bg-0", "bg-1", "bg-2", "bg-3", "bg-4", "bg-sel",
  "fg-0", "fg-1", "fg-2", "fg-3", "fg-4",
  "border", "border-strong",
  "accent", "accent-2", "on-accent",
  "red", "orange", "yellow", "green", "cyan", "blue", "magenta",
] as const;
export type ThemeToken = typeof THEME_TOKENS[number];

/** What each token colors, for the editor. */
export const TOKEN_HELP: Record<ThemeToken, string> = {
  "bg-0": "file list, main background",
  "bg-1": "sidebar, title bar, panels",
  "bg-2": "hover, raised areas",
  "bg-3": "active tab, buttons",
  "bg-4": "strongest surface",
  "bg-sel": "selected rows",
  "fg-0": "main text",
  "fg-1": "body text",
  "fg-2": "secondary text",
  "fg-3": "hints, muted text",
  "fg-4": "separators, placeholders",
  "border": "lines between panels",
  "border-strong": "outlines, inputs",
  "accent": "highlights, focus",
  "accent-2": "second highlight",
  "on-accent": "text on the accent",
  "red": "errors, deleted",
  "orange": "archives, warnings",
  "yellow": "modified",
  "green": "added, success",
  "cyan": "links",
  "blue": "folders",
  "magenta": "images",
};

type ContrastCheck = [ThemeToken, ThemeToken, number, string];

/** A colored token drawn as text: 4.5:1 on the list, the panels, and a
 *  hovered row or a menu (--bg-2), and on --bg-3 where it's drawn there. */
const colorText = (tok: ThemeToken, what: string, onBg3?: string): ContrastCheck[] => [
  [tok, "bg-0", 4.5, what],
  [tok, "bg-1", 4.5, `${what} on panels`],
  [tok, "bg-2", 4.5, `${what} on hover and in menus`],
  ...(onBg3 ? [[tok, "bg-3", 4.5, `${what} ${onBg3}`] as ContrastCheck] : []),
];

/** The contrast checks a theme must pass: [text token, background token,
 *  minimum ratio, what it is]. Every built-in theme passes all of them
 *  (themes.test.ts), and the theme editor reports them for a custom one.
 *  - Text is WCAG AA (4.5:1) on the surfaces it's read on: the list, the
 *    panels and a hovered row. That includes muted text (--fg-3: dates,
 *    hints, shortcut keys), which is still text.
 *  - Colored text too: the accent (titles, links, the current place), the
 *    status colors (an error, git's letters, a danger menu item, the
 *    terminal, a colored name) and --accent-2 (paths in Find). Red, orange,
 *    yellow, green and the accent are also text on --bg-3 (the branch and
 *    git chips, a hovered crumb). Their icons pass with them.
 *  - A selected row (--bg-sel) has no colored text: its marks and names take
 *    the row's text color (app.css), and its focus ring is that color too.
 *  - The accent draws the focus ring, a UI part (3:1), which its 4.5:1 as
 *    text covers.
 *  - --fg-4 has no check: it's for what isn't read (separators,
 *    placeholders, default icons), which WCAG leaves out. Nor have tag dots
 *    and git dots, which repeat a name or a letter that's shown. */
export const CONTRAST_CHECKS: ReadonlyArray<ContrastCheck> = [
  ["fg-0", "bg-0", 4.5, "main text"],
  ["fg-0", "bg-1", 4.5, "text on panels"],
  ["fg-0", "bg-2", 4.5, "text on hover"],
  ["fg-0", "bg-3", 4.5, "text on the active tab"],
  ["fg-0", "bg-sel", 4.5, "selected row, and its focus ring"],
  ["fg-1", "bg-0", 4.5, "body text"],
  ["fg-1", "bg-1", 4.5, "body text on panels"],
  ["fg-1", "bg-2", 4.5, "body text on hover"],
  ["fg-2", "bg-0", 4.5, "secondary text"],
  ["fg-2", "bg-1", 4.5, "secondary text on panels"],
  ["fg-2", "bg-2", 4.5, "secondary text on hover"],
  ["fg-3", "bg-0", 4.5, "muted text"],
  ["fg-3", "bg-1", 4.5, "muted text on panels"],
  ["fg-3", "bg-2", 4.5, "muted text on hover"],
  ...colorText("accent", "accent text and focus ring", "on a hovered crumb"),
  ["on-accent", "accent", 4.5, "text on the accent"],
  ...colorText("accent-2", "second highlight text"),
  ...colorText("red", "red text (errors, a danger item)", "on a chip"),
  ...colorText("orange", "orange text (warnings, the branch)", "on the branch chip"),
  ...colorText("yellow", "yellow text (modified)", "on a chip"),
  ...colorText("green", "green text (added, done)", "on a chip"),
  ...colorText("cyan", "cyan text (links, code)"),
  ...colorText("blue", "blue text (paths)"),
  ...colorText("magenta", "magenta text (code)"),
];

/** The eight themes the app shipped with before task 47. */
export const LEGACY_THEMES: readonly string[] = [
  "tokyo-night", "catppuccin-mocha", "gruvbox-dark", "rose-pine",
  "everforest", "solarized-dark", "green-crt", "synthwave",
];
