# a11y-rest: colored text at 4.5:1, and a danger item's hover drawn on the menu

Date: 2026-12-04. Task: `a11y-rest` (task 53), item 7. Code: `src/styles/themes.css`, `src/themes.ts` (`CONTRAST_CHECKS`), `src/themes.test.ts`, `src/userThemes.test.ts`, `src/styles/app.css`. Follows `2026-11-23-a11y-contrast.md`, whose "Not covered" this closes.

## Context
Task 38 held `--fg-2` and `--fg-3` to 4.5:1 but left colored text at 3:1, and checked the status colors on `--bg-0` only. The app draws them as text in many places:
- the accent: titles (Preferences, git dialogs, dialogs), link buttons, the current place in the sidebar, Miller's current folder, a hovered crumb (`--bg-3`);
- the status colors: an error (pane notice, dialogs, the crash screen), git's letters (the file list's column, the git dialogs, the Inspector's chip on `--bg-3`), the branch in the breadcrumb (orange on `--bg-3`), a danger menu or palette item, diff lines, the terminal, the status bar, the theme editor's report, and a file's name in the "colored name" git style or with name colors on;
- `--accent-2`: file paths in Find, blame.

They sit on `--bg-0` (the list), `--bg-1` (panels, dialogs, status bar), `--bg-2` (hover, menus, the palette) and, for the five above, `--bg-3`. A highlighted danger menu item drew its red on `color-mix(--red 30%, --bg-sel)`: 1.7–3.7:1, under 4.5:1 in all 39 themes and under 3:1 in most. Moving the red can't fix that, because the background moves with it.

