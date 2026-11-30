#!/bin/bash
# Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
# © 2026 Kwebby · Ramanpal Singh. All rights reserved.
# Exact versions used to build the Windows FFmpeg. Sourced by run.sh.
BUILDS_REPO="https://github.com/FFmpeg-Builds/FFmpeg-Builds.git" # formerly BtbN/FFmpeg-Builds
BUILDS_COMMIT="c749f2e6531ef8ff4b83c5babe7af739d5243aa6"        # autobuild-2026-11-28-13-45
FFMPEG_REPO_URL="https://github.com/FFmpeg/FFmpeg.git"
export FFMPEG_COMMIT="b2efecda3dee39d2c66c6600ee2852961a103761" # release/9.1, n9.1-6
VARIANT="gpl-shared"
ADDIN="9.1"
TARGETS="win64 winarm64"

# Compiler images published by FFmpeg-Builds (2026-11-30). They delete old images; if a pull fails, pin the new digests.
IMAGES="ghcr.io/ffmpeg-builds/ffmpeg-builds"
DIGEST_base="sha256:eeab273e4e259ba9c1d30663b2a49dce7a0ea02ecbcbad9f0bc476c6ce80149e"
DIGEST_win64="sha256:426c3b4df95e3212815c8d285196e45d3c75931b3f228394b873bbfd62ff6cd5"
DIGEST_winarm64="sha256:48d0c4178f2cdc9257a02c6f0a0c924a3a825d240cb544b21443678dd92ae748"
