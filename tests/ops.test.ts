/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
import { describe, expect, it } from 'vitest';
import { produce } from 'immer';
import { audioTracks, clipEnd, clipsOnTrack, createSequence, videoTracks } from '@shared/model';
import {
  addMarker,
  addTrack,
  addTransitionAt,
  cleanupTransitions,
  clearRange,
  clipsFrom,
  closeGapAt,
  deleteClips,
  insertGap,
  liftOrExtract,
  linkClips,
  moveClips,
  moveClipsBy,
  placeMedia,
  razorAt,
  razorClip,
  removeTrack,
  setClipSpeed,
  setFade,
  setTarget,
  setTransitionDuration,
  slipClip,
  splitClip,
  trimClip,
  unlinkClips,
} from '@shared/ops';
import type { Clip, MediaClip, MediaItem, Sequence, TextClip } from '@shared/types';

/* ------------------------------------------------------------- fixtures */

const SETTINGS = { width: 1920, height: 1080, fps: 25, sampleRate: 48000, background: '#000000' };

function makeSeq(v = 3, a = 3): Sequence {
  return createSequence('Test', SETTINGS, v, a);
}
const V = (seq: Sequence, i: number) => videoTracks(seq)[i].id;
const A = (seq: Sequence, i: number) => audioTracks(seq)[i].id;

function makeMedia(over: Partial<MediaItem> = {}): MediaItem {
  return {
    id: 'm1',
    path: '/media/clip.mp4',
    name: 'clip.mp4',
    kind: 'video',
    duration: 20,
    hasVideo: true,
    hasAudio: true,
    previewable: true,
    ...over,
  };
}

let n = 0;
function addClip(seq: Sequence, trackId: string, start: number, duration: number, over: Partial<MediaClip> = {}): MediaClip {
  const c: MediaClip = {
    id: `c${++n}`,
    type: 'media',
    trackId,
    start,
    duration,
    name: `clip ${n}`,
    fadeIn: 0,
    fadeOut: 0,
    mediaId: 'm1',
    in: 0,
    speed: 1,
    volume: 1,
    fit: 'fit',
    transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 },
    ...over,
  };
  seq.clips.push(c);
  return c;
}

function addText(seq: Sequence, trackId: string, start: number, duration: number): TextClip {
  const c = {
    id: `t${++n}`,
    type: 'text',
    trackId,
    start,
    duration,
    name: 'Title',
    fadeIn: 0,
    fadeOut: 0,
    text: 'Title',
    style: {} as TextClip['style'],
    transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 },
  } as TextClip;
  seq.clips.push(c);
  return c;
}

const get = (seq: Sequence, id: string) => seq.clips.find((c) => c.id === id)!;
const spans = (seq: Sequence, trackId: string) => clipsOnTrack(seq, trackId).map((c) => [c.start, clipEnd(c)]);
const mediaMap = (...items: MediaItem[]) => new Map(items.map((m) => [m.id, m]));

/* ----------------------------------------------------------- placement */

