# Windows FFmpeg without DVD libraries

FFmpeg-Builds' ready-made GPL Windows builds include libdvdcss, which unlocks copy-protected DVDs. The app never uses it,
so these scripts make the same FFmpeg (x64 and Arm) without libdvdcss, libdvdread and libdvdnav.

Start it from GitHub: **Actions › Windows FFmpeg (no DVD) › Run workflow**. It:
1. saves the exact source of every library, including Rust packages (`windows-ffmpeg-source`);
2. builds the libraries **with the network off**, so they can only come from that saved source, then builds FFmpeg from
   the exact commit in `versions.sh`;
3. fails if any DVD library is in the result;
4. runs the new FFmpeg on real x64 and Arm Windows machines and tests the encoders the app uses.

It only needs read access to this repository, and it doesn't publish releases or store container images. Its results stay
on the run page for 14 days.

- `versions.sh`: exact versions of everything. FFmpeg-Builds deletes old compiler images, so update the digests if a
  pull fails.
- `no-dvd.patch`: the changes to FFmpeg-Builds. `run.sh` also deletes `scripts.d/50-dvd`.
- `run.sh` downloads the sources and builds; `test.sh` runs the tests on Windows.

© 2026 Kwebby · Ramanpal Singh · [kwebby.com](https://kwebby.com/). FFmpeg-Builds is MIT-licensed; FFmpeg and its
libraries keep their own licences.
