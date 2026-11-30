/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
/**
 * Locate ffmpeg / ffprobe.
 * Order: CLIPFORGE_FFMPEG / CLIPFORGE_FFPROBE env → bundled binaries (resources/ffmpeg/<platform>-<arch>/) →
 * common system locations (Homebrew, MacPorts, /usr/bin, PATH; on Windows `where` + winget/choco/scoop folders).
 */
import { app } from 'electron';
import { execFileSync } from 'node:child_process';
import { accessSync, constants, existsSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';

export interface FfmpegPaths {
  ffmpegPath: string;
  ffprobePath: string;
  source: 'bundled' | 'system';
}

const isWin = process.platform === 'win32';
const EXE = isWin ? '.exe' : '';

let cached: FfmpegPaths | null = null;

function isExecutable(p: string | undefined): p is string {
  if (!p) return false;
  try {
    if (!statSync(p).isFile()) return false;
    if (!isWin) accessSync(p, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** ffprobe next to a given ffmpeg binary. */
function siblingProbe(ffmpegPath: string): string | undefined {
  const p = join(dirname(ffmpegPath), `ffprobe${EXE}`);
  return isExecutable(p) ? p : undefined;
}

function bundledDirs(): string[] {
  const plat = `${process.platform}-${process.arch}`;
  const dirs: string[] = [];
  if (app.isPackaged) {
    dirs.push(join(process.resourcesPath, 'ffmpeg', plat), join(process.resourcesPath, 'ffmpeg'));
  } else {
    // Development: binaries fetched into the repo's resources folder.
    dirs.push(join(app.getAppPath(), 'resources', 'ffmpeg', plat));
  }
  return dirs;
}

function systemDirs(): string[] {
  const fromPath = (process.env.PATH ?? '').split(delimiter).filter(Boolean);
  if (isWin) {
    const local = process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local');
    const pf = process.env.ProgramFiles ?? 'C:\\Program Files';
    return [
      ...whereAll('ffmpeg').map((p) => dirname(p)),
      ...fromPath,
      join(local, 'Microsoft', 'WinGet', 'Links'),
      join(pf, 'ffmpeg', 'bin'),
      'C:\\ffmpeg\\bin',
      'C:\\ProgramData\\chocolatey\\bin',
      join(homedir(), 'scoop', 'shims'),
    ];
  }
  // GUI apps on macOS start with a minimal PATH, so list the usual install prefixes explicitly.
  return ['/opt/homebrew/bin', '/usr/local/bin', '/opt/local/bin', '/usr/bin', '/snap/bin', ...fromPath];
}

function whereAll(name: string): string[] {
  try {
    const out = execFileSync('where', [name], { encoding: 'utf8', timeout: 4000, windowsHide: true });
    return out
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter((s) => s.toLowerCase().endsWith('.exe'));
  } catch {
    return [];
  }
}

export const FFMPEG_NOT_FOUND =
  'FFmpeg was not found. Install it (macOS: "brew install ffmpeg"; Windows: "winget install Gyan.FFmpeg"), ' +
  'or set the CLIPFORGE_FFMPEG environment variable to the full path of the ffmpeg binary, then restart the app.';

/** Resolve the binaries once; throws a user-facing error when none are found. */
export function resolveFfmpeg(): FfmpegPaths {
  if (cached && existsSync(cached.ffmpegPath) && existsSync(cached.ffprobePath)) return cached;
  cached = null;

  const envFf = process.env.CLIPFORGE_FFMPEG;
  const envProbe = process.env.CLIPFORGE_FFPROBE;
  if (isExecutable(envFf)) {
    const probe = isExecutable(envProbe) ? envProbe : siblingProbe(envFf);
    if (probe) return (cached = { ffmpegPath: envFf, ffprobePath: probe, source: 'system' });
  }

  for (const dir of bundledDirs()) {
    const ff = join(dir, `ffmpeg${EXE}`);
    const probe = join(dir, `ffprobe${EXE}`);
    if (isExecutable(ff) && isExecutable(probe)) return (cached = { ffmpegPath: ff, ffprobePath: probe, source: 'bundled' });
  }

  const seen = new Set<string>();
  for (const dir of systemDirs()) {
    if (seen.has(dir)) continue;
    seen.add(dir);
    const ff = join(dir, `ffmpeg${EXE}`);
    if (!isExecutable(ff)) continue;
    const probe = siblingProbe(ff);
    if (probe) return (cached = { ffmpegPath: ff, ffprobePath: probe, source: 'system' });
  }

  throw new Error(FFMPEG_NOT_FOUND);
}
