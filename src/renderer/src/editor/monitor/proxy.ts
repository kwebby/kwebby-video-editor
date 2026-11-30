/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
/**
 * Preview proxies for media Chromium can't decode (ProRes, DNx, HEVC without a hardware decoder, AVI/MKV …).
 * Uses the tested command from docs/research/ffmpeg-engine.md §7: 540p H.264, 12-frame closed GOP, no B-frames, AAC.
 * Proxies are for preview only; export always reads the original file.
 */
import { useEffect } from 'react';
import type { JobState, MediaItem } from '@shared/types';
import { useApp } from '../../app-store';
import { useEditor } from '../store';

/** jobId → mediaId for proxy jobs started in this session. */
const pending = new Map<string, string>();

const stemOf = (name: string) => name.replace(/\.[^.]+$/, '').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 80) || 'media';

export async function createProxy(m: MediaItem): Promise<void> {
  const notify = useApp.getState().notify;
  if (proxyJobFor(m.id, useApp.getState().jobs)) return;
  try {
    const audioOnly = !m.hasVideo || m.kind === 'audio';
    const ext = audioOnly ? 'm4a' : 'mp4';
    const name = `${stemOf(m.name)}_${m.id.slice(-6)}_proxy.${ext}`;
    const base = await window.api.defaultOutputDir();
    const sep = base.includes('\\') && !base.includes('/') ? '\\' : '/';
    const dir = `${base.replace(/[\\/]+$/, '')}${sep}Proxies`;
    let out = `${dir}${sep}${name}`;
    if (!(await window.api.fileExists(dir).catch(() => false))) {
      // the job runner may not create folders: the app temp folder always exists
      out = await window.api.writeTempFile(name, new Uint8Array(0));
    }
    const args = audioOnly
      ? ['-nostdin', '-y', '-i', m.path, '-map', '0:a:0', '-vn', '-c:a', 'aac', '-b:a', '192k', '-ac', '2', '-movflags', '+faststart', out]
      : [
          '-nostdin', '-y', '-i', m.path,
          '-map', '0:v:0', '-map', '0:a:0?',
          '-vf', 'scale=-2:540:flags=bilinear,format=yuv420p',
          '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-g', '12', '-keyint_min', '12', '-sc_threshold', '0', '-bf', '0',
          '-c:a', 'aac', '-b:a', '128k', '-ac', '2',
          '-movflags', '+faststart',
          out,
        ];
    const id = await window.api.startJob({ kind: 'proxy', label: `Proxy · ${m.name}`, args, duration: m.duration, output: out, input: m.path });
    pending.set(id, m.id);
    notify(`Creating preview proxy for ${m.name}…`);
  } catch (err) {
    notify(`Could not start the proxy: ${(err as Error).message}`, 'error');
  }
}

/** The running/queued proxy job of a media item, if any. */
export function proxyJobFor(mediaId: string, jobs: JobState[]): JobState | undefined {
  return jobs.find((j) => j.kind === 'proxy' && pending.get(j.id) === mediaId && (j.status === 'queued' || j.status === 'running'));
}

/** Attach finished proxies to their media (mount once, in the Project panel). */
export function useProxyJobWatcher(): void {
  const jobs = useApp((s) => s.jobs);
  useEffect(() => {
    for (const j of jobs) {
      if (j.kind !== 'proxy') continue;
      const mediaId = pending.get(j.id);
      if (!mediaId) continue;
      if (j.status === 'done') {
        pending.delete(j.id);
        const m = useEditor.getState().project.media.find((x) => x.id === mediaId);
        if (!m) continue;
        useEditor.getState().edit(`Attach Proxy ${m.name}`, (p) => {
          const item = p.media.find((x) => x.id === mediaId);
          if (item) item.proxyPath = j.output;
        });
        useApp.getState().notify(`Proxy ready: ${m.name}`, 'ok');
      } else if (j.status === 'error' || j.status === 'canceled') {
        pending.delete(j.id);
        if (j.status === 'error') useApp.getState().notify(`Proxy failed: ${j.error ?? 'ffmpeg error'}`, 'error');
      }
    }
  }, [jobs]);
}
