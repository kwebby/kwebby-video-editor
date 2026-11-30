/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
import { memo, useEffect, useRef } from 'react';
import { moveMarker } from '@shared/ops';
import { toTimecode } from '@shared/time';
import type { Marker, Seconds } from '@shared/types';
import { getSequence, useEditor } from '../store';
import { HEADER_W, RULER_H, SNAP_PX, buildSnapPoints, findSnap, px, rulerSteps } from './layout';
import { dragSession, gestureApply } from './gesture';
import { useTimelineUi } from './tl-store';

interface RulerProps {
  scrollEl: React.RefObject<HTMLDivElement | null>;
  pps: number;
  fps: number;
  viewportW: number;
  markIn?: Seconds;
  markOut?: Seconds;
  markers: Marker[];
  endTime: Seconds;
  /** Time under a client x coordinate. */
  timeAt(clientX: number): Seconds;
}

function cssVar(name: string, fallback: string): string {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

/** Sticky ruler row: timecode ticks (canvas), in/out range, markers, playhead handle. Click/drag to scrub. */
export const Ruler = memo(function Ruler(p: RulerProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const canvasW = Math.max(0, p.viewportW - HEADER_W);
  const propsRef = useRef(p);
  propsRef.current = p;

  // draw ticks for the visible range; redrawn on scroll without re-rendering React
  useEffect(() => {
    const el = p.scrollEl.current;
    const canvas = canvasRef.current;
    if (!el || !canvas) return;
    let raf = 0;
    const colors = {
      tick: cssVar('--text-dim', '#5f5f68'),
      major: cssVar('--text-3', '#85858f'),
      label: cssVar('--text-2', '#b4b4bd'),
      line: cssVar('--line-strong', '#3a3a42'),
    };
    const draw = () => {
      raf = 0;
      const { pps, fps } = propsRef.current;
      const w = canvasW;
      const h = RULER_H;
      const dpr = window.devicePixelRatio || 1;
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const sl = el.scrollLeft;
      const t0 = sl / pps;
      const t1 = (sl + w) / pps;
      const { major, minor } = rulerSteps(pps, fps);
      const n = minor ? Math.max(1, Math.round(major / minor)) : 1;
      ctx.font = `10px ${cssFontMono}`;
      ctx.textBaseline = 'top';
      ctx.lineWidth = 1;
      const first = Math.floor(t0 / major);
      const last = Math.ceil(t1 / major);
      ctx.beginPath();
      ctx.strokeStyle = colors.tick;
      for (let m = first; m <= last; m++) {
        for (let j = 1; j < n; j++) {
          const t = m * major + (j * major) / n;
          const x = Math.round(t * pps - sl) + 0.5;
          if (x < -1 || x > w + 1) continue;
          const tall = n % 2 === 0 && j === n / 2;
          ctx.moveTo(x, h - (tall ? 7 : 4));
          ctx.lineTo(x, h);
        }
      }
      ctx.stroke();
      ctx.beginPath();
      ctx.strokeStyle = colors.major;
      ctx.fillStyle = colors.label;
      for (let m = first; m <= last; m++) {
        const t = m * major;
        if (t < 0) continue;
        const x = Math.round(t * pps - sl) + 0.5;
        if (x < -120 || x > w + 1) continue;
        ctx.moveTo(x, h - 12);
        ctx.lineTo(x, h);
        ctx.fillText(toTimecode(t, fps), x + 4, 5);
      }
      ctx.stroke();
      ctx.fillStyle = colors.line;
      ctx.fillRect(0, h - 1, w, 1);
    };
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(draw);
    };
    draw();
    el.addEventListener('scroll', schedule, { passive: true });
    return () => {
      el.removeEventListener('scroll', schedule);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [p.scrollEl, p.pps, p.fps, canvasW]);

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest('.tl-corner, .tl-marker')) return;
    e.preventDefault();
    const s = useEditor.getState();
    s.setPlaying(false);
    s.setSourcePlaying(false);
    const seq = getSequence();
    const points = buildSnapPoints(seq, null);
    const scrub = (clientX: number, shift: boolean) => {
      const st = useEditor.getState();
      let t = Math.max(0, propsRef.current.timeAt(clientX));
      // snapping follows the timeline toggle; Shift inverts it while scrubbing
      if (st.snapping !== shift) {
        const hit = findSnap(points, [t], SNAP_PX / st.pxPerSecond);
        if (hit) t = hit.at;
      }
      st.setPlayhead(t);
    };
    useTimelineUi.getState().set({ dragging: true });
    scrub(e.clientX, e.shiftKey);
    dragSession(e, {
      threshold: 0,
      scrollEl: p.scrollEl.current,
      autoScrollY: false,
      move: (ev) => scrub(ev.clientX, ev.shiftKey),
      end: () => useTimelineUi.getState().set({ dragging: false }),
    });
  };

  const inX = p.markIn !== undefined ? px(p.markIn, p.pps) : null;
  const outX = p.markOut !== undefined ? px(p.markOut, p.pps) : null;
  const bandL = inX ?? (outX !== null ? 0 : null);
  const bandR = outX ?? (inX !== null ? px(Math.max(p.endTime, p.markIn ?? 0), p.pps) : null);

  return (
    <div className="tl-ruler" onPointerDown={onPointerDown}>
      <div className="tl-corner" />
      <canvas ref={canvasRef} className="tl-ruler-canvas" style={{ width: canvasW, height: RULER_H }} />
      {bandL !== null && bandR !== null && bandR > bandL && (
        <div className="tl-ruler-inout" style={{ left: HEADER_W + bandL, width: bandR - bandL }}>
          {inX !== null && <span className="tl-ruler-mark in" />}
          {outX !== null && <span className="tl-ruler-mark out" />}
        </div>
      )}
      {p.markers.map((m) => (
        <MarkerFlag key={m.id} marker={m} pps={p.pps} timeAt={p.timeAt} scrollEl={p.scrollEl} fps={p.fps} />
      ))}
      <PlayheadHandle />
    </div>
  );
});

