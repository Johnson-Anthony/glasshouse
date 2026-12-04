# locale-and-names (survey-3 task 39)

Branch `claude/locale-and-names`, from local `main` at 8131b85 (the a11y merge). Frontend, plus one small backend command (`system_locale`). Decisions: `docs/decisions/2026-11-23-locale-and-names-{formats,keys,bidi,shred}.md`.

The first plan (2026-11-23) was changed by the lead's answer the same day: the regional format is part of this task, with a date setting; names are isolated inline (`<bdi>`), not with `dir="auto"`; AltGr is told from Ctrl+Alt by `getModifierState`; names the collator calls equal get a fixed order, and sort keys are cached if the name sort passes twice the old time. What follows is what was built.

## What changed
1. **`src/locale.ts`: one home for everything that follows the system's regional format** (through `Intl`, no string table; D5 stands).
   - `compareNames`, `inNameOrder`, `names()`: `Intl.Collator(locale, { numeric: true, sensitivity: "base" })`, then the collator at variant sensitivity, then code units, so "a.txt" and "A.txt" have one order.
   - `formatSize` replaces the size formatters in `rows.ts`, `Miller.tsx`, `OpsTray.tsx`, `StatusBar.tsx`, `Sidebar.tsx`, `trashView.ts`, `Properties.tsx` and `updates.ts`. `formatDate`, `formatDateLong`, `formatDay`, `formatTime`, `formatCount`.
   - `count(n, "item")`: "1 item" / "2 items" through `Intl.PluralRules("en")`, for every "item(s)" string (about 60 call sites).
   - `dateColumnWidth()` / `sizeColumnWidth()`: the widest date and size the current formats give; the pane puts them in `--date-w` / `--size-w`.
