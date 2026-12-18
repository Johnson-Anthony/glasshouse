import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FileEntry, SkippedItem, TransferPolicy, Trashed, TrashKey, TrashResult } from "./api";
import { pushUndo, redoLast, redoStack, undoLast, undoStack, type UndoEntry } from "./state";
import { orderRenames, runRenameSteps, type RenameStep } from "./names";
import {
  droppingTags, followingTags, getTags, resetTagStoreForTests, restoringTags, setTags, trashingTags,
} from "./tags";
import { moveTagKeys } from "./tagMap";
import {
  contentUndo, contentsUndo, copyUndo, createUndo, emptyFolderUndo, groupUndo, madeUndo, moveUndo, permissionsUndo, redoPolicy, renameStepsUndo,
  restoreUndo, trashUndo, type PermFs, type TrashFs, type UndoFs,
} from "./undoActions";

// The tag store writes through the backend; nothing here reaches it.
vi.mock("./api");

// In-memory POSIX file system. Unlike the real backend, which refuses a taken
// destination, rename/move and write here replace whatever is there, so the
// tests show that the builders' own guards keep undo and redo from
// clobbering things. Every write, mkdir and copy gets a
// new mtime from a counter; rename keeps it, as on disk.
type Node = ({ kind: "dir" } | { kind: "file"; content: string }) & { mtime: number };

class MemFs implements UndoFs {
  clock = 0;
  nodes = new Map<string, Node>([["/", { kind: "dir", mtime: 0 }]]);

  constructor(init: Record<string, string | null> = {}) {
    for (const [p, content] of Object.entries(init)) {
      if (content === null) this.mkdirSync(p);
      else this.writeSync(p, content);
    }
  }

  private parentOf(p: string) { return p.slice(0, p.lastIndexOf("/")) || "/"; }
  private under(p: string) { return [...this.nodes.keys()].filter(k => k === p || k.startsWith(p + "/")); }
  private need(p: string) {
    const n = this.nodes.get(p);
    if (!n) throw new Error(`no such file: ${p}`);
    return n;
  }
  mkdirSync(p: string) {
    for (let cur = p; cur !== "/" && !this.nodes.has(cur); cur = this.parentOf(cur)) this.nodes.set(cur, { kind: "dir", mtime: ++this.clock });
  }
  writeSync(p: string, content: string) {
    this.mkdirSync(this.parentOf(p));
    this.nodes.set(p, { kind: "file", content, mtime: ++this.clock });
  }
  /** Snapshot as {path: content | null for folders}, for comparisons. */
  tree(): Record<string, string | null> {
    const out: Record<string, string | null> = {};
    for (const [k, n] of [...this.nodes].sort()) if (k !== "/") out[k] = n.kind === "file" ? n.content : null;
    return out;
  }

  async rename(from: string, to: string) {
    this.need(from);
    this.need(this.parentOf(to));
    const moved = this.under(from).map(k => [k, this.nodes.get(k)!] as const);
    for (const k of this.under(to)) this.nodes.delete(k);
    for (const [k] of moved) this.nodes.delete(k);
    for (const [k, n] of moved) this.nodes.set(to + k.slice(from.length), n);
  }
  /** As the backend with a policy: the entries at `policy.paths` are left
   *  out, with what's under them. */
  private going(from: string, policy?: TransferPolicy) {
    const out = policy?.paths ?? [];
    return this.under(from).filter(k => !out.some(p => k === p || k.startsWith(p + "/")));
  }
  /** A move leaves what it skips where it was, under the folders above it. */
  async move(from: string, to: string, policy?: TransferPolicy) {
    const out = policy?.paths ?? [];
    if (out.length === 0) return this.rename(from, to);
    this.need(from);
    const above = new Set<string>();
    for (const p of out) for (let cur = this.parentOf(p); cur.length >= from.length; cur = this.parentOf(cur)) above.add(cur);
    for (const k of this.going(from, policy)) {
      this.nodes.set(to + k.slice(from.length), this.nodes.get(k)!);
      if (!above.has(k)) this.nodes.delete(k);
    }
  }
  async copy(from: string, to: string, policy?: TransferPolicy) {
    this.need(from);
    for (const k of this.going(from, policy)) this.nodes.set(to + k.slice(from.length), { ...this.nodes.get(k)!, mtime: ++this.clock });
  }
  /** As the backend's move_back: into `to`, folders merging, nothing
   *  replaced, and nothing moved if a name is taken. */
  async moveBack(from: string, to: string) {
    if (!this.nodes.has(to)) return this.rename(from, to);
    const moving = this.under(from).filter(k => k !== from).map(k => [to + k.slice(from.length), this.nodes.get(k)!] as const);
    for (const [k, n] of moving) {
      const there = this.nodes.get(k);
      if (there && !(there.kind === "dir" && n.kind === "dir")) {
        throw new Error(`"${k.slice(k.lastIndexOf("/") + 1)}" already exists in ${this.parentOf(k)}`);
      }
    }
    for (const [k, n] of moving) if (!this.nodes.has(k)) this.nodes.set(k, n);
    for (const k of this.under(from)) this.nodes.delete(k);
  }
  async remove(p: string, recursive: boolean) {
    const n = this.need(p);
    const inside = this.under(p).filter(k => k !== p);
    if (n.kind === "dir" && inside.length > 0 && !recursive) throw new Error("Directory not empty");
    for (const k of this.under(p)) this.nodes.delete(k);
  }
  async mkdir(p: string) { this.mkdirSync(p); }
  async read(p: string) {
    const n = this.need(p);
    if (n.kind !== "file") throw new Error(`not a file: ${p}`);
    return n.content;
  }
  async overwrite(p: string, content: string) { this.need(p); this.nodes.set(p, { kind: "file", content, mtime: ++this.clock }); }
  async write(p: string, content: string) { this.need(this.parentOf(p)); this.nodes.set(p, { kind: "file", content, mtime: ++this.clock }); }
  async list(dir: string): Promise<FileEntry[]> {
    if (this.need(dir).kind !== "dir") throw new Error(`not a folder: ${dir}`);
    const prefix = dir === "/" ? "/" : dir + "/";
    return [...this.nodes]
      .filter(([k]) => k.startsWith(prefix) && k !== dir && !k.slice(prefix.length).includes("/"))
      .map(([k, n]) => ({
        name: k.slice(prefix.length), path: k, kind: n.kind === "dir" ? "folder" : "text",
        size: n.kind === "file" ? new TextEncoder().encode(n.content).length : 0,
        modified_ms: n.mtime, hidden: false, ext: "", is_symlink: false, lossy: false, git: null,
      }));
  }
}

