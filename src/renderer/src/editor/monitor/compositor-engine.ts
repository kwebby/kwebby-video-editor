/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
/**
 * Imperative Program-monitor compositor. Owns a pool of <video>/<img>/<canvas> elements keyed by clip id inside a
 * stage element of sequence resolution (the stage is scaled to the panel with one CSS transform).
 *
 * Per render(t):
 *  - layersAt(seq, media, t) gives the visible layers bottom → top;
 *  - every layer gets a full-frame wrapper (transition effects in frame space: opacity, translate, clip-path, tint) with
 *    a box inside positioned by ARCHITECTURE rule 6 (fit/fill/none → scale → rotate → centre at W/2+x, H/2+y);
 *  - videos follow the master clock (rules measured in Electron 45, docs/research/electron-architecture.md §5):
 *    paused → seek to the source FRAME CENTRE (n + 0.5) / fps when off by > ½ frame (coalesced: latest target wins);
 *    playing → play() at rate × speed; |drift| > 0.25 s → hard seek to want + 0.08 s; smaller drift → nudge
 *    playbackRate by up to ±5 % (pitch-preserved, inaudible); reverse shuttle → per-frame seeks;
 *  - while playing, clips starting within 2 s get an element parked on their first frame (kept rendered at
 *    opacity 0, never display:none) and are started ~100 ms early to hide the decoder start-up latency.
 * No React state is touched per frame.
 */
import { clamp, layersAt, type LayerAt } from '@shared/model';
import type { Clip, MediaClip, MediaItem, Sequence, SequenceSettings } from '@shared/types';
import { graphicCacheKey, renderGraphicFrame, waitForGraphicFonts, type GraphicClip } from '../graphics';
import { mediaPlaybackUrl } from '../audio-engine';
import { fittedSize, type NaturalSize } from './geometry';
import { clipPathCss, transitionFx } from './transitions';

type EntryKind = 'video' | 'image' | 'graphic' | 'placeholder';

interface Entry {
  id: string;
  kind: EntryKind;
  wrap: HTMLDivElement;
  box: HTMLDivElement | null;
  el: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement | null;
  tint: HTMLDivElement | null;
  placeholder: HTMLDivElement | null;
  url: string | null;
  mediaId: string | null;
  clipRef: Clip | null;
  mediaRef: MediaItem | undefined;
  settingsRef: SequenceSettings | null;
  graphicKey: string;
  lastUsed: number;
  failed: boolean;
  pendingSeek: number | null;
  graceUntil: number;
  lastRate: number;
  state: 'visible' | 'preload' | 'idle';
}

const LOOKAHEAD = 2.0; // s of program time to preload ahead
const EARLY_START = 0.1; // s: start an incoming clip this early (decoder start-up ≈ 80–100 ms)
const HARD_SEEK = 0.25; // s: drift above this → seek
const SEEK_LEAD = 0.08; // s: seek slightly ahead while playing to absorb seek latency
const SOFT_ZONE = 1 / 60; // s: drift below this → nominal rate
const MAX_NUDGE = 0.05; // ±5 % playbackRate correction
const GRACE_MS = 300; // after a hard seek / play start, let the decoder settle
const IDLE_GC_MS = 5000;
const MAX_ENTRIES = 24;

export interface CompositorOptions {
  /** Graphics canvas density (1, 0.5, 0.25). */
  graphicsResolution: number;
  /** Clips not drawn (e.g. the text being edited inline). */
  hidden: Set<string>;
}

export class CompositorEngine {
  private stage: HTMLDivElement;
  private seq: Sequence | null = null;
  private media = new Map<string, MediaItem>();
  private entries = new Map<string, Entry>();
  private natural = new Map<string, NaturalSize>();
  private opts: CompositorOptions = { graphicsResolution: 1, hidden: new Set() };
  private last = { t: 0, playing: false, rate: 1 };
  private destroyed = false;
  private onNatural?: () => void;

