# locale-and-names: the order of names, and how sizes and dates are written

Date: 2026-11-23 (finished 2026-12-03). Task: `locale-and-names` (survey-3 task 39). Plan: `docs/plans/completed/locale-and-names.md`. Code: `src/locale.ts`, `src/systemLocale.ts`, `src/viewRows.ts`, `src-tauri/src/commands/locale.rs`. Owner decision D5 stands: nothing is translated, so there is no string table.

## Context
- Names sorted by a lowercased string comparison: "file10" came before "file2", "Émile" after "Zoe", and every list in the app had its own copy of the comparison.
- Sizes were written by eight separate formatters that disagreed ("5.2 KB", "5.2K", "5 KB").
- Dates were ISO everywhere. Counts read "3 item(s)".

## Chosen

**One module, `locale.ts`, holds the collator and every formatter.** Everything is `Intl`; the words stay English.

### The order of names
- `Intl.Collator(locale, { numeric: true, sensitivity: "base" })`: digits compare as numbers, and case and accents don't separate names.
- **Names the collator calls equal get a fixed order**: by the collator again with `sensitivity: "variant"` (so "a.txt" is before "A.txt" the way the locale has it), then by code unit. Without it, "a.txt" and "A.txt" kept whatever order the listing gave, and reversing the sort didn't reverse them.
- **The page is the one source of the order shown.** `viewRows.ts` sorts the file list; the sidebar tree, Miller's outer columns, the folder picker, the folder preview and the trash view sort through `inNameOrder` / `compareNames`. The backend's `list_dir` keeps its own byte order: it is only the fixed baseline that selection indexes and the "listing order" tie of the other sort keys refer to (a comment there says so). Making Rust sort the same way would need ICU in the backend; making the page sort is one line per list.
- Folders first, and the size, modified, tag and git sorts, behave as before. The type sort's second key is the name order.

**Speed.** The collator alone is about 3 times slower than the old string comparison at 100,000 names. So each name gets a sort key once per sort, and plain-ASCII names (nearly all of them) are compared by key:
- the key is built from ranks the collator itself gives each ASCII character, with a run of digits written as (digit rank, length, digits), so comparing two keys as strings gives the collator's answer;
- a name with any other character, and every name under a locale where the trick doesn't hold (contractions: Czech "ch", Danish "aa", Hungarian digraphs; or punctuation the collator ignores), goes to the collator;
- a randomized test compares the fast path with the collator on generated names in en, de, fr, sv, es, tr, lt, ja, ru and pl, and checks it turns itself off in cs, da and hu.

Measured with `pnpm vitest bench --run src/viewRows.bench.ts`, 100,000 rows, mean per sort on this machine (the numbers are in the plan's Status). The name sort is within the lead's bound of twice the old time.

### Sizes
- One formatter: `Intl.NumberFormat` with the `unit` style, binary multiples (1024), three significant digits: "512 bytes", "5.2 kB", "52.0 kB", "520 kB", "1.5 GB". A value that rounds up to 1,000 or more of a unit moves to the next unit.
- **Binary multiples under Intl's unit names.** Intl has no "KiB"; its names are "kB", "MB". File managers on Windows show binary sizes with these names, and the numbers match what the app showed before. Decimal multiples would have changed every size in the app by 2–7%.
- Properties gives the exact count too: "5.2 MB (5,452,595 bytes)".

### Dates, and whose format
**The format is the system's regional format, not the UI language.** The page's own `navigator.language` is the display language; someone with an English UI and German formats would get 11/23/2026. So a new command, `system_locale`, gives the page three tags (time, numbers, sort order):
- **Linux:** `LC_ALL`, else the category's variable (`LC_TIME`, `LC_NUMERIC`, `LC_COLLATE`), else `LANG`; the first one that is set and not empty decides, as in POSIX. `bcp47_from_posix` turns "de_DE.UTF-8@euro" into "de-DE" (`@latin` → `Latn`, `@cyrillic` → `Cyrl`, `@valencia` as a variant; a codeset or an unknown modifier is dropped). `C`, `POSIX`, nothing set, or a value that isn't a locale name → none.
- **Windows:** `GetUserDefaultLocaleName` (the regional format in Settings → Time & language → Region), for all three. A sort-order suffix ("de-DE_phoneb") is cut off.
- `locale.ts` checks each tag with `Intl.DateTimeFormat.supportedLocalesOf` and falls back to Intl's default for a tag it rejects or doesn't get.
- **With no time locale at all (C/POSIX), dates stay ISO** ("2026-11-23 14:05"), which is what `ls` does there too.
- The command is asked once before a window's first render (`systemLocale.ts`), because a row holds its date and size as text. The wait is capped at 2 seconds; a later answer applies from the next listing.
- The list's date is numeric with a 4-digit year and 2-digit month and day ("23.11.2026, 14:05"), so a column of them lines up. Properties and previews use the locale's medium date with seconds.

**A setting keeps ISO for those who want it:** Preferences → Files → dates: "system" (the default) or "ISO", with an example of the current choice beside it (`TweakState.dateFormat`). It applies to every date the app writes, and the status bar's clock.

**Column widths come from the locale.** The pane measures the longest date and size the current formats can give (a sample of dates through the year, at both ends of the clock; sizes with the longest unit) and sets `--date-w` and `--size-w`. ISO is 16 characters, the old fixed 120px; "11/23/2026, 12:05 PM" is 20. Checked in twenty locales in `locale.test.ts` (en-US, en-GB, en-CA, en-AU, de, fr, es, it, pt-BR, nl, pl, ru, sv, bg, tr, ja, zh, ko, hi, ar), each across the year and the clock: the column is never narrower than its longest date. CJK characters count as two columns.

### Counts
`count(n, "item")` gives "1 item" / "2 items" through `Intl.PluralRules("en")`, with the number in the system's grouping ("12,345 items"). The words are English, so the plural rule is English whatever the locale.

## Limits
- **Windows: custom formats aren't read.** Someone who edited the short-date pattern or the 12/24-hour clock in the Region dialog gets their locale's standard format, since Intl only knows locales. The ISO setting is the way out. Reading the patterns (`GetLocaleInfoEx`) and translating them to Intl options is a possible follow-up.
- **Linux: `LC_TIME=en_DK.UTF-8`** (the usual trick for ISO dates) gives Intl's "en-DK" format, which isn't ISO. The setting covers it.
- A change of the system's format applies when a window is next opened.
- The Windows half of `system_locale` was type-checked for the Windows target in a scratch crate, not built or run here.
- Tests pin the locale (`src/testSetup.ts`) so they don't depend on the machine's.
