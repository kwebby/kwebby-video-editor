#!/bin/bash
# Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
# © 2026 Kwebby · Ramanpal Singh. All rights reserved.
# Runs a built FFmpeg on Windows (Git Bash): checks that DVD support is gone and tests every software encoder the app uses.
#   test.sh <target> <folder with ffmpeg.exe>
set -euo pipefail
TARGET="$1"
cd "$2"
export PATH="$PWD:$PATH"
TMP="$(mktemp -d)"
fail() { echo "FAILED: $*" >&2; exit 1; }
ff() { ./ffmpeg.exe -hide_banner -nostdin -loglevel error -y "$@"; }

# Save output to files first: with pipefail, "| head" and "| grep -q" can fail a working build.
./ffmpeg.exe -hide_banner -version | tr -d '\r' >"$TMP/version.txt"
sed -n 1,2p "$TMP/version.txt"
./ffmpeg.exe -hide_banner -encoders | tr -d '\r' >"$TMP/encoders.txt"
./ffmpeg.exe -hide_banner -buildconf | tr -d '\r' >"$TMP/buildconf.txt"
./ffmpeg.exe -hide_banner -demuxers | tr -d '\r' >"$TMP/demuxers.txt"

grep -q -- '--enable-gpl' "$TMP/buildconf.txt" || fail "not a GPL build"
if grep -q -- '--enable-nonfree' "$TMP/buildconf.txt"; then fail "this is a nonfree build"; fi
if grep -iE 'dvdread|dvdnav|dvdcss' "$TMP/buildconf.txt"; then fail "DVD libraries are in the configuration"; fi
if grep -w dvdvideo "$TMP/demuxers.txt"; then fail "the DVD demuxer is included"; fi
if grep -laiE 'dvdcss|dvdread|dvdnav' ./*.dll ./*.exe; then fail "DVD libraries are in the files"; fi
echo "OK   no DVD libraries"

LISTED="libx264 libx265 libsvtav1 libmp3lame libopus aac prores_ks dnxhd gif pcm_s16le mp3_mf
  h264_nvenc hevc_nvenc av1_nvenc h264_amf hevc_amf av1_amf"
# The Arm build never had these (FFmpeg-Builds turns them off for Arm).
[ "$TARGET" = win64 ] && LISTED="$LISTED libaom-av1 libvpx-vp9 h264_qsv hevc_qsv av1_qsv"
awk '{print $2}' "$TMP/encoders.txt" >"$TMP/names.txt"
for e in $LISTED; do
  grep -qx "$e" "$TMP/names.txt" || fail "encoder missing: $e"
done
echo "OK   all $(wc -w <<<"$LISTED") expected encoders are included"

check() { # check <encoder> <codec> <file> [encoder options]: encode one second, then read the codec and decode it
  local enc="$1" codec="$2" out="$TMP/$3" got
  shift 3
  ff -f lavfi -i "testsrc2=size=320x240:rate=24:duration=1" -an -c:v "$enc" "$@" "$out" || fail "$enc could not encode"
  got="$(./ffprobe.exe -v error -select_streams v:0 -show_entries stream=codec_name -of csv=p=0 "$out" | tr -d '\r,')"
  [ "$got" = "$codec" ] || fail "$enc wrote '$got', expected '$codec'"
  ff -i "$out" -f null - || fail "$enc output could not be decoded"
  echo "OK   $enc"
}
check_audio() { # check_audio <encoder> <codec> <file>
  local got
  ff -f lavfi -i "sine=frequency=440:sample_rate=48000:duration=1" -c:a "$1" "$TMP/$3" || fail "$1 could not encode"
  got="$(./ffprobe.exe -v error -select_streams a:0 -show_entries stream=codec_name -of csv=p=0 "$TMP/$3" | tr -d '\r,')"
  [ "$got" = "$2" ] || fail "$1 wrote '$got', expected '$2'"
  ff -i "$TMP/$3" -f null - || fail "$1 output could not be decoded"
  echo "OK   $1"
}

check libx264 h264 x264.mp4 -pix_fmt yuv420p
check libx265 hevc x265.mp4 -pix_fmt yuv420p
check libsvtav1 av1 svt.mp4 -pix_fmt yuv420p -preset 10
check prores_ks prores prores.mov -pix_fmt yuv422p10le
check dnxhd dnxhd dnx.mov -profile:v dnxhr_hq -pix_fmt yuv422p
check gif gif anim.gif
if [ "$TARGET" = win64 ]; then
  check libaom-av1 av1 aom.mp4 -pix_fmt yuv420p -cpu-used 8
  check libvpx-vp9 vp9 vp9.webm -pix_fmt yuv420p
fi
check_audio libmp3lame mp3 a.mp3
check_audio libopus opus a.opus
check_audio aac aac a.m4a
check_audio pcm_s16le pcm_s16le a.wav
echo "All tests passed on $TARGET"
