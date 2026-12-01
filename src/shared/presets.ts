/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
/**
 * Encoder / converter presets → ffmpeg argument lists. Pure TS (no Node, no DOM).
 *
 * Used by the Encoder and Converter pages (arguments + command preview), by the timeline export (the lead calls
 * `buildVideoCodecArgs` / `buildAudioCodecArgs` / `buildContainerArgs` for the output stage) and by unit tests.
 * Every recipe comes from the tested tables in docs/research/ffmpeg-engine.md §1–§3 (ffmpeg 9.0.2).
 *
 * Two-pass encoding is two sequential jobs (see `buildEncodePasses`). Both passes reference the same pass-log
 * placeholder `@@passlog:<id>@@`; the main process replaces it with a unique temp path, deletes the stats files when
 * pass 2 ends, and cancels pass 2 when pass 1 fails or is canceled.
 */
import type { ProbeResult, Seconds } from './types';

/* ================================================================== types */

export type ContainerId = 'mp4' | 'mov' | 'mkv' | 'webm' | 'gif' | 'mp3' | 'm4a' | 'wav' | 'flac' | 'opus';
export type VideoCodecId = 'h264' | 'hevc' | 'av1' | 'vp9' | 'prores' | 'dnxhr' | 'gif' | 'copy' | 'none';
export type AudioCodecId = 'aac' | 'mp3' | 'opus' | 'flac' | 'alac' | 'pcm16' | 'pcm24' | 'copy' | 'none';
/** crf = constant rate factor in the codec's native scale; bitrate = average kb/s; quality = 1..100 (higher = better). */
export type RateControl = 'crf' | 'bitrate' | 'quality';
/** fit = inside the box, keep aspect, no bars · letterbox = fit + black bars to the exact size · fill = cover + crop · stretch = exact size. */
export type ScaleMode = 'fit' | 'letterbox' | 'fill' | 'stretch';
export type SpeedPreset = 'ultrafast' | 'superfast' | 'veryfast' | 'faster' | 'fast' | 'medium' | 'slow' | 'slower' | 'veryslow';
/** 'auto' = best detected hardware encoder for the codec, else CPU · 'none' = CPU · or a specific encoder name. */
export type HwAccel = 'auto' | 'none' | (string & {});

export interface EncodeSettings {
  presetId: string;
  container: ContainerId;
  videoCodec: VideoCodecId;
  /** ProRes: proxy | lt | standard | hq | 4444 | 4444xq. DNxHR: lb | sq | hq | hqx | 444. */
  videoProfile?: string;
  /** 10-bit output for HEVC / AV1. */
  tenBit?: boolean;
  hwAccel: HwAccel;
  rateControl: RateControl;
  /** CRF in the codec's native scale (H.264/HEVC 0–51, AV1/VP9 0–63). */
  crf: number;
  /** 1–100, higher is better. Used when rateControl = 'quality'. */
  quality: number;
  bitrateKbps: number;
  /** Two-pass (bitrate mode, CPU encoders only). */
  twoPass: boolean;
  speedPreset: SpeedPreset;
  width?: number;
  height?: number;
  scaleMode: ScaleMode;
  /** Never enlarge the source (fit mode). */
  noUpscale?: boolean;
  fps?: number;
  audioCodec: AudioCodecId;
  audioBitrateKbps: number;
  /** undefined = keep the source rate. */
  sampleRate?: number;
  /** undefined = keep the source channel count. */
  channels?: number;
  trimStart?: Seconds;
  trimEnd?: Seconds;
  removeAudio: boolean;
  /** -movflags +faststart for MP4 / MOV / M4A. */
  faststart: boolean;
  /** Extra ffmpeg output arguments, shell-like quoting allowed. */
  extraArgs: string;
}

export interface ContainerInfo {
  id: ContainerId;
  label: string;
  ext: string;
  kind: 'video' | 'audio' | 'image';
  videoCodecs: VideoCodecId[];
  audioCodecs: AudioCodecId[];
  supportsFaststart: boolean;
}

export interface VideoCodecInfo {
  id: VideoCodecId;
  label: string;
  /** CPU encoders in order of preference. */
  cpu: string[];
  /** Hardware encoders in order of preference. */
  hw: string[];
  /** Supports CRF / bitrate / quality rate control. */
  rateControl: boolean;
  crfMax: number;
  defaultCrf: number;
  tenBit: boolean;
}

export interface AudioCodecInfo {
  id: AudioCodecId;
  label: string;
  encoders: string[];
  lossy: boolean;
}

export interface EncodePreset {
  id: string;
  label: string;
  group: 'Delivery' | 'Hardware accelerated' | 'Editing & mastering' | 'Web & social' | 'Audio' | 'Utility';
  description: string;
  settings: EncodeSettings;
}

/* ============================================================== tables */

export const CONTAINERS: Record<ContainerId, ContainerInfo> = {
  mp4: { id: 'mp4', label: 'MP4', ext: 'mp4', kind: 'video', videoCodecs: ['h264', 'hevc', 'av1', 'copy'], audioCodecs: ['aac', 'mp3', 'opus', 'alac', 'copy', 'none'], supportsFaststart: true },
  mov: { id: 'mov', label: 'QuickTime MOV', ext: 'mov', kind: 'video', videoCodecs: ['h264', 'hevc', 'prores', 'dnxhr', 'copy'], audioCodecs: ['aac', 'pcm16', 'pcm24', 'alac', 'copy', 'none'], supportsFaststart: true },
  mkv: { id: 'mkv', label: 'Matroska MKV', ext: 'mkv', kind: 'video', videoCodecs: ['h264', 'hevc', 'av1', 'vp9', 'prores', 'copy'], audioCodecs: ['aac', 'opus', 'flac', 'mp3', 'pcm16', 'pcm24', 'copy', 'none'], supportsFaststart: false },
  webm: { id: 'webm', label: 'WebM', ext: 'webm', kind: 'video', videoCodecs: ['vp9', 'av1', 'copy'], audioCodecs: ['opus', 'copy', 'none'], supportsFaststart: false },
  gif: { id: 'gif', label: 'Animated GIF', ext: 'gif', kind: 'image', videoCodecs: ['gif'], audioCodecs: ['none'], supportsFaststart: false },
  mp3: { id: 'mp3', label: 'MP3', ext: 'mp3', kind: 'audio', videoCodecs: ['none'], audioCodecs: ['mp3'], supportsFaststart: false },
  m4a: { id: 'm4a', label: 'M4A', ext: 'm4a', kind: 'audio', videoCodecs: ['none'], audioCodecs: ['aac', 'alac', 'copy'], supportsFaststart: true },
  wav: { id: 'wav', label: 'WAV', ext: 'wav', kind: 'audio', videoCodecs: ['none'], audioCodecs: ['pcm16', 'pcm24'], supportsFaststart: false },
  flac: { id: 'flac', label: 'FLAC', ext: 'flac', kind: 'audio', videoCodecs: ['none'], audioCodecs: ['flac'], supportsFaststart: false },
  opus: { id: 'opus', label: 'Opus', ext: 'opus', kind: 'audio', videoCodecs: ['none'], audioCodecs: ['opus'], supportsFaststart: false },
};

export const VIDEO_CODECS: Record<VideoCodecId, VideoCodecInfo> = {
  h264: { id: 'h264', label: 'H.264 / AVC', cpu: ['libx264'], hw: ['h264_videotoolbox', 'h264_nvenc', 'h264_qsv', 'h264_amf'], rateControl: true, crfMax: 51, defaultCrf: 20, tenBit: false },
  hevc: { id: 'hevc', label: 'H.265 / HEVC', cpu: ['libx265'], hw: ['hevc_videotoolbox', 'hevc_nvenc', 'hevc_qsv', 'hevc_amf'], rateControl: true, crfMax: 51, defaultCrf: 24, tenBit: true },
  av1: { id: 'av1', label: 'AV1', cpu: ['libsvtav1', 'libaom-av1'], hw: ['av1_nvenc', 'av1_qsv', 'av1_amf'], rateControl: true, crfMax: 63, defaultCrf: 32, tenBit: true },
  vp9: { id: 'vp9', label: 'VP9', cpu: ['libvpx-vp9'], hw: [], rateControl: true, crfMax: 63, defaultCrf: 32, tenBit: false },
  prores: { id: 'prores', label: 'Apple ProRes', cpu: ['prores_ks', 'prores'], hw: ['prores_videotoolbox'], rateControl: false, crfMax: 0, defaultCrf: 0, tenBit: false },
  dnxhr: { id: 'dnxhr', label: 'Avid DNxHR', cpu: ['dnxhd'], hw: [], rateControl: false, crfMax: 0, defaultCrf: 0, tenBit: false },
  gif: { id: 'gif', label: 'GIF', cpu: ['gif'], hw: [], rateControl: false, crfMax: 0, defaultCrf: 0, tenBit: false },
  copy: { id: 'copy', label: 'Copy (no re-encode)', cpu: [], hw: [], rateControl: false, crfMax: 0, defaultCrf: 0, tenBit: false },
  none: { id: 'none', label: 'No video', cpu: [], hw: [], rateControl: false, crfMax: 0, defaultCrf: 0, tenBit: false },
};

