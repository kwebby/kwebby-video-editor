/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, Check, Copy, Cpu, Film, FilePlus, FolderOpen, HardDrive, LoaderCircle, Repeat2, RotateCcw, TriangleAlert, X, Zap } from 'lucide-react';
import type { RecentProject, RecoveryItem } from '@shared/types';
import { APP_FULL_NAME, COMPANY, PROJECT_EXT } from '@shared/brand';
import { KwebbyBadge } from '../components/KwebbyBadge';
import { formatBytes, formatDuration } from '@shared/time';
import { hwEncoderLabel } from '@shared/presets';
import { useApp } from '../app-store';
import { importMedia, importProject, newProject, openProject, refreshRecent, restoreRecovery } from '../editor/project-actions';
import { DropZone } from '../components/DropZone';
import { StatusIcon, sortJobs } from '../components/JobQueue';
import { errMsg, fileName, middleEllipsis, relativeTime, shortcut, stripExt, useFfmpegStatus } from './page-utils';
import { isMediaPath } from './sources';
import '../styles/pages.css';

export function Dashboard() {
  const recent = useApp((s) => s.recent);

  const startFromFiles = async (paths: string[]) => {
    if (!paths.length) return;
    await newProject(stripExt(fileName(paths[0])) || 'Untitled Project');
    await importMedia(paths, { matchSequence: true });
  };

  return (
    <DropZone className="page dash" onFiles={(p) => void startFromFiles(p)} accept={isMediaPath} label="Drop media to start a new project">
      <div className="dash-inner">
        <header className="dash-head">
          <h1>Start</h1>
          <span className="muted">Edit on the timeline, encode with full control, or convert in a few clicks.</span>
        </header>

        <RecoveryBanner />

        <div className="start-grid">
          <StartCard
            tone="blue"
            icon={<FilePlus size={20} />}
            title="New Project"
            text="Empty timeline with a sequence preset"
            keys={shortcut('Alt+Cmd+N')}
            onClick={() => useApp.getState().setNewProjectOpen(true)}
          />
          <StartCard tone="neutral" icon={<FolderOpen size={20} />} title="Open Project" text={`Continue a saved .${PROJECT_EXT} project or package`} keys={shortcut('Cmd+O')} onClick={() => void safeOpen()} />
          <StartCard
            tone="green"
            icon={<Repeat2 size={20} />}
            title="Quick Convert"
            text="Change format: MP4, WebM, GIF, MP3…"
            keys={shortcut('Cmd+2')}
            onClick={() => useApp.getState().setView('convert')}
          />
          <StartCard
            tone="amber"
            icon={<Cpu size={20} />}
            title="Encode"
            text="Codecs, bitrate, hardware, two-pass"
            keys={shortcut('Cmd+3')}
            onClick={() => useApp.getState().setView('encode')}
          />
        </div>

        <div className="dash-columns">
          <section className="dash-recent" aria-labelledby="recent-title">
            <header className="cf-head">
              <h2 id="recent-title">Recent projects</h2>
              {recent.length > 0 && <span className="cf-count cf-num">{recent.length}</span>}
              <div className="spacer" />
              <button className="btn ghost sm" onClick={() => void importProject()} title="Merge another project's sequences and media into the open project">
                Import into current…
              </button>
              <button className="btn ghost sm" onClick={() => void safeOpen()}>
                <FolderOpen size={13} /> Open other…
              </button>
            </header>
            {recent.length === 0 ? (
              <div className="recent-empty">
                <Film size={26} />
                <strong>No recent projects</strong>
                <span className="muted">Create a new project, or drop video and audio files anywhere on this page to start one.</span>
              </div>
            ) : (
              <ul className="recent-grid">
                {recent.map((r) => (
                  <RecentCard key={r.path} project={r} />
                ))}
              </ul>
            )}
          </section>

          <aside className="dash-side">
            <ActivityCard />
            <EngineCard />
          </aside>
        </div>

        <footer className="dash-footer">
          <span className="muted">{APP_FULL_NAME}</span>
          <button className="dash-footer-link" onClick={() => useApp.getState().setDialog({ kind: 'licences' })}>
            Open-source licences
          </button>
          <div className="spacer" />
          <span className="muted">Need a custom video tool, website or app? {COMPANY} builds them.</span>
          <KwebbyBadge />
        </footer>
      </div>
    </DropZone>
  );
}

