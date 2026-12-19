# Release 0.3.0: what's left at tag time

Branch `claude/release-0.3.0` prepared everything up to the tag: the version is 0.3.0 in `package.json`, `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json` and Cargo.lock's glasshouse entry (and the bug form's placeholder); CHANGELOG.md has `## [0.3.0] - 2026-12-19` under a fresh, empty `## [Unreleased]`; the README, the project page, the demo and `docs/media` are current. `node scripts/release-check.mjs v0.3.0` passes.

What's left is the owner's, in this order. Nothing here has been done.

## 1. Merge, and a green main
- The lead merges this branch into `main` and pushes. Wait for `ci`, `e2e` and the `installers` job on that commit (`~/.local/share/glasshouse-lead/ci-watch.sh <sha>`, or `gh run list --branch main --limit 5`).
- **Why:** the tag builds whatever commit it points at; a red `main` would be the first thing the release finds.

## 2. The two updater signing secrets
The release stops in its prepare job until both are set, on purpose: a release without a signed `latest.json` would make every installed copy's update check fail.
- **Where the key is:** `docs/plans/completed/updater.md` doesn't name a place. PROGRESS.md (2026-11-20) says the key pair was generated with a password and kept outside the repo on the owner's machine, and that the place is in the lead's project memory (`updater-signing-key.md`). Nobody but the owner should open the key file.
- **Set them** (Settings → Secrets and variables → Actions → New repository secret, or from a terminal; `gh secret set` reads the value from stdin or prompts for it, so it never lands in shell history):
  ```
  gh secret set TAURI_SIGNING_PRIVATE_KEY --repo Johnson-Anthony/glasshouse < /path/to/the/private.key
  gh secret set TAURI_SIGNING_PRIVATE_KEY_PASSWORD --repo Johnson-Anthony/glasshouse   # prompts; paste the password
  gh secret list --repo Johnson-Anthony/glasshouse                                      # both names listed (values never shown)
  ```
- **Optional local check that it's the right key** (the prepare job does the same and stops the run if not): in a scratch folder,
  ```
  echo probe > probe.txt
  pnpm tauri signer sign -f /path/to/the/private.key --app-version 0.3.0 probe.txt   # asks for the password
  node scripts/updater-json.mjs verify probe.txt probe.txt.sig 0.3.0
  ```
  then delete `probe.txt*`.
- **Why it matters:** the public half is `plugins.updater.pubkey` in `tauri.conf.json`. Every installed 0.3.0 trusts only that key, so losing it, or signing with another, strands every install: they could never update again from the app.

