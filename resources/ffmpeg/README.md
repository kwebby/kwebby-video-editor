# Bundled FFmpeg

`scripts/fetch-ffmpeg.sh` fills these folders with pinned, SHA-256-checked **GPLv3 FFmpeg 9.1** builds:
Mac from Martin Riedl's build server (static, arm64 + x86_64), Windows from our own workflow (`gpl-shared`, x64 + arm64;
see `scripts/windows-ffmpeg/`). FFmpeg-Builds' ready-made Windows builds include libdvdcss, so don't use them.
Each folder gets `LICENSE.txt` and a `README.txt` with the configuration, library versions and source locations; both
ship inside the app next to the binaries. The binaries themselves are not committed (see `.gitignore`).

Put the FFmpeg and FFprobe binaries for each target in a folder named `<platform>-<arch>`:

```
resources/ffmpeg/
  darwin-arm64/ffmpeg, ffprobe
  darwin-x64/ffmpeg, ffprobe
  win32-x64/ffmpeg.exe, ffprobe.exe   (+ *.dll for a "shared" build)
  win32-arm64/ffmpeg.exe, ffprobe.exe (+ *.dll for a "shared" build)
```

`electron-builder.yml` copies the matching folder to `<app>/Contents/Resources/ffmpeg/<platform>-<arch>/`, and
`src/main/ffmpeg/paths.ts` looks there first when the app is packaged. In development (and as a fallback), the app uses
`CLIPFORGE_FFMPEG` / `CLIPFORGE_FFPROBE`, then a system FFmpeg (Homebrew `/opt/homebrew/bin`, `/usr/local/bin`, PATH).

Licensing — choose deliberately before shipping:
- An **LGPL** build (no libx264/libx265) lets the app stay closed-source; H.264/HEVC then come from the hardware
  encoders (VideoToolbox, NVENC, QSV, AMF, Media Foundation).
- A **GPL** build (with libx264/libx265) runs as a separate program the app calls, which is generally treated as
  aggregation, so the app's own code can stay closed. Ship FFmpeg's licence and build config next to it and provide its
  exact source (or a written offer). Not legal advice; H.264/HEVC patent licensing is a separate question.
- Never ship a build configured with `--enable-nonfree` — it is not redistributable.

Make the binaries executable on macOS (`chmod +x`) and sign them with the app's Developer ID (electron-builder signs
files in `extraResources` when `hardenedRuntime` is on).
