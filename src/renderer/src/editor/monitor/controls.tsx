/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
/**
 * Shared monitor controls: live timecode (updates without React re-renders), editable timecode, mini scrubber with
 * in/out + markers, transport buttons and Premiere-style glyphs that lucide doesn't have.
 */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type SVGProps } from 'react';
import { parseTimecode, toTimecode } from '@shared/time';
import type { Project } from '@shared/types';

/* ----------------------------------------------------------- helpers */

let mmRef: Project['media'] | null = null;
let mmCache = new Map<string, Project['media'][number]>();
/** Media map for a project, cached on the media array identity (safe to call at 60 fps). */
export function getMediaMap(project: Project): Map<string, Project['media'][number]> {
  if (project.media !== mmRef) {
    mmRef = project.media;
    mmCache = new Map(project.media.map((m) => [m.id, m]));
  }
  return mmCache;
}

export type Subscribe = (cb: () => void) => () => void;

/** Observe an element's content-box size. */
export function useElementSize<T extends HTMLElement>(): [React.RefObject<T | null>, { w: number; h: number }] {
  const ref = useRef<T | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setSize((prev) => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      return prev.w === w && prev.h === h ? prev : { w, h };
    });
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size];
}

/* ---------------------------------------------------------- timecode */

interface TimecodeProps {
  fps: number;
  get: () => number;
  subscribe: Subscribe;
  /** Typing a timecode jumps there. Relative entries ("+10", "-1:00") are frames / timecode offsets. */
  onCommit?: (t: number) => void;
  className?: string;
  title?: string;
}

/** Blue current-time timecode; click to type a new time (Premiere behaviour). */
export function LiveTimecode({ fps, get, subscribe, onCommit, className, title }: TimecodeProps) {
  const spanRef = useRef<HTMLSpanElement>(null);
  const [editing, setEditing] = useState(false);
  const lastFrame = useRef(-1);

  useEffect(() => {
    if (editing) return;
    const paint = () => {
      const t = get();
      const f = Math.round(t * fps);
      if (f === lastFrame.current || !spanRef.current) return;
      lastFrame.current = f;
      spanRef.current.textContent = toTimecode(t, fps);
    };
    lastFrame.current = -1;
    paint();
    return subscribe(paint);
  }, [fps, get, subscribe, editing]);

  if (editing) {
    return (
      <input
        className={`tc tc-input ${className ?? ''}`}
        autoFocus
        defaultValue={toTimecode(get(), fps)}
        onFocus={(e) => e.currentTarget.select()}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            const t = parseRelative(e.currentTarget.value, get(), fps);
            if (t !== null) onCommit?.(Math.max(0, t));
            setEditing(false);
          } else if (e.key === 'Escape') setEditing(false);
          e.stopPropagation();
        }}
        onBlur={() => setEditing(false)}
        aria-label="Timecode"
      />
    );
  }
  return (
    <span
      ref={spanRef}
      className={`tc tc-live ${onCommit ? 'editable' : ''} ${className ?? ''}`}
      title={title ?? (onCommit ? 'Current time — click to type a timecode (+/- for relative frames)' : undefined)}
      onClick={() => onCommit && setEditing(true)}
    >
      {toTimecode(get(), fps)}
    </span>
  );
}

function parseRelative(input: string, current: number, fps: number): number | null {
  const s = input.trim();
  const m = /^([+-])(.*)$/.exec(s);
  if (m) {
    const body = m[2].trim();
    const delta = /^\d+$/.test(body) ? Number(body) / fps : parseTimecode(body, fps);
    if (delta === null) return null;
    return current + (m[1] === '-' ? -delta : delta);
  }
  if (/^\d{5,8}$/.test(s)) {
    // "00012315" → 00:01:23:15 (typed without separators)
    const p = s.padStart(8, '0');
    return parseTimecode(`${p.slice(0, 2)}:${p.slice(2, 4)}:${p.slice(4, 6)}:${p.slice(6, 8)}`, fps);
  }
  return parseTimecode(s, fps);
}

/* ---------------------------------------------------------- scrubber */

interface ScrubBarProps {
  duration: number;
  fps: number;
  get: () => number;
  subscribe: Subscribe;
  onScrubStart?: () => void;
  onScrub: (t: number) => void;
  onScrubEnd?: () => void;
  markIn?: number;
  markOut?: number;
  markers?: { id: string; time: number; color: string; name: string }[];
  label: string;
}

