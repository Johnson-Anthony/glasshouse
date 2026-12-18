import { describe, expect, it, vi } from "vitest";
import { MENU_HINT, menuHint, showMenuHint } from "./menuHint";
import type { IntegrationStatus } from "./api";

const STATUS: IntegrationStatus = {
  supported: true,
  program: "/home/u/Apps/glasshouse.AppImage",
  folders: { on: false, detail: "", warning: null },
  menu: { on: false, detail: "", warning: null },
  fileManager: null,
  dialogs: null,
  limits: [],
};

describe("the app menu hint", () => {
  it("shows on a first run from an AppImage whose menu switch is off", () => {
    expect(menuHint(true, STATUS)).toBe(MENU_HINT);
  });

  it("stays quiet otherwise", () => {
    expect(menuHint(false, STATUS)).toBeNull();
    expect(menuHint(true, { ...STATUS, menu: null })).toBeNull();
    expect(menuHint(true, { ...STATUS, menu: { on: true, detail: "", warning: null } })).toBeNull();
  });

  it("asks for the status only on a first run", async () => {
    const status = vi.fn(async () => STATUS);
    const show = vi.fn();
    showMenuHint(false, show, status);
    expect(status).not.toHaveBeenCalled();
    showMenuHint(true, show, status);
    await vi.waitFor(() => expect(show).toHaveBeenCalledWith(MENU_HINT));
    expect(show).toHaveBeenCalledTimes(1);
  });
});