describe('placeMedia', () => {
  it('overwrite places linked video + audio and replaces what is underneath', () => {
    const seq = makeSeq();
    const under = addClip(seq, V(seq, 0), 0, 10);
    const m = makeMedia();
    const created = placeMedia(seq, m, { at: 4, in: 2, out: 5, videoTrackId: V(seq, 0), audioTrackId: A(seq, 0), mode: 'overwrite' });
    expect(created).toHaveLength(2);
    const [v, a] = created as MediaClip[];
    expect(v.trackId).toBe(V(seq, 0));
    expect(a.trackId).toBe(A(seq, 0));
    expect(v.start).toBe(4);
    expect(v.duration).toBe(3);
    expect(v.in).toBe(2);
    expect(v.linkId).toBeDefined();
    expect(v.linkId).toBe(a.linkId);
    // the clip underneath is split around the new clip: [0,4) and [7,10)
    expect(spans(seq, V(seq, 0))).toEqual([
      [0, 4],
      [4, 7],
      [7, 10],
    ]);
    expect(get(seq, under.id).duration).toBe(4);
    const right = clipsOnTrack(seq, V(seq, 0))[2] as MediaClip;
    expect(right.in).toBe(7); // source continues where it was
  });

  it('insert ripples later clips on every unlocked track and splits clips that cross the insert point', () => {
    const seq = makeSeq();
    addClip(seq, V(seq, 0), 0, 10);
    const later = addClip(seq, A(seq, 1), 12, 2);
    seq.tracks.find((t) => t.id === V(seq, 2))!.locked = true;
    const locked = addClip(seq, V(seq, 2), 6, 2);
    placeMedia(seq, makeMedia({ duration: 3 }), { at: 5, videoTrackId: V(seq, 0), audioTrackId: A(seq, 0), mode: 'insert' });
    expect(spans(seq, V(seq, 0))).toEqual([
      [0, 5],
      [5, 8],
      [8, 13],
    ]);
    expect(get(seq, later.id).start).toBe(15);
    expect(get(seq, locked.id).start).toBe(6); // locked track not rippled
    expect(spans(seq, A(seq, 0))).toEqual([[5, 8]]);
  });

  it('audio-only media only creates an audio clip, and nothing is placed on a locked destination', () => {
    const seq = makeSeq();
    const song = makeMedia({ id: 'm2', kind: 'audio', hasVideo: false, duration: 30 });
    const created = placeMedia(seq, song, { at: 0, videoTrackId: V(seq, 0), audioTrackId: A(seq, 0), mode: 'overwrite' });
    expect(created).toHaveLength(1);
    expect(created[0].trackId).toBe(A(seq, 0));
    expect(created[0].linkId).toBeUndefined();

    seq.tracks.find((t) => t.id === A(seq, 1))!.locked = true;
    expect(placeMedia(seq, song, { at: 40, videoTrackId: null, audioTrackId: A(seq, 1), mode: 'overwrite' })).toEqual([]);
  });

  it('snaps the placement time to the frame grid', () => {
    const seq = makeSeq();
    const [v] = placeMedia(seq, makeMedia(), { at: 1.013, videoTrackId: V(seq, 0), audioTrackId: null, mode: 'overwrite' });
    expect(v.start).toBe(1.0); // 25 fps → nearest frame 1.00
  });
});

/* --------------------------------------------------------------- split */

describe('splitClip / razor', () => {
  it('splits a clip, keeps the source continuous and moves tail transitions to the right piece', () => {
    const seq = makeSeq();
    const a = addClip(seq, V(seq, 0), 0, 10, { in: 1, fadeIn: 1, fadeOut: 2 });
    const b = addClip(seq, V(seq, 0), 10, 5);
    seq.transitions.push({ id: 'x1', trackId: V(seq, 0), clipAId: a.id, clipBId: b.id, type: 'dissolve', duration: 1 });
    const right = splitClip(seq, a, 4) as MediaClip;
    expect(right).not.toBeNull();
    expect(a.duration).toBe(4);
    expect(a.fadeIn).toBe(1);
    expect(a.fadeOut).toBe(0);
    expect(right.start).toBe(4);
    expect(right.duration).toBe(6);
    expect(right.in).toBe(5);
    expect(right.fadeIn).toBe(0);
    expect(right.fadeOut).toBe(2);
    expect(seq.transitions[0].clipAId).toBe(right.id);
    expect(splitClip(seq, a, 0)).toBeNull();
    expect(splitClip(seq, a, 4)).toBeNull();
  });

  it('works on immer drafts (the editor runs every op inside produce)', () => {
    const base = makeSeq();
    addClip(base, V(base, 0), 0, 10, { linkId: 'L1' });
    addClip(base, A(base, 0), 0, 10, { linkId: 'L1' });
    const next = produce(base, (draft) => {
      razorAt(draft, 5);
    });
    expect(next.clips).toHaveLength(4);
    expect(base.clips).toHaveLength(2);
  });

  it('razorClip splits the clip and its linked partner; the right pieces stay linked to each other', () => {
    const seq = makeSeq();
    const v = addClip(seq, V(seq, 0), 0, 10, { linkId: 'L1' });
    const a = addClip(seq, A(seq, 0), 0, 10, { linkId: 'L1' });
    const other = addClip(seq, V(seq, 1), 0, 10);
    razorClip(seq, v.id, 3);
    expect(spans(seq, V(seq, 0))).toEqual([
      [0, 3],
      [3, 10],
    ]);
    expect(spans(seq, A(seq, 0))).toEqual([
      [0, 3],
      [3, 10],
    ]);
    expect(spans(seq, V(seq, 1))).toEqual([[0, 10]]);
    const rv = clipsOnTrack(seq, V(seq, 0))[1];
    const ra = clipsOnTrack(seq, A(seq, 0))[1];
    expect(rv.linkId).toBeDefined();
    expect(rv.linkId).toBe(ra.linkId);
    expect(rv.linkId).not.toBe(v.linkId);
    expect(get(seq, a.id).linkId).toBe('L1');
    expect(get(seq, other.id).duration).toBe(10);
  });

  it('razorClip without linked only cuts the clicked clip', () => {
    const seq = makeSeq();
    const v = addClip(seq, V(seq, 0), 0, 10, { linkId: 'L1' });
    addClip(seq, A(seq, 0), 0, 10, { linkId: 'L1' });
    razorClip(seq, v.id, 3, false);
    expect(clipsOnTrack(seq, V(seq, 0))).toHaveLength(2);
    expect(clipsOnTrack(seq, A(seq, 0))).toHaveLength(1);
  });

  it('razorAt cuts every unlocked track', () => {
    const seq = makeSeq();
    addClip(seq, V(seq, 0), 0, 10);
    addClip(seq, V(seq, 1), 2, 10);
    addClip(seq, A(seq, 2), 0, 10);
    seq.tracks.find((t) => t.id === V(seq, 1))!.locked = true;
    razorAt(seq, 5);
    expect(clipsOnTrack(seq, V(seq, 0))).toHaveLength(2);
    expect(clipsOnTrack(seq, V(seq, 1))).toHaveLength(1);
    expect(clipsOnTrack(seq, A(seq, 2))).toHaveLength(2);
  });
});

