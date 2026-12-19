// @vitest-environment happy-dom
// The toast stack can't cover a dialog or grow up the window: a burst of
// toasts (an e2e run stacked 14, above the Trash dialog's ×) keeps the
// newest few, a repeated message takes the earlier one's place, sticky
// toasts are never pushed out, and while any dialog is open the stack sits
// under it. Only a toast's buttons take clicks.
// happy-dom has no layout (its elementFromPoint finds nothing), so what's
// under the mouse at a dialog's × is asserted through what decides it: the
// stack's layer against the dialog backdrop's, and which elements take
// pointer events. The e2e flows click the × in a real engine.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DialogHost, dialogs, TOAST_CAP } from "./DialogHost";
import { useDialogPanel } from "./dialogPanel";
import { regions, regionTarget } from "../regions";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
/** Another dialog of the app's (Trash, Preferences): its own panel and
 *  backdrop, at the lowest dialog layer. */
function Other() {
  const dlg = useDialogPanel("trash");
  return (
    <div className="other-backdrop" style={{ position: "fixed", inset: 0, zIndex: 100 }}>
      <div {...dlg}><button aria-label="Close">×</button></div>
    </div>
  );
}
const page = (other = false) => (
  <>
    <button id="pane">pane</button>
    {other && <Other />}
    <DialogHost />
  </>
);

beforeEach(async () => {
  vi.useFakeTimers();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => { root.render(page()); });
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const later = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const stack = () => host.querySelector<HTMLElement>(".toasts")!;
const toasts = () => [...host.querySelectorAll<HTMLElement>(".toasts > div")];
const texts = () => toasts().map(t => t.textContent!.replace(/^●/, ""));
const toast = (opts: Parameters<typeof dialogs.showToast>[0]) => act(() => dialogs.showToast(opts));
const skipped = (n: number) => toast({ message: `skipped ${n}`, variant: "warning", sticky: true, action: { label: "show skipped", run: () => {} } });
const z = (el: Element) => Number((el as HTMLElement).style.zIndex);

describe("the toast stack", () => {
  it("keeps the newest few of a burst", async () => {
    for (let i = 1; i <= 14; i++) {
      if (i % 2) await toast({ message: `copied ${i} items`, variant: "info" });
      else await toast({ message: `moved ${i} items`, variant: "success", action: { label: "undo", run: () => {} } });
    }
    expect(toasts()).toHaveLength(TOAST_CAP);
    expect(texts()).toEqual(["copied 11 items","moved 12 itemsundo", "copied 13 items", "moved 14 itemsundo"]);
    // The live region is the same element throughout: each was read as it came.
    expect(stack().getAttribute("aria-live")).toBe("polite");
  });

  it("never pushes out a sticky toast", async () => {
    await skipped(1);
    await skipped(2);
    for (let i = 1; i <= 10; i++) await toast({ message: `copied ${i} items` });
    expect(texts()).toEqual(["skipped 1show skippeddismiss", "skipped 2show skippeddismiss", "copied 9 items", "copied 10 items"]);
    // More sticky ones than the cap: all stay, and the plain ones make room.
    for (let i = 3; i <= 5; i++) await skipped(i);
    await toast({ message: "copied 11 items" });
    expect(texts().filter(t => t.startsWith("skipped"))).toHaveLength(5);
    expect(texts().at(-1)).toBe("copied 11 items");
    expect(toasts()).toHaveLength(6);
  });

  it("puts a repeated message in the earlier one's place, with a new time", async () => {
    await toast({ message: "copied 1 item" });
    await later(2000);
    await toast({ message: "copied 1 item" });
    await toast({ message: "copied 1 item" });
    expect(texts()).toEqual(["copied 1 item"]);
    await later(1000);
    expect(texts()).toEqual(["copied 1 item"]);
    await later(1600);
    expect(toasts()).toHaveLength(0);
    // Not one with a button: each undo is its own.
    await toast({ message: "deleted a", action: { label: "undo", run: () => {} } });
    await toast({ message: "deleted a", action: { label: "undo", run: () => {} } });
    expect(toasts()).toHaveLength(2);
  });

  it("keeps the toast the focus is in, past the cap", async () => {
    await toast({ message: "first", action: { label: "undo", run: () => {} } });
    const undo = toasts()[0].querySelector("button")!;
    act(() => undo.focus());
    for (let i = 1; i <= 6; i++) await toast({ message: `copied ${i} items` });
    expect(texts()[0]).toBe("firstundo");
    expect(document.activeElement).toBe(undo);
  });

  it("takes clicks only on a toast's buttons", async () => {
    await skipped(1);
    await toast({ message: "copied 1 item" });
    expect(stack().style.pointerEvents).toBe("none");
    for (const t of toasts()) expect(t.style.pointerEvents).toBe("");
    for (const b of stack().querySelectorAll("button")) expect(b.style.pointerEvents).toBe("auto");
  });

  it("goes under a dialog of its own host while one is open", async () => {
    await skipped(1);
    const answer = dialogs.showConfirm({ message: "delete it?" });
    await later(0);
    const backdrop = host.querySelector("[role=alertdialog]")!.parentElement!;
    expect(stack().hasAttribute("data-under-dialog")).toBe(true);
    expect(z(stack())).toBeLessThan(z(backdrop));
    act(() => (host.querySelector("[aria-label=Close]") as HTMLButtonElement).click());
    await answer;
    await later(0);
    expect(stack().hasAttribute("data-under-dialog")).toBe(false);
  });

  it("goes under any other dialog while it's open, and the sticky toast is still there to answer after", async () => {
    await skipped(1);
    for (let i = 1; i <= 13; i++) await toast({ message: `copied ${i} items` });
    const above = z(stack());
    await act(async () => { root.render(page(true)); });
    const backdrop = host.querySelector(".other-backdrop")!;
    expect(above).toBeGreaterThan(z(backdrop));
    expect(z(stack())).toBeLessThan(z(backdrop));
    // Still a live region in the page, still holding the sticky one.
    expect(stack().getAttribute("role")).toBe("status");
    expect(texts()[0]).toBe("skipped 1show skippeddismiss");
    await act(async () => { root.render(page(false)); });
    expect(z(stack())).toBe(above);
    // The sticky one, by F6 and by mouse.
    await later(3000);
    expect(regions().includes(stack())).toBe(true);
    expect(regionTarget(stack()).textContent).toBe("show skipped");
  });
});
