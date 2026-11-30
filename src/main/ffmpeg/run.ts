/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
/** Child-process helpers for one-shot ffmpeg / ffprobe calls (probe, thumbnails, waveform, detection). */
import { spawn } from 'node:child_process';

export interface RunResult {
  code: number | null;
  stdout: Buffer;
  stderr: string;
  timedOut: boolean;
}

export interface RunOptions {
  timeoutMs?: number;
  /** Stop collecting stdout beyond this many bytes (the process is killed). */
  maxStdoutBytes?: number;
  /** Stream stdout instead of buffering it. */
  onStdout?: (chunk: Buffer) => void;
}

/** Environment for every ffmpeg child: quiet SVT-AV1 banner logs. */
export const FFMPEG_ENV: NodeJS.ProcessEnv = { ...process.env, SVT_LOG: '1' };

/** Run a binary with an argument array (never a shell), collecting stdout and the stderr tail. */
export function run(bin: string, args: string[], opts: RunOptions = {}): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: FFMPEG_ENV });
    const chunks: Buffer[] = [];
    let size = 0;
    let stderr = '';
    let timedOut = false;
    let settled = false;
    const timer = opts.timeoutMs
      ? setTimeout(() => {
          timedOut = true;
          child.kill('SIGKILL');
        }, opts.timeoutMs)
      : null;

    child.stdout.on('data', (c: Buffer) => {
      if (opts.onStdout) {
        opts.onStdout(c);
        return;
      }
      size += c.length;
      if (opts.maxStdoutBytes && size > opts.maxStdoutBytes) {
        child.kill('SIGKILL');
        return;
      }
      chunks.push(c);
    });
    child.stderr.on('data', (c: Buffer) => {
      stderr += c.toString('utf8');
      if (stderr.length > 16_000) stderr = stderr.slice(-8_000);
    });
    child.on('error', (err) => {
      if (timer) clearTimeout(timer);
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
    child.on('close', (code) => {
      if (timer) clearTimeout(timer);
      if (settled) return;
      settled = true;
      resolve({ code, stdout: Buffer.concat(chunks), stderr, timedOut });
    });
  });
}

/** Last meaningful stderr line, for error messages. */
export function lastErrorLine(stderr: string): string {
  const lines = stderr
    .split(/\r?\n/)
    .map((l) => l.trim().replace(/^\[[^\]]*@ ?0x[0-9a-f]+\]\s*/i, ''))
    .filter(Boolean);
  const re = /error|invalid|unknown|not found|no such|failed|could not|cannot|unable|unrecognized|does not|permission|denied|unsupported|matches no streams|incompatible|too many/i;
  // ffmpeg ends with generic summaries ("Conversion failed!", "Error opening output files: …"); prefer the cause.
  const generic =
    /^(conversion failed|error opening (input|output) files?|error while (opening encoder|filtering|decoding|processing)|nothing was written|exiting normally|error initializing output stream|terminating thread|error selecting an encoder|error parsing options|failed to set value)/i;
  let fallback = '';
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!re.test(lines[i])) continue;
    if (generic.test(lines[i])) {
      fallback ||= lines[i];
      continue;
    }
    return lines[i];
  }
  return fallback || lines[lines.length - 1] || '';
}

/** Tiny promise pool so imports of many files don't spawn dozens of decoders at once. */
export function createLimiter(concurrency: number) {
  let active = 0;
  const queue: (() => void)[] = [];
  const next = () => {
    if (active >= concurrency) return;
    const job = queue.shift();
    if (!job) return;
    active++;
    job();
  };
  return function limit<T>(fn: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      queue.push(() => {
        fn()
          .then(resolve, reject)
          .finally(() => {
            active--;
            next();
          });
      });
      next();
    });
  };
}
