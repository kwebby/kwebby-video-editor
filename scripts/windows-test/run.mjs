/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
// Installs the app on Windows and uses it like a person would (see README.md in this folder).
//   node scripts/windows-test/run.mjs <installer.exe> <results folder>
// On other systems, APP_BIN (and APP_ARGS) start an app that is already built, and only the steps inside the app run:
//   APP_BIN=<Electron> APP_ARGS=. node scripts/windows-test/run.mjs - <results folder>
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve as absolute } from 'node:path';
import { fileURLToPath } from 'node:url';

const WIN = process.platform === 'win32';
const NAME = 'Video Editor and Encoder by Kwebby';
const PORT = 9333;
const here = dirname(fileURLToPath(import.meta.url));
if (process.argv.length !== 4) throw new Error('usage: run.mjs <installer.exe> <results folder>');
const [installer, out] = process.argv.slice(2).map((path) => absolute(path));
mkdirSync(out, { recursive: true });

const installDir = WIN ? join(process.env.LOCALAPPDATA, 'Programs', NAME) : '';
const exeName = `${NAME}.exe`;
const appBin = WIN ? join(installDir, exeName) : process.env.APP_BIN;
const appArgs = process.env.APP_ARGS ? process.env.APP_ARGS.split(' ') : [];

// Awkward folder names on purpose: Windows user names can have spaces, accents and apostrophes.
const work = join(realpathSync.native(mkdtempSync(join(tmpdir(), 'kwebby-test-'))), "O'Brien tëst 50% #1");
const temp = join(work, 'Temp');
const projects = join(work, 'Projects & more');
for (const dir of [temp, projects]) mkdirSync(dir, { recursive: true });

/* ------------------------------------------------------------- reporting */

