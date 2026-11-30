/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
/**
 * Sequence → one ffmpeg invocation (inputs + -filter_complex). Pure TS (no DOM/Node), unit-tested.
 *
 * Model (see docs/research/ffmpeg-engine.md §5, tested end to end):
 *  - A base canvas `color=…:d=END` defines size, fps and length; video tracks are overlaid V1 → Vn.
 *  - Every clip gets its own input with input-side seeking (`-ss IN -t DUR -i file`), which is frame-accurate and fast.
 *  - Clips joined by transitions form a chain: each clip becomes a full-frame transparent RGBA "plate" (fit, scale,
 *    rotation, position baked in), plates are joined with `xfade`, and the chain is overlaid at its start time.
 *    Transitions are centred on the cut and use media handles; missing handles hold the edge frame (tpad clone).
 *  - Clips without transitions are overlaid directly (cheaper) with the same transform maths.
 *  - Text/shape clips are full-frame PNGs rendered by the app (graphics.ts) — no drawtext/freetype needed.
 *  - Audio: each audio clip → atrim/atempo/volume/afade(+crossfade ramps)/adelay, mixed over a silent bed with
 *    `amix normalize=0 duration=first` so the audio is exactly the timeline length.
 */
import { clipEnd, clipsOnTrack, round4, videoTracks, audioTracks } from './model';
import type { Clip, MediaClip, MediaItem, Seconds, Sequence, Transition, TransitionType } from './types';

export interface ExportGraphOptions {
  /** Export range on the timeline (defaults to 0 … sequence end). */
  rangeStart?: Seconds;
  rangeEnd?: Seconds;
  /** Output frame size (defaults to the sequence size). Rendering happens at sequence size, then scales. */
  outWidth?: number;
  outHeight?: number;
  /** ffmpeg major version: below 7 lacks the cover, reveal and zoomin xfade transitions. */
  ffmpegMajor?: number;
  /** Include audio (false = video only). */
  includeAudio?: boolean;
  /** Include video (false = audio only, e.g. MP3 export). */
  includeVideo?: boolean;
}

export interface ExportGraph {
  /** Input arguments (`-ss … -t … -i …` groups), to be placed before -filter_complex. */
  inputArgs: string[];
  filterComplex: string;
  /** Output labels to -map. Null when that kind is not included. */
  videoLabel: string | null;
  audioLabel: string | null;
  duration: Seconds;
  width: number;
  height: number;
  fps: number;
  warnings: string[];
}

/** Paths of rendered PNGs for text/shape clips, keyed by clip id. */
export type GraphicsPaths = Map<string, string>;

const XFADE: Record<Exclude<TransitionType, 'audioCrossfade'>, string> = {
  dissolve: 'fade',
  dipBlack: 'fadeblack',
  dipWhite: 'fadewhite',
  wipeLeft: 'wipeleft',
  wipeRight: 'wiperight',
  wipeUp: 'wipeup',
  wipeDown: 'wipedown',
  slideLeft: 'coverleft',
  slideRight: 'coverright',
  pushLeft: 'slideleft',
  pushRight: 'slideright',
  circleOpen: 'circleopen',
  circleClose: 'circleclose',
  zoomIn: 'zoomin',
};

/** Fallbacks for ffmpeg < 7 builds (e.g. ffmpeg-static 6.1). */
const XFADE_LEGACY: Record<string, string> = {
  coverleft: 'slideleft',
  coverright: 'slideright',
  zoomin: 'fade',
};

export function xfadeName(type: TransitionType, ffmpegMajor = 99): string {
  const name = type === 'audioCrossfade' ? 'fade' : XFADE[type] ?? 'fade';
  return ffmpegMajor < 7 ? XFADE_LEGACY[name] ?? name : name;
}

/** Number formatting for filter args: fixed decimals, never exponent notation. */
export const n = (v: number, digits = 6): string => {
  if (!Number.isFinite(v)) return '0';
  const s = Math.max(-1e15, Math.min(1e15, v)).toFixed(digits);
  return s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') || '0' : s;
};

