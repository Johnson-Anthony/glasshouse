import { describe, expect, it } from "vitest";
import {
  conflictMessage,
  copyName,
  findConflicts,
  isInside,
  leftDetails,
  pickFreeName,
  planSteps,
  runTransfer,
  splitExt,
  summarize,
  type ExistingEntry,
  type TransferDeps,
} from "./transfer";
import type { TransferPolicy, TransferReport } from "./api";

const file = (name: string): ExistingEntry => ({ name, kind: "text" });
const folder = (name: string): ExistingEntry => ({ name, kind: "folder" });
const takenIn = (...names: string[]) => (n: string) => names.includes(n);

describe("splitExt", () => {
  it("splits files at the last dot", () => {
    expect(splitExt("report.pdf", false)).toEqual(["report", ".pdf"]);
    expect(splitExt("a.b.c", false)).toEqual(["a.b", ".c"]);
    expect(splitExt("Makefile", false)).toEqual(["Makefile", ""]);
  });

  it("keeps .tar.* together", () => {
    expect(splitExt("src.tar.gz", false)).toEqual(["src", ".tar.gz"]);
    expect(splitExt("src.TAR.ZST", false)).toEqual(["src", ".TAR.ZST"]);
  });

  it("gives dotfiles and folders no extension", () => {
    expect(splitExt(".bashrc", false)).toEqual([".bashrc", ""]);
    expect(splitExt("v1.2", true)).toEqual(["v1.2", ""]);
  });
});

describe("copyName", () => {
  it("numbers from the second copy", () => {
    expect(copyName("a.txt", false, 1)).toBe("a (copy).txt");
    expect(copyName("a.txt", false, 2)).toBe("a (copy 2).txt");
    expect(copyName("photos", true, 3)).toBe("photos (copy 3)");
  });
});

describe("pickFreeName", () => {
  it("keeps a free name", () => {
    expect(pickFreeName("a.txt", false, takenIn())).toBe("a.txt");
  });

  it("walks copy, copy 2, copy 3", () => {
    expect(pickFreeName("a.txt", false, takenIn("a.txt"))).toBe("a (copy).txt");
    expect(pickFreeName("a.txt", false, takenIn("a.txt", "a (copy).txt"))).toBe("a (copy 2).txt");
    expect(pickFreeName("a.txt", false, takenIn("a.txt", "a (copy).txt", "a (copy 2).txt")))
      .toBe("a (copy 3).txt");
  });

  it("continues an existing copy suffix instead of stacking", () => {
    expect(pickFreeName("a (copy).txt", false, takenIn("a (copy).txt"))).toBe("a (copy 2).txt");
    expect(pickFreeName("a (copy 7).txt", false, takenIn("a (copy 7).txt"))).toBe("a (copy 8).txt");
  });

  it("names folders and dotfiles without splitting", () => {
    expect(pickFreeName("v1.2", true, takenIn("v1.2"))).toBe("v1.2 (copy)");
    expect(pickFreeName(".env", false, takenIn(".env"))).toBe(".env (copy)");
    expect(pickFreeName("x.tar.gz", false, takenIn("x.tar.gz"))).toBe("x (copy).tar.gz");
  });
});

describe("isInside", () => {
  it("matches the path itself and descendants only", () => {
    expect(isInside("/a/b", "/a/b", false)).toBe(true);
    expect(isInside("/a/b/c", "/a/b", false)).toBe(true);
    expect(isInside("/a/bc", "/a/b", false)).toBe(false);
    expect(isInside("/a", "/a/b", false)).toBe(false);
    expect(isInside("/a/b/", "/a/b", false)).toBe(true);
  });

  it("is case- and separator-insensitive on Windows only", () => {
    expect(isInside("C:\\Users\\Me\\x", "c:/users/me", true)).toBe(true);
    expect(isInside("/A/b", "/a", false)).toBe(false);
  });
});