2. **The regional format** (the lead's change). `system_locale` (`src-tauri/src/commands/locale.rs`, in `permissions/app.toml` under `files-read`) returns a tag each for dates, numbers and the sort order: on Linux `LC_ALL`, then `LC_TIME` / `LC_NUMERIC` / `LC_COLLATE`, then `LANG`, through the pure `bcp47_from_posix`; on Windows `GetUserDefaultLocaleName`. `systemLocale.ts` asks once before the first render (2 s cap) in the main window and the chooser. No time locale (C, POSIX) → ISO dates. Setting `dateFormat`: "system" (default) or "ISO", in Preferences → files → dates.
3. **Sorting.** `viewRows.ts` sorts names (and the type sort's second key) with per-row sort keys from `names()`. The sidebar tree, Miller's outer columns, the folder picker, the folder preview and the trash view sort with `inNameOrder` / `compareNames`. **The page is the one source of the order shown**; `list_dir`'s order stays as the fixed baseline (a comment there says so). Folders first and the other sort keys are unchanged.
4. **Shortcuts on other layouts** (`keymap.ts`), on top of the a11y task's `code`: the typed key first; with Ctrl, a dead key or a non-ASCII character counts as the US key in its place (`shortcutKey`, also in Ctrl+A, the git chord and the chooser's keys); `code` on Ctrl+`, Ctrl+Shift+`, Ctrl+[, Ctrl+], Ctrl+0–7 as a second try when the typed key spells no binding in any state; a character typed with AltGr never fires (Windows' Ctrl+Alt with the AltGraph state), and the left-hand Ctrl+Alt still does.
5. **Bidi.** `bidi.ts` and `<FileName>`: a name is drawn in a `<bdi>`; a direction control is left out of the page and a CSS-drawn, `aria-hidden` mark with its code point stands where it was. In rows, the extension chip, tab labels, the breadcrumb, Miller, the sidebar, the Inspector, Quick Look, Properties, the Trash and the folder picker. In sentences `shownName` writes a control as "[U+202E]" and isolates right-to-left names; `DialogHost` passes every title, message and toast through `defused` as a net.
6. **Shred.** "Shred (srm)" → "Shred…"; the question says what is done and what can't be promised, and names the file system when it's copy-on-write, log-structured or remote (`src/shred.ts`). The backend is unchanged.

## Tests
- New: `locale.test.ts` (order, the fast path against the collator in ten locales, sizes, dates, plurals, the date column's width in twenty locales), `systemLocale.test.ts`, `bidi.test.ts`, `FileName.dom.test.tsx` (the mark, and the dialog host's net), `shred.test.ts`; 8 Rust tests in `commands/locale.rs`.
- Extended: `viewRows.test.ts` (name order, ties), `keymap.test.ts` (German, French, Nordic, Russian, Greek, Hebrew, Arabic, AltGr as Windows and as Linux report it, a real Ctrl+Alt), `FilePane.a11y.dom.test.tsx` (a right-to-left name and one with U+202E; the re-render count is still 2), `undoCoverage.test.ts` (Shred's question), `data.test.ts`, and the expected strings of the tests that had "item(s)" or the old sizes.
- `src/testSetup.ts` pins the locale for every test.
- `e2e/smoke.test.mjs` needed no change: it reads row names, `.tag` and a rename prompt, all the same for ordinary names.

## Status
**Done, 2026-12-04.** Commits f237af1, 1b9f0f3, f87732d, e81f8cf, 8ee6ed9, 5fee829, b63ccd1 and the handoff commit.

Checks (2026-12-04, this machine):
- `pnpm build`: passes. `pnpm test`: 97 files, 1,396 passed, 2 skipped. `pnpm check:wiring`: 0 unwired, shadowed, theater or unsent. `pnpm notices --check`: passes (no lockfile change: `Win32_Globalization` is a feature of a crate already locked).
- `RUSTFLAGS="-D warnings" cargo clippy --all-targets`: clean. `cargo test`: 465 passed, 5 ignored, on two runs of three. The other run failed one test this branch doesn't touch, `commands::launch::tests::run_capped_kills_the_whole_tree_at_the_timeout` ("background child outlived the timeout", `launch.rs:885`), while other sessions' builds were running: a timing test, reported to the lead as flaky.
- `pnpm tauri build --debug --no-bundle`: built. `pnpm e2e`: 13 of 13.
- `pnpm site:build`: built, `docs/demo` committed. `pnpm site:capture check`: 25 passed, 0 failed.
- `commands/locale.rs` for `x86_64-pc-windows-msvc`: `cargo clippy` clean in a scratch crate (a stand-in for `#[tauri::command]`, the real `windows` 0.58).

Sort time, `pnpm vitest bench --run src/viewRows.bench.ts`, 100,000 rows, mean:

| Sort | Before (8131b85's `viewRows.ts`) | After | Ratio |
|---|---|---|---|
| name | 76.0 ms | 114.4 ms | 1.51 |
| name, descending | 75.1 ms | 117.7 ms | 1.57 |
| type | 78.2 ms | 124.7 ms | 1.59 |
| size | 25.3 ms | 27.4 ms | 1.08 |
| modified | 31.1 ms | 34.4 ms | 1.11 |
| filter "a1", then name | 23.4 ms | 26.6 ms | 1.14 |

Both columns were measured one after the other on 2026-12-04 with no build running (±4–6% between runs). The name sort is inside the lead's bound of twice the old time, with the sort keys; the collator alone was about 3 times the old time. The bench's names are plain ASCII, so it measures the fast path: a folder of 100,000 names with accents or other scripts sorts at the collator's speed.

**After the lead's review (2026-12-04): a size's multiple matches its unit name.** The first version divided by 1024 everywhere under "kB", "MB". Now `SIZE_BASE` in `locale.ts` is 1024 on Windows (Explorer's convention) and 1000 everywhere else; `formatSizeExact` is Properties' "5.5 MB (5,452,595 bytes)"; the size column's width samples use the same multiple. Tests pin 1000 and check both. Rerun: `pnpm build` passes; `pnpm test` 97 files, 1,399 passed, 2 skipped; `pnpm site:build` and `pnpm site:capture check` as the handoff note gives them. No Rust changed. One earlier run of the suite failed `a11y.dom.test.tsx`'s toast test (a toast with a 5 ms timeout, gone before the check, while other jobs ran); it passed on the rerun and isn't touched here.

Not built or run:
- The Windows half of `system_locale` (type-checked only), and nothing on Windows: hand checks W18.
- No real keyboard or layout; `getModifierState("AltGraph")` in WebKitGTK and WebView2 is taken from the spec: L18.8–10, W18.9–11.
- How the mark and a long right-to-left name are drawn in WebKitGTK and WebView2: L18.11–13, W18.12–14. happy-dom checked the structure only.
- The app wasn't started under another locale by hand: L18.1–4.

Left for later (in the handoff report too): Windows custom date patterns; SSD detection and hard links for Shred; the layouts with no key for one shortcut (keys decision, "Limits"); `shownName` in the remaining messages.
