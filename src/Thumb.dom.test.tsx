// @vitest-environment happy-dom
// Thumbnails in the file pane: only cards in view ask, a card that leaves
// takes its request back and drops its picture, the setting re-renders the
// pictures and not the rows, a private tab writes nothing, and the list
// modes have none. happy-dom has no layout or IntersectionObserver: the
// card mode is stubbed as in FilePane.dom.test.tsx, and the observer is a
// fake the test drives.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as api from "./api";
import { FilePane } from "./components";
import type { FileRow } from "./data";
import { resetThumbs, setThumbSetting } from "./thumbs";

vi.mock("./api", async importOriginal => {
  const real = await importOriginal<typeof import("./api")>();
  return { ...real, thumbnail: vi.fn(), thumbnailCancel: vi.fn() };
});

const typeCalls = vi.hoisted(() => ({ n: 0 }));
vi.mock("./fileTypes", async importOriginal => {
  const real = await importOriginal<typeof import("./fileTypes")>();
  return { ...real, fileType: (...a: Parameters<typeof real.fileType>) => { typeCalls.n++; return real.fileType(...a); } };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** The fake observer: what each one watches, and a way to say what's in view. */
class FakeIO {
  static all: FakeIO[] = [];
  watched = new Set<Element>();
  constructor(private cb: IntersectionObserverCallback) { FakeIO.all.push(this); }
  observe(el: Element) { this.watched.add(el); }
  unobserve(el: Element) { this.watched.delete(el); }
  disconnect() { this.watched.clear(); }
  static say(els: Element[], inView: boolean) {
    for (const io of FakeIO.all) {
      const mine = els.filter(e => io.watched.has(e));
      if (mine.length) io.cb(mine.map(target => ({ target, isIntersecting: inView }) as IntersectionObserverEntry), io as unknown as IntersectionObserver);
    }
  }
  static watching() { return FakeIO.all.reduce((n, io) => n + io.watched.size, 0); }
}

type Row = FileRow & { entry: api.FileEntry };
const pic = (name: string): Row => {
  const ext = name.slice(name.lastIndexOf(".") + 1);
  return {
    name: name.replace(/\.[^.]+$/, ""), ext, kind: "img", size: "", date: "", tag: null, git: null, hidden: false, link: false,
    entry: { name, path: "/p/" + name, kind: "img", size: 100, modified_ms: 5, hidden: false, ext, is_symlink: false, lossy: false, git: null },
  };
};

let host: HTMLDivElement;
let root: Root;
let pending: Map<string, (u: string | null) => void>;
let card = true;

beforeEach(() => {
  resetThumbs();
  FakeIO.all = [];
  (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver = FakeIO;
  pending = new Map();
  vi.mocked(api.thumbnail).mockReset().mockImplementation(path => new Promise(res => pending.set(path, res)));
  vi.mocked(api.thumbnailCancel).mockReset().mockResolvedValue(undefined);
  card = true;
  const real = window.getComputedStyle.bind(window);
  vi.spyOn(window, "getComputedStyle").mockImplementation(el =>
    (el as HTMLElement).classList.contains("rows") ? ({ display: card ? "grid" : "block" } as CSSStyleDeclaration) : real(el));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  resetThumbs();
});

const mount = (files: Row[], privateTab = false) => act(() => {
  root.render(
    <FilePane files={files} selected={[]} setSelected={() => {}} focusIndex={0} setFocusIndex={() => {}}
      anchorIndex={0} setAnchorIndex={() => {}} paneFocused={false} setPaneFocused={() => {}}
      sortKey="name" sortDir="asc" onSortChange={() => {}} onContext={() => {}} privateTab={privateTab} />,
  );
});
const cardOf = (name: string) => host.querySelector<HTMLElement>(`.row[data-orig="${Number(name.split(".")[0])}"]`)!;
const asked = () => vi.mocked(api.thumbnail).mock.calls.map(c => c[0]);
const answer = async (name: string, url: string | null) => {
  await act(async () => {
    pending.get("/p/" + name)!(url);
    await Promise.resolve();
  });
};
const files = (n: number) => Array.from({ length: n }, (_, i) => pic(`${i}.png`));

describe("thumbnails in the card modes", () => {
  it("ask only for cards in view, and show the picture in the icon", async () => {
    mount(files(50));
    expect(FakeIO.watching()).toBe(50);
    expect(api.thumbnail).not.toHaveBeenCalled();
    act(() => FakeIO.say([cardOf("3.png"), cardOf("4.png")], true));
    expect(asked()).toEqual(["/p/3.png", "/p/4.png"]);
    await answer("3.png", "data:image/jpeg;base64,AAAA");
    const img = cardOf("3.png").querySelector<HTMLImageElement>(".ic img.thumb");
    expect(img?.getAttribute("src")).toBe("data:image/jpeg;base64,AAAA");
    expect(img?.getAttribute("alt")).toBe("");
    // The glyph stays for CSS to hide; a broken file keeps its icon.
    await answer("4.png", null);
    expect(cardOf("4.png").querySelector("img")).toBeNull();
  });

  it("take back a request when the card leaves, and drop the picture", async () => {
    mount(files(10));
    act(() => FakeIO.say([cardOf("1.png"), cardOf("2.png")], true));
    await answer("1.png", "data:image/png;base64,BB");
    act(() => FakeIO.say([cardOf("1.png"), cardOf("2.png")], false));
    await act(async () => { await Promise.resolve(); });
    expect(cardOf("1.png").querySelector("img")).toBeNull();
    expect(api.thumbnailCancel).toHaveBeenCalledWith([vi.mocked(api.thumbnail).mock.calls[1][1]]);
    // Back in view: from memory, not the backend.
    act(() => FakeIO.say([cardOf("1.png")], true));
    expect(cardOf("1.png").querySelector("img")?.getAttribute("src")).toBe("data:image/png;base64,BB");
    expect(api.thumbnail).toHaveBeenCalledTimes(2);
  });

  it("follow the setting without re-rendering a row", async () => {
    mount(files(20));
    act(() => FakeIO.say([cardOf("0.png")], true));
    await answer("0.png", "data:image/png;base64,CC");
    const rendered = typeCalls.n;
    act(() => setThumbSetting("off"));
    expect(cardOf("0.png").querySelector("img")).toBeNull();
    expect(FakeIO.watching()).toBe(0);
    act(() => setThumbSetting("on"));
    expect(FakeIO.watching()).toBe(20);
    expect(typeCalls.n).toBe(rendered);
  });

  it("write nothing for a private tab", () => {
    mount(files(3), true);
    act(() => FakeIO.say([cardOf("0.png")], true));
    expect(vi.mocked(api.thumbnail).mock.calls[0][3]).toBe(false);
  });

  it("are only for pictures that aren't cloud files, and not in the list modes", () => {
    const cloud = { ...pic("1.png"), cloud: true, entry: { ...pic("1.png").entry, cloud: true } };
    const text = { ...pic("2.txt"), kind: "text" as const };
    mount([pic("0.png"), cloud, text]);
    expect(FakeIO.watching()).toBe(1);
    card = false;
    mount(files(30));
    expect(host.querySelectorAll(".thumb-box").length).toBe(0);
  });
});
