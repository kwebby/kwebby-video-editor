/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';

interface SplitProps {
  direction: 'row' | 'column';
  /** Initial size of the FIRST pane, as a fraction (0..1) of the container. */
  initial: number;
  min?: number; // px for each pane
  /** localStorage key to remember the size between sessions. */
  storageKey?: string;
  children: [ReactNode, ReactNode];
  className?: string;
}

/** Two resizable panes with a draggable gutter (docked-panel layout). */
export function Split({ direction, initial, min = 120, storageKey, children, className }: SplitProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [ratio, setRatio] = useState(() => {
    if (!storageKey) return initial;
    try {
      const v = Number(localStorage.getItem(`split:${storageKey}`));
      return v > 0 && v < 1 ? v : initial;
    } catch {
      return initial;
    }
  });

  useEffect(() => {
    if (!storageKey) return;
    try {
      localStorage.setItem(`split:${storageKey}`, String(ratio));
    } catch {
      /* ignore */
    }
  }, [ratio, storageKey]);

  const onPointerDown = useCallback(
    (e: React.PointerEvent) => {
      e.preventDefault();
      const el = ref.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const total = direction === 'row' ? rect.width : rect.height;
      const origin = direction === 'row' ? rect.left : rect.top;
      const move = (ev: PointerEvent) => {
        const pos = (direction === 'row' ? ev.clientX : ev.clientY) - origin;
        const clamped = Math.min(total - min, Math.max(min, pos));
        setRatio(clamped / total);
      };
      const up = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        document.body.style.cursor = '';
      };
      document.body.style.cursor = direction === 'row' ? 'col-resize' : 'row-resize';
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    },
    [direction, min],
  );

  return (
    <div ref={ref} className={`split split-${direction} ${className ?? ''}`}>
      <div className="split-pane" style={{ flexBasis: `${ratio * 100}%` }}>
        {children[0]}
      </div>
      <div className={`split-gutter split-gutter-${direction}`} onPointerDown={onPointerDown} />
      <div className="split-pane split-pane-rest">{children[1]}</div>
    </div>
  );
}
