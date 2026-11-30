/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
/** Source files for the Converter and Encoder: probe + poster thumbnail, loaded asynchronously. */
import type { ProbeResult } from '@shared/types';
import { MEDIA_EXTENSIONS } from '../editor/project-actions';
import { errMsg, fileName } from './page-utils';

export interface SourceFile {
  id: string;
  path: string;
  name: string;
  status: 'probing' | 'ready' | 'error';
  probe?: ProbeResult;
  thumb?: string;
  error?: string;
}

let n = 0;
export const sourceId = () => `src-${Date.now().toString(36)}-${(++n).toString(36)}`;

export function newSource(path: string): SourceFile {
  return { id: sourceId(), path, name: fileName(path), status: 'probing' };
}

export function isMediaPath(path: string): boolean {
  const ext = path.split('.').pop()?.toLowerCase() ?? '';
  return MEDIA_EXTENSIONS.includes(ext);
}

/** Probe a source, then fetch a thumbnail; reports partial results through `patch`. */
export async function loadSource(src: SourceFile, patch: (id: string, p: Partial<SourceFile>) => void): Promise<void> {
  let probe: ProbeResult;
  try {
    probe = await window.api.probe(src.path);
  } catch (err) {
    patch(src.id, { status: 'error', error: errMsg(err) });
    return;
  }
  if (!probe.hasVideo && !probe.hasAudio) {
    patch(src.id, { status: 'error', probe, error: 'No audio or video streams' });
    return;
  }
  patch(src.id, { status: 'ready', probe });
  if (probe.hasVideo) {
    try {
      const at = probe.kind === 'image' ? 0 : Math.min(probe.duration * 0.1, 3);
      patch(src.id, { thumb: await window.api.thumbnail(src.path, at, 240) });
    } catch {
      /* no poster */
    }
  }
}

export async function browseMedia(title: string): Promise<string[]> {
  return window.api.openFiles({ title, multi: true, filters: [{ name: 'Media', extensions: MEDIA_EXTENSIONS }] });
}
