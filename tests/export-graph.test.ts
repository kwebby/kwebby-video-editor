/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildExportGraph, n, trackChains, xfadeName } from '@shared/export-graph';
import { createSequence, createShapeClip, createTextClip, SEQUENCE_PRESETS } from '@shared/model';
import { addTransitionAt, placeGraphic, placeMedia } from '@shared/ops';
import type { MediaItem, Sequence } from '@shared/types';

function media(id: string, path: string, duration: number, opts: Partial<MediaItem> = {}): MediaItem {
  return { id, path, name: id, kind: 'video', duration, hasVideo: true, hasAudio: true, previewable: true, width: 1280, height: 720, fps: 30, ...opts };
}

function seqWithTwoClipsAndDissolve(): { seq: Sequence; map: Map<string, MediaItem> } {
  const seq = createSequence('t', { ...SEQUENCE_PRESETS[0].settings, width: 640, height: 360, fps: 30 });
  const a = media('A', '/a.mp4', 6);
  const b = media('B', '/b.mp4', 6);
  const v1 = seq.tracks[0].id;
  const a1 = seq.tracks.find((t) => t.kind === 'audio')!.id;
  placeMedia(seq, a, { at: 0, in: 1, out: 4, videoTrackId: v1, audioTrackId: a1, mode: 'overwrite' });
  placeMedia(seq, b, { at: 3, in: 1, out: 4, videoTrackId: v1, audioTrackId: a1, mode: 'overwrite' });
  addTransitionAt(seq, v1, 3, 'dissolve', 1);
  addTransitionAt(seq, a1, 3, 'audioCrossfade', 1);
  return { seq, map: new Map([['A', a], ['B', b]]) };
}

describe('export graph', () => {
  it('formats numbers without exponents', () => {
    expect(n(0.0000001)).toBe('0');
    expect(n(1.5)).toBe('1.5');
    expect(n(3)).toBe('3');
    expect(n(1e21)).not.toContain('e');
  });

  it('maps transitions to xfade names with legacy fallbacks', () => {
    expect(xfadeName('dissolve')).toBe('fade');
    expect(xfadeName('slideLeft')).toBe('coverleft');
    expect(xfadeName('slideLeft', 6)).toBe('slideleft');
    expect(xfadeName('zoomIn', 6)).toBe('fade');
  });

  it('groups transition-joined clips into one chain with handles', () => {
    const { seq } = seqWithTwoClipsAndDissolve();
    const chains = trackChains(seq, seq.tracks[0].id);
    expect(chains).toHaveLength(1);
    expect(chains[0]).toHaveLength(2);
    expect(chains[0][0].visEnd).toBeCloseTo(3.5);
    expect(chains[0][1].visStart).toBeCloseTo(2.5);
  });

  it('builds an xfade chain whose offset keeps the timeline length', () => {
    const { seq, map } = seqWithTwoClipsAndDissolve();
    const g = buildExportGraph(seq, map, new Map());
    expect(g.duration).toBeCloseTo(6);
    expect(g.filterComplex).toContain('xfade=transition=fade:duration=1:offset=2.5');
    // A extends 0.5 s past its out point (1→4.5), B starts 0.5 s before its in point (0.5→4)
    expect(g.inputArgs.join(' ')).toContain('-ss 1 -t 3.5 -i /a.mp4');
    expect(g.inputArgs.join(' ')).toContain('-ss 0.5 -t 3.5 -i /b.mp4');
    expect(g.filterComplex).toContain('amix=inputs=3:normalize=0:duration=first');
    expect(g.videoLabel).toBe('[vout]');
    expect(g.audioLabel).toBe('[aout]');
  });

  it('honours an export range', () => {
    const { seq, map } = seqWithTwoClipsAndDissolve();
    const g = buildExportGraph(seq, map, new Map(), { rangeStart: 2, rangeEnd: 5 });
    expect(g.duration).toBeCloseTo(3);
    expect(g.filterComplex).toContain('trim=start=2:end=5');
    expect(g.filterComplex).toContain('atrim=start=2:end=5');
  });

  it('skips graphics that were not rendered and reports a warning', () => {
    const { seq, map } = seqWithTwoClipsAndDissolve();
    placeGraphic(seq, createTextClip(seq.tracks[1].id, 1, seq, 'Hello'));
    const g = buildExportGraph(seq, map, new Map());
    expect(g.warnings.some((w) => w.includes('Hello'))).toBe(true);
  });
});

