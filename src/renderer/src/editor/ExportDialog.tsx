/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Cpu, Film, FolderOpen, Music, Upload, X, Zap } from 'lucide-react';
import { buildExportGraph } from '@shared/export-graph';
import {
  EXPORT_FORMATS,
  buildExportOutputArgs,
  estimateSizeMB,
  exportFormat,
  gifTail,
  pickEncoder,
  type ExportFormatId,
  type ExportQuality,
} from '@shared/export-presets';
import { sequenceDuration } from '@shared/model';
import { formatDuration, toTimecode } from '@shared/time';
import type { TextClip, ShapeClip } from '@shared/types';
import { useApp } from '../app-store';
import { useEditor, useMediaMap, useSequence } from './store';
import { renderGraphicPng } from './graphics';
import { DialogCredit } from '../components/Watermark';
import './export-dialog.css';

const RESOLUTIONS = [
  { id: 'seq', label: 'Match sequence' },
  { id: '2160', label: '2160p (4K)' },
  { id: '1440', label: '1440p' },
  { id: '1080', label: '1080p' },
  { id: '720', label: '720p' },
  { id: '480', label: '480p' },
];

const PREFS_KEY = 'export-prefs';

interface Prefs {
  formatId: ExportFormatId;
  quality: ExportQuality;
  resolution: string;
  hardware: boolean;
  audioKbps: number;
  revealWhenDone: boolean;
  folder?: string;
}

