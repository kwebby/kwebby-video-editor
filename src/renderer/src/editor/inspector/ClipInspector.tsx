/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
/**
 * Properties of the selected clip / transition, grouped like Premiere's Effect Controls:
 * Clip · Motion · Opacity · Text · Shape · Audio · Source. Also used compactly in the Source monitor's
 * "Effect Controls" tab.
 */
import {
  AudioLines,
  Circle,
  Film,
  FolderOpen,
  Image as ImageIcon,
  Italic,
  Move,
  Shapes,
  SlidersHorizontal,
  Square,
  TextAlignCenter,
  TextAlignEnd,
  TextAlignStart,
  Trash,
  Type,
} from 'lucide-react';
import { EPS, clamp, clipsOnTrack, defaultTextStyle, linkedClips } from '@shared/model';
import { cleanupTransitions, trimClip } from '@shared/ops';
import { formatBytes, formatDuration, parseTimecode, toTimecode } from '@shared/time';
import type { Clip, MediaClip, MediaItem, Project, Sequence, ShapeClip, TextClip, TextStyle, Transition, TransitionType } from '@shared/types';
import { useEditor } from '../store';
import { TRANSITIONS, transitionLabel } from '../monitor/transitions';
import { ColorField, CommitInput, Row, ScrubNumber, Section, Seg, Slider, Switch, burstEdit } from './fields';

/* --------------------------------------------------------------- edits */

type ClipFn = (c: Clip, s: Sequence, p: Project) => void;

function editClip(id: string, label: string, fn: ClipFn, live = false): void {
  const st = useEditor.getState();
  const run = (p: Project, s: Sequence) => {
    const c = s.clips.find((x) => x.id === id);
    if (c) fn(c, s, p);
  };
  if (live) st.editSilently(run);
  else st.edit(label, run);
}

/** Coalesced edits for pickers / typing (one undo step per burst). */
function burstClip(id: string, key: string, label: string, fn: ClipFn): void {
  burstEdit(`${id}:${key}`, label, () => editClip(id, label, fn, true));
}

/** Change playback speed keeping the source range; clamps to the next clip on the track (linked clips stay in sync). */
function setClipSpeed(s: Sequence, clip: MediaClip, speed: number): void {
  const sp = clamp(speed, 0.05, 16);
  const fps = s.settings.fps;
  const group = linkedClips(s, clip).filter((c): c is MediaClip => c.type === 'media');
  let dur = Number.POSITIVE_INFINITY;
  for (const c of group) {
    let d = (c.duration * c.speed) / sp;
    const next = clipsOnTrack(s, c.trackId).find((x) => x.id !== c.id && x.start >= c.start + c.duration - EPS);
    if (next) d = Math.min(d, next.start - c.start);
    dur = Math.min(dur, d);
  }
  dur = Math.max(1 / fps, Math.round(dur * fps) / fps);
  for (const c of group) {
    c.speed = sp;
    c.duration = dur;
    c.fadeIn = Math.min(c.fadeIn, dur);
    c.fadeOut = Math.min(c.fadeOut, dur);
  }
  cleanupTransitions(s);
}

/* --------------------------------------------------------------- fonts */

