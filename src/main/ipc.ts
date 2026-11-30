/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
/**
 * IPC handlers implementing DesktopApi (see src/shared/types.ts and the channel names in src/shared/ipc.ts):
 * dialogs, shell, files, ffprobe, thumbnails, waveform, ffmpeg capabilities, the job queue and projects.
 */
import { app, dialog, ipcMain, shell, type BrowserWindow, type OpenDialogOptions } from 'electron';
import { existsSync, mkdirSync, promises as fsp } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { IPC } from '../shared/ipc';
import type { AutosaveSettings, ExportPackageOptions, FileFilter, JobSpec, JobState, PackageProgress, Project } from '../shared/types';
import { OUTPUT_FOLDER } from '../shared/brand';
import { autosave, discardRecovery, listRecoveries } from './autosave';
import { exportPackage } from './project-package';
import { ffmpegInfo } from './ffmpeg/info';
import { licenceInfo } from './licences';
import { JobQueue } from './ffmpeg/jobs';
import { thumbnail, thumbnailStrip, waveform } from './ffmpeg/media';
import { probe } from './ffmpeg/probe';
import { removeTempDir, writeTempFile } from './ffmpeg/temp';
import { addRecent, openProject, readProjectForImport, recentProjects, removeRecent, saveProject } from './projects';

const str = (v: unknown, what: string): string => {
  if (typeof v !== 'string' || !v) throw new Error(`Invalid ${what}`);
  return v;
};

function cleanFilters(filters: unknown): FileFilter[] | undefined {
  if (!Array.isArray(filters)) return undefined;
  return filters
    .filter((f): f is FileFilter => !!f && typeof f.name === 'string' && Array.isArray(f.extensions))
    .map((f) => ({ name: f.name, extensions: f.extensions.filter((e) => typeof e === 'string').map((e) => e.replace(/^\./, '')) }));
}

function defaultOutputDir(): string {
  let base: string;
  try {
    base = app.getPath('videos');
  } catch {
    base = join(homedir(), 'Videos');
  }
  const dir = join(base, OUTPUT_FOLDER);
  mkdirSync(dir, { recursive: true });
  return dir;
}

let queue: JobQueue | null = null;

