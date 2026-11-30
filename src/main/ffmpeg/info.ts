/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
/**
 * ffmpeg capabilities: version, compiled-in encoders, and hardware encoders that pass a real 1-frame test encode
 * (docs/research/ffmpeg-engine.md §2). Detected lazily on first call and cached for the session.
 */
import type { FfmpegInfo } from '../../shared/types';
import { HW_ENCODER_CANDIDATES } from '../../shared/presets';
import { resolveFfmpeg } from './paths';
import { run } from './run';

let pending: Promise<FfmpegInfo> | null = null;
let major = 99;

/** ffmpeg major version (99 for git builds / unknown, which behave like the newest release). */
export function ffmpegMajor(): number {
  return major;
}

export function parseVersion(firstLine: string): { version: string; major: number } {
  const m = /ffmpeg version (\S+)/i.exec(firstLine);
  const version = m ? m[1] : firstLine.trim() || 'unknown';
  const mm = /^n?(\d+)\.(\d+)/.exec(version);
  return { version, major: mm ? Number(mm[1]) : 99 };
}

export function parseEncoders(text: string): string[] {
  const out: string[] = [];
  let started = false;
  for (const raw of text.split(/\r?\n/)) {
    if (!started) {
      if (/^\s*-{3,}/.test(raw)) started = true;
      continue;
    }
    const m = /^\s*([VAS][A-Z.]{5})\s+(\S+)/.exec(raw);
    if (m) out.push(m[2]);
  }
  return out;
}

function testArgs(encoder: string): string[] {
  const pix = encoder.endsWith('_qsv') ? ['-pix_fmt', 'nv12'] : encoder === 'prores_videotoolbox' ? [] : ['-pix_fmt', 'yuv420p'];
  // VideoToolbox H.264/HEVC are driven in constant-quality mode (-q:v), which only Apple Silicon supports: test that.
  const extra = encoder === 'h264_videotoolbox' || encoder === 'hevc_videotoolbox' ? ['-q:v', '60'] : [];
  return [
    '-hide_banner', '-nostdin', '-loglevel', 'error',
    '-f', 'lavfi', '-i', 'color=c=black:s=1280x720:r=30',
    '-frames:v', '1', ...pix, '-c:v', encoder, ...extra, '-f', 'null', '-',
  ];
}

async function detect(): Promise<FfmpegInfo> {
  const { ffmpegPath, ffprobePath, source } = resolveFfmpeg();
  const ver = await run(ffmpegPath, ['-hide_banner', '-version'], { timeoutMs: 10_000 });
  if (ver.code !== 0 && !ver.stdout.length) throw new Error(`ffmpeg at ${ffmpegPath} could not run: ${ver.stderr.trim().split('\n').pop() ?? ''}`);
  const parsed = parseVersion(ver.stdout.toString('utf8').split(/\r?\n/)[0] ?? '');
  major = parsed.major;

  const enc = await run(ffmpegPath, ['-hide_banner', '-encoders'], { timeoutMs: 10_000 });
  const encoders = parseEncoders(enc.stdout.toString('utf8'));
  const candidates = HW_ENCODER_CANDIDATES.filter((e) => encoders.includes(e));
  const results = await Promise.all(
    candidates.map(async (e) => {
      try {
        const r = await run(ffmpegPath, testArgs(e), { timeoutMs: 10_000 });
        return r.code === 0 && !r.timedOut ? e : null;
      } catch {
        return null;
      }
    }),
  );
  return {
    ffmpegPath,
    ffprobePath,
    version: parsed.version,
    source,
    encoders,
    hwEncoders: results.filter((e): e is (typeof HW_ENCODER_CANDIDATES)[number] => !!e),
  };
}

/** Cached capability info. A failed detection is not cached, so "Retry" works after installing ffmpeg. */
export function ffmpegInfo(): Promise<FfmpegInfo> {
  if (!pending) {
    pending = detect().catch((err) => {
      pending = null;
      throw err;
    });
  }
  return pending;
}
