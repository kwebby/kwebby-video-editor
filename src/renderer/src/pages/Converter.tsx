/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
import { useEffect, useId, useMemo, type ReactNode } from 'react';
import {
  AudioLines,
  AudioWaveform,
  Clapperboard,
  Disc3,
  Film,
  FolderOpen,
  FolderSearch,
  Globe,
  Image as ImageIcon,
  Music,
  Package,
  Plus,
  Repeat2,
  Scissors,
  Trash2,
  TriangleAlert,
  X,
  Zap,
} from 'lucide-react';
import {
  CONVERT_TARGETS,
  buildEncodeArgs,
  convertSettings,
  convertTargetDetail,
  describeSettings,
  effectiveSettings,
  expectedDuration,
  hwEncoderLabel,
  outputExtension,
  resolveVideoEncoder,
  suggestOutputPath,
  type ConvertQuality,
  type ConvertTargetId,
} from '@shared/presets';
import { formatBytes, formatDuration } from '@shared/time';
import { useApp } from '../app-store';
import { DropEmpty, DropZone } from '../components/DropZone';
import { MediaThumb } from '../components/MediaThumb';
import { StatusIcon, cancelJob } from '../components/JobQueue';
import { useConverter, type ConvertItem, type ResolutionLimit } from './converter-store';
import { errMsg, ffMajor, isActive, middleEllipsis, probeSummary, reveal, uniqueOutputPath, useFfmpegStatus } from './page-utils';
import { browseMedia, isMediaPath } from './sources';
import '../styles/pages.css';

const TARGET_ICON: Record<ConvertTargetId, ReactNode> = {
  mp4: <Film size={16} />,
  mov: <Clapperboard size={16} />,
  webm: <Globe size={16} />,
  mkv: <Package size={16} />,
  'web-ready': <Zap size={16} />,
  gif: <ImageIcon size={16} />,
  mp3: <Music size={16} />,
  m4a: <AudioLines size={16} />,
  wav: <AudioWaveform size={16} />,
  flac: <Disc3 size={16} />,
  'extract-audio': <Scissors size={16} />,
};

const QUALITIES: { id: ConvertQuality; label: string }[] = [
  { id: 'high', label: 'High' },
  { id: 'balanced', label: 'Balanced' },
  { id: 'small', label: 'Small' },
];

const RESOLUTIONS: { id: ResolutionLimit; label: string }[] = [
  { id: 'source', label: 'Same as source' },
  { id: '2160', label: '4K UHD (2160p)' },
  { id: '1440', label: '1440p' },
  { id: '1080', label: 'Full HD (1080p)' },
  { id: '720', label: 'HD (720p)' },
  { id: '480', label: 'SD (480p)' },
];

/** Targets whose output size doesn't depend on the quality choice. */
const QUALITY_FREE: ConvertTargetId[] = ['mkv', 'wav', 'flac', 'extract-audio'];
const HW_TARGETS: ConvertTargetId[] = ['mp4', 'mov', 'web-ready'];

/** Why a file can't be converted to the target (empty when it can). */
function incompatible(item: ConvertItem, target: (typeof CONVERT_TARGETS)[number]): string {
  const p = item.probe;
  if (!p) return '';
  if (p.kind === 'image') return 'still images aren’t supported';
  if (target.needsVideo && !p.hasVideo) return 'no video stream';
  if (target.needsAudio && !p.hasAudio) return 'no audio stream';
  return '';
}

