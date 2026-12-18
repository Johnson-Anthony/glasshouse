// @vitest-environment happy-dom
// The open and save dialog in a DOM, for what a keyboard or screen reader
// user meets first: the page's title, where the focus starts, the named
// field and buttons, Escape, and problems said in the alert region (again
// when the same one comes back). The listing is api.ts's mock rows.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChooserRequest, ChooserView } from "../api";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("../api", async importOriginal => ({
  ...(await importOriginal<typeof import("../api")>()),
  chooserFinish: vi.fn(async () => {}),
  chooserReady: vi.fn(async () => {}),
  chooserPainted: vi.fn(async () => {}),
  pathKind: vi.fn(async () => null),
  readPins: vi.fn(async () => []),
}));

import { chooserFinish, listDir } from "../api";
import { Chooser } from "./Chooser";

function view(over: Partial<ChooserRequest> = {}): ChooserView {
  return {
    request: {
      kind: "open", appId: "", title: "", acceptLabel: null, multiple: false, directory: false, modal: true,
      filters: [{ name: "Images", rules: [] }], currentFilter: null, choices: [], currentName: null,
      currentFolder: "/home/u", currentFile: null, files: [], parentWindow: "", requestedMs: 0, ...over,
    } as ChooserRequest,
    globs: [[]],
  };
}

let host: HTMLDivElement;
let root: Root;
const settle = () => act(async () => { await new Promise(r => setTimeout(r, 0)); });
async function mount(over: Partial<ChooserRequest> = {}) {
  act(() => root.render(
    <Chooser view={view(over)} home="/home/u" settings={{ hidden: false, showExtensions: true, foldersFirst: true, showSidebar: false }}
             start="/home/u" listed={{ hidden: false, pending: listDir("/home/u", false) }} />,
  ));
  await settle();
}
const field = () => host.querySelector<HTMLInputElement>(".chooser-field input")!;
const alertRegion = () => host.querySelector<HTMLElement>("[role=alert]")!;
const submit = async () => {
  await act(async () => {
    host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  await settle();
};

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  document.title = "glasshouse";
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.clearAllMocks();
});

describe("the chooser to a keyboard and a screen reader", () => {
  it("titles the page as the window: the app's title, else what it does", async () => {
    await mount({ title: "Export Picture" });
    expect(document.title).toBe("Export Picture");
    act(() => root.unmount());
    root = createRoot(host);
    await mount({ kind: "save" });
    expect(document.title).toBe("Save File");
  });

  it("open starts with the focus in the file list", async () => {
    await mount();
    const pane = host.querySelector<HTMLElement>(".pane")!;
    expect(document.activeElement).toBe(pane);
    expect(pane.getAttribute("role")).toBe("grid");
    expect(field().getAttribute("aria-label")).toBe("location");
  });

  it("save starts in the name field, which is named", async () => {
    await mount({ kind: "save", currentName: "photo.png" });
    expect(document.activeElement).toBe(field());
    expect(field().getAttribute("aria-label")).toBe("name");
    expect([field().selectionStart, field().selectionEnd]).toEqual([0, 5]);
  });

  it("names every control in the bar in words", async () => {
    await mount({ kind: "save", choices: [{ id: "q", label: "_Quality", options: [["hi", "_High"], ["lo", "Low"]], initial: "hi" }] });
    const bar = host.querySelector(".chooser-bar")!;
    expect([...bar.querySelectorAll("button")].map(b => b.textContent)).toEqual(["new folder", "cancel", "Save"]);
    expect([...bar.querySelectorAll("select")].map(s => s.getAttribute("aria-label"))).toEqual(["file type", "Quality"]);
  });

  it("says a problem in the alert region, again when it comes back, and ties it to the field", async () => {
    await mount({ kind: "save" });
    expect(alertRegion().textContent).toBe("");
    expect(field().hasAttribute("aria-describedby")).toBe(false);
    await submit();
    const first = alertRegion().firstElementChild;
    expect(alertRegion().textContent).toBe("type a name");
    expect(field().getAttribute("aria-describedby")).toBe(alertRegion().id);
    await submit();
    expect(alertRegion().textContent).toBe("type a name");
    // A new node, so a screen reader reads it again.
    expect(alertRegion().firstElementChild).not.toBe(first);
  });

  it("writes out the direction controls in the app's title", async () => {
    await mount({ title: "Export \u{202E}gnp.exe" });
    expect(document.title).toBe("Export [U+202E]gnp.exe");
  });

  it("keeps the search strip's live region in the page before its first words", async () => {
    await mount();
    const live = host.querySelector<HTMLElement>(".sr-only[role=status]")!;
    expect(live).not.toBeNull();
    expect(live.textContent).toBe("");
    expect(host.querySelector(".chooser-strip")).toBeNull();
    const search = host.querySelector<HTMLInputElement>(".search input")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, "pic");
      search.dispatchEvent(new Event("input", { bubbles: true }));
    });
    // The same element, now with the words; the visible strip isn't a
    // second live region.
    expect(host.querySelector(".sr-only[role=status]")).toBe(live);
    expect(live.textContent).toBe("filtering this folder");
    const strip = host.querySelector(".chooser-strip")!;
    expect(strip.textContent).toContain("filtering this folder");
    expect(strip.hasAttribute("role")).toBe(false);
  });

  it("Escape cancels", async () => {
    await mount();
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(vi.mocked(chooserFinish)).toHaveBeenCalledWith(expect.objectContaining({ response: 1 }));
  });
});