export const FONT_FAMILIES: { label: string; value: string }[] = [
  { label: 'Inter / Helvetica', value: 'Inter, "Helvetica Neue", Arial, sans-serif' },
  { label: 'System UI', value: 'system-ui, -apple-system, "Segoe UI", sans-serif' },
  { label: 'Helvetica Neue', value: '"Helvetica Neue", Helvetica, Arial, sans-serif' },
  { label: 'Arial', value: 'Arial, Helvetica, sans-serif' },
  { label: 'Arial Black', value: '"Arial Black", Arial, sans-serif' },
  { label: 'Avenir Next', value: '"Avenir Next", Avenir, "Segoe UI", sans-serif' },
  { label: 'Futura', value: 'Futura, "Century Gothic", "Trebuchet MS", sans-serif' },
  { label: 'Gill Sans', value: '"Gill Sans", "Gill Sans MT", Calibri, sans-serif' },
  { label: 'Segoe UI', value: '"Segoe UI", Tahoma, sans-serif' },
  { label: 'Verdana', value: 'Verdana, Geneva, sans-serif' },
  { label: 'Trebuchet MS', value: '"Trebuchet MS", sans-serif' },
  { label: 'Impact', value: 'Impact, Haettenschweiler, "Arial Narrow Bold", sans-serif' },
  { label: 'Georgia', value: 'Georgia, "Times New Roman", serif' },
  { label: 'Times New Roman', value: '"Times New Roman", Times, serif' },
  { label: 'Baskerville', value: 'Baskerville, "Baskerville Old Face", Georgia, serif' },
  { label: 'Didot', value: 'Didot, "Bodoni MT", Georgia, serif' },
  { label: 'American Typewriter', value: '"American Typewriter", "Courier New", monospace' },
  { label: 'Courier New', value: '"Courier New", Courier, monospace' },
  { label: 'Menlo / Consolas', value: 'Menlo, Consolas, "Courier New", monospace' },
  { label: 'Marker Felt / Comic', value: '"Marker Felt", "Comic Sans MS", cursive' },
];

const WEIGHTS: TextStyle['fontWeight'][] = [400, 500, 600, 700, 800, 900];
const WEIGHT_NAMES: Record<number, string> = { 400: 'Regular', 500: 'Medium', 600: 'Semibold', 700: 'Bold', 800: 'Extra Bold', 900: 'Black' };

/* ------------------------------------------------------------ helpers */

const pct = (v: number) => Math.round(v * 1000) / 10;
const toDb = (v: number) => (v <= 0.0001 ? -60 : clamp(20 * Math.log10(v), -60, 12));
const fromDb = (db: number) => (db <= -59.95 ? 0 : 10 ** (db / 20));
const fmtDb = (db: number) => (db <= -59.95 ? '-∞' : `${db > 0 ? '+' : ''}${db.toFixed(1)}`);

function clipIcon(clip: Clip, media?: MediaItem) {
  if (clip.type === 'text') return <Type size={13} />;
  if (clip.type === 'shape') return clip.shape === 'ellipse' ? <Circle size={13} /> : <Square size={13} />;
  if (media?.kind === 'image') return <ImageIcon size={13} />;
  if (media?.kind === 'audio') return <AudioLines size={13} />;
  return <Film size={13} />;
}

/* ------------------------------------------------------------ inspector */

interface ClipInspectorProps {
  clip: Clip;
  seq: Sequence;
  media: Map<string, MediaItem>;
  compact?: boolean;
}

export function ClipInspector({ clip, seq, media, compact }: ClipInspectorProps) {
  const track = seq.tracks.find((t) => t.id === clip.trackId);
  const isVisual = track?.kind !== 'audio';
  const m = clip.type === 'media' ? media.get(clip.mediaId) : undefined;
  const linkedAudio = isVisual && clip.type === 'media' ? linkedClips(seq, clip).find((c) => c.id !== clip.id && seq.tracks.find((t) => t.id === c.trackId)?.kind === 'audio') : undefined;
  return (
    <div className={`insp-clip ${compact ? 'compact' : ''}`}>
      <div className="insp-title">
        <span className={`insp-chip ${clip.type}`}>{clipIcon(clip, m)}</span>
        <div className="insp-title-text">
          <strong title={clip.name}>{clip.name}</strong>
          <span>
            {track?.name ?? '—'} · {clip.type === 'media' ? (m?.kind ?? 'media') : clip.type === 'text' ? 'Text' : 'Shape'}
            {clip.disabled ? ' · disabled' : ''}
          </span>
        </div>
      </div>
      <ClipSection clip={clip} seq={seq} media={media} />
      {isVisual && <MotionSection clip={clip} seq={seq} />}
      {isVisual && <OpacitySection clip={clip} seq={seq} />}
      {clip.type === 'text' && <TextSection clip={clip} seq={seq} />}
      {clip.type === 'shape' && <ShapeSection clip={clip} />}
      {!isVisual && clip.type === 'media' && <AudioSection clip={clip} seq={seq} title="Audio" />}
      {linkedAudio && linkedAudio.type === 'media' && <AudioSection clip={linkedAudio} seq={seq} title="Audio (linked)" />}
      {m && <SourceSection media={m} />}
    </div>
  );
}