beforeEach(() => {
  undoStack.length = 0;
  redoStack.length = 0;
});

/** Let copyUndo's background fingerprinting finish (MemFs is all
 *  microtasks), as it does in the app long before anyone edits a copy. */
const settle = () => new Promise(r => setTimeout(r, 0));

/** Push `entry` (the action has already been done on `fs`), then undo, redo
 *  and undo again, checking the tree after each step. */
async function roundTrip(fs: MemFs, entry: UndoEntry, before: Record<string, string | null>) {
  const after = fs.tree();
  pushUndo(entry);
  expect(await undoLast()).toEqual({ status: "done", label: entry.label });
  expect(fs.tree()).toEqual(before);
  expect(await redoLast()).toEqual({ status: "done", label: entry.label });
  expect(fs.tree()).toEqual(after);
  expect(await undoLast()).toEqual({ status: "done", label: entry.label });
  expect(fs.tree()).toEqual(before);
}

describe("moveUndo", () => {
  it("round-trips a rename", async () => {
    const fs = new MemFs({ "/d/a.txt": "A" });
    const before = fs.tree();
    await fs.rename("/d/a.txt", "/d/b.txt");
    await roundTrip(fs, moveUndo("rename", [{ src: "/d/a.txt", dst: "/d/b.txt" }], "rename", fs), before);
  });

  it("round-trips a multi-item move, folders included", async () => {
    const fs = new MemFs({ "/src/one.txt": "1", "/src/dir/inner.txt": "in", "/dst": null });
    const before = fs.tree();
    const items = [{ src: "/src/one.txt", dst: "/dst/one.txt" }, { src: "/src/dir", dst: "/dst/dir" }];
    for (const { src, dst } of items) await fs.move(src, dst);
    await roundTrip(fs, moveUndo("move", items, "move", fs), before);
  });

  it("undo refuses to overwrite something now at the old name", async () => {
    const fs = new MemFs({ "/d/a.txt": "A" });
    await fs.rename("/d/a.txt", "/d/b.txt");
    await fs.write("/d/a.txt", "new work");
    pushUndo(moveUndo("rename", [{ src: "/d/a.txt", dst: "/d/b.txt" }], "rename", fs));
    const r = await undoLast();
    expect(r.status).toBe("failed");
    expect(fs.tree()).toEqual({ "/d": null, "/d/a.txt": "new work", "/d/b.txt": "A" });
  });

  it("redo refuses to overwrite something now at the new name", async () => {
    const fs = new MemFs({ "/d/a.txt": "A" });
    await fs.rename("/d/a.txt", "/d/b.txt");
    pushUndo(moveUndo("rename", [{ src: "/d/a.txt", dst: "/d/b.txt" }], "rename", fs));
    await undoLast();
    await fs.write("/d/b.txt", "new work");
    const r = await redoLast();
    expect(r.status).toBe("failed");
    expect(fs.tree()).toEqual({ "/d": null, "/d/a.txt": "A", "/d/b.txt": "new work" });
  });
});

describe("copyUndo", () => {
  it("round-trips a copy of files and folders", async () => {
    const fs = new MemFs({ "/a/f.txt": "F", "/a/sub/g.txt": "G", "/b": null });
    const before = fs.tree();
    const items = [{ src: "/a/f.txt", dst: "/b/f.txt" }, { src: "/a/sub", dst: "/b/sub" }];
    for (const { src, dst } of items) await fs.copy(src, dst);
    await roundTrip(fs, copyUndo("paste copy", items, fs), before);
  });

  it("undo deletes nothing when a copied file was edited", async () => {
    const fs = new MemFs({ "/a/f.txt": "F", "/a/g.txt": "G", "/b": null });
    const items = [{ src: "/a/f.txt", dst: "/b/f.txt" }, { src: "/a/g.txt", dst: "/b/g.txt" }];
    for (const { src, dst } of items) await fs.copy(src, dst);
    pushUndo(copyUndo("paste", items, fs));
    await settle();
    await fs.write("/b/g.txt", "G and an afternoon of work");
    const r = await undoLast();
    expect(r.status).toBe("failed");
    expect(String((r as { error: unknown }).error)).toContain("g.txt has changed since it was copied");
    // the unchanged copy is kept too: the step is all or nothing
    expect(fs.tree()["/b/f.txt"]).toBe("F");
    expect(fs.tree()["/b/g.txt"]).toBe("G and an afternoon of work");
  });

  it("catches a same-size edit by its mtime", async () => {
    const fs = new MemFs({ "/a/f.txt": "abc", "/b": null });
    await fs.copy("/a/f.txt", "/b/f.txt");
    pushUndo(copyUndo("paste", [{ src: "/a/f.txt", dst: "/b/f.txt" }], fs));
    await settle();
    await fs.write("/b/f.txt", "xyz");
    expect((await undoLast()).status).toBe("failed");
    expect(fs.tree()["/b/f.txt"]).toBe("xyz");
  });

  it("undo deletes nothing when a copied folder gained a file", async () => {
    const fs = new MemFs({ "/a/dir/x.txt": "x", "/b": null });
    await fs.copy("/a/dir", "/b/dir");
    pushUndo(copyUndo("paste", [{ src: "/a/dir", dst: "/b/dir" }], fs));
    await settle();
    await fs.write("/b/dir/new.txt", "new work");
    expect((await undoLast()).status).toBe("failed");
    expect(fs.tree()["/b/dir/new.txt"]).toBe("new work");
  });

  it("undo deletes nothing when a file deep in a copied folder was edited", async () => {
    const fs = new MemFs({ "/a/dir/sub/deep.txt": "d", "/b": null });
    await fs.copy("/a/dir", "/b/dir");
    pushUndo(copyUndo("paste", [{ src: "/a/dir", dst: "/b/dir" }], fs));
    await settle();
    await fs.write("/b/dir/sub/deep.txt", "edited");
    expect((await undoLast()).status).toBe("failed");
    expect(fs.tree()["/b/dir/sub/deep.txt"]).toBe("edited");
  });

  it("undo refuses when a copy was removed by hand", async () => {
    const fs = new MemFs({ "/a/f.txt": "F", "/a/g.txt": "G", "/b": null });
    const items = [{ src: "/a/f.txt", dst: "/b/f.txt" }, { src: "/a/g.txt", dst: "/b/g.txt" }];
    for (const { src, dst } of items) await fs.copy(src, dst);
    pushUndo(copyUndo("paste", items, fs));
    await settle();
    await fs.remove("/b/f.txt", false);
    const r = await undoLast();
    expect(String((r as { error: unknown }).error)).toContain("f.txt is no longer there");
    expect(fs.tree()["/b/g.txt"]).toBe("G");
  });

  it("re-fingerprints after redo, so an untouched redo can be undone", async () => {
    const fs = new MemFs({ "/a/f.txt": "F", "/b": null });
    await fs.copy("/a/f.txt", "/b/f.txt");
    pushUndo(copyUndo("paste", [{ src: "/a/f.txt", dst: "/b/f.txt" }], fs));
    await undoLast();
    await redoLast(); // the new copy has a new mtime
    expect((await undoLast()).status).toBe("done");
    await redoLast();
    await settle();
    await fs.write("/b/f.txt", "edited after the redo");
    expect((await undoLast()).status).toBe("failed");
    expect(fs.tree()["/b/f.txt"]).toBe("edited after the redo");
  });

  it("refuses a copied tree too large to fingerprint", async () => {
    const fs = new MemFs({ "/a/dir/1": "1", "/a/dir/2": "2", "/a/dir/3": "3", "/b": null });
    await fs.copy("/a/dir", "/b/dir");
    pushUndo(copyUndo("paste", [{ src: "/a/dir", dst: "/b/dir" }], fs, 2));
    const r = await undoLast();
    expect(String((r as { error: unknown }).error)).toContain("too large to check");
    expect(fs.tree()["/b/dir/1"]).toBe("1");
  });

  it("redo refuses to copy over a file that appeared since", async () => {
    const fs = new MemFs({ "/a/f.txt": "F", "/b": null });
    await fs.copy("/a/f.txt", "/b/f.txt");
    pushUndo(copyUndo("copy", [{ src: "/a/f.txt", dst: "/b/f.txt" }], fs));
    await undoLast();
    await fs.write("/b/f.txt", "someone else's");
    expect((await redoLast()).status).toBe("failed");
    expect(fs.tree()["/b/f.txt"]).toBe("someone else's");
  });
});