function loadPrefs(): Prefs {
  const defaults: Prefs = { formatId: 'h264', quality: 'high', resolution: 'seq', hardware: true, audioKbps: 192, revealWhenDone: true };
  try {
    return { ...defaults, ...(JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') as Partial<Prefs>) };
  } catch {
    return defaults;
  }
}

export function ffmpegMajorOf(version: string | undefined): number {
  const m = /(\d+)\.(\d+)/.exec(version ?? '');
  return m ? Number(m[1]) : 7;
}

const sanitize = (s: string) => s.replace(/[\\/:*?"<>|]+/g, '-').trim() || 'Export';

export function ExportDialog({ onClose }: { onClose: () => void }) {
  const seq = useSequence();
  const media = useMediaMap();
  const projectName = useEditor((s) => s.project.name);
  const ffmpeg = useApp((s) => s.ffmpeg);
  const notify = useApp((s) => s.notify);
  const [prefs, setPrefs] = useState<Prefs>(loadPrefs);
  const [name, setName] = useState(sanitize(`${projectName} - ${seq.name}`));
  const [folder, setFolder] = useState<string>(prefs.folder ?? '');
  const hasRange = seq.markIn !== undefined && seq.markOut !== undefined && seq.markOut > seq.markIn;
  const [useRange, setUseRange] = useState(hasRange);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!folder) void window.api.defaultOutputDir().then(setFolder);
  }, [folder]);

  useEffect(() => {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify({ ...prefs, folder }));
    } catch {
      /* ignore */
    }
  }, [prefs, folder]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const format = exportFormat(prefs.formatId);
  const { width: W, height: H, fps } = seq.settings;
  const seqEnd = sequenceDuration(seq);
  const rangeStart = useRange && hasRange ? seq.markIn! : 0;
  const rangeEnd = useRange && hasRange ? seq.markOut! : seqEnd;
  const duration = Math.max(0, rangeEnd - rangeStart);

  const out = useMemo(() => {
    if (prefs.resolution === 'seq') return { w: W, h: H };
    const h = Number(prefs.resolution);
    const w = Math.max(2, Math.round((W * h) / H / 2) * 2);
    return { w, h };
  }, [prefs.resolution, W, H]);

  const available = ffmpeg?.encoders ?? [];
  const hwWorking = ffmpeg?.hwEncoders ?? [];
  const encoder = format.video ? pickEncoder(format, prefs.hardware, available, hwWorking) : null;
  const encoderMissing = format.video && format.id !== 'gif' && !!encoder && available.length > 0 && !available.includes(encoder);
  const hwPossible = format.hwEncoders.some((e) => hwWorking.includes(e));
  const ffMajor = ffmpegMajorOf(ffmpeg?.version);
  const outputPath = folder ? `${folder}${folder.includes('\\') ? '\\' : '/'}${sanitize(name)}.${format.ext}` : '';
  const estMB = estimateSizeMB(format.id, duration, out.w, out.h, prefs.quality, prefs.audioKbps);
  const graphicClips = seq.clips.filter((c) => c.type !== 'media' && !c.disabled) as (TextClip | ShapeClip)[];
  const offline = seq.clips.some((c) => c.type === 'media' && media.get(c.mediaId)?.missing);

  const set = <K extends keyof Prefs>(k: K, v: Prefs[K]) => setPrefs((p) => ({ ...p, [k]: v }));

  async function chooseFolder() {
    const dir = await window.api.chooseDirectory({ title: 'Export location', defaultPath: folder });
    if (dir) setFolder(dir);
  }

  async function startExport() {
    if (!ffmpeg) {
      notify('FFmpeg was not found — see Home › Engine.', 'error');
      return;
    }
    if (duration <= 0) {
      notify('The sequence is empty.', 'error');
      return;
    }
    setBusy(true);
    try {
      // 1. Rasterise text & shape clips that overlap the range into full-frame PNGs.
      const graphics = new Map<string, string>();
      const tempFiles: string[] = [];
      if (format.video) {
        for (const clip of graphicClips) {
          if (clip.start + clip.duration < rangeStart || clip.start > rangeEnd) continue;
          const bytes = await renderGraphicPng(clip, seq.settings);
          const path = await window.api.writeTempFile(`${clip.id}.png`, bytes);
          graphics.set(clip.id, path);
          tempFiles.push(path);
        }
      }
      // 2. Build the graph.
      const graph = buildExportGraph(seq, media, graphics, {
        rangeStart,
        rangeEnd,
        outWidth: out.w,
        outHeight: out.h,
        ffmpegMajor: ffMajor,
        includeVideo: format.video,
        includeAudio: format.audio,
      });
      let filter = graph.filterComplex;
      let videoLabel = graph.videoLabel;
      if (format.id === 'gif' && videoLabel) {
        filter += `;\n${gifTail(videoLabel, out.w)}`;
        videoLabel = '[gif]';
      }
      const outputArgs = buildExportOutputArgs({
        formatId: format.id,
        encoder,
        quality: prefs.quality,
        audioBitrateKbps: prefs.audioKbps,
        ffmpegMajor: ffMajor,
        videoLabel,
        audioLabel: graph.audioLabel,
        output: outputPath,
      });
      const id = await window.api.startJob({
        kind: 'export',
        label: `Export ${seq.name} → ${format.label}`,
        args: [...graph.inputArgs, ...outputArgs],
        filterComplex: filter,
        duration: graph.duration,
        output: outputPath,
        cleanup: tempFiles,
      });
      for (const w of graph.warnings) notify(w, 'error');
      watchJob(id, prefs.revealWhenDone);
      notify(`Export started: ${sanitize(name)}.${format.ext}`, 'info');
      onClose();
    } catch (err) {
      notify(`Export failed to start: ${(err as Error).message}`, 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal export-modal" role="dialog" aria-label="Export sequence">
        <div className="modal-header">
          <Upload size={16} /> Export “{seq.name}”
          <div className="spacer" />
          <button className="icon-btn" aria-label="Close" title="Close (Esc)" onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        <div className="modal-body export-body">
          <div className="export-settings">
            <div className="export-row2">
              <div className="field">
                <label htmlFor="exp-name">File name</label>
                <input id="exp-name" className="input" value={name} onChange={(e) => setName(e.target.value)} />
              </div>
              <div className="field">
                <label>Location</label>
                <div className="row">
                  <div className="export-path" title={folder}>
                    <span dir="ltr">{folder || '…'}</span>
                  </div>
                  <button className="btn sm" onClick={chooseFolder}>
                    <FolderOpen size={13} /> Change…
                  </button>
                </div>
              </div>
            </div>

            <div className="field">
              <label>Format</label>
              <div className="format-grid" role="radiogroup" aria-label="Format">
                {EXPORT_FORMATS.map((f) => {
                  const cpuOk = !f.cpuEncoder || available.length === 0 || available.includes(f.cpuEncoder) || f.hwEncoders.some((e) => hwWorking.includes(e));
                  return (
                    <button
                      key={f.id}
                      role="radio"
                      aria-checked={prefs.formatId === f.id}
                      className={`format-tile ${prefs.formatId === f.id ? 'active' : ''}`}
                      disabled={!cpuOk}
                      title={cpuOk ? f.description : 'This encoder is not available in the installed FFmpeg'}
                      onClick={() => set('formatId', f.id)}
                    >
                      <span className="format-icon">{f.video ? <Film size={14} /> : <Music size={14} />}</span>
                      <span className="format-label">{f.label}</span>
                      <span className="format-desc">{f.description}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="export-row3">
              <div className="field">
                <label>Range</label>
                <div className="seg" role="radiogroup" aria-label="Range">
                  <button className={!useRange ? 'active' : ''} onClick={() => setUseRange(false)} aria-checked={!useRange} role="radio">
                    Entire sequence
                  </button>
                  <button className={useRange ? 'active' : ''} disabled={!hasRange} onClick={() => setUseRange(true)} aria-checked={useRange} role="radio" title={hasRange ? '' : 'Set In (I) and Out (O) in the Program monitor'}>
                    In → Out
                  </button>
                </div>
              </div>
              <div className="field">
                <label htmlFor="exp-res">Resolution</label>
                <select id="exp-res" className="select" value={prefs.resolution} disabled={!format.video} onChange={(e) => set('resolution', e.target.value)}>
                  {RESOLUTIONS.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.id === 'seq' ? `${r.label} (${W}×${H})` : r.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label>Quality</label>
                <div className="seg" role="radiogroup" aria-label="Quality">
                  {(['high', 'balanced', 'small'] as ExportQuality[]).map((q) => (
                    <button key={q} role="radio" aria-checked={prefs.quality === q} className={prefs.quality === q ? 'active' : ''} disabled={!format.video || format.id.startsWith('prores') || format.id === 'dnxhr'} onClick={() => set('quality', q)}>
                      {q === 'high' ? 'High' : q === 'balanced' ? 'Balanced' : 'Small'}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="export-row3">
              <label className={`check ${!hwPossible ? 'disabled' : ''}`} title={hwPossible ? 'Use the GPU / media engine to encode' : 'No working hardware encoder for this format on this machine'}>
                <input type="checkbox" checked={prefs.hardware && hwPossible} disabled={!hwPossible} onChange={(e) => set('hardware', e.target.checked)} />
                <Zap size={13} /> Hardware encoding
              </label>
              <div className="field">
                <label htmlFor="exp-ab">Audio bitrate</label>
                <select id="exp-ab" className="select" value={prefs.audioKbps} disabled={!format.audio || format.id === 'wav' || format.id.startsWith('prores') || format.id === 'dnxhr'} onChange={(e) => set('audioKbps', Number(e.target.value))}>
                  {[128, 160, 192, 256, 320].map((b) => (
                    <option key={b} value={b}>
                      {b} kbps
                    </option>
                  ))}
                </select>
              </div>
              <label className="check">
                <input type="checkbox" checked={prefs.revealWhenDone} onChange={(e) => set('revealWhenDone', e.target.checked)} />
                Show in folder when done
              </label>
            </div>
          </div>

          <aside className="export-summary card">
            <div className="summary-format">{format.label}</div>
            <dl>
              <dt>Duration</dt>
              <dd className="tc">
                {toTimecode(duration, fps)} <span className="muted">({formatDuration(duration)})</span>
              </dd>
              {format.video && (
                <>
                  <dt>Frame</dt>
                  <dd className="tc">
                    {format.id === 'gif' ? `${Math.min(out.w, 640)} wide · 12 fps` : `${out.w}×${out.h} · ${Math.round(fps * 100) / 100} fps`}
                  </dd>
                  <dt>Encoder</dt>
                  <dd>
                    {format.id === 'gif' ? 'gif (palette)' : format.id.startsWith('prores') ? 'prores_ks' : encoder}
                    {encoder && hwWorking.includes(encoder) && (
                      <span className="badge accent" style={{ marginLeft: 6 }}>
                        <Cpu size={10} /> HW
                      </span>
                    )}
                  </dd>
                </>
              )}
              <dt>Est. size</dt>
              <dd className="tc">≈ {estMB >= 1024 ? `${(estMB / 1024).toFixed(1)} GB` : `${Math.max(0.1, estMB).toFixed(estMB < 10 ? 1 : 0)} MB`}</dd>
              <dt>Clips</dt>
              <dd>
                {seq.clips.length} · {seq.transitions.length} transitions · {graphicClips.length} graphics
              </dd>
              <dt>Output</dt>
              <dd className="summary-path" title={outputPath}>
                {outputPath}
              </dd>
            </dl>
            {(!ffmpeg || encoderMissing || offline || duration <= 0) && (
              <div className="summary-warn">
                <AlertTriangle size={14} />
                <div>
                  {!ffmpeg && <p>FFmpeg was not found. Install it or add it to the app (see Home › Engine).</p>}
                  {encoderMissing && <p>{encoder} is not in this FFmpeg build. Choose another format.</p>}
                  {offline && <p>Some media is offline; those clips will be skipped.</p>}
                  {duration <= 0 && <p>The sequence is empty.</p>}
                </div>
              </div>
            )}
          </aside>
        </div>
        <div className="modal-footer">
          <span className="muted">Exports run in the background — you can keep editing.</span>
          <div className="spacer" />
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy || !ffmpeg || duration <= 0 || !outputPath || encoderMissing} onClick={() => void startExport()}>
            <Upload size={14} /> {busy ? 'Preparing…' : 'Export'}
          </button>
        </div>
        <DialogCredit />
      </div>
    </div>
  );
}

/** Watch one job until it ends; toast and optionally reveal the file. */
function watchJob(id: string, reveal: boolean): void {
  const off = window.api.onJobUpdate((job) => {
    if (job.id !== id) return;
    const notify = useApp.getState().notify;
    if (job.status === 'done') {
      notify(`Export finished: ${job.output.split(/[\\/]/).pop()}`, 'ok');
      if (reveal) void window.api.revealInFolder(job.output);
      off();
    } else if (job.status === 'error') {
      notify(`Export failed: ${job.error ?? 'unknown error'}`, 'error');
      off();
    } else if (job.status === 'canceled') {
      off();
    }
  });
}
