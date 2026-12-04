#!/bin/bash
# Frame times while scrolling and key-repeating through 10,000 files, rendered
# without the GPU: X11 and Wayland (niri), at 1x and 2x.
S="$(cd "$(dirname "$0")" && pwd)"
B=/home/parrot/Projects/personal/glasshouse/.claude/worktrees/agent-a045054a05c96803c/src-tauri/target/debug/glasshouse
cd "$S" || exit 1
E="WEBKIT_DISABLE_DMABUF_RENDERER=1"
export CH_FOLDER="$S/home/big" CH_DRIVE=1
if [ "${ONLY:-}" != niri ]; then
echo "### x11 1x"
CH_ENV="$E" CH_CX=960 CH_CY=600 bash measure.sh "$B" x11 "${N:-2}" f-x11-1 bare 2>&1 | grep -a 'run \|FRAMES'
echo "### x11 2x"
CH_ENV="$E GDK_SCALE=2" CH_SCREEN=2880x1800x24 CH_CX=1440 CH_CY=900 bash measure.sh "$B" x11 "${N:-2}" f-x11-2 bare 2>&1 | grep -a 'run \|FRAMES'
fi
echo "### niri 1x"
CH_ENV="$E" CH_CX=640 CH_CY=400 bash measure.sh "$B" niri "${N:-2}" f-niri-1 bare 2>&1 | grep -a 'run \|FRAMES'
echo "### niri 2x"
CH_ENV="$E" CH_NIRI_CFG="$S/niri2.kdl" CH_NIRI_ENV="WINIT_X11_SCALE_FACTOR=2" CH_SCREEN=2880x1800x24 CH_CX=1280 CH_CY=800 bash measure.sh "$B" niri "${N:-2}" f-niri-2 bare 2>&1 | grep -a 'run \|FRAMES'
