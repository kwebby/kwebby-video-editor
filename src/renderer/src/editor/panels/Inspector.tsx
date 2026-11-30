/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
import { useState } from 'react';
import { MousePointerClick } from 'lucide-react';
import { Panel } from '../../components/Panel';
import { useEditor, useMediaMap, useSequence } from '../store';
import { ClipInspector, TransitionInspector } from '../inspector/ClipInspector';
import { SequenceInspector } from '../inspector/SequenceInspector';
import '../inspector/inspector.css';

/**
 * Right-hand inspector (Premiere's Properties / Effect Controls): properties of the selected clip or transition, or the
 * sequence settings when nothing is selected.
 */
export function Inspector() {
  const [tab, setTab] = useState<'props' | 'sequence'>('props');
  const seq = useSequence();
  const media = useMediaMap();
  const project = useEditor((s) => s.project);
  const selection = useEditor((s) => s.selection);
  const transitionId = useEditor((s) => s.selectedTransitionId);
  const clip = selection.length ? seq.clips.find((c) => c.id === selection[0]) : undefined;
  const tr = transitionId ? seq.transitions.find((t) => t.id === transitionId) : undefined;

  return (
    <Panel
      tabs={[
        { id: 'props', label: 'Properties' },
        { id: 'sequence', label: 'Sequence' },
      ]}
      active={tab}
      onTab={(id) => setTab(id as 'props' | 'sequence')}
      className="inspector-panel"
      actions={selection.length > 1 ? <span className="badge" title="Selected clips">{selection.length} selected</span> : undefined}
    >
      <div className="insp-scroll">
        {tab === 'sequence' ? (
          <SequenceInspector seq={seq} project={project} />
        ) : tr ? (
          <TransitionInspector key={tr.id} tr={tr} seq={seq} />
        ) : clip ? (
          <ClipInspector key={clip.id} clip={clip} seq={seq} media={media} />
        ) : (
          <>
            <div className="insp-empty">
              <MousePointerClick size={18} />
              <span>Select a clip in the timeline or Program monitor to edit its properties.</span>
            </div>
            <SequenceInspector seq={seq} project={project} />
          </>
        )}
      </div>
    </Panel>
  );
}