/** Mini scrubber under a monitor: playhead handle, in/out range, markers, tick marks. */
export function ScrubBar({ duration, fps, get, subscribe, onScrubStart, onScrub, onScrubEnd, markIn, markOut, markers, label }: ScrubBarProps) {
  const ref = useRef<HTMLDivElement>(null);
  const headRef = useRef<HTMLDivElement>(null);
  const dur = Math.max(duration, 1 / fps);
  const durRef = useRef(dur);
  durRef.current = dur;

  useEffect(() => {
    const paint = () => {
      if (!headRef.current) return;
      const pct = Math.min(100, Math.max(0, (get() / durRef.current) * 100));
      headRef.current.style.left = `${pct}%`;
    };
    paint();
    return subscribe(paint);
  }, [get, subscribe, dur]);

  const timeAt = (clientX: number) => {
    const r = ref.current!.getBoundingClientRect();
    const f = Math.min(1, Math.max(0, (clientX - r.left) / Math.max(1, r.width)));
    return Math.round(f * dur * fps) / fps;
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    onScrubStart?.();
    onScrub(timeAt(e.clientX));
    const move = (ev: PointerEvent) => onScrub(timeAt(ev.clientX));
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      onScrubEnd?.();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const pct = (t: number) => `${Math.min(100, Math.max(0, (t / dur) * 100))}%`;
  const hasIn = markIn !== undefined;
  const hasOut = markOut !== undefined;
  return (
    <div className="scrub" ref={ref} onPointerDown={onPointerDown} role="slider" aria-label={label} aria-valuemin={0} aria-valuemax={dur}>
      <div className="scrub-ticks" />
      {(hasIn || hasOut) && (
        <div
          className="scrub-range"
          style={{ left: pct(hasIn ? markIn! : 0), right: `calc(100% - ${pct(hasOut ? markOut! : dur)})` }}
        />
      )}
      {hasIn && <div className="scrub-mark in" style={{ left: pct(markIn!) }} title={`In ${toTimecode(markIn!, fps)}`} />}
      {hasOut && <div className="scrub-mark out" style={{ left: pct(markOut!) }} title={`Out ${toTimecode(markOut!, fps)}`} />}
      {markers?.map((m) => (
        <div key={m.id} className="scrub-marker" style={{ left: pct(m.time), background: m.color }} title={m.name || toTimecode(m.time, fps)} />
      ))}
      <div className="scrub-head" ref={headRef}>
        <div className="scrub-head-cap" />
      </div>
    </div>
  );
}

/* ---------------------------------------------------------- buttons */

interface TButtonProps {
  label: string;
  shortcut?: string;
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
  children: ReactNode;
  className?: string;
  wide?: boolean;
}

/** Transport button: never steals keyboard focus (so Space keeps toggling playback, not the button). */
export function TButton({ label, shortcut, onClick, active, disabled, children, className, wide }: TButtonProps) {
  return (
    <button
      type="button"
      className={`icon-btn tbtn ${active ? 'active' : ''} ${wide ? 'wide' : ''} ${className ?? ''}`}
      aria-label={label}
      aria-pressed={active}
      title={shortcut ? `${label} (${shortcut})` : label}
      disabled={disabled}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

/* ------------------------------------------------------------ glyphs */

type IconProps = SVGProps<SVGSVGElement> & { size?: number };
function Glyph({ size = 16, children, ...rest }: IconProps & { children: ReactNode }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden {...rest}>
      {children}
    </svg>
  );
}

export const MarkInIcon = (p: IconProps) => (
  <Glyph {...p}>
    <path d="M15 4H9v16h6" />
  </Glyph>
);
export const MarkOutIcon = (p: IconProps) => (
  <Glyph {...p}>
    <path d="M9 4h6v16H9" />
  </Glyph>
);
export const GoToInIcon = (p: IconProps) => (
  <Glyph {...p}>
    <path d="M8 4H4v16h4" />
    <path d="M20 12H9" />
    <path d="m12 8-4 4 4 4" />
  </Glyph>
);
export const GoToOutIcon = (p: IconProps) => (
  <Glyph {...p}>
    <path d="M16 4h4v16h-4" />
    <path d="M4 12h11" />
    <path d="m12 8 4 4-4 4" />
  </Glyph>
);
export const LiftIcon = (p: IconProps) => (
  <Glyph {...p}>
    <rect x="3" y="15" width="7" height="5" rx="1" />
    <rect x="14" y="15" width="7" height="5" rx="1" />
    <path d="M12 12V3" />
    <path d="m8.5 6.5 3.5-3.5 3.5 3.5" />
  </Glyph>
);
export const ExtractIcon = (p: IconProps) => (
  <Glyph {...p}>
    <rect x="3" y="15" width="18" height="5" rx="1" />
    <path d="M12 12V3" />
    <path d="m8.5 6.5 3.5-3.5 3.5 3.5" />
    <path d="M12 15v5" strokeDasharray="1.5 2" />
  </Glyph>
);
export const InsertIcon = (p: IconProps) => (
  <Glyph {...p}>
    <rect x="2" y="14" width="6" height="6" rx="1" />
    <rect x="16" y="14" width="6" height="6" rx="1" />
    <path d="M12 3v11" />
    <path d="m8.5 10.5 3.5 3.5 3.5-3.5" />
    <path d="M10 20h4" />
  </Glyph>
);
export const OverwriteIcon = (p: IconProps) => (
  <Glyph {...p}>
    <rect x="3" y="14" width="18" height="6" rx="1" />
    <path d="M12 2v9" />
    <path d="m8.5 7.5 3.5 3.5 3.5-3.5" />
  </Glyph>
);
export const SafeMarginsIcon = (p: IconProps) => (
  <Glyph {...p}>
    <rect x="2" y="4" width="20" height="16" rx="1.5" />
    <rect x="5.5" y="7" width="13" height="10" rx="0.5" strokeDasharray="2 2" />
  </Glyph>
);
