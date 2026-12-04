// @vitest-environment happy-dom
// The file pane's windowed list in a DOM: which rows are rendered, keyboard
// focus scrolling, and the marquee. happy-dom has no layout, so the rows
// container's size and the row height are stubbed below; every
// getBoundingClientRect is zero, so client coordinates are pane coordinates.
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { FilePane, type ContextKind } from "./components";
import type { FileRow } from "./data";
import { remapIndexes } from "./listing";
import { OVERSCAN } from "./paneWindow";
import { gitChord } from "./keymap";
import type { MenuAnchor } from "./menuNav";
import { LOOK_APPLIED } from "./look";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Each file row works out its icon type once per render: a count of rows
// rendered.
const typeCalls = vi.hoisted(() => ({ n: 0 }));
vi.mock("./fileTypes", async importOriginal => {
  const real = await importOriginal<typeof import("./fileTypes")>();
  return { ...real, fileType: (...a: Parameters<typeof real.fileType>) => { typeCalls.n++; return real.fileType(...a); } };
});

type Row = FileRow & { entry: { path: string } };
const row = (name: string, kind: FileRow["kind"] = "text"): Row => ({
  name, ext: "", kind, size: "", date: "", tag: null, git: null, hidden: false, link: false,
  entry: { path: "/w/" + name },
});
// f0000 … f0999: name order is index order.
const make = (n: number) => Array.from({ length: n }, (_, i) => row("f" + String(i).padStart(4, "0")));
const pathOf = (r: Row) => r.entry.path;

// Ten rows of 26px fill the 260px viewport.
const ROW_H = 26, VIEW_H = 260;
let rowH = ROW_H;
const stubs: Array<[string, PropertyDescriptor | undefined]> = [];
beforeAll(() => {
  const stub = (prop: string, get: (el: HTMLElement) => number) => {
    stubs.push([prop, Object.getOwnPropertyDescriptor(HTMLElement.prototype, prop)]);
    Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return get(this as HTMLElement); } });
  };
  stub("clientHeight", el => (el.classList.contains("rows") ? VIEW_H : 0));
  stub("clientWidth", el => (el.classList.contains("rows") ? 400 : 0));
  stub("offsetHeight", el => (el.classList.contains("row") ? rowH : 0));
});
afterAll(() => {
  for (const [prop, d] of stubs) if (d) Object.defineProperty(HTMLElement.prototype, prop, d);
});

interface S { files: Row[]; selected: number[]; focus: number; anchor: number; tick: number; paneFocused?: boolean }
let set: (f: (s: S) => S) => void;
let current: () => S;
let onContext: (e: MenuAnchor, kind: ContextKind, rowIndex?: number) => void = () => {};
let opened: number[] = [];
function Host({ files }: { files: Row[] }) {
  const [s, setS] = useState<S>({ files, selected: [], focus: 0, anchor: 0, tick: 0 });
  set = setS;
  current = () => s;
  return (
    <FilePane files={s.files} selected={s.selected} setSelected={sel => setS(p => ({ ...p, selected: sel }))}
      focusIndex={s.focus} setFocusIndex={i => setS(p => ({ ...p, focus: i }))}
      anchorIndex={s.anchor} setAnchorIndex={i => setS(p => ({ ...p, anchor: i }))}
      paneFocused={s.paneFocused ?? true} setPaneFocused={() => {}} sortKey="name" sortDir="asc"
      onSortChange={() => {}} onContext={(e, kind, i) => onContext(e, kind, i)} onOpen={i => opened.push(i)} />
  );
}

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  rowH = ROW_H;
  onContext = () => {};
  opened = [];
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

