/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
/** Thumbnails (JPEG data URLs via stdout) and audio waveform peaks (docs/research/ffmpeg-engine.md §4.2–4.3). */
import { promises as fsp } from 'node:fs';
import { basename } from 'node:path';
import { resolveFfmpeg } from './paths';
import { probe } from './probe';
import { createLimiter, lastErrorLine, run } from './run';

const decodeLimit = createLimiter(3);
const thumbCache = new Map<string, string>();
const waveCache = new Map<string, number[]>();

async function fileKey(path: string): Promise<string> {
  const st = await fsp.stat(path);
  return `${path}|${st.size}|${st.mtimeMs}`;
}

function remember<T>(map: Map<string, T>, key: string, value: T, max: number): T {
  if (map.size >= max) {
    const first = map.keys().next().value;
    if (first !== undefined) map.delete(first);
  }
  map.set(key, value);
  return value;
}

async function grabFrame(path: string, at: number, scale: string): Promise<Buffer | null> {
  const { ffmpegPath } = resolveFfmpeg();
  const args = ['-hide_banner', '-nostdin', '-loglevel', 'error'];
  if (at > 0) args.push('-ss', at.toFixed(3));
  args.push('-i', path, '-frames:v', '1', '-vf', scale, '-c:v', 'mjpeg', '-q:v', '3', '-f', 'image2pipe', 'pipe:1');
  const res = await decodeLimit(() => run(ffmpegPath, args, { timeoutMs: 20_000, maxStdoutBytes: 8 * 1024 * 1024 }));
  if (res.stdout.length > 0) return res.stdout;
  if (res.timedOut) throw new Error(`Timed out reading ${basename(path)}`);
  return null;
}

/** One JPEG frame at `atSeconds`, `width` px wide, as a data URL. */
export async function thumbnail(path: string, atSeconds: number, width = 320): Promise<string> {
  const w = Math.max(16, Math.min(1920, Math.round(width || 320)));
  const at = Math.max(0, Number(atSeconds) || 0);
  const key = `${await fileKey(path)}|${at.toFixed(2)}|w${w}`;
  const hit = thumbCache.get(key);
  if (hit) return hit;
  const scale = `scale=${w}:-2`;
  let buf = await grabFrame(path, at, scale);
  // Seeking past the end (or into a broken tail) yields no frame: retry from the start.
  if (!buf && at > 0) buf = await grabFrame(path, 0, scale);
  if (!buf) throw new Error(`No video frame in ${basename(path)}`);
  return remember(thumbCache, key, `data:image/jpeg;base64,${buf.toString('base64')}`, 400);
}

/** `count` frames spread evenly over the clip, `height` px high. */
export async function thumbnailStrip(path: string, count: number, height = 72): Promise<string[]> {
  const n = Math.max(1, Math.min(60, Math.round(count || 1)));
  const h = Math.max(16, Math.min(720, Math.round(height || 72)));
  const info = await probe(path);
  if (!info.hasVideo) return [];
  const scale = `scale=-2:${h}`;
  if (info.kind === 'image' || !(info.duration > 0)) {
    const one = await thumbnailAtHeight(path, 0, scale);
    return one ? new Array<string>(n).fill(one) : [];
  }
  const times = Array.from({ length: n }, (_, i) => ((i + 0.5) * info.duration) / n);
  const frames = await Promise.all(times.map((t) => thumbnailAtHeight(path, t, scale).catch(() => null)));
  // Fill gaps (failed seeks) with the nearest good frame so the strip has no holes.
  let last: string | null = frames.find((f) => !!f) ?? null;
  return frames.map((f) => (f ? (last = f) : last)).filter((f): f is string => !!f);
}

async function thumbnailAtHeight(path: string, at: number, scale: string): Promise<string | null> {
  const key = `${await fileKey(path)}|${at.toFixed(2)}|${scale}`;
  const hit = thumbCache.get(key);
  if (hit) return hit;
  const buf = (await grabFrame(path, at, scale)) ?? (at > 0 ? await grabFrame(path, 0, scale) : null);
  if (!buf) return null;
  return remember(thumbCache, key, `data:image/jpeg;base64,${buf.toString('base64')}`, 400);
}

const WAVE_RATE = 8000;

/** Peak envelope: max |sample| per bucket, 0..1, `peaksPerSecond` values per second (mono 8 kHz decode). */
export async function waveform(path: string, peaksPerSecond = 50): Promise<number[]> {
  const pps = Math.max(1, Math.min(1000, Math.round(peaksPerSecond || 50)));
  const key = `${await fileKey(path)}|${pps}`;
  const hit = waveCache.get(key);
  if (hit) return hit;

  const { ffmpegPath } = resolveFfmpeg();
  const bucket = Math.max(1, Math.round(WAVE_RATE / pps));
  const peaks: number[] = [];
  let max = 0;
  let n = 0;
  let carry: Buffer | null = null;
  const onStdout = (chunk: Buffer) => {
    let c = chunk;
    if (carry) {
      c = Buffer.concat([carry, c]);
      carry = null;
    }
    const evenLen = c.length & ~1;
    if (evenLen < c.length) carry = c.subarray(evenLen);
    for (let i = 0; i < evenLen; i += 2) {
      const v = Math.abs(c.readInt16LE(i));
      if (v > max) max = v;
      if (++n === bucket) {
        peaks.push(Math.round((max / 32768) * 1000) / 1000);
        max = 0;
        n = 0;
      }
    }
  };
  const args = ['-hide_banner', '-nostdin', '-loglevel', 'error', '-i', path, '-map', '0:a:0', '-ac', '1', '-ar', String(WAVE_RATE), '-f', 's16le', '-c:a', 'pcm_s16le', 'pipe:1'];
  const res = await decodeLimit(() => run(ffmpegPath, args, { timeoutMs: 10 * 60_000, onStdout }));
  if (n > 0) peaks.push(Math.round((max / 32768) * 1000) / 1000);
  if (res.code !== 0 && peaks.length === 0) {
    if (/matches no streams|does not contain any stream/i.test(res.stderr)) return remember(waveCache, key, [], 200);
    throw new Error(lastErrorLine(res.stderr) || `Could not decode audio of ${basename(path)}`);
  }
  return remember(waveCache, key, peaks, 200);
}
