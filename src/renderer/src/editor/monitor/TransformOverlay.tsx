/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
/**
 * Interaction layer on top of the Program monitor stage (Premiere's direct manipulation):
 *  - Selection tool: click selects the topmost visible clip (inverse-transform hit test); drag moves it; 8 handles
 *    scale it (media/text: uniform; shapes: width/height, Shift keeps proportions); the top handle rotates
 *    (Shift snaps to 15°); Alt/Option scales from the centre; double-click a text clip edits it inline.
 *  - Type tool: click creates a text clip at that point and opens the inline editor.
 *  - Rectangle / Ellipse tools: drag a box (Shift = square/circle, Alt = from centre) or click for a default size.
 *  - Hand tool: pans the zoomed monitor.
 * Every drag is one undo step (beginGesture → editSilently → endGesture).
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { DEFAULT_GRAPHIC_DURATION, createShapeClip, createTextClip, getActiveSequence, layersAt, withLinked } from '@shared/model';
import { freeVideoTrack, placeGraphic } from '@shared/ops';
import type { Clip, MediaItem, Sequence, TextClip } from '@shared/types';
import { getSequence, useEditor } from '../store';
import { fontString } from '../graphics';
import { getMediaMap } from './controls';
import { hitTest, layerGeom, rotateVec, toLocal, type LayerGeom, type NaturalSize } from './geometry';

interface OverlayProps {
  seq: Sequence;
  media: Map<string, MediaItem>;
  zoom: number;
  ox: number;
  oy: number;
  stageRef: RefObject<HTMLDivElement | null>;
  viewportRef: RefObject<HTMLDivElement | null>;
  natural: (mediaId: string) => NaturalSize | undefined;
  editingId: string | null;
  setEditingId: (id: string | null) => void;
  /** Bumped when decoded media sizes change. */
  revision: number;
}

type Handle = 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'nw';
const HANDLES: { id: Handle; hx: number; hy: number }[] = [
  { id: 'nw', hx: -1, hy: -1 },
  { id: 'n', hx: 0, hy: -1 },
  { id: 'ne', hx: 1, hy: -1 },
  { id: 'e', hx: 1, hy: 0 },
  { id: 'se', hx: 1, hy: 1 },
  { id: 's', hx: 0, hy: 1 },
  { id: 'sw', hx: -1, hy: 1 },
  { id: 'w', hx: -1, hy: 0 },
];
const ROT_STEM = 26;
const round1 = (n: number) => Math.round(n * 10) / 10;

function resizeCursor(hx: number, hy: number, rotation: number): string {
  const a = (((Math.atan2(hy, hx) * 180) / Math.PI + rotation) % 180 + 180) % 180;
  if (a < 22.5 || a >= 157.5) return 'ew-resize';
  if (a < 67.5) return 'nwse-resize';
  if (a < 112.5) return 'ns-resize';
  return 'nesw-resize';
}

/** Id of the first selected clip that is visible at the playhead (null while playing). */
function useActiveVisualId(): string | null {
  return useEditor((s) => {
    if (s.playing || !s.selection.length) return null;
    const seq = getActiveSequence(s.project);
    const vis = layersAt(seq, getMediaMap(s.project), s.playhead);
    for (const id of s.selection) if (vis.some((l) => l.clip.id === id)) return id;
    return null;
  });
}

