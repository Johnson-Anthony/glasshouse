import { describe, expect, it } from "vitest";
import { gridMove, gridShape, isGridKey, type CardBox, type GridKey, type GridShape } from "./gridKeys";

// 10 cards, 4 to a row:
//   0 1 2 3
//   4 5 6 7
//   8 9
const four: GridShape = { cols: 4, pageRows: 2, rtl: false };
const go = (key: GridKey, pos: number, count = 10, shape = four) => gridMove(key, pos, count, shape);

describe("gridMove", () => {
  it("steps Left and Right through the files in reading order, on to the next row", () => {
    expect(go("ArrowRight", 0)).toBe(1);
    expect(go("ArrowRight", 3)).toBe(4);
    expect(go("ArrowLeft", 4)).toBe(3);
    expect(go("ArrowLeft", 9)).toBe(8);
    // And stops at the ends.
    expect(go("ArrowLeft", 0)).toBe(0);
    expect(go("ArrowRight", 9)).toBe(9);
  });

  it("moves Up and Down by the columns laid out, staying in its column", () => {
    expect(go("ArrowDown", 1)).toBe(5);
    expect(go("ArrowDown", 5)).toBe(9);
    expect(go("ArrowUp", 9)).toBe(5);
    expect(go("ArrowUp", 6)).toBe(2);
    // The same files at another width are other columns.
    expect(go("ArrowDown", 1, 10, { ...four, cols: 3 })).toBe(4);
    expect(go("ArrowDown", 1, 10, { ...four, cols: 5 })).toBe(6);
  });

  it("stops at the first and last rows", () => {
    for (const pos of [0, 1, 2, 3]) expect(go("ArrowUp", pos), `up from ${pos}`).toBe(pos);
    for (const pos of [8, 9]) expect(go("ArrowDown", pos), `down from ${pos}`).toBe(pos);
  });

  it("goes Down to the last file from above the gap in a short last row", () => {
    // Under 6 and 7 there's no card.
    expect(go("ArrowDown", 6)).toBe(9);
    expect(go("ArrowDown", 7)).toBe(9);
    // A full last row has no gap.
    expect(go("ArrowDown", 7, 12)).toBe(11);
    expect(go("ArrowDown", 11, 12)).toBe(11);
  });

  it("Home and End are the first and last file", () => {
    expect(go("Home", 6)).toBe(0);
    expect(go("End", 1)).toBe(9);
  });

  it("pages by the rows that fit, staying in its column, and stops at the ends", () => {
    const tall = 30;
    expect(go("PageDown", 1, tall)).toBe(9);
    expect(go("PageDown", 9, tall)).toBe(17);
    expect(go("PageUp", 17, tall)).toBe(9);
    expect(go("PageUp", 5, tall)).toBe(1);
    expect(go("PageUp", 2, tall)).toBe(2);
    // Past the end: the last row in its column, or the last file where the
    // last row is short (28 and 29 are its only cards).
    expect(go("PageDown", 25, tall)).toBe(29);
    expect(go("PageDown", 20, tall, { ...four, pageRows: 5 })).toBe(28);
    expect(go("PageDown", 23, tall, { ...four, pageRows: 5 })).toBe(29);
  });

  it("is a plain list with one column", () => {
    const one: GridShape = { cols: 1, pageRows: 3, rtl: false };
    expect(go("ArrowDown", 2, 10, one)).toBe(3);
    expect(go("ArrowUp", 2, 10, one)).toBe(1);
    expect(go("ArrowRight", 2, 10, one)).toBe(3);
    expect(go("PageDown", 2, 10, one)).toBe(5);
    expect(go("PageDown", 8, 10, one)).toBe(9);
  });

  it("moves to the card drawn on that side when the cards run right to left", () => {
    const rtl = { ...four, rtl: true };
    expect(go("ArrowLeft", 0, 10, rtl)).toBe(1);
    expect(go("ArrowRight", 1, 10, rtl)).toBe(0);
    expect(go("ArrowRight", 0, 10, rtl)).toBe(0);
    // Up and Down are the same.
    expect(go("ArrowDown", 1, 10, rtl)).toBe(5);
  });

  it("never leaves the list, whatever it's given", () => {
    expect(go("ArrowDown", 0, 0)).toBe(0);
    expect(go("ArrowRight", 0, 1)).toBe(0);
    expect(go("ArrowDown", 99)).toBe(9);
    expect(go("ArrowUp", -5)).toBe(0);
    expect(go("ArrowDown", 2, 10, { cols: 0, pageRows: 0, rtl: false })).toBe(3);
    expect(go("PageDown", 2, 10, { cols: 2.9, pageRows: 0, rtl: false })).toBe(4);
  });
});

describe("gridShape", () => {
  const box = (i: number, cols: number, pitch = 126, rtl = false): CardBox => ({
    offsetTop: 8 + Math.floor(i / cols) * pitch,
    offsetLeft: rtl ? 600 - (i % cols) * 146 : 8 + (i % cols) * 146,
    offsetHeight: 120,
  });
  const cards = (n: number, cols: number, pitch?: number, rtl?: boolean) => Array.from({ length: n }, (_, i) => box(i, cols, pitch, rtl));

  it("counts the cards in the first row", () => {
    expect(gridShape(cards(10, 4), 400).cols).toBe(4);
    expect(gridShape(cards(10, 2), 400).cols).toBe(2);
    expect(gridShape(cards(10, 1), 400).cols).toBe(1);
  });

  it("takes one short row as all the columns there are", () => {
    expect(gridShape(cards(3, 6), 400)).toEqual({ cols: 3, pageRows: 3, rtl: false });
  });

  it("pages by the rows that fit the view, gap included, and by one at least", () => {
    expect(gridShape(cards(40, 4, 126), 400).pageRows).toBe(3);
    expect(gridShape(cards(40, 4, 62), 400).pageRows).toBe(6);
    expect(gridShape(cards(40, 4, 126), 90).pageRows).toBe(1);
    expect(gridShape(cards(40, 4, 126), 0).pageRows).toBe(1);
  });

  it("sees cards that run right to left", () => {
    expect(gridShape(cards(10, 4, 126, true), 400).rtl).toBe(true);
    expect(gridShape(cards(10, 4), 400).rtl).toBe(false);
    expect(gridShape(cards(10, 1, 126, true), 400).rtl).toBe(false);
  });

  it("has an answer for an empty folder", () => {
    expect(gridShape([], 400)).toEqual({ cols: 1, pageRows: 1, rtl: false });
  });
});

describe("isGridKey", () => {
  it("is the arrows, Home, End and the page keys", () => {
    for (const k of ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"]) expect(isGridKey(k), k).toBe(true);
    for (const k of ["Enter", " ", "a", "Escape", "Tab"]) expect(isGridKey(k), k).toBe(false);
  });
});
