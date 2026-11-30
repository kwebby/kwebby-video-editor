/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
/**
 * electron-builder afterSign hook: notarize the signed .app and staple the ticket to it, before it goes into the DMG,
 * so the app opens without a network check after it is copied to /Applications.
 */
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { enabled, run, submit, staple } = require('./notary.cjs');

exports.default = async function notarizeApp(context) {
  if (context.electronPlatformName !== 'darwin') return;
  if (!enabled()) {
    console.log('[notarize] app notarization skipped (SKIP_NOTARIZE=1 or not on macOS)');
    return;
  }
  const appName = `${context.packager.appInfo.productFilename}.app`;
  const appPath = join(context.appOutDir, appName);
  const label = `${appName} (${context.arch === 1 ? 'x64' : context.arch === 3 ? 'arm64' : `arch ${context.arch}`})`;
  const dir = mkdtempSync(join(tmpdir(), 'notarize-'));
  try {
    const zip = join(dir, 'app.zip');
    run('ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', appPath, zip]);
    submit(zip, label);
    staple(appPath, label);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};
