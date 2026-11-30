/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
/**
 * Editing operations on a Sequence. Every function MUTATES the sequence passed in, so call them inside an immer
 * `produce` (the editor store does this) or on a structuredClone. All times are seconds.
 *
 * Semantics follow Premiere Pro: overwrite edits replace what is underneath, insert edits ripple later clips on all
 * unlocked tracks, transitions are centred on cuts and are dropped when their clips stop being adjacent.
 */
import {
  DEFAULT_TRANSITION_DURATION,
  EPS,
  clamp,
  clipEnd,
  clipsOnTrack,
  linkedClips,
  round4,
  trackById,
  uid,
  withLinked,
} from './model';
import type { Clip, MediaClip, MediaItem, Seconds, Sequence, Track, TransitionType } from './types';

/* ------------------------------------------------------------- helpers */

function snap(seq: Sequence, t: Seconds): Seconds {
  const fps = seq.settings.fps;
  return round4(Math.round(t * fps) / fps);
}

function unlockedTracks(seq: Sequence): Track[] {
  return seq.tracks.filter((t) => !t.locked);
}

function isLocked(seq: Sequence, trackId: string): boolean {
  return trackById(seq, trackId)?.locked ?? true;
}

/**
 * Deep copy of a clip. Clips are plain JSON data. `structuredClone` cannot be used because the editor calls ops on
 * immer drafts (Proxies), which structuredClone rejects with a DataCloneError.
 */
function cloneClip<T extends Clip>(clip: T): T {
  return JSON.parse(JSON.stringify(clip)) as T;
}

function linkIdAfterSplit(linkId: string | undefined, t: Seconds): string | undefined {
  return linkId ? `${linkId.split('@')[0]}@${t.toFixed(4)}` : undefined;
}

/** Drop transitions whose clips are gone or no longer touch, and clamp durations to the clip lengths. */
export function cleanupTransitions(seq: Sequence): void {
  seq.transitions = seq.transitions.filter((tr) => {
    const a = seq.clips.find((c) => c.id === tr.clipAId);
    const b = seq.clips.find((c) => c.id === tr.clipBId);
    if (!a || !b) return false;
    if (a.trackId !== b.trackId || a.trackId !== tr.trackId) return false;
    if (Math.abs(clipEnd(a) - b.start) > EPS * 10) return false;
    tr.duration = Math.max(1 / seq.settings.fps, Math.min(tr.duration, a.duration, b.duration));
    return true;
  });
}

/* ---------------------------------------------------------------- split */

/**
 * Split `clip` at timeline time t. Returns the new right-hand piece (or null when t is not strictly inside).
 * Transitions on the clip's tail move to the right piece.
 */
export function splitClip(seq: Sequence, clip: Clip, t: Seconds): Clip | null {
  if (t <= clip.start + EPS || t >= clipEnd(clip) - EPS) return null;
  const leftDur = round4(t - clip.start);
  const right: Clip = cloneClip(clip);
  right.id = uid(clip.type[0]);
  right.start = round4(t);
  right.duration = round4(clip.duration - leftDur);
  right.linkId = linkIdAfterSplit(clip.linkId, t);
  right.fadeIn = 0;
  right.fadeOut = Math.min(right.fadeOut, right.duration);
  if (right.type === 'media' && clip.type === 'media') right.in = round4(clip.in + leftDur * clip.speed);
  clip.duration = leftDur;
  clip.fadeOut = 0;
  clip.fadeIn = Math.min(clip.fadeIn, clip.duration);
  for (const tr of seq.transitions) if (tr.clipAId === clip.id) tr.clipAId = right.id;
  seq.clips.push(right);
  return right;
}

/** Razor: split every clip under t on the given tracks (default: all unlocked tracks). */
export function razorAt(seq: Sequence, t: Seconds, trackIds?: string[]): void {
  const tracks = trackIds ?? unlockedTracks(seq).map((x) => x.id);
  for (const clip of [...seq.clips]) {
    if (!tracks.includes(clip.trackId) || isLocked(seq, clip.trackId)) continue;
    splitClip(seq, clip, t);
  }
}

