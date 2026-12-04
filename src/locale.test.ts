import { afterEach, describe, expect, it } from "vitest";
import {
  count, compareNames, dateColumnWidth, formatDate, formatSize, makeFormats, nameOrder,
  setDateStyle, setLocales, validDateStyle,
} from "./locale";

afterEach(() => {
  setLocales({ time: null });
  setDateStyle("system");
});

const sorted = (list: string[], locale = "en-US") => [...list].sort(nameOrder(locale).compare);

describe("nameOrder", () => {
  it("sorts numbers by value, not digit by digit", () => {
    expect(sorted(["file10.txt", "file2.txt", "file1.txt", "file01b.txt"]))
      .toEqual(["file1.txt", "file01b.txt", "file2.txt", "file10.txt"]);
  });

  it("ignores case and accents until names are otherwise equal", () => {
    expect(sorted(["Zebra", "apple", "Édouard", "eel", "banana"]))
      .toEqual(["apple", "banana", "Édouard", "eel", "Zebra"]);
  });

  it("gives names that differ only by case, accent or leading zeros one fixed order", () => {
    const names = ["a.txt", "A.txt", "á.txt", "a1", "a01", "a001"];
    const want = sorted(names);
    for (let i = 0; i < names.length; i++) {
      const turned = [...names.slice(i), ...names.slice(0, i)];
      expect(sorted(turned)).toEqual(want);
      expect(sorted(turned.reverse())).toEqual(want);
    }
    const o = nameOrder("en-US");
    expect(o.primary("a.txt", null, "A.TXT", null)).toBe(0);
    expect(o.compare("a.txt", "A.TXT")).not.toBe(0);
    expect(o.compare("same", "same")).toBe(0);
  });

  it("follows the locale: ä is an a in German and comes after z in Swedish", () => {
    expect(sorted(["z", "ä", "a"], "de-DE")).toEqual(["a", "ä", "z"]);
    expect(sorted(["z", "ä", "a"], "sv-SE")).toEqual(["a", "z", "ä"]);
  });

  it("keys plain ASCII names, and leaves the rest to the collator", () => {
    const o = nameOrder("en-US");
    expect(o.fast).toBe(true);
    expect(o.key("notes-2024.txt")).not.toBeNull();
    expect(o.key("café.txt")).toBeNull();
    expect(o.key("tab\there")).toBeNull();
    expect(o.key("9".repeat(80))).toBeNull();
    expect(o.key("a01")).toBe(o.key("a1"));
    expect(o.key("a.txt")).toBe(o.key("A.TXT"));
  });

  it("doesn't key names where a pair of letters sorts as one, or punctuation is ignored", () => {
    // "ch" comes after "h" in Czech, "aa" after "z" in Danish.
    for (const locale of ["cs-CZ", "da-DK", "hu-HU"]) expect(nameOrder(locale).fast, locale).toBe(false);
    expect(sorted(["cz", "ch", "h", "i"], "cs-CZ")).toEqual(["cz", "h", "ch", "i"]);
  });

  it("orders keyed names exactly as the collator orders them", () => {
    // A fixed pseudo-random run of awkward ASCII names, in several locales.
    const alphabet = "aAbBzZyYiI019 _-.,()[]~+#&'";
    let seed = 12345;
    const rand = (n: number) => {
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
      return seed % n;
    };
    const make = () => Array.from({ length: 1 + rand(7) }, () => alphabet[rand(alphabet.length)]).join("");
    for (const locale of ["en-US", "de-DE", "fr-FR", "sv-SE", "es-ES", "tr-TR", "lt-LT", "ja-JP", "ru-RU", "pl-PL"]) {
      const o = nameOrder(locale);
      expect(o.fast, locale).toBe(true);
      for (let i = 0; i < 4000; i++) {
        const a = make();
        const b = make();
        const keyed = Math.sign(o.compareKeyed(a, o.key(a), b, o.key(b)));
        const plain = Math.sign(o.compareKeyed(a, null, b, null));
        if (keyed !== plain) throw new Error(`${locale}: ${JSON.stringify(a)} vs ${JSON.stringify(b)}: key ${keyed}, collator ${plain}`);
      }
    }
  });

  it("compareNames follows the collation locale it was given", () => {
    setLocales({ collate: "sv-SE" });
    expect(["z", "ä"].sort(compareNames)).toEqual(["z", "ä"]);
    setLocales({ collate: "de-DE" });
    expect(["z", "ä"].sort(compareNames)).toEqual(["ä", "z"]);
    // A tag Intl won't take is Intl's default, not an error.
    setLocales({ collate: "not a locale" });
    expect(["b", "a"].sort(compareNames)).toEqual(["a", "b"]);
  });
});

