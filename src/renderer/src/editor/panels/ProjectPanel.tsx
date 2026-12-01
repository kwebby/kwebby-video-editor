/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AudioLines,
  BookmarkPlus,
  ChevronRight,
  Circle,
  Film,
  FolderInput,
  Image as ImageIcon,
  LayoutGrid,
  List,
  Plus,
  Search,
  Square,
  Trash,
  Type,
  Undo2,
  WandSparkles,
  X,
} from 'lucide-react';
import { DEFAULT_GRAPHIC_DURATION, createShapeClip, createTextClip, getActiveSequence } from '@shared/model';
import { addMarker, addTransitionAt, cleanupTransitions, freeVideoTrack, placeGraphic } from '@shared/ops';
import { formatDuration, toTimecode } from '@shared/time';
import type { Clip, MediaItem, Sequence, TransitionType } from '@shared/types';
import { Panel } from '../../components/Panel';
import { useApp } from '../../app-store';
import { shortcut } from '../../pages/page-utils';
import { useEditor, useSequence } from '../store';
import { deleteSequence, importMedia, importMediaDialog, renameMedia, renameSequence } from '../project-actions';
import { MenuHost, RenameInput, SequenceRow, SequenceTile, type BinMenuTarget } from './BinExtras';
import { graphicBounds } from '../graphics';
import { TRANSITIONS, transitionLabel, type TransitionInfo } from '../monitor/transitions';
import { createProxy, proxyJobFor, useProxyJobWatcher } from '../monitor/proxy';
import './panels.css';

/** dataTransfer types this panel sets (the timeline reads them on drop). */
export const DND_MEDIA = 'application/x-clipforge-media';
export const DND_MEDIA_LIST = 'application/x-clipforge-media-list';
export const DND_TRANSITION = 'application/x-clipforge-transition';
export const DND_GRAPHIC = 'application/x-clipforge-graphic';

type Tab = 'project' | 'effects' | 'markers' | 'history';

const store = {
  get<T>(key: string, fallback: T): T {
    try {
      const v = localStorage.getItem(`project-panel:${key}`);
      return v === null ? fallback : (JSON.parse(v) as T);
    } catch {
      return fallback;
    }
  },
  set(key: string, value: unknown) {
    try {
      localStorage.setItem(`project-panel:${key}`, JSON.stringify(value));
    } catch {
      /* ignore */
    }
  },
};

/** Project bin + Effects + Markers + History, like Premiere's bottom-left panel group. */
export function ProjectPanel() {
  const [tab, setTab] = useState<Tab>(() => store.get<Tab>('tab', 'project'));
  const projectName = useEditor((s) => s.project.name);
  const focused = useEditor((s) => s.focus === 'project');
  useProxyJobWatcher();
  useEffect(() => store.set('tab', tab), [tab]);
  return (
    <Panel
      tabs={[
        { id: 'project', label: `Project: ${projectName}` },
        { id: 'effects', label: 'Effects' },
        { id: 'markers', label: 'Markers' },
        { id: 'history', label: 'History' },
      ]}
      active={tab}
      onTab={(id) => setTab(id as Tab)}
      focused={focused}
      onFocus={() => useEditor.getState().setFocus('project')}
      className="project-panel"
    >
      {tab === 'project' && <ProjectTab />}
      {tab === 'effects' && <EffectsTab />}
      {tab === 'markers' && <MarkersTab />}
      {tab === 'history' && <HistoryTab />}
    </Panel>
  );
}

/* =================================================================== project */

type SortKey = 'name' | 'duration' | 'kind';

