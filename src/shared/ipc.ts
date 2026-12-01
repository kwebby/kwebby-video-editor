/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
/** IPC channel names shared by main and preload. Keep in sync with DesktopApi in ./types. */
export const IPC = {
  openFiles: 'dialog:openFiles',
  saveFile: 'dialog:saveFile',
  chooseDirectory: 'dialog:chooseDirectory',
  revealInFolder: 'shell:reveal',
  openPath: 'shell:openPath',
  fileExists: 'fs:exists',
  defaultOutputDir: 'fs:defaultOutputDir',
  writeTempFile: 'fs:writeTempFile',

  probe: 'media:probe',
  thumbnail: 'media:thumbnail',
  thumbnailStrip: 'media:thumbnailStrip',
  waveform: 'media:waveform',
  ffmpegInfo: 'ffmpeg:info',
  licenceInfo: 'app:licenceInfo',

  jobStart: 'jobs:start',
  jobCancel: 'jobs:cancel',
  jobClear: 'jobs:clear',
  jobList: 'jobs:list',
  jobUpdate: 'jobs:update', // main → renderer event

  recentProjects: 'projects:recent',
  removeRecent: 'projects:removeRecent',
  openProject: 'projects:open',
  saveProject: 'projects:save',
  readProjectForImport: 'projects:readForImport',
  exportPackage: 'projects:exportPackage',
  packageProgress: 'projects:packageProgress', // main → renderer event
  autosave: 'projects:autosave',
  listRecoveries: 'projects:listRecoveries',
  discardRecovery: 'projects:discardRecovery',
  setDirty: 'window:setDirty',
  confirmClose: 'window:confirmClose',

  menu: 'menu:command', // main → renderer event
  setTitle: 'window:setTitle',
  showMenu: 'window:showMenu',
  openedFile: 'projects:openedFile', // main → renderer event
  takeOpenedFile: 'projects:takeOpenedFile',
} as const;

/** Custom protocol used to stream local media into <video>/<audio> with Range support. */
export const MEDIA_SCHEME = 'media';

/** Build a media:// URL for an absolute local path (works for POSIX and Windows paths). */
export function toMediaUrl(absPath: string): string {
  const normalized = absPath.replace(/\\/g, '/');
  const withSlash = normalized.startsWith('/') ? normalized : `/${normalized}`;
  return `${MEDIA_SCHEME}://local${withSlash.split('/').map(encodeURIComponent).join('/')}`;
}

/** Inverse of toMediaUrl, used by the protocol handler. */
export function fromMediaUrl(url: string, platform: string): string {
  const u = new URL(url);
  let p = decodeURIComponent(u.pathname);
  if (platform === 'win32') {
    // "/C:/Users/x" → "C:/Users/x"; UNC paths come through as "//server/share"
    if (/^\/[A-Za-z]:\//.test(p)) p = p.slice(1);
    p = p.replace(/\//g, '\\');
  }
  return p;
}
