/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
/**
 * Apple notarization helpers for the electron-builder hooks (notarize-app.cjs, notarize-dmg.cjs).
 *
 * Credentials come from a notarytool Keychain profile, never from files in the repo:
 *   xcrun notarytool store-credentials <profile> --apple-id <email> --team-id <TEAM>
 * NOTARY_PROFILE picks the profile (default "ranknest", the Kwebby team profile on the release Mac).
 * SKIP_NOTARIZE=1 turns notarization off for a quick local build.
 */
const { spawnSync } = require('node:child_process');

const PROFILE = process.env.NOTARY_PROFILE || 'ranknest';

function enabled() {
  return process.platform === 'darwin' && process.env.SKIP_NOTARIZE !== '1';
}

/** Run a command; return stdout+stderr, throw with both on a non-zero exit. */
function run(cmd, args) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const out = `${r.stdout || ''}${r.stderr || ''}`;
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed (${r.status}):\n${out}`);
  return out;
}

/** Submit a .zip/.dmg/.pkg, wait for Apple's verdict and throw (with the log) unless it is Accepted. */
function submit(file, label) {
  console.log(`[notarize] submitting ${label} (profile "${PROFILE}") — this usually takes 1-5 minutes`);
  const r = spawnSync(
    'xcrun',
    ['notarytool', 'submit', file, '--keychain-profile', PROFILE, '--wait', '--output-format', 'json'],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  );
  const text = `${r.stdout || ''}`;
  let result = null;
  // notarytool prints one JSON object on stdout; progress lines go to stderr.
  const start = text.indexOf('{');
  if (start >= 0) {
    try {
      result = JSON.parse(text.slice(start));
    } catch {
      result = null;
    }
  }
  if (!result || result.status !== 'Accepted') {
    let log = '';
    if (result && result.id) {
      try {
        log = run('xcrun', ['notarytool', 'log', result.id, '--keychain-profile', PROFILE]);
      } catch (e) {
        log = String(e);
      }
    }
    throw new Error(
      `[notarize] ${label}: status ${result ? result.status : 'unknown'}\n${text}\n${r.stderr || ''}\n${log}`,
    );
  }
  console.log(`[notarize] ✓ ${label} accepted (submission ${result.id})`);
  return result;
}

function staple(target, label) {
  run('xcrun', ['stapler', 'staple', target]);
  run('xcrun', ['stapler', 'validate', target]);
  console.log(`[notarize] ✓ ${label} stapled`);
}

module.exports = { PROFILE, enabled, run, submit, staple };
