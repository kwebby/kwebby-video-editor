/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
/**
 * Data for Help › Open-Source Licences: app/Electron versions, the FFmpeg in use with the LICENSE.txt and README.txt
 * that scripts/fetch-ffmpeg.sh ships next to a bundled FFmpeg, and Chromium's notices file.
 */
import { app } from 'electron';
import { existsSync, promises as fsp } from 'node:fs';
import { dirname, join } from 'node:path';
import { APP_FULL_NAME } from '../shared/brand';
import type { LicenceInfo, LicenceLink } from '../shared/types';
import { ffmpegInfo } from './ffmpeg/info';

async function readText(path: string): Promise<string | null> {
  try {
    return await fsp.readFile(path, 'utf8');
  } catch {
    return null;
  }
}

/**
 * Links from the header of a bundled FFmpeg README.txt ("Build: https://…", "- FFmpeg: https://… at <rev>").
 * Stops at the configuration section, whose flags can contain URLs too.
 */
export function parseSourceLinks(readme: string): LicenceLink[] {
  const links: LicenceLink[] = [];
  for (const line of readme.split(/\r?\n/)) {
    if (/^Configuration and library versions/i.test(line)) break;
    const m = /^\s*(?:-\s*)?([A-Za-z][^:]{0,60}?):\s+(.*?)(https?:\/\/[^\s)]+)(.*)$/.exec(line);
    if (!m) continue;
    const note = `${m[2]} ${m[4]}`.trim();
    links.push({ label: m[1].trim(), url: m[3], ...(note ? { note } : {}) });
  }
  return links;
}

function chromiumLicenses(): string | null {
  const candidates = [
    join(process.resourcesPath, 'LICENSES.chromium.html'), // macOS app bundle
    join(dirname(process.execPath), 'LICENSES.chromium.html'), // Windows install folder
    join(app.getAppPath(), 'node_modules', 'electron', 'dist', 'LICENSES.chromium.html'), // development
  ];
  return candidates.find((p) => existsSync(p)) ?? null;
}

export async function licenceInfo(): Promise<LicenceInfo> {
  const ffmpeg: LicenceInfo['ffmpeg'] = { source: 'missing', path: null, version: null, licenseText: null, readme: null, links: [] };
  try {
    const info = await ffmpegInfo();
    ffmpeg.source = info.source;
    ffmpeg.path = info.ffmpegPath;
    ffmpeg.version = info.version;
    if (info.source === 'bundled') {
      const dir = dirname(info.ffmpegPath);
      ffmpeg.licenseText = await readText(join(dir, 'LICENSE.txt'));
      ffmpeg.readme = await readText(join(dir, 'README.txt'));
      if (ffmpeg.readme) ffmpeg.links = parseSourceLinks(ffmpeg.readme);
    }
  } catch {
    /* no FFmpeg found: the dialog says so */
  }
  return {
    appName: APP_FULL_NAME,
    appVersion: app.getVersion(),
    electronVersion: process.versions.electron ?? '',
    chromeVersion: process.versions.chrome ?? '',
    ffmpeg,
    chromiumLicensesPath: chromiumLicenses(),
  };
}