/* ---------------------------------------------------------------- clip */

function ClipSection({ clip, seq, media }: { clip: Clip; seq: Sequence; media: Map<string, MediaItem> }) {
  const fps = seq.settings.fps;
  const linked = useEditor((s) => s.linkedSelection);
  const tc = (t: number) => toTimecode(t, fps);
  const parseTc = (s: string) => parseTimecode(s, fps);
  return (
    <Section
      id="clip"
      title="Clip"
      icon={<SlidersHorizontal size={12} />}
      enabled={!clip.disabled}
      onToggle={(on) =>
        editClip(clip.id, on ? 'Enable Clip' : 'Disable Clip', (c, s) => {
          for (const x of linked ? linkedClips(s, c) : [c]) x.disabled = !on;
        })
      }
    >
      <Row label="Name">
        <CommitInput value={clip.name} label="Clip name" onCommit={(v) => editClip(clip.id, 'Rename Clip', (c) => (c.name = v.trim() || c.name))} />
      </Row>
      <Row label="Start">
        <ScrubNumber
          value={clip.start}
          label="Start"
          format={tc}
          parse={parseTc}
          step={1 / fps}
          precision={4}
          min={0}
          noDrag
          onChange={(v) =>
            editClip(clip.id, 'Move Clip', (c, s) => {
              const delta = Math.round(v * fps) / fps - c.start;
              if (Math.abs(delta) < EPS) return;
              const ids = linked ? linkedClips(s, c) : [c];
              const minStart = Math.min(...ids.map((x) => x.start));
              const d = Math.max(-minStart, delta);
              // place without overwriting: refuse when the destination overlaps another clip
              const blocked = ids.some((x) =>
                s.clips.some((o) => !ids.includes(o) && o.trackId === x.trackId && o.start < x.start + d + x.duration - EPS && o.start + o.duration > x.start + d + EPS),
              );
              if (blocked) return;
              for (const x of ids) x.start = Math.round((x.start + d) * 10000) / 10000;
              cleanupTransitions(s);
            })
          }
          wide
        />
      </Row>
      <Row label="Duration">
        <ScrubNumber
          value={clip.duration}
          label="Duration"
          format={tc}
          parse={parseTc}
          step={1 / fps}
          precision={4}
          min={1 / fps}
          onChange={(v, live) =>
            editClip(clip.id, 'Clip Duration', (c, s) => trimClip(s, c.id, 'end', c.start + v, { media, includeLinked: linked }), live)
          }
          wide
        />
      </Row>
      {clip.type === 'media' && media.get(clip.mediaId)?.kind !== 'image' && (
        <Row label="Speed" title="Speed keeps the source range; the clip stops at the next clip on its track">
          <ScrubNumber
            value={pct(clip.speed)}
            label="Speed"
            unit="%"
            min={5}
            max={1600}
            precision={1}
            noDrag
            onChange={(v) => editClip(clip.id, 'Speed', (c, s) => c.type === 'media' && setClipSpeed(s, c, v / 100))}
          />
          <select
            className="insp-select mini"
            value=""
            aria-label="Speed presets"
            onChange={(e) => {
              const v = Number(e.target.value);
              if (v) editClip(clip.id, 'Speed', (c, s) => c.type === 'media' && setClipSpeed(s, c, v));
            }}
          >
            <option value="">Presets</option>
            {[0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 4].map((v) => (
              <option key={v} value={v}>
                {v * 100}%
              </option>
            ))}
          </select>
        </Row>
      )}
    </Section>
  );
}

/* -------------------------------------------------------------- motion */