const even = (v: number) => Math.max(2, Math.round(v / 2) * 2);

/** "#rrggbb" → "0xRRGGBB" for ffmpeg colour options. */
export function ffColor(hex: string | null | undefined, fallback = '0x000000'): string {
  if (!hex) return fallback;
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  return m ? `0x${m[1].toUpperCase()}` : fallback;
}

interface Segment {
  clip: Clip;
  /** Timeline window this segment covers, including transition overlaps. */
  visStart: Seconds;
  visEnd: Seconds;
  inTr?: Transition;
  outTr?: Transition;
}

/** Group clips on one track into chains of transition-joined clips (in time order). */
export function trackChains(seq: Sequence, trackId: string): Segment[][] {
  const clips = clipsOnTrack(seq, trackId).filter((c) => !c.disabled);
  const chains: Segment[][] = [];
  let current: Segment[] = [];
  for (const clip of clips) {
    const inTr = seq.transitions.find((t) => t.clipBId === clip.id && t.trackId === trackId);
    const outTr = seq.transitions.find((t) => t.clipAId === clip.id && t.trackId === trackId);
    const seg: Segment = {
      clip,
      visStart: clip.start - (inTr ? inTr.duration / 2 : 0),
      visEnd: clipEnd(clip) + (outTr ? outTr.duration / 2 : 0),
      inTr,
      outTr,
    };
    const prev = current[current.length - 1];
    if (prev && inTr && prev.outTr && prev.outTr.id === inTr.id) current.push(seg);
    else {
      if (current.length) chains.push(current);
      current = [seg];
    }
  }
  if (current.length) chains.push(current);
  return chains;
}

interface Builder {
  inputs: string[];
  filters: string[];
  inputCount: number;
  label: number;
  warnings: string[];
}

function newLabel(b: Builder, prefix: string): string {
  b.label += 1;
  return `${prefix}${b.label}`;
}

function addInput(b: Builder, args: string[]): number {
  b.inputs.push(...args);
  return b.inputCount++;
}

/** atempo only accepts 0.5–2 (older builds) → chain factors. */
function atempoChain(speed: number): string[] {
  const out: string[] = [];
  let s = speed;
  while (s > 2) {
    out.push('atempo=2');
    s /= 2;
  }
  while (s < 0.5) {
    out.push('atempo=0.5');
    s /= 0.5;
  }
  if (Math.abs(s - 1) > 1e-6) out.push(`atempo=${n(s)}`);
  return out;
}

/**
 * Scale expression implementing ARCHITECTURE rule 6 (fit/fill/none, then × transform.scale).
 * Uses iw/ih so rotated phone footage (auto-rotated by ffmpeg) is handled without probing.
 */
function scaleFilter(fit: MediaClip['fit'], scale: number, W: number, H: number): string {
  const s = Math.max(0.001, scale);
  const factor = fit === 'fill' ? `max(${W}/iw\\,${H}/ih)` : fit === 'none' ? '1' : `min(${W}/iw\\,${H}/ih)`;
  return `scale=w='max(2\\,trunc(iw*${factor}*${n(s)}/2)*2)':h='max(2\\,trunc(ih*${factor}*${n(s)}/2)*2)':flags=bicubic`;
}

function rotateFilter(deg: number): string | null {
  if (Math.abs(deg % 360) < 1e-6) return null;
  const rad = n((deg * Math.PI) / 180, 8);
  return `rotate=a=${rad}:ow='rotw(${rad})':oh='roth(${rad})':c=none`;
}

/**
 * Build the per-clip visual stream (without timeline placement). Returns the label and whether it is a full-frame
 * plate (needed for xfade) or a free-size layer that must be overlaid at an offset.
 */
