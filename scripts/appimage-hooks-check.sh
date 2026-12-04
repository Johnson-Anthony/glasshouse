#!/usr/bin/env bash
# Checks the launcher hooks inside built AppImages (release.yml runs it on
# each Linux build). Usage: scripts/appimage-hooks-check.sh FILE.AppImage...
#
# An AppImage starts through linuxdeploy's AppRun, which sources every
# script in apprun-hooks/ (Tauri's GTK hook). This fails when a hook:
# - exports GDK_BACKEND: that forces X11, so the app runs through XWayland
#   on a Wayland desktop. The Tauri CLI this repo pins ships the line
#   commented out; a CLI update could bring it back.
# - exports a variable whose value isn't a path in the image ($APPDIR),
#   unless it's in KNOWN. Programs glasshouse starts get the environment
#   with the image's paths taken out by value (src-tauri/src/child_env.rs),
#   so only a variable set to something else needs naming there. Add a new
#   one to OVERWRITTEN_VARS in child_env.rs, then here.
# - is missing: with no hook found, the check would pass on nothing.
set -euo pipefail

# Set by the hooks to values that aren't paths in the image, and removed by
# name in child_env.rs (RUNTIME_VARS, OVERWRITTEN_VARS). A cargo test checks
# this list against those.
KNOWN="APPDIR GTK_THEME"

[ $# -gt 0 ] || { echo "usage: $0 FILE.AppImage..." >&2; exit 2; }

status=0
for image in "$@"; do
  image="$(realpath "$image")"
  work="$(mktemp -d)"
  # --appimage-extract needs no FUSE, and writes squashfs-root/ in the
  # current folder.
  (cd "$work" && "$image" --appimage-extract 'apprun-hooks/*' > /dev/null)
  shopt -s nullglob
  hooks=("$work"/squashfs-root/apprun-hooks/*)
  shopt -u nullglob
  if [ ${#hooks[@]} -eq 0 ]; then
    echo "::error::$(basename "$image"): no apprun-hooks found"
    status=1
  fi
  for hook in "${hooks[@]}"; do
    name="$(basename "$image")/apprun-hooks/$(basename "$hook")"
    while IFS= read -r line; do
      var="$(sed -E 's/^[[:space:]]*export[[:space:]]+([A-Za-z_][A-Za-z0-9_]*).*/\1/' <<< "$line")"
      if [ "$var" = GDK_BACKEND ]; then
        echo "::error::$name exports GDK_BACKEND, which forces X11: $line"
        status=1
      elif [[ "$line" == *"\$APPDIR"* || "$line" == *"\${APPDIR"* ]]; then
        : # a path in the image, taken out by value
      elif [[ " $KNOWN " != *" $var "* ]]; then
        echo "::error::$name exports $var with a value that isn't a path in the image; name it in OVERWRITTEN_VARS in src-tauri/src/child_env.rs and in KNOWN here: $line"
        status=1
      fi
    done < <(grep -E '^[[:space:]]*export[[:space:]]+[A-Za-z_]' "$hook" || true)
    echo "checked $name"
  done
  rm -rf "$work"
done
exit $status
