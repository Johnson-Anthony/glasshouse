# locale-and-names (survey-3 task 39)

Branch `claude/locale-and-names`, from local `main` at 8131b85 (the a11y merge). Frontend; the only Rust change is a comment in `commands/listing.rs`.

## What changes
1. **`src/locale.ts`, one home for everything that follows the system's locale** (through `Intl`, no string table; D5 stands).
   - `compareNames`: one `Intl.Collator(undefined, { numeric: true, sensitivity: "base" })`, with a tie-break so equal-ranking names ("a.txt", "A.txt") keep one order.
   - `formatSize` (replaces the size formatters in `rows.ts`, `Miller.tsx`, `OpsTray.tsx`, `StatusBar.tsx`, `Sidebar.tsx`, `trashView.ts`, `Properties.tsx`, `updates.ts`), `formatDate` (the list's date and time), `formatDateLong` (Properties, Miller's preview), `formatTime` (the status bar's clock), `formatCount`.
   - `count(n, "item")`: "1 item" / "2 items" through `Intl.PluralRules("en")` (the words are English), for the "item(s)" strings.
   - `dateColumnWidth()` / `sizeColumnWidth()`: the widest date and size this locale gives, as CSS lengths the pane puts in `--date-w` / `--size-w`.
2. **Sorting:** `viewRows.ts` sorts names (and the type sort's second key) with `compareNames`. The sidebar tree, Miller's outer columns, the folder picker, the folder preview and the trash view sort with it too, so the page is the one source of the order shown. `list_dir`'s own order stays as a stable baseline (comment only). Benchmarked with `viewRows.bench.ts` at 100k rows, before and after; if the plain collator is too slow, keys are compared with a fast path that gives the collator's order.
3. **Shortcuts on other layouts** (`keymap.ts`), on top of the a11y task's `code`:
   - what a key types wins; a binding's `code` is tried only when the typed key spells no binding (so German Ctrl++ on the `]` key stays Zoom In);
   - `code` on Ctrl+` and Ctrl+Shift+` (Backquote), Ctrl+[ and Ctrl+] (BracketLeft/Right), Ctrl+0–7 (Digit, for AZERTY's unshifted symbols), Ctrl+, (Comma);
   - a key that types a dead key or a letter of another script (Cyrillic, Greek, Hebrew, Arabic…) counts as the US key in its place, for every binding, and in the few handlers outside the table (Ctrl+A, the git chord's second key, the chooser's Ctrl+L/H/F);
   - a character typed with AltGr (Ctrl+Alt on Windows) never fires a shortcut.
4. **Bidi spoofing:** `bidi.ts` (find the bidi controls in a name) and `<FileName>`: the name is isolated (`dir="auto"`) and each control shows as a small labelled mark (`RLO`), drawn with CSS so the element's text, and so the row's accessible name and what the e2e suite reads, stays the real name. Used in the file pane's rows, Miller's columns, the sidebar tree, the Inspector and Properties; dialog and toast text gets the same marks.
5. **Shred:** wording, not hiding (decision file). The menu item becomes "Shred…"; the confirm says what it does (three passes of fixed patterns, then delete) and what it can't promise (SSDs and flash, copy-on-write file systems, snapshots, backups), and names the folder's file system when `path_fs_type` says it's copy-on-write or a network share.

## Tests
- `locale.test.ts` (order, sizes, dates in several locales, plural, column widths), `viewRows.test.ts` (natural and accent order), `keymap.test.ts` (layout cases: German, French, Nordic, Russian, AltGr), `bidi.test.ts`, `FileName.dom.test.tsx`, `FilePane.a11y.dom.test.tsx` (a row with U+202E keeps its name; the re-render count is unchanged), the Shred confirm's text in `handlers/` tests.
- `e2e/smoke.test.mjs` reads row names and `.tag` only; names are unchanged. No Rust is built here: the lead runs the Rust checks and e2e at the merge.

## Decisions to record
`docs/decisions/2026-11-23-locale-and-names-*.md`: sorting and formats; keyboard layouts; bidi marks; Shred's wording.

## Status
In progress.