/** Razor tool click on one clip: split it and its linked partners at t. */
export function razorClip(seq: Sequence, clipId: string, t: Seconds, includeLinked = true): void {
  const clip = seq.clips.find((c) => c.id === clipId);
  if (!clip) return;
  const targets = includeLinked ? linkedClips(seq, clip) : [clip];
  for (const c of targets) if (!isLocked(seq, c.trackId)) splitClip(seq, c, t);
}

/* ------------------------------------------------------- range clearing */

/** Remove everything on `trackId` inside [a, b), trimming or splitting clips that straddle the range. */
export function clearRange(seq: Sequence, trackId: string, a: Seconds, b: Seconds, except?: Set<string>): void {
  if (b - a <= EPS) return;
  for (const clip of [...seq.clips]) {
    if (clip.trackId !== trackId || except?.has(clip.id)) continue;
    const s = clip.start;
    const e = clipEnd(clip);
    if (e <= a + EPS || s >= b - EPS) continue;
    if (s >= a - EPS && e <= b + EPS) {
      removeClip(seq, clip.id);
    } else if (s < a && e > b) {
      splitClip(seq, clip, b); // right piece keeps [b, e)
      clip.duration = round4(a - s);
      clip.fadeIn = Math.min(clip.fadeIn, clip.duration);
    } else if (s < a) {
      clip.duration = round4(a - s);
      clip.fadeOut = Math.min(clip.fadeOut, clip.duration);
      clip.fadeIn = Math.min(clip.fadeIn, clip.duration);
    } else {
      trimHead(clip, b, e);
    }
  }
  cleanupTransitions(seq);
}

function trimHead(clip: Clip, newStart: Seconds, end: Seconds): void {
  const delta = newStart - clip.start;
  if (Math.abs(delta) < EPS) return;
  if (clip.type === 'media') clip.in = round4(clip.in + delta * clip.speed);
  clip.start = round4(newStart);
  clip.duration = round4(end - newStart);
  clip.fadeIn = Math.min(clip.fadeIn, clip.duration);
  clip.fadeOut = Math.min(clip.fadeOut, clip.duration);
}

function removeClip(seq: Sequence, id: string): void {
  seq.clips = seq.clips.filter((c) => c.id !== id);
}

/** Shift every clip on `trackIds` that starts at/after `at` by `delta` (positive = later). */
export function shiftAfter(seq: Sequence, trackIds: string[], at: Seconds, delta: Seconds): void {
  for (const c of seq.clips) {
    if (trackIds.includes(c.trackId) && c.start >= at - EPS) c.start = round4(c.start + delta);
  }
  for (const m of seq.markers) if (m.time >= at - EPS) m.time = round4(m.time + delta);
}

/** Open a gap of `duration` at `at` on the tracks (splitting clips that cross `at`). */
export function insertGap(seq: Sequence, trackIds: string[], at: Seconds, duration: Seconds): void {
  for (const c of [...seq.clips]) {
    if (!trackIds.includes(c.trackId)) continue;
    if (c.start < at - EPS && clipEnd(c) > at + EPS) splitClip(seq, c, at);
  }
  for (const c of seq.clips) if (trackIds.includes(c.trackId) && c.start >= at - EPS) c.start = round4(c.start + duration);
  cleanupTransitions(seq);
}

/* ---------------------------------------------------------- placement */

export interface PlaceOptions {
  at: Seconds;
  /** Source in/out inside the media (defaults: whole media). */
  in?: Seconds;
  out?: Seconds;
  videoTrackId?: string | null;
  audioTrackId?: string | null;
  mode: 'insert' | 'overwrite';
  takeVideo?: boolean;
  takeAudio?: boolean;
}

