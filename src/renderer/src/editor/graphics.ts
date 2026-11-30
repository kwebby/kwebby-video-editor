/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
/**
 * Canvas renderer for text and shape clips (ARCHITECTURE rule 6 / 7).
 *
 * A graphic clip is rasterised into a transparent FULL-FRAME canvas (sequence W×H) with its position, scale and
 * rotation baked in. Opacity and fades are NOT baked in: the preview applies them with CSS, the export with ffmpeg.
 * The same function feeds the live Program monitor and the export (via `renderGraphicPng`), so both always agree.
 */
import type { SequenceSettings, ShapeClip, TextClip, TextStyle } from '@shared/types';

export type GraphicClip = TextClip | ShapeClip;
export type AnyCanvas = HTMLCanvasElement | OffscreenCanvas;
type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export interface GraphicRenderOptions {
  /**
   * Pixel density of the target relative to the sequence resolution (1 = full, 0.5 = half …). The preview uses lower
   * densities when the monitor is zoomed out; export always uses 1.
   */
  resolution?: number;
}

/* ------------------------------------------------------------------ fonts */

/** CSS font shorthand for a text style. */
export function fontString(style: TextStyle, size = style.fontSize): string {
  return `${style.italic ? 'italic ' : ''}${style.fontWeight} ${Math.max(1, size)}px ${style.fontFamily || 'sans-serif'}`;
}

function applyFont(ctx: Ctx2D, style: TextStyle): void {
  // An invalid font string is silently ignored by canvas, so set a safe fallback first.
  ctx.font = `${style.italic ? 'italic ' : ''}${style.fontWeight} ${Math.max(1, style.fontSize)}px sans-serif`;
  ctx.font = fontString(style);
  const ls = style.letterSpacing || 0;
  if ('letterSpacing' in ctx) (ctx as CanvasRenderingContext2D).letterSpacing = `${ls}px`;
}

/** Resolves when the fonts a clip needs are ready (system fonts resolve immediately). */
export async function waitForGraphicFonts(clip: GraphicClip): Promise<void> {
  if (typeof document === 'undefined' || !document.fonts) return;
  try {
    await document.fonts.ready;
    if (clip.type === 'text') await document.fonts.load(fontString(clip.style), clip.text || 'A');
  } catch {
    /* fall back to whatever is available */
  }
}

/* ----------------------------------------------------------------- layout */

export interface TextLayout {
  lines: { text: string; width: number }[];
  blockWidth: number;
  blockHeight: number;
  lineHeightPx: number;
  ascent: number;
  descent: number;
  /** Background padding (0 when there is no background box). */
  pad: number;
  /** Untransformed box: text block + background padding. */
  boxWidth: number;
  boxHeight: number;
}

let measureCanvas: AnyCanvas | null = null;
function measureCtx(): Ctx2D {
  if (!measureCanvas) measureCanvas = makeCanvas(4, 4);
  return measureCanvas.getContext('2d') as Ctx2D;
}

function makeCanvas(w: number, h: number): AnyCanvas {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

export function layoutText(clip: TextClip, ctx: Ctx2D = measureCtx()): TextLayout {
  const s = clip.style;
  applyFont(ctx, s);
  const ls = s.letterSpacing || 0;
  const raw = (clip.text ?? '').split(/\r?\n/);
  const lines = raw.map((text) => {
    let width = text ? ctx.measureText(text).width : 0;
    // canvas letter-spacing adds trailing space after the last glyph; keep the visual width
    if (text && ls) width -= ls;
    return { text, width: Math.max(0, width) };
  });
  const m = ctx.measureText('Hg');
  const ascent = m.fontBoundingBoxAscent || m.actualBoundingBoxAscent || s.fontSize * 0.8;
  const descent = m.fontBoundingBoxDescent || m.actualBoundingBoxDescent || s.fontSize * 0.2;
  const lineHeightPx = Math.max(1, s.fontSize * (s.lineHeight || 1));
  const blockWidth = Math.max(s.fontSize * 0.3, ...lines.map((l) => l.width));
  const blockHeight = lineHeightPx * Math.max(1, lines.length);
  const pad = s.background ? Math.max(0, s.backgroundPadding) : 0;
  return {
    lines,
    blockWidth,
    blockHeight,
    lineHeightPx,
    ascent,
    descent,
    pad,
    boxWidth: blockWidth + pad * 2,
    boxHeight: blockHeight + pad * 2,
  };
}

/** Untransformed size of a graphic (before scale / rotation), used for the on-monitor handles and hit testing. */
export function graphicBounds(clip: GraphicClip, _settings?: SequenceSettings): { width: number; height: number } {
  if (clip.type === 'shape') return { width: Math.max(1, clip.width), height: Math.max(1, clip.height) };
  const l = layoutText(clip);
  return { width: l.boxWidth, height: l.boxHeight };
}

/** Background box corner radius, proportional to the frame (6 px at 1080p). */
function boxRadius(settings: SequenceSettings): number {
  return Math.max(2, Math.round((6 * settings.height) / 1080));
}

/* ---------------------------------------------------------------- drawing */

function drawText(ctx: Ctx2D, clip: TextClip, settings: SequenceSettings, k: number): void {
  const s = clip.style;
  const l = layoutText(clip, ctx);
  const shadow = () => {
    ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
    ctx.shadowBlur = Math.max(2, s.fontSize * 0.12) * k;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = Math.max(1, s.fontSize * 0.04) * k;
  };
  const noShadow = () => {
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;
  };

  if (s.background) {
    if (s.shadow) shadow();
    ctx.beginPath();
    roundRectPath(ctx, -l.boxWidth / 2, -l.boxHeight / 2, l.boxWidth, l.boxHeight, boxRadius(settings));
    ctx.fillStyle = s.background;
    ctx.fill();
    noShadow();
  } else if (s.shadow) {
    shadow();
  }

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  const top = -l.blockHeight / 2;
  l.lines.forEach((line, i) => {
    if (!line.text) return;
    const y = top + i * l.lineHeightPx + (l.lineHeightPx + l.ascent - l.descent) / 2;
    let x = -l.blockWidth / 2;
    if (s.align === 'center') x = -line.width / 2;
    else if (s.align === 'right') x = l.blockWidth / 2 - line.width;
    if (s.strokeWidth > 0) {
      ctx.lineJoin = 'round';
      ctx.miterLimit = 2;
      ctx.lineWidth = s.strokeWidth * 2; // the fill covers the inner half
      ctx.strokeStyle = s.strokeColor;
      ctx.strokeText(line.text, x, y);
      if (!s.background) noShadow(); // the stroke already casts the shadow
    }
    ctx.fillStyle = s.color;
    ctx.fillText(line.text, x, y);
    if (s.strokeWidth > 0 && !s.background && s.shadow) shadow();
  });
  noShadow();
}

function drawShape(ctx: Ctx2D, clip: ShapeClip): void {
  const w = Math.max(1, clip.width);
  const h = Math.max(1, clip.height);
  ctx.beginPath();
  if (clip.shape === 'ellipse') ctx.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2);
  else roundRectPath(ctx, -w / 2, -h / 2, w, h, clip.cornerRadius);
  if (clip.fill) {
    ctx.fillStyle = clip.fill;
    ctx.fill();
  }
  if (clip.strokeWidth > 0) {
    ctx.lineWidth = clip.strokeWidth;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = clip.strokeColor;
    ctx.stroke();
  }
}

