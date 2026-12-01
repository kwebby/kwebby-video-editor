/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
import { contextBridge, ipcRenderer, webUtils } from 'electron';
import { IPC, toMediaUrl } from '../shared/ipc';
import type { DesktopApi, JobState, PackageProgress } from '../shared/types';

const api: DesktopApi = {
  platform: process.platform as DesktopApi['platform'],

  openFiles: (options) => ipcRenderer.invoke(IPC.openFiles, options),
  saveFile: (options) => ipcRenderer.invoke(IPC.saveFile, options),
  chooseDirectory: (options) => ipcRenderer.invoke(IPC.chooseDirectory, options),
  pathForFile: (file) => webUtils.getPathForFile(file),
  revealInFolder: (path) => ipcRenderer.invoke(IPC.revealInFolder, path),
  openPath: (path) => ipcRenderer.invoke(IPC.openPath, path),
  fileExists: (path) => ipcRenderer.invoke(IPC.fileExists, path),
  defaultOutputDir: () => ipcRenderer.invoke(IPC.defaultOutputDir),
  writeTempFile: (name, data) => ipcRenderer.invoke(IPC.writeTempFile, name, data),
  mediaUrl: (path) => toMediaUrl(path),

  probe: (path) => ipcRenderer.invoke(IPC.probe, path),
  thumbnail: (path, at, width) => ipcRenderer.invoke(IPC.thumbnail, path, at, width),
  thumbnailStrip: (path, count, height) => ipcRenderer.invoke(IPC.thumbnailStrip, path, count, height),
  waveform: (path, rate) => ipcRenderer.invoke(IPC.waveform, path, rate),
  ffmpegInfo: () => ipcRenderer.invoke(IPC.ffmpegInfo),
  licenceInfo: () => ipcRenderer.invoke(IPC.licenceInfo),

  startJob: (spec) => ipcRenderer.invoke(IPC.jobStart, spec),
  cancelJob: (id) => ipcRenderer.invoke(IPC.jobCancel, id),
  clearFinishedJobs: () => ipcRenderer.invoke(IPC.jobClear),
  listJobs: () => ipcRenderer.invoke(IPC.jobList),
  onJobUpdate: (callback) => {
    const listener = (_e: Electron.IpcRendererEvent, job: JobState) => callback(job);
    ipcRenderer.on(IPC.jobUpdate, listener);
    return () => ipcRenderer.removeListener(IPC.jobUpdate, listener);
  },

  recentProjects: () => ipcRenderer.invoke(IPC.recentProjects),
  removeRecent: (path) => ipcRenderer.invoke(IPC.removeRecent, path),
  openProject: (path) => ipcRenderer.invoke(IPC.openProject, path),
  saveProject: (project, path, saveAs) => ipcRenderer.invoke(IPC.saveProject, project, path, saveAs),
  readProjectForImport: (path) => ipcRenderer.invoke(IPC.readProjectForImport, path),
  exportProjectPackage: (project, options) => ipcRenderer.invoke(IPC.exportPackage, project, options),
  onPackageProgress: (callback) => {
    const listener = (_e: Electron.IpcRendererEvent, p: PackageProgress) => callback(p);
    ipcRenderer.on(IPC.packageProgress, listener);
    return () => ipcRenderer.removeListener(IPC.packageProgress, listener);
  },
  autosave: (project, path, settings) => ipcRenderer.invoke(IPC.autosave, project, path, settings),
  listRecoveries: () => ipcRenderer.invoke(IPC.listRecoveries),
  discardRecovery: (id) => ipcRenderer.invoke(IPC.discardRecovery, id),
  setDirty: (dirty, projectId, hasPath) => ipcRenderer.send(IPC.setDirty, dirty, projectId, hasPath),
  confirmClose: () => ipcRenderer.send(IPC.confirmClose),

  onMenu: (callback) => {
    const listener = (_e: Electron.IpcRendererEvent, command: string) => callback(command);
    ipcRenderer.on(IPC.menu, listener);
    return () => ipcRenderer.removeListener(IPC.menu, listener);
  },
  showMenu: (x, y) => ipcRenderer.send(IPC.showMenu, x, y),
  setTitle: (title) => ipcRenderer.send(IPC.setTitle, title),
  takeOpenedFile: () => ipcRenderer.invoke(IPC.takeOpenedFile),
  onOpenedFile: (callback) => {
    const listener = () => callback();
    ipcRenderer.on(IPC.openedFile, listener);
    return () => ipcRenderer.removeListener(IPC.openedFile, listener);
  },
};

contextBridge.exposeInMainWorld('api', api);