/** Edit media into the sequence (source monitor Insert / Overwrite, or drag & drop from the project panel). */
export function placeMedia(seq: Sequence, media: MediaItem, opts: PlaceOptions): Clip[] {
  const fps = seq.settings.fps;
  const at = snap(seq, Math.max(0, opts.at));
  const srcIn = clamp(opts.in ?? 0, 0, media.kind === 'image' ? 0 : media.duration);
  let srcOut = opts.out ?? media.duration;
  if (media.kind !== 'image') srcOut = clamp(srcOut, srcIn + 1 / fps, media.duration);
  const duration = snap(seq, Math.max(1 / fps, srcOut - srcIn));
  const wantVideo = (opts.takeVideo ?? true) && (media.hasVideo || media.kind === 'image') && !!opts.videoTrackId;
  const wantAudio = (opts.takeAudio ?? true) && media.hasAudio && !!opts.audioTrackId;
  if (!wantVideo && !wantAudio) return [];
  const linkId = wantVideo && wantAudio ? uid('L') : undefined;
  const destTracks = [wantVideo ? opts.videoTrackId! : null, wantAudio ? opts.audioTrackId! : null].filter(Boolean) as string[];
  if (destTracks.some((id) => isLocked(seq, id))) return [];

  if (opts.mode === 'insert') {
    insertGap(seq, unlockedTracks(seq).map((t) => t.id), at, duration);
  } else {
    for (const id of destTracks) clearRange(seq, id, at, at + duration);
  }

  const created: Clip[] = [];
  const base = {
    start: at,
    duration,
    name: media.name,
    fadeIn: 0,
    fadeOut: 0,
    mediaId: media.id,
    in: srcIn,
    speed: 1,
    volume: 1,
    fit: 'fit' as const,
    linkId,
    transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 },
  };
  if (wantVideo) {
    const v: MediaClip = { ...base, id: uid('c'), type: 'media', trackId: opts.videoTrackId! };
    seq.clips.push(v);
    created.push(v);
  }
  if (wantAudio) {
    const a: MediaClip = { ...base, id: uid('c'), type: 'media', trackId: opts.audioTrackId!, transform: { ...base.transform } };
    seq.clips.push(a);
    created.push(a);
  }
  return created;
}

/** Add a generated (text / shape) clip, overwriting what is under it on that track. */
export function placeGraphic(seq: Sequence, clip: Clip): void {
  if (isLocked(seq, clip.trackId)) return;
  clip.start = snap(seq, clip.start);
  clearRange(seq, clip.trackId, clip.start, clipEnd(clip));
  seq.clips.push(clip);
}

/** First video track (from the bottom) that is free over [start, end), else a new one on top. */
export function freeVideoTrack(seq: Sequence, start: Seconds, end: Seconds, minIndex = 1): string {
  const vts = seq.tracks.filter((t) => t.kind === 'video');
  for (let i = Math.min(minIndex, vts.length - 1); i < vts.length; i++) {
    const t = vts[i];
    if (t.locked) continue;
    const busy = seq.clips.some((c) => c.trackId === t.id && c.start < end - EPS && clipEnd(c) > start + EPS);
    if (!busy) return t.id;
  }
  return addTrack(seq, 'video').id;
}

/* ------------------------------------------------------------- delete */

export function deleteClips(seq: Sequence, ids: string[], ripple: boolean, includeLinked = true): void {
  const all = includeLinked ? withLinked(seq, ids) : new Set(ids);
  const removed = seq.clips.filter((c) => all.has(c.id) && !isLocked(seq, c.trackId));
  seq.clips = seq.clips.filter((c) => !removed.includes(c));
  if (ripple) {
    // Close each gap on its own track, last gap first so earlier shifts don't disturb later ranges.
    const byTrack = new Map<string, Clip[]>();
    for (const c of removed) byTrack.set(c.trackId, [...(byTrack.get(c.trackId) ?? []), c]);
    for (const [trackId, clips] of byTrack) {
      clips.sort((a, b) => b.start - a.start);
      for (const c of clips) {
        const end = clipEnd(c);
        const blocked = seq.clips.some((x) => x.trackId === trackId && x.start < end - EPS && clipEnd(x) > c.start + EPS);
        if (blocked) continue;
        for (const x of seq.clips) if (x.trackId === trackId && x.start >= end - EPS) x.start = round4(x.start - c.duration);
      }
    }
  }
  cleanupTransitions(seq);
}

