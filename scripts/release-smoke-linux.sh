#!/usr/bin/env bash
# Smoke-tests a built Linux package the way a user gets it, before release.yml
# publishes the release. A failure fails the build job, so the release stays
# a draft.
#
#   scripts/release-smoke-linux.sh deb FILE.deb VERSION
#     Installs the .deb with apt, checks its version, files, menu entry and
#     D-Bus services (and that it ships no FileManager1 service, which would
#     race the desktop's file manager), runs the release smoke flow
#     (e2e/release-smoke.test.mjs) on the installed binary, purges it, and
#     checks that every path it added is gone and no other path with
#     "glasshouse" in its name appeared under /usr, /etc, /opt or /var/lib.
#     It installs into the system: run it on a throwaway machine (a CI
#     runner, a container).
#   scripts/release-smoke-linux.sh appimage FILE.AppImage VERSION
#     Runs the flow on the AppImage itself (mounted with FUSE, as a user runs
#     it), then checks that no process or mount of it is left and that no
#     path with "glasshouse" in its name appeared in the home folder's
#     .config, .local and .cache or in $TMPDIR (/tmp).
#
# The flow runs under xvfb-run with the e2e harness's scratch home and
# private bus. It needs node, xvfb-run, dbus-run-session, WebKitWebDriver
# (webkit2gtk-driver) and tauri-driver 2.1.0; the AppImage also needs FUSE 2
# (libfuse2 and fusermount). Artifacts go to $SMOKE_ARTIFACTS (default
# e2e/artifacts/release-smoke/<mode>).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
status=0

fail() {
  echo "::error::$*"
  status=1
}

# Every path under the roots whose name has "glasshouse" in it, sorted. It
# stays on each root's filesystem (-xdev), so a mount point is listed but
# not entered.
named_paths() {
  local root
  for root in "$@"; do
    [ -e "$root" ] || continue
    find "$root" -xdev -iname '*glasshouse*' -print 2> /dev/null || true
  done | LC_ALL=C sort -u
}

# Lines of the second list that aren't in the first, then lines of the first
# that aren't in the second, each prefixed with "+ " or "- ". Both sorted.
list_changes() {
  LC_ALL=C comm -13 "$1" "$2" | sed 's/^/+ /'
  LC_ALL=C comm -23 "$1" "$2" | sed 's/^/- /'
}

# A tar listing (stdin) as absolute paths, one per line, sorted, without a
# trailing "/". Entries may start with "./" (dpkg-deb --build) or not (the
# Tauri bundler).
tar_paths() {
  sed -e 's|^\./||' -e 's|/$||' | grep -v '^\.\?$' | sed 's|^/*|/|' | LC_ALL=C sort -u
}

# The absolute paths in a .deb's data.
deb_paths() {
  dpkg-deb --fsys-tarfile "$1" | tar -t | tar_paths
}

# The program a desktop entry's or D-Bus service file's Exec line starts.
exec_program() {
  sed -n 's/^Exec=//p' "$1" | head -n 1 | awk '{ print $1 }' | tr -d '"'
}

# Runs e2e/release-smoke.test.mjs on the app at $1.
run_flow() {
  local app="$1" out="$2"
  echo "::group::the release smoke flow on $app"
  local ok=0
  E2E_APP="$app" E2E_EXPECT_VERSION="$VERSION" E2E_ARTIFACTS="$out" \
    xvfb-run -a -s "-screen 0 1920x1080x24" \
    node --test --test-concurrency=1 --test-reporter=spec "$ROOT/e2e/release-smoke.test.mjs" || ok=$?
  echo "::endgroup::"
  [ "$ok" = 0 ] || fail "the release smoke flow failed on $app (exit $ok); its artifacts are in $out"
}

