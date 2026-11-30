/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
/**
 * Project-level actions shared by the dashboard, menus and editor panels:
 * new / open / save / save-as, project packages (export / import), auto-save and crash recovery, sequences
 * (new / duplicate / rename / delete), media import (probe + thumbnail + waveform), relink and rename.
 */
import { useEffect } from 'react';
import { produce } from 'immer';
import { createSequence, getActiveSequence, mediaFromProbe, nextSequenceName, projectSettings } from '@shared/model';
import { cloneSequenceWithNewIds, mergeProjects } from '@shared/project-merge';
import { formatBytes } from '@shared/time';
import type { ExportPackageOptions, MediaItem, Project, RecoveryItem, SequenceSettings } from '@shared/types';
import { useApp } from '../app-store';
import { useEditor } from './store';

export const MEDIA_EXTENSIONS = [
  'mp4', 'mov', 'm4v', 'mkv', 'webm', 'avi', 'mts', 'm2ts', 'mxf', 'wmv', 'flv', 'mpg', 'mpeg', '3gp', 'ts',
  'mp3', 'wav', 'aac', 'm4a', 'flac', 'ogg', 'opus', 'aiff', 'aif', 'wma',
  'png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'tif', 'tiff',
];

const notify = (text: string, kind?: 'info' | 'ok' | 'error') => useApp.getState().notify(text, kind);
const errText = (err: unknown) => (err as Error)?.message?.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') ?? String(err);

/** Change the project without an undo step and without marking it dirty (derived state such as "offline"). */
function patchQuietly(fn: (p: Project) => void): void {
  const st = useEditor.getState();
  useEditor.setState({ project: produce(st.project, fn) });
}

export async function refreshRecent(): Promise<void> {
  try {
    useApp.getState().setRecent(await window.api.recentProjects());
  } catch {
    /* ignore */
  }
}

/** Ask before throwing away unsaved changes. Returns false when the user cancels. */
async function confirmDiscard(action: string): Promise<boolean> {
  const st = useEditor.getState();
  if (!st.dirty) return true;
  const hasContent = st.project.media.length > 0 || st.project.sequences.some((s) => s.clips.length > 0);
  if (!hasContent) return true;
  if (window.confirm(`Save changes to “${st.project.name}” before you ${action}?\n\nOK saves first. Cancel continues without saving.`)) {
    return saveProject(false);
  }
  return true;
}

export async function newProject(name: string, settings?: SequenceSettings): Promise<void> {
  if (!(await confirmDiscard('create a new project'))) return;
  useEditor.getState().newProject(name, settings);
  useApp.getState().setView('edit');
}

/** Snapshot of the project including the live playhead of the active sequence. */
export function currentProjectSnapshot(): Project {
  const { project, playhead } = useEditor.getState();
  return {
    ...project,
    sequences: project.sequences.map((s) => (s.id === project.activeSequenceId ? { ...s, playhead } : s)),
    updatedAt: Date.now(),
  };
}

export async function openProject(path?: string): Promise<boolean> {
  if (!(await confirmDiscard('open another project'))) return false;
  let res;
  try {
    res = await window.api.openProject(path);
  } catch (err) {
    notify(errText(err), 'error');
    void refreshRecent();
    return false;
  }
  if (!res) return false;
  let project = res.project;
  let fromAutosave = false;
  if (res.newerAutosave) {
    const when = new Date(res.newerAutosave.savedAt).toLocaleString();
    if (window.confirm(`An auto-saved version of “${project.name}” is newer than the project file (${when}).\n\nOpen the auto-saved version?`)) {
      try {
        const auto = await window.api.readProjectForImport(res.newerAutosave.path);
        if (auto) {
          project = { ...auto.project, id: res.project.id };
          fromAutosave = true;
        }
      } catch (err) {
        notify(`Could not read the auto-save: ${errText(err)}`, 'error');
      }
    }
  }
  useEditor.getState().loadProject(project, res.path);
  if (fromAutosave) useEditor.setState({ dirty: true });
  useApp.getState().setView('edit');
  if (res.unpackedFrom) notify(`Unpacked “${project.name}” — media copied next to the project`, 'ok');
  void refreshRecent();
  void relinkCheck();
  return true;
}

