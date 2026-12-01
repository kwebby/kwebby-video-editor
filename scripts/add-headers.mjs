/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
// Adds the Kwebby / Ramanpal Singh credit header to every source file that doesn't have one yet.
//   npm run headers          add missing headers
//   npm run headers:check    list files without one (exit code 1)
// Skipped on purpose: JSON (no comments), entitlement plists (codesign rejects comments) and third-party files.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const MARK = 'Ramanpal Singh · https://kwebby.com/';
const LINES = [`Video Editor and Encoder by Kwebby · ${MARK}`, '© 2026 Kwebby · Ramanpal Singh. All rights reserved.'];

const block = `/*\n${LINES.map((l) => ` * ${l}`).join('\n')}\n */\n`;
const hash = `${LINES.map((l) => `# ${l}`).join('\n')}\n`;
const semi = `${LINES.map((l) => `; ${l}`).join('\n')}\n`;
const xml = `<!--\n${LINES.map((l) => `  ${l}`).join('\n')}\n-->\n`;
const HEADERS = {
  '.ts': block, '.tsx': block, '.mts': block, '.mjs': block, '.cjs': block, '.css': block,
  '.sh': hash, '.yml': hash, '.ps1': hash, '.nsh': semi, '.html': xml, '.svg': xml,
};

const FOLDERS = ['src', 'tests', 'scripts', 'build'];

function* walk(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, e.name);
    if (e.isDirectory()) yield* walk(path);
    else if (e.isFile() && HEADERS[extname(e.name)]) yield path;
  }
}

const rootFiles = readdirSync(root, { withFileTypes: true })
  .filter((e) => e.isFile() && HEADERS[extname(e.name)])
  .map((e) => join(root, e.name));
const files = [...rootFiles, ...FOLDERS.flatMap((d) => [...walk(join(root, d))])];

// The header must be near the top: a file that only mentions the credit (like this one) still needs its own.
const missing = files.filter((f) => !readFileSync(f, 'utf8').slice(0, 400).includes(LINES[0]));

if (process.argv.includes('--check')) {
  for (const f of missing) console.log(`no header: ${relative(root, f)}`);
  console.log(`${files.length - missing.length}/${files.length} source files have the credit header`);
  process.exit(missing.length ? 1 : 0);
}

for (const f of missing) {
  const text = readFileSync(f, 'utf8');
  // A shebang, doctype or XML declaration has to stay on the first line.
  const first = /^(?:#!.*|<!doctype[^>]*>|<\?xml[^>]*\?>)\r?\n/i.exec(text)?.[0] ?? '';
  writeFileSync(f, first + HEADERS[extname(f)] + text.slice(first.length));
}
console.log(`added the credit header to ${missing.length} of ${files.length} source files`);
