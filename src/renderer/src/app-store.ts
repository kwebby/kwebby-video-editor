/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
/** App-level UI state: current view, job queue mirror, ffmpeg capabilities, recent projects. */
import { create } from 'zustand';
import type { FfmpegInfo, JobState, RecentProject } from '@shared/types';

export type View = 'home' | 'convert' | 'encode' | 'edit';

export type DialogState =
  | { kind: 'newSequence' }
  | { kind: 'sequenceSettings'; sequenceId: string }
  | { kind: 'projectSettings' }
  | { kind: 'exportPackage' }
  | { kind: 'licences' };

interface AppState {
  view: View;
  jobs: JobState[];
  ffmpeg: FfmpegInfo | null;
  recent: RecentProject[];
  toast: { id: number; text: string; kind: 'info' | 'ok' | 'error' } | null;
  exportOpen: boolean;
  newProjectOpen: boolean;
  dialog: DialogState | null;
  setDialog(dialog: DialogState | null): void;
  lastAutosave: number | null;
  setLastAutosave(t: number): void;
  setView(view: View): void;
  upsertJob(job: JobState): void;
  setJobs(jobs: JobState[]): void;
  setFfmpeg(info: FfmpegInfo | null): void;
  setRecent(recent: RecentProject[]): void;
  notify(text: string, kind?: 'info' | 'ok' | 'error'): void;
  setExportOpen(open: boolean): void;
  setNewProjectOpen(open: boolean): void;
}

let toastId = 0;

export const useApp = create<AppState>((set, get) => ({
  view: 'home',
  jobs: [],
  ffmpeg: null,
  recent: [],
  toast: null,
  exportOpen: false,
  newProjectOpen: false,
  dialog: null,
  setDialog: (dialog) => set({ dialog }),
  lastAutosave: null,
  setLastAutosave: (lastAutosave) => set({ lastAutosave }),
  setView: (view) => set({ view }),
  upsertJob: (job) => {
    const jobs = get().jobs;
    const i = jobs.findIndex((j) => j.id === job.id);
    set({ jobs: i === -1 ? [...jobs, job] : jobs.map((j) => (j.id === job.id ? job : j)) });
  },
  setJobs: (jobs) => set({ jobs }),
  setFfmpeg: (ffmpeg) => set({ ffmpeg }),
  setRecent: (recent) => set({ recent }),
  notify: (text, kind = 'info') => {
    const id = ++toastId;
    set({ toast: { id, text, kind } });
    setTimeout(() => {
      if (get().toast?.id === id) set({ toast: null });
    }, 3200);
  },
  setExportOpen: (exportOpen) => set({ exportOpen }),
  setNewProjectOpen: (newProjectOpen) => set({ newProjectOpen }),
}));