describe("sizes", () => {
  // 1000 everywhere but on Windows, where it's 1024 as in Explorer.
  const en = makeFormats({ numeric: "en-US" }, 1000);
  const win = makeFormats({ numeric: "en-US" }, 1024);

  it("reads one way at every size", () => {
    expect(en.size(0)).toBe("0 bytes");
    expect(en.size(1)).toBe("1 byte");
    expect(en.size(999)).toBe("999 bytes");
    expect(en.size(1000)).toBe("1.0 kB");
    expect(en.size(5200)).toBe("5.2 kB");
    expect(en.size(52_000)).toBe("52.0 kB");
    expect(en.size(520_000)).toBe("520 kB");
    expect(en.size(1.5e9)).toBe("1.5 GB");
    expect(en.size(3e12)).toBe("3.0 TB");
  });

  it("means what its unit says: a kB is 1000 bytes, except on Windows", () => {
    // The same file, as GNOME Files and as Explorer show it.
    expect(en.size(5_452_595)).toBe("5.5 MB");
    expect(win.size(5_452_595)).toBe("5.2 MB");
    expect(en.size(1024)).toBe("1.0 kB");
    expect(en.size(1e9)).toBe("1.0 GB");
    expect(win.size(1e9)).toBe("954 MB");
    expect(en.base).toBe(1000);
    expect(win.base).toBe(1024);
  });

  it("counts in 1024s on Windows", () => {
    expect(win.size(1023)).toBe("1,023 bytes");
    expect(win.size(1024)).toBe("1.0 kB");
    expect(win.size(5.2 * 1024)).toBe("5.2 kB");
    expect(win.size(520 * 1024)).toBe("520 kB");
    expect(win.size(1.5 * 1024 ** 3)).toBe("1.5 GB");
    expect(win.size(3 * 1024 ** 4)).toBe("3.0 TB");
  });

  it("rounds before it picks the unit", () => {
    expect(en.size(99_960)).toBe("100 kB");
    expect(en.size(999_400)).toBe("999 kB");
    expect(en.size(999_600)).toBe("1.0 MB");
    expect(win.size(99.96 * 1024)).toBe("100 kB");
    expect(win.size(1023.4 * 1024)).toBe("1,023 kB");
    expect(win.size(1023.6 * 1024)).toBe("1.0 MB");
    // A rate can be a fraction of a byte.
    expect(en.size(512.4)).toBe("512 bytes");
    expect(en.size(999.6)).toBe("1.0 kB");
  });

  it("uses the locale's digits and unit names", () => {
    expect(makeFormats({ numeric: "de-DE" }, 1000).size(5200)).toBe("5,2 kB");
    expect(makeFormats({ numeric: "fr-FR" }, 1000).size(5.2e6)).toMatch(/^5,2\sMo$/);
    expect(makeFormats({ numeric: "de-DE" }, 1024).size(5.2 * 1024)).toBe("5,2 kB");
    expect(makeFormats({ numeric: "de-DE" }).count(12480)).toBe("12.480");
  });

  it("makes the size column as wide as the longest size of its multiple", () => {
    // "999 bytes" is 9 characters, "1,023 bytes" 11.
    expect(en.sizeColumn()).toBe("calc(9 * 7.2px * var(--fs-k, 1) + 20px)");
    expect(win.sizeColumn()).toBe("calc(11 * 7.2px * var(--fs-k, 1) + 20px)");
  });

  it("has a dash for what isn't a size", () => {
    expect(en.size(NaN)).toBe("—");
    expect(en.size(-1)).toBe("—");
  });
});

