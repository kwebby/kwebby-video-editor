/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
/**
 * Program playback master clock. While `playing`, the playhead is computed from an anchor:
 *   playhead = anchorTime + (performance.now() − anchorWall) × rate
 * so it never drifts or falls behind when animation frames are slow (it never counts frames). The anchor is reset
 * whenever the rate changes or someone else moves the playhead (scrubbing / jumping during playback).
 * The monitors' <video> elements follow this clock.
 */
import { useEffect } from 'react';
import { sequenceDuration } from '@shared/model';
import { useEditor, getSequence } from './store';

export function usePlaybackClock(): void {
  const playing = useEditor((s) => s.playing);
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const st0 = useEditor.getState();
    let anchorWall = performance.now();
    let anchorTime = st0.playhead;
    let anchorRate = st0.rate;
    let lastWritten = anchorTime;
    if (anchorRate > 0 && anchorTime >= sequenceDuration(getSequence()) - 1e-3) {
      anchorTime = 0; // play from the start when parked at the end
      lastWritten = -1;
    }

    const tick = (now: number) => {
      const st = useEditor.getState();
      if (!st.playing) return;
      // someone moved the playhead (scrub, jump) or changed the shuttle rate → re-anchor
      if (Math.abs(st.playhead - lastWritten) > 1e-6 && lastWritten >= 0) {
        anchorTime = st.playhead;
        anchorWall = now;
      }
      if (st.rate !== anchorRate) {
        anchorTime = lastWritten >= 0 ? lastWritten : anchorTime;
        anchorWall = now;
        anchorRate = st.rate;
      }
      const seq = getSequence();
      const end = sequenceDuration(seq);
      const hasRange = seq.markIn !== undefined && seq.markOut !== undefined && seq.markOut > seq.markIn;
      const loopIn = st.loop && hasRange ? seq.markIn! : 0;
      const loopOut = st.loop && hasRange ? seq.markOut! : end;
      let t = anchorTime + ((now - anchorWall) / 1000) * anchorRate;
      if (anchorRate > 0 && t >= loopOut) {
        if (st.loop && loopOut > loopIn) {
          anchorTime = loopIn;
          anchorWall = now;
          t = loopIn;
        } else {
          useEditor.setState({ playhead: loopOut, playing: false, rate: 1 });
          return;
        }
      }
      if (anchorRate < 0 && t <= 0) {
        useEditor.setState({ playhead: 0, playing: false, rate: 1 });
        return;
      }
      lastWritten = t;
      useEditor.setState({ playhead: t });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      // snap to a frame when stopping
      const st = useEditor.getState();
      st.setPlayhead(st.playhead);
    };
  }, [playing]);
}
