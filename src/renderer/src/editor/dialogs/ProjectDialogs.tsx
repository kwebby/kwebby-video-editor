/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
import { useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { Archive, Clapperboard, FolderOpen, PackageOpen, Save, Settings2, X } from 'lucide-react';
import { getActiveSequence, projectSettings } from '@shared/model';
import { formatBytes } from '@shared/time';
import type { PackageProgress, ProjectSettings, SequenceSettings } from '@shared/types';
import { PROJECT_EXT } from '@shared/brand';
import { useApp } from '../../app-store';
import { useEditor } from '../store';
import { SequencePresetPicker, normalizeSequenceSettings } from '../../components/SequencePresetPicker';
import { autosaveNow, exportProjectPackage, newSequence, relinkCheck, suggestedSequenceName } from '../project-actions';
import { DialogCredit } from '../../components/Watermark';
import './dialogs.css';

/* ------------------------------------------------------------------ shell */

/** Shared modal frame for the project dialogs (also used by Help › Open-Source Licences). */
export function Dialog({ title, icon, onClose, children, footer, wide }: { title: string; icon: ReactNode; onClose: () => void; children: ReactNode; footer: ReactNode; wide?: boolean }) {
  const titleId = useId();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal pd-modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <div className="modal-header">
          {icon}
          <span id={titleId}>{title}</span>
          <div className="spacer" />
          <button className="icon-btn" onClick={onClose} aria-label="Close" title="Close (Esc)">
            <X size={15} />
          </button>
        </div>
        <div className="modal-body pd-body">{children}</div>
        <div className="modal-footer">{footer}</div>
        <DialogCredit />
      </div>
    </div>
  );
}

/* --------------------------------------------------------------- sequences */

/** File › New Sequence… and Sequence Settings… */
export function SequenceDialog({ sequenceId, onClose }: { sequenceId?: string; onClose: () => void }) {
  const project = useEditor((s) => s.project);
  const existing = sequenceId ? project.sequences.find((s) => s.id === sequenceId) : undefined;
  const nameId = useId();
  const [name, setName] = useState(existing?.name ?? suggestedSequenceName());
  const [settings, setSettings] = useState<SequenceSettings>(() => ({ ...(existing?.settings ?? projectSettings(project).defaultSequence) }));

  const submit = (s: SequenceSettings = settings) => {
    const n = name.trim();
    if (!n) return;
    const clean = normalizeSequenceSettings(s);
    if (existing) {
      useEditor.getState().edit('Sequence Settings', (p) => {
        const seq = p.sequences.find((x) => x.id === existing.id);
        if (!seq) return;
        seq.name = n;
        seq.settings = { ...seq.settings, ...clean };
      });
    } else {
      newSequence(n, clean);
    }
    onClose();
  };

  return (
    <Dialog
      title={existing ? `Sequence Settings — ${existing.name}` : 'New Sequence'}
      icon={<Clapperboard size={16} />}
      onClose={onClose}
      footer={
        <>
          <span className="muted cf-num">
            {settings.width} × {settings.height} · {settings.fps} fps · {settings.sampleRate / 1000} kHz
          </span>
          <div className="spacer" />
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" onClick={() => submit()} disabled={!name.trim()}>
            {existing ? 'Save' : 'Create'}
          </button>
        </>
      }
    >
      <form
        className="pd-form"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <div className="pd-row2">
          <div className="field">
            <label htmlFor={nameId}>Sequence name</label>
            <input id={nameId} className="input" value={name} onChange={(e) => setName(e.target.value)} autoFocus spellCheck={false} onFocus={(e) => e.currentTarget.select()} />
          </div>
          <div className="field">
            <label htmlFor={`${nameId}-bg`}>Background</label>
            <div className="row">
              <input id={`${nameId}-bg`} type="color" value={settings.background} onChange={(e) => setSettings({ ...settings, background: e.target.value })} aria-label="Background colour" />
              <span className="muted cf-num">{settings.background}</span>
            </div>
          </div>
        </div>
        <SequencePresetPicker value={settings} onChange={setSettings} onConfirm={submit} label="Frame size and rate" />
        {existing && existing.clips.length > 0 && (existing.settings.width !== settings.width || existing.settings.height !== settings.height) && (
          <p className="pd-note">Clips keep their position relative to the centre of the frame and are re-fitted to the new size.</p>
        )}
        <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
      </form>
    </Dialog>
  );
}

/* ---------------------------------------------------------- project settings */

const INTERVALS = [1, 2, 5, 10, 15, 30];
const VERSIONS = [5, 10, 20, 50];