/* --------------------------------------------------------- clearRange */

describe('clearRange', () => {
  it('removes, trims and splits clips by how they overlap the range', () => {
    const seq = makeSeq();
    const t = V(seq, 0);
    const before = addClip(seq, t, 0, 2);
    const tailCut = addClip(seq, t, 2, 3, { fadeOut: 2 }); // [2,5) overlaps the range start
    const inside = addClip(seq, t, 5, 2); // [5,7) fully inside
    const headCut = addClip(seq, t, 7, 4, { in: 1 }); // [7,11) overlaps the range end
    clearRange(seq, t, 4, 8);
    expect(get(seq, before.id).duration).toBe(2);
    expect(get(seq, tailCut.id).duration).toBe(2);
    expect(get(seq, tailCut.id).fadeOut).toBe(2);
    expect(seq.clips.find((c) => c.id === inside.id)).toBeUndefined();
    const h = get(seq, headCut.id) as MediaClip;
    expect(h.start).toBe(8);
    expect(h.duration).toBe(3);
    expect(h.in).toBe(2);
  });

  it('splits a clip that straddles the whole range', () => {
    const seq = makeSeq();
    const t = V(seq, 0);
    const c = addClip(seq, t, 0, 10, { in: 0 });
    clearRange(seq, t, 3, 6);
    expect(spans(seq, t)).toEqual([
      [0, 3],
      [6, 10],
    ]);
    expect((clipsOnTrack(seq, t)[1] as MediaClip).in).toBe(6);
    expect(get(seq, c.id).duration).toBe(3);
  });

  it('leaves other tracks and excluded clips alone', () => {
    const seq = makeSeq();
    const keep = addClip(seq, V(seq, 0), 0, 10);
    const other = addClip(seq, V(seq, 1), 0, 10);
    clearRange(seq, V(seq, 0), 0, 10, new Set([keep.id]));
    expect(seq.clips).toHaveLength(2);
    expect(get(seq, other.id).duration).toBe(10);
  });
});

/* ------------------------------------------------------------- delete */

describe('deleteClips', () => {
  it('ripple delete closes the gap on the clip’s tracks and removes linked partners', () => {
    const seq = makeSeq();
    const v1 = addClip(seq, V(seq, 0), 0, 4, { linkId: 'L' });
    addClip(seq, A(seq, 0), 0, 4, { linkId: 'L' });
    const v2 = addClip(seq, V(seq, 0), 6, 2); // gap 4..6 must survive
    const a2 = addClip(seq, A(seq, 0), 4, 3);
    deleteClips(seq, [v1.id], true);
    expect(seq.clips).toHaveLength(2);
    expect(get(seq, v2.id).start).toBe(2);
    expect(get(seq, a2.id).start).toBe(0);
  });

  it('plain delete leaves a gap; locked clips are not deleted', () => {
    const seq = makeSeq();
    const a = addClip(seq, V(seq, 0), 0, 4);
    const b = addClip(seq, V(seq, 0), 4, 4);
    const l = addClip(seq, V(seq, 1), 0, 4);
    seq.tracks.find((t) => t.id === V(seq, 1))!.locked = true;
    deleteClips(seq, [a.id, l.id], false);
    expect(seq.clips.map((c) => c.id).sort()).toEqual([b.id, l.id].sort());
    expect(get(seq, b.id).start).toBe(4);
  });

  it('ripple deletes several clips on one track, last gap first', () => {
    const seq = makeSeq();
    const t = V(seq, 0);
    const r1 = addClip(seq, t, 0, 2);
    const c1 = addClip(seq, t, 2, 3);
    const r2 = addClip(seq, t, 5, 2);
    const c2 = addClip(seq, t, 7, 3);
    deleteClips(seq, [r1.id, r2.id], true);
    expect(get(seq, c1.id).start).toBe(0);
    expect(get(seq, c2.id).start).toBe(3);
  });

  it('closeGapAt ripples all unlocked tracks when they are free in the gap', () => {
    const seq = makeSeq();
    addClip(seq, V(seq, 0), 0, 2);
    const v = addClip(seq, V(seq, 0), 5, 2);
    const a = addClip(seq, A(seq, 0), 6, 2);
    closeGapAt(seq, V(seq, 0), 3);
    expect(get(seq, v.id).start).toBe(2);
    expect(get(seq, a.id).start).toBe(3);
  });
});

