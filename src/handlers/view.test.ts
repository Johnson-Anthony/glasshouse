import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MENUS } from "../data";
import { DISPLAY_MODES, DISPLAY_MODE_DEFAULT, displayModeOf, slugify } from "./view";

describe("displayModeOf", () => {
  it("keeps a mode the menu has", () => {
    for (const mode of DISPLAY_MODES) expect(displayModeOf(mode)).toBe(mode);
  });

  it("opens a mode saved under an old name as what it became", () => {
    // Grid never had thumbnails; Tree Flat was only denser rows.
    expect(displayModeOf("Grid (thumbs)")).toBe("Grid");
    expect(displayModeOf("Tree Flat")).toBe("Compact List");
  });

  it("falls back to the default for nothing saved, or a name it doesn't know", () => {
    expect(displayModeOf(null)).toBe(DISPLAY_MODE_DEFAULT);
    expect(displayModeOf("")).toBe(DISPLAY_MODE_DEFAULT);
    expect(displayModeOf("Thumbnails")).toBe(DISPLAY_MODE_DEFAULT);
  });
});

describe("the display modes", () => {
  const menu = MENUS.View.find(it => it.kind === "sub" && it.label === "Display Mode");
  const inMenu = menu?.kind === "sub" ? menu.children.flatMap(it => (it.kind === "item" ? [it.label] : [])) : [];

  it("are the View → Display Mode items, each with a case in the handler", () => {
    expect(inMenu).toEqual([...DISPLAY_MODES]);
    const src = readFileSync(new URL("./view.ts", import.meta.url), "utf8");
    for (const mode of DISPLAY_MODES) expect(src, mode).toContain(`case "${mode}":`);
  });

  it("have no CSS left for the modes that were cut", () => {
    const css = readFileSync(new URL("../styles/app.css", import.meta.url), "utf8");
    const slugs = new Set([...css.matchAll(/\[data-display-mode="([^"]+)"\]/g)].map(m => m[1]));
    expect([...slugs].filter(s => !DISPLAY_MODES.map(slugify).includes(s))).toEqual([]);
  });
});
