#!/bin/bash
# winmeasure.sh BIN N TAG: the app's windows in a nested niri inside an Xvfb,
# with a scratch HOME, XDG_* and XDG_RUNTIME_DIR and a private D-Bus session.
S="$(cd "$(dirname "$0")" && pwd)"
BIN=$1; N=$2; TAG=$3
OUT="$S/out/$TAG"
rm -rf "$OUT"; mkdir -p "$OUT" /run/user/1000/gh54; chmod 700 /run/user/1000/gh54
exec env -i PATH="$PATH" LANG="${LANG:-C.UTF-8}" \
  HOME="$S/home" XDG_CONFIG_HOME="$S/home/.config" XDG_DATA_HOME="$S/home/.local/share" \
  XDG_CACHE_HOME="$S/home/.cache" XDG_STATE_HOME="$S/home/.local/state" XDG_RUNTIME_DIR="/run/user/1000/gh54" \
  XDG_CURRENT_DESKTOP=niri XDG_SESSION_TYPE=wayland CH_ENV="${CH_ENV:-}" WIN_SHOT="${WIN_SHOT:-}" WIN_SHOT_AT="${WIN_SHOT_AT:-}" WIN_MENU_AT="${WIN_MENU_AT:-}" \
  dbus-run-session --config-file="$S/bus-bare.conf" -- \
  xvfb-run -a -s "-screen 0 1920x1200x24" bash "$S/wininner.sh" "$BIN" "$N" "$OUT"