  constructor(stage: HTMLDivElement, onNaturalSize?: () => void) {
    this.stage = stage;
    this.onNatural = onNaturalSize;
    if (document.fonts) document.fonts.addEventListener('loadingdone', this.onFonts);
  }

  /* ------------------------------------------------------------ public */

  setScene(seq: Sequence, media: Map<string, MediaItem>): void {
    this.seq = seq;
    this.media = media;
    const ids = new Set(seq.clips.map((c) => c.id));
    for (const e of [...this.entries.values()]) if (!ids.has(e.id)) this.destroyEntry(e);
  }

  setOptions(opts: Partial<CompositorOptions>): void {
    const resChanged = opts.graphicsResolution !== undefined && opts.graphicsResolution !== this.opts.graphicsResolution;
    this.opts = { ...this.opts, ...opts };
    if (resChanged) for (const e of this.entries.values()) e.graphicKey = '';
  }

  /** Natural pixel size of a media item as decoded (used when the probe had no width/height). */
  naturalSize = (mediaId: string): NaturalSize | undefined => this.natural.get(mediaId);

  /** Live element of a visible clip (frame export fallback). */
  element(clipId: string): HTMLVideoElement | HTMLImageElement | HTMLCanvasElement | null {
    const e = this.entries.get(clipId);
    return e && !e.failed ? e.el : null;
  }

  rerender(): void {
    this.render(this.last.t, this.last.playing, this.last.rate);
  }

  render(t: number, playing: boolean, rate: number): void {
    if (this.destroyed || !this.seq) return;
    this.last = { t, playing, rate };
    const seq = this.seq;
    const now = performance.now();
    const W = seq.settings.width;
    const H = seq.settings.height;
    const layers = layersAt(seq, this.media, t);
    const touched = new Set<string>();
    const forward = playing && rate > 0;

    layers.forEach((layer, i) => {
      const e = this.ensure(layer.clip, touched, layer.mediaTime, forward);
      if (!e) return;
      touched.add(e.id);
      e.state = 'visible';
      e.lastUsed = now;
      this.updateStatic(e, layer.clip, seq.settings);
      this.applyDynamic(e, layer, i, W, H);
      if (e.kind === 'video' && !e.failed) this.syncVideo(e, layer, playing, rate, now);
    });

    if (forward) {
      for (const up of upcoming(seq, this.media, t, LOOKAHEAD * Math.max(1, rate))) {
        if (touched.has(up.clip.id)) continue;
        const e = this.ensure(up.clip, touched, up.mediaTime, false);
        if (!e) continue;
        touched.add(e.id);
        e.state = 'preload';
        e.lastUsed = now;
        this.updateStatic(e, up.clip, seq.settings);
        // keep it rendered (decoders of display:none / hidden videos may not present frames)
        const ws = e.wrap.style;
        ws.display = '';
        ws.visibility = 'visible';
        ws.opacity = '0';
        ws.zIndex = '0';
        if (e.kind === 'video' && !e.failed) {
          const v = e.el as HTMLVideoElement;
          const fps = this.sourceFps(up.clip);
          if (up.startsIn <= EARLY_START * rate) {
            if (v.paused) {
              v.playbackRate = clamp(rate * (up.clip.speed || 1), 0.0625, 16);
              e.lastRate = v.playbackRate;
              void v.play().catch(() => undefined);
              e.graceUntil = now + GRACE_MS;
            }
          } else {
            if (!v.paused) v.pause();
            const first = frameCentre(up.mediaTime, fps);
            if (Math.abs(v.currentTime - first) > 0.5 / fps || e.pendingSeek !== null) this.seek(e, first);
          }
        }
      }
    }

    for (const e of this.entries.values()) {
      if (touched.has(e.id)) continue;
      if (e.state !== 'idle') {
        e.state = 'idle';
        e.wrap.style.display = 'none';
        if (e.kind === 'video' && e.el && !(e.el as HTMLVideoElement).paused) (e.el as HTMLVideoElement).pause();
      }
    }
    this.gc(now);
  }