const results = [];
let shots = 0;
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50);
const picture = (name) => join(out, `${String(++shots).padStart(2, '0')}-${slug(name)}.png`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function check(ok, message) {
  if (!ok) throw new Error(message);
}

/** Run one check. A failure is recorded with a screenshot, and the next check still runs. */
async function step(name, fn) {
  const started = Date.now();
  let ok = true;
  let detail = '';
  try {
    detail = String((await fn()) ?? '');
  } catch (err) {
    ok = false;
    detail = err instanceof Error ? err.message : String(err);
    await screenshot(`failed ${name}`).catch(() => undefined);
  }
  results.push({ name, ok, detail, seconds: Math.round((Date.now() - started) / 100) / 10 });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` - ${detail}` : ''}`);
  return ok;
}

/** Keep trying until `fn` returns something truthy. */
async function until(fn, what, ms = 20_000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try {
      const value = await fn();
      if (value) return value;
      last = undefined;
    } catch (err) {
      last = err;
    }
    await sleep(250);
  }
  throw new Error(`Timed out waiting for ${what}${last ? ` (${last.message})` : ''}`);
}

/* ------------------------------------------------------- Windows desktop */

function native(action, ...args) {
  const named = args.flatMap((value, i) => [`-${'ABC'[i]}`, String(value)]);
  const text = execFileSync(
    'powershell.exe',
    ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(here, 'native.ps1'), '-Action', action, ...named],
    { encoding: 'utf8', timeout: 300_000, maxBuffer: 32 * 1024 * 1024 },
  );
  return text.trim() ? JSON.parse(text) : null;
}

/** Windows PowerShell sometimes wraps a list as { value, Count }. */
const list = (value) => (Array.isArray(value) ? value : (value?.value ?? (value ? [value] : [])));
const windows = () => list(native('windows'));
const copies = () => list(native('processes', exeName));
/** The app's own process; its helper processes have --type=. */
const mainCopies = () => copies().filter((p) => !/--type=/.test(p.command ?? ''));
const appWindow = (title = NAME) => windows().find((w) => /^Chrome_WidgetWin/.test(w.Class) && w.Title.includes(NAME) && w.Title.includes(title));

async function dialogWindow(match, ms = 20_000) {
  const ids = new Set(copies().map((p) => p.id));
  return until(() => windows().find((w) => w.Class === '#32770' && ids.has(w.ProcessId) && (!match || w.Title.includes(match))), `a "${match ?? 'message'}" window`, ms);
}

const type = (text) => native('keys', text, exeName);

/** Bring one of the app's windows to the front, clicking its title bar if Windows won't focus it. */
async function focusWindow(handle) {
  const w = windows().find((x) => x.Handle === handle);
  check(w, 'The window to focus has closed');
  if (native('focus', handle).focused) return;
  native('click', w.Left + 200, w.Top + 16, exeName);
  await sleep(500);
}

/**
 * Send clicks or keys to one of the app's windows. Another program's window can open at any time and take the focus.
 * native.ps1 then refuses to send anything, so it's safe to focus the app's window and start again.
 */
async function sendTo(handle, action) {
  for (let attempt = 1; ; attempt++) {
    try {
      await focusWindow(handle);
      return await action();
    } catch (err) {
      const reason = /The \w+ would go to .*?(?=\r|\n|$)|No menu window appeared/.exec(err.message)?.[0];
      if (attempt === 6 || !reason) throw err;
      console.log(`      trying again: ${reason}`);
      await sleep(2000);
    }
  }
}

/** Type a path in an open, save or folder window, and confirm it. */
async function chooseFile(title, path, folder = false) {
  const { Handle } = await dialogWindow(title);
  await sleep(1200);
  await sendTo(Handle, () => {
    native('paste', path, exeName);
    native('screenshot', picture(title));
    type('{ENTER}');
  });
  if (folder) {
    // The first Enter opens the folder; the second one chooses it.
    await sleep(1500);
    await sendTo(Handle, () => {
      native('screenshot', picture(title));
      type('{ENTER}');
    });
  }
  await until(() => !windows().some((w) => w.Handle === Handle), `the "${title}" window to close`);
}

const sendToApp = async (action) => sendTo((await until(() => appWindow(), 'the app window')).Handle, action);
const keys = (text) => sendToApp(() => type(text));

/** Real mouse click at a point in the page. */
async function clickScreen({ x, y }) {
  const w = await js('({ x: screenX, y: screenY, border: (outerWidth - innerWidth) / 2, extra: outerHeight - innerHeight, scale: devicePixelRatio })');
  const left = w.x + w.border + x;
  const top = w.y + Math.max(0, w.extra - w.border) + y;
  native('click', Math.round(left * w.scale), Math.round(top * w.scale), exeName);
}

async function screenshot(name) {
  if (WIN) native('screenshot', picture(name));
  if (app) await pageShot(name);
}

/* ------------------------------------------------------------ inside app */

let app = null;
const problems = [];
process.on('exit', () => app?.child.kill());

async function launch(args = []) {
  const busy = await fetch(`http://127.0.0.1:${PORT}/json/version`).then(() => true, () => false);
  check(!busy, `Another app is using port ${PORT}`);
  const env = { ...process.env, TEMP: temp, TMP: temp, TMPDIR: temp };
  const child = spawn(appBin, [...appArgs, `--remote-debugging-port=${PORT}`, ...args], { env, stdio: 'ignore' });
  const closed = new Promise((resolve) => child.once('exit', (code) => resolve(code)));
  const target = await until(
    async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find((t) => t.type === 'page'),
    'the app to start',
    60_000,
  );
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = () => reject(new Error('Could not connect to the app'));
  });
  const waiting = new Map();
  let id = 0;
  const session = { child, closed, running: true };
  socket.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.id) {
      const { resolve, reject } = waiting.get(message.id);
      waiting.delete(message.id);
      if (message.error) reject(new Error(message.error.message));
      else resolve(message.result);
    } else if (message.method === 'Runtime.exceptionThrown') {
      const d = message.params.exceptionDetails;
      problems.push(d.exception?.description ?? d.text);
    } else if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') {
      problems.push(message.params.args.map((a) => a.value ?? a.description).join(' '));
    } else if (message.method === 'Log.entryAdded' && message.params.entry.level === 'error') {
      problems.push(`${message.params.entry.text} ${message.params.entry.url ?? ''}`);
    }
  };
  const fail = () => {
    session.running = false;
    for (const { reject } of waiting.values()) reject(new Error('The app closed'));
    waiting.clear();
  };
  socket.onclose = fail;
  session.send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      if (!session.running) return reject(new Error('The app is not running'));
      waiting.set(++id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params }));
    });
  app = session;
  for (const domain of ['Runtime', 'Log', 'Page']) await session.send(`${domain}.enable`);
  await until(() => js("!!document.querySelector('.topbar-tab')"), 'the app to load', 60_000);
  return session;
}

/** Wait for the app to quit completely. */
async function waitForQuit(session = app, ms = 20_000) {
  const code = await Promise.race([session.closed, sleep(ms).then(() => 'timeout')]);
  check(code !== 'timeout', 'The app did not quit');
  if (app === session) app = null;
  if (WIN) await until(() => copies().length === 0, 'all app processes to end');
}

async function closeApp() {
  if (WIN) native('close', (await until(() => appWindow(), 'the app window')).Handle);
  else await app.send('Browser.close').catch(() => app.child.kill());
  await waitForQuit();
}

async function js(expression) {
  const r = await app.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result.value;
}

const q = JSON.stringify;
const element = (selector, text) =>
  `[...document.querySelectorAll(${q(selector)})].find((e) => e.getClientRects().length && (e.textContent + ' ' + (e.title ?? '')).includes(${q(text ?? '')}))`;

