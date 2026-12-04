import { afterEach, describe, expect, it } from "vitest";
import {
  CONTEXT_BREADCRUMB, CONTEXT_EMPTY, CONTEXT_FILE, CONTEXT_SIDEBAR, CONTEXT_SIDEBAR_DEVICE, CONTEXT_SIDEBAR_DRIVE,
  CONTEXT_SIDEBAR_FILE, CONTEXT_SIDEBAR_FOLDER, CONTEXT_SIDEBAR_REMOTE, CONTEXT_TAB, GIT_CHORDS, MENUS, PALETTE_ONLY,
  type MenuItemDef,
} from "./data";
import { KEYMAP } from "./keymap";
import {
  ARCHIVE_OK, ARCHIVE_REFUSED, BIG_EXTRACT_BYTES, bigExtractQuestion, forgetArchives, isOtherArchiveName, isZipName,
  knownArchiveOf, noteArchive, realFolder, realFolderOf, refusalText,
} from "./archivePlace";
import { mayBeArchivePath } from "./api";

const TREES: MenuItemDef[][] = [
  ...Object.values(MENUS), PALETTE_ONLY,
  CONTEXT_FILE, CONTEXT_EMPTY, CONTEXT_SIDEBAR, CONTEXT_SIDEBAR_FOLDER, CONTEXT_SIDEBAR_FILE, CONTEXT_SIDEBAR_DRIVE,
  CONTEXT_SIDEBAR_DEVICE, CONTEXT_SIDEBAR_REMOTE, CONTEXT_TAB, CONTEXT_BREADCRUMB,
];

function labels(list: MenuItemDef[]): string[] {
  return list.flatMap(it => it.kind === "item" ? [it.action ?? it.label] : it.kind === "sub" ? labels(it.children) : []);
}

// What code sends besides the menus: the keymap, the git chords, the
// Inspector's chip, Open With's two hand-offs, and the items App.tsx adds to
// a context menu.
const CODE_LABELS = [
  "Compress to ZIP…", "Open in VS Code", "Open in Terminal", "Copy", "Cut",
  "Unpin", "Move pin up", "Move pin down", "Bulk Rename…",
];

const EVERY_LABEL = new Set([
  ...TREES.flatMap(labels),
  ...KEYMAP.flatMap(b => (b.send ? [b.send] : [])),
  ...Object.values(GIT_CHORDS),
  ...CODE_LABELS,
]);

describe("which commands work inside an archive", () => {
  it("has every command the app can send in exactly one list", () => {
    const missing = [...EVERY_LABEL].filter(l => !ARCHIVE_OK.has(l) && !ARCHIVE_REFUSED.has(l));
    expect(missing, `classify these in archivePlace.ts: ${JSON.stringify(missing)}`).toEqual([]);
    const both = [...ARCHIVE_OK].filter(l => ARCHIVE_REFUSED.has(l));
    expect(both).toEqual([]);
  });

  it("lists nothing the app doesn't send", () => {
    // The Windows-only items (data.ts strips them elsewhere) stay listed.
    const windowsOnly = new Set(["Paste as Shortcut", "Verify Signature…", "Copy Path (WSL)", "Copy as WSL Path", "Copy as UNC", "Go to WSL Distro…"]);
    const stale = [...ARCHIVE_OK, ...ARCHIVE_REFUSED.keys()].filter(l => !EVERY_LABEL.has(l) && !windowsOnly.has(l));
    expect(stale).toEqual([]);
  });

  it("refuses what writes, and lets reading and copying out through", () => {
    for (const l of ["Rename", "Move to Trash", "Delete Permanently", "Paste", "Cut", "Folder", "Duplicate", "Compress to ZIP…"]) {
      expect(ARCHIVE_REFUSED.get(l), l).toBe("readonly");
    }
    for (const l of ["Open", "Copy", "Copy Path", "Copy to Other Pane", "Extract Here", "Extract to Folder…", "Properties", "Checksum SHA256", "Find File by Name (fuzzy)", "Open in Terminal", "Back", "Up"]) {
      expect(ARCHIVE_OK.has(l), l).toBe(true);
    }
    expect(ARCHIVE_REFUSED.get("Find in Files")).toBe("search");
    expect(ARCHIVE_REFUSED.get("Stage Selected")).toBe("git");
    expect(ARCHIVE_REFUSED.get("Add Tag…")).toBe("tags");
    expect(ARCHIVE_REFUSED.get("Open in VS Code")).toBe("extract");
  });

  it("says why in the refusal", () => {
    expect(refusalText("Rename", "readonly", "/home/u/photos.zip")).toBe(
      "“Rename” isn't available here: “photos.zip” is an archive, which is read-only. Copy or extract the files to change them.",
    );
    expect(refusalText("Find in Files", "search", "/a/b.zip")).toContain("doesn't look inside archives");
    expect(refusalText("Select by Tag →", "tags", "/a/b.zip")).toContain("Tags aren't kept");
  });
});

