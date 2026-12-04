import { describe, expect, it } from "vitest";
import { BaseDirectory } from "@tauri-apps/api/path";
import { createBackend, extOf, kindFromExt } from "./backend";
import { HOME, REPO } from "./content";
import { FakeShell, tokenize } from "./shell";
import { GitRepo } from "./git";
import { Vfs, basename, join, parent } from "./vfs";
import { cdCommand } from "../../../src/shellCd";

const quietHooks = () => {
  const events: Array<[string, unknown]> = [];
  return {
    events,
    hooks: {
      emit: (e: string, p: unknown) => { events.push([e, p]); },
      notice: () => {},
      fetchDataUrl: async (u: string) => `data:image/jpeg;base64,${u}`,
      openExternal: () => {},
    },
  };
};

describe("the demo's clipboard", () => {
  it("pastes what was copied or cut here, and ends a cut once its files moved", async () => {
    const { hooks, events } = quietHooks();
    const { invoke } = createBackend(hooks);
    const cuts = () => events.filter(([e]) => e === "clipboard-cut").map(([, paths]) => paths);
    const file = `${HOME}/Downloads/aurora.jpg`;
    expect(await invoke("clipboard_read_files")).toBeNull();
    await invoke("clipboard_write_files", { paths: [file, `${HOME}/Pictures`], cut: false });
    expect(await invoke("clipboard_read_files")).toEqual({
      cut: false, items: [{ path: file, folder: false }, { path: `${HOME}/Pictures`, folder: true }], gone: 0, other: 0, stamp: 0,
    });
    expect(await invoke("clipboard_cut_paths")).toEqual([]);
    expect(cuts()).toEqual([]);

    await invoke("clipboard_write_files", { paths: [file], cut: true });
    expect(await invoke("clipboard_cut_paths")).toEqual([file]);
    expect(cuts()).toEqual([[file]]);
    // Pasted where it stays: still cut. Moved away: the cut is over.
    await invoke("clipboard_cut_pasted", { stamp: 0, done: false });
    expect(await invoke("clipboard_cut_paths")).toEqual([file]);
    await invoke("move_entry", { from: file, to: `${HOME}/Pictures/aurora-moved.jpg` });
    expect(await invoke("clipboard_read_files")).toMatchObject({ cut: true, items: [], gone: 1 });
    await invoke("clipboard_cut_pasted", { stamp: 0, done: true });
    expect(await invoke("clipboard_read_files")).toBeNull();
    expect(cuts()).toEqual([[file], []]);

    // Text replaces files, and reads back.
    await invoke("clipboard_write_files", { paths: [`${HOME}/Pictures`], cut: true });
    await invoke("clipboard_write_text", { text: "/home/u/a b" });
    expect(await invoke("clipboard_read_text")).toBe("/home/u/a b");
    expect(await invoke("clipboard_read_files")).toBeNull();
    expect(cuts()).toEqual([[file], [], [`${HOME}/Pictures`], []]);
  });
});

describe("vfs paths", () => {
  it("joins, splits and takes parents", () => {
    expect(join("/a/", "b", "/c")).toBe("/a/b/c");
    expect(parent("/a/b/c")).toBe("/a/b");
    expect(parent("/a")).toBe("/");
    expect(basename("/a/b.txt")).toBe("b.txt");
  });
});

describe("Vfs", () => {
  const make = () => new Vfs({ home: { u: { "a.txt": "hello", docs: { "b.md": "# b" }, "empty/": {} } } }, 1_000_000);

  it("seeds files and folders", () => {
    const v = make();
    expect(v.get("/home/u/a.txt")?.size).toBe(5);
    expect(v.get("/home/u/empty")?.dir).toBe(true);
    expect(v.list("/home/u").map(n => n.name).sort()).toEqual(["a.txt", "docs", "empty"]);
  });

  it("copies deeply and moves", () => {
    const v = make();
    v.transfer("/home/u/docs", "/home/u/docs2", false, 2);
    v.get("/home/u/docs2/b.md")!.text = "changed";
    expect(v.get("/home/u/docs/b.md")?.text).toBe("# b");
    v.transfer("/home/u/a.txt", "/home/u/empty/a.txt", true, 3);
    expect(v.exists("/home/u/a.txt")).toBe(false);
    expect(v.get("/home/u/empty/a.txt")?.text).toBe("hello");
  });

  it("refuses same-path and into-itself transfers, like the real backend", () => {
    const v = make();
    expect(() => v.transfer("/home/u/docs", "/home/u/docs", false, 2)).toThrow(/same path/);
    expect(() => v.transfer("/home/u/docs", "/home/u/docs/inner", true, 2)).toThrow(/into itself/);
  });

  it("errors like the OS for missing paths and clashes", () => {
    const v = make();
    expect(() => v.list("/nope")).toThrow(/os error 2/);
    expect(() => v.mkdir("/home/u/docs", 2)).toThrow(/os error 17/);
  });

  it("marks new files in a repo as untracked", () => {
    const v = make();
    v.repoRoots.push("/home/u/docs");
    v.write("/home/u/docs/new.md", "x", 2);
    v.write("/home/u/outside.md", "x", 2);
    expect(v.get("/home/u/docs/new.md")?.git).toBe("?");
    expect(v.get("/home/u/outside.md")?.git).toBeUndefined();
  });
});

