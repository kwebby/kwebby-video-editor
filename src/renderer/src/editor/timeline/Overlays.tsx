/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
import { useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useEditor } from '../store';
import { HEADER_W, clipBox, px, type Layout } from './layout';
import { useTimelineUi } from './tl-store';

/** Vertical playhead line through all tracks, moved by a store subscription (no React render per frame). */
export function PlayheadLine({ height }: { height: number }) {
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
  return <div ref={ref} className="tl-playhead-line" style={{ height }} />;
}

/** Ghosts, snap line, marquee, razor line and transition drop target — all driven by the timeline UI store. */
export function DragOverlays({ layout, pps, height }: { layout: Layout; pps: number; height: number }) {
  const ghosts = useTimelineUi((s) => s.ghosts);
  const ghostMode = useTimelineUi((s) => s.ghostMode);
  const snapAt = useTimelineUi((s) => s.snapAt);
  const marquee = useTimelineUi((s) => s.marquee);
  const razorState = useTimelineUi((s) => s.razor);
  const razorTool = useEditor((s) => s.tool === 'razor');
  const razor = razorTool ? razorState : null;
  const dropCut = useTimelineUi((s) => s.dropCut);

  return (
    <>
      {ghosts?.map((g) => {
        const row = layout.byId.get(g.trackId);
        if (!row) return null;
        const { left, width } = clipBox(g.start, g.duration, pps);
        return (
          <div
            key={g.key}
            className={`tl-ghost ${g.kind} ${g.invalid ? 'invalid' : ''} ${ghostMode}`}
            style={{ left: HEADER_W + left, width, top: row.top + 1, height: row.height - 2 }}
          >
            {g.label && <span>{g.label}</span>}
          </div>
        );
      })}
      {ghostMode === 'insert' && ghosts && ghosts.length > 0 && (
        <div className="tl-insert-line" style={{ left: HEADER_W + px(ghosts[0].start, pps), height }} />
      )}
      {dropCut &&
        (() => {
          const row = layout.byId.get(dropCut.trackId);
          if (!row) return null;
          const { left, width } = clipBox(dropCut.start, dropCut.end - dropCut.start, pps);
          return <div className="tl-drop-cut" style={{ left: HEADER_W + left, width: Math.max(8, width), top: row.top + 2, height: row.height - 4 }} />;
        })()}
      {razor &&
        razor.trackIds.map((id) => {
          const row = layout.byId.get(id);
          if (!row) return null;
          return <div key={id} className="tl-razor-line" style={{ left: HEADER_W + px(razor.t, pps), top: row.top, height: row.height }} />;
        })}
      {marquee && (
        <div
          className="tl-marquee"
          style={{
            left: Math.min(marquee.x0, marquee.x1),
            top: Math.min(marquee.y0, marquee.y1),
            width: Math.abs(marquee.x1 - marquee.x0),
            height: Math.abs(marquee.y1 - marquee.y0),
          }}
        />
      )}
      {snapAt !== null && <div className="tl-snap-line" style={{ left: HEADER_W + px(snapAt, pps), height }} />}
    </>
  );
}

/** Sequence in/out range shading over the tracks. */
export function InOutBand({ markIn, markOut, endTime, pps, height }: { markIn?: number; markOut?: number; endTime: number; pps: number; height: number }) {
  if (markIn === undefined && markOut === undefined) return null;
  const a = markIn ?? 0;
  const b = markOut ?? Math.max(endTime, a);
  if (b <= a) return null;
  const { left, width } = clipBox(a, b - a, pps);
  return <div className="tl-inout" style={{ left: HEADER_W + left, width, height }} />;
}

/** Floating tooltip near the pointer (trim delta, move offset, slip in/out …). */
export function DragTip() {
  const tip = useTimelineUi((s) => s.tip);
  const ref = useRef<HTMLDivElement>(null);
  // keep the tip inside the window: flip to the left of / above the pointer near the edges
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !tip) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const x = tip.x + 14 + w > window.innerWidth - 4 ? tip.x - 14 - w : tip.x + 14;
    const y = tip.y + 18 + h > window.innerHeight - 4 ? tip.y - 12 - h : tip.y + 18;
    el.style.left = `${Math.max(4, x)}px`;
    el.style.top = `${Math.max(4, y)}px`;
  }, [tip]);
  if (!tip) return null;
  return createPortal(
    <div ref={ref} className="tl-tip" style={{ left: tip.x + 14, top: tip.y + 18 }}>
      {tip.lines.map((l, i) => (
        <div key={i}>{l}</div>
      ))}
    </div>,
    document.body,
  );
}