function ProjectTab() {
  const media = useEditor((s) => s.project.media);
  const sequences = useEditor((s) => s.project.sequences);
  const jobs = useApp((s) => s.jobs);
  const [query, setQuery] = useState('');
  const [view, setView] = useState<'grid' | 'list'>(() => store.get('view', 'grid'));
  const [size, setSize] = useState<number>(() => store.get('thumb', 120));
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [dropping, setDropping] = useState(false);
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'name', dir: 1 });
  const [menu, setMenu] = useState(false);
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; target: BinMenuTarget } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const activeSeqId = useEditor((s) => s.project.activeSequenceId);
  const anchor = useRef<string | null>(null);

  useEffect(() => store.set('view', view), [view]);
  useEffect(() => store.set('thumb', size), [size]);

  const usage = useMemo(() => {
    const u = new Map<string, number>();
    for (const s of sequences) for (const c of s.clips) if (c.type === 'media') u.set(c.mediaId, (u.get(c.mediaId) ?? 0) + 1);
    return u;
  }, [sequences]);

  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q ? media.filter((m) => m.name.toLowerCase().includes(q) || (m.videoCodec ?? '').includes(q)) : [...media];
    if (view === 'list') {
      list.sort((a, b) => {
        const k = sort.key;
        const r = k === 'duration' ? a.duration - b.duration : k === 'kind' ? a.kind.localeCompare(b.kind) : a.name.localeCompare(b.name, undefined, { numeric: true });
        return r * sort.dir;
      });
    }
    return list;
  }, [media, query, view, sort]);

  const seqItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? sequences.filter((s) => s.name.toLowerCase().includes(q)) : sequences;
  }, [sequences, query]);

  // drop stale selection
  useEffect(() => {
    setSelected((prev) => {
      const ids = new Set([...media.map((m) => m.id), ...sequences.map((s) => s.id)]);
      const next = new Set([...prev].filter((id) => ids.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [media, sequences]);

  const openMenu = (e: React.MouseEvent, target: BinMenuTarget) => {
    e.preventDefault();
    e.stopPropagation();
    if (target.kind !== 'empty' && !selected.has(target.id)) setSelected(new Set([target.id]));
    setCtxMenu({ x: e.clientX, y: e.clientY, target });
  };

  const finishRename = (id: string, name: string | null) => {
    setRenaming(null);
    if (name === null) return;
    if (sequences.some((s) => s.id === id)) renameSequence(id, name);
    else renameMedia(id, name);
  };

  const onItemClick = (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    if (e.shiftKey && anchor.current) {
      const ids = [...seqItems.map((x) => x.id), ...items.map((m) => m.id)];
      const a = ids.indexOf(anchor.current);
      const b = ids.indexOf(id);
      if (a >= 0 && b >= 0) {
        const [lo, hi] = a < b ? [a, b] : [b, a];
        setSelected(new Set(ids.slice(lo, hi + 1)));
        return;
      }
    }
    if (e.metaKey || e.ctrlKey) {
      setSelected((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
    } else setSelected(new Set([id]));
    anchor.current = id;
  };

  const onDragStart = (e: React.DragEvent, m: MediaItem) => {
    const ids = selected.has(m.id) ? [...selected] : [m.id];
    e.dataTransfer.effectAllowed = 'copy';
    e.dataTransfer.setData(DND_MEDIA, m.id);
    e.dataTransfer.setData(DND_MEDIA_LIST, JSON.stringify(ids));
    if (m.thumbnail) {
      const img = new Image();
      img.src = m.thumbnail;
      e.dataTransfer.setDragImage(img, 32, 18);
    }
  };

  const deleteSelected = (only?: string[]) => {
    const all = new Set(only ?? selected);
    if (!all.size) return;
    for (const s of sequences) if (all.has(s.id)) deleteSequence(s.id);
    const ids = new Set([...all].filter((id) => media.some((m) => m.id === id)));
    if (!ids.size) {
      setSelected(new Set());
      return;
    }
    const st = useEditor.getState();
    const clipsUsing = st.project.sequences.reduce((n, s) => n + s.clips.filter((c) => c.type === 'media' && ids.has(c.mediaId)).length, 0);
    const label = ids.size === 1 ? st.project.media.find((m) => ids.has(m.id))?.name ?? 'item' : `${ids.size} items`;
    if (clipsUsing > 0 && !window.confirm(`${label} ${ids.size === 1 ? 'is' : 'are'} used by ${clipsUsing} clip(s) in your sequences.\n\nRemove ${ids.size === 1 ? 'it' : 'them'} from the project and delete those clips?`)) return;
    st.edit(`Delete ${label}`, (p) => {
      p.media = p.media.filter((m) => !ids.has(m.id));
      for (const s of p.sequences) {
        s.clips = s.clips.filter((c) => c.type !== 'media' || !ids.has(c.mediaId));
        cleanupTransitions(s);
      }
    });
    if (st.sourceMediaId && ids.has(st.sourceMediaId)) st.loadSource(null);
    setSelected(new Set());
  };

  const onDrop = (e: React.DragEvent) => {
    setDropping(false);
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    const paths = [...e.dataTransfer.files].map((f) => window.api.pathForFile(f)).filter(Boolean);
    if (paths.length) void importMedia(paths);
  };

  return (
    <div
      className={`pp-root ${dropping ? 'dropping' : ''}`}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
        if (!dropping) setDropping(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target || !e.currentTarget.contains(e.relatedTarget as Node)) setDropping(false);
      }}
      onDrop={onDrop}
    >
      <div className="pp-toolbar">
        <label className="pp-search">
          <Search size={13} />
          <input
            className="input"
            placeholder="Search"
            value={query}
            aria-label="Search media"
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setQuery('');
              e.stopPropagation();
            }}
          />
          {query && (
            <button type="button" className="icon-btn sm" onClick={() => setQuery('')} aria-label="Clear search" title="Clear search">
              <X size={12} />
            </button>
          )}
        </label>
        <span className="pp-count">
          {query ? `${items.length + seqItems.length} of ${media.length + sequences.length}` : media.length + sequences.length} item{media.length + sequences.length === 1 ? '' : 's'}
          {selected.size > 0 && `, ${selected.size} selected`}
        </span>
      </div>

      <div
        className="pp-body"
        onClick={() => setSelected(new Set())}
        onDoubleClick={(e) => {
          // Premiere: double-click an empty part of the bin to import
          if ((e.target as HTMLElement).closest('.pp-tile, .pp-row, button, input')) return;
          void importMediaDialog();
        }}
        onContextMenu={(e) => openMenu(e, { kind: 'empty' })}
        title=""
      >
        {items.length === 0 && seqItems.length === 0 && query ? (
          <div className="empty">No items match “{query}”</div>
        ) : view === 'grid' ? (
          <div className="pp-grid" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${size}px, 1fr))` }}>
            {seqItems.map((sq) => (
              <SequenceTile
                key={sq.id}
                seq={sq}
                media={media}
                size={size}
                active={sq.id === activeSeqId}
                selected={selected.has(sq.id)}
                renaming={renaming === sq.id}
                onRenamed={(n) => finishRename(sq.id, n)}
                onClick={(e) => onItemClick(e, sq.id)}
                onContextMenu={(e) => openMenu(e, { kind: 'sequence', id: sq.id })}
              />
            ))}
            {items.map((m) => (
              <MediaTile
                key={m.id}
                media={m}
                size={size}
                selected={selected.has(m.id)}
                uses={usage.get(m.id) ?? 0}
                job={proxyJobFor(m.id, jobs)}
                renaming={renaming === m.id}
                onRenamed={(n) => finishRename(m.id, n)}
                onClick={(e) => onItemClick(e, m.id)}
                onContextMenu={(e) => openMenu(e, { kind: 'media', id: m.id })}
                onDragStart={(e) => onDragStart(e, m)}
              />
            ))}
          </div>
        ) : (
          <MediaList
            items={items}
            sequences={seqItems}
            activeSeqId={activeSeqId}
            selected={selected}
            usage={usage}
            sort={sort}
            setSort={setSort}
            renaming={renaming}
            onRenamed={finishRename}
            onItemClick={onItemClick}
            onContextMenu={openMenu}
            onDragStart={onDragStart}
          />
        )}
        {media.length === 0 && !query && (
          <div className="empty pp-empty">
            <FolderInput size={24} />
            <span>Import media to start</span>
            <span className="muted">Double-click here, drop files, or click Import</span>
            <button type="button" className="btn sm primary" onClick={() => void importMediaDialog()}>
              <FolderInput size={13} /> Import…
            </button>
          </div>
        )}
        {dropping && (
          <div className="pp-drop">
            <FolderInput size={22} />
            <span>Drop to import</span>
          </div>
        )}
      </div>

      <div className="pp-footer">
        <button type="button" className={`icon-btn sm ${view === 'list' ? 'active' : ''}`} onClick={() => setView('list')} title="List view" aria-label="List view" aria-pressed={view === 'list'}>
          <List size={14} />
        </button>
        <button type="button" className={`icon-btn sm ${view === 'grid' ? 'active' : ''}`} onClick={() => setView('grid')} title="Icon view" aria-label="Icon view" aria-pressed={view === 'grid'}>
          <LayoutGrid size={14} />
        </button>
        {view === 'grid' && (
          <input
            type="range"
            className="pp-size"
            min={80}
            max={240}
            value={size}
            onChange={(e) => setSize(Number(e.target.value))}
            aria-label="Thumbnail size"
            title="Thumbnail size"
          />
        )}
        <div className="spacer" />
        <button type="button" className="icon-btn sm" onClick={() => void importMediaDialog()} title={`Import media (${shortcut('Cmd+I')})`} aria-label="Import media">
          <FolderInput size={14} />
        </button>
        <div className="pp-menu-wrap">
          <button type="button" className={`icon-btn sm ${menu ? 'active' : ''}`} onClick={() => setMenu((v) => !v)} title="New item" aria-label="New item" aria-haspopup="menu" aria-expanded={menu}>
            <Plus size={14} />
          </button>
          {menu && (
            <>
              <div className="pp-menu-scrim" onClick={() => setMenu(false)} />
              <div className="pp-menu" role="menu">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenu(false);
                    useApp.getState().setDialog({ kind: 'newSequence' });
                  }}
                >
                  <Film size={13} /> Sequence…
                </button>
                {GRAPHIC_PRESETS.map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenu(false);
                      addGraphicPreset(g.id);
                    }}
                  >
                    <g.icon size={13} /> {g.label}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
        <button type="button" className="icon-btn sm" onClick={() => deleteSelected()} disabled={!selected.size} title="Clear (delete selected items)" aria-label="Delete selected items">
          <Trash size={14} />
        </button>
      </div>
      <MenuHost
        menu={ctxMenu}
        onClose={() => setCtxMenu(null)}
        ctx={{
          startRename: (id) => setRenaming(id),
          deleteMedia: (ids) => deleteSelected(ids),
          graphics: GRAPHIC_PRESETS.map((g) => ({ id: g.id, label: g.label })),
          addGraphic: (id) => addGraphicPreset(id),
        }}
      />
    </div>
  );
}

/* ---------------------------------------------------------------- tiles */

const stripCache = new Map<string, Promise<string[]>>();
function loadStrip(m: MediaItem): Promise<string[]> {
  let p = stripCache.get(m.id);
  if (!p) {
    p = window.api.thumbnailStrip(m.path, 12, 96).catch(() => []);
    stripCache.set(m.id, p);
  }
  return p;
}

interface TileProps {
  media: MediaItem;
  size: number;
  selected: boolean;
  uses: number;
  job?: { progress: number };
  renaming: boolean;
  onRenamed: (name: string | null) => void;
  onClick: (e: React.MouseEvent) => void;
  onContextMenu: (e: React.MouseEvent) => void;
  onDragStart: (e: React.DragEvent) => void;
}

function MediaTile({ media: m, size, selected, uses, job, renaming, onRenamed, onClick, onContextMenu, onDragStart }: TileProps) {
  const [strip, setStrip] = useState<string[] | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const canScrub = m.kind === 'video' && !m.missing;
  const needsProxy = !m.previewable && !m.proxyPath && !m.missing && m.kind !== 'image';
  return (
    <div
      className={`pp-tile ${selected ? 'selected' : ''} ${m.missing ? 'missing' : ''}`}
      draggable={!renaming}
      onDragStart={onDragStart}
      onClick={onClick}
      onContextMenu={onContextMenu}
      onDoubleClick={(e) => {
        e.stopPropagation();
        useEditor.getState().loadSource(m.id);
      }}
      title={`${m.name}\n${m.path}\nDouble-click to open in the Source monitor · drag to the timeline`}
    >
      <div
        className="pp-thumb"
        style={{ height: Math.round((size * 9) / 16) }}
        onMouseMove={(e) => {
          if (!canScrub) return;
          const r = e.currentTarget.getBoundingClientRect();
          const f = Math.min(0.999, Math.max(0, (e.clientX - r.left) / r.width));
          setHover(f);
          if (!strip) void loadStrip(m).then((s) => s.length && setStrip(s));
        }}
        onMouseLeave={() => setHover(null)}
      >
        {hover !== null && strip ? (
          <img src={strip[Math.floor(hover * strip.length)]} alt="" draggable={false} />
        ) : m.thumbnail ? (
          <img src={m.thumbnail} alt="" draggable={false} />
        ) : m.kind === 'audio' ? (
          <MiniWave media={m} />
        ) : (
          <span className="pp-thumb-icon">{m.kind === 'image' ? <ImageIcon size={22} /> : <Film size={22} />}</span>
        )}
        {hover !== null && canScrub && <span className="pp-scrubline" style={{ left: `${hover * 100}%` }} />}
        <span className="pp-streams">
          {(m.hasVideo || m.kind === 'image') && (
            <span title="Video">
              <Film size={10} />
            </span>
          )}
          {m.hasAudio && (
            <span title="Audio">
              <AudioLines size={10} />
            </span>
          )}
        </span>
        <span className="pp-dur tc">{m.kind === 'image' ? 'Still' : hover !== null ? formatDuration(hover * m.duration) : formatDuration(m.duration)}</span>
        {m.missing && <span className="pp-flag danger">Offline</span>}
        {m.proxyPath && !m.missing && <span className="pp-flag accent" title={`Proxy: ${m.proxyPath}`}>Proxy</span>}
        {needsProxy && !job && (
          <button
            type="button"
            className="pp-flag warn pp-proxy-btn"
            title="This format can't be previewed directly. Create a lightweight 540p proxy for editing (export still uses the original)."
            onClick={(e) => {
              e.stopPropagation();
              void createProxy(m);
            }}
          >
            <WandSparkles size={10} /> Proxy
          </button>
        )}
        {job && (
          <span className="pp-job" title={`Creating proxy… ${Math.round(job.progress * 100)}%`}>
            <span style={{ width: `${Math.round(job.progress * 100)}%` }} />
          </span>
        )}
        {uses > 0 && <span className="pp-uses" title={`Used ${uses}× in sequences`} />}
      </div>
      <div className="pp-name">{renaming ? <RenameInput value={m.name} onDone={onRenamed} /> : m.name}</div>
    </div>
  );
}

function MiniWave({ media }: { media: MediaItem }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const c = ref.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.floor(c.clientWidth * dpr));
    const h = Math.max(1, Math.floor(c.clientHeight * dpr));
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d')!;
    ctx.clearRect(0, 0, w, h);
    const peaks = media.waveform;
    ctx.fillStyle = '#4ca86b';
    if (!peaks?.length) {
      ctx.fillRect(0, h / 2 - dpr / 2, w, dpr);
      return;
    }
    for (let x = 0; x < w; x++) {
      const i0 = Math.floor((x / w) * peaks.length);
      const i1 = Math.max(i0 + 1, Math.floor(((x + 1) / w) * peaks.length));
      let p = 0;
      for (let i = i0; i < i1; i++) p = Math.max(p, peaks[i] ?? 0);
      const a = Math.max(dpr, p * h * 0.42);
      ctx.fillRect(x, h / 2 - a, 1, a * 2);
    }
  }, [media.waveform]);
  return <canvas ref={ref} className="pp-wave" />;
}

/* ----------------------------------------------------------------- list */

interface ListProps {
  items: MediaItem[];
  sequences: Sequence[];
  activeSeqId: string;
  selected: Set<string>;
  usage: Map<string, number>;
  sort: { key: SortKey; dir: 1 | -1 };
  setSort: (s: { key: SortKey; dir: 1 | -1 }) => void;
  renaming: string | null;
  onRenamed: (id: string, name: string | null) => void;
  onItemClick: (e: React.MouseEvent, id: string) => void;
  onContextMenu: (e: React.MouseEvent, target: BinMenuTarget) => void;
  onDragStart: (e: React.DragEvent, m: MediaItem) => void;
}

function MediaList({ items, sequences, activeSeqId, selected, usage, sort, setSort, renaming, onRenamed, onItemClick, onContextMenu, onDragStart }: ListProps) {
  const head = (key: SortKey, label: string) => (
    <button type="button" className={`pp-th ${sort.key === key ? 'on' : ''}`} onClick={() => setSort({ key, dir: sort.key === key ? (-sort.dir as 1 | -1) : 1 })}>
      {label}
      {sort.key === key && <span className="pp-sort">{sort.dir === 1 ? '▲' : '▼'}</span>}
    </button>
  );
  return (
    <div className="pp-list" role="table">
      <div className="pp-row pp-head" role="row">
        {head('name', 'Name')}
        {head('duration', 'Duration')}
        <span className="pp-th">Frame size</span>
        <span className="pp-th">Rate</span>
        {head('kind', 'Codec')}
        <span className="pp-th num">Uses</span>
      </div>
      {sequences.map((sq) => (
        <SequenceRow
          key={sq.id}
          seq={sq}
          media={items}
          active={sq.id === activeSeqId}
          selected={selected.has(sq.id)}
          renaming={renaming === sq.id}
          onRenamed={(n) => onRenamed(sq.id, n)}
          onClick={(e) => onItemClick(e, sq.id)}
          onContextMenu={(e) => onContextMenu(e, { kind: 'sequence', id: sq.id })}
        />
      ))}
      {items.map((m) => (
        <div
          key={m.id}
          role="row"
          className={`pp-row ${selected.has(m.id) ? 'selected' : ''} ${m.missing ? 'missing' : ''}`}
          draggable={renaming !== m.id}
          onDragStart={(e) => onDragStart(e, m)}
          onClick={(e) => onItemClick(e, m.id)}
          onContextMenu={(e) => onContextMenu(e, { kind: 'media', id: m.id })}
          onDoubleClick={(e) => {
            e.stopPropagation();
            useEditor.getState().loadSource(m.id);
          }}
          title={m.path}
        >
          <span className="pp-cell name">
            <span className={`pp-kind ${m.kind}`}>{m.kind === 'audio' ? <AudioLines size={11} /> : m.kind === 'image' ? <ImageIcon size={11} /> : <Film size={11} />}</span>
            <span className="pp-ellipsis">{renaming === m.id ? <RenameInput value={m.name} onDone={(n) => onRenamed(m.id, n)} /> : m.name}</span>
            {m.missing && <span className="pp-flag danger inline">Offline</span>}
            {!m.previewable && !m.proxyPath && !m.missing && m.kind !== 'image' && (
              <button
                type="button"
                className="pp-flag warn inline pp-proxy-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  void createProxy(m);
                }}
                title="Create a preview proxy"
              >
                Proxy
              </button>
            )}
            {m.proxyPath && <span className="pp-flag accent inline">P</span>}
          </span>
          <span className="pp-cell tc">{m.kind === 'image' ? '—' : formatDuration(m.duration)}</span>
          <span className="pp-cell">{m.width && m.height ? `${m.width}×${m.height}` : '—'}</span>
          <span className="pp-cell">{m.fps ? `${Math.round(m.fps * 100) / 100}` : '—'}</span>
          <span className="pp-cell">{[m.videoCodec, m.audioCodec].filter(Boolean).join(' / ') || '—'}</span>
          <span className="pp-cell num">{usage.get(m.id) ?? 0}</span>
        </div>
      ))}
    </div>
  );
}

/* =================================================================== graphics */

interface GraphicPreset {
  id: string;
  label: string;
  icon: typeof Type;
  description: string;
  make(trackId: string, t: number, seq: Sequence): Clip;
}

const GRAPHIC_PRESETS: GraphicPreset[] = [
  {
    id: 'text',
    label: 'Text',
    icon: Type,
    description: 'Centered title text',
    make: (trackId, t, seq) => createTextClip(trackId, t, seq, 'Your text'),
  },
  {
    id: 'title',
    label: 'Title',
    icon: Type,
    description: 'Large bold title',
    make: (trackId, t, seq) => {
      const c = createTextClip(trackId, t, seq, 'Title');
      c.style.fontSize = Math.round(seq.settings.height * 0.11);
      c.style.fontWeight = 800;
      c.style.letterSpacing = Math.round(seq.settings.height * 0.002);
      return c;
    },
  },
  {
    id: 'lower-third',
    label: 'Lower third',
    icon: Type,
    description: 'Name and role on a dark plate, bottom left',
    make: (trackId, t, seq) => {
      const { width: W, height: H } = seq.settings;
      const c = createTextClip(trackId, t, seq, 'Name Surname\nTitle or role');
      c.name = 'Lower third';
      c.style.fontSize = Math.round(H * 0.042);
      c.style.fontWeight = 700;
      c.style.align = 'left';
      c.style.lineHeight = 1.3;
      c.style.background = '#101014e0';
      c.style.backgroundPadding = Math.round(H * 0.022);
      c.style.shadow = false;
      const b = graphicBounds(c, seq.settings);
      c.transform.x = Math.round(-W / 2 + W * 0.06 + b.width / 2);
      c.transform.y = Math.round(H / 2 - H * 0.12 - b.height / 2);
      return c;
    },
  },
  {
    id: 'subtitle',
    label: 'Subtitle bar',
    icon: Type,
    description: 'Caption-style text on a translucent bar',
    make: (trackId, t, seq) => {
      const H = seq.settings.height;
      const c = createTextClip(trackId, t, seq, 'Subtitle text goes here');
      c.name = 'Subtitle';
      c.style.fontSize = Math.round(H * 0.045);
      c.style.fontWeight = 600;
      c.style.background = '#00000099';
      c.style.backgroundPadding = Math.round(H * 0.014);
      c.style.shadow = false;
      const b = graphicBounds(c, seq.settings);
      c.transform.y = Math.round(H / 2 - H * 0.08 - b.height / 2);
      return c;
    },
  },
  {
    id: 'rect',
    label: 'Rectangle',
    icon: Square,
    description: 'Filled rectangle',
    make: (trackId, t, seq) => createShapeClip(trackId, t, seq, 'rect'),
  },
  {
    id: 'ellipse',
    label: 'Ellipse',
    icon: Circle,
    description: 'Filled circle',
    make: (trackId, t, seq) => {
      const d = Math.round(seq.settings.height * 0.3);
      return createShapeClip(trackId, t, seq, 'ellipse', { width: d, height: d });
    },
  },
];

/**
 * Add a graphic preset at `at` (default: the playhead) on `trackId` (overwriting what is there) or, when no track is
 * given, on the first free video track above V1. Returns the new clip id.
 */
export function addGraphicPreset(presetId: string, at?: number, trackId?: string): string | null {
  const preset = GRAPHIC_PRESETS.find((g) => g.id === presetId);
  if (!preset) return null;
  const st = useEditor.getState();
  let id: string | null = null;
  st.edit(`Add ${preset.label}`, (_p, s) => {
    const t = at ?? st.playhead;
    const dest = trackId && s.tracks.some((x) => x.id === trackId && x.kind === 'video' && !x.locked) ? trackId : freeVideoTrack(s, t, t + DEFAULT_GRAPHIC_DURATION);
    const c = preset.make(dest, t, s);
    placeGraphic(s, c);
    if (s.clips.includes(c)) id = c.id;
  });
  if (id) st.setSelection([id]);
  return id;
}

/* =================================================================== effects */

const GROUP_ORDER: TransitionInfo['group'][] = ['Dissolve', 'Wipe', 'Slide', 'Push', 'Iris', 'Zoom'];

/** Apply a transition at the edit point nearest the playhead on the targeted tracks (falls back to all tracks). */
export function applyTransitionAtPlayhead(type: TransitionType, duration: number): void {
  const st = useEditor.getState();
  const seq = getActiveSequence(st.project);
  const wantKind = type === 'audioCrossfade' ? 'audio' : 'video';
  const tryOn = (s: Sequence, onlyTargeted: boolean) => {
    let n = 0;
    for (const track of s.tracks) {
      if (track.kind !== wantKind || track.locked || (onlyTargeted && !track.targeted)) continue;
      if (addTransitionAt(s, track.id, st.playhead, type, duration, 2)) n++;
    }
    return n;
  };
  // dry run first so a no-op doesn't create an undo step
  let targeted = true;
  let n = tryOn(structuredClone(seq), true);
  if (!n) {
    targeted = false;
    n = tryOn(structuredClone(seq), false);
  }
  if (!n) {
    useApp.getState().notify(`No ${wantKind} edit point near the playhead`, 'info');
    return;
  }
  st.edit(`Apply ${transitionLabel(type)}`, (_p, s) => {
    tryOn(s, targeted);
  });
}

function EffectsTab() {
  const [query, setQuery] = useState('');
  const [sel, setSel] = useState<{ kind: 'transition' | 'graphic'; id: string } | null>(() => ({ kind: 'transition', id: 'dissolve' }));
  const [duration, setDuration] = useState<number>(() => store.get('trDur', 1));
  const [open, setOpen] = useState<Record<string, boolean>>(() => store.get('fxOpen', { video: true, audio: true, graphics: true }));
  useEffect(() => store.set('trDur', duration), [duration]);
  useEffect(() => store.set('fxOpen', open), [open]);
  const q = query.trim().toLowerCase();
  const match = (s: string) => !q || s.toLowerCase().includes(q);
  const video = TRANSITIONS.filter((t) => t.type !== 'audioCrossfade' && (match(t.label) || match(t.group)));
  const audio = TRANSITIONS.filter((t) => t.type === 'audioCrossfade' && match(t.label));
  const graphics = GRAPHIC_PRESETS.filter((g) => match(g.label) || match('graphics'));

  const group = (key: string, title: string, children: React.ReactNode, count: number) => (
    <div className="fx-group">
      <button type="button" className={`fx-group-head ${open[key] || q ? 'open' : ''}`} onClick={() => setOpen((o) => ({ ...o, [key]: !o[key] }))} aria-expanded={!!(open[key] || q)}>
        <ChevronRight size={12} className="chev" />
        <span>{title}</span>
        <span className="fx-count">{count}</span>
      </button>
      {(open[key] || q) && <div className="fx-items">{children}</div>}
    </div>
  );

  const trItem = (t: TransitionInfo) => (
    <div
      key={t.type}
      className={`fx-item ${sel?.kind === 'transition' && sel.id === t.type ? 'selected' : ''}`}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = 'copy';
        e.dataTransfer.setData(DND_TRANSITION, t.type);
      }}
      onClick={() => setSel({ kind: 'transition', id: t.type })}
      onDoubleClick={() => applyTransitionAtPlayhead(t.type, duration)}
      title={`${t.label} — drag onto a cut in the timeline, or double-click to apply at the playhead`}
    >
      <TransitionGlyph type={t.type} />
      <span>{t.label}</span>
    </div>
  );

  const selectedTr = sel?.kind === 'transition' ? (sel.id as TransitionType) : null;
  const selectedGraphic = sel?.kind === 'graphic' ? sel.id : null;

  return (
    <div className="fx-root">
      <div className="pp-toolbar">
        <label className="pp-search">
          <Search size={13} />
          <input
            className="input"
            placeholder="Search effects"
            value={query}
            aria-label="Search effects"
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setQuery('');
              e.stopPropagation();
            }}
          />
        </label>
      </div>
      <div className="fx-body">
        {video.length > 0 &&
          group(
            'video',
            'Video Transitions',
            GROUP_ORDER.map((g) => {
              const list = video.filter((t) => t.group === g);
              if (!list.length) return null;
              return (
                <div key={g} className="fx-sub">
                  <div className="fx-sub-title">{g}</div>
                  {list.map(trItem)}
                </div>
              );
            }),
            video.length,
          )}
        {audio.length > 0 && group('audio', 'Audio Transitions', <div className="fx-sub">{audio.map(trItem)}</div>, audio.length)}
        {graphics.length > 0 &&
          group(
            'graphics',
            'Graphics',
            <div className="fx-sub">
              {graphics.map((g) => (
                <div
                  key={g.id}
                  className={`fx-item ${selectedGraphic === g.id ? 'selected' : ''}`}
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.effectAllowed = 'copy';
                    e.dataTransfer.setData(DND_GRAPHIC, g.id);
                  }}
                  onClick={() => setSel({ kind: 'graphic', id: g.id })}
                  onDoubleClick={() => addGraphicPreset(g.id)}
                  title={`${g.label} — ${g.description}. Double-click to add at the playhead.`}
                >
                  <span className="fx-glyph graphic">
                    <g.icon size={11} />
                  </span>
                  <span>{g.label}</span>
                </div>
              ))}
            </div>,
            graphics.length,
          )}
        {!video.length && !audio.length && !graphics.length && <div className="empty">No effects match “{query}”</div>}
      </div>
      <div className="pp-footer fx-footer">
        {selectedGraphic ? (
          <button type="button" className="btn sm" onClick={() => addGraphicPreset(selectedGraphic)} title="Add the selected graphic at the playhead">
            <Plus size={12} /> Add at playhead
          </button>
        ) : (
          <>
            <button
              type="button"
              className="btn sm"
              disabled={!selectedTr}
              onClick={() => selectedTr && applyTransitionAtPlayhead(selectedTr, duration)}
              title={`Apply ${selectedTr ? transitionLabel(selectedTr) : 'transition'} at the edit point nearest the playhead on targeted tracks (Cross Dissolve: ${shortcut('Cmd+D')})`}
            >
              Apply to playhead <kbd>{shortcut('Cmd+D')}</kbd>
            </button>
            <select className="mon-select" value={duration} onChange={(e) => setDuration(Number(e.target.value))} aria-label="Transition duration" title="Transition duration">
              {[0.25, 0.5, 1, 1.5, 2, 3].map((d) => (
                <option key={d} value={d}>
                  {d} s
                </option>
              ))}
            </select>
          </>
        )}
      </div>
    </div>
  );
}

/** Tiny pictogram for each transition type. */
function TransitionGlyph({ type }: { type: TransitionType }) {
  return <span className={`fx-glyph tr-${type}`} aria-hidden />;
}

/* =================================================================== markers */

const MARKER_COLORS = ['#3ecf8e', '#2d8ceb', '#f5b84a', '#ef5d5d', '#b07cf0', '#ff8ad8', '#e6e6ea'];

function MarkersTab() {
  const seq = useSequence();
  const fps = seq.settings.fps;
  const playhead = useEditor((s) => Math.round(s.playhead * fps));
  const editMarker = (label: string, id: string, fn: (m: Sequence['markers'][number], s: Sequence) => void) =>
    useEditor.getState().edit(label, (_p, s) => {
      const m = s.markers.find((x) => x.id === id);
      if (m) fn(m, s);
    });
  return (
    <div className="mk-root">
      {seq.markers.length === 0 ? (
        <div className="empty">
          <BookmarkPlus size={22} />
          <span>No markers yet</span>
          <span className="muted">Press M to add a marker at the playhead.</span>
        </div>
      ) : (
        <div className="mk-list">
          {seq.markers.map((m) => {
            const here = Math.round(m.time * fps) === playhead;
            return (
              <div key={m.id} className={`mk-row ${here ? 'here' : ''}`}>
                <button
                  type="button"
                  className="mk-color"
                  style={{ background: m.color }}
                  title="Change colour"
                  aria-label="Change marker colour"
                  onClick={() =>
                    editMarker('Marker Color', m.id, (x) => {
                      const i = MARKER_COLORS.indexOf(x.color);
                      x.color = MARKER_COLORS[(i + 1) % MARKER_COLORS.length];
                    })
                  }
                />
                <button
                  type="button"
                  className="mk-time tc"
                  onClick={() => {
                    useEditor.getState().setPlaying(false);
                    useEditor.getState().setPlayhead(m.time);
                  }}
                  title="Go to marker"
                >
                  {toTimecode(m.time, fps)}
                </button>
                <input
                  key={m.name}
                  className="input mk-name"
                  defaultValue={m.name}
                  placeholder="Marker name"
                  aria-label="Marker name"
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') e.currentTarget.blur();
                    e.stopPropagation();
                  }}
                  onBlur={(e) => {
                    const v = e.currentTarget.value;
                    if (v !== m.name) editMarker('Rename Marker', m.id, (x) => (x.name = v));
                  }}
                />
                <button
                  type="button"
                  className="icon-btn sm"
                  title="Delete marker"
                  aria-label="Delete marker"
                  onClick={() =>
                    useEditor.getState().edit('Delete Marker', (_p, s) => {
                      s.markers = s.markers.filter((x) => x.id !== m.id);
                    })
                  }
                >
                  <Trash size={12} />
                </button>
              </div>
            );
          })}
        </div>
      )}
      <div className="pp-footer">
        <span className="pp-count">
          {seq.markers.length} marker{seq.markers.length === 1 ? '' : 's'}
        </span>
        <div className="spacer" />
        <button type="button" className="btn sm" onClick={() => useEditor.getState().edit('Add Marker', (_p, s) => addMarker(s, useEditor.getState().playhead))} title="Add marker at the playhead (M)">
          <BookmarkPlus size={12} /> Add at playhead
        </button>
      </div>
    </div>
  );
}

/* =================================================================== history */

function HistoryTab() {
  const past = useEditor((s) => s.past);
  const future = useEditor((s) => s.future);
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = listRef.current?.querySelector('.hist-row.current');
    el?.scrollIntoView({ block: 'nearest' });
  }, [past.length, future.length]);
  const goTo = (index: number) => {
    // index: 0 = initial state, k = state after past[k-1]; > past.length = redo states
    const st = useEditor.getState();
    const cur = st.past.length;
    if (index < cur) for (let i = 0; i < cur - index; i++) useEditor.getState().undo();
    else if (index > cur) for (let i = 0; i < index - cur; i++) useEditor.getState().redo();
  };
  return (
    <div className="hist-root">
      <div className="hist-list" ref={listRef}>
        <button type="button" className={`hist-row ${past.length === 0 ? 'current' : ''}`} onClick={() => goTo(0)}>
          <Undo2 size={12} /> <span>{past.length >= 200 ? 'Earlier changes' : 'Open'}</span>
        </button>
        {past.map((h, i) => (
          <button key={`p${i}`} type="button" className={`hist-row ${i === past.length - 1 ? 'current' : ''}`} onClick={() => goTo(i + 1)}>
            <span className="hist-dot" />
            <span>{h.label}</span>
          </button>
        ))}
        {future.map((h, i) => (
          <button key={`f${i}`} type="button" className="hist-row future" onClick={() => goTo(past.length + i + 1)}>
            <span className="hist-dot" />
            <span>{h.label}</span>
          </button>
        ))}
      </div>
      <div className="pp-footer">
        <span className="pp-count">
          {past.length} step{past.length === 1 ? '' : 's'}
          {future.length ? ` · ${future.length} redo` : ''}
        </span>
      </div>
    </div>
  );
}
