# Task 28: deps-bump

Scope: "## 28. deps-bump" in `docs/plans/active/survey-2.md`, the security-deps notes in its section 10b, and the git2 note under "Found by tasks". Bring dependencies up to date where that is safe just before a release, and cover the open Dependabot pull requests (#1, #2, #4, #5, #7, #20, #22) so the owner can close the ones the branch makes unnecessary.

## Status
Done, 2026-12-18, on branch `claude/deps-bump`. Decisions: `docs/decisions/2026-12-18-deps-bump-majors.md`.

| Step | Commit | State |
|---|---|---|
| Plan | 478680d | done |
| JS patch/minor; Tauri JS packages get `~` ranges | dd57e56 | done |
| GitHub Actions: setup-node v6, pnpm/action-setup v6 | 40245d6 | done (actionlint; first real run in CI) |
| Rust patch/minor (`cargo update`, trash held back) | e755a1c | done |
| trash 5.4.2 | 60be0fc | done (its Windows code is first built in CI) |
| Major: vite 7, vitest 4, @vitejs/plugin-react 5 | 8454e18 | done |
| Major: git2 0.21, direct libgit2-sys dependency dropped | b5eea8c | done |
| Small majors: toml 1, base64 0.23, similar 3, sha2/md-5 0.11 | c860dfa, cd665e3, aac5133, d76e130 | done. One commit each; they were built and tested together, and the notices for all four are in d76e130 |
| Merge main (1db90e0) | b992532 | done, checks rerun |

Advisories at the end: `cargo audit` finds no vulnerabilities (5 before) and 7 warnings (17 before): chrono, instant, proc-macro-error, zbus_names, zvariant and zvariant_derive unmaintained, glib unsound. `pnpm audit` finds none (28 before).

Checks on the final tree: `pnpm build`; `pnpm test` (120 files, 1717 passed, 2 skipped); `pnpm check:wiring`; `pnpm notices` and `pnpm notices --check`; clippy `-D warnings --all-targets`; `cargo test` (685 passed, 6 ignored); `pnpm site:build` (demo committed); `actionlint`; `pnpm tauri build --debug --no-bundle`; `pnpm e2e` (23 tests: 22 passed, 1 skipped because this machine has no de_DE.UTF-8 locale).

No new license kind. New crates in the notices: jiff and jiff-core (Unlicense OR MIT, through trash), simdutf8, core_detect, multiversion_no_op, utf_types and zcheapstr (MIT or Apache-2.0). zstd-sys now declares "BSD-3-Clause AND BSD-2-Clause", two kinds already accepted.

Not built here (Windows): our own Windows code (unchanged; still windows 0.58), trash 5.4.2's Windows backend in the app, git2/libgit2 1.9.8 with MSVC, zip/zstd, tauri-plugin-updater (ring). Type-checked for `x86_64-pc-windows-msvc` through a scratch crate with the same Cargo.lock: every other dependency, including tauri 2.12.7, wry 0.57.4, tao, webview2-com, trash 5.4.2, drag, dirs, sysinfo, notify, which and windows 0.58 with our features.

## Tools
- Rust advisories: `cargo audit` 0.23.0 (the tool CI's `audit` job installs), installed from crates.io for this task.
- npm advisories: `pnpm audit` (pnpm 9.14.2).
- Versions: `cargo update --dry-run --verbose`, `pnpm outdated`, and the npm registry and crates.io APIs.

## Taken and left
Constraints: Rust MSRV stays 1.90, edition 2021, Node 20.19 here and 22 in CI, pnpm 9.

### Rust
| Crate | Before | After | Latest | Call |
|---|---|---|---|---|
| everything in range (`cargo update`) | | | | taken: fixes RUSTSEC-2026-0649/0650/0659 (serde_json 1.0.157), 0592 (url 2.5.9), 0594 (cookie 0.18.4), and the unsound anyhow, event-listener, memmap2, rustix and tokio advisories. Also zbus 5.19, zip 9.10, chrono 0.4.46 |
| tauri, tauri-build | 2.12.5, 2.7.4 | 2.12.7, 2.7.6 | 2.13.1, 2.8.1 | 2.13 left: it needs Rust 1.92 and gtk 0.19, and tauri-plugin-dialog 2.9, tauri-plugin-window-state 2.5.1, drag 2.2 and our `gtk` move with it. That move would also fix glib's unsound warning and proc-macro-error's unmaintained one |
| trash | 5.2.5 | 5.4.2 | 5.4.2 | taken, own commit: Windows keeps a file too big for the Recycle Bin instead of deleting it for good; refuses names with trailing dots or spaces. The crate says 5.4.2 is its last release |
| git2 (libgit2-sys) | 0.19.0 (0.17, libgit2 1.8.1) | 0.21.0 (0.18.9, libgit2 1.9.8) | 0.21.0 | taken: fixes RUSTSEC-2026-0008/0183/0184. Its add_all null-pathspec crash is still there (nothing calls it that way) |
| toml (build.rs) | 0.9.12 | 1.2.3 | 1.2.3 | taken; the 0.9 copy leaves the lock |
| base64 | 0.22.1 | 0.23.1 | 0.23.1 | taken; the 0.22 copy leaves the lock |
| similar | 2.7.0 | 3.3.0 | 3.3.0 | taken; Compare Files' hunks can be more git-like |
| sha2, md-5 | 0.10.9, 0.10.6 | 0.11.3, 0.11.0 | same | taken; same digests (tests) |
| windows | 0.58 | 0.58 | 0.62 (PR #7), 0.101 | left: can't be built here, large API changes since 0.58 |
| sysinfo | 0.32.1 | 0.32.1 | 0.40.5 | left: eight releases of API changes, mostly in Windows paths |
| notify, notify-debouncer-full | 7.0.0, 0.4.0 | same | 9.0.0, 0.8.0 | left: the watcher's Windows backend can't be tested here; keeps the `instant` unmaintained warning |
| which | 6.0.3 | 6.0.3 | 8.0.7 | left: 8 rewrote its Windows lookup; no advisory |
| zbus | 5.14.0 | 5.19.0 | 6.7.0 | 6 left: tauri-plugin-opener and rfd keep zbus 5 in the tree |
| gtk | 0.18.2 | 0.18.2 | 0.19.0 | left with tauri 2.13 |

### npm
| Package | Before | After | Latest | Call |
|---|---|---|---|---|
| @tauri-apps/api | 2.12.4 | 2.12.5 | 2.13.0 (PR #20) | taken in range, now `~2.12.5`; 2.13 waits for tauri 2.13 |
| @tauri-apps/cli | 2.12.4 | 2.12.6 | 2.13.1 (PR #20) | same, `~2.12.6` |
| @tauri-apps/plugin-dialog, plugin-log | 2.8.4, 2.10.2 | same | 2.9.0 (PR #20), 2.10.2 | unchanged, now `~` ranges |
| pdfjs-dist | 6.2.108 | 6.5.438 | 6.5.438 (PR #20) | taken: its new worker rendering stays off unless `rendererSrc` is set; no new JS builtins |
| @types/node, @types/react | 22.19.17, 18.3.28 | 22.20.8, 18.3.33 | 26, 19 | taken in range |
| vite | 5.4.21 | 7.3.8 | 8.4.4 | taken (decision file); 8 left (Rolldown) |
| vitest | 2.1.9 | 4.1.12 | 5.1.2 | taken; 5 needs Node 22.12 |
| @vitejs/plugin-react | 4.7.0 | 5.2.0 | 6.3.1 | taken (PR #5); 6 needs vite 8 |
| typescript | 5.9.3 | 5.9.3 | 7.1.2 (PR #4) | left: native compiler, drops `baseUrl` |
| react, react-dom | 18.3.1 | 18.3.1 | 19.3.1 | left |

### GitHub Actions
| Action | Before | After | Call |
|---|---|---|---|
| actions/setup-node | v5 | v6 (PR #1) | taken: v6 only narrows automatic caching to npm, and every job names its cache or turns it off |
| pnpm/action-setup | v4 | v6 (PR #2) | taken: v5 runs on Node 24; v6 bootstraps pnpm 11, then switches to `packageManager`'s pnpm 9.14.2 |
| tauri-apps/tauri-action | v0 | v0 | left (v1 ignored in dependabot.yml; `docs/decisions/2026-11-11-release-prep-workflow.md`) |

## Dependabot pull requests
- Made unnecessary by this branch: #1, #2, #5, #22.
- #20: partly. pdfjs-dist 6.5.438 is in; the @tauri-apps 2.13 updates wait for tauri 2.13 (MSRV 1.92). Close it, and Dependabot will propose them again.
- Not covered: #4 (TypeScript 7) and #7 (windows 0.62), left on purpose.

## Follow-ups (after the release)
- tauri 2.13 with Rust 1.92 as MSRV: gtk 0.19, the plugins and drag, and the @tauri-apps JS 2.13 packages together. That clears glib's unsound and proc-macro-error's unmaintained warnings.
- Windows dependencies, with the Windows CI loop: windows 0.58 to current, sysinfo, notify (clears `instant`), which. The tree holds windows 0.52, 0.57, 0.58 and 0.62.
- trash is unmaintained from 5.4.2; find a successor or vendor what we use.
- chrono is flagged unmaintained; tauri and zip use it too.
