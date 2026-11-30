/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
/**
 * Program audio: one shared AudioContext. Every audible clip (from `audioAt`) gets its own <audio> element routed
 *   element → MediaElementAudioSourceNode → GainNode (volume × fades × crossfades, mute/solo) → master → destination
 * and the master feeds a stereo analyser used by the audio meters. Elements are paused (and silent) when the program
 * isn't playing. Video elements in the compositor are always muted: all program sound goes through here.
 *
 * Web Audio can only read media that is same-origin or CORS-enabled. media:// is another origin, so we probe once
 * whether the protocol answers with Access-Control-Allow-Origin; without it we fall back to plain element playback
 * (element.volume, gain capped at 0 dB, no meters) instead of producing silence.
 */
import { audioAt, clamp } from '@shared/model';
import type { MediaItem, Sequence } from '@shared/types';

export interface AudioLevels {
  /** dBFS, -Infinity when silent. Index 0 = left, 1 = right. */
  peak: [number, number];
  rms: [number, number];
  active: boolean;
}

interface Voice {
  clipId: string;
  url: string;
  el: HTMLAudioElement;
  source: MediaElementAudioSourceNode | null;
  gain: GainNode | null;
  lastUsed: number;
  graceUntil: number;
  playing: boolean;
}

/* ------------------------------------------------------------------ CORS */

let corsState: 'unknown' | 'pending' | 'yes' | 'no' = 'unknown';
const corsListeners = new Set<() => void>();

/** True once we know media:// responses carry CORS headers (Web Audio and canvas readback then work). */
export function mediaCorsEnabled(): boolean {
  return corsState === 'yes';
}

export function onMediaCorsResolved(cb: () => void): () => void {
  corsListeners.add(cb);
  return () => corsListeners.delete(cb);
}

/** Probe once with a real media URL. Resolves to whether CORS reads are allowed. */
export function probeMediaCors(url: string): Promise<boolean> {
  if (corsState === 'yes' || corsState === 'no') return Promise.resolve(corsState === 'yes');
  if (corsState === 'pending') {
    return new Promise((resolve) => {
      const off = onMediaCorsResolved(() => {
        off();
        resolve(corsState === 'yes');
      });
    });
  }
  corsState = 'pending';
  const ctl = new AbortController();
  return fetch(url, { mode: 'cors', signal: ctl.signal, cache: 'no-store' })
    .then((res) => {
      ctl.abort(); // we only needed the headers
      return res.type === 'cors' || res.type === 'basic' ? res.ok || res.status === 206 : false;
    })
    .catch(() => false)
    .then((ok) => {
      corsState = ok ? 'yes' : 'no';
      for (const cb of [...corsListeners]) cb();
      return ok;
    });
}

/** URL the preview should play for a media item: its proxy, else the original when Chromium can decode it. */
export function mediaPlaybackUrl(m: MediaItem): string | null {
  if (m.missing) return null;
  if (m.proxyPath) return window.api.mediaUrl(m.proxyPath);
  if (!m.previewable) return null;
  return window.api.mediaUrl(m.path);
}

const AUDIO_OK_CONTAINERS = /\.(mp4|m4v|mov|m4a|webm|mp3|wav|ogg|oga|opus|flac|aac)$/i;
const AUDIO_OK_CODECS = /^(aac|mp3|opus|vorbis|flac|pcm_(s16le|s24le|s32le|f32le|u8))$/i;

/**
 * URL for a clip's SOUND. Like mediaPlaybackUrl, but a file whose video Chromium can't decode (ProRes, DNxHR, MJPEG
 * in MOV/MP4) still plays its audio track when the container demuxes and the audio codec is supported — so editing
 * sounds right before a proxy exists. AVI / MPEG-TS / MKV never qualify (they fail to demux in Electron 45).
 */
export function audioPlaybackUrl(m: MediaItem): string | null {
  if (m.missing || !m.hasAudio) return null;
  const url = mediaPlaybackUrl(m);
  if (url) return url;
  if (AUDIO_OK_CONTAINERS.test(m.path) && AUDIO_OK_CODECS.test(m.audioCodec ?? '')) return window.api.mediaUrl(m.path);
  return null;
}

/* ---------------------------------------------------------------- engine */

const toDb = (v: number) => (v > 1e-6 ? 20 * Math.log10(v) : Number.NEGATIVE_INFINITY);

class AudioEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private analysers: [AnalyserNode, AnalyserNode] | null = null;
  private buf: Float32Array<ArrayBuffer> | null = null;
  private voices = new Map<string, Voice>();
  private sourceTaps = new WeakMap<HTMLMediaElement, MediaElementAudioSourceNode>();
  private gcTimer = 0;
  private activeUntil = 0;

  private ensureContext(): AudioContext | null {
    if (this.ctx) return this.ctx;
    try {
      const ctx = new AudioContext({ latencyHint: 'playback' });
      const master = ctx.createGain();
      master.channelCount = 2;
      master.channelCountMode = 'explicit';
      master.channelInterpretation = 'speakers'; // mono sources are up-mixed to both channels
      master.connect(ctx.destination);
      const splitter = ctx.createChannelSplitter(2);
      master.connect(splitter);
      const mk = () => {
        const a = ctx.createAnalyser();
        a.fftSize = 2048;
        a.smoothingTimeConstant = 0;
        return a;
      };
      const l = mk();
      const r = mk();
      splitter.connect(l, 0);
      splitter.connect(r, 1);
      this.ctx = ctx;
      this.master = master;
      this.analysers = [l, r];
      this.buf = new Float32Array(new ArrayBuffer(2048 * 4));
      this.gcTimer = window.setInterval(() => this.gc(), 4000);
      return ctx;
    } catch {
      return null;
    }
  }

  /** Resume the context (call from a user gesture, e.g. play). */
  resume(): void {
    const ctx = this.ensureContext();
    if (ctx && ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
  }

  /**
   * Sync voices with the program state. Call on every playhead change while playing, and when play state or the
   * project changes.
   */
  update(seq: Sequence, media: Map<string, MediaItem>, t: number, playing: boolean, rate: number): void {
    const now = performance.now();
    if (!playing || rate <= 0) {
      for (const v of this.voices.values()) this.stopVoice(v);
      return;
    }
    const items = audioAt(seq, media, t);
    if (items.length && corsState === 'unknown') {
      const first = items.map((i) => media.get(i.clip.mediaId)).find((m) => m && audioPlaybackUrl(m));
      if (first) void probeMediaCors(audioPlaybackUrl(first)!);
    }
    if (corsState === 'pending') return; // decide the routing first (a few ms)
    const useGraph = corsState === 'yes' && !!this.ensureContext();
    if (useGraph) this.resume();
    const used = new Set<string>();
    for (const it of items) {
      const m = media.get(it.clip.mediaId);
      if (!m) continue;
      const url = audioPlaybackUrl(m);
      if (!url) continue;
      let v = this.voices.get(it.clip.id);
      if (v && v.url !== url) {
        this.destroyVoice(v);
        v = undefined;
      }
      if (!v) v = this.adoptVoice(it.clip.id, url, it.mediaTime, used) ?? this.createVoice(it.clip.id, url, useGraph);
      used.add(v.clipId);
      v.lastUsed = now;
      this.activeUntil = now + 300;
      // gain
      const gain = Math.max(0, it.gain);
      if (v.gain && this.ctx) v.gain.gain.setTargetAtTime(gain, this.ctx.currentTime, 0.012);
      else v.el.volume = clamp(gain, 0, 1);
      // timing
      const el = v.el;
      const speed = it.clip.speed || 1;
      const want = it.mediaTime;
      const pr = clamp(rate * speed, 0.0625, 16);
      if (Math.abs(el.playbackRate - pr) > 1e-3) el.playbackRate = pr;
      const dur = Number.isFinite(el.duration) ? el.duration : Number.POSITIVE_INFINITY;
      if (want >= dur - 0.02) {
        this.stopVoice(v);
        continue;
      }
      if (!v.playing || el.paused) {
        if (el.readyState >= 1 && Math.abs(el.currentTime - want) > 0.03) el.currentTime = want;
        else if (el.readyState < 1) {
          const seekWhenReady = () => {
            el.removeEventListener('loadedmetadata', seekWhenReady);
            el.currentTime = want + (performance.now() - now) / 1000 * pr;
          };
          el.addEventListener('loadedmetadata', seekWhenReady);
        }
        el.muted = false;
        void el.play().catch(() => undefined);
        v.playing = true;
        v.graceUntil = now + 400;
        continue;
      }
      if (now < v.graceUntil || el.seeking) continue;
      const drift = el.currentTime - want;
      if (Math.abs(drift) > 0.12) {
        el.currentTime = want + 0.04 * pr;
        v.graceUntil = now + 400;
      }
    }
    for (const v of this.voices.values()) if (!used.has(v.clipId)) this.stopVoice(v);
  }

  /** Stop every voice (e.g. when the editor hides). */
  stopAll(): void {
    for (const v of this.voices.values()) this.stopVoice(v);
  }

  /**
   * Route an external element (the source monitor) through the master bus so the meters show it. Only possible when
   * the element was loaded with crossOrigin="anonymous" and CORS is available; returns false otherwise (the element
   * then plays its audio directly).
   */
  tapElement(el: HTMLMediaElement): boolean {
    if (corsState !== 'yes' || el.crossOrigin !== 'anonymous') return false;
    const ctx = this.ensureContext();
    if (!ctx || !this.master) return false;
    if (this.sourceTaps.has(el)) return true;
    try {
      const node = ctx.createMediaElementSource(el);
      node.connect(this.master);
      this.sourceTaps.set(el, node);
      return true;
    } catch {
      return false;
    }
  }

  untapElement(el: HTMLMediaElement): void {
    const node = this.sourceTaps.get(el);
    if (node) {
      try {
        node.disconnect();
      } catch {
        /* ignore */
      }
      this.sourceTaps.delete(el);
    }
  }

  /** Mark the bus as active for meters (source monitor playback). */
  touch(): void {
    this.activeUntil = performance.now() + 300;
  }

  /** Current master levels in dBFS (stereo). */
  getLevels(): AudioLevels {
    const silent: AudioLevels = {
      peak: [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY],
      rms: [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY],
      active: false,
    };
    if (!this.analysers || !this.buf || !this.ctx || this.ctx.state !== 'running') return silent;
    const out: AudioLevels = { peak: [0, 0], rms: [0, 0], active: performance.now() < this.activeUntil };
    for (let ch = 0; ch < 2; ch++) {
      const a = this.analysers[ch as 0 | 1];
      const buf = this.buf.subarray(0, a.fftSize);
      a.getFloatTimeDomainData(buf);
      let peak = 0;
      let sum = 0;
      for (let i = 0; i < buf.length; i++) {
        const x = buf[i];
        const ax = x < 0 ? -x : x;
        if (ax > peak) peak = ax;
        sum += x * x;
      }
      out.peak[ch] = toDb(peak);
      out.rms[ch] = toDb(Math.sqrt(sum / buf.length));
    }
    return out;
  }

  /**
   * Across a straight cut inside the same media (razor), keep the element that is already playing instead of
   * starting a new one: no gap at the edit point.
   */
  private adoptVoice(clipId: string, url: string, want: number, used: Set<string>): Voice | undefined {
    for (const v of this.voices.values()) {
      if (v.url !== url || used.has(v.clipId) || !v.playing || v.el.paused) continue;
      if (Math.abs(v.el.currentTime - want) > 0.2) continue;
      this.voices.delete(v.clipId);
      v.clipId = clipId;
      this.voices.set(clipId, v);
      return v;
    }
    return undefined;
  }

  private createVoice(clipId: string, url: string, useGraph: boolean): Voice {
    const el = new Audio();
    el.preload = 'auto';
    el.preservesPitch = true;
    if (useGraph) el.crossOrigin = 'anonymous';
    el.src = url;
    const v: Voice = { clipId, url, el, source: null, gain: null, lastUsed: performance.now(), graceUntil: 0, playing: false };
    if (useGraph && this.ctx && this.master) {
      try {
        v.source = this.ctx.createMediaElementSource(el);
        v.gain = this.ctx.createGain();
        v.gain.gain.value = 0;
        v.source.connect(v.gain);
        v.gain.connect(this.master);
      } catch {
        v.source = null;
        v.gain = null;
      }
    }
    this.voices.set(clipId, v);
    return v;
  }

  private stopVoice(v: Voice): void {
    if (!v.playing && v.el.paused) return;
    v.playing = false;
    if (!v.el.paused) v.el.pause();
    v.el.muted = true;
  }

  private destroyVoice(v: Voice): void {
    this.stopVoice(v);
    try {
      v.source?.disconnect();
      v.gain?.disconnect();
    } catch {
      /* ignore */
    }
    v.el.removeAttribute('src');
    v.el.load();
    this.voices.delete(v.clipId);
  }

  private gc(): void {
    const now = performance.now();
    for (const v of [...this.voices.values()]) {
      if (!v.playing && now - v.lastUsed > 15000) this.destroyVoice(v);
    }
  }

  /** Drop voices whose clips no longer exist. */
  prune(existing: Set<string>): void {
    for (const v of [...this.voices.values()]) if (!existing.has(v.clipId)) this.destroyVoice(v);
  }

  dispose(): void {
    for (const v of [...this.voices.values()]) this.destroyVoice(v);
    window.clearInterval(this.gcTimer);
  }
}

/** The single program audio engine. */
export const audioEngine = new AudioEngine();