/** Close the empty gap on `trackId` that contains time t (ripple delete of a gap). */
export function closeGapAt(seq: Sequence, trackId: string, t: Seconds): void {
  const clips = clipsOnTrack(seq, trackId);
  let prevEnd = 0;
  for (const c of clips) {
    if (t >= prevEnd - EPS && t < c.start - EPS) {
      const gap = c.start - prevEnd;
      const ids = unlockedTracks(seq).map((x) => x.id);
      // only ripple if every other unlocked track is also empty in the gap (keeps sync)
      const ok = seq.clips.every((x) => !ids.includes(x.trackId) || clipEnd(x) <= prevEnd + EPS || x.start >= c.start - EPS);
      for (const x of seq.clips) if ((ok ? ids.includes(x.trackId) : x.trackId === trackId) && x.start >= c.start - EPS) x.start = round4(x.start - gap);
      return;
    }
    prevEnd = Math.max(prevEnd, clipEnd(c));
  }
}

/** Lift (leave gap) or Extract (ripple) the sequence in/out range on all unlocked tracks. */
export function liftOrExtract(seq: Sequence, a: Seconds, b: Seconds, extract: boolean): void {
  if (b - a <= EPS) return;
  const ids = unlockedTracks(seq).map((t) => t.id);
  for (const id of ids) clearRange(seq, id, a, b);
  if (extract) for (const c of seq.clips) if (ids.includes(c.trackId) && c.start >= b - EPS) c.start = round4(c.start - (b - a));
  cleanupTransitions(seq);
}

/* --------------------------------------------------------------- move */

/**
 * Move clips by `dt` seconds and `dTrack` track slots (within the same kind). Destination content is overwritten,
 * like Premiere's default drag. Returns false when the move is impossible (locked / out of range).
 */
export function moveClips(seq: Sequence, ids: string[], dt: Seconds, dTrack: number, includeLinked = true, kindOfDrag?: 'video' | 'audio'): boolean {
  // dTrack > 0 = visually up: V1 → V2 (index +1) and A2 → A1 (index −1).
  return moveClipsBy(
    seq,
    ids,
    dt,
    {
      video: !kindOfDrag || kindOfDrag === 'video' ? dTrack : 0,
      audio: !kindOfDrag || kindOfDrag === 'audio' ? -dTrack : 0,
    },
    includeLinked,
  );
}

/**
 * Move clips by `dt` seconds and by a track-index step per kind. Indices count within the kind, outward from the
 * video/audio divider: video +1 = V1 → V2 (up), audio +1 = A1 → A2 (down). Passing the same step for both kinds
 * gives Premiere's linked drag (video goes up while its audio goes down). Destination content is overwritten.
 * Returns false (and changes nothing) when a clip would leave the track range or touch a locked track.
 */