/** File › Project Settings… — stored inside the project file. */
export function ProjectSettingsDialog({ onClose }: { onClose: () => void }) {
  const project = useEditor((s) => s.project);
  const projectPath = useEditor((s) => s.projectPath);
  const dirty = useEditor((s) => s.dirty);
  const lastAutosave = useApp((s) => s.lastAutosave);
  const id = useId();
  const [name, setName] = useState(project.name);
  const [settings, setSettings] = useState<ProjectSettings>(() => projectSettings(project));
  const offline = project.media.filter((m) => m.missing).length;
  const totalBytes = project.media.reduce((n, m) => n + (m.size ?? 0), 0);
  const clipCount = project.sequences.reduce((n, s) => n + s.clips.length, 0);
  const auto = settings.autosave;
  const setAuto = (patch: Partial<ProjectSettings['autosave']>) => setSettings({ ...settings, autosave: { ...auto, ...patch } });

  const save = () => {
    const n = name.trim() || project.name;
    useEditor.getState().edit('Project Settings', (p) => {
      p.name = n;
      p.settings = { ...settings, defaultSequence: normalizeSequenceSettings(settings.defaultSequence) };
    });
    onClose();
  };

  return (
    <Dialog
      title="Project Settings"
      icon={<Settings2 size={16} />}
      onClose={onClose}
      wide
      footer={
        <>
          <span className="muted">Saved inside the .{PROJECT_EXT} project file</span>
          <div className="spacer" />
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" onClick={save}>
            Save Settings
          </button>
        </>
      }
    >
      <div className="pd-grid">
        <section className="pd-section">
          <h3>General</h3>
          <div className="field">
            <label htmlFor={`${id}-name`}>Project name</label>
            <input id={`${id}-name`} className="input" value={name} onChange={(e) => setName(e.target.value)} spellCheck={false} />
          </div>
          <div className="field">
            <label htmlFor={`${id}-notes`}>Notes</label>
            <textarea id={`${id}-notes`} className="input" rows={3} value={settings.notes} onChange={(e) => setSettings({ ...settings, notes: e.target.value })} placeholder="Client, deadline, delivery specs…" />
          </div>
          <dl className="pd-facts">
            <dt>File</dt>
            <dd title={projectPath ?? ''}>
              {projectPath ? (
                <button className="pd-link" onClick={() => void window.api.revealInFolder(projectPath)}>
                  <FolderOpen size={12} /> {projectPath}
                </button>
              ) : (
                <span className="muted">Not saved yet</span>
              )}
            </dd>
            <dt>Contents</dt>
            <dd>
              {project.sequences.length} sequence(s) · {project.media.length} media ({formatBytes(totalBytes)}) · {clipCount} clips
            </dd>
            <dt>Media</dt>
            <dd>
              {offline ? <span className="badge danger">{offline} offline</span> : <span className="badge ok">All online</span>}{' '}
              <button className="btn sm ghost" onClick={() => void relinkCheck()}>
                Check again
              </button>
            </dd>
          </dl>
        </section>

        <section className="pd-section">
          <h3>Auto Save</h3>
          <label className="pd-check">
            <input type="checkbox" checked={auto.enabled} onChange={(e) => setAuto({ enabled: e.target.checked })} />
            Automatically save the project
          </label>
          <div className="pd-row2">
            <div className="field">
              <label htmlFor={`${id}-int`}>Every</label>
              <select id={`${id}-int`} className="select" value={auto.intervalMinutes} disabled={!auto.enabled} onChange={(e) => setAuto({ intervalMinutes: Number(e.target.value) })}>
                {INTERVALS.map((m) => (
                  <option key={m} value={m}>
                    {m} minute{m === 1 ? '' : 's'}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor={`${id}-ver`}>Versions to keep</label>
              <select id={`${id}-ver`} className="select" value={auto.keepVersions} disabled={!auto.enabled} onChange={(e) => setAuto({ keepVersions: Number(e.target.value) })}>
                {VERSIONS.map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <label className="pd-check">
            <input type="checkbox" checked={auto.saveProjectFile} disabled={!auto.enabled} onChange={(e) => setAuto({ saveProjectFile: e.target.checked })} />
            Also save the project file itself
          </label>
          <p className="pd-note">
            Versions go to an <b>Auto-Save</b> folder next to the project file
            {projectPath ? '' : ' (for an unsaved project: the app’s data folder, offered as recovered work after a crash)'}. Nothing is written while there are no changes.
          </p>
          <div className="row">
            <button className="btn sm" disabled={!dirty} onClick={() => void autosaveNow()}>
              <Save size={13} /> Auto-save now
            </button>
            <span className="muted">{lastAutosave ? `Last auto-save ${new Date(lastAutosave).toLocaleTimeString()}` : 'No auto-save yet this session'}</span>
          </div>
        </section>

        <section className="pd-section pd-span">
          <h3>New sequences</h3>
          <SequencePresetPicker value={settings.defaultSequence} onChange={(s) => setSettings({ ...settings, defaultSequence: s })} label="Default frame size and rate" />
        </section>
      </div>
    </Dialog>
  );
}

/* ---------------------------------------------------------- export package */

/** File › Export Project Package… — one .veproj with the project, media and (optionally) proxies. */
export function ExportPackageDialog({ onClose }: { onClose: () => void }) {
  const project = useEditor((s) => s.project);
  const [includeUnused, setIncludeUnused] = useState(true);
  const [includeProxies, setIncludeProxies] = useState(false);
  const [progress, setProgress] = useState<PackageProgress | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);

  const used = useMemo(() => {
    const u = new Set<string>();
    for (const s of project.sequences) for (const c of s.clips) if (c.type === 'media') u.add(c.mediaId);
    return u;
  }, [project]);
  const included = project.media.filter((m) => !m.missing && (includeUnused || used.has(m.id)));
  const bytes = included.reduce((n, m) => n + (m.size ?? 0), 0);
  const offline = project.media.filter((m) => m.missing).length;

  useEffect(() => window.api.onPackageProgress((p) => p.phase === 'export' && setProgress(p)), []);

  const run = async () => {
    setBusy(true);
    setResult(null);
    setProgress(null);
    const path = await exportProjectPackage({ includeUnused, includeProxies });
    setBusy(false);
    if (path) setResult(path);
  };

  const pct = progress && progress.total > 0 ? Math.min(100, Math.round((progress.done / progress.total) * 100)) : busy ? 0 : 0;
  return (
    <Dialog
      title="Export Project Package"
      icon={<Archive size={16} />}
      onClose={busy ? () => undefined : onClose}
      footer={
        <>
          <span className="muted">Open or import the .{PROJECT_EXT} on any computer — everything is preserved.</span>
          <div className="spacer" />
          {result ? (
            <>
              <button className="btn" onClick={() => void window.api.revealInFolder(result)}>
                <FolderOpen size={13} /> Show in folder
              </button>
              <button className="btn primary" onClick={onClose}>
                Done
              </button>
            </>
          ) : (
            <>
              <button className="btn" onClick={onClose} disabled={busy}>
                Cancel
              </button>
              <button className="btn primary" onClick={() => void run()} disabled={busy}>
                <Archive size={13} /> {busy ? 'Exporting…' : 'Export…'}
              </button>
            </>
          )}
        </>
      }
    >
      <div className="pd-form">
        <p className="pd-lead">
          Creates a single <b>.{PROJECT_EXT}</b> file with the project (all sequences, edits, transitions, titles, markers and settings) and copies of the media files. Open it with <b>File › Open Project</b> or merge it with <b>File › Import Project</b>.
        </p>
        <label className="pd-check">
          <input type="checkbox" checked={includeUnused} disabled={busy} onChange={(e) => setIncludeUnused(e.target.checked)} />
          Include media that isn’t used in any sequence
        </label>
        <label className="pd-check">
          <input type="checkbox" checked={includeProxies} disabled={busy} onChange={(e) => setIncludeProxies(e.target.checked)} />
          Include preview proxies
        </label>
        <dl className="pd-facts">
          <dt>Sequences</dt>
          <dd>{project.sequences.length}</dd>
          <dt>Media files</dt>
          <dd>
            {included.length} of {project.media.length} · ≈ {formatBytes(bytes)}
          </dd>
          {offline > 0 && (
            <>
              <dt>Offline</dt>
              <dd>
                <span className="badge danger">{offline} offline</span> <span className="muted">kept as references; relink them after opening</span>
              </dd>
            </>
          )}
        </dl>
        {(busy || result) && (
          <div className="pd-progress">
            <div className="progress">
              <div style={{ width: `${result ? 100 : pct}%` }} />
            </div>
            <span className="muted cf-num">
              {result ? `Saved ${result}` : progress ? `${pct}% · ${progress.file ?? ''} · ${formatBytes(progress.done)} of ${formatBytes(progress.total)}` : 'Choose where to save…'}
            </span>
          </div>
        )}
      </div>
    </Dialog>
  );
}

/* ------------------------------------------------------ unpacking progress */

/** Shown while a package is being unpacked (File › Open / Import Project with a package). */
export function PackageImportProgress() {
  const [p, setP] = useState<PackageProgress | null>(null);
  useEffect(
    () =>
      window.api.onPackageProgress((ev) => {
        if (ev.phase !== 'import') return;
        setP(ev.finished || ev.error ? null : ev);
      }),
    [],
  );
  if (!p) return null;
  const pct = p.total > 0 ? Math.round((p.done / p.total) * 100) : 0;
  return (
    <div className="pkg-progress" role="status">
      <PackageOpen size={15} />
      <div className="pkg-progress-body">
        <span>Unpacking project… {pct}%</span>
        <div className="progress">
          <div style={{ width: `${pct}%` }} />
        </div>
        <span className="muted cf-num">{p.file}</span>
      </div>
    </div>
  );
}

/** Mount point for the project / sequence dialogs (driven by useApp().dialog). */
export function ProjectDialogHost() {
  const dialog = useApp((s) => s.dialog);
  const close = () => useApp.getState().setDialog(null);
  const activeId = useEditor((s) => getActiveSequence(s.project).id);
  if (!dialog) return null;
  switch (dialog.kind) {
    case 'newSequence':
      return <SequenceDialog onClose={close} />;
    case 'sequenceSettings':
      return <SequenceDialog sequenceId={dialog.sequenceId || activeId} onClose={close} />;
    case 'projectSettings':
      return <ProjectSettingsDialog onClose={close} />;
    case 'exportPackage':
      return <ExportPackageDialog onClose={close} />;
    default:
      return null;
  }
}
