/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
/** App temp folder: os.tmpdir()/video-editor-<pid>/ (removed on quit). */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let dir: string | null = null;
let counter = 0;

export function appTempDir(): string {
  if (!dir) {
    dir = join(tmpdir(), `video-editor-${process.pid}`);
    mkdirSync(dir, { recursive: true });
  }
  return dir;
}

/** Safe file-name fragment: letters, digits, dot, dash, underscore; at most 80 chars. */
export function sanitizeName(name: string): string {
  const base = String(name || 'file')
    .replace(/[\\/]/g, '_')
    .replace(/[^\w.-]+/g, '_')
    .replace(/^\.+/, '')
    .slice(-80);
  return base || 'file';
}

/** Unique path inside the temp folder for `name`. */
export function tempPath(name: string): string {
  counter = (counter + 1) % 1_000_000;
  const unique = `${Date.now().toString(36)}${counter.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  return join(appTempDir(), `${unique}-${sanitizeName(name)}`);
}

/** Write bytes, or a data: URL / plain text string, to a new temp file. */
export function writeTempFile(name: string, data: Uint8Array | ArrayBuffer | string): string {
  const path = tempPath(name);
  let buf: Buffer;
  if (typeof data === 'string') {
    const m = /^data:([^;,]*)(;base64)?,(.*)$/s.exec(data);
    if (m) buf = m[2] ? Buffer.from(m[3], 'base64') : Buffer.from(decodeURIComponent(m[3]), 'utf8');
    else buf = Buffer.from(data, 'utf8');
  } else if (data instanceof ArrayBuffer) {
    buf = Buffer.from(new Uint8Array(data));
  } else {
    buf = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  }
  writeFileSync(path, buf);
  return path;
}

export function removeTempDir(): void {
  if (!dir) return;
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
}
