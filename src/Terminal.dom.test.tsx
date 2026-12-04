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
