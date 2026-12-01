#!/bin/bash
# Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
# © 2026 Kwebby · Ramanpal Singh. All rights reserved.
# Downloads the pinned FFmpeg 9.1 GPL builds, checks their SHA-256 sums and installs them into resources/ffmpeg/:
#   darwin-arm64, darwin-x64  static ffmpeg + ffprobe from Martin Riedl's build server (linked from ffmpeg.org)
#   win32-x64, win32-arm64    our own "gpl-shared" builds without the DVD libraries, made by
#                             .github/workflows/windows-ffmpeg.yml (ffmpeg.exe, ffprobe.exe + the FFmpeg DLLs they share)
# A download that is already in release/ffmpeg-windows/ (or $FFMPEG_DOWNLOADS) is used instead, after the same check.
# Each folder also gets LICENSE.txt (GPLv3) and README.txt (versions, configuration and where the source is).
# Licence: these are GPLv3 builds (x264/x265). They run as separate programs; ship LICENSE.txt and provide the
# corresponding source (see README.txt). Never swap in a build configured with --enable-nonfree, or a Windows build with
# libdvdcss (FFmpeg-Builds' ready-made ones include it).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEST="$ROOT/resources/ffmpeg"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

MR="https://ffmpeg.martin-riedl.de/download/macos"
MAC_ARM64_BUILD="arm64/1795207104_9.1"
MAC_X64_BUILD="amd64/1795212433_9.1"
REPO="https://github.com/kwebby/kwebby-video-editor"
WIN="$REPO/releases/download/v0.1.0" # the Windows builds and their complete source
WIN_FFMPEG="n9.1-6-gb2efecda3d"
LOCAL="${FFMPEG_DOWNLOADS:-$ROOT/release/ffmpeg-windows}"

# file|url|sha256
DOWNLOADS=(
  "mac-arm64-ffmpeg.zip|$MR/$MAC_ARM64_BUILD/ffmpeg.zip|1f66e9a690a7f1c9e60b012379f8869c11818d1797f45b21dbb2f2564ba61ae1"
  "mac-arm64-ffprobe.zip|$MR/$MAC_ARM64_BUILD/ffprobe.zip|6ef2df5f575042923a28537ab37adf936f28bf3e7b85de23a1447ed447ec1dbd"
  "mac-x64-ffmpeg.zip|$MR/$MAC_X64_BUILD/ffmpeg.zip|35b3d82cccc2c1d644d49d15f5e57eb913a08ef68f798042c90eecec62c51f1e"
  "mac-x64-ffprobe.zip|$MR/$MAC_X64_BUILD/ffprobe.zip|41ca7b7cba7992e33f1da3f1bf54db8ec103a4d387b1bfac3162062e8b1074ad"
  "FFmpeg-9.1-win-x64.zip|$WIN/FFmpeg-9.1-win-x64.zip|fd7f45b47c2210e77ff09875e463d638273bc7f54b29d9dc579b35b5d5c64576"
  "FFmpeg-9.1-win-arm64.zip|$WIN/FFmpeg-9.1-win-arm64.zip|71d4745e3d011d2440d12f82942ea31f88182b13817fe034a5d6b54bdb243217"
)

mkdir -p "$WORK/dl"
for entry in "${DOWNLOADS[@]}"; do
  IFS='|' read -r file url sum <<<"$entry"
  if [ -f "$LOCAL/$file" ]; then
    echo "using $LOCAL/$file"
    cp "$LOCAL/$file" "$WORK/dl/$file"
  else
    echo "downloading $file"
    curl -sSfL --retry 3 --max-time 900 -o "$WORK/dl/$file" "$url"
  fi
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
  unzip -q "$WORK/dl/FFmpeg-9.1-$a.zip" -d "$WORK/x/$a"
  if grep -rlaiE 'dvdcss|dvdread|dvdnav' "$WORK/x/$a" --include='*.dll' --include='*.exe'; then
    echo "$a contains DVD libraries; not installing it" >&2
    exit 1
  fi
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

install_win() { # install_win <arch-folder> <download prefix>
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
  readme "$1" "Kwebby, built with FFmpeg-Builds c749f2e6 (MIT) without the DVD libraries" "$WIN/FFmpeg-9.1-$2.zip" \
    "- Complete source, part 1: $WIN/FFmpeg-9.1-windows-source-part1.tar (FFmpeg, build scripts and some libraries)
- Complete source, part 2: $WIN/FFmpeg-9.1-windows-source-part2.tar (the other libraries)
- Build scripts:    $REPO/tree/main/scripts/windows-ffmpeg (also in part 1)" \
    "$WORK/$2-config.txt" \
    "https://git.ffmpeg.org/ffmpeg.git at $WIN_FFMPEG (release/9.1 branch, 6 commits after n9.1; also in part 1)" \
    >"$out/README.txt"
}

install_mac darwin-arm64 mac-arm64 "$MAC_ARM64_BUILD"
install_mac darwin-x64 mac-x64 "$MAC_X64_BUILD"
install_win win32-x64 win-x64
install_win win32-arm64 win-arm64

du -sh "$DEST"/*/
echo "FFmpeg installed in resources/ffmpeg/"
