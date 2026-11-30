/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
/** Converter page state (module-level so the file list survives switching views). */
import { create } from 'zustand';
import type { ConvertQuality, ConvertTargetId } from '@shared/presets';
import { loadSource, newSource, type SourceFile } from './sources';

export type ResolutionLimit = 'source' | '2160' | '1440' | '1080' | '720' | '480';

export interface ConvertItem extends SourceFile {
  jobId?: string;
  output?: string;
  /** Why the file was skipped in the last run (e.g. no audio for MP3). */
  skipped?: string;
}

interface ConverterState {
  items: ConvertItem[];
  target: ConvertTargetId;
  quality: ConvertQuality;
  resolution: ResolutionLimit;
  hardware: boolean;
  outputDir: string | null;
  sameAsSource: boolean;
  add(paths: string[]): void;
  remove(id: string): void;
  clear(): void;
  patchItem(id: string, patch: Partial<ConvertItem>): void;
  set(patch: Partial<Pick<ConverterState, 'target' | 'quality' | 'resolution' | 'hardware' | 'outputDir' | 'sameAsSource'>>): void;
}

export const useConverter = create<ConverterState>((set, get) => ({
  items: [],
  target: 'mp4',
  quality: 'balanced',
  resolution: 'source',
  hardware: true,
  outputDir: null,
  sameAsSource: false,
  add(paths) {
    const existing = new Set(get().items.map((i) => i.path));
    const fresh = [...new Set(paths)].filter((p) => !existing.has(p)).map(newSource);
    if (!fresh.length) return;
    set({ items: [...get().items, ...fresh] });
    for (const src of fresh) void loadSource(src, get().patchItem);
  },
  remove(id) {
    set({ items: get().items.filter((i) => i.id !== id) });
  },
  clear() {
    set({ items: [] });
  },
  patchItem(id, patch) {
    set({ items: get().items.map((i) => (i.id === id ? { ...i, ...patch } : i)) });
  },
  set(patch) {
    set(patch);
  },
}));
