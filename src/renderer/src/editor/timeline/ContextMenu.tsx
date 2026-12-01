/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  addTrack,
  addTransitionAt,
  closeGapAt,
  deleteClips,
  linkClips,
  razorClip,
  removeMarker,
  removeTrack,
  removeTransition,
  renameClip,
  setClipSpeed,
  setClipsEnabled,
  setTransitionDuration,
  unlinkClips,
} from '@shared/ops';
import { clipEnd, clipsOnTrack, EPS } from '@shared/model';
import { shortcut } from '../../pages/page-utils';
import { getSequence, useEditor } from '../store';
import { useTimelineUi, type MenuTarget } from './tl-store';

type Item =
  | { kind: 'item'; label: string; hint?: string; disabled?: boolean; danger?: boolean; run(): void }
  | { kind: 'sep' }
  | { kind: 'custom'; node: ReactNode };

const close = () => useTimelineUi.getState().set({ menu: null });

/** Right-click menu for clips, transitions, tracks, markers and empty lane space. */
export function TimelineContextMenu() {
  const menu = useTimelineUi((s) => s.menu);
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);

  useEffect(() => {
    setRenaming(null);
    if (!menu) return;
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        close();
      }
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('blur', close);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('blur', close);
      window.removeEventListener('resize', close);
    };
  }, [menu]);

  useLayoutEffect(() => {
    if (!menu || !ref.current) {
      setPos(null);
      return;
    }
    const r = ref.current.getBoundingClientRect();
    const x = Math.min(menu.x, window.innerWidth - r.width - 6);
    const y = menu.y + r.height > window.innerHeight - 6 ? Math.max(6, menu.y - r.height) : menu.y;
    setPos({ x: Math.max(6, x), y });
  }, [menu, renaming]);

  if (!menu) return null;
  const items = buildItems(menu.target, setRenaming);
  if (!items.length) return null;

  return createPortal(
    <div
      ref={ref}
      className="tl-menu"
      role="menu"
      style={{ left: pos?.x ?? menu.x, top: pos?.y ?? menu.y, visibility: pos ? 'visible' : 'hidden' }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {renaming ? (
        <RenameField clipId={renaming} />
      ) : (
        items.map((it, i) =>
          it.kind === 'sep' ? (
            <div key={i} className="tl-menu-sep" />
          ) : it.kind === 'custom' ? (
            <div key={i}>{it.node}</div>
          ) : (
            <button
              key={i}
              role="menuitem"
              className={`tl-menu-item ${it.danger ? 'danger' : ''}`}
              disabled={it.disabled}
              onClick={() => {
                it.run();
                if (it.label !== 'Rename…') close();
              }}
            >
              <span>{it.label}</span>
              {it.hint && <span className="tl-menu-hint">{it.hint}</span>}
            </button>
          ),
        )
      )}
    </div>,
    document.body,
  );
}

function RenameField({ clipId }: { clipId: string }) {
  const clip = getSequence().clips.find((c) => c.id === clipId);
  const [value, setValue] = useState(clip?.name ?? '');
  if (!clip) return null;
  const commit = () => {
    if (value.trim() && value.trim() !== clip.name) useEditor.getState().edit('Rename Clip', (_p, seq) => renameClip(seq, clipId, value));
    close();
  };
  return (
    <div className="tl-menu-rename">
      <input
        className="input"
        autoFocus
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onFocus={(e) => e.target.select()}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
          if (e.key === 'Escape') close();
          e.stopPropagation();
        }}
      />
      <button className="btn sm primary" onClick={commit}>
        Rename
      </button>
    </div>
  );
}

const SPEEDS = [0.25, 0.5, 1, 1.5, 2, 4];

