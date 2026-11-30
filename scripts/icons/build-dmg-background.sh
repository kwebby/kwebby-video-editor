#!/bin/bash
# Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
# © 2026 Kwebby · Ramanpal Singh. All rights reserved.
# Renders build/dmg-src/background.svg into build/background.tiff (@1x + @2x), the Mac installer window background.
# electron-builder picks that file up automatically. macOS only: needs Google Chrome and tiffutil.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
CH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

# A page without margins, so the SVG fills the picture exactly at both scales.
{ printf '<!doctype html><meta charset="utf-8"><style>body{margin:0}svg{display:block}</style>'
  cat "$ROOT/build/dmg-src/background.svg"; } > "$TMP/background.html"
for scale in 1 2; do
  "$CH" --headless=new --disable-gpu --hide-scrollbars --no-first-run --no-default-browser-check \
    --user-data-dir="$TMP/profile-$scale" --force-device-scale-factor=$scale --window-size=540,380 \
    --screenshot="$TMP/bg-$scale.png" "file://$TMP/background.html" >/dev/null 2>&1
  [ -s "$TMP/bg-$scale.png" ] || { echo "render failed (@${scale}x)" >&2; exit 1; }
  dpi=$((72 * scale))
  # Set the dpi on the PNG first: sips does not write it into the TIFF tags otherwise (@2x must be 144 dpi).
  sips -s dpiWidth $dpi -s dpiHeight $dpi "$TMP/bg-$scale.png" >/dev/null
  sips -s format tiff "$TMP/bg-$scale.png" --out "$TMP/bg-$scale.tiff" >/dev/null
done
# Not -cathidpicheck: on macOS 27 it resets both images to 72 dpi, so the @2x one would open at double size.
tiffutil -cat "$TMP/bg-1.tiff" "$TMP/bg-2.tiff" -out "$ROOT/build/background.tiff"
echo "written: build/background.tiff"
