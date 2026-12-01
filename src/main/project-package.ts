/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
/**
 * Self-contained project packages (.veproj that is a ZIP):
 *   manifest.json   { format: 'veproj-package', … }
 *   project.json    the project, media paths rewritten to "media/<file>" / "proxies/<file>"
 *   media/…         original media files (stored, not recompressed)
 *   proxies/…       preview proxies (optional)
 * Opening or importing a package unpacks it into a folder of the user's choice and relinks everything.
 */
import { app, dialog, type BrowserWindow } from 'electron';
import { createReadStream, createWriteStream, existsSync, promises as fsp } from 'node:fs';
import { basename, dirname, extname, join, resolve, sep } from 'node:path';
import yauzl from 'yauzl';
import yazl from 'yazl';
import { APP_FULL_NAME, PROJECT_EXT, WATERMARK } from '../shared/brand';
import type { ExportPackageOptions, PackageProgress, Project } from '../shared/types';
import { projectJson, projectsDir, replaceFile, resolveProjectPaths, safeFileName, serializeProject, validateProject } from './project-files';

const FORMAT = 'veproj-package';
type Progress = (p: PackageProgress) => void;

function throttle(fn: Progress): Progress {
  let last = 0;
  return (p) => {
    const now = Date.now();
    if (p.finished || p.error || now - last > 100) {
      last = now;
      fn(p);
    }
  };
}

/* ------------------------------------------------------------------ export */

export async function exportPackage(win: BrowserWindow | null, project: Project, options: ExportPackageOptions, onProgress: Progress): Promise<string | null> {
  const opts = {
    title: 'Export Project Package',
    defaultPath: join(projectsDir(), `${safeFileName(project.name)} Package.${PROJECT_EXT}`),
    filters: [{ name: 'Project package', extensions: [PROJECT_EXT] }],
  };
  const res = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
  if (res.canceled || !res.filePath) return null;
  let target = res.filePath;
  if (extname(target).toLowerCase() !== `.${PROJECT_EXT}`) target += `.${PROJECT_EXT}`;
  await writePackage(project, options, target, onProgress, app.getVersion());
  return target;
}

/** Write the package file (no dialogs). Exported for tests. */
export async function writePackage(project: Project, options: ExportPackageOptions, target: string, onProgress: Progress, appVersion = '0.0.0'): Promise<void> {
  const used = new Set<string>();
  for (const s of project.sequences) for (const c of s.clips) if (c.type === 'media') used.add(c.mediaId);

  const pkg: Project = JSON.parse(JSON.stringify(project));
  const names = new Set<string>();
  const unique = (folder: string, file: string) => {
    const ext = extname(file);
    const stem = basename(file, ext);
    let name = `${folder}/${file}`;
    for (let i = 2; names.has(name.toLowerCase()); i++) name = `${folder}/${stem} ${i}${ext}`;
    names.add(name.toLowerCase());
    return name;
  };
  const files: { src: string; name: string; size: number }[] = [];
  const skipped: string[] = [];
  for (const m of pkg.media) {
    delete m.missing;
    if (options.includeUnused || used.has(m.id)) {
      const st = await fsp.stat(m.path).catch(() => null);
      if (st?.isFile()) {
        const name = unique('media', basename(m.path));
        files.push({ src: m.path, name, size: st.size });
        m.path = name;
        m.relPath = name;
      } else skipped.push(m.name);
    }
    if (m.proxyPath) {
      const st = options.includeProxies ? await fsp.stat(m.proxyPath).catch(() => null) : null;
      if (st?.isFile()) {
        const name = unique('proxies', basename(m.proxyPath));
        files.push({ src: m.proxyPath, name, size: st.size });
        m.proxyPath = name;
        m.proxyRelPath = name;
      } else {
        delete m.proxyPath;
        delete m.proxyRelPath;
      }
    }
  }

  const total = files.reduce((n, f) => n + f.size, 0);
  const progress = throttle(onProgress);
  const manifest = {
    format: FORMAT,
    formatVersion: 1,
    app: APP_FULL_NAME,
    credit: WATERMARK,
    appVersion,
    createdAt: new Date().toISOString(),
    projectName: project.name,
    files: files.length,
    bytes: total,
    missing: skipped,
  };

  const zip = new yazl.ZipFile();
  zip.addBuffer(Buffer.from(JSON.stringify(manifest, null, 2)), 'manifest.json');
  zip.addBuffer(Buffer.from(projectJson(pkg)), 'project.json');
  let done = 0;
  for (const f of files) {
    zip.addReadStreamLazy(f.name, { compress: false, size: f.size }, (cb) => {
      const rs = createReadStream(f.src);
      rs.on('data', (chunk) => {
        done += chunk.length;
        progress({ phase: 'export', done, total, file: basename(f.src) });
      });
      cb(null, rs);
    });
  }
  const partial = `${target}.partial`;
  await new Promise<void>((resolvePromise, reject) => {
    const ws = createWriteStream(partial);
    ws.on('close', () => resolvePromise());
    ws.on('error', reject);
    zip.outputStream.on('error', reject);
    zip.outputStream.pipe(ws);
    zip.end();
  }).catch(async (err: Error) => {
    await fsp.unlink(partial).catch(() => undefined);
    progress({ phase: 'export', done, total, error: err.message, finished: true });
    throw err;
  });
  await replaceFile(partial, target);
  progress({ phase: 'export', done: total, total, finished: true });
}

