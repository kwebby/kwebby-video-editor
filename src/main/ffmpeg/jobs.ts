/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
/**
 * FIFO ffmpeg job queue (concurrency 1) with progress, graceful cancel and cleanup.
 * docs/research/ffmpeg-engine.md §0 (process rules) and §3 (progress + cancel), all tested on ffmpeg 9.0.2.
 *
 * - Progress: `-progress pipe:1 -nostats`, parsed per block (out_time_us, fps, speed); updates throttled to ~5/s.
 * - Cancel: write "q" to stdin (finalises the file, exits 0, so a flag marks it canceled), then after 3 s SIGTERM
 *   (POSIX) / `taskkill /T /F` (Windows), SIGKILL 3 s later. Partial outputs are deleted.
 * - `spec.filterComplex` is inserted after the last `-i <input>` pair, or written to a script file when long.
 * - Two-pass: args may contain `@@passlog:<id>@@` placeholders (see shared/presets.ts); they become a temp path
 *   prefix shared by both passes. Logs are deleted when the last pass ends; a failed/canceled pass cancels its sibling.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, promises as fsp, readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { fillPassLogs } from '../../shared/presets';
import type { JobKind, JobSpec, JobState } from '../../shared/types';
import { ffmpegInfo, ffmpegMajor } from './info';
import { resolveFfmpeg } from './paths';
import { FFMPEG_ENV, lastErrorLine } from './run';
import { appTempDir, tempPath } from './temp';

const KINDS: JobKind[] = ['convert', 'encode', 'export', 'proxy', 'thumbnail'];
const INLINE_GRAPH_LIMIT = 8000;
const EMIT_INTERVAL = 200;
const LOG_LINES = 40;
const PASSLOG_RE = /@@passlog:([A-Za-z0-9_-]+)@@/g;

interface Entry {
  state: JobState;
  child: ChildProcess | null;
  cancelRequested: boolean;
  passLogIds: string[];
  pass: 0 | 1 | 2;
  tempFiles: string[];
  stderr: string[];
  stderrPartial: string;
  lastEmit: number;
  emitTimer: NodeJS.Timeout | null;
  killTimers: NodeJS.Timeout[];
  speedEma: number | null;
  exited: Promise<void> | null;
}

let idCounter = 0;
const newId = () => `job-${Date.now().toString(36)}-${(++idCounter).toString(36)}`;

function detectPass(args: string[]): 0 | 1 | 2 {
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '-pass' && (args[i + 1] === '1' || args[i + 1] === '2')) return Number(args[i + 1]) as 1 | 2;
    const m = /(?:^|:)pass=([12])(?::|$)/.exec(args[i]);
    if (m && args[i - 1] === '-x265-params') return Number(m[1]) as 1 | 2;
  }
  return 0;
}

function inputsOf(args: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length - 1; i++) if (args[i] === '-i') out.push(args[i + 1]);
  return out;
}

function samePath(a: string, b: string): boolean {
  if (process.platform === 'win32' || process.platform === 'darwin') return a.toLowerCase() === b.toLowerCase();
  return a === b;
}

function validateSpec(spec: JobSpec): void {
  if (!spec || typeof spec !== 'object') throw new Error('Invalid job');
  if (!Array.isArray(spec.args) || spec.args.some((a) => typeof a !== 'string')) throw new Error('Job arguments must be a list of strings');
  if (typeof spec.output !== 'string' || !spec.output) throw new Error('Job has no output path');
  if (!KINDS.includes(spec.kind)) throw new Error(`Unknown job kind "${String(spec.kind)}"`);
  if (spec.filterComplex != null && typeof spec.filterComplex !== 'string') throw new Error('filterComplex must be a string');
  if (spec.cleanup != null && (!Array.isArray(spec.cleanup) || spec.cleanup.some((a) => typeof a !== 'string'))) throw new Error('cleanup must be a list of paths');
  if (inputsOf(spec.args).some((i) => samePath(i, spec.output))) throw new Error('The output file is the same as the input file');
}

export class JobQueue {
  private entries = new Map<string, Entry>();
  private order: string[] = [];
  private running: Entry | null = null;
  private starting = false;

  constructor(private readonly send: (job: JobState) => void) {}

  list(): JobState[] {
    return this.order.map((id) => this.entries.get(id)!.state);
  }

  hasActive(): boolean {
    return this.order.some((id) => {
      const s = this.entries.get(id)!.state.status;
      return s === 'queued' || s === 'running';
    });
  }

  start(spec: JobSpec): string {
    validateSpec(spec);
    const id = newId();
    const state: JobState = {
      kind: spec.kind,
      label: String(spec.label ?? 'Job'),
      args: [...spec.args],
      duration: Number.isFinite(spec.duration) && spec.duration > 0 ? spec.duration : 0,
      output: spec.output,
      input: spec.input,
      filterComplex: spec.filterComplex,
      cleanup: spec.cleanup ? [...spec.cleanup] : undefined,
      id,
      status: 'queued',
      progress: 0,
      createdAt: Date.now(),
    };
    const passLogIds = new Set<string>();
    for (const a of spec.args) for (const m of a.matchAll(PASSLOG_RE)) passLogIds.add(m[1]);
    const entry: Entry = {
      state,
      child: null,
      cancelRequested: false,
      passLogIds: [...passLogIds],
      pass: detectPass(spec.args),
      tempFiles: [],
      stderr: [],
      stderrPartial: '',
      lastEmit: 0,
      emitTimer: null,
      killTimers: [],
      speedEma: null,
      exited: null,
    };
    this.entries.set(id, entry);
    this.order.push(id);
    this.emit(entry, true);
    void this.next();
    return id;
  }

  cancel(id: string): void {
    const entry = this.entries.get(id);
    if (!entry) return;
    this.cancelEntry(entry);
    // Two-pass siblings: a lone pass is useless, cancel the other one too.
    if (entry.passLogIds.length) {
      for (const other of this.entries.values()) {
        if (other !== entry && other.passLogIds.some((p) => entry.passLogIds.includes(p))) this.cancelEntry(other);
      }
    }
  }

  clearFinished(): void {
    this.order = this.order.filter((id) => {
      const s = this.entries.get(id)!.state.status;
      const finished = s === 'done' || s === 'error' || s === 'canceled';
      if (finished) this.entries.delete(id);
      return !finished;
    });
  }

  /** Cancel everything and wait (at most ~7 s) for the running process to exit. Used on app quit. */
  async shutdown(): Promise<void> {
    for (const id of [...this.order]) {
      const e = this.entries.get(id)!;
      if (e.state.status === 'queued') this.cancelEntry(e);
    }
    const run = this.running;
    if (run) {
      this.cancelEntry(run);
      await Promise.race([run.exited ?? Promise.resolve(), new Promise<void>((r) => setTimeout(r, 7000))]);
    }
  }

  /* ------------------------------------------------------------ internals */

  private cancelEntry(entry: Entry): void {
    const st = entry.state;
    if (st.status === 'queued') {
      st.status = 'canceled';
      st.finishedAt = Date.now();
      this.cleanupFiles(entry, false);
      this.emit(entry, true);
      return;
    }
    if (st.status !== 'running' || entry.cancelRequested) return;
    entry.cancelRequested = true;
    const child = entry.child;
    if (!child) return;
    try {
      child.stdin?.write('q');
    } catch {
      /* stdin closed */
    }
    entry.killTimers.push(
      setTimeout(() => {
        if (child.exitCode !== null || child.signalCode !== null) return;
        if (process.platform === 'win32' && child.pid) {
          spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }).on('error', () => undefined);
        } else {
          child.kill('SIGTERM');
          entry.killTimers.push(
            setTimeout(() => {
              if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
            }, 3000),
          );
        }
      }, 3000),
    );
  }

  private async next(): Promise<void> {
    if (this.running || this.starting) return;
    const nextId = this.order.find((id) => this.entries.get(id)!.state.status === 'queued');
    if (!nextId) return;
    const entry = this.entries.get(nextId)!;
    this.starting = true;
    try {
      // Make sure the version is known (filter script flag) and the binary is resolved.
      await ffmpegInfo().catch(() => undefined);
      if (entry.state.status !== 'queued') return; // canceled while waiting
      this.launch(entry);
    } catch (err) {
      this.fail(entry, (err as Error).message || String(err));
    } finally {
      this.starting = false;
      if (!this.running) void this.next();
    }
  }

  private buildArgs(entry: Entry): string[] {
    const st = entry.state;
    let args = fillPassLogs(st.args, (pid) => join(appTempDir(), `passlog-${pid}`));
    if (st.filterComplex) {
      let opt: string[];
      if (st.filterComplex.length > INLINE_GRAPH_LIMIT) {
        const file = tempPath(`graph-${st.id}.txt`);
        writeFileSync(file, st.filterComplex, 'utf8');
        entry.tempFiles.push(file);
        opt = ffmpegMajor() >= 7 ? ['-/filter_complex', file] : ['-filter_complex_script', file];
      } else {
        opt = ['-filter_complex', st.filterComplex];
      }
      let lastInput = -1;
      for (let i = 0; i < args.length - 1; i++) if (args[i] === '-i') lastInput = i;
      const at = lastInput >= 0 ? lastInput + 2 : 0;
      args = [...args.slice(0, at), ...opt, ...args.slice(at)];
    }
    return ['-hide_banner', '-nostats', '-loglevel', 'error', '-progress', 'pipe:1', '-y', ...args];
  }

  private launch(entry: Entry): void {
    const st = entry.state;
    const { ffmpegPath } = resolveFfmpeg();
    const args = this.buildArgs(entry);
    if (st.output !== '-' && isAbsolute(st.output)) mkdirSync(dirname(st.output), { recursive: true });

    const child = spawn(ffmpegPath, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: FFMPEG_ENV });
    entry.child = child;
    this.running = entry;
    st.status = 'running';
    st.startedAt = Date.now();
    st.progress = 0;
    this.emit(entry, true);

    let resolveExit!: () => void;
    entry.exited = new Promise<void>((r) => (resolveExit = r));
    child.stdin.on('error', () => undefined);

    let buf = '';
    let block: Record<string, string> = {};
    child.stdout.on('data', (d: Buffer) => {
      buf += d.toString('utf8');
      let i: number;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        const eq = line.indexOf('=');
        if (eq < 0) continue;
        const key = line.slice(0, eq);
        block[key] = line.slice(eq + 1);
        if (key === 'progress') {
          this.onProgress(entry, block);
          block = {};
        }
      }
    });

    child.stderr.on('data', (d: Buffer) => {
      const text = entry.stderrPartial + d.toString('utf8');
      const lines = text.split(/\r?\n|\r/);
      entry.stderrPartial = lines.pop() ?? '';
      for (const l of lines) if (l.trim()) entry.stderr.push(l);
      if (entry.stderr.length > LOG_LINES * 4) entry.stderr.splice(0, entry.stderr.length - LOG_LINES);
    });

    let finished = false;
    const finish = (code: number | null, signal: NodeJS.Signals | null, spawnError?: Error) => {
      if (finished) return;
      finished = true;
      if (entry.stderrPartial.trim()) entry.stderr.push(entry.stderrPartial);
      entry.stderrPartial = '';
      for (const t of entry.killTimers) clearTimeout(t);
      entry.killTimers = [];
      if (entry.emitTimer) clearTimeout(entry.emitTimer);
      entry.emitTimer = null;
      entry.child = null;

      st.finishedAt = Date.now();
      st.logTail = entry.stderr.slice(-LOG_LINES).join('\n') || undefined;
      if (entry.cancelRequested) {
        st.status = 'canceled';
      } else if (spawnError) {
        st.status = 'error';
        st.error = `Could not start ffmpeg: ${spawnError.message}`;
      } else if (code === 0) {
        st.status = 'done';
        st.progress = 1;
        st.etaSeconds = 0;
        if (st.duration) st.outTime = st.duration;
        try {
          if (st.output !== '-' && existsSync(st.output)) st.outputSize = statSync(st.output).size;
        } catch {
          /* ignore */
        }
      } else {
        st.status = 'error';
        st.error =
          lastErrorLine(entry.stderr.join('\n')) || (signal ? `ffmpeg was terminated (${signal})` : `ffmpeg exited with code ${code}`);
      }
      this.cleanupFiles(entry, st.status !== 'done');
      if (st.status !== 'done' && entry.passLogIds.length) {
        for (const other of this.entries.values()) {
          if (other !== entry && other.state.status === 'queued' && other.passLogIds.some((p) => entry.passLogIds.includes(p))) {
            if (entry.pass === 1) other.state.error = 'Pass 1 did not finish';
            this.cancelEntry(other);
          }
        }
      }
      this.emit(entry, true);
      this.running = null;
      resolveExit();
      void this.next();
    };
    child.on('error', (err) => finish(null, null, err));
    child.on('close', (code, signal) => finish(code, signal));
  }

  private onProgress(entry: Entry, block: Record<string, string>): void {
    const st = entry.state;
    if (st.status !== 'running') return;
    const us = Number(block.out_time_us ?? block.out_time_ms);
    if (Number.isFinite(us) && us >= 0) {
      st.outTime = us / 1e6;
      if (st.duration > 0) st.progress = Math.min(0.999, st.outTime / st.duration);
    }
    const fps = parseFloat(block.fps);
    if (Number.isFinite(fps) && fps > 0) st.fps = fps;
    const speed = parseFloat(block.speed);
    if (Number.isFinite(speed) && speed > 0) {
      entry.speedEma = entry.speedEma == null ? speed : entry.speedEma * 0.7 + speed * 0.3;
      st.speed = Math.round(entry.speedEma * 100) / 100;
      if (st.duration > 0 && st.outTime != null) st.etaSeconds = Math.max(0, (st.duration - st.outTime) / entry.speedEma);
    }
    this.emit(entry, block.progress === 'end');
  }

  private emit(entry: Entry, immediate = false): void {
    const now = Date.now();
    if (immediate || now - entry.lastEmit >= EMIT_INTERVAL) {
      if (entry.emitTimer) clearTimeout(entry.emitTimer);
      entry.emitTimer = null;
      entry.lastEmit = now;
      this.send({ ...entry.state });
      return;
    }
    if (!entry.emitTimer) {
      entry.emitTimer = setTimeout(() => {
        entry.emitTimer = null;
        entry.lastEmit = Date.now();
        this.send({ ...entry.state });
      }, EMIT_INTERVAL - (now - entry.lastEmit));
    }
  }

  private fail(entry: Entry, message: string): void {
    entry.state.status = 'error';
    entry.state.error = message;
    entry.state.finishedAt = Date.now();
    this.cleanupFiles(entry, true);
    this.emit(entry, true);
  }

  /** Temp files, `spec.cleanup`, pass logs (when the encode is over) and — on failure/cancel — the partial output. */
  private cleanupFiles(entry: Entry, removeOutput: boolean): void {
    const st = entry.state;
    const files = [...entry.tempFiles, ...(st.cleanup ?? [])];
    entry.tempFiles = [];
    for (const f of files) void fsp.unlink(f).catch(() => undefined);
    // Only delete the output if this job actually wrote it (pass 1 writes to the null muxer).
    if (removeOutput && st.output !== '-' && st.args.includes(st.output) && st.startedAt) {
      try {
        unlinkSync(st.output);
      } catch {
        /* never created */
      }
    }
    const passOver = st.status !== 'done' || entry.pass !== 1;
    if (entry.passLogIds.length && passOver) {
      const dir = appTempDir();
      try {
        for (const name of readdirSync(dir)) {
          if (entry.passLogIds.some((p) => name.startsWith(`passlog-${p}`))) void fsp.unlink(join(dir, name)).catch(() => undefined);
        }
      } catch {
        /* ignore */
      }
    }
  }
}