function visualClipStream(
  b: Builder,
  seg: Segment,
  seq: Sequence,
  media: Map<string, MediaItem>,
  graphics: GraphicsPaths,
  asPlate: boolean,
): { label: string; x: number; y: number; plate: boolean } | null {
  const { width: W, height: H, fps } = seq.settings;
  const clip = seg.clip;
  const segDur = seg.visEnd - seg.visStart;
  const pre = clip.start - seg.visStart; // timeline seconds before clip start (transition handle)
  const post = seg.visEnd - clipEnd(clip);
  const chain: string[] = [];
  let idx: number;
  let x = 0;
  let y = 0;
  let isPlate = false;

  if (clip.type === 'media') {
    const m = media.get(clip.mediaId);
    if (!m) {
      b.warnings.push(`Missing media for clip "${clip.name}" — skipped.`);
      return null;
    }
    if (m.kind === 'image') {
      idx = addInput(b, ['-loop', '1', '-framerate', n(fps), '-t', n(segDur), '-i', m.path]);
      chain.push(`[${idx}:v]setpts=PTS-STARTPTS`, `fps=${n(fps)}`);
    } else {
      const speed = clip.speed || 1;
      const wantIn = clip.in - pre * speed;
      const srcIn = Math.max(0, wantIn);
      const missingPre = Math.max(0, -wantIn) / speed; // timeline seconds to hold the first frame
      const wantOut = clip.in + (clip.duration + post) * speed;
      const srcOut = Math.min(m.duration, wantOut);
      const missingPost = Math.max(0, wantOut - m.duration) / speed;
      const srcDur = Math.max(1 / fps, srcOut - srcIn);
      idx = addInput(b, ['-ss', n(srcIn), '-t', n(srcDur), '-i', m.path]);
      chain.push(`[${idx}:v]setpts=PTS-STARTPTS`);
      if (Math.abs(speed - 1) > 1e-6) chain.push(`setpts=PTS/${n(speed)}`);
      chain.push(`fps=${n(fps)}`);
      if (missingPre > 1e-4 || missingPost > 1e-4) {
        chain.push(`tpad=start_mode=clone:start_duration=${n(missingPre)}:stop_mode=clone:stop_duration=${n(missingPost)}`);
      }
    }
    chain.push(scaleFilter(clip.fit, clip.transform.scale, W, H), 'setsar=1', 'format=rgba');
    const rot = rotateFilter(clip.transform.rotation);
    if (rot) chain.push(rot);
    x = clip.transform.x;
    y = clip.transform.y;
  } else {
    const png = graphics.get(clip.id);
    if (!png) {
      b.warnings.push(`Graphic "${clip.name}" was not rendered — skipped.`);
      return null;
    }
    idx = addInput(b, ['-loop', '1', '-framerate', n(fps), '-t', n(segDur), '-i', png]);
    chain.push(`[${idx}:v]setpts=PTS-STARTPTS`, `fps=${n(fps)}`, 'format=rgba');
    isPlate = true; // graphics are rendered full-frame with transform baked in
  }

  // constant opacity + clip fades (times relative to the segment start)
  const opacity = clip.transform.opacity;
  if (opacity < 0.999) chain.push(`colorchannelmixer=aa=${n(Math.max(0, opacity), 4)}`);
  if (clip.fadeIn > 0) chain.push(`fade=t=in:st=${n(pre)}:d=${n(clip.fadeIn)}:alpha=1`);
  if (clip.fadeOut > 0) chain.push(`fade=t=out:st=${n(pre + clip.duration - clip.fadeOut)}:d=${n(clip.fadeOut)}:alpha=1`);
  chain.push(`trim=duration=${n(segDur)}`);

  const layer = newLabel(b, 'l');
  b.filters.push(`${chain.join(',')}[${layer}]`);

  if (isPlate || !asPlate) return { label: layer, x, y, plate: isPlate };

  // Composite onto a transparent full-frame canvas so xfade gets same-size inputs.
  const canvas = newLabel(b, 'cv');
  b.filters.push(`color=c=black@0:s=${W}x${H}:r=${n(fps)}:d=${n(segDur)},format=rgba[${canvas}]`);
  const plate = newLabel(b, 'p');
  b.filters.push(
    `[${canvas}][${layer}]overlay=x='(W-w)/2+${n(x, 3)}':y='(H-h)/2+${n(y, 3)}':format=auto:eof_action=pass,format=rgba,trim=duration=${n(segDur)}[${plate}]`,
  );
  return { label: plate, x: 0, y: 0, plate: true };
}