function MotionSection({ clip, seq }: { clip: Clip; seq: Sequence }) {
  const t = clip.transform;
  const W = seq.settings.width;
  const H = seq.settings.height;
  return (
    <Section
      id="motion"
      title="Motion"
      icon={<Move size={12} />}
      onReset={() =>
        editClip(clip.id, 'Reset Motion', (c) => {
          c.transform.x = 0;
          c.transform.y = 0;
          c.transform.scale = 1;
          c.transform.rotation = 0;
          if (c.type === 'media') c.fit = 'fit';
        })
      }
    >
      <Row label="Position" title="Centre of the clip in sequence pixels (0, 0 = top-left)">
        <ScrubNumber value={Math.round((W / 2 + t.x) * 10) / 10} label="Position X" precision={1} onChange={(v, live) => editClip(clip.id, 'Position', (c) => (c.transform.x = v - W / 2), live)} />
        <ScrubNumber value={Math.round((H / 2 + t.y) * 10) / 10} label="Position Y" precision={1} onChange={(v, live) => editClip(clip.id, 'Position', (c) => (c.transform.y = v - H / 2), live)} />
      </Row>
      <Row label="Scale">
        <Slider value={pct(t.scale)} min={0} max={400} step={0.5} label="Scale" onChange={(v, live) => editClip(clip.id, 'Scale', (c) => (c.transform.scale = Math.max(0.001, v / 100)), live)} />
        <ScrubNumber value={pct(t.scale)} label="Scale" unit="%" min={0.1} max={2000} precision={1} step={0.5} onChange={(v, live) => editClip(clip.id, 'Scale', (c) => (c.transform.scale = Math.max(0.001, v / 100)), live)} />
      </Row>
      <Row label="Rotation">
        <ScrubNumber value={t.rotation} label="Rotation" unit="°" precision={1} step={0.5} onChange={(v, live) => editClip(clip.id, 'Rotation', (c) => (c.transform.rotation = v), live)} />
        <button
          type="button"
          className="btn sm ghost"
          title="Rotate 90° clockwise"
          onClick={() => editClip(clip.id, 'Rotation', (c) => (c.transform.rotation = Math.round(c.transform.rotation + 90)))}
        >
          +90°
        </button>
      </Row>
      {clip.type === 'media' && (
        <Row label="Fit" title="How the media fills the sequence frame before scaling">
          <Seg
            label="Fit mode"
            value={clip.fit}
            options={[
              { value: 'fit', label: 'Fit' },
              { value: 'fill', label: 'Fill' },
              { value: 'none', label: 'None' },
            ]}
            onChange={(v) => editClip(clip.id, 'Fit Mode', (c) => c.type === 'media' && (c.fit = v))}
          />
        </Row>
      )}
      <Row label="Align">
        <div className="insp-btnrow">
          <button type="button" className="btn sm" onClick={() => editClip(clip.id, 'Center', (c) => { c.transform.x = 0; c.transform.y = 0; })} title="Centre in frame">
            Center
          </button>
          <button type="button" className="btn sm" onClick={() => editClip(clip.id, 'Center Horizontally', (c) => (c.transform.x = 0))} title="Centre horizontally">
            H
          </button>
          <button type="button" className="btn sm" onClick={() => editClip(clip.id, 'Center Vertically', (c) => (c.transform.y = 0))} title="Centre vertically">
            V
          </button>
        </div>
      </Row>
    </Section>
  );
}

/* ------------------------------------------------------------- opacity */

function OpacitySection({ clip, seq }: { clip: Clip; seq: Sequence }) {
  const fps = seq.settings.fps;
  return (
    <Section
      id="opacity"
      title="Opacity"
      icon={<span className="insp-ico-opacity" />}
      onReset={() =>
        editClip(clip.id, 'Reset Opacity', (c) => {
          c.transform.opacity = 1;
          c.fadeIn = 0;
          c.fadeOut = 0;
        })
      }
    >
      <Row label="Opacity">
        <Slider value={pct(clip.transform.opacity)} min={0} max={100} step={0.5} label="Opacity" onChange={(v, live) => editClip(clip.id, 'Opacity', (c) => (c.transform.opacity = clamp(v / 100, 0, 1)), live)} />
        <ScrubNumber value={pct(clip.transform.opacity)} label="Opacity" unit="%" min={0} max={100} precision={1} step={0.5} onChange={(v, live) => editClip(clip.id, 'Opacity', (c) => (c.transform.opacity = clamp(v / 100, 0, 1)), live)} />
      </Row>
      <FadeRows clip={clip} fps={fps} />
    </Section>
  );
}

