// @vitest-environment happy-dom
// A folder's size where it's shown: Properties counts on open, the
// Inspector on a click; a cloud folder waits to be asked; what was left out
// is said; a count still running is cancelled when the row goes away.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FolderSize } from "./api";

const api = vi.hoisted(() => ({
  folderSize: vi.fn(),
  cancelOp: vi.fn(),
  answerOp: vi.fn(),
}));
vi.mock("./api", () => ({ ...api, TAURI_AVAILABLE: false }));

import { FolderSizeValue } from "./FolderSizeValue";
import { folderSizeText, onlyCloud } from "./folderSize";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const RESULT: FolderSize = {
  files: 1204, folders: 31, links: 0, bytes: 2_345_678, on_disk: 2_400_000,
  unreadable: 0, cloud_left: 0, other_drives: 0,
};

describe("folderSizeText", () => {
  it("gives the total exactly, the counts, and the size on disk", () => {
    expect(folderSizeText(RESULT)).toEqual({
      total: "2.3 MB (2,345,678 bytes)",
      contents: "1,204 files, 31 folders",
      onDisk: "2.4 MB",
      leftOut: null,
    });
  });

  it("says what wasn't counted, and links not followed", () => {
    const t = folderSizeText({ ...RESULT, links: 1, on_disk: null, unreadable: 2, other_drives: 1, cloud_left: 3 });
    expect(t.contents).toBe("1,204 files, 31 folders, 1 link (not followed)");
    expect(t.onDisk).toBeNull();
    expect(t.leftOut).toBe("2 unreadable items, 1 other drive mounted inside, 3 cloud folders");
  });

  it("tells a cloud folder nothing was read in from one that had a cloud folder inside", () => {
    const none: FolderSize = { ...RESULT, files: 0, folders: 0, bytes: 0, on_disk: 0, cloud_left: 1 };
    expect(onlyCloud(none)).toBe(true);
    expect(onlyCloud({ ...RESULT, cloud_left: 1 })).toBe(false);
    expect(onlyCloud(RESULT)).toBe(false);
  });
});

let host: HTMLDivElement;
let root: Root;

const button = (text: string) => [...host.querySelectorAll("button")].find(b => b.textContent === text);
async function click(el: Element | undefined) {
  expect(el).toBeTruthy();
  await act(async () => { el!.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
}
async function mount(props: Partial<Parameters<typeof FolderSizeValue>[0]> = {}) {
  await act(async () => {
    root.render(<FolderSizeValue path="/home/u/photos" name="photos" auto {...props} />);
  });
}

beforeEach(() => {
  for (const f of Object.values(api)) f.mockReset();
  api.folderSize.mockResolvedValue(RESULT);
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
});

describe("FolderSizeValue", () => {
  it("counts as it's shown, leaving cloud folders out, and shows the result", async () => {
    await mount({ onDisk: true });
    expect(api.folderSize).toHaveBeenCalledTimes(1);
    expect(api.folderSize.mock.calls[0].slice(0, 2)).toEqual([["/home/u/photos"], false]);
    expect(typeof api.folderSize.mock.calls[0][2]).toBe("string");
    expect(host.textContent).toContain("2.3 MB (2,345,678 bytes)");
    expect(host.textContent).toContain("1,204 files, 31 folders");
    expect(host.textContent).toContain("2.4 MB on disk");
    expect(host.textContent).not.toContain("not counted");
  });

  it("leaves the size on disk out where it isn't asked for", async () => {
    await mount();
    expect(host.textContent).not.toContain("on disk");
  });

  it("waits for a click where it isn't automatic", async () => {
    await mount({ auto: false });
    expect(api.folderSize).not.toHaveBeenCalled();
    await click(button("count"));
    expect(api.folderSize.mock.calls[0].slice(0, 2)).toEqual([["/home/u/photos"], false]);
    expect(host.textContent).toContain("2.3 MB");
  });

  it("doesn't count a folder the listing marked as cloud until asked, then counts it all", async () => {
    await mount({ cloud: true });
    expect(api.folderSize).not.toHaveBeenCalled();
    expect(host.textContent).toMatch(/cloud mount|not downloaded/);
    await click(button("count"));
    expect(api.folderSize.mock.calls[0].slice(0, 2)).toEqual([["/home/u/photos"], true]);
  });

  it("offers to count a folder on a cloud place the backend wouldn't walk", async () => {
    api.folderSize.mockResolvedValueOnce({ ...RESULT, files: 0, folders: 0, bytes: 0, on_disk: 0, cloud_left: 1 });
    await mount();
    expect(host.textContent).toMatch(/cloud mount|not downloaded/);
    expect(host.textContent).not.toContain("0 bytes");
    await click(button("count"));
    expect(api.folderSize.mock.calls[1].slice(0, 2)).toEqual([["/home/u/photos"], true]);
    expect(host.textContent).toContain("2.3 MB");
  });

  it("says what was left out, and counts cloud folders too on a click", async () => {
    api.folderSize.mockResolvedValueOnce({ ...RESULT, unreadable: 1, cloud_left: 2 });
    await mount();
    expect(host.textContent).toContain("not counted: 1 unreadable item, 2 cloud folders");
    await click(button("count cloud folders too"));
    expect(api.folderSize.mock.calls[1].slice(0, 2)).toEqual([["/home/u/photos"], true]);
    expect(host.textContent).not.toContain("not counted");
  });

  it("stops a count still running when it goes away", async () => {
    api.folderSize.mockReturnValueOnce(new Promise(() => {}));
    await mount();
    expect(host.textContent).toContain("so far");
    const opId = api.folderSize.mock.calls[0][2];
    await act(async () => { root.unmount(); });
    expect(api.cancelOp).toHaveBeenCalledWith(opId);
    root = createRoot(host);
  });

  it("stops on its button, and can count again", async () => {
    let reject: (e: unknown) => void = () => {};
    api.folderSize.mockReturnValueOnce(new Promise((_, r) => { reject = r; }));
    await mount();
    const opId = api.folderSize.mock.calls[0][2];
    await click(button("stop"));
    expect(api.cancelOp).toHaveBeenCalledWith(opId);
    await act(async () => { reject("cancelled"); });
    expect(host.textContent).toContain("stopped");
    await click(button("count again"));
    expect(host.textContent).toContain("2.3 MB");
  });

  it("shows an error with a way to try again", async () => {
    api.folderSize.mockRejectedValueOnce("Couldn't open “photos” because you don't have permission.");
    await mount();
    expect(host.textContent).toContain("you don't have permission");
    await click(button("try again"));
    expect(host.textContent).toContain("2.3 MB");
  });
});