describe("planSteps", () => {
  it("passes free names through", () => {
    expect(planSteps([{ path: "/src/a.txt" }], "/dst", [file("b.txt")], "copy", "keep-both", false))
      .toEqual([{ action: "transfer", src: "/src/a.txt", dst: "/dst/a.txt" }]);
  });

  it("copies in place under a copy name (never onto the source)", () => {
    const steps = planSteps(
      [{ path: "/d/a.txt", isDir: false }, { path: "/d/pics", isDir: true }],
      "/d",
      [file("a.txt"), folder("pics"), file("a (copy).txt")],
      "copy", "keep-both", false,
    );
    expect(steps).toEqual([
      { action: "transfer", src: "/d/a.txt", dst: "/d/a (copy 2).txt" },
      { action: "transfer", src: "/d/pics", dst: "/d/pics (copy)" },
    ]);
  });

  it("uses the listing's kind when the item's is unknown", () => {
    const steps = planSteps([{ path: "/d/v1.2" }], "/d", [folder("v1.2")], "copy", "keep-both", false);
    expect(steps[0]).toMatchObject({ dst: "/d/v1.2 (copy)" });
  });

  it("skips a move into its own folder", () => {
    expect(planSteps([{ path: "/d/a.txt" }], "/d/", [file("a.txt")], "move", "replace", false))
      .toEqual([{ action: "skip", src: "/d/a.txt", reason: "same-place" }]);
  });

  it("skips a folder going into itself or below", () => {
    for (const dst of ["/d/f", "/d/f/sub"]) {
      expect(planSteps([{ path: "/d/f", isDir: true }], dst, [], "copy", "keep-both", false))
        .toEqual([{ action: "skip", src: "/d/f", reason: "into-itself" }]);
    }
  });

  it("applies the conflict policy", () => {
    const items = [{ path: "/src/a.txt" }, { path: "/src/new.txt" }];
    const existing = [file("a.txt")];
    expect(planSteps(items, "/dst", existing, "copy", "keep-both", false)).toEqual([
      { action: "transfer", src: "/src/a.txt", dst: "/dst/a (copy).txt" },
      { action: "transfer", src: "/src/new.txt", dst: "/dst/new.txt" },
    ]);
    expect(planSteps(items, "/dst", existing, "move", "replace", false)).toEqual([
      { action: "transfer", src: "/src/a.txt", dst: "/dst/a.txt", replace: "/dst/a.txt" },
      { action: "transfer", src: "/src/new.txt", dst: "/dst/new.txt" },
    ]);
    expect(planSteps(items, "/dst", existing, "copy", "skip", false)).toEqual([
      { action: "skip", src: "/src/a.txt", reason: "conflict" },
      { action: "transfer", src: "/src/new.txt", dst: "/dst/new.txt" },
    ]);
  });

  it("never replaces what the same batch just created", () => {
    const steps = planSteps(
      [{ path: "/x/a.txt" }, { path: "/y/a.txt" }, { path: "/z/a (copy).txt" }],
      "/dst", [], "copy", "replace", false,
    );
    expect(steps.map(s => s.action === "transfer" && s.dst)).toEqual([
      "/dst/a.txt", "/dst/a (copy).txt", "/dst/a (copy 2).txt",
    ]);
  });

  it("keeps both instead of trashing a folder that holds the source", () => {
    const steps = planSteps([{ path: "/a/x/x", isDir: true }], "/a", [folder("x")], "move", "replace", false);
    expect(steps).toEqual([{ action: "transfer", src: "/a/x/x", dst: "/a/x (copy)" }]);
  });

  it("matches names case-insensitively on Windows and replaces the real name", () => {
    const steps = planSteps([{ path: "C:\\src\\README.md" }], "C:\\dst", [file("readme.md")], "copy", "replace", true);
    expect(steps).toEqual([
      { action: "transfer", src: "C:\\src\\README.md", dst: "C:\\dst\\README.md", replace: "C:\\dst\\readme.md" },
    ]);
    expect(planSteps([{ path: "/src/README.md" }], "/dst", [file("readme.md")], "copy", "skip", false))
      .toEqual([{ action: "transfer", src: "/src/README.md", dst: "/dst/README.md" }]);
  });
});

describe("planSteps off Windows", () => {
  it("treats a backslash as part of the name", () => {
    expect(planSteps([{ path: "/d/a\\b.txt" }], "/d", [file("a\\b.txt")], "copy", "keep-both", false))
      .toEqual([{ action: "transfer", src: "/d/a\\b.txt", dst: "/d/a\\b (copy).txt" }]);
  });
});

describe("findConflicts", () => {
  it("lists only names held by a different item", () => {
    const items = [{ path: "/d/a.txt" }, { path: "/src/b.txt" }, { path: "/src/c.txt" }, { path: "/src/b.txt" }];
    expect(findConflicts(items, "/d", [file("a.txt"), file("b.txt")], false)).toEqual(["b.txt"]);
  });
});