function FadeRows({ clip, fps }: { clip: Clip; fps: number }) {
  return (
    <>
      <Row label="Fade in">
        <ScrubNumber value={clip.fadeIn} label="Fade In" unit="s" min={0} max={clip.duration} precision={2} step={1 / fps} onChange={(v, live) => editClip(clip.id, 'Fade In', (c) => (c.fadeIn = clamp(v, 0, c.duration)), live)} />
      </Row>
      <Row label="Fade out">
        <ScrubNumber value={clip.fadeOut} label="Fade Out" unit="s" min={0} max={clip.duration} precision={2} step={1 / fps} onChange={(v, live) => editClip(clip.id, 'Fade Out', (c) => (c.fadeOut = clamp(v, 0, c.duration)), live)} />
      </Row>
    </>
  );
}

/* ---------------------------------------------------------------- text */

function TextSection({ clip, seq }: { clip: TextClip; seq: Sequence }) {
  const s = clip.style;
  const setStyle = (label: string, patch: Partial<TextStyle>, live = false) =>
    editClip(clip.id, label, (c) => c.type === 'text' && Object.assign(c.style, patch), live);
  const burstStyle = (key: string, label: string, patch: Partial<TextStyle>) =>
    burstClip(clip.id, key, label, (c) => c.type === 'text' && Object.assign(c.style, patch));
  const known = FONT_FAMILIES.find((f) => f.value === s.fontFamily);
  return (
    <Section id="text" title="Text" icon={<Type size={12} />} onReset={() => editClip(clip.id, 'Reset Text Style', (c) => c.type === 'text' && (c.style = defaultTextStyle(seq.settings.height)))}>
      <textarea
        className="input insp-textarea"
        value={clip.text}
        rows={Math.min(6, Math.max(2, clip.text.split('\n').length))}
        aria-label="Text"
        spellCheck={false}
        onKeyDown={(e) => e.stopPropagation()}
        onChange={(e) => {
          const text = e.target.value;
          burstClip(clip.id, 'text', 'Edit Text', (c) => {
            if (c.type !== 'text') return;
            c.text = text;
            c.name = text.split('\n')[0].slice(0, 32) || 'Text';
          });
        }}
      />
      <Row label="Font">
        <select
          className="insp-select"
          value={known ? known.value : '__custom'}
          aria-label="Font family"
          onChange={(e) => e.target.value !== '__custom' && setStyle('Font', { fontFamily: e.target.value })}
        >
          {FONT_FAMILIES.map((f) => (
            <option key={f.value} value={f.value} style={{ fontFamily: f.value }}>
              {f.label}
            </option>
          ))}
          <option value="__custom">Custom…</option>
        </select>
      </Row>
      {!known && (
        <Row label="">
          <CommitInput value={s.fontFamily} label="Custom font family" placeholder='e.g. "My Font", sans-serif' onCommit={(v) => v.trim() && setStyle('Font', { fontFamily: v.trim() })} />
        </Row>
      )}
      <Row label="Style">
        <select className="insp-select" value={s.fontWeight} aria-label="Font weight" onChange={(e) => setStyle('Font Weight', { fontWeight: Number(e.target.value) as TextStyle['fontWeight'] })}>
          {WEIGHTS.map((w) => (
            <option key={w} value={w}>
              {WEIGHT_NAMES[w]}
            </option>
          ))}
        </select>
        <button
          type="button"
          className={`icon-btn sm ${s.italic ? 'active' : ''}`}
          aria-pressed={s.italic}
          aria-label="Italic"
          title="Italic"
          onClick={() => setStyle('Italic', { italic: !s.italic })}
        >
          <Italic size={13} />
        </button>
      </Row>
      <Row label="Size">
        <Slider value={s.fontSize} min={8} max={Math.max(400, Math.round(seq.settings.height * 0.4))} label="Font Size" onChange={(v, live) => setStyle('Font Size', { fontSize: v }, live)} />
        <ScrubNumber value={s.fontSize} label="Font Size" unit="px" min={1} max={2000} onChange={(v, live) => setStyle('Font Size', { fontSize: v }, live)} />
      </Row>
      <Row label="Align">
        <Seg
          label="Text alignment"
          value={s.align}
          options={[
            { value: 'left', label: 'Align left', icon: <TextAlignStart size={13} /> },
            { value: 'center', label: 'Align center', icon: <TextAlignCenter size={13} /> },
            { value: 'right', label: 'Align right', icon: <TextAlignEnd size={13} /> },
          ]}
          onChange={(v) => setStyle('Text Align', { align: v })}
        />
      </Row>
      <Row label="Fill">
        <ColorField value={s.color} label="Text colour" onChange={(v) => burstStyle('color', 'Text Color', { color: v })} />
      </Row>
      <Row label="Leading" title="Line height (multiple of the font size)">
        <ScrubNumber value={s.lineHeight} label="Line Height" min={0.5} max={4} precision={2} step={0.01} onChange={(v, live) => setStyle('Line Height', { lineHeight: v }, live)} />
      </Row>
      <Row label="Tracking" title="Letter spacing in pixels">
        <ScrubNumber value={s.letterSpacing} label="Letter Spacing" unit="px" min={-50} max={200} precision={1} step={0.5} onChange={(v, live) => setStyle('Letter Spacing', { letterSpacing: v }, live)} />
      </Row>
      <Row label="Stroke">
        <ColorField value={s.strokeColor} label="Stroke colour" onChange={(v) => burstStyle('stroke', 'Stroke Color', { strokeColor: v })} disabled={s.strokeWidth <= 0} />
        <ScrubNumber value={s.strokeWidth} label="Stroke Width" unit="px" min={0} max={100} precision={1} step={0.25} onChange={(v, live) => setStyle('Stroke Width', { strokeWidth: v }, live)} />
      </Row>
      <Row label="Background">
        <Switch checked={!!s.background} label="Background box" onChange={(on) => setStyle('Text Background', { background: on ? '#000000b3' : null })} />
        {s.background && (
          <ColorField value={s.background} alpha label="Background colour" onChange={(v) => burstStyle('bg', 'Background Color', { background: v })} />
        )}
      </Row>
      {s.background && (
        <Row label="Padding">
          <ScrubNumber value={s.backgroundPadding} label="Background Padding" unit="px" min={0} max={400} onChange={(v, live) => setStyle('Background Padding', { backgroundPadding: v }, live)} />
        </Row>
      )}
      <Row label="Shadow">
        <Switch checked={s.shadow} label="Drop shadow" onChange={(on) => setStyle('Shadow', { shadow: on })} />
      </Row>
    </Section>
  );
}

