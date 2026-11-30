/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
/**
 * Project bin extras: sequence items (grid tile + list row), inline rename, and the right-click menus for the empty
 * bin, media items and sequences.
 */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Clapperboard } from 'lucide-react';
import { sequenceDuration } from '@shared/model';
import { placeMedia } from '@shared/ops';
import { formatDuration } from '@shared/time';
import type { MediaItem, Sequence } from '@shared/types';
import { useApp } from '../../app-store';
import { useEditor } from '../store';
import { sourceToProgram } from '../useEditorShortcuts';
import { deleteSequence, duplicateSequence, importMediaDialog, importProject, newSequence, relinkMedia } from '../project-actions';
import { createProxy } from '../monitor/proxy';

/* ------------------------------------------------------------ rename input */

export function RenameInput({ value, onDone }: { value: string; onDone: (name: string | null) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const finish = (v: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(v);
  };
  return (
    <input
      ref={ref}
      className="input pp-rename"
      defaultValue={value}
      aria-label="New name"
      spellCheck={false}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') finish(e.currentTarget.value);
        if (e.key === 'Escape') finish(null);
      }}
      onBlur={(e) => finish(e.currentTarget.value)}
    />
  );
}

/* --------------------------------------------------------- sequence items */

interface SeqItemProps {
  seq: Sequence;
  media: MediaItem[];
  active: boolean;
  selected: boolean;
  renaming: boolean;
  onRenamed: (name: string | null) => void;
  onClick: (e: React.MouseEvent) => void;
  onContextMenu: (e: React.MouseEvent) => void;
}

function seqPoster(seq: Sequence, media: MediaItem[]): string | undefined {
  const first = [...seq.clips].filter((c) => c.type === 'media').sort((a, b) => a.start - b.start)[0];
  if (!first || first.type !== 'media') return undefined;
  return media.find((m) => m.id === first.mediaId)?.thumbnail;
}

export function SequenceTile({ seq, media, active, selected, renaming, onRenamed, onClick, onContextMenu, size }: SeqItemProps & { size: number }) {
  const poster = seqPoster(seq, media);
  const dur = sequenceDuration(seq);
  return (
    <div
      className={`pp-tile pp-seq ${selected ? 'selected' : ''} ${active ? 'active-seq' : ''}`}
      onClick={onClick}
      onContextMenu={onContextMenu}
      onDoubleClick={(e) => {
        e.stopPropagation();
        useEditor.getState().setActiveSequence(seq.id);
      }}
      title={`${seq.name}\n${seq.settings.width}×${seq.settings.height} · ${seq.settings.fps} fps · ${seq.clips.length} clips\nDouble-click to open in the Timeline`}
    >
      <div className="pp-thumb" style={{ height: Math.round((size * 9) / 16) }}>
        {poster ? <img src={poster} alt="" draggable={false} /> : <span className="pp-thumb-icon"><Clapperboard size={22} /></span>}
        <span className="pp-seq-badge">
          <Clapperboard size={10} /> SEQ
        </span>
        <span className="pp-dur tc">{formatDuration(dur)}</span>
        {active && <span className="pp-flag accent">Open</span>}
      </div>
      <div className="pp-name">{renaming ? <RenameInput value={seq.name} onDone={onRenamed} /> : seq.name}</div>
    </div>
  );
}

export function SequenceRow({ seq, active, selected, renaming, onRenamed, onClick, onContextMenu }: SeqItemProps) {
  return (
    <div
      role="row"
      className={`pp-row ${selected ? 'selected' : ''}`}
      onClick={onClick}
      onContextMenu={onContextMenu}
      onDoubleClick={(e) => {
        e.stopPropagation();
        useEditor.getState().setActiveSequence(seq.id);
      }}
      title="Double-click to open in the Timeline"
    >
      <span className="pp-cell name">
        <span className="pp-kind sequence">
          <Clapperboard size={11} />
        </span>
        <span className="pp-ellipsis">{renaming ? <RenameInput value={seq.name} onDone={onRenamed} /> : seq.name}</span>
        {active && <span className="pp-flag accent inline">Open</span>}
      </span>
      <span className="pp-cell tc">{formatDuration(sequenceDuration(seq))}</span>
      <span className="pp-cell">
        {seq.settings.width}×{seq.settings.height}
      </span>
      <span className="pp-cell">{seq.settings.fps}</span>
      <span className="pp-cell">Sequence</span>
      <span className="pp-cell num">{seq.clips.length}</span>
    </div>
  );
}

/* ------------------------------------------------------------- menus */

export type BinMenuTarget = { kind: 'empty' } | { kind: 'media'; id: string } | { kind: 'sequence'; id: string };

export interface MenuItem {
  label: string;
  hint?: string;
  danger?: boolean;
  disabled?: boolean;
  run: () => void;
}
type MenuEntry = MenuItem | 'sep';

/** Fixed-position context menu that stays inside the window. */
export function BinContextMenu({ x, y, items, onClose }: { x: number; y: number; items: MenuEntry[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPos({ left: Math.min(x, window.innerWidth - r.width - 6), top: Math.min(y, window.innerHeight - r.height - 6) });
  }, [x, y]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('blur', onClose);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('blur', onClose);
    };
  }, [onClose]);
  return (
    <>
      <div className="pp-menu-scrim" onMouseDown={onClose} onContextMenu={(e) => { e.preventDefault(); onClose(); }} />
      <div ref={ref} className="pp-menu pp-ctx" role="menu" style={pos}>
        {items.map((it, i) =>
          it === 'sep' ? (
            <div key={`s${i}`} className="pp-menu-sep" role="separator" />
          ) : (
            <button
              key={it.label}
              type="button"
              role="menuitem"
              disabled={it.disabled}
              className={it.danger ? 'danger' : ''}
              onClick={() => {
                onClose();
                it.run();
              }}
            >
              <span>{it.label}</span>
              {it.hint && <span className="pp-menu-hint">{it.hint}</span>}
            </button>
          ),
        )}
      </div>
    </>
  );
}