const mount = (files: Row[]) => act(() => root.render(<Host files={files} />));
const rowsEl = () => host.querySelector<HTMLDivElement>(".rows")!;
const rendered = () => [...host.querySelectorAll<HTMLElement>(".row")].map(r => Number(r.dataset.orig));
const spacers = () => [...host.querySelectorAll<HTMLElement>(".rows-spacer")].map(s => s.style.height);
const scrollTo = (top: number) => act(() => {
  rowsEl().scrollTop = top;
  rowsEl().dispatchEvent(new Event("scroll"));
});
const key = (k: string, mods: KeyboardEventInit = {}) => act(() => {
  host.querySelector(".pane")!.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...mods }));
});
const range = (a: number, b: number) => Array.from({ length: b - a }, (_, i) => a + i);

describe("windowed file list", () => {
  it("renders the rows in view plus overscan, with a spacer for the rest", () => {
    mount(make(1000));
    expect(rendered()).toEqual(range(0, 10 + OVERSCAN));
    expect(spacers()).toEqual([`${(1000 - 10 - OVERSCAN) * ROW_H}px`]);
  });

  it("follows the scroll, starting on an even row so the striping stays put", () => {
    mount(make(1000));
    scrollTo(101 * ROW_H);
    const shown = rendered();
    expect(shown[0]).toBe(80);
    // Rows 101-110 are in view, then the overscan.
    expect(shown.at(-1)).toBe(110 + OVERSCAN);
    expect(spacers()[0]).toBe(`${80 * ROW_H}px`);
  });

  it("shows a folder that shrank while scrolled down from its first row", () => {
    // Screenshot Auto-sort moved most of a folder's files out while the list
    // was scrolled down and the keyboard focus was elsewhere (in a menu, the
    // sidebar, the other pane), so nothing scrolled a focused row into view.
    // The browser shows the shorter list from the top and may send no scroll
    // event; the last rows were drawn under a blank gap.
    mount(make(1000));
    scrollTo(500 * ROW_H);
    expect(rendered()[0]).toBeGreaterThan(400);
    act(() => set(s => ({ ...s, paneFocused: false })));
    act(() => set(s => ({ ...s, files: make(4) })));
    expect(rendered()).toEqual([0, 1, 2, 3]);
    expect(spacers()).toEqual([]);
  });

  it("uses the row height it measures, which follows density and display mode", () => {
    rowH = 18;
    mount(make(1000));
    expect(rendered().length).toBe(Math.ceil(VIEW_H / 18) + OVERSCAN);
    expect(spacers()[0]).toBe(`${(1000 - rendered().length) * 18}px`);
  });

  it("renders every row in the card modes, which wrap rows into columns", () => {
    const real = window.getComputedStyle.bind(window);
    vi.spyOn(window, "getComputedStyle").mockImplementation(el =>
      (el as HTMLElement).classList.contains("rows") ? ({ display: "grid" } as CSSStyleDeclaration) : real(el));
    mount(make(300));
    expect(rendered()).toEqual(range(0, 300));
    expect(spacers()).toEqual([]);
  });

  it("scrolls End's row into view and renders it, and Home's", () => {
    mount(make(1000));
    key("End");
    expect(current().focus).toBe(999);
    expect(rowsEl().scrollTop).toBe(1000 * ROW_H - VIEW_H);
    expect(rendered()).toContain(999);
    expect(host.querySelector('.row[data-orig="999"]')!.classList).toContain("focused");
    key("Home");
    expect(rowsEl().scrollTop).toBe(0);
    expect(rendered()[0]).toBe(0);
  });

  it("doesn't scroll back to the focused row when the pane re-renders", () => {
    mount(make(1000));
    scrollTo(500 * ROW_H);
    act(() => set(p => ({ ...p, selected: [3], tick: p.tick + 1 })));
    expect(rowsEl().scrollTop).toBe(500 * ROW_H);
    expect(rendered()).toContain(500);
  });
});