/* --------------------------------------------------- lift / extract */

describe('liftOrExtract', () => {
  it('lift leaves a gap', () => {
    const seq = makeSeq();
    addClip(seq, V(seq, 0), 0, 10);
    liftOrExtract(seq, 2, 4, false);
    expect(spans(seq, V(seq, 0))).toEqual([
      [0, 2],
      [4, 10],
    ]);
  });

  it('extract closes the gap on every unlocked track', () => {
    const seq = makeSeq();
    addClip(seq, V(seq, 0), 0, 10);
    const a = addClip(seq, A(seq, 0), 5, 5);
    liftOrExtract(seq, 2, 4, true);
    expect(spans(seq, V(seq, 0))).toEqual([
      [0, 2],
      [2, 8],
    ]);
    expect(get(seq, a.id).start).toBe(3);
  });

  it('does nothing for an empty range', () => {
    const seq = makeSeq();
    addClip(seq, V(seq, 0), 0, 10);
    liftOrExtract(seq, 3, 3, true);
    expect(spans(seq, V(seq, 0))).toEqual([[0, 10]]);
  });
});

/* --------------------------------------------------------------- move */

describe('moveClips', () => {
  it('moves a clip up a track and overwrites what is there', () => {
    const seq = makeSeq();
    const c = addClip(seq, V(seq, 0), 0, 4);
    const under = addClip(seq, V(seq, 1), 2, 6);
    expect(moveClips(seq, [c.id], 1, 1)).toBe(true);
    expect(get(seq, c.id).trackId).toBe(V(seq, 1));
    expect(get(seq, c.id).start).toBe(1);
    const u = get(seq, under.id) as MediaClip;
    expect(u.start).toBe(5); // head trimmed by the overwrite
    expect(u.duration).toBe(3);
    expect(u.in).toBe(3);
  });

  it('dTrack > 0 moves audio up (A2 → A1)', () => {
    const seq = makeSeq();
    const c = addClip(seq, A(seq, 1), 0, 4);
    expect(moveClips(seq, [c.id], 0, 1)).toBe(true);
    expect(get(seq, c.id).trackId).toBe(A(seq, 0));
  });

  it('kindOfDrag keeps linked partners of the other kind on their track', () => {
    const seq = makeSeq();
    const v = addClip(seq, V(seq, 0), 0, 4, { linkId: 'L' });
    const a = addClip(seq, A(seq, 0), 0, 4, { linkId: 'L' });
    expect(moveClips(seq, [v.id], 2, 1, true, 'video')).toBe(true);
    expect(get(seq, v.id).trackId).toBe(V(seq, 1));
    expect(get(seq, a.id).trackId).toBe(A(seq, 0));
    expect(get(seq, a.id).start).toBe(2);
  });

  it('moveClipsBy with equal steps mirrors linked clips (video up, audio down)', () => {
    const seq = makeSeq();
    const v = addClip(seq, V(seq, 0), 0, 4, { linkId: 'L' });
    const a = addClip(seq, A(seq, 0), 0, 4, { linkId: 'L' });
    expect(moveClipsBy(seq, [v.id], 0, { video: 1, audio: 1 })).toBe(true);
    expect(get(seq, v.id).trackId).toBe(V(seq, 1));
    expect(get(seq, a.id).trackId).toBe(A(seq, 1));
  });

  it('refuses impossible moves and leaves the sequence unchanged', () => {
    const seq = makeSeq();
    const c = addClip(seq, V(seq, 0), 0, 4);
    expect(moveClips(seq, [c.id], 0, -1)).toBe(false); // below V1
    seq.tracks.find((t) => t.id === V(seq, 1))!.locked = true;
    expect(moveClips(seq, [c.id], 0, 1)).toBe(false); // locked destination
    expect(get(seq, c.id).trackId).toBe(V(seq, 0));
  });

  it('clamps so nothing moves before 0 and snaps to frames', () => {
    const seq = makeSeq();
    const a = addClip(seq, V(seq, 0), 2, 2);
    const b = addClip(seq, V(seq, 1), 5, 2);
    moveClips(seq, [a.id, b.id], -10, 0);
    expect(get(seq, a.id).start).toBe(0);
    expect(get(seq, b.id).start).toBe(3);
    moveClips(seq, [a.id], 0.511, 0);
    expect(get(seq, a.id).start).toBe(0.52);
  });

  it('moves several clips without them clearing each other', () => {
    const seq = makeSeq();
    const a = addClip(seq, V(seq, 0), 0, 4);
    const b = addClip(seq, V(seq, 0), 4, 4);
    moveClips(seq, [a.id, b.id], 2, 0);
    expect(spans(seq, V(seq, 0))).toEqual([
      [2, 6],
      [6, 10],
    ]);
  });
});

