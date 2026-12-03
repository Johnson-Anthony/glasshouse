import { describe, expect, it } from "vitest";
import type { FileKind, FileRow } from "./data";
import { entryName, viewRows, type ViewOptions } from "./viewRows";

type Row = FileRow & { entry: { path: string; size: number; modified_ms: number } };

function row(name: string, ext: string, kind: FileKind = "text", size = 0, modified = 0): Row {
  return {
    name, ext, kind, size: "", date: "", tag: null, git: null, hidden: false, link: false,
    entry: { path: "/w/" + (ext ? `${name}.${ext}` : name), size, modified_ms: modified },
  };
}

const files: Row[] = [
  row("zeta", "ts", "code", 30, 1),
  row("src", "", "folder"),
  row("alpha", "md", "text", 10, 3),
  row("beta", "ts", "code", 20, 2),
];
const base: ViewOptions = { sortKey: "name", sortDir: "asc", foldersFirst: true };
const shown = (opts: Partial<ViewOptions>) =>
  viewRows(files, { ...base, ...opts }).map(r => files[r.origIndex].name);

describe("viewRows name order", () => {
  const order = (list: Row[], opts: Partial<ViewOptions> = {}) =>
    viewRows(list, { ...base, ...opts }).map(r => r.file.name + (r.file.ext ? "." + r.file.ext : ""));

  it("sorts numbers in names by value", () => {
    const list = [row("img10", "png"), row("img2", "png"), row("img1", "png"), row("img002b", "png")];
    expect(order(list)).toEqual(["img1.png", "img2.png", "img002b.png", "img10.png"]);
    expect(order(list, { sortDir: "desc" })).toEqual(["img10.png", "img002b.png", "img2.png", "img1.png"]);
  });

  it("sorts accented and capital letters with their plain letters", () => {
    const list = [row("Zoo", ""), row("éclair", ""), row("apple", ""), row("Eagle", ""), row("über", "")];
    expect(order(list)).toEqual(["apple", "Eagle", "éclair", "über", "Zoo"]);
  });

  it("gives names equal but for case one order, whatever order they came in", () => {
    const a = [row("readme", ""), row("README", ""), row("Readme", "")];
    const want = order(a);
    expect(order([a[2], a[0], a[1]])).toEqual(want);
    expect(order([a[1], a[2], a[0]])).toEqual(want);
    expect(order(a, { sortDir: "desc" })).toEqual([...want].reverse());
  });

  it("still puts folders first, in name order", () => {
    const list = [row("b10", "txt"), row("dir10", "", "folder"), row("a", "txt"), row("dir9", "", "folder")];
    expect(order(list)).toEqual(["dir9", "dir10", "a.txt", "b10.txt"]);
    expect(order(list, { foldersFirst: false })).toEqual(["a.txt", "b10.txt", "dir9", "dir10"]);
  });

  it("sorts by type as one extension whatever its case, then by name", () => {
    const list = [row("b", "TXT"), row("a10", "txt"), row("a9", "Txt"), row("z", "md")];
    expect(order(list, { sortKey: "type" })).toEqual(["z.md", "a9.Txt", "a10.txt", "b.TXT"]);
  });
});

describe("viewRows", () => {
  it("sorts folders first, then by name, keeping each row's origIndex", () => {
    const v = viewRows(files, base);
    expect(v.map(r => r.origIndex)).toEqual([1, 2, 3, 0]);
    expect(v.every(r => r.file === files[r.origIndex])).toBe(true);
  });

  it("follows the sort key and direction", () => {
    expect(shown({ sortKey: "size", foldersFirst: false })).toEqual(["src", "alpha", "beta", "zeta"]);
    expect(shown({ sortKey: "modified", sortDir: "desc" })).toEqual(["src", "alpha", "beta", "zeta"]);
    expect(shown({ sortKey: "type" })).toEqual(["src", "alpha", "beta", "zeta"]);
    expect(shown({ sortDir: "desc" })).toEqual(["src", "zeta", "beta", "alpha"]);
  });

  it("keeps only rows the search matches, extension included", () => {
    expect(shown({ searchQuery: ".ts" })).toEqual(["beta", "zeta"]);
    expect(shown({ searchQuery: "  " })).toEqual(["src", "alpha", "beta", "zeta"]);
    expect(shown({ searchQuery: "qqq" })).toEqual([]);
  });

  it("keeps only rows with the filter tag", () => {
    const tagStore = { "/w/beta.ts": ["work"], "/w/alpha.md": ["home", "work"], "/w/zeta.ts": ["home"] };
    expect(shown({ tagFilter: "work", tagStore })).toEqual(["alpha", "beta"]);
    expect(shown({ tagFilter: "work", tagStore, searchQuery: "be" })).toEqual(["beta"]);
  });
});