  destroy(): void {
    this.destroyed = true;
    if (document.fonts) document.fonts.removeEventListener('loadingdone', this.onFonts);
    for (const e of [...this.entries.values()]) this.destroyEntry(e);
  }

  /* ----------------------------------------------------------- entries */

  private onFonts = () => {
    for (const e of this.entries.values()) if (e.kind === 'graphic') e.graphicKey = '';
    this.rerender();
  };

  private ensure(clip: Clip, touched: Set<string>, mediaTime: number, forward: boolean): Entry | null {
    let e = this.entries.get(clip.id);
    const want = this.describe(clip);
    if (!want) {
      if (e) this.destroyEntry(e);
      return null;
    }
    if (e && (e.kind !== want.kind || e.url !== want.url)) {
      this.destroyEntry(e);
      e = undefined;
    }
    if (!e && want.kind === 'video' && forward) e = this.adopt(clip.id, want.url!, mediaTime, touched);
    if (!e) e = this.create(clip, want.kind, want.url);
    return e;
  }

  /** What element a clip needs. */
  private describe(clip: Clip): { kind: EntryKind; url: string | null } | null {
    if (clip.type !== 'media') return { kind: 'graphic', url: null };
    const m = this.media.get(clip.mediaId);
    if (!m) return { kind: 'placeholder', url: 'offline' };
    if (m.kind === 'audio') return null;
    if (m.missing) return { kind: 'placeholder', url: 'offline' };
    const url = mediaPlaybackUrl(m);
    if (!url) return { kind: 'placeholder', url: 'unavailable' };
    return { kind: m.kind === 'image' ? 'image' : 'video', url };
  }

  /** Reuse a playing element of the same media across a straight cut (no stall at razor edits). */
  private adopt(clipId: string, url: string, mediaTime: number, touched: Set<string>): Entry | undefined {
    for (const e of this.entries.values()) {
      if (e.kind !== 'video' || e.url !== url || touched.has(e.id) || e.failed) continue;
      const v = e.el as HTMLVideoElement;
      if (v.paused || Math.abs(v.currentTime - mediaTime) > 0.25) continue;
      this.entries.delete(e.id);
      e.id = clipId;
      e.wrap.dataset.clip = clipId;
      e.clipRef = null;
      this.entries.set(clipId, e);
      return e;
    }
    return undefined;
  }

  private create(clip: Clip, kind: EntryKind, url: string | null): Entry {
    const wrap = document.createElement('div');
    wrap.className = 'cmp-layer';
    wrap.dataset.clip = clip.id;
    const e: Entry = {
      id: clip.id,
      kind,
      wrap,
      box: null,
      el: null,
      tint: null,
      placeholder: null,
      url,
      mediaId: clip.type === 'media' ? clip.mediaId : null,
      clipRef: null,
      mediaRef: undefined,
      settingsRef: null,
      graphicKey: '',
      lastUsed: performance.now(),
      failed: false,
      pendingSeek: null,
      graceUntil: 0,
      lastRate: 1,
      state: 'idle',
    };
    if (kind === 'graphic') {
      const c = document.createElement('canvas');
      c.className = 'cmp-graphic';
      wrap.appendChild(c);
      e.el = c;
    } else {
      const box = document.createElement('div');
      box.className = 'cmp-box';
      wrap.appendChild(box);
      e.box = box;
      if (kind === 'video') {
        const v = document.createElement('video');
        v.className = 'cmp-media';
        v.muted = true;
        v.defaultMuted = true;
        v.playsInline = true;
        v.preload = 'auto';
        v.disablePictureInPicture = true;
        v.disableRemotePlayback = true;
        v.crossOrigin = 'anonymous'; // media:// sends ACAO:* → drawImage() keeps canvases untainted
        v.addEventListener('seeked', () => this.onSeeked(e));
        v.addEventListener('loadedmetadata', () => this.onMeta(e));
        v.addEventListener('error', () => this.fail(e));
        v.src = url!;
        box.appendChild(v);
        e.el = v;
      } else if (kind === 'image') {
        const img = document.createElement('img');
        img.className = 'cmp-media';
        img.decoding = 'async';
        img.draggable = false;
        img.crossOrigin = 'anonymous';
        img.addEventListener('error', () => this.fail(e));
        img.addEventListener('load', () => {
          if (e.mediaId && img.naturalWidth) this.setNatural(e.mediaId, { w: img.naturalWidth, h: img.naturalHeight });
        });
        img.src = url!;
        box.appendChild(img);
        e.el = img;
      } else {
        this.showPlaceholder(e, url === 'offline' ? 'offline' : 'unavailable');
      }
      if (kind !== 'placeholder') {
        const tint = document.createElement('div');
        tint.className = 'cmp-tint';
        box.appendChild(tint);
        e.tint = tint;
      }
    }
    wrap.style.display = 'none';
    this.stage.appendChild(wrap);
    this.entries.set(clip.id, e);
    return e;
  }