/* --------------------------------------------------------------- trim */

describe('trimClip', () => {
  const m = makeMedia({ duration: 20 });
  const media = mediaMap(m);

  it('regular tail trim stops at the next clip', () => {
    const seq = makeSeq();
    const a = addClip(seq, V(seq, 0), 0, 4);
    addClip(seq, V(seq, 0), 6, 4);
    trimClip(seq, a.id, 'end', 9, { media });
    expect(get(seq, a.id).duration).toBe(6);
  });

  it('tail trim stops at the end of the media (handle)', () => {
    const seq = makeSeq();
    const a = addClip(seq, V(seq, 0), 0, 4, { in: 15 });
    trimClip(seq, a.id, 'end', 30, { media });
    expect(get(seq, a.id).duration).toBe(5);
  });

  it('head trim stops at the source start, at the previous clip and at 0', () => {
    const seq = makeSeq();
    const prev = addClip(seq, V(seq, 0), 0, 3);
    const a = addClip(seq, V(seq, 0), 5, 4, { in: 4 });
    trimClip(seq, a.id, 'start', 1, { media });
    const c = get(seq, a.id) as MediaClip;
    expect(c.start).toBe(3); // stopped by prev
    expect(c.in).toBe(2);
    expect(c.duration).toBe(6);
    expect(get(seq, prev.id).duration).toBe(3);

    const seq2 = makeSeq();
    const b = addClip(seq2, V(seq2, 0), 5, 4, { in: 1 });
    trimClip(seq2, b.id, 'start', 0, { media });
    expect(get(seq2, b.id).start).toBe(4); // in-point can't go below 0
    expect((get(seq2, b.id) as MediaClip).in).toBe(0);
  });

  it('never trims below one frame', () => {
    const seq = makeSeq();
    const a = addClip(seq, V(seq, 0), 0, 4);
    trimClip(seq, a.id, 'end', -5, { media });
    expect(get(seq, a.id).duration).toBe(0.04);
  });

  it('trims linked partners together', () => {
    const seq = makeSeq();
    const v = addClip(seq, V(seq, 0), 0, 4, { linkId: 'L' });
    const a = addClip(seq, A(seq, 0), 0, 4, { linkId: 'L' });
    trimClip(seq, v.id, 'end', 3, { media });
    expect(get(seq, a.id).duration).toBe(3);
    trimClip(seq, v.id, 'end', 2, { media, includeLinked: false });
    expect(get(seq, v.id).duration).toBe(2);
    expect(get(seq, a.id).duration).toBe(3);
  });

  it('ripple tail trim moves later clips on the track', () => {
    const seq = makeSeq();
    const a = addClip(seq, V(seq, 0), 0, 4);
    const b = addClip(seq, V(seq, 0), 4, 4);
    const other = addClip(seq, V(seq, 1), 6, 2);
    trimClip(seq, a.id, 'end', 6, { ripple: true, media });
    expect(get(seq, a.id).duration).toBe(6);
    expect(get(seq, b.id).start).toBe(6);
    expect(get(seq, other.id).start).toBe(6);
    trimClip(seq, a.id, 'end', 2, { ripple: true, media });
    expect(get(seq, b.id).start).toBe(2);
  });

  it('ripple head trim keeps the clip start and shifts later clips', () => {
    const seq = makeSeq();
    const a = addClip(seq, V(seq, 0), 0, 4, { in: 2 });
    const b = addClip(seq, V(seq, 0), 4, 4);
    trimClip(seq, a.id, 'start', 1, { ripple: true, media });
    let c = get(seq, a.id) as MediaClip;
    expect(c.start).toBe(0);
    expect(c.in).toBe(3);
    expect(c.duration).toBe(3);
    expect(get(seq, b.id).start).toBe(3);
    // extending the head of a clip at 0 uses the handle (not limited by the timeline start)
    trimClip(seq, a.id, 'start', -2, { ripple: true, media });
    c = get(seq, a.id) as MediaClip;
    expect(c.start).toBe(0);
    expect(c.in).toBe(1);
    expect(c.duration).toBe(5);
    expect(get(seq, b.id).start).toBe(5);
  });

  it('does nothing on a locked track', () => {
    const seq = makeSeq();
    const a = addClip(seq, V(seq, 0), 0, 4);
    seq.tracks[0].locked = true;
    trimClip(seq, a.id, 'end', 2, { media });
    expect(get(seq, a.id).duration).toBe(4);
  });
});

