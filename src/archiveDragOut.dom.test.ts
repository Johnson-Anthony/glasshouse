// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { DRAG_OUT_MAX_BYTES, dragOutOfArchive } from "./archivePlace";
import { formatSize } from "./locale";

// Dragging entries out of an archive to another app (task 52): the copies
// come from the cache before the OS drag starts, so a big one is refused
// up front, and a drag the button was let go of meanwhile doesn't start.
describe("dragOutOfArchive", () => {
  const measured = (bytes: number) => async () => ({ bytes });

  it("hands over the cache copies of what's small enough", async () => {
    const copyOut = vi.fn(async (p: string) => `/cache/1/${p.split("/").pop()}`);
    const out = await dragOutOfArchive(["/a.zip/x.txt", "/a.zip/y.txt"], copyOut, measured(2_000));
    expect(out).toEqual({ copies: ["/cache/1/x.txt", "/cache/1/y.txt"] });
  });

  it("refuses a big one before copying anything", async () => {
    const copyOut = vi.fn(async (p: string) => p);
    const bytes = DRAG_OUT_MAX_BYTES + 1;
    const out = await dragOutOfArchive(["/a.zip/film.mkv"], copyOut, measured(bytes));
    expect(out).toEqual({ refused: `“film.mkv” (${formatSize(bytes)}) is too large to drag out of an archive: copy and paste it, or use Extract.` });
    expect(copyOut).not.toHaveBeenCalled();
  });

  it("starts no drag when the button was let go while the copies were made", async () => {
    const waiting: Array<(p: string) => void> = [];
    const copyOut = () => new Promise<string>(r => { waiting.push(r); });
    const pending = dragOutOfArchive(["/a.zip/x.txt", "/a.zip/y.txt"], copyOut, measured(10));
    await vi.waitFor(() => expect(waiting).toHaveLength(2));
    window.dispatchEvent(new Event("pointerup"));
    for (const finish of waiting) finish("/cache/x");
    expect(await pending).toEqual({ refused: "these 2 items weren't ready before the button was let go: drag them again." });
  });
});