function roundRectPath(ctx: Ctx2D, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.max(0, Math.min(r || 0, w / 2, h / 2));
  if (rr <= 0) {
    ctx.rect(x, y, w, h);
    return;
  }
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(x, y, w, h, rr);
    return;
  }
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

/**
 * Draw a text/shape clip into a transparent full-frame canvas (W×H × resolution) with position, scale and rotation
 * baked in. Reuses `target` when given (it is resized if needed), otherwise creates a canvas.
 */
export function renderGraphicFrame(
  clip: GraphicClip,
  settings: SequenceSettings,
  target?: AnyCanvas,
  opts?: GraphicRenderOptions,
): AnyCanvas {
  const res = Math.max(0.05, opts?.resolution ?? 1);
  const cw = Math.max(1, Math.round(settings.width * res));
  const ch = Math.max(1, Math.round(settings.height * res));
  const canvas = target ?? makeCanvas(cw, ch);
  if (canvas.width !== cw) canvas.width = cw;
  if (canvas.height !== ch) canvas.height = ch;
  const ctx = canvas.getContext('2d') as Ctx2D | null;
  if (!ctx) return canvas;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, cw, ch);
  const t = clip.transform;
  ctx.setTransform(res, 0, 0, res, 0, 0);
  ctx.translate(settings.width / 2 + t.x, settings.height / 2 + t.y);
  ctx.rotate((t.rotation * Math.PI) / 180);
  ctx.scale(t.scale, t.scale);
  ctx.imageSmoothingQuality = 'high';
  if (clip.type === 'text') drawText(ctx, clip, settings, Math.abs(t.scale) * res);
  else drawShape(ctx, clip);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  return canvas;
}

/** Everything that changes the rendered pixels of a graphic (cache key for the preview). */
export function graphicCacheKey(clip: GraphicClip, settings: SequenceSettings, resolution = 1): string {
  const t = clip.transform;
  const common = `${settings.width}x${settings.height}@${resolution}|${t.x},${t.y},${t.scale},${t.rotation}`;
  if (clip.type === 'text') return `T|${common}|${clip.text}|${JSON.stringify(clip.style)}`;
  return `S|${common}|${clip.shape},${clip.width},${clip.height},${clip.fill},${clip.strokeColor},${clip.strokeWidth},${clip.cornerRadius}`;
}

/** Full-resolution PNG of a graphic clip (export path: written with window.api.writeTempFile and overlaid by ffmpeg). */
export async function renderGraphicPng(clip: GraphicClip, settings: SequenceSettings): Promise<Uint8Array> {
  await waitForGraphicFonts(clip);
  const canvas = renderGraphicFrame(clip, settings, makeCanvas(settings.width, settings.height));
  return canvasToPng(canvas);
}

/** Encode any canvas as PNG bytes. */
export async function canvasToPng(canvas: AnyCanvas): Promise<Uint8Array> {
  let blob: Blob | null;
  if (typeof OffscreenCanvas !== 'undefined' && canvas instanceof OffscreenCanvas) {
    blob = await canvas.convertToBlob({ type: 'image/png' });
  } else {
    blob = await new Promise<Blob | null>((resolve) => (canvas as HTMLCanvasElement).toBlob(resolve, 'image/png'));
  }
  if (!blob) throw new Error('Could not encode PNG');
  return new Uint8Array(await blob.arrayBuffer());
}