/* --------------------------------------------------------------- slip */

describe('slipClip', () => {
  it('changes the in-point within the media and keeps position and duration', () => {
    const seq = makeSeq();
    const media = mediaMap(makeMedia({ duration: 10 }));
    const v = addClip(seq, V(seq, 0), 3, 4, { in: 2, linkId: 'L' });
    const a = addClip(seq, A(seq, 0), 3, 4, { in: 2, linkId: 'L' });
    slipClip(seq, v.id, 1.5, media);
    expect((get(seq, v.id) as MediaClip).in).toBe(3.5);
    expect((get(seq, a.id) as MediaClip).in).toBe(3.5);
    expect(get(seq, v.id).start).toBe(3);
    expect(get(seq, v.id).duration).toBe(4);
    slipClip(seq, v.id, 100, media);
    expect((get(seq, v.id) as MediaClip).in).toBe(6); // 10 − 4
    slipClip(seq, v.id, -100, media);
    expect((get(seq, v.id) as MediaClip).in).toBe(0);
  });

  it('accounts for speed and ignores locked tracks', () => {
    const seq = makeSeq();
    const media = mediaMap(makeMedia({ duration: 10 }));
    const v = addClip(seq, V(seq, 0), 0, 2, { in: 0, speed: 2 });
    slipClip(seq, v.id, 100, media);
    expect((get(seq, v.id) as MediaClip).in).toBe(6); // 10 − 2 × 2
    seq.tracks[0].locked = true;
    slipClip(seq, v.id, -1, media);
    expect((get(seq, v.id) as MediaClip).in).toBe(6);
  });
});

/* -------------------------------------------------------- transitions */

