# deps-bump: which major versions to take before the v0.2.0 release

Date: 2026-12-18. Task 28 of `docs/plans/active/survey-2.md`. Plan and full table: `docs/plans/completed/deps-bump.md`.

## Context
Right before a release, every dependency update is a risk. The rule for this pass: take every update within the current version ranges, and a major only when it fixes an advisory or removes a duplicate, its changelog shows a small migration, and the tests here can check it. Windows-only code can't be built on the Linux machine the task ran on; the windows-latest CI job is its first compile.

## Decisions

**Taken: vite 7, vitest 4, @vitejs/plugin-react 5.** Between them they clear all 28 `pnpm audit` advisories, four of them critical (vite's network-exposed dev server, tinypool, vitest UI). None of these packages ship in the app, but they run on every developer's machine and in CI. No config change was needed: both Vite configs set `build.target`, so Vite 7's new default target doesn't apply. vite 6.4.6 would also have cleared the advisories; 7 was picked because 6 only gets security fixes now and the migration from 6 to 7 has nothing that touches this project. vitest 5 needs Node 22.12 (this project builds on Node 20.19 too), and plugin-react 6 needs vite 8, which replaces Rollup with Rolldown: both wait.

**Taken: git2 0.21.** It fixes three unsound advisories, one of them in blame, which the Blame view uses. Its `CheckoutBuilder::disable_pathspec_match` replaces the raw libgit2 call in `checkout_head_exact`, so the direct `libgit2-sys` dependency and its unsafe block go. The migration was 13 call sites, all string accessors that now return `Result`; each keeps its old behavior for a non-UTF-8 value (skipped, or shown as before). git2 0.21 does not fix the null-pathspec crash in `add_all`'s callback noted by git-safety; nothing calls it with an empty pathspec.

**Taken: toml 1, base64 0.23, similar 3, sha2 and md-5 0.11.** Each has one to three call sites, no code change, and the older copy (or the old digest stack) leaves the lock file. similar 3 can produce slightly different, more git-like hunks in Compare Files.

**Taken in range, but in its own commit: trash 5.4.2.** On Windows it no longer deletes a file too big for the Recycle Bin for good (or waits on a hidden dialog); the file stays and the error says why. It also refuses names the shell would read as another item (trailing dots or spaces), so Delete on such a file now gives an error instead of a Recycle Bin entry. The crate announces 5.4.2 as its last release; replacing it is for after the release.

**Not taken: tauri 2.13** (and with it tauri-plugin-dialog 2.9, tauri-plugin-window-state 2.5.1, drag 2.2, gtk 0.19, and the JS packages @tauri-apps/api and cli 2.13 that Dependabot PR #20 proposes). tauri 2.13 needs Rust 1.92, and the MSRV stays 1.90 for this release. It is also the way out of glib 0.18's unsound advisory and proc-macro-error's unmaintained one. The Tauri JS packages now use `~` ranges, so an update can't move them past the Rust crates' minor version.

**Not taken: the windows crate 0.62 (PR #7), sysinfo 0.40, notify 9, which 8.** Their changes are mostly in Windows code paths that can only be built and tested in Windows CI, and none fixes an advisory against our use. They belong in one post-release task with the Windows CI loop, where the four copies of the windows crate in the tree can come down to fewer.

**Not taken: TypeScript 7 (PR #4), React 19, @types/node above 22, zbus 6.** TypeScript 7 is the native-port compiler, and it drops compiler options this project uses (`baseUrl`). React 19 is a framework major users would see. Node types follow the Node versions in use. tauri-plugin-opener and rfd keep zbus 5 in the tree, so zbus 6 would add a copy without removing the unmaintained warnings.
