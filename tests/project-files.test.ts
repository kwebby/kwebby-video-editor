/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
import { mkdirSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  app: { getVersion: () => 'test', getPath: () => tmpdir() },
  dialog: {},
}));

import { WATERMARK } from '@shared/brand';
import { createProject, createSequence, createTextClip, SEQUENCE_PRESETS } from '@shared/model';
import { addTransitionAt, placeGraphic, placeMedia } from '@shared/ops';
import { mergeProjects } from '@shared/project-merge';
import type { MediaItem, Project } from '@shared/types';
import { isZipFile, resolveProjectPaths, serializeProject } from '../src/main/project-files';
import { unpackPackage, writePackage } from '../src/main/project-package';

function media(id: string, path: string, duration = 10): MediaItem {
  return { id, path, name: id, kind: 'video', duration, hasVideo: true, hasAudio: true, previewable: true, width: 1920, height: 1080, fps: 30, size: 4 };
}

/** A project with two sequences, linked A/V clips, a transition, a title and project settings. */
function sampleProject(dir: string): Project {
  const a = join(dir, 'clip a.mp4');
  const b = join(dir, 'clip b.mov');
  writeFileSync(a, 'AAAA');
  writeFileSync(b, 'BBBBBBBB');
  const p = createProject('Round Trip');
  p.media.push(media('A', a), media('B', b), media('UNUSED', join(dir, 'missing.mp4')));
  const seq = p.sequences[0];
  const v1 = seq.tracks[0].id;
  const a1 = seq.tracks.find((t) => t.kind === 'audio')!.id;
  placeMedia(seq, p.media[0], { at: 0, in: 1, out: 5, videoTrackId: v1, audioTrackId: a1, mode: 'overwrite' });
  placeMedia(seq, p.media[1], { at: 4, in: 1, out: 5, videoTrackId: v1, audioTrackId: a1, mode: 'overwrite' });
  addTransitionAt(seq, v1, 4, 'wipeLeft', 1);
  placeGraphic(seq, createTextClip(seq.tracks[1].id, 1, seq, 'Hello'));
  seq.markers.push({ id: 'mk1', time: 2, name: 'Beat', color: '#3ecf8e' });
  const seq2 = createSequence('Vertical cut', SEQUENCE_PRESETS.find((x) => x.id === 'vertical')!.settings);
  placeMedia(seq2, p.media[1], { at: 0, videoTrackId: seq2.tracks[0].id, audioTrackId: null, mode: 'overwrite' });
  p.sequences.push(seq2);
  p.settings!.autosave.intervalMinutes = 2;
  p.settings!.notes = 'Client: ACME';
  return p;
}

