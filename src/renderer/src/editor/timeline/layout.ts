/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
/**
 * Timeline geometry: track row layout, ruler tick spacing and snapping. Pure functions, no React.
 * Content coordinates: x = HEADER_W + seconds × pxPerSecond; rows start below the ruler (RULER_H).
 */
import { clipEnd } from '@shared/model';
import type { Clip, Seconds, Sequence, Track, TrackKind } from '@shared/types';

export const HEADER_W = 152;
export const RULER_H = 30;
export const DIVIDER_H = 5;
export const BOTTOM_PAD = 72;
export const MIN_TRACK_H = 26;
export const MAX_TRACK_H = 240;
export const EDGE_PX = 7;
export const SNAP_PX = 9;
export const DRAG_THRESHOLD = 3;

export const MEDIA_DND = 'application/x-clipforge-media';
export const TRANSITION_DND = 'application/x-clipforge-transition';

/* ------------------------------------------------------------------ rows */

export interface Row {
  track: Track;
  /** Top inside the rows area (0 = just below the ruler). */
  top: number;
  height: number;
  /** Index within its kind: V1 = 0 (bottom of the video section), A1 = 0 (top of the audio section). */
  kindIndex: number;
}

export interface Layout {
  rows: Row[];
  byId: Map<string, Row>;
  dividerTop: number;
  height: number;
  video: Row[]; // V1 first
  audio: Row[]; // A1 first
}

/** Video tracks top → down V3, V2, V1, then a divider, then A1, A2, A3. */
export function computeLayout(tracks: Track[]): Layout {
  const vts = tracks.filter((t) => t.kind === 'video');
  const ats = tracks.filter((t) => t.kind === 'audio');
  const rows: Row[] = [];
  const video: Row[] = [];
  const audio: Row[] = [];
  let y = 0;
  for (let i = vts.length - 1; i >= 0; i--) {
    const r = { track: vts[i], top: y, height: vts[i].height, kindIndex: i };
    rows.push(r);
    video[i] = r;
    y += vts[i].height;
  }
  const dividerTop = y;
  y += DIVIDER_H;
  ats.forEach((t, i) => {
    const r = { track: t, top: y, height: t.height, kindIndex: i };
    rows.push(r);
    audio.push(r);
    y += t.height;
  });
  return { rows, byId: new Map(rows.map((r) => [r.track.id, r])), dividerTop, height: y, video, audio };
}

/** Row under y (rows-area coordinates), or null over the divider / empty space. */
export function rowAtY(layout: Layout, y: number): Row | null {
  for (const r of layout.rows) if (y >= r.top && y < r.top + r.height) return r;
  return null;
}

/** Closest row of a kind to y (clamped to the first / last one). */
export function nearestRowOfKind(layout: Layout, y: number, kind: TrackKind): Row | null {
  const list = kind === 'video' ? layout.video : layout.audio;
  let best: Row | null = null;
  let bestD = Infinity;
  for (const r of list) {
    const d = y < r.top ? r.top - y : y >= r.top + r.height ? y - (r.top + r.height) + 1 : 0;
    if (d < bestD) {
      bestD = d;
      best = r;
    }
  }
  return best;
}

/** Closest row of any kind (y below the last track → last track, over the divider → nearest side). */
export function nearestRow(layout: Layout, y: number): Row | null {
  const r = rowAtY(layout, y);
  if (r) return r;
  let best: Row | null = null;
  let bestD = Infinity;
  for (const row of layout.rows) {
    const d = Math.min(Math.abs(y - row.top), Math.abs(y - (row.top + row.height)));
    if (d < bestD) {
      bestD = d;
      best = row;
    }
  }
  return best;
}

/* ----------------------------------------------------------------- pixels */

/** Integer pixel position of a time (rounded so abutting clips share an exact edge). */
export const px = (t: Seconds, pps: number): number => Math.round(t * pps);

export function clipBox(start: Seconds, duration: Seconds, pps: number): { left: number; width: number } {
  const left = px(start, pps);
  return { left, width: Math.max(1, px(start + duration, pps) - left) };
}

