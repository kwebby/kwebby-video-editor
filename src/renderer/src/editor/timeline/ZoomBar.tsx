/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
import { useEffect, useRef, useState } from 'react';
import { useEditor } from '../store';
import { HEADER_W } from './layout';
import { dragSession } from './gesture';

interface ZoomBarProps {
  scrollEl: React.RefObject<HTMLDivElement | null>;
  /** Zoom while keeping the time `t` at `x` pixels from the left of the lanes viewport. */
  zoomTo(pps: number, anchor: { t: number; x: number }): void;
}

/** Premiere-style horizontal scroll bar with zoom handles at both ends of the thumb. */
export function ZoomBar({ scrollEl, zoomTo }: ZoomBarProps) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [m, setM] = useState({ sl: 0, sw: 1, cw: 1, tw: 1 });

  useEffect(() => {
    const el = scrollEl.current;
    const tr = trackRef.current;
    if (!el || !tr) return;
    let raf = 0;
    const read = () => {
      raf = 0;
      setM({ sl: el.scrollLeft, sw: Math.max(1, el.scrollWidth - HEADER_W), cw: Math.max(1, el.clientWidth - HEADER_W), tw: Math.max(1, tr.clientWidth) });
    };
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(read);
    };
    read();
    el.addEventListener('scroll', schedule, { passive: true });
    const ro = new ResizeObserver(schedule);
    ro.observe(el);
    ro.observe(tr);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    return () => {
      el.removeEventListener('scroll', schedule);
      ro.disconnect();
      if (raf) cancelAnimationFrame(raf);
    };
  }, [scrollEl]);

  const frac = (v: number) => (v / m.sw) * m.tw;
  const thumbW = Math.max(24, frac(m.cw));
  const thumbL = Math.min(m.tw - thumbW, frac(m.sl));

  const onThumbDown = (e: React.PointerEvent, part: 'move' | 'left' | 'right') => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const el = scrollEl.current;
    if (!el) return;
    const sl0 = el.scrollLeft;
    const pps0 = useEditor.getState().pxPerSecond;
    const viewW = el.clientWidth - HEADER_W;
    const totalSec = (el.scrollWidth - HEADER_W) / pps0;
    const tw = m.tw;
    const thumbW0 = thumbW;
    dragSession(e, {
      threshold: 0,
      cursor: part === 'move' ? 'grabbing' : 'ew-resize',
      move: (_ev, d) => {
        if (part === 'move') {
          el.scrollLeft = sl0 + (d.dx / tw) * (el.scrollWidth - HEADER_W);
          return;
        }
        const w = Math.max(12, part === 'right' ? thumbW0 + d.dx : thumbW0 - d.dx);
        const viewSec = (w / tw) * totalSec;
        const pps = viewW / Math.max(0.05, viewSec);
        if (part === 'right') zoomTo(pps, { t: sl0 / pps0, x: 0 });
        else zoomTo(pps, { t: (sl0 + viewW) / pps0, x: viewW });
      },
      end: () => {},
    });
  };

  const onTrackDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || !trackRef.current) return;
    const el = scrollEl.current;
    if (!el) return;
    const r = trackRef.current.getBoundingClientRect();
    const x = e.clientX - r.left - thumbW / 2;
    el.scrollLeft = (x / m.tw) * m.sw;
  };

  return (
    <div className="tl-zoombar">
      <div className="tl-zoombar-pad" style={{ width: HEADER_W }} />
      <div className="tl-zoombar-track" ref={trackRef} onPointerDown={onTrackDown}>
        <div className="tl-zoombar-thumb" style={{ left: thumbL, width: thumbW }} onPointerDown={(e) => onThumbDown(e, 'move')}>
          <div className="tl-zoombar-handle left" onPointerDown={(e) => onThumbDown(e, 'left')} />
          <div className="tl-zoombar-handle right" onPointerDown={(e) => onThumbDown(e, 'right')} />
        </div>
      </div>
    </div>
  );
}