smoke_deb() {
  local deb pkg ver arch sudo="sudo" work bin
  deb="$(realpath "$FILE")"
  [ "$(id -u)" != 0 ] || sudo=""
  work="$(mktemp -d)"
  pkg="$(dpkg-deb -f "$deb" Package)"
  ver="$(dpkg-deb -f "$deb" Version)"
  arch="$(dpkg-deb -f "$deb" Architecture)"
  echo "$(basename "$deb"): $pkg $ver ($arch)"
  [ "$ver" = "$VERSION" ] || fail "$(basename "$deb") is version $ver, not the $VERSION being released"
  if dpkg-query -W -f='${Status}' "$pkg" 2> /dev/null | grep -q ' installed$'; then
    fail "$pkg is already installed here, so what this package adds and leaves can't be told apart"
    return
  fi

  deb_paths "$deb" > "$work/paths"
  # What installing adds: the package's paths that aren't there yet.
  while IFS= read -r p; do
    [ -e "$p" ] || [ -L "$p" ] || echo "$p"
  done < "$work/paths" > "$work/new"
  local roots=(/usr /etc /opt /var/lib)
  named_paths "${roots[@]}" > "$work/named-before"

  bin="$(grep -E '^/usr/bin/[^/]+$' "$work/paths" || true)"
  if [ "$(wc -l <<< "$bin")" != 1 ] || [ -z "$bin" ]; then
    fail "$(basename "$deb") should have one program in /usr/bin, and has: ${bin:-none}"
    return
  fi
  if grep -q 'FileManager1' "$work/paths"; then
    fail "$(basename "$deb") ships a FileManager1 service file, which would race the desktop's file manager: $(grep FileManager1 "$work/paths" | tr '\n' ' ')"
  fi

  echo "::group::apt-get install $(basename "$deb")"
  local installed=0
  $sudo apt-get install -y --no-install-recommends "$deb" || installed=$?
  echo "::endgroup::"
  if [ "$installed" != 0 ]; then
    fail "apt-get couldn't install $(basename "$deb") (exit $installed)"
    return
  fi

  local st
  st="$(dpkg-query -W -f='${Status} ${Version}' "$pkg" 2> /dev/null || true)"
  [ "$st" = "install ok installed $VERSION" ] || fail "after installing, dpkg says $pkg is '$st', not 'install ok installed $VERSION'"
  while IFS= read -r p; do
    [ -e "$p" ] || [ -L "$p" ] || fail "$p, in the package, isn't there after installing"
  done < "$work/paths"
  [ -x "$bin" ] || fail "$bin isn't an executable file"

  local entry prog entries=0
  while IFS= read -r entry; do
    entries=$((entries + 1))
    if command -v desktop-file-validate > /dev/null; then
      desktop-file-validate "$entry" || fail "$entry doesn't pass desktop-file-validate"
    fi
    prog="$(exec_program "$entry")"
    [ "$(command -v "$prog" || true)" = "$bin" ] || fail "$entry starts '$prog', which isn't $bin"
  done < <(grep -E '^/usr/share/applications/[^/]+\.desktop$' "$work/paths" || true)
  [ "$entries" -gt 0 ] || fail "$(basename "$deb") has no menu entry in /usr/share/applications"

  local service
  while IFS= read -r service; do
    prog="$(exec_program "$service")"
    [ -x "$prog" ] || fail "$service starts '$prog', which isn't an executable file"
  done < <(grep -E '^/usr/share/dbus-1/services/[^/]+\.service$' "$work/paths" || true)

  run_flow "$bin" "$ARTIFACTS/flow"

  echo "::group::apt-get purge $pkg"
  local purged=0
  $sudo apt-get purge -y "$pkg" || purged=$?
  echo "::endgroup::"
  [ "$purged" = 0 ] || fail "apt-get couldn't purge $pkg (exit $purged)"
  st="$(dpkg-query -W -f='${Status}' "$pkg" 2> /dev/null || true)"
  case "$st" in
    "" | "unknown ok not-installed") ;;
    *) fail "after purging, dpkg still knows $pkg: '$st'" ;;
  esac
  while IFS= read -r p; do
    if [ -e "$p" ] || [ -L "$p" ]; then fail "$p, added by the package, is still there after purging"; fi
  done < "$work/new"
  named_paths "${roots[@]}" > "$work/named-after"
  local changes
  changes="$(list_changes "$work/named-before" "$work/named-after")"
  [ -z "$changes" ] || fail "installing and purging $pkg changed these paths (+ appeared, - went): $(tr '\n' ' ' <<< "$changes")"
  cp "$work/paths" "$ARTIFACTS/package-paths.txt"
  rm -rf "$work"
}