describe("viewRows keeps the reference comparator's order", () => {
  // The plain comparator, without sort keys computed once: names by the
  // collator, then a fixed order for the names it calls equal; the other
  // keys as they were before names sorted by locale.
  const base = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
  const variant = new Intl.Collator(undefined, { numeric: true, sensitivity: "variant" });
  const byName = (a: string, b: string) => base.compare(a, b) || variant.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0);
  function reference(rows: Row[], key: ViewOptions["sortKey"], sortDir: "asc" | "desc", tagStore: Record<string, string[]>): Row[] {
    const dir = sortDir === "asc" ? 1 : -1;
    const tagKey = (r: Row) => (tagStore[r.entry.path] ?? []).join(",");
    return [...rows].sort((a, b) => {
      const af = a.kind === "folder" ? 0 : 1, bf = b.kind === "folder" ? 0 : 1;
      if (af !== bf) return af - bf;
      if (key === "type") return (base.compare(a.ext, b.ext) || byName(a.name, b.name)) * dir;
      if (key === "name") return byName(a.name + (a.ext ? "." + a.ext : ""), b.name + (b.ext ? "." + b.ext : "")) * dir;
      if (key === "size") return (a.entry.size - b.entry.size) * dir;
      if (key === "tag") {
        const at = tagKey(a), bt = tagKey(b);
        if (at === "" && bt !== "") return 1;
        if (bt === "" && at !== "") return -1;
        return at < bt ? -dir : at > bt ? dir : 0;
      }
      if (key === "git") {
        const ag = a.git ?? "~", bg = b.git ?? "~";
        return ag < bg ? -dir : ag > bg ? dir : 0;
      }
      return (a.entry.modified_ms - b.entry.modified_ms) * dir;
    });
  }

  // Few distinct values per field, so ties (where stability matters) are common.
  let seed = 7;
  const rand = (n: number) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return seed % n; };
  const NAMES = ["a", "B", "b", "readme", "Readme", "z", "src", "lib"];
  const EXT = ["", "ts", "TS", "md", "rs"];
  const GIT = [null, "M", "A", "?"] as const;
  const rows: Row[] = Array.from({ length: 400 }, (_, i) => {
    const r = row(NAMES[rand(NAMES.length)], EXT[rand(EXT.length)], rand(5) === 0 ? "folder" : "text", rand(4), rand(4));
    return { ...r, git: GIT[rand(GIT.length)], entry: { ...r.entry, path: `${r.entry.path}#${i}` } };
  });
  const tagStore: Record<string, string[]> = {};
  rows.forEach((r, i) => { if (i % 3 === 0) tagStore[r.entry.path] = [["red", "blue", "green"][rand(3)]]; });

  for (const key of ["name", "type", "size", "modified", "tag", "git"] as const) {
    for (const dir of ["asc", "desc"] as const) {
      it(`${key} ${dir}`, () => {
        const got = viewRows(rows, { sortKey: key, sortDir: dir, foldersFirst: true, tagStore }).map(r => r.file);
        expect(got).toEqual(reference(rows, key, dir, tagStore));
      });
    }
  }
});

describe("entryName", () => {
  it("splits a file's extension off, case-insensitively", () => {
    expect(entryName({ name: "notes.txt", ext: "txt", kind: "text" })).toEqual({ name: "notes", ext: "txt" });
    expect(entryName({ name: "PHOTO.JPG", ext: "jpg", kind: "img" })).toEqual({ name: "PHOTO", ext: "jpg" });
    expect(entryName({ name: "Makefile", ext: "", kind: "text" })).toEqual({ name: "Makefile", ext: "" });
  });

  it("keeps a folder's name whole, dots and all", () => {
    expect(entryName({ name: "foo.d", ext: "d", kind: "folder" })).toEqual({ name: "foo.d", ext: "" });
  });
});
