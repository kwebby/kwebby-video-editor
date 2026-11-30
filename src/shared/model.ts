/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
/**
 * Pure factories and queries for the project / sequence model.
 * Used by the renderer (editor + preview compositor) and by the export graph builder.
 */
import type {
  Clip,
  ProjectSettings,
  MediaClip,
  MediaItem,
  ProbeResult,
  Project,
  Seconds,
  Sequence,
  SequenceSettings,
  ShapeClip,
  TextClip,
  TextStyle,
  Track,
  TrackKind,
  Transform,
  Transition,
} from './types';

export const EPS = 1e-4;
export const DEFAULT_IMAGE_DURATION = 5;
export const DEFAULT_GRAPHIC_DURATION = 5;
export const DEFAULT_TRANSITION_DURATION = 1;

let counter = 0;
export function uid(prefix = ''): string {
  counter = (counter + 1) % 1_000_000;
  return `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}${counter.toString(36)}`;
}

/* --------------------------------------------------------------- presets */

export interface SequencePreset {
  id: string;
  label: string;
  settings: SequenceSettings;
}

export const SEQUENCE_PRESETS: SequencePreset[] = [
  { id: '1080p30', label: 'HD 1080p · 30 fps', settings: { width: 1920, height: 1080, fps: 30, sampleRate: 48000, background: '#000000' } },
  { id: '1080p25', label: 'HD 1080p · 25 fps', settings: { width: 1920, height: 1080, fps: 25, sampleRate: 48000, background: '#000000' } },
  { id: '1080p24', label: 'HD 1080p · 24 fps', settings: { width: 1920, height: 1080, fps: 24, sampleRate: 48000, background: '#000000' } },
  { id: '1080p60', label: 'HD 1080p · 60 fps', settings: { width: 1920, height: 1080, fps: 60, sampleRate: 48000, background: '#000000' } },
  { id: '2160p30', label: '4K UHD · 30 fps', settings: { width: 3840, height: 2160, fps: 30, sampleRate: 48000, background: '#000000' } },
  { id: '720p30', label: 'HD 720p · 30 fps', settings: { width: 1280, height: 720, fps: 30, sampleRate: 48000, background: '#000000' } },
  { id: 'vertical', label: 'Vertical 9:16 · 1080×1920 · 30 fps', settings: { width: 1080, height: 1920, fps: 30, sampleRate: 48000, background: '#000000' } },
  { id: 'square', label: 'Square 1:1 · 1080×1080 · 30 fps', settings: { width: 1080, height: 1080, fps: 30, sampleRate: 48000, background: '#000000' } },
  { id: 'portrait45', label: 'Portrait 4:5 · 1080×1350 · 30 fps', settings: { width: 1080, height: 1350, fps: 30, sampleRate: 48000, background: '#000000' } },
];

/* ------------------------------------------------------------- factories */

export function defaultTransform(): Transform {
  return { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 };
}

export function defaultTextStyle(height = 1080): TextStyle {
  return {
    fontFamily: 'Inter, "Helvetica Neue", Arial, sans-serif',
    fontSize: Math.round(height * 0.074),
    fontWeight: 700,
    italic: false,
    color: '#ffffff',
    align: 'center',
    lineHeight: 1.15,
    letterSpacing: 0,
    strokeColor: '#000000',
    strokeWidth: 0,
    background: null,
    backgroundPadding: Math.round(height * 0.015),
    shadow: true,
  };
}

export function createTrack(kind: TrackKind, index: number): Track {
  return {
    id: uid(kind === 'video' ? 'v' : 'a'),
    kind,
    name: `${kind === 'video' ? 'V' : 'A'}${index + 1}`,
    locked: false,
    hidden: false,
    muted: false,
    solo: false,
    height: kind === 'video' ? 46 : 46,
    targeted: index === 0,
  };
}

export function createSequence(name: string, settings: SequenceSettings, videoTracks = 3, audioTracks = 3): Sequence {
  const tracks: Track[] = [];
  for (let i = 0; i < videoTracks; i++) tracks.push(createTrack('video', i));
  for (let i = 0; i < audioTracks; i++) tracks.push(createTrack('audio', i));
  return {
    id: uid('seq'),
    name,
    settings: { ...settings },
    tracks,
    clips: [],
    transitions: [],
    markers: [],
    playhead: 0,
  };
}

export function defaultProjectSettings(seqSettings: SequenceSettings = SEQUENCE_PRESETS[0].settings): ProjectSettings {
  return {
    autosave: { enabled: true, intervalMinutes: 5, keepVersions: 10, saveProjectFile: true },
    defaultSequence: { ...seqSettings },
    notes: '',
  };
}

/** Project settings with defaults filled in (older projects have none). */
export function projectSettings(project: Project): ProjectSettings {
  const d = defaultProjectSettings(getActiveSequence(project)?.settings);
  const s = project.settings;
  if (!s) return d;
  return {
    autosave: { ...d.autosave, ...s.autosave },
    defaultSequence: { ...d.defaultSequence, ...s.defaultSequence },
    notes: s.notes ?? '',
  };
}