export const AUDIO_CODECS: Record<AudioCodecId, AudioCodecInfo> = {
  aac: { id: 'aac', label: 'AAC', encoders: ['aac', 'aac_at'], lossy: true },
  mp3: { id: 'mp3', label: 'MP3', encoders: ['libmp3lame', 'mp3_mf'], lossy: true },
  opus: { id: 'opus', label: 'Opus', encoders: ['libopus', 'opus'], lossy: true },
  flac: { id: 'flac', label: 'FLAC (lossless)', encoders: ['flac'], lossy: false },
  alac: { id: 'alac', label: 'Apple Lossless', encoders: ['alac'], lossy: false },
  pcm16: { id: 'pcm16', label: 'PCM 16-bit', encoders: ['pcm_s16le'], lossy: false },
  pcm24: { id: 'pcm24', label: 'PCM 24-bit', encoders: ['pcm_s24le'], lossy: false },
  copy: { id: 'copy', label: 'Copy (no re-encode)', encoders: [], lossy: false },
  none: { id: 'none', label: 'No audio', encoders: [], lossy: false },
};

export const PRORES_PROFILES = [
  { id: 'proxy', label: 'ProRes 422 Proxy', ks: 0, vt: 'proxy' },
  { id: 'lt', label: 'ProRes 422 LT', ks: 1, vt: 'lt' },
  { id: 'standard', label: 'ProRes 422', ks: 2, vt: 'standard' },
  { id: 'hq', label: 'ProRes 422 HQ', ks: 3, vt: 'hq' },
  { id: '4444', label: 'ProRes 4444', ks: 4, vt: '4444' },
  { id: '4444xq', label: 'ProRes 4444 XQ', ks: 5, vt: 'xq' },
] as const;

export const DNXHR_PROFILES = [
  { id: 'lb', label: 'DNxHR LB (8-bit 4:2:2)', profile: 'dnxhr_lb', pixFmt: 'yuv422p' },
  { id: 'sq', label: 'DNxHR SQ (8-bit 4:2:2)', profile: 'dnxhr_sq', pixFmt: 'yuv422p' },
  { id: 'hq', label: 'DNxHR HQ (8-bit 4:2:2)', profile: 'dnxhr_hq', pixFmt: 'yuv422p' },
  { id: 'hqx', label: 'DNxHR HQX (10-bit 4:2:2)', profile: 'dnxhr_hqx', pixFmt: 'yuv422p10le' },
  { id: '444', label: 'DNxHR 444 (10-bit 4:4:4)', profile: 'dnxhr_444', pixFmt: 'yuv444p10le' },
] as const;

export const SPEED_PRESETS: { id: SpeedPreset; label: string }[] = [
  { id: 'ultrafast', label: 'Ultrafast' },
  { id: 'superfast', label: 'Superfast' },
  { id: 'veryfast', label: 'Very fast' },
  { id: 'faster', label: 'Faster' },
  { id: 'fast', label: 'Fast' },
  { id: 'medium', label: 'Medium' },
  { id: 'slow', label: 'Slow' },
  { id: 'slower', label: 'Slower' },
  { id: 'veryslow', label: 'Very slow' },
];

/** Every hardware encoder the app knows how to drive (used by the main-process detection). */
export const HW_ENCODER_CANDIDATES = [
  'h264_videotoolbox',
  'hevc_videotoolbox',
  'prores_videotoolbox',
  'h264_nvenc',
  'hevc_nvenc',
  'av1_nvenc',
  'h264_qsv',
  'hevc_qsv',
  'av1_qsv',
  'h264_amf',
  'hevc_amf',
  'av1_amf',
] as const;

const HW_VENDOR: Record<string, string> = {
  videotoolbox: 'Apple VideoToolbox',
  nvenc: 'NVIDIA NVENC',
  qsv: 'Intel Quick Sync',
  amf: 'AMD AMF',
};
const HW_CODEC: Record<string, string> = { h264: 'H.264', hevc: 'HEVC', av1: 'AV1', prores: 'ProRes' };

/** "h264_videotoolbox" → "Apple VideoToolbox · H.264". Non-hardware names are returned unchanged. */
export function hwEncoderLabel(encoder: string): string {
  const [codec, vendor] = encoder.split('_');
  if (!vendor || !HW_VENDOR[vendor]) return encoder;
  return `${HW_VENDOR[vendor]} · ${HW_CODEC[codec] ?? codec.toUpperCase()}`;
}

export function isHardwareEncoder(encoder: string): boolean {
  return /_(videotoolbox|nvenc|qsv|amf|mf|vaapi)$/.test(encoder);
}

/** CPU encoders that support -pass 1/2 (x265 via -x265-params). */
const TWO_PASS_ENCODERS = new Set(['libx264', 'libx265', 'libsvtav1', 'libvpx-vp9', 'libaom-av1']);

/* ============================================================== presets */

export function defaultEncodeSettings(): EncodeSettings {
  return {
    presetId: 'h264',
    container: 'mp4',
    videoCodec: 'h264',
    hwAccel: 'none',
    rateControl: 'crf',
    crf: 20,
    quality: 65,
    bitrateKbps: 8000,
    twoPass: false,
    speedPreset: 'medium',
    scaleMode: 'fit',
    audioCodec: 'aac',
    audioBitrateKbps: 192,
    removeAudio: false,
    faststart: true,
    extraArgs: '',
  };
}

function preset(id: string, label: string, group: EncodePreset['group'], description: string, patch: Partial<EncodeSettings>): EncodePreset {
  return { id, label, group, description, settings: { ...defaultEncodeSettings(), ...patch, presetId: id } };
}