describe("the look", () => {
  it("re-renders no row when the pane re-renders for something else, such as a theme switch", () => {
    mount(make(100));
    typeCalls.n = 0;
    act(() => {
      document.documentElement.setAttribute("data-theme", "nord");
      window.dispatchEvent(new Event(LOOK_APPLIED));
      set(p => ({ ...p, tick: p.tick + 1 }));
    });
    expect(typeCalls.n).toBe(0);
    act(() => set(p => ({ ...p, selected: [3] })));
    expect(typeCalls.n).toBe(1);
  });

  it("measures the row height again when the look changes it", () => {
    mount(make(1000));
    expect(rendered().length).toBe(10 + OVERSCAN);
    rowH = 52;
    act(() => { window.dispatchEvent(new Event(LOOK_APPLIED)); });
    expect(rendered().length).toBe(5 + OVERSCAN);
  });

  it("gives each row its icon type and git status for the CSS", () => {
    mount([{ ...row("main.rs", "code"), ext: "rs", git: "M" }, row("src", "folder")]);
    const a = host.querySelector<HTMLElement>('.row[data-orig="0"]')!;
    const b = host.querySelector<HTMLElement>('.row[data-orig="1"]')!;
    expect([a.dataset.ft, b.dataset.ft]).toEqual(["rs", "folder"]);
    expect(b.dataset.git).toBeUndefined();
    expect(a.dataset.git).toBe("M");
  });
});

describe("marquee in the windowed list", () => {
  const down = (y: number, opts: MouseEventInit = {}) => act(() => {
    rowsEl().dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0, clientX: 100, clientY: y, ...opts }));
  });
  const move = (y: number) => act(() => {
    window.dispatchEvent(new MouseEvent("mousemove", { clientX: 150, clientY: y }));
  });
  const up = () => act(() => { window.dispatchEvent(new MouseEvent("mouseup")); });

  it("selects the rows the box covers, from their positions", () => {
    mount(make(1000));
    down(30);
    move(100);
    expect(current().selected).toEqual([1, 2, 3]);
    up();
    expect(host.querySelector(".marquee")).toBeNull();
  });

  it("counts the scrolled-off rows above the viewport", () => {
    mount(make(1000));
    scrollTo(200 * ROW_H);
    down(5);
    move(-3 * ROW_H);
    // From row 200 up past the viewport's top edge, to row 197.
    expect(current().selected).toEqual([197, 198, 199, 200]);
    up();
  });

  it("keeps a shift-marquee's starting selection on the same files when the folder re-lists", () => {
    const files = make(100);
    mount(files);
    act(() => set(p => ({ ...p, selected: [5] })));
    down(900, { shiftKey: true });
    // Mid-drag, a file appears before the others, and the listing moves the
    // selection with it: f0005 is now index 6.
    const next = [row("a-new"), ...files];
    act(() => set(p => ({ ...p, files: next, selected: remapIndexes(p.files, next, p.selected, pathOf) })));
    move(920);
    // The box covers positions 34 and 35 and adds them to f0005. Without the
    // remap, index 5 (now f0004) would have been added instead.
    expect(current().selected.map(i => next[i].name).sort()).toEqual(["f0005", next[34].name, next[35].name].sort());
    up();
  });
});


