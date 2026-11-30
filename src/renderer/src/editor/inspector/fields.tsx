/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
/**
 * Inspector building blocks (Premiere Effect Controls style): collapsible sections with on/off + reset, scrubby
 * numbers (drag horizontally, click to type), sliders, colour pickers. Live drags are ONE undo step:
 * beginGesture() → editSilently() while dragging → endGesture(label).
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronRight, RotateCcw } from 'lucide-react';
import { useEditor } from '../store';

/* ------------------------------------------------------------ gesture */

/** Value setter: live = during a drag (silent), otherwise a committed undo step. */
export type Setter<T> = (value: T, live: boolean) => void;

/** Coalesce a burst of changes (colour picker, typing) into one undo step that closes after a pause. */
const bursts = new Map<string, number>();
export function burstEdit(key: string, label: string, apply: () => void, idleMs = 600): void {
  const st = useEditor.getState();
  if (!bursts.has(key)) st.beginGesture();
  else window.clearTimeout(bursts.get(key));
  apply();
  bursts.set(
    key,
    window.setTimeout(() => {
      bursts.delete(key);
      useEditor.getState().endGesture(label);
    }, idleMs),
  );
}

/* ------------------------------------------------------------ section */

const openState = new Map<string, boolean>();

interface SectionProps {
  id: string;
  title: string;
  icon?: ReactNode;
  enabled?: boolean;
  onToggle?: (on: boolean) => void;
  onReset?: () => void;
  defaultOpen?: boolean;
  children: ReactNode;
  extra?: ReactNode;
}

export function Section({ id, title, icon, enabled, onToggle, onReset, defaultOpen = true, children, extra }: SectionProps) {
  const [open, setOpen] = useState(() => openState.get(id) ?? defaultOpen);
  useEffect(() => {
    openState.set(id, open);
  }, [id, open]);
  return (
    <section className={`insp-section ${open ? 'open' : ''} ${enabled === false ? 'off' : ''}`}>
      <header className="insp-section-head">
        <button type="button" className="insp-section-toggle" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          <ChevronRight size={13} className="chev" />
          {icon}
          <span>{title}</span>
        </button>
        {extra}
        {onReset && (
          <button type="button" className="icon-btn sm insp-reset" onClick={onReset} title={`Reset ${title}`} aria-label={`Reset ${title}`}>
            <RotateCcw size={12} />
          </button>
        )}
        {onToggle && <Switch checked={enabled !== false} onChange={onToggle} label={`${title} on/off`} />}
      </header>
      {open && <div className="insp-section-body">{children}</div>}
    </section>
  );
}

export function Row({ label, children, title, stack }: { label: ReactNode; children: ReactNode; title?: string; stack?: boolean }) {
  return (
    <div className={`insp-row ${stack ? 'stack' : ''}`} title={title}>
      <span className="insp-label">{label}</span>
      <div className="insp-control">{children}</div>
    </div>
  );
}

/* -------------------------------------------------------------- switch */

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      title={label}
      className={`insp-switch ${checked ? 'on' : ''}`}
      onClick={() => onChange(!checked)}
    >
      <span />
    </button>
  );
}

/* --------------------------------------------------------- scrub number */

interface ScrubProps {
  value: number;
  onChange: Setter<number>;
  /** Undo label for drags. */
  label: string;
  min?: number;
  max?: number;
  /** Value change per pixel of drag (Shift ×10, Alt ×0.1). */
  step?: number;
  precision?: number;
  unit?: string;
  /** Custom display (e.g. "-∞"). */
  format?: (v: number) => string;
  /** Parse typed input (default: number). */
  parse?: (s: string) => number | null;
  disabled?: boolean;
  wide?: boolean;
  /** Click-to-type only (for values where live dragging would be destructive). */
  noDrag?: boolean;
}

const clampV = (v: number, min?: number, max?: number) => Math.min(max ?? Infinity, Math.max(min ?? -Infinity, v));