export async function saveProject(saveAs = false): Promise<boolean> {
  const { projectPath } = useEditor.getState();
  try {
    const path = await window.api.saveProject(currentProjectSnapshot(), projectPath, saveAs);
    if (!path) return false;
    useEditor.getState().markSaved(path);
    notify('Project saved', 'ok');
    void refreshRecent();
    return true;
  } catch (err) {
    notify(`Save failed: ${errText(err)}`, 'error');
    return false;
  }
}

/** Mark media whose files are gone as offline (without dirtying the project). */
export async function relinkCheck(): Promise<void> {
  const project = useEditor.getState().project;
  const missing = new Set<string>();
  for (const m of project.media) if (!(await window.api.fileExists(m.path))) missing.add(m.id);
  patchQuietly((p) => {
    for (const m of p.media) {
      if (missing.has(m.id)) m.missing = true;
      else delete m.missing;
    }
  });
  if (missing.size) notify(`${missing.size} media file(s) are offline — right-click › Relink Media…`, 'error');
}

/* ---------------------------------------------------------------- packages */

/** Export a self-contained .veproj package (project + media). */
export async function exportProjectPackage(options: ExportPackageOptions): Promise<string | null> {
  try {
    const path = await window.api.exportProjectPackage(currentProjectSnapshot(), options);
    if (path) notify(`Project package exported: ${path.split(/[\\/]/).pop()}`, 'ok');
    return path;
  } catch (err) {
    notify(`Export failed: ${errText(err)}`, 'error');
    return null;
  }
}

/** File › Import Project…: merge another project's media and sequences into this one. */
export async function importProject(path?: string): Promise<boolean> {
  let res;
  try {
    res = await window.api.readProjectForImport(path);
  } catch (err) {
    notify(errText(err), 'error');
    return false;
  }
  if (!res) return false;
  const incoming = res.project;
  let summary = '';
  let firstSeq: string | undefined;
  useEditor.getState().edit(`Import Project ${incoming.name}`, (draft) => {
    const merged = mergeProjects(draft as Project, incoming);
    draft.media = merged.project.media;
    draft.sequences = merged.project.sequences;
    firstSeq = merged.addedSequences[0];
    summary = `${merged.addedSequences.length} sequence(s), ${merged.addedMedia} media file(s)${merged.reusedMedia ? `, ${merged.reusedMedia} already in the project` : ''}`;
  });
  if (firstSeq) useEditor.getState().setActiveSequence(firstSeq);
  useApp.getState().setView('edit');
  notify(`Imported “${incoming.name}”: ${summary}`, 'ok');
  void relinkCheck();
  return true;
}

/* ---------------------------------------------------- auto-save & recovery */

export async function restoreRecovery(item: RecoveryItem): Promise<void> {
  if (!(await confirmDiscard('restore recovered work'))) return;
  try {
    const res = await window.api.readProjectForImport(item.path);
    if (!res) return;
    useEditor.getState().loadProject({ ...res.project, id: item.projectId }, null);
    useEditor.setState({ dirty: true });
    useApp.getState().setView('edit');
    notify('Recovered project restored — save it to keep it', 'ok');
    void relinkCheck();
  } catch (err) {
    notify(`Could not restore: ${errText(err)}`, 'error');
  }
}

let lastAutosave = Date.now();
let autosaving = false;

/** Write an auto-save now (used by the timer). */
export async function autosaveNow(): Promise<void> {
  const st = useEditor.getState();
  const settings = projectSettings(st.project).autosave;
  if (autosaving || !st.dirty) return;
  autosaving = true;
  try {
    const before = st.project;
    const res = await window.api.autosave(currentProjectSnapshot(), st.projectPath, settings);
    lastAutosave = Date.now();
    // only clear "dirty" if nothing changed while we were writing
    if (res.savedProject && useEditor.getState().project === before) useEditor.setState({ dirty: false });
    useApp.getState().setLastAutosave(Date.now());
  } catch (err) {
    notify(`Auto-save failed: ${errText(err)}`, 'error');
  } finally {
    autosaving = false;
  }
}