describe("file kinds", () => {
  it("matches the Rust mapping", () => {
    expect(kindFromExt("md", false)).toBe("text");
    expect(kindFromExt("tsx", false)).toBe("code");
    expect(kindFromExt("JPG", false)).toBe("img");
    expect(kindFromExt("7z", false)).toBe("archive");
    expect(kindFromExt("AppImage", false)).toBe("bin");
    expect(kindFromExt("", true)).toBe("folder");
  });

  it("has no extension for dotfiles", () => {
    expect(extOf(".bashrc")).toBe("");
    expect(extOf("data.tar.gz")).toBe("gz");
  });
});

describe("GitRepo", () => {
  it("reports changes and commits them", () => {
    const v = new Vfs({ r: { "a.md": { text: "a", git: "M" }, "n.md": { text: "n", git: "?" } } }, 0);
    const g = new GitRepo(v, "/r");
    expect(g.statusText()).toContain("modified:   a.md");
    expect(g.statusText()).toContain("Untracked files:");
    const before = g.ahead;
    expect(g.commit("msg", 10)).toMatch(/1 file changed/);
    expect(g.ahead).toBe(before + 1);
    expect(v.get("/r/a.md")?.git).toBeUndefined();
    expect(v.get("/r/n.md")?.git).toBe("?");
    expect(() => g.commit("again", 11)).toThrow(/nothing to commit/);
  });

  it("switches and creates branches", () => {
    const g = new GitRepo(new Vfs({ r: {} }, 0), "/r");
    expect(g.run(["checkout", "nope"], 0).ok).toBe(false);
    expect(g.run(["checkout", "-b", "feature"], 0).ok).toBe(true);
    expect(g.branch).toBe("feature");
  });
});

describe("FakeShell", () => {
  it("tokenizes quotes like a shell", () => {
    expect(tokenize(`cd "/home/demo/My Files"`)).toEqual(["cd", "/home/demo/My Files"]);
    expect(tokenize(`echo 'a b' c ""`)).toEqual(["echo", "a b", "c", ""]);
    expect(tokenize(`cd '/home/demo/it'\\''s'`)).toEqual(["cd", "/home/demo/it's"]);
  });

  const shell = () => {
    const { hooks } = quietHooks();
    const b = createBackend(hooks);
    let out = "";
    const sh = new FakeShell({ vfs: b.vfs, repo: b.repo, now: b.now, changed: () => {} }, REPO, d => { out += d; });
    return { sh, read: () => { const o = out; out = ""; return o; } };
  };

  it("follows the app's cd command and runs ls", () => {
    const { sh, read } = shell();
    sh.write(cdCommand("posix", `${HOME}/Downloads`) + "\r");
    expect(sh.cwd).toBe(`${HOME}/Downloads`);
    read();
    sh.write("ls\r");
    expect(read()).toContain("photos-2026-10.zip");
  });

  it("echoes keystrokes and handles backspace", () => {
    const { sh, read } = shell();
    sh.write("pwdx\x7f\r");
    expect(read()).toContain(`${REPO}\r\n`);
  });

  it("runs git in the repo only", () => {
    const { sh, read } = shell();
    sh.write("git status\r");
    expect(read()).toContain("On branch main");
    sh.write("cd ~\r");
    read();
    sh.write("git status\r");
    expect(read()).toContain("not a git repository");
  });

  it("says when a command isn't available", () => {
    const { sh, read } = shell();
    sh.write("vim\r");
    expect(read()).toContain("command not found");
  });
});

