/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
/**
 * Layer geometry in sequence pixels, implementing ARCHITECTURE rule 6 exactly:
 * media is fitted into the frame (fit = contain, fill = cover, none = native pixels), scaled by transform.scale around
 * its centre, rotated clockwise by transform.rotation and centred at (W/2 + x, H/2 + y).
 * Shared by the compositor (CSS), the selection overlay (handles / hit testing) and frame export (canvas).
 */
import type { Clip, MediaClip, MediaItem, SequenceSettings } from '@shared/types';
import { graphicBounds } from '../graphics';

export interface LayerGeom {
  /** Centre of the layer in sequence pixels. */
  cx: number;
  cy: number;
  /** Untransformed (pre-scale) box size. */
  w: number;
  h: number;
  scale: number;
  /** Degrees, clockwise. */
  rotation: number;
}

export interface NaturalSize {
  w: number;
  h: number;
}

/** Size of a media clip's box after the fit mode, before transform.scale. */
export function fittedSize(clip: MediaClip, media: MediaItem | undefined, settings: SequenceSettings, natural?: NaturalSize): NaturalSize {
  const W = settings.width;
  const H = settings.height;
  const w = media?.width || natural?.w || W;
  const h = media?.height || natural?.h || H;
  let s = 1;
  if (clip.fit === 'fit') s = Math.min(W / w, H / h);
  else if (clip.fit === 'fill') s = Math.max(W / w, H / h);
  return { w: w * s, h: h * s };
}

export function layerGeom(clip: Clip, media: Map<string, MediaItem>, settings: SequenceSettings, natural?: (mediaId: string) => NaturalSize | undefined): LayerGeom {
  const t = clip.transform;
  let w: number;
  let h: number;
  if (clip.type === 'media') {
    const size = fittedSize(clip, media.get(clip.mediaId), settings, natural?.(clip.mediaId));
    w = size.w;
    h = size.h;
  } else {
    const b = graphicBounds(clip, settings);
    w = b.width;
    h = b.height;
  }
  return { cx: settings.width / 2 + t.x, cy: settings.height / 2 + t.y, w, h, scale: t.scale, rotation: t.rotation };
}

const rad = (deg: number) => (deg * Math.PI) / 180;

/** Sequence point → layer-local point (unrotated around the centre, still scaled). */
export function toLocal(g: LayerGeom, px: number, py: number): { x: number; y: number } {
  const dx = px - g.cx;
  const dy = py - g.cy;
  const a = -rad(g.rotation);
  return { x: dx * Math.cos(a) - dy * Math.sin(a), y: dx * Math.sin(a) + dy * Math.cos(a) };
}

/** Layer-local (scaled, unrotated) vector → sequence vector. */
export function rotateVec(deg: number, x: number, y: number): { x: number; y: number } {
  const a = rad(deg);
  return { x: x * Math.cos(a) - y * Math.sin(a), y: x * Math.sin(a) + y * Math.cos(a) };
}

export function hitTest(g: LayerGeom, px: number, py: number, slop = 0): boolean {
  const l = toLocal(g, px, py);
  const hw = (Math.abs(g.w * g.scale) / 2) + slop;
  const hh = (Math.abs(g.h * g.scale) / 2) + slop;
  return Math.abs(l.x) <= hw && Math.abs(l.y) <= hh;
}