/* ------------------------------------------------------------------ import */

function openZip(path: string): Promise<yauzl.ZipFile> {
  return new Promise((res, rej) => yauzl.open(path, { lazyEntries: true, autoClose: false }, (err, zf) => (err || !zf ? rej(err ?? new Error('Cannot open package')) : res(zf))));
}

function listEntries(zf: yauzl.ZipFile): Promise<yauzl.Entry[]> {
  return new Promise((res, rej) => {
    const out: yauzl.Entry[] = [];
    zf.on('entry', (e: yauzl.Entry) => {
      out.push(e);
      zf.readEntry();
    });
    zf.on('end', () => res(out));
    zf.on('error', rej);
    zf.readEntry();
  });
}

function readEntryText(zf: yauzl.ZipFile, entry: yauzl.Entry): Promise<string> {
  return new Promise((res, rej) =>
    zf.openReadStream(entry, (err, rs) => {
      if (err || !rs) return rej(err);
      const chunks: Buffer[] = [];
      rs.on('data', (c: Buffer) => chunks.push(c));
      rs.on('end', () => res(Buffer.concat(chunks).toString('utf8')));
      rs.on('error', rej);
    }),
  );
}

async function uniqueDir(base: string): Promise<string> {
  let dir = base;
  for (let i = 2; existsSync(dir); i++) dir = `${base} ${i}`;
  await fsp.mkdir(dir, { recursive: true });
  return dir;
}

/**
 * Unpack a project package. Asks where to put it (unless `destination` is given), extracts media/proxies, writes the
 * project as "<folder>/<name>.veproj" with all paths relinked, and returns it. Null when the user cancels.
 */
export async function unpackPackage(
  win: BrowserWindow | null,
  pkgPath: string,
  onProgress: Progress,
  destination?: string,
): Promise<{ projectPath: string; project: Project } | null> {
  const zf = await openZip(pkgPath);
  try {
    const entries = await listEntries(zf);
    const projectEntry = entries.find((e) => e.fileName === 'project.json');
    const manifestEntry = entries.find((e) => e.fileName === 'manifest.json');
    if (!projectEntry) throw new Error(`${basename(pkgPath)} is not a project package`);
    if (manifestEntry) {
      const manifest = JSON.parse(await readEntryText(zf, manifestEntry)) as { format?: string; formatVersion?: number };
      if (manifest.format !== FORMAT) throw new Error(`${basename(pkgPath)} is not a project package`);
      if ((manifest.formatVersion ?? 1) > 1) throw new Error(`${basename(pkgPath)} was made by a newer version of the app`);
    }
    let project: Project;
    try {
      project = validateProject(JSON.parse(await readEntryText(zf, projectEntry)), basename(pkgPath));
    } catch (err) {
      throw new Error(`${basename(pkgPath)}: ${(err as Error).message}`);
    }

    let dest = destination;
    if (!dest) {
      const opts = {
        title: `Choose where to unpack “${project.name}”`,
        buttonLabel: 'Unpack Here',
        defaultPath: projectsDir(),
        properties: ['openDirectory' as const, 'createDirectory' as const],
      };
      const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
      if (res.canceled || !res.filePaths.length) return null;
      dest = res.filePaths[0];
    }
    const root = await uniqueDir(join(dest, safeFileName(project.name)));
    const payload = entries.filter((e) => !e.fileName.endsWith('/') && (e.fileName.startsWith('media/') || e.fileName.startsWith('proxies/')));
    const total = payload.reduce((n, e) => n + e.uncompressedSize, 0);
    const progress = throttle(onProgress);
    let done = 0;
    for (const entry of payload) {
      const out = resolve(root, ...entry.fileName.split('/'));
      if (!out.startsWith(root + sep)) throw new Error(`Unsafe path in package: ${entry.fileName}`);
      await fsp.mkdir(dirname(out), { recursive: true });
      await new Promise<void>((res, rej) =>
        zf.openReadStream(entry, (err, rs) => {
          if (err || !rs) return rej(err);
          const ws = createWriteStream(out);
          rs.on('data', (c: Buffer) => {
            done += c.length;
            progress({ phase: 'import', done, total, file: basename(entry.fileName) });
          });
          rs.on('error', rej);
          ws.on('error', rej);
          ws.on('close', () => res());
          rs.pipe(ws);
        }),
      );
    }
    resolveProjectPaths(project, root);
    const projectPath = join(root, `${safeFileName(project.name)}.${PROJECT_EXT}`);
    await fsp.writeFile(projectPath, serializeProject(project, root), 'utf8');
    progress({ phase: 'import', done: total, total, finished: true });
    return { projectPath, project };
  } finally {
    zf.close();
  }
}
