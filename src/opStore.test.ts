import { describe, expect, it } from "vitest";
import { isCancelled, OpStore } from "./opStore";
import { formatCount } from "./locale";
import { noteText, progressText } from "./OpsTray";

function store() {
  const cancelled: string[] = [];
  let now = 1000;
  const s = new OpStore(id => cancelled.push(id), () => now);
  return { s, cancelled, tick: (ms: number) => { now += ms; } };
}

describe("OpStore", () => {
  it("sums progress over an op's backend ids", () => {
    const { s } = store();
    const key = s.begin("hashing big.iso");
    const [a, b] = [s.track(key), s.track(key)];
    expect(s.snapshot()[0]).toMatchObject({ label: "hashing big.iso", done: 0, total: null, unit: "bytes" });

    s.progress({ op_id: a, done: 10, total: 100 });
    // b hasn't reported a total yet.
    expect(s.snapshot()[0]).toMatchObject({ done: 10, total: null });
    s.progress({ op_id: b, done: 30, total: 100 });
    expect(s.snapshot()[0]).toMatchObject({ done: 40, total: 200 });
    // An older event that arrives late doesn't move it backwards.
    s.progress({ op_id: a, done: 5, total: 100 });
    expect(s.snapshot()[0].done).toBe(40);
  });

  it("shows a step's detail, and a new step may count from zero", () => {
    const { s } = store();
    const key = s.begin("git fetch", "status");
    const id = s.track(key);
    expect(s.snapshot()[0]).toMatchObject({ detail: null, unit: "status" });
    s.progress({ op_id: id, done: 90, total: 100, detail: "Receiving objects:  90% (90/100)" });
    s.progress({ op_id: id, done: 3, total: 40, detail: "Resolving deltas:   7% (3/40)" });
    expect(s.snapshot()[0]).toMatchObject({ done: 3, total: 40, detail: "Resolving deltas:   7% (3/40)" });
    // A line without a count leaves the bar indeterminate.
    s.progress({ op_id: id, done: 0, total: null, detail: "From github.com:me/repo" });
    expect(s.snapshot()[0]).toMatchObject({ total: null, detail: "From github.com:me/repo" });
  });

  it("cancels every id, including ones tracked after the cancel", () => {
    const { s, cancelled } = store();
    const key = s.begin("copying stuff");
    const a = s.track(key);
    s.cancel(key);
    expect(cancelled).toEqual([a]);
    expect(s.snapshot()[0].cancelled).toBe(true);
    const late = s.track(key);
    expect(cancelled).toEqual([a, late]);
    s.cancel(key); // a second click does nothing more
    expect(cancelled).toEqual([a, late]);
  });

  it("forgets an op when it ends, and ignores its later events", () => {
    const { s } = store();
    const key = s.begin("finding x", "items");
    const id = s.track(key);
    let changes = 0;
    const unsubscribe = s.subscribe(() => { changes++; });
    const before = s.snapshot();
    s.end(key);
    expect(s.snapshot()).toEqual([]);
    expect(s.snapshot()).not.toBe(before);
    s.progress({ op_id: id, done: 3, total: null });
    expect(changes).toBe(1);
    unsubscribe();
  });

  it("keeps the snapshot identical between changes", () => {
    const { s, tick } = store();
    const key = s.begin("op");
    const snap = s.snapshot();
    tick(500);
    expect(s.snapshot()).toBe(snap);
    expect(snap[0].startedAt).toBe(1000);
    s.end(key);
  });

  it("gives distinct ids", () => {
    const { s } = store();
    const key = s.begin("op");
    expect(new Set([s.track(key), s.track(key), s.track(key)]).size).toBe(3);
  });
});

describe("an op's questions and notes", () => {
  it("gives a question to the handler of the op that owns the id", async () => {
    const { s } = store();
    const asked: unknown[] = [];
    const key = s.begin("copying dir", "bytes", async q => { asked.push(q); return "skip"; });
    const id = s.track(key);
    await expect(s.ask({ op_id: id, ask_id: 1, question: { kind: "link" } })).resolves.toBe("skip");
    expect(asked).toEqual([{ kind: "link" }]);
    expect(s.snapshot()[0].asking).toBe(false);
    // No handler, an id nobody owns, a handler that throws, an op that ended: no answer.
    const plain = s.track(s.begin("hashing"));
    await expect(s.ask({ op_id: plain, ask_id: 1, question: {} })).resolves.toBe("");
    await expect(s.ask({ op_id: "op-unknown", ask_id: 1, question: {} })).resolves.toBe("");
    const bad = s.track(s.begin("copying", "bytes", async () => { throw new Error("no dialog"); }));
    await expect(s.ask({ op_id: bad, ask_id: 1, question: {} })).resolves.toBe("");
    s.end(key);
    await expect(s.ask({ op_id: id, ask_id: 2, question: {} })).resolves.toBe("");
  });

  it("says it's waiting while a question is out", async () => {
    const { s } = store();
    let answer!: (a: string) => void;
    const id = s.track(s.begin("copying dir", "bytes", () => new Promise<string>(r => { answer = r; })));
    s.progress({ op_id: id, done: 512, total: 1024, note: { kind: "skipped", count: 1 } });
    const asked = s.ask({ op_id: id, ask_id: 1, question: {} });
    expect(s.snapshot()[0].asking).toBe(true);
    expect(progressText(s.snapshot()[0])).toBe("waiting for your answer · skipped 1");
    answer("skip");
    await expect(asked).resolves.toBe("skip");
    expect(s.snapshot()[0].asking).toBe(false);
    expect(progressText(s.snapshot()[0])).toBe("50% · 512 bytes of 1.0 kB · skipped 1");
  });

  it("keeps the latest note, which the tray shows after the progress", () => {
    const { s } = store();
    const id = s.track(s.begin("copying dir"));
    s.progress({ op_id: id, done: 512, total: 1024 });
    expect(s.snapshot()[0].note).toBeNull();
    expect(progressText(s.snapshot()[0])).toBe("50% · 512 bytes of 1.0 kB");
    s.progress({ op_id: id, done: 512, total: 1024, note: { kind: "skipped", count: 3 } });
    s.progress({ op_id: id, done: 1024, total: 1024 });
    expect(s.snapshot()[0].note).toEqual({ kind: "skipped", count: 3 });
    expect(progressText(s.snapshot()[0])).toBe("100% · 1.0 kB of 1.0 kB · skipped 3");
    // The note's number is written as every other count is.
    s.progress({ op_id: id, done: 1024, total: 1024, note: { kind: "skipped", count: 1204 } });
    expect(progressText(s.snapshot()[0])).toBe(`100% · 1.0 kB of 1.0 kB · skipped ${formatCount(1204)}`);
  });

  it("words a note from its kind and count", () => {
    expect(noteText({ kind: "skipped", count: 1 })).toBe("skipped 1");
    expect(noteText({ kind: "files", count: 1 })).toBe("1 file");
    expect(noteText({ kind: "files", count: 3 })).toBe("3 files");
    expect(noteText({ kind: "files", count: 1204 })).toBe(`${formatCount(1204)} files`);
    expect(noteText({ kind: "files", count: 0 })).toBe("0 files");
  });
});

describe("isCancelled", () => {
  it("matches the backend's cancel error only", () => {
    expect(isCancelled("cancelled")).toBe(true);
    expect(isCancelled(new Error("cancelled"))).toBe(true);
    expect(isCancelled("permission denied")).toBe(false);
    expect(isCancelled(undefined)).toBe(false);
  });
});
