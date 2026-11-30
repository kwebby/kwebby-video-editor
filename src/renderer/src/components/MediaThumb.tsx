/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
import { AudioLines, Film, Image as ImageIcon, TriangleAlert } from 'lucide-react';
import type { MediaKind } from '@shared/types';

/** 16:9 poster frame with a kind icon fallback (audio, image, video, error). */
export function MediaThumb({ src, kind, error, size = 'md' }: { src?: string; kind?: MediaKind; error?: boolean; size?: 'sm' | 'md' | 'lg' }) {
  const Icon = error ? TriangleAlert : kind === 'audio' ? AudioLines : kind === 'image' ? ImageIcon : Film;
  return (
    <div className={`mthumb mthumb-${size} ${error ? 'error' : ''}`} aria-hidden="true">
      {src ? <img src={src} alt="" draggable={false} /> : <Icon size={size === 'sm' ? 14 : 18} />}
    </div>
  );
}
