#!/bin/bash
# Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
# © 2026 Kwebby · Ramanpal Singh. All rights reserved.
# Builds the Windows FFmpeg without the DVD libraries (libdvdcss, libdvdread, libdvdnav). Needs Linux, Docker and bash 4+;
# normally run by .github/workflows/windows-ffmpeg.yml.
#   run.sh sources <out>                      download the source of everything both builds use
#   run.sh build <target> <sources> <out>     build one target (win64 or winarm64) from those sources, offline
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$HERE/versions.sh"
WORK="${WORK:-$PWD/ffmpeg-builds}"
DVD='dvdcss|dvdread|dvdnav'
# Their scripts name images after the current repository; always use theirs, and never push anything.
export GITHUB_REPOSITORY="${IMAGES#ghcr.io/}"

fail() { echo "ERROR: $*" >&2; exit 1; }

prepare() {
  rm -rf "$WORK"
  git clone -q "$BUILDS_REPO" "$WORK"
  cd "$WORK"
  git checkout -q --detach "$BUILDS_COMMIT"
  [ "$(git rev-parse HEAD)" = "$BUILDS_COMMIT" ] || fail "wrong FFmpeg-Builds commit"
  git apply --index "$HERE/no-dvd.patch"
  git rm -rq scripts.d/50-dvd
  if grep -rniE "$DVD" scripts.d variants addins util; then fail "the build scripts still mention the DVD libraries"; fi
}

generate() { # generate <target>: writes Dockerfile and used-<target>.txt
  ./generate.sh "$1" "$VARIANT" "$ADDIN"
  if grep -niE "$DVD" Dockerfile; then fail "the build recipe still has the DVD libraries"; fi
  local digest="DIGEST_$1"
  sed -i "s#$IMAGES/base-$1:latest#$IMAGES/base-$1@${!digest}#g" Dockerfile
  grep -q "base-$1@${!digest}" Dockerfile || fail "the compiler image isn't pinned"
  if grep -E '^FROM .*:latest' Dockerfile; then fail "an image isn't pinned"; fi
  grep -oE '\.cache/downloads/[^,[:space:]]+_[0-9a-f]{64}\.tar\.xz' Dockerfile | sed 's#.*/##' | sort -u >"used-$1.txt"
  [ "$(wc -l <"used-$1.txt")" -gt 60 ] || fail "the source list for $1 is too short"
  cp Dockerfile "Dockerfile-$1"
}

sources() { # sources <out>
  local out target f
  mkdir -p "$1"; out="$(cd "$1" && pwd)"
  mkdir -p "$out/libraries" "$out/build-scripts"
  prepare
  for target in $TARGETS; do generate "$target"; cp "Dockerfile-$target" "used-$target.txt" "$out/build-scripts/"; done
  cat used-*.txt | sort -u >used.txt
  sed -E 's/_[0-9a-f]{64}\.tar\.xz$//' used.txt | sort -u >stages.txt
  echo "Downloading $(wc -l <used.txt) sources"

  docker pull -q "$IMAGES/base@$DIGEST_base"
  docker tag "$IMAGES/base@$DIGEST_base" "$IMAGES/base:latest"
  ONLY_STAGES="$PWD/stages.txt" ./download.sh

  while read -r f; do
    [ -s ".cache/downloads/$f" ] || fail "missing source: $f"
    cp ".cache/downloads/$f" "$out/libraries/"
  done <used.txt

  # The patched build scripts, exactly as used (plus the files in this folder).
  git archive --prefix=FFmpeg-Builds/ "$(git write-tree)" | gzip -9n >"$out/build-scripts/FFmpeg-Builds-no-dvd.tar.gz"
  cp "$HERE"/* "$out/build-scripts/"

  rm -rf ../ffmpeg-source
  git init -q ../ffmpeg-source
  git -C ../ffmpeg-source fetch -q --depth=1 "$FFMPEG_REPO_URL" "$FFMPEG_COMMIT"
  [ "$(git -C ../ffmpeg-source rev-parse FETCH_HEAD)" = "$FFMPEG_COMMIT" ] || fail "wrong FFmpeg commit"
  git -C ../ffmpeg-source archive --prefix="ffmpeg-$FFMPEG_COMMIT/" "$FFMPEG_COMMIT" | xz -T0 -6 >"$out/ffmpeg-$FFMPEG_COMMIT.tar.xz"

  if find "$out" -iname '*dvd*' ! -name no-dvd.patch ! -name 'FFmpeg-Builds-no-dvd.tar.gz' | grep .; then fail "DVD source found"; fi
  (cd "$out" && find . -type f ! -name SHA256SUMS.txt | sort | sed 's#^\./##' | xargs -d '\n' sha256sum >SHA256SUMS.txt)
  du -sh "$out"
}

build() { # build <target> <sources> <out>
  local target="$1" src out image zip f
  src="$(cd "$2" && pwd)"; mkdir -p "$3"; out="$(cd "$3" && pwd)"
  (cd "$src" && sha256sum -c --quiet SHA256SUMS.txt) || fail "the sources don't match their checksums"
  prepare
  generate "$target"
  cmp Dockerfile "$src/build-scripts/Dockerfile-$target" || fail "the recipe differs from the one the sources were made for"
  mkdir -p .cache/downloads
  while read -r f; do cp "$src/libraries/$f" .cache/downloads/; done <"used-$target.txt"

  image="$IMAGES/$target-$VARIANT-$ADDIN:latest"
  docker buildx create --name ffbuilder --bootstrap --buildkitd-config .github/buildkit.toml \
    --driver-opt env.BUILDKIT_STEP_LOG_MAX_SIZE=-1 --driver-opt env.BUILDKIT_STEP_LOG_MAX_SPEED=-1
  # --network=none: every library has to come from the saved sources.
  docker buildx build --builder ffbuilder --network=none --progress=plain --load -t "$image" .
  docker buildx rm -f ffbuilder

  ./build.sh "$target" "$VARIANT" "$ADDIN"
  zip="$(ls artifacts/*.zip)"
  [ "$(wc -w <<<"$zip")" = 1 ] || fail "expected one build, got: $zip"
  mkdir -p check && unzip -q "$zip" -d check
  if grep -rlaiE "$DVD" check --include='*.dll' --include='*.exe'; then fail "the new FFmpeg contains DVD libraries"; fi
  echo "No DVD libraries in $(basename "$zip")"
  cp "$zip" "$out/"
  (cd "$out" && sha256sum ./*.zip | tee SHA256SUMS.txt)
}

case "${1:-}" in
  sources) sources "$2" ;;
  build) build "$2" "$3" "$4" ;;
  *) fail "usage: run.sh sources <out> | run.sh build <target> <sources> <out>" ;;
esac
