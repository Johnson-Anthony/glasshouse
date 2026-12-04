import { afterEach, describe, expect, it, vi } from "vitest";
import { systemLocale } from "./api";
import { formatDate, formatSize } from "./locale";
import { loadSystemLocale } from "./systemLocale";

vi.mock("./api", () => ({ systemLocale: vi.fn() }));
const asked = vi.mocked(systemLocale);

const at = new Date(2026, 10, 23, 14, 5).getTime();

afterEach(() => {
  vi.useRealTimers();
  asked.mockReset();
});

describe("loadSystemLocale", () => {
  it("uses the system's regional format for dates and numbers", async () => {
    asked.mockResolvedValue({ time: "de-DE", numeric: "de-DE", collate: "de-DE" });
    await loadSystemLocale();
    expect(formatDate(at)).toBe("23.11.2026, 14:05");
    expect(formatSize(5.2 * 1024)).toBe("5,2 kB");
  });

  it("keeps ISO dates when the system names no locale (C or POSIX)", async () => {
    asked.mockResolvedValue({ time: null, numeric: null, collate: null });
    await loadSystemLocale();
    expect(formatDate(at)).toBe("2026-11-23 14:05");
  });

  it("keeps the defaults with no backend, and when the command fails", async () => {
    asked.mockResolvedValue(null);
    await loadSystemLocale();
    expect(formatDate(at)).toBe("2026-11-23 14:05");
    asked.mockRejectedValue(new Error("no such command"));
    await expect(loadSystemLocale()).resolves.toBeUndefined();
    expect(formatDate(at)).toBe("2026-11-23 14:05");
  });

  it("doesn't hold the first render past its wait, and a late answer still applies", async () => {
    vi.useFakeTimers();
    let answer!: (v: { time: string; numeric: string; collate: string }) => void;
    asked.mockReturnValue(new Promise(resolve => { answer = resolve; }));
    let done = false;
    const waited = loadSystemLocale(50).then(() => { done = true; });
    await vi.advanceTimersByTimeAsync(49);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await waited;
    expect(done).toBe(true);
    expect(formatDate(at)).toBe("2026-11-23 14:05");
    answer({ time: "en-GB", numeric: "en-GB", collate: "en-GB" });
    await vi.advanceTimersByTimeAsync(0);
    expect(formatDate(at)).toBe("23/11/2026, 14:05");
  });
});