describe("createUndo", () => {
  it("round-trips a new folder", async () => {
    const fs = new MemFs({ "/d": null });
    const before = fs.tree();
    await fs.mkdir("/d/new");
    await roundTrip(fs, createUndo("new folder", "/d/new", { kind: "folder" }, fs), before);
  });

  it("round-trips a new file with content", async () => {
    const fs = new MemFs({ "/d": null });
    const before = fs.tree();
    const content = "#!/usr/bin/env bash\n";
    await fs.write("/d/s.sh", content);
    await roundTrip(fs, createUndo("new script", "/d/s.sh", { kind: "file", content }, fs), before);
  });

  it("undo won't delete a folder that has been filled since", async () => {
    const fs = new MemFs({ "/d": null });
    await fs.mkdir("/d/new");
    pushUndo(createUndo("new folder", "/d/new", { kind: "folder" }, fs));
    await fs.write("/d/new/work.txt", "hours of it");
    expect((await undoLast()).status).toBe("failed");
    expect(fs.tree()["/d/new/work.txt"]).toBe("hours of it");
  });

  it("undo won't delete a file that has been edited since", async () => {
    const fs = new MemFs({ "/d": null });
    await fs.write("/d/notes.md", "");
    pushUndo(createUndo("new note", "/d/notes.md", { kind: "file", content: "" }, fs));
    await fs.write("/d/notes.md", "# draft");
    expect((await undoLast()).status).toBe("failed");
    expect(fs.tree()["/d/notes.md"]).toBe("# draft");
  });

  it("redo won't recreate over a file that appeared since", async () => {
    const fs = new MemFs({ "/d": null });
    await fs.write("/d/x.txt", "");
    pushUndo(createUndo("new file", "/d/x.txt", { kind: "file", content: "" }, fs));
    await undoLast();
    await fs.write("/d/x.txt", "other");
    expect((await redoLast()).status).toBe("failed");
    expect(fs.tree()["/d/x.txt"]).toBe("other");
  });
});

describe("a chain of actions", () => {
  it("undoes everything in reverse and redoes it in order", async () => {
    const fs = new MemFs({ "/d/a.txt": "A" });
    const start = fs.tree();

    await fs.mkdir("/d/sub");
    pushUndo(createUndo("new folder", "/d/sub", { kind: "folder" }, fs));
    await fs.rename("/d/a.txt", "/d/b.txt");
    pushUndo(moveUndo("rename", [{ src: "/d/a.txt", dst: "/d/b.txt" }], "rename", fs));
    await fs.move("/d/b.txt", "/d/sub/b.txt");
    pushUndo(moveUndo("move", [{ src: "/d/b.txt", dst: "/d/sub/b.txt" }], "move", fs));
    const end = fs.tree();

    for (let i = 0; i < 3; i++) expect((await undoLast()).status).toBe("done");
    expect(fs.tree()).toEqual(start);
    for (let i = 0; i < 3; i++) expect((await redoLast()).status).toBe("done");
    expect(fs.tree()).toEqual(end);
  });

  it("queued steps run one after another", async () => {
    const fs = new MemFs({ "/d/a.txt": "A" });
    const start = fs.tree();
    await fs.rename("/d/a.txt", "/d/b.txt");
    pushUndo(moveUndo("a→b", [{ src: "/d/a.txt", dst: "/d/b.txt" }], "rename", fs));
    await fs.rename("/d/b.txt", "/d/c.txt");
    pushUndo(moveUndo("b→c", [{ src: "/d/b.txt", dst: "/d/c.txt" }], "rename", fs));
    // Two presses without waiting: the second must see the first's result.
    const [r1, r2] = await Promise.all([undoLast(), undoLast()]);
    expect([r1.status, r2.status]).toEqual(["done", "done"]);
    expect(fs.tree()).toEqual(start);
  });
});

