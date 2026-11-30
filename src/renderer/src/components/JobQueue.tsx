/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
import { useMemo, useState, type ReactNode } from 'react';
import { Ban, ChevronDown, ChevronRight, CircleCheck, CircleX, Clock, FolderSearch, ListX, LoaderCircle, Play, X } from 'lucide-react';
import type { JobState, JobStatus } from '@shared/types';
import { formatBytes, formatDuration } from '@shared/time';
import { useApp } from '../app-store';
import { errMsg, fileName, openFile, reveal } from '../pages/page-utils';
import '../styles/pages.css';

const STATUS: Record<JobStatus, { label: string; badge: string }> = {
  queued: { label: 'Queued', badge: '' },
  running: { label: 'Encoding', badge: 'accent' },
  done: { label: 'Done', badge: 'ok' },
  error: { label: 'Failed', badge: 'danger' },
  canceled: { label: 'Canceled', badge: 'warn' },
};

export function StatusIcon({ status, size = 15 }: { status: JobStatus; size?: number }) {
  switch (status) {
    case 'queued':
      return <Clock size={size} className="jq-st-queued" />;
    case 'running':
      return <LoaderCircle size={size} className="jq-st-running cf-spin" />;
    case 'done':
      return <CircleCheck size={size} className="jq-st-done" />;
    case 'error':
      return <CircleX size={size} className="jq-st-error" />;
    default:
      return <Ban size={size} className="jq-st-canceled" />;
  }
}

/** Active jobs first (FIFO), then finished jobs newest first. */
export function sortJobs(jobs: JobState[]): JobState[] {
  const active = jobs.filter((j) => j.status === 'running' || j.status === 'queued').sort((a, b) => a.createdAt - b.createdAt);
  const done = jobs.filter((j) => j.status !== 'running' && j.status !== 'queued').sort((a, b) => (b.finishedAt ?? b.createdAt) - (a.finishedAt ?? a.createdAt));
  return [...active, ...done];
}

export async function clearFinishedJobs(): Promise<void> {
  try {
    await window.api.clearFinishedJobs();
    useApp.getState().setJobs(await window.api.listJobs());
  } catch (err) {
    useApp.getState().notify(errMsg(err), 'error');
  }
}

export async function cancelJob(id: string): Promise<void> {
  try {
    await window.api.cancelJob(id);
  } catch (err) {
    useApp.getState().notify(errMsg(err), 'error');
  }
}

/** Live list of every job in the main-process queue. */
export function JobQueue({ title = 'Queue', actions }: { title?: string; actions?: ReactNode }) {
  const jobs = useApp((s) => s.jobs);
  const sorted = useMemo(() => sortJobs(jobs), [jobs]);
  const running = jobs.filter((j) => j.status === 'running').length;
  const queued = jobs.filter((j) => j.status === 'queued').length;
  const finished = jobs.length - running - queued;

  return (
    <section className="jq" aria-label="Job queue">
      <header className="cf-head">
        <h2>{title}</h2>
        <span className="cf-count cf-num">
          {running ? `${running} running` : 'Idle'}
          {queued ? ` · ${queued} queued` : ''}
          {finished ? ` · ${finished} finished` : ''}
        </span>
        <div className="spacer" />
        {actions}
        <button className="btn ghost sm" onClick={() => void clearFinishedJobs()} disabled={!finished}>
          <ListX size={13} /> Clear finished
        </button>
      </header>
      {sorted.length === 0 ? (
        <div className="jq-empty muted">Nothing in the queue. Encodes, conversions and exports appear here.</div>
      ) : (
        <ul className="jq-list">
          {sorted.map((j) => (
            <JobRow key={j.id} job={j} />
          ))}
        </ul>
      )}
    </section>
  );
}

export function JobRow({ job, compact }: { job: JobState; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const st = STATUS[job.status];
  const pct = Math.round(job.progress * 1000) / 10;
  const active = job.status === 'running' || job.status === 'queued';
  const hasDetails = !!(job.error || job.logTail);
  const took = job.startedAt && job.finishedAt ? (job.finishedAt - job.startedAt) / 1000 : undefined;
  const elapsed = job.startedAt && job.status === 'running' ? (Date.now() - job.startedAt) / 1000 : undefined;

  return (
    <li className={`jq-row status-${job.status} ${compact ? 'compact' : ''}`}>
      <span className="jq-icon">
        <StatusIcon status={job.status} />
      </span>
      <div className="jq-main">
        <div className="jq-top">
          <span className="jq-label" title={job.label}>
            {job.label}
          </span>
          <span className={`badge ${st.badge}`}>{st.label}</span>
          {!compact && <span className="badge jq-kind">{job.kind}</span>}
        </div>
        {!compact && (
          <div className="jq-sub cf-num" title={job.output}>
            {job.input ? `${fileName(job.input)} → ` : ''}
            {fileName(job.output)}
          </div>
        )}
        {job.status === 'running' && (
          <div className="jq-progress">
            <div
              className="progress"
              role="progressbar"
              aria-label={`${job.label} progress`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={job.duration ? pct : undefined}
            >
              <div className={job.duration ? '' : 'cf-indet'} style={{ width: job.duration ? `${pct}%` : '30%' }} />
            </div>
            <span className="cf-num jq-pct">{job.duration ? `${pct.toFixed(1)}%` : formatDuration(job.outTime ?? 0)}</span>
          </div>
        )}
        <div className="jq-stats cf-num">
          {job.status === 'running' && (
            <>
              {job.fps ? <span>{Math.round(job.fps)} fps</span> : null}
              {job.speed ? <span>{job.speed.toFixed(job.speed < 10 ? 2 : 1)}×</span> : null}
              {job.etaSeconds != null && job.duration ? <span>{formatDuration(job.etaSeconds)} left</span> : null}
              {elapsed != null && <span className="muted">{formatDuration(elapsed)} elapsed</span>}
            </>
          )}
          {job.status === 'queued' && <span className="muted">Waiting…</span>}
          {job.status === 'done' && (
            <>
              {job.outputSize != null && <span>{formatBytes(job.outputSize)}</span>}
              {took != null && <span className="muted">took {formatDuration(took)}</span>}
            </>
          )}
          {job.status === 'error' && <span className="jq-error">{job.error ?? 'ffmpeg failed'}</span>}
          {job.status === 'canceled' && <span className="muted">{job.error ?? 'Canceled by user'}</span>}
        </div>
        {open && hasDetails && (
          <pre className="jq-log" aria-label="ffmpeg log">
            {[job.error, job.logTail].filter(Boolean).join('\n\n')}
          </pre>
        )}
      </div>
      <div className="jq-actions">
        {active && (
          <button className="icon-btn sm" onClick={() => void cancelJob(job.id)} aria-label={`Cancel ${job.label}`} title="Cancel">
            <X size={14} />
          </button>
        )}
        {job.status === 'done' && job.output !== '-' && (
          <>
            <button className="icon-btn sm" onClick={() => void openFile(job.output)} aria-label={`Open ${fileName(job.output)}`} title="Open">
              <Play size={13} />
            </button>
            <button className="icon-btn sm" onClick={() => void reveal(job.output)} aria-label={`Show ${fileName(job.output)} in folder`} title="Show in folder">
              <FolderSearch size={14} />
            </button>
          </>
        )}
        {hasDetails && !active && (
          <button
            className="icon-btn sm"
            onClick={() => setOpen(!open)}
            aria-expanded={open}
            aria-label={open ? 'Hide details' : 'Show details'}
            title={open ? 'Hide details' : 'Show ffmpeg log'}
          >
            {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          </button>
        )}
      </div>
    </li>
  );
}