/** App-level effects: report unsaved state to the main process (close prompt) and run the auto-save timer. */
export function useProjectLifecycle(): void {
  const dirty = useEditor((s) => s.dirty);
  const projectId = useEditor((s) => s.project.id);
  const hasPath = useEditor((s) => !!s.projectPath);
  useEffect(() => {
    window.api.setDirty?.(dirty, projectId, hasPath);
  }, [dirty, projectId, hasPath]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      const st = useEditor.getState();
      const settings = projectSettings(st.project).autosave;
      if (!settings.enabled || !st.dirty || st.playing) return;
      const hasContent = st.project.media.length > 0 || st.project.sequences.some((s) => s.clips.length > 0);
      if (!hasContent) return;
      if (Date.now() - lastAutosave < Math.max(1, settings.intervalMinutes) * 60_000) return;
      void autosaveNow();
    }, 15_000);
    return () => window.clearInterval(timer);
  }, []);
}

/* ---------------------------------------------------------------- sequences */

export function newSequence(name: string, settings: SequenceSettings): string {
  const seq = createSequence(name, settings);
  useEditor.getState().edit(`New Sequence ${name}`, (p) => {
    p.sequences.push(seq);
  });
  useEditor.getState().setActiveSequence(seq.id);
  useApp.getState().setView('edit');
  return seq.id;
}

export function duplicateSequence(id: string): void {
  const src = useEditor.getState().project.sequences.find((s) => s.id === id);
  if (!src) return;
  const used = new Set(useEditor.getState().project.sequences.map((s) => s.name));
  let name = `${src.name} Copy`;
  for (let i = 2; used.has(name); i++) name = `${src.name} Copy ${i}`;
  const copy = cloneSequenceWithNewIds(src, undefined, name);
  useEditor.getState().edit(`Duplicate ${src.name}`, (p) => {
    p.sequences.splice(p.sequences.findIndex((s) => s.id === id) + 1, 0, copy);
  });
  useEditor.getState().setActiveSequence(copy.id);
}

export function renameSequence(id: string, name: string): void {
  const n = name.trim();
  if (!n) return;
  useEditor.getState().edit('Rename Sequence', (p) => {
    const s = p.sequences.find((x) => x.id === id);
    if (s) s.name = n;
  });
}

export function deleteSequence(id: string): boolean {
  const st = useEditor.getState();
  const seq = st.project.sequences.find((s) => s.id === id);
  if (!seq) return false;
  if (st.project.sequences.length <= 1) {
    notify('A project needs at least one sequence', 'error');
    return false;
  }
  if (seq.clips.length && !window.confirm(`Delete the sequence “${seq.name}” and its ${seq.clips.length} clip(s)?\n\nYou can undo this.`)) return false;
  const fallback = st.project.sequences.find((s) => s.id !== id)!.id;
  if (st.project.activeSequenceId === id) st.setActiveSequence(fallback);
  useEditor.getState().edit(`Delete ${seq.name}`, (p) => {
    p.sequences = p.sequences.filter((s) => s.id !== id);
    if (p.activeSequenceId === id) p.activeSequenceId = fallback;
  });
  useEditor.setState({ openSequenceIds: useEditor.getState().openSequenceIds.filter((x) => x !== id) });
  return true;
}

export function suggestedSequenceName(): string {
  return nextSequenceName(useEditor.getState().project);
}

/* -------------------------------------------------------------------- media */

export function renameMedia(id: string, name: string): void {
  const n = name.trim();
  if (!n) return;
  useEditor.getState().edit('Rename Media', (p) => {
    const m = p.media.find((x) => x.id === id);
    if (m) m.name = n;
  });
}

