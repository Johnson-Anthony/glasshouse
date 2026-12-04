// The rows a file pane shows, in the order it shows them. FilePane renders
// this, and the selection commands use it (through App's ctx.visibleRows), so
// "visible" means the same thing to both.

import type { FileRow } from "./data";
import type { SortDir, SortKey } from "./state";
import { fuzzyFilter } from "./fuzzy";
import { names } from "./locale";

export interface ViewOptions {
  searchQuery?: string;
  tagFilter?: string | null;
  tagStore?: Record<string, string[]>;
  sortKey: SortKey;
  sortDir: SortDir;
  foldersFirst?: boolean;
}

export interface ViewRow<T extends FileRow> {
  file: T;
  /** Index into the pane's `files`, which is what the selection holds. */
  origIndex: number;
}

/** A row's name with its extension put back, except on folders. */
export function fullName(row: Pick<FileRow, "name" | "ext" | "kind">): string {
  return row.ext && row.kind !== "folder" ? `${row.name}.${row.ext}` : row.name;
}

/** A listing entry's name as a row holds it: a file's without its
 *  extension, a folder's whole. `list_dir` gives `foo.d` the extension "d",
 *  but on a folder it isn't one, and the pane never draws a folder's
 *  extension. */
export function entryName(e: { name: string; ext: string; kind: string }): { name: string; ext: string } {
  const ext = e.kind === "folder" ? "" : e.ext;
  const name = ext && e.name.toLowerCase().endsWith("." + ext.toLowerCase())
    ? e.name.slice(0, -(ext.length + 1))
    : e.name;
  return { name, ext };
}

// FileRow is a display-only type without a filesystem path, but the host
// (App.tsx) always passes rows that carry their entry.
type WithEntry = { entry?: { path?: string; size?: number; modified_ms?: number } };
const entryOf = (f: FileRow) => (f as unknown as WithEntry).entry;

/** Filtered and sorted, keeping each row's `origIndex`. */
export function viewRows<T extends FileRow>(files: T[], opts: ViewOptions): ViewRow<T>[] {
  const { tagFilter, tagStore, sortKey, sortDir, foldersFirst = true } = opts;
  const indexed = files.map((f, i) => ({ file: f, origIndex: i }));
  const q = (opts.searchQuery || "").trim();
  const afterSearch = q
    ? fuzzyFilter(
        q,
        indexed,
        x => fullName(x.file),
      ).map(r => r.item)
    : indexed;

  // Tag filter — keep only rows whose path is tagged with tagFilter in the
  // shared tag store. Applied after search, before sort.
  const filtered = tagFilter
    ? afterSearch.filter(x => {
        const path = entryOf(x.file)?.path;
        if (!path) return false;
        const rowTags = tagStore?.[path];
        return !!rowTags && rowTags.includes(tagFilter);
      })
    : afterSearch;

  // Names sort in the locale's order (locale.ts): natural, and ignoring case
  // and accents until the names are otherwise equal. Each row's sort key is
  // computed once, not inside the comparator: at 100k rows the comparator
  // runs about 1.7M times.
  const order = names();
  const primary = (f: T): string | number => {
    switch (sortKey) {
      case "type": return f.ext ?? "";
      case "name": return f.name + (f.ext ? "." + f.ext : "");
      case "size": return entryOf(f)?.size ?? 0;
      case "tag": {
        const path = entryOf(f)?.path;
        return path ? (tagStore?.[path] ?? []).join(",") : "";
      }
      // Tilde sorts after letters in ASCII, so null/clean rows group at the
      // end in asc order — keeps the noisy stuff up top.
      case "git": return f.git ?? "~";
      case "modified": return entryOf(f)?.modified_ms ?? 0;
    }
  };
  const byName = sortKey === "name" || sortKey === "type";
  const keyed = filtered.map(x => {
    const key = primary(x.file);
    // Only "type" has a second key: the name, within one extension.
    const name = sortKey === "type" ? x.file.name : "";
    return {
      x,
      folder: foldersFirst && x.file.kind !== "folder" ? 1 : 0,
      key,
      // The name order's own sort keys, for the keys that are names.
      ck: byName ? order.key(key as string) : null,
      name,
      nk: sortKey === "type" ? order.key(name) : null,
    };
  });
  const cmp = (a: string | number, b: string | number): number => (a < b ? -1 : a > b ? 1 : 0);

  const dir = sortDir === "asc" ? 1 : -1;
  keyed.sort((a, b) => {
    if (a.folder !== b.folder) return a.folder - b.folder;
    if (sortKey === "tag") {
      // Untagged rows ("") sort to the end, in either direction.
      if (a.key === "" && b.key !== "") return 1;
      if (b.key === "" && a.key !== "") return -1;
    }
    if (sortKey === "size" || sortKey === "modified") return ((a.key as number) - (b.key as number)) * dir;
    if (sortKey === "name") return order.compareKeyed(a.key as string, a.ck, b.key as string, b.ck) * dir;
    // One extension whatever its case, then by name.
    if (sortKey === "type") {
      return (order.primary(a.key as string, a.ck, b.key as string, b.ck)
        || order.compareKeyed(a.name, a.nk, b.name, b.nk)) * dir;
    }
    return cmp(a.key, b.key) * dir;
  });
  return keyed.map(k => k.x);
}