/** The middle of an element that can be used now. */
function point(selector, text) {
  return until(
    () =>
      js(`(() => {
        const e = ${element(selector, text)};
        if (!e || e.disabled) return null;
        e.scrollIntoView({ block: 'nearest' });
        const r = e.getBoundingClientRect();
        return { x: r.x + r.width / 2, y: r.y + r.height / 2, left: r.left, bottom: r.bottom };
      })()`),
    `${selector}${text ? ` "${text}"` : ''}`,
  );
}

async function click(selector, text, times = 1) {
  const { x, y } = await point(selector, text);
  await app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  for (let clickCount = 1; clickCount <= times; clickCount++) {
    for (const type of ['mousePressed', 'mouseReleased']) await app.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount });
  }
}

/** Press a key inside the page. `modifiers`: 2 = Ctrl, 8 = Shift. */
async function press(key, code, keyCode, modifiers = 0) {
  for (const type of ['keyDown', 'keyUp']) {
    const text = type === 'keyDown' && key.length === 1 && !modifiers ? { text: key } : {};
    await app.send('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: keyCode, modifiers, ...text });
  }
}

/** Drop files from outside the app, as from Explorer. */
async function drop(selector, files) {
  const { x, y } = await point(selector);
  const data = { items: [], files, dragOperationsMask: 1 };
  for (const type of ['dragEnter', 'dragOver', 'drop']) await app.send('Input.dispatchDragEvent', { type, x, y, data });
}

const select = (selector, value) =>
  js(`(() => {
    const e = document.querySelector(${q(selector)});
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(e, ${q(value)});
    e.dispatchEvent(new Event('change', { bubbles: true }));
    return e.value;
  })()`);

async function pageShot(name) {
  const { data } = await app.send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(picture(`${name} (app)`), Buffer.from(data, 'base64'));
}

const tab = (label) => click('.topbar-tab', label);
const activeTab = () => js("document.querySelector('.topbar-tab.active')?.textContent.trim()");

/** Start work with `start`, and return its finished jobs. */
async function jobsFrom(start, ms = 180_000) {
  const before = new Set((await js('window.api.listJobs()')).map((j) => j.id));
  await start();
  return until(
    async () => {
      const jobs = (await js('window.api.listJobs()')).filter((j) => !before.has(j.id));
      return jobs.length > 0 && jobs.every((j) => !['queued', 'running'].includes(j.status)) && jobs;
    },
    'the work to finish',
    ms,
  );
}

const failures = (jobs) =>
  jobs.filter((j) => j.status !== 'done').map((j) => `${j.label}: ${j.error ?? j.status} ${(j.logTail ?? '').split('\n').slice(-3).join(' | ')}`);

let engine = null;
const ffmpeg = (...args) => execFileSync(engine.ffmpegPath, ['-hide_banner', '-nostdin', '-y', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

function probe(file) {
  const text = execFileSync(engine.ffprobePath, ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file], { encoding: 'utf8' });
  const info = JSON.parse(text);
  return { text, codecs: info.streams.map((s) => s.codec_name).join('+'), duration: Number(info.format.duration), format: info.format.format_name };
}

/** Check that a file was made, can be read, has the right length, and has no credit in its details. */
function checkMedia(file, seconds) {
  check(existsSync(file) && statSync(file).size > 0, `${basename(file)} is missing or empty`);
  const info = probe(file);
  check(Math.abs(info.duration - seconds) < 0.35, `${basename(file)} is ${info.duration} s long, not ${seconds} s`);
  check(!/kwebby|ramanpal/i.test(info.text.replaceAll(JSON.stringify(file), '')), `${basename(file)} has the credit in its details`);
  return info.codecs;
}

/* ================================================================ checks */

const before = WIN ? native('installed', NAME) : null;

if (WIN) {
  console.log(`Test folder: ${work}`);
  await step('Screen can be set to 1920x1080', () => {
    const { result } = native('resolution', 1920, 1080);
    check(result === 'ok', result);
  });

  /* ---------------------------------------------------------- install */

  await step('The PC starts without the app', () => {
    check(!existsSync(appBin), `${appBin} is already there`);
    check(list(before.entries).length === 0 && !before.fileType, 'Windows already has entries for the app');
  });

  await step('The installer works, page by page', async () => {
    spawn(installer, [], { detached: true, stdio: 'ignore' }).unref();
    const { pages, finished } = native('wizard', `${NAME} Setup`, out, 'installer');
    writeFileSync(join(out, 'installer-pages.json'), JSON.stringify(pages, null, 2));
    check(finished, 'The installer did not finish in 4 minutes');
    const text = JSON.stringify(list(pages));
    check(list(pages).length >= 3, `Only ${list(pages).length} pages were shown`);
    check(text.includes('kwebby.com · Ramanpal Singh'), 'The credit line is missing or garbled');
    check(existsSync(appBin), `${appBin} was not installed`);
    return list(pages).map((p) => p.pressed).join(' > ');
  });

  await step("The installer's last page opens the app", async () => {
    const w = await until(() => appWindow(), 'the app to open', 60_000);
    await sleep(6000);
    native('screenshot', picture('first start'));
    native('close', w.Handle);
    await until(() => copies().length === 0, 'the app to quit', 30_000);
    return w.Title;
  });

  await step('Files, shortcuts and file type are set up', () => {
    const files = readdirSync(installDir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile());
    const sums = files
      .map((e) => join(e.parentPath, e.name))
      .map((f) => `${createHash('sha256').update(readFileSync(f)).digest('hex')}  ${relative(installDir, f).replaceAll('\\', '/')}`)
      .sort((a, b) => a.slice(66).localeCompare(b.slice(66)));
    writeFileSync(join(out, 'installed-files.txt'), `${sums.join('\n')}\n`);
    const info = native('installed', NAME);
    writeFileSync(join(out, 'installed.json'), JSON.stringify(info, null, 2));
    check(info.fileType === 'Video Editor Project', `.veproj is set to "${info.fileType}"`);
    check(info.command === `"${appBin}" "%1"`, `.veproj opens with: ${info.command}`);
    check(list(info.entries).length === 1, `${list(info.entries).length} entries in Installed apps`);
    const shortcuts = list(info.shortcuts);
    check(shortcuts.length === 2, `${shortcuts.length} shortcuts instead of 2`);
    for (const s of shortcuts) {
      check(s.target.toLowerCase() === appBin.toLowerCase(), `${s.file} opens ${s.target}`);
      check(s.appId === 'com.kwebby.videoeditor', `${s.file} has the app ID "${s.appId}"`);
    }
    const entry = list(info.entries)[0];
    return `${sums.length} files; ${entry.name} ${entry.version} by ${entry.publisher}`;
  });

  /* ----------------------------------------------------- small screen */

  await step('The window fits a small screen (1280x720)', async () => {
    const { result } = native('resolution', 1280, 720);
    check(result === 'ok', result);
    try {
      await launch();
      const screen = native('screen');
      const w = await until(() => appWindow(), 'the app window');
      await sleep(1500);
      await screenshot('small screen');
      await tab('Edit');
      await sleep(1000);
      await screenshot('small screen editor');
      const size = `window ${w.Left},${w.Top} to ${w.Right},${w.Bottom}; space ${screen.workLeft},${screen.workTop} to ${screen.workRight},${screen.workBottom}`;
      // Windows adds up to 8 invisible pixels around a window for resizing.
      check(w.Left >= screen.workLeft - 8 && w.Top >= screen.workTop - 8 && w.Right <= screen.workRight + 8 && w.Bottom <= screen.workBottom + 8, size);
      return size;
    } finally {
      if (app) await closeApp();
      native('resolution', 1920, 1080);
    }
  });
}

/* ------------------------------------------------------------- home page */

await step('The app starts and uses its own FFmpeg', async () => {
  await launch();
  engine = await js('window.api.ffmpegInfo()');
  await tab('Home');
  await until(() => js("document.querySelector('.engine-version')?.textContent"), 'the Engine card');
  await screenshot('home');
  if (WIN) {
    check(engine.source === 'bundled', `FFmpeg is ${engine.source}: ${engine.ffmpegPath}`);
    check(engine.ffmpegPath.startsWith(installDir), engine.ffmpegPath);
    check((await js('window.api.platform')) === 'win32', 'The app does not know it is on Windows');
  }
  return `FFmpeg ${engine.version}; ${engine.encoders.length} encoders; hardware: ${engine.hwEncoders.join(', ') || 'none'}`;
});
if (!engine) {
  await finish();
  process.exit(1);
}

// A clip with a name that needs careful quoting, and a separate audio file.
const SECONDS = 2;
const clip = join(work, "Clip & friend's (1) 100% #2 ünï.mp4");
const tone = join(work, 'Töne [1].wav');
ffmpeg('-f', 'lavfi', '-i', `testsrc2=size=640x360:rate=30:duration=${SECONDS}`, '-f', 'lavfi', '-i', `sine=frequency=440:sample_rate=48000:duration=${SECONDS}`,
  '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ac', '2', clip);
ffmpeg('-f', 'lavfi', '-i', `sine=frequency=880:sample_rate=48000:duration=${SECONDS}`, tone);

/** Click Menu, open Help and choose an item (0 = the first). If another window takes the focus, the menu closes. */
function chooseHelpItem(index, pictures = false) {
  return sendToApp(async () => {
    const known = new Set(windows().map((w) => w.Handle));
    await clickScreen(await point('.topbar-menu'));
    await sleep(1000);
    const menu = windows().find((w) => !known.has(w.Handle) && copies().some((p) => p.id === w.ProcessId));
    if (pictures) await screenshot('menu');
    check(menu, 'No menu window appeared');
    type('{DOWN 5}{RIGHT}'); // File, Edit, View, Window, Help
    await sleep(600);
    if (pictures) native('screenshot', picture('help menu'));
    type(`{DOWN ${index}}{ENTER}`);
    return menu;
  });
}

if (WIN) {
  await step('The Menu button opens the Windows menu, and its items work', async () => {
    // Help's items are Hire us, Visit, Open-Source Licences and About.
    const menu = await chooseHelpItem(2, true);
    await until(() => js("!!document.querySelector('#lic-ffmpeg')"), 'the Licences window');
    await sleep(500);
    await screenshot('licences');
    await press('Escape', 'Escape', 27);
    await until(() => js("!document.querySelector('#lic-ffmpeg')"), 'the Licences window to close');
    return `menu at ${menu.Left},${menu.Top}, ${menu.Right - menu.Left}x${menu.Bottom - menu.Top}`;
  });

  await step('Help > About opens', async () => {
    await chooseHelpItem(3);
    const about = await dialogWindow(NAME, 10_000);
    await sleep(500);
    native('screenshot', picture('about'));
    native('close', about.Handle);
    await until(() => !windows().some((w) => w.Handle === about.Handle), 'the About window to close');
    return about.Title;
  });

  await step('Keyboard shortcuts change pages', async () => {
    const seen = [];
    for (const [key, label] of [['^2', 'Convert'], ['^3', 'Encode'], ['^4', 'Edit'], ['^1', 'Home']]) {
      await keys(key);
      await until(async () => (await activeTab()) === label, `${label} after ${key}`, 5000);
      seen.push(label);
    }
    return seen.join(', ');
  });
}

/* ------------------------------------------------------ convert, encode */

await step('Every conversion works', async () => {
  await tab('Convert');
  await drop('.conv', [clip]);
  await until(() => js("document.querySelector('.cv-row.ready')?.textContent"), 'the dropped clip');
  const formats = await js("[...document.querySelectorAll('.cv-fmt')].map((e) => e.querySelector('.cv-fmt-name').textContent)");
  const made = [];
  const failed = [];
  for (const [i, format] of formats.entries()) {
    await js(`document.querySelectorAll('.cv-fmt')[${i}].click()`);
    const [job] = await jobsFrom(() => click('.cv-foot .btn.primary', 'Convert'));
    if (job.status !== 'done') failed.push(...failures([job]));
    else {
      const codecs = job.output.endsWith('.gif') ? probe(job.output).codecs : checkMedia(job.output, SECONDS);
      made.push(`${format} (${codecs})`);
    }
    if (format === 'WebM') await screenshot('convert webm');
  }
  check(!failed.length, failed.join('; '));
  return made.join(', ');
});

await step('Every encode preset works', async () => {
  await tab('Encode');
  await drop('.enc', [clip]);
  await until(() => js("!!document.querySelector('.encsrc-row.ready') && !!document.querySelector('.es-preset select')"), 'the dropped clip');
  const presets = await js("[...document.querySelectorAll('.es-preset option')].map((o) => o.value)");
  const failed = [];
  const made = [];
  for (const preset of presets) {
    await select('.es-preset select', preset);
    const jobs = await jobsFrom(() => click('.enc-sources-foot .btn.primary', 'Start queue'));
    const bad = failures(jobs);
    if (bad.length) failed.push(`${preset}: ${bad.join(' ')}`);
    else made.push(`${preset} (${preset === 'gif' ? probe(jobs[0].output).codecs : checkMedia(jobs[0].output, SECONDS)})`);
    if (preset === 'vp9') await screenshot('encode vp9');
  }
  check(!failed.length, failed.join('; '));
  return made.join(', ');
});

await step('Two-pass encoding works with an apostrophe in the temp folder', async () => {
  const done = [];
  for (const preset of ['h264', 'hevc', 'vp9']) {
    await select('.es-preset select', preset);
    await click('.es-group .cf-seg button', 'Bitrate');
    await js("[...document.querySelectorAll('.es-group label')].find((l) => l.textContent.includes('Two-pass')).querySelector('input').click()");
    const jobs = await jobsFrom(() => click('.enc-sources-foot .btn.primary', 'Start queue'));
    const bad = failures(jobs);
    check(!bad.length, bad.join(' '));
    check(jobs.length === 2, `${preset} ran ${jobs.length} pass(es)`);
    done.push(`${preset} (${checkMedia(jobs[0].output, SECONDS)})`);
  }
  await screenshot('two-pass');
  return done.join(', ');
});

await step('Hardware encoders that the app offers really work', async () => {
  if (!engine.hwEncoders.length) return 'none on this PC';
  const tested = [];
  for (const encoder of engine.hwEncoders) {
    const file = join(work, `${encoder}.mov`);
    ffmpeg('-i', clip, '-c:v', encoder, '-an', file);
    tested.push(`${encoder} (${checkMedia(file, SECONDS)})`);
  }
  return tested.join(', ');
});

/* ---------------------------------------------------------------- editor */

async function newProject(name) {
  await tab('Home');
  await click('.start-card', 'New');
  await until(() => js("document.activeElement?.closest('.np-modal') && true"), 'the New Project window');
  await js("document.querySelector('.np-modal input.input').select()");
  await app.send('Input.insertText', { text: name });
  await click('.np-modal .modal-footer .btn.primary', 'Create');
  await until(async () => (await js("document.querySelector('.topbar-title')?.textContent")).includes(name), `project ${name}`);
  await click('.panel-tab', 'Project:');
}

const clipsOnTimeline = () => js("document.querySelectorAll('[data-clip-id]').length");

await step('Editing: import, put a clip on the timeline and play it', async () => {
  await newProject('Project A');
  await drop('.pp-root', [clip]);
  await until(() => js(`!!${element('.pp-tile, .pp-row', basename(clip))}`), 'the clip in the Project panel');
  if (WIN) {
    await keys('^i');
    await chooseFile('Import', tone);
    await until(() => js(`!!${element('.pp-tile, .pp-row', basename(tone))}`), 'the audio file in the Project panel');
  }
  await click('.pp-tile, .pp-row', basename(clip), 2);
  await until(() => js("[...document.querySelectorAll('video')].some((v) => v.readyState >= 2 && v.videoWidth === 640)"), 'the Source monitor to show the clip');
  await press('.', 'Period', 190);
  await until(async () => (await clipsOnTimeline()) >= 2, 'video and audio on the timeline');
  // Play the clip in the Source monitor, then the edited sequence in the Program monitor.
  const times = () => js("[...document.querySelectorAll('.mon-tc')].map((e) => e.textContent || e.value)");
  const played = [];
  for (const [i, monitor] of ['Source', 'Program'].entries()) {
    await click('.panel-tab', `${monitor}:`);
    await press('Home', 'Home', 36);
    const start = (await times())[i];
    await press(' ', 'Space', 32);
    await sleep(900);
    await press(' ', 'Space', 32);
    const end = (await times())[i];
    check(start !== end, `The ${monitor} monitor stayed at ${start}`);
    played.push(`${monitor} from ${start} to ${end}`);
  }
  await screenshot('editor');
  const errors = await js("[...document.querySelectorAll('video, audio')].map((v) => v.error?.message).filter(Boolean)");
  check(!errors.length, errors.join('; '));
  return `${await clipsOnTimeline()} timeline clips; played ${played.join(', ')}`;
});

if (WIN) {
  await step('Ctrl+S saves the project with the Windows save window', async () => {
    const file = join(projects, "Project A's ünï.veproj");
    await keys('^s');
    await chooseFile('Save Project', file);
    await until(() => existsSync(file), 'the project file');
    const saved = JSON.parse(readFileSync(file, 'utf8'));
    check(saved.name === 'Project A' || saved.project?.name === 'Project A', `The file is named ${saved.name}`);
    await until(() => js("!document.querySelector('.dirty-dot')"), 'the unsaved mark to go');
    return basename(file);
  });
}

async function exportAs(format, name, reveal = false) {
  await click('.topbar-right .btn.primary', 'Export');
  await point('.export-modal .format-tile');
  if (format) await click('.format-tile .format-label', format);
  await js("document.querySelector('#exp-name').select()");
  await app.send('Input.insertText', { text: name });
  await js(`(() => {
    const box = [...document.querySelectorAll('.export-modal label.check')].find((l) => l.textContent.includes('Show in folder')).querySelector('input');
    if (box.checked !== ${reveal}) box.click();
  })()`);
  const [job] = await jobsFrom(() => click('.export-modal .modal-footer .btn.primary', 'Export'));
  return job;
}

await step('Export makes a clean video and shows it in Explorer', async () => {
  const known = WIN ? new Set(windows().map((w) => w.Handle)) : null;
  const job = await exportAs('H.264', "Clean 'export' 100% #1 ünï", WIN);
  check(job.status === 'done', failures([job]).join(''));
  const codecs = checkMedia(job.output, SECONDS);
  // Compare every frame with the original: a watermark would lower the score.
  let log = '';
  try {
    execFileSync(engine.ffmpegPath, ['-hide_banner', '-nostdin', '-i', job.output, '-i', clip, '-filter_complex',
      '[0:v]scale=640:360:flags=bicubic[a];[a][1:v]ssim=stats_file=-', '-f', 'null', '-'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
      .split('\n').forEach((line) => (log += `${line}\n`));
  } catch (err) {
    throw new Error(`Could not compare the export: ${err.stderr?.slice(-300)}`);
  }
  const scores = [...log.matchAll(/All:([\d.]+)/g)].map((m) => Number(m[1]));
  check(scores.length >= SECONDS * 30 - 1, `Only ${scores.length} frames were compared`);
  const worst = Math.min(...scores);
  check(worst > 0.9, `The worst frame matches the original by only ${worst}`);
  if (WIN) {
    const explorer = await until(() => windows().find((w) => !known.has(w.Handle) && w.Class === 'CabinetWClass'), 'the Explorer window');
    await sleep(1500);
    native('screenshot', picture('show in folder'));
    native('close', explorer.Handle);
  }
  return `${codecs}; ${scores.length} frames compared, worst match ${worst}`;
});

await step('Every export format works, with a title and a transition', async () => {
  // Cut the clip after one second and add the default transition there.
  await click('.panel-tab', 'Program:');
  await press('Home', 'Home', 36);
  for (let i = 0; i < 6; i++) await press('ArrowRight', 'ArrowRight', 39, 8);
  await press('k', 'KeyK', 75, 2);
  await press('d', 'KeyD', 68, 2);
  await until(() => js("document.querySelectorAll('[data-transition-id]').length > 0"), 'a transition on the timeline');
  const clips = await clipsOnTimeline();
  await click('.panel-tab', 'Effects');
  await click('.fx-item', 'Title', 2);
  await until(async () => (await clipsOnTimeline()) === clips + 1, 'a title on the timeline');
  await screenshot('title and transition');
  await click('.topbar-right .btn.primary', 'Export');
  await point('.export-modal .format-tile');
  const formats = await js("[...document.querySelectorAll('.format-tile')].map((e) => ({ label: e.querySelector('.format-label').textContent, off: e.disabled }))");
  await screenshot('export window');
  await press('Escape', 'Escape', 27);
  await until(() => js("!document.querySelector('.export-modal')"), 'the Export window to close');
  const made = [];
  const failed = [];
  for (const { label, off } of formats) {
    if (off) {
      made.push(`${label} (not offered)`);
      continue;
    }
    const job = await exportAs(label, `Export ${slug(label)}`);
    if (job.status !== 'done') failed.push(...failures([job]));
    else made.push(`${label} (${job.output.endsWith('.gif') ? probe(job.output).codecs : checkMedia(job.output, job.duration)})`);
  }
  check(!failed.length, failed.join('; '));
  return made.join(', ');
});

/* ------------------------------------------------- projects on Windows */

const projectA = join(projects, "Project A's ünï.veproj");
const projectB = join(projects, 'Project B 50% #2.veproj');
const packageFile = join(projects, 'Package & media.veproj');

if (WIN) {
  await step('Save, then make and save a second project', async () => {
    await keys('^s');
    await until(() => js("!document.querySelector('.dirty-dot')"), 'the first project to be saved');
    await newProject('Project B');
    await drop('.pp-root', [clip]);
    await until(() => js(`!!${element('.pp-tile, .pp-row', basename(clip))}`), 'the clip in the Project panel');
    await keys('^s');
    await chooseFile('Save Project', projectB);
    await until(() => existsSync(projectB), 'the project file');
    return `${basename(projectA)}, ${basename(projectB)}`;
  });

  await step('A project package can be exported', async () => {
    await keys('^%e');
    await click('.modal-footer .btn.primary', 'Export');
    await chooseFile('Export Project Package', packageFile);
    await until(() => js("document.body.textContent.includes('Saved ') && !!document.querySelector('.pd-progress')"), 'the package');
    await screenshot('package');
    check(readFileSync(packageFile).subarray(0, 2).toString() === 'PK', 'The package is not a zip file');
    await click('.modal-footer .btn.primary', 'Done');
    return `${statSync(packageFile).size} bytes`;
  });

  await step('Closing with unsaved changes asks first', async () => {
    await js('document.activeElement?.blur()');
    await press('m', 'KeyM', 77);
    await until(() => js("!!document.querySelector('.dirty-dot')"), 'the unsaved mark');
    const w = await until(() => appWindow(), 'the app window');
    native('close', w.Handle);
    let prompt = await dialogWindow();
    await sleep(600);
    native('screenshot', picture('unsaved changes'));
    const { buttons, pressed } = native('press', prompt.Handle, 'Cancel');
    check(pressed, `Buttons: ${list(buttons).join(', ') || 'none found'}`);
    await until(() => !windows().some((x) => x.Handle === prompt.Handle), 'the message to close');
    check(app.running && (await activeTab()) === 'Edit', 'Cancel closed the app');
    const saved = statSync(projectB).mtimeMs;
    native('close', w.Handle);
    prompt = await dialogWindow();
    await sleep(600);
    check(native('press', prompt.Handle, 'Save').pressed, 'There is no Save button');
    await waitForQuit();
    check(statSync(projectB).mtimeMs > saved, 'Save did not update the project file');
    return list(buttons).join(', ');
  });

  if (app) await closeApp().catch(() => app?.child.kill());

  await step('Opening a project from Explorer starts the app', async () => {
    native('open', projectA);
    const w = await until(() => appWindow('Project A'), 'Project A in the app', 45_000);
    await sleep(3000);
    native('screenshot', picture('project a from explorer'));
    const running = mainCopies();
    check(running.length === 1, `${running.length} copies are running`);
    check(running[0].command.includes(`"${projectA}"`), running[0].command);
    return w.Title;
  });

  await step('Opening another project uses the same window', async () => {
    const [first] = mainCopies();
    native('open', projectB);
    const w = await until(() => appWindow('Project B'), 'Project B in the app', 30_000);
    await sleep(2000);
    native('screenshot', picture('project b from explorer'));
    const running = mainCopies();
    check(running.length === 1 && running[0].id === first.id, `Copies: ${running.map((p) => p.id).join(', ')}; the first was ${first.id}`);
    check(windows().filter((x) => /^Chrome_WidgetWin/.test(x.Class) && x.Title.includes(NAME)).length === 1, 'There is more than one window');
    native('close', w.Handle);
    await until(() => copies().length === 0, 'the app to quit');
    return w.Title;
  });

  await step('Opening a package unpacks it', async () => {
    const target = join(work, 'Unpacked here');
    mkdirSync(target);
    await launch([packageFile]);
    await chooseFile('Choose where to unpack', target, true);
    await until(() => appWindow('Project B'), 'the unpacked project', 30_000);
    await sleep(1500);
    await screenshot('unpacked project');
    const files = readdirSync(target, { recursive: true }).map(String);
    check(files.some((f) => f.endsWith('.veproj')) && files.some((f) => f.endsWith('.mp4')), `Unpacked: ${files.join(', ')}`);
    check(!(await js("document.querySelector('.pp-root').textContent")).includes('Offline'), 'Some media is offline');
    await closeApp();
    return files.join(', ');
  });
  if (app) {
    app.child.kill();
    await waitForQuit();
  }
} else if (app) {
  await closeApp();
}

await step('The app showed no errors', () => {
  check(!problems.length, [...new Set(problems)].join('; '));
});

/* ------------------------------------------------------------- uninstall */

if (WIN) {
  await step('Uninstalling removes the app but keeps projects and videos', async () => {
    const entry = list(native('installed', NAME).entries)[0];
    const [, uninstaller, rest] = /^"([^"]+)"\s*(.*)$/.exec(entry.uninstall);
    spawn(uninstaller, rest ? rest.split(' ') : [], { detached: true, stdio: 'ignore' }).unref();
    const { pages, finished } = native('wizard', `${NAME} Uninstall`, out, 'uninstaller');
    writeFileSync(join(out, 'uninstaller-pages.json'), JSON.stringify(pages, null, 2));
    check(finished && list(pages).length, 'The uninstaller did not finish');
    await until(() => !existsSync(appBin), 'the app to be removed');
    const after = native('installed', NAME);
    writeFileSync(join(out, 'after-uninstall.json'), JSON.stringify(after, null, 2));
    check(!list(after.entries).length, 'The app is still listed in Installed apps');
    check(!list(after.shortcuts).length, `Shortcuts left: ${list(after.shortcuts).map((s) => s.file).join(', ')}`);
    check(!after.command && !after.fileType, `.veproj is still set to "${after.fileType}" (${after.command})`);
    check(!JSON.stringify(pages).includes('is running'), 'The uninstaller says the app is still running');
    check(existsSync(projectA) && existsSync(projectB) && existsSync(clip), 'Projects or media were deleted');
    const left = existsSync(installDir) ? readdirSync(installDir) : [];
    check(!left.length, `Files left: ${left.join(', ')}`);
    return list(pages).map((p) => p.pressed).join(' > ');
  });
}

await finish();

async function finish() {
  const failed = results.filter((r) => !r.ok);
  const cell = (s) => s.replaceAll('|', '\\|').replace(/\s+/g, ' ').replaceAll(homedir(), '~').slice(0, 900);
  const report = [
    `## ${failed.length ? `${failed.length} of ${results.length} checks failed` : `All ${results.length} checks passed`} (${process.platform} ${process.arch})`,
    '',
    '| Result | Check | Details | Seconds |',
    '| --- | --- | --- | --- |',
    ...results.map((r) => `| ${r.ok ? 'PASS' : '**FAIL**'} | ${cell(r.name)} | ${cell(r.detail)} | ${r.seconds} |`),
    '',
  ].join('\n');
  writeFileSync(join(out, 'report.md'), report);
  writeFileSync(join(out, 'results.json'), JSON.stringify({ results, problems }, null, 2));
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, report);
  console.log(`\n${results.length - failed.length} passed, ${failed.length} failed`);
  process.exitCode = failed.length ? 1 : 0;
}
