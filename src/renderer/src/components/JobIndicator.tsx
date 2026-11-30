/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
import { useApp } from '../app-store';
import '../styles/pages.css';

/** Top-bar pill: running/queued job count with an overall progress ring. Hidden when the queue is idle. */
export function JobIndicator() {
  const jobs = useApp((s) => s.jobs);
  const active = jobs.filter((j) => j.status === 'running' || j.status === 'queued');
  if (!active.length) return null;

  const running = active.filter((j) => j.status === 'running').length;
  const queued = active.length - running;
  const overall = active.reduce((sum, j) => sum + (j.status === 'running' ? j.progress : 0), 0) / active.length;
  const pct = Math.round(overall * 100);
  const r = 6;
  const c = 2 * Math.PI * r;
  const label = `${running ? `${running} encoding` : ''}${running && queued ? ', ' : ''}${queued ? `${queued} queued` : ''} — ${pct}% overall. Open the queue`;

  return (
    <button className="jpill" onClick={() => useApp.getState().setView('encode')} aria-label={label} title={label}>
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" className={running ? '' : 'jpill-idle'}>
        <circle cx="8" cy="8" r={r} className="jpill-track" />
        <circle cx="8" cy="8" r={r} className="jpill-value" strokeDasharray={`${c * overall} ${c}`} transform="rotate(-90 8 8)" />
      </svg>
      <span className="cf-num">{running ? `${pct}%` : 'Queued'}</span>
      {active.length > 1 && <span className="jpill-count cf-num">{active.length}</span>}
    </button>
  );
}
