// @vitest-environment happy-dom
// DialogHost's line: a dialog asked for while another shows waits its turn,
// and a question nobody just asked for (a copy's "skip this link?") neither
// replaces what the user is typing into nor takes the keys meant for it.
// The focus follows a11y's rules for dialogs (dialogPanel.ts): into each
// dialog as it opens, and back to the file list after the last.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DialogHost, dialogs, UNASKED_GUARD_MS } from "./DialogHost";
import { openDialogPanels, useDialogPanel } from "./dialogPanel";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
/** Another dialog of the app's (Preferences, Bulk Rename): its own panel. */
function Other({ open }: { open: boolean }) {
  return open ? <OtherPanel /> : null;
}
function OtherPanel() {
  const dlg = useDialogPanel("bulk rename");
  return <div {...dlg}><input id="other-field" /></div>;
}
const page = (other = false) => (
  <>
    <button id="pane">pane</button>
    <Other open={other} />
    <DialogHost />
  </>
);

beforeEach(async () => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => { root.render(page()); });
  document.getElementById("pane")!.focus();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

const tick = () => act(async () => { await new Promise(r => setTimeout(r, 0)); });
const keydown = (key: string) => {
  const on = document.activeElement ?? document.body;
  act(() => { on.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
};
const click = (el: Element) => act(() => { (el as HTMLElement).click(); });
/** The host's dialog: the others in these tests are plain `dialog`s named "bulk rename". */
const shown = () => [...host.querySelectorAll<HTMLElement>("[role=dialog], [role=alertdialog]")]
  .find(d => d.getAttribute("aria-label") !== "bulk rename") ?? null;
const button = (label: string) => [...shown()!.querySelectorAll("button")].find(b => b.textContent === label)!;
const pane = () => document.getElementById("pane")!;
const question = (title: string, unasked = true) => dialogs.showChoice({
  title, message: `${title}?`, unasked,
  choices: [{ id: "skip-all", label: "skip all" }, { id: "skip", label: "skip", primary: true }],
  cancelLabel: "cancel copy",
});

describe("dialogs asked for while one shows", () => {
  it("wait their turn, oldest first, each a new dialog that takes the focus; the file list has it after the last", async () => {
    const answers: string[] = [];
    await act(async () => {
      void dialogs.showConfirm({ title: "first", message: "one?" }).then(v => answers.push(`first ${v}`));
      void dialogs.showConfirm({ title: "second", message: "two?" }).then(v => answers.push(`second ${v}`));
      void dialogs.showAlert({ title: "third", message: "three" }).then(() => answers.push("third"));
    });
    await tick();
    const first = shown()!;
    expect(first.getAttribute("aria-label")).toBe("first");
    expect(first.contains(document.activeElement)).toBe(true);
    expect(openDialogPanels()).toBe(1);

    click(button("ok"));
    await tick();
    const second = shown()!;
    expect(answers).toEqual(["first true"]);
    expect(second.getAttribute("aria-label")).toBe("second");
    // Not the first one's panel with new text: a screen reader hears a dialog open.
    expect(second).not.toBe(first);
    expect(document.getElementById(second.getAttribute("aria-describedby")!)!.textContent).toBe("two?");
    expect(second.contains(document.activeElement)).toBe(true);
    expect(document.activeElement!.textContent).toBe("ok");

    keydown("Escape");
    await tick();
    expect(answers).toEqual(["first true", "second false"]);
    expect(shown()!.getAttribute("aria-label")).toBe("third");
    expect(shown()!.contains(document.activeElement)).toBe(true);

    click(button("ok"));
    await tick();
    expect(answers).toEqual(["first true", "second false", "third"]);
    expect(shown()).toBeNull();
    expect(openDialogPanels()).toBe(0);
    expect(document.activeElement).toBe(pane());
  });

  it("a question that arrives while a name is being typed leaves the prompt alone, and comes after it", async () => {
    let name!: Promise<string | null>, answer!: Promise<string | null>;
    await act(async () => { name = dialogs.showPrompt({ title: "new folder", message: "folder name:" }); });
    await tick();
    const input = shown()!.querySelector("input")!;
    expect(document.activeElement).toBe(input);
    await act(async () => {
      // React's own setter, as typing does.
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "repo");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });

    await act(async () => { answer = question("can't copy a link"); });
    await tick();
    // Still the prompt, with what was typed, and the keys still go to it.
    expect(shown()!.getAttribute("aria-label")).toBe("new folder");
    expect(shown()!.querySelector("input")).toBe(input);
    expect(input.value).toBe("repo");
    expect(document.activeElement).toBe(input);

    keydown("Enter");
    await expect(name).resolves.toBe("repo");
    await tick();
    const q = shown()!;
    expect(q.getAttribute("role")).toBe("alertdialog");
    expect(q.getAttribute("aria-label")).toBe("can't copy a link");
    expect(q.contains(document.activeElement)).toBe(true);

    vi.spyOn(Date, "now").mockReturnValue(Date.now() + UNASKED_GUARD_MS);
    click(button("skip all"));
    await expect(answer).resolves.toBe("skip-all");
    await tick();
    expect(shown()).toBeNull();
    expect(document.activeElement).toBe(pane());
  });
});

describe("a question nobody just asked for", () => {
  it("takes no answer in its first moments, by key or by click", async () => {
    const t0 = 1_000_000;
    const now = vi.spyOn(Date, "now").mockReturnValue(t0);
    let answer!: Promise<string | null>;
    let settled = false;
    await act(async () => { answer = question("can't copy a link"); void answer.then(() => { settled = true; }); });
    await tick();
    expect(shown()!.contains(document.activeElement)).toBe(true);

    // The Enter that was on its way to the terminal (on the focused button
    // it's a click), the Escape, the click that was aimed at a file.
    click(button("skip"));
    keydown("Escape");
    click(button("skip all"));
    click(button("cancel copy"));
    click(shown()!.parentElement!);
    await tick();
    expect(settled).toBe(false);
    expect(shown()).not.toBeNull();

    now.mockReturnValue(t0 + UNASKED_GUARD_MS - 1);
    click(button("skip"));
    await tick();
    expect(settled).toBe(false);
    now.mockReturnValue(t0 + UNASKED_GUARD_MS);
    click(button("skip"));
    await expect(answer).resolves.toBe("skip");
  });

  it("waits while any other dialog is open, and shows when that one closes", async () => {
    await act(async () => { root.render(page(true)); });
    const field = document.getElementById("other-field")!;
    field.focus();
    let answer!: Promise<string | null>;
    await act(async () => { answer = question("can't copy a link"); });
    await tick();
    expect(shown()).toBeNull();
    expect(document.activeElement).toBe(field);
    expect(openDialogPanels()).toBe(1);

    await act(async () => { root.render(page(false)); });
    await tick();
    await tick();
    const q = shown()!;
    expect(q.getAttribute("aria-label")).toBe("can't copy a link");
    expect(q.contains(document.activeElement)).toBe(true);
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + UNASKED_GUARD_MS);
    keydown("Escape");
    await expect(answer).resolves.toBeNull();
    await tick();
    expect(document.activeElement).toBe(pane());
  });

  it("shows at once when it isn't marked so: the dialog that started the copy is the one open (Paste Special)", async () => {
    await act(async () => { root.render(page(true)); });
    document.getElementById("other-field")!.focus();
    let answer!: Promise<string | null>;
    await act(async () => { answer = question("can't copy a link", false); });
    await tick();
    expect(shown()!.getAttribute("aria-label")).toBe("can't copy a link");
    expect(shown()!.contains(document.activeElement)).toBe(true);
    click(button("skip"));
    await expect(answer).resolves.toBe("skip");
    await tick();
    // Back in the dialog under it.
    expect(document.activeElement).toBe(document.getElementById("other-field"));
  });
});