/* --------------------------------------------------------------- shape */

function ShapeSection({ clip }: { clip: ShapeClip }) {
  const set = (label: string, fn: (c: ShapeClip) => void, live = false) => editClip(clip.id, label, (c) => c.type === 'shape' && fn(c), live);
  return (
    <Section id="shape" title="Shape" icon={<Shapes size={12} />}>
      <Row label="Kind">
        <Seg
          label="Shape kind"
          value={clip.shape}
          options={[
            { value: 'rect', label: 'Rectangle', icon: <Square size={13} /> },
            { value: 'ellipse', label: 'Ellipse', icon: <Circle size={13} /> },
          ]}
          onChange={(v) => set('Shape Kind', (c) => (c.shape = v))}
        />
      </Row>
      <Row label="Size">
        <ScrubNumber value={clip.width} label="Width" unit="W" min={1} max={20000} onChange={(v, live) => set('Shape Width', (c) => (c.width = v), live)} />
        <ScrubNumber value={clip.height} label="Height" unit="H" min={1} max={20000} onChange={(v, live) => set('Shape Height', (c) => (c.height = v), live)} />
      </Row>
      <Row label="Fill">
        <Switch checked={!!clip.fill} label="Fill on/off" onChange={(on) => set('Shape Fill', (c) => (c.fill = on ? '#2f6bff' : null))} />
        {clip.fill && <ColorField value={clip.fill} alpha label="Fill colour" onChange={(v) => burstClip(clip.id, 'fill', 'Fill Color', (c) => c.type === 'shape' && (c.fill = v))} />}
      </Row>
      <Row label="Stroke">
        <ColorField value={clip.strokeColor} label="Stroke colour" disabled={clip.strokeWidth <= 0} onChange={(v) => burstClip(clip.id, 'stroke', 'Stroke Color', (c) => c.type === 'shape' && (c.strokeColor = v))} />
        <ScrubNumber value={clip.strokeWidth} label="Stroke Width" unit="px" min={0} max={500} precision={1} step={0.5} onChange={(v, live) => set('Stroke Width', (c) => (c.strokeWidth = v), live)} />
      </Row>
      {clip.shape === 'rect' && (
        <Row label="Corners">
          <Slider value={clip.cornerRadius} min={0} max={Math.round(Math.min(clip.width, clip.height) / 2)} label="Corner Radius" onChange={(v, live) => set('Corner Radius', (c) => (c.cornerRadius = v), live)} />
          <ScrubNumber value={clip.cornerRadius} label="Corner Radius" unit="px" min={0} max={10000} onChange={(v, live) => set('Corner Radius', (c) => (c.cornerRadius = v), live)} />
        </Row>
      )}
    </Section>
  );
}

