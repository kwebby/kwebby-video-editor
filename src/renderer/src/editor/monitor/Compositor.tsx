/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
/**
 * React shell around CompositorEngine: mounts the layer pool inside the stage and drives it from the store with a
 * zustand subscription (playhead / play state), so playback never re-renders React.
 */
import { useLayoutEffect, useRef, type RefObject } from 'react';
import type { MediaItem, Sequence } from '@shared/types';
import { useEditor } from '../store';
import { CompositorEngine } from './compositor-engine';

interface CompositorProps {
  seq: Sequence;
  media: Map<string, MediaItem>;
  graphicsResolution: number;
  hidden: Set<string>;
  engineRef: RefObject<CompositorEngine | null>;
  /** Called when a decoded natural size becomes known (handles may need to move). */
  onNaturalSize?: () => void;
}

export function Compositor({ seq, media, graphicsResolution, hidden, engineRef, onNaturalSize }: CompositorProps) {
  const layersRef = useRef<HTMLDivElement>(null);
  const naturalCb = useRef(onNaturalSize);
  naturalCb.current = onNaturalSize;

  // create the engine first (layout effects run in declaration order)
  useLayoutEffect(() => {
    const engine = new CompositorEngine(layersRef.current!, () => naturalCb.current?.());
    engineRef.current = engine;
    const unsub = useEditor.subscribe((s, p) => {
      if (s.playhead !== p.playhead || s.playing !== p.playing || s.rate !== p.rate) engine.render(s.playhead, s.playing, s.rate);
    });
    return () => {
      unsub();
      engine.destroy();
      if (engineRef.current === engine) engineRef.current = null;
    };
  }, [engineRef]);

  useLayoutEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.setScene(seq, media);
    const s = useEditor.getState();
    engine.render(s.playhead, s.playing, s.rate);
  }, [seq, media, engineRef]);

  const hiddenKey = [...hidden].join(',');
  useLayoutEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.setOptions({ graphicsResolution, hidden });
    engine.rerender();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graphicsResolution, hiddenKey, engineRef]);

  return <div ref={layersRef} className="cmp-layers" />;
}