## Chosen
**Every colored token reaches 4.5:1 where it's drawn as text, in all 39 themes.**
- `CONTRAST_CHECKS` holds red, orange, yellow, green, cyan, blue, magenta, the accent and `--accent-2` at 4.5:1 on `--bg-0`, `--bg-1` and `--bg-2`. Red, orange, yellow, green and the accent are also checked on `--bg-3`. That's 47 checks in place of 25. The accent's old 3:1 focus ring checks are covered by its 4.5:1.
- Each failing color kept its hue and saturation. Only its lightness moved (HSL), and only as far as its checks need. Two tokens with the same value in a theme moved together, to keep them the same (Rosé Pine's green and blue, for example). 142 values moved in 27 themes. The other 12 already passed: Tokyo Night, Tokyo Night Storm, Catppuccin Mocha and Macchiato, glasshouse Dark, GitHub Dark, Ayu Dark and Mirage, both high-contrast themes, Green CRT, Amber CRT.
- `themes.test.ts` fails on the old values (27 themes) and passes on the new ones. A new test checks that each colored token has its checks, and that each pair is checked once (the editor uses the pair as a key).

**A highlighted danger item keeps the menu's own background (`--bg-2`), keeps its red text, and gets a 1px red ring** (`box-shadow: inset`), in the menubar's menus and in context menus. Red on `--bg-2` is one of the checks, so the hover needs no check of its own. A test reads `app.css` and fails if a `.mi.danger.hover` rule draws its red on a background that isn't a checked token. The palette's danger row (`.pal-row.danger.active`) is drawn the same way. In forced colors a dropdown's danger item takes the system highlight like the others.

**A highlighted row has no colored text.** As task 38 did for muted text, the colored parts of a selected file row (git letter, colored name, link mark, bidi mark, cloud mark), the active row in the git dialogs (its status letter) and the theme preview's selected row take the row's own text color. Red on `--bg-sel` can't reach 4.5:1 in many themes. The git letter is set inline, so its rule needs `!important`.

**The sidebar's current place keeps `--bg-2` when it has keyboard focus.** Its accent text was drawn on a 14% accent tint, which dropped it to 3.9–4.4:1 in ten light themes. The focus ring is still drawn.

**Not held to 4.5:1:** git dots and tag dots (they repeat a letter or a tag name that's shown), file-type icons, the tab icons, the sidebar's tag icons, a close button's red on hover. They pass anyway, since their tokens now pass as text.

**Saved custom themes still load.** Nothing about the format changed. The theme editor's report uses the same `CONTRAST_CHECKS`, so it now reports colored text under 4.5:1; it's a report, and the theme still saves (`userThemes.test.ts`).

## What it costs
- 27 themes look different in their colors. In the light themes the status colors and the accent are darker. In some dark themes (Nord, Solarized Dark, Monokai, Everforest) the red is much lighter and pinker: Nord's red went from `#bf616a` to `#dfb0b4`. Holding five tokens on `--bg-3` too (for three chips and a hover) moved them further than the other surfaces alone would have.
- Lightened reds, oranges and pinks sit closer together in a few dark themes (Solarized Dark's red `#eb8a88` and orange `#ee8b62`). The letters and words still tell them apart.
- A danger item's hover is now a red ring on the menu's background, not a red-tinted highlight. It looks different from the other items' hover, which is the point.
- With the "colored name" git style, a selected row's name no longer shows its status color. The git column's letter still shows it, in the row's text color.
- The CHANGELOG's themes entry needs a Changed line.

## Moved (old → new)
- gruvbox-dark: red `#fb4934`→`#fc7b6c`, magenta and accent `#d3869b`→`#d58da1`
- rose-pine: green and blue `#31748f`→`#3f96b8`
- everforest: red `#e67e80`→`#eda0a1`, orange `#e69875`→`#e9a485`, magenta and accent `#d699b6`→`#dba4be`
- solarized-dark: red `#dc322f`→`#eb8a88`, orange `#cb4b16`→`#ee8b62`, yellow `#b58900`→`#d09d00`, green `#859900`→`#99af00`, cyan `#2aa198`→`#2ca99f`, blue and accent-2 `#268bd2`→`#469fde`, magenta `#d33682`→`#e174a9`, accent `#d53e87`→`#e588b5`
- synthwave: red `#ff4365`→`#ff4c6c`, blue `#6a5bff`→`#8174ff`
- glasshouse-light: red `#c42b1c`→`#bf2a1b`, orange `#b4520a`→`#a34a09`, yellow `#8a6100`→`#855d00`, green `#0f7b0f`→`#0e740e`, accent-2 `#0e7a8a`→`#0d7585`
- catppuccin-latte: red `#d20f39`→`#b30d31`, orange `#e2590a`→`#993c07`, yellow `#b97618`→`#7d4f10`, green `#3c9628`→`#29661b`, cyan `#179299`→`#116e74`, blue and accent-2 `#1e66f5`→`#0a55ea`, magenta `#c262a8`→`#a03e85`, accent `#8839ef`→`#7113ec`
- github-light: red `#cf222e`→`#cc222d`, orange `#bc4c00`→`#b34800`, yellow `#9a6700`→`#906000`, green `#1a7f37`→`#197935`, cyan `#1b7c83`→`#1b7a81`, blue and accent `#0969da`→`#0966d3`, magenta and accent-2 `#8250df`→`#814fdf`
- one-light: red `#e45649`→`#c32b1d`, orange `#986801`→`#8a5e01`, yellow `#b97f01`→`#895e01`, green `#4c994b`→`#397339`, cyan `#0184bc`→`#0171a1`, blue `#4078f2`→`#1a5def`, accent `#3c70e1`→`#225ddd`
- solarized-light: red `#dc322f`→`#bb221f`, orange `#cb4b16`→`#a83e12`, yellow `#a77e00`→`#7a5c00`, green `#7a8d00`→`#596700`, cyan `#26938a`→`#1d7069`, blue `#268bd2`→`#1d699f`, magenta `#d33682`→`#b9286e`, accent `#217ab9`→`#1b6498`, accent-2 `#2aa198`→`#1d706a`
- gruvbox-light: orange `#af3a03`→`#a43703`, yellow `#b57614`→`#7f530e`, green `#79740e`→`#625e0b`, cyan `#427b58`→`#3a6b4d`
- rose-pine-dawn: red `#b4637a`→`#9f4c64`, orange `#bd726f`→`#a24d4a`, yellow `#b47928`→`#8b5d1f`, cyan `#538e99`→`#42717a`, magenta `#907aa9`→`#785f94`, accent `#826e98`→`#725f86`
- tokyo-night-day: red `#e1275d`→`#a51740`, orange `#b15c00`→`#834400`, yellow `#8c6c3e`→`#68502e`, green `#587539`→`#455b2c`, cyan `#007197`→`#006486`, blue `#2b76db`→`#1e5baf`, magenta `#9552ec`→`#7722e7`, accent `#9451ea`→`#6d1ad8`, accent-2 `#2e7de9`→`#1359b9`
- everforest-light: red `#f15250`→`#c91210`, orange `#d56d21`→`#9c5018`, yellow `#b28000`→`#835e00`, green `#7f9101`→`#5e6b01`, cyan `#319a72`→`#267758`, blue `#3991c1`→`#2c7096`, magenta `#cf62ad`→`#b4378d`, accent `#317da6`→`#2a6a8d`, accent-2 `#35a77c`→`#267759`
- ayu-light: red `#dd6868`→`#c72d2d`, orange `#d07533`→`#9e5724`, yellow `#b68337`→`#896229`, green `#729800`→`#567300`, cyan `#3e9b7c`→`#317961`, blue `#3593d6`→`#2372ab`, magenta `#a37acc`→`#8954be`, accent `#af622b`→`#9d5827`, accent-2 `#399ee6`→`#1771b2`
- nord-light: red `#bf616a`→`#a3424b`, orange `#b57561`→`#8c5342`, yellow `#968259`→`#6f6042`, green `#778b66`→`#58664b`, cyan `#6a8b8a`→`#516a6a`, blue `#5e81ac`→`#49678d`, magenta `#9b7a95`→`#7a5c75`, accent `#5778a0`→`#496486`, accent-2 `#88c0d0`→`#326d7e`
- kanagawa-lotus: red `#c84053`→`#a73041`, orange `#bc6400`→`#8d4b00`, yellow `#77713f`→`#625d34`, green `#69824a`→`#506238`, cyan `#597b75`→`#496560`, blue and accent-2 `#4d699b`→`#47608e`, magenta `#b35b79`→`#964561`
- catppuccin-frappe: red `#e78284`→`#ed9fa0`, orange `#ef9f76`→`#efa178`, accent `#ca9ee6`→`#cda4e7`
- rose-pine-moon: red `#eb6f92`→`#ed7f9e`, green and blue `#3e8fb0`→`#63abc8`
- dracula: red `#ff5555`→`#ff7575`
- nord: red `#bf616a`→`#dfb0b4`, orange `#d08770`→`#e0b1a2`, green `#a3be8c`→`#abc395`, blue and accent-2 `#81a1c1`→`#96b1cb`, magenta `#b48ead`→`#c3a5bd`, accent `#88c0d0`→`#8fc4d3`
- one-dark: red `#e06c75`→`#e5858c`, magenta and accent-2 `#c678dd`→`#c77add`
- monokai: red `#f92672`→`#fb7eab`
- github-dimmed: red `#f47067`→`#f68880`, yellow `#c69026`→`#d79d2c`, green `#57ab5a`→`#70b873`, blue and accent `#539bf5`→`#6daaf7`, magenta and accent-2 `#b083f0`→`#b184f0`
- kanagawa: red `#e46876`→`#e9828d`, accent `#957fb8`→`#a998c6`
- night-owl: red `#ef5350`→`#f05e5b`
- palenight: red `#f07178`→`#f1777d`

## Not covered
- Colors a person picks: the accent override in Preferences still warns only under 3:1 on `--bg-0`, and custom tag colors aren't checked.
- Mixed backgrounds that aren't tokens: a drop target's tint, the "tint" and "bar" selection styles, the zebra stripe. They sit between checked tokens, or carry no colored text.
- The theme editor's summary line still says "3:1 for icons and muted text" (`ThemeEditor.tsx`). Since task 38 muted text is 4.5:1, and now colored text is too.
- In forced colors, a context menu's hovered item (danger or not) isn't highlighted. This was already so, and isn't changed here.