export const ENCODE_PRESETS: EncodePreset[] = [
  preset('h264', 'H.264 · High quality', 'Delivery', 'MP4, x264 CRF 20, AAC 192 kb/s. Plays everywhere.', {}),
  preset('h264-master', 'H.264 · Near-lossless master', 'Delivery', 'MP4, x264 CRF 16 slow, AAC 320 kb/s.', { crf: 16, speedPreset: 'slow', audioBitrateKbps: 320 }),
  preset('h264-1080p', 'H.264 · 1080p', 'Delivery', 'Fit inside 1920×1080, CRF 20.', { width: 1920, height: 1080, noUpscale: true }),
  preset('h264-720p', 'H.264 · 720p small', 'Delivery', 'Fit inside 1280×720, CRF 23, AAC 128 kb/s.', { width: 1280, height: 720, noUpscale: true, crf: 23, audioBitrateKbps: 128 }),
  preset('hevc', 'H.265 / HEVC · High quality', 'Delivery', 'MP4, x265 CRF 24 (tagged hvc1 for Apple players).', { videoCodec: 'hevc', crf: 24 }),
  preset('hevc-10bit', 'H.265 · 10-bit (HDR-ready)', 'Delivery', 'MP4, x265 Main10 CRF 22.', { videoCodec: 'hevc', crf: 22, tenBit: true }),
  preset('av1', 'AV1 · SVT-AV1', 'Delivery', 'MP4, SVT-AV1 CRF 32 10-bit, Opus 128 kb/s. Small files, slow encode.', { videoCodec: 'av1', crf: 32, tenBit: true, audioCodec: 'opus', audioBitrateKbps: 128 }),
  preset('h264-hw', 'H.264 · Hardware (fast)', 'Hardware accelerated', 'Best detected GPU encoder (VideoToolbox, NVENC, Quick Sync, AMF); falls back to x264.', { hwAccel: 'auto' }),
  preset('hevc-hw', 'H.265 · Hardware (fast)', 'Hardware accelerated', 'GPU HEVC encoder, tagged hvc1; falls back to x265.', { videoCodec: 'hevc', crf: 24, hwAccel: 'auto' }),
  preset('av1-hw', 'AV1 · Hardware (RTX 40 / Arc / RX 7000)', 'Hardware accelerated', 'GPU AV1 encoder; falls back to SVT-AV1.', { videoCodec: 'av1', crf: 32, hwAccel: 'auto' }),
  preset('prores-proxy', 'ProRes 422 Proxy', 'Editing & mastering', 'MOV, light editing proxy, PCM audio.', { container: 'mov', videoCodec: 'prores', videoProfile: 'proxy', audioCodec: 'pcm16', faststart: false }),
  preset('prores-422', 'ProRes 422', 'Editing & mastering', 'MOV, prores_ks profile 2, 10-bit 4:2:2, PCM 16-bit.', { container: 'mov', videoCodec: 'prores', videoProfile: 'standard', audioCodec: 'pcm16', faststart: false }),
  preset('prores-422hq', 'ProRes 422 HQ', 'Editing & mastering', 'MOV, prores_ks profile 3, PCM 24-bit.', { container: 'mov', videoCodec: 'prores', videoProfile: 'hq', audioCodec: 'pcm24', faststart: false }),
  preset('prores-4444', 'ProRes 4444 (alpha)', 'Editing & mastering', 'MOV, 4:4:4 with alpha channel, PCM 24-bit.', { container: 'mov', videoCodec: 'prores', videoProfile: '4444', audioCodec: 'pcm24', faststart: false }),
  preset('dnxhr-hq', 'DNxHR HQ', 'Editing & mastering', 'MOV, 8-bit 4:2:2, PCM 16-bit.', { container: 'mov', videoCodec: 'dnxhr', videoProfile: 'hq', audioCodec: 'pcm16', faststart: false }),
  preset('dnxhr-sq', 'DNxHR SQ', 'Editing & mastering', 'MOV, 8-bit 4:2:2 standard quality, PCM 16-bit.', { container: 'mov', videoCodec: 'dnxhr', videoProfile: 'sq', audioCodec: 'pcm16', faststart: false }),
  preset('vp9', 'VP9 · WebM', 'Web & social', 'WebM, VP9 CRF 32, Opus 128 kb/s.', { container: 'webm', videoCodec: 'vp9', crf: 32, audioCodec: 'opus', audioBitrateKbps: 128, faststart: false }),
  preset('youtube-1080p', 'YouTube · 1080p', 'Web & social', 'H.264 High, 12 Mb/s VBR, AAC 320 kb/s.', { rateControl: 'bitrate', bitrateKbps: 12000, width: 1920, height: 1080, noUpscale: true, audioBitrateKbps: 320, sampleRate: 48000 }),
  preset('social-vertical', 'Social · Vertical 1080×1920', 'Web & social', 'Fill 1080×1920 (crops), H.264 CRF 21.', { width: 1080, height: 1920, scaleMode: 'fill', crf: 21 }),
  preset('gif', 'Animated GIF', 'Web & social', '12 fps, 480 px wide, single-pass palette.', { container: 'gif', videoCodec: 'gif', audioCodec: 'none', fps: 12, width: 480, faststart: false }),
  preset('mp3', 'MP3 · 320 kb/s', 'Audio', 'LAME CBR 320 kb/s.', { container: 'mp3', videoCodec: 'none', audioCodec: 'mp3', audioBitrateKbps: 320, faststart: false }),
  preset('aac', 'AAC · M4A 256 kb/s', 'Audio', 'AAC in an M4A file.', { container: 'm4a', videoCodec: 'none', audioCodec: 'aac', audioBitrateKbps: 256 }),
  preset('wav', 'WAV · PCM 16-bit', 'Audio', 'Uncompressed WAV.', { container: 'wav', videoCodec: 'none', audioCodec: 'pcm16', faststart: false }),
  preset('flac', 'FLAC · Lossless', 'Audio', 'Lossless compression level 5.', { container: 'flac', videoCodec: 'none', audioCodec: 'flac', faststart: false }),
  preset('opus', 'Opus · 128 kb/s', 'Audio', 'Opus VBR in an .opus file.', { container: 'opus', videoCodec: 'none', audioCodec: 'opus', audioBitrateKbps: 128, faststart: false }),
  preset('remux', 'Remux (copy streams)', 'Utility', 'Change the container without re-encoding. Incompatible streams are transcoded.', { videoCodec: 'copy', audioCodec: 'copy' }),
];

export function getPreset(id: string): EncodePreset | undefined {
  return ENCODE_PRESETS.find((p) => p.id === id);
}

/** A fresh copy of a preset's settings (default H.264 when the id is unknown). */
export function presetSettings(id: string): EncodeSettings {
  const p = getPreset(id) ?? ENCODE_PRESETS[0];
  return { ...p.settings };
}

/* ======================================================= compatibility */

const MP4_VIDEO = new Set(['h264', 'hevc', 'av1', 'mpeg4', 'vp9']);
const MOV_VIDEO = new Set(['h264', 'hevc', 'prores', 'dnxhd', 'mjpeg', 'mpeg4', 'png', 'qtrle']);
const WEBM_VIDEO = new Set(['vp8', 'vp9', 'av1']);
const MP4_AUDIO = new Set(['aac', 'mp3', 'alac', 'opus']);
const MOV_AUDIO = new Set(['aac', 'mp3', 'alac', 'ac3', 'eac3', 'pcm_s16le', 'pcm_s24le', 'pcm_s32le', 'pcm_f32le', 'pcm_s16be', 'pcm_s24be']);

/** Can a source video stream of `codec` be stream-copied into `container`? */
export function videoCopyCompatible(container: ContainerId, codec: string | undefined): boolean {
  if (!codec) return false;
  switch (container) {
    case 'mp4':
      return MP4_VIDEO.has(codec);
    case 'mov':
      return MOV_VIDEO.has(codec);
    case 'mkv':
      return true;
    case 'webm':
      return WEBM_VIDEO.has(codec);
    default:
      return false;
  }
}

/** Can a source audio stream of `codec` be stream-copied into `container`? */
export function audioCopyCompatible(container: ContainerId, codec: string | undefined): boolean {
  if (!codec) return false;
  switch (container) {
    case 'mp4':
      return MP4_AUDIO.has(codec);
    case 'mov':
      return MOV_AUDIO.has(codec);
    case 'm4a':
      return codec === 'aac' || codec === 'alac';
    case 'mkv':
      return true;
    case 'webm':
      return codec === 'opus' || codec === 'vorbis';
    case 'mp3':
      return codec === 'mp3';
    case 'wav':
      return codec.startsWith('pcm_');
    case 'flac':
      return codec === 'flac';
    case 'opus':
      return codec === 'opus';
    default:
      return false;
  }
}

/** Codec used when a 'copy' stream cannot go into the container. */
function fallbackVideoCodec(container: ContainerId): VideoCodecId {
  return container === 'webm' ? 'vp9' : 'h264';
}
function fallbackAudioCodec(container: ContainerId): AudioCodecId {
  switch (container) {
    case 'webm':
    case 'opus':
      return 'opus';
    case 'mp3':
      return 'mp3';
    case 'wav':
      return 'pcm16';
    case 'flac':
      return 'flac';
    case 'mov':
      return 'aac';
    default:
      return 'aac';
  }
}

/* ===================================================== encoder choice */

export interface ResolvedEncoder {
  /** ffmpeg encoder name, e.g. libx264, h264_videotoolbox, copy. Empty when the output has no video. */
  encoder: string;
  hardware: boolean;
  /** True when the requested hardware encoder was not available and the CPU encoder is used instead. */
  fellBack: boolean;
}

const has = (list: string[], name: string) => list.length === 0 || list.includes(name);

/**
 * Pick the ffmpeg encoder for a codec.
 * `availableEncoders` = names compiled into ffmpeg (empty = unknown, assume CPU encoders exist);
 * `hwEncoders` = hardware encoders that passed a real test encode.
 */
export function resolveVideoEncoder(
  codec: VideoCodecId,
  hwAccel: HwAccel,
  availableEncoders: string[],
  hwEncoders: string[],
): ResolvedEncoder {
  if (codec === 'none') return { encoder: '', hardware: false, fellBack: false };
  if (codec === 'copy') return { encoder: 'copy', hardware: false, fellBack: false };
  const info = VIDEO_CODECS[codec];
  const hwOk = info.hw.filter((e) => hwEncoders.includes(e));
  const cpu = info.cpu.find((e) => has(availableEncoders, e));
  if (hwAccel !== 'none') {
    if (hwAccel !== 'auto') {
      // A specific encoder; when the codec changed, use the same vendor's encoder for the new codec (h264_nvenc → hevc_nvenc).
      const vendor = hwAccel.slice(hwAccel.indexOf('_') + 1);
      const same = hwOk.includes(hwAccel) ? hwAccel : hwOk.find((e) => e.endsWith(`_${vendor}`));
      if (same) return { encoder: same, hardware: true, fellBack: false };
    }
    if (hwAccel === 'auto' && hwOk.length) return { encoder: hwOk[0], hardware: true, fellBack: false };
    if (cpu) return { encoder: cpu, hardware: false, fellBack: hwAccel !== 'auto' || info.hw.length > 0 };
  }
  if (cpu) return { encoder: cpu, hardware: false, fellBack: false };
  // No CPU encoder compiled in (e.g. an LGPL build without x264): use hardware as a last resort.
  if (hwOk.length) return { encoder: hwOk[0], hardware: true, fellBack: false };
  return { encoder: info.cpu[0], hardware: false, fellBack: false };
}

