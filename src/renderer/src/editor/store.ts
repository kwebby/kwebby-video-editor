/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
/**
 * Editor store: the open project (undoable) + editor UI state (not undoable).
 * All project mutations go through `edit(label, fn)` which records undo history.
 */
import { create } from 'zustand';
import { enablePatches, produce } from 'immer';
import type { Clip, MediaItem, Project, Seconds, Sequence } from '@shared/types';
import { createProject, getActiveSequence, sequenceDuration } from '@shared/model';

enablePatches();

export type Tool =
  | 'select'
  | 'trackForward'
  | 'ripple'
  | 'razor'
  | 'slip'
  | 'hand'
  | 'zoom'
  | 'text'
  | 'rect'
  | 'ellipse';

export type FocusPanel = 'source' | 'program' | 'timeline' | 'project';

const HISTORY_LIMIT = 200;

export interface EditorState {
  project: Project;
  projectPath: string | null;
  dirty: boolean;
  past: { label: string; project: Project }[];
  future: { label: string; project: Project }[];
  lastAction: string;

  /* selection & tools */
  selection: string[];
  selectedTransitionId: string | null;
  tool: Tool;
  snapping: boolean;
  linkedSelection: boolean;
  focus: FocusPanel;

  /* timeline view */
  pxPerSecond: number;
  scrollLeft: number;

  /* program monitor / playback (not saved in history) */
  playhead: Seconds;
  playing: boolean;
  /** Shuttle rate for J/K/L (1, 2, 4, -1 …). */
  rate: number;
  loop: boolean;

  /* source monitor */
  sourceMediaId: string | null;
  sourceTime: Seconds;
  sourcePlaying: boolean;

  /* actions */
  /** Sequences shown as tabs in the Timeline panel (the active one is always shown). */
  openSequenceIds: string[];

  newProject(name?: string, settings?: Sequence['settings']): void;
  loadProject(project: Project, path: string | null): void;
  markSaved(path: string): void;
  edit(label: string, fn: (project: Project, seq: Sequence) => void): void;
  /** Mutate without recording history (e.g. live slider drags; call commitPreview afterwards). */
  editSilently(fn: (project: Project, seq: Sequence) => void): void;
  /** Push the state captured at drag start as one undo step. */
  beginGesture(): void;
  endGesture(label: string): void;
  undo(): void;
  redo(): void;

  setSelection(ids: string[], transitionId?: string | null): void;
  setTool(tool: Tool): void;
  setFocus(panel: FocusPanel): void;
  toggleSnapping(): void;
  toggleLinkedSelection(): void;
  setZoom(pxPerSecond: number): void;
  setScrollLeft(px: number): void;

  setPlayhead(t: Seconds): void;
  setPlaying(playing: boolean, rate?: number): void;
  togglePlay(): void;
  setLoop(loop: boolean): void;

  /** Open a sequence in the Timeline / Program monitor (keeps each sequence's own playhead). */
  setActiveSequence(id: string): void;
  closeSequenceTab(id: string): void;

  loadSource(mediaId: string | null): void;
  setSourceTime(t: Seconds): void;
  setSourcePlaying(p: boolean): void;
}

let gestureSnapshot: Project | null = null;

