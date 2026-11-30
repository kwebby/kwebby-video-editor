/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
/**
 * media:// protocol — streams local files to <video>/<audio> with HTTP Range support so seeking works.
 * Must be registered as privileged before app 'ready' (registerMediaScheme) and handled after (handleMediaProtocol).
 */
import { protocol } from 'electron';
import { createReadStream, promises as fsp } from 'node:fs';
import { extname } from 'node:path';
import { Readable } from 'node:stream';
import { MEDIA_SCHEME, fromMediaUrl } from '../shared/ipc';

const MIME: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo',
  '.ogv': 'video/ogg',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.wav': 'audio/wav',
  '.flac': 'audio/flac',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.svg': 'image/svg+xml',
};

export function registerMediaScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: MEDIA_SCHEME,
      privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, bypassCSP: true, corsEnabled: true },
    },
  ]);
}

export function handleMediaProtocol(): void {
  protocol.handle(MEDIA_SCHEME, async (request) => {
    let filePath: string;
    try {
      filePath = fromMediaUrl(request.url, process.platform);
    } catch {
      return new Response('Bad media URL', { status: 400 });
    }
    let size: number;
    try {
      const stat = await fsp.stat(filePath);
      if (!stat.isFile()) return new Response('Not a file', { status: 404 });
      size = stat.size;
    } catch {
      return new Response('Not found', { status: 404 });
    }
    const type = MIME[extname(filePath).toLowerCase()] ?? 'application/octet-stream';
    const baseHeaders: Record<string, string> = {
      'Content-Type': type,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-cache',
      // lets the monitors draw video frames into a canvas (export frame) without tainting it
      'Access-Control-Allow-Origin': '*',
    };
    const range = request.headers.get('Range') ?? request.headers.get('range');
    if (range) {
      const m = /bytes=(\d*)-(\d*)/.exec(range);
      let start = m && m[1] ? Number(m[1]) : 0;
      let end = m && m[2] ? Number(m[2]) : size - 1;
      if (m && !m[1] && m[2]) {
        // suffix range: last N bytes
        start = Math.max(0, size - Number(m[2]));
        end = size - 1;
      }
      if (start >= size || end < start) {
        return new Response(null, { status: 416, headers: { ...baseHeaders, 'Content-Range': `bytes */${size}` } });
      }
      end = Math.min(end, size - 1);
      const stream = createReadStream(filePath, { start, end });
      return new Response(Readable.toWeb(stream) as unknown as ReadableStream, {
        status: 206,
        headers: { ...baseHeaders, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': String(end - start + 1) },
      });
    }
    const stream = createReadStream(filePath);
    return new Response(Readable.toWeb(stream) as unknown as ReadableStream, {
      status: 200,
      headers: { ...baseHeaders, 'Content-Length': String(size) },
    });
  });
}
