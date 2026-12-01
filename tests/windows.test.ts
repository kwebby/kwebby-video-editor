/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
/** Behaviour that only shows up on Windows: paths, files opened from Explorer, and files that are briefly locked. */
import { promises as fsp, readFileSync } from 'node:fs';
import { posix, win32 } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => '/' } }));

import { projectFileIn } from '../src/main/open-file';
import { replaceFile } from '../src/main/project-files';
import { fromMediaUrl, toMediaUrl } from '@shared/ipc';
import { fillPassLogs } from '@shared/presets';

describe('project files opened from Explorer or Finder', () => {
  it('finds the project among the arguments Windows passes', () => {
    const args = ['--allow-file-access-from-files', 'C:\\Users\\Me\\My Videos\\Trip.veproj'];
    expect(projectFileIn(args, 'C:\\Windows', win32)).toBe('C:\\Users\\Me\\My Videos\\Trip.veproj');
  });

  it('accepts older projects, any letter case and relative paths', () => {
    expect(projectFileIn(['D:\\OLD.CFPROJ'], 'C:\\', win32)).toBe('D:\\OLD.CFPROJ');
    expect(projectFileIn(['Trip.VEPROJ'], 'C:\\Work', win32)).toBe('C:\\Work\\Trip.VEPROJ');
    expect(projectFileIn(['/Users/me/Trip.veproj'], '/', posix)).toBe('/Users/me/Trip.veproj');
  });

  it('ignores switches, other files and anything that is not text', () => {
    expect(projectFileIn(['.', 'movie.mp4', '--open=x.veproj', null, undefined, { file: 'x.veproj' }], '/', posix)).toBeNull();
    expect(projectFileIn([], '/')).toBeNull();
  });
});

describe('Windows installer', () => {
  const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
  const config = read('electron-builder.yml');

  it('quotes the app path for the registered file type', () => {
    const name = /ext: veproj\n\s+name: (.+)/.exec(config)?.[1];
    expect(name).toBeTruthy();
    expect(read('build/installer.nsh')).toContain(`"Software\\Classes\\${name}\\shell\\open\\command" "" '"$appExe" "%1"'`);
    expect(read('build/installer.nsh')).toContain(`\${If} $0 == "${name}"`);
  });

  it('uses the same app id as the app', () => {
    const id = /^appId: (.+)$/m.exec(config)?.[1];
    expect(id).toBeTruthy();
    expect(read('src/main/index.ts')).toContain(`setAppUserModelId('${id}')`);
  });
});

describe('media URLs', () => {
  it.each(['C:\\Users\\Me\\My Videos\\50% off #1 ünï.mp4', '\\\\server\\share\\clip.mov', "D:\\O'Brien\\a+b&c=d?.mkv"])('round-trips %s', (path) => {
    expect(fromMediaUrl(toMediaUrl(path), 'win32')).toBe(path);
  });
});

describe('two-pass log paths', () => {
  const dir = "C:\\Users\\O'Brien\\Temp\\passlog-";

  it("escapes a quote only inside x265's quoted value", () => {
    const args = ['-x265-params', "pass=1:stats='@@passlog:a1@@.log'", '-passlogfile', '@@passlog:a1@@'];
    expect(fillPassLogs(args, (id) => dir + id)).toEqual([
      '-x265-params',
      "pass=1:stats='C:\\Users\\O'\\''Brien\\Temp\\passlog-a1.log'",
      '-passlogfile',
      "C:\\Users\\O'Brien\\Temp\\passlog-a1",
    ]);
  });
});

describe('replacing a file', () => {
  const realPlatform = process.platform;
  const on = (platform: string) => Object.defineProperty(process, 'platform', { value: platform });
  const refused = (code: string) => Object.assign(new Error(code), { code });

  afterEach(() => {
    on(realPlatform);
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('retries on Windows while another program holds the file', async () => {
    on('win32');
    const rename = vi.spyOn(fsp, 'rename').mockRejectedValueOnce(refused('EPERM')).mockRejectedValueOnce(refused('EBUSY')).mockResolvedValue();
    await replaceFile('a.tmp', 'a.veproj');
    expect(rename).toHaveBeenCalledTimes(3);
  });

  it('gives up after about 3 seconds', async () => {
    on('win32');
    vi.useFakeTimers();
    const rename = vi.spyOn(fsp, 'rename').mockRejectedValue(refused('EACCES'));
    const started = Date.now();
    const result = expect(replaceFile('a.tmp', 'a.veproj')).rejects.toThrow('EACCES');
    await vi.runAllTimersAsync();
    await result;
    expect(rename).toHaveBeenCalledTimes(7);
    expect(Date.now() - started).toBe(3150);
  });

  it('fails at once for other errors, and on other systems', async () => {
    const rename = vi.spyOn(fsp, 'rename').mockRejectedValue(refused('ENOSPC'));
    on('win32');
    await expect(replaceFile('a', 'b')).rejects.toThrow('ENOSPC');
    rename.mockRejectedValue(refused('EPERM'));
    on('darwin');
    await expect(replaceFile('a', 'b')).rejects.toThrow('EPERM');
    expect(rename).toHaveBeenCalledTimes(2);
  });
});