/** Auto-saves of never-saved projects from a previous session (crash, force quit). */
function RecoveryBanner() {
  const [items, setItems] = useState<RecoveryItem[]>([]);
  useEffect(() => {
    void window.api
      .listRecoveries?.()
      .then(setItems)
      .catch(() => setItems([]));
  }, []);
  if (!items.length) return null;
  const item = items[0];
  const discard = async () => {
    await window.api.discardRecovery(item.projectId).catch(() => undefined);
    setItems((list) => list.slice(1));
  };
  return (
    <div className="dash-recovery" role="status">
      <RotateCcw size={16} />
      <div className="dash-recovery-text">
        <strong>Recovered unsaved work: “{item.name}”</strong>
        <span className="muted">
          Auto-saved {relativeTime(item.savedAt)} before the app closed{items.length > 1 ? ` · ${items.length - 1} more` : ''}.
        </span>
      </div>
      <button className="btn sm" onClick={() => void discard()}>
        Discard
      </button>
      <button
        className="btn sm primary"
        onClick={() => {
          setItems((list) => list.slice(1));
          void restoreRecovery(item);
        }}
      >
        Restore
      </button>
    </div>
  );
}


async function safeOpen(path?: string): Promise<void> {
  try {
    await openProject(path);
  } catch (err) {
    useApp.getState().notify(errMsg(err), 'error');
    void refreshRecent();
  }
}

function StartCard(props: { tone: 'blue' | 'neutral' | 'green' | 'amber'; icon: React.ReactNode; title: string; text: string; keys: string; onClick: () => void }) {
  return (
    <button className={`start-card tone-${props.tone}`} onClick={props.onClick}>
      <span className="start-icon">{props.icon}</span>
      <span className="start-text">
        <span className="start-title">{props.title}</span>
        <span className="start-desc">{props.text}</span>
      </span>
      <kbd className="start-kbd">{props.keys}</kbd>
    </button>
  );
}

function RecentCard({ project }: { project: RecentProject }) {
  const res = project.width && project.height ? `${project.width}×${project.height}` : '';
  const sub = [res, relativeTime(project.updatedAt)].filter(Boolean).join(' · ');
  const remove = async () => {
    await window.api.removeRecent(project.path).catch(() => undefined);
    void refreshRecent();
  };
  return (
    <li className="recent-card">
      <button className="recent-open" onClick={() => void safeOpen(project.path)} title={project.path} aria-label={`Open project ${project.name}`}>
        <span className="recent-thumb">
          {project.thumbnail ? <img src={project.thumbnail} alt="" draggable={false} /> : <Film size={22} />}
          {project.durationSeconds ? <span className="recent-dur cf-num">{formatDuration(project.durationSeconds)}</span> : null}
        </span>
        <span className="recent-meta">
          <span className="recent-name">{project.name}</span>
          <span className="recent-sub cf-num">{sub}</span>
        </span>
      </button>
      <button className="icon-btn sm recent-remove" onClick={() => void remove()} aria-label={`Remove ${project.name} from recent projects`} title="Remove from recent">
        <X size={13} />
      </button>
    </li>
  );
}

