// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FileName } from "./FileName";
import { dialogs, DialogHost } from "./dialogs/DialogHost";
import { shownName } from "./bidi";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Controls are built from their code points, so none sits in this file.
const ch = (code: number) => String.fromCodePoint(code);
const RLO = ch(0x202E), LRO = ch(0x202D), RLI = ch(0x2067), FSI = ch(0x2068), PDI = ch(0x2069);
const SPOOF = `invoice${RLO}txt.exe`;
const HEBREW = [0x5E9, 0x5DC, 0x5D5, 0x5DD].map(ch).join("") + ".txt";

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("FileName", () => {
  it("is the name, isolated inline", () => {
    act(() => root.render(<span className="cell"><FileName name="notes.txt" /></span>));
    const bdi = host.querySelector(".cell > bdi")!;
    expect(bdi.textContent).toBe("notes.txt");
    expect(bdi.children.length).toBe(0);
    // No direction on the element around it: its alignment and ellipsis stay.
    expect(host.querySelector(".cell")!.hasAttribute("dir")).toBe(false);
    expect(bdi.hasAttribute("dir")).toBe(false);
  });

  it("isolates a right-to-left name without touching its text", () => {
    act(() => root.render(<FileName name={HEBREW} />));
    expect(host.querySelector("bdi")!.textContent).toBe(HEBREW);
    expect(host.querySelector(".bidi-ctl")).toBeNull();
  });

  it("leaves a direction control out of the page and marks where it was", () => {
    act(() => root.render(<FileName name={SPOOF} />));
    const bdi = host.querySelector("bdi")!;
    // The text is the name as it's spelled, so the extension is last.
    expect(bdi.textContent).toBe("invoicetxt.exe");
    expect(bdi.innerHTML.includes(RLO)).toBe(false);
    const marks = [...bdi.querySelectorAll(".bidi-ctl")];
    expect(marks.map(m => m.getAttribute("data-ctl"))).toEqual(["U+202E"]);
    // Drawn by CSS, and not read as part of the name.
    expect(marks[0].textContent).toBe("");
    expect(marks[0].getAttribute("aria-hidden")).toBe("true");
    expect(marks[0].getAttribute("title")).toContain("right-to-left override");
    // In its place: between "invoice" and "txt.exe".
    expect(marks[0].previousSibling?.textContent).toBe("invoice");
    expect(marks[0].nextSibling?.textContent).toBe("txt.exe");
  });

  it("marks every control", () => {
    act(() => root.render(<FileName name={`a${RLI}b${PDI}c${LRO}d`} />));
    expect([...host.querySelectorAll(".bidi-ctl")].map(m => m.getAttribute("data-ctl"))).toEqual(["U+2067", "U+2069", "U+202D"]);
    expect(host.textContent).toBe("abcd");
  });
});

describe("a name in a dialog's sentence", () => {
  const message = () => host.querySelector("#dialog-message")?.textContent ?? "";

  it("a confirm shows a spoofed name's control, whether or not the caller wrote the name out", async () => {
    act(() => root.render(<DialogHost />));
    let answer: Promise<boolean>;
    act(() => { answer = dialogs.showConfirm({ title: `shred ${SPOOF}`, message: `Shred ${SPOOF}?` }); });
    expect(message()).toBe("Shred invoice[U+202E]txt.exe?");
    expect(host.textContent).toContain("shred invoice[U+202E]txt.exe");
    expect(host.innerHTML.includes(RLO)).toBe(false);
    await act(async () => { host.querySelector<HTMLButtonElement>("button")!.click(); await answer; });

    act(() => { answer = dialogs.showConfirm({ message: `Delete "${shownName(SPOOF)}"?` }); });
    expect(message()).toBe(`Delete "${FSI}invoice[U+202E]txt.exe${PDI}"?`);
    await act(async () => { host.querySelector<HTMLButtonElement>("button")!.click(); await answer; });
  });

  it("a toast and a prompt do the same, and the prompt's value is left alone", async () => {
    act(() => root.render(<DialogHost />));
    act(() => dialogs.showToast({ message: `shredded ${SPOOF}` }));
    expect(host.textContent).toContain("shredded invoice[U+202E]txt.exe");
    let answer: Promise<string | null>;
    act(() => { answer = dialogs.showPrompt({ message: `rename "${shownName(SPOOF)}" to:`, initialValue: SPOOF }); });
    expect(message()).toBe(`rename "${FSI}invoice[U+202E]txt.exe${PDI}" to:`);
    // What's edited is the real name.
    expect(host.querySelector<HTMLInputElement>("input")!.value).toBe(SPOOF);
    await act(async () => {
      host.querySelector("input")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await answer;
    });
  });
});
