// Everything that follows the system's locale: the order names sort in, and
// how sizes, dates, times and counts read. All of it comes from `Intl`;
// there's no string table, and the app's own words stay English.
//
// Which locale: the backend's `system_locale` (the regional format on
// Windows; LC_TIME, LC_NUMERIC and LC_COLLATE on Linux), which main.tsx asks
// for before the first render and hands to `setLocales`. The webview's own
// default is its display language, which is often English where the formats
// are another country's. Until a locale is known, and when the system has
// none ("C"), dates are ISO and the rest is Intl's default.
// See docs/decisions/2026-11-23-locale-and-names-formats.md.

import { IS_WINDOWS } from "./platform";

/** How many of one size unit make the next: the one place that decides it,
 *  so every size on screen agrees. On Windows 1024, which is what Explorer
 *  shows under "KB", "MB" and "GB"; everywhere else 1000, which is what
 *  those unit names mean and what GNOME Files shows. The names are Intl's
 *  either way (it has no "KiB" to localize). */
export const SIZE_BASE: number = IS_WINDOWS ? 1024 : 1000;

/** BCP 47 tags per kind of format. `undefined`: Intl's default. For
 *  `time`, `null`: no locale, so dates are ISO. */
export interface Locales {
  time?: string | null;
  numeric?: string | null;
  collate?: string | null;
}

/** The date setting: the system's format, or ISO whatever the system says. */
export type DateStyle = "system" | "iso";

/** `tag` if Intl takes it; undefined (Intl's default) otherwise. */
function usable(tag: string | null | undefined): string | undefined {
  if (!tag) return undefined;
  try {
    return Intl.DateTimeFormat.supportedLocalesOf([tag]).length > 0 ? tag : undefined;
  } catch {
    return undefined;
  }
}

// ─── The order names sort in ───────────────────────────────────────────────

export interface NameOrder {
  /** A sort key for `name`: two names that both have one compare as their
   *  keys do, with `<`. Null when the name needs the collator itself. */
  key(name: string): string | null;
  /** The names' order by letters and numbers alone: 0 for "a.txt" and
   *  "A.TXT", and for "a1" and "a01". Pass each name's `key`. */
  primary(a: string, ka: string | null, b: string, kb: string | null): number;
  /** The order names are shown in: `primary`, then a fixed order for the
   *  names it calls equal. 0 only for the same string. */
  compareKeyed(a: string, ka: string | null, b: string, kb: string | null): number;
  compare(a: string, b: string): number;
  /** Plain ASCII names sort by key under this locale. */
  readonly fast: boolean;
}

/** The longest run of digits a key holds. */
const MAX_DIGITS = 60;

/** Each printable ASCII character's place in the collator's order (equal
 *  characters share one; 0 for the rest), or null when names can't be
 *  compared character by character under this locale: it ignores some
 *  character, or sorts a pair of letters as one ("ch" in Czech, "aa" in
 *  Danish). */
function asciiRanks(primary: Intl.Collator): Uint8Array | null {
  const chars: string[] = [];
  for (let c = 0x20; c < 0x7f; c++) chars.push(String.fromCharCode(c));
  if (chars.some(c => primary.compare(c, "") === 0)) return null;
  chars.sort((a, b) => primary.compare(a, b));
  const rank = new Uint8Array(128);
  let r = 1;
  for (let i = 0; i < chars.length; i++) {
    if (i > 0 && primary.compare(chars[i - 1], chars[i]) !== 0) r++;
    rank[chars[i].charCodeAt(0)] = r;
  }
  for (let d = 1; d <= 9; d++) if (rank[0x30 + d] !== rank[0x30] + d) return null;
  const letters = "abcdefghijklmnopqrstuvwxyz";
  for (const x of letters) {
    for (const y of letters) {
      for (const anchor of "az") {
        const want = Math.sign(rank[y.charCodeAt(0)] - rank[anchor.charCodeAt(0)]);
        if (Math.sign(primary.compare(x + y, x + anchor)) !== want) return null;
      }
    }
  }
  return rank;
}