/** Bulk-rename steps in `dir` for `moves`, ordered as the dialog orders them. */
function renameSteps(fs: MemFs, dir: string, moves: Array<[string, string]>): RenameStep[] {
  const names = Object.keys(fs.tree()).filter(k => k.startsWith(dir + "/")).map(k => k.slice(dir.length + 1)).filter(n => !n.includes("/"));
  return orderRenames(moves.map(([from, to]) => ({ from, to })), names, false).map(m => ({ dir, ...m }));
}

/** Run `steps` on `fs` the way the dialog does, expecting them to succeed. */
async function runSteps(fs: MemFs, steps: RenameStep[]) {
  expect((await runRenameSteps(steps, (from, to) => fs.rename(from, to))).ok).toBe(true);
}

describe("renameStepsUndo", () => {
  it("round-trips a swap through a temporary name", async () => {
    const fs = new MemFs({ "/d/a": "A", "/d/b": "B" });
    const before = fs.tree();
    const steps = renameSteps(fs, "/d", [["a", "b"], ["b", "a"]]);
    expect(steps.some(s => s.to.includes("~rename"))).toBe(true);
    await runSteps(fs, steps);
    expect(fs.tree()).toEqual({ "/d": null, "/d/a": "B", "/d/b": "A" });
    await roundTrip(fs, renameStepsUndo("swap", steps, fs, false), before);
  });

  it("round-trips a chain and a rotation across two folders", async () => {
    const fs = new MemFs({ "/x/1": "one", "/x/2": "two", "/y/p": "P", "/y/q": "Q", "/y/r": "R" });
    const before = fs.tree();
    const steps = [
      ...renameSteps(fs, "/x", [["1", "2"], ["2", "3"]]),
      ...renameSteps(fs, "/y", [["p", "q"], ["q", "r"], ["r", "p"]]),
    ];
    await runSteps(fs, steps);
    expect(fs.tree()).toEqual({ "/x": null, "/x/2": "one", "/x/3": "two", "/y": null, "/y/p": "R", "/y/q": "P", "/y/r": "Q" });
    await roundTrip(fs, renameStepsUndo("bulk rename", steps, fs, false), before);
  });

  it("undo renames nothing when an old name has been taken since", async () => {
    const fs = new MemFs({ "/d/a.txt": "A", "/d/c.txt": "C" });
    const steps = renameSteps(fs, "/d", [["a.txt", "b.txt"], ["c.txt", "d.txt"]]);
    await runSteps(fs, steps);
    // Undo runs d→c first, then b→a, which is now blocked: checked up front,
    // so d→c doesn't run either.
    await fs.write("/d/a.txt", "new work");
    const after = fs.tree();
    pushUndo(renameStepsUndo("bulk rename", steps, fs, false));
    const r = await undoLast();
    expect(r.status).toBe("failed");
    expect(String((r as { error: unknown }).error)).toContain(`"a.txt" already exists in /d`);
    expect(fs.tree()).toEqual(after);
  });

  it("redo renames nothing when a source has gone since", async () => {
    const fs = new MemFs({ "/d/a": "A", "/d/b": "B" });
    const steps = renameSteps(fs, "/d", [["a", "a2"], ["b", "b2"]]);
    await runSteps(fs, steps);
    pushUndo(renameStepsUndo("bulk rename", steps, fs, false));
    await undoLast();
    await fs.remove("/d/b", false);
    const r = await redoLast();
    expect(String((r as { error: unknown }).error)).toContain(`"b" is no longer in /d`);
    expect(fs.tree()).toEqual({ "/d": null, "/d/a": "A" });
  });

  it("a rename that fails partway puts the ones before it back", async () => {
    const fs = new MemFs({ "/d/a": "A", "/d/b": "B" });
    const before = fs.tree();
    const steps = renameSteps(fs, "/d", [["a", "b"], ["b", "a"]]);
    await runSteps(fs, steps);
    const after = fs.tree();
    // The swap's undo is three renames; the last one fails.
    const flaky = { list: (d: string) => fs.list(d), rename: async (from: string, to: string) => {
      if (from.includes("~rename") && to === "/d/a") throw new Error("disk on fire");
      await fs.rename(from, to);
    } };
    pushUndo(renameStepsUndo("swap", steps, flaky, false));
    const r = await undoLast();
    expect(String((r as { error: unknown }).error)).toBe("Error: disk on fire (the renames before it were put back)");
    expect(fs.tree()).toEqual(after);
    expect(fs.tree()).not.toEqual(before);
  });
});

describe("madeUndo", () => {
  // MemFs has no links; a file holding its target stands in for one.
  const link = (fs: MemFs, target: string, at: string) => fs.write(at, `-> ${target}`);

  it("round-trips links made in a folder", async () => {
    const fs = new MemFs({ "/t/f": "F", "/t/g": "G", "/d": null });
    const before = fs.tree();
    const make = async () => { await link(fs, "/t/f", "/d/f"); await link(fs, "/t/g", "/d/g"); };
    await make();
    await roundTrip(fs, madeUndo("paste 2 symlink(s)", ["/d/f", "/d/g"], make, { verb: "created", fs }), before);
  });

  it("round-trips a folder with something in it (a python module)", async () => {
    const fs = new MemFs({ "/d": null });
    const before = fs.tree();
    const make = async () => { await fs.mkdir("/d/mod"); await fs.write("/d/mod/__init__.py", ""); };
    await make();
    await roundTrip(fs, madeUndo("new python module", ["/d/mod"], make, { verb: "created", fs }), before);
  });

  it("undo deletes nothing once a made folder has more in it", async () => {
    const fs = new MemFs({ "/d": null });
    const make = async () => { await fs.mkdir("/d/mod"); await fs.write("/d/mod/__init__.py", ""); };
    await make();
    pushUndo(madeUndo("new python module", ["/d/mod"], make, { verb: "created", fs }));
    await settle();
    await fs.write("/d/mod/core.py", "def main(): ...");
    const r = await undoLast();
    expect(String((r as { error: unknown }).error)).toContain("mod has changed since it was created");
    expect(fs.tree()["/d/mod/core.py"]).toBe("def main(): ...");
  });

  it("won't delete a hard link whose original is gone, and says why", async () => {
    const fs = new MemFs({ "/a/data.bin": "data", "/d": null });
    await fs.write("/d/data.bin", "data"); // the hard link
    pushUndo(madeUndo("paste 1 hard link(s)", ["/d/data.bin"], async () => {}, { verb: "created", needs: ["/a/data.bin"], fs }));
    await settle();
    await fs.remove("/a/data.bin", false);
    const r = await undoLast();
    expect(String((r as { error: unknown }).error)).toContain("data.bin is no longer there");
    expect(fs.tree()["/d/data.bin"]).toBe("data");
  });

  it("redo makes nothing over a path taken since", async () => {
    const fs = new MemFs({ "/t/f": "F", "/d": null });
    let made = 0;
    const make = async () => { made++; await link(fs, "/t/f", "/d/f"); };
    await make();
    pushUndo(madeUndo("symlink f", ["/d/f"], make, { verb: "created", fs }));
    await undoLast();
    await fs.write("/d/f", "someone else's");
    expect((await redoLast()).status).toBe("failed");
    expect(made).toBe(1);
    expect(fs.tree()["/d/f"]).toBe("someone else's");
  });
});

