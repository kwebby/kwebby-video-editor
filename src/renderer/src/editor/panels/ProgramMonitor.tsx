/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { BookmarkPlus, Camera, Pause, Play, Repeat, StepBack, StepForward } from 'lucide-react';
import { getActiveSequence, sequenceDuration } from '@shared/model';
import { addMarker, liftOrExtract } from '@shared/ops';
import { toTimecode } from '@shared/time';
import { Panel } from '../../components/Panel';
import { useApp } from '../../app-store';
import { getSequence, useEditor, useMediaMap, useSequence } from '../store';
import { audioEngine } from '../audio-engine';
import { Compositor } from '../monitor/Compositor';
import type { CompositorEngine } from '../monitor/compositor-engine';
import { TransformOverlay } from '../monitor/TransformOverlay';
import {
  ExtractIcon,
  GoToInIcon,
  GoToOutIcon,
  LiftIcon,
  LiveTimecode,
  MarkInIcon,
  MarkOutIcon,
  SafeMarginsIcon,
  ScrubBar,
  TButton,
  getMediaMap,
  useElementSize,
  type Subscribe,
} from '../monitor/controls';
import { exportProgramFrame } from '../monitor/export-frame';
import '../monitor/monitor.css';

const ZOOMS: { value: string; label: string }[] = [
  { value: 'fit', label: 'Fit' },
  { value: '0.25', label: '25%' },
  { value: '0.5', label: '50%' },
  { value: '0.75', label: '75%' },
  { value: '1', label: '100%' },
  { value: '1.5', label: '150%' },
  { value: '2', label: '200%' },
];

const getPlayhead = () => useEditor.getState().playhead;
const subscribePlayhead: Subscribe = (cb) =>
  useEditor.subscribe((s, p) => {
    if (s.playhead !== p.playhead) cb();
  });

/** Drive program audio from the store (one subscription for the whole app). */
function useProgramAudio(): void {
  useEffect(() => {
    let lastProject: unknown = null;
    const run = () => {
      const s = useEditor.getState();
      const seq = getActiveSequence(s.project);
      if (s.project !== lastProject) {
        lastProject = s.project;
        audioEngine.prune(new Set(seq.clips.map((c) => c.id)));
      }
      audioEngine.update(seq, getMediaMap(s.project), s.playhead, s.playing, s.rate);
    };
    const unsub = useEditor.subscribe((s, p) => {
      if (s.playhead !== p.playhead || s.playing !== p.playing || s.rate !== p.rate || s.project !== p.project) run();
    });
    return () => {
      unsub();
      audioEngine.stopAll();
    };
  }, []);
}

/**
 * Program monitor: live compositor of the active sequence at the playhead, on-canvas transform handles, Type /
 * Rectangle / Ellipse tools, and Premiere's transport.
 */