/** The order for `locale` (Intl's default without one): natural ("2"
 *  before "10"), ignoring case and accents until names are otherwise equal.
 *
 *  `Intl.Collator.compare` costs about three times a string `<`, and a
 *  100k-row sort calls it 1.7M times. So a name of plain ASCII gets a key
 *  that sorts as the collator would sort the name: each character's place
 *  in the collator's own order, and each number as its length then its
 *  digits. Names with anything else, and every name under a locale where
 *  that isn't sound, go to the collator. */
export function nameOrder(locale?: string): NameOrder {
  const primary = new Intl.Collator(locale, { numeric: true, sensitivity: "base" });
  const exact = new Intl.Collator(locale, { numeric: true, sensitivity: "variant" });
  const rank = asciiRanks(primary);
  const digits = rank ? rank[0x30] : 0;
  const buf: number[] = [];

  const key = (name: string): string | null => {
    if (!rank) return null;
    const n = name.length;
    buf.length = 0;
    for (let i = 0; i < n; i++) {
      const c = name.charCodeAt(i);
      if (c >= 0x30 && c <= 0x39) {
        // A number: leading zeros don't count, and a longer one is bigger.
        let from = i;
        while (from < n && name.charCodeAt(from) === 0x30) from++;
        let to = from;
        while (to < n && name.charCodeAt(to) >= 0x30 && name.charCodeAt(to) <= 0x39) to++;
        if (to - from > MAX_DIGITS) return null;
        buf.push(digits, 1 + to - from);
        for (let d = from; d < to; d++) buf.push(name.charCodeAt(d));
        i = to - 1;
        continue;
      }
      const r = c < 128 ? rank[c] : 0;
      if (r === 0) return null;
      buf.push(r);
    }
    return String.fromCharCode.apply(null, buf);
  };

  const prim = (a: string, ka: string | null, b: string, kb: string | null): number =>
    ka !== null && kb !== null ? (ka < kb ? -1 : ka > kb ? 1 : 0) : primary.compare(a, b);
  const tie = (a: string, b: string): number =>
    a === b ? 0 : exact.compare(a, b) || (a < b ? -1 : 1);
  const compareKeyed = (a: string, ka: string | null, b: string, kb: string | null): number =>
    prim(a, ka, b, kb) || tie(a, b);

  return {
    key,
    primary: prim,
    compareKeyed,
    compare: (a, b) => primary.compare(a, b) || tie(a, b),
    fast: rank !== null,
  };
}

// ─── Sizes, dates and counts ───────────────────────────────────────────────

const SIZE_UNITS = ["kilobyte", "megabyte", "gigabyte", "terabyte", "petabyte"];

const pad = (n: number) => String(n).padStart(2, "0");
const isoDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const isoMinute = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

/** Characters drawn two digits wide: Hangul jamo, the CJK blocks (radicals
 *  through Yi), Hangul syllables, compatibility ideographs and forms, and the
 *  full-width forms. */
const WIDE = /[\u{1100}-\u{115F}\u{2E80}-\u{A4CF}\u{AC00}-\u{D7A3}\u{F900}-\u{FAFF}\u{FE30}-\u{FE4F}\u{FF00}-\u{FF60}\u{FFE0}-\u{FFE6}]/u;

/** How many digit-wide columns `text` takes: two for a CJK character, none
 *  for a mark that draws nothing. */
function columns(text: string): number {
  let n = 0;
  for (const ch of text) {
    if (/[\p{Mn}\p{Cf}]/u.test(ch)) continue;
    n += WIDE.test(ch) ? 2 : 1;
  }
  return n;
}

export interface Formats {
  /** How many of one size unit make the next (`SIZE_BASE`). */
  base: number;
  size(bytes: number): string;
  count(n: number): string;
  date(ms: number | null | undefined, style: DateStyle): string;
  dateLong(ms: number | null | undefined, style: DateStyle): string;
  day(ms: number, style: DateStyle): string;
  time(d: Date, style: DateStyle): string;
  dateColumn(style: DateStyle): string;
  sizeColumn(): string;
}

/** The formatters for `locales`. Tests make their own, and say which size
 *  multiple they mean; the app uses the shared ones below. */