export function createProject(name: string, settings: SequenceSettings = SEQUENCE_PRESETS[0].settings): Project {
  const seq = createSequence('Sequence 01', settings);
  const now = Date.now();
  return {
    version: 1,
    id: uid('prj'),
    name,
    createdAt: now,
    updatedAt: now,
    media: [],
    sequences: [seq],
    activeSequenceId: seq.id,
    settings: defaultProjectSettings(settings),
  };
}

/** Next free "Sequence NN" name. */
export function nextSequenceName(project: Project): string {
  const used = new Set(project.sequences.map((s) => s.name));
  for (let i = project.sequences.length + 1; i < 10_000; i++) {
    const name = `Sequence ${String(i).padStart(2, '0')}`;
    if (!used.has(name)) return name;
  }
  return `Sequence ${Date.now()}`;
}

export function mediaFromProbe(probe: ProbeResult): MediaItem {
  return {
    id: uid('m'),
    path: probe.path,
    name: probe.name,
    kind: probe.kind,
    duration: probe.kind === 'image' ? DEFAULT_IMAGE_DURATION : probe.duration,
    width: probe.width,
    height: probe.height,
    fps: probe.fps,
    hasVideo: probe.hasVideo,
    hasAudio: probe.hasAudio,
    videoCodec: probe.videoCodec,
    audioCodec: probe.audioCodec,
    size: probe.size,
    previewable: probe.previewable,
  };
}

export function createTextClip(trackId: string, start: Seconds, seq: Sequence, text = 'Title'): TextClip {
  return {
    id: uid('t'),
    type: 'text',
    trackId,
    start,
    duration: DEFAULT_GRAPHIC_DURATION,
    name: text.split('\n')[0].slice(0, 32) || 'Text',
    fadeIn: 0,
    fadeOut: 0,
    text,
    style: defaultTextStyle(seq.settings.height),
    transform: defaultTransform(),
  };
}

export function createShapeClip(
  trackId: string,
  start: Seconds,
  seq: Sequence,
  shape: 'rect' | 'ellipse',
  size?: { width: number; height: number; x?: number; y?: number },
): ShapeClip {
  const { width: W, height: H } = seq.settings;
  return {
    id: uid('s'),
    type: 'shape',
    trackId,
    start,
    duration: DEFAULT_GRAPHIC_DURATION,
    name: shape === 'rect' ? 'Rectangle' : 'Ellipse',
    fadeIn: 0,
    fadeOut: 0,
    shape,
    width: size?.width ?? Math.round(W * 0.3),
    height: size?.height ?? Math.round(H * 0.2),
    fill: shape === 'rect' ? '#2f6bff' : '#ff4d6d',
    strokeColor: '#ffffff',
    strokeWidth: 0,
    cornerRadius: 0,
    transform: { ...defaultTransform(), x: size?.x ?? 0, y: size?.y ?? 0 },
  };
}

/* --------------------------------------------------------------- queries */

export const clipEnd = (c: Clip): Seconds => c.start + c.duration;
export const mediaOut = (c: MediaClip): Seconds => c.in + c.duration * c.speed;

export function getActiveSequence(project: Project): Sequence {
  return project.sequences.find((s) => s.id === project.activeSequenceId) ?? project.sequences[0];
}

export function videoTracks(seq: Sequence): Track[] {
  return seq.tracks.filter((t) => t.kind === 'video');
}
export function audioTracks(seq: Sequence): Track[] {
  return seq.tracks.filter((t) => t.kind === 'audio');
}

export function trackById(seq: Sequence, id: string): Track | undefined {
  return seq.tracks.find((t) => t.id === id);
}

export function clipsOnTrack(seq: Sequence, trackId: string): Clip[] {
  return seq.clips.filter((c) => c.trackId === trackId).sort((a, b) => a.start - b.start);
}

export function sequenceDuration(seq: Sequence): Seconds {
  let end = 0;
  for (const c of seq.clips) end = Math.max(end, clipEnd(c));
  return end;
}

export function linkedClips(seq: Sequence, clip: Clip): Clip[] {
  if (!clip.linkId) return [clip];
  return seq.clips.filter((c) => c.linkId === clip.linkId);
}

/** Expand a set of clip ids with their linked partners. */
export function withLinked(seq: Sequence, ids: Iterable<string>): Set<string> {
  const out = new Set<string>();
  for (const id of ids) {
    const c = seq.clips.find((x) => x.id === id);
    if (!c) continue;
    for (const l of linkedClips(seq, c)) out.add(l.id);
  }
  return out;
}

/** All edit points (clip starts and ends) on the given tracks, sorted & de-duplicated. */
export function editPoints(seq: Sequence, trackIds?: string[]): Seconds[] {
  const set = new Set<number>([0]);
  for (const c of seq.clips) {
    if (trackIds && !trackIds.includes(c.trackId)) continue;
    set.add(round4(c.start));
    set.add(round4(clipEnd(c)));
  }
  return [...set].sort((a, b) => a - b);
}

export const round4 = (n: number) => Math.round(n * 10000) / 10000;

