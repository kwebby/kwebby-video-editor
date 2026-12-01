/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { clipEnd, sequenceDuration, transitionWindow } from '@shared/model';
import type { Clip, Seconds } from '@shared/types';
import { Plus, X } from 'lucide-react';
import { Panel } from '../../components/Panel';
import { useApp } from '../../app-store';
import { shortcut } from '../../pages/page-utils';
import { getSequence, useEditor, useMediaMap, useSequence } from '../store';
import { BOTTOM_PAD, HEADER_W, RULER_H, computeLayout } from './layout';
import { Lane, type LaneTransition } from './Lane';
import { Ruler } from './Ruler';
import { TrackHeader } from './TrackHeader';
import { DragOverlays, DragTip, InOutBand, PlayheadLine } from './Overlays';
import { TimelineToolbar } from './TimelineToolbar';
import { ZoomBar } from './ZoomBar';
import { TimelineContextMenu } from './ContextMenu';
import { useDragSourceCapture, useTimelineInteractions } from './interactions';
import { useTimelineUi } from './tl-store';
import './timeline.css';

const MIN_PPS = 0.5;
const MAX_PPS = 2000;
const EMPTY_SYNC = new Map<string, number>();

/**
 * Timeline panel (Premiere-style): toolbar, sticky ruler, sticky track headers, clip lanes, playhead and zoom bar.
 * One native scroll container handles both axes; the ruler and the header column are `position: sticky`.
 */