function fakeDeps(listing: ExistingEntry[], answer: "keep-both" | "replace" | "skip" | null) {
  const calls: string[] = [];
  const deps: TransferDeps = {
    list: async () => listing,
    ask: async (names) => { calls.push(`ask ${names.join(",")}`); return answer; },
    copy: async (s, d) => { calls.push(`copy ${s} ${d}`); },
    move: async (s, d) => {
      if (s.includes("locked")) throw new Error("permission denied");
      calls.push(`move ${s} ${d}`);
    },
    trash: async (p) => { calls.push(`trash ${p}`); },
    windows: false,
  };
  return { deps, calls };
}

describe("runTransfer", () => {
  it("does not ask when nothing conflicts", async () => {
    const { deps, calls } = fakeDeps([file("a.txt")], null);
    const res = await runTransfer([{ path: "/d/a.txt" }], "/d", "copy", deps);
    expect(calls).toEqual(["copy /d/a.txt /d/a (copy).txt"]);
    expect(res?.done).toEqual([{ src: "/d/a.txt", dst: "/d/a (copy).txt" }]);
  });

  it("does nothing when the question is cancelled", async () => {
    const { deps, calls } = fakeDeps([file("a.txt")], null);
    expect(await runTransfer([{ path: "/s/a.txt" }, { path: "/s/b.txt" }], "/d", "copy", deps)).toBeNull();
    expect(calls).toEqual(["ask a.txt"]);
  });

  it("trashes before replacing and records failures per item", async () => {
    const { deps, calls } = fakeDeps([file("a.txt")], "replace");
    const res = await runTransfer([{ path: "/s/a.txt" }, { path: "/locked/b.txt" }], "/d", "move", deps);
    expect(calls).toEqual(["ask a.txt", "trash /d/a.txt", "move /s/a.txt /d/a.txt"]);
    expect(res).toEqual({
      done: [{ src: "/s/a.txt", dst: "/d/a.txt" }],
      replaced: ["/d/a.txt"],
      skipped: [],
      left: [],
      followed: 0,
      failed: [{ src: "/locked/b.txt", error: "permission denied" }],
    });
  });

  it("skips the transfer if the existing item can't be trashed", async () => {
    const { deps, calls } = fakeDeps([file("a.txt")], "replace");
    deps.trash = async () => { throw new Error("no trash here"); };
    const res = await runTransfer([{ path: "/s/a.txt" }], "/d", "copy", deps);
    expect(calls).toEqual(["ask a.txt"]);
    expect(res?.done).toEqual([]);
    expect(res?.failed[0].error).toMatch(/no trash here/);
  });

  it("fails everything, touching nothing, if the destination can't be listed", async () => {
    const { deps, calls } = fakeDeps([], "keep-both");
    deps.list = async () => { throw new Error("EACCES"); };
    const res = await runTransfer([{ path: "/s/a.txt" }], "/d", "copy", deps);
    expect(calls).toEqual([]);
    expect(res?.failed).toEqual([{ src: "/s/a.txt", error: "can't read /d: EACCES" }]);
  });

  it("stops at a cancelled copy and keeps what was done", async () => {
    const { deps, calls } = fakeDeps([file("c.txt")], "skip");
    const copy = deps.copy;
    deps.copy = async (s, d) => {
      if (s.endsWith("b.txt")) throw "cancelled"; // as the backend rejects
      await copy(s, d, {});
    };
    const items = ["a.txt", "b.txt", "c.txt", "d.txt"].map(n => ({ path: `/s/${n}` }));
    const res = await runTransfer(items, "/d", "copy", deps);
    // a.txt was copied; b.txt was cancelled, so d.txt never started.
    expect(calls).toEqual(["ask c.txt", "copy /s/a.txt /d/a.txt"]);
    expect(res?.done).toEqual([{ src: "/s/a.txt", dst: "/d/a.txt" }]);
    expect(res?.failed).toEqual([]);
    expect(res?.cancelled).toBe(2);
    // The skip after the cancel is still reported.
    expect(res?.skipped).toEqual([{ src: "/s/c.txt", reason: "conflict" }]);
    expect(summarize(res!, "copy", false).message)
      .toBe("copied 1 item, skipped 1 that already exist, cancelled: 2 items not copied");
  });
});

