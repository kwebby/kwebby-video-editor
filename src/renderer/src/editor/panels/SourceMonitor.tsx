/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AudioLines, Camera, Film, Pause, Play, StepBack, StepForward, WandSparkles } from 'lucide-react';
import { toTimecode } from '@shared/time';
import type { MediaItem } from '@shared/types';
import { Panel } from '../../components/Panel';
import { useEditor, useMediaMap, useSequence } from '../store';
import { sourceToProgram } from '../useEditorShortcuts';
import { audioEngine, audioPlaybackUrl, mediaPlaybackUrl, probeMediaCors } from '../audio-engine';
import { ClipInspector } from '../inspector/ClipInspector';
import { GoToInIcon, GoToOutIcon, InsertIcon, LiveTimecode, MarkInIcon, MarkOutIcon, OverwriteIcon, ScrubBar, TButton, type Subscribe } from '../monitor/controls';
import { exportSourceFrame } from '../monitor/export-frame';
import { createProxy, proxyJobFor } from '../monitor/proxy';
import { useApp } from '../../app-store';
import '../monitor/monitor.css';
import '../inspector/inspector.css';

/** dataTransfer types set when dragging from the Source monitor (the timeline reads them on drop). */
export const DND_MEDIA = 'application/x-clipforge-media';
export const DND_SOURCE_RANGE = 'application/x-clipforge-source-range';
export const DND_SOURCE_TAKE = 'application/x-clipforge-source-take';

const getSourceTime = () => useEditor.getState().sourceTime;
const subscribeSourceTime: Subscribe = (cb) =>
  useEditor.subscribe((s, p) => {
    if (s.sourceTime !== p.sourceTime) cb();
  });

/** Remember the source playhead per media item (like Premiere's per-clip monitor state). */
function useRememberSourceTime(): void {
  useEffect(
    () =>
      useEditor.subscribe((s, p) => {
        if (s.sourceMediaId === p.sourceMediaId || !p.sourceMediaId) return;
        const prevId = p.sourceMediaId;
        const t = p.sourceTime;
        const m = s.project.media.find((x) => x.id === prevId);
        if (!m || Math.abs((m.lastTime ?? -1) - t) < 1e-4) return;
        useEditor.getState().editSilently((proj) => {
          const item = proj.media.find((x) => x.id === prevId);
          if (item) item.lastTime = t;
        });
      }),
    [],
  );
}

/**
 * Source monitor: plays the media loaded from the Project panel / timeline (double-click) with its own clock, in/out
 * marks per media, Insert / Overwrite into the program, and drag-to-timeline of the marked range.
 */
export function SourceMonitor() {
  const [tab, setTab] = useState<'source' | 'fx'>('source');
  const sourceId = useEditor((s) => s.sourceMediaId);
  const media = useEditor((s) => (s.sourceMediaId ? s.project.media.find((m) => m.id === s.sourceMediaId) : undefined));
  const focused = useEditor((s) => s.focus === 'source');
  useRememberSourceTime();

  return (
    <Panel
      tabs={[
        { id: 'source', label: `Source: ${media ? media.name : '(no clips)'}` },
        { id: 'fx', label: 'Effect Controls' },
      ]}
      active={tab}
      onTab={(id) => setTab(id as 'source' | 'fx')}
      focused={focused}
      onFocus={() => useEditor.getState().setFocus('source')}
      className="monitor-panel source-monitor"
    >
      {tab === 'fx' ? <EffectControls /> : media && sourceId ? <SourceView key={sourceId} media={media} /> : <SourceEmpty />}
    </Panel>
  );
}