/* ------------------------------------------------------------------ ruler */

const SECOND_STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 14400];

/** Major (labelled) and minor tick intervals for the zoom level, in seconds. */
export function rulerSteps(pps: number, fps: number, minLabelPx = 96): { major: Seconds; minor: Seconds | null } {
  const nominal = Math.max(1, Math.round(fps));
  const frameCounts = [1, 2, 5, 10].filter((f) => f < nominal);
  if (nominal % 2 === 0 && nominal / 2 > 10) frameCounts.push(nominal / 2);
  const candidates = [...frameCounts.map((f) => f / fps), ...SECOND_STEPS];
  const major = candidates.find((c) => c * pps >= minLabelPx) ?? SECOND_STEPS[SECOND_STEPS.length - 1];
  const majorFrames = Math.round(major * fps);
  let minor: number | null = null;
  for (const n of [10, 5, 4, 3, 2]) {
    const m = major / n;
    if (m * pps < 6) continue;
    // stay on whole frames for sub-second majors
    if (major < 1 && majorFrames % n !== 0) continue;
    minor = m;
    break;
  }
  return { major, minor };
}

/* ---------------------------------------------------------------- snapping */

/** Sorted, de-duplicated snap targets: 0, playhead, in/out, markers and clip edges (minus excluded clips). */
export function buildSnapPoints(seq: Sequence, playhead: Seconds | null, exclude?: Set<string>): number[] {
  const pts: number[] = [0];
  if (playhead !== null) pts.push(playhead);
  if (seq.markIn !== undefined) pts.push(seq.markIn);
  if (seq.markOut !== undefined) pts.push(seq.markOut);
  for (const m of seq.markers) pts.push(m.time);
  for (const c of seq.clips) {
    if (exclude?.has(c.id)) continue;
    pts.push(c.start, clipEnd(c));
  }
  pts.sort((a, b) => a - b);
  const out: number[] = [];
  for (const p of pts) if (!out.length || Math.abs(p - out[out.length - 1]) > 1e-6) out.push(p);
  return out;
}

function nearestPoint(points: number[], t: number): number | null {
  if (!points.length) return null;
  let lo = 0;
  let hi = points.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid] < t) lo = mid + 1;
    else hi = mid;
  }
  const a = points[lo];
  const b = lo > 0 ? points[lo - 1] : a;
  return Math.abs(a - t) <= Math.abs(b - t) ? a : b;
}

/**
 * Find the smallest correction that puts one of `candidates` on a snap point within `threshold` seconds.
 * Returns the offset to add and the snap point (for drawing the snap line).
 */
export function findSnap(points: number[], candidates: number[], threshold: number): { offset: number; at: number } | null {
  let best: { offset: number; at: number } | null = null;
  for (const c of candidates) {
    const p = nearestPoint(points, c);
    if (p === null) continue;
    const d = p - c;
    if (Math.abs(d) <= threshold && (!best || Math.abs(d) < Math.abs(best.offset))) best = { offset: d, at: p };
  }
  return best;
}

export const snapFrame = (t: Seconds, fps: number): Seconds => Math.round(t * fps) / fps;

/* -------------------------------------------------------------- clip info */

export function clipKindClass(clip: Clip, trackKind: TrackKind): string {
  if (clip.type === 'text') return 'text';
  if (clip.type === 'shape') return 'shape';
  return trackKind === 'audio' ? 'audio' : 'video';
}

export const TRANSITION_LABELS: Record<string, string> = {
  dissolve: 'Cross Dissolve',
  dipBlack: 'Dip to Black',
  dipWhite: 'Dip to White',
  wipeLeft: 'Wipe Left',
  wipeRight: 'Wipe Right',
  wipeUp: 'Wipe Up',
  wipeDown: 'Wipe Down',
  slideLeft: 'Slide Left',
  slideRight: 'Slide Right',
  pushLeft: 'Push Left',
  pushRight: 'Push Right',
  circleOpen: 'Circle Open',
  circleClose: 'Circle Close',
  zoomIn: 'Zoom In',
  audioCrossfade: 'Constant Power',
};
