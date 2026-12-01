/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
import { useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { Check as CheckIcon, ChevronDown, ChevronRight, Copy, Cpu, FolderOpen, RotateCcw, Scissors, SquareTerminal, TriangleAlert, Zap } from 'lucide-react';
import {
  AUDIO_CODECS,
  CONTAINERS,
  DNXHR_PROFILES,
  ENCODE_PRESETS,
  PRORES_PROFILES,
  SPEED_PRESETS,
  VIDEO_CODECS,
  buildEncodePasses,
  codecSupportsTwoPass,
  commandPreview,
  describeSettings,
  effectiveSettings,
  estimateSize,
  expectedDuration,
  getPreset,
  hwEncoderLabel,
  outputExtension,
  resolveVideoEncoder,
  type AudioCodecId,
  type ContainerId,
  type EncodeSettings,
  type RateControl,
  type ScaleMode,
  type SpeedPreset,
  type VideoCodecId,
} from '@shared/presets';
import { formatBytes, formatDuration } from '@shared/time';
import { useApp } from '../app-store';
import { MediaThumb } from '../components/MediaThumb';
import { isModified, useEncoder, type EncodeItem } from './encoder-store';
import { ffMajor, formatClock, parseClock, probeSummary } from './page-utils';

const RESOLUTIONS = [
  { id: 'source', label: 'Same as source' },
  { id: '3840x2160', label: '3840 × 2160 · 4K UHD' },
  { id: '2560x1440', label: '2560 × 1440 · QHD' },
  { id: '1920x1080', label: '1920 × 1080 · Full HD' },
  { id: '1280x720', label: '1280 × 720 · HD' },
  { id: '854x480', label: '854 × 480 · SD' },
  { id: '1080x1920', label: '1080 × 1920 · Vertical' },
  { id: '1080x1080', label: '1080 × 1080 · Square' },
  { id: 'custom', label: 'Custom…' },
];
const GIF_WIDTHS = [240, 320, 400, 480, 560, 640, 800];
const FPS = [23.976, 24, 25, 29.97, 30, 50, 59.94, 60];
const GIF_FPS = [5, 8, 10, 12, 15, 20, 24, 30];
const AUDIO_BITRATES = [64, 96, 128, 160, 192, 256, 320];
const SAMPLE_RATES = [44100, 48000, 96000];
const CHANNELS = [
  { v: 1, label: 'Mono' },
  { v: 2, label: 'Stereo' },
  { v: 6, label: '5.1' },
];
const SCALE_MODES: { id: ScaleMode; label: string }[] = [
  { id: 'fit', label: 'Fit (keep aspect)' },
  { id: 'letterbox', label: 'Letterbox (black bars)' },
  { id: 'fill', label: 'Fill (crop)' },
  { id: 'stretch', label: 'Stretch' },
];
const RATE_MODES: { id: RateControl; label: string; title: string }[] = [
  { id: 'crf', label: 'CRF', title: 'Constant rate factor: constant quality, variable size' },
  { id: 'bitrate', label: 'Bitrate', title: 'Target average bitrate: predictable size' },
  { id: 'quality', label: 'Quality', title: 'Quality 1–100, mapped to each encoder' },
];
const GROUPS = [...new Set(ENCODE_PRESETS.map((p) => p.group))];

/** Full encode settings for one source (Adobe Media Encoder-style). */
export function EncodeSettingsPanel({ item }: { item: EncodeItem }) {
  const ffmpeg = useApp((s) => s.ffmpeg);
  const { updateSettings, applyPreset, applyToAll, setOutput } = useEncoder.getState();
  const itemCount = useEncoder((s) => s.items.length);
  const s = item.settings;
  const probe = item.probe;
  const set = (patch: Partial<EncodeSettings>) => updateSettings(item.id, patch);
  const id = useId();
  const encoders = ffmpeg?.encoders ?? [];
  const hw = ffmpeg?.hwEncoders ?? [];
  const container = CONTAINERS[s.container];
  const eff = useMemo(() => effectiveSettings(s, probe, ffmpeg?.encoders), [s, probe, ffmpeg]);
  const codecInfo = VIDEO_CODECS[s.videoCodec];
  const audioOnly = container.kind === 'audio';
  const isGif = s.container === 'gif';
  const videoEncoding = !audioOnly && !isGif && s.videoCodec !== 'copy' && s.videoCodec !== 'none';
  const resolved = resolveVideoEncoder(eff.videoCodec, eff.hwAccel, encoders, hw);
  const modified = isModified(s);
  const preset = getPreset(s.presetId);
  const desc = describeSettings(s, probe, encoders, hw);
  const duration = expectedDuration(s, probe);
  const size = estimateSize(s, probe);

  const [customRes, setCustomRes] = useState(false);
  const resId = s.width && s.height ? `${s.width}x${s.height}` : 'source';
  const resValue = customRes || (resId !== 'source' && !RESOLUTIONS.some((r) => r.id === resId)) ? 'custom' : resId;
  useEffect(() => setCustomRes(false), [item.id]);

  return (
    <div className="es">
      <header className="es-head">
        <MediaThumb src={item.thumb} kind={probe?.kind} error={item.status === 'error'} size="lg" />
        <div className="es-title">
          <div className="es-name" title={item.path}>
            {item.name}
          </div>
          <div className="es-meta cf-num">{item.status === 'ready' ? probeSummary(probe) : item.status === 'probing' ? 'Reading…' : item.error}</div>
        </div>
        <div className="spacer" />
        <div className="es-preset">
          <label className="label" htmlFor={`${id}-preset`}>
            Preset
          </label>
          <div className="row">
            <select id={`${id}-preset`} className="select" value={s.presetId} onChange={(e) => applyPreset(item.id, e.target.value)}>
              {!preset && <option value={s.presetId}>Custom</option>}
              {GROUPS.map((g) => (
                <optgroup key={g} label={g}>
                  {ENCODE_PRESETS.filter((p) => p.group === g).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
            {modified && preset && (
              <button className="btn ghost sm" onClick={() => applyPreset(item.id, s.presetId)} title={`Reset to “${preset.label}”`}>
                <RotateCcw size={12} /> Reset
              </button>
            )}
            {itemCount > 1 && (
              <button className="btn sm" onClick={() => applyToAll(item.id)} title="Copy these settings to every source (trim ranges are kept)">
                Apply to all
              </button>
            )}
          </div>
          <span className="es-preset-desc muted">{modified ? 'Modified' : preset?.description}</span>
        </div>
      </header>

      <div className="es-body">
        <div className="es-grid">
          {/* ------------------------------------------------ format & video */}
          <fieldset className="es-group">
            <legend>Format</legend>
            <Field label="Container" htmlFor={`${id}-container`}>
              <select id={`${id}-container`} className="select" value={s.container} onChange={(e) => set({ container: e.target.value as ContainerId })}>
                <optgroup label="Video">
                  {(['mp4', 'mov', 'mkv', 'webm', 'gif'] as ContainerId[]).map((c) => (
                    <option key={c} value={c}>
                      {CONTAINERS[c].label} (.{CONTAINERS[c].ext})
                    </option>
                  ))}
                </optgroup>
                <optgroup label="Audio">
                  {(['mp3', 'm4a', 'wav', 'flac', 'opus'] as ContainerId[]).map((c) => (
                    <option key={c} value={c}>
                      {CONTAINERS[c].label} (.{CONTAINERS[c].ext})
                    </option>
                  ))}
                </optgroup>
              </select>
            </Field>
            {container.supportsFaststart && (
              <CheckField label="Fast start (web streaming)" checked={s.faststart} onChange={(v) => set({ faststart: v })} hint="Moves the index to the front so playback starts before the download ends." />
            )}
          </fieldset>

          {!audioOnly && (
            <fieldset className="es-group es-video">
              <legend>Video</legend>
              {!isGif && (
                <Field label="Codec" htmlFor={`${id}-vcodec`}>
                  <select id={`${id}-vcodec`} className="select" value={s.videoCodec} onChange={(e) => set({ videoCodec: e.target.value as VideoCodecId })}>
                    {container.videoCodecs.map((c) => (
                      <option key={c} value={c}>
                        {VIDEO_CODECS[c].label}
                      </option>
                    ))}
                  </select>
                </Field>
              )}
              {s.videoCodec === 'copy' && (
                <p className="cf-hint">
                  The video stream is copied unchanged{probe?.videoCodec ? ` (${probe.videoCodec})` : ''}. Scaling and frame rate are not applied
                  {eff.videoCodec !== 'copy' ? `; ${probe?.videoCodec} can’t go into ${container.label}, so it will be re-encoded as ${VIDEO_CODECS[eff.videoCodec].label}` : ''}.
                </p>
              )}
              {s.videoCodec === 'vp9' && eff.videoCodec === 'av1' && <p className="cf-hint">This FFmpeg can’t encode VP9, so AV1 is used instead.</p>}
              {s.videoCodec === 'prores' && (
                <Field label="Profile" htmlFor={`${id}-prof`}>
                  <select id={`${id}-prof`} className="select" value={s.videoProfile ?? 'hq'} onChange={(e) => set({ videoProfile: e.target.value })}>
                    {PRORES_PROFILES.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </Field>
              )}
              {s.videoCodec === 'dnxhr' && (
                <Field label="Profile" htmlFor={`${id}-prof`}>
                  <select id={`${id}-prof`} className="select" value={s.videoProfile ?? 'hq'} onChange={(e) => set({ videoProfile: e.target.value })}>
                    {DNXHR_PROFILES.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </Field>
              )}
              {codecInfo.hw.length > 0 && (
                <Field label="Hardware acceleration" htmlFor={`${id}-hw`}>
                  <select id={`${id}-hw`} className="select" value={s.hwAccel} onChange={(e) => set({ hwAccel: e.target.value })}>
                    <option value="auto">Auto — {hw.some((e) => codecInfo.hw.includes(e)) ? hwEncoderLabel(codecInfo.hw.find((e) => hw.includes(e))!) : 'no GPU encoder, CPU'}</option>
                    <option value="none">Off — CPU ({codecInfo.cpu.find((e) => !encoders.length || encoders.includes(e)) ?? codecInfo.cpu[0]})</option>
                    {codecInfo.hw.map((e) => (
                      <option key={e} value={e} disabled={!hw.includes(e)}>
                        {hwEncoderLabel(e)}
                        {hw.includes(e) ? '' : ' — not available'}
                      </option>
                    ))}
                  </select>
                </Field>
              )}
              {codecInfo.tenBit && videoEncoding && <CheckField label="10-bit (Main10 / HDR-ready)" checked={!!s.tenBit} onChange={(v) => set({ tenBit: v })} />}

              {videoEncoding && codecInfo.rateControl && (
                <>
                  <div className="field">
                    <span className="label" id={`${id}-rc`}>
                      Rate control
                    </span>
                    <div className="cf-seg" role="radiogroup" aria-labelledby={`${id}-rc`}>
                      {RATE_MODES.map((m) => (
                        <button key={m.id} role="radio" aria-checked={s.rateControl === m.id} className={s.rateControl === m.id ? 'active' : ''} onClick={() => set({ rateControl: m.id })} title={m.title}>
                          {m.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  {s.rateControl === 'crf' && (
                    <SliderField
                      label={resolved.hardware ? 'Constant quality (CQ)' : 'CRF'}
                      min={0}
                      max={codecInfo.crfMax}
                      value={s.crf}
                      onChange={(v) => set({ crf: v })}
                      hint={codecInfo.crfMax === 51 ? 'Lower is better · 18–23 typical' : 'Lower is better · 24–36 typical'}
                    />
                  )}
                  {s.rateControl === 'quality' && (
                    <SliderField label="Quality" min={1} max={100} value={s.quality} onChange={(v) => set({ quality: v })} hint="Higher is better · 55–75 typical" />
                  )}
                  {s.rateControl === 'bitrate' && (
                    <Field label="Target bitrate" htmlFor={`${id}-br`}>
                      <div className="es-unit-row">
                        <input
                          id={`${id}-br`}
                          className="input cf-num"
                          type="number"
                          min={0.1}
                          max={500}
                          step={0.5}
                          value={Math.round(s.bitrateKbps / 100) / 10}
                          onChange={(e) => {
                            const v = Number(e.target.value);
                            if (v > 0) set({ bitrateKbps: Math.round(v * 1000) });
                          }}
                        />
                        <span className="es-unit">Mb/s</span>
                      </div>
                    </Field>
                  )}
                  {s.rateControl === 'bitrate' && codecSupportsTwoPass(s.videoCodec) && (
                    <CheckField
                      label="Two-pass encoding"
                      checked={s.twoPass && !resolved.hardware}
                      disabled={resolved.hardware}
                      onChange={(v) => set({ twoPass: v })}
                      hint={resolved.hardware ? 'Not available with hardware encoders.' : 'Better bitrate distribution; takes about twice as long.'}
                    />
                  )}
                  <Field label="Encoder speed" htmlFor={`${id}-speed`}>
                    <select id={`${id}-speed`} className="select" value={s.speedPreset} onChange={(e) => set({ speedPreset: e.target.value as SpeedPreset })} disabled={resolved.encoder.endsWith('_videotoolbox')}>
                      {SPEED_PRESETS.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                  </Field>
                </>
              )}

              {(videoEncoding || isGif) && (
                <>
                  {isGif ? (
                    <Field label="Width" htmlFor={`${id}-gw`}>
                      <select id={`${id}-gw`} className="select" value={s.width ?? 0} onChange={(e) => set({ width: Number(e.target.value) || undefined, height: undefined })}>
                        <option value={0}>Same as source</option>
                        {GIF_WIDTHS.map((w) => (
                          <option key={w} value={w}>
                            {w} px
                          </option>
                        ))}
                      </select>
                    </Field>
                  ) : (
                    <>
                      <Field label="Resolution" htmlFor={`${id}-res`}>
                        <select
                          id={`${id}-res`}
                          className="select"
                          value={resValue}
                          onChange={(e) => {
                            const v = e.target.value;
                            if (v === 'custom') {
                              setCustomRes(true);
                              if (!s.width || !s.height) set({ width: probe?.width ?? 1920, height: probe?.height ?? 1080 });
                              return;
                            }
                            setCustomRes(false);
                            if (v === 'source') set({ width: undefined, height: undefined });
                            else {
                              const [w, h] = v.split('x').map(Number);
                              set({ width: w, height: h });
                            }
                          }}
                        >
                          {RESOLUTIONS.map((r) => (
                            <option key={r.id} value={r.id}>
                              {r.label}
                            </option>
                          ))}
                        </select>
                      </Field>
                      {resValue === 'custom' && (
                        <div className="es-pair">
                          <NumberField label="Width" value={s.width} min={16} max={8192} onCommit={(v) => set({ width: v })} />
                          <span className="es-x" aria-hidden="true">
                            ×
                          </span>
                          <NumberField label="Height" value={s.height} min={16} max={8192} onCommit={(v) => set({ height: v })} />
                        </div>
                      )}
                      {s.width && s.height ? (
                        <>
                          <Field label="Scaling" htmlFor={`${id}-scale`}>
                            <select id={`${id}-scale`} className="select" value={s.scaleMode} onChange={(e) => set({ scaleMode: e.target.value as ScaleMode })}>
                              {SCALE_MODES.map((m) => (
                                <option key={m.id} value={m.id}>
                                  {m.label}
                                </option>
                              ))}
                            </select>
                          </Field>
                          {s.scaleMode === 'fit' && <CheckField label="Never enlarge" checked={!!s.noUpscale} onChange={(v) => set({ noUpscale: v })} />}
                        </>
                      ) : null}
                    </>
                  )}
                  <Field label="Frame rate" htmlFor={`${id}-fps`}>
                    <select id={`${id}-fps`} className="select" value={s.fps ?? 0} onChange={(e) => set({ fps: Number(e.target.value) || undefined })}>
                      {!isGif && <option value={0}>Same as source{probe?.fps ? ` (${Math.round(probe.fps * 100) / 100})` : ''}</option>}
                      {(isGif ? GIF_FPS : FPS).map((f) => (
                        <option key={f} value={f}>
                          {f} fps
                        </option>
                      ))}
                    </select>
                  </Field>
                </>
              )}
            </fieldset>
          )}

          {/* ---------------------------------------------------------- audio */}
          {!isGif && (
            <fieldset className="es-group">
              <legend>Audio</legend>
              {probe && !probe.hasAudio ? (
                <p className="cf-hint">This source has no audio stream.</p>
              ) : (
                <>
                  <Field label="Codec" htmlFor={`${id}-acodec`}>
                    <select id={`${id}-acodec`} className="select" value={s.audioCodec} onChange={(e) => set({ audioCodec: e.target.value as AudioCodecId })} disabled={s.removeAudio}>
                      {container.audioCodecs.map((c) => (
                        <option key={c} value={c}>
                          {AUDIO_CODECS[c].label}
                        </option>
                      ))}
                    </select>
                  </Field>
                  {!s.removeAudio && AUDIO_CODECS[eff.audioCodec]?.lossy && (
                    <Field label="Bitrate" htmlFor={`${id}-abr`}>
                      <select id={`${id}-abr`} className="select" value={s.audioBitrateKbps} onChange={(e) => set({ audioBitrateKbps: Number(e.target.value) })}>
                        {AUDIO_BITRATES.map((b) => (
                          <option key={b} value={b}>
                            {b} kb/s
                          </option>
                        ))}
                      </select>
                    </Field>
                  )}
                  {!s.removeAudio && eff.audioCodec !== 'copy' && eff.audioCodec !== 'none' && (
                    <div className="es-pair">
                      <Field label="Sample rate" htmlFor={`${id}-sr`}>
                        <select id={`${id}-sr`} className="select" value={s.sampleRate ?? 0} onChange={(e) => set({ sampleRate: Number(e.target.value) || undefined })} disabled={eff.audioCodec === 'opus'}>
                          <option value={0}>{eff.audioCodec === 'opus' ? '48 kHz (Opus)' : 'Same as source'}</option>
                          {SAMPLE_RATES.map((r) => (
                            <option key={r} value={r}>
                              {r / 1000} kHz
                            </option>
                          ))}
                        </select>
                      </Field>
                      <Field label="Channels" htmlFor={`${id}-ch`}>
                        <select id={`${id}-ch`} className="select" value={s.channels ?? 0} onChange={(e) => set({ channels: Number(e.target.value) || undefined })}>
                          <option value={0}>Same as source</option>
                          {CHANNELS.map((c) => (
                            <option key={c.v} value={c.v}>
                              {c.label}
                            </option>
                          ))}
                        </select>
                      </Field>
                    </div>
                  )}
                  {!audioOnly && <CheckField label="Remove audio" checked={s.removeAudio} onChange={(v) => set({ removeAudio: v })} />}
                  {s.audioCodec === 'copy' && eff.audioCodec !== 'copy' && probe?.audioCodec && (
                    <p className="cf-hint">
                      {probe.audioCodec} can’t be copied into {container.label}; it will be encoded as {AUDIO_CODECS[eff.audioCodec].label}.
                    </p>
                  )}
                </>
              )}
            </fieldset>
          )}

          {/* ---------------------------------------------------------- trim */}
          <fieldset className="es-group">
            <legend>Trim</legend>
            <div className="es-pair">
              <ClockField label="In" value={s.trimStart} placeholder="0:00" onCommit={(v) => set({ trimStart: v })} />
              <ClockField label="Out" value={s.trimEnd} placeholder={probe?.duration ? formatClock(probe.duration) : 'end'} onCommit={(v) => set({ trimEnd: v })} />
            </div>
            <div className="es-trim-foot">
              <Scissors size={12} />
              <span className="cf-num">{duration ? `Output ${formatDuration(duration)}` : '—'}</span>
              <div className="spacer" />
              {(s.trimStart != null || s.trimEnd != null) && (
                <button className="btn ghost sm" onClick={() => set({ trimStart: undefined, trimEnd: undefined })}>
                  Clear
                </button>
              )}
            </div>
            {s.trimStart != null && s.trimEnd != null && s.trimEnd <= s.trimStart && <p className="cf-hint warn">Out must be after In.</p>}
          </fieldset>

          {/* -------------------------------------------------------- output */}
          <fieldset className="es-group es-output">
            <legend>Output</legend>
            <OutputField item={item} onCommit={(p) => setOutput(item.id, p)} />
            <Field label="Extra ffmpeg arguments" htmlFor={`${id}-extra`}>
              <ExtraArgs id={`${id}-extra`} value={s.extraArgs} onCommit={(v) => set({ extraArgs: v })} />
            </Field>
          </fieldset>
        </div>
      </div>

      <footer className="es-summary">
        <div className="es-chips">
          {!audioOnly && (
            <span className={`badge ${resolved.hardware ? 'accent' : ''}`} title={resolved.encoder}>
              {resolved.hardware ? <Zap size={11} /> : <Cpu size={11} />}
              &nbsp;{resolved.hardware ? hwEncoderLabel(resolved.encoder) : resolved.encoder || 'no video'}
            </span>
          )}
          {resolved.fellBack && eff.hwAccel !== 'none' && videoEncoding && (
            <span className="badge warn" title="The selected hardware encoder isn’t available on this machine">
              <TriangleAlert size={11} />
              &nbsp;GPU unavailable, using CPU
            </span>
          )}
          <span className="es-chip-text">{desc.video}</span>
          <span className="es-chip-text">{desc.audio}</span>
          {desc.twoPass && <span className="badge">2-pass</span>}
          <div className="spacer" />
          <span className="es-chip-text cf-num">{duration ? formatDuration(duration) : ''}</span>
          <span className="es-chip-text cf-num" title="Estimated output size">
            {size != null ? `≈ ${formatBytes(size)}` : 'Size depends on content'}
          </span>
        </div>
        <CommandPreview item={item} />
      </footer>
    </div>
  );
}

/* ================================================================ parts */

function Field({ label, htmlFor, children }: { label: string; htmlFor: string; children: ReactNode }) {
  return (
    <div className="field">
      <label htmlFor={htmlFor}>{label}</label>
      {children}
    </div>
  );
}

function CheckField({ label, checked, onChange, disabled, hint }: { label: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; hint?: string }) {
  return (
    <div className="es-check">
      <label className={`cf-check ${disabled ? 'disabled' : ''}`}>
        <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
        <span>{label}</span>
      </label>
      {hint && <span className="cf-hint">{hint}</span>}
    </div>
  );
}

function SliderField({ label, min, max, value, onChange, hint }: { label: string; min: number; max: number; value: number; onChange: (v: number) => void; hint?: string }) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className="es-slider">
        <input id={id} type="range" min={min} max={max} step={1} value={value} onChange={(e) => onChange(Number(e.target.value))} />
        <input
          className="input cf-num es-slider-num"
          type="number"
          min={min}
          max={max}
          value={value}
          aria-label={`${label} value`}
          onChange={(e) => {
            const v = Number(e.target.value);
            if (Number.isFinite(v)) onChange(Math.min(max, Math.max(min, Math.round(v))));
          }}
        />
      </div>
      {hint && <span className="cf-hint">{hint}</span>}
    </div>
  );
}

function NumberField({ label, value, min, max, onCommit }: { label: string; value?: number; min: number; max: number; onCommit: (v: number) => void }) {
  const id = useId();
  const [text, setText] = useState(String(value ?? ''));
  useEffect(() => setText(String(value ?? '')), [value]);
  const commit = () => {
    const v = Math.round(Number(text));
    if (Number.isFinite(v) && v >= min && v <= max) onCommit(Math.max(2, Math.round(v / 2) * 2));
    else setText(String(value ?? ''));
  };
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input id={id} className="input cf-num" inputMode="numeric" value={text} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && commit()} />
    </div>
  );
}

function ClockField({ label, value, placeholder, onCommit }: { label: string; value?: number; placeholder: string; onCommit: (v: number | undefined) => void }) {
  const id = useId();
  const [text, setText] = useState(formatClock(value));
  const [bad, setBad] = useState(false);
  useEffect(() => {
    setText(formatClock(value));
    setBad(false);
  }, [value]);
  const commit = () => {
    const v = parseClock(text);
    if (v === null) {
      setBad(true);
      return;
    }
    setBad(false);
    if (v !== value) onCommit(v);
  };
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        className={`input cf-num ${bad ? 'invalid' : ''}`}
        value={text}
        placeholder={placeholder}
        aria-invalid={bad}
        title="h:mm:ss.ms, m:ss or seconds"
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && commit()}
        spellCheck={false}
      />
    </div>
  );
}

function ExtraArgs({ id, value, onCommit }: { id: string; value: string; onCommit: (v: string) => void }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <input
      id={id}
      className="input cf-mono"
      value={text}
      placeholder="e.g. -metadata title=&quot;My film&quot;"
      onChange={(e) => setText(e.target.value)}
      onBlur={() => text !== value && onCommit(text)}
      onKeyDown={(e) => e.key === 'Enter' && text !== value && onCommit(text)}
      spellCheck={false}
    />
  );
}

function OutputField({ item, onCommit }: { item: EncodeItem; onCommit: (path: string) => void }) {
  const id = useId();
  const [text, setText] = useState(item.output);
  useEffect(() => setText(item.output), [item.output]);
  const browse = async () => {
    const ext = outputExtension(item.settings);
    const path = await window.api.saveFile({
      title: 'Save encoded file as',
      defaultPath: item.output || undefined,
      filters: [{ name: CONTAINERS[item.settings.container].label, extensions: [ext] }],
    });
    if (path) onCommit(path);
  };
  return (
    <div className="field">
      <label htmlFor={id}>File</label>
      <div className="row">
        <input
          id={id}
          className="input es-out"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => text !== item.output && onCommit(text)}
          onKeyDown={(e) => e.key === 'Enter' && text !== item.output && onCommit(text)}
          spellCheck={false}
          title={item.output}
        />
        <button className="btn sm" onClick={() => void browse()}>
          <FolderOpen size={13} /> Browse…
        </button>
      </div>
      {item.outputCustom && <span className="cf-hint">Custom path — an existing file at this path will be replaced.</span>}
    </div>
  );
}

function CommandPreview({ item }: { item: EncodeItem }) {
  const ffmpeg = useApp((s) => s.ffmpeg);
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const text = useMemo(() => {
    if (!open) return '';
    const passes = buildEncodePasses(item.path, item.output || 'output', item.settings, item.probe, ffmpeg?.encoders ?? [], ffmpeg?.hwEncoders ?? [], {
      passLogId: 'preview',
      ffmpegMajor: ffMajor(ffmpeg),
    });
    return passes
      .map((a) => commandPreview(['-hide_banner', '-y', ...a.map((x) => x.replace(/@@passlog:[A-Za-z0-9_-]+@@/g, 'ffmpeg2pass'))], window.api.platform, 'ffmpeg'))
      .join('\n\n');
  }, [open, item.path, item.output, item.settings, item.probe, ffmpeg]);

  return (
    <div className={`es-cmd ${open ? 'open' : ''}`}>
      <div className="es-cmd-head">
        <button className="es-cmd-toggle" onClick={() => setOpen(!open)} aria-expanded={open}>
          {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          <SquareTerminal size={13} /> FFmpeg command
        </button>
        <div className="spacer" />
        {open && (
          <button
            className="btn ghost sm"
            onClick={() => {
              void navigator.clipboard.writeText(text).then(() => {
                setCopied(true);
                setTimeout(() => setCopied(false), 1400);
              });
            }}
          >
            {copied ? <CheckIcon size={12} /> : <Copy size={12} />} {copied ? 'Copied' : 'Copy'}
          </button>
        )}
      </div>
      {open && (
        <pre className="es-cmd-text" aria-label="FFmpeg command">
          {text}
        </pre>
      )}
    </div>
  );
}
