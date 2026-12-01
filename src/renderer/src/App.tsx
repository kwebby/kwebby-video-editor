/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
import { useEffect } from 'react';
import { Clapperboard, Film, Home, Menu, Repeat2, Cpu, Upload } from 'lucide-react';
import { APP_FULL_NAME, APP_SHORT_NAME, COMPANY } from '@shared/brand';
import { useApp, type View } from './app-store';
import { useEditor } from './editor/store';
import { importMediaDialog, importProject, openProject, refreshRecent, saveProject, useProjectLifecycle } from './editor/project-actions';
import { PackageImportProgress, ProjectDialogHost } from './editor/dialogs/ProjectDialogs';
import { KwebbyBadge } from './components/KwebbyBadge';
import { CreditBar } from './components/Watermark';
import { LicencesDialog } from './components/LicencesDialog';
import { Dashboard } from './pages/Dashboard';
import { Converter } from './pages/Converter';
import { Encoder } from './pages/Encoder';
import { EditorWorkspace } from './editor/EditorWorkspace';
import { ExportDialog } from './editor/ExportDialog';
import { NewProjectDialog } from './pages/NewProjectDialog';
import { JobIndicator } from './components/JobIndicator';

export const APP_NAME = APP_FULL_NAME;

const NAV: { id: View; label: string; icon: typeof Home }[] = [
  { id: 'home', label: 'Home', icon: Home },
  { id: 'convert', label: 'Convert', icon: Repeat2 },
  { id: 'encode', label: 'Encode', icon: Cpu },
  { id: 'edit', label: 'Edit', icon: Film },
];

export function App() {
  const view = useApp((s) => s.view);
  const setView = useApp((s) => s.setView);
  const toast = useApp((s) => s.toast);
  const exportOpen = useApp((s) => s.exportOpen);
  const newProjectOpen = useApp((s) => s.newProjectOpen);
  const licencesOpen = useApp((s) => s.dialog?.kind === 'licences');
  const projectName = useEditor((s) => s.project.name);
  const dirty = useEditor((s) => s.dirty);
  const platform = window.api.platform;
  useProjectLifecycle();

  // Global subscriptions: job updates, ffmpeg info, recent projects, menu commands.
  useEffect(() => {
    const { upsertJob, setJobs, setFfmpeg } = useApp.getState();
    void window.api.listJobs().then(setJobs).catch(() => undefined);
    void window.api
      .ffmpegInfo?.()
      .then(setFfmpeg)
      .catch(() => setFfmpeg(null));
    void refreshRecent();
    const offJobs = window.api.onJobUpdate?.((job) => upsertJob(job));
    const offMenu = window.api.onMenu?.((cmd) => void runMenuCommand(cmd));
    const offOpened = window.api.onOpenedFile?.(() => void openFileFromSystem());
    void openFileFromSystem();
    return () => {
      offJobs?.();
      offMenu?.();
      offOpened?.();
    };
  }, []);

  useEffect(() => {
    window.api.setTitle?.(`${dirty ? '• ' : ''}${projectName} — ${APP_NAME}`);
  }, [projectName, dirty]);

  return (
    <div className={`app platform-${platform}`}>
      <header className="topbar drag">
        {platform !== 'darwin' && (
          <button
            className="topbar-menu no-drag"
            aria-haspopup="menu"
            title="File, Edit, View, Window and Help"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              window.api.showMenu(r.left, r.bottom + 4);
            }}
          >
            <Menu size={15} /> Menu
          </button>
        )}
        <div className="topbar-brand" title={APP_FULL_NAME}>
          <Clapperboard size={16} />
          <span>{APP_SHORT_NAME}</span>
          <span className="topbar-by">by {COMPANY}</span>
        </div>
        <nav className="topbar-nav no-drag">
          {NAV.map((n) => (
            <button key={n.id} className={`topbar-tab ${view === n.id ? 'active' : ''}`} onClick={() => setView(n.id)}>
              <n.icon size={14} />
              {n.label}
            </button>
          ))}
        </nav>
        <div className="topbar-title">
          {view === 'edit' && (
            <>
              <span title={projectName}>{projectName}</span>
              {dirty && <span className="dirty-dot" title="Unsaved changes" />}
            </>
          )}
        </div>
        <div className="topbar-right no-drag">
          <KwebbyBadge compact />
          <JobIndicator />
          {view === 'edit' && (
            <button className="btn primary sm" onClick={() => useApp.getState().setExportOpen(true)}>
              <Upload size={13} /> Export
            </button>
          )}
        </div>
      </header>
      <main className="app-body">
        {view === 'home' && <Dashboard />}
        {view === 'convert' && <Converter />}
        {view === 'encode' && <Encoder />}
        {/* Keep the editor mounted so playback/monitor state survives tab switches. */}
        <div className="editor-host" style={{ display: view === 'edit' ? 'flex' : 'none' }}>
          <EditorWorkspace active={view === 'edit'} />
        </div>
      </main>
      <CreditBar />
      {exportOpen && <ExportDialog onClose={() => useApp.getState().setExportOpen(false)} />}
      {newProjectOpen && <NewProjectDialog onClose={() => useApp.getState().setNewProjectOpen(false)} />}
      <ProjectDialogHost />
      {licencesOpen && <LicencesDialog onClose={() => useApp.getState().setDialog(null)} />}
      <PackageImportProgress />
      {toast && <div className={`toast ${toast.kind}`}>{toast.text}</div>}
    </div>
  );
}

/** Open the project the user double-clicked in Explorer or Finder, if one is waiting. */
async function openFileFromSystem(): Promise<void> {
  const path = await window.api.takeOpenedFile?.();
  if (!path) return;
  if (path === useEditor.getState().projectPath) useApp.getState().setView('edit');
  else await openProject(path);
}

async function runMenuCommand(cmd: string): Promise<void> {
  const app = useApp.getState();
  const ed = useEditor.getState();
  const inText = () => {
    const el = document.activeElement as HTMLElement | null;
    return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
  };
  switch (cmd) {
    case 'project:new':
      app.setNewProjectOpen(true);
      break;
    case 'project:open':
      await openProject();
      break;
    case 'project:save':
      await saveProject(false);
      break;
    case 'project:saveAs':
      await saveProject(true);
      break;
    case 'project:saveAndClose':
      if (await saveProject(false)) window.api.confirmClose();
      break;
    case 'project:exportPackage':
      app.setView('edit');
      app.setDialog({ kind: 'exportPackage' });
      break;
    case 'project:import':
      await importProject();
      break;
    case 'project:settings':
      app.setView('edit');
      app.setDialog({ kind: 'projectSettings' });
      break;
    case 'sequence:new':
      app.setView('edit');
      app.setDialog({ kind: 'newSequence' });
      break;
    case 'sequence:settings':
      app.setView('edit');
      app.setDialog({ kind: 'sequenceSettings', sequenceId: ed.project.activeSequenceId });
      break;
    case 'media:import':
      app.setView('edit');
      await importMediaDialog();
      break;
    case 'sequence:export':
      app.setView('edit');
      app.setExportOpen(true);
      break;
    case 'edit:undo':
      if (inText()) document.execCommand('undo');
      else ed.undo();
      break;
    case 'edit:redo':
      if (inText()) document.execCommand('redo');
      else ed.redo();
      break;
    case 'app:licences':
      app.setDialog({ kind: 'licences' });
      break;
    case 'view:home':
    case 'view:convert':
    case 'view:encode':
    case 'view:edit':
      app.setView(cmd.split(':')[1] as View);
      break;
  }
}
