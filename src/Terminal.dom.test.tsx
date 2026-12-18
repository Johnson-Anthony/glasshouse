// @vitest-environment happy-dom
// The terminal drawer's screen reader mode: off by default, given to each new
// xterm, and changed at once in every open terminal when Preferences changes
// it. xterm and the PTY are fakes; what's checked is the option xterm gets.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fake = vi.hoisted(() => ({ terms: [] as Array<{ options: Record<string, unknown>; disposed: boolean }> }));

vi.mock("@xterm/xterm", () => ({
  Terminal: class {
    options: Record<string, unknown>;
    disposed = false;
    cols = 80;
    rows = 24;
    buffer = { active: { type: "normal" } };
    parser = { registerCsiHandler: () => ({ dispose() {} }) };
    constructor(options: Record<string, unknown>) {
      this.options = { ...options };
      fake.terms.push(this);
    }
    loadAddon() {}
    open() {}
    focus() {}
    write() {}
    attachCustomKeyEventHandler() {}
    onData() { return { dispose() {} }; }
    onResize() { return { dispose() {} }; }
    dispose() { this.disposed = true; }
  },
}));
vi.mock("@xterm/addon-fit", () => ({ FitAddon: class { fit() {} } }));
vi.mock("@xterm/xterm/css/xterm.css", () => ({}));
vi.mock("./events", () => ({ listenHere: vi.fn(async () => () => {}) }));
vi.mock("./api", () => ({
  listShellProfiles: vi.fn(async () => [{ id: "bash", label: "Bash", kind: "shell", exec: "/bin/bash", args: [] }]),
  ptySpawn: vi.fn(async () => "s1"),
  ptyKill: vi.fn(async () => {}),
  ptyResize: vi.fn(async () => {}),
  ptyWrite: vi.fn(async () => {}),
  spawnTerminalProfile: vi.fn(async () => {}),
}));

import { listShellProfiles } from "./api";
import { TerminalDrawer, terminalKeyFilter } from "./Terminal";

let host: HTMLDivElement;
let root: Root;
const settle = () => act(async () => { await new Promise(r => setTimeout(r, 0)); });
const render = async (screenReader?: boolean) => {
  act(() => root.render(
    <TerminalDrawer open cwd="/h" profile={null} follow={false} screenReader={screenReader}
      height={200} onHeightChange={() => {}} onClose={() => {}} />,
  ));
  await settle();
};
const live = () => fake.terms.filter(t => !t.disposed);

