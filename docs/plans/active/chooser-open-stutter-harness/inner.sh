#!/bin/bash
# inner.sh BIN SETUP N OUT
# Runs N choosers one after another and prints each one's first-paint line.
# SETUP: niri (starts a nested niri on $DISPLAY, an Xvfb, and uses its Wayland
# socket) or x11 (uses $DISPLAY directly). The caller (measure.sh) has already
# set a scratch HOME, XDG_* and XDG_RUNTIME_DIR, and a private D-Bus session.
# Extra environment for the chooser: CH_ENV="A=1 B=2". CH_WARM=1 asks the
# private bus for the portal and the a11y bus first, so they're up as they
# are in a real session. CH_LINGER: seconds to keep a dialog after its line.
BIN=$1; SETUP=$2; N=$3; OUT=$4
S="$(cd "$(dirname "$0")" && pwd)"
mkdir -p "$OUT"

NIRI=
cleanup() {
  [ -n "$NIRI" ] && kill "$NIRI" 2>/dev/null
}
trap cleanup EXIT

if [ "$SETUP" = niri ]; then
  # shellcheck disable=SC2086
  env ${CH_NIRI_ENV:-} niri -c "${CH_NIRI_CFG:-$S/niri.kdl}" > "$OUT/niri.log" 2>&1 &
  NIRI=$!
  sock=
  for _ in $(seq 1 100); do
    sock=$(sed 's/\x1b\[[0-9;]*m//g' "$OUT/niri.log" | grep -o 'listening on Wayland socket: [^ ]*' | head -1 | awk '{print $NF}')
    [ -n "$sock" ] && break
    kill -0 "$NIRI" 2>/dev/null || break
    sleep 0.1
  done
  if [ -z "$sock" ]; then echo "no nested niri socket"; sed 's/\x1b\[[0-9;]*m//g' "$OUT/niri.log" | tail -8; exit 1; fi
  echo "nested niri on $sock"
  sleep 1.5
  DISP_ENV="WAYLAND_DISPLAY=$sock"
  X=$DISPLAY
  unset DISPLAY
else
  DISP_ENV="DISPLAY=$DISPLAY"
fi

if [ "${CH_WARM:-0}" = 1 ]; then
  t0=$(date +%s%3N)
  gdbus call --session --timeout 40 --dest org.freedesktop.portal.Desktop --object-path /org/freedesktop/portal/desktop --method org.freedesktop.portal.Settings.Read org.freedesktop.appearance color-scheme > "$OUT/warm.log" 2>&1
  gdbus call --session --timeout 40 --dest org.a11y.Bus --object-path /org/a11y/bus --method org.a11y.Bus.GetAddress >> "$OUT/warm.log" 2>&1
  echo "warmed the portal and the a11y bus in $(( $(date +%s%3N) - t0 )) ms: $(tr '\n' ' ' < "$OUT/warm.log" | cut -c1-160)"
fi

for i in $(seq 1 "$N"); do
  now=$(date +%s%3N)
  printf '{"kind":"open","appId":"","title":"","acceptLabel":null,"multiple":false,"directory":false,"modal":true,"filters":[],"currentFilter":null,"choices":[],"currentName":null,"currentFolder":"%s","currentFile":null,"files":[],"parentWindow":"%s","requestedMs":%s}' "${CH_FOLDER:-$S/home/pick}" "${CH_PARENT:-}" "$now" > "$OUT/req-$i.json"
  # shellcheck disable=SC2086
  WRAP=
  [ "${CH_STRACE:-0}" = 1 ] && WRAP="strace -f -tt -T -e trace=${CH_TRACE:-execve,clone,clone3,poll,ppoll,connect,exit_group} -o $OUT/strace-$i.txt"
  setsid env $DISP_ENV ${CH_ENV:-} $WRAP "$BIN" --chooser < "$OUT/req-$i.json" > "$OUT/run-$i.out" 2> "$OUT/run-$i.err" &
  pid=$!
  if [ "${CH_GDB:-0}" = 1 ]; then
    # A start that stalls hasn't begun loading the page by now: say where
    # each of its processes is.
    sleep "${CH_GDB_AT:-0.45}"
    if ! grep -a -q 'TL load-start' "$OUT/run-$i.err"; then
      gdbs=
      for p in $(pgrep -s "$pid"); do
        sudo -n gdb -p "$p" -batch -ex "thread apply all bt 18" > "$OUT/gdb-$i-$p.txt" 2>&1 &
        gdbs="$gdbs $!"
      done
      # shellcheck disable=SC2086
      wait $gdbs 2>/dev/null
      echo "run $i: stalled, backtraces taken"
    fi
  fi
  line=
  for _ in $(seq 1 150); do
    line=$(grep -a -m1 'first paint' "$OUT/run-$i.err")
    [ -n "$line" ] && break
    kill -0 "$pid" 2>/dev/null || break
    sleep 0.1
  done
  if [ "${CH_DRIVE:-0}" = 1 ] && [ -n "$line" ]; then
    bash "$S/drive.sh" "${X:-$DISPLAY}" "${CH_CX:-960}" "${CH_CY:-600}" "$OUT/run-$i.err"
    grep -a '^FRAMES' "$OUT/run-$i.err" | sed 's/^/    /'
  fi
  sleep "${CH_LINGER:-0.4}"
  kill -TERM -- "-$pid" 2>/dev/null
  wait "$pid" 2>/dev/null
  echo "run $i: ${line:-NO FIRST PAINT LINE}" | sed 's/^\(run [0-9]*: \).*glasshouse --chooser: /\1/'
  grep -a 'timeline' "$OUT/run-$i.err" | sed 's/^.*glasshouse --chooser: /    /'
  # A pause that isn't a round number, so runs don't line up with any 1 s timer.
  sleep "0.$(( (RANDOM % 8) + 2 ))$(( RANDOM % 10 ))"
done
