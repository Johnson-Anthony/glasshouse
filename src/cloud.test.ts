// The words for cloud files say only what each platform knows.
import { describe, expect, it } from "vitest";
import { cloudPreviewNote, cloudSkippedNote, cloudWords } from "./cloud";

describe("cloud wording", () => {
  it("says a Windows file isn't downloaded, and a Linux one only where it is", () => {
    expect(cloudWords(true)).toBe("not downloaded");
    expect(cloudWords(false)).toBe("on a cloud mount; may need downloading");
    expect(cloudPreviewNote(true)).toBe("This file isn't downloaded. A preview would download it.");
    expect(cloudPreviewNote(false)).toBe("This file is on a cloud mount. A preview may download it.");
  });

  it("counts the files a search left unread", () => {
    expect(cloudSkippedNote(0, true)).toBeNull();
    expect(cloudSkippedNote(1, true)).toBe("1 file that isn't downloaded wasn't searched");
    expect(cloudSkippedNote(12, true)).toBe("12 files that aren't downloaded weren't searched");
    expect(cloudSkippedNote(1, false)).toBe("1 file on a cloud mount wasn't searched (it may need downloading)");
    expect(cloudSkippedNote(12, false)).toBe("12 files on a cloud mount weren't searched (they may need downloading)");
  });
});