function ActivityCard() {
  const jobs = useApp((s) => s.jobs);
  const list = useMemo(() => sortJobs(jobs).slice(0, 5), [jobs]);
  return (
    <section className="card dash-card" aria-labelledby="activity-title">
      <header className="dash-card-head">
        <h3 id="activity-title">Activity</h3>
        <div className="spacer" />
        <button className="cf-link" onClick={() => useApp.getState().setView('encode')}>
          View queue <ArrowRight size={12} />
        </button>
      </header>
      {list.length === 0 ? (
        <div className="dash-card-empty muted">No encodes yet. Converted and exported files show up here.</div>
      ) : (
        <ul className="activity-list">
          {list.map((j) => (
            <li key={j.id} className={`activity-row status-${j.status}`}>
              <StatusIcon status={j.status} size={14} />
              <div className="activity-main">
                <div className="activity-label" title={j.label}>
                  {j.label}
                </div>
                {j.status === 'running' ? (
                  <div className="activity-progress">
                    <div className="progress">
                      <div style={{ width: `${Math.round(j.progress * 100)}%` }} />
                    </div>
                    <span className="cf-num">{Math.round(j.progress * 100)}%</span>
                  </div>
                ) : (
                  <div className="activity-sub cf-num">
                    {j.status === 'done' && `${formatBytes(j.outputSize)} · ${relativeTime(j.finishedAt)}`}
                    {j.status === 'queued' && 'Queued'}
                    {j.status === 'error' && <span className="jq-error">{j.error ?? 'Failed'}</span>}
                    {j.status === 'canceled' && 'Canceled'}
                  </div>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function EngineCard() {
  const info = useApp((s) => s.ffmpeg);
  const { status, error, ensure, retry } = useFfmpegStatus();
  const [copied, setCopied] = useState(false);
  useEffect(() => ensure(), [ensure, info]);
  const mac = window.api.platform === 'darwin';
  const install = mac ? 'brew install ffmpeg' : 'winget install Gyan.FFmpeg';

  if (!info) {
    if (status === 'error') {
      return (
        <section className="card dash-card engine-error" aria-labelledby="engine-title" role="alert">
          <header className="dash-card-head">
            <TriangleAlert size={15} />
            <h3 id="engine-title">FFmpeg not found</h3>
          </header>
          <p className="engine-msg">This app needs FFmpeg to read, convert and export media.</p>
          <div className="engine-cmd">
            <code>{install}</code>
            <button
              className="icon-btn sm"
              aria-label="Copy install command"
              title="Copy"
              onClick={() => {
                void navigator.clipboard.writeText(install).then(() => {
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                });
              }}
            >
              {copied ? <Check size={13} /> : <Copy size={13} />}
            </button>
          </div>
          <p className="muted cf-small">
            {mac ? 'Needs Homebrew (brew.sh). ' : ''}Or set <code>CLIPFORGE_FFMPEG</code> to the ffmpeg binary path. {error && !/^FFmpeg was not found/i.test(error) && <span title={error}>({middleEllipsis(error, 80)})</span>}
          </p>
          <button className="btn sm" onClick={() => void retry()}>
            <RotateCcw size={13} /> Detect again
          </button>
        </section>
      );
    }
    return (
      <section className="card dash-card" aria-labelledby="engine-title">
        <header className="dash-card-head">
          <h3 id="engine-title">Engine</h3>
        </header>
        <div className="engine-loading muted">
          <LoaderCircle size={14} className="cf-spin" /> Detecting FFmpeg and hardware encoders…
        </div>
      </section>
    );
  }

  return (
    <section className="card dash-card" aria-labelledby="engine-title">
      <header className="dash-card-head">
        <h3 id="engine-title">Engine</h3>
        <div className="spacer" />
        <span className={`badge ${info.source === 'bundled' ? 'accent' : ''}`}>{info.source === 'bundled' ? 'Bundled' : 'System'}</span>
      </header>
      <div className="engine-version">
        <HardDrive size={14} />
        <span>
          FFmpeg <span className="cf-num">{info.version}</span>
        </span>
      </div>
      <div className="engine-path cf-mono" title={info.ffmpegPath}>
        {middleEllipsis(info.ffmpegPath, 46)}
      </div>
      <div className="engine-label">
        <Zap size={12} /> Hardware encoders
      </div>
      {info.hwEncoders.length ? (
        <ul className="engine-hw">
          {info.hwEncoders.map((e) => (
            <li key={e} className="badge ok" title={e}>
              {hwEncoderLabel(e)}
            </li>
          ))}
        </ul>
      ) : (
        <div className="muted cf-small">None detected — encoding runs on the CPU.</div>
      )}
      <div className="engine-foot muted cf-small cf-num">{info.encoders.length} encoders available</div>
    </section>
  );
}
