/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
/** Small helpers shared by the Dashboard, Converter and Encoder pages. */
import { create } from 'zustand';
import type { FfmpegInfo, JobState, ProbeResult } from '@shared/types';
import { formatBytes, formatDuration } from '@shared/time';
import { numberedPath } from '@shared/presets';
import { useApp } from '../app-store';

/** Strip Electron's "Error invoking remote method 'x': Error: " prefix. */
export function errMsg(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.replace(/^Error invoking remote method '[^']+':\s*/, '').replace(/^(Error|TypeError):\s*/, '');
}

export function fileName(p: string): string {
  const i = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'));
  return i >= 0 ? p.slice(i + 1) : p;
}

export function stripExt(name: string): string {
  const i = name.lastIndexOf('.');
  return i > 0 ? name.slice(0, i) : name;
}

/** "/Users/me/Movies/My Project/very/long/path" → "/Users/me/…/long/path" */
export function middleEllipsis(s: string, max = 52): string {
  if (s.length <= max) return s;
  const keep = max - 1;
  const head = Math.ceil(keep * 0.4);
  return `${s.slice(0, head)}…${s.slice(s.length - (keep - head))}`;
}

export function relativeTime(ts: number | undefined, now = Date.now()): string {
  if (!ts) return '';
  const s = Math.round((now - ts) / 1000);
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  if (d === 1) return 'yesterday';
  if (d < 7) return `${d} days ago`;
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: d > 300 ? 'numeric' : undefined });
}

export function ffMajor(info: FfmpegInfo | null | undefined): number {
  const m = /^n?(\d+)\./.exec(info?.version ?? '');
  return m ? Number(m[1]) : 99;
}

/** Format a shortcut for the platform: "Alt+Cmd+N" → "⌥⌘N" on macOS, "Ctrl+Alt+N" elsewhere. */
export function shortcut(keys: string): string {
  const mac = window.api.platform === 'darwin';
  if (!mac) return keys.replace(/Cmd/g, 'Ctrl');
  return keys
    .split('+')
    .map((k) => ({ Cmd: '⌘', Ctrl: '⌃', Alt: '⌥', Shift: '⇧' })[k] ?? k)
    .join('');
}

/** Seconds → "m:ss.mmm" / "h:mm:ss.mmm" (trim fields). */
export function formatClock(t: number | undefined): string {
  if (t == null || !Number.isFinite(t)) return '';
  const ms = Math.round(t * 1000);
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  const f = ms % 1000;
  const pad = (n: number, w = 2) => String(n).padStart(w, '0');
  const frac = f ? `.${pad(f, 3).replace(/0+$/, '')}` : '';
  return h ? `${h}:${pad(m)}:${pad(s)}${frac}` : `${m}:${pad(s)}${frac}`;
}

/** "1:02:03.5", "2:03", "75.25" → seconds; null when invalid; undefined for empty. */
export function parseClock(input: string): number | null | undefined {
  const s = input.trim();
  if (!s) return undefined;
  if (!/^\d+(:\d{1,2}){0,2}(\.\d+)?$/.test(s)) return null;
  const parts = s.split(':');
  let total = 0;
  for (const p of parts) total = total * 60 + Number(p);
  return Number.isFinite(total) ? total : null;
}

export function resolutionLabel(w?: number, h?: number): string {
  return w && h ? `${w}×${h}` : '';
}

/** "2:34 · 1920×1080 · 29.97 fps · h264 / aac · 45 MB" */
export function probeSummary(p: ProbeResult | undefined): string {
  if (!p) return '';
  const parts: string[] = [];
  if (p.kind !== 'image' && p.duration > 0) parts.push(formatDuration(p.duration));
  const res = resolutionLabel(p.width, p.height);
  if (res) parts.push(res);
  if (p.fps && p.kind === 'video') parts.push(`${Math.round(p.fps * 100) / 100} fps`);
  const codecs = [p.videoCodec, p.audioCodec].filter(Boolean).join(' / ');
  if (codecs) parts.push(codecs);
  parts.push(formatBytes(p.size));
  return parts.join(' · ');
}

export function isActive(job: JobState | undefined): boolean {
  return !!job && (job.status === 'queued' || job.status === 'running');
}

/** First free output path: path, then "name (2).ext", … (also avoids paths reserved in the same batch). */
export async function uniqueOutputPath(path: string, reserved: Set<string>): Promise<string> {
  const key = (p: string) => p.toLowerCase();
  let candidate = path;
  for (let n = 2; n < 1000; n++) {
    const taken = reserved.has(key(candidate)) || (await window.api.fileExists(candidate));
    if (!taken) break;
    candidate = numberedPath(path, n);
  }
  reserved.add(key(candidate));
  return candidate;
}

/* ----------------------------------------------------- ffmpeg availability */

interface FfmpegStatus {
  status: 'idle' | 'loading' | 'ready' | 'error';
  error: string | null;
  ensure(): void;
  retry(): Promise<void>;
}

/** Tracks loading / error for ffmpeg detection (the App store only keeps the info or null). */
export const useFfmpegStatus = create<FfmpegStatus>((set, get) => ({
  status: 'idle',
  error: null,
  ensure() {
    if (useApp.getState().ffmpeg) {
      if (get().status !== 'ready') set({ status: 'ready', error: null });
      return;
    }
    if (get().status === 'idle') void get().retry();
  },
  async retry() {
    set({ status: 'loading', error: null });
    try {
      const info = await window.api.ffmpegInfo();
      useApp.getState().setFfmpeg(info);
      set({ status: 'ready', error: null });
    } catch (err) {
      useApp.getState().setFfmpeg(null);
      set({ status: 'error', error: errMsg(err) });
    }
  },
}));

/** Reveal a file, showing a toast on failure. */
export async function reveal(path: string): Promise<void> {
  try {
    await window.api.revealInFolder(path);
  } catch (err) {
    useApp.getState().notify(errMsg(err), 'error');
  }
}

export async function openFile(path: string): Promise<void> {
  try {
    await window.api.openPath(path);
  } catch (err) {
    useApp.getState().notify(errMsg(err), 'error');
  }
}
