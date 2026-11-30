/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
/**
 * "Export Frame" (camera button) for both monitors. Frames are composited on a canvas at full sequence resolution
 * with the same rule-6 geometry and transition looks as the live preview. Media pixels come from ffmpeg
 * (window.api.thumbnail on the ORIGINAL file, so proxies never leak into a still); the live <video> element is the
 * fallback. The PNG is written to the app temp folder and revealed in the file manager.
 */
import { layersAt } from '@shared/model';
import { toTimecode } from '@shared/time';
import type { MediaClip, MediaItem, Sequence } from '@shared/types';
import { canvasToPng, renderGraphicFrame, waitForGraphicFonts } from '../graphics';
import { useApp } from '../../app-store';
import { fittedSize, type NaturalSize } from './geometry';
import { transitionFx } from './transitions';

type Drawable = HTMLImageElement | HTMLVideoElement | HTMLCanvasElement | ImageBitmap;

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image load failed'));
    img.src = src;
  });
}

/** Full-resolution still of a media item at a source time. */
async function mediaFrame(m: MediaItem, time: number, fallback?: Drawable | null): Promise<Drawable | null> {
  try {
    const url = await window.api.thumbnail(m.path, m.kind === 'image' ? 0 : time, m.width || 1920);
    if (url) return await loadImage(url);
  } catch {
    /* ffmpeg unavailable: fall back to what the monitor shows */
  }
  return fallback ?? null;
}

const safeName = (s: string) => s.replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim() || 'frame';

async function saveStill(canvas: HTMLCanvasElement, baseName: string): Promise<void> {
  const notify = useApp.getState().notify;
  try {
    const bytes = await canvasToPng(canvas);
    const path = await window.api.writeTempFile(`${safeName(baseName)}.png`, bytes);
    notify(`Frame exported: ${path.split(/[\\/]/).pop()}`, 'ok');
    void window.api.revealInFolder(path);
  } catch (err) {
    notify(`Export frame failed: ${(err as Error).message}`, 'error');
  }
}

/** Composite the program at time t and save it as PNG. */
export async function exportProgramFrame(
  seq: Sequence,
  media: Map<string, MediaItem>,
  t: number,
  live?: { element(clipId: string): Drawable | null; naturalSize(mediaId: string): NaturalSize | undefined },
): Promise<void> {
  const { width: W, height: H, background } = seq.settings;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = background || '#000';
  ctx.fillRect(0, 0, W, H);
  ctx.imageSmoothingQuality = 'high';

  const layers = layersAt(seq, media, t)
    .map((layer, i) => ({ layer, fx: transitionFx(layer, W, H, layer.clip.type !== 'media'), i }))
    .sort((a, b) => a.i * 4 + a.fx.zBoost - (b.i * 4 + b.fx.zBoost));

  for (const { layer, fx } of layers) {
    const clip = layer.clip;
    const alpha = Math.max(0, Math.min(1, clip.transform.opacity * layer.fade * fx.opacity));
    if (alpha <= 0) continue;
    ctx.save();
    ctx.globalAlpha = alpha;
    // frame-space transition effects
    ctx.translate(W / 2 + fx.tx, H / 2 + fx.ty);
    ctx.scale(fx.scale, fx.scale);
    ctx.translate(-W / 2, -H / 2);
    if (fx.clip) {
      ctx.beginPath();
      if (fx.clip.kind === 'circle') ctx.arc(W / 2, H / 2, Math.max(0, fx.clip.r), 0, Math.PI * 2);
      else ctx.rect(fx.clip.left, fx.clip.top, W - fx.clip.left - fx.clip.right, H - fx.clip.top - fx.clip.bottom);
      ctx.clip();
    }
    if (clip.type === 'media') {
      const m = media.get(clip.mediaId);
      if (m && m.kind !== 'audio' && !m.missing) {
        const src = await mediaFrame(m, layer.mediaTime, live?.element(clip.id) as Drawable | null);
        if (src) {
          const size = fittedSize(clip as MediaClip, m, seq.settings, live?.naturalSize(m.id));
          const tr = clip.transform;
          ctx.translate(W / 2 + tr.x, H / 2 + tr.y);
          ctx.rotate((tr.rotation * Math.PI) / 180);
          ctx.scale(tr.scale, tr.scale);
          ctx.drawImage(src, -size.w / 2, -size.h / 2, size.w, size.h);
          if (fx.tint && fx.tint.alpha > 0) {
            ctx.globalAlpha = alpha * fx.tint.alpha;
            ctx.fillStyle = fx.tint.color;
            ctx.fillRect(-size.w / 2, -size.h / 2, size.w, size.h);
          }
        }
      }
    } else {
      await waitForGraphicFonts(clip);
      const g = renderGraphicFrame(clip, seq.settings);
      ctx.drawImage(g as CanvasImageSource, 0, 0, W, H);
    }
    ctx.restore();
  }
  await saveStill(canvas, `${seq.name}-${toTimecode(t, seq.settings.fps).replace(/:/g, '.')}`);
}

/** Save the source monitor frame (original file, native resolution). */
export async function exportSourceFrame(m: MediaItem, time: number, fallback?: HTMLVideoElement | HTMLImageElement | null): Promise<void> {
  const src = await mediaFrame(m, time, fallback);
  if (!src) {
    useApp.getState().notify('Nothing to export for this item', 'error');
    return;
  }
  const w = (src as HTMLImageElement).naturalWidth || (src as HTMLVideoElement).videoWidth || m.width || 1920;
  const h = (src as HTMLImageElement).naturalHeight || (src as HTMLVideoElement).videoHeight || m.height || 1080;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  canvas.getContext('2d')!.drawImage(src, 0, 0, w, h);
  const base = m.name.replace(/\.[^.]+$/, '');
  await saveStill(canvas, `${base}-${toTimecode(time, m.fps || 30).replace(/:/g, '.')}`);
}