# The processes running the AppImage, or anything from a glasshouse image's
# mount; and the FUSE mounts of a glasshouse AppImage. (PROC and MOUNTINFO:
# other places to read, for the tests.)
appimage_leftovers() {
  local img="$1" proc="${PROC:-/proc}" dir pid cmd
  for dir in "$proc"/[0-9]*; do
    [ -e "$dir/cmdline" ] || continue
    pid="${dir##*/}"
    [ "$pid" != $$ ] || continue
    cmd="$(tr '\0' ' ' < "$dir/cmdline" 2> /dev/null || true)"
    [ -n "$cmd" ] || continue
    case "$cmd" in
      "$img"* | */.mount_glass*) echo "process $pid: $cmd" ;;
    esac
  done
  # mountinfo: the mount point is field 5; the type follows " - ".
  awk '{ for (i = 7; i <= NF; i++) if ($i == "-") { if ($(i + 1) ~ /^fuse\.glasshouse/ || $5 ~ /\/\.mount_glass/) print "mount " $5 " (" $(i + 1) ")"; break } }' "${MOUNTINFO:-/proc/self/mountinfo}"
}

smoke_appimage() {
  local img work
  img="$(realpath "$FILE")"
  work="$(mktemp -d)"
  chmod +x "$img"
  # TMPDIR: where the harness's scratch folder and the image's mount go.
  local roots=("$HOME/.config" "$HOME/.local" "$HOME/.cache" "${TMPDIR:-/tmp}")
  named_paths "${roots[@]}" > "$work/named-before"
  local before
  before="$(appimage_leftovers "$img")"
  [ -z "$before" ] || fail "a glasshouse AppImage is already running or mounted here: $before"

  run_flow "$img" "$ARTIFACTS/flow"

  # The image's runtime unmounts once the app has exited; give it a moment.
  local left=""
  for _ in $(seq 1 20); do
    left="$(appimage_leftovers "$img")"
    [ -n "$left" ] || break
    sleep 0.5
  done
  [ -z "$left" ] || fail "after the app was closed, this is left of the AppImage: $(tr '\n' ' ' <<< "$left")"
  named_paths "${roots[@]}" > "$work/named-after"
  local changes
  changes="$(list_changes "$work/named-before" "$work/named-after")"
  [ -z "$changes" ] || fail "running the AppImage changed these paths outside its scratch home (+ appeared, - went): $(tr '\n' ' ' <<< "$changes")"
  rm -rf "$work"
}

main() {
  if [ $# -ne 3 ] || { [ "$1" != deb ] && [ "$1" != appimage ]; }; then
    echo "usage: $0 deb FILE.deb VERSION | appimage FILE.AppImage VERSION" >&2
    exit 2
  fi
  MODE="$1" FILE="$2" VERSION="$3"
  [ -f "$FILE" ] || { echo "::error::no file at $FILE"; exit 1; }
  ARTIFACTS="${SMOKE_ARTIFACTS:-$ROOT/e2e/artifacts/release-smoke/$MODE}"
  mkdir -p "$ARTIFACTS"
  case "$MODE" in
    deb) smoke_deb ;;
    appimage) smoke_appimage ;;
  esac
  if [ "$status" = 0 ]; then
    echo "release smoke ($MODE): ok, $(basename "$FILE")"
  else
    echo "release smoke ($MODE): FAILED, $(basename "$FILE"); see the errors above and $ARTIFACTS"
  fi
  exit "$status"
}

# Sourced (by scripts/release-smoke.test.mjs), it only defines the functions.
if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  main "$@"
fi