export function TransformOverlay({ seq, media, zoom, ox, oy, stageRef, viewportRef, natural, editingId, setEditingId, revision }: OverlayProps) {
  const tool = useEditor((s) => s.tool);
  const activeId = useActiveVisualId();
  const [draft, setDraft] = useState<{ x: number; y: number; w: number; h: number; shape: 'rect' | 'ellipse' } | null>(null);
  const [guides, setGuides] = useState<{ v: boolean; h: boolean } | null>(null);
  const [dragging, setDragging] = useState(false);
  void revision;

  const W = seq.settings.width;
  const H = seq.settings.height;
  const clip = activeId ? seq.clips.find((c) => c.id === activeId) : undefined;
  const geom = clip ? layerGeom(clip, media, seq.settings, natural) : null;
  const track = clip ? seq.tracks.find((t) => t.id === clip.trackId) : undefined;
  const locked = !!track?.locked;

  /** client → sequence pixels */
  const toSeq = useCallback(
    (clientX: number, clientY: number) => {
      const r = stageRef.current!.getBoundingClientRect();
      return { x: (clientX - r.left) / zoom, y: (clientY - r.top) / zoom };
    },
    [stageRef, zoom],
  );

  /* ---------------------------------------------------------- creation */

  const createText = (p: { x: number; y: number }) => {
    const st = useEditor.getState();
    let id = '';
    st.edit('Add Text', (_p, s) => {
      const t = st.playhead;
      const trackId = freeVideoTrack(s, t, t + DEFAULT_GRAPHIC_DURATION);
      const c = createTextClip(trackId, t, s, 'Your text');
      c.transform.x = Math.round(p.x - s.settings.width / 2);
      c.transform.y = Math.round(p.y - s.settings.height / 2);
      placeGraphic(s, c);
      if (s.clips.includes(c)) id = c.id;
    });
    if (!id) return;
    st.setSelection([id]);
    st.setTool('select');
    setEditingId(id);
  };

  const createShape = (shape: 'rect' | 'ellipse', box: { x: number; y: number; w: number; h: number } | null, at: { x: number; y: number }) => {
    const st = useEditor.getState();
    let id = '';
    st.edit(shape === 'rect' ? 'Add Rectangle' : 'Add Ellipse', (_p, s) => {
      const t = st.playhead;
      const trackId = freeVideoTrack(s, t, t + DEFAULT_GRAPHIC_DURATION);
      const SW = s.settings.width;
      const SH = s.settings.height;
      const size = box
        ? { width: Math.max(2, Math.round(box.w)), height: Math.max(2, Math.round(box.h)), x: Math.round(box.x + box.w / 2 - SW / 2), y: Math.round(box.y + box.h / 2 - SH / 2) }
        : { width: Math.round(SW * 0.3), height: Math.round(shape === 'ellipse' ? SW * 0.3 : SH * 0.2), x: Math.round(at.x - SW / 2), y: Math.round(at.y - SH / 2) };
      const c = createShapeClip(trackId, t, s, shape, size);
      placeGraphic(s, c);
      if (s.clips.includes(c)) id = c.id;
    });
    if (!id) return;
    st.setSelection([id]);
    st.setTool('select');
  };

  const startShapeDraw = (e: React.PointerEvent, shape: 'rect' | 'ellipse') => {
    const p0 = toSeq(e.clientX, e.clientY);
    let box: { x: number; y: number; w: number; h: number } | null = null;
    const move = (ev: PointerEvent) => {
      const q = toSeq(ev.clientX, ev.clientY);
      let dx = q.x - p0.x;
      let dy = q.y - p0.y;
      if (ev.shiftKey) {
        const m = Math.max(Math.abs(dx), Math.abs(dy));
        dx = Math.sign(dx || 1) * m;
        dy = Math.sign(dy || 1) * m;
      }
      if (Math.hypot(dx, dy) * zoom < 4) {
        box = null;
        setDraft(null);
        return;
      }
      box = ev.altKey
        ? { x: p0.x - Math.abs(dx), y: p0.y - Math.abs(dy), w: Math.abs(dx) * 2, h: Math.abs(dy) * 2 }
        : { x: Math.min(p0.x, p0.x + dx), y: Math.min(p0.y, p0.y + dy), w: Math.abs(dx), h: Math.abs(dy) };
      setDraft({ ...box, shape });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setDraft(null);
      createShape(shape, box, p0);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  /* ------------------------------------------------------------- select */

  const hitAt = (p: { x: number; y: number }): Clip | null => {
    const st = useEditor.getState();
    const s = getSequence();
    const mm = getMediaMap(st.project);
    const layers = layersAt(s, mm, st.playhead);
    const slop = 4 / zoom;
    // keep working on the selected clip when it is under the pointer, even if something covers it
    const sel = layers.find((l) => l.clip.id === st.selection[0]);
    if (sel && hitTest(layerGeom(sel.clip, mm, s.settings, natural), p.x, p.y, slop)) return sel.clip;
    for (let i = layers.length - 1; i >= 0; i--) {
      const l = layers[i];
      if (l.clip.transform.opacity <= 0) continue;
      if (hitTest(layerGeom(l.clip, mm, s.settings, natural), p.x, p.y, slop)) return l.clip;
    }
    return null;
  };

  const select = (c: Clip) => {
    const st = useEditor.getState();
    if (st.selection[0] === c.id) return;
    const ids = st.linkedSelection ? [c.id, ...[...withLinked(getSequence(), [c.id])].filter((x) => x !== c.id)] : [c.id];
    st.setSelection(ids);
  };

  const startMove = (e: React.PointerEvent, c: Clip) => {
    const st = useEditor.getState();
    const p0 = toSeq(e.clientX, e.clientY);
    const t0 = { ...c.transform };
    let began = false;
    const move = (ev: PointerEvent) => {
      const q = toSeq(ev.clientX, ev.clientY);
      let dx = q.x - p0.x;
      let dy = q.y - p0.y;
      if (!began) {
        if (Math.hypot(dx, dy) * zoom < 3) return;
        began = true;
        st.beginGesture();
        setDragging(true);
      }
      if (ev.shiftKey) {
        if (Math.abs(dx) > Math.abs(dy)) dy = 0;
        else dx = 0;
      }
      let nx = t0.x + dx;
      let ny = t0.y + dy;
      const snap = useEditor.getState().snapping && !(ev.metaKey || ev.ctrlKey);
      const tol = 8 / zoom;
      const gv = snap && Math.abs(nx) < tol;
      const gh = snap && Math.abs(ny) < tol;
      if (gv) nx = 0;
      if (gh) ny = 0;
      setGuides(gv || gh ? { v: gv, h: gh } : null);
      nx = round1(nx);
      ny = round1(ny);
      st.editSilently((_p, s) => {
        const cc = s.clips.find((x) => x.id === c.id);
        if (cc) {
          cc.transform.x = nx;
          cc.transform.y = ny;
        }
      });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setGuides(null);
      setDragging(false);
      if (began) useEditor.getState().endGesture('Position');
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const startPan = (e: React.PointerEvent) => {
    const vp = viewportRef.current;
    if (!vp) return;
    const sx = vp.scrollLeft;
    const sy = vp.scrollTop;
    const x0 = e.clientX;
    const y0 = e.clientY;
    const move = (ev: PointerEvent) => {
      vp.scrollLeft = sx - (ev.clientX - x0);
      vp.scrollTop = sy - (ev.clientY - y0);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || editingId) return;
    const p = toSeq(e.clientX, e.clientY);
    if (tool === 'text') {
      e.preventDefault();
      createText(p);
      return;
    }
    if (tool === 'rect' || tool === 'ellipse') {
      e.preventDefault();
      startShapeDraw(e, tool);
      return;
    }
    if (tool === 'hand') {
      e.preventDefault();
      startPan(e);
      return;
    }
    const hit = hitAt(p);
    if (!hit) {
      if (useEditor.getState().selection.length) useEditor.getState().setSelection([]);
      return;
    }
    e.preventDefault();
    select(hit);
    const tr = getSequence().tracks.find((t) => t.id === hit.trackId);
    if (!tr?.locked) startMove(e, hit);
  };

  const onDoubleClick = (e: React.MouseEvent) => {
    if (tool !== 'select' && tool !== 'trackForward' && tool !== 'ripple' && tool !== 'slip') return;
    const hit = hitAt(toSeq(e.clientX, e.clientY));
    if (hit?.type === 'text') {
      select(hit);
      setEditingId(hit.id);
    }
  };

  /* ------------------------------------------------------------ handles */

  const startHandle = (e: React.PointerEvent, h: (typeof HANDLES)[number] | 'rot') => {
    if (e.button !== 0 || !clip || !geom || locked) return;
    e.preventDefault();
    e.stopPropagation();
    const st = useEditor.getState();
    const g0: LayerGeom = { ...geom };
    const c0 = structuredClone(clip);
    const t0 = c0.transform;
    st.beginGesture();
    setDragging(true);
    const p0 = toSeq(e.clientX, e.clientY);
    let prevA = Math.atan2(p0.y - g0.cy, p0.x - g0.cx);
    let acc = 0;
    const apply = (fn: (c: Clip) => void) =>
      st.editSilently((_p, s) => {
        const cc = s.clips.find((x) => x.id === c0.id);
        if (cc) fn(cc);
      });

    const move = (ev: PointerEvent) => {
      const q = toSeq(ev.clientX, ev.clientY);
      if (h === 'rot') {
        const a = Math.atan2(q.y - g0.cy, q.x - g0.cx);
        let d = a - prevA;
        if (d > Math.PI) d -= Math.PI * 2;
        if (d < -Math.PI) d += Math.PI * 2;
        acc += d;
        prevA = a;
        let deg = t0.rotation + (acc * 180) / Math.PI;
        deg = ev.shiftKey ? Math.round(deg / 15) * 15 : round1(deg);
        apply((c) => (c.transform.rotation = deg));
        return;
      }
      const L = toLocal(g0, q.x, q.y);
      const fromCenter = ev.altKey;
      const s0 = Math.max(1e-3, Math.abs(g0.scale));
      const sw = g0.w * s0;
      const sh = g0.h * s0;
      const A = fromCenter ? { x: 0, y: 0 } : { x: (-h.hx * sw) / 2, y: (-h.hy * sh) / 2 };
      if (c0.type === 'shape') {
        let nw = sw;
        let nh = sh;
        if (h.hx) nw = fromCenter ? 2 * Math.abs(L.x) : Math.max(2, h.hx * (L.x - A.x));
        if (h.hy) nh = fromCenter ? 2 * Math.abs(L.y) : Math.max(2, h.hy * (L.y - A.y));
        if (ev.shiftKey) {
          const k = h.hx && h.hy ? Math.max(nw / sw, nh / sh) : h.hx ? nw / sw : nh / sh;
          nw = sw * k;
          nh = sh * k;
        }
        nw = Math.max(2, nw);
        nh = Math.max(2, nh);
        const cl = fromCenter
          ? { x: 0, y: 0 }
          : { x: h.hx ? A.x + (h.hx * nw) / 2 : 0, y: h.hy ? A.y + (h.hy * nh) / 2 : 0 };
        const cw = rotateVec(g0.rotation, cl.x, cl.y);
        const width = Math.round(nw / s0);
        const height = Math.round(nh / s0);
        apply((c) => {
          if (c.type !== 'shape') return;
          c.width = Math.max(1, width);
          c.height = Math.max(1, height);
          c.transform.x = round1(t0.x + cw.x);
          c.transform.y = round1(t0.y + cw.y);
        });
        return;
      }
      // uniform scale (media / text)
      const v0 = fromCenter ? { x: (h.hx * sw) / 2, y: (h.hy * sh) / 2 } : { x: h.hx * sw, y: h.hy * sh };
      const dd = v0.x * v0.x + v0.y * v0.y;
      if (dd < 1e-6) return;
      const k = Math.max(0.01 / s0, ((L.x - A.x) * v0.x + (L.y - A.y) * v0.y) / dd);
      const scale = Math.max(0.01, Math.round(t0.scale * k * 1000) / 1000);
      const kk = scale / t0.scale;
      const cl = fromCenter ? { x: 0, y: 0 } : { x: A.x + (v0.x * kk) / 2, y: A.y + (v0.y * kk) / 2 };
      const cw = rotateVec(g0.rotation, cl.x, cl.y);
      apply((c) => {
        c.transform.scale = scale;
        c.transform.x = round1(t0.x + cw.x);
        c.transform.y = round1(t0.y + cw.y);
      });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setDragging(false);
      useEditor.getState().endGesture(h === 'rot' ? 'Rotation' : c0.type === 'shape' ? 'Shape Size' : 'Scale');
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  /* -------------------------------------------------------------- render */

  const cursor =
    tool === 'text' ? 'text' : tool === 'rect' || tool === 'ellipse' ? 'crosshair' : tool === 'hand' ? 'grab' : 'default';
  const editingClip = editingId ? seq.clips.find((c) => c.id === editingId && c.type === 'text') as TextClip | undefined : undefined;

  useEffect(() => {
    if (editingId && !editingClip) setEditingId(null);
  }, [editingId, editingClip, setEditingId]);

  const sw = geom ? Math.abs(geom.w * geom.scale) * zoom : 0;
  const sh = geom ? Math.abs(geom.h * geom.scale) * zoom : 0;

  return (
    <div className={`pm-interact ${dragging ? 'dragging' : ''}`} style={{ cursor }} onPointerDown={onPointerDown} onDoubleClick={onDoubleClick}>
      <svg className="pm-overlay" style={{ left: ox, top: oy, width: W * zoom, height: H * zoom }} width={W * zoom} height={H * zoom}>
        {guides?.v && <line className="pm-guide" x1={(W / 2) * zoom} y1={0} x2={(W / 2) * zoom} y2={H * zoom} />}
        {guides?.h && <line className="pm-guide" x1={0} y1={(H / 2) * zoom} x2={W * zoom} y2={(H / 2) * zoom} />}
        {draft && (
          draft.shape === 'rect' ? (
            <rect className="pm-draft" x={draft.x * zoom} y={draft.y * zoom} width={draft.w * zoom} height={draft.h * zoom} />
          ) : (
            <ellipse className="pm-draft" cx={(draft.x + draft.w / 2) * zoom} cy={(draft.y + draft.h / 2) * zoom} rx={(draft.w / 2) * zoom} ry={(draft.h / 2) * zoom} />
          )
        )}
        {geom && clip && !editingClip && (
          <g transform={`translate(${geom.cx * zoom} ${geom.cy * zoom}) rotate(${geom.rotation})`} className={locked ? 'locked' : ''}>
            <rect className="pm-sel" x={-sw / 2} y={-sh / 2} width={sw} height={sh} />
            {!locked && tool !== 'text' && tool !== 'rect' && tool !== 'ellipse' && (
              <>
                <line className="pm-stem" x1={0} y1={-sh / 2} x2={0} y2={-sh / 2 - ROT_STEM} />
                <circle
                  className="pm-handle rot"
                  cx={0}
                  cy={-sh / 2 - ROT_STEM}
                  r={5}
                  onPointerDown={(e) => startHandle(e, 'rot')}
                >
                  <title>Rotate (Shift: 15° steps)</title>
                </circle>
                {HANDLES.map((h) => (
                  <rect
                    key={h.id}
                    className="pm-handle"
                    x={(h.hx * sw) / 2 - 4}
                    y={(h.hy * sh) / 2 - 4}
                    width={8}
                    height={8}
                    style={{ cursor: resizeCursor(h.hx, h.hy, geom.rotation) }}
                    onPointerDown={(e) => startHandle(e, h)}
                  >
                    <title>{clip.type === 'shape' ? 'Resize (Shift: keep proportions, Alt: from centre)' : 'Scale (Alt: from centre)'}</title>
                  </rect>
                ))}
                <circle className="pm-anchor" cx={0} cy={0} r={3.5} />
              </>
            )}
          </g>
        )}
      </svg>
      {editingClip && (
        <InlineTextEditor
          key={editingClip.id}
          clip={editingClip}
          geom={layerGeom(editingClip, media, seq.settings, natural)}
          zoom={zoom}
          ox={ox}
          oy={oy}
          onDone={() => setEditingId(null)}
        />
      )}
    </div>
  );
}

/* ------------------------------------------------------------ text edit */

interface EditorProps {
  clip: TextClip;
  geom: LayerGeom;
  zoom: number;
  ox: number;
  oy: number;
  onDone: () => void;
}

/**
 * contentEditable overlay styled like the rendered text (the canvas layer is hidden meanwhile). Typing updates the
 * clip live; commit on blur, Escape or Cmd/Ctrl+Enter — the whole session is one undo step. Empty text deletes the clip.
 */
function InlineTextEditor({ clip, geom, zoom, ox, oy, onDone }: EditorProps) {
  const ref = useRef<HTMLDivElement>(null);
  const done = useRef(false);
  const unmountTimer = useRef(0);
  const id = clip.id;

  useLayoutEffect(() => {
    // StrictMode re-runs this effect on the same instance: cancel the commit scheduled by the simulated unmount
    window.clearTimeout(unmountTimer.current);
    const el = ref.current!;
    el.innerText = clip.text;
    useEditor.getState().beginGesture();
    el.focus();
    const range = document.createRange();
    range.selectNodeContents(el);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
    return () => {
      const text = readText();
      unmountTimer.current = window.setTimeout(() => commit(text), 0);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function readText(): string {
    return (ref.current?.innerText ?? '').replace(/\n$/, '');
  }

  const push = () => {
    const text = readText();
    useEditor.getState().editSilently((_p, s) => {
      const c = s.clips.find((x) => x.id === id);
      if (c && c.type === 'text') {
        c.text = text;
        c.name = text.split('\n')[0].slice(0, 32) || 'Text';
      }
    });
  };

  function commit(finalText?: string) {
    if (done.current) return;
    done.current = true;
    const text = finalText ?? readText();
    const st = useEditor.getState();
    const empty = !text.trim();
    st.editSilently((_p, s) => {
      if (empty) {
        s.clips = s.clips.filter((x) => x.id !== id);
        s.transitions = s.transitions.filter((x) => x.clipAId !== id && x.clipBId !== id);
      } else {
        const c = s.clips.find((x) => x.id === id);
        if (c && c.type === 'text') {
          c.text = text;
          c.name = text.split('\n')[0].slice(0, 32) || 'Text';
        }
      }
    });
    st.endGesture(empty ? 'Delete Text' : 'Edit Text');
    if (empty) st.setSelection(st.selection.filter((x) => x !== id));
    onDone();
  }

  const s = clip.style;
  const k = Math.abs(geom.scale) * zoom;
  const pad = s.background ? s.backgroundPadding * k : 0;
  return (
    <div
      ref={ref}
      className="pm-text-editor"
      contentEditable="plaintext-only"
      suppressContentEditableWarning
      spellCheck={false}
      role="textbox"
      aria-multiline
      aria-label="Edit text"
      style={{
        left: ox + geom.cx * zoom,
        top: oy + geom.cy * zoom,
        transform: `translate(-50%, -50%) rotate(${geom.rotation}deg)`,
        font: fontString(s, s.fontSize * k),
        color: s.color,
        textAlign: s.align,
        lineHeight: s.lineHeight,
        letterSpacing: `${s.letterSpacing * k}px`,
        padding: `${pad}px`,
        background: s.background ?? 'transparent',
        borderRadius: s.background ? 4 : 0,
        WebkitTextStroke: s.strokeWidth > 0 ? `${s.strokeWidth * 2 * k}px ${s.strokeColor}` : undefined,
        paintOrder: 'stroke fill',
        textShadow: s.shadow ? `0 ${Math.max(1, s.fontSize * 0.04 * k)}px ${Math.max(2, s.fontSize * 0.12 * k)}px rgba(0,0,0,0.55)` : undefined,
      }}
      onInput={push}
      onBlur={() => commit()}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape' || (e.key === 'Enter' && (e.metaKey || e.ctrlKey))) {
          e.preventDefault();
          ref.current?.blur();
        }
      }}
    />
  );
}
