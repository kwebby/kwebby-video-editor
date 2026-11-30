/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
import { useEffect, useId, useRef, useState } from 'react';
import { FilePlus, X } from 'lucide-react';
import { SEQUENCE_PRESETS } from '@shared/model';
import type { SequenceSettings } from '@shared/types';
import { newProject } from '../editor/project-actions';
import { SequencePresetPicker, normalizeSequenceSettings } from '../components/SequencePresetPicker';
import { DialogCredit } from '../components/Watermark';
import '../styles/pages.css';

/** New project: name + sequence preset (or custom frame size / rate). */
export function NewProjectDialog({ onClose }: { onClose: () => void }) {
  const titleId = useId();
  const nameId = useId();
  const [name, setName] = useState('Untitled Project');
  const [settings, setSettings] = useState<SequenceSettings>({ ...SEQUENCE_PRESETS[0].settings });
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    nameRef.current?.select();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const valid = name.trim().length > 0;
  const create = (s: SequenceSettings = settings) => {
    if (!valid) return;
    void newProject(name.trim(), normalizeSequenceSettings(s));
    onClose();
  };

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal np-modal" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <div className="modal-header">
          <FilePlus size={16} />
          <span id={titleId}>New Project</span>
          <div className="spacer" />
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <X size={15} />
          </button>
        </div>
        <form
          className="modal-body np-body"
          onSubmit={(e) => {
            e.preventDefault();
            create();
          }}
        >
          <div className="field">
            <label htmlFor={nameId}>Project name</label>
            <input id={nameId} ref={nameRef} className="input" value={name} onChange={(e) => setName(e.target.value)} autoFocus spellCheck={false} />
          </div>
          <SequencePresetPicker value={settings} onChange={setSettings} onConfirm={create} />
          <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
        </form>
        <div className="modal-footer">
          <span className="muted cf-num">
            {settings.width} × {settings.height} · {settings.fps} fps · {settings.sampleRate / 1000} kHz
          </span>
          <div className="spacer" />
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" onClick={() => create()} disabled={!valid}>
            Create
          </button>
        </div>
        <DialogCredit />
      </div>
    </div>
  );
}