const cssFontMono = `'SF Mono', ui-monospace, 'Cascadia Mono', Consolas, Menlo, monospace`;

function MarkerFlag({
  marker,
  pps,
  fps,
  timeAt,
  scrollEl,
}: {
  marker: Marker;
  pps: number;
  fps: number;
  timeAt(x: number): Seconds;
  scrollEl: React.RefObject<HTMLDivElement | null>;
}) {
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const base = getSequence();
    const startT = marker.time;
    let began = false;
    dragSession(e, {
      scrollEl: scrollEl.current,
      autoScrollY: false,
      move: (ev, d) => {
        if (!began) {
          useEditor.getState().beginGesture();
          began = true;
        }
        const t = Math.max(0, startT + d.dx / pps);
        gestureApply(base, (seq) => moveMarker(seq, marker.id, t));
        useTimelineUi.getState().set({ tip: { x: ev.clientX, y: ev.clientY, lines: [toTimecode(t, fps)] } });
      },
      end: (ev, d) => {
        useTimelineUi.getState().set({ tip: null });
        if (began) useEditor.getState().endGesture('Move Marker');
        else if (ev && !d.moved) {
          const s = useEditor.getState();
          s.setPlaying(false);
          s.setPlayhead(marker.time);
        }
        void timeAt;
      },
    });
  };
  return (
    <div
      className="tl-marker"
      style={{ left: HEADER_W + px(marker.time, pps), ['--mk' as string]: marker.color }}
      title={`${marker.name || 'Marker'} · ${toTimecode(marker.time, fps)}`}
      onPointerDown={onPointerDown}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        useTimelineUi.getState().set({ menu: { x: e.clientX, y: e.clientY, target: { kind: 'marker', markerId: marker.id } } });
      }}
    />
  );
}

/** Blue playhead cap in the ruler. Positioned by a store subscription (no React render per frame). */
function PlayheadHandle() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const apply = () => {
      const s = useEditor.getState();
      if (ref.current) ref.current.style.transform = `translateX(${HEADER_W + s.playhead * s.pxPerSecond}px)`;
    };
    apply();
    return useEditor.subscribe((s, prev) => {
      if (s.playhead !== prev.playhead || s.pxPerSecond !== prev.pxPerSecond) apply();
    });
  }, []);
  return (
    <div ref={ref} className="tl-playhead-cap">
      <div className="tl-playhead-cap-shape" />
    </div>
  );
}