function SourceEmpty() {
  return (
    <>
      <div className="mon-viewport">
        <div className="empty src-empty">
          <Film size={22} />
          <span>Double-click a clip in the Project panel to open it here</span>
        </div>
      </div>
      <div className="mon-bar">
        <span className="tc mon-tc" style={{ opacity: 0.45 }}>
          00:00:00:00
        </span>
        <div className="spacer" />
        <span className="tc mon-dur" style={{ opacity: 0.45 }}>
          00:00:00:00
        </span>
      </div>
      <div className="scrub" style={{ opacity: 0.4, pointerEvents: 'none' }} />
      <div className="mon-transport" style={{ opacity: 0.4, pointerEvents: 'none' }}>
        <div className="mon-tgroup">
          <span className="icon-btn tbtn"><MarkInIcon size={15} /></span>
          <span className="icon-btn tbtn"><MarkOutIcon size={15} /></span>
        </div>
        <div className="mon-tgroup">
          <span className="icon-btn tbtn"><StepBack size={15} /></span>
          <span className="icon-btn tbtn play"><Play size={17} /></span>
          <span className="icon-btn tbtn"><StepForward size={15} /></span>
        </div>
        <div className="mon-tgroup">
          <span className="icon-btn tbtn"><InsertIcon size={15} /></span>
          <span className="icon-btn tbtn"><OverwriteIcon size={15} /></span>
        </div>
      </div>
    </>
  );
}

