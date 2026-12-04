#!/usr/bin/env bash
# Stage inputs for Windows Blender, run the bake, copy results into the repo.
#
#   tools/bake/run.sh [samples] [res]
#
# Windows Blender 5.1 cannot read the WSL repo path reliably, so everything
# lives under %LOCALAPPDATA%\Temp\bake while it runs.
set -euo pipefail

REPO="$(cd "$(dirname "$0")/../.." && pwd)"
WINTMP="/mnt/c/Users/waldo/AppData/Local/Temp/bake"
BLENDER="/mnt/c/Program Files/Blender Foundation/Blender 5.1/blender.exe"
SAMPLES="${1:-128}"
RES="${2:-2048}"
PREVIEW="${3:-1}"
# ONLY=book re-bakes one object; empty means all three
ONLY="${ONLY:-all}"

mkdir -p "$WINTMP/input" "$WINTMP/out"
rm -rf "$WINTMP/input/chair" "$WINTMP/input/pot" "$WINTMP/input/book" "$WINTMP/input/hdri"
cp -r "$REPO/lab02/assets/chair" "$WINTMP/input/"
cp -r "$REPO/lab02/assets/pot" "$WINTMP/input/"
mkdir -p "$WINTMP/input/book"
cp "$REPO/tools/book_src/book.glb" "$WINTMP/input/book/"
cp -r "$REPO/lab02/assets/hdri" "$WINTMP/input/"
mkdir -p "$WINTMP/input/floor"
cp "$REPO/lab02/assets/stage/bamboo_floor_diff.jpg" "$WINTMP/input/floor/"
cp "$REPO/tools/bake/stage_bake.py" "$WINTMP/stage_bake.py"

# a /mnt/c path is relative to the UNC cwd for a Windows process: use a drive path
WINSCRIPT="C:\\Users\\waldo\\AppData\\Local\\Temp\\bake\\stage_bake.py"
"$BLENDER" --background --python "$WINSCRIPT" -- \
  --in "C:\\Users\\waldo\\AppData\\Local\\Temp\\bake\\input" \
  --out "C:\\Users\\waldo\\AppData\\Local\\Temp\\bake\\out" \
  --samples "$SAMPLES" --res "$RES" --preview "$PREVIEW" --only "$ONLY" \
  --floor "C:\\Users\\waldo\\AppData\\Local\\Temp\\bake\\input\\floor\\bamboo_floor_diff.jpg"

mkdir -p "$REPO/lab02/assets/stage"
cp "$WINTMP/out/stage_chair.png" "$REPO/lab02/assets/stage/"
cp "$WINTMP/out/stage_pot.png" "$REPO/lab02/assets/stage/"
cp "$WINTMP/out/stage_book.png" "$REPO/lab02/assets/stage/"
cp "$WINTMP/out/stage.glb" "$REPO/lab02/assets/stage/"
mkdir -p "$REPO/docs/bake"
cp "$WINTMP/out/preview_chair.png" "$REPO/docs/bake/"
cp "$WINTMP/out/preview_pot.png" "$REPO/docs/bake/"
cp "$WINTMP/out/preview_book.png" "$REPO/docs/bake/"
ls -l "$REPO/lab02/assets/stage"