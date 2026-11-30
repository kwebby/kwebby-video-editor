/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { expect, it } from 'vitest';

it('every source file has the Kwebby / Ramanpal Singh header (fix with `npm run headers`)', () => {
  const out = execFileSync(process.execPath, [join(__dirname, '..', 'scripts', 'add-headers.mjs'), '--check'], { encoding: 'utf8' });
  expect(out).toMatch(/^(\d+)\/\1 source files have the credit header$/m);
});
