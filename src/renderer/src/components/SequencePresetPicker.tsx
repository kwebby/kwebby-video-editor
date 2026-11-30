/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
import { useId, useState } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import { SEQUENCE_PRESETS } from '@shared/model';
import type { SequenceSettings } from '@shared/types';
import '../styles/pages.css';

const FPS_OPTIONS = [23.976, 24, 25, 29.97, 30, 50, 59.94, 60];
const CUSTOM = 'custom';

export function aspectLabel(w: number, h: number): string {
  const r = w / h;
  const known: [number, string][] = [
    [16 / 9, '16:9'],
    [9 / 16, '9:16'],
    [1, '1:1'],
    [4 / 5, '4:5'],
    [4 / 3, '4:3'],
    [21 / 9, '21:9'],
  ];
  const hit = known.find(([v]) => Math.abs(v - r) < 0.01);
  return hit ? hit[1] : r.toFixed(2);
}

const even = (n: number) => Math.max(16, Math.min(8192, Math.round((Number(n) || 0) / 2) * 2));

function presetIdFor(s: SequenceSettings): string {
  return SEQUENCE_PRESETS.find((p) => p.settings.width === s.width && p.settings.height === s.height && Math.abs(p.settings.fps - s.fps) < 1e-3)?.id ?? CUSTOM;
}

interface Props {
  value: SequenceSettings;
  onChange: (s: SequenceSettings) => void;
  /** Double-clicking a preset confirms the dialog. */
  onConfirm?: (s: SequenceSettings) => void;
  label?: string;
}

/** Grid of sequence presets (HD, 4K, vertical, square…) plus a custom frame size / rate. */
export function SequencePresetPicker({ value, onChange, onConfirm, label = 'Sequence' }: Props) {
  const id = useId();
  const [custom, setCustom] = useState(() => presetIdFor(value) === CUSTOM);
  const active = custom ? CUSTOM : presetIdFor(value);
  const pick = (s: SequenceSettings) => onChange({ ...value, width: s.width, height: s.height, fps: s.fps });

  return (
    <>
      <div className="field">
        <span className="label" id={`${id}-seq`}>
          {label}
        </span>
        <div className="np-presets" role="radiogroup" aria-labelledby={`${id}-seq`}>
          {SEQUENCE_PRESETS.map((p) => {
            const [title] = p.label.split(' · ');
            const { width: w, height: h, fps } = p.settings;
            const box = w >= h ? { width: 26, height: Math.round((26 * h) / w) } : { width: Math.round((22 * w) / h), height: 22 };
            return (
              <button
                type="button"
                key={p.id}
                role="radio"
                aria-checked={active === p.id}
                className={`np-preset ${active === p.id ? 'active' : ''}`}
                onClick={() => {
                  setCustom(false);
                  pick(p.settings);
                }}
                onDoubleClick={() => onConfirm?.({ ...value, width: w, height: h, fps })}
              >
                <span className="np-aspect-box" aria-hidden="true">
                  <span className="np-aspect" style={box} />
                </span>
                <span className="np-preset-text">
                  <span className="np-preset-title">{title}</span>
                  <span className="np-preset-sub cf-num">
                    {w}×{h} · {fps} fps · {aspectLabel(w, h)}
                  </span>
                </span>
              </button>
            );
          })}
          <button type="button" role="radio" aria-checked={active === CUSTOM} className={`np-preset ${active === CUSTOM ? 'active' : ''}`} onClick={() => setCustom(true)}>
            <span className="np-aspect-box" aria-hidden="true">
              <span className="np-aspect custom">
                <SlidersHorizontal size={11} />
              </span>
            </span>
            <span className="np-preset-text">
              <span className="np-preset-title">Custom</span>
              <span className="np-preset-sub">Any frame size and rate</span>
            </span>
          </button>
        </div>
      </div>

      {active === CUSTOM && (
        <div className="np-custom">
          <div className="field">
            <label htmlFor={`${id}-w`}>Width</label>
            <input id={`${id}-w`} className="input cf-num" type="number" min={16} max={8192} step={2} value={value.width} onChange={(e) => onChange({ ...value, width: Number(e.target.value) })} onBlur={() => onChange({ ...value, width: even(value.width) })} />
          </div>
          <div className="field">
            <label htmlFor={`${id}-h`}>Height</label>
            <input id={`${id}-h`} className="input cf-num" type="number" min={16} max={8192} step={2} value={value.height} onChange={(e) => onChange({ ...value, height: Number(e.target.value) })} onBlur={() => onChange({ ...value, height: even(value.height) })} />
          </div>
          <div className="field">
            <label htmlFor={`${id}-fps`}>Frame rate</label>
            <select id={`${id}-fps`} className="select" value={value.fps} onChange={(e) => onChange({ ...value, fps: Number(e.target.value) })}>
              {[...new Set([...FPS_OPTIONS, value.fps])].sort((a, b) => a - b).map((f) => (
                <option key={f} value={f}>
                  {f} fps
                </option>
              ))}
            </select>
          </div>
        </div>
      )}
    </>
  );
}

/** Clamp a picked setting to even sizes within limits. */
export function normalizeSequenceSettings(s: SequenceSettings): SequenceSettings {
  return { ...s, width: even(s.width), height: even(s.height), fps: s.fps > 0 ? s.fps : 30 };
}