export function makeFormats(locales: Locales = {}, base: number = SIZE_BASE): Formats {
  const numeric = usable(locales.numeric);
  // null: no locale, so ISO. A tag Intl won't take falls back to its default.
  const time = locales.time === null ? null : usable(locales.time);

  const number = new Intl.NumberFormat(numeric);
  const bytesFmt = new Intl.NumberFormat(numeric, { style: "unit", unit: "byte", unitDisplay: "long" });
  const unitFmts = new Map<string, Intl.NumberFormat>();
  const unitFmt = (unit: string, fraction: number): Intl.NumberFormat => {
    const id = unit + fraction;
    let f = unitFmts.get(id);
    if (!f) {
      f = new Intl.NumberFormat(numeric, {
        style: "unit", unit, unitDisplay: "short",
        minimumFractionDigits: fraction, maximumFractionDigits: fraction,
      });
      unitFmts.set(id, f);
    }
    return f;
  };

  // Multiples of `base`, under the locale's own unit names ("kB", "ko").
  // One decimal below 100, none from there up: "5.2 kB", "52.0 kB",
  // "520 kB".
  const size = (bytes: number): string => {
    if (!Number.isFinite(bytes) || bytes < 0) return "—";
    // A rate can be a fraction of a byte; a size written in bytes is whole.
    if (Math.round(bytes) < base) return bytesFmt.format(Math.round(bytes));
    let v = bytes / base;
    let u = 0;
    // Round before choosing the unit, so 999.9 kB reads "1.0 MB".
    while (u < SIZE_UNITS.length - 1 && Math.round(v) >= base) { v /= base; u++; }
    return unitFmt(SIZE_UNITS[u], v >= 99.95 ? 0 : 1).format(v);
  };

  let list: Intl.DateTimeFormat | null = null;
  let long: Intl.DateTimeFormat | null = null;
  let dayFmt: Intl.DateTimeFormat | null = null;
  let clock: Intl.DateTimeFormat | null = null;
  if (time !== null) {
    // Two-digit day and month keep the column's dates one width.
    list = new Intl.DateTimeFormat(time, { year: "numeric", month: "2-digit", day: "2-digit", hour: "numeric", minute: "2-digit" });
    long = new Intl.DateTimeFormat(time, { dateStyle: "medium", timeStyle: "medium" });
    dayFmt = new Intl.DateTimeFormat(time, { year: "numeric", month: "2-digit", day: "2-digit" });
    clock = new Intl.DateTimeFormat(time, { hour: "numeric", minute: "2-digit", second: "2-digit" });
  }
  const iso = (style: DateStyle) => style === "iso" || time === null;

  const date = (ms: number | null | undefined, style: DateStyle): string => {
    if (!ms) return "—";
    const d = new Date(ms);
    return iso(style) ? `${isoDay(d)} ${isoMinute(d)}` : list!.format(d);
  };

  const widths = new Map<string, string>();
  const cached = (id: string, make: () => string): string => {
    let w = widths.get(id);
    if (w === undefined) { w = make(); widths.set(id, w); }
    return w;
  };

  return {
    base,
    size,
    count: n => number.format(n),
    date,
    dateLong: (ms, style) => {
      if (!ms) return "—";
      const d = new Date(ms);
      return iso(style) ? `${isoDay(d)} ${isoMinute(d)}:${pad(d.getSeconds())}` : long!.format(d);
    },
    day: (ms, style) => (iso(style) ? isoDay(new Date(ms)) : dayFmt!.format(new Date(ms))),
    time: (d, style) => (iso(style) ? `${isoMinute(d)}:${pad(d.getSeconds())}` : clock!.format(d)),
    // The widest date this locale gives: every digit is as wide as the
    // next, so one late morning and one late evening cover it. 6.6px is a
    // monospace character at the date's 11px; the ISO date comes to the
    // 120px the column always had.
    dateColumn: style => cached("date:" + style, () => {
      const samples = [new Date(2028, 11, 28, 10, 58), new Date(2028, 11, 28, 22, 58)];
      const n = Math.max(...samples.map(d => columns(date(d.getTime(), style))));
      return `calc(${n} * 6.6px * var(--fs-k, 1) + 14px)`;
    }),
    // 7.2px: a monospace character at the row's 12px; the 20px is the
    // cell's gap before the date. English with 1024 ("1,023 bytes") comes
    // to the old 100px. The samples are the longest of each shape: the
    // most bytes, the most of a unit, and a size with a decimal.
    sizeColumn: () => cached("size", () => {
      const samples = [base - 1, (base - 1) * base, 99.9 * base ** 2, (base - 1) * base ** 3];
      const n = Math.max(...samples.map(b => columns(size(b))));
      return `calc(${n} * 7.2px * var(--fs-k, 1) + 20px)`;
    }),
  };
}