/**
 * AV1 replaces VP9 when this FFmpeg can't encode VP9 (the bundled Windows Arm build). WebM and MKV hold both, and both
 * use the same CRF scale.
 */
function codecFor(codec: VideoCodecId, availableEncoders: string[]): VideoCodecId {
  return codec === 'vp9' && !VIDEO_CODECS.vp9.cpu.some((e) => has(availableEncoders, e)) ? 'av1' : codec;
}

function resolveAudioEncoder(codec: AudioCodecId, availableEncoders: string[]): string {
  const info = AUDIO_CODECS[codec];
  return info.encoders.find((e) => has(availableEncoders, e)) ?? info.encoders[0] ?? '';
}

/** True when this settings/encoder combination will be encoded in two passes. */
export function usesTwoPass(settings: EncodeSettings, availableEncoders: string[], hwEncoders: string[]): boolean {
  if (!settings.twoPass || settings.rateControl !== 'bitrate') return false;
  const { encoder } = resolveVideoEncoder(settings.videoCodec, settings.hwAccel, availableEncoders, hwEncoders);
  return TWO_PASS_ENCODERS.has(encoder);
}

/** Whether two-pass is possible for the codec on the CPU path (for enabling the UI checkbox). */
export function codecSupportsTwoPass(codec: VideoCodecId): boolean {
  return VIDEO_CODECS[codec].cpu.some((e) => TWO_PASS_ENCODERS.has(e));
}

/* ======================================================= rate mapping */

const clampInt = (v: number, lo: number, hi: number) => Math.round(Math.min(hi, Math.max(lo, v)));

/** Native CRF scale maximum of an encoder (51 for H.264/HEVC-style, 63 for AV1/VP9). */
function crfScaleMax(encoder: string): number {
  return /^(libsvtav1|libaom-av1|libvpx-vp9|av1_)/.test(encoder) ? 63 : 51;
}

/** Effective CRF/CQ for an encoder in its native scale, from either crf (codec scale) or quality (1–100). */
export function effectiveCrf(settings: EncodeSettings, encoder: string): number {
  const max = crfScaleMax(encoder);
  if (settings.rateControl === 'quality') {
    // 100 → 0, 65 → 20, 0 → 57 on the 51 scale (inverse of the VideoToolbox mapping below).
    const crf51 = (100 - settings.quality) / 1.75;
    return clampInt((crf51 * max) / 51, 0, max);
  }
  const codecMax = VIDEO_CODECS[settings.videoCodec]?.crfMax || 51;
  return clampInt((settings.crf * max) / codecMax, 0, max);
}

/** VideoToolbox -q:v (1–100, higher = better). CRF 20 ≈ 65, CRF 24 ≈ 58. */
export function videoToolboxQuality(settings: EncodeSettings): number {
  if (settings.rateControl === 'quality') return clampInt(settings.quality, 1, 100);
  const codecMax = VIDEO_CODECS[settings.videoCodec]?.crfMax || 51;
  const crf51 = (settings.crf * 51) / codecMax;
  return clampInt(100 - crf51 * 1.75, 1, 100);
}

const SPEED_INDEX: Record<SpeedPreset, number> = {
  ultrafast: 0,
  superfast: 1,
  veryfast: 2,
  faster: 3,
  fast: 4,
  medium: 5,
  slow: 6,
  slower: 7,
  veryslow: 8,
};
const SVT_PRESET = [12, 11, 10, 9, 8, 6, 5, 4, 3];
const VP9_CPU_USED = [8, 7, 5, 5, 5, 4, 3, 2, 1];
const AOM_CPU_USED = [8, 8, 7, 6, 6, 5, 4, 3, 2];
const NVENC_PRESET = ['p1', 'p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p7'];
const QSV_PRESET = ['veryfast', 'veryfast', 'veryfast', 'faster', 'fast', 'medium', 'slow', 'slower', 'veryslow'];
const AMF_QUALITY = ['speed', 'speed', 'speed', 'speed', 'balanced', 'quality', 'quality', 'quality', 'quality'];

const k = (kbps: number) => `${Math.max(1, Math.round(kbps))}k`;

/* ===================================================== codec arguments */

export interface CodecArgOptions {
  /** ffmpeg major version (AMF rate-control flags differ before 7). Default: modern. */
  ffmpegMajor?: number;
  /** Two-pass: which pass these arguments are for. */
  pass?: 1 | 2;
  /** Pass-log prefix (a path, or the placeholder from passLogToken()). */
  passLog?: string;
  /** Source video codec, for 'copy' (hvc1 tag). */
  sourceVideoCodec?: string;
}

/** Quote a value for an ffmpeg key=value option string (x265-params). */
function kvQuote(v: string): string {
  return `'${v.replace(/'/g, "'\\''")}'`;
}

/**
 * Video encoder arguments for the output stage: `-c:v …` + rate control + pixel format + tags.
 * No input, filter, map or output arguments, so the timeline export can reuse it after its own -filter_complex.
 */
export function buildVideoCodecArgs(
  settings: EncodeSettings,
  availableEncoders: string[],
  hwEncoders: string[],
  opts: CodecArgOptions = {},
): string[] {
  const codec = settings.videoCodec;
  if (codec === 'none') return ['-vn'];
  const mp4ish = settings.container === 'mp4' || settings.container === 'mov';
  if (codec === 'copy') {
    const a = ['-c:v', 'copy'];
    if (mp4ish && opts.sourceVideoCodec === 'hevc') a.push('-tag:v', 'hvc1');
    return a;
  }
  if (codec === 'gif') return ['-c:v', 'gif'];

  const { encoder } = resolveVideoEncoder(codec, settings.hwAccel, availableEncoders, hwEncoders);
  const speed = SPEED_INDEX[settings.speedPreset] ?? 5;
  const byBitrate = settings.rateControl === 'bitrate';
  const br = settings.bitrateKbps;
  const crf = effectiveCrf(settings, encoder);
  const tenBit = !!settings.tenBit && VIDEO_CODECS[codec].tenBit;
  const twoPass = opts.pass != null && TWO_PASS_ENCODERS.has(encoder) && byBitrate;
  const a: string[] = ['-c:v', encoder];
  const vbv = () => a.push('-maxrate', k(br * 1.5), '-bufsize', k(br * 2));

  switch (encoder) {
    case 'libx264':
      a.push('-preset', settings.speedPreset);
      if (byBitrate) {
        a.push('-b:v', k(br));
        if (!twoPass) vbv();
      } else a.push('-crf', String(crf));
      a.push('-pix_fmt', 'yuv420p', '-profile:v', 'high');
      break;
    case 'libx265': {
      a.push('-preset', settings.speedPreset);
      if (byBitrate) a.push('-b:v', k(br));
      else a.push('-crf', String(crf));
      a.push('-pix_fmt', tenBit ? 'yuv420p10le' : 'yuv420p');
      if (tenBit) a.push('-profile:v', 'main10');
      const params = ['log-level=error'];
      if (twoPass && opts.passLog) params.push(`pass=${opts.pass}`, `stats=${kvQuote(`${opts.passLog}.log`)}`);
      a.push('-x265-params', params.join(':'));
      if (mp4ish) a.push('-tag:v', 'hvc1');
      break;
    }
    case 'libsvtav1':
      a.push('-preset', String(SVT_PRESET[speed]));
      if (byBitrate) a.push('-b:v', k(br));
      else a.push('-crf', String(crf));
      a.push('-pix_fmt', tenBit ? 'yuv420p10le' : 'yuv420p', '-svtav1-params', 'tune=0');
      break;
    case 'libaom-av1':
      if (byBitrate) a.push('-b:v', k(br));
      else a.push('-crf', String(crf), '-b:v', '0');
      a.push('-cpu-used', String(AOM_CPU_USED[speed]), '-row-mt', '1', '-pix_fmt', tenBit ? 'yuv420p10le' : 'yuv420p');
      break;
    case 'libvpx-vp9':
      if (byBitrate) a.push('-b:v', k(br));
      else a.push('-crf', String(crf), '-b:v', '0');
      a.push('-row-mt', '1', '-deadline', speed <= 1 ? 'realtime' : 'good', '-cpu-used', String(VP9_CPU_USED[speed]), '-pix_fmt', 'yuv420p');
      break;
    case 'h264_videotoolbox':
    case 'hevc_videotoolbox':
      if (byBitrate) a.push('-b:v', k(br), '-maxrate', k(br * 1.5));
      else a.push('-q:v', String(videoToolboxQuality(settings)));
      if (encoder === 'h264_videotoolbox') a.push('-profile:v', 'high', '-pix_fmt', 'yuv420p');
      else {
        if (tenBit) a.push('-profile:v', 'main10', '-pix_fmt', 'p010le');
        else a.push('-pix_fmt', 'yuv420p');
        if (mp4ish) a.push('-tag:v', 'hvc1');
      }
      break;
    case 'h264_nvenc':
    case 'hevc_nvenc':
    case 'av1_nvenc':
      a.push('-preset', NVENC_PRESET[speed], '-tune', 'hq');
      if (byBitrate) {
        a.push('-rc', 'vbr', '-b:v', k(br));
        vbv();
      } else a.push('-rc', 'vbr', '-cq', String(crf), '-b:v', '0');
      if (encoder === 'h264_nvenc') a.push('-spatial-aq', '1', '-profile:v', 'high', '-pix_fmt', 'yuv420p');
      else if (tenBit) a.push('-profile:v', 'main10', '-pix_fmt', 'p010le');
      else a.push('-pix_fmt', 'yuv420p');
      if (encoder === 'hevc_nvenc' && mp4ish) a.push('-tag:v', 'hvc1');
      break;
    case 'h264_qsv':
    case 'hevc_qsv':
    case 'av1_qsv':
      a.push('-preset', QSV_PRESET[speed]);
      if (byBitrate) {
        a.push('-b:v', k(br));
        vbv();
      } else a.push('-global_quality', String(Math.max(1, crf)));
      a.push('-pix_fmt', tenBit ? 'p010le' : 'nv12');
      if (encoder === 'hevc_qsv' && mp4ish) a.push('-tag:v', 'hvc1');
      break;
    case 'h264_amf':
    case 'hevc_amf':
    case 'av1_amf': {
      const modern = (opts.ffmpegMajor ?? 99) >= 7;
      a.push('-usage', 'transcoding', '-quality', AMF_QUALITY[speed]);
      if (byBitrate) {
        a.push('-rc', 'vbr_peak', '-b:v', k(br), '-maxrate', k(br * 1.5));
      } else if (encoder === 'h264_amf' && modern) {
        a.push('-rc', 'qvbr', '-qvbr_quality_level', String(Math.max(1, crf)), '-bf', '2');
      } else {
        a.push('-rc', 'cqp', '-qp_i', String(crf), '-qp_p', String(crf + 2));
        if (encoder === 'h264_amf') a.push('-qp_b', String(crf + 4));
      }
      if (encoder === 'h264_amf') a.push('-pix_fmt', 'yuv420p');
      else if (tenBit) a.push('-pix_fmt', 'p010le');
      if (encoder === 'hevc_amf' && mp4ish) a.push('-tag:v', 'hvc1');
      break;
    }
    case 'prores_ks':
    case 'prores': {
      const p = PRORES_PROFILES.find((x) => x.id === settings.videoProfile) ?? PRORES_PROFILES[3];
      const alpha = p.ks >= 4;
      a.push('-profile:v', String(p.ks), '-vendor', 'apl0', '-pix_fmt', alpha ? 'yuva444p10le' : 'yuv422p10le');
      if (alpha && encoder === 'prores_ks') a.push('-alpha_bits', '16');
      break;
    }
    case 'prores_videotoolbox': {
      const p = PRORES_PROFILES.find((x) => x.id === settings.videoProfile) ?? PRORES_PROFILES[3];
      a.push('-profile:v', p.vt);
      break;
    }
    case 'dnxhd': {
      const p = DNXHR_PROFILES.find((x) => x.id === settings.videoProfile) ?? DNXHR_PROFILES[2];
      a.push('-profile:v', p.profile, '-pix_fmt', p.pixFmt);
      break;
    }
    default:
      if (VIDEO_CODECS[codec].rateControl) {
        if (byBitrate) a.push('-b:v', k(br));
        else a.push('-crf', String(crf));
      }
  }

  if (twoPass && opts.passLog && encoder !== 'libx265') a.push('-pass', String(opts.pass), '-passlogfile', opts.passLog);
  return a;
}

