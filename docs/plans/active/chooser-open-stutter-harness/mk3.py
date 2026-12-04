"""Extends the harness: a 10,000-file folder, input driving, 2x setups."""
import pathlib

S = pathlib.Path(__file__).resolve().parent
big = S / "home" / "big"
big.mkdir(parents=True, exist_ok=True)
if len(list(big.iterdir())) < 10000:
    for i in range(1, 10001):
        (big / f"report-{i:05d}.txt").touch()

p = S / "inner.sh"
s = p.read_text()
if "CH_NIRI_CFG" not in s:
    s = s.replace(
        '''  niri -c "$S/niri.kdl" > "$OUT/niri.log" 2>&1 &''',
        '''  # shellcheck disable=SC2086
  env ${CH_NIRI_ENV:-} niri -c "${CH_NIRI_CFG:-$S/niri.kdl}" > "$OUT/niri.log" 2>&1 &''',
    )
    s = s.replace('''"$S/home/pick" "${CH_PARENT:-}" "$now"''', '''"${CH_FOLDER:-$S/home/pick}" "${CH_PARENT:-}" "$now"''')
    s = s.replace(
        '''  sleep "${CH_LINGER:-0.4}"
  kill -TERM''',
        '''  if [ "${CH_DRIVE:-0}" = 1 ] && [ -n "$line" ]; then
    bash "$S/drive.sh" "${X:-$DISPLAY}" "${CH_CX:-960}" "${CH_CY:-600}" "$OUT/run-$i.err"
    grep -a '^FRAMES' "$OUT/run-$i.err" | sed 's/^/    /'
  fi
  sleep "${CH_LINGER:-0.4}"
  kill -TERM''',
    )
    p.write_text(s)

p = S / "measure.sh"
s = p.read_text()
if "CH_FOLDER" not in s:
    s = s.replace(
        '''CH_TRACE="${CH_TRACE:-}" \\''',
        '''CH_TRACE="${CH_TRACE:-}" \\
  CH_FOLDER="${CH_FOLDER:-}" CH_NIRI_CFG="${CH_NIRI_CFG:-}" CH_NIRI_ENV="${CH_NIRI_ENV:-}" CH_DRIVE="${CH_DRIVE:-0}" CH_CX="${CH_CX:-960}" CH_CY="${CH_CY:-600}" \\''',
    )
    s = s.replace('''"-screen 0 1920x1200x24"''', '''"-screen 0 ${CH_SCREEN:-1920x1200x24}"''')
    p.write_text(s)

(S / "niri2.kdl").write_text((S / "niri.kdl").read_text() + 'output "winit" {\n    scale 2.0\n}\n')

(S / "drive.sh").write_text('''#!/bin/bash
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
xdotool mousemove "$CX" "$CY"
sleep 0.8
# 1: the wheel, 180 notches at one every 16 ms
xdotool key F8; sleep 0.1
xdotool click --repeat 180 --delay 16 5
sleep 0.2; xdotool key F9; wait_frames 1
# 2: Down 160 times, 40 a second
xdotool key F8; sleep 0.1
xdotool key --repeat 160 --delay 25 Down
sleep 0.2; xdotool key F9; wait_frames 2
# 3: Down held for 3 s (the display's own key repeat)
xdotool key F8; sleep 0.1
xdotool keydown Down; sleep 3; xdotool keyup Down
sleep 0.2; xdotool key F9; wait_frames 3
''')

(S / "batch3.sh").write_text('''#!/bin/bash
# Frame times while scrolling and key-repeating through 10,000 files, rendered
# without the GPU: X11 and Wayland (niri), at 1x and 2x.
S="$(cd "$(dirname "$0")" && pwd)"
B=/home/parrot/Projects/personal/glasshouse/.claude/worktrees/agent-a045054a05c96803c/src-tauri/target/debug/glasshouse
cd "$S" || exit 1
E="WEBKIT_DISABLE_DMABUF_RENDERER=1"
export CH_FOLDER="$S/home/big" CH_DRIVE=1
echo "### x11 1x"
CH_ENV="$E" CH_CX=960 CH_CY=600 bash measure.sh "$B" x11 "${N:-2}" f-x11-1 bare 2>&1 | grep -a 'run \\|FRAMES'
echo "### x11 2x"
CH_ENV="$E GDK_SCALE=2" CH_SCREEN=2880x1800x24 CH_CX=1440 CH_CY=900 bash measure.sh "$B" x11 "${N:-2}" f-x11-2 bare 2>&1 | grep -a 'run \\|FRAMES'
echo "### niri 1x"
CH_ENV="$E" CH_CX=640 CH_CY=400 bash measure.sh "$B" niri "${N:-2}" f-niri-1 bare 2>&1 | grep -a 'run \\|FRAMES'
echo "### niri 2x"
CH_ENV="$E" CH_NIRI_CFG="$S/niri2.kdl" CH_NIRI_ENV="WINIT_X11_SCALE_FACTOR=2" CH_SCREEN=2880x1800x24 CH_CX=1280 CH_CY=800 bash measure.sh "$B" niri "${N:-2}" f-niri-2 bare 2>&1 | grep -a 'run \\|FRAMES'
''')
print("files in big:", len(list(big.iterdir())))
