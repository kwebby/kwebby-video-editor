/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
/**
 * Helpers shared by project save/open, auto-save and project packages.
 */
import { app } from 'electron';
import { existsSync, mkdirSync, promises as fsp } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { PROJECTS_FOLDER, WATERMARK } from '../shared/brand';
import type { Project } from '../shared/types';

export function projectsDir(): string {
  const dir = join(app.getPath('documents'), PROJECTS_FOLDER);
  try {
    mkdirSync(dir, { recursive: true });
  } catch {
    /* read-only documents folder: dialogs still work */
  }
  return dir;
}

export function safeFileName(name: string, fallback = 'Untitled Project'): string {
  const s = name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
  return s || fallback;
}

export const sameFile = (a: string, b: string) =>
  process.platform === 'linux' ? resolve(a) === resolve(b) : resolve(a).toLowerCase() === resolve(b).toLowerCase();

/**
 * Rename a finished temp file over `to`. On Windows, OneDrive, antivirus or search indexing can hold the old file for a
 * moment, so a refused rename is retried for about 3 seconds.
 */
export async function replaceFile(from: string, to: string): Promise<void> {
  for (let wait = 50; ; wait *= 2) {
    try {
      return await fsp.rename(from, to);
    } catch (err) {
      const busy = ['EPERM', 'EACCES', 'EBUSY'].includes((err as NodeJS.ErrnoException).code ?? '');
      if (process.platform !== 'win32' || !busy || wait > 1600) throw err;
      await new Promise((r) => setTimeout(r, wait));
    }
  }
}

export async function atomicWrite(path: string, data: string | Buffer): Promise<void> {
  await fsp.mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}.tmp`;
  try {
    await fsp.writeFile(tmp, data);
    await replaceFile(tmp, path);
  } catch (err) {
    await fsp.unlink(tmp).catch(() => undefined);
    throw err;
  }
}

const toPosix = (p: string) => p.split(sep).join('/');
const fromPosix = (p: string) => p.split('/').join(sep);

/** Pretty JSON for a project, with the author credit as the first field. */
export function projectJson(project: Project): string {
  const { credit: _old, ...rest } = project as Project & { credit?: string };
  return JSON.stringify({ credit: WATERMARK, ...rest }, null, 2);
}

/**
 * JSON for a project file written into `fileDir`: every media item also records its path relative to that folder, so
 * moving the project folder together with its media keeps everything linked.
 */
export function serializeProject(project: Project, fileDir: string): string {
  const copy: Project = JSON.parse(JSON.stringify(project));
  for (const m of copy.media) {
    if (m.path && isAbsolute(m.path)) m.relPath = toPosix(relative(fileDir, m.path));
    if (m.proxyPath && isAbsolute(m.proxyPath)) m.proxyRelPath = toPosix(relative(fileDir, m.proxyPath));
    delete m.missing;
  }
  return projectJson(copy);
}

/**
 * After reading a project from `fileDir`: resolve relative paths (packages) and relink media whose absolute path is
 * gone but whose relative path (from the project file) exists.
 */
export function resolveProjectPaths(project: Project, fileDir: string): void {
  for (const m of project.media) {
    if (m.path && !isAbsolute(m.path)) m.path = join(fileDir, fromPosix(m.path));
    else if (m.path && !existsSync(m.path) && m.relPath) {
      const alt = join(fileDir, fromPosix(m.relPath));
      if (existsSync(alt)) m.path = alt;
    }
    if (m.proxyPath && !isAbsolute(m.proxyPath)) m.proxyPath = join(fileDir, fromPosix(m.proxyPath));
    else if (m.proxyPath && !existsSync(m.proxyPath) && m.proxyRelPath) {
      const alt = join(fileDir, fromPosix(m.proxyRelPath));
      if (existsSync(alt)) m.proxyPath = alt;
    }
    if (m.proxyPath && !existsSync(m.proxyPath)) delete m.proxyPath;
  }
}

/** True when the file starts with a ZIP local-file header (an exported project package). */
export async function isZipFile(path: string): Promise<boolean> {
  const fh = await fsp.open(path, 'r');
  try {
    const buf = Buffer.alloc(4);
    await fh.read(buf, 0, 4, 0);
    return buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04;
  } finally {
    await fh.close();
  }
}

/** Validate and normalise a parsed project. Throws a readable error. */
export function validateProject(data: unknown, displayName: string): Project {
  if (!data || typeof data !== 'object') throw new Error(`${displayName} is not a project file`);
  const p = data as Partial<Project>;
  if (p.version !== 1) {
    throw new Error(
      typeof p.version === 'number' && p.version > 1
        ? `${displayName} was saved by a newer version of the app (format ${p.version})`
        : `${displayName} is not a project file`,
    );
  }
  if (!Array.isArray(p.media) || !Array.isArray(p.sequences) || p.sequences.length === 0) throw new Error(`${displayName} is damaged: missing media or sequences`);
  for (const s of p.sequences) {
    if (!s || typeof s !== 'object' || !Array.isArray(s.tracks) || !Array.isArray(s.clips) || !s.settings) {
      throw new Error(`${displayName} is damaged: invalid sequence`);
    }
    if (!Array.isArray(s.transitions)) s.transitions = [];
    if (!Array.isArray(s.markers)) s.markers = [];
    if (typeof s.playhead !== 'number') s.playhead = 0;
  }
  if (typeof p.activeSequenceId !== 'string' || !p.sequences.some((s) => s.id === p.activeSequenceId)) p.activeSequenceId = p.sequences[0].id;
  if (typeof p.name !== 'string' || !p.name) p.name = displayName.replace(/\.[^.]+$/, '');
  if (typeof p.id !== 'string') p.id = `prj${Date.now().toString(36)}`;
  if (typeof p.createdAt !== 'number') p.createdAt = Date.now();
  if (typeof p.updatedAt !== 'number') p.updatedAt = p.createdAt;
  return p as Project;
}
