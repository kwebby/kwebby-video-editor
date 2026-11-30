/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
// App icon "Pixel Play": a play button resolving out of encoded pixel blocks on the Kwebby blue-violet gradient.
// Writes two 1024×1024 SVG sources:
//   icon-mac.svg — macOS grid: 824 px continuous-corner tile, 100 px margin, soft drop shadow
//   icon-win.svg — Windows: near full-bleed tile (32 px margin), no shadow
// Usage: node scripts/icons/make-icon.mjs <out-dir>   (scripts/icons/build-icons.sh renders and packs them)
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const out = process.argv[2] ?? 'build/icon-src';
mkdirSync(out, { recursive: true });

/** Continuous-corner rounded rectangle (the curve Apple uses for app icons; PaintCode's iOS 7 path). */
function continuousRect(x, y, w, h, radius) {
  const r = Math.min(radius, Math.min(w, h) / 2 / 1.52866483);
  const f = (n) => n.toFixed(2);
  const TL = (a, b) => `${f(x + a * r)},${f(y + b * r)}`;
  const TR = (a, b) => `${f(x + w - a * r)},${f(y + b * r)}`;
  const BR = (a, b) => `${f(x + w - a * r)},${f(y + h - b * r)}`;
  const BL = (a, b) => `${f(x + a * r)},${f(y + h - b * r)}`;
  const corner = (P, swap) => {
    const q = (a, b) => (swap ? P(b, a) : P(a, b));
    return [
      `C${q(1.08849323, 0)} ${q(0.86840689, 0)} ${q(0.66993427, 0.065496)}`,
      `L${q(0.63149399, 0.074911)}`,
      `C${q(0.37282392, 0.16905899)} ${q(0.16906013, 0.37282401)} ${q(0.07491176, 0.63149399)}`,
      `C${q(0, 0.86840701)} ${q(0, 1.08849299)} ${q(0, 1.52866483)}`,
    ].join('');
  };
  return [
    `M${TL(1.52866483, 0)}L${TR(1.52866483, 0)}`,
    corner(TR, false),
    `L${BR(0, 1.52866483)}`,
    corner(BR, true),
    `L${BL(1.52866483, 0)}`,
    corner(BL, false),
    `L${TL(0, 1.52866483)}`,
    corner(TL, true),
    'Z',
  ].join('');
}

// Pixel blocks left of the play button: [column (0 = nearest), row, size, opacity]
const CELLS = [
  ...[0, 2, 3, 4, 6].map((r) => [0, r, 50, 0.9]),
  ...[1, 2, 4, 5].map((r) => [1, r, 40, 0.6]),
  ...[0, 3, 5].map((r) => [2, r, 30, 0.36]),
];
const pixels = CELLS.map(([c, r, s, o]) => {
  const cx = 342 - c * 62 + 25;
  const cy = 300 + r * 62 + 25;
  return `<rect x="${cx - s / 2}" y="${cy - s / 2}" width="${s}" height="${s}" rx="${Math.round(s / 6)}" fill="#fff" fill-opacity="${o}"/>`;
}).join('\n      ');

/** The artwork is drawn on the macOS grid (tile 100..924); `scale` enlarges it about the centre for other tiles. */
function icon({ tile, scale, shadow }) {
  const artwork = `<g transform="translate(512 512) scale(${scale}) translate(-512 -512)">
    <g filter="url(#glyph)">
      ${pixels}
      <polygon points="432,316 432,708 760,512" fill="#fff" stroke="#fff" stroke-width="44" stroke-linejoin="round"/>
    </g>
  </g>`;
  return `<!--
  Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
  © 2026 Kwebby · Ramanpal Singh. All rights reserved.
-->
<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  <defs>
    <filter id="shadow" x="-10%" y="-10%" width="120%" height="125%">
      <feDropShadow dx="0" dy="10" stdDeviation="10" flood-color="#000" flood-opacity="0.30"/>
    </filter>
    <filter id="glyph" x="-20%" y="-20%" width="140%" height="140%">
      <feDropShadow dx="0" dy="10" stdDeviation="14" flood-color="#1b0f5c" flood-opacity="0.35"/>
    </filter>
    <clipPath id="tile"><path d="${tile}"/></clipPath>
    <linearGradient id="bg" x1="0.1" y1="0" x2="0.9" y2="1">
      <stop offset="0" stop-color="#3f9dff"/>
      <stop offset="0.55" stop-color="#6460ff"/>
      <stop offset="1" stop-color="#8a4dff"/>
    </linearGradient>
    <radialGradient id="glow" cx="0.28" cy="0.18" r="0.75">
      <stop offset="0" stop-color="#fff" stop-opacity="0.28"/>
      <stop offset="1" stop-color="#fff" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <path d="${tile}" fill="url(#bg)"${shadow ? ' filter="url(#shadow)"' : ''}/>
  <g clip-path="url(#tile)">
    <rect x="0" y="0" width="1024" height="1024" fill="url(#glow)"/>
    ${artwork}
  </g>
  <path d="${tile}" fill="none" stroke="rgba(255,255,255,0.18)" stroke-width="3"/>
</svg>
`;
}

writeFileSync(join(out, 'icon-mac.svg'), icon({ tile: continuousRect(100, 100, 824, 824, 185.4), scale: 1, shadow: true }));
writeFileSync(join(out, 'icon-win.svg'), icon({ tile: continuousRect(32, 32, 960, 960, 216), scale: 960 / 824, shadow: false }));
console.log(`wrote icon-mac.svg and icon-win.svg to ${out}`);