/** Blue scrubby number: drag horizontally to change, click to type. */
export function ScrubNumber({ value, onChange, label, min, max, step = 1, precision = 0, unit, format, parse, disabled, wide, noDrag }: ScrubProps) {
  const [editing, setEditing] = useState(false);
  const shown = format ? format(value) : value.toFixed(precision);

  const onPointerDown = (e: React.PointerEvent<HTMLSpanElement>) => {
    if (disabled || e.button !== 0) return;
    e.preventDefault();
    if (noDrag) {
      setEditing(true);
      return;
    }
    const x0 = e.clientX;
    const v0 = value;
    let dragging = false;
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - x0;
      if (!dragging) {
        if (Math.abs(dx) < 3) return;
        dragging = true;
        useEditor.getState().beginGesture();
        document.body.classList.add('scrubbing');
      }
      const mult = ev.shiftKey ? 10 : ev.altKey ? 0.1 : 1;
      const f = 10 ** precision;
      const v = clampV(Math.round((v0 + dx * step * mult) * f) / f, min, max);
      onChange(v, true);
    };
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      if (dragging) {
        document.body.classList.remove('scrubbing');
        useEditor.getState().endGesture(label);
      } else setEditing(true);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };

  if (editing) {
    return (
      <input
        className={`insp-num-input ${wide ? 'wide' : ''}`}
        autoFocus
        defaultValue={format ? shown : String(Number(value.toFixed(precision)))}
        onFocus={(e) => e.currentTarget.select()}
        onBlur={(e) => {
          commitTyped(e.currentTarget.value);
          setEditing(false);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur();
          else if (e.key === 'Escape') {
            e.currentTarget.value = shown;
            setEditing(false);
          } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault();
            const cur = Number(e.currentTarget.value);
            if (Number.isFinite(cur)) {
              const d = (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 10 : 1) * Math.max(step, 10 ** -precision);
              e.currentTarget.value = String(clampV(Math.round((cur + d) * 10 ** precision) / 10 ** precision, min, max));
            }
          }
          e.stopPropagation();
        }}
        aria-label={label}
      />
    );
  }

  function commitTyped(text: string) {
    const raw = parse ? parse(text) : evalNumber(text);
    if (raw === null || !Number.isFinite(raw)) return;
    const f = 10 ** precision;
    const v = clampV(Math.round(raw * f) / f, min, max);
    if (v !== value) onChange(v, false);
  }

  return (
    <span
      className={`insp-num ${disabled ? 'disabled' : ''} ${wide ? 'wide' : ''} ${noDrag ? 'nodrag' : ''}`}
      onPointerDown={onPointerDown}
      title={disabled ? undefined : noDrag ? `${label}: click to type` : `${label}: drag to change (Shift ×10, Alt fine), click to type`}
      role="spinbutton"
      aria-label={label}
      aria-valuenow={value}
      tabIndex={disabled ? -1 : 0}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          setEditing(true);
          e.preventDefault();
          e.stopPropagation();
        }
      }}
    >
      {shown}
      {unit && <span className="insp-unit">{unit}</span>}
    </span>
  );
}

/** Accept "12", "1.5", "+10", simple arithmetic like "1920/2". */
function evalNumber(s: string): number | null {
  const t = s.trim().replace(/,/g, '.');
  if (!t) return null;
  if (/^[-+]?\d*\.?\d+(e[-+]?\d+)?$/i.test(t)) return Number(t);
  const m = /^([-+]?\d*\.?\d+)\s*([-+*/])\s*([-+]?\d*\.?\d+)$/.exec(t);
  if (!m) return null;
  const a = Number(m[1]);
  const b = Number(m[3]);
  switch (m[2]) {
    case '+':
      return a + b;
    case '-':
      return a - b;
    case '*':
      return a * b;
    case '/':
      return b === 0 ? null : a / b;
  }
  return null;
}

/* -------------------------------------------------------------- slider */

interface SliderProps {
  value: number;
  onChange: Setter<number>;
  label: string;
  min: number;
  max: number;
  step?: number;
  disabled?: boolean;
}

/** Range slider; dragging the thumb is one undo step. */
export function Slider({ value, onChange, label, min, max, step = 1, disabled }: SliderProps) {
  const dragging = useRef(false);
  const end = () => {
    if (!dragging.current) return;
    dragging.current = false;
    useEditor.getState().endGesture(label);
  };
  return (
    <input
      type="range"
      className="insp-slider"
      min={min}
      max={max}
      step={step}
      value={clampV(value, min, max)}
      disabled={disabled}
      aria-label={label}
      title={label}
      onPointerDown={() => {
        dragging.current = true;
        useEditor.getState().beginGesture();
      }}
      onPointerUp={end}
      onLostPointerCapture={end}
      onChange={(e) => onChange(Number(e.target.value), dragging.current)}
      onKeyDown={(e) => e.stopPropagation()}
      style={{ ['--fill' as string]: `${((clampV(value, min, max) - min) / (max - min || 1)) * 100}%` }}
    />
  );
}