export function transitionWindow(seq: Sequence, tr: Transition): { start: Seconds; end: Seconds; cut: Seconds } | null {
  const a = seq.clips.find((c) => c.id === tr.clipAId);
  if (!a) return null;
  const cut = clipEnd(a);
  return { start: cut - tr.duration / 2, end: cut + tr.duration / 2, cut };
}

/* ---------------------------------------------------- preview resolution */

export interface TransitionRole {
  transition: Transition;
  /** 'A' = outgoing clip, 'B' = incoming clip. */
  role: 'A' | 'B';
  /** 0 → 1 across the transition window. */
  progress: number;
}

export interface LayerAt {
  clip: Clip;
  track: Track;
  /** Index among video tracks (0 = V1 = bottom). */
  trackIndex: number;
  /** Time inside the media (media clips only), clamped to the media range. */
  mediaTime: Seconds;
  /** Fade multiplier (clip fade in/out), 0..1. Transform opacity is applied separately. */
  fade: number;
  transition?: TransitionRole;
}

/**
 * Resolve what is visible at time `t`, bottom track first. Clips inside a transition window appear even slightly
 * before their start / after their end (they use media handles, or hold the edge frame when no handle exists).
 */
export function layersAt(seq: Sequence, media: Map<string, MediaItem>, t: Seconds): LayerAt[] {
  const out: LayerAt[] = [];
  const vts = videoTracks(seq);
  vts.forEach((track, trackIndex) => {
    if (track.hidden) return;
    const clips = clipsOnTrack(seq, track.id);
    for (const clip of clips) {
      if (clip.disabled) continue;
      const end = clipEnd(clip);
      let role: TransitionRole | undefined;
      const outTr = seq.transitions.find((x) => x.clipAId === clip.id && x.trackId === track.id);
      const inTr = seq.transitions.find((x) => x.clipBId === clip.id && x.trackId === track.id);
      let visStart = clip.start;
      let visEnd = end;
      if (inTr) visStart = clip.start - inTr.duration / 2;
      if (outTr) visEnd = end + outTr.duration / 2;
      if (t < visStart - EPS || t >= visEnd - EPS) continue;
      if (inTr && t < clip.start + inTr.duration / 2) {
        role = { transition: inTr, role: 'B', progress: clamp01((t - visStart) / inTr.duration) };
      } else if (outTr && t >= end - outTr.duration / 2) {
        role = { transition: outTr, role: 'A', progress: clamp01((t - (end - outTr.duration / 2)) / outTr.duration) };
      }
      let mediaTime = 0;
      if (clip.type === 'media') {
        const m = media.get(clip.mediaId);
        const mDur = m && m.kind !== 'image' ? m.duration : Number.POSITIVE_INFINITY;
        mediaTime = clamp(clip.in + (t - clip.start) * clip.speed, 0, Math.max(0, mDur - 1 / 120));
      }
      out.push({ clip, track, trackIndex, mediaTime, fade: fadeFactor(clip, t), transition: role });
    }
  });
  return out;
}

/** Audio clips that should be heard at time t, with their gain (volume × fades × solo/mute). */
export function audioAt(seq: Sequence, media: Map<string, MediaItem>, t: Seconds): { clip: MediaClip; track: Track; mediaTime: Seconds; gain: number }[] {
  const ats = audioTracks(seq);
  const anySolo = ats.some((x) => x.solo);
  const out: { clip: MediaClip; track: Track; mediaTime: Seconds; gain: number }[] = [];
  for (const track of ats) {
    if (track.muted || (anySolo && !track.solo)) continue;
    for (const clip of clipsOnTrack(seq, track.id)) {
      if (clip.type !== 'media' || clip.disabled) continue;
      const outTr = seq.transitions.find((x) => x.clipAId === clip.id);
      const inTr = seq.transitions.find((x) => x.clipBId === clip.id);
      const visStart = clip.start - (inTr ? inTr.duration / 2 : 0);
      const visEnd = clipEnd(clip) + (outTr ? outTr.duration / 2 : 0);
      if (t < visStart || t >= visEnd) continue;
      let gain = clip.volume * fadeFactor(clip, t);
      if (inTr && t < clip.start + inTr.duration / 2) gain *= clamp01((t - visStart) / inTr.duration);
      if (outTr && t > clipEnd(clip) - outTr.duration / 2) gain *= 1 - clamp01((t - (clipEnd(clip) - outTr.duration / 2)) / outTr.duration);
      const m = media.get(clip.mediaId);
      const mDur = m?.duration ?? Number.POSITIVE_INFINITY;
      out.push({ clip, track, mediaTime: clamp(clip.in + (t - clip.start) * clip.speed, 0, mDur), gain });
    }
  }
  return out;
}

export function fadeFactor(clip: Clip, t: Seconds): number {
  let f = 1;
  if (clip.fadeIn > 0) f = Math.min(f, clamp01((t - clip.start) / clip.fadeIn));
  if (clip.fadeOut > 0) f = Math.min(f, clamp01((clipEnd(clip) - t) / clip.fadeOut));
  return f;
}

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export const clamp01 = (v: number) => clamp(v, 0, 1);