function EffectControls() {
  const seq = useSequence();
  const mm = useMediaMap();
  const selection = useEditor((s) => s.selection);
  const clip = selection.length ? seq.clips.find((c) => c.id === selection[0]) : undefined;
  return (
    <div className="insp-scroll mon-tabs-effect">
      {clip ? (
        <ClipInspector key={clip.id} clip={clip} seq={seq} media={mm} compact />
      ) : (
        <div className="empty">
          <span>(no clip selected)</span>
          <span className="muted">Select a clip in the timeline to see its effect controls.</span>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ view */

function SourceView({ media }: { media: MediaItem }) {
  const seqFps = useSequence().settings.fps;
  const fps = media.fps && media.fps > 1 && media.fps <= 240 ? media.fps : seqFps;
  const playing = useEditor((s) => s.sourcePlaying);
  const jobs = useApp((s) => s.jobs);
  const proxyJob = proxyJobFor(media.id, jobs);
  const isImage = media.kind === 'image';
  const isAudio = !isImage && (media.kind === 'audio' || !media.hasVideo);
  const url = isAudio ? audioPlaybackUrl(media) : mediaPlaybackUrl(media);
  const [failed, setFailed] = useState(false);
  const elRef = useRef<HTMLVideoElement | HTMLAudioElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const dur = Math.max(media.duration, 1 / fps);

  useEffect(() => {
    if (url && !isImage) void probeMediaCors(url);
  }, [url, isImage]);
  useEffect(() => setFailed(false), [url]);

  // clamp a remembered time into range
  useEffect(() => {
    const t = useEditor.getState().sourceTime;
    if (t > dur) useEditor.getState().setSourceTime(0);
  }, [dur]);

  /* ------------------------------------------------ element ↔ clock sync */
  const lastWritten = useRef(-1);
  const pendingSeek = useRef<number | null>(null);

  const seek = useCallback((t: number) => {
    const el = elRef.current;
    if (!el || el.readyState < 1) {
      pendingSeek.current = t;
      return;
    }
    if (el.seeking) {
      pendingSeek.current = t;
      return;
    }
    // frame centre: always shows exactly the frame that contains t
    const centre = (Math.floor(t * fps + 0.01) + 0.5) / fps;
    const target = Math.min(Math.max(0, centre), Math.max(0, (el.duration || dur) - 0.5 / fps));
    if (Math.abs(el.currentTime - target) > 0.0005) el.currentTime = target;
  }, [dur, fps]);

  // paused: follow sourceTime (arrows, scrubbing, go-to-in/out …)
  useEffect(() => {
    if (isImage) return;
    const apply = () => {
      const s = useEditor.getState();
      if (s.sourcePlaying && Math.abs(s.sourceTime - lastWritten.current) < 0.05) return;
      seek(s.sourceTime);
    };
    apply();
    return subscribeSourceTime(apply);
  }, [seek, isImage, url]);

  // playing: the element's own clock drives sourceTime
  useEffect(() => {
    const el = elRef.current;
    if (isImage) {
      if (playing) useEditor.getState().setSourcePlaying(false);
      return;
    }
    if (!el) return;
    if (!playing) {
      el.pause();
      el.muted = true;
      return;
    }
    const st = useEditor.getState();
    if (st.sourceTime >= dur - 1 / fps) st.setSourceTime(media.markIn ?? 0); // replay from the in-point at the end
    el.muted = false;
    const tapped = audioEngine.tapElement(el);
    if (tapped) audioEngine.resume();
    void el.play().catch(() => undefined);
    let raf = 0;
    const tick = () => {
      const s = useEditor.getState();
      if (!s.sourcePlaying) return;
      if (el.ended) {
        s.setSourcePlaying(false);
        return;
      }
      const t = el.currentTime;
      if (Math.abs(t - lastWritten.current) > 1e-4) {
        lastWritten.current = t;
        useEditor.setState({ sourceTime: t });
      }
      if (tapped) audioEngine.touch();
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      el.pause();
      el.muted = true;
      const s = useEditor.getState();
      // snap to a frame when stopping (not when this view unmounts because another item was loaded)
      if (s.sourceMediaId === media.id) s.setSourceTime(Math.round(el.currentTime * fps) / fps);
    };
  }, [playing, isImage, dur, fps, media.markIn, media.id, url]);

  useEffect(() => {
    const el = elRef.current;
    return () => {
      if (el) audioEngine.untapElement(el);
    };
  }, [url]);

  const onMeta = () => {
    if (pendingSeek.current !== null) {
      const t = pendingSeek.current;
      pendingSeek.current = null;
      seek(t);
    } else seek(useEditor.getState().sourceTime);
  };
  const onSeeked = () => {
    if (pendingSeek.current !== null) {
      const t = pendingSeek.current;
      pendingSeek.current = null;
      seek(t);
    }
  };

  /* ------------------------------------------------------------ actions */
  const st = () => useEditor.getState();
  const setTime = (t: number) => {
    st().setSourcePlaying(false);
    st().setSourceTime(Math.min(dur, Math.max(0, Math.round(t * fps) / fps)));
  };
  const mark = (field: 'markIn' | 'markOut', value: number | undefined) =>
    st().editSilently((p) => {
      const m = p.media.find((x) => x.id === media.id);
      if (m) m[field] = value;
    });
  const inOut = media.markIn !== undefined || media.markOut !== undefined;
  const rangeIn = media.markIn ?? 0;
  const rangeOut = media.markOut ?? dur;
  const rangeDur = isImage ? dur : Math.max(0, rangeOut - rangeIn);

  const onDragStart = (e: React.DragEvent, take?: 'video' | 'audio') => {
    e.dataTransfer.effectAllowed = 'copy';
    e.dataTransfer.setData(DND_MEDIA, media.id);
    e.dataTransfer.setData(DND_SOURCE_RANGE, JSON.stringify({ in: isImage ? 0 : rangeIn, out: isImage ? dur : rangeOut }));
    if (take) e.dataTransfer.setData(DND_SOURCE_TAKE, take);
    if (media.thumbnail) {
      const img = new Image();
      img.src = media.thumbnail;
      e.dataTransfer.setDragImage(img, 40, 24);
    }
  };

  const unavailable = !url || failed;
  const notPreviewable = !media.missing && ((!media.previewable && !media.proxyPath) || failed);

  return (
    <>
      <div className="mon-viewport">
        {unavailable ? (
          <div className={`src-unavailable ${media.missing ? 'offline' : ''}`}>
            <strong>{media.missing ? 'Media offline' : 'Preview unavailable'}</strong>
            <span className="muted" style={{ color: media.missing ? '#ffd6d6' : undefined }}>
              {media.missing ? media.path : `${media.name} can't be decoded by the preview engine (${media.videoCodec ?? media.audioCodec ?? 'unknown codec'}).`}
            </span>
            {notPreviewable && (
              proxyJob ? (
                <div className="row" style={{ width: 200 }}>
                  <div className="progress" style={{ flex: 1 }}>
                    <div style={{ width: `${Math.round(proxyJob.progress * 100)}%` }} />
                  </div>
                  <span className="muted">{Math.round(proxyJob.progress * 100)}%</span>
                </div>
              ) : (
                <button type="button" className="btn sm primary" onClick={() => void createProxy(media)}>
                  <WandSparkles size={13} /> Create proxy
                </button>
              )
            )}
          </div>
        ) : (
          <div
            className={`src-picture ${isAudio && !isImage ? 'audio' : ''}`}
            draggable={!isAudio || isImage}
            onDragStart={(e) => onDragStart(e)}
            title={isAudio && !isImage ? undefined : 'Drag into the timeline (uses the In/Out range)'}
          >
            {isImage ? (
              <img ref={imgRef} src={url!} alt={media.name} draggable={false} crossOrigin="anonymous" onError={() => setFailed(true)} />
            ) : isAudio ? (
              <>
                <audio
                  key={url!}
                  ref={(el) => {
                    elRef.current = el;
                  }}
                  src={url!}
                  preload="auto"
                  crossOrigin="anonymous"
                  muted
                  onLoadedMetadata={onMeta}
                  onSeeked={onSeeked}
                  onError={() => setFailed(true)}
                />
                <SourceWaveform media={media} dur={dur} />
              </>
            ) : (
              <video
                key={url!}
                ref={(el) => {
                  elRef.current = el;
                }}
                src={url!}
                preload="auto"
                playsInline
                muted
                disablePictureInPicture
                crossOrigin="anonymous"
                onLoadedMetadata={onMeta}
                onSeeked={onSeeked}
                onError={() => setFailed(true)}
              />
            )}
          </div>
        )}
        {media.proxyPath && !unavailable && <span className="badge accent src-badge" title={media.proxyPath}>Proxy</span>}
      </div>

      <div className="mon-bar">
        <LiveTimecode fps={fps} get={getSourceTime} subscribe={subscribeSourceTime} onCommit={(t) => setTime(t)} className="mon-tc" />
        <span className="mon-meta" title={media.path}>
          {media.width && media.height ? `${media.width}×${media.height}` : ''}
          {media.fps ? ` · ${Math.round(media.fps * 100) / 100} fps` : ''}
        </span>
        <div className="spacer" />
        <span className="tc mon-dur" title={inOut ? 'In/Out duration' : 'Media duration'}>
          {toTimecode(rangeDur, fps)}
        </span>
      </div>

      <ScrubBar
        duration={dur}
        fps={fps}
        get={getSourceTime}
        subscribe={subscribeSourceTime}
        onScrubStart={() => st().setSourcePlaying(false)}
        onScrub={(t) => st().setSourceTime(t)}
        markIn={media.markIn}
        markOut={media.markOut}
        label="Source playhead"
      />

      <div className="mon-transport">
        <div className="mon-tgroup">
          <TButton label="Mark In" shortcut="I" onClick={() => mark('markIn', st().sourceTime)}>
            <MarkInIcon size={15} />
          </TButton>
          <TButton label="Mark Out" shortcut="O" onClick={() => mark('markOut', st().sourceTime)}>
            <MarkOutIcon size={15} />
          </TButton>
        </div>
        <div className="mon-tgroup">
          <TButton label="Go to In" shortcut="Shift+I" onClick={() => setTime(media.markIn ?? 0)}>
            <GoToInIcon size={15} />
          </TButton>
          <TButton label="Step Back 1 Frame" shortcut="←" onClick={() => setTime(st().sourceTime - 1 / fps)} disabled={isImage}>
            <StepBack size={15} />
          </TButton>
          <TButton
            label={playing ? 'Stop' : 'Play'}
            shortcut="Space"
            className="play"
            active={playing}
            disabled={isImage || unavailable}
            onClick={() => st().setSourcePlaying(!playing)}
          >
            {playing ? <Pause size={17} /> : <Play size={17} />}
          </TButton>
          <TButton label="Step Forward 1 Frame" shortcut="→" onClick={() => setTime(st().sourceTime + 1 / fps)} disabled={isImage}>
            <StepForward size={15} />
          </TButton>
          <TButton label="Go to Out" shortcut="Shift+O" onClick={() => setTime(media.markOut ?? dur)}>
            <GoToOutIcon size={15} />
          </TButton>
        </div>
        <div className="mon-tgroup">
          <TButton label="Insert" shortcut="," onClick={() => sourceToProgram('insert')}>
            <InsertIcon size={15} />
          </TButton>
          <TButton label="Overwrite" shortcut="." onClick={() => sourceToProgram('overwrite')}>
            <OverwriteIcon size={15} />
          </TButton>
          <TButton label="Export Frame" onClick={() => void exportSourceFrame(media, isImage ? 0 : st().sourceTime, (elRef.current as HTMLVideoElement) ?? imgRef.current)} disabled={isAudio && !isImage}>
            <Camera size={15} />
          </TButton>
          {isAudio && !isImage && (
            <span className="src-drag-handles">
              <span className="icon-btn tbtn src-drag" draggable onDragStart={(e) => onDragStart(e)} title="Drag Audio into the timeline" aria-label="Drag audio" role="button">
                <AudioLines size={14} />
              </span>
            </span>
          )}
          {!isImage && media.hasVideo && media.hasAudio && (
            <span className="src-drag-handles">
              <span className="icon-btn tbtn src-drag" draggable onDragStart={(e) => onDragStart(e, 'video')} title="Drag Video Only" aria-label="Drag video only" role="button">
                <Film size={14} />
              </span>
              <span className="icon-btn tbtn src-drag" draggable onDragStart={(e) => onDragStart(e, 'audio')} title="Drag Audio Only" aria-label="Drag audio only" role="button">
                <AudioLines size={14} />
              </span>
            </span>
          )}
        </div>
      </div>
    </>
  );
}

/* ------------------------------------------------------------- waveform */

function SourceWaveform({ media, dur }: { media: MediaItem; dur: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const peaks = media.waveform;
  const rate = media.waveformRate ?? 50;
  const markIn = media.markIn;
  const markOut = media.markOut;
  const draw = useMemo(
    () => () => {
      const c = ref.current;
      if (!c) return;
      const dpr = window.devicePixelRatio || 1;
      const w = Math.max(1, Math.floor(c.clientWidth * dpr));
      const h = Math.max(1, Math.floor(c.clientHeight * dpr));
      if (c.width !== w) c.width = w;
      if (c.height !== h) c.height = h;
      const ctx = c.getContext('2d')!;
      ctx.clearRect(0, 0, w, h);
      const mid = h / 2;
      if (markIn !== undefined || markOut !== undefined) {
        const a = ((markIn ?? 0) / dur) * w;
        const b = ((markOut ?? dur) / dur) * w;
        ctx.fillStyle = 'rgba(45,140,235,0.12)';
        ctx.fillRect(a, 0, b - a, h);
      }
      ctx.fillStyle = '#4ca86b';
      if (peaks && peaks.length) {
        const total = Math.min(peaks.length, Math.ceil(dur * rate));
        for (let x = 0; x < w; x++) {
          const i0 = Math.floor((x / w) * total);
          const i1 = Math.max(i0 + 1, Math.floor(((x + 1) / w) * total));
          let p = 0;
          for (let i = i0; i < i1 && i < peaks.length; i++) p = Math.max(p, peaks[i]);
          const a = Math.max(1, p * (h * 0.46));
          ctx.fillRect(x, mid - a, 1, a * 2);
        }
      } else {
        ctx.fillStyle = 'rgba(255,255,255,0.15)';
        ctx.fillRect(0, mid - 0.5 * dpr, w, dpr);
      }
      const t = useEditor.getState().sourceTime;
      ctx.fillStyle = '#5aa8ff';
      ctx.fillRect(Math.round((t / dur) * w), 0, Math.max(1, dpr), h);
    },
    [peaks, rate, dur, markIn, markOut],
  );
  useLayoutEffect(() => {
    draw();
    const ro = new ResizeObserver(draw);
    if (ref.current) ro.observe(ref.current);
    const unsub = subscribeSourceTime(draw);
    return () => {
      ro.disconnect();
      unsub();
    };
  }, [draw]);
  const seekAt = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const t = ((e.clientX - r.left) / Math.max(1, r.width)) * dur;
    useEditor.getState().setSourcePlaying(false);
    useEditor.getState().setSourceTime(Math.max(0, Math.min(dur, t)));
  };
  return (
    <canvas
      ref={ref}
      className="src-wave"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        seekAt(e);
      }}
      onDragStart={(e) => e.preventDefault()}
      aria-label="Audio waveform"
    />
  );
}