// A listing keeps the path it was asked for, so /link/sub and /real/sub can
// be one folder in two tabs; `real` says where each folder really is.
describe("one folder under two paths", () => {
  const real = async (p: string) => p.replace(/^\/link(?=\/|$)/, "/real");

  it("a move onto the folder the item is already in does nothing, and asks nothing", async () => {
    const { deps, calls } = fakeDeps([file("a.txt")], "replace");
    deps.real = real;
    const res = await runTransfer([{ path: "/real/sub/a.txt" }], "/link/sub", "move", deps);
    expect(calls).toEqual([]);
    expect(res?.skipped).toEqual([{ src: "/real/sub/a.txt", reason: "same-place" }]);
  });

  it("a copy there is a duplicate, at the path the drop was on", async () => {
    const { deps, calls } = fakeDeps([file("a.txt")], "replace");
    deps.real = real;
    await runTransfer([{ path: "/real/sub/a.txt" }], "/link/sub", "copy", deps);
    expect(calls).toEqual(["copy /real/sub/a.txt /link/sub/a (copy).txt"]);
  });

  it("a folder doesn't go into itself by its other path", async () => {
    const { deps, calls } = fakeDeps([], "replace");
    deps.real = real;
    const res = await runTransfer([{ path: "/link/sub", isDir: true }], "/real/sub/deep", "move", deps);
    expect(calls).toEqual([]);
    expect(res?.skipped).toEqual([{ src: "/link/sub", reason: "into-itself" }]);
  });

  it("Replace never trashes a folder that holds the source by another path", async () => {
    const { deps, calls } = fakeDeps([folder("box")], "replace");
    deps.real = real;
    await runTransfer([{ path: "/link/box/inner/box", isDir: true }], "/real", "move", deps);
    expect(calls).toEqual(["ask box", "move /link/box/inner/box /real/box (copy)"]);
  });

  it("an item that is a link itself counts as the link: only folders are resolved", async () => {
    const { deps, calls } = fakeDeps([], "replace");
    const asked: string[] = [];
    deps.real = p => { asked.push(p); return real(p); };
    await runTransfer([{ path: "/link" }], "/elsewhere", "move", deps);
    expect(asked.sort()).toEqual(["/", "/elsewhere"]);
    expect(calls).toEqual(["move /link /elsewhere/link"]);
  });

  it("on Windows, a mapped drive and its share are one place", async () => {
    const { deps, calls } = fakeDeps([file("a.txt")], "replace");
    deps.windows = true;
    // What canonicalize gives for both.
    deps.real = async p => p.replace(/^(?:Z:|\\\\nas\\media)/i, "\\\\?\\UNC\\nas\\media");
    const res = await runTransfer([{ path: "Z:\\photos\\a.txt" }], "\\\\NAS\\media\\photos", "move", deps);
    expect(calls).toEqual([]);
    expect(res?.skipped).toEqual([{ src: "Z:\\photos\\a.txt", reason: "same-place" }]);
  });

  it("a folder that can't be resolved is compared as written", async () => {
    const { deps, calls } = fakeDeps([file("a.txt")], "skip");
    deps.real = async () => { throw new Error("gone"); };
    const res = await runTransfer([{ path: "/d/a.txt" }], "/d", "move", deps);
    expect(calls).toEqual([]);
    expect(res?.skipped).toEqual([{ src: "/d/a.txt", reason: "same-place" }]);
  });

  it("without `real`, paths are compared as written", async () => {
    const { deps, calls } = fakeDeps([file("a.txt")], "skip");
    const res = await runTransfer([{ path: "/real/sub/a.txt" }], "/link/sub", "move", deps);
    expect(calls).toEqual(["ask a.txt"]);
    expect(res?.skipped).toEqual([{ src: "/real/sub/a.txt", reason: "conflict" }]);
  });
});