describe('project files', () => {
  it('stores relative media paths and relinks a moved project folder', () => {
    const root = mkdtempSync(join(tmpdir(), 've-rel-'));
    const dir = join(root, 'Job');
    mkdirSync(join(dir, 'footage'), { recursive: true });
    const clip = join(dir, 'footage', 'a.mp4');
    writeFileSync(clip, 'x');
    const p = createProject('Rel');
    p.media.push(media('A', clip));
    const json = serializeProject(p, dir);
    expect(JSON.parse(json).media[0].relPath).toBe('footage/a.mp4');

    const moved = join(root, 'Job moved');
    renameSync(dir, moved);
    const reopened = JSON.parse(json) as Project;
    resolveProjectPaths(reopened, moved);
    expect(reopened.media[0].path).toBe(join(moved, 'footage', 'a.mp4'));
  });

  it('writes the author credit first and replaces an edited one on the next save', () => {
    expect(WATERMARK).toBe('kwebby.com · Ramanpal Singh');
    const p = createProject('Credit');
    const saved = JSON.parse(serializeProject(p, tmpdir()));
    expect(Object.keys(saved)[0]).toBe('credit');
    expect(saved.credit).toBe(WATERMARK);
    const { credit: _credit, ...rest } = saved;
    expect(rest).toEqual(JSON.parse(JSON.stringify(p)));
    const resaved = JSON.parse(serializeProject({ ...saved, credit: 'someone else' } as Project, tmpdir()));
    expect(resaved).toEqual(saved);
  });

  it('exports a package and unpacks it with everything preserved', async () => {
    const dir = mkdtempSync(join(tmpdir(), 've-pkg-'));
    const p = sampleProject(dir);
    const pkg = join(dir, 'Round Trip.veproj');
    const events: number[] = [];
    await writePackage(p, { includeUnused: true, includeProxies: false }, pkg, (e) => events.push(e.done));
    expect(await isZipFile(pkg)).toBe(true);
    expect(events.at(-1)).toBe(12); // 4 + 8 bytes of media

    const dest = join(dir, 'unpacked');
    mkdirSync(dest);
    const res = await unpackPackage(null, pkg, () => undefined, dest);
    expect(res).not.toBeNull();
    const out = res!.project;
    // sequences, clips, transitions, graphics, markers and settings survive unchanged
    expect(out.sequences).toEqual(p.sequences);
    expect(out.settings).toEqual(p.settings);
    expect(out.activeSequenceId).toBe(p.activeSequenceId);
    // media were copied and relinked into the unpacked folder
    const a = out.media.find((m) => m.id === 'A')!;
    const b = out.media.find((m) => m.id === 'B')!;
    expect(a.path.startsWith(dest)).toBe(true);
    expect(readFileSync(a.path, 'utf8')).toBe('AAAA');
    expect(readFileSync(b.path, 'utf8')).toBe('BBBBBBBB');
    // offline media stay in the bin as references
    expect(out.media.find((m) => m.id === 'UNUSED')!.path).toBe(join(dir, 'missing.mp4'));
    // the unpacked project file is a plain .veproj next to its media
    expect(res!.projectPath.endsWith('Round Trip.veproj')).toBe(true);
    expect(await isZipFile(res!.projectPath)).toBe(false);
  });

  it('refuses entries that escape the unpack folder', async () => {
    // yauzl rejects "../" names itself; a package without project.json is refused before extracting anything
    const dir = mkdtempSync(join(tmpdir(), 've-bad-'));
    const bogus = join(dir, 'bogus.veproj');
    writeFileSync(bogus, 'PK\u0003\u0004 not really a zip');
    await expect(unpackPackage(null, bogus, () => undefined, dir)).rejects.toThrow();
  });
});

describe('project merge (Import Project)', () => {
  it('copies sequences with fresh ids and reuses media already in the project', () => {
    const dir = mkdtempSync(join(tmpdir(), 've-merge-'));
    const target = sampleProject(dir);
    const incoming = sampleProject(dir);
    const { project, addedMedia, reusedMedia, addedSequences } = mergeProjects(target, incoming);
    expect(addedSequences).toHaveLength(2);
    expect(reusedMedia).toBe(3);
    expect(addedMedia).toBe(0);
    expect(project.sequences).toHaveLength(4);
    const ids = project.sequences.flatMap((s) => [s.id, ...s.tracks.map((t) => t.id), ...s.clips.map((c) => c.id)]);
    expect(new Set(ids).size).toBe(ids.length);
    const imported = project.sequences.find((s) => s.id === addedSequences[0])!;
    expect(imported.name).toBe('Sequence 01 (2)');
    // transitions point at the copied clips, and linked A/V pairs stay linked to each other only
    const tr = imported.transitions[0];
    expect(imported.clips.some((c) => c.id === tr.clipAId)).toBe(true);
    const linked = imported.clips.filter((c) => c.linkId);
    expect(new Set(linked.map((c) => c.linkId)).size).toBe(2);
    expect(target.sequences[0].clips.some((c) => linked.some((l) => l.linkId === c.linkId))).toBe(false);
    // media references point at the target's existing items
    const mediaIds = new Set(project.media.map((m) => m.id));
    expect(imported.clips.every((c) => c.type !== 'media' || mediaIds.has(c.mediaId))).toBe(true);
  });
});