export function moveClipsBy(
  seq: Sequence,
  ids: string[],
  dt: Seconds,
  steps: { video?: number; audio?: number },
  includeLinked = true,
): boolean {
  const set = includeLinked ? withLinked(seq, ids) : new Set(ids);
  const moving = seq.clips.filter((c) => set.has(c.id));
  if (!moving.length) return false;
  const minStart = Math.min(...moving.map((c) => c.start));
  const delta = snap(seq, Math.max(-minStart, dt));
  const plan = new Map<string, { start: Seconds; trackId: string }>();
  for (const c of moving) {
    const track = trackById(seq, c.trackId);
    if (!track) return false;
    const same = seq.tracks.filter((t) => t.kind === track.kind);
    const idx = same.findIndex((t) => t.id === track.id);
    const nextIdx = idx + ((track.kind === 'video' ? steps.video : steps.audio) ?? 0);
    if (nextIdx < 0 || nextIdx >= same.length) return false;
    const dest = same[nextIdx];
    if (dest.locked || track.locked) return false;
    plan.set(c.id, { start: round4(c.start + delta), trackId: dest.id });
  }
  // Clear the destinations while the moving clips stay in place (excluded from clearing). Detaching them first
  // would make clearRange's transition cleanup drop transitions between two clips that move together.
  for (const c of moving) {
    const p = plan.get(c.id)!;
    clearRange(seq, p.trackId, p.start, p.start + c.duration, set);
  }
  for (const c of moving) {
    const p = plan.get(c.id)!;
    c.start = p.start;
    c.trackId = p.trackId;
  }
  // transitions follow their outgoing clip; cleanup drops those whose clips are no longer adjacent on one track
  for (const tr of seq.transitions) {
    const a = seq.clips.find((c) => c.id === tr.clipAId);
    if (a) tr.trackId = a.trackId;
  }
  cleanupTransitions(seq);
  return true;
}

/* --------------------------------------------------------------- trim */

export interface TrimOptions {
  ripple?: boolean;
  includeLinked?: boolean;
  /** Media lookup to respect source boundaries. */
  media?: Map<string, MediaItem>;
}

/** Maximum amount a clip can extend at its head (negative direction) based on its media handle. */
export function headHandle(clip: Clip): Seconds {
  return clip.type === 'media' ? clip.in / clip.speed : Number.POSITIVE_INFINITY;
}

export function tailHandle(clip: Clip, media?: Map<string, MediaItem>): Seconds {
  if (clip.type !== 'media') return Number.POSITIVE_INFINITY;
  const m = media?.get(clip.mediaId);
  if (!m || m.kind === 'image') return Number.POSITIVE_INFINITY;
  return Math.max(0, (m.duration - (clip.in + clip.duration * clip.speed)) / clip.speed);
}

/**
 * Trim the head ('start') or tail ('end') edge of a clip to the timeline time `to`.
 * Regular trim stops at the neighbouring clip; ripple trim shifts later clips on the same track(s).
 */
export function trimClip(seq: Sequence, clipId: string, edge: 'start' | 'end', to: Seconds, opts: TrimOptions = {}): void {
  const clip = seq.clips.find((c) => c.id === clipId);
  if (!clip || isLocked(seq, clip.trackId)) return;
  const minDur = 1 / seq.settings.fps;
  const group = opts.includeLinked === false ? [clip] : linkedClips(seq, clip).filter((c) => !isLocked(seq, c.trackId));
  let target = snap(seq, to);

  if (edge === 'end') {
    let delta = target - clipEnd(clip);
    for (const c of group) {
      delta = Math.max(delta, minDur - c.duration);
      delta = Math.min(delta, tailHandle(c, opts.media));
      if (!opts.ripple) {
        const next = clipsOnTrack(seq, c.trackId).find((x) => x.id !== c.id && x.start >= clipEnd(c) - EPS);
        if (next) delta = Math.min(delta, next.start - clipEnd(c));
      }
    }
    for (const c of group) {
      const oldEnd = clipEnd(c);
      c.duration = round4(c.duration + delta);
      c.fadeOut = Math.min(c.fadeOut, c.duration);
      if (opts.ripple) for (const x of seq.clips) if (x.trackId === c.trackId && x.id !== c.id && x.start >= oldEnd - EPS) x.start = round4(x.start + delta);
    }
  } else {
    let delta = target - clip.start; // positive = shorten from head
    for (const c of group) {
      delta = Math.min(delta, c.duration - minDur);
      delta = Math.max(delta, -headHandle(c));
      if (!opts.ripple) {
        // a regular head trim moves the clip start, which can't go before 0 (a ripple trim keeps the start)
        delta = Math.max(delta, -c.start);
        const prev = clipsOnTrack(seq, c.trackId).filter((x) => x.id !== c.id && clipEnd(x) <= c.start + EPS).pop();
        if (prev) delta = Math.max(delta, clipEnd(prev) - c.start);
      }
    }
    for (const c of group) {
      if (c.type === 'media') c.in = round4(c.in + delta * c.speed);
      c.duration = round4(c.duration - delta);
      c.fadeIn = Math.min(c.fadeIn, c.duration);
      if (opts.ripple) {
        // the clip keeps its start; everything after it moves left by delta
        const oldEnd = c.start + c.duration + delta;
        for (const x of seq.clips) if (x.trackId === c.trackId && x.id !== c.id && x.start >= oldEnd - EPS) x.start = round4(x.start - delta);
      } else {
        c.start = round4(c.start + delta);
      }
    }
  }
  cleanupTransitions(seq);
}