/** Point an (offline) media item at a new file, keeping every clip that uses it. */
export async function relinkMedia(id: string): Promise<boolean> {
  const m = useEditor.getState().project.media.find((x) => x.id === id);
  if (!m) return false;
  const [path] = await window.api.openFiles({ title: `Relink “${m.name}”`, multi: false, filters: [{ name: 'Media', extensions: MEDIA_EXTENSIONS }] });
  if (!path) return false;
  try {
    const probe = await window.api.probe(path);
    if (m.kind !== 'image' && probe.duration + 0.05 < m.duration) {
      if (!window.confirm(`The new file is shorter (${probe.duration.toFixed(2)} s) than the original (${m.duration.toFixed(2)} s). Clips near the end may go black.\n\nRelink anyway?`)) return false;
    }
    useEditor.getState().edit(`Relink ${m.name}`, (p) => {
      const item = p.media.find((x) => x.id === id);
      if (!item) return;
      const fresh = mediaFromProbe(probe);
      Object.assign(item, { ...fresh, id: item.id, name: item.name === m.name && m.missing ? fresh.name : item.name, markIn: item.markIn, markOut: item.markOut, thumbnail: item.thumbnail, waveform: item.waveform, waveformRate: item.waveformRate });
      delete item.missing;
      delete item.proxyPath;
      delete item.relPath;
    });
    notify(`Relinked ${m.name} → ${probe.name} (${formatBytes(probe.size)})`, 'ok');
    const updated = useEditor.getState().project.media.find((x) => x.id === id);
    if (updated) void enrichMedia(updated);
    return true;
  } catch (err) {
    notify(`Relink failed: ${errText(err)}`, 'error');
    return false;
  }
}

/** Ask for files and import them. */
export async function importMediaDialog(): Promise<MediaItem[]> {
  const paths = await window.api.openFiles({
    title: 'Import media',
    multi: true,
    filters: [{ name: 'Media', extensions: MEDIA_EXTENSIONS }],
  });
  return importMedia(paths);
}

/**
 * Probe and add media to the project. Thumbnails and waveforms are filled in asynchronously.
 * Files already in the project are not duplicated (the existing item is returned).
 */
export async function importMedia(paths: string[], opts: { matchSequence?: boolean } = {}): Promise<MediaItem[]> {
  const out: MediaItem[] = [];
  const notify = useApp.getState().notify;
  for (const path of paths) {
    const existing = useEditor.getState().project.media.find((m) => m.path === path);
    if (existing) {
      out.push(existing);
      continue;
    }
    try {
      const probe = await window.api.probe(path);
      if (!probe.hasVideo && !probe.hasAudio && probe.kind !== 'image') {
        notify(`${probe.name}: no audio or video streams`, 'error');
        continue;
      }
      const item = mediaFromProbe(probe);
      useEditor.getState().edit(`Import ${item.name}`, (p) => {
        p.media.push(item);
      });
      out.push(item);
      void enrichMedia(item);
    } catch (err) {
      notify(`Could not import ${path.split(/[\\/]/).pop()}: ${(err as Error).message}`, 'error');
    }
  }
  // "New sequence from clip": only when asked (e.g. files dropped on Home create an implicit project). A preset the
  // user picked in the New Project dialog is never overridden.
  const state = useEditor.getState();
  const seq = getActiveSequence(state.project);
  const firstVideo = out.find((m) => m.kind === 'video' && m.width && m.height);
  if (opts.matchSequence && seq.clips.length === 0 && firstVideo) {
    state.editSilently((_p, s) => {
      s.settings.width = evenize(firstVideo.width!);
      s.settings.height = evenize(firstVideo.height!);
      if (firstVideo.fps && firstVideo.fps > 1 && firstVideo.fps <= 120) s.settings.fps = Math.round(firstVideo.fps * 1000) / 1000;
    });
  }
  return out;
}

const evenize = (n: number) => Math.max(2, Math.round(n / 2) * 2);

export async function enrichMedia(item: MediaItem): Promise<void> {
  const patch = (fn: (m: MediaItem) => void) =>
    useEditor.getState().editSilently((p) => {
      const m = p.media.find((x) => x.id === item.id);
      if (m) fn(m);
    });
  try {
    if (item.kind !== 'audio') {
      const at = item.kind === 'image' ? 0 : Math.min(item.duration * 0.1, 3);
      const thumb = await window.api.thumbnail(item.path, at, 320);
      patch((m) => (m.thumbnail = thumb));
    }
  } catch {
    /* no thumbnail */
  }
  try {
    if (item.hasAudio) {
      const rate = item.duration > 1800 ? 10 : item.duration > 300 ? 25 : 50;
      const peaks = await window.api.waveform(item.path, rate);
      patch((m) => {
        m.waveform = peaks;
        m.waveformRate = rate;
      });
    }
  } catch {
    /* no waveform */
  }
}
