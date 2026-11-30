#!/bin/bash
# Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
# © 2026 Kwebby · Ramanpal Singh. All rights reserved.
# Regenerates every app icon file from scripts/icons/make-icon.mjs (macOS only: needs Google Chrome, sips, iconutil).
#   build/icon.icns      macOS app + DMG icon (16…1024, @1x/@2x)
#   build/icon.png       1024 macOS-grid PNG (Linux, docs)
#   build/icon-win.png   1024 Windows tile; electron-builder turns it into the .exe/installer .ico
#   resources/icon.png   512 PNG used at runtime for the window and dev Dock icon
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
CH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
SRC="$ROOT/build/icon-src"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

node "$ROOT/scripts/icons/make-icon.mjs" "$SRC"

render() { # render <svg> <png>
  "$CH" --headless=new --disable-gpu --hide-scrollbars --no-first-run --no-default-browser-check \
    --user-data-dir="$TMP/profile-$(basename "$2")" --default-background-color=00000000 --force-device-scale-factor=1 \
    --window-size=1024,1024 --screenshot="$2" "file://$1" >/dev/null 2>&1
  [ -s "$2" ] || { echo "render failed: $1" >&2; exit 1; }
}
render "$SRC/icon-mac.svg" "$ROOT/build/icon.png"
render "$SRC/icon-win.svg" "$ROOT/build/icon-win.png"

ICONSET="$TMP/icon.iconset"
mkdir -p "$ICONSET"
for s in 16 32 128 256 512; do
  sips -z $s $s "$ROOT/build/icon.png" --out "$ICONSET/icon_${s}x${s}.png" >/dev/null
  d=$((s * 2))
  sips -z $d $d "$ROOT/build/icon.png" --out "$ICONSET/icon_${s}x${s}@2x.png" >/dev/null
done
iconutil -c icns "$ICONSET" -o "$ROOT/build/icon.icns"
sips -z 512 512 "$ROOT/build/icon.png" --out "$ROOT/resources/icon.png" >/dev/null
echo "icons written: build/icon.icns build/icon.png build/icon-win.png resources/icon.png"