export function Timeline() {
  const seq = useSequence();
  const media = useMediaMap();
  const pps = useEditor((s) => s.pxPerSecond);
  const focused = useEditor((s) => s.focus === 'timeline');
  const selection = useEditor((s) => s.selection);
  const selectedTransitionId = useEditor((s) => s.selectedTransitionId);
  const tool = useEditor((s) => s.tool);
  const setFocus = useEditor((s) => s.setFocus);
  const sequences = useEditor((s) => s.project.sequences);
  const openIds = useEditor((s) => s.openSequenceIds);

  // One tab per open sequence (the active one is always shown), like Premiere's timeline tabs.
  const tabs = useMemo(() => {
    const ids = openIds.filter((id) => sequences.some((s) => s.id === id));
    if (!ids.includes(seq.id)) ids.push(seq.id);
    return ids.map((id) => sequences.find((s) => s.id === id)!);
  }, [openIds, sequences, seq.id]);

  const scrollRef = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState({ w: 900, h: 300 });
  const [win, setWin] = useState({ start: 0, end: 120 });
  const lastScroll = useRef(0);
  const prevPps = useRef(pps);
  const zoomAnchor = useRef<{ t: Seconds; x: number } | null>(null);

  useDragSourceCapture();

  /* ------------------------------------------------------- derived */

  const layout = useMemo(() => computeLayout(seq.tracks), [seq.tracks]);
  const duration = useMemo(() => sequenceDuration(seq), [seq]);
  const selectionSet = useMemo(() => new Set(selection), [selection]);
  const anySolo = useMemo(() => seq.tracks.some((t) => t.kind === 'audio' && t.solo), [seq.tracks]);

  const clipsByTrack = useMemo(() => {
    const map = new Map<string, Clip[]>();
    for (const c of seq.clips) {
      const list = map.get(c.trackId);
      if (list) list.push(c);
      else map.set(c.trackId, [c]);
    }
    return map;
  }, [seq.clips]);

  const transitionsByTrack = useMemo(() => {
    const map = new Map<string, LaneTransition[]>();
    for (const tr of seq.transitions) {
      const w = transitionWindow(seq, tr);
      if (!w) continue;
      const list = map.get(tr.trackId) ?? [];
      list.push({ tr, cut: w.cut });
      map.set(tr.trackId, list);
    }
    return map;
  }, [seq]);

  /** Linked clips that slipped out of sync: offset in frames relative to the group's first video clip. */
  const sync = useMemo(() => {
    const groups = new Map<string, Clip[]>();
    for (const c of seq.clips) {
      if (!c.linkId || c.type !== 'media') continue;
      const g = groups.get(c.linkId);
      if (g) g.push(c);
      else groups.set(c.linkId, [c]);
    }
    if (!groups.size) return EMPTY_SYNC;
    const out = new Map<string, number>();
    const fps = seq.settings.fps;
    for (const g of groups.values()) {
      if (g.length < 2) continue;
      const ref = g[0];
      const base = ref.type === 'media' ? ref.start - ref.in / ref.speed : ref.start;
      for (const c of g) {
        if (c === ref || c.type !== 'media') continue;
        const off = Math.round((c.start - c.in / c.speed - base) * fps);
        if (off !== 0) {
          out.set(c.id, off);
          out.set(ref.id, -off);
        }
      }
    }
    return out.size ? out : EMPTY_SYNC;
  }, [seq.clips, seq.settings.fps]);

  const lanesW = Math.max(100, viewport.w - HEADER_W);
  const contentSeconds = Math.max(duration + Math.max(10, (lanesW * 0.6) / pps), seq.markOut ?? 0, lanesW / pps);
  const contentW = Math.ceil(HEADER_W + contentSeconds * pps);
  const rowsH = Math.max(layout.height + BOTTOM_PAD, viewport.h - RULER_H);

  /* --------------------------------------------------- view window */

  const updateWindow = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const p = useEditor.getState().pxPerSecond;
    const vw = Math.max(100, el.clientWidth - HEADER_W);
    const chunk = vw / 2 / p;
    const vs = el.scrollLeft / p;
    const ve = (el.scrollLeft + vw) / p;
    const qs = Math.max(0, Math.floor(vs / chunk) * chunk - chunk);
    const qe = Math.ceil(ve / chunk) * chunk + chunk;
    setWin((w) => (Math.abs(w.start - qs) < 1e-9 && Math.abs(w.end - qe) < 1e-9 ? w : { start: qs, end: qe }));
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    let raf = 0;
    const onScroll = () => {
      lastScroll.current = el.scrollLeft;
      if (!raf)
        raf = requestAnimationFrame(() => {
          raf = 0;
          updateWindow();
          useEditor.getState().setScrollLeft(el.scrollLeft);
        });
    };
    const ro = new ResizeObserver(() => {
      setViewport((v) => (v.w === el.clientWidth && v.h === el.clientHeight ? v : { w: el.clientWidth, h: el.clientHeight }));
      updateWindow();
    });
    ro.observe(el);
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      ro.disconnect();
      el.removeEventListener('scroll', onScroll);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [updateWindow]);

  /* ----------------------------------------------------------- zoom */

  const zoomTo = useCallback((next: number, anchor: { t: Seconds; x: number }) => {
    const s = useEditor.getState();
    const clamped = Math.min(MAX_PPS, Math.max(MIN_PPS, next));
    if (Math.abs(clamped - s.pxPerSecond) < 1e-9) return;
    zoomAnchor.current = anchor;
    s.setZoom(clamped);
  }, []);

  // keep the anchor time under the same pixel after a zoom (default anchor: playhead if visible, else left edge)
  useLayoutEffect(() => {
    const el = scrollRef.current;
    const prev = prevPps.current;
    prevPps.current = pps;
    if (!el || prev === pps) return;
    let a = zoomAnchor.current;
    zoomAnchor.current = null;
    if (!a) {
      // the DOM value is current unless the narrower content (zoom out) just clamped it; then use the last scroll seen
      const maxSl = el.scrollWidth - el.clientWidth;
      const sl = el.scrollLeft >= maxSl - 1 && lastScroll.current > el.scrollLeft ? lastScroll.current : el.scrollLeft;
      const vw = el.clientWidth - HEADER_W;
      const ph = useEditor.getState().playhead;
      const phX = ph * prev - sl;
      a = phX >= 0 && phX <= vw ? { t: ph, x: phX } : { t: sl / prev, x: 0 };
    }
    el.scrollLeft = Math.max(0, a.t * pps - a.x);
    lastScroll.current = el.scrollLeft;
    updateWindow();
  }, [pps, updateWindow]);

  const zoomFit = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const dur = Math.max(1, sequenceDuration(getSequence()));
    const vw = el.clientWidth - HEADER_W - 24;
    zoomTo(vw / dur, { t: 0, x: 0 });
    el.scrollLeft = 0;
  }, [zoomTo]);

  const zoomStep = useCallback(
    (factor: number) => {
      const el = scrollRef.current;
      if (!el) return;
      const s = useEditor.getState();
      const vw = el.clientWidth - HEADER_W;
      const phX = s.playhead * s.pxPerSecond - el.scrollLeft;
      const anchor = phX >= 0 && phX <= vw ? { t: s.playhead, x: phX } : { t: (el.scrollLeft + vw / 2) / s.pxPerSecond, x: vw / 2 };
      zoomTo(s.pxPerSecond * factor, anchor);
    },
    [zoomTo],
  );

  useEffect(() => {
    const onFit = () => zoomFit();
    window.addEventListener('timeline:zoom-fit', onFit);
    return () => window.removeEventListener('timeline:zoom-fit', onFit);
  }, [zoomFit]);

  // Cmd/Ctrl/Alt + wheel (and trackpad pinch) zooms at the pointer; Shift + wheel scrolls horizontally.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) {
        e.preventDefault();
        const r = el.getBoundingClientRect();
        const x = Math.max(0, e.clientX - r.left - HEADER_W);
        const p = useEditor.getState().pxPerSecond;
        const t = (el.scrollLeft + x) / p;
        const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
        const factor = Math.exp(-dy * (e.ctrlKey && !e.metaKey && Math.abs(dy) < 40 ? 0.012 : 0.0025));
        zoomTo(p * factor, { t, x });
      } else if (e.shiftKey && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        e.preventDefault();
        el.scrollLeft += e.deltaY;
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomTo]);

  /* ------------------------------------------- playhead auto-follow */

  useEffect(() => {
    return useEditor.subscribe((s, prev) => {
      if (s.playhead === prev.playhead) return;
      if (useTimelineUi.getState().dragging) return;
      const el = scrollRef.current;
      if (!el) return;
      const vw = el.clientWidth - HEADER_W;
      if (vw <= 0) return;
      const x = s.playhead * s.pxPerSecond;
      const sl = el.scrollLeft;
      if (x >= sl && x <= sl + vw - 2) return;
      if (s.playing && s.rate > 0) el.scrollLeft = Math.max(0, x - 8); // page forward
      else if (s.playing) el.scrollLeft = Math.max(0, x - vw + 8); // page backward
      else el.scrollLeft = Math.max(0, x - vw / 2);
      lastScroll.current = el.scrollLeft;
    });
  }, []);

  /* ---------------------------------------------------- interaction */

  const handlers = useTimelineInteractions({ scrollRef, layout, pps, zoomTo });

  const visible = (c: Clip) => c.start < win.end && clipEnd(c) > win.start;
  const empty = seq.clips.length === 0;

  return (
    <Panel
      tabs={tabs.map((t) => ({
        id: t.id,
        label: (
          <span className="tl-tab" title={`${t.name} · ${t.settings.width}×${t.settings.height} · ${t.settings.fps} fps`}>
            {t.name}
            {tabs.length > 1 && (
              <span
                role="button"
                tabIndex={-1}
                className="tl-tab-close"
                aria-label={`Close ${t.name}`}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  useEditor.getState().closeSequenceTab(t.id);
                }}
              >
                <X size={10} />
              </span>
            )}
          </span>
        ),
      }))}
      active={seq.id}
      onTab={(id) => useEditor.getState().setActiveSequence(id)}
      actions={
        <button className="icon-btn sm" title={`New Sequence (${shortcut('Cmd+N')})`} aria-label="New sequence" onClick={() => useApp.getState().setDialog({ kind: 'newSequence' })}>
          <Plus size={13} />
        </button>
      }
      focused={focused}
      onFocus={() => setFocus('timeline')}
      className="tl-panel"
    >
      <div className={`tl tool-${tool}`} style={{ '--tl-header-w': `${HEADER_W}px`, '--tl-ruler-h': `${RULER_H}px` } as React.CSSProperties}>
        <TimelineToolbar onZoomFit={zoomFit} onZoomStep={zoomStep} />
        <div className="tl-scroll" ref={scrollRef} onDragOver={handlers.onDragOver} onDragLeave={handlers.onDragLeave} onDrop={handlers.onDrop}>
          <div className="tl-content" style={{ width: contentW, height: RULER_H + rowsH }}>
            <Ruler
              scrollEl={scrollRef}
              pps={pps}
              fps={seq.settings.fps}
              viewportW={viewport.w}
              markIn={seq.markIn}
              markOut={seq.markOut}
              markers={seq.markers}
              endTime={duration}
              timeAt={handlers.timeAt}
            />
            <div
              className="tl-rows"
              style={{ height: rowsH }}
              onPointerDown={handlers.onPointerDown}
              onPointerMove={handlers.onPointerMove}
              onPointerLeave={handlers.onPointerLeave}
              onDoubleClick={handlers.onDoubleClick}
              onContextMenu={handlers.onContextMenu}
            >
              <div className="tl-headcol" />
              <InOutBand markIn={seq.markIn} markOut={seq.markOut} endTime={duration} pps={pps} height={rowsH} />
              {layout.rows.map((row) => {
                const t = row.track;
                const dim = t.kind === 'video' ? t.hidden : t.muted || (anySolo && !t.solo);
                const clips = (clipsByTrack.get(t.id) ?? []).filter(visible);
                const trs = (transitionsByTrack.get(t.id) ?? []).filter((x) => x.cut + x.tr.duration / 2 > win.start && x.cut - x.tr.duration / 2 < win.end);
                return (
                  <div key={t.id} className={`tl-row ${t.kind} ${t.targeted ? 'targeted' : ''}`} style={{ top: row.top, height: row.height }}>
                    <TrackHeader track={t} anySolo={anySolo} />
                    <Lane
                      row={row}
                      clips={clips}
                      transitions={trs}
                      pps={pps}
                      selection={selectionSet}
                      selectedTransitionId={selectedTransitionId}
                      media={media}
                      dim={dim}
                      winStart={win.start}
                      winEnd={win.end}
                      sync={sync}
                    />
                  </div>
                );
              })}
              <div className="tl-divider" style={{ top: layout.dividerTop }}>
                <div className="tl-divider-head" />
              </div>
              <DragOverlays layout={layout} pps={pps} height={rowsH} />
              <PlayheadLine height={rowsH} />
            </div>
          </div>
        </div>
        {empty && (
          <div className="tl-empty" style={{ left: HEADER_W }}>
            <div className="tl-empty-title">Drag media here</div>
            <div className="tl-empty-hint">
              or double-click a clip in the Project panel and press <kbd>,</kbd> (insert) / <kbd>.</kbd> (overwrite)
            </div>
          </div>
        )}
        <ZoomBar scrollEl={scrollRef} zoomTo={zoomTo} />
      </div>
      <TimelineContextMenu />
      <DragTip />
    </Panel>
  );
}