describe('transitions', () => {
  it('addTransitionAt on a cut creates a centred transition clamped to the clip lengths', () => {
    const seq = makeSeq();
    const a = addClip(seq, V(seq, 0), 0, 4);
    const b = addClip(seq, V(seq, 0), 4, 0.5);
    expect(addTransitionAt(seq, V(seq, 0), 4.2, 'dissolve', 1)).toBe(true);
    expect(seq.transitions).toHaveLength(1);
    const tr = seq.transitions[0];
    expect(tr.clipAId).toBe(a.id);
    expect(tr.clipBId).toBe(b.id);
    expect(tr.duration).toBe(0.5);
    // a second drop on the same cut replaces it
    expect(addTransitionAt(seq, V(seq, 0), 4, 'wipeLeft', 0.4)).toBe(true);
    expect(seq.transitions).toHaveLength(1);
    expect(seq.transitions[0].type).toBe('wipeLeft');
  });

  it('applies a fade at a clip head / tail with no neighbour', () => {
    const seq = makeSeq();
    const a = addClip(seq, V(seq, 0), 2, 4);
    expect(addTransitionAt(seq, V(seq, 0), 2, 'dissolve', 1)).toBe(true);
    expect(get(seq, a.id).fadeIn).toBe(1);
    expect(addTransitionAt(seq, V(seq, 0), 6, 'dissolve', 1)).toBe(true);
    expect(get(seq, a.id).fadeOut).toBe(1);
    expect(seq.transitions).toHaveLength(0);
    expect(addTransitionAt(seq, V(seq, 0), 20, 'dissolve', 1)).toBe(false); // nothing near
  });

  it('uses audioCrossfade on audio tracks and refuses audio transitions on video tracks', () => {
    const seq = makeSeq();
    addClip(seq, A(seq, 0), 0, 4);
    addClip(seq, A(seq, 0), 4, 4);
    expect(addTransitionAt(seq, A(seq, 0), 4, 'dissolve')).toBe(true);
    expect(seq.transitions[0].type).toBe('audioCrossfade');
    addClip(seq, V(seq, 0), 0, 4);
    addClip(seq, V(seq, 0), 4, 4);
    expect(addTransitionAt(seq, V(seq, 0), 4, 'audioCrossfade')).toBe(false);
  });

  it('cleanupTransitions drops a transition when its clips are moved apart', () => {
    const seq = makeSeq();
    const a = addClip(seq, V(seq, 0), 0, 4);
    const b = addClip(seq, V(seq, 0), 4, 4);
    addTransitionAt(seq, V(seq, 0), 4, 'dissolve', 1);
    moveClips(seq, [b.id], 1, 0);
    expect(seq.transitions).toHaveLength(0);
    expect(get(seq, a.id).duration).toBe(4);
  });

  it('keeps a transition when both of its clips move together (also across tracks)', () => {
    const seq = makeSeq();
    const a = addClip(seq, V(seq, 0), 0, 4);
    const b = addClip(seq, V(seq, 0), 4, 4);
    addTransitionAt(seq, V(seq, 0), 4, 'dissolve', 1);
    expect(moveClips(seq, [a.id, b.id], 2, 0)).toBe(true);
    expect(seq.transitions).toHaveLength(1);
    expect(moveClips(seq, [a.id, b.id], 0, 1)).toBe(true);
    expect(seq.transitions).toHaveLength(1);
    expect(seq.transitions[0].trackId).toBe(V(seq, 1));
  });

  it('cleanupTransitions removes transitions of deleted clips and clamps durations', () => {
    const seq = makeSeq();
    const a = addClip(seq, V(seq, 0), 0, 4);
    const b = addClip(seq, V(seq, 0), 4, 4);
    seq.transitions.push({ id: 'x', trackId: V(seq, 0), clipAId: a.id, clipBId: b.id, type: 'dissolve', duration: 3 });
    get(seq, b.id).duration = 1;
    cleanupTransitions(seq);
    expect(seq.transitions[0].duration).toBe(1);
    deleteClips(seq, [b.id], false);
    expect(seq.transitions).toHaveLength(0);
  });

  it('setTransitionDuration clamps to frame grid and clip lengths', () => {
    const seq = makeSeq();
    addClip(seq, V(seq, 0), 0, 4);
    addClip(seq, V(seq, 0), 4, 2);
    addTransitionAt(seq, V(seq, 0), 4, 'dissolve', 1);
    const id = seq.transitions[0].id;
    setTransitionDuration(seq, id, 10);
    expect(seq.transitions[0].duration).toBe(2);
    setTransitionDuration(seq, id, 0);
    expect(seq.transitions[0].duration).toBe(0.04);
  });

  it('a razor cut inside the outgoing clip keeps the transition on the right piece', () => {
    const seq = makeSeq();
    addClip(seq, V(seq, 0), 0, 4);
    addClip(seq, V(seq, 0), 4, 4);
    addTransitionAt(seq, V(seq, 0), 4, 'dissolve', 1);
    razorAt(seq, 2);
    cleanupTransitions(seq);
    expect(seq.transitions).toHaveLength(1);
    const tr = seq.transitions[0];
    expect(get(seq, tr.clipAId).start).toBe(2);
  });

  it('insertGap at a cut separates the clips and drops the transition', () => {
    const seq = makeSeq();
    addClip(seq, V(seq, 0), 0, 4);
    addClip(seq, V(seq, 0), 4, 4);
    addTransitionAt(seq, V(seq, 0), 4, 'dissolve', 1);
    insertGap(seq, [V(seq, 0)], 4, 2);
    expect(seq.transitions).toHaveLength(0);
  });
});

/* -------------------------------------------------------------- tracks */

