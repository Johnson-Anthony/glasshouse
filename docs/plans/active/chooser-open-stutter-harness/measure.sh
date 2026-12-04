#!/bin/bash
# measure.sh BIN SETUP N TAG [BUS]
# SETUP: niri (a nested niri inside an Xvfb, so the owner's screen and
# compositor aren't involved) or x11 (the Xvfb itself). BUS: bare (default;
# nothing can be activated on the private bus) or full (the portal and the
# a11y bus can). Output goes to out/TAG/. Everything runs with a scratch HOME,
# XDG_* and XDG_RUNTIME_DIR and a private D-Bus session.
S="$(cd "$(dirname "$0")" && pwd)"
BIN=$1; SETUP=$2; N=$3; TAG=$4; BUS=${5:-bare}
OUT="$S/out/$TAG"
rm -rf "$OUT"; mkdir -p "$OUT" /run/user/1000/gh54; chmod 700 /run/user/1000/gh54
exec env -i PATH="$PATH" LANG="${LANG:-C.UTF-8}" \
  HOME="$S/home" XDG_CONFIG_HOME="$S/home/.config" XDG_DATA_HOME="$S/home/.local/share" \
  XDG_CACHE_HOME="$S/home/.cache" XDG_STATE_HOME="$S/home/.local/state" XDG_RUNTIME_DIR="/run/user/1000/gh54" \
  XDG_CURRENT_DESKTOP=niri XDG_SESSION_TYPE=wayland \
  CH_ENV="${CH_ENV:-}" CH_WARM="${CH_WARM:-0}" CH_LINGER="${CH_LINGER:-0.4}" CH_PARENT="${CH_PARENT:-}" CH_GDB="${CH_GDB:-0}" CH_GDB_AT="${CH_GDB_AT:-0.45}" CH_STRACE="${CH_STRACE:-0}" CH_TRACE="${CH_TRACE:-}" \
  CH_FOLDER="${CH_FOLDER:-}" CH_NIRI_CFG="${CH_NIRI_CFG:-}" CH_NIRI_ENV="${CH_NIRI_ENV:-}" CH_DRIVE="${CH_DRIVE:-0}" CH_CX="${CH_CX:-960}" CH_CY="${CH_CY:-600}" \
  dbus-run-session --config-file="$S/bus-$BUS.conf" -- \
  xvfb-run -a -s "-screen 0 ${CH_SCREEN:-1920x1200x24}" bash "$S/inner.sh" "$BIN" "$SETUP" "$N" "$OUT"
