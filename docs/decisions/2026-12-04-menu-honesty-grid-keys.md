# menu-honesty: arrow keys in the card modes

Date: 2026-12-04. Task 16 of `docs/plans/active/survey-2.md`. Code: `src/gridKeys.ts`, FilePane's `onKeyDown` in `src/components.tsx`; tests `src/gridKeys.test.ts`, `src/FilePane.a11y.dom.test.tsx`, e2e flow 9.

## Context
In Icons, Tiles and Grid the files wrap into rows, but the keys moved as in a list: Up and Down went one file, Left and Right did nothing.

## Decisions
- **Columns are measured, not computed from settings.** At each key press `gridShape` reads the cards' `offsetTop` (the first row's count is the column count; the second row's top gives the row pitch for Page Up/Down). It follows window width, zoom, font size, the inspector and any theme without knowing any of them, and costs a few layout reads per key, not per render.
- **The moves are the ones Explorer, Nautilus and Dolphin make:** Left/Right one file in reading order, on to the next row at a row's end (swapped for right-to-left layout); Up/Down a row in the same column; Down from the row above a short last row goes to the last file, not nowhere; Home/End the first and last; Page Up/Down by the rows in view.
- **Shift extends from the anchor in reading order**, so Shift+Down selects the rest of the row and the start of the next, as those file managers do; not a rectangle.
- **Ctrl moves only the focus, in every mode, and Ctrl+Space toggles the focused file.** That's the ARIA listbox and grid pattern, and Explorer's; it gives the keyboard a way to make a scattered selection, which a mouse makes with Ctrl+click.
- **Alt+arrows are left to the keymap** (Back, Forward, Up a folder).
- `aria-activedescendant` follows the focus as in the row modes, so a screen reader reads each card.

## Testing
`gridKeys.test.ts` (the pure moves and the measuring), nine tests in `FilePane.a11y.dom.test.tsx` with a stubbed layout (Shift, Ctrl, Ctrl+Space, Page, Home/End, activedescendant, the re-render count), and e2e flow 9 in a real window (Right, Down in the same column, Up, Left, End, Home). Hand checks L23.8–L23.9.
