/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
/**
 * Auto-save (like Premiere's "Auto-Save" folder):
 *  - saved projects:   <project folder>/Auto-Save/<name>--<projectId>--<stamp>.veproj
 *  - untitled projects: <userData>/Auto-Save/…   (offered as "recovered work" on the next launch)
 * The newest `keepVersions` files per project are kept. Optionally the project file itself is written as well.
 */
import { app } from 'electron';
import { existsSync, promises as fsp } from 'node:fs';
import { dirname, join } from 'node:path';
import { AUTOSAVE_FOLDER, PROJECT_EXT } from '../shared/brand';
import type { AutosaveResult, AutosaveSettings, Project, RecoveryItem } from '../shared/types';
import { atomicWrite, safeFileName, serializeProject } from './project-files';

const RECOVERY_MAX_AGE_MS = 14 * 24 * 3600 * 1000;

export function untitledAutosaveDir(): string {
  return join(app.getPath('userData'), AUTOSAVE_FOLDER);
}

export function autosaveDirFor(projectPath: string | null): string {
  return projectPath ? join(dirname(projectPath), AUTOSAVE_FOLDER) : untitledAutosaveDir();
}

function stamp(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
}

/** "<name>--<id>--<stamp>.veproj" → { name, id } */
function parseName(file: string): { name: string; id: string } | null {
  const m = /^(.*)--([A-Za-z0-9]+)--\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}(?:-\d+)?\.veproj$/.exec(file);
  return m ? { name: m[1], id: m[2] } : null;
}

async function versionsOf(dir: string, projectId: string): Promise<{ path: string; mtime: number }[]> {
  let files: string[];
  try {
    files = await fsp.readdir(dir);
  } catch {
    return [];
  }
  const out: { path: string; mtime: number }[] = [];
  for (const f of files) {
    if (parseName(f)?.id !== projectId) continue;
    try {
      const st = await fsp.stat(join(dir, f));
      out.push({ path: join(dir, f), mtime: st.mtimeMs });
    } catch {
      /* raced with deletion */
    }
  }
  return out.sort((a, b) => b.mtime - a.mtime);
}

export async function autosave(
  project: Project,
  projectPath: string | null,
  settings: AutosaveSettings,
  onProjectSaved?: (path: string, project: Project) => Promise<void>,
): Promise<AutosaveResult> {
  const dir = autosaveDirFor(projectPath);
  let file = join(dir, `${safeFileName(project.name)}--${project.id}--${stamp()}.${PROJECT_EXT}`);
  if (existsSync(file)) file = file.replace(`.${PROJECT_EXT}`, `-${Date.now() % 1000}.${PROJECT_EXT}`);
  await atomicWrite(file, serializeProject(project, dir));
  const keep = Math.max(1, Math.round(settings.keepVersions || 1));
  const versions = await versionsOf(dir, project.id);
  for (const v of versions.slice(keep)) await fsp.unlink(v.path).catch(() => undefined);

  let savedProject = false;
  // Only .veproj files are rewritten in place; an older .cfproj gets versions until it is saved as .veproj.
  if (settings.saveProjectFile && projectPath && projectPath.toLowerCase().endsWith(`.${PROJECT_EXT}`)) {
    await atomicWrite(projectPath, serializeProject(project, dirname(projectPath)));
    savedProject = true;
    await onProjectSaved?.(projectPath, project).catch(() => undefined);
  }
  return { autosavePath: file, savedProject };
}

/** Newest auto-save of a saved project that is newer than the project file itself. */
export async function newerAutosaveFor(projectPath: string, project: Project): Promise<{ path: string; savedAt: number } | undefined> {
  let projectMtime = 0;
  try {
    projectMtime = (await fsp.stat(projectPath)).mtimeMs;
  } catch {
    return undefined;
  }
  const [newest] = await versionsOf(autosaveDirFor(projectPath), project.id);
  return newest && newest.mtime > projectMtime + 2000 ? { path: newest.path, savedAt: newest.mtime } : undefined;
}

/** Latest auto-save of each never-saved project (most recent first). */
export async function listRecoveries(): Promise<RecoveryItem[]> {
  const dir = untitledAutosaveDir();
  let files: string[];
  try {
    files = await fsp.readdir(dir);
  } catch {
    return [];
  }
  const latest = new Map<string, RecoveryItem>();
  for (const f of files) {
    const parsed = parseName(f);
    if (!parsed) continue;
    try {
      const st = await fsp.stat(join(dir, f));
      if (Date.now() - st.mtimeMs > RECOVERY_MAX_AGE_MS) {
        await fsp.unlink(join(dir, f)).catch(() => undefined);
        continue;
      }
      const prev = latest.get(parsed.id);
      if (!prev || st.mtimeMs > prev.savedAt) latest.set(parsed.id, { path: join(dir, f), projectId: parsed.id, name: parsed.name, savedAt: st.mtimeMs });
    } catch {
      /* ignore */
    }
  }
  return [...latest.values()].sort((a, b) => b.savedAt - a.savedAt);
}

/** Delete the untitled auto-saves of a project (it was saved properly, or the user chose not to keep it). */
export async function discardRecovery(projectId: string): Promise<void> {
  for (const v of await versionsOf(untitledAutosaveDir(), projectId)) await fsp.unlink(v.path).catch(() => undefined);
}