## 3. The key in the password manager
- Save the private key (the file's whole text) and its password in the password manager, as two fields of one entry. Then check the saved copy works: restore it to a scratch file and run the local check above with it.
- Only then delete the copies on disk, as PROGRESS.md's 2026-11-20 note planned.
- **Why:** the GitHub secret can't be read back. The password manager is the only copy after that.

## 4. Dependabot pull requests
Checked read-only on 2026-12-19 (`gh pr list`). Open: #1, #2, #4, #5, #7, #23. #20 and #22 were already closed by Dependabot itself on 12-19, when main moved on.
- **Close as covered** by the deps-bump merge: #1 (setup-node 6), #2 (pnpm/action-setup 6), #5 (@vitejs/plugin-react 5).
  ```
  gh pr close 1 --repo Johnson-Anthony/glasshouse --comment "Done on main by the deps-bump merge."
  gh pr close 2 --repo Johnson-Anthony/glasshouse --comment "Done on main by the deps-bump merge."
  gh pr close 5 --repo Johnson-Anthony/glasshouse --comment "Done on main by the deps-bump merge."
  ```
- **#23** is new (opened 12-19, replacing #20): `@tauri-apps/api` 2.13, `plugin-dialog` 2.9 and `cli` 2.13. That's the part of #20 deps-bump left on purpose: the JS packages must stay on the Rust crate's minor, and tauri 2.13 needs Rust 1.92 (the MSRV is 1.90). Close it with that reason, or leave it until the tauri 2.13 move after the release; don't merge it.
- **Leave open on purpose:** #4 (TypeScript 7: a new native compiler that drops `baseUrl`) and #7 (`windows` 0.62: can't be built on Linux, large API changes). Both are follow-ups after the release (`docs/plans/completed/deps-bump.md`).

## 5. Optional: a rehearsal on a copy
release.yml has never run with the release smoke tests, the Windows arm64 build, SHA256SUMS, the attestation or `latest.json`. 0.2.0's tag had to be moved twice for bugs only a real run found. A rehearsal finds those before the real tag.
- **How:** a public fork or copy of the repo under another account or organization (GitHub doesn't let an account fork its own repository). In it, on a branch from this commit:
  1. `pnpm tauri signer generate -w <scratch>/rehearsal.key` (a throwaway key pair, never the real one);
  2. put its public key in `tauri.conf.json`'s `plugins.updater.pubkey`, and the copy's own release URL in `plugins.updater.endpoints` (release.yml's error message says a fork needs both);
  3. set the copy's `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` to the throwaway pair;
  4. push the tag `v0.3.0` to the copy and watch its release run (step 7).
  To try an update end to end too (W14.3, L12.3), release a `v0.3.1` there after it (bump the four versions and add a dated section), with 0.3.0 installed from the copy.
- **What it proves:** prepare's key check; all four builds, including the first release build on `windows-11-arm`; the AppImage hook check; the smoke tests on all eight packages on GitHub's runners (the Linux script has never run there; the Windows one runs on debug installers in CI); the publish job's SHA256SUMS, attestation, signature checks and `latest.json`; and the update check and install against a real release. Its packages are real release builds to do the hand checks below on, before the real tag.
- **What it doesn't prove:** the real key and the real repo's secrets (step 2 and prepare cover those).
- **Cost and cleanup:** about an hour of runner time. The copy has to be public: `windows-11-arm` and the arm64 Linux runners are free for public repositories, and to my knowledge attestations need a public repository on a personal plan (check). Delete the copy's release, tags and the copy itself afterwards, so nobody downloads from it.

## 6. The tag
- On the merged, green `main` tip, as 0.2.0 was (an annotated tag):
  ```
  git fetch origin && git checkout main && git pull --ff-only
  git tag -a v0.3.0 -m "glasshouse 0.3.0"
  git push origin v0.3.0
  ```
- If the tag goes on a later day, change the CHANGELOG heading's date to that day first (the release check only needs a date, but the notes show it).

## 7. Watching the release run
`gh run list --workflow release.yml --limit 3`, then `gh run watch <id>`, or the Actions page.
- **prepare:** the version and CHANGELOG check (its output becomes the notes), the signing key check (a missing secret, a wrong password or the wrong key stops here, before any build), `cargo fetch --locked`, then the draft release with the notes and the Install section.
- **build** (four legs: windows-latest, windows-11-arm, ubuntu-22.04, ubuntu-22.04-arm): tauri-action builds and uploads each package and its `.sig` to the draft; on Linux the AppImage hook check; then the smoke tests: the .deb through apt and the AppImage as it is (Linux), the NSIS setup and the MSI silently (Windows), each started, checked (the window, the log naming 0.3.0, a folder listed, the sidebar) and uninstalled with nothing left behind. Screenshots and logs are kept as the run's `release-smoke-<os>` artifacts.
- **publish:** downloads all eight packages and their `.sig`s from the draft, writes `SHA256SUMS`, checks every signature against the public key for 0.3.0, writes `latest.json` with the CHANGELOG section as notes, attests, uploads both files, and publishes the release as Latest.
- **If anything fails, the release stays a draft** and nothing is public. Read the failed step and the `release-smoke-<os>` artifact.
  - A runner hiccup (a download, a timeout): "Re-run failed jobs" on the same run. The draft is reused and its files replaced.
  - A real bug: fix it on `main` (with its checks), then move the tag to the fixed commit and push it again; the new run reuses the draft:
    ```
    git tag -d v0.3.0 && git push origin :refs/tags/v0.3.0
    git tag -a v0.3.0 -m "glasshouse 0.3.0" <fixed sha> && git push origin v0.3.0
    ```
  - Never move a tag once the release is published: release 0.3.1 instead.

## 8. After it's published
- **Checksums and provenance:** download every package and `SHA256SUMS` into an empty folder, then `sha256sum -c SHA256SUMS` (all eight `OK`) and `gh attestation verify glasshouse_0.3.0_x64-setup.exe --repo Johnson-Anthony/glasshouse` (and one Linux file).
- **latest.json:** `curl -sL https://github.com/Johnson-Anthony/glasshouse/releases/latest/download/latest.json | jq '.version, (.platforms | keys)'` → `"0.3.0"` and the Windows (x86_64, aarch64; nsis, msi) and Linux (x86_64, aarch64; appimage, deb) keys. Each URL in it should download. This is the address every installed copy checks, so it must answer from now on.
- **The release page:** eight packages plus `.sig`s, `SHA256SUMS`, `latest.json`; marked Latest; the notes are the 0.3.0 section plus the Install section.
- **The project page** (https://johnson-anthony.github.io/glasshouse/): Pages rebuilds from `main`'s `docs/`; check that it shows the new pictures and says 39 themes, and that Download opens the 0.3.0 release (`gh api repos/Johnson-Anthony/glasshouse/pages/builds/latest --jq .status`).
- In an installed 0.3.0: Help → Check for Updates → "glasshouse 0.3.0 is the newest version." (W14.2, L12.1).
- The lead updates PROGRESS.md and moves this plan to `docs/plans/completed/`.

## 9. The hand checks worth doing first
`docs/testing/` has a few hundred checks nobody has run. These ten cover what this release changes most for people upgrading, and what would hurt most if it's wrong. With a rehearsal (step 5), do them on its packages before tagging; without one, right after publishing, ready to ship a 0.3.1.
1. **W2.7, then W2.6: over a 0.2.0 setup.exe install.** The CHANGELOG and README promise a way through "Unable to uninstall!" that nobody has seen, and the folder move (with the WebView2 profile that holds settings and tabs) has never run on Windows.
2. **W3.4: an MSI upgrade from 0.2.0.** The upgrade code was pinned and the publisher changed, never tried together; if it's wrong, people end up with two glasshouses in Settings → Apps.
3. **L1.6 (and L1.5): the .deb over 0.2.0 on a real desktop.** The folder move was tried only in scratch homes; this is the one every Linux user upgrading goes through.
4. **W1.1–W1.3: checksums, the attestation and SmartScreen.** First release with SHA256SUMS and attestations, and the README quotes Windows' words; can only be checked on the published release.
5. **W16.1–W16.4: Copy and Paste with Explorer.** The headline Windows feature, so far proven only by a script on CI's runner standing in for Explorer.
6. **W15.1–W15.3: one app, many windows, on Windows.** The second start's hand-off over a named pipe has never been run by a person; if it fails, two copies fight over the saved session.
7. **W11.1–W11.3 and W11.7: the Recycle Bin.** The first group of fixes in the notes is about not losing files there, and the trash library's Windows side changed version in this release.
8. **L7.1–L7.4 on GNOME or KDE: glasshouse as the open and save dialog.** Only one compositor was tried; it's off by default, but a broken dialog breaks every app's Save As for whoever turns it on.
9. **W17.1 or L16.1: a screen reader at start.** The notes say "Screen readers can read glasshouse"; no real screen reader has heard it yet.
10. **W8.8–W8.9: tabs dragged between panes and windows with a real mouse on Windows.** CI drags with WebDriver's synthetic pointer, which skips WebView2's own pointer capture.

Runners-up: W13.8 (0.2.0's saved `\\?\UNC\…` pins and tags on a mapped drive), L2.1–L2.3 (the AppImage on a real desktop), W3.7 (Windows on Arm).