/* --------------------------------------------------------------- audio */

function AudioSection({ clip, seq, title }: { clip: MediaClip; seq: Sequence; title: string }) {
  const db = toDb(clip.volume);
  return (
    <Section
      id="audio"
      title={title}
      icon={<AudioLines size={12} />}
      onReset={() =>
        editClip(clip.id, 'Reset Volume', (c) => {
          if (c.type !== 'media') return;
          c.volume = 1;
          c.fadeIn = 0;
          c.fadeOut = 0;
        })
      }
    >
      <Row label="Volume">
        <Slider value={db} min={-60} max={12} step={0.1} label="Volume" onChange={(v, live) => editClip(clip.id, 'Volume', (c) => c.type === 'media' && (c.volume = fromDb(v)), live)} />
        <ScrubNumber
          value={db}
          label="Volume"
          unit="dB"
          min={-60}
          max={12}
          precision={1}
          step={0.1}
          format={fmtDb}
          parse={(s) => (/^-?(inf|∞)/i.test(s.trim()) ? -60 : Number.isFinite(Number(s)) ? Number(s) : null)}
          onChange={(v, live) => editClip(clip.id, 'Volume', (c) => c.type === 'media' && (c.volume = fromDb(v)), live)}
        />
      </Row>
      <FadeRows clip={clip} fps={seq.settings.fps} />
    </Section>
  );
}

/* -------------------------------------------------------------- source */