/** Build the export graph for a sequence. */
export function buildExportGraph(
  seq: Sequence,
  media: Map<string, MediaItem>,
  graphics: GraphicsPaths,
  opts: ExportGraphOptions = {},
): ExportGraph {
  const { width: W, height: H, fps } = seq.settings;
  const includeVideo = opts.includeVideo ?? true;
  const includeAudio = opts.includeAudio ?? true;
  const seqEnd = seq.clips.reduce((m, c) => Math.max(m, clipEnd(c)), 0);
  const rangeStart = Math.max(0, opts.rangeStart ?? 0);
  const rangeEnd = Math.max(rangeStart + 1 / fps, opts.rangeEnd ?? seqEnd);
  const end = round4(rangeEnd);
  const b: Builder = { inputs: [], filters: [], inputCount: 0, label: 0, warnings: [] };
  const overlaps = (a: Seconds, z: Seconds) => z > rangeStart + 1e-6 && a < rangeEnd - 1e-6;

  let videoLabel: string | null = null;
  if (includeVideo) {
    b.filters.push(`color=c=${ffColor(seq.settings.background)}:s=${W}x${H}:r=${n(fps)}:d=${n(end)},format=yuv420p[base]`);
    let comp = 'base';
    for (const track of videoTracks(seq)) {
      if (track.hidden) continue;
      for (const chain of trackChains(seq, track.id)) {
        const chainStart = chain[0].visStart;
        const chainEnd = chain[chain.length - 1].visEnd;
        if (!overlaps(chainStart, chainEnd)) continue;
        let stream: { label: string; x: number; y: number; plate: boolean } | null = null;
        if (chain.length === 1) {
          stream = visualClipStream(b, chain[0], seq, media, graphics, false);
        } else {
          let acc: string | null = null;
          let accLen = 0;
          for (let i = 0; i < chain.length; i++) {
            const seg = chain[i];
            const s = visualClipStream(b, seg, seq, media, graphics, true);
            if (!s) {
              acc = null;
              break;
            }
            const segLen = seg.visEnd - seg.visStart;
            if (acc === null) {
              acc = s.label;
              accLen = segLen;
              continue;
            }
            const tr = seg.inTr!;
            const offset = accLen - tr.duration;
            const out = newLabel(b, 'x');
            b.filters.push(
              `[${acc}][${s.label}]xfade=transition=${xfadeName(tr.type, opts.ffmpegMajor)}:duration=${n(tr.duration)}:offset=${n(offset)}[${out}]`,
            );
            acc = out;
            accLen = offset + segLen;
          }
          if (acc) stream = { label: acc, x: 0, y: 0, plate: true };
          else b.warnings.push(`A transition chain on ${track.name} could not be built and was skipped.`);
        }
        if (!stream) continue;
        const placed = newLabel(b, 'pl');
        b.filters.push(`[${stream.label}]setpts=PTS-STARTPTS+${n(chainStart)}/TB[${placed}]`);
        const next = newLabel(b, 'c');
        const pos = stream.plate
          ? 'x=0:y=0'
          : `x='(W-w)/2+${n(stream.x, 3)}':y='(H-h)/2+${n(stream.y, 3)}'`;
        b.filters.push(
          `[${comp}][${placed}]overlay=${pos}:eof_action=pass:enable='between(t,${n(chainStart)},${n(chainEnd)})'[${next}]`,
        );
        comp = next;
      }
    }
    const outW = even(opts.outWidth ?? W);
    const outH = even(opts.outHeight ?? H);
    const tail: string[] = [];
    if (rangeStart > 0) tail.push(`trim=start=${n(rangeStart)}:end=${n(end)}`, 'setpts=PTS-STARTPTS');
    if (outW !== W || outH !== H) tail.push(`scale=${outW}:${outH}:flags=lanczos`);
    tail.push('format=yuv420p');
    b.filters.push(`[${comp}]${tail.join(',')}[vout]`);
    videoLabel = '[vout]';
  }

  let audioLabel: string | null = null;
  if (includeAudio) {
    const ats = audioTracks(seq);
    const anySolo = ats.some((t) => t.solo);
    const mixInputs: string[] = [];
    b.filters.push(`anullsrc=r=48000:cl=stereo,atrim=duration=${n(end)}[abase]`);
    mixInputs.push('abase');
    for (const track of ats) {
      if (track.muted || (anySolo && !track.solo)) continue;
      for (const clip of clipsOnTrack(seq, track.id)) {
        if (clip.type !== 'media' || clip.disabled) continue;
        const m = media.get(clip.mediaId);
        if (!m || !m.hasAudio) continue;
        const inTr = seq.transitions.find((t) => t.clipBId === clip.id && t.trackId === track.id);
        const outTr = seq.transitions.find((t) => t.clipAId === clip.id && t.trackId === track.id);
        const speed = clip.speed || 1;
        const preWanted = inTr ? inTr.duration / 2 : 0;
        const pre = Math.min(preWanted, clip.in / speed); // audio can't hold a frame: use what exists
        const postWanted = outTr ? outTr.duration / 2 : 0;
        const post = Math.min(postWanted, Math.max(0, (m.duration - (clip.in + clip.duration * speed)) / speed));
        const visStart = clip.start - pre;
        const visEnd = clipEnd(clip) + post;
        if (!overlaps(visStart, visEnd)) continue;
        const srcIn = clip.in - pre * speed;
        const srcDur = (visEnd - visStart) * speed;
        const idx = addInput(b, ['-ss', n(srcIn), '-t', n(srcDur), '-i', m.path]);
        const segDur = visEnd - visStart;
        const f: string[] = [`[${idx}:a]asetpts=PTS-STARTPTS`, ...atempoChain(speed)];
        f.push('aresample=48000', 'aformat=sample_fmts=fltp:channel_layouts=stereo');
        if (Math.abs(clip.volume - 1) > 1e-4) f.push(`volume=${n(clip.volume, 4)}`);
        // crossfade ramps (centred on the cut) and clip fades
        if (inTr) f.push(`afade=t=in:st=0:d=${n(Math.max(0.001, pre + preWanted))}`);
        else if (clip.fadeIn > 0) f.push(`afade=t=in:st=0:d=${n(clip.fadeIn)}`);
        if (outTr) f.push(`afade=t=out:st=${n(segDur - post - postWanted)}:d=${n(Math.max(0.001, post + postWanted))}`);
        else if (clip.fadeOut > 0) f.push(`afade=t=out:st=${n(segDur - clip.fadeOut)}:d=${n(clip.fadeOut)}`);
        f.push(`atrim=duration=${n(segDur)}`, `adelay=delays=${Math.round(visStart * 1000)}:all=1`);
        const lbl = newLabel(b, 'a');
        b.filters.push(`${f.join(',')}[${lbl}]`);
        mixInputs.push(lbl);
      }
    }
    const mixed = mixInputs.length > 1 ? 'amixed' : 'abase';
    if (mixInputs.length > 1) {
      b.filters.push(
        `${mixInputs.map((l) => `[${l}]`).join('')}amix=inputs=${mixInputs.length}:normalize=0:duration=first:dropout_transition=0,alimiter=limit=0.98:level=disabled[amixed]`,
      );
    }
    const tail = rangeStart > 0 ? `atrim=start=${n(rangeStart)}:end=${n(end)},asetpts=PTS-STARTPTS` : 'anull';
    b.filters.push(`[${mixed}]${tail}[aout]`);
    audioLabel = '[aout]';
  }

  return {
    inputArgs: b.inputs,
    filterComplex: b.filters.join(';\n'),
    videoLabel,
    audioLabel,
    duration: round4(end - rangeStart),
    width: even(opts.outWidth ?? W),
    height: even(opts.outHeight ?? H),
    fps,
    warnings: b.warnings,
  };
}