describe('tracks', () => {
  it('addTrack names the new track after the last one of its kind and keeps video before audio', () => {
    const seq = makeSeq();
    const v = addTrack(seq, 'video');
    const a = addTrack(seq, 'audio');
    expect(v.name).toBe('V4');
    expect(a.name).toBe('A4');
    expect(seq.tracks.map((t) => t.name)).toEqual(['V1', 'V2', 'V3', 'V4', 'A1', 'A2', 'A3', 'A4']);
  });

  it('addTrack works when a kind has no tracks yet', () => {
    const seq = makeSeq(1, 0);
    const a = addTrack(seq, 'audio');
    expect(a.name).toBe('A1');
    expect(seq.tracks.map((t) => t.name)).toEqual(['V1', 'A1']);
  });

  it('removeTrack deletes its clips and renames the remaining tracks; the last track of a kind stays', () => {
    const seq = makeSeq();
    const v2 = V(seq, 1);
    addClip(seq, v2, 0, 4);
    const keep = addClip(seq, V(seq, 2), 0, 4);
    removeTrack(seq, v2);
    expect(videoTracks(seq).map((t) => t.name)).toEqual(['V1', 'V2']);
    expect(seq.clips.map((c) => c.id)).toEqual([keep.id]);
    expect(get(seq, keep.id).trackId).toBe(V(seq, 1));
    removeTrack(seq, V(seq, 1));
    removeTrack(seq, V(seq, 0));
    expect(videoTracks(seq)).toHaveLength(1);
  });

  it('setTarget keeps one target per kind and toggles off on a second click', () => {
    const seq = makeSeq();
    expect(videoTracks(seq).map((t) => t.targeted)).toEqual([true, false, false]);
    setTarget(seq, V(seq, 2));
    expect(videoTracks(seq).map((t) => t.targeted)).toEqual([false, false, true]);
    expect(audioTracks(seq)[0].targeted).toBe(true);
    setTarget(seq, V(seq, 2));
    expect(videoTracks(seq).every((t) => !t.targeted)).toBe(true);
  });
});

/* ------------------------------------------------- clip properties */

describe('clip properties', () => {
  it('setFade clamps to the clip and to the other fade', () => {
    const seq = makeSeq();
    const c = addClip(seq, V(seq, 0), 0, 4);
    setFade(seq, c.id, 'in', 1.013);
    expect(get(seq, c.id).fadeIn).toBe(1);
    setFade(seq, c.id, 'out', 10);
    expect(get(seq, c.id).fadeOut).toBe(3);
    setFade(seq, c.id, 'in', -1);
    expect(get(seq, c.id).fadeIn).toBe(0);
  });

  it('setClipSpeed keeps the source range and stops at the next clip', () => {
    const seq = makeSeq();
    const media = mediaMap(makeMedia({ duration: 20 }));
    const c = addClip(seq, V(seq, 0), 0, 4, { in: 2 });
    setClipSpeed(seq, c.id, 2, media);
    expect(get(seq, c.id).duration).toBe(2);
    expect((get(seq, c.id) as MediaClip).speed).toBe(2);
    addClip(seq, V(seq, 0), 5, 2);
    setClipSpeed(seq, c.id, 0.5, media);
    expect(get(seq, c.id).duration).toBe(5); // wanted 8, limited by the next clip
  });

  it('link / unlink', () => {
    const seq = makeSeq();
    const v = addClip(seq, V(seq, 0), 0, 4);
    const a = addClip(seq, A(seq, 0), 0, 4);
    expect(linkClips(seq, [v.id, a.id])).toBe(true);
    expect(get(seq, v.id).linkId).toBe(get(seq, a.id).linkId);
    unlinkClips(seq, [v.id]);
    expect(get(seq, v.id).linkId).toBeUndefined();
    expect(get(seq, a.id).linkId).toBeUndefined();
  });

  it('clipsFrom selects clips at or after a time, optionally on one track', () => {
    const seq = makeSeq();
    addClip(seq, V(seq, 0), 0, 4);
    const b = addClip(seq, V(seq, 0), 4, 4);
    const c = addClip(seq, A(seq, 1), 6, 4);
    const t: Clip = addText(seq, V(seq, 2), 4, 1);
    expect(clipsFrom(seq, 4).map((x) => x.id).sort()).toEqual([b.id, c.id, t.id].sort());
    expect(clipsFrom(seq, 4, A(seq, 1)).map((x) => x.id)).toEqual([c.id]);
  });

  it('addMarker snaps and does not duplicate', () => {
    const seq = makeSeq();
    addMarker(seq, 1.013);
    addMarker(seq, 1.0);
    expect(seq.markers).toHaveLength(1);
    expect(seq.markers[0].time).toBe(1);
  });
});
