import { describe, expect, it } from "vitest";
import { controlLabel, controlTitle, defused, hasBidiControls, nameParts, shownName } from "./bidi";

// Controls are built from their code points, so none sits in this file.
const ch = (code: number) => String.fromCodePoint(code);
const RLO = ch(0x202E), PDF = ch(0x202C), LRI = ch(0x2066), RLI = ch(0x2067), FSI = ch(0x2068), PDI = ch(0x2069);
const RLM = ch(0x200F);
const SPOOF = `invoice${RLO}txt.exe`;
// "shalom" in Hebrew and "file" in Arabic, by code point.
const HEBREW = [0x5E9, 0x5DC, 0x5D5, 0x5DD].map(ch).join("") + ".txt";
const ARABIC = [0x645, 0x644, 0x641].map(ch).join("") + ".pdf";

describe("direction controls in a name", () => {
  it("finds embeddings, overrides and isolates, and not the plain direction marks", () => {
    for (const code of [0x202A, 0x202B, 0x202C, 0x202D, 0x202E, 0x2066, 0x2067, 0x2068, 0x2069]) {
      expect(hasBidiControls(`a${ch(code)}b`), controlLabel(ch(code))).toBe(true);
    }
    // Right-to-left names use these, and they can't reverse Latin text.
    for (const code of [0x200E, 0x200F, 0x061C]) expect(hasBidiControls(`a${ch(code)}b`), controlLabel(ch(code))).toBe(false);
    expect(hasBidiControls("notes.txt")).toBe(false);
    expect(hasBidiControls(HEBREW)).toBe(false);
  });

  it("labels a control by its code point", () => {
    expect(controlLabel(RLO)).toBe("U+202E");
    expect(controlLabel(LRI)).toBe("U+2066");
    expect(controlTitle(RLO)).toContain("U+202E, right-to-left override");
    expect(controlTitle(PDI)).toContain("U+2069, pop directional isolate");
  });

  it("cuts a name at its controls", () => {
    expect(nameParts(SPOOF)).toEqual([{ text: "invoice" }, { control: RLO }, { text: "txt.exe" }]);
    expect(nameParts(`${RLO}a${PDF}`)).toEqual([{ control: RLO }, { text: "a" }, { control: PDF }]);
    expect(nameParts("plain")).toEqual([{ text: "plain" }]);
    expect(nameParts("")).toEqual([]);
    // Every character is in exactly one part.
    const joined = nameParts(SPOOF).map(p => ("text" in p ? p.text : p.control)).join("");
    expect(joined).toBe(SPOOF);
  });
});

describe("shownName", () => {
  it("leaves an ordinary name as it is", () => {
    for (const name of ["notes.txt", "Gamma notes.md", "résumé.pdf", "写真.jpg", "a (copy).txt", "naïve—dash….md", ""]) {
      expect(shownName(name)).toBe(name);
    }
  });

  it("writes a direction control out and isolates the name", () => {
    expect(shownName(SPOOF)).toBe(`${FSI}invoice[U+202E]txt.exe${PDI}`);
    // The name's own isolates can't close the one put round it.
    expect(shownName(`a${PDI}${RLO}b`)).toBe(`${FSI}a[U+2069][U+202E]b${PDI}`);
  });

  it("isolates a right-to-left name, and keeps its marks", () => {
    expect(shownName(HEBREW)).toBe(FSI + HEBREW + PDI);
    expect(shownName(ARABIC)).toBe(FSI + ARABIC + PDI);
    expect(shownName(`a${RLM}b`)).toBe(`${FSI}a${RLM}b${PDI}`);
  });

  it("leaves no control that could reorder the sentence", () => {
    const sentence = `Delete "${shownName(SPOOF)}"?`;
    for (const code of [0x202A, 0x202B, 0x202C, 0x202D, 0x202E, 0x2066, 0x2067]) expect(sentence.includes(ch(code))).toBe(false);
    expect(sentence).toBe(`Delete "${FSI}invoice[U+202E]txt.exe${PDI}"?`);
  });
});

describe("defused", () => {
  it("writes out the controls a raw name could bring, and keeps shownName's isolates", () => {
    expect(defused(`Shred ${SPOOF}?`)).toBe("Shred invoice[U+202E]txt.exe?");
    expect(defused(`a${LRI}b${RLI}c${ch(0x202A)}d`)).toBe("a[U+2066]b[U+2067]c[U+202A]d");
    const shown = `rename "${shownName(HEBREW)}" to:`;
    expect(defused(shown)).toBe(shown);
    expect(defused("plain text\nin two lines")).toBe("plain text\nin two lines");
  });
});
