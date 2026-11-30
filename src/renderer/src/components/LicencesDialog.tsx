/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
import { useEffect, useState } from 'react';
import { ExternalLink, FileText, FolderOpen, ScrollText, Wrench } from 'lucide-react';
import { AUTHOR, COMPANY, COMPANY_URL } from '@shared/brand';
import { THIRD_PARTY } from '@shared/third-party.generated';
import type { LicenceInfo } from '@shared/types';
import { Dialog } from '../editor/dialogs/ProjectDialogs';
import './licences.css';

const ELECTRON_LICENSE_URL = 'https://github.com/electron/electron/blob/main/LICENSE';

function Ext({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="lic-ext">
      {children}
      <ExternalLink size={11} aria-hidden="true" />
    </a>
  );
}

/** Help › Open-Source Licences: FFmpeg (GPL v3) with its licence text and source links, Electron/Chromium, libraries. */
export function LicencesDialog({ onClose }: { onClose: () => void }) {
  const [info, setInfo] = useState<LicenceInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [shown, setShown] = useState<'licence' | 'build' | null>(null);

  useEffect(() => {
    let alive = true;
    window.api.licenceInfo().then(
      (i) => alive && setInfo(i),
      (e: unknown) => alive && setError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      alive = false;
    };
  }, []);

  const ff = info?.ffmpeg;
  const libraries = THIRD_PARTY.filter((p) => p.name !== 'electron');
  const toggle = (what: 'licence' | 'build') => setShown((cur) => (cur === what ? null : what));

  return (
    <Dialog
      title="Open-Source Licences"
      icon={<ScrollText size={16} />}
      onClose={onClose}
      wide
      footer={
        <>
          <span className="muted cf-num">{info ? `${info.appName} ${info.appVersion}` : ''}</span>
          <div className="spacer" />
          <button className="btn primary" onClick={onClose}>
            Close
          </button>
        </>
      }
    >
      <p className="pd-lead lic-lead">
        Made by{' '}
        <a href={COMPANY_URL} target="_blank" rel="noreferrer">
          {COMPANY}
        </a>{' '}
        ({AUTHOR}) and built on the open-source software below. Each component keeps its own licence.
      </p>
      {error && <p className="lic-error">Couldn’t read the licence details: {error}</p>}

      <section className="pd-section" aria-labelledby="lic-ffmpeg">
        <div className="lic-head">
          <h3 id="lic-ffmpeg">FFmpeg</h3>
          {ff?.source === 'bundled' && <span className="badge">GNU GPL v3</span>}
          {ff?.version && <span className="muted cf-num lic-version">Version {ff.version.replace(/-https?:\/\/\S+$/, '')}</span>}
        </div>
        <p className="lic-p">
          Reads, converts, encodes and exports all audio and video. FFmpeg is a separate program that the app starts; it
          isn’t linked into the app.
        </p>

        {!info && !error && <p className="muted">Loading…</p>}

        {ff?.source === 'bundled' && (
          <>
            <p className="lic-p">
              The copy included with this app is licensed under the GNU General Public License, version 3. Its complete
              source code is available from:
            </p>
            {ff.links.length > 0 ? (
              <ul className="lic-links">
                {ff.links.map((l) => (
                  <li key={`${l.label}-${l.url}`}>
                    <span className="lic-link-label">{l.label}</span>
                    <Ext href={l.url}>{l.url}</Ext>
                    {l.note && <span className="muted"> {l.note}</span>}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="lic-p">
                <Ext href="https://ffmpeg.org/download.html">ffmpeg.org/download.html</Ext>
              </p>
            )}
            <div className="lic-actions">
              <button className="btn" aria-pressed={shown === 'licence'} onClick={() => toggle('licence')}>
                <FileText size={13} /> Licence text
              </button>
              <button className="btn" aria-pressed={shown === 'build'} onClick={() => toggle('build')}>
                <Wrench size={13} /> Build details
              </button>
              <button className="btn" onClick={() => ff.path && void window.api.revealInFolder(ff.path)}>
                <FolderOpen size={13} /> Show files
              </button>
            </div>
            {shown && (
              <pre className="lic-text" tabIndex={0} aria-label={shown === 'licence' ? 'FFmpeg licence text' : 'FFmpeg build details'}>
                {shown === 'licence'
                  ? (ff.licenseText ?? 'LICENSE.txt is missing next to the bundled FFmpeg. See https://www.gnu.org/licenses/gpl-3.0.txt')
                  : (ff.readme ?? 'README.txt is missing next to the bundled FFmpeg.')}
              </pre>
            )}
          </>
        )}

        {ff?.source === 'system' && (
          <p className="lic-p">
            This computer’s own FFmpeg is in use (<code dir="ltr">{ff.path}</code>). Its licence and source come with that
            installation.{' '}
            <button className="btn lic-inline" onClick={() => ff.path && void window.api.revealInFolder(ff.path)}>
              <FolderOpen size={12} /> Show
            </button>
          </p>
        )}

        {ff?.source === 'missing' && <p className="lic-p">FFmpeg wasn’t found on this computer.</p>}
      </section>

      <section className="pd-section" aria-labelledby="lic-electron">
        <div className="lic-head">
          <h3 id="lic-electron">Electron and Chromium</h3>
          <span className="badge">MIT · BSD and others</span>
          {info && (
            <span className="muted cf-num lic-version">
              Electron {info.electronVersion} · Chromium {info.chromeVersion}
            </span>
          )}
        </div>
        <p className="lic-p">
          The app runs on Electron (MIT licence), which includes Chromium and the third-party components it is built
          from.
        </p>
        <div className="lic-actions">
          <a className="btn" href={ELECTRON_LICENSE_URL} target="_blank" rel="noreferrer">
            <ExternalLink size={13} /> Electron licence
          </a>
          {info?.chromiumLicensesPath && (
            <button className="btn" onClick={() => void window.api.openPath(info.chromiumLicensesPath!)}>
              <FileText size={13} /> Chromium licences
            </button>
          )}
        </div>
      </section>

      <section className="pd-section" aria-labelledby="lic-libs">
        <div className="lic-head">
          <h3 id="lic-libs">Libraries</h3>
          <span className="muted">{libraries.length} packages</span>
        </div>
        <table className="lic-table">
          <thead>
            <tr>
              <th scope="col">Package</th>
              <th scope="col">Version</th>
              <th scope="col">Licence</th>
            </tr>
          </thead>
          <tbody>
            {libraries.map((p) => (
              <tr key={p.name}>
                <td>
                  <Ext href={p.url}>{p.name}</Ext>
                </td>
                <td className="cf-num">{p.version}</td>
                <td>{p.license}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </Dialog>
  );
}
