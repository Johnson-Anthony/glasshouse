// The terminal picked in Preferences travels with every command that may
// start a terminal (commands/terminals.rs on Linux), and a terminal that
// can't be started rejects, so "Open in Terminal" can say why.
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

let api: typeof import("./api");

beforeAll(async () => {
  // A Tauri window, so api.ts calls the backend.
  vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
  api = await import("./api");
  vi.unstubAllGlobals();
});

beforeEach(() => {
  invoke.mockReset();
  invoke.mockResolvedValue(undefined);
  api.setExternalTerminal("");
});

describe("the external terminal setting", () => {
  it("goes with each command that can start a terminal", async () => {
    api.setExternalTerminal("foot");
    await api.spawnTerminal("/home/u/p");
    expect(invoke).toHaveBeenLastCalledWith("spawn_terminal", { path: "/home/u/p", terminal: "foot" });
    const profile = { id: "bash", name: "bash", kind: "shell", program: "/bin/bash", args: [] };
    await api.spawnTerminalProfile(profile as unknown as Parameters<typeof api.spawnTerminalProfile>[0], "/w");
    expect(invoke).toHaveBeenLastCalledWith("spawn_terminal_profile", { profile, cwd: "/w", terminal: "foot" });
    await api.openWithApp("htop.desktop", ["/w/a"]);
    expect(invoke).toHaveBeenLastCalledWith("open_with_app", { id: "htop.desktop", paths: ["/w/a"], terminal: "foot" });
    await api.openWithProgram("/usr/share/applications/htop.desktop", ["/w/a"]);
    expect(invoke).toHaveBeenLastCalledWith("open_with_program", { program: "/usr/share/applications/htop.desktop", paths: ["/w/a"], terminal: "foot" });
    invoke.mockResolvedValueOnce({ opened: true, file_type: "text/plain" });
    await api.openWithDefaultStrict("/w/a.txt");
    expect(invoke).toHaveBeenLastCalledWith("open_with_default", { path: "/w/a.txt", asText: false, terminal: "foot" });
    // Automatic: the backend picks.
    api.setExternalTerminal("");
    await api.spawnTerminal("/w");
    expect(invoke).toHaveBeenLastCalledWith("spawn_terminal", { path: "/w", terminal: "" });
  });

  it("rejects when no terminal can be started", async () => {
    invoke.mockRejectedValueOnce("$TERMINAL is “nosuch”, but nosuch isn't a program on PATH.");
    await expect(api.spawnTerminal("/w")).rejects.toThrow(/\$TERMINAL is “nosuch”/);
    invoke.mockRejectedValueOnce("No terminal emulator was found.");
    await expect(api.spawnTerminalProfile({} as Parameters<typeof api.spawnTerminalProfile>[0], "/w")).rejects.toThrow(/No terminal/);
  });
});
