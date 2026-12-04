// Thumbnails on the page's side: which rows get one, the setting, the
// queue (newest first, at most IN_FLIGHT sent, cancel), and the pictures
// kept in memory.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as api from "./api";
import {
  IN_FLIGHT, KEEP, rememberedThumb, requestThumb, resetThumbs, setThumbSetting, subscribeThumbSetting, thumbKey,
  thumbnailable, thumbQueueSizes, validThumbSetting, type ThumbRow,
} from "./thumbs";

vi.mock("./api");

const row = (name: string, over: Partial<ThumbRow> & { size?: number; time?: number; lossy?: boolean } = {}): ThumbRow => ({
  kind: over.kind ?? "img",
  // As entryName splits it: a dot file has no extension.
  ext: name.lastIndexOf(".") > 0 ? name.slice(name.lastIndexOf(".") + 1) : "",
  cloud: over.cloud,
  entry: { path: `/pics/${name}`, size: over.size ?? 10, modified_ms: over.time ?? 1, lossy: over.lossy ?? false },
});

/** The backend's answers, by path; each resolves when `answer` is called. */
let pending: Map<string, (url: string | null) => void>;
const answer = async (name: string, url: string | null) => {
  pending.get(`/pics/${name}`)!(url);
  pending.delete(`/pics/${name}`);
  await Promise.resolve();
  await Promise.resolve();
};
const asked = () => vi.mocked(api.thumbnail).mock.calls.map(c => c[0].replace("/pics/", ""));

beforeEach(() => {
  resetThumbs();
  vi.clearAllMocks();
  pending = new Map();
  vi.mocked(api.thumbnail).mockImplementation(path => new Promise(res => pending.set(path, res)));
  vi.mocked(api.thumbnailCancel).mockResolvedValue(undefined);
});
afterEach(() => resetThumbs());

describe("which rows", () => {
  it("are pictures by their extension, in any case, and nothing else", () => {
    for (const n of ["a.png", "b.JPG", "c.jpeg", "d.gif", "e.webp", "f.bmp", "g.ico", "h.svg", "i.jfif"]) {
      expect(thumbnailable(row(n)), n).toBe(true);
    }
    for (const n of ["a.txt", "b.tiff", "c.heic", "d.avif", "e.psd", ".png", "noext"]) {
      expect(thumbnailable(row(n)), n).toBe(false);
    }
  });
  it("leave out folders, cloud files and names that can't address the file", () => {
    expect(thumbnailable(row("a.png", { kind: "folder" }))).toBe(false);
    expect(thumbnailable(row("a.png", { cloud: true }))).toBe(false);
    expect(thumbnailable(row("a.png", { lossy: true }))).toBe(false);
    expect(thumbnailable({ kind: "img", ext: "png" })).toBe(false);
  });
  it("are keyed by path, size and time", () => {
    expect(thumbKey(row("a.png"))).not.toBe(thumbKey(row("a.png", { size: 11 })));
    expect(thumbKey(row("a.png"))).not.toBe(thumbKey(row("a.png", { time: 2 })));
    expect(thumbKey(row("a.txt"))).toBeNull();
  });
});

describe("the setting", () => {
  it("is local unless set to on or off", () => {
    expect(validThumbSetting(undefined)).toBe("local");
    expect(validThumbSetting("bogus")).toBe("local");
    expect(validThumbSetting("on")).toBe("on");
    expect(validThumbSetting("off")).toBe("off");
  });
  it("tells subscribers once per change, and off asks nothing", () => {
    const seen = vi.fn();
    const stop = subscribeThumbSetting(seen);
    setThumbSetting("off");
    setThumbSetting("off");
    expect(seen).toHaveBeenCalledTimes(1);
    const done = vi.fn();
    requestThumb(row("a.png"), true, done);
    expect(done).toHaveBeenCalledWith(null);
    expect(api.thumbnail).not.toHaveBeenCalled();
    stop();
  });
  it("allows network drives only when on", () => {
    requestThumb(row("a.png"), true, () => {});
    setThumbSetting("on");
    requestThumb(row("b.png"), false, () => {});
    expect(vi.mocked(api.thumbnail).mock.calls.map(c => [c[2], c[3]])).toEqual([[false, true], [true, false]]);
  });
});

describe("the queue", () => {
  it("sends at most IN_FLIGHT, then the newest waiting first", async () => {
    for (let i = 0; i < IN_FLIGHT + 3; i++) requestThumb(row(`${i}.png`), true, () => {});
    expect(asked()).toEqual(Array.from({ length: IN_FLIGHT }, (_, i) => `${i}.png`));
    expect(thumbQueueSizes()).toEqual({ waiting: 3, sent: IN_FLIGHT });
    await answer("0.png", "data:a");
    expect(asked().at(-1)).toBe(`${IN_FLIGHT + 2}.png`);
  });

  it("takes back a waiting request without asking, and a sent one through thumbnail_cancel", async () => {
    const takeBacks = Array.from({ length: IN_FLIGHT + 1 }, (_, i) => requestThumb(row(`${i}.png`), true, () => {}));
    takeBacks[IN_FLIGHT]();
    expect(thumbQueueSizes().waiting).toBe(0);
    takeBacks[0]();
    takeBacks[1]();
    await Promise.resolve();
    const tickets = vi.mocked(api.thumbnail).mock.calls.slice(0, 2).map(c => c[1]);
    expect(api.thumbnailCancel).toHaveBeenCalledTimes(1);
    expect(api.thumbnailCancel).toHaveBeenCalledWith(tickets);
  });

  it("answers a taken-back request never, and remembers a real answer", async () => {
    const late = vi.fn();
    const takeBack = requestThumb(row("a.png"), true, late);
    takeBack();
    await answer("a.png", null);
    expect(late).not.toHaveBeenCalled();
    expect(rememberedThumb(thumbKey(row("a.png"))!)).toBeUndefined();

    const done = vi.fn();
    requestThumb(row("b.png"), true, done);
    await answer("b.png", "data:b");
    expect(done).toHaveBeenCalledWith("data:b");
    // Asked again (scrolled back): from memory, without the backend.
    const again = vi.fn();
    requestThumb(row("b.png"), true, again);
    expect(again).toHaveBeenCalledWith("data:b");
    expect(api.thumbnail).toHaveBeenCalledTimes(2);
  });

  it("keeps at most KEEP answers, dropping the least recently used", async () => {
    for (let i = 0; i <= KEEP; i++) {
      requestThumb(row(`${i}.png`), true, () => {});
      await answer(`${i}.png`, `data:${i}`);
    }
    expect(rememberedThumb(thumbKey(row("0.png"))!)).toBeUndefined();
    expect(rememberedThumb(thumbKey(row(`${KEEP}.png`))!)).toBe(`data:${KEEP}`);
  });

  it("forgets answers when the setting changes", async () => {
    requestThumb(row("a.png"), true, () => {});
    await answer("a.png", null);
    setThumbSetting("on");
    expect(rememberedThumb(thumbKey(row("a.png"))!)).toBeUndefined();
  });
});
