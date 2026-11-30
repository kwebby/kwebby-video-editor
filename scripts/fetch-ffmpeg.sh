#!/bin/bash
# Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
# © 2026 Kwebby · Ramanpal Singh. All rights reserved.
# Downloads the pinned FFmpeg 9.1 GPL builds, checks their SHA-256 sums and installs them into resources/ffmpeg/:
#   darwin-arm64, darwin-x64  static ffmpeg + ffprobe from Martin Riedl's build server (linked from ffmpeg.org)
#   win32-x64, win32-arm64    BtbN "gpl-shared" builds (ffmpeg.exe, ffprobe.exe + the FFmpeg DLLs they share)
# Each folder also gets LICENSE.txt (GPLv3) and README.txt (versions, configuration and where the source is).
# Licence: these are GPLv3 builds (x264/x265). They run as separate programs; ship LICENSE.txt and provide the
# corresponding source (see README.txt). Never swap in a build configured with --enable-nonfree.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEST="$ROOT/resources/ffmpeg"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

MR="https://ffmpeg.martin-riedl.de/download/macos"
MAC_ARM64_BUILD="arm64/1795207104_9.1"
MAC_X64_BUILD="amd64/1795212433_9.1"
BTBN_TAG="autobuild-2026-11-28-13-45"
BTBN_NAME="ffmpeg-n9.1-6-gb2efecda3d"
BTBN="https://github.com/BtbN/FFmpeg-Builds/releases/download/$BTBN_TAG"

# file|url|sha256
DOWNLOADS=(
  "mac-arm64-ffmpeg.zip|$MR/$MAC_ARM64_BUILD/ffmpeg.zip|1f66e9a690a7f1c9e60b012379f8869c11818d1797f45b21dbb2f2564ba61ae1"
  "mac-arm64-ffprobe.zip|$MR/$MAC_ARM64_BUILD/ffprobe.zip|6ef2df5f575042923a28537ab37adf936f28bf3e7b85de23a1447ed447ec1dbd"
  "mac-x64-ffmpeg.zip|$MR/$MAC_X64_BUILD/ffmpeg.zip|35b3d82cccc2c1d644d49d15f5e57eb913a08ef68f798042c90eecec62c51f1e"
  "mac-x64-ffprobe.zip|$MR/$MAC_X64_BUILD/ffprobe.zip|41ca7b7cba7992e33f1da3f1bf54db8ec103a4d387b1bfac3162062e8b1074ad"
  "win-x64.zip|$BTBN/$BTBN_NAME-win64-gpl-shared-9.1.zip|5677b260405178e543c21bf579fdc8d0b527ebfcafc1cf4c319860b7397aed99"
  "win-arm64.zip|$BTBN/$BTBN_NAME-winarm64-gpl-shared-9.1.zip|654dc1ba8b0649ef04aa011918bb6250ca5fd0b9eb0558833a7c5e989234b544"
)

mkdir -p "$WORK/dl"
for entry in "${DOWNLOADS[@]}"; do
  IFS='|' read -r file url sum <<<"$entry"
  echo "downloading $file"
  curl -sSfL --retry 3 --max-time 900 -o "$WORK/dl/$file" "$url"
  got="$(shasum -a 256 "$WORK/dl/$file" | awk '{print $1}')"
  if [ "$got" != "$sum" ]; then
    echo "SHA-256 mismatch for $file: expected $sum, got $got" >&2
    exit 1
  fi
done
curl -sSfL -o "$WORK/dl/mac-arm64-versions.txt" "$MR/$MAC_ARM64_BUILD/versions.txt"
curl -sSfL -o "$WORK/dl/mac-x64-versions.txt" "$MR/$MAC_X64_BUILD/versions.txt"
echo "all checksums match"

# Extract each archive into its own empty folder.
for a in mac-arm64 mac-x64; do
  mkdir -p "$WORK/x/$a"
  unzip -q "$WORK/dl/$a-ffmpeg.zip" -d "$WORK/x/$a"
  unzip -q "$WORK/dl/$a-ffprobe.zip" -d "$WORK/x/$a"
done
for a in win-x64 win-arm64; do
  mkdir -p "$WORK/x/$a"
  unzip -q "$WORK/dl/$a.zip" -d "$WORK/x/$a"
done
GPL="$(ls "$WORK"/x/win-x64/*/LICENSE.txt)"

readme() { # readme <platform> <provider> <build url> <source lines> <config file> [ffmpeg source]
  cat <<EOF
FFmpeg 9.1 (GPL version 3) bundled with Video Editor and Encoder by Kwebby
===========================================================================

Platform:  $1
Provider:  $2
Build:     $3
Licence:   GNU General Public License version 3 (LICENSE.txt). FFmpeg runs as a separate program that the app
           starts; it is not linked into the app.

Corresponding source
--------------------
- FFmpeg:           ${6:-https://ffmpeg.org/releases/ffmpeg-9.1.tar.xz}
$4

Configuration and library versions
----------------------------------
EOF
  cat "$5"
}

install_mac() { # install_mac <arch-folder> <download prefix> <build path>
  local out="$DEST/$1"
  mkdir -p "$out"
  find "$out" -mindepth 1 ! -name .gitkeep -delete
  cp "$WORK/x/$2/ffmpeg" "$WORK/x/$2/ffprobe" "$out/"
  chmod 755 "$out/ffmpeg" "$out/ffprobe"
  xattr -c "$out/ffmpeg" "$out/ffprobe" 2>/dev/null || true
  cp "$GPL" "$out/LICENSE.txt"
  readme "$1" "Martin Riedl's FFmpeg build server (listed on ffmpeg.org/download.html)" "$MR/$3/" \
    "- Build scripts:    https://git.martin-riedl.de/ffmpeg/build-script
- Each library's source is published by its project; versions are listed below." \
    "$WORK/dl/$2-versions.txt" >"$out/README.txt"
}

install_win() { # install_win <arch-folder> <download prefix> <zip name>
  local out="$DEST/$1"
  local src
  src="$(ls -d "$WORK"/x/"$2"/*/)"
  mkdir -p "$out"
  find "$out" -mindepth 1 ! -name .gitkeep -delete
  cp "$src/bin/ffmpeg.exe" "$src/bin/ffprobe.exe" "$src"/bin/*.dll "$out/"
  cp "$src/LICENSE.txt" "$out/LICENSE.txt"
  {
    echo "configuration (from avcodec):"
    strings "$src"/bin/avcodec-*.dll | grep -m1 -- '--enable-' || true
  } >"$WORK/$2-config.txt"
  readme "$1" "BtbN/FFmpeg-Builds (GitHub), release $BTBN_TAG" "$BTBN/$3" \
    "- Build scripts and pinned library versions: https://github.com/BtbN/FFmpeg-Builds (tag $BTBN_TAG)" \
    "$WORK/$2-config.txt" \
    "https://git.ffmpeg.org/ffmpeg.git at ${BTBN_NAME#ffmpeg-} (release/9.1 branch, 6 commits after n9.1)" >"$out/README.txt"
}

install_mac darwin-arm64 mac-arm64 "$MAC_ARM64_BUILD"
install_mac darwin-x64 mac-x64 "$MAC_X64_BUILD"
install_win win32-x64 win-x64 "$BTBN_NAME-win64-gpl-shared-9.1.zip"
install_win win32-arm64 win-arm64 "$BTBN_NAME-winarm64-gpl-shared-9.1.zip"

du -sh "$DEST"/*/
echo "FFmpeg installed in resources/ffmpeg/"
