/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
import { useEffect, useRef, useState } from 'react';
import { Bookmark, ChevronDown, Link2, Magnet, Maximize2, Plus, ZoomIn, ZoomOut } from 'lucide-react';
import { addMarker, addTrack } from '@shared/ops';
import { parseTimecode, toTimecode } from '@shared/time';
import { getActiveSequence } from '@shared/model';
import { useEditor } from '../store';

const ZMIN = Math.log(0.5);
const ZMAX = Math.log(2000);

/** Timeline header: playhead timecode, snap / linked selection / marker toggles, track menu, zoom. */
export function TimelineToolbar({ onZoomFit, onZoomStep }: { onZoomFit(): void; onZoomStep(factor: number): void }) {
  const snapping = useEditor((s) => s.snapping);
  const linked = useEditor((s) => s.linkedSelection);
  const pps = useEditor((s) => s.pxPerSecond);
  const toggleSnapping = useEditor((s) => s.toggleSnapping);
  const toggleLinked = useEditor((s) => s.toggleLinkedSelection);

  return (
    <div className="tl-toolbar">
      <PlayheadTimecode />
      <div className="tl-tb-group">
        <button className={`icon-btn sm ${snapping ? 'active' : ''}`} title="Snap in Timeline (S)" aria-pressed={snapping} onClick={toggleSnapping}>
          <Magnet size={14} />
        </button>
        <button className={`icon-btn sm ${linked ? 'active' : ''}`} title="Linked Selection" aria-pressed={linked} onClick={toggleLinked}>
          <Link2 size={14} />
        </button>
        <button
          className="icon-btn sm"
          title="Add Marker (M)"
          onClick={() => {
            const s = useEditor.getState();
            s.edit('Add Marker', (_p, seq) => addMarker(seq, s.playhead));
          }}
        >
          <Bookmark size={14} />
        </button>
        <AddTrackMenu />
      </div>
      <div className="spacer" />
      <div className="tl-tb-group zoom">
        <button className="icon-btn sm" title="Zoom Out (-)" onClick={() => onZoomStep(1 / 1.4)}>
          <ZoomOut size={14} />
        </button>
        <input
          className="tl-zoom-slider"
          type="range"
          min={ZMIN}
          max={ZMAX}
          step={0.01}
          value={Math.log(pps)}
          aria-label="Timeline zoom"
          onChange={(e) => onZoomStep(Math.exp(Number(e.target.value)) / useEditor.getState().pxPerSecond)}
        />
        <button className="icon-btn sm" title="Zoom In (=)" onClick={() => onZoomStep(1.4)}>
          <ZoomIn size={14} />
        </button>
        <button className="icon-btn sm" title="Zoom to Sequence (\)" onClick={onZoomFit}>
          <Maximize2 size={13} />
        </button>
      </div>
    </div>
  );
}

function AddTrackMenu() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('pointerdown', onDown, true);
    return () => window.removeEventListener('pointerdown', onDown, true);
  }, [open]);
  const add = (kind: 'video' | 'audio') => {
    useEditor.getState().edit(kind === 'video' ? 'Add Video Track' : 'Add Audio Track', (_p, seq) => void addTrack(seq, kind));
    setOpen(false);
  };
  return (
    <div className="tl-dd" ref={ref}>
      <button className={`icon-btn sm tl-dd-btn ${open ? 'active' : ''}`} title="Add track" onClick={() => setOpen(!open)}>
        <Plus size={14} />
        <ChevronDown size={10} />
      </button>
      {open && (
        <div className="tl-dd-menu">
          <button className="tl-menu-item" onClick={() => add('video')}>
            Add Video Track
          </button>
          <button className="tl-menu-item" onClick={() => add('audio')}>
            Add Audio Track
          </button>
        </div>
      )}
    </div>
  );
}

/** Big blue playhead timecode; text updated by a store subscription, click to type a timecode. */
function PlayheadTimecode() {
  const ref = useRef<HTMLButtonElement>(null);
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState('');

  useEffect(() => {
    if (editing) return;
    let lastText = '';
    const apply = () => {
      const s = useEditor.getState();
      const fps = getActiveSequence(s.project).settings.fps;
      const text = toTimecode(s.playhead, fps);
      if (text !== lastText && ref.current) {
        ref.current.textContent = text;
        lastText = text;
      }
    };
    apply();
    return useEditor.subscribe((s, prev) => {
      if (s.playhead !== prev.playhead || s.project !== prev.project) apply();
    });
  }, [editing]);

  if (editing) {
    const commit = () => {
      const s = useEditor.getState();
      const fps = getActiveSequence(s.project).settings.fps;
      const t = parseTimecode(value, fps);
      if (t !== null && Number.isFinite(t)) {
        s.setPlaying(false);
        s.setPlayhead(t);
      }
      setEditing(false);
    };
    return (
      <input
        className="tl-tc-input tc"
        autoFocus
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onFocus={(e) => e.target.select()}
        onBlur={() => setEditing(false)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter') commit();
          if (e.key === 'Escape') setEditing(false);
        }}
        aria-label="Go to timecode"
      />
    );
  }
  return (
    <button
      ref={ref}
      className="tl-tc tc"
      title="Playhead position — click to type a timecode"
      onClick={() => {
        const s = useEditor.getState();
        setValue(toTimecode(s.playhead, getActiveSequence(s.project).settings.fps));
        setEditing(true);
      }}
    />
  );
}