beforeEach(() => {
  fake.terms.length = 0;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("terminal screen reader mode", () => {
  it("is off unless asked for", async () => {
    await render();
    expect(live()).toHaveLength(1);
    expect(live()[0].options.screenReaderMode).toBe(false);
  });

  it("is given to a new terminal, and changes at once in every open one", async () => {
    await render(true);
    expect(live()[0].options.screenReaderMode).toBe(true);
    act(() => { window.dispatchEvent(new Event("glasshouse:term-new-tab")); });
    await settle();
    expect(live()).toHaveLength(2);
    expect(live().map(t => t.options.screenReaderMode)).toEqual([true, true]);
    await render(false);
    expect(live().map(t => t.options.screenReaderMode)).toEqual([false, false]);
    await render(true);
    expect(live().map(t => t.options.screenReaderMode)).toEqual([true, true]);
  });
});

describe("the terminal's tab strip", () => {
  const strip = () => host.querySelector<HTMLElement>(".term-head")!;
  const tabs = () => [...host.querySelectorAll<HTMLElement>("[role=tablist] [role=tab]")];
  const plus = () => host.querySelector<HTMLButtonElement>("button[aria-label='New terminal tab']")!;
  const items = () => [...host.querySelectorAll<HTMLElement>("[role=menu] [role=menuitem]")];
  const press = (el: Element, key: string) => act(() => {
    el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  });
  const newTab = async () => {
    act(() => { window.dispatchEvent(new Event("glasshouse:term-new-tab")); });
    await settle();
  };
  const twoProfiles = () => vi.mocked(listShellProfiles).mockResolvedValueOnce([
    { id: "bash", label: "Bash", kind: "shell", exec: "/bin/bash", args: [] },
    { id: "zsh", label: "Zsh", kind: "shell", exec: "/bin/zsh", args: [] },
  ] as Awaited<ReturnType<typeof listShellProfiles>>);

  it("is a named tablist of tabs, each with its close button beside it", async () => {
    await render();
    const list = host.querySelector("[role=tablist]")!;
    expect(list.getAttribute("aria-label")).toBe("Terminal tabs");
    expect(tabs()).toHaveLength(1);
    const tab = tabs()[0];
    expect(tab.textContent).toBe("sh · bash");
    expect(tab.getAttribute("aria-selected")).toBe("true");
    expect(tab.tabIndex).toBe(0);
    const close = tab.parentElement!.querySelector("button.close")!;
    expect(tab.contains(close)).toBe(false);
    expect(close.getAttribute("aria-label")).toBe("Close sh · bash");
    expect((close as HTMLElement).tabIndex).toBe(-1);
    // One profile: + opens a tab of it, no menu.
    expect(plus().hasAttribute("aria-haspopup")).toBe(false);
  });

  it("is its own region, before the screen; the drawer stays the Terminal landmark", async () => {
    await render();
    const drawer = host.querySelector(".term-drawer")!;
    expect(drawer.getAttribute("role")).toBe("region");
    expect(drawer.getAttribute("aria-label")).toBe("Terminal");
    expect(drawer.hasAttribute("data-region")).toBe(false);
    expect([...drawer.querySelectorAll("[data-region]")].map(r => r.getAttribute("data-region"))).toEqual(["tabs", "terminal"]);
    expect(strip().getAttribute("data-region")).toBe("tabs");
    expect(drawer.hasAttribute("aria-hidden")).toBe(false);
    // Closed, it only slides out of view: screen readers don't get it.
    act(() => root.render(
      <TerminalDrawer open={false} cwd="/h" profile={null} follow={false}
        height={200} onHeightChange={() => {}} onClose={() => {}} />,
    ));
    await settle();
    expect(drawer.getAttribute("aria-hidden")).toBe("true");
  });

  it("moves along the tabs with the arrow keys, Home and End, showing each; Delete closes one", async () => {
    await render();
    await newTab();
    await newTab();
    expect(tabs().map(t => t.getAttribute("aria-selected"))).toEqual(["false", "false", "true"]);
    tabs()[2].focus();
    await press(tabs()[2], "ArrowRight");
    expect(tabs().map(t => t.tabIndex)).toEqual([0, -1, -1]);
    expect(document.activeElement).toBe(tabs()[0]);
    await press(tabs()[0], "ArrowLeft");
    expect(tabs()[2].getAttribute("aria-selected")).toBe("true");
    await press(tabs()[2], "Home");
    expect(document.activeElement).toBe(tabs()[0]);
    await press(tabs()[0], "End");
    expect(document.activeElement).toBe(tabs()[2]);
    expect(live()).toHaveLength(3);
    await press(tabs()[2], "Delete");
    await settle();
    expect(tabs()).toHaveLength(2);
    expect(live()).toHaveLength(2);
    expect(tabs()[1].getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(tabs()[1]);
    // A middle click still closes a tab.
    act(() => { tabs()[0].parentElement!.dispatchEvent(new MouseEvent("auxclick", { bubbles: true, button: 1 })); });
    await settle();
    expect(tabs()).toHaveLength(1);
  });

  it("closes a tab from its close button", async () => {
    await render();
    await newTab();
    act(() => { (tabs()[0].parentElement!.querySelector("button.close") as HTMLElement).click(); });
    await settle();
    expect(tabs()).toHaveLength(1);
    expect(tabs()[0].getAttribute("aria-selected")).toBe("true");
  });

  it("with several profiles, + is a menu button: arrows, Enter to pick, Escape back to +", async () => {
    twoProfiles();
    await render();
    expect(plus().getAttribute("aria-haspopup")).toBe("menu");
    expect(plus().getAttribute("aria-expanded")).toBe("false");
    act(() => { plus().click(); });
    await settle();
    expect(plus().getAttribute("aria-expanded")).toBe("true");
    expect(host.querySelector("[role=menu]")!.getAttribute("aria-label")).toBe("New terminal tab");
    expect(items().map(i => i.textContent)).toEqual(["sh · bash", "sh · zsh"]);
    expect(items().every(i => i.tagName === "BUTTON")).toBe(true);
    expect(document.activeElement).toBe(items()[0]);
    await press(items()[0], "ArrowDown");
    expect(document.activeElement).toBe(items()[1]);
    await press(items()[1], "ArrowDown");
    expect(document.activeElement).toBe(items()[0]);
    await press(items()[0], "ArrowUp");
    expect(document.activeElement).toBe(items()[1]);
    await press(items()[1], "Escape");
    expect(host.querySelector("[role=menu]")).toBeNull();
    expect(document.activeElement).toBe(plus());
    // Down on + opens it too; Enter picks.
    await press(plus(), "ArrowDown");
    await settle();
    expect(document.activeElement).toBe(items()[0]);
    await press(items()[0], "ArrowDown");
    await press(items()[1], "Enter");
    await settle();
    expect(host.querySelector("[role=menu]")).toBeNull();
    expect(tabs().map(t => t.textContent)).toEqual(["sh · bash", "sh · zsh"]);
    expect(tabs()[1].getAttribute("aria-selected")).toBe("true");
  });
});

describe("keys in the terminal", () => {
  const key = (k: string, mods: Partial<Record<"ctrlKey" | "shiftKey" | "altKey" | "metaKey", boolean>> = {}) =>
    terminalKeyFilter({ key: k, ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, ...mods });

  it("gives plain F6 to the program and Shift+F6 to the window", () => {
    // true: xterm sends the key on to the program; false: the window has it.
    expect(key("F6")).toBe(true);
    expect(key("F6", { shiftKey: true })).toBe(false);
    expect(key("F6", { ctrlKey: true })).toBe(true);
    expect(key("F6", { shiftKey: true, altKey: true })).toBe(true);
  });

  it("gives F11 to the window and everything else to the program", () => {
    expect(key("F11")).toBe(false);
    expect(key("F11", { shiftKey: true })).toBe(true);
    expect(key("Tab")).toBe(true);
    expect(key("F5")).toBe(true);
  });
});