describe("dates", () => {
  const at = new Date(2026, 10, 23, 14, 5, 9).getTime();
  // Some ICU versions put a narrow no-break space before "PM".
  const plain = (s: string) => s.replace(/[\u{202F}\u{A0}]/gu, " ");

  it("follows the locale", () => {
    expect(plain(makeFormats({ time: "en-US" }).date(at, "system"))).toBe("11/23/2026, 2:05 PM");
    expect(makeFormats({ time: "de-DE" }).date(at, "system")).toBe("23.11.2026, 14:05");
    expect(makeFormats({ time: "en-GB" }).date(at, "system")).toBe("23/11/2026, 14:05");
    expect(makeFormats({ time: "sv-SE" }).date(at, "system")).toBe("2026-11-23 14:05");
    expect(makeFormats({ time: "ja-JP" }).date(at, "system")).toBe("2026/11/23 14:05");
  });

  it("is ISO when the system has no locale, and when the setting says so", () => {
    expect(makeFormats({ time: null }).date(at, "system")).toBe("2026-11-23 14:05");
    expect(makeFormats({ time: "en-US" }).date(at, "iso")).toBe("2026-11-23 14:05");
    expect(makeFormats({ time: "en-US" }).dateLong(at, "iso")).toBe("2026-11-23 14:05:09");
    expect(makeFormats({ time: "en-US" }).day(at, "iso")).toBe("2026-11-23");
    expect(makeFormats({ time: "en-US" }).time(new Date(at), "iso")).toBe("14:05:09");
    expect(makeFormats({ time: "de-DE" }).day(at, "system")).toBe("23.11.2026");
  });

  it("falls back to Intl's default for a tag Intl won't take", () => {
    const f = makeFormats({ time: "xx-not-a-locale-" });
    expect(f.date(at, "system")).toBe(new Intl.DateTimeFormat(undefined, {
      year: "numeric", month: "2-digit", day: "2-digit", hour: "numeric", minute: "2-digit",
    }).format(at));
  });

  it("has a dash for no date", () => {
    expect(makeFormats({ time: "en-US" }).date(0, "system")).toBe("—");
    expect(makeFormats({ time: "en-US" }).date(null, "system")).toBe("—");
  });

  it("the shared formatter follows setLocales and setDateStyle", () => {
    expect(formatDate(at)).toBe("2026-11-23 14:05");
    setLocales({ time: "de-DE", numeric: "de-DE" });
    expect(formatDate(at)).toBe("23.11.2026, 14:05");
    expect(formatSize(1536)).toBe("1,5 kB");
    setDateStyle("iso");
    expect(formatDate(at)).toBe("2026-11-23 14:05");
  });

  it("reads the setting loosely", () => {
    expect(validDateStyle("iso")).toBe("iso");
    expect(validDateStyle("system")).toBe("system");
    expect(validDateStyle(undefined)).toBe("system");
    expect(validDateStyle(3)).toBe("system");
  });
});

describe("column widths", () => {
  const chars = (w: string) => Number(/^calc\((\d+) \*/.exec(w)![1]);

  it("keeps the ISO date's width at the column's old 120px", () => {
    expect(makeFormats({ time: null }).dateColumn("system")).toBe("calc(16 * 6.6px * var(--fs-k, 1) + 14px)");
    expect(dateColumnWidth()).toBe("calc(16 * 6.6px * var(--fs-k, 1) + 14px)");
  });

  it("fits the longest date of common locales", () => {
    // 12-hour locales with a day period are the long ones.
    for (const locale of ["en-US", "en-GB", "de-DE", "fr-FR", "es-ES", "it-IT", "pt-BR", "nl-NL", "pl-PL", "ru-RU",
      "sv-SE", "ja-JP", "zh-CN", "ko-KR", "hi-IN", "ar-EG", "tr-TR", "en-CA", "en-AU", "bg-BG"]) {
      const f = makeFormats({ time: locale });
      const n = chars(f.dateColumn("system"));
      for (let month = 0; month < 12; month++) {
        for (const hour of [0, 9, 12, 23]) {
          const text = f.date(new Date(2026, month, 28, hour, 58).getTime(), "system");
          // Marks that draw nothing don't count; CJK counts double, which
          // the width already allows for.
          const drawn = [...text].filter(ch => !/[\p{Mn}\p{Cf}]/u.test(ch)).length;
          expect(drawn, `${locale}: ${text}`).toBeLessThanOrEqual(n);
        }
      }
    }
    expect(chars(makeFormats({ time: "en-US" }).dateColumn("system"))).toBe(20);
    expect(chars(makeFormats({ time: "en-US" }).dateColumn("iso"))).toBe(16);
  });

  it("fits the longest size", () => {
    expect(makeFormats({ numeric: "en-US" }, 1024).sizeColumn()).toBe("calc(11 * 7.2px * var(--fs-k, 1) + 20px)");
    const fr = makeFormats({ numeric: "fr-FR" }, 1024);
    expect(chars(fr.sizeColumn())).toBeGreaterThanOrEqual([...fr.size(1023)].length);
  });
});

describe("count", () => {
  it("says one item and many items", () => {
    setLocales({ numeric: "en-US", time: null });
    expect(count(0, "item")).toBe("0 items");
    expect(count(1, "item")).toBe("1 item");
    expect(count(2, "item")).toBe("2 items");
    expect(count(1204, "item")).toBe("1,204 items");
    expect(count(1, "match", "matches")).toBe("1 match");
    expect(count(3, "match", "matches")).toBe("3 matches");
  });
});
