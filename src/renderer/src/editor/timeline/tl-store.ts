/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
/**
 * Ephemeral timeline UI state (drag ghosts, snap line, marquee, razor preview, tooltips, context menu).
 * Kept out of the editor store so that pointer moves only re-render the small overlay components.
 */
import { create } from 'zustand';
import type { Seconds } from '@shared/types';

export interface Ghost {
  key: string;
  start: Seconds;
  duration: Seconds;
  trackId: string;
  kind: 'video' | 'audio' | 'text' | 'shape';
  invalid?: boolean;
  label?: string;
}

export interface Marquee {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface Tip {
  x: number; // client px
  y: number;
  lines: string[];
}

export type MenuTarget =
  | { kind: 'clip'; clipId: string }
  | { kind: 'transition'; transitionId: string }
  | { kind: 'track'; trackId: string }
  | { kind: 'lane'; trackId: string | null; time: Seconds }
  | { kind: 'marker'; markerId: string };

export interface MenuState {
  x: number;
  y: number;
  target: MenuTarget;
}

interface TimelineUiState {
  ghosts: Ghost[] | null;
  /** Insert-mode drop shows an insertion line instead of overwrite shading. */
  ghostMode: 'overwrite' | 'insert' | 'move';
  snapAt: Seconds | null;
  marquee: Marquee | null;
  razor: { t: Seconds; trackIds: string[] } | null;
  tip: Tip | null;
  menu: MenuState | null;
  /** Cut highlighted while dragging a transition from the Effects panel. */
  dropCut: { trackId: string; start: Seconds; end: Seconds } | null;
  /** True while a pointer gesture owns the timeline (disables playhead auto-follow). */
  dragging: boolean;
  set(partial: Partial<Omit<TimelineUiState, 'set' | 'clearDrag'>>): void;
  clearDrag(): void;
}

export const useTimelineUi = create<TimelineUiState>((set) => ({
  ghosts: null,
  ghostMode: 'move',
  snapAt: null,
  marquee: null,
  razor: null,
  tip: null,
  menu: null,
  dropCut: null,
  dragging: false,
  set: (partial) => set(partial),
  clearDrag: () => set({ ghosts: null, snapAt: null, marquee: null, tip: null, dropCut: null, dragging: false }),
}));

export const tlUi = () => useTimelineUi.getState();
