#!/bin/bash
# drive.sh XDISPLAY CX CY ERRFILE
# Wheel-scrolls and key-repeats through the chooser's list. F8 and F9 around
# each part make the page report its frame times (a FRAMES line on stderr).
export DISPLAY=$1; CX=$2; CY=$3; ERR=$4
wait_frames() {
  for _ in $(seq 1 80); do
    [ "$(grep -a -c '^FRAMES' "$ERR")" -ge "$1" ] && return
    sleep 0.1
  done
}
{
  echo "windows:"
  for w in $(xdotool search --onlyvisible --name '.*' 2>/dev/null); do
    echo "  $w '$(xdotool getwindowname "$w" 2>/dev/null)' $(xdotool getwindowgeometry "$w" 2>/dev/null | tr '\n' ' ')"
  done
} > "$ERR.drive" 2>&1
# A nested niri: its X window takes the keyboard (there's no window manager
# to give it), and the pointer goes to its middle.
N=$(xdotool search --onlyvisible --name '^niri$' 2>/dev/null | head -1)
if [ -n "$N" ]; then
  xdotool windowfocus "$N"
  eval "$(xdotool getwindowgeometry --shell "$N")"
  CX=$(( X + WIDTH / 3 )); CY=$(( Y + HEIGHT / 2 ))
  echo "niri window $N at $X,$Y ${WIDTH}x$HEIGHT, pointer to $CX,$CY" >> "$ERR.drive"
fi
xdotool mousemove "$CX" "$CY"
sleep 0.8
# 1: the wheel, 180 notches at one every 16 ms
xdotool key F8; sleep 0.1
xdotool click --repeat 180 --delay 16 5
sleep 0.2; xdotool key F9; wait_frames 1
# A click on the row under the pointer, so the list has the keyboard.
xdotool click 1; sleep 0.3
# 2: Down 160 times, 40 a second
xdotool key F8; sleep 0.1
xdotool key --repeat 160 --delay 25 Down
sleep 0.2; xdotool key F9; wait_frames 2
# 3: Down held for 3 s (the display's own key repeat)
xdotool key F8; sleep 0.1
xdotool keydown Down; sleep 3; xdotool keyup Down
sleep 0.2; xdotool key F9; wait_frames 3