/** Slip: change the source in-point while keeping position and duration. */
export function slipClip(seq: Sequence, clipId: string, delta: Seconds, media?: Map<string, MediaItem>): void {
  const clip = seq.clips.find((c) => c.id === clipId);
  if (!clip || clip.type !== 'media' || isLocked(seq, clip.trackId)) return;
  for (const c of linkedClips(seq, clip)) {
    if (c.type !== 'media' || isLocked(seq, c.trackId)) continue;
    const m = media?.get(c.mediaId);
    const maxIn = m && m.kind !== 'image' ? m.duration - c.duration * c.speed : Number.POSITIVE_INFINITY;
    c.in = round4(clamp(c.in + delta * c.speed, 0, Math.max(0, maxIn)));
  }
}

/* -------------------------------------------------------- transitions */

const AUDIO_TRANSITIONS: TransitionType[] = ['audioCrossfade'];

/**
 * Add (or replace) a transition at the cut nearest to `t` on `trackId`. When the clip has no neighbour on that side,
 * a fade in / fade out is applied instead (single-sided transition).
 */
export function addTransitionAt(seq: Sequence, trackId: string, t: Seconds, type: TransitionType, duration = DEFAULT_TRANSITION_DURATION, tolerance = 0.5): boolean {
  const track = trackById(seq, trackId);
  if (!track || track.locked) return false;
  const clips = clipsOnTrack(seq, trackId);
  type Candidate = { kind: 'cut' | 'head' | 'tail'; a?: Clip; b?: Clip; time: Seconds };
  const candidates: Candidate[] = [];
  for (let i = 0; i < clips.length; i++) {
    const c = clips[i];
    const next = clips[i + 1];
    const prev = clips[i - 1];
    if (next && Math.abs(clipEnd(c) - next.start) < EPS * 10) candidates.push({ kind: 'cut', a: c, b: next, time: clipEnd(c) });
    else candidates.push({ kind: 'tail', a: c, time: clipEnd(c) });
    if (!prev || Math.abs(clipEnd(prev) - c.start) > EPS * 10) candidates.push({ kind: 'head', b: c, time: c.start });
  }
  const found = candidates
    .filter((cand) => Math.abs(cand.time - t) <= tolerance)
    .sort((x, y) => Math.abs(x.time - t) - Math.abs(y.time - t))[0];
  if (!found) return false;
  const kindType = track.kind === 'audio' ? 'audioCrossfade' : type;
  if (track.kind === 'video' && AUDIO_TRANSITIONS.includes(type)) return false;
  if (found.kind === 'cut' && found.a && found.b) {
    // snap first, then clamp: rounding after the clamp could make the transition longer than a clip
    const d = round4(Math.max(1 / seq.settings.fps, Math.min(snap(seq, duration), found.a.duration, found.b.duration)));
    seq.transitions = seq.transitions.filter((x) => !(x.clipAId === found.a!.id && x.clipBId === found.b!.id));
    seq.transitions.push({ id: uid('x'), trackId, clipAId: found.a.id, clipBId: found.b.id, type: kindType, duration: d });
    return true;
  }
  if (found.kind === 'head' && found.b) {
    found.b.fadeIn = Math.min(duration, found.b.duration);
    return true;
  }
  if (found.kind === 'tail' && found.a) {
    found.a.fadeOut = Math.min(duration, found.a.duration);
    return true;
  }
  return false;
}