describe("runTransfer with entries the destination can't hold", () => {
  /** Deps whose copy and move answer with `reports`, in order. */
  function reporting(reports: Array<TransferReport | undefined>) {
    const policies: TransferPolicy[] = [];
    const run = async (_s: string, _d: string, policy: TransferPolicy) => {
      policies.push(policy);
      return reports.shift();
    };
    const deps: TransferDeps = {
      list: async () => [], ask: async () => null, copy: run, move: run, trash: async () => {}, windows: false,
    };
    return { deps, policies };
  }
  const items = [{ path: "/src/dir" }, { path: "/src/link" }, { path: "/src/b.txt" }];

  it("collects what was left out, and passes each item's policy to the next", async () => {
    const { deps, policies } = reporting([
      { done: true, skipped: [{ path: "/src/dir/pipe", kind: "special" }], followed: 2, policy: { link: "follow" } },
      // The item itself was skipped: nothing was made of it.
      { done: false, skipped: [{ path: "/src/link", kind: "link" }], followed: 0, policy: { link: "follow", name: "skip" } },
      undefined,
    ]);
    const res = (await runTransfer(items, "/dst", "copy", deps))!;
    expect(policies).toEqual([{}, { link: "follow" }, { link: "follow", name: "skip" }]);
    expect(res.done).toEqual([
      { src: "/src/dir", dst: "/dst/dir", left: [{ path: "/src/dir/pipe", kind: "special" }], followed: 2 },
      { src: "/src/b.txt", dst: "/dst/b.txt" },
    ]);
    expect(res.left).toEqual([{ path: "/src/dir/pipe", kind: "special" }, { path: "/src/link", kind: "link" }]);
    expect(res.followed).toBe(2);
    expect(res.failed).toEqual([]);
  });

  it("says how many of each kind were skipped, and for a move that they're still there", async () => {
    const left = [
      { path: "/src/dir/l1", kind: "link" as const }, { path: "/src/dir/l2", kind: "link" as const },
      { path: "/src/dir/a:b", kind: "name" as const }, { path: "/src/dir/pipe", kind: "special" as const },
      { path: "/src/dir/locked", kind: "error" as const },
    ];
    const res = { done: [{ src: "/src/dir", dst: "/dst/dir", left }], replaced: [], skipped: [], left, followed: 1, failed: [] };
    expect(summarize(res, "copy", false)).toEqual({
      message: "copied 1 item, copied what 1 link points to, skipped 2 links, 1 with a name not allowed there, " +
        "1 special file, 1 that couldn't be read or written",
      variant: "warning",
    });
    expect(summarize({ ...res, followed: 0 }, "move", false).message).toBe(
      "moved 1 item, skipped 2 links, 1 with a name not allowed there, 1 special file, " +
      "1 that couldn't be read or written (still where they were)",
    );
    // Only skips: no "copied 0 items".
    expect(summarize({ ...res, done: [], followed: 0, left: left.slice(0, 1) }, "copy", false).message).toBe("skipped 1 link");
    expect(summarize({ ...res, followed: 2 }, "copy", false).message).toContain("copied what 2 links point to");
  });

  it("lists the skipped paths, capped", () => {
    const res = (n: number) => ({
      done: [], replaced: [], skipped: [], followed: 0, failed: [],
      left: Array.from({ length: n }, (_, i) => ({ path: `/src/l${i}`, kind: "link" as const })),
    });
    expect(leftDetails(res(0), "copy")).toBeNull();
    expect(leftDetails(res(1), "move")).toBe("Skipped 1 link. It is still where it was.\n\nlink: /src/l0");
    expect(leftDetails(res(2), "copy")).toBe("Skipped 2 links. The originals are untouched.\n\nlink: /src/l0\nlink: /src/l1");
    const many = leftDetails(res(25), "move", 3)!;
    expect(many.split("\n")).toEqual([
      "Skipped 25 links. They are still where they were.", "", "link: /src/l0", "link: /src/l1", "link: /src/l2", "…and 22 more",
    ]);
  });
});

describe("conflictMessage", () => {
  it("names one conflict, or lists up to five", () => {
    expect(conflictMessage(["a.txt"], "/home/me/docs", false)).toBe(
      '"a.txt" already exists in docs.\n\n' +
      'keep both: the new one gets a " (copy)" name.\n' +
      "replace: the existing one goes to the Trash first.",
    );
    const many = conflictMessage(["1", "2", "3", "4", "5", "6", "7"], "C:\\", true);
    expect(many.startsWith("7 items already exist in C::\n  1\n")).toBe(true);
    expect(many).toContain("  5\n  …and 2 more\n\n");
    expect(many).toContain("Recycle Bin");
  });
});

describe("summarize", () => {
  it("reports what happened", () => {
    expect(summarize({ done: [{ src: "a", dst: "b" }], replaced: [], skipped: [], left: [], followed: 0, failed: [] }, "copy", false))
      .toEqual({ message: "copied 1 item", variant: "success" });
    expect(summarize({
      done: [], replaced: [], skipped: [{ src: "/d/a", reason: "same-place" }], left: [], followed: 0, failed: [],
    }, "move", false)).toEqual({ message: "1 item already there", variant: "info" });
    expect(summarize({
      done: [{ src: "a", dst: "b" }], replaced: ["b"], skipped: [{ src: "f", reason: "into-itself" }], left: [], followed: 0, failed: [],
    }, "move", true).message).toBe(
      "moved 1 item, replaced 1 (old in the Recycle Bin), skipped 1: a folder can't go inside itself",
    );
    expect(summarize({ done: [], replaced: [], skipped: [], left: [], followed: 0, failed: [], cancelled: 3 }, "move", false))
      .toEqual({ message: "cancelled: 3 items not moved", variant: "info" });
  });
});
