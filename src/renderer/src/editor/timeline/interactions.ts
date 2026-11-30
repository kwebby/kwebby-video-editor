/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
/**
 * Pointer and drag-and-drop behaviour of the timeline, per tool (Selection, Track Select Forward, Ripple, Razor,
 * Slip, Hand, Zoom). Editing semantics come from @shared/ops; this file only turns pointer input into op calls.
 */
import { useEffect, useRef } from 'react';
import {
  addTransitionAt,
  clipsFrom,
  moveClipsBy,
  placeMedia,
  razorAt,
  razorClip,
  setFade,
  setTransitionDuration,
  slipClip,
  trimClip,
} from '@shared/ops';
import {
  DEFAULT_GRAPHIC_DURATION,
  DEFAULT_TRANSITION_DURATION,
  EPS,
  audioTracks,
  clipEnd,
  clipsOnTrack,
  linkedClips,
  mediaOut,
  transitionWindow,
  videoTracks,
  withLinked,
} from '@shared/model';
import { toTimecode } from '@shared/time';
import type { Clip, MediaItem, Seconds, Sequence, Track, TransitionType } from '@shared/types';
import { useApp } from '../../app-store';
import { importMedia } from '../project-actions';
import { addGraphicPreset } from '../panels/ProjectPanel';
import { getSequence, useEditor } from '../store';
import { dragSession, gestureApply } from './gesture';
import {
  HEADER_W,
  MEDIA_DND,
  RULER_H,
  SNAP_PX,
  TRANSITION_DND,
  buildSnapPoints,
  clipKindClass,
  computeLayout,
  findSnap,
  nearestRow,
  nearestRowOfKind,
  rowAtY,
  snapFrame,
  type Layout,
  type Row,
} from './layout';
import { useTimelineUi, type Ghost } from './tl-store';

const ui = () => useTimelineUi.getState();
const tc = (t: Seconds, fps: number) => toTimecode(t, fps);
const signed = (t: Seconds, fps: number) => `${t < -1e-6 ? '−' : '+'}${toTimecode(Math.abs(t), fps)}`;
const mediaMapOf = () => new Map(useEditor.getState().project.media.map((m) => [m.id, m]));

/* --------------------------------------------- drag source bookkeeping */

/**
 * The Project / Effects panels put the dragged id in dataTransfer, which can't be read during dragover. The data
 * can be read in dragstart, so a window listener records it to draw the drop preview.
 */
const MEDIA_LIST_DND = 'application/x-clipforge-media-list';
const SOURCE_RANGE_DND = 'application/x-clipforge-source-range';
const SOURCE_TAKE_DND = 'application/x-clipforge-source-take';
const GRAPHIC_DND = 'application/x-clipforge-graphic';

interface DropExtras {
  /** In/out from the Source monitor drag (overrides the media marks). */
  range: { in: Seconds; out: Seconds } | null;
  /** "Drag video only" / "drag audio only" from the Source monitor. */
  take: 'video' | 'audio' | null;
}

const dndState: { mediaIds: string[] | null; transition: string | null; graphic: string | null } & DropExtras = {
  mediaIds: null,
  transition: null,
  graphic: null,
  range: null,
  take: null,
};

function readExtras(dt: DataTransfer): DropExtras {
  let range: DropExtras['range'] = null;
  try {
    const r = JSON.parse(dt.getData(SOURCE_RANGE_DND) || 'null') as { in?: number; out?: number } | null;
    if (r && typeof r.in === 'number' && typeof r.out === 'number' && r.out > r.in) range = { in: r.in, out: r.out };
  } catch {
    range = null;
  }
  const t = dt.getData(SOURCE_TAKE_DND);
  return { range, take: t === 'video' || t === 'audio' ? t : null };
}

function readMediaIds(dt: DataTransfer): string[] {
  try {
    const list = JSON.parse(dt.getData(MEDIA_LIST_DND) || 'null') as unknown;
    if (Array.isArray(list) && list.length) return list.filter((x): x is string => typeof x === 'string');
  } catch {
    /* fall through */
  }
  const m = dt.getData(MEDIA_DND);
  return m ? m.split(/[\n,]/).map((x) => x.trim()).filter(Boolean) : [];
}

export function useDragSourceCapture(): void {
  useEffect(() => {
    const onStart = (e: DragEvent) => {
      const dt = e.dataTransfer;
      if (!dt) return;
      try {
        const ids = readMediaIds(dt);
        dndState.mediaIds = ids.length ? ids : null;
        dndState.transition = dt.getData(TRANSITION_DND) || null;
        dndState.graphic = dt.getData(GRAPHIC_DND) || null;
        Object.assign(dndState, readExtras(dt));
      } catch {
        dndState.mediaIds = null;
        dndState.transition = null;
        dndState.graphic = null;
        dndState.range = null;
        dndState.take = null;
      }
    };
    const onEnd = () => {
      dndState.mediaIds = null;
      dndState.transition = null;
      dndState.graphic = null;
      dndState.range = null;
      dndState.take = null;
      ui().set({ ghosts: null, snapAt: null, dropCut: null, tip: null });
    };
    window.addEventListener('dragstart', onStart);
    window.addEventListener('dragend', onEnd);
    window.addEventListener('drop', onEnd);
    return () => {
      window.removeEventListener('dragstart', onStart);
      window.removeEventListener('dragend', onEnd);
      window.removeEventListener('drop', onEnd);
    };
  }, []);
}

