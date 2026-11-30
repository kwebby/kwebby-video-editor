/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
import type { Seconds } from './types';

const EPS = 1e-6;

/** Snap a time to the nearest frame boundary of `fps`. */
export function snapToFrame(t: Seconds, fps: number): Seconds {
  return Math.round(t * fps) / fps;
}

export function frameDuration(fps: number): Seconds {
  return 1 / fps;
}

/** Non-drop-frame timecode HH:MM:SS:FF, like Premiere's timecode display. */
export function toTimecode(t: Seconds, fps: number): string {
  const sign = t < -EPS ? '-' : '';
  const nominal = Math.round(fps);
  let frames = Math.round(Math.abs(t) * fps);
  const ff = frames % nominal;
  frames = Math.floor(frames / nominal);
  const ss = frames % 60;
  const mm = Math.floor(frames / 60) % 60;
  const hh = Math.floor(frames / 3600);
  return `${sign}${pad(hh)}:${pad(mm)}:${pad(ss)}:${pad(ff)}`;
}

/** Parse "HH:MM:SS:FF", "MM:SS", "SS.sss" or a frame count prefixed with "f". */
export function parseTimecode(input: string, fps: number): Seconds | null {
  const s = input.trim();
  if (!s) return null;
  if (/^f\d+$/i.test(s)) return Number(s.slice(1)) / fps;
  if (/^\d+(\.\d+)?$/.test(s)) return Number(s);
  const parts = s.split(/[:;]/).map(Number);
  if (parts.some((p) => Number.isNaN(p))) return null;
  const nominal = Math.round(fps);
  if (parts.length === 4) {
    const [h, m, sec, f] = parts;
    return h * 3600 + m * 60 + sec + f / nominal;
  }
  if (parts.length === 3) {
    const [m, sec, f] = parts;
    return m * 60 + sec + f / nominal;
  }
  if (parts.length === 2) {
    const [m, sec] = parts;
    return m * 60 + sec;
  }
  return null;
}

/** Human-friendly duration: 1:05:09, 4:02, 0:07. */
export function formatDuration(t: Seconds): string {
  if (!Number.isFinite(t) || t < 0) return '--:--';
  const total = Math.round(t);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

export function formatBytes(bytes: number | undefined): string {
  if (bytes == null || !Number.isFinite(bytes)) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let v = bytes;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v >= 100 || i === 0 ? 0 : 1)} ${units[i]}`;
}

export function formatBitrate(bps: number | undefined): string {
  if (!bps) return '—';
  if (bps >= 1_000_000) return `${(bps / 1_000_000).toFixed(1)} Mb/s`;
  return `${Math.round(bps / 1000)} kb/s`;
}

function pad(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

export const approxEqual = (a: number, b: number, eps = 1e-4) => Math.abs(a - b) < eps;
