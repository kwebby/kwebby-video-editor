/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
/**
 * electron-builder afterAllArtifactBuild hook: notarize and staple every DMG. electron-builder never submits the disk
 * image itself, and the DMG is the first thing a user opens, so Gatekeeper checks it before the app inside.
 * Stapling changes the DMG's bytes, so any .blockmap written earlier no longer matches (none are used: publish is off).
 */
const { basename } = require('node:path');
const { enabled, run, submit, staple } = require('./notary.cjs');

exports.default = async function notarizeDmgs(buildResult) {
  const dmgs = (buildResult.artifactPaths || []).filter((p) => p.endsWith('.dmg'));
  if (!dmgs.length) return [];
  if (!enabled()) {
    console.log('[notarize] DMG notarization skipped (SKIP_NOTARIZE=1 or not on macOS)');
    return [];
  }
  for (const dmg of dmgs) {
    const label = basename(dmg);
    submit(dmg, label);
    staple(dmg, label);
    const verdict = run('spctl', ['-a', '-t', 'open', '--context', 'context:primary-signature', '-vv', dmg]);
    console.log(`[notarize] ${label}: ${verdict.trim().replace(/\n/g, ' | ')}`);
  }
  return [];
};