describe("type-ahead", () => {
  const names = ["alpha", "apple", "Banana", "beta", "bet", "cherry", "date"];
  const files = () => names.map(n => row(n));
  const focusName = () => names[current().focus];
  let now = 10_000;
  beforeEach(() => { now += 10_000; vi.spyOn(Date, "now").mockImplementation(() => now); });
  const typeKeys = (text: string, gap = 100) => {
    for (const ch of text) { key(ch); now += gap; }
  };

  it("jumps to the next name starting with a letter, and selects only it", () => {
    mount(files());
    typeKeys("b");
    expect(focusName()).toBe("Banana");
    expect(current().selected).toEqual([2]);
    expect(current().anchor).toBe(2);
  });

  it("adds letters typed quickly into one prefix", () => {
    mount(files());
    // Sorted by name, "bet" comes before "beta".
    typeKeys("bet");
    expect(focusName()).toBe("bet");
    now += 2000;
    typeKeys("beta");
    expect(focusName()).toBe("beta");
    now += 2000;
    typeKeys("ch");
    expect(focusName()).toBe("cherry");
  });

  it("cycles through the names with a letter typed again and again", () => {
    mount(files());
    typeKeys("b");
    typeKeys("b");
    expect(focusName()).toBe("bet");
    typeKeys("b");
    expect(focusName()).toBe("beta");
    typeKeys("b");
    expect(focusName()).toBe("Banana");
  });

  it("starts over after a pause", () => {
    mount(files());
    typeKeys("d", 1500);
    typeKeys("a");
    expect(focusName()).toBe("alpha");
  });

  it("stays put when nothing matches", () => {
    mount(files());
    typeKeys("c");
    typeKeys("x");
    expect(focusName()).toBe("cherry");
  });

  it("leaves /, *, Space and modified keys to the keymap", () => {
    mount([row("/x"), row("*y"), row(" z"), row("a"), row("b")]);
    act(() => set(p => ({ ...p, focus: 4, selected: [4] })));
    for (const k of ["/", "*", " "]) {
      key(k);
      expect(current().focus).toBe(4);
    }
    key("a", { ctrlKey: true });
    key("a", { altKey: true });
    key("a", { metaKey: true });
    expect(current().focus).toBe(4);
  });

  it("opens the focused row on Enter, and leaves Alt+Enter to the keymap's Properties", () => {
    mount(make(3));
    act(() => set(p => ({ ...p, focus: 1, selected: [1] })));
    const alt = new KeyboardEvent("keydown", { key: "Enter", altKey: true, bubbles: true, cancelable: true });
    act(() => { host.querySelector(".pane")!.dispatchEvent(alt); });
    expect(opened).toEqual([]);
    expect(alt.defaultPrevented).toBe(false);
    key("Enter");
    expect(opened).toEqual([1]);
  });

  it("takes Space inside a name, so Quick Look doesn't open mid-word", () => {
    mount([row("my file"), row("my notes"), row("myth")]);
    act(() => set(p => ({ ...p, focus: 2 })));
    const space = new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true });
    typeKeys("my");
    act(() => { host.querySelector(".pane")!.dispatchEvent(space); });
    expect(space.defaultPrevented).toBe(true);
    typeKeys("n");
    expect(current().focus).toBe(1);
  });

  it("leaves every key to App while a Ctrl+G chord waits for its second", () => {
    mount(files());
    gitChord.at = now;
    try {
      typeKeys("b");
      key("ArrowDown");
      expect(current().focus).toBe(0);
    } finally {
      gitChord.at = 0;
    }
    typeKeys("b");
    expect(focusName()).toBe("Banana");
  });
});

describe("Menu key and Shift+F10", () => {
  const calls: Array<{ at: MenuAnchor; kind: ContextKind }> = [];
  beforeEach(() => {
    calls.length = 0;
    onContext = (at, kind) => calls.push({ at, kind });
  });

  it("opens the selection's menu under the focused row, scrolled into view", () => {
    mount(make(1000));
    act(() => set(p => ({ ...p, focus: 500, selected: [500] })));
    scrollTo(0);
    key("ContextMenu");
    expect(calls).toHaveLength(1);
    expect(calls[0].kind).toBe("file");
    expect(calls[0].at.keyboard).toBe(true);
    // Row 500 is now the last row in view; the menu opens under it.
    expect(rowsEl().scrollTop).toBe(501 * ROW_H - VIEW_H);
    expect(calls[0].at.clientY).toBe(VIEW_H);
    expect(rendered()).toContain(500);
  });

  it("opens the empty-pane menu when nothing is selected, also in an empty folder", () => {
    mount(make(20));
    key("F10", { shiftKey: true });
    expect(calls.map(c => c.kind)).toEqual(["empty"]);
    mount([]);
    key("ContextMenu");
    expect(calls.map(c => c.kind)).toEqual(["empty", "empty"]);
  });

  it("is only Shift+F10, not F10 alone (the menubar's)", () => {
    mount(make(20));
    key("F10");
    expect(calls).toEqual([]);
  });
});
