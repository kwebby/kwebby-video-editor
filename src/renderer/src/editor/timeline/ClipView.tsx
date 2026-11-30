/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
import { memo, useEffect, useRef } from 'react';
import type { Clip, MediaItem, Seconds, TrackKind } from '@shared/types';
import { EDGE_PX, clipBox, clipKindClass } from './layout';

const STRIP_H = 15;

export interface ClipViewProps {
  clip: Clip;
  media: MediaItem | undefined;
  pps: number;
  trackKind: TrackKind;
  height: number;
  selected: boolean;
  /** Muted / hidden / not soloed track: drawn dimmer. */
  dim: boolean;
  locked: boolean;
  /** Visible time window (quantised) used to draw only the visible part of the waveform. */
  winStart: Seconds;
  winEnd: Seconds;
  /** Linked partner out of sync by this many frames (0 = in sync). */
  syncFrames: number;
}

/** One clip on the timeline. Memoised: re-renders only when its own data, the zoom or its selection changes. */
export const ClipView = memo(function ClipView(p: ClipViewProps) {
  const { clip, media, pps, trackKind, height, selected, dim, locked } = p;
  const { left, width } = clipBox(clip.start, clip.duration, pps);
  const kind = clipKindClass(clip, trackKind);
  const offline = clip.type === 'media' && (!media || media.missing);
  const compact = height < 34;
  const bodyH = Math.max(0, height - 2 - STRIP_H);
  const edgeW = Math.max(2, Math.min(EDGE_PX, Math.floor(width / 3)));
  const fadeInPx = Math.min(width, clip.fadeIn * pps);
  const fadeOutPx = Math.min(width, clip.fadeOut * pps);
  const speed = clip.type === 'media' && Math.abs(clip.speed - 1) > 1e-3 ? `${Math.round(clip.speed * 100)}%` : null;
  const hasFx =
    clip.type === 'media' &&
    (clip.transform.x !== 0 || clip.transform.y !== 0 || clip.transform.scale !== 1 || clip.transform.rotation !== 0 || clip.transform.opacity !== 1);

  const cls = [
    'tl-clip',
    kind,
    selected && 'selected',
    clip.disabled && 'disabled',
    dim && 'dim',
    locked && 'locked',
    offline && 'offline',
    compact && 'compact',
    width < 26 && 'tiny',
  ]
    .filter(Boolean)
    .join(' ');

  const title = `${clip.name}${offline ? ' (media offline)' : ''}${clip.disabled ? ' (disabled)' : ''}`;

  return (
    <div className={cls} data-clip-id={clip.id} style={{ left, width }} title={title}>
      <div className="tl-clip-strip">
        {/* sticky: the label stays readable when the clip head is scrolled out of view */}
        <div className="tl-clip-label">
          {clip.type === 'media' && trackKind === 'video' && <span className={`tl-fx ${hasFx ? 'on' : ''}`}>fx</span>}
          {clip.type === 'text' && <span className="tl-fx glyph">T</span>}
          {clip.type === 'shape' && <span className="tl-fx glyph">{clip.shape === 'ellipse' ? '◯' : '▭'}</span>}
          <span className="tl-clip-name">{offline ? `${clip.name} — Media Offline` : clip.name}</span>
          {speed && <span className="tl-clip-badge">{speed}</span>}
          {p.syncFrames !== 0 && <span className="tl-clip-badge sync">{p.syncFrames > 0 ? `+${p.syncFrames}` : p.syncFrames}</span>}
        </div>
      </div>
      {!compact && bodyH > 4 && (
        <div className="tl-clip-body">
          {clip.type === 'media' && trackKind === 'video' && media?.thumbnail && !offline && (
            <div
              className="tl-clip-thumb"
              style={{
                backgroundImage: `url("${media.thumbnail}")`,
                width: Math.min(width, Math.round(bodyH * thumbAspect(media))),
              }}
            />
          )}
          {clip.type === 'media' && trackKind === 'audio' && media?.waveform && media.waveformRate && !offline && (
            <Waveform
              clip={clip}
              peaks={media.waveform}
              rate={media.waveformRate}
              pps={pps}
              clipLeft={left}
              clipWidth={width}
              height={bodyH}
              winStart={p.winStart}
              winEnd={p.winEnd}
              dim={dim || !!clip.disabled}
            />
          )}
          {clip.type === 'text' && <div className="tl-clip-text">{clip.text}</div>}
          {clip.type === 'shape' && clip.fill && <div className="tl-clip-swatch" style={{ background: clip.fill }} />}
        </div>
      )}
      {fadeInPx >= 1 && <Fade side="in" w={fadeInPx} h={height - 2} />}
      {fadeOutPx >= 1 && <Fade side="out" w={fadeOutPx} h={height - 2} />}
      {!locked && (
        <>
          <div className="tl-clip-edge start" data-edge="start" style={{ width: edgeW }} />
          <div className="tl-clip-edge end" data-edge="end" style={{ width: edgeW }} />
          {width >= 30 && (
            <>
              <div className="tl-fade-handle in" data-fade="in" style={{ left: Math.min(Math.max(0, fadeInPx - 4), width - 8) }} title="Drag to set the fade in" />
              <div className="tl-fade-handle out" data-fade="out" style={{ right: Math.min(Math.max(0, fadeOutPx - 4), width - 8) }} title="Drag to set the fade out" />
            </>
          )}
        </>
      )}
    </div>
  );
});