export function registerIpc(getWindow: () => BrowserWindow | null): void {
  const win = () => {
    const w = getWindow();
    return w && !w.isDestroyed() ? w : null;
  };

  /* ---------------------------------------------------------- dialogs */

  ipcMain.handle(IPC.openFiles, async (_e, options?: { title?: string; multi?: boolean; filters?: FileFilter[] }) => {
    const filters = cleanFilters(options?.filters);
    const opts: OpenDialogOptions = {
      title: options?.title,
      properties: options?.multi === false ? ['openFile'] : ['openFile', 'multiSelections'],
      filters: filters?.length ? [...filters, { name: 'All Files', extensions: ['*'] }] : undefined,
    };
    const w = win();
    const res = w ? await dialog.showOpenDialog(w, opts) : await dialog.showOpenDialog(opts);
    return res.canceled ? [] : res.filePaths;
  });

  ipcMain.handle(IPC.saveFile, async (_e, options?: { title?: string; defaultPath?: string; filters?: FileFilter[] }) => {
    const opts = { title: options?.title, defaultPath: options?.defaultPath, filters: cleanFilters(options?.filters) };
    const w = win();
    const res = w ? await dialog.showSaveDialog(w, opts) : await dialog.showSaveDialog(opts);
    return res.canceled || !res.filePath ? null : res.filePath;
  });

  ipcMain.handle(IPC.chooseDirectory, async (_e, options?: { title?: string; defaultPath?: string }) => {
    const opts: OpenDialogOptions = {
      title: options?.title,
      defaultPath: options?.defaultPath,
      properties: ['openDirectory', 'createDirectory'],
    };
    const w = win();
    const res = w ? await dialog.showOpenDialog(w, opts) : await dialog.showOpenDialog(opts);
    return res.canceled || !res.filePaths.length ? null : res.filePaths[0];
  });

  /* ------------------------------------------------------ shell & files */

  ipcMain.handle(IPC.revealInFolder, async (_e, path: unknown) => {
    const p = str(path, 'path');
    if (existsSync(p)) shell.showItemInFolder(p);
    else if (existsSync(dirname(p))) await shell.openPath(dirname(p));
    else throw new Error('File not found');
  });

  ipcMain.handle(IPC.openPath, async (_e, path: unknown) => {
    const err = await shell.openPath(str(path, 'path'));
    if (err) throw new Error(err);
  });

  ipcMain.handle(IPC.fileExists, async (_e, path: unknown) => {
    if (typeof path !== 'string' || !path) return false;
    try {
      await fsp.access(path);
      return true;
    } catch {
      return false;
    }
  });

  ipcMain.handle(IPC.defaultOutputDir, async () => defaultOutputDir());

  ipcMain.handle(IPC.writeTempFile, async (_e, name: unknown, data: unknown) => {
    if (typeof data !== 'string' && !(data instanceof Uint8Array) && !(data instanceof ArrayBuffer)) throw new Error('Invalid file data');
    return writeTempFile(typeof name === 'string' ? name : 'file', data);
  });

  /* ------------------------------------------------------ media analysis */

  ipcMain.handle(IPC.probe, async (_e, path: unknown) => probe(str(path, 'path')));
  ipcMain.handle(IPC.thumbnail, async (_e, path: unknown, at: unknown, width: unknown) =>
    thumbnail(str(path, 'path'), Number(at) || 0, typeof width === 'number' ? width : 320),
  );
  ipcMain.handle(IPC.thumbnailStrip, async (_e, path: unknown, count: unknown, height: unknown) =>
    thumbnailStrip(str(path, 'path'), Number(count) || 1, typeof height === 'number' ? height : undefined),
  );
  ipcMain.handle(IPC.waveform, async (_e, path: unknown, rate: unknown) =>
    waveform(str(path, 'path'), typeof rate === 'number' ? rate : 50),
  );
  ipcMain.handle(IPC.ffmpegInfo, async () => ffmpegInfo());
  ipcMain.handle(IPC.licenceInfo, async () => licenceInfo());

  /* ----------------------------------------------------------- job queue */

  const jobs = new JobQueue((job: JobState) => win()?.webContents.send(IPC.jobUpdate, job));
  queue = jobs;
  ipcMain.handle(IPC.jobStart, async (_e, spec: JobSpec) => jobs.start(spec));
  ipcMain.handle(IPC.jobCancel, async (_e, id: unknown) => jobs.cancel(str(id, 'job id')));
  ipcMain.handle(IPC.jobClear, async () => jobs.clearFinished());
  ipcMain.handle(IPC.jobList, async () => jobs.list());

  /* ------------------------------------------------------------ projects */

  ipcMain.handle(IPC.recentProjects, async () => recentProjects());
  ipcMain.handle(IPC.removeRecent, async (_e, path: unknown) => removeRecent(str(path, 'path')));
  const packageProgress = (p: PackageProgress) => win()?.webContents.send(IPC.packageProgress, p);
  ipcMain.handle(IPC.openProject, async (_e, path?: unknown) => openProject(win(), typeof path === 'string' && path ? path : undefined, packageProgress));
  ipcMain.handle(IPC.readProjectForImport, async (_e, path?: unknown) =>
    readProjectForImport(win(), typeof path === 'string' && path ? path : undefined, packageProgress),
  );
  ipcMain.handle(IPC.exportPackage, async (_e, project: Project, options: ExportPackageOptions) =>
    exportPackage(win(), project, { includeUnused: options?.includeUnused !== false, includeProxies: options?.includeProxies === true }, packageProgress),
  );
  ipcMain.handle(IPC.autosave, async (_e, project: Project, path: unknown, settings: AutosaveSettings) =>
    autosave(project, typeof path === 'string' && path ? path : null, settings, (p, prj) => addRecent(p, prj)),
  );
  ipcMain.handle(IPC.listRecoveries, async () => listRecoveries());
  ipcMain.handle(IPC.discardRecovery, async (_e, id: unknown) => discardRecovery(str(id, 'project id')));
  ipcMain.handle(IPC.saveProject, async (_e, project: Project, path?: unknown, saveAs?: unknown) =>
    saveProject(win(), project, typeof path === 'string' && path ? path : null, saveAs === true),
  );

  /* ---------------------------------------------------------------- quit */

  let quitting = false;
  app.on('before-quit', (e) => {
    if (quitting || !queue?.hasActive()) return;
    // Stop running encodes gracefully (finalise + delete partial outputs) before the app exits.
    e.preventDefault();
    quitting = true;
    void queue.shutdown().finally(() => app.quit());
  });
  app.on('will-quit', () => removeTempDir());
}