describe("contentUndo", () => {
  it("round-trips a replaced file", async () => {
    const fs = new MemFs({ "/d/.glasshouserc": "old" });
    const before = fs.tree();
    await fs.overwrite("/d/.glasshouserc", "new");
    await roundTrip(fs, contentUndo("export layout", "/d/.glasshouserc", "old", "new", fs), before);
  });

  it("undo won't overwrite an edit made since", async () => {
    const fs = new MemFs({ "/d/f": "old" });
    await fs.overwrite("/d/f", "new");
    pushUndo(contentUndo("export layout", "/d/f", "old", "new", fs));
    await fs.overwrite("/d/f", "new, edited");
    const r = await undoLast();
    expect(String((r as { error: unknown }).error)).toContain(`"f" has changed since`);
    expect(fs.tree()["/d/f"]).toBe("new, edited");
  });

  it("isolates a right-to-left name in its error", async () => {
    const fs = new MemFs({ "/d/\u{5D0}": "old" });
    await fs.overwrite("/d/\u{5D0}", "new");
    pushUndo(contentUndo("export layout", "/d/\u{5D0}", "old", "new", fs));
    await fs.overwrite("/d/\u{5D0}", "new, edited");
    const r = await undoLast();
    expect(String((r as { error: unknown }).error)).toContain(`"\u{2068}\u{5D0}\u{2069}" has changed since`);
  });

  it("redo won't overwrite an edit made since the undo", async () => {
    const fs = new MemFs({ "/d/f": "old" });
    await fs.overwrite("/d/f", "new");
    pushUndo(contentUndo("export layout", "/d/f", "old", "new", fs));
    await undoLast();
    await fs.overwrite("/d/f", "old, edited");
    expect((await redoLast()).status).toBe("failed");
    expect(fs.tree()["/d/f"]).toBe("old, edited");
  });
});

describe("contentsUndo (Find & Replace)", () => {
  const changes = [
    { path: "/d/a.txt", before: "foo 1", after: "bar 1" },
    { path: "/d/b.txt", before: "foo 2", after: "bar 2" },
    { path: "/d/c.txt", before: "foo 3", after: "bar 3" },
  ];
  const replaced = () => new MemFs({ "/d/a.txt": "bar 1", "/d/b.txt": "bar 2", "/d/c.txt": "bar 3" });

  it("round-trips several files", async () => {
    const fs = replaced();
    await roundTrip(fs, contentsUndo("replace", changes, fs), { "/d": null, "/d/a.txt": "foo 1", "/d/b.txt": "foo 2", "/d/c.txt": "foo 3" });
  });

  it("changes no file when one has been edited since", async () => {
    const fs = replaced();
    pushUndo(contentsUndo("replace", changes, fs));
    await fs.overwrite("/d/b.txt", "bar 2, edited");
    const r = await undoLast();
    expect(r.status).toBe("failed");
    expect(String((r as { error: unknown }).error)).toBe(`Error: Nothing was changed:\n• "b.txt" has changed since`);
    // Not a.txt or c.txt either, though they still hold what was written.
    expect(fs.tree()).toEqual({ "/d": null, "/d/a.txt": "bar 1", "/d/b.txt": "bar 2, edited", "/d/c.txt": "bar 3" });
  });

  it("redo checks every file too", async () => {
    const fs = replaced();
    pushUndo(contentsUndo("replace", changes, fs));
    await undoLast();
    await fs.remove("/d/c.txt", false);
    const r = await redoLast();
    expect(String((r as { error: unknown }).error)).toContain(`"c.txt" couldn't be read`);
    expect(fs.tree()["/d/a.txt"]).toBe("foo 1");
  });

  it("puts back what it wrote when a later write fails", async () => {
    const fs = replaced();
    const overwrite = fs.overwrite.bind(fs);
    fs.overwrite = async (p, content) => {
      if (p === "/d/c.txt") throw new Error("disk full");
      await overwrite(p, content);
    };
    pushUndo(contentsUndo("replace", changes, fs));
    const r = await undoLast();
    expect(String((r as { error: unknown }).error)).toBe(`Error: "c.txt" couldn't be written (disk full); nothing was changed`);
    expect(fs.tree()).toEqual({ "/d": null, "/d/a.txt": "bar 1", "/d/b.txt": "bar 2", "/d/c.txt": "bar 3" });
  });
});

describe("groupUndo with emptyFolderUndo (Screenshot Auto-sort)", () => {
  const items = [{ src: "/w/s1.png", dst: "/w/2026-11/s1.png" }, { src: "/w/s2.png", dst: "/w/2026-11/s2.png" }];
  const sort = async (fs: MemFs) => {
    await fs.mkdir("/w/2026-11");
    for (const { src, dst } of items) await fs.move(src, dst);
    return groupUndo("auto-sort 2 screenshots", [
      emptyFolderUndo("make 2026-11", "/w/2026-11", fs),
      moveUndo("move into 2026-11", items, "move", fs),
    ]);
  };

  it("round-trips the moves and the month folder", async () => {
    const fs = new MemFs({ "/w/s1.png": "1", "/w/s2.png": "2" });
    const before = fs.tree();
    await roundTrip(fs, await sort(fs), before);
  });

  it("leaves the month folder when something else went into it, and redo uses it", async () => {
    const fs = new MemFs({ "/w/s1.png": "1", "/w/s2.png": "2" });
    pushUndo(await sort(fs));
    await fs.write("/w/2026-11/notes.txt", "mine");
    expect((await undoLast()).status).toBe("done");
    expect(fs.tree()).toEqual({ "/w": null, "/w/s1.png": "1", "/w/s2.png": "2", "/w/2026-11": null, "/w/2026-11/notes.txt": "mine" });
    expect((await redoLast()).status).toBe("done");
    expect(fs.tree()["/w/2026-11/s1.png"]).toBe("1");
    expect(fs.tree()["/w/2026-11/notes.txt"]).toBe("mine");
  });

  it("stops at the first part that fails", async () => {
    const log: string[] = [];
    const part = (name: string, fail = false): UndoEntry => ({
      label: name,
      inverse: () => { if (fail) throw new Error(`${name} failed`); log.push(`undo ${name}`); },
      redo: () => { log.push(`redo ${name}`); },
    });
    pushUndo(groupUndo("both", [part("first"), part("second", true)]));
    const r = await undoLast();
    expect(String((r as { error: unknown }).error)).toContain("second failed");
    expect(log).toEqual([]);
  });
});

