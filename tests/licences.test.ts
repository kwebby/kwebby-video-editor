/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getVersion: () => 'test', getAppPath: () => '/' } }));

import { parseSourceLinks } from '../src/main/licences';
import { THIRD_PARTY } from '@shared/third-party.generated';

const WIN_README = `FFmpeg 9.1 (GPL version 3) bundled with Video Editor and Encoder by Kwebby
===========================================================================

Platform:  win32-x64
Provider:  Kwebby, built with FFmpeg-Builds c749f2e6 (MIT) without the DVD libraries
Build:     https://github.com/kwebby/kwebby-video-editor/releases/download/v0.1.0/FFmpeg-9.1-win-x64.zip
Licence:   GNU General Public License version 3 (LICENSE.txt). FFmpeg runs as a separate program that the app
           starts; it is not linked into the app.

Corresponding source
--------------------
- FFmpeg:           https://git.ffmpeg.org/ffmpeg.git at n9.1-6-gb2efecda3d (release/9.1 branch, 6 commits after n9.1; also in part 1)
- Complete source, part 1: https://github.com/kwebby/kwebby-video-editor/releases/download/v0.1.0/FFmpeg-9.1-windows-source-part1.tar (FFmpeg, build scripts and some libraries)
- Complete source, part 2: https://github.com/kwebby/kwebby-video-editor/releases/download/v0.1.0/FFmpeg-9.1-windows-source-part2.tar (the other libraries)
- Build scripts:    https://github.com/kwebby/kwebby-video-editor/tree/main/scripts/windows-ffmpeg (also in part 1)

Configuration and library versions
----------------------------------
configuration: --extra-version='https://www.martin-riedl.de' --enable-gpl
`;

describe('open-source licences', () => {
  it('reads the build and source links from a bundled FFmpeg README', () => {
    const links = parseSourceLinks(WIN_README);
    expect(links.map((l) => l.label)).toEqual([
      'Build',
      'FFmpeg',
      'Complete source, part 1',
      'Complete source, part 2',
      'Build scripts',
    ]);
    expect(links[1]).toEqual({
      label: 'FFmpeg',
      url: 'https://git.ffmpeg.org/ffmpeg.git',
      note: 'at n9.1-6-gb2efecda3d (release/9.1 branch, 6 commits after n9.1; also in part 1)',
    });
    expect(links[2].url).toMatch(/\/v0\.1\.0\/FFmpeg-9\.1-windows-source-part1\.tar$/);
    expect(links[3].note).toBe('(the other libraries)');
    // nothing from the configuration section (it contains URLs too)
    expect(links.some((l) => l.url.includes('martin-riedl'))).toBe(false);
  });

  it('lists every shipped library with a licence', () => {
    const names = THIRD_PARTY.map((p) => p.name);
    for (const dep of ['react', 'react-dom', 'zustand', 'immer', 'lucide-react', 'yazl', 'yauzl', 'electron']) {
      expect(names).toContain(dep);
    }
    expect(THIRD_PARTY.every((p) => p.license && p.license !== 'See package' && /^https?:\/\//.test(p.url))).toBe(true);
  });
});
