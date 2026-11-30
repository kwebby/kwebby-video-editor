/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
import { memo } from 'react';
import type { Clip, MediaItem, Seconds, Transition } from '@shared/types';
import { ClipView } from './ClipView';
import { TRANSITION_LABELS, clipBox, type Row } from './layout';

export interface LaneTransition {
  tr: Transition;
  cut: Seconds;
}

interface LaneProps {
  row: Row;
  clips: Clip[];
  transitions: LaneTransition[];
  pps: number;
  selection: Set<string>;
  selectedTransitionId: string | null;
  media: Map<string, MediaItem>;
  dim: boolean;
  winStart: Seconds;
  winEnd: Seconds;
  sync: Map<string, number>;
}

/** The clip area of one track row (clips + transitions). Headers are rendered separately. */
export const Lane = memo(function Lane(p: LaneProps) {
  const { row, pps } = p;
  const track = row.track;
  return (
    <div className={`tl-lane ${track.kind} ${track.locked ? 'locked' : ''}`} data-track-id={track.id}>
      {p.clips.map((c) => (
        <ClipView
          key={c.id}
          clip={c}
          media={c.type === 'media' ? p.media.get(c.mediaId) : undefined}
          pps={pps}
          trackKind={track.kind}
          height={row.height}
          selected={p.selection.has(c.id)}
          dim={p.dim}
          locked={track.locked}
          winStart={c.type === 'media' && track.kind === 'audio' ? p.winStart : 0}
          winEnd={c.type === 'media' && track.kind === 'audio' ? p.winEnd : 0}
          syncFrames={p.sync.get(c.id) ?? 0}
        />
      ))}
      {p.transitions.map(({ tr, cut }) => (
        <TransitionView key={tr.id} tr={tr} cut={cut} pps={pps} height={row.height} selected={tr.id === p.selectedTransitionId} />
      ))}
      {track.locked && <div className="tl-lane-lock" />}
    </div>
  );
});

const TransitionView = memo(function TransitionView({
  tr,
  cut,
  pps,
  height,
  selected,
}: {
  tr: Transition;
  cut: Seconds;
  pps: number;
  height: number;
  selected: boolean;
}) {
  const { left, width } = clipBox(cut - tr.duration / 2, tr.duration, pps);
  const label = TRANSITION_LABELS[tr.type] ?? tr.type;
  // below the clips' name strip on normal tracks (labels stay readable), full height on compact tracks
  const compact = height < 34;
  const top = compact ? 1 : 16;
  const h = compact ? height - 4 : Math.max(14, Math.min(height - 20, 40));
  return (
    <div
      className={`tl-transition ${selected ? 'selected' : ''} ${tr.type === 'audioCrossfade' ? 'audio' : ''} ${width < 18 ? 'narrow' : ''}`}
      data-transition-id={tr.id}
      style={{ left, width: Math.max(6, width), top, height: h }}
      title={`${label} · ${tr.duration.toFixed(2)} s`}
    >
      <span className="tl-transition-label">{width >= 40 ? label : ''}</span>
      <div className="tl-transition-edge start" data-tr-edge="start" />
      <div className="tl-transition-edge end" data-tr-edge="end" />
    </div>
  );
});