describe("permissionsUndo", () => {
  /** Modes by path, as set_permissions and file_stat_extended see them. */
  function perms(init: Record<string, number>): PermFs & { modes: Map<string, number> } {
    const modes = new Map(Object.entries(init));
    return {
      modes,
      get: async p => modes.get(p) ?? null,
      set: async (p, v) => { modes.set(p, v); },
    };
  }

  it("round-trips a chmod of several files", async () => {
    const fs = perms({ "/d/a.sh": 0o644, "/d/b.sh": 0o600 });
    const changes = [{ path: "/d/a.sh", before: 0o644, after: 0o755 }, { path: "/d/b.sh", before: 0o600, after: 0o755 }];
    for (const c of changes) await fs.set(c.path, c.after);
    pushUndo(permissionsUndo("chmod 755", changes, fs, false));
    expect((await undoLast()).status).toBe("done");
    expect(Object.fromEntries(fs.modes)).toEqual({ "/d/a.sh": 0o644, "/d/b.sh": 0o600 });
    expect((await redoLast()).status).toBe("done");
    expect(Object.fromEntries(fs.modes)).toEqual({ "/d/a.sh": 0o755, "/d/b.sh": 0o755 });
  });

  it("changes nothing when one path's mode has changed since", async () => {
    const fs = perms({ "/d/a.sh": 0o755, "/d/b.sh": 0o700 });
    const changes = [{ path: "/d/a.sh", before: 0o644, after: 0o755 }, { path: "/d/b.sh", before: 0o600, after: 0o755 }];
    pushUndo(permissionsUndo("chmod 755", changes, fs, false));
    const r = await undoLast();
    expect(String((r as { error: unknown }).error)).toContain("b.sh's permissions have changed since");
    expect(Object.fromEntries(fs.modes)).toEqual({ "/d/a.sh": 0o755, "/d/b.sh": 0o700 });
  });

  it("refuses a path whose mode can't be read", async () => {
    const fs = perms({});
    pushUndo(permissionsUndo("chmod 755", [{ path: "/d/gone", before: 0o644, after: 0o755 }], fs, false));
    expect(String((await undoLast() as { error: unknown }).error)).toContain("gone's permissions couldn't be read");
  });

  it("on Windows compares only the read-only attribute", async () => {
    // Batch chmod 444 made a writable file read-only; the stat reports 0.
    const fs = perms({ "C:/d/a.txt": 0 });
    pushUndo(permissionsUndo("chmod 444", [{ path: "C:/d/a.txt", before: 0o200, after: 0o444 }], fs, true));
    expect((await undoLast()).status).toBe("done");
    expect(fs.modes.get("C:/d/a.txt")).toBe(0o200);
  });
});

// A trash over a MemFs, matching items the way the backend does: by original
// path and a deletion-time window, all or nothing. Each trashing gets the
// next tick of its own clock as its deletion time.
class MemTrash implements TrashFs {
  now = 1000;
  bin: Array<{ original: string; deleted: number; nodes: Array<[string, Node]> }> = [];
  constructor(readonly fs: MemFs) {}

  list(dir: string) { return this.fs.list(dir); }

  async trash(path: string): Promise<Trashed> {
    const nodes = [...this.fs.nodes].filter(([k]) => k === path || k.startsWith(path + "/"));
    if (nodes.length === 0) throw new Error(`no such file: ${path}`);
    for (const [k] of nodes) this.fs.nodes.delete(k);
    const deleted = ++this.now;
    this.bin.push({ original: path, deleted, nodes });
    return { original: path, from: deleted, to: deleted };
  }

  async restore(keys: TrashKey[]): Promise<TrashResult> {
    const problems: TrashResult["problems"] = [];
    const picked = keys.map(k => {
      const found = this.bin.filter(b => b.original === k.original && b.deleted >= k.from && b.deleted <= k.to);
      if (found.length !== 1) problems.push({ path: k.original, reason: "isn't in the trash any more" });
      else if (this.fs.nodes.has(k.original)) problems.push({ path: k.original, reason: "something with that name is there now" });
      return found[0];
    });
    if (problems.length > 0) return { done: [], problems };
    for (const item of picked) {
      for (const [k, n] of item.nodes) this.fs.nodes.set(k, n);
      this.bin.splice(this.bin.indexOf(item), 1);
    }
    return { done: picked.map(i => i.original), problems: [] };
  }
}