/** Cmd/Ctrl+D: default transition at the edit point nearest the playhead on every targeted track. */
export function applyDefaultTransitions(seq: Sequence, t: Seconds, videoType: TransitionType = 'dissolve', duration = DEFAULT_TRANSITION_DURATION): number {
  let n = 0;
  for (const track of seq.tracks) {
    if (!track.targeted || track.locked) continue;
    if (addTransitionAt(seq, track.id, t, track.kind === 'audio' ? 'audioCrossfade' : videoType, duration, 2)) n++;
  }
  return n;
}

export function removeTransition(seq: Sequence, id: string): void {
  seq.transitions = seq.transitions.filter((x) => x.id !== id);
}

/* --------------------------------------------------------------- tracks */

export function addTrack(seq: Sequence, kind: 'video' | 'audio'): Track {
  const same = seq.tracks.filter((t) => t.kind === kind);
  const track: Track = {
    id: uid(kind === 'video' ? 'v' : 'a'),
    kind,
    name: `${kind === 'video' ? 'V' : 'A'}${same.length + 1}`,
    locked: false,
    hidden: false,
    muted: false,
    solo: false,
    height: 46,
    targeted: false,
  };
  if (same.length) {
    const lastIdx = seq.tracks.lastIndexOf(same[same.length - 1]);
    seq.tracks.splice(lastIdx + 1, 0, track);
  } else if (kind === 'video') {
    seq.tracks.unshift(track); // video tracks come first
  } else {
    seq.tracks.push(track);
  }
  return track;
}

export function removeTrack(seq: Sequence, trackId: string): void {
  const track = trackById(seq, trackId);
  if (!track) return;
  const same = seq.tracks.filter((t) => t.kind === track.kind);
  if (same.length <= 1) return;
  seq.clips = seq.clips.filter((c) => c.trackId !== trackId);
  seq.tracks = seq.tracks.filter((t) => t.id !== trackId);
  seq.tracks
    .filter((t) => t.kind === track.kind)
    .forEach((t, i) => (t.name = `${track.kind === 'video' ? 'V' : 'A'}${i + 1}`));
  cleanupTransitions(seq);
}

/** Source patching: exactly one targeted track per kind (clicking the pill moves the target). */
export function setTarget(seq: Sequence, trackId: string): void {
  const track = trackById(seq, trackId);
  if (!track) return;
  const wasTargeted = track.targeted;
  for (const t of seq.tracks) if (t.kind === track.kind) t.targeted = false;
  track.targeted = !wasTargeted;
}

export function targetedTrack(seq: Sequence, kind: 'video' | 'audio'): Track | undefined {
  return seq.tracks.find((t) => t.kind === kind && t.targeted && !t.locked);
}

/* -------------------------------------------------------------- markers */

export function addMarker(seq: Sequence, time: Seconds, name = ''): void {
  const t = snap(seq, Math.max(0, time));
  if (seq.markers.some((m) => Math.abs(m.time - t) < EPS)) return;
  seq.markers.push({ id: uid('mk'), time: t, name, color: '#3ecf8e' });
  seq.markers.sort((a, b) => a.time - b.time);
}

export function removeMarker(seq: Sequence, id: string): void {
  seq.markers = seq.markers.filter((m) => m.id !== id);
}

export function moveMarker(seq: Sequence, id: string, time: Seconds): void {
  const m = seq.markers.find((x) => x.id === id);
  if (!m) return;
  m.time = snap(seq, Math.max(0, time));
  seq.markers.sort((a, b) => a.time - b.time);
}

/* ------------------------------------------------------ clip properties */

