/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
/** Project files opened from Explorer or Finder (double-click or "Open with"). */
import nodePath from 'node:path';
import { LEGACY_PROJECT_EXTS, PROJECT_EXT } from '../shared/brand';

const EXTENSIONS = [PROJECT_EXT, ...LEGACY_PROJECT_EXTS].map((e) => `.${e}`);

/** The last project file in a list of command-line arguments, as an absolute path (null when there is none). */
export function projectFileIn(args: readonly unknown[], cwd: string, path: typeof nodePath = nodePath): string | null {
  const file = args.findLast((a): a is string => typeof a === 'string' && !a.startsWith('-') && EXTENSIONS.includes(path.extname(a).toLowerCase()));
  return file ? path.resolve(cwd, file) : null;
}
