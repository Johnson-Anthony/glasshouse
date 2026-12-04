// File names and bidirectional text. A name is somebody else's text: it can
// hold right-to-left letters, which reorder what's drawn beside them, and
// invisible direction controls, which reorder the name itself: "invoice",
// then U+202E, then "txt.exe" is drawn as "invoiceexe.txt". So a name is
// always drawn isolated from the text around it, with its direction controls
// taken out and shown as what they are.
// - In the page: <FileName> (FileName.tsx), a <bdi> with a mark per control.
// - In a sentence (a dialog's message, a toast): `shownName`.
// See docs/decisions/2026-11-23-locale-and-names-bidi.md.
//
// Every control in this file and its tests is written as an escape
// (\u{202E}), never as the character: a literal one would reorder the source
// line it sits on.

/** The controls that reorder text: embeddings and overrides (U+202A–202E)
 *  and isolates (U+2066–2069). The direction marks U+200E, U+200F and
 *  U+061C aren't among them: right-to-left names use them, and they can't
 *  reverse Latin text. */
const CONTROL = /[\u{202A}-\u{202E}\u{2066}-\u{2069}]/u;
const CONTROLS = /[\u{202A}-\u{202E}\u{2066}-\u{2069}]/gu;

/** Text that can change the order of what's drawn around it: right-to-left
 *  letters (Hebrew, Arabic and the scripts beside them, with their
 *  presentation forms and the right-to-left planes), or any direction
 *  control or mark. */
const REORDERS = /[\u{590}-\u{8FF}\u{FB1D}-\u{FDFF}\u{FE70}-\u{FEFC}\u{10800}-\u{10FFF}\u{1E800}-\u{1EFFF}\u{200E}\u{200F}\u{61C}\u{202A}-\u{202E}\u{2066}-\u{2069}]/u;

/** The controls `defused` writes out: all but the two `shownName` adds. */
const UNSAFE = /[\u{202A}-\u{202E}\u{2066}\u{2067}]/gu;

const NAMES: Record<string, string> = {
  "U+202A": "left-to-right embedding",
  "U+202B": "right-to-left embedding",
  "U+202C": "pop directional formatting",
  "U+202D": "left-to-right override",
  "U+202E": "right-to-left override",
  "U+2066": "left-to-right isolate",
  "U+2067": "right-to-left isolate",
  "U+2068": "first strong isolate",
  "U+2069": "pop directional isolate",
};

const FSI = "\u{2068}";
const PDI = "\u{2069}";

export function hasBidiControls(text: string): boolean {
  return CONTROL.test(text);
}

/** "U+202E": how a control is shown. */
export function controlLabel(ch: string): string {
  return "U+" + ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0");
}

/** What a control's mark says on hover. */
export function controlTitle(ch: string): string {
  const label = controlLabel(ch);
  return `${label}, ${NAMES[label] ?? "direction control"}: a hidden character in this name that changes the order its text is drawn in`;
}

export type NamePart = { text: string } | { control: string };

/** `name` cut at its direction controls, in order. */
export function nameParts(name: string): NamePart[] {
  const parts: NamePart[] = [];
  let from = 0;
  for (const m of name.matchAll(CONTROLS)) {
    if (m.index! > from) parts.push({ text: name.slice(from, m.index) });
    parts.push({ control: m[0] });
    from = m.index! + 1;
  }
  if (from < name.length) parts.push({ text: name.slice(from) });
  return parts;
}

/** A name (or path) for a sentence: its direction controls written out as
 *  "[U+202E]", where they do nothing and can be seen, and the whole of it
 *  isolated (U+2068 … U+2069), so right-to-left letters in it can't reorder
 *  the words around it. A name with neither comes back as it is. For text
 *  that is shown, never for a path that is used. */
export function shownName(name: string): string {
  if (!REORDERS.test(name)) return name;
  return FSI + name.replace(CONTROLS, ch => `[${controlLabel(ch)}]`) + PDI;
}

/** Any text on its way into a dialog or a toast: embeddings, overrides and
 *  the one-direction isolates written out. The isolates `shownName` puts
 *  round a name (U+2068, U+2069) stay. The net under a name that reached a
 *  sentence without `shownName`. */
export function defused(text: string): string {
  return text.replace(UNSAFE, ch => `[${controlLabel(ch)}]`);
}