/** Set a clip's fade in or fade out (seconds), clamped so the two fades never overlap. */
export function setFade(seq: Sequence, clipId: string, which: 'in' | 'out', seconds: Seconds): void {
  const clip = seq.clips.find((c) => c.id === clipId);
  if (!clip || isLocked(seq, clip.trackId)) return;
  const other = which === 'in' ? clip.fadeOut : clip.fadeIn;
  const v = round4(clamp(snap(seq, seconds), 0, Math.max(0, clip.duration - other)));
  if (which === 'in') clip.fadeIn = v;
  else clip.fadeOut = v;
}

/** Change a transition's duration (it stays centred on the cut), clamped to the lengths of both clips. */
export function setTransitionDuration(seq: Sequence, id: string, duration: Seconds): void {
  const tr = seq.transitions.find((x) => x.id === id);
  if (!tr || isLocked(seq, tr.trackId)) return;
  const a = seq.clips.find((c) => c.id === tr.clipAId);
  const b = seq.clips.find((c) => c.id === tr.clipBId);
  if (!a || !b) return;
  const minD = 1 / seq.settings.fps;
  tr.duration = round4(clamp(snap(seq, duration), minD, Math.max(minD, Math.min(a.duration, b.duration))));
}

/** Enable or disable clips (disabled clips stay on the timeline but are not seen or heard). */
export function setClipsEnabled(seq: Sequence, ids: string[], enabled: boolean): void {
  for (const c of seq.clips) if (ids.includes(c.id) && !isLocked(seq, c.trackId)) c.disabled = enabled ? undefined : true;
}

export function renameClip(seq: Sequence, clipId: string, name: string): void {
  const c = seq.clips.find((x) => x.id === clipId);
  if (c && name.trim()) c.name = name.trim();
}

/** Break the A/V link of the clips (and their partners). */
export function unlinkClips(seq: Sequence, ids: string[]): void {
  for (const id of withLinked(seq, ids)) {
    const c = seq.clips.find((x) => x.id === id);
    if (c) c.linkId = undefined;
  }
}

/** Link the clips so they move, trim and delete together. Needs at least two clips. */
export function linkClips(seq: Sequence, ids: string[]): boolean {
  const clips = seq.clips.filter((c) => ids.includes(c.id));
  if (clips.length < 2) return false;
  const linkId = uid('L');
  for (const c of clips) c.linkId = linkId;
  return true;
}

/**
 * Change the playback speed of media clips (and linked partners). The source in-point and the source range are kept,
 * so the timeline duration becomes `range / speed`; when the clip would run into the next clip it is shortened.
 */
export function setClipSpeed(seq: Sequence, clipId: string, speed: number, media?: Map<string, MediaItem>, includeLinked = true): void {
  const clip = seq.clips.find((c) => c.id === clipId);
  if (!clip || clip.type !== 'media' || !(speed > 0)) return;
  const minDur = 1 / seq.settings.fps;
  const group = (includeLinked ? linkedClips(seq, clip) : [clip]).filter((c) => !isLocked(seq, c.trackId));
  for (const c of group) {
    if (c.type !== 'media') continue;
    const span = c.duration * c.speed;
    let dur = snap(seq, span / speed);
    const next = clipsOnTrack(seq, c.trackId).find((x) => x.id !== c.id && x.start >= clipEnd(c) - EPS);
    if (next) dur = Math.min(dur, next.start - c.start);
    const m = media?.get(c.mediaId);
    if (m && m.kind !== 'image') dur = Math.min(dur, (m.duration - c.in) / speed);
    c.speed = speed;
    c.duration = round4(Math.max(minDur, dur));
    c.fadeIn = Math.min(c.fadeIn, c.duration);
    c.fadeOut = Math.min(c.fadeOut, c.duration);
  }
  cleanupTransitions(seq);
}

/**
 * Clips at or after `t` (Track Select Forward). With `trackId`, only that track. Clips on locked tracks are skipped.
 */
export function clipsFrom(seq: Sequence, t: Seconds, trackId?: string): Clip[] {
  return seq.clips.filter((c) => (!trackId || c.trackId === trackId) && c.start >= t - EPS && !isLocked(seq, c.trackId));
}
