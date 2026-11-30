/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
/**
 * Pointer drag plumbing for the timeline: a drag session with threshold, edge auto-scroll and Escape cancel, plus
 * `gestureApply`, which re-applies a live edit from the sequence captured at drag start (between
 * beginGesture / endGesture), so every pointer move starts from the same state and the drag is one undo step.
 */
import { produce } from 'immer';
import type { Sequence } from '@shared/types';
import { useEditor } from '../store';
import { HEADER_W, RULER_H } from './layout';

export interface DragDelta {
  /** Pointer movement in content pixels (includes any scrolling of the scroll element during the drag). */
  dx: number;
  dy: number;
  moved: boolean;
}

export interface DragOptions {
  threshold?: number;
  cursor?: string;
  /** Scroll element to auto-scroll while the pointer is near its edges (and to measure scrolled distance). */
  scrollEl?: HTMLElement | null;
  /** Auto-scroll horizontally / vertically (default: both when scrollEl is given). */
  autoScrollX?: boolean;
  autoScrollY?: boolean;
  move(ev: PointerEvent, d: DragDelta): void;
  end(ev: PointerEvent | null, d: DragDelta): void;
  /** Escape pressed during the drag. When omitted, Escape is ignored. */
  cancel?(): void;
}

let active: (() => void) | null = null;

export function dragSession(e: React.PointerEvent | PointerEvent, opts: DragOptions): void {
  active?.(); // only one drag at a time
  const threshold = opts.threshold ?? 3;
  const startX = e.clientX;
  const startY = e.clientY;
  const scrollEl = opts.scrollEl ?? null;
  const sl0 = scrollEl?.scrollLeft ?? 0;
  const st0 = scrollEl?.scrollTop ?? 0;
  const autoX = !!scrollEl && opts.autoScrollX !== false;
  const autoY = !!scrollEl && opts.autoScrollY !== false;
  let moved = false;
  let last: PointerEvent | null = null;
  let raf = 0;
  const target = (e.currentTarget ?? e.target) as Element | null;
  const pointerId = e.pointerId;
  try {
    target?.setPointerCapture?.(pointerId);
  } catch {
    /* capture is best effort */
  }
  if (opts.cursor) document.body.style.setProperty('--tl-drag-cursor', opts.cursor);
  document.body.classList.add('tl-dragging');
  if (opts.cursor) document.body.classList.add('tl-drag-cursor');

  const delta = (ev: { clientX: number; clientY: number }): DragDelta => ({
    dx: ev.clientX - startX + ((scrollEl?.scrollLeft ?? 0) - sl0),
    dy: ev.clientY - startY + ((scrollEl?.scrollTop ?? 0) - st0),
    moved,
  });

  const autoScroll = () => {
    raf = 0;
    if (!last || !scrollEl || !moved) return;
    const r = scrollEl.getBoundingClientRect();
    let vx = 0;
    let vy = 0;
    const zone = 32;
    if (autoX) {
      const l = r.left + HEADER_W;
      if (last.clientX < l + zone) vx = -Math.ceil(((l + zone - last.clientX) / zone) * 18);
      else if (last.clientX > r.right - zone) vx = Math.ceil(((last.clientX - (r.right - zone)) / zone) * 18);
    }
    if (autoY) {
      const t = r.top + RULER_H;
      if (last.clientY < t + 16) vy = -8;
      else if (last.clientY > r.bottom - 16) vy = 8;
    }
    if (!vx && !vy) return;
    const before = scrollEl.scrollLeft + scrollEl.scrollTop * 1e6;
    scrollEl.scrollLeft += vx;
    scrollEl.scrollTop += vy;
    if (scrollEl.scrollLeft + scrollEl.scrollTop * 1e6 !== before) opts.move(last, delta(last));
    raf = requestAnimationFrame(autoScroll);
  };

  const onMove = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return;
    last = ev;
    if (!moved) {
      if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < threshold) return;
      moved = true;
    }
    opts.move(ev, delta(ev));
    if (!raf && (autoX || autoY)) raf = requestAnimationFrame(autoScroll);
  };
  const cleanup = () => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onCancel);
    window.removeEventListener('keydown', onKey, true);
    if (raf) cancelAnimationFrame(raf);
    try {
      target?.releasePointerCapture?.(pointerId);
    } catch {
      /* ignore */
    }
    document.body.classList.remove('tl-dragging', 'tl-drag-cursor');
    document.body.style.removeProperty('--tl-drag-cursor');
    active = null;
  };
  const onUp = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return;
    cleanup();
    opts.end(ev, delta(ev));
  };
  const onCancel = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return;
    cleanup();
    if (opts.cancel) opts.cancel();
    else opts.end(null, delta(last ?? ev));
  };
  const onKey = (ev: KeyboardEvent) => {
    if (ev.key !== 'Escape' || !opts.cancel) return;
    ev.preventDefault();
    ev.stopPropagation();
    cleanup();
    opts.cancel();
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onCancel);
  window.addEventListener('keydown', onKey, true);
  active = () => {
    cleanup();
    opts.end(null, delta(last ?? { clientX: startX, clientY: startY }));
  };
}

/**
 * Live edit during a gesture: compute the new sequence from `base` (the sequence at drag start) and swap it into the
 * project with `editSilently`. Unchanged clips keep their identity, so memoised clip views don't re-render.
 */
export function gestureApply(base: Sequence, fn: (seq: Sequence) => void): void {
  const next = produce(base, (draft) => {
    fn(draft as Sequence);
  });
  useEditor.getState().editSilently((p) => {
    const i = p.sequences.findIndex((s) => s.id === base.id);
    if (i >= 0 && p.sequences[i] !== next) p.sequences[i] = next;
  });
}