/* -------------------------------------------------------- drop planning */

interface DropTracks {
  video?: Track;
  audio?: Track;
}

/**
 * Where a media item lands when dropped on `row`: video on the row (audio on the audio track with the same index,
 * else the first unlocked one); audio-only items on a video track go to A1; video-only items on audio are refused.
 */
export function dropTracksFor(seq: Sequence, item: MediaItem, row: Row): DropTracks | null {
  const vts = videoTracks(seq);
  const ats = audioTracks(seq);
  const open = (t: Track | undefined) => (t && !t.locked ? t : undefined);
  const hasV = item.hasVideo || item.kind === 'image';
  const hasA = item.hasAudio;
  if (row.track.kind === 'video') {
    if (hasV) {
      const video = open(row.track);
      if (!video) return null;
      const audio = hasA ? (open(ats[row.kindIndex]) ?? ats.find((t) => !t.locked)) : undefined;
      return { video, audio };
    }
    const audio = ats.find((t) => !t.locked);
    return audio ? { audio } : null;
  }
  if (!hasA) return null;
  const audio = open(row.track);
  if (!audio) return null;
  const video = hasV ? (open(vts[row.kindIndex]) ?? vts.find((t) => !t.locked)) : undefined;
  return { video, audio };
}

function sourceRange(m: MediaItem, fps: number, override?: { in: Seconds; out: Seconds } | null): { in: Seconds; out: Seconds; duration: Seconds } {
  const markIn = override ? override.in : m.markIn;
  const markOut = override ? override.out : m.markOut;
  const srcIn = m.kind === 'image' ? 0 : Math.max(0, Math.min(markIn ?? 0, m.duration));
  const srcOut = m.kind === 'image' ? m.duration : Math.min(m.duration, markOut !== undefined && markOut > srcIn ? markOut : m.duration);
  return { in: srcIn, out: srcOut, duration: Math.max(1 / fps, srcOut - srcIn) };
}

/** Apply the Source monitor's "video only" / "audio only" drag to the destination tracks. */
function takeFilter<T extends { video?: Track | null; audio?: Track | null }>(dest: T | null, take: DropExtras['take']): T | null {
  if (!dest || !take) return dest;
  const out = { ...dest, video: take === 'audio' ? null : dest.video, audio: take === 'video' ? null : dest.audio };
  return out.video || out.audio ? out : null;
}

function placeAll(seq: Sequence, items: MediaItem[], at: Seconds, trackId: string, mode: 'insert' | 'overwrite', extras?: DropExtras): string[] {
  const layout = computeLayout(seq.tracks);
  const row = layout.byId.get(trackId);
  if (!row) return [];
  const created: string[] = [];
  let t = at;
  for (const m of items) {
    const dest = takeFilter(dropTracksFor(seq, m, row), extras?.take ?? null);
    if (!dest) continue;
    const r = sourceRange(m, seq.settings.fps, items.length === 1 ? extras?.range : null);
    const clips = placeMedia(seq, m, {
      at: t,
      in: m.kind === 'image' ? undefined : r.in,
      out: m.kind === 'image' ? undefined : r.out,
      videoTrackId: dest.video?.id ?? null,
      audioTrackId: dest.audio?.id ?? null,
      mode,
    });
    if (clips[0]) {
      t = clips[0].start + clips[0].duration;
      created.push(...clips.map((c) => c.id));
    }
  }
  return created;
}

/* ------------------------------------------------------------------ hook */

export interface InteractionEnv {
  scrollRef: React.RefObject<HTMLDivElement | null>;
  layout: Layout;
  pps: number;
  zoomTo(pps: number, anchor: { t: Seconds; x: number }): void;
}

