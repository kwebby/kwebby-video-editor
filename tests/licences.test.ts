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
Provider:  BtbN/FFmpeg-Builds (GitHub), release autobuild-2026-11-28-13-45
Build:     https://github.com/BtbN/FFmpeg-Builds/releases/download/autobuild-2026-11-28-13-45/ffmpeg-n9.1-6-gb2efecda3d-win64-gpl-shared-9.1.zip
Licence:   GNU General Public License version 3 (LICENSE.txt). FFmpeg runs as a separate program that the app
           starts; it is not linked into the app.

Corresponding source
--------------------
- FFmpeg:           https://git.ffmpeg.org/ffmpeg.git at n9.1-6-gb2efecda3d (release/9.1 branch, 6 commits after n9.1)
- Build scripts and pinned library versions: https://github.com/BtbN/FFmpeg-Builds (tag autobuild-2026-11-28-13-45)

Configuration and library versions
----------------------------------
configuration: --extra-version='https://www.martin-riedl.de' --enable-gpl
`;

describe('open-source licences', () => {
  it('reads the build and source links from a bundled FFmpeg README', () => {
    const links = parseSourceLinks(WIN_README);
    expect(links.map((l) => l.label)).toEqual(['Build', 'FFmpeg', 'Build scripts and pinned library versions']);
    expect(links[1]).toEqual({
      label: 'FFmpeg',
      url: 'https://git.ffmpeg.org/ffmpeg.git',
      note: 'at n9.1-6-gb2efecda3d (release/9.1 branch, 6 commits after n9.1)',
    });
    expect(links[2].url).toBe('https://github.com/BtbN/FFmpeg-Builds');
    expect(links[2].note).toBe('(tag autobuild-2026-11-28-13-45)');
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