function buildItems(target: MenuTarget, startRename: (id: string) => void): Item[] {
  const s = useEditor.getState();
  const seq = getSequence();
  const edit = s.edit;
  const media = new Map(s.project.media.map((m) => [m.id, m]));

  if (target.kind === 'clip') {
    const clip = seq.clips.find((c) => c.id === target.clipId);
    if (!clip) return [];
    const ids = s.selection.includes(clip.id) ? s.selection : [clip.id];
    const sel = seq.clips.filter((c) => ids.includes(c.id));
    const linked = sel.some((c) => c.linkId && seq.clips.some((x) => x.id !== c.id && x.linkId === c.linkId));
    const canLink = !linked && sel.length >= 2;
    const ph = s.playhead;
    const inside = ph > clip.start + EPS && ph < clipEnd(clip) - EPS;
    const anyEnabled = sel.some((c) => !c.disabled);
    const track = seq.tracks.find((t) => t.id === clip.trackId);
    const trType = track?.kind === 'audio' ? 'audioCrossfade' : 'dissolve';
    const items: Item[] = [
      {
        kind: 'item',
        label: 'Cut at Playhead',
        hint: shortcut('Cmd+K'),
        disabled: !inside,
        run: () => edit('Razor', (_p, sq) => razorClip(sq, clip.id, ph, s.linkedSelection)),
      },
    ];
    if (clip.type === 'media') {
      items.push({
        kind: 'item',
        label: 'Match Frame',
        hint: 'dbl-click',
        disabled: !media.get(clip.mediaId),
        run: () => {
          const t = inside ? clip.in + (ph - clip.start) * clip.speed : clip.in;
          s.loadSource(clip.mediaId);
          useEditor.getState().setSourceTime(t);
        },
      });
    }
    items.push(
      { kind: 'sep' },
      {
        kind: 'item',
        label: anyEnabled ? 'Disable' : 'Enable',
        run: () => edit(anyEnabled ? 'Disable Clip' : 'Enable Clip', (_p, sq) => setClipsEnabled(sq, ids, !anyEnabled)),
      },
      linked
        ? { kind: 'item', label: 'Unlink', run: () => edit('Unlink', (_p, sq) => unlinkClips(sq, ids)) }
        : { kind: 'item', label: 'Link', disabled: !canLink, run: () => edit('Link', (_p, sq) => void linkClips(sq, ids)) },
      { kind: 'item', label: 'Rename…', run: () => startRename(clip.id) },
    );
    if (clip.type === 'media') {
      items.push({
        kind: 'custom',
        node: (
          <div className="tl-menu-row">
            <span className="tl-menu-row-label">Speed</span>
            {SPEEDS.map((v) => (
              <button
                key={v}
                className={`tl-menu-chip ${Math.abs(clip.speed - v) < 1e-3 ? 'on' : ''}`}
                onClick={() => {
                  edit('Speed', (_p, sq) => {
                    for (const id of ids) setClipSpeed(sq, id, v, media, false);
                  });
                  close();
                }}
              >
                {v * 100}%
              </button>
            ))}
          </div>
        ),
      });
    }
    items.push(
      { kind: 'sep' },
      {
        kind: 'item',
        label: 'Add Transition at Start',
        run: () => edit('Add Transition', (_p, sq) => void addTransitionAt(sq, clip.trackId, clip.start, trType, undefined, 0.001)),
      },
      {
        kind: 'item',
        label: 'Add Transition at End',
        run: () => edit('Add Transition', (_p, sq) => void addTransitionAt(sq, clip.trackId, clipEnd(clip), trType, undefined, 0.001)),
      },
      { kind: 'sep' },
      {
        kind: 'item',
        label: 'Ripple Delete',
        hint: window.api.platform === 'darwin' ? '⇧⌫' : 'Shift+Del',
        run: () => {
          edit('Ripple Delete', (_p, sq) => deleteClips(sq, ids, true, s.linkedSelection));
          s.setSelection([]);
        },
      },
      {
        kind: 'item',
        label: 'Delete',
        hint: '⌫',
        danger: true,
        run: () => {
          edit('Delete', (_p, sq) => deleteClips(sq, ids, false, s.linkedSelection));
          s.setSelection([]);
        },
      },
    );
    return items;
  }

  if (target.kind === 'transition') {
    const tr = seq.transitions.find((x) => x.id === target.transitionId);
    if (!tr) return [];
    return [
      {
        kind: 'custom',
        node: (
          <div className="tl-menu-row">
            <span className="tl-menu-row-label">Duration</span>
            {[0.25, 0.5, 1, 2].map((d) => (
              <button
                key={d}
                className={`tl-menu-chip ${Math.abs(tr.duration - d) < 0.02 ? 'on' : ''}`}
                onClick={() => {
                  edit('Transition Duration', (_p, sq) => setTransitionDuration(sq, tr.id, d));
                  close();
                }}
              >
                {d}s
              </button>
            ))}
          </div>
        ),
      },
      { kind: 'sep' },
      {
        kind: 'item',
        label: 'Delete Transition',
        hint: '⌫',
        danger: true,
        run: () => {
          edit('Delete Transition', (_p, sq) => removeTransition(sq, tr.id));
          s.setSelection([]);
        },
      },
    ];
  }

  if (target.kind === 'marker') {
    const m = seq.markers.find((x) => x.id === target.markerId);
    if (!m) return [];
    return [
      { kind: 'item', label: 'Go to Marker', run: () => s.setPlayhead(m.time) },
      { kind: 'item', label: 'Delete Marker', danger: true, run: () => edit('Delete Marker', (_p, sq) => removeMarker(sq, m.id)) },
    ];
  }

  const trackItems = (trackId: string | null): Item[] => {
    const track = trackId ? seq.tracks.find((t) => t.id === trackId) : undefined;
    const sameKind = track ? seq.tracks.filter((t) => t.kind === track.kind).length : 0;
    const items: Item[] = [
      { kind: 'item', label: 'Add Video Track', run: () => edit('Add Track', (_p, sq) => void addTrack(sq, 'video')) },
      { kind: 'item', label: 'Add Audio Track', run: () => edit('Add Track', (_p, sq) => void addTrack(sq, 'audio')) },
    ];
    if (track) {
      const count = seq.clips.filter((c) => c.trackId === track.id).length;
      items.push(
        { kind: 'sep' },
        {
          kind: 'item',
          label: track.locked ? `Unlock ${track.name}` : `Lock ${track.name}`,
          run: () =>
            edit(track.locked ? 'Unlock Track' : 'Lock Track', (_p, sq) => {
              const t = sq.tracks.find((x) => x.id === track.id);
              if (t) t.locked = !t.locked;
            }),
        },
        {
          kind: 'item',
          label: `Delete ${track.name}${count ? ` (${count} clip${count > 1 ? 's' : ''})` : ''}`,
          danger: true,
          disabled: sameKind <= 1,
          run: () => edit('Delete Track', (_p, sq) => removeTrack(sq, track.id)),
        },
      );
    }
    return items;
  };

  if (target.kind === 'track') return trackItems(target.trackId);

  // empty lane space
  const items: Item[] = [];
  if (target.trackId) {
    const clips = clipsOnTrack(seq, target.trackId);
    const inGap = clips.some((c) => c.start > target.time + EPS) && !clips.some((c) => c.start <= target.time + EPS && clipEnd(c) > target.time + EPS);
    const trackId = target.trackId;
    items.push({
      kind: 'item',
      label: 'Ripple Delete Gap',
      disabled: !inGap,
      run: () => edit('Ripple Delete Gap', (_p, sq) => closeGapAt(sq, trackId, target.time)),
    });
    items.push({ kind: 'sep' });
  }
  return [...items, ...trackItems(target.trackId)];
}
