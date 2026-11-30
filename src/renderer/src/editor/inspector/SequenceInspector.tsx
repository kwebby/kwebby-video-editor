/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
/** Sequence settings (resolution presets, custom size, frame rate, background) and project statistics. */
import { Clapperboard, Info } from 'lucide-react';
import { SEQUENCE_PRESETS, sequenceDuration } from '@shared/model';
import { formatDuration, toTimecode } from '@shared/time';
import type { Project, Sequence } from '@shared/types';
import { useEditor } from '../store';
import { ColorField, CommitInput, Row, ScrubNumber, Section, burstEdit } from './fields';

const FPS_OPTIONS = [23.976, 24, 25, 29.97, 30, 48, 50, 59.94, 60, 120];
const even = (n: number) => Math.max(16, Math.round(n / 2) * 2);

function editSeq(label: string, fn: (s: Sequence) => void, live = false) {
  const st = useEditor.getState();
  if (live) st.editSilently((_p, s) => fn(s));
  else st.edit(label, (_p, s) => fn(s));
}

export function SequenceInspector({ seq, project, showStats = true }: { seq: Sequence; project: Project; showStats?: boolean }) {
  const s = seq.settings;
  const preset = SEQUENCE_PRESETS.find((p) => p.settings.width === s.width && p.settings.height === s.height && Math.abs(p.settings.fps - s.fps) < 1e-3);
  const aspect = (() => {
    const g = (a: number, b: number): number => (b ? g(b, a % b) : a);
    const d = g(s.width, s.height) || 1;
    return `${s.width / d}:${s.height / d}`;
  })();
  const dur = sequenceDuration(seq);
  const videoTracks = seq.tracks.filter((t) => t.kind === 'video').length;
  const audioTracks = seq.tracks.length - videoTracks;
  const usedMedia = new Set(seq.clips.flatMap((c) => (c.type === 'media' ? [c.mediaId] : []))).size;
  return (
    <div className="insp-clip">
      <div className="insp-title">
        <span className="insp-chip sequence">
          <Clapperboard size={13} />
        </span>
        <div className="insp-title-text">
          <strong>{seq.name}</strong>
          <span>
            {s.width}×{s.height} · {Math.round(s.fps * 1000) / 1000} fps · {aspect}
          </span>
        </div>
      </div>
      <Section id="seq-settings" title="Sequence Settings" icon={<Clapperboard size={12} />}>
        <Row label="Name">
          <CommitInput value={seq.name} label="Sequence name" onCommit={(v) => v.trim() && editSeq('Rename Sequence', (x) => (x.name = v.trim()))} />
        </Row>
        <Row label="Preset">
          <select
            className="insp-select"
            value={preset?.id ?? 'custom'}
            aria-label="Sequence preset"
            onChange={(e) => {
              const p = SEQUENCE_PRESETS.find((x) => x.id === e.target.value);
              if (p)
                editSeq('Sequence Preset', (x) => {
                  x.settings.width = p.settings.width;
                  x.settings.height = p.settings.height;
                  x.settings.fps = p.settings.fps;
                });
            }}
          >
            {SEQUENCE_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
            <option value="custom" disabled={!!preset}>
              Custom
            </option>
          </select>
        </Row>
        <Row label="Frame size">
          <ScrubNumber value={s.width} label="Width" unit="W" min={16} max={8192} step={2} onChange={(v) => editSeq('Frame Size', (x) => (x.settings.width = even(v)))} noDrag />
          <ScrubNumber value={s.height} label="Height" unit="H" min={16} max={8192} step={2} onChange={(v) => editSeq('Frame Size', (x) => (x.settings.height = even(v)))} noDrag />
          <button
            type="button"
            className="btn sm ghost"
            title="Swap width and height (landscape ↔ portrait)"
            onClick={() =>
              editSeq('Frame Size', (x) => {
                const w = x.settings.width;
                x.settings.width = x.settings.height;
                x.settings.height = w;
              })
            }
          >
            ⇄
          </button>
        </Row>
        <Row label="Frame rate">
          <select
            className="insp-select"
            value={FPS_OPTIONS.find((f) => Math.abs(f - s.fps) < 1e-3) ?? s.fps}
            aria-label="Frame rate"
            onChange={(e) => editSeq('Frame Rate', (x) => (x.settings.fps = Number(e.target.value)))}
          >
            {!FPS_OPTIONS.some((f) => Math.abs(f - s.fps) < 1e-3) && <option value={s.fps}>{s.fps} fps</option>}
            {FPS_OPTIONS.map((f) => (
              <option key={f} value={f}>
                {f} fps
              </option>
            ))}
          </select>
        </Row>
        <Row label="Audio">
          <select
            className="insp-select"
            value={s.sampleRate}
            aria-label="Sample rate"
            onChange={(e) => editSeq('Sample Rate', (x) => (x.settings.sampleRate = Number(e.target.value)))}
          >
            {[44100, 48000, 96000].map((r) => (
              <option key={r} value={r}>
                {(r / 1000).toLocaleString()} kHz
              </option>
            ))}
          </select>
        </Row>
        <Row label="Background">
          <ColorField value={s.background} label="Background colour" onChange={(v) => burstEdit('seq:bg', 'Background Color', () => editSeq('', (x) => (x.settings.background = v), true))} />
        </Row>
      </Section>
      {showStats && (
        <Section id="seq-stats" title="Project" icon={<Info size={12} />}>
          <div className="insp-kv">
            <span>Project</span>
            <span>{project.name}</span>
            <span>Duration</span>
            <span className="tc">{toTimecode(dur, s.fps)} ({formatDuration(dur)})</span>
            <span>Clips</span>
            <span>{seq.clips.length}</span>
            <span>Tracks</span>
            <span>
              {videoTracks} video · {audioTracks} audio
            </span>
            <span>Transitions</span>
            <span>{seq.transitions.length}</span>
            <span>Markers</span>
            <span>{seq.markers.length}</span>
            <span>Media</span>
            <span>
              {project.media.length} items ({usedMedia} used)
            </span>
            {seq.markIn !== undefined || seq.markOut !== undefined ? (
              <>
                <span>In / Out</span>
                <span className="tc">
                  {seq.markIn !== undefined ? toTimecode(seq.markIn, s.fps) : '—'} / {seq.markOut !== undefined ? toTimecode(seq.markOut, s.fps) : '—'}
                </span>
              </>
            ) : null}
          </div>
        </Section>
      )}
    </div>
  );
}
