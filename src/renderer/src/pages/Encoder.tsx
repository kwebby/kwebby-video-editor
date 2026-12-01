/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
import { useEffect } from 'react';
import { Cpu, FolderOpen, ListVideo, Play, Plus, Trash2, TriangleAlert } from 'lucide-react';
import { buildEncodePasses, describeSettings, effectiveSettings, expectedDuration, getPreset } from '@shared/presets';
import { useApp } from '../app-store';
import { DropEmpty, DropZone } from '../components/DropZone';
import { JobQueue, StatusIcon } from '../components/JobQueue';
import { MediaThumb } from '../components/MediaThumb';
import { EncodeSettingsPanel } from './EncodeSettingsPanel';
import { isModified, useEncoder, type EncodeItem } from './encoder-store';
import { errMsg, fileName, ffMajor, isActive, middleEllipsis, uniqueOutputPath, useFfmpegStatus } from './page-utils';
import { browseMedia, isMediaPath } from './sources';
import '../styles/pages.css';

export function Encoder() {
  const items = useEncoder((s) => s.items);
  const selectedId = useEncoder((s) => s.selectedId);
  const outputDir = useEncoder((s) => s.outputDir);
  const jobs = useApp((s) => s.jobs);
  const ffmpeg = useApp((s) => s.ffmpeg);
  const ensure = useFfmpegStatus((s) => s.ensure);
  const ffStatus = useFfmpegStatus((s) => s.status);
  const selected = items.find((i) => i.id === selectedId) ?? null;

  useEffect(() => ensure(), [ensure]);
  useEffect(() => {
    if (outputDir) return;
    void window.api
      .defaultOutputDir()
      .then((d) => useEncoder.getState().setOutputDir(d))
      .catch(() => undefined);
  }, [outputDir]);

  const itemActive = (i: EncodeItem) => i.jobIds.some((id) => isActive(jobs.find((j) => j.id === id)));
  const startable = items.filter((i) => i.status === 'ready' && !itemActive(i));

  const add = (paths: string[]) => useEncoder.getState().add(paths);
  const browse = async () => add(await browseMedia('Add sources to encode'));
  const chooseDir = async () => {
    const dir = await window.api.chooseDirectory({ title: 'Choose output folder', defaultPath: outputDir ?? undefined });
    if (dir) useEncoder.getState().setOutputDir(dir);
  };

  return (
    <DropZone className="page cf-fill enc" onFiles={add} accept={isMediaPath} label="Drop files to add them to the encode queue">
      <div className="enc-top">
        <section className="card enc-sources" aria-labelledby="enc-title">
          <header className="cf-head pad">
            <Cpu size={16} className="cf-head-icon" />
            <h1 id="enc-title" className="cf-title">
              Encode
            </h1>
            {items.length > 0 && <span className="cf-count cf-num">{items.length}</span>}
            <div className="spacer" />
            <button className="icon-btn" onClick={() => void browse()} aria-label="Add sources" title="Add sources">
              <Plus size={16} />
            </button>
          </header>
          {items.length === 0 ? (
            <div className="enc-empty">
              <DropEmpty title="Add sources" hint="Drop video or audio files, or click to browse" onBrowse={() => void browse()} icon={<ListVideo size={22} />} />
            </div>
          ) : (
            <ul className="encsrc-list" role="listbox" aria-label="Sources" aria-activedescendant={selectedId ?? undefined}>
              {items.map((item) => (
                <SourceRow key={item.id} item={item} selected={item.id === selectedId} />
              ))}
            </ul>
          )}
          <footer className="enc-sources-foot">
            <div className="cf-outdir compact">
              <FolderOpen size={13} />
              <span className="cf-outdir-path" title={outputDir ?? ''}>
                {middleEllipsis(outputDir ?? '…', 34)}
              </span>
              <button className="btn ghost sm" onClick={() => void chooseDir()} aria-label="Change output folder">
                Change…
              </button>
            </div>
            {!ffmpeg && ffStatus === 'error' && (
              <div className="cf-alert" role="alert">
                <TriangleAlert size={14} /> FFmpeg not found. See Home for setup.
              </div>
            )}
            <button className="btn primary block" disabled={!startable.length || !ffmpeg} onClick={() => void startQueue()}>
              <Play size={14} /> Start queue{startable.length ? ` (${startable.length})` : ''}
            </button>
          </footer>
        </section>

        <section className="card enc-settings" aria-label="Encode settings">
          {selected ? (
            <EncodeSettingsPanel key={selected.id} item={selected} />
          ) : (
            <div className="empty enc-settings-empty">
              <Cpu size={26} />
              <strong>No source selected</strong>
              <span>Add a file to choose its codec, quality, size and output.</span>
            </div>
          )}
        </section>
      </div>

      <section className="card enc-queue">
        <JobQueue />
      </section>
    </DropZone>
  );
}

