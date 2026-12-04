# locale-and-names: names and text direction

Date: 2026-11-23 (finished 2026-12-03). Task: `locale-and-names` (survey-3 task 39). Plan: `docs/plans/completed/locale-and-names.md`. Code: `src/bidi.ts`, `src/FileName.tsx`, `.bidi-ctl` in `src/styles/app.css`, `defusedText` in `src/dialogs/DialogHost.tsx`.

## Context
A file name is somebody else's text. Two things in it change what is drawn:
- **Direction controls** (U+202A–202E, U+2066–2069) are invisible and reorder the name itself. "invoice", U+202E, "txt.exe" is drawn as "invoiceexe.txt": a program that looks like a text file. This is the spoof the survey flagged.
- **Right-to-left letters** (Hebrew, Arabic) reorder the neutral characters next to them, so a name can pull the quotation mark, the extension chip or the next word of a sentence to its other side.

## Chosen

### In the page: `<FileName>`
- **The name is isolated inline, in a `<bdi>`.** Not `dir="auto"` on the cell: that would give a cell with a Hebrew name a right-to-left base direction, moving the name to the right edge and the ellipsis to the left. With `<bdi>` the cell stays left-to-right, every name starts at the left, the extension chip stays after the name, and only the name's own characters are ordered by their own direction.
- **A direction control is left out of the page, and a mark stands where it was.** The mark is an empty `<span class="bidi-ctl">` whose text is drawn by CSS from `data-ctl` ("U+202E"), in the theme's red, with the control's name as a tooltip. So:
  - the name reads in the order it's spelled, "invoice[U+202E]txt.exe", with the real extension last;
  - the mark isn't text: it's `aria-hidden`, and the element's `textContent` is the name's visible characters, which is what a screen reader says and what the e2e suite reads;
  - the mark shows the code point, not an abbreviation such as "RLO", because the code point is what someone would search for.
- **Used wherever a name is drawn beside other text:** the file list's rows and their extension chip, tab labels, breadcrumb segments, Miller's columns, the sidebar's pins and tree, the Inspector's title, Quick Look's title and the folder preview, Properties' name and path, the Trash list and the folder picker.
- **No row renders more or differently.** `<FileName>` is a function of the name alone, inside the memoized row. `FilePane.a11y.dom.test.tsx` still counts two rows re-rendered per selection or focus change.

### In a sentence: `shownName`
Dialog messages and toasts are plain strings, so a name going into one passes through `shownName(name)`:
- a direction control is written out as "[U+202E]";
- a name with right-to-left letters, direction marks or controls is wrapped in U+2068 … U+2069 (first-strong isolate), so it can't reorder the words around it;
- any other name comes back unchanged, so nearly every message is the string it was.

It is in the replace (conflict) question, the rename prompts, the move title, "can't go to the Recycle Bin", Shred's question, Open With, the permission confirms, and the toasts and failure lists that name a file.

**The dialog host is the net under it.** `DialogHost` passes every title, message and toast through `defused`, which writes out any embedding, override or one-direction isolate still in the text. A name that reaches a dialog without `shownName` (a backend error quoting a path, a call site added later) can't reorder the dialog; it only misses the isolation of right-to-left letters. A prompt's editable value isn't touched: what's edited is the real name.

### In the source
Every direction control in `bidi.ts` and the tests is written as an escape (`\u{202E}`) or built from its code point. A literal one would reorder its own source line, which is the same trick played on a reviewer.

## Limits
- **A name with a control loses the control from its accessible name**, since the mark is hidden from assistive technology. The letters are read in the order they're spelled, which is the safe reading; nothing says a hidden character was there.
- **The direction marks U+200E, U+200F and U+061C aren't marked.** Right-to-left names use them legitimately, and they can't reverse Latin text.
- **Look-alike letters** (Cyrillic "а" for Latin "a"), zero-width characters and trailing spaces aren't flagged. They change what a name looks like, not its order; a different problem.
- **Not every string the app builds was converted to `shownName`**: the ones in the lead's list and the destructive questions were, and the net covers the controls in the rest. Text shown outside the dialog host and `<FileName>` (the status bar's path, the window title, the terminal) is as before.
- **Rename's text field** shows the real name, controls and all, drawn by the platform's text field.
- Checked in happy-dom (structure) only: how WebKitGTK and WebView2 draw the mark and a long right-to-left name's ellipsis is a hand check in `docs/testing/`.