  private showPlaceholder(e: Entry, reason: 'offline' | 'unavailable'): void {
    if (!e.box) return;
    if (!e.placeholder) {
      const ph = document.createElement('div');
      ph.className = `cmp-placeholder ${reason}`;
      e.box.appendChild(ph);
      e.placeholder = ph;
    }
    const m = e.mediaId ? this.media.get(e.mediaId) : undefined;
    const title = reason === 'offline' ? 'Media offline' : 'Preview unavailable — create proxy';
    e.placeholder.className = `cmp-placeholder ${reason}`;
    e.placeholder.replaceChildren(
      Object.assign(document.createElement('strong'), { textContent: title }),
      Object.assign(document.createElement('span'), { textContent: m?.name ?? 'Missing media' }),
    );
  }

  private fail(e: Entry): void {
    if (e.failed) return;
    e.failed = true;
    if (e.el) e.el.style.display = 'none';
    this.showPlaceholder(e, 'unavailable');
  }

  private onMeta(e: Entry): void {
    const v = e.el as HTMLVideoElement;
    if (e.mediaId && v.videoWidth) this.setNatural(e.mediaId, { w: v.videoWidth, h: v.videoHeight });
    if (e.pendingSeek !== null) {
      const t = e.pendingSeek;
      e.pendingSeek = null;
      this.seek(e, t);
    }
  }

  private setNatural(mediaId: string, size: NaturalSize): void {
    const prev = this.natural.get(mediaId);
    if (prev && prev.w === size.w && prev.h === size.h) return;
    this.natural.set(mediaId, size);
    const m = this.media.get(mediaId);
    if (!m?.width || !m?.height) {
      for (const e of this.entries.values()) if (e.mediaId === mediaId) e.clipRef = null;
      this.rerender();
      this.onNatural?.();
    }
  }

  private destroyEntry(e: Entry): void {
    if (e.kind === 'video' && e.el) {
      const v = e.el as HTMLVideoElement;
      v.pause();
      v.removeAttribute('src');
      v.load(); // release the decoder
    }
    e.wrap.remove();
    this.entries.delete(e.id);
  }

  private gc(now: number): void {
    const idle = [...this.entries.values()].filter((e) => e.state === 'idle').sort((a, b) => a.lastUsed - b.lastUsed);
    let excess = this.entries.size - MAX_ENTRIES;
    for (const e of idle) {
      if (excess > 0 || now - e.lastUsed > IDLE_GC_MS) {
        this.destroyEntry(e);
        excess--;
      }
    }
  }

  /* ------------------------------------------------------------- style */