describe("backend", () => {
  it("lists folders first, hides dotfiles unless asked", async () => {
    const { hooks } = quietHooks();
    const b = createBackend(hooks);
    const rows = await b.invoke("list_dir", { path: REPO, showHidden: false }) as Array<{ name: string; kind: string; git: string | null }>;
    expect(rows[0].kind).toBe("folder");
    expect(rows.some(r => r.name.startsWith("."))).toBe(false);
    expect(rows.find(r => r.name === "README.md")?.git).toBe("M");
    const all = await b.invoke("list_dir", { path: REPO, showHidden: true }) as Array<{ name: string }>;
    expect(all.some(r => r.name === ".git")).toBe(true);
  });

  it("rejects with a string, like the Rust commands", async () => {
    const { hooks } = quietHooks();
    const b = createBackend(hooks);
    await expect(b.invoke("list_dir", { path: "/nope" })).rejects.toMatch(/os error 2/);
  });

  it("reports git status only inside the repo", async () => {
    const { hooks } = quietHooks();
    const b = createBackend(hooks);
    const info = await b.invoke("git_status", { path: `${REPO}/src` }) as { branch: string; dirty: number };
    expect(info.branch).toBe("main");
    expect(info.dirty).toBeGreaterThan(0);
    expect(await b.invoke("git_status", { path: HOME })).toBeNull();
  });

  it("answers the git dialogs: remote branches, what's staged, amend", async () => {
    const { hooks } = quietHooks();
    const b = createBackend(hooks);
    const local = await b.invoke("git_branch_list", { cwd: REPO }) as Array<{ name: string; remote: boolean }>;
    expect(local.every(x => !x.remote)).toBe(true);
    const all = await b.invoke("git_branch_list", { cwd: REPO, remotes: true }) as Array<{ name: string; remote: boolean }>;
    expect(all.filter(x => x.remote).map(x => x.name)).toContain("origin/release-0.3");

    await b.invoke("git_stage", { paths: [`${REPO}/README.md`] });
    const info = await b.invoke("git_commit_info", { cwd: REPO }) as { staged: Array<{ path: string }>; head_message: string };
    // src/fuzzy.ts starts out staged.
    expect(info.staged.map(f => f.path)).toEqual(["README.md", "src/fuzzy.ts"]);
    const head = info.head_message.trim();
    const r = await b.invoke("git_run", { cwd: REPO, args: ["commit", "--amend", "--no-edit"], opId: "op-1" }) as { ok: boolean; stdout: string };
    expect(r.ok).toBe(true);
    expect(r.stdout).toContain(head);
    const after = await b.invoke("git_commit_info", { cwd: REPO }) as { staged: unknown[]; head_message: string };
    expect(after.staged).toEqual([]);
    expect(after.head_message.trim()).toBe(head);

    const co = await b.invoke("git_run", { cwd: REPO, args: ["checkout", "release-0.3", "--"] }) as { ok: boolean };
    expect(co.ok).toBe(true);
    expect((await b.invoke("git_status", { path: REPO }) as { branch: string }).branch).toBe("release-0.3");
  });

  it("copies, then announces the change", async () => {
    const { hooks, events } = quietHooks();
    const b = createBackend(hooks);
    await b.invoke("copy_entry", { from: `${HOME}/Downloads/aurora.jpg`, to: `${HOME}/Documents/aurora.jpg` });
    expect(b.vfs.exists(`${HOME}/Documents/aurora.jpg`)).toBe(true);
    expect(events).toContainEqual(["fs-changed", `${HOME}/Documents`]);
  });

  it("finds text and file names", async () => {
    const { hooks } = quietHooks();
    const b = createBackend(hooks);
    const hits = await b.invoke("find_in_files", { root: REPO, query: "TAURI", caseInsensitive: true, maxResults: 50 }) as Array<{ path: string }>;
    expect(hits.some(h => h.path.endsWith("README.md"))).toBe(true);
    const names = await b.invoke("find_file_by_name", { root: HOME, pattern: "*.jpg" }) as string[];
    expect(names.length).toBeGreaterThan(3);
  });

  it("resolves the user folders Tauri's path API asks for, and rejects the rest", async () => {
    const { hooks } = quietHooks();
    const b = createBackend(hooks);
    const dir = (d: BaseDirectory) => b.invoke("plugin:path|resolve_directory", { directory: d });
    expect(await dir(BaseDirectory.Document)).toBe(`${HOME}/Documents`);
    expect(await dir(BaseDirectory.Download)).toBe(`${HOME}/Downloads`);
    expect(await dir(BaseDirectory.Picture)).toBe(`${HOME}/Pictures`);
    expect(await dir(BaseDirectory.Desktop)).toBe(`${HOME}/Desktop`);
    expect(await dir(BaseDirectory.Home)).toBe(HOME);
    await expect(dir(BaseDirectory.Video)).rejects.toBe("unknown path");
  });

  it("previews and applies a Find & Replace, with the text for undo", async () => {
    const { hooks } = quietHooks();
    const b = createBackend(hooks);
    const request = { root: REPO, query: "glasshouse", replacement: "greenhouse", caseInsensitive: false };
    const plan = await b.invoke("replace_preview", { request }) as { files: Array<{ path: string; matches: number }> };
    const readme = plan.files.find(f => f.path.endsWith("README.md"))!;
    expect(readme.matches).toBeGreaterThan(0);
    const out = await b.invoke("replace_apply", { request, paths: [readme.path], keepContent: true }) as {
      changed: Array<{ before: string; after: string }>;
    };
    expect(out.changed[0].before).toContain("glasshouse");
    expect(b.vfs.get(readme.path)?.text).toBe(out.changed[0].after);
    await b.invoke("rewrite_text", { path: readme.path, content: out.changed[0].before });
    expect(b.vfs.get(readme.path)?.text).toBe(out.changed[0].before);
  });

  it("returns null for commands it doesn't know", async () => {
    const { hooks } = quietHooks();
    expect(await createBackend(hooks).invoke("not_a_command")).toBeNull();
  });
});