/* ------------------------------------------------ real ffmpeg render */

const FFMPEG = [process.env.CLIPFORGE_FFMPEG, '/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg', '/usr/bin/ffmpeg'].find((p): p is string => !!p && existsSync(p));

describe.skipIf(!FFMPEG)('export graph renders with ffmpeg', () => {
  it('renders a timeline with a dissolve, a scaled V2 clip, a graphic and audio crossfade', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cf-export-'));
    const ff = (...args: string[]) => execFileSync(FFMPEG!, ['-hide_banner', '-loglevel', 'error', '-y', ...args]);
    const pa = join(dir, 'a.mp4');
    const pb = join(dir, 'b.mov');
    const pc = join(dir, 'c.mp4');
    const png = join(dir, 'title.png');
    ff('-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=30:d=6', '-f', 'lavfi', '-i', 'sine=f=440:d=6', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', pa);
    ff('-f', 'lavfi', '-i', 'smptebars=s=640x480:r=25:d=6', '-f', 'lavfi', '-i', 'sine=f=880:d=6:sample_rate=44100', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', pb);
    ff('-f', 'lavfi', '-i', 'mandelbrot=s=320x240:r=30', '-t', '4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', pc);
    ff('-f', 'lavfi', '-i', 'color=c=red@0.0:s=640x360,format=rgba,drawbox=x=200:y=150:w=240:h=60:color=white@1:t=fill', '-frames:v', '1', png);

    const seq = createSequence('t', { width: 640, height: 360, fps: 30, sampleRate: 48000, background: '#101010' });
    const v1 = seq.tracks[0].id;
    const v2 = seq.tracks[1].id;
    const a1 = seq.tracks.find((t) => t.kind === 'audio')!.id;
    const A = media('A', pa, 6);
    const B = media('B', pb, 6, { width: 640, height: 480, fps: 25 });
    const C = media('C', pc, 4, { hasAudio: false, width: 320, height: 240 });
    placeMedia(seq, A, { at: 0, in: 1, out: 4, videoTrackId: v1, audioTrackId: a1, mode: 'overwrite' });
    placeMedia(seq, B, { at: 3, in: 0.2, out: 5, videoTrackId: v1, audioTrackId: a1, mode: 'overwrite' }); // B has only 0.2 s pre-handle → tpad
    addTransitionAt(seq, v1, 3, 'wipeLeft', 1);
    addTransitionAt(seq, a1, 3, 'audioCrossfade', 1);
    placeMedia(seq, C, { at: 1, in: 0, out: 3, videoTrackId: v2, audioTrackId: null, mode: 'overwrite' });
    const cClip = seq.clips.find((c) => c.type === 'media' && c.mediaId === 'C')!;
    if (cClip.type === 'media') {
      cClip.transform = { x: 150, y: -80, scale: 0.5, rotation: 10, opacity: 0.6 };
      cClip.fadeIn = 0.5;
    }
    const title = createShapeClip(seq.tracks[2].id, 2, seq, 'rect');
    title.duration = 3;
    title.fadeOut = 1;
    placeGraphic(seq, title);

    const map = new Map([['A', A], ['B', B], ['C', C]]);
    const g = buildExportGraph(seq, map, new Map([[title.id, png]]));
    expect(g.warnings).toEqual([]);
    const out = join(dir, 'out.mp4');
    const res = spawnSync(FFMPEG!, [
      '-hide_banner', '-loglevel', 'error', '-y', ...g.inputArgs,
      '-filter_complex', g.filterComplex, '-map', g.videoLabel!, '-map', g.audioLabel!,
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', out,
    ], { encoding: 'utf8' });
    expect(res.stderr).toBe('');
    expect(res.status).toBe(0);
    const probe = execFileSync(FFMPEG!.replace(/ffmpeg(\.exe)?$/, 'ffprobe$1'), ['-v', 'error', '-show_entries', 'stream=codec_type,nb_frames,duration', '-of', 'json', out], { encoding: 'utf8' });
    const streams = JSON.parse(probe).streams as { codec_type: string; nb_frames: string; duration: string }[];
    const v = streams.find((s) => s.codec_type === 'video')!;
    const a = streams.find((s) => s.codec_type === 'audio')!;
    expect(Number(v.nb_frames)).toBe(Math.round(g.duration * 30));
    expect(Math.abs(Number(a.duration) - g.duration)).toBeLessThan(0.05);
  }, 60_000);
});
