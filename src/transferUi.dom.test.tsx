// @vitest-environment happy-dom
// The closing message of a copy or move (transferUi.ts `reportTransfer`).
// When something was skipped, the message is the only way to the list of
// what's missing, and whoever answered "skip all" early in a long copy may
// come back long after: it stays until it's dismissed, and "show skipped"
// works for as long as it's there. With nothing skipped it goes by itself,
// as every toast does.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DialogHost, dialogs } from "./dialogs/DialogHost";
import type { TransferResult } from "./transfer";
import { reportTransfer } from "./transferUi";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** A toast's usual time (DialogHost's default). */
const USUAL_MS = 2600;
const HOUR_MS = 60 * 60_000;

let host: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  vi.useFakeTimers();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => { root.render(<DialogHost />); });
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

/** `ms` pass, with every timer due in them run. */
const later = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const toasts = () => [...host.querySelectorAll<HTMLElement>(".toasts > div")];
const dialog = () => host.querySelector<HTMLElement>("[role=alertdialog]");
const button = (within: Element, label: string) =>
  [...within.querySelectorAll("button")].find(b => b.textContent === label) ?? null;
const press = async (within: Element, label: string) => {
  const b = button(within, label);
  expect(b, `a button "${label}"`).not.toBeNull();
  act(() => { b!.click(); });
  await later(1);
};

const result = (over: Partial<TransferResult> = {}): TransferResult => ({
  done: [{ src: "/src/a", dst: "/usb/a" }],
  replaced: [], skipped: [], left: [], followed: 0, failed: [],
  ...over,
});
const twoLinks = result({
  left: [{ path: "/src/a/l0", kind: "link" }, { path: "/src/a/sub/l1", kind: "link" }],
});

describe("the closing message of a copy that skipped something", () => {
  it("is still there long after the usual timeout, with its list", async () => {
    act(() => reportTransfer(twoLinks, "copy"));
    expect(toasts()).toHaveLength(1);
    expect(toasts()[0].textContent).toContain("copied 1 item, skipped 2 links");

    await later(USUAL_MS);
    expect(toasts()).toHaveLength(1);
    await later(HOUR_MS);
    expect(toasts()).toHaveLength(1);

    await press(toasts()[0], "show skipped");
    expect(dialog()!.getAttribute("aria-label")).toBe("skipped 2 items");
    const message = document.getElementById(dialog()!.getAttribute("aria-describedby")!)!.textContent!;
    expect(message).toContain("Skipped 2 links. The originals are untouched.");
    expect(message).toContain("/src/a/l0");
    expect(message).toContain("/src/a/sub/l1");
    // Opening the list didn't use the message up.
    expect(toasts()).toHaveLength(1);
  });

  it("opens the list again and again, one at a time, until it's dismissed", async () => {
    act(() => reportTransfer(twoLinks, "move"));
    expect(toasts()[0].textContent).toContain("skipped 2 links (still where they were)");

    await press(toasts()[0], "show skipped");
    expect(dialog()).not.toBeNull();
    // The toast is above the list: a second press doesn't line up another.
    await press(toasts()[0], "show skipped");
    await press(dialog()!, "ok");
    expect(dialog()).toBeNull();
    expect(toasts()).toHaveLength(1);

    await later(HOUR_MS);
    await press(toasts()[0], "show skipped");
    expect(dialog()!.getAttribute("aria-label")).toBe("skipped 2 items");
    await press(dialog()!, "ok");
    expect(dialog()).toBeNull();

    await press(toasts()[0], "dismiss");
    expect(toasts()).toHaveLength(0);
  });

  it("is said as one message, buttons last, in the live region", () => {
    act(() => reportTransfer(twoLinks, "copy"));
    const region = host.querySelector(".toasts")!;
    expect(region.getAttribute("aria-live")).toBe("polite");
    expect(region.textContent).toBe("●copied 1 item, skipped 2 linksshow skippeddismiss");
    // Named by words, not by a glyph.
    expect([...region.querySelectorAll("button")].map(b => b.textContent)).toEqual(["show skipped", "dismiss"]);
  });
});

describe("other toasts", () => {
  it("a copy that skipped nothing says so for the usual time, with no button", async () => {
    act(() => reportTransfer(result(), "copy"));
    expect(toasts()).toHaveLength(1);
    expect(toasts()[0].textContent).toBe("●copied 1 item");
    expect(toasts()[0].querySelector("button")).toBeNull();

    await later(USUAL_MS - 1);
    expect(toasts()).toHaveLength(1);
    await later(1);
    expect(toasts()).toHaveLength(0);
  });

  it("a toast that isn't sticky closes at its button, and by its timeout", async () => {
    const run = vi.fn();
    act(() => dialogs.showToast({ message: "updated", timeout: 8000, action: { label: "what's new", run } }));
    expect(button(toasts()[0], "dismiss")).toBeNull();
    await press(toasts()[0], "what's new");
    expect(run).toHaveBeenCalledTimes(1);
    expect(toasts()).toHaveLength(0);

    act(() => dialogs.showToast({ message: "updated", timeout: 8000, action: { label: "what's new", run } }));
    await later(8000);
    expect(toasts()).toHaveLength(0);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("a sticky toast stays whatever timeout it was given", async () => {
    act(() => dialogs.showToast({ message: "kept", sticky: true, timeout: 5 }));
    await later(HOUR_MS);
    expect(toasts()).toHaveLength(1);
    await press(toasts()[0], "dismiss");
    expect(toasts()).toHaveLength(0);
  });
});
