/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
/**
 * Live-preview look of each transition type (the export maps the same types to ffmpeg xfade).
 * Effects are expressed in FRAME coordinates (sequence pixels) so they can be applied to a full-frame wrapper with CSS,
 * or to a canvas when exporting a frame.
 */
import type { LayerAt } from '@shared/model';
import type { TransitionType } from '@shared/types';

export interface TransitionInfo {
  type: TransitionType;
  label: string;
  group: 'Dissolve' | 'Wipe' | 'Slide' | 'Push' | 'Iris' | 'Zoom' | 'Audio';
  /** xfade name used by the exporter (informational). */
  xfade: string;
}

export const TRANSITIONS: TransitionInfo[] = [
  { type: 'dissolve', label: 'Cross Dissolve', group: 'Dissolve', xfade: 'fade' },
  { type: 'dipBlack', label: 'Dip to Black', group: 'Dissolve', xfade: 'fadeblack' },
  { type: 'dipWhite', label: 'Dip to White', group: 'Dissolve', xfade: 'fadewhite' },
  { type: 'wipeLeft', label: 'Wipe Left', group: 'Wipe', xfade: 'wipeleft' },
  { type: 'wipeRight', label: 'Wipe Right', group: 'Wipe', xfade: 'wiperight' },
  { type: 'wipeUp', label: 'Wipe Up', group: 'Wipe', xfade: 'wipeup' },
  { type: 'wipeDown', label: 'Wipe Down', group: 'Wipe', xfade: 'wipedown' },
  { type: 'slideLeft', label: 'Slide Left', group: 'Slide', xfade: 'coverleft' },
  { type: 'slideRight', label: 'Slide Right', group: 'Slide', xfade: 'coverright' },
  { type: 'pushLeft', label: 'Push Left', group: 'Push', xfade: 'slideleft' },
  { type: 'pushRight', label: 'Push Right', group: 'Push', xfade: 'slideright' },
  { type: 'circleOpen', label: 'Circle Open', group: 'Iris', xfade: 'circleopen' },
  { type: 'circleClose', label: 'Circle Close', group: 'Iris', xfade: 'circleclose' },
  { type: 'zoomIn', label: 'Zoom In', group: 'Zoom', xfade: 'zoomin' },
  { type: 'audioCrossfade', label: 'Constant Power Crossfade', group: 'Audio', xfade: 'acrossfade' },
];

export const VIDEO_TRANSITIONS = TRANSITIONS.filter((t) => t.type !== 'audioCrossfade');

export function transitionLabel(type: TransitionType): string {
  return TRANSITIONS.find((t) => t.type === type)?.label ?? type;
}

export type ClipShape =
  | { kind: 'inset'; top: number; right: number; bottom: number; left: number }
  | { kind: 'circle'; r: number };

export interface LayerFx {
  /** Opacity multiplier from the transition. */
  opacity: number;
  /** Frame-space translation (sequence px). */
  tx: number;
  ty: number;
  /** Frame-space scale around the frame centre. */
  scale: number;
  clip: ClipShape | null;
  /** Colour wash over the layer (dips). */
  tint: { color: string; alpha: number } | null;
  /** Draw above the partner clip (e.g. circle close, zoom). */
  zBoost: number;
}

export const NO_FX: LayerFx = { opacity: 1, tx: 0, ty: 0, scale: 1, clip: null, tint: null, zBoost: 0 };

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * Visual state of a layer inside a transition window. `p` runs 0 → 1 across the window; role A = outgoing clip,
 * role B = incoming clip (drawn above A).
 */
export function transitionFx(layer: LayerAt, W: number, H: number, isGraphic: boolean): LayerFx {
  const tr = layer.transition;
  if (!tr) return NO_FX;
  const p = tr.progress;
  const A = tr.role === 'A';
  const fx: LayerFx = { ...NO_FX };
  switch (tr.transition.type) {
    case 'dissolve':
      if (!A) fx.opacity = p;
      break;
    case 'dipBlack':
    case 'dipWhite': {
      const color = tr.transition.type === 'dipBlack' ? '#000000' : '#ffffff';
      // A washes to the colour in the first half, B emerges from it in the second half
      const wash = A ? Math.min(1, p * 2) : Math.min(1, (1 - p) * 2);
      const visible = A ? p < 0.5 : p >= 0.5;
      if (!visible) fx.opacity = 0;
      else if (isGraphic) fx.opacity = 1 - wash;
      else fx.tint = { color, alpha: wash };
      break;
    }
    case 'wipeLeft':
      if (!A) fx.clip = { kind: 'inset', top: 0, right: 0, bottom: 0, left: (1 - p) * W };
      break;
    case 'wipeRight':
      if (!A) fx.clip = { kind: 'inset', top: 0, right: (1 - p) * W, bottom: 0, left: 0 };
      break;
    case 'wipeUp':
      if (!A) fx.clip = { kind: 'inset', top: (1 - p) * H, right: 0, bottom: 0, left: 0 };
      break;
    case 'wipeDown':
      if (!A) fx.clip = { kind: 'inset', top: 0, right: 0, bottom: (1 - p) * H, left: 0 };
      break;
    case 'slideLeft':
      if (!A) fx.tx = (1 - p) * W;
      break;
    case 'slideRight':
      if (!A) fx.tx = -(1 - p) * W;
      break;
    case 'pushLeft':
      fx.tx = A ? -p * W : (1 - p) * W;
      break;
    case 'pushRight':
      fx.tx = A ? p * W : -(1 - p) * W;
      break;
    case 'circleOpen': {
      const R = Math.hypot(W / 2, H / 2);
      if (!A) fx.clip = { kind: 'circle', r: p * R };
      break;
    }
    case 'circleClose': {
      const R = Math.hypot(W / 2, H / 2);
      if (A) {
        fx.clip = { kind: 'circle', r: (1 - p) * R };
        fx.zBoost = 2;
      }
      break;
    }
    case 'zoomIn':
      if (A) {
        fx.scale = 1 + p;
        fx.opacity = 1 - smoothstep(0.35, 1, p);
        fx.zBoost = 2;
      }
      break;
    default:
      break;
  }
  return fx;
}

/** CSS clip-path value for a clip shape (frame px). */
export function clipPathCss(shape: ClipShape | null): string {
  if (!shape) return '';
  if (shape.kind === 'circle') return `circle(${Math.max(0, shape.r).toFixed(2)}px at 50% 50%)`;
  const f = (n: number) => `${Math.max(0, n).toFixed(2)}px`;
  return `inset(${f(shape.top)} ${f(shape.right)} ${f(shape.bottom)} ${f(shape.left)})`;
}