describe("the demo's zip", () => {
  const ZIP = `${HOME}/Downloads/photos-2026-10.zip`;

  it("opens as a read-only folder, and its files copy out", async () => {
    const { hooks } = quietHooks();
    const { invoke } = createBackend(hooks);
    expect(await invoke("place_kind", { path: ZIP, explicit: true })).toBe("folder");
    expect(await invoke("archive_locate", { path: `${ZIP}/readme.txt` })).toEqual({ file: ZIP, inner: "readme.txt", cloud: false });
    expect(await invoke("archive_locate", { path: `${HOME}/Downloads` })).toBeNull();
    const root = await invoke("archive_list", { path: ZIP, showHidden: false }) as { archive: { file: string }; entries: Array<{ name: string }> };
    expect(root.archive.file).toBe(ZIP);
    expect(root.entries.map(e => e.name)).toEqual(["2026-10-03 hike", "2026-10-19 coast", "readme.txt"]);
    const plain = await invoke("archive_list", { path: `${HOME}/Downloads`, showHidden: false }) as { archive: null; entries: unknown[] };
    expect(plain.archive).toBeNull();
    expect(await invoke("archive_summary", { path: ZIP })).toMatchObject({ mime: "application/zip", listed: true, files: 6, folders: 2 });
    const copy = await invoke("archive_read_entry", { path: `${ZIP}/readme.txt` }) as string;
    expect(await invoke("read_text", { path: copy, maxBytes: 0 })).toContain("October 2026");
    await invoke("copy_entry", { from: `${ZIP}/2026-10-19 coast`, to: `${HOME}/coast` });
    expect(await invoke("path_kind", { path: `${HOME}/coast/crete-coast.jpg` })).toBe("file");
    expect(await invoke("archive_measure", { paths: [`${ZIP}/2026-10-03 hike`] })).toMatchObject({ files: 3 });
    // Properties adds a folder up, inside an archive too.
    expect(await invoke("folder_size", { paths: [`${ZIP}/2026-10-03 hike`], cloud: false }))
      .toMatchObject({ files: 3, folders: 0, cloud_left: 0, on_disk: null });
    const coast = await invoke("folder_size", { paths: [`${HOME}/coast`], cloud: false }) as { files: number; bytes: number };
    expect(coast.files).toBeGreaterThan(0);
    expect(coast.bytes).toBeGreaterThan(0);
  });
});