  private updateStatic(e: Entry, clip: Clip, settings: SequenceSettings): void {
    const W = settings.width;
    const H = settings.height;
    if (e.settingsRef !== settings) {
      e.wrap.style.width = `${W}px`;
      e.wrap.style.height = `${H}px`;
    }
    if (e.kind === 'graphic') {
      const g = clip as GraphicClip;
      const key = graphicCacheKey(g, settings, this.opts.graphicsResolution);
      if (key !== e.graphicKey) {
        e.graphicKey = key;
        const canvas = e.el as HTMLCanvasElement;
        renderGraphicFrame(g, settings, canvas, { resolution: this.opts.graphicsResolution });
        canvas.style.width = `${W}px`;
        canvas.style.height = `${H}px`;
        // custom web fonts may still be loading: redraw once they are ready
        if (g.type === 'text') void waitForGraphicFonts(g).then(() => {
          if (e.graphicKey === key && this.entries.get(e.id) === e) {
            renderGraphicFrame(g, settings, canvas, { resolution: this.opts.graphicsResolution });
          }
        });
      }
      e.clipRef = clip;
      e.settingsRef = settings;
      return;
    }
    const m = clip.type === 'media' ? this.media.get(clip.mediaId) : undefined;
    if (e.clipRef === clip && e.mediaRef === m && e.settingsRef === settings) return;
    e.clipRef = clip;
    e.mediaRef = m;
    e.settingsRef = settings;
    if (!e.box || clip.type !== 'media') return;
    const size = fittedSize(clip as MediaClip, m, settings, e.mediaId ? this.natural.get(e.mediaId) : undefined);
    const t = clip.transform;
    const s = e.box.style;
    s.width = `${size.w}px`;
    s.height = `${size.h}px`;
    s.left = `${W / 2 + t.x - size.w / 2}px`;
    s.top = `${H / 2 + t.y - size.h / 2}px`;
    s.transform = `rotate(${t.rotation}deg) scale(${t.scale})`;
    if (e.placeholder) s.fontSize = `${Math.max(12, Math.min(size.w, size.h) * 0.045)}px`;
  }

  private applyDynamic(e: Entry, layer: LayerAt, index: number, W: number, H: number): void {
    const clip = layer.clip;
    const fx = transitionFx(layer, W, H, clip.type !== 'media');
    const s = e.wrap.style;
    s.display = '';
    s.visibility = this.opts.hidden.has(clip.id) ? 'hidden' : 'visible';
    s.zIndex = String(index * 4 + 1 + fx.zBoost);
    const opacity = clamp(clip.transform.opacity * layer.fade * fx.opacity, 0, 1);
    s.opacity = opacity >= 0.999 ? '' : opacity.toFixed(4);
    const tr = fx.tx || fx.ty || fx.scale !== 1 ? `translate(${fx.tx.toFixed(2)}px, ${fx.ty.toFixed(2)}px) scale(${fx.scale})` : '';
    if (s.transform !== tr) s.transform = tr;
    const cp = clipPathCss(fx.clip);
    if (s.clipPath !== cp) s.clipPath = cp;
    if (e.tint) {
      if (fx.tint && fx.tint.alpha > 0) {
        e.tint.style.display = 'block';
        e.tint.style.background = fx.tint.color;
        e.tint.style.opacity = fx.tint.alpha.toFixed(4);
      } else if (e.tint.style.display !== 'none') {
        e.tint.style.display = 'none';
      }
    }
  }

  /* -------------------------------------------------------------- sync */

  /** Coalesced seek: one seek in flight per element, the latest target wins. */
  private seek(e: Entry, target: number): void {
    const v = e.el as HTMLVideoElement;
    if (v.readyState < 1) {
      e.pendingSeek = target;
      return;
    }
    const dur = Number.isFinite(v.duration) ? v.duration : target + 1;
    const t = clamp(target, 0, Math.max(0, dur - 0.001));
    if (v.seeking) {
      e.pendingSeek = t;
      return;
    }
    if (Math.abs(v.currentTime - t) < 0.0005) return;
    v.currentTime = t;
  }

  private onSeeked(e: Entry): void {
    if (e.pendingSeek === null) return;
    const t = e.pendingSeek;
    e.pendingSeek = null;
    this.seek(e, t);
  }

  /** Source frame rate of a media clip (falls back to the sequence rate). */
  private sourceFps(clip: MediaClip): number {
    const f = this.media.get(clip.mediaId)?.fps;
    return f && f > 1 && f <= 240 ? f : this.seq?.settings.fps ?? 30;
  }