const OPUS_RATES = [48000, 24000, 16000, 12000, 8000];

export interface AudioArgOptions {
  /** Source audio codec, for 'copy' decisions made by the caller. */
  sourceAudioCodec?: string;
  sourceChannelLayout?: string;
}

/** Audio encoder arguments: `-c:a …` + bitrate + sample rate + channels, or `-an`. */
export function buildAudioCodecArgs(settings: EncodeSettings, availableEncoders: string[], opts: AudioArgOptions = {}): string[] {
  const codec = settings.removeAudio ? 'none' : settings.audioCodec;
  if (codec === 'none') return ['-an'];
  if (codec === 'copy') return ['-c:a', 'copy'];
  const encoder = resolveAudioEncoder(codec, availableEncoders);
  const a = ['-c:a', encoder];
  if (AUDIO_CODECS[codec].lossy) a.push('-b:a', k(settings.audioBitrateKbps));
  if (encoder === 'libopus') a.push('-vbr', 'on');
  if (encoder === 'opus') a.push('-strict', '-2');
  if (codec === 'flac') a.push('-compression_level', '5');
  if (codec === 'opus') {
    // Opus only runs at 48/24/16/12/8 kHz.
    a.push('-ar', String(settings.sampleRate && OPUS_RATES.includes(settings.sampleRate) ? settings.sampleRate : 48000));
  } else if (settings.sampleRate) a.push('-ar', String(settings.sampleRate));
  if (settings.channels) a.push('-ac', String(settings.channels));
  else if (codec === 'opus' && opts.sourceChannelLayout === '5.1(side)') a.push('-af', 'channelmap=channel_layout=5.1');
  return a;
}

/** Muxer arguments: faststart for MP4/MOV/M4A, no timecode track, GIF loop. */
export function buildContainerArgs(settings: EncodeSettings): string[] {
  const c = CONTAINERS[settings.container];
  const a: string[] = [];
  if (settings.container === 'gif') a.push('-loop', '0');
  if ((settings.container === 'mp4' || settings.container === 'mov') && settings.videoCodec !== 'none') a.push('-write_tmcd', '0');
  if (c.supportsFaststart && settings.faststart) a.push('-movflags', '+faststart');
  return a;
}

/** Video + audio + container output arguments (no inputs, filters, maps or output path). */
export function buildOutputArgs(
  settings: EncodeSettings,
  availableEncoders: string[],
  hwEncoders: string[],
  opts: CodecArgOptions & AudioArgOptions = {},
): string[] {
  return [
    ...buildVideoCodecArgs(settings, availableEncoders, hwEncoders, opts),
    ...buildAudioCodecArgs(settings, availableEncoders, opts),
    ...buildContainerArgs(settings),
  ];
}

/* ============================================================== filters */

export const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

/** Output frame size for 'fit' scaling (keeps aspect, even numbers). */
export function fitSize(srcW: number, srcH: number, boxW: number, boxH: number, noUpscale = false): { width: number; height: number } {
  let s = Math.min(boxW / srcW, boxH / srcH);
  if (noUpscale) s = Math.min(1, s);
  return { width: even(srcW * s), height: even(srcH * s) };
}

/** Video filter chain (-vf) for scaling, fps and even dimensions. Empty when nothing is needed. */
export function buildVideoFilters(settings: EncodeSettings, probe?: Pick<ProbeResult, 'width' | 'height'> | null): string[] {
  const f: string[] = [];
  const W = settings.width ? even(settings.width) : undefined;
  const H = settings.height ? even(settings.height) : undefined;
  const sw = probe?.width;
  const sh = probe?.height;
  let scaled = false;

  if (W && H) {
    scaled = true;
    switch (settings.scaleMode) {
      case 'stretch':
        f.push(`scale=${W}:${H}:flags=lanczos`, 'setsar=1');
        break;
      case 'fill':
        f.push(`scale=${W}:${H}:force_original_aspect_ratio=increase:flags=lanczos`, `crop=${W}:${H}`, 'setsar=1');
        break;
      case 'letterbox':
        f.push(
          `scale=${W}:${H}:force_original_aspect_ratio=decrease:force_divisible_by=2:flags=lanczos`,
          `pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:color=black`,
          'setsar=1',
        );
        break;
      default:
        if (sw && sh) {
          const s = fitSize(sw, sh, W, H, settings.noUpscale);
          if (s.width !== sw || s.height !== sh) f.push(`scale=${s.width}:${s.height}:flags=lanczos`, 'setsar=1');
          else scaled = false;
        } else {
          f.push(`scale=${W}:${H}:force_original_aspect_ratio=decrease:force_divisible_by=2:flags=lanczos`, 'setsar=1');
        }
    }
  } else if (W) {
    scaled = true;
    if (!(settings.noUpscale && sw && sw <= W)) f.push(`scale=${W}:-2:flags=lanczos`, 'setsar=1');
    else scaled = false;
  } else if (H) {
    scaled = true;
    if (!(settings.noUpscale && sh && sh <= H)) f.push(`scale=-2:${H}:flags=lanczos`, 'setsar=1');
    else scaled = false;
  }

  // 4:2:0 / 4:2:2 encoders need even dimensions; crop one pixel off odd-sized sources.
  if (!scaled && sw && sh && (sw % 2 !== 0 || sh % 2 !== 0)) f.push('crop=trunc(iw/2)*2:trunc(ih/2)*2');
  if (settings.fps && settings.fps > 0) f.push(`fps=${fmtNum(settings.fps)}`);
  return f;
}