export const useEditor = create<EditorState>((set, get) => ({
  project: createProject('Untitled Project'),
  projectPath: null,
  dirty: false,
  past: [],
  future: [],
  lastAction: '',

  selection: [],
  selectedTransitionId: null,
  tool: 'select',
  snapping: true,
  linkedSelection: true,
  focus: 'timeline',

  pxPerSecond: 40,
  scrollLeft: 0,

  playhead: 0,
  playing: false,
  rate: 1,
  loop: false,

  sourceMediaId: null,
  sourceTime: 0,
  sourcePlaying: false,

  openSequenceIds: [],

  newProject(name = 'Untitled Project', settings) {
    const project = createProject(name, settings);
    set({
      project,
      projectPath: null,
      dirty: false,
      past: [],
      future: [],
      selection: [],
      selectedTransitionId: null,
      playhead: 0,
      playing: false,
      sourceMediaId: null,
      sourceTime: 0,
      openSequenceIds: [project.activeSequenceId],
    });
  },

  loadProject(project, path) {
    const seq = getActiveSequence(project);
    set({
      project,
      projectPath: path,
      dirty: false,
      past: [],
      future: [],
      selection: [],
      selectedTransitionId: null,
      playhead: seq?.playhead ?? 0,
      playing: false,
      sourceMediaId: null,
      sourceTime: 0,
      openSequenceIds: [project.activeSequenceId],
    });
  },

  markSaved(path) {
    set({ projectPath: path, dirty: false });
  },

  edit(label, fn) {
    const before = get().project;
    const after = produce(before, (draft) => {
      const seq = getActiveSequence(draft);
      fn(draft, seq);
      draft.updatedAt = Date.now();
    });
    if (after === before) return;
    const past = [...get().past, { label, project: before }].slice(-HISTORY_LIMIT);
    const existing = new Set(getActiveSequence(after).clips.map((c) => c.id));
    set({
      project: after,
      past,
      future: [],
      dirty: true,
      lastAction: label,
      selection: get().selection.filter((id) => existing.has(id)),
    });
  },

  editSilently(fn) {
    const after = produce(get().project, (draft) => {
      fn(draft, getActiveSequence(draft));
    });
    set({ project: after, dirty: true });
  },

  beginGesture() {
    gestureSnapshot = get().project;
  },

  endGesture(label) {
    const before = gestureSnapshot;
    gestureSnapshot = null;
    if (!before || before === get().project) return;
    const past = [...get().past, { label, project: before }].slice(-HISTORY_LIMIT);
    set({ past, future: [], lastAction: label, dirty: true });
  },

  undo() {
    const { past, project, future } = get();
    const prev = past[past.length - 1];
    if (!prev) return;
    set({
      project: prev.project,
      past: past.slice(0, -1),
      future: [{ label: prev.label, project }, ...future],
      dirty: true,
      lastAction: `Undo ${prev.label}`,
    });
  },

  redo() {
    const { past, project, future } = get();
    const next = future[0];
    if (!next) return;
    set({
      project: next.project,
      past: [...past, { label: next.label, project }],
      future: future.slice(1),
      dirty: true,
      lastAction: `Redo ${next.label}`,
    });
  },

  setSelection(ids, transitionId = null) {
    set({ selection: ids, selectedTransitionId: transitionId });
  },
  setTool(tool) {
    set({ tool });
  },
  setFocus(focus) {
    set({ focus });
  },
  toggleSnapping() {
    set({ snapping: !get().snapping });
  },
  toggleLinkedSelection() {
    set({ linkedSelection: !get().linkedSelection });
  },
  setZoom(pxPerSecond) {
    set({ pxPerSecond: Math.min(2000, Math.max(0.5, pxPerSecond)) });
  },
  setScrollLeft(px) {
    set({ scrollLeft: Math.max(0, px) });
  },

  setPlayhead(t) {
    const seq = getActiveSequence(get().project);
    const fps = seq.settings.fps;
    const max = Math.max(sequenceDuration(seq), 0) + 3600;
    set({ playhead: Math.min(max, Math.max(0, Math.round(t * fps) / fps)) });
  },
  setPlaying(playing, rate = 1) {
    set({ playing, rate: playing ? rate : 1, sourcePlaying: playing ? false : get().sourcePlaying });
  },
  togglePlay() {
    const playing = !get().playing;
    set({ playing, rate: 1, sourcePlaying: playing ? false : get().sourcePlaying });
  },
  setLoop(loop) {
    set({ loop });
  },

  setActiveSequence(id) {
    const st = get();
    if (!st.project.sequences.some((s) => s.id === id)) return;
    const openSequenceIds = st.openSequenceIds.includes(id) ? st.openSequenceIds : [...st.openSequenceIds, id];
    if (st.project.activeSequenceId === id) {
      set({ openSequenceIds });
      return;
    }
    const project = produce(st.project, (d) => {
      const cur = d.sequences.find((s) => s.id === d.activeSequenceId);
      if (cur) cur.playhead = st.playhead;
      d.activeSequenceId = id;
    });
    const seq = project.sequences.find((s) => s.id === id)!;
    set({ project, playhead: seq.playhead ?? 0, playing: false, rate: 1, selection: [], selectedTransitionId: null, openSequenceIds, focus: 'timeline' });
  },

  closeSequenceTab(id) {
    const st = get();
    const open = st.openSequenceIds.filter((x) => st.project.sequences.some((s) => s.id === x));
    if (!open.includes(st.project.activeSequenceId)) open.push(st.project.activeSequenceId);
    if (open.length <= 1) return; // the timeline always shows one sequence
    const idx = open.indexOf(id);
    const next = open.filter((x) => x !== id);
    set({ openSequenceIds: next });
    if (st.project.activeSequenceId === id) get().setActiveSequence(next[Math.max(0, idx - 1)]);
  },

  loadSource(mediaId) {
    const m = get().project.media.find((x) => x.id === mediaId);
    set({ sourceMediaId: mediaId, sourceTime: m?.lastTime ?? m?.markIn ?? 0, sourcePlaying: false, focus: 'source' });
  },
  setSourceTime(t) {
    set({ sourceTime: Math.max(0, t) });
  },
  setSourcePlaying(p) {
    set({ sourcePlaying: p, playing: p ? false : get().playing });
  },
}));

/* ----------------------------------------------------------- selectors */

export const useSequence = (): Sequence => useEditor((s) => getActiveSequence(s.project));

export function mediaMap(project: Project): Map<string, MediaItem> {
  return new Map(project.media.map((m) => [m.id, m]));
}

let cachedMediaRef: MediaItem[] | null = null;
let cachedMediaMap = new Map<string, MediaItem>();
/** Memoised media map for the current project (stable while project.media is unchanged). */
export function useMediaMap(): Map<string, MediaItem> {
  const media = useEditor((s) => s.project.media);
  if (media !== cachedMediaRef) {
    cachedMediaRef = media;
    cachedMediaMap = new Map(media.map((m) => [m.id, m]));
  }
  return cachedMediaMap;
}

export function getSequence(): Sequence {
  return getActiveSequence(useEditor.getState().project);
}

export function selectedClips(): Clip[] {
  const { selection } = useEditor.getState();
  const seq = getSequence();
  return seq.clips.filter((c) => selection.includes(c.id));
}