describe("archive names and places", () => {
  afterEach(() => forgetArchives());

  it("opens only .zip as a place", () => {
    expect(isZipName("photos.ZIP")).toBe(true);
    expect(isZipName(".zip")).toBe(false);
    for (const n of ["a.docx", "a.jar", "a.epub", "a.odt", "a.apk", "a.zipx"]) expect(isZipName(n), n).toBe(false);
    for (const n of ["a.tar.gz", "a.tgz", "a.7z", "a.tar.zst", "a.tar"]) expect(isOtherArchiveName(n), n).toBe(true);
    expect(isOtherArchiveName("a.zip")).toBe(false);
  });

  it("asks the backend only about paths with a .zip name in them", () => {
    expect(mayBeArchivePath("/home/u/a.zip")).toBe(true);
    expect(mayBeArchivePath("/home/u/a.zip/b/c.txt")).toBe(true);
    expect(mayBeArchivePath("C:\\u\\a.ZIP\\b")).toBe(true);
    expect(mayBeArchivePath("/home/u/a.zipper/b")).toBe(false);
    expect(mayBeArchivePath("/home/u/docs")).toBe(false);
  });

  it("knows the archive a listed path is in, and the real folder holding it", () => {
    expect(knownArchiveOf("/home/u/a.zip/x/y.txt")).toBeNull();
    noteArchive("/home/u/a.zip");
    expect(knownArchiveOf("/home/u/a.zip/x/y.txt")).toBe("/home/u/a.zip");
    expect(knownArchiveOf("/home/u/a.zip")).toBe("/home/u/a.zip");
    expect(knownArchiveOf("/home/u/b.zip/x")).toBeNull();
    expect(realFolderOf("/home/u/a.zip/x")).toBe("/home/u");
    expect(realFolderOf("/home/u/docs")).toBe("/home/u/docs");
    expect(realFolder({ path: "/home/u/a.zip/x", archive: { file: "/home/u/a.zip", inner: "x", leftOut: 0, duplicates: false, encrypted: 0 } })).toBe("/home/u");
  });
});

describe("a very large extraction", () => {
  it("goes ahead without asking when small and there's room", () => {
    expect(bigExtractQuestion({ files: 3, bytes: 1000 }, 10_000)).toBeNull();
    expect(bigExtractQuestion({ files: 3, bytes: 1000 }, null)).toBeNull();
  });

  it("asks when it's over the size, or bigger than the free space", () => {
    expect(bigExtractQuestion({ files: 2, bytes: BIG_EXTRACT_BYTES + 1 }, null)).toMatch(/^This will write .* in 2 files\. Extract\?$/);
    expect(bigExtractQuestion({ files: 1, bytes: 5000 }, 100)).toMatch(/only .* is free where it's going\. Extract anyway\?$/);
  });
});