/** Single-graph palette GIF (palettegen + paletteuse, doc §1.1). Output label [gif]. */
export function buildGifGraph(settings: EncodeSettings, probe?: Pick<ProbeResult, 'width' | 'height'> | null): string {
  const fps = Math.min(30, Math.max(1, settings.fps ?? 12));
  let width = settings.width ? Math.round(settings.width) : Math.min(480, probe?.width ?? 480);
  if (settings.noUpscale && probe?.width) width = Math.min(width, probe.width);
  const scale = !settings.width && settings.height ? `scale=-1:${Math.round(settings.height)}:flags=lanczos` : `scale=${width}:-1:flags=lanczos`;
  return `[0:v]fps=${fmtNum(fps)},${scale},split[a][b];[a]palettegen=max_colors=256:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle[gif]`;
}

/* ============================================================ full jobs */

export interface EncodeArgOptions {
  ffmpegMajor?: number;
  pass?: 1 | 2;
  passLog?: string;
}

/** Placeholder the main process swaps for a unique per-job temp path prefix (shared by both passes). */
export function passLogToken(id: string): string {
  return `@@passlog:${id.replace(/[^A-Za-z0-9_-]/g, '')}@@`;
}
export const PASSLOG_TOKEN_RE = /@@passlog:([A-Za-z0-9_-]+)@@/g;

/**
 * Replace pass-log placeholders with real path prefixes. The x265 path sits inside kvQuote's single quotes, so any
 * quote in the path itself (a user folder like O'Brien) is escaped there.
 */