/* --------------------------------------------------------------- colour */

const hex6 = (c: string | null | undefined): string => {
  if (!c) return '#000000';
  if (/^#[0-9a-f]{6}/i.test(c)) return c.slice(0, 7).toLowerCase();
  if (/^#[0-9a-f]{3}$/i.test(c)) return `#${c[1]}${c[1]}${c[2]}${c[2]}${c[3]}${c[3]}`.toLowerCase();
  const m = /rgba?\((\d+)[ ,]+(\d+)[ ,]+(\d+)/i.exec(c);
  if (m) return `#${[m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, '0')).join('')}`;
  return '#000000';
};

/** Alpha 0..1 of a #rrggbbaa / rgba() colour. */
export function colorAlpha(c: string | null | undefined): number {
  if (!c) return 1;
  if (/^#[0-9a-f]{8}$/i.test(c)) return parseInt(c.slice(7, 9), 16) / 255;
  const m = /rgba\([^)]*,\s*([\d.]+)\s*\)/i.exec(c);
  return m ? Number(m[1]) : 1;
}

export function withAlpha(c: string, alpha: number): string {
  const base = hex6(c);
  if (alpha >= 0.999) return base;
  return `${base}${Math.round(Math.max(0, Math.min(1, alpha)) * 255).toString(16).padStart(2, '0')}`;
}

interface ColorProps {
  value: string;
  /** Called while picking (coalesced into one undo step per picking session). */
  onChange: (value: string) => void;
  label: string;
  alpha?: boolean;
  disabled?: boolean;
}

export function ColorField({ value, onChange, label, alpha, disabled }: ColorProps) {
  const a = colorAlpha(value);
  return (
    <span className={`insp-color ${disabled ? 'disabled' : ''}`}>
      <input
        type="color"
        value={hex6(value)}
        aria-label={label}
        title={label}
        disabled={disabled}
        onChange={(e) => onChange(alpha ? withAlpha(e.target.value, a) : e.target.value)}
      />
      <input
        className="insp-hex"
        key={value}
        defaultValue={hex6(value).toUpperCase()}
        disabled={disabled}
        aria-label={`${label} hex`}
        spellCheck={false}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
          e.stopPropagation();
        }}
        onBlur={(e) => {
          let v = e.currentTarget.value.trim();
          if (!v.startsWith('#')) v = `#${v}`;
          if (/^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(v)) {
            const h = hex6(v);
            if (h !== hex6(value)) onChange(alpha ? withAlpha(h, a) : h);
          } else e.currentTarget.value = hex6(value).toUpperCase();
        }}
      />
      {alpha && (
        <ScrubNumber
          value={Math.round(a * 100)}
          min={0}
          max={100}
          unit="%"
          label={`${label} opacity`}
          onChange={(v) => onChange(withAlpha(value, v / 100))}
        />
      )}
    </span>
  );
}

/* --------------------------------------------------------------- inputs */

/** Text input that commits on Enter / blur. */
export function CommitInput({ value, onCommit, label, className, placeholder }: { value: string; onCommit: (v: string) => void; label: string; className?: string; placeholder?: string }) {
  return (
    <input
      key={value}
      className={`input insp-input ${className ?? ''}`}
      defaultValue={value}
      aria-label={label}
      placeholder={placeholder}
      spellCheck={false}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') {
          e.currentTarget.value = value;
          e.currentTarget.blur();
        }
        e.stopPropagation();
      }}
      onBlur={(e) => {
        const v = e.currentTarget.value;
        if (v !== value) onCommit(v);
      }}
    />
  );
}

export function Seg<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: string; icon?: ReactNode }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="insp-seg" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          className={value === o.value ? 'on' : ''}
          title={o.label}
          aria-label={o.label}
          onClick={() => onChange(o.value)}
        >
          {o.icon ?? o.label}
        </button>
      ))}
    </div>
  );
}