export function Converter() {
  const st = useConverter();
  const ffmpeg = useApp((s) => s.ffmpeg);
  const jobs = useApp((s) => s.jobs);
  const ensure = useFfmpegStatus((s) => s.ensure);
  const ffStatus = useFfmpegStatus((s) => s.status);
  const ids = { res: useId(), out: useId() };

  useEffect(() => ensure(), [ensure]);
  useEffect(() => {
    if (st.outputDir) return;
    void window.api
      .defaultOutputDir()
      .then((d) => useConverter.getState().set({ outputDir: d }))
      .catch(() => undefined);
  }, [st.outputDir]);

  const target = CONVERT_TARGETS.find((t) => t.id === st.target)!;
  const jobOf = (item: ConvertItem) => (item.jobId ? jobs.find((j) => j.id === item.jobId) : undefined);
  const ready = st.items.filter((i) => i.status === 'ready');
  const pending = ready.filter((i) => !isActive(jobOf(i)) && !incompatible(i, target));
  const activeCount = st.items.filter((i) => isActive(jobOf(i))).length;
  const hwEncoder = ffmpeg ? resolveVideoEncoder('h264', 'auto', ffmpeg.encoders, ffmpeg.hwEncoders) : null;
  const hwAvailable = !!hwEncoder?.hardware;
  const audioTarget = target.kind === 'audio';
  const maxShortSide = st.resolution === 'source' || audioTarget ? undefined : Number(st.resolution);

  const summary = useMemo(() => {
    if (!ffmpeg) return '';
    const sample = ready[0]?.probe;
    const settings = convertSettings(st.target, st.quality, sample, { maxShortSide, hardware: st.hardware && hwAvailable });
    const d = describeSettings(settings, sample, ffmpeg.encoders, ffmpeg.hwEncoders);
    const parts = [d.video !== 'No video' ? d.video : '', d.audio !== 'No audio' ? d.audio : ''].filter(Boolean);
    if (d.encoder.hardware) parts.push(hwEncoderLabel(d.encoder.encoder));
    return parts.join(' · ');
  }, [ffmpeg, ready, st.target, st.quality, st.hardware, hwAvailable, maxShortSide]);

  const chooseDir = async () => {
    const dir = await window.api.chooseDirectory({ title: 'Choose output folder', defaultPath: st.outputDir ?? undefined });
    if (dir) st.set({ outputDir: dir, sameAsSource: false });
  };

  const convertAll = async () => {
    const caps = useApp.getState().ffmpeg;
    const notify = useApp.getState().notify;
    if (!caps) {
      notify('FFmpeg is not available — see the Engine card on Home', 'error');
      return;
    }
    const s = useConverter.getState();
    const outDir = s.sameAsSource ? null : s.outputDir ?? (await window.api.defaultOutputDir());
    const reserved = new Set<string>();
    const hwOk = resolveVideoEncoder('h264', 'auto', caps.encoders, caps.hwEncoders).hardware;
    let started = 0;
    for (const item of s.items) {
      if (item.status !== 'ready' || !item.probe || isActive(jobOf(item))) continue;
      const probe = item.probe;
      const tgt = CONVERT_TARGETS.find((t) => t.id === s.target)!;
      const skip = incompatible(item, tgt);
      if (skip) {
        s.patchItem(item.id, { skipped: skip, jobId: undefined });
        continue;
      }
      try {
        const settings = convertSettings(s.target, s.quality, probe, {
          maxShortSide: tgt.kind === 'audio' || s.resolution === 'source' ? undefined : Number(s.resolution),
          hardware: s.hardware && hwOk && HW_TARGETS.includes(s.target),
        });
        const ext = outputExtension(effectiveSettings(settings, probe));
        const output = await uniqueOutputPath(suggestOutputPath(item.path, outDir, ext), reserved);
        const args = buildEncodeArgs(item.path, output, settings, probe, caps.encoders, caps.hwEncoders, { ffmpegMajor: ffMajor(caps) });
        const jobId = await window.api.startJob({
          kind: 'convert',
          label: `${item.name} → ${tgt.label}`,
          args,
          duration: expectedDuration(settings, probe),
          output,
          input: item.path,
        });
        s.patchItem(item.id, { jobId, output, skipped: undefined });
        started++;
      } catch (err) {
        s.patchItem(item.id, { skipped: errMsg(err) });
      }
    }
    if (started) notify(`${started} conversion${started === 1 ? '' : 's'} queued`, 'ok');
  };

  const add = (paths: string[]) => st.add(paths);
  const browse = async () => add(await browseMedia('Add files to convert'));

  return (
    <DropZone className="page cf-fill conv" onFiles={add} accept={isMediaPath} label="Drop files to convert">
      <section className="card conv-files" aria-labelledby="conv-title">
        <header className="cf-head pad">
          <Repeat2 size={16} className="cf-head-icon" />
          <h1 id="conv-title" className="cf-title">
            Convert
          </h1>
          {st.items.length > 0 && (
            <span className="cf-count cf-num">
              {st.items.length} file{st.items.length === 1 ? '' : 's'}
              {activeCount ? ` · ${activeCount} converting` : ''}
            </span>
          )}
          <div className="spacer" />
          <button className="btn sm" onClick={() => void browse()}>
            <Plus size={13} /> Add files…
          </button>
          <button className="btn ghost sm" onClick={() => st.clear()} disabled={!st.items.length || activeCount > 0} title="Remove all files from the list">
            <Trash2 size={13} /> Clear
          </button>
        </header>
        {st.items.length === 0 ? (
          <div className="conv-empty">
            <DropEmpty title="Drop files here" hint="or click to choose video, audio or image files" onBrowse={() => void browse()} />
          </div>
        ) : (
          <ul className="cv-list" aria-label="Files to convert">
            {st.items.map((item) => (
              <FileRow key={item.id} item={item} />
            ))}
          </ul>
        )}
      </section>

      <aside className="card conv-side" aria-label="Conversion settings">
        <div className="cv-scroll">
          <div className="cv-section">
            <span className="label" id="fmt-label">
              Format
            </span>
            <div className="cv-fmt-grid" role="radiogroup" aria-labelledby="fmt-label">
              {CONVERT_TARGETS.map((t) => (
                <button
                  key={t.id}
                  role="radio"
                  aria-checked={st.target === t.id}
                  className={`cv-fmt ${st.target === t.id ? 'active' : ''}`}
                  onClick={() => st.set({ target: t.id })}
                >
                  <span className="cv-fmt-icon">{TARGET_ICON[t.id]}</span>
                  <span className="cv-fmt-name">{t.label}</span>
                  <span className="cv-fmt-detail">{convertTargetDetail(t, ffmpeg?.encoders ?? [])}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="cv-section">
            <span className="label" id="q-label">
              Quality
            </span>
            <div className="cf-seg" role="radiogroup" aria-labelledby="q-label">
              {QUALITIES.map((q) => (
                <button
                  key={q.id}
                  role="radio"
                  aria-checked={st.quality === q.id}
                  className={st.quality === q.id ? 'active' : ''}
                  onClick={() => st.set({ quality: q.id })}
                  disabled={QUALITY_FREE.includes(st.target)}
                >
                  {q.label}
                </button>
              ))}
            </div>
            {QUALITY_FREE.includes(st.target) && <span className="cf-hint">Streams are copied or stored lossless — quality is unchanged.</span>}
          </div>

          <div className="cv-section">
            <label className="label" htmlFor={ids.res}>
              Resolution
            </label>
            <select id={ids.res} className="select" value={audioTarget ? 'source' : st.resolution} disabled={audioTarget} onChange={(e) => st.set({ resolution: e.target.value as ResolutionLimit })}>
              {RESOLUTIONS.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.label}
                </option>
              ))}
            </select>
            {!audioTarget && st.resolution !== 'source' && <span className="cf-hint">Fits inside the frame, keeps the aspect ratio, never enlarges.</span>}
          </div>

          {HW_TARGETS.includes(st.target) && (
            <div className="cv-section">
              <label className={`cf-check ${hwAvailable ? '' : 'disabled'}`}>
                <input type="checkbox" checked={st.hardware && hwAvailable} disabled={!hwAvailable} onChange={(e) => st.set({ hardware: e.target.checked })} />
                <span>Hardware acceleration</span>
              </label>
              <span className="cf-hint">{hwAvailable ? `${hwEncoderLabel(hwEncoder!.encoder)} — much faster, slightly larger files.` : 'No hardware H.264 encoder detected.'}</span>
            </div>
          )}

          <div className="cv-section">
            <span className="label" id={ids.out}>
              Output folder
            </span>
            <div className={`cf-outdir ${st.sameAsSource ? 'disabled' : ''}`} aria-labelledby={ids.out}>
              <FolderOpen size={14} />
              <span className="cf-outdir-path" title={st.outputDir ?? ''}>
                {st.sameAsSource ? 'Next to each source file' : middleEllipsis(st.outputDir ?? '…', 40)}
              </span>
              <button className="btn sm" onClick={() => void chooseDir()}>
                Change…
              </button>
            </div>
            <label className="cf-check">
              <input type="checkbox" checked={st.sameAsSource} onChange={(e) => st.set({ sameAsSource: e.target.checked })} />
              <span>Same folder as source</span>
            </label>
          </div>
        </div>

        <div className="cv-foot">
          {!ffmpeg && ffStatus === 'error' && (
            <div className="cf-alert" role="alert">
              <TriangleAlert size={14} /> FFmpeg not found. See Home for setup.
            </div>
          )}
          <button className="btn primary lg block" disabled={!pending.length || !ffmpeg} onClick={() => void convertAll()}>
            <Repeat2 size={15} /> Convert {pending.length || ''} file{pending.length === 1 ? '' : 's'}
          </button>
          <div className="cv-summary cf-num" aria-live="polite">
            {summary || (ffmpeg ? '' : 'Waiting for FFmpeg…')}
          </div>
        </div>
      </aside>
    </DropZone>
  );
}