export function fillPassLogs(args: string[], pathFor: (id: string) => string): string[] {
  return args.map((a, i) =>
    a.replace(PASSLOG_TOKEN_RE, (_m, id: string) => {
      const path = pathFor(id);
      return args[i - 1] === '-x265-params' ? path.replace(/'/g, "'\\''") : path;
    }),
  );
}

/** Expected output duration (for progress): trim range, else the probed duration. */
export function expectedDuration(settings: Pick<EncodeSettings, 'trimStart' | 'trimEnd'>, probe: Pick<ProbeResult, 'duration'> | null | undefined): Seconds {
  const total = probe?.duration ?? 0;
  const start = Math.max(0, settings.trimStart ?? 0);
  const end = settings.trimEnd != null && settings.trimEnd > start ? Math.min(settings.trimEnd, total || settings.trimEnd) : total;
  return Math.max(0, end - start);
}

/**
 * The settings an encode will really use: 'copy' streams are copied when the container accepts the codec, else
 * transcoded, and codecs this FFmpeg can't encode are replaced (`availableEncoders` empty = unknown, no replacement).
 */
export function effectiveSettings(settings: EncodeSettings, probe?: ProbeResult | null, availableEncoders: string[] = []): EncodeSettings {
  const s = { ...settings };
  const c = CONTAINERS[s.container];
  if (c.kind === 'audio') s.videoCodec = 'none';
  if (s.container === 'gif') {
    s.videoCodec = 'gif';
    s.audioCodec = 'none';
  }
  if (!c.videoCodecs.includes(s.videoCodec) && c.kind !== 'audio') s.videoCodec = c.videoCodecs[0];
  if (!c.audioCodecs.includes(s.audioCodec)) s.audioCodec = c.audioCodecs[0];
  if (probe) {
    if (s.videoCodec === 'copy' && probe.hasVideo && !videoCopyCompatible(s.container, probe.videoCodec)) s.videoCodec = fallbackVideoCodec(s.container);
    if (s.audioCodec === 'copy' && probe.hasAudio && !audioCopyCompatible(s.container, probe.audioCodec)) s.audioCodec = fallbackAudioCodec(s.container);
    if (!probe.hasAudio && c.kind !== 'audio') s.audioCodec = 'none';
    // Audio-only source into a video container: audio-only output (no empty video track).
    if (!probe.hasVideo && c.kind === 'video') s.videoCodec = 'none';
  }
  s.videoCodec = codecFor(s.videoCodec, availableEncoders);
  return s;
}

/**
 * Complete ffmpeg argument list (without the binary and without the -progress/-y flags the main process adds) for
 * one encode of `input` → `output`. For two-pass, use buildEncodePasses().
 */
export function buildEncodeArgs(
  input: string,
  output: string,
  settings: EncodeSettings,
  probe: ProbeResult | null | undefined,
  availableEncoders: string[],
  hwEncoders: string[],
  opts: EncodeArgOptions = {},
): string[] {
  const s = effectiveSettings(settings, probe, availableEncoders);
  const container = CONTAINERS[s.container];
  const args: string[] = [];
  const start = s.trimStart && s.trimStart > 0 ? s.trimStart : 0;
  if (start > 0) args.push('-ss', fmtNum(start));
  args.push('-i', input);
  if (s.trimEnd != null && s.trimEnd > start) args.push('-t', fmtNum(s.trimEnd - start));

  const videoStream = probe?.streams.find((x) => x.type === 'video');
  const audioStream = probe?.streams.find((x) => x.type === 'audio');
  const codecOpts: CodecArgOptions & AudioArgOptions = {
    ffmpegMajor: opts.ffmpegMajor,
    sourceVideoCodec: probe?.videoCodec,
    sourceAudioCodec: probe?.audioCodec,
    sourceChannelLayout: audioStream?.channelLayout,
  };

  const firstPass = opts.pass === 1;
  if (s.container === 'gif') {
    args.push('-filter_complex', buildGifGraph(s, probe), '-map', '[gif]', '-an', ...buildContainerArgs(s));
  } else if (container.kind === 'audio') {
    args.push('-map', '0:a:0', '-vn', ...buildAudioCodecArgs(s, availableEncoders, codecOpts), ...buildContainerArgs(s));
  } else {
    args.push('-map', '0:V:0?');
    if (!firstPass && s.audioCodec !== 'none' && !s.removeAudio) args.push('-map', '0:a:0?');
    if (s.videoCodec !== 'copy') {
      const vf = buildVideoFilters(s, videoStream ? probe : null);
      if (vf.length) args.push('-vf', vf.join(','));
    }
    args.push(...buildVideoCodecArgs(s, availableEncoders, hwEncoders, { ...codecOpts, pass: opts.pass, passLog: opts.passLog }));
    if (firstPass) args.push('-an');
    else args.push(...buildAudioCodecArgs(s, availableEncoders, codecOpts), ...buildContainerArgs(s));
  }

  if (firstPass) {
    args.push('-f', 'null', '-');
    return args;
  }
  args.push(...splitArgs(s.extraArgs));
  args.push(output);
  return args;
}

/**
 * One or two argument lists. Two when the settings ask for two-pass and the chosen encoder supports it; queue them
 * as two sequential jobs (pass 1 writes no media: its output is `-f null -`). `passLogId` must be unique per encode.
 */
export function buildEncodePasses(
  input: string,
  output: string,
  settings: EncodeSettings,
  probe: ProbeResult | null | undefined,
  availableEncoders: string[],
  hwEncoders: string[],
  opts: { passLogId: string; ffmpegMajor?: number },
): string[][] {
  const s = effectiveSettings(settings, probe, availableEncoders);
  if (!usesTwoPass(s, availableEncoders, hwEncoders)) {
    return [buildEncodeArgs(input, output, s, probe, availableEncoders, hwEncoders, { ffmpegMajor: opts.ffmpegMajor })];
  }
  const passLog = passLogToken(opts.passLogId);
  return [
    buildEncodeArgs(input, output, s, probe, availableEncoders, hwEncoders, { ffmpegMajor: opts.ffmpegMajor, pass: 1, passLog }),
    buildEncodeArgs(input, output, s, probe, availableEncoders, hwEncoders, { ffmpegMajor: opts.ffmpegMajor, pass: 2, passLog }),
  ];
}

/** Published 1080p29.97 data rates (Mb/s) for ProRes (Apple white paper) and DNxHR, scaled by pixels × fps. */
const INTERMEDIATE_MBPS: Record<string, number> = {
  'prores:proxy': 45,
  'prores:lt': 102,
  'prores:standard': 147,
  'prores:hq': 220,
  'prores:4444': 330,
  'prores:4444xq': 500,
  'dnxhr:lb': 45,
  'dnxhr:sq': 145,
  'dnxhr:hq': 220,
  'dnxhr:hqx': 220,
  'dnxhr:444': 440,
};

function intermediateKbps(s: EncodeSettings, probe: ProbeResult | null | undefined): number | null {
  const base = INTERMEDIATE_MBPS[`${s.videoCodec}:${s.videoProfile ?? 'hq'}`];
  const srcW = probe?.width;
  const srcH = probe?.height;
  if (!base || !srcW || !srcH) return null;
  let w = srcW;
  let h = srcH;
  if (s.width && s.height) {
    if (s.scaleMode === 'fit') ({ width: w, height: h } = fitSize(srcW, srcH, s.width, s.height, s.noUpscale));
    else [w, h] = [s.width, s.height];
  }
  const fps = s.fps ?? probe?.fps ?? 29.97;
  return base * 1000 * ((w * h) / (1920 * 1080)) * (fps / 29.97);
}

/** Rough output size for bitrate mode and uncompressed/lossy audio (null when it cannot be estimated). */
export function estimateSize(settings: EncodeSettings, probe: ProbeResult | null | undefined): number | null {
  const s = effectiveSettings(settings, probe);
  const dur = expectedDuration(s, probe);
  if (!dur) return null;
  let kbps = 0;
  const video = CONTAINERS[s.container].kind !== 'audio' && s.videoCodec !== 'none';
  if (video) {
    if (s.videoCodec === 'copy') {
      const v = probe?.streams.find((x) => x.type === 'video');
      if (!v?.bitRate && !probe?.bitRate) return null;
      kbps += (v?.bitRate ?? probe!.bitRate!) / 1000;
    } else if (VIDEO_CODECS[s.videoCodec].rateControl && s.rateControl === 'bitrate') kbps += s.bitrateKbps;
    else if (s.videoCodec === 'prores' || s.videoCodec === 'dnxhr') {
      const rate = intermediateKbps(s, probe);
      if (!rate) return null;
      kbps += rate;
    }
    else return null;
  }
  if (s.audioCodec !== 'none' && !s.removeAudio) {
    if (AUDIO_CODECS[s.audioCodec].lossy) kbps += s.audioBitrateKbps;
    else if (s.audioCodec === 'pcm16' || s.audioCodec === 'pcm24') {
      const sr = s.sampleRate ?? probe?.streams.find((x) => x.type === 'audio')?.sampleRate ?? 48000;
      const ch = s.channels ?? probe?.streams.find((x) => x.type === 'audio')?.channels ?? 2;
      kbps += (sr * ch * (s.audioCodec === 'pcm16' ? 16 : 24)) / 1000;
    } else if (s.audioCodec === 'copy') {
      const a = probe?.streams.find((x) => x.type === 'audio');
      if (a?.bitRate) kbps += a.bitRate / 1000;
    } else if (!video) return null;
  }
  return Math.round((kbps * 1000 * dur) / 8);
}

/* ============================================================ converter */

export type ConvertTargetId = 'mp4' | 'mov' | 'webm' | 'mkv' | 'gif' | 'mp3' | 'wav' | 'm4a' | 'flac' | 'extract-audio' | 'web-ready';
export type ConvertQuality = 'high' | 'balanced' | 'small';

export interface ConvertTarget {
  id: ConvertTargetId;
  label: string;
  detail: string;
  kind: 'video' | 'audio' | 'gif';
  /** Needs a video stream / an audio stream in the source. */
  needsVideo: boolean;
  needsAudio: boolean;
}

export const CONVERT_TARGETS: ConvertTarget[] = [
  { id: 'mp4', label: 'MP4', detail: 'H.264 · AAC', kind: 'video', needsVideo: true, needsAudio: false },
  { id: 'mov', label: 'MOV', detail: 'H.264 · AAC', kind: 'video', needsVideo: true, needsAudio: false },
  { id: 'webm', label: 'WebM', detail: 'VP9 · Opus', kind: 'video', needsVideo: true, needsAudio: false },
  { id: 'mkv', label: 'MKV', detail: 'Copy streams', kind: 'video', needsVideo: true, needsAudio: false },
  { id: 'web-ready', label: 'Web-ready', detail: 'MP4 faststart', kind: 'video', needsVideo: true, needsAudio: false },
  { id: 'gif', label: 'GIF', detail: 'Animated', kind: 'gif', needsVideo: true, needsAudio: false },
  { id: 'mp3', label: 'MP3', detail: 'Audio', kind: 'audio', needsVideo: false, needsAudio: true },
  { id: 'm4a', label: 'M4A', detail: 'AAC audio', kind: 'audio', needsVideo: false, needsAudio: true },
  { id: 'wav', label: 'WAV', detail: 'PCM 16-bit', kind: 'audio', needsVideo: false, needsAudio: true },
  { id: 'flac', label: 'FLAC', detail: 'Lossless', kind: 'audio', needsVideo: false, needsAudio: true },
  { id: 'extract-audio', label: 'Audio only', detail: 'Copy stream', kind: 'audio', needsVideo: false, needsAudio: true },
];

/** What a target makes with this FFmpeg, e.g. "AV1 · Opus" for WebM when it has no VP9 encoder. */
export function convertTargetDetail(target: ConvertTarget, availableEncoders: string[]): string {
  return target.id === 'webm' ? `${VIDEO_CODECS[codecFor('vp9', availableEncoders)].label} · Opus` : target.detail;
}

export interface ConvertOptions {
  /** Short-side limit, e.g. 1080 → fits inside 1920×1080 (orientation-aware). Undefined = keep. */
  maxShortSide?: number;
  /** Use the best detected hardware encoder for H.264. */
  hardware?: boolean;
}

/** Bounding box for a short-side limit, matching the source orientation (portrait sources get a tall box). */
export function boxForShortSide(shortSide: number, probe?: Pick<ProbeResult, 'width' | 'height'> | null): { width: number; height: number } {
  const long = even((shortSide * 16) / 9);
  const portrait = !!probe?.width && !!probe?.height && probe.height > probe.width;
  return portrait ? { width: even(shortSide), height: long } : { width: long, height: even(shortSide) };
}

const AUDIO_COPY_TARGET: Record<string, ContainerId> = {
  aac: 'm4a',
  alac: 'm4a',
  mp3: 'mp3',
  flac: 'flac',
  opus: 'opus',
};

/** Encode settings for a converter quick target. */
export function convertSettings(target: ConvertTargetId, quality: ConvertQuality, probe: ProbeResult | null | undefined, opts: ConvertOptions = {}): EncodeSettings {
  const q = quality === 'high' ? 0 : quality === 'balanced' ? 1 : 2;
  const s = defaultEncodeSettings();
  s.presetId = `convert:${target}`;
  s.hwAccel = opts.hardware ? 'auto' : 'none';
  if (opts.maxShortSide) {
    const box = boxForShortSide(opts.maxShortSide, probe);
    s.width = box.width;
    s.height = box.height;
    s.scaleMode = 'fit';
    s.noUpscale = true;
  }
  const aac = [256, 192, 128][q];
  switch (target) {
    case 'mp4':
    case 'mov':
      s.container = target;
      s.videoCodec = 'h264';
      s.crf = [18, 21, 26][q];
      s.speedPreset = q === 2 ? 'slow' : 'medium';
      s.quality = [72, 62, 50][q];
      s.rateControl = opts.hardware ? 'quality' : 'crf';
      s.audioCodec = 'aac';
      s.audioBitrateKbps = aac;
      break;
    case 'webm':
      s.container = 'webm';
      s.videoCodec = 'vp9';
      s.crf = [28, 32, 38][q];
      s.audioCodec = 'opus';
      s.audioBitrateKbps = [160, 128, 96][q];
      s.faststart = false;
      s.hwAccel = 'none';
      break;
    case 'mkv':
      s.container = 'mkv';
      s.videoCodec = opts.maxShortSide ? 'h264' : 'copy';
      s.audioCodec = 'copy';
      s.crf = [18, 21, 26][q];
      s.faststart = false;
      break;
    case 'web-ready': {
      s.container = 'mp4';
      const v = probe?.streams.find((x) => x.type === 'video');
      const okVideo = probe?.videoCodec === 'h264' && (!v?.pixFmt || v.pixFmt === 'yuv420p' || v.pixFmt === 'yuvj420p');
      s.videoCodec = okVideo && !opts.maxShortSide ? 'copy' : 'h264';
      s.audioCodec = !probe?.hasAudio || probe.audioCodec === 'aac' ? 'copy' : 'aac';
      s.crf = [18, 21, 26][q];
      s.quality = [72, 62, 50][q];
      s.rateControl = opts.hardware ? 'quality' : 'crf';
      s.audioBitrateKbps = aac;
      s.faststart = true;
      break;
    }
    case 'gif':
      s.container = 'gif';
      s.videoCodec = 'gif';
      s.audioCodec = 'none';
      s.fps = [15, 12, 10][q];
      s.width = undefined;
      s.height = undefined;
      s.noUpscale = true;
      if (opts.maxShortSide) s.width = Math.min(640, boxForShortSide(opts.maxShortSide, probe).width);
      else s.width = [640, 480, 320][q];
      s.faststart = false;
      break;
    case 'mp3':
      s.container = 'mp3';
      s.videoCodec = 'none';
      s.audioCodec = 'mp3';
      s.audioBitrateKbps = [320, 192, 128][q];
      s.faststart = false;
      break;
    case 'm4a':
      s.container = 'm4a';
      s.videoCodec = 'none';
      s.audioCodec = 'aac';
      s.audioBitrateKbps = aac;
      break;
    case 'wav':
      s.container = 'wav';
      s.videoCodec = 'none';
      s.audioCodec = 'pcm16';
      s.faststart = false;
      break;
    case 'flac':
      s.container = 'flac';
      s.videoCodec = 'none';
      s.audioCodec = 'flac';
      s.faststart = false;
      break;
    case 'extract-audio': {
      const codec = probe?.audioCodec ?? '';
      const container: ContainerId = AUDIO_COPY_TARGET[codec] ?? (codec.startsWith('pcm_') ? 'wav' : 'm4a');
      s.container = container;
      s.videoCodec = 'none';
      s.audioCodec = audioCopyCompatible(container, codec) ? 'copy' : fallbackAudioCodec(container);
      s.audioBitrateKbps = aac;
      s.faststart = container === 'm4a';
      break;
    }
  }
  return s;
}

/** File extension produced by settings (or a converter target, resolved against the source). */
export function outputExtension(settings: Pick<EncodeSettings, 'container'>): string {
  return CONTAINERS[settings.container].ext;
}

/* ================================================================ paths */

function splitPath(p: string): { dir: string; base: string; ext: string; sep: string } {
  const sep = p.includes('\\') && !p.includes('/') ? '\\' : '/';
  const i = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'));
  const dir = i >= 0 ? p.slice(0, i) : '';
  const file = i >= 0 ? p.slice(i + 1) : p;
  const dot = file.lastIndexOf('.');
  return dot > 0 ? { dir, base: file.slice(0, dot), ext: file.slice(dot + 1), sep } : { dir, base: file, ext: '', sep };
}

export function joinPath(dir: string, file: string): string {
  if (!dir) return file;
  const sep = dir.includes('\\') && !dir.includes('/') ? '\\' : '/';
  return dir.endsWith('/') || dir.endsWith('\\') ? dir + file : dir + sep + file;
}

export function basename(p: string): string {
  const i = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'));
  return i >= 0 ? p.slice(i + 1) : p;
}

export function dirname(p: string): string {
  return splitPath(p).dir;
}

/**
 * Output path for `input` in `outDir` (empty/null = next to the source) with extension `ext`.
 * Never returns the input path itself (adds "_converted").
 */
export function suggestOutputPath(input: string, outDir: string | null | undefined, ext: string, suffix = ''): string {
  const src = splitPath(input);
  const dir = outDir || src.dir;
  const cleanExt = ext.replace(/^\./, '');
  let out = joinPath(dir, `${src.base}${suffix}.${cleanExt}`);
  if (samePath(out, input)) out = joinPath(dir, `${src.base}${suffix}_converted.${cleanExt}`);
  return out;
}

/** "clip.mp4" → "clip (2).mp4". */
export function numberedPath(path: string, n: number): string {
  const p = splitPath(path);
  const file = `${p.base} (${n})${p.ext ? `.${p.ext}` : ''}`;
  return joinPath(p.dir, file);
}

/** Replace the extension of a path. */
export function replaceExtension(path: string, ext: string): string {
  const p = splitPath(path);
  return joinPath(p.dir, `${p.base}.${ext.replace(/^\./, '')}`);
}

function samePath(a: string, b: string): boolean {
  const norm = (p: string) => p.replace(/\\/g, '/').toLowerCase();
  return norm(a) === norm(b);
}

/* ============================================================= helpers */

/** Number for ffmpeg arguments: no exponent, at most 6 decimals, no trailing zeros. */
export function fmtNum(v: number): string {
  if (!Number.isFinite(v)) return '0';
  const s = v.toFixed(6).replace(/\.?0+$/, '');
  return s === '-0' ? '0' : s;
}

/** Shell-like split: whitespace separated, single/double quotes group, backslash escapes inside double quotes. */
export function splitArgs(input: string | undefined): string[] {
  if (!input) return [];
  const out: string[] = [];
  let cur = '';
  let quote: '"' | "'" | null = null;
  let any = false;
  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (quote) {
      if (c === quote) quote = null;
      else if (c === '\\' && quote === '"' && i + 1 < input.length && (input[i + 1] === '"' || input[i + 1] === '\\')) cur += input[++i];
      else cur += c;
    } else if (c === '"' || c === "'") {
      quote = c;
      any = true;
    } else if (/\s/.test(c)) {
      if (cur || any) out.push(cur);
      cur = '';
      any = false;
    } else cur += c;
  }
  if (cur || any) out.push(cur);
  return out;
}

