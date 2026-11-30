/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
/** Encoder page state: source queue with per-item encode settings and output paths. */
import { create } from 'zustand';
import {
  CONTAINERS,
  DNXHR_PROFILES,
  PRORES_PROFILES,
  VIDEO_CODECS,
  getPreset,
  outputExtension,
  presetSettings,
  replaceExtension,
  suggestOutputPath,
  type EncodeSettings,
  type VideoCodecId,
} from '@shared/presets';
import { loadSource, newSource, type SourceFile } from './sources';

export interface EncodeItem extends SourceFile {
  settings: EncodeSettings;
  /** Output path ('' until the output folder is known). */
  output: string;
  /** The user picked the output path explicitly (not derived from the folder + container). */
  outputCustom: boolean;
  jobIds: string[];
}

interface EncoderState {
  items: EncodeItem[];
  selectedId: string | null;
  outputDir: string | null;
  /** Settings given to newly added sources (the last edited ones). */
  template: EncodeSettings;
  add(paths: string[]): void;
  remove(id: string): void;
  select(id: string | null): void;
  patchItem(id: string, patch: Partial<EncodeItem>): void;
  updateSettings(id: string, patch: Partial<EncodeSettings>): void;
  applyPreset(id: string, presetId: string): void;
  replaceSettings(id: string, fn: (prev: EncodeSettings) => EncodeSettings): void;
  applyToAll(id: string): void;
  setOutput(id: string, path: string): void;
  setOutputDir(dir: string): void;
}

/**
 * Keep codec choices valid for the container and codec-dependent fields consistent.
 * Fields present in `explicit` (the keys the caller set, e.g. a whole preset) are never reset.
 */
export function normalizeSettings(prev: EncodeSettings, next: EncodeSettings, explicit: string[] = []): EncodeSettings {
  const s = { ...next };
  const keep = (k: keyof EncodeSettings) => explicit.includes(k);
  const c = CONTAINERS[s.container];
  if (!c.videoCodecs.includes(s.videoCodec)) s.videoCodec = c.videoCodecs[0];
  if (!c.audioCodecs.includes(s.audioCodec)) s.audioCodec = c.audioCodecs[0];
  if (!c.supportsFaststart) s.faststart = false;
  else if (!keep('faststart') && prev.container !== s.container && !CONTAINERS[prev.container].supportsFaststart) s.faststart = true;
  if (s.videoCodec !== prev.videoCodec) {
    const info = VIDEO_CODECS[s.videoCodec as VideoCodecId];
    const prevInfo = VIDEO_CODECS[prev.videoCodec];
    if (!keep('crf') && info.rateControl && (prevInfo.crfMax !== info.crfMax || !prevInfo.rateControl)) s.crf = info.defaultCrf;
    if (!keep('tenBit') && !info.tenBit) s.tenBit = undefined;
    if (!keep('videoProfile')) {
      if (s.videoCodec === 'prores' && !PRORES_PROFILES.some((p) => p.id === s.videoProfile)) s.videoProfile = 'hq';
      else if (s.videoCodec === 'dnxhr' && !DNXHR_PROFILES.some((p) => p.id === s.videoProfile)) s.videoProfile = 'hq';
      else if (s.videoCodec !== 'prores' && s.videoCodec !== 'dnxhr') s.videoProfile = undefined;
    }
    if (s.videoCodec === 'gif') {
      if (!keep('fps')) s.fps = s.fps && s.fps <= 30 ? s.fps : 12;
      if (!keep('width')) s.width = Math.min(s.width ?? 480, 640);
      if (!keep('height')) s.height = undefined;
    } else if (prev.videoCodec === 'gif') {
      if (!keep('fps')) s.fps = undefined;
      if (!keep('width')) s.width = undefined;
      if (!keep('height')) s.height = undefined;
    }
  }
  if (s.rateControl !== 'bitrate') s.twoPass = false;
  return s;
}