function FileRow({ item }: { item: ConvertItem }) {
  const targetId = useConverter((s) => s.target);
  const target = CONVERT_TARGETS.find((t) => t.id === targetId)!;
  const why = incompatible(item, target);
  const job = useApp((s) => (item.jobId ? s.jobs.find((j) => j.id === item.jobId) : undefined));
  const remove = useConverter((s) => s.remove);
  const active = isActive(job);
  const pct = job ? Math.round(job.progress * 100) : 0;

  return (
    <li className={`cv-row ${item.status}`}>
      <MediaThumb src={item.thumb} kind={item.probe?.kind} error={item.status === 'error'} />
      <div className="cv-main">
        <div className="cv-name" title={item.path}>
          {item.name}
        </div>
        <div className="cv-meta cf-num">
          {item.status === 'probing' && <span className="muted">Reading…</span>}
          {item.status === 'error' && <span className="jq-error">{item.error}</span>}
          {item.status === 'ready' && probeSummary(item.probe)}
        </div>
        {job?.status === 'running' && (
          <div className="cv-progress">
            <div className="progress" role="progressbar" aria-label={`Converting ${item.name}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
              <div style={{ width: `${pct}%` }} />
            </div>
            <span className="cf-num">
              {pct}%{job.etaSeconds != null && job.duration ? ` · ${formatDuration(job.etaSeconds)} left` : ''}
              {job.speed ? ` · ${job.speed.toFixed(1)}×` : ''}
            </span>
          </div>
        )}
        {job?.status === 'queued' && <div className="cv-status muted">Queued</div>}
        {job?.status === 'done' && (
          <div className="cv-status ok cf-num" title={job.output}>
            Done · {formatBytes(job.outputSize)} · {job.output.split(/[\\/]/).pop()}
          </div>
        )}
        {job?.status === 'error' && (
          <div className="cv-status jq-error" title={job.logTail}>
            {job.error ?? 'Conversion failed'}
          </div>
        )}
        {job?.status === 'canceled' && <div className="cv-status muted">Canceled</div>}
        {!job && (why || item.skipped) && (
          <div className="cv-status warn">
            {why ? `Will be skipped for ${target.label} — ${why}` : `Skipped: ${item.skipped}`}
          </div>
        )}
      </div>
      <div className="cv-actions">
        {job && <StatusIcon status={job.status} size={14} />}
        {active && (
          <button className="icon-btn sm" onClick={() => void cancelJob(job!.id)} aria-label={`Cancel converting ${item.name}`} title="Cancel">
            <X size={14} />
          </button>
        )}
        {job?.status === 'done' && (
          <button className="icon-btn sm" onClick={() => void reveal(job.output)} aria-label={`Show converted ${item.name} in folder`} title="Show in folder">
            <FolderSearch size={14} />
          </button>
        )}
        {!active && (
          <button className="icon-btn sm" onClick={() => remove(item.id)} aria-label={`Remove ${item.name} from the list`} title="Remove">
            <Trash2 size={13} />
          </button>
        )}
      </div>
    </li>
  );
}