/** Human-readable command line for the preview box (POSIX or Windows quoting). */
export function commandPreview(args: string[], platform: string = 'darwin', bin = 'ffmpeg'): string {
  const quote =
    platform === 'win32'
      ? (a: string) => (/^[\w\-+=:,./\\@%]+$/.test(a) ? a : `"${a.replace(/"/g, '\\"')}"`)
      : (a: string) => (/^[\w\-+=:,./@%^]+$/.test(a) ? a : `'${a.replace(/'/g, "'\\''")}'`);
  return [bin, ...args].map(quote).join(' ');
}

/** Short description of what will run, for summaries ("libx264 · CRF 20 · AAC 192 kb/s"). */
export function describeSettings(settings: EncodeSettings, probe: ProbeResult | null | undefined, availableEncoders: string[], hwEncoders: string[]): {
  encoder: ResolvedEncoder;
  video: string;
  audio: string;
  twoPass: boolean;
} {
  const s = effectiveSettings(settings, probe, availableEncoders);
  const encoder = resolveVideoEncoder(s.videoCodec, s.hwAccel, availableEncoders, hwEncoders);
  let video = '';
  if (s.videoCodec === 'none' || CONTAINERS[s.container].kind === 'audio') video = 'No video';
  else if (s.videoCodec === 'copy') video = `Copy ${probe?.videoCodec ?? 'video'}`;
  else if (s.videoCodec === 'gif') video = `GIF · ${s.fps ?? 12} fps`;
  else {
    const info = VIDEO_CODECS[s.videoCodec];
    let rc = '';
    if (s.videoCodec === 'prores') rc = PRORES_PROFILES.find((p) => p.id === s.videoProfile)?.label ?? 'ProRes';
    else if (s.videoCodec === 'dnxhr') rc = DNXHR_PROFILES.find((p) => p.id === s.videoProfile)?.label.split(' (')[0] ?? 'DNxHR';
    else if (s.rateControl === 'bitrate') rc = `${(s.bitrateKbps / 1000).toFixed(s.bitrateKbps % 1000 ? 1 : 0)} Mb/s`;
    else if (s.rateControl === 'quality') rc = `Quality ${s.quality}`;
    else rc = `CRF ${s.crf}`;
    video = `${info.label} · ${rc}`;
  }
  let audio = '';
  if (s.audioCodec === 'none' || s.removeAudio) audio = 'No audio';
  else if (s.audioCodec === 'copy') audio = `Copy ${probe?.audioCodec ?? 'audio'}`;
  else audio = AUDIO_CODECS[s.audioCodec].lossy ? `${AUDIO_CODECS[s.audioCodec].label} ${s.audioBitrateKbps} kb/s` : AUDIO_CODECS[s.audioCodec].label;
  return { encoder, video, audio, twoPass: usesTwoPass(s, availableEncoders, hwEncoders) };
}

/** Arguments for a 540p/720p H.264 preview proxy (doc §7): short closed GOP, no B-frames, fast scrubbing. */
export function buildProxyArgs(input: string, output: string, probe: Pick<ProbeResult, 'width' | 'height'> | null, hwEncoders: string[] = []): string[] {
  const big = (probe?.width ?? 0) >= 3000 || (probe?.height ?? 0) >= 3000;
  const h = big ? 720 : 540;
  const vt = hwEncoders.includes('h264_videotoolbox');
  return [
    '-i', input,
    '-map', '0:V:0?', '-map', '0:a:0?',
    '-vf', `scale=-2:${h}:flags=bilinear,format=yuv420p`,
    ...(vt ? ['-c:v', 'h264_videotoolbox', '-b:v', big ? '6M' : '4M'] : ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-sc_threshold', '0']),
    '-g', '12', '-keyint_min', '12', '-bf', '0',
    '-c:a', 'aac', '-b:a', '128k', '-ac', '2',
    '-movflags', '+faststart',
    output,
  ];
}