/** True when settings differ from their preset in anything but per-file fields (trim, extra args). */
export function isModified(settings: EncodeSettings): boolean {
  const base = getPreset(settings.presetId)?.settings;
  if (!base) return true;
  const strip = (x: EncodeSettings) => {
    const { trimStart: _a, trimEnd: _b, extraArgs: _c, presetId: _d, ...rest } = x;
    return JSON.stringify(Object.entries(rest).filter(([, v]) => v !== undefined && v !== false).sort(([a], [b]) => a.localeCompare(b)));
  };
  return strip(base) !== strip(settings);
}

function derivedOutput(item: Pick<EncodeItem, 'path' | 'settings'>, dir: string | null): string {
  if (!dir) return '';
  return suggestOutputPath(item.path, dir, outputExtension(item.settings));
}

export const useEncoder = create<EncoderState>((set, get) => ({
  items: [],
  selectedId: null,
  outputDir: null,
  template: presetSettings('h264'),

  add(paths) {
    const { items, template, outputDir } = get();
    const existing = new Set(items.map((i) => i.path));
    const fresh: EncodeItem[] = [...new Set(paths)]
      .filter((p) => !existing.has(p))
      .map((p) => {
        const settings = { ...template, trimStart: undefined, trimEnd: undefined };
        return { ...newSource(p), settings, output: derivedOutput({ path: p, settings }, outputDir), outputCustom: false, jobIds: [] };
      });
    if (!fresh.length) return;
    set({ items: [...items, ...fresh], selectedId: get().selectedId ?? fresh[0].id });
    for (const src of fresh) void loadSource(src, (id, patch) => get().patchItem(id, patch));
  },

  remove(id) {
    const items = get().items;
    const i = items.findIndex((x) => x.id === id);
    const next = items.filter((x) => x.id !== id);
    let selectedId = get().selectedId;
    if (selectedId === id) selectedId = next[Math.min(i, next.length - 1)]?.id ?? null;
    set({ items: next, selectedId });
  },

  select(id) {
    set({ selectedId: id });
  },

  patchItem(id, patch) {
    set({ items: get().items.map((x) => (x.id === id ? { ...x, ...patch } : x)) });
  },

  updateSettings(id, patch) {
    get().replaceSettings(id, (prev) => normalizeSettings(prev, { ...prev, ...patch }, Object.keys(patch)));
  },

  applyPreset(id, presetId) {
    // A preset replaces every setting (no merge), except the per-file trim range and extra arguments.
    get().replaceSettings(id, (prev) => {
      const next = { ...presetSettings(presetId), trimStart: prev.trimStart, trimEnd: prev.trimEnd, extraArgs: prev.extraArgs };
      return normalizeSettings(prev, next, Object.keys(next));
    });
  },

  replaceSettings(id, fn) {
    const dir = get().outputDir;
    let template = get().template;
    set({
      items: get().items.map((x) => {
        if (x.id !== id) return x;
        const settings = fn(x.settings);
        const { trimStart: _a, trimEnd: _b, ...rest } = settings;
        template = { ...rest } as EncodeSettings;
        let output = x.output;
        if (!x.outputCustom) output = derivedOutput({ path: x.path, settings }, dir);
        else if (settings.container !== x.settings.container) output = replaceExtension(x.output, outputExtension(settings));
        return { ...x, settings, output };
      }),
      template,
    });
  },

  applyToAll(id) {
    const src = get().items.find((x) => x.id === id);
    if (!src) return;
    const dir = get().outputDir;
    set({
      items: get().items.map((x) => {
        if (x.id === id) return x;
        const settings = { ...src.settings, trimStart: x.settings.trimStart, trimEnd: x.settings.trimEnd };
        const output = x.outputCustom ? replaceExtension(x.output, outputExtension(settings)) : derivedOutput({ path: x.path, settings }, dir);
        return { ...x, settings, output };
      }),
    });
  },

  setOutput(id, path) {
    const item = get().items.find((x) => x.id === id);
    if (!item) return;
    const custom = path.trim() !== '' && path !== derivedOutput(item, get().outputDir);
    get().patchItem(id, { output: path.trim() || derivedOutput(item, get().outputDir), outputCustom: custom });
  },

  setOutputDir(dir) {
    set({
      outputDir: dir,
      items: get().items.map((x) => (x.outputCustom ? x : { ...x, output: derivedOutput(x, dir) })),
    });
  },
}));
