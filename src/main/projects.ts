/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
/**
 * Project files: .veproj save / open (pretty JSON, atomic write, relative media paths), opening exported packages,
 * reading projects for import, and the recent-projects list (userData/recent.json, max 20).
 * Older .cfproj files open too.
 */
import { app, dialog, type BrowserWindow } from 'electron';
import { existsSync, promises as fsp } from 'node:fs';
import { basename, dirname, extname, join } from 'node:path';
import { LEGACY_PROJECT_EXTS, PROJECT_EXT } from '../shared/brand';
import { getActiveSequence, sequenceDuration } from '../shared/model';
import type { OpenProjectResult, PackageProgress, Project, RecentProject } from '../shared/types';
import { discardRecovery, newerAutosaveFor } from './autosave';
import { atomicWrite, isZipFile, projectsDir, resolveProjectPaths, safeFileName, sameFile, serializeProject, validateProject } from './project-files';
import { unpackPackage } from './project-package';

const MAX_RECENT = 20;
/** Thumbnails larger than this (data URL chars) are not stored in the recent list. */
const MAX_THUMB = 60_000;
const SAVE_FILTERS = [{ name: 'Video Editor project', extensions: [PROJECT_EXT] }];
const OPEN_FILTERS = [{ name: 'Video Editor project', extensions: [PROJECT_EXT, ...LEGACY_PROJECT_EXTS] }];

function recentFile(): string {
  return join(app.getPath('userData'), 'recent.json');
}

/* ---------------------------------------------------------------- recent */

async function readRecent(): Promise<RecentProject[]> {
  try {
    const data = JSON.parse(await fsp.readFile(recentFile(), 'utf8'));
    return Array.isArray(data) ? data.filter((r) => r && typeof r.path === 'string' && typeof r.name === 'string') : [];
  } catch {
    return [];
  }
}

async function writeRecent(list: RecentProject[]): Promise<void> {
  await atomicWrite(recentFile(), JSON.stringify(list.slice(0, MAX_RECENT), null, 2));
}

/** Recent projects whose files still exist, newest first. */
export async function recentProjects(): Promise<RecentProject[]> {
  const list = await readRecent();
  const alive = list.filter((r) => existsSync(r.path));
  if (alive.length !== list.length) await writeRecent(alive).catch(() => undefined);
  return alive;
}

export async function removeRecent(path: string): Promise<void> {
  const list = await readRecent();
  await writeRecent(list.filter((r) => !sameFile(r.path, path)));
}

function recentEntry(path: string, project: Project): RecentProject {
  const seq = getActiveSequence(project);
  const thumb = project.media.find((m) => m.thumbnail && m.thumbnail.length <= MAX_THUMB)?.thumbnail;
  return {
    path,
    name: project.name || basename(path, extname(path)),
    updatedAt: project.updatedAt || Date.now(),
    thumbnail: thumb,
    durationSeconds: seq ? sequenceDuration(seq) : undefined,
    width: seq?.settings.width,
    height: seq?.settings.height,
  };
}

export async function addRecent(path: string, project: Project): Promise<void> {
  const list = (await readRecent()).filter((r) => !sameFile(r.path, path));
  list.unshift(recentEntry(path, project));
  await writeRecent(list);
}

/* -------------------------------------------------------------- save/open */

export async function saveProject(win: BrowserWindow | null, project: Project, path?: string | null, saveAs?: boolean): Promise<string | null> {
  if (!project || typeof project !== 'object' || project.version !== 1) throw new Error('Nothing to save: invalid project');
  // Saving over a legacy .cfproj writes a .veproj next to it instead.
  let target = path && !saveAs && extname(path).toLowerCase() === `.${PROJECT_EXT}` ? path : null;
  if (!target) {
    const defaultPath = path
      ? join(dirname(path), `${basename(path, extname(path))}.${PROJECT_EXT}`)
      : join(projectsDir(), `${safeFileName(project.name)}.${PROJECT_EXT}`);
    const opts = { title: saveAs ? 'Save Project As' : 'Save Project', defaultPath, filters: SAVE_FILTERS };
    const res = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
    if (res.canceled || !res.filePath) return null;
    target = res.filePath;
  }
  if (extname(target).toLowerCase() !== `.${PROJECT_EXT}`) target = `${target}.${PROJECT_EXT}`;
  await atomicWrite(target, serializeProject(project, dirname(target)));
  await addRecent(target, project).catch(() => undefined);
  // the project has a home now: its untitled crash-recovery copies are no longer needed
  await discardRecovery(project.id).catch(() => undefined);
  return target;
}

async function pickProjectFile(win: BrowserWindow | null, title: string): Promise<string | null> {
  const opts = { title, defaultPath: projectsDir(), filters: OPEN_FILTERS, properties: ['openFile' as const] };
  const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
  return res.canceled || !res.filePaths.length ? null : res.filePaths[0];
}

/** Read a plain (JSON) project file and relink its media. */
async function readProjectFile(path: string): Promise<Project> {
  let text: string;
  try {
    text = await fsp.readFile(path, 'utf8');
  } catch {
    throw new Error(`Project not found: ${basename(path)}`);
  }
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`${basename(path)} is damaged (not valid JSON)`);
  }
  const project = validateProject(data, basename(path));
  resolveProjectPaths(project, dirname(path));
  return project;
}

/** Plain project or package → project (packages are unpacked first). */
async function readAny(win: BrowserWindow | null, path: string, onProgress: (p: PackageProgress) => void): Promise<OpenProjectResult | null> {
  if (!existsSync(path)) {
    await removeRecent(path).catch(() => undefined);
    throw new Error(`Project not found: ${basename(path)}`);
  }
  if (await isZipFile(path)) {
    const unpacked = await unpackPackage(win, path, onProgress);
    if (!unpacked) return null;
    return { path: unpacked.projectPath, project: unpacked.project, unpackedFrom: path };
  }
  return { path, project: await readProjectFile(path) };
}

export async function openProject(win: BrowserWindow | null, path: string | undefined, onProgress: (p: PackageProgress) => void): Promise<OpenProjectResult | null> {
  const target = path ?? (await pickProjectFile(win, 'Open Project'));
  if (!target) return null;
  const res = await readAny(win, target, onProgress);
  if (!res) return null;
  // A legacy .cfproj keeps working, but its next save goes to a .veproj.
  if (!res.unpackedFrom) res.newerAutosave = await newerAutosaveFor(res.path, res.project).catch(() => undefined);
  await addRecent(res.path, res.project).catch(() => undefined);
  return res;
}

/** Read a project to merge into the open one (File › Import Project…). */
export async function readProjectForImport(win: BrowserWindow | null, path: string | undefined, onProgress: (p: PackageProgress) => void): Promise<OpenProjectResult | null> {
  const target = path ?? (await pickProjectFile(win, 'Import Project'));
  if (!target) return null;
  return readAny(win, target, onProgress);
}
