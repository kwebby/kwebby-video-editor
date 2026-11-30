/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
import { memo } from 'react';
import { Eye, EyeOff, Lock, LockOpen } from 'lucide-react';
import { setTarget } from '@shared/ops';
import type { Track } from '@shared/types';
import { useEditor } from '../store';
import { MAX_TRACK_H, MIN_TRACK_H } from './layout';
import { dragSession, gestureApply } from './gesture';
import { useTimelineUi } from './tl-store';
import { getSequence } from '../store';

function toggle(label: string, trackId: string, fn: (t: Track) => void): void {
  useEditor.getState().edit(label, (_p, seq) => {
    const t = seq.tracks.find((x) => x.id === trackId);
    if (t) fn(t);
  });
}

/** Track header: lock, source-patch target pill (track name), eye (video) or M / S (audio), resizable height. */
export const TrackHeader = memo(function TrackHeader({ track, anySolo }: { track: Track; anySolo: boolean }) {
  const video = track.kind === 'video';

  const onResizeDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const base = getSequence();
    const startH = track.height;
    useEditor.getState().beginGesture();
    useTimelineUi.getState().set({ dragging: true });
    dragSession(e, {
      threshold: 0,
      cursor: 'row-resize',
      move: (ev, d) => {
        const h = Math.round(Math.min(MAX_TRACK_H, Math.max(MIN_TRACK_H, startH + d.dy)));
        gestureApply(base, (seq) => {
          const t = seq.tracks.find((x) => x.id === track.id);
          if (t) t.height = h;
        });
        void ev;
      },
      end: () => {
        useEditor.getState().endGesture('Track Height');
        useTimelineUi.getState().set({ dragging: false });
      },
    });
  };

  const onContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    useTimelineUi.getState().set({ menu: { x: e.clientX, y: e.clientY, target: { kind: 'track', trackId: track.id } } });
  };

  const silent = !video && (track.muted || (anySolo && !track.solo));

  return (
    <div
      className={`tl-th ${track.kind} ${track.locked ? 'locked' : ''} ${silent ? 'silent' : ''}`}
      onContextMenu={onContextMenu}
      onDoubleClick={(e) => {
        if ((e.target as HTMLElement).closest('button')) return;
        // double-click toggles between a compact and an expanded track, like Premiere
        const h = track.height < 70 ? 92 : 46;
        toggle('Track Height', track.id, (t) => (t.height = h));
      }}
    >
      <button
        className={`tl-th-btn lock ${track.locked ? 'on' : ''}`}
        title={track.locked ? 'Unlock track' : 'Lock track'}
        aria-label={`${track.locked ? 'Unlock' : 'Lock'} ${track.name}`}
        aria-pressed={track.locked}
        onClick={() => toggle(track.locked ? 'Unlock Track' : 'Lock Track', track.id, (t) => (t.locked = !t.locked))}
      >
        {track.locked ? <Lock size={12} /> : <LockOpen size={12} />}
      </button>
      <button
        className={`tl-th-target ${track.targeted ? 'on' : ''}`}
        title={`Target ${track.name} for Insert / Overwrite (source patching)`}
        aria-pressed={track.targeted}
        onClick={() => useEditor.getState().edit('Target Track', (_p, seq) => setTarget(seq, track.id))}
      >
        {track.name}
      </button>
      <div className="tl-th-spacer" />
      {video ? (
        <button
          className={`tl-th-btn eye ${track.hidden ? 'off' : ''}`}
          title={track.hidden ? 'Show track output' : 'Hide track output'}
          aria-pressed={!track.hidden}
          onClick={() => toggle(track.hidden ? 'Show Track' : 'Hide Track', track.id, (t) => (t.hidden = !t.hidden))}
        >
          {track.hidden ? <EyeOff size={13} /> : <Eye size={13} />}
        </button>
      ) : (
        <>
          <button
            className={`tl-th-ms mute ${track.muted ? 'on' : ''}`}
            title="Mute track"
            aria-pressed={track.muted}
            onClick={() => toggle(track.muted ? 'Unmute Track' : 'Mute Track', track.id, (t) => (t.muted = !t.muted))}
          >
            M
          </button>
          <button
            className={`tl-th-ms solo ${track.solo ? 'on' : ''}`}
            title="Solo track"
            aria-pressed={track.solo}
            onClick={() => toggle(track.solo ? 'Unsolo Track' : 'Solo Track', track.id, (t) => (t.solo = !t.solo))}
          >
            S
          </button>
        </>
      )}
      <div className="tl-th-resize" onPointerDown={onResizeDown} title="Drag to resize the track" />
    </div>
  );
});