const mod = () => (window.api.platform === 'darwin' ? '⌘' : 'Ctrl+');

interface MenuContext {
  target: BinMenuTarget;
  startRename: (id: string) => void;
  deleteMedia: (ids: string[]) => void;
  graphics: { id: string; label: string }[];
  addGraphic: (id: string) => void;
}

/** "New Sequence from Clip": a sequence matching the clip's size and rate, with the clip edited in. */
function sequenceFromClip(m: MediaItem): void {
  const st = useEditor.getState();
  const base = st.project.sequences.find((s) => s.id === st.project.activeSequenceId)!.settings;
  const even = (n: number) => Math.max(16, Math.round(n / 2) * 2);
  const settings = {
    ...base,
    width: m.width ? even(m.width) : base.width,
    height: m.height ? even(m.height) : base.height,
    fps: m.fps && m.fps > 1 && m.fps <= 120 ? Math.round(m.fps * 1000) / 1000 : base.fps,
  };
  const id = newSequence(m.name.replace(/\.[^.]+$/, ''), settings);
  useEditor.getState().edit('Add Clip', (_p, seq) => {
    if (seq.id !== id) return;
    const v = seq.tracks.find((t) => t.kind === 'video');
    const a = seq.tracks.find((t) => t.kind === 'audio');
    placeMedia(seq, m, { at: 0, videoTrackId: v?.id ?? null, audioTrackId: a?.id ?? null, mode: 'overwrite' });
  });
}

export function buildBinMenu(ctx: MenuContext): MenuEntry[] {
  const st = useEditor.getState();
  const app = useApp.getState();
  const k = mod();
  if (ctx.target.kind === 'media') {
    const m = st.project.media.find((x) => x.id === (ctx.target as { id: string }).id);
    if (!m) return [];
    const canEdit = !m.missing;
    const needsProxy = !m.previewable && !m.proxyPath && !m.missing && m.kind !== 'image';
    return [
      { label: 'Open in Source Monitor', run: () => st.loadSource(m.id) },
      { label: 'Insert at Playhead', hint: ',', disabled: !canEdit, run: () => { st.loadSource(m.id); sourceToProgram('insert'); } },
      { label: 'Overwrite at Playhead', hint: '.', disabled: !canEdit, run: () => { st.loadSource(m.id); sourceToProgram('overwrite'); } },
      { label: 'New Sequence from Clip', disabled: !canEdit || m.kind === 'audio', run: () => sequenceFromClip(m) },
      'sep',
      { label: 'Rename', run: () => ctx.startRename(m.id) },
      { label: window.api.platform === 'darwin' ? 'Reveal in Finder' : 'Show in Explorer', disabled: !!m.missing, run: () => void window.api.revealInFolder(m.path) },
      { label: m.missing ? 'Relink Media…' : 'Replace Media…', run: () => void relinkMedia(m.id) },
      ...(needsProxy ? [{ label: 'Create Proxy', run: () => void createProxy(m) } as MenuItem] : []),
      'sep',
      { label: 'Delete', hint: '⌫', danger: true, run: () => ctx.deleteMedia([m.id]) },
    ];
  }
  if (ctx.target.kind === 'sequence') {
    const seq = st.project.sequences.find((x) => x.id === (ctx.target as { id: string }).id);
    if (!seq) return [];
    return [
      { label: 'Open in Timeline', run: () => st.setActiveSequence(seq.id) },
      { label: 'Rename', run: () => ctx.startRename(seq.id) },
      { label: 'Duplicate', run: () => duplicateSequence(seq.id) },
      { label: 'Sequence Settings…', run: () => app.setDialog({ kind: 'sequenceSettings', sequenceId: seq.id }) },
      'sep',
      { label: 'Delete Sequence', danger: true, disabled: st.project.sequences.length <= 1, run: () => void deleteSequence(seq.id) },
    ];
  }
  return [
    { label: 'Import Media…', hint: `${k}I`, run: () => void importMediaDialog() },
    { label: 'New Sequence…', hint: `${k}N`, run: () => app.setDialog({ kind: 'newSequence' }) },
    'sep',
    ...ctx.graphics.map((g) => ({ label: `New ${g.label}`, run: () => ctx.addGraphic(g.id) }) as MenuItem),
    'sep',
    { label: 'Import Project…', run: () => void importProject() },
    { label: 'Export Project Package…', run: () => app.setDialog({ kind: 'exportPackage' }) },
    { label: 'Project Settings…', run: () => app.setDialog({ kind: 'projectSettings' }) },
  ];
}

export function MenuHost({ menu, onClose, ctx }: { menu: { x: number; y: number; target: BinMenuTarget } | null; onClose: () => void; ctx: Omit<MenuContext, 'target'> }): ReactNode {
  if (!menu) return null;
  return <BinContextMenu x={menu.x} y={menu.y} items={buildBinMenu({ ...ctx, target: menu.target })} onClose={onClose} />;
}
