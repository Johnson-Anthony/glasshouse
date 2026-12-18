// @vitest-environment happy-dom
// A cloud file's preview: selecting the file reads nothing, because the read
// could download it. It's read once the user asks for that file.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as api from "../api";
import { FilePreview, resetCloudPreviewsForTests } from "./FilePreview";
import type { InspectableFile } from "./Inspector";
import { formatSize } from "../locale";

vi.mock("../api");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const file = (name: string, over: Partial<InspectableFile["entry"]> = {}): InspectableFile => {
  const ext = name.includes(".") ? name.slice(name.lastIndexOf(".") + 1) : "";
  const kind = over.kind ?? "text";
  return {
    name: name.replace(/\.[^.]+$/, ""), ext, kind, size: "1 KB", date: "", tag: null, git: null, hidden: false, link: false,
    ...(over.cloud ? { cloud: true } : {}),
    entry: { name, path: `/drive/${name}`, kind, size: 1024, modified_ms: 0, hidden: false, ext, is_symlink: false, lossy: false, git: null, ...over },
  } as InspectableFile;
};

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  resetCloudPreviewsForTests();
  vi.clearAllMocks();
  vi.mocked(api.readText).mockResolvedValue("hello from the cloud");
  vi.mocked(api.readImageB64).mockResolvedValue("data:image/png;base64,AAAA");
  vi.mocked(api.readHexDump).mockResolvedValue("00000000  00 01");
  vi.mocked(api.listDir).mockResolvedValue([]);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});
const show = (f: InspectableFile, large = false) => act(async () => { root.render(<FilePreview file={f} large={large} />); });
const reads = () => vi.mocked(api.readText).mock.calls.length + vi.mocked(api.readImageB64).mock.calls.length +
  vi.mocked(api.readHexDump).mock.calls.length;
const button = () => host.querySelector<HTMLButtonElement>(".pv-cloud button");

describe("a cloud file's preview", () => {
  it("reads nothing until asked, whatever the file's kind", async () => {
    for (const f of [
      file("notes.txt", { cloud: true }),
      file("photo.png", { cloud: true, kind: "img" }),
      file("song.mp3", { cloud: true, kind: "bin" }),
      file("paper.pdf", { cloud: true, kind: "bin" }),
      file("blob.bin", { cloud: true, kind: "bin" }),
    ]) {
      await show(f);
      expect(button(), f.entry.name).not.toBeNull();
      expect(host.textContent, f.entry.name).toContain("This file is on a cloud mount. A preview may download it.");
    }
    expect(reads()).toBe(0);
  });

  it("reads the file once its preview is asked for, and not again for Quick Look", async () => {
    const f = file("notes.txt", { cloud: true });
    await show(f);
    expect(button()!.textContent).toBe("show preview");
    await act(async () => { button()!.click(); });
    expect(api.readText).toHaveBeenCalledTimes(1);
    expect(vi.mocked(api.readText).mock.calls[0][0]).toBe("/drive/notes.txt");
    expect(button()).toBeNull();
    expect(host.textContent).toContain("hello from the cloud");

    // The same file in the full-window preview: already asked for.
    await show(f, true);
    expect(button()).toBeNull();
    expect(host.textContent).toContain("hello from the cloud");
  });

  it("asks again for another cloud file, and never for a file that's here or a folder", async () => {
    await show(file("a.txt", { cloud: true }));
    await act(async () => { button()!.click(); });
    await show(file("b.txt", { cloud: true }));
    expect(button()).not.toBeNull();
    expect(api.readText).toHaveBeenCalledTimes(1);

    await show(file("local.txt"));
    expect(button()).toBeNull();
    expect(api.readText).toHaveBeenCalledTimes(2);
    // A folder on a cloud drive lists; nothing is downloaded by that.
    await show(file("Photos", { kind: "folder", cloud: true }));
    expect(button()).toBeNull();
    expect(api.listDir).toHaveBeenCalled();
  });
});

describe("the hex preview's badge", () => {
  it("says how much was read in the size format the rest of the app uses", async () => {
    const badge = () => host.querySelector(".pv-badge")!.textContent;
    await show(file("blob.bin", { kind: "bin" }));
    expect(vi.mocked(api.readHexDump).mock.calls.at(-1)![2]).toBe(512);
    expect(badge()).toBe(`binary · first ${formatSize(512)}`);
    await show(file("blob.bin", { kind: "bin" }), true);
    expect(vi.mocked(api.readHexDump).mock.calls.at(-1)![2]).toBe(4096);
    expect(badge()).toBe(`binary · first ${formatSize(4096)}`);
    // The tests' locale counts 1000 to a kB (testSetup.ts).
    expect(badge()).toBe("binary · first 4.1 kB");
  });
});
