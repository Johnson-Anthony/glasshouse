#!/bin/bash
# wininner.sh BIN N OUT
# Times the app's own windows in a nested niri (inside the Xvfb on $DISPLAY):
# the first window at start, a new window (Ctrl+N), and a tab moved to a new
# window (Ctrl+T, then the palette's "Move Tab to New Window"). The build
# prints TL-WIN lines (label, event, epoch ms) on stderr.
BIN=$1; N=$2; OUT=$3
S="$(cd "$(dirname "$0")" && pwd)"
mkdir -p "$OUT"
niri -c "$S/niri.kdl" > "$OUT/niri.log" 2>&1 &
NIRI=$!
trap 'kill $NIRI 2>/dev/null' EXIT
sock=
for _ in $(seq 1 100); do
  sock=$(sed 's/\x1b\[[0-9;]*m//g' "$OUT/niri.log" | grep -o 'listening on Wayland socket: [^ ]*' | head -1 | awk '{print $NF}')
  [ -n "$sock" ] && break
  sleep 0.1
done
[ -z "$sock" ] && { echo "no nested niri socket"; exit 1; }
sleep 1.5
X=$DISPLAY
unset DISPLAY
W=$(DISPLAY=$X xdotool search --onlyvisible --name '^niri$' | head -1)
DISPLAY=$X xdotool windowfocus "$W"
DISPLAY=$X xdotool mousemove 400 400

rows() { grep -a -c 'TL-WIN [^ ]* rows-frame' "$1"; }
wait_rows() {
  for _ in $(seq 1 150); do
    [ "$(rows "$1")" -ge "$2" ] && return 0
    sleep 0.1
  done
  return 1
}

for i in $(seq 1 "$N"); do
  rm -f "$S/home/.config/io.github.johnson-anthony.glasshouse/session.json"
  err="$OUT/win-$i.err"
  t0=$(date +%s%3N)
  # shellcheck disable=SC2086
  setsid env WAYLAND_DISPLAY="$sock" ${CH_ENV:-} "$BIN" "$S/home/pick" > "$OUT/win-$i.out" 2> "$err" &
  pid=$!
  t1=0; t2=0
  if wait_rows "$err" 1; then
    sleep "1.$(( RANDOM % 10 ))"
    t1=$(date +%s%3N)
    DISPLAY=$X xdotool key ctrl+n
    if wait_rows "$err" 2; then
      sleep "1.$(( RANDOM % 10 ))"
      DISPLAY=$X xdotool key ctrl+t; sleep 0.8
      # The second tab's menu (right-click), then its "Move to New Window".
      DISPLAY=$X xdotool mousemove 700 30 click 3; sleep 0.7
      t2=$(date +%s%3N)
      DISPLAY=$X xdotool mousemove 797 157 click 1
      wait_rows "$err" 3
      sleep 0.4
    fi
  fi
  kill -TERM -- "-$pid" 2>/dev/null
  wait "$pid" 2>/dev/null
  python3 "$S/winsumm.py" "$err" "$i" "$t0" "$t1" "$t2"
  sleep "0.$(( (RANDOM % 8) + 2 ))$(( RANDOM % 10 ))"
done