function SourceSection({ media: m }: { media: MediaItem }) {
  const res = m.width && m.height ? `${m.width} × ${m.height}` : '—';
  return (
    <Section id="source" title="Source" icon={<FolderOpen size={12} />} defaultOpen={false}>
      <div className="insp-kv">
        <span>File</span>
        <span className="sel" title={m.path}>
          {m.name}
        </span>
        <span>Path</span>
        <span className="sel path" title={m.path}>
          {m.path}
        </span>
        <span>Duration</span>
        <span>{m.kind === 'image' ? 'Still image' : formatDuration(m.duration)}</span>
        {m.kind !== 'audio' && (
          <>
            <span>Frame size</span>
            <span>{res}</span>
          </>
        )}
        {m.fps ? (
          <>
            <span>Frame rate</span>
            <span>{Math.round(m.fps * 1000) / 1000} fps</span>
          </>
        ) : null}
        <span>Codecs</span>
        <span>{[m.videoCodec, m.audioCodec].filter(Boolean).join(' / ') || '—'}</span>
        <span>Size</span>
        <span>{formatBytes(m.size)}</span>
        <span>Preview</span>
        <span>{m.missing ? 'Offline' : m.proxyPath ? 'Proxy (540p)' : m.previewable ? 'Original' : 'Needs proxy'}</span>
      </div>
      <div className="insp-btnrow">
        <button type="button" className="btn sm" onClick={() => void window.api.revealInFolder(m.path)}>
          <FolderOpen size={12} /> Reveal in {window.api.platform === 'darwin' ? 'Finder' : 'Explorer'}
        </button>
      </div>
    </Section>
  );
}

/* ---------------------------------------------------------- transition */

export function TransitionInspector({ tr, seq }: { tr: Transition; seq: Sequence }) {
  const fps = seq.settings.fps;
  const track = seq.tracks.find((t) => t.id === tr.trackId);
  const a = seq.clips.find((c) => c.id === tr.clipAId);
  const b = seq.clips.find((c) => c.id === tr.clipBId);
  const maxDur = Math.min(a?.duration ?? 10, b?.duration ?? 10);
  const editTr = (label: string, fn: (x: Transition, s: Sequence) => void, live = false) => {
    const st = useEditor.getState();
    const run = (_p: Project, s: Sequence) => {
      const x = s.transitions.find((y) => y.id === tr.id);
      if (x) {
        fn(x, s);
        cleanupTransitions(s);
      }
    };
    if (live) st.editSilently(run);
    else st.edit(label, run);
  };
  const options = TRANSITIONS.filter((t) => (track?.kind === 'audio' ? t.type === 'audioCrossfade' : t.type !== 'audioCrossfade'));
  return (
    <div className="insp-clip">
      <div className="insp-title">
        <span className="insp-chip transition">
          <SlidersHorizontal size={13} />
        </span>
        <div className="insp-title-text">
          <strong>{transitionLabel(tr.type)}</strong>
          <span>
            {track?.name} · {a?.name ?? '?'} → {b?.name ?? '?'}
          </span>
        </div>
      </div>
      <Section id="transition" title="Transition" icon={<SlidersHorizontal size={12} />}>
        <Row label="Type">
          <select className="insp-select" value={tr.type} aria-label="Transition type" onChange={(e) => editTr('Transition Type', (x) => (x.type = e.target.value as TransitionType))}>
            {options.map((t) => (
              <option key={t.type} value={t.type}>
                {t.label}
              </option>
            ))}
          </select>
        </Row>
        <Row label="Duration">
          <ScrubNumber
            value={tr.duration}
            label="Transition Duration"
            format={(v) => `${toTimecode(v, fps)}`}
            parse={(s) => parseTimecode(s, fps)}
            min={1 / fps}
            max={maxDur}
            precision={4}
            step={1 / fps}
            wide
            onChange={(v, live) => editTr('Transition Duration', (x) => (x.duration = Math.round(v * fps) / fps), live)}
          />
        </Row>
        <Row label="Alignment">
          <span className="muted">Centre at cut</span>
        </Row>
        <div className="insp-btnrow">
          <button
            type="button"
            className="btn sm danger"
            onClick={() => {
              const st = useEditor.getState();
              st.edit('Delete Transition', (_p, s) => {
                s.transitions = s.transitions.filter((x) => x.id !== tr.id);
              });
              st.setSelection([]);
            }}
          >
            <Trash size={12} /> Remove transition
          </button>
        </div>
      </Section>
      <p className="insp-note">
        Centred on the cut: it uses {(tr.duration / 2).toFixed(2)} s of media beyond each clip edge (handles). A clip without
        enough handle holds its edge frame.
      </p>
    </div>
  );
}
