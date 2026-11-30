/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
/**
 * Import one project into another (File › Import Project…): media and sequences are copied with fresh ids so the same
 * project can be imported twice without collisions. Media already in the target (same file path) is reused.
 * Pure TS — unit-tested.
 */
import { uid } from './model';
import type { Clip, MediaItem, Project, Sequence } from './types';

export interface MergeResult {
  project: Project;
  addedMedia: number;
  reusedMedia: number;
  addedSequences: string[]; // new sequence ids
}

const samePath = (a: string, b: string) => a.replace(/\\/g, '/').toLowerCase() === b.replace(/\\/g, '/').toLowerCase();

/** Deep-copy a sequence with fresh ids for the sequence, tracks, clips, transitions, markers and link groups. */
export function cloneSequenceWithNewIds(seq: Sequence, mediaIdMap?: Map<string, string>, name?: string): Sequence {
  const copy: Sequence = JSON.parse(JSON.stringify(seq));
  copy.id = uid('seq');
  if (name) copy.name = name;
  const trackMap = new Map<string, string>();
  for (const t of copy.tracks) {
    const id = uid(t.kind === 'video' ? 'v' : 'a');
    trackMap.set(t.id, id);
    t.id = id;
  }
  const clipMap = new Map<string, string>();
  const linkMap = new Map<string, string>();
  for (const c of copy.clips as Clip[]) {
    const id = uid(c.type[0]);
    clipMap.set(c.id, id);
    c.id = id;
    c.trackId = trackMap.get(c.trackId) ?? c.trackId;
    if (c.linkId) {
      if (!linkMap.has(c.linkId)) linkMap.set(c.linkId, uid('L'));
      c.linkId = linkMap.get(c.linkId);
    }
    if (c.type === 'media' && mediaIdMap) c.mediaId = mediaIdMap.get(c.mediaId) ?? c.mediaId;
  }
  copy.transitions = copy.transitions
    .map((tr) => ({ ...tr, id: uid('x'), trackId: trackMap.get(tr.trackId) ?? tr.trackId, clipAId: clipMap.get(tr.clipAId) ?? '', clipBId: clipMap.get(tr.clipBId) ?? '' }))
    .filter((tr) => tr.clipAId && tr.clipBId);
  copy.markers = copy.markers.map((m) => ({ ...m, id: uid('mk') }));
  return copy;
}

function uniqueName(name: string, used: Set<string>): string {
  if (!used.has(name)) return name;
  for (let i = 2; i < 1000; i++) {
    const n = `${name} (${i})`;
    if (!used.has(n)) return n;
  }
  return `${name} (${Date.now()})`;
}

/** Merge `incoming` into a copy of `target`. */
export function mergeProjects(target: Project, incoming: Project): MergeResult {
  const project: Project = JSON.parse(JSON.stringify(target));
  const mediaIdMap = new Map<string, string>();
  let addedMedia = 0;
  let reusedMedia = 0;
  for (const m of incoming.media) {
    const existing = project.media.find((x) => samePath(x.path, m.path));
    if (existing) {
      mediaIdMap.set(m.id, existing.id);
      reusedMedia++;
      continue;
    }
    const copy: MediaItem = { ...m, id: uid('m') };
    mediaIdMap.set(m.id, copy.id);
    project.media.push(copy);
    addedMedia++;
  }
  const usedNames = new Set(project.sequences.map((s) => s.name));
  const addedSequences: string[] = [];
  for (const s of incoming.sequences) {
    const name = uniqueName(s.name, usedNames);
    usedNames.add(name);
    const copy = cloneSequenceWithNewIds(s, mediaIdMap, name);
    project.sequences.push(copy);
    addedSequences.push(copy.id);
  }
  project.updatedAt = Date.now();
  return { project, addedMedia, reusedMedia, addedSequences };
}