function SourceRow({ item, selected }: { item: EncodeItem; selected: boolean }) {
  const jobs = useApp((s) => s.jobs);
  const ffmpeg = useApp((s) => s.ffmpeg);
  const { select, remove } = useEncoder.getState();
  const myJobs = item.jobIds.map((id) => jobs.find((j) => j.id === id)).filter((j) => !!j);
  const current = myJobs.find((j) => j.status === 'running') ?? myJobs.find((j) => j.status === 'queued') ?? myJobs[myJobs.length - 1];
  const preset = getPreset(item.settings.presetId);
  const d = ffmpeg ? describeSettings(item.settings, item.probe, ffmpeg.encoders, ffmpeg.hwEncoders) : null;
  const passIndex = current ? myJobs.indexOf(current) : -1;
  // Two passes → overall progress = (pass index + pass progress) / 2.
  const pct = current ? Math.round(((myJobs.length > 1 ? passIndex + current.progress : current.progress) / Math.max(1, myJobs.length)) * 100) : 0;

  return (
    <li
      id={item.id}
      role="option"
      aria-selected={selected}
      aria-label={`${item.name}, ${isModified(item.settings) || !preset ? 'custom settings' : preset.label}`}
      tabIndex={0}
      className={`encsrc-row ${selected ? 'selected' : ''} ${item.status}`}
      onClick={() => select(item.id)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          select(item.id);
        } else if (e.key === 'Delete' || e.key === 'Backspace') {
          e.preventDefault();
          remove(item.id);
        } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          const list = useEncoder.getState().items;
          const i = list.findIndex((x) => x.id === item.id);
          const next = list[i + (e.key === 'ArrowDown' ? 1 : -1)];
          if (next) {
            select(next.id);
            document.getElementById(next.id)?.focus();
          }
        }
      }}
    >
      <MediaThumb src={item.thumb} kind={item.probe?.kind} error={item.status === 'error'} size="sm" />
      <div className="encsrc-main">
        <div className="encsrc-name" title={item.path}>
          {item.name}
        </div>
        <div className="encsrc-sub">
          {item.status === 'error' ? (
            <span className="jq-error">{item.error}</span>
          ) : (
            <>
              <span className="encsrc-preset">{isModified(item.settings) || !preset ? 'Custom' : preset.label}</span>
              {(isModified(item.settings) || !preset) && d && <span className="muted"> · {d.video === 'No video' ? d.audio : d.video}</span>}
            </>
          )}
        </div>
        <div className="encsrc-out muted" title={item.output}>
          → {item.output ? fileName(item.output) : '…'}
        </div>
        {current?.status === 'running' && (
          <div className="progress encsrc-progress" role="progressbar" aria-label={`Encoding ${item.name}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
            <div style={{ width: `${pct}%` }} />
          </div>
        )}
      </div>
      <div className="encsrc-side">
        {current && <StatusIcon status={current.status} size={14} />}
        <button
          className="icon-btn sm encsrc-remove"
          onClick={(e) => {
            e.stopPropagation();
            remove(item.id);
          }}
          aria-label={`Remove ${item.name}`}
          title="Remove from list"
        >
          <Trash2 size={13} />
        </button>
      </div>
    </li>
  );
}

/** Enqueue every ready source that isn't already encoding (two jobs for two-pass encodes). */
async function startQueue(): Promise<void> {
  const caps = useApp.getState().ffmpeg;
  const notify = useApp.getState().notify;
  if (!caps) {
    notify('FFmpeg is not available — see the Engine card on Home', 'error');
    return;
  }
  const { items, patchItem } = useEncoder.getState();
  const jobs = useApp.getState().jobs;
  const reserved = new Set<string>();
  let started = 0;
  let renamed = 0;
  for (const item of items) {
    if (item.status !== 'ready' || !item.probe) continue;
    if (item.jobIds.some((id) => isActive(jobs.find((j) => j.id === id)))) continue;
    try {
      if (!item.output) throw new Error('No output path');
      const settings = item.settings;
      if (settings.trimStart != null && settings.trimEnd != null && settings.trimEnd <= settings.trimStart) throw new Error('Trim out point must be after the in point');
      const output = item.outputCustom ? item.output : await uniqueOutputPath(item.output, reserved);
      if (output !== item.output) renamed++;
      const eff = effectiveSettings(settings, item.probe, caps.encoders);
      const passes = buildEncodePasses(item.path, output, eff, item.probe, caps.encoders, caps.hwEncoders, {
        passLogId: `${item.id}-${Date.now().toString(36)}`,
        ffmpegMajor: ffMajor(caps),
      });
      const duration = expectedDuration(settings, item.probe);
      const jobIds: string[] = [];
      for (let p = 0; p < passes.length; p++) {
        jobIds.push(
          await window.api.startJob({
            kind: 'encode',
            label: passes.length > 1 ? `${item.name} · pass ${p + 1}/${passes.length}` : item.name,
            args: passes[p],
            duration,
            output,
            input: item.path,
          }),
        );
      }
      patchItem(item.id, { jobIds, output });
      started++;
    } catch (err) {
      notify(`${item.name}: ${errMsg(err)}`, 'error');
    }
  }
  if (started) notify(`${started} encode${started === 1 ? '' : 's'} queued${renamed ? ` · ${renamed} renamed to avoid overwriting` : ''}`, 'ok');
}