  private syncVideo(e: Entry, layer: LayerAt, playing: boolean, rate: number, now: number): void {
    const v = e.el as HTMLVideoElement;
    const clip = layer.clip as MediaClip;
    const fps = this.sourceFps(clip);
    const want = frameCentre(layer.mediaTime, fps);
    const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : Number.POSITIVE_INFINITY;
    const holding = want >= dur - 0.5 / fps; // past the media end (or no handle): hold the last frame
    if (!playing || rate <= 0 || holding || isFrozen(layer)) {
      if (!v.paused) v.pause();
      const target = holding ? Math.max(0, dur - 0.5 / fps) : want;
      if (Math.abs(v.currentTime - target) > 0.5 / fps || e.pendingSeek !== null) this.seek(e, target);
      return;
    }
    const base = clamp(rate * (clip.speed || 1), 0.0625, 16);
    if (v.paused) {
      if (Math.abs(v.currentTime - want) > HARD_SEEK) this.seek(e, want + SEEK_LEAD * rate);
      if (Math.abs(v.playbackRate - base) > 1e-3) v.playbackRate = base;
      e.lastRate = base;
      void v.play().catch(() => undefined);
      e.graceUntil = now + GRACE_MS;
      return;
    }
    if (now < e.graceUntil || v.seeking) return;
    const drift = v.currentTime - want;
    if (Math.abs(drift) > HARD_SEEK) {
      this.seek(e, want + SEEK_LEAD * rate);
      e.graceUntil = now + GRACE_MS;
      return;
    }
    // small drift: steer with the playback rate instead of seeking (no visible hitch)
    const nudge = Math.abs(drift) < SOFT_ZONE ? 0 : clamp(-drift, -MAX_NUDGE, MAX_NUDGE);
    const pr = clamp(base * (1 + nudge), 0.0625, 16);
    if (Math.abs(pr - e.lastRate) / e.lastRate > 0.002) {
      v.playbackRate = pr;
      e.lastRate = pr;
    }
  }
}

/**
 * An incoming clip without enough head handle holds its first frame during the transition (layersAt clamps its
 * mediaTime to 0), so it must not run yet.
 */
function isFrozen(layer: LayerAt): boolean {
  return layer.clip.type === 'media' && layer.transition?.role === 'B' && layer.mediaTime <= 0.0005;
}

/**
 * Centre of the source frame containing `t`: seeking there always shows exactly that frame. The 1 % frame tolerance
 * absorbs the 4-decimal rounding of clip starts in ops.ts (a clip at 5.9667 with the playhead on frame 179 = 5.96666…
 * must show its first frame, not the one before).
 */
function frameCentre(t: number, fps: number): number {
  return (Math.floor(t * fps + 0.01) + 0.5) / fps;
}

/** Media clips that become visible within (t, t + look]. */
function upcoming(seq: Sequence, media: Map<string, MediaItem>, t: number, look: number): { clip: MediaClip; mediaTime: number; startsIn: number }[] {
  const out: { clip: MediaClip; mediaTime: number; startsIn: number }[] = [];
  const visibleTracks = new Set(seq.tracks.filter((x) => x.kind === 'video' && !x.hidden).map((x) => x.id));
  for (const c of seq.clips) {
    if (c.type !== 'media' || c.disabled || !visibleTracks.has(c.trackId)) continue;
    const m = media.get(c.mediaId);
    if (!m || m.kind !== 'video') continue;
    const inTr = seq.transitions.find((x) => x.clipBId === c.id && x.trackId === c.trackId);
    const vs = c.start - (inTr ? inTr.duration / 2 : 0);
    if (vs <= t || vs > t + look) continue;
    out.push({ clip: c, mediaTime: clamp(c.in + (vs - c.start) * c.speed, 0, Math.max(0, m.duration - 1 / 120)), startsIn: vs - t });
  }
  return out;
}