describe("trashUndo (Move to Trash)", () => {
  async function trashed(init: Record<string, string | null>, paths: string[]) {
    const fs = new MemFs(init);
    const trash = new MemTrash(fs);
    const before = fs.tree();
    const records: Trashed[] = [];
    for (const p of paths) records.push(await trash.trash(p));
    return { fs, trash, before, entry: trashUndo(`move ${paths.length} item(s) to the trash`, records, trash) };
  }

  it("restores what it trashed; redo trashes again, and the next undo finds the new items", async () => {
    const { fs, trash, before, entry } = await trashed({ "/d/a.txt": "a", "/d/sub": null, "/d/sub/x": "x" }, ["/d/a.txt", "/d/sub"]);
    await roundTrip(fs, entry, before);
    expect(trash.bin).toEqual([]);
  });

  it("restores nothing if a name has been taken again", async () => {
    const { fs, trash, entry } = await trashed({ "/d/a.txt": "a", "/d/b.txt": "b" }, ["/d/a.txt", "/d/b.txt"]);
    fs.writeSync("/d/b.txt", "new");
    pushUndo(entry);
    const out = await undoLast();
    expect(out.status).toBe("failed");
    expect(String((out as { error: unknown }).error)).toContain("b.txt: something with that name is there now");
    expect(fs.tree()).toEqual({ "/d": null, "/d/b.txt": "new" });
    expect(trash.bin).toHaveLength(2);
  });

  it("restores nothing if an item has left the trash", async () => {
    const { fs, trash, entry } = await trashed({ "/d/a.txt": "a", "/d/b.txt": "b" }, ["/d/a.txt", "/d/b.txt"]);
    trash.bin.shift(); // emptied from the Trash view
    pushUndo(entry);
    const out = await undoLast();
    expect(out.status).toBe("failed");
    expect(String((out as { error: unknown }).error)).toContain("a.txt: isn't in the trash any more");
    expect(fs.tree()).toEqual({ "/d": null });
  });

  it("an older trashing of the same path isn't taken for this one", async () => {
    const fs = new MemFs({ "/d/a.txt": "old" });
    const trash = new MemTrash(fs);
    await trash.trash("/d/a.txt");
    fs.writeSync("/d/a.txt", "new");
    const entry = trashUndo("move 1 item to the trash", [await trash.trash("/d/a.txt")], trash);
    pushUndo(entry);
    expect((await undoLast()).status).toBe("done");
    expect(fs.tree()).toEqual({ "/d": null, "/d/a.txt": "new" });
    expect(trash.bin.map(b => b.original)).toEqual(["/d/a.txt"]);
  });

  it("redo trashes nothing if a path has gone since", async () => {
    const { fs, entry } = await trashed({ "/d/a.txt": "a", "/d/b.txt": "b" }, ["/d/a.txt", "/d/b.txt"]);
    pushUndo(entry);
    await undoLast();
    await fs.remove("/d/a.txt", false);
    const out = await redoLast();
    expect(out.status).toBe("failed");
    expect(String((out as { error: unknown }).error)).toContain("a.txt isn't in /d any more");
    expect(fs.tree()).toEqual({ "/d": null, "/d/b.txt": "b" });
  });
});

describe("restoreUndo (Restore in the Trash view)", () => {
  it("trashes what was restored; redo restores the items that trashing made", async () => {
    const fs = new MemFs({ "/d/a.txt": "a", "/e/b": null, "/e/b/y": "y" });
    const trash = new MemTrash(fs);
    const records = [await trash.trash("/d/a.txt"), await trash.trash("/e/b")];
    const before = fs.tree();
    const res = await trash.restore(records);
    const entry = restoreUndo(`restore ${res.done.length} item(s) from the trash`, res.done, trash);
    await roundTrip(fs, entry, before);
    expect(trash.bin).toHaveLength(2);
  });
});

// The app's real file system moves and drops tags with each rename, move,
// delete and trash (tags.ts); these wrap the in-memory ones the same way.
function tagged(fs: MemFs): UndoFs {
  return {
    rename: followingTags((a, b) => fs.rename(a, b)),
    // As undoActions' own: with a policy, the tags of what's left out stay.
    move: async (a, b, policy) => {
      await fs.move(a, b, policy);
      setTags(prev => moveTagKeys(prev, a, b, false, policy?.paths ?? []));
    },
    moveBack: async (a, b, staying) => {
      await fs.moveBack(a, b);
      setTags(prev => moveTagKeys(prev, a, b, false, staying));
    },
    remove: droppingTags((p: string, recursive: boolean) => fs.remove(p, recursive)),
    copy: (a, b, policy) => fs.copy(a, b, policy),
    mkdir: p => fs.mkdir(p),
    write: (p, c) => fs.write(p, c),
    list: d => fs.list(d),
    read: p => fs.read(p),
    overwrite: (p, c) => fs.overwrite(p, c),
  };
}

function taggedTrash(trash: MemTrash): TrashFs {
  return {
    trash: trashingTags(p => trash.trash(p)),
    restore: restoringTags((keys: TrashKey[]) => trash.restore(keys)),
    list: d => trash.list(d),
  };
}

