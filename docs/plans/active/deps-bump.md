# Task 28: deps-bump

Scope: "## 28. deps-bump" in `docs/plans/active/survey-2.md`, the security-deps notes in its section 10b, and the git2 note under "Found by tasks". Bring dependencies up to date where that is safe just before a release, and cover the open Dependabot pull requests (#1, #2, #4, #5, #7, #20, #22) so the owner can close the ones the branch makes unnecessary.

## Status
In progress, branch `claude/deps-bump`.

| Step | State |
|---|---|
| Plan | done |
| JS patch/minor | |
| Rust patch/minor (`cargo update`) | |
| trash 5.4 (in range, but changes Windows behavior: own commit) | |
| GitHub Actions: setup-node v6, pnpm/action-setup v6 | |
| Major: vite 7, vitest 4, @vitejs/plugin-react 5 | |
| Major: git2 0.21 (drop the direct libgit2-sys dependency) | |
| Small pure-Rust majors, if each is small: toml 1, base64 0.23, similar 3, sha2/md-5 0.11 | |
| Final checks, plan to completed | |

## Tools
- Rust advisories: `cargo audit` 0.23.0 (the tool CI's `audit` job installs), installed from crates.io for this task.
- npm advisories: `pnpm audit` (pnpm 9.14.2).
- Versions: `cargo update --dry-run --verbose`, `pnpm outdated`, and the npm registry and crates.io APIs.

## What is outdated, and the call for each
Before: `cargo audit` finds 5 vulnerabilities (serde_json x3, url, cookie) and 17 warnings; `pnpm audit` finds 28 advisories, all in dev tools (vite, vitest, esbuild, tinypool, and Babel, PostCSS and others under @vitejs/plugin-react). None of the npm ones ship in the app.

Constraints: Rust MSRV stays 1.90, edition 2021, Node 20.19 here and 22 in CI, pnpm 9.

### Rust
| Crate | Current | Wanted (in range) | Latest | Call |
|---|---|---|---|---|
| everything in range (`cargo update`) | | | | take: fixes RUSTSEC-2026-0649/0650/0659 (serde_json 1.0.157), 0592 (url 2.5.9), 0594 (cookie 0.18.4), and the unsound anyhow, event-listener, memmap2, rustix and tokio advisories |
| tauri, tauri-build | 2.12.5, 2.7.4 | 2.12.7, 2.7.6 | 2.13.1, 2.8.1 | take 2.12.7. Leave 2.13: it needs Rust 1.92 (MSRV is 1.90) and moves to gtk 0.19, so tauri-plugin-dialog 2.9, tauri-plugin-window-state 2.5.1, drag 2.2 and our own `gtk` wait with it. That move also fixes glib's unsound advisory (RUSTSEC-2024-0429) and proc-macro-error's unmaintained one |
| trash | 5.2.5 | 5.4.2 | 5.4.2 | take, in its own commit: on Windows a file too big for the Recycle Bin is no longer deleted for good or stuck behind a hidden dialog; it stays and reports why. Its Windows code is first built in CI. The crate says 5.4.2 is its last release |
| git2 (+ libgit2-sys) | 0.19.0 (0.17) | 0.19.0 | 0.21.0 (0.18.9, libgit2 1.9.8) | try: fixes RUSTSEC-2026-0008/0183/0184 (unsound; 0184 is in blame, which we use); `CheckoutBuilder::disable_pathspec_match` replaces our raw libgit2-sys call. String accessors change type. Take if the git tests pass |
| windows | 0.58 | 0.58 | 0.62 (PR #7), 0.101 | leave: can't be built here, and its API changed a lot since 0.58; it needs the Windows CI loop after the release |
| sysinfo | 0.32.1 | 0.32.1 | 0.40.5 | leave: API changes across eight releases, mostly in Windows code paths we can't build here |
| notify, notify-debouncer-full | 7.0.0, 0.4.0 | same | 9.0.0, 0.8.0 | leave: the watcher's Windows backend can't be tested here. Its `instant` dependency keeps an unmaintained warning (RUSTSEC-2024-0384) |
| zbus | 5.14.0 | 5.19.0 | 6.7.0 | take 5.19. Leave 6: tauri-plugin-opener and rfd keep zbus 5 in the tree anyway, so the unmaintained zvariant/zbus_names warnings stay either way |
| which | 6.0.3 | 6.0.3 | 8.0.7 | leave: 8.0 rewrote its Windows lookup (and 8.0.1 fixed a Windows bug in it); no advisory |
| toml (build-dependency) | 0.9.12 | 0.9.12 | 1.2.3 | try: build.rs only |
| base64 | 0.22.1 | 0.22.1 | 0.23.1 | try: two call sites |
| similar | 2.7.0 | 2.7.0 | 3.3.0 | try: one call site |
| sha2, md-5 | 0.10.9, 0.10.6 | same | 0.11.3, 0.11.0 | try: checksums, with tests |
| gtk | 0.18.2 | 0.18.2 | 0.19.0 | leave: tied to tauri 2.13 |
| chrono | 0.4.44 | 0.4.46 | 0.4.46 | take 0.4.46. Flagged unmaintained (RUSTSEC-2026-0543), but tauri and zip use it too, so replacing ours removes nothing |

### npm
| Package | Current | Wanted | Latest | Call |
|---|---|---|---|---|
| @tauri-apps/api | 2.12.4 | 2.12.5 | 2.13.0 (PR #20) | take 2.12.5; ranges become `~2.12` so the JS packages stay on the Rust crates' minor. 2.13 waits for tauri 2.13 |
| @tauri-apps/cli | 2.12.4 | 2.12.6 | 2.13.1 (PR #20) | same |
| @tauri-apps/plugin-dialog, plugin-log | 2.8.4, 2.10.2 | same | 2.9.0 (PR #20), 2.10.2 | stay; range `~` for the same reason |
| pdfjs-dist | 6.2.108 | 6.5.438 | 6.5.438 (PR #20) | take: its new worker rendering is off unless `rendererSrc` is set, and it uses no JS builtins 6.2 didn't |
| @types/node, @types/react, @types/react-dom | 22.19, 18.3.28, 18.3.7 | 22.20.8, 18.3.33, 18.3.7 | 26, 19, 19 | take in range; majors follow Node and React |
| vite | 5.4.21 | 5.4.21 | 8.4.4 | take 7.3.x: fixes the critical dev-server advisory and the others (fixed from 6.4.6), and esbuild 0.25+. 8 swaps in Rolldown: leave |
| vitest | 2.1.9 | 2.1.9 | 5.1.2 | take 4.1.12+: fixes the critical tinypool and vitest-UI advisories and the mocker ones. 5 needs Node 22.12 |
| @vitejs/plugin-react | 4.7.0 | 4.7.0 | 6.3.1 (5.2.0 in PR #5) | take 5.2.0. 6 needs vite 8 |
| typescript | 5.9.3 | 5.9.3 | 7.1.2 (7.0.2 in PR #4) | leave: 7 is the native compiler and drops options we use (`baseUrl`); not right before a release |
| react, react-dom | 18.3.1 | 18.3.1 | 19.3.1 | leave: a framework major the user would see |

### GitHub Actions
| Action | Current | Proposed | Call |
|---|---|---|---|
| actions/setup-node | v5 | v6 (PR #1) | take: v6 only narrows automatic caching to npm; every job here sets `cache: pnpm` or `package-manager-cache: false` explicitly |
| pnpm/action-setup | v4 | v6 (PR #2) | take: v5 runs on Node 24, v6 bootstraps pnpm 11 and then switches to the `packageManager` version (pnpm 9.14.2) |
| tauri-apps/tauri-action | v0 | (v1 ignored in dependabot.yml) | leave, as decided in `docs/decisions/2026-11-11-release-prep-workflow.md` |

## Checks after each group
`pnpm build`, `heavy-job -m 3G pnpm test`, `pnpm check:wiring`, `pnpm notices` and `pnpm notices --check`, clippy with `-D warnings` and `cargo test` (`-j 2`, `heavy-job -m 5G`), `pnpm site:build` (commit `docs/demo` if it changes), `actionlint`, a debug `pnpm tauri build` and `pnpm e2e`. JS-only groups skip the Rust ones until the end.