export function ProgramMonitor() {
  const seq = useSequence();
  const media = useMediaMap();
  const focused = useEditor((s) => s.focus === 'program');
  const playing = useEditor((s) => s.playing);
  const loop = useEditor((s) => s.loop);
  const tool = useEditor((s) => s.tool);
  const [zoomSel, setZoomSel] = useState('fit');
  const [quality, setQuality] = useState(1);
  const [safe, setSafe] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const engineRef = useRef<CompositorEngine | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [viewportRef, vp] = useElementSize<HTMLDivElement>();
  useProgramAudio();

  const W = seq.settings.width;
  const H = seq.settings.height;
  const fps = seq.settings.fps;
  const fitZoom = vp.w > 0 && vp.h > 0 ? Math.max(0.02, Math.min((vp.w - 16) / W, (vp.h - 16) / H)) : 0.25;
  const zoom = zoomSel === 'fit' ? fitZoom : Number(zoomSel);
  const margin = zoomSel === 'fit' ? 0 : 24;
  const areaW = Math.max(vp.w, Math.ceil(W * zoom + margin * 2));
  const areaH = Math.max(vp.h, Math.ceil(H * zoom + margin * 2));
  const ox = Math.floor((areaW - W * zoom) / 2);
  const oy = Math.floor((areaH - H * zoom) / 2);

  // graphics density: playback resolution, capped by what the screen can show
  const dpr = window.devicePixelRatio || 1;
  const screenDensity = zoom * dpr > 0.5 ? 1 : zoom * dpr > 0.25 ? 0.5 : 0.25; // never below screen pixels
  const graphicsResolution = Math.min(quality, screenDensity);

  // centre the frame when switching to a fixed zoom level (like Premiere)
  useLayoutEffect(() => {
    const el = viewportRef.current;
    if (!el || zoomSel === 'fit') return;
    el.scrollLeft = Math.max(0, (el.scrollWidth - el.clientWidth) / 2);
    el.scrollTop = Math.max(0, (el.scrollHeight - el.clientHeight) / 2);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zoomSel]);

  const hidden = useMemo(() => new Set(editingId ? [editingId] : []), [editingId]);
  const natural = useCallback((id: string) => engineRef.current?.naturalSize(id), []);
  const onNaturalSize = useCallback(() => setRevision((r) => r + 1), []);

  const duration = sequenceDuration(seq);
  const inOutDur = seq.markIn !== undefined && seq.markOut !== undefined && seq.markOut > seq.markIn ? seq.markOut - seq.markIn : null;
  const scrubDur = Math.max(duration, seq.markOut ?? 0, 1);

  /* --------------------------------------------------------- transport */
  const st = () => useEditor.getState();
  const step = (frames: number) => {
    st().setPlaying(false);
    st().setPlayhead(st().playhead + frames / fps);
  };
  const goto = (t: number | undefined) => {
    if (t === undefined) return;
    st().setPlaying(false);
    st().setPlayhead(t);
  };
  const mark = (field: 'markIn' | 'markOut') =>
    st().edit(field === 'markIn' ? 'Mark In' : 'Mark Out', (_p, sq) => {
      sq[field] = st().playhead;
    });
  const liftExtract = (extract: boolean) => {
    const s = getSequence();
    if (s.markIn === undefined || s.markOut === undefined || s.markOut <= s.markIn) {
      useApp.getState().notify('Set In and Out points on the program first (I / O)', 'info');
      return;
    }
    const a = s.markIn;
    st().edit(extract ? 'Extract' : 'Lift', (_p, sq) => {
      liftOrExtract(sq, sq.markIn!, sq.markOut!, extract);
      if (extract) sq.markOut = undefined;
    });
    if (extract) st().setPlayhead(a);
  };
  const togglePlay = () => {
    audioEngine.resume();
    st().togglePlay();
  };
  const exportFrame = () => {
    const s = st();
    void exportProgramFrame(getActiveSequence(s.project), getMediaMap(s.project), s.playhead, engineRef.current ?? undefined);
  };

  return (
    <Panel
      tabs={[{ id: 'program', label: `Program: ${seq.name}` }]}
      active="program"
      focused={focused}
      onFocus={() => useEditor.getState().setFocus('program')}
      className="monitor-panel program-monitor"
    >
      <div
        ref={viewportRef}
        className={`mon-viewport ${zoomSel === 'fit' ? 'fit' : 'zoomed'}`}
        onWheel={(e) => {
          // pinch / ctrl+wheel zooms the monitor like Premiere
          if (!(e.ctrlKey || e.metaKey)) return;
          const steps = ['0.25', '0.5', '0.75', '1', '1.5', '2'];
          const cur = zoomSel === 'fit' ? steps.findIndex((s) => Number(s) >= fitZoom) : steps.indexOf(zoomSel);
          const next = Math.min(steps.length - 1, Math.max(0, (cur < 0 ? 0 : cur) + (e.deltaY < 0 ? 1 : -1)));
          setZoomSel(steps[next]);
        }}
      >
        <div className="mon-area" style={{ width: areaW, height: areaH }}>
          <div
            ref={stageRef}
            className="mon-stage"
            style={{ left: ox, top: oy, width: W, height: H, transform: `scale(${zoom})`, background: seq.settings.background }}
          >
            <Compositor
              seq={seq}
              media={media}
              graphicsResolution={graphicsResolution}
              hidden={hidden}
              engineRef={engineRef}
              onNaturalSize={onNaturalSize}
            />
          </div>
          {safe && (
            <svg className="mon-safe" style={{ left: ox, top: oy }} width={W * zoom} height={H * zoom} aria-hidden>
              <rect x={W * zoom * 0.05} y={H * zoom * 0.05} width={W * zoom * 0.9} height={H * zoom * 0.9} />
              <rect x={W * zoom * 0.1} y={H * zoom * 0.1} width={W * zoom * 0.8} height={H * zoom * 0.8} />
              <path
                d={`M${(W * zoom) / 2 - 10} ${(H * zoom) / 2}h20M${(W * zoom) / 2} ${(H * zoom) / 2 - 10}v20`}
              />
            </svg>
          )}
          <TransformOverlay
            seq={seq}
            media={media}
            zoom={zoom}
            ox={ox}
            oy={oy}
            stageRef={stageRef}
            viewportRef={viewportRef}
            natural={natural}
            editingId={editingId}
            setEditingId={setEditingId}
            revision={revision}
          />
        </div>
        {seq.clips.length === 0 && tool === 'select' && (
          <div className="mon-hint">Drop media on the timeline, or use the Type tool (T) to add a title</div>
        )}
      </div>

      <div className="mon-bar">
        <LiveTimecode fps={fps} get={getPlayhead} subscribe={subscribePlayhead} onCommit={(t) => goto(t)} className="mon-tc" />
        <select className="mon-select" value={zoomSel} onChange={(e) => setZoomSel(e.target.value)} aria-label="Zoom level" title="Zoom level">
          {ZOOMS.map((z) => (
            <option key={z.value} value={z.value}>
              {z.label}
            </option>
          ))}
        </select>
        <div className="spacer" />
        <select
          className="mon-select"
          value={String(quality)}
          onChange={(e) => setQuality(Number(e.target.value))}
          aria-label="Playback resolution"
          title="Playback resolution"
        >
          <option value="1">Full</option>
          <option value="0.5">1/2</option>
          <option value="0.25">1/4</option>
        </select>
        <span className="tc mon-dur" title={inOutDur !== null ? 'In/Out duration' : 'Sequence duration'}>
          {toTimecode(inOutDur ?? duration, fps)}
        </span>
      </div>

      <ScrubBar
        duration={scrubDur}
        fps={fps}
        get={getPlayhead}
        subscribe={subscribePlayhead}
        onScrubStart={() => st().setPlaying(false)}
        onScrub={(t) => st().setPlayhead(t)}
        markIn={seq.markIn}
        markOut={seq.markOut}
        markers={seq.markers}
        label="Program playhead"
      />

      <div className="mon-transport">
        <div className="mon-tgroup">
          <TButton label="Add Marker" shortcut="M" onClick={() => st().edit('Add Marker', (_p, sq) => addMarker(sq, st().playhead))}>
            <BookmarkPlus size={15} />
          </TButton>
          <TButton label="Mark In" shortcut="I" onClick={() => mark('markIn')}>
            <MarkInIcon size={15} />
          </TButton>
          <TButton label="Mark Out" shortcut="O" onClick={() => mark('markOut')}>
            <MarkOutIcon size={15} />
          </TButton>
        </div>
        <div className="mon-tgroup">
          <TButton label="Go to In" shortcut="Shift+I" onClick={() => goto(getSequence().markIn)} disabled={seq.markIn === undefined}>
            <GoToInIcon size={15} />
          </TButton>
          <TButton label="Step Back 1 Frame" shortcut="←" onClick={() => step(-1)}>
            <StepBack size={15} />
          </TButton>
          <TButton label={playing ? 'Stop' : 'Play'} shortcut="Space" onClick={togglePlay} className="play" active={playing}>
            {playing ? <Pause size={17} /> : <Play size={17} />}
          </TButton>
          <TButton label="Step Forward 1 Frame" shortcut="→" onClick={() => step(1)}>
            <StepForward size={15} />
          </TButton>
          <TButton label="Go to Out" shortcut="Shift+O" onClick={() => goto(getSequence().markOut)} disabled={seq.markOut === undefined}>
            <GoToOutIcon size={15} />
          </TButton>
        </div>
        <div className="mon-tgroup">
          <TButton label="Lift" shortcut=";" onClick={() => liftExtract(false)} disabled={inOutDur === null}>
            <LiftIcon size={15} />
          </TButton>
          <TButton label="Extract" shortcut="'" onClick={() => liftExtract(true)} disabled={inOutDur === null}>
            <ExtractIcon size={15} />
          </TButton>
          <TButton label="Export Frame" onClick={exportFrame}>
            <Camera size={15} />
          </TButton>
          <TButton label="Loop Playback" onClick={() => st().setLoop(!loop)} active={loop}>
            <Repeat size={15} />
          </TButton>
          <TButton label="Safe Margins" onClick={() => setSafe((v) => !v)} active={safe}>
            <SafeMarginsIcon size={15} />
          </TButton>
        </div>
      </div>
    </Panel>
  );
}