describe("a move or copy that left entries out", () => {
  const left = (...paths: string[]): SkippedItem[] => paths.map(path => ({ path, kind: "link" }));
  const tree = { "/src/dir/a.txt": "A", "/src/dir/sub/b.txt": "B", "/src/dir/sub/link": "L", "/src/dir/pipe": "P", "/dst": null };

  it("undo puts what moved back next to what stayed, and redo leaves the same out", async () => {
    const fs = new MemFs(tree);
    const before = fs.tree();
    const item = { src: "/src/dir", dst: "/dst/dir", left: left("/src/dir/sub/link", "/src/dir/pipe") };
    await fs.move(item.src, item.dst, { paths: item.left.map(s => s.path) });
    expect(fs.tree()).toEqual({
      "/dst": null, "/dst/dir": null, "/dst/dir/a.txt": "A", "/dst/dir/sub": null, "/dst/dir/sub/b.txt": "B",
      "/src": null, "/src/dir": null, "/src/dir/pipe": "P", "/src/dir/sub": null, "/src/dir/sub/link": "L",
    });
    await roundTrip(fs, moveUndo("move", [item], "move", fs), before);
  });

  it("undo moves nothing back when a name it needs has been taken", async () => {
    const fs = new MemFs(tree);
    const item = { src: "/src/dir", dst: "/dst/dir", left: left("/src/dir/pipe") };
    await fs.move(item.src, item.dst, { paths: ["/src/dir/pipe"] });
    fs.writeSync("/src/dir/a.txt", "newer");
    const moved = fs.tree();
    pushUndo(moveUndo("move", [item], "move", fs));
    const res = await undoLast();
    expect(res.status).toBe("failed");
    expect(String(res.status === "failed" && res.error)).toContain('"a.txt" already exists in /src/dir');
    expect(fs.tree()).toEqual(moved);
  });

  it("items that moved whole go back by their own names in the same step", async () => {
    const fs = new MemFs({ ...tree, "/src/one.txt": "1" });
    const before = fs.tree();
    const items = [
      { src: "/src/one.txt", dst: "/dst/one.txt" },
      { src: "/src/dir", dst: "/dst/dir", left: left("/src/dir/pipe") },
    ];
    await fs.move(items[0].src, items[0].dst);
    await fs.move(items[1].src, items[1].dst, { paths: ["/src/dir/pipe"] });
    await roundTrip(fs, moveUndo("move", items, "move", fs), before);
  });

  it("the tags of what stayed stay, and the rest follow there and back", async () => {
    const fs = new MemFs(tree);
    const tfs = tagged(fs);
    const start = { "/src/dir": ["blue"], "/src/dir/a.txt": ["red"], "/src/dir/pipe": ["green"], "/src/dir/sub/link": ["grey"] };
    resetTagStoreForTests(start);
    const item = { src: "/src/dir", dst: "/dst/dir", left: left("/src/dir/sub/link", "/src/dir/pipe") };
    await tfs.move(item.src, item.dst, { paths: item.left.map(s => s.path) });
    const moved = { "/dst/dir": ["blue"], "/dst/dir/a.txt": ["red"], "/src/dir/pipe": ["green"], "/src/dir/sub/link": ["grey"] };
    expect(getTags()).toEqual(moved);
    pushUndo(moveUndo("move", [item], "move", tfs));
    expect((await undoLast()).status).toBe("done");
    expect(getTags()).toEqual(start);
    expect((await redoLast()).status).toBe("done");
    expect(getTags()).toEqual(moved);
  });

  it("a copy is redone with the same entries left out, and links followed if any was", async () => {
    const fs = new MemFs(tree);
    const before = fs.tree();
    const item = { src: "/src/dir", dst: "/dst/dir", left: left("/src/dir/pipe"), followed: 1 };
    const copy = vi.spyOn(fs, "copy");
    await fs.copy(item.src, item.dst, { paths: ["/src/dir/pipe"] });
    await settle();
    expect(fs.tree()["/dst/dir/pipe"]).toBeUndefined();
    await roundTrip(fs, copyUndo("copy", [item], fs), before);
    expect(copy).toHaveBeenLastCalledWith("/src/dir", "/dst/dir", { link: "follow", paths: ["/src/dir/pipe"] });
  });

  it("an item that went whole is redone with no policy", () => {
    expect(redoPolicy({ src: "/a", dst: "/b" })).toBeUndefined();
    expect(redoPolicy({ src: "/a", dst: "/b", followed: 2 })).toEqual({ link: "follow", paths: [] });
    expect(redoPolicy({ src: "/a", dst: "/b", left: left("/a/x") })).toEqual({ paths: ["/a/x"] });
  });
});

describe("tags through undo and redo", () => {
  it("a move's undo takes the tags back, and redo moves them again", async () => {
    const fs = new MemFs({ "/src/one.txt": "1", "/src/dir/inner.txt": "in", "/dst": null });
    const tfs = tagged(fs);
    const start = { "/src/one.txt": ["red"], "/src/dir": ["blue"], "/src/dir/inner.txt": ["green"] };
    resetTagStoreForTests(start);
    const items = [{ src: "/src/one.txt", dst: "/dst/one.txt" }, { src: "/src/dir", dst: "/dst/dir" }];
    for (const { src, dst } of items) await tfs.move(src, dst);
    const moved = { "/dst/one.txt": ["red"], "/dst/dir": ["blue"], "/dst/dir/inner.txt": ["green"] };
    expect(getTags()).toEqual(moved);
    pushUndo(moveUndo("move", items, "move", tfs));
    expect((await undoLast()).status).toBe("done");
    expect(getTags()).toEqual(start);
    expect((await redoLast()).status).toBe("done");
    expect(getTags()).toEqual(moved);
  });

  it("a bulk rename swap swaps the tags, and its undo swaps them back", async () => {
    const fs = new MemFs({ "/d/a": "A", "/d/b": "B" });
    const tfs = tagged(fs);
    resetTagStoreForTests({ "/d/a": ["red"], "/d/b": ["blue"] });
    const steps = renameSteps(fs, "/d", [["a", "b"], ["b", "a"]]);
    expect((await runRenameSteps(steps, (from, to) => tfs.rename(from, to))).ok).toBe(true);
    expect(getTags()).toEqual({ "/d/a": ["blue"], "/d/b": ["red"] });
    pushUndo(renameStepsUndo("swap", steps, tfs, false));
    expect((await undoLast()).status).toBe("done");
    expect(getTags()).toEqual({ "/d/a": ["red"], "/d/b": ["blue"] });
    expect((await redoLast()).status).toBe("done");
    expect(getTags()).toEqual({ "/d/a": ["blue"], "/d/b": ["red"] });
  });

  it("Move to Trash drops the tags, its undo puts them back, and redo drops them again", async () => {
    const fs = new MemFs({ "/d/a.txt": "a", "/d/sub/x": "x", "/d/keep": "k" });
    const trash = taggedTrash(new MemTrash(fs));
    const start = { "/d/a.txt": ["red"], "/d/sub": ["blue"], "/d/sub/x": ["green"], "/d/keep": ["red"] };
    resetTagStoreForTests(start);
    const records = [await trash.trash("/d/a.txt"), await trash.trash("/d/sub")];
    expect(getTags()).toEqual({ "/d/keep": ["red"] });
    pushUndo(trashUndo("move 2 items to the trash", records, trash));
    expect((await undoLast()).status).toBe("done");
    expect(getTags()).toEqual(start);
    expect((await redoLast()).status).toBe("done");
    expect(getTags()).toEqual({ "/d/keep": ["red"] });
    expect((await undoLast()).status).toBe("done");
    expect(getTags()).toEqual(start);
  });

  it("a copy starts untagged, and undoing it takes the copy's own tags with it", async () => {
    const fs = new MemFs({ "/d/a.txt": "a", "/e": null });
    const tfs = tagged(fs);
    resetTagStoreForTests({ "/d/a.txt": ["red"] });
    await tfs.copy("/d/a.txt", "/e/a.txt");
    const entry = copyUndo("copy", [{ src: "/d/a.txt", dst: "/e/a.txt" }], tfs);
    await settle();
    expect(getTags()).toEqual({ "/d/a.txt": ["red"] });
    setTags(prev => ({ ...prev, "/e/a.txt": ["blue"] }));
    pushUndo(entry);
    expect((await undoLast()).status).toBe("done");
    expect(getTags()).toEqual({ "/d/a.txt": ["red"] });
  });
});