export function useTimelineInteractions(envIn: InteractionEnv) {
  const env = useRef(envIn);
  env.current = envIn;

  /* geometry */
  const el = () => env.current.scrollRef.current!;
  const timeAt = (clientX: number): Seconds => {
    const s = el();
    const r = s.getBoundingClientRect();
    return (clientX - r.left + s.scrollLeft - HEADER_W) / env.current.pps;
  };
  const rowsY = (clientY: number): number => {
    const s = el();
    const r = s.getBoundingClientRect();
    return clientY - r.top + s.scrollTop - RULER_H;
  };
  const contentX = (clientX: number): number => {
    const s = el();
    return clientX - s.getBoundingClientRect().left + s.scrollLeft;
  };
  const snapThreshold = () => SNAP_PX / env.current.pps;
  const isLocked = (seq: Sequence, trackId: string) => seq.tracks.find((t) => t.id === trackId)?.locked ?? true;

  /* ---------------------------------------------------------- move */

  const moveDrag = (e: React.PointerEvent, grabbed: Clip, selectionIds: string[], collapseTo: string[] | null) => {
    const s = useEditor.getState();
    const seq0 = getSequence();
    const fps = seq0.settings.fps;
    const layout = env.current.layout;
    const moving = seq0.clips.filter((c) => selectionIds.includes(c.id) && !isLocked(seq0, c.trackId));
    const grabbedRow = layout.byId.get(grabbed.trackId);
    if (!moving.length || !grabbedRow) return;
    const movingSet = new Set(moving.map((c) => c.id));
    const kind = grabbedRow.track.kind;
    const rowOf = (c: Clip) => layout.byId.get(c.trackId)!;
    const same = moving.filter((c) => rowOf(c).track.kind === kind);
    const other = moving.filter((c) => rowOf(c).track.kind !== kind);
    const listOf = (k: 'video' | 'audio') => (k === 'video' ? layout.video : layout.audio);
    const sameIdx = same.map((c) => rowOf(c).kindIndex);
    const otherIdx = other.map((c) => rowOf(c).kindIndex);
    const otherKind = kind === 'video' ? 'audio' : 'video';
    const points = buildSnapPoints(seq0, s.playhead, movingSet);
    const minStart = Math.min(...moving.map((c) => c.start));
    let plan = { dt: 0, step: 0, otherStep: 0, valid: true };

    dragSession(e, {
      scrollEl: el(),
      move: (ev, d) => {
        const st = useEditor.getState();
        let dt = d.dx / env.current.pps;
        let snapAt: Seconds | null = null;
        if (st.snapping) {
          const cands: number[] = [];
          for (const c of moving) cands.push(c.start + dt, clipEnd(c) + dt);
          const hit = findSnap(points, cands, snapThreshold());
          if (hit) {
            dt += hit.offset;
            snapAt = hit.at;
          }
        }
        dt = snapFrame(Math.max(-minStart, dt), fps);
        if (snapAt !== null && !moving.some((c) => Math.abs(c.start + dt - snapAt!) < 1e-3 || Math.abs(clipEnd(c) + dt - snapAt!) < 1e-3)) snapAt = null;

        const row = nearestRowOfKind(layout, rowsY(ev.clientY), kind);
        let step = row ? row.kindIndex - grabbedRow.kindIndex : 0;
        const nSame = listOf(kind).length;
        step = Math.max(-Math.min(...sameIdx), Math.min(nSame - 1 - Math.max(...sameIdx), step));
        // linked partners of the other kind move the mirrored way (video up ⇄ audio down), when there is room
        let otherStep = step;
        if (otherIdx.length) {
          const list = listOf(otherKind);
          const fits = otherIdx.every((i) => i + otherStep >= 0 && i + otherStep < list.length && !list[i + otherStep].track.locked);
          if (!fits) otherStep = 0;
        }
        const ghosts: Ghost[] = moving.map((c) => {
          const r = rowOf(c);
          const k = r.track.kind;
          const dest = listOf(k)[r.kindIndex + (k === kind ? step : otherStep)] ?? r;
          return {
            key: c.id,
            start: c.start + dt,
            duration: c.duration,
            trackId: dest.track.id,
            kind: clipKindClass(c, k) as Ghost['kind'],
            invalid: dest.track.locked,
            label: c.id === grabbed.id ? c.name : undefined,
          };
        });
        plan = { dt, step, otherStep, valid: !ghosts.some((g) => g.invalid) };
        const lines = [signed(dt, fps)];
        if (step) lines.push(`${kind === 'video' ? 'V' : 'A'}${grabbedRow.kindIndex + step + 1}`);
        ui().set({ ghosts, ghostMode: 'move', snapAt, dragging: true, tip: { x: ev.clientX, y: ev.clientY, lines } });
      },
      end: (ev, d) => {
        ui().clearDrag();
        if (!d.moved) {
          if (collapseTo) useEditor.getState().setSelection(collapseTo);
          return;
        }
        if (!ev || !plan.valid) return;
        if (Math.abs(plan.dt) < EPS && !plan.step && !plan.otherStep) return;
        const steps = kind === 'video' ? { video: plan.step, audio: plan.otherStep } : { audio: plan.step, video: plan.otherStep };
        const ids = [...movingSet];
        let ok = true;
        useEditor.getState().edit('Move', (_p, seq) => {
          ok = moveClipsBy(seq, ids, plan.dt, steps, false);
        });
        if (!ok) useApp.getState().notify('Can’t move there (locked or missing track)', 'error');
      },
      cancel: () => ui().clearDrag(),
    });
  };

  const clipDown = (e: React.PointerEvent, clip: Clip) => {
    const s = useEditor.getState();
    const seq = getSequence();
    if (isLocked(seq, clip.trackId)) return;
    const linkedSel = s.linkedSelection && !e.altKey;
    const group = linkedSel ? [...withLinked(seq, [clip.id])] : [clip.id];
    let selection = s.selection;
    let collapse: string[] | null = null;
    if (s.tool === 'trackForward') {
      const from = clipsFrom(seq, clip.start, e.shiftKey ? clip.trackId : undefined).map((c) => c.id);
      selection = linkedSel ? [...withLinked(seq, from)] : from;
      s.setSelection(selection);
    } else if (e.shiftKey || e.metaKey || e.ctrlKey) {
      const isSel = selection.includes(clip.id);
      selection = isSel ? selection.filter((id) => !group.includes(id)) : [...new Set([...selection, ...group])];
      s.setSelection(selection);
      if (isSel) return;
    } else if (e.altKey) {
      selection = [clip.id];
      s.setSelection(selection);
    } else if (!selection.includes(clip.id)) {
      selection = group;
      s.setSelection(selection);
    } else {
      collapse = group;
      if (s.selectedTransitionId) s.setSelection(selection);
    }
    moveDrag(e, clip, selection, collapse);
  };

  /* ---------------------------------------------------------- trim */

  const trimDrag = (e: React.PointerEvent, clip: Clip, edge: 'start' | 'end', ripple: boolean) => {
    const s = useEditor.getState();
    const seq0 = getSequence();
    if (isLocked(seq0, clip.trackId)) return;
    const fps = seq0.settings.fps;
    const media = mediaMapOf();
    const includeLinked = s.linkedSelection && !e.altKey;
    const group = includeLinked ? linkedClips(seq0, clip) : [clip];
    const exclude = new Set(group.map((c) => c.id));
    const points = buildSnapPoints(seq0, s.playhead, exclude);
    const orig = edge === 'start' ? clip.start : clipEnd(clip);
    if (!s.selection.includes(clip.id)) s.setSelection(group.map((c) => c.id));
    let began = false;
    dragSession(e, {
      scrollEl: el(),
      autoScrollY: false,
      move: (ev, d) => {
        const st = useEditor.getState();
        if (!began) {
          st.beginGesture();
          began = true;
        }
        let t = orig + d.dx / env.current.pps;
        let snapAt: Seconds | null = null;
        if (st.snapping) {
          const hit = findSnap(points, [t], snapThreshold());
          if (hit) {
            t = hit.at;
            snapAt = hit.at;
          }
        }
        gestureApply(seq0, (sq) => trimClip(sq, clip.id, edge, t, { ripple, includeLinked, media }));
        const now = getSequence().clips.find((c) => c.id === clip.id);
        if (!now) return;
        const moved = edge === 'end' ? now.duration - clip.duration : clip.duration - now.duration;
        const edgeNow = edge === 'end' ? clipEnd(now) : ripple ? null : now.start;
        if (snapAt !== null && (edgeNow === null || Math.abs(edgeNow - snapAt) > 1e-3)) snapAt = null;
        ui().set({
          dragging: true,
          snapAt,
          tip: { x: ev.clientX, y: ev.clientY, lines: [`${ripple ? 'Ripple ' : ''}${signed(moved, fps)}`, `Duration ${tc(now.duration, fps)}`] },
        });
      },
      end: () => {
        ui().clearDrag();
        if (began) useEditor.getState().endGesture(ripple ? 'Ripple Trim' : 'Trim');
      },
    });
  };

  /* --------------------------------------------------------- fades */

  const fadeDrag = (e: React.PointerEvent, clip: Clip, which: 'in' | 'out') => {
    const seq0 = getSequence();
    if (isLocked(seq0, clip.trackId)) return;
    const fps = seq0.settings.fps;
    let began = false;
    dragSession(e, {
      threshold: 1,
      scrollEl: el(),
      autoScrollY: false,
      move: (ev) => {
        if (!began) {
          useEditor.getState().beginGesture();
          began = true;
        }
        const t = timeAt(ev.clientX);
        const v = which === 'in' ? t - clip.start : clipEnd(clip) - t;
        gestureApply(seq0, (sq) => setFade(sq, clip.id, which, v));
        const now = getSequence().clips.find((c) => c.id === clip.id);
        if (now) ui().set({ dragging: true, tip: { x: ev.clientX, y: ev.clientY, lines: [`Fade ${which === 'in' ? 'In' : 'Out'} ${tc(which === 'in' ? now.fadeIn : now.fadeOut, fps)}`] } });
      },
      end: () => {
        ui().clearDrag();
        if (began) useEditor.getState().endGesture(which === 'in' ? 'Fade In' : 'Fade Out');
      },
    });
  };

  /* --------------------------------------------------- transitions */

  const transitionDrag = (e: React.PointerEvent, id: string) => {
    const s = useEditor.getState();
    const seq0 = getSequence();
    const tr = seq0.transitions.find((x) => x.id === id);
    const win = tr && transitionWindow(seq0, tr);
    if (!tr || !win || isLocked(seq0, tr.trackId)) return;
    const fps = seq0.settings.fps;
    s.setSelection([], id);
    let began = false;
    dragSession(e, {
      threshold: 1,
      scrollEl: el(),
      autoScrollY: false,
      move: (ev) => {
        if (!began) {
          useEditor.getState().beginGesture();
          began = true;
        }
        const d = 2 * Math.abs(timeAt(ev.clientX) - win.cut);
        gestureApply(seq0, (sq) => setTransitionDuration(sq, id, d));
        const now = getSequence().transitions.find((x) => x.id === id);
        if (now) ui().set({ dragging: true, tip: { x: ev.clientX, y: ev.clientY, lines: [`Duration ${tc(now.duration, fps)}`] } });
      },
      end: () => {
        ui().clearDrag();
        if (began) useEditor.getState().endGesture('Transition Duration');
      },
    });
  };

  /* ---------------------------------------------------------- slip */

  const slipDrag = (e: React.PointerEvent, clip: Clip) => {
    const s = useEditor.getState();
    const seq0 = getSequence();
    if (clip.type !== 'media' || isLocked(seq0, clip.trackId)) return;
    const fps = seq0.settings.fps;
    const media = mediaMapOf();
    if (!s.selection.includes(clip.id)) s.setSelection(s.linkedSelection ? [...withLinked(seq0, [clip.id])] : [clip.id]);
    let began = false;
    const show = (ev: { clientX: number; clientY: number }) => {
      const now = getSequence().clips.find((c) => c.id === clip.id);
      if (now?.type === 'media')
        ui().set({ dragging: true, tip: { x: ev.clientX, y: ev.clientY, lines: [`In ${tc(now.in, fps)}`, `Out ${tc(mediaOut(now), fps)}`, `${signed(now.in - clip.in, fps)}`] } });
    };
    show(e);
    dragSession(e, {
      threshold: 1,
      cursor: 'ew-resize',
      move: (ev, d) => {
        if (!began) {
          useEditor.getState().beginGesture();
          began = true;
        }
        // dragging right reveals earlier source frames (content slides right), like Premiere
        gestureApply(seq0, (sq) => slipClip(sq, clip.id, -d.dx / env.current.pps, media));
        show(ev);
      },
      end: () => {
        ui().clearDrag();
        if (began) useEditor.getState().endGesture('Slip');
      },
    });
  };

  /* --------------------------------------------------------- razor */

  const razorTime = (clientX: number): Seconds => {
    const s = useEditor.getState();
    const seq = getSequence();
    let t = timeAt(clientX);
    if (s.snapping) {
      const hit = findSnap(buildSnapPoints(seq, s.playhead), [t], snapThreshold());
      if (hit) t = hit.at;
    }
    return snapFrame(Math.max(0, t), seq.settings.fps);
  };

  const razorTracks = (clip: Clip | undefined, all: boolean): string[] => {
    const seq = getSequence();
    if (all) return seq.tracks.filter((t) => !t.locked).map((t) => t.id);
    if (!clip || isLocked(seq, clip.trackId)) return [];
    const s = useEditor.getState();
    const group = s.linkedSelection ? linkedClips(seq, clip) : [clip];
    return [...new Set(group.map((c) => c.trackId))];
  };

  const razorClick = (e: React.PointerEvent, clip: Clip | undefined) => {
    const s = useEditor.getState();
    const t = razorTime(e.clientX);
    if (e.shiftKey) {
      s.edit('Razor All Tracks', (_p, seq) => razorAt(seq, t));
      return;
    }
    if (!clip || t <= clip.start + EPS || t >= clipEnd(clip) - EPS) return;
    s.edit('Razor', (_p, seq) => razorClip(seq, clip.id, t, s.linkedSelection && !e.altKey));
  };

  /* -------------------------------------------------- hand / zoom */

  const handDrag = (e: React.PointerEvent) => {
    const s = el();
    const sl0 = s.scrollLeft;
    const st0 = s.scrollTop;
    dragSession(e, {
      threshold: 0,
      cursor: 'grabbing',
      move: (_ev, d) => {
        s.scrollLeft = sl0 - d.dx;
        s.scrollTop = st0 - d.dy;
      },
      end: () => {},
    });
  };

  const zoomClick = (e: React.PointerEvent) => {
    const s = el();
    const x = e.clientX - s.getBoundingClientRect().left - HEADER_W;
    const t = (s.scrollLeft + x) / env.current.pps;
    env.current.zoomTo(env.current.pps * (e.altKey ? 1 / 1.6 : 1.6), { t, x });
  };

  /* ------------------------------------------------------- marquee */

  const marquee = (e: React.PointerEvent) => {
    const s = useEditor.getState();
    const additive = e.shiftKey || e.metaKey || e.ctrlKey;
    const initial = additive ? s.selection : [];
    const x0 = contentX(e.clientX);
    const y0 = rowsY(e.clientY);
    let last = '';
    dragSession(e, {
      scrollEl: el(),
      move: (ev) => {
        const x1 = contentX(ev.clientX);
        const y1 = rowsY(ev.clientY);
        ui().set({ marquee: { x0, y0, x1, y1 }, dragging: true });
        const pps = env.current.pps;
        const tA = (Math.min(x0, x1) - HEADER_W) / pps;
        const tB = (Math.max(x0, x1) - HEADER_W) / pps;
        const yA = Math.min(y0, y1);
        const yB = Math.max(y0, y1);
        const rows = new Set(env.current.layout.rows.filter((r) => r.top < yB && r.top + r.height > yA && !r.track.locked).map((r) => r.track.id));
        const seq = getSequence();
        let hits = seq.clips.filter((c) => rows.has(c.trackId) && c.start < tB && clipEnd(c) > tA).map((c) => c.id);
        if (useEditor.getState().linkedSelection) hits = [...withLinked(seq, hits)];
        const sel = additive ? [...new Set([...initial, ...hits])] : hits;
        const key = sel.join(',');
        if (key !== last) {
          last = key;
          useEditor.getState().setSelection(sel);
        }
      },
      end: (_ev, d) => {
        ui().set({ marquee: null, dragging: false });
        if (!d.moved && !additive) useEditor.getState().setSelection([]);
      },
      cancel: () => {
        ui().set({ marquee: null, dragging: false });
        useEditor.getState().setSelection(initial);
      },
    });
  };

  /* ------------------------------------------------- event handlers */

  const clipFromTarget = (target: HTMLElement): Clip | undefined => {
    const id = target.closest<HTMLElement>('[data-clip-id]')?.dataset.clipId;
    return id ? getSequence().clips.find((c) => c.id === id) : undefined;
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (target.closest('.tl-th, .tl-headcol, .tl-divider-head')) return;
    const active = document.activeElement as HTMLElement | null;
    if (active && active !== document.body && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName)) active.blur();
    ui().set({ menu: null });
    if (e.button === 1) {
      e.preventDefault();
      handDrag(e);
      return;
    }
    if (e.button !== 0) return;
    const s = useEditor.getState();
    const tool = s.tool;
    if (tool === 'hand') return handDrag(e);
    if (tool === 'zoom') return zoomClick(e);
    const clip = clipFromTarget(target);
    if (tool === 'razor') return razorClick(e, clip);
    if (tool === 'slip') {
      if (clip?.type === 'media') slipDrag(e, clip);
      else if (!clip) marquee(e);
      return;
    }
    const trEl = target.closest<HTMLElement>('[data-transition-id]');
    if (trEl?.dataset.transitionId) {
      if (target.closest('[data-tr-edge]')) transitionDrag(e, trEl.dataset.transitionId);
      else s.setSelection([], trEl.dataset.transitionId);
      return;
    }
    if (clip) {
      const fade = target.closest<HTMLElement>('[data-fade]')?.dataset.fade as 'in' | 'out' | undefined;
      if (fade) return fadeDrag(e, clip, fade);
      const edge = target.closest<HTMLElement>('[data-edge]')?.dataset.edge as 'start' | 'end' | undefined;
      if (edge && tool !== 'trackForward') return trimDrag(e, clip, edge, tool === 'ripple');
      return clipDown(e, clip);
    }
    if (tool === 'trackForward') {
      const seq = getSequence();
      const row = rowAtY(env.current.layout, rowsY(e.clientY));
      const from = clipsFrom(seq, timeAt(e.clientX), e.shiftKey && row ? row.track.id : undefined).map((c) => c.id);
      s.setSelection(s.linkedSelection ? [...withLinked(seq, from)] : from);
      return;
    }
    marquee(e);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.buttons !== 0) return;
    if (useEditor.getState().tool !== 'razor') {
      if (ui().razor) ui().set({ razor: null });
      return;
    }
    const target = e.target as HTMLElement;
    if (target.closest('.tl-th, .tl-headcol')) {
      if (ui().razor) ui().set({ razor: null });
      return;
    }
    const clip = clipFromTarget(target);
    const trackIds = razorTracks(clip, e.shiftKey);
    ui().set({ razor: trackIds.length ? { t: razorTime(e.clientX), trackIds } : null });
  };

  const onPointerLeave = () => {
    if (ui().razor) ui().set({ razor: null });
  };

  const onDoubleClick = (e: React.MouseEvent) => {
    const target = e.target as HTMLElement;
    if (target.closest('.tl-th')) return;
    const s = useEditor.getState();
    if (s.tool !== 'select' && s.tool !== 'ripple' && s.tool !== 'trackForward') return;
    const clip = clipFromTarget(target);
    if (!clip || clip.type !== 'media') return;
    const m = s.project.media.find((x) => x.id === clip.mediaId);
    if (!m) return;
    // match frame: open the clip's media in the source monitor at the frame under the playhead (or the clip in-point)
    const ph = s.playhead;
    const inside = ph >= clip.start && ph < clipEnd(clip);
    s.loadSource(clip.mediaId);
    useEditor.getState().setSourceTime(inside ? clip.in + (ph - clip.start) * clip.speed : clip.in);
  };

  const onContextMenu = (e: React.MouseEvent) => {
    const target = e.target as HTMLElement;
    if (target.closest('.tl-th, .tl-headcol')) return;
    e.preventDefault();
    const s = useEditor.getState();
    const seq = getSequence();
    const trId = target.closest<HTMLElement>('[data-transition-id]')?.dataset.transitionId;
    if (trId) {
      s.setSelection([], trId);
      ui().set({ menu: { x: e.clientX, y: e.clientY, target: { kind: 'transition', transitionId: trId } } });
      return;
    }
    const clip = clipFromTarget(target);
    if (clip && !isLocked(seq, clip.trackId)) {
      if (!s.selection.includes(clip.id)) s.setSelection(s.linkedSelection ? [...withLinked(seq, [clip.id])] : [clip.id]);
      ui().set({ menu: { x: e.clientX, y: e.clientY, target: { kind: 'clip', clipId: clip.id } } });
      return;
    }
    const row = rowAtY(env.current.layout, rowsY(e.clientY));
    ui().set({ menu: { x: e.clientX, y: e.clientY, target: { kind: 'lane', trackId: row?.track.id ?? null, time: Math.max(0, timeAt(e.clientX)) } } });
  };

  /* ----------------------------------------------------- drag & drop */

  const dropInfo = (e: React.DragEvent) => {
    const seq = getSequence();
    const row = nearestRow(env.current.layout, rowsY(e.clientY));
    return { seq, row, t: Math.max(0, timeAt(e.clientX)) };
  };

  /** Nearest cut / clip head / clip tail to t on a track, for transition drops. */
  const transitionTarget = (seq: Sequence, trackId: string, t: Seconds) => {
    const clips = clipsOnTrack(seq, trackId);
    const tol = Math.max(0.3, 40 / env.current.pps);
    const D = DEFAULT_TRANSITION_DURATION;
    let best: { start: Seconds; end: Seconds; at: Seconds } | null = null;
    const consider = (at: Seconds, start: Seconds, end: Seconds) => {
      if (Math.abs(at - t) > tol) return;
      if (!best || Math.abs(at - t) < Math.abs(best.at - t)) best = { start, end, at };
    };
    clips.forEach((c, i) => {
      const next = clips[i + 1];
      const prev = clips[i - 1];
      const end = clipEnd(c);
      if (next && Math.abs(end - next.start) < 1e-3) {
        const d = Math.min(D, c.duration, next.duration);
        consider(end, end - d / 2, end + d / 2);
      } else consider(end, end - Math.min(D, c.duration), end);
      if (!prev || Math.abs(clipEnd(prev) - c.start) > 1e-3) consider(c.start, c.start, c.start + Math.min(D, c.duration));
    });
    return best as { start: Seconds; end: Seconds; at: Seconds } | null;
  };

  const onDragOver = (e: React.DragEvent) => {
    const types = Array.from(e.dataTransfer.types);
    const isMedia = types.includes(MEDIA_DND);
    const isTr = types.includes(TRANSITION_DND);
    const isFiles = types.includes('Files');
    const isGraphic = types.includes(GRAPHIC_DND);
    if (!isMedia && !isTr && !isFiles && !isGraphic) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    const { seq, row, t } = dropInfo(e);
    if (!row) return;
    const fps = seq.settings.fps;
    if (isGraphic) {
      const ok = row.track.kind === 'video' && !row.track.locked;
      if (!ok) e.dataTransfer.dropEffect = 'none';
      const at = snapFrame(t, fps);
      ui().set({
        ghosts: ok ? [{ key: 'g', start: at, duration: DEFAULT_GRAPHIC_DURATION, trackId: row.track.id, kind: 'video', label: 'Graphic' }] : null,
        ghostMode: 'overwrite',
        snapAt: null,
      });
      return;
    }
    if (isTr) {
      const hit = row.track.locked ? null : transitionTarget(seq, row.track.id, t);
      ui().set({ dropCut: hit ? { trackId: row.track.id, start: hit.start, end: hit.end } : null });
      return;
    }
    const insert = e.metaKey || e.ctrlKey;
    if (isFiles && !isMedia) {
      ui().set({
        ghosts: [{ key: 'files', start: t, duration: 3, trackId: row.track.id, kind: row.track.kind, label: 'Import' }],
        ghostMode: insert ? 'insert' : 'overwrite',
        snapAt: null,
      });
      return;
    }
    const media = mediaMapOf();
    const items = (dndState.mediaIds ?? []).map((id) => media.get(id)).filter((m): m is MediaItem => !!m);
    if (!items.length) {
      ui().set({ ghosts: null, snapAt: null });
      return;
    }
    const lens = items.map((m) => sourceRange(m, fps, items.length === 1 ? dndState.range : null).duration);
    const total = lens.reduce((a, b) => a + b, 0);
    let at = t;
    let snapAt: Seconds | null = null;
    if (useEditor.getState().snapping) {
      const hit = findSnap(buildSnapPoints(seq, useEditor.getState().playhead), [at, at + total], snapThreshold());
      if (hit) {
        at += hit.offset;
        snapAt = hit.at;
      }
    }
    at = snapFrame(Math.max(0, at), fps);
    const ghosts: Ghost[] = [];
    let cursor = at;
    items.forEach((m, i) => {
      const dest = takeFilter(dropTracksFor(seq, m, row), dndState.take);
      if (dest?.video) ghosts.push({ key: `v${i}`, start: cursor, duration: lens[i], trackId: dest.video.id, kind: 'video', label: m.name });
      if (dest?.audio) ghosts.push({ key: `a${i}`, start: cursor, duration: lens[i], trackId: dest.audio.id, kind: 'audio', label: dest.video ? undefined : m.name });
      if (dest) cursor += lens[i];
    });
    if (!ghosts.length) e.dataTransfer.dropEffect = 'none';
    ui().set({
      ghosts: ghosts.length ? ghosts : null,
      ghostMode: insert ? 'insert' : 'overwrite',
      snapAt,
      tip: ghosts.length ? { x: e.clientX, y: e.clientY, lines: [`${insert ? 'Insert' : 'Overwrite'} at ${tc(at, fps)}`] } : null,
    });
  };

  const onDragLeave = (e: React.DragEvent) => {
    const related = e.relatedTarget as Node | null;
    if (related && (e.currentTarget as HTMLElement).contains(related)) return;
    ui().set({ ghosts: null, snapAt: null, dropCut: null, tip: null });
  };

  const onDrop = (e: React.DragEvent) => {
    const types = Array.from(e.dataTransfer.types);
    const isMedia = types.includes(MEDIA_DND);
    const isTr = types.includes(TRANSITION_DND);
    const isFiles = types.includes('Files');
    const isGraphic = types.includes(GRAPHIC_DND);
    if (!isMedia && !isTr && !isFiles && !isGraphic) return;
    e.preventDefault();
    const ghosts = ui().ghosts;
    ui().set({ ghosts: null, snapAt: null, dropCut: null, tip: null });
    const { seq, row, t } = dropInfo(e);
    if (!row) return;
    const s = useEditor.getState();
    s.setFocus('timeline');

    if (isTr) {
      const type = e.dataTransfer.getData(TRANSITION_DND) as TransitionType;
      if (!type) return;
      const hit = transitionTarget(seq, row.track.id, t);
      if (!hit) {
        useApp.getState().notify('Drop the transition on a cut or a clip edge', 'error');
        return;
      }
      let ok = false;
      s.edit('Add Transition', (_p, sq) => {
        ok = addTransitionAt(sq, row.track.id, hit.at, type, DEFAULT_TRANSITION_DURATION, 0.01);
      });
      if (!ok) useApp.getState().notify(row.track.kind === 'video' ? 'Audio transitions go on audio tracks' : 'Could not add the transition', 'error');
      return;
    }

    if (isGraphic) {
      const id = e.dataTransfer.getData(GRAPHIC_DND);
      if (!id) return;
      if (row.track.kind !== 'video' || row.track.locked) {
        useApp.getState().notify('Drop graphics on an unlocked video track', 'error');
        return;
      }
      addGraphicPreset(id, snapFrame(t, seq.settings.fps), row.track.id);
      return;
    }

    const mode: 'insert' | 'overwrite' = e.metaKey || e.ctrlKey ? 'insert' : 'overwrite';
    // use the (snapped) ghost position when we drew one, else the pointer time
    const at = ghosts?.[0]?.start ?? snapFrame(t, seq.settings.fps);
    const trackId = row.track.id;

    if (isMedia) {
      const ids = readMediaIds(e.dataTransfer);
      const extras = readExtras(e.dataTransfer);
      const media = mediaMapOf();
      const items = ids.map((id) => media.get(id)).filter((m): m is MediaItem => !!m);
      if (!items.length) return;
      let created: string[] = [];
      s.edit(mode === 'insert' ? 'Insert' : 'Overwrite', (_p, sq) => {
        created = placeAll(sq, items, at, trackId, mode, extras);
      });
      if (created.length) useEditor.getState().setSelection(created);
      else useApp.getState().notify('That media can’t go on this track', 'error');
      return;
    }

    if (isFiles) {
      const paths = Array.from(e.dataTransfer.files)
        .map((f) => {
          try {
            return window.api.pathForFile(f);
          } catch {
            return '';
          }
        })
        .filter(Boolean);
      if (!paths.length) return;
      void importMedia(paths).then((items) => {
        if (!items.length) return;
        const st = useEditor.getState();
        if (!getSequence().tracks.some((x) => x.id === trackId)) return;
        let created: string[] = [];
        st.edit(mode === 'insert' ? 'Insert' : 'Overwrite', (_p, sq) => {
          created = placeAll(sq, items, at, trackId, mode);
        });
        if (created.length) useEditor.getState().setSelection(created);
      });
    }
  };

  return { onPointerDown, onPointerMove, onPointerLeave, onDoubleClick, onContextMenu, onDragOver, onDragLeave, onDrop, timeAt };
}