// ─── The app's own: one order and one set of formats ───────────────────────

let order: NameOrder = nameOrder();
let formats: Formats = makeFormats({ time: null });
let dateStyle: DateStyle = "system";

/** Use the system's locales, as `system_locale` gave them. `base` is for
 *  tests, which pin it so they read the same on every machine. */
export function setLocales(locales: Locales, base: number = SIZE_BASE): void {
  order = nameOrder(usable(locales.collate));
  formats = makeFormats(locales, base);
}

/** The date setting. Rows hold their date as text, so whoever builds rows
 *  builds them again when this changes. */
export function setDateStyle(style: DateStyle): void {
  dateStyle = style;
}

export function validDateStyle(v: unknown): DateStyle {
  return v === "iso" ? "iso" : "system";
}

/** A date as `style` writes it, for Preferences to show next to the choice. */
export function dateExample(style: DateStyle): string {
  return formats.date(new Date(2026, 10, 23, 14, 5).getTime(), style);
}

/** The shared name order, for a sort that keeps its rows' keys. */
export const names = (): NameOrder => order;

/** Compare two file names as every list in the app orders them. */
export const compareNames = (a: string, b: string): number => order.compare(a, b);

/** A folder's entries in the order every list shows them: folders first,
 *  then by name. `list_dir`'s own order is only a fixed one for a selection
 *  to index; the sidebar tree, Miller's outer columns, the folder picker
 *  and the folder preview sort with this, as the file pane's name sort does
 *  (viewRows.ts). */
export function inNameOrder<T extends { name: string; kind: string }>(entries: T[]): T[] {
  const keyed = entries.map(e => ({ e, folder: e.kind === "folder" ? 0 : 1, key: order.key(e.name) }));
  keyed.sort((a, b) => a.folder - b.folder || order.compareKeyed(a.e.name, a.key, b.e.name, b.key));
  return keyed.map(k => k.e);
}

/** "512 bytes", "5.2 kB", "1.4 GB": a size in the locale's digits and unit
 *  names. */
export const formatSize = (bytes: number): string => formats.size(bytes);

/** "5.2 MB (5,200,000 bytes)": the exact count too, once the size is
 *  rounded. */
export function formatSizeExact(bytes: number): string {
  const size = formats.size(bytes);
  return bytes < formats.base ? size : `${size} (${count(bytes, "byte")})`;
}

/** A whole number with the locale's grouping: "12,480". */
export const formatCount = (n: number): string => formats.count(n);

/** A file's date and time for a list column; "—" when unset. */
export const formatDate = (ms: number | null | undefined): string => formats.date(ms, dateStyle);

/** A date and time to the second, where there's room for it. */
export const formatDateLong = (ms: number | null | undefined): string => formats.dateLong(ms, dateStyle);

/** A day without a time, in numbers. */
export const formatDay = (ms: number): string => formats.day(ms, dateStyle);

/** The time of day to the second, for the status bar's clock. */
export const formatTime = (d: Date): string => formats.time(d, dateStyle);

/** The file list's date and size columns as CSS lengths, wide enough for
 *  what this locale's formats give. */
export const dateColumnWidth = (): string => formats.dateColumn(dateStyle);
export const sizeColumnWidth = (): string => formats.sizeColumn();

const EN_PLURAL = new Intl.PluralRules("en");

/** "1 item", "2 items", "1,204 items": the number in the locale's digits,
 *  the word in English like the rest of the app's text. `other` is the
 *  plural when it isn't `one` + "s". */
export function count(n: number, one: string, other: string = one + "s"): string {
  return `${formatCount(n)} ${EN_PLURAL.select(n) === "one" ? one : other}`;
}