function thumbAspect(m: MediaItem): number {
  if (m.width && m.height) return Math.min(3, Math.max(0.4, m.width / m.height));
  return 16 / 9;
}

/** Diagonal fade ramp drawn over the clip corner (darkened triangle above the ramp). */
function Fade({ side, w, h }: { side: 'in' | 'out'; w: number; h: number }) {
  const pts = side === 'in' ? `0,0 ${w},0 0,${h}` : `0,0 ${w},0 ${w},${h}`;
  const line = side === 'in' ? { x1: 0, y1: h, x2: w, y2: 0 } : { x1: 0, y1: 0, x2: w, y2: h };
  return (
    <svg className={`tl-fade ${side}`} width={w} height={h} viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none">
      <polygon points={pts} />
      <line {...line} />
    </svg>
  );
}

/* ---------------------------------------------------------------- waveform */

interface WaveformProps {
  clip: Clip;
  peaks: number[];
  rate: number;
  pps: number;
  clipLeft: number;
  clipWidth: number;
  height: number;
  winStart: Seconds;
  winEnd: Seconds;
  dim: boolean;
}

const MAX_CANVAS_PX = 12000;

/** Audio peaks drawn on a canvas covering only the part of the clip inside the visible window. */
function Waveform({ clip, peaks, rate, pps, clipLeft, clipWidth, height, winStart, winEnd, dim }: WaveformProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  const x0 = Math.max(0, Math.floor(winStart * pps - clipLeft));
  const x1 = Math.min(clipWidth, Math.ceil(winEnd * pps - clipLeft), x0 + MAX_CANVAS_PX);
  const w = x1 - x0;
  const mediaIn = clip.type === 'media' ? clip.in : 0;
  const speed = clip.type === 'media' ? clip.speed : 1;
  const volume = clip.type === 'media' ? clip.volume : 1;

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || w <= 0 || height <= 0) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.ceil(w * dpr);
    canvas.height = Math.ceil(height * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, height);
    const mid = height / 2;
    const amp = height / 2 - 1;
    const gain = Math.min(2, Math.max(0, volume));
    const secPerPx = 1 / pps;
    const peaksPerPx = secPerPx * speed * rate;
    ctx.fillStyle = dim ? 'rgba(210, 240, 220, 0.35)' : 'rgba(214, 255, 226, 0.78)';
    ctx.beginPath();
    for (let i = 0; i < w; i++) {
      const tl = (x0 + i) * secPerPx;
      const pos = (mediaIn + tl * speed) * rate;
      let peak = 0;
      if (peaksPerPx <= 1) {
        // zoomed in: interpolate between neighbouring peaks
        const k = Math.floor(pos);
        const f = pos - k;
        const a = peaks[k] ?? 0;
        const b = peaks[k + 1] ?? a;
        peak = a + (b - a) * f;
      } else {
        const k0 = Math.max(0, Math.floor(pos));
        const k1 = Math.min(peaks.length, Math.ceil(pos + peaksPerPx));
        for (let k = k0; k < k1; k++) if (peaks[k] > peak) peak = peaks[k];
      }
      const h = Math.min(1, peak * gain) * amp;
      if (h < 0.25) continue;
      ctx.rect(i, mid - h, 1, h * 2);
    }
    ctx.fill();
    ctx.fillStyle = 'rgba(0, 0, 0, 0.25)';
    ctx.fillRect(0, Math.round(mid), w, 1);
  }, [peaks, rate, pps, x0, w, height, mediaIn, speed, volume, dim]);

  if (w <= 0) return null;
  return <canvas ref={ref} className="tl-wave" style={{ left: x0, width: w, height }} />;
}
