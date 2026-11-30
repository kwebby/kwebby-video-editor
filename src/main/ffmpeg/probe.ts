/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
/** ffprobe JSON → ProbeResult (docs/research/ffmpeg-engine.md §4.1, §7). */
import { promises as fsp } from 'node:fs';
import { basename, extname } from 'node:path';
import type { MediaKind, ProbeResult, ProbeStream } from '../../shared/types';
import { resolveFfmpeg } from './paths';
import { createLimiter, lastErrorLine, run } from './run';

interface FfStream {
  index: number;
  codec_type?: string;
  codec_name?: string;
  codec_long_name?: string;
  profile?: string;
  width?: number;
  height?: number;
  pix_fmt?: string;
  r_frame_rate?: string;
  avg_frame_rate?: string;
  duration?: string;
  nb_frames?: string;
  bit_rate?: string;
  sample_rate?: string;
  channels?: number;
  channel_layout?: string;
  disposition?: { attached_pic?: number };
  tags?: Record<string, string>;
  side_data_list?: { side_data_type?: string; rotation?: number }[];
}

interface FfFormat {
  format_name?: string;
  format_long_name?: string;
  duration?: string;
  size?: string;
  bit_rate?: string;
  tags?: Record<string, string>;
}

const IMAGE_CODECS = new Set(['png', 'mjpeg', 'jpegls', 'webp', 'bmp', 'tiff', 'gif', 'apng', 'jpeg2000', 'ppm', 'pgm', 'pam', 'targa', 'jpegxl', 'qoi', 'sgi', 'dpx', 'exr', 'hdr']);
const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp']);
const PREVIEW_VIDEO_EXT = new Set(['.mp4', '.m4v', '.mov', '.webm']);
const PREVIEW_AUDIO_EXT = new Set(['.wav', '.mp3', '.m4a', '.aac', '.ogg', '.oga', '.opus', '.flac', '.webm', '.mp4']);
const PREVIEW_AUDIO_CODECS = new Set(['aac', 'mp3', 'opus', 'vorbis', 'flac']);

const limit = createLimiter(4);
const cache = new Map<string, ProbeResult>();

function num(v: string | number | undefined): number | undefined {
  if (v == null || v === 'N/A') return undefined;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : undefined;
}

function parseRate(r: string | undefined): number | undefined {
  if (!r || r === '0/0') return undefined;
  const [a, b] = r.split('/').map(Number);
  if (!Number.isFinite(a) || !Number.isFinite(b) || b === 0 || a === 0) return undefined;
  return a / b;
}

/** "00:00:04.000000000" → 4 */
function parseClock(s: string | undefined): number | undefined {
  if (!s) return undefined;
  const m = /^(\d+):(\d{1,2}):(\d{1,2}(?:\.\d+)?)$/.exec(s.trim());
  if (!m) return num(s);
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

function streamDuration(s: FfStream): number | undefined {
  return num(s.duration) ?? parseClock(s.tags?.DURATION ?? s.tags?.duration);
}

function rotationOf(s: FfStream): number {
  let r = 0;
  for (const sd of s.side_data_list ?? []) if (typeof sd.rotation === 'number') r = sd.rotation;
  if (!r && s.tags?.rotate) r = Number(s.tags.rotate) || 0;
  return ((Math.round(r) % 360) + 360) % 360;
}

function mapType(t: string | undefined): ProbeStream['type'] {
  return t === 'video' || t === 'audio' || t === 'subtitle' || t === 'data' || t === 'attachment' ? t : 'unknown';
}

/** Round fps to 3 decimals; prefer avg_frame_rate, fall back to r_frame_rate; reject nonsense. */
function streamFps(s: FfStream): number | undefined {
  const avg = parseRate(s.avg_frame_rate);
  const real = parseRate(s.r_frame_rate);
  let fps = avg && avg <= 240 ? avg : real && real <= 240 ? real : avg ?? real;
  if (!fps || fps > 1000) return undefined;
  fps = Math.round(fps * 1000) / 1000;
  return fps;
}

export function parseProbe(path: string, size: number, json: { streams?: FfStream[]; format?: FfFormat }): ProbeResult {
  const ffStreams = json.streams ?? [];
  const format = json.format ?? {};
  const ext = extname(path).toLowerCase();
  const formatName = format.format_name ?? '';

  const streams: ProbeStream[] = ffStreams.map((s) => {
    const type = mapType(s.codec_type);
    const rot = type === 'video' ? rotationOf(s) : 0;
    return {
      index: s.index,
      type,
      codec: s.codec_name ?? 'unknown',
      codecLong: s.codec_long_name,
      profile: s.profile,
      width: s.width,
      height: s.height,
      fps: type === 'video' ? streamFps(s) : undefined,
      pixFmt: s.pix_fmt,
      rotation: rot || undefined,
      bitRate: num(s.bit_rate),
      sampleRate: num(s.sample_rate),
      channels: s.channels,
      channelLayout: s.channel_layout,
      language: s.tags?.language,
    };
  });

  // Durations: format → longest stream → Matroska tags.DURATION.
  let duration = num(format.duration) ?? 0;
  if (!duration) for (const s of ffStreams) duration = Math.max(duration, streamDuration(s) ?? 0);

  const videoFf = ffStreams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic);
  const audioFf = ffStreams.find((s) => s.codec_type === 'audio');
  const coverFf = ffStreams.find((s) => s.codec_type === 'video' && s.disposition?.attached_pic);
  const video = videoFf ? streams.find((s) => s.index === videoFf.index) : undefined;
  const audio = audioFf ? streams.find((s) => s.index === audioFf.index) : undefined;

  let kind: MediaKind = 'video';
  let isImage = false;
  if (videoFf) {
    const codec = videoFf.codec_name ?? '';
    const frames = num(videoFf.nb_frames);
    const vDur = streamDuration(videoFf) ?? duration;
    const pipeLike = /(^|,)(image2|[a-z0-9]+_pipe)(,|$)/.test(formatName);
    if (IMAGE_CODECS.has(codec)) {
      if (codec === 'gif' || codec === 'apng' || codec === 'webp') isImage = frames === 1 || !(vDur > 0.11);
      else isImage = pipeLike || frames === 1 || !(vDur > 0.05);
    }
    if (isImage && audioFf) isImage = false;
    kind = isImage ? 'image' : 'video';
  } else if (audioFf) {
    kind = 'audio';
  }
  if (isImage) duration = 0;

  // Display size: coded size rotated by the display matrix (ffmpeg auto-rotates on decode).
  let width = video?.width;
  let height = video?.height;
  const rot = video?.rotation ?? 0;
  if (rot === 90 || rot === 270) [width, height] = [height, width];

  const previewable = isPreviewable({
    ext,
    kind,
    videoCodec: video?.codec,
    pixFmt: video?.pixFmt,
    audioCodec: audio?.codec,
    hasCover: !!coverFf,
  });

  return {
    path,
    name: basename(path),
    size: num(format.size) ?? size,
    formatName,
    formatLong: format.format_long_name,
    duration,
    bitRate: num(format.bit_rate),
    streams,
    kind,
    width,
    height,
    fps: isImage ? undefined : video?.fps,
    videoCodec: video?.codec,
    audioCodec: audio?.codec,
    hasVideo: !!video,
    hasAudio: !!audio,
    previewable,
  };
}

function isPreviewable(p: { ext: string; kind: MediaKind; videoCodec?: string; pixFmt?: string; audioCodec?: string; hasCover: boolean }): boolean {
  const audioOk = (c?: string) => !c || PREVIEW_AUDIO_CODECS.has(c) || (p.ext === '.wav' && c.startsWith('pcm_'));
  if (p.kind === 'image') return IMAGE_EXT.has(p.ext);
  if (p.kind === 'audio') {
    if (!PREVIEW_AUDIO_EXT.has(p.ext) && !['.mov', '.m4v'].includes(p.ext)) return false;
    return !!p.audioCodec && (PREVIEW_AUDIO_CODECS.has(p.audioCodec) || (p.ext === '.wav' && p.audioCodec.startsWith('pcm_')));
  }
  if (!PREVIEW_VIDEO_EXT.has(p.ext)) return false;
  const v = p.videoCodec ?? '';
  let videoOk = false;
  if (v === 'h264') videoOk = !p.pixFmt || p.pixFmt === 'yuv420p' || p.pixFmt === 'yuvj420p';
  else if (v === 'vp8' || v === 'vp9' || v === 'av1') videoOk = true;
  else if (v === 'hevc') videoOk = process.platform === 'darwin';
  if (p.ext === '.webm' && v !== 'vp8' && v !== 'vp9' && v !== 'av1') videoOk = false;
  return videoOk && audioOk(p.audioCodec);
}

export async function probe(path: string): Promise<ProbeResult> {
  let stat;
  try {
    stat = await fsp.stat(path);
  } catch {
    throw new Error(`File not found: ${basename(path)}`);
  }
  if (!stat.isFile()) throw new Error(`Not a file: ${basename(path)}`);
  const key = `${path}|${stat.size}|${stat.mtimeMs}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const { ffprobePath } = resolveFfmpeg();
  const res = await limit(() =>
    run(ffprobePath, ['-v', 'error', '-hide_banner', '-print_format', 'json', '-show_format', '-show_streams', path], {
      timeoutMs: 30_000,
      maxStdoutBytes: 32 * 1024 * 1024,
    }),
  );
  if (res.timedOut) throw new Error(`Timed out reading ${basename(path)}`);
  let json: { streams?: FfStream[]; format?: FfFormat };
  try {
    json = JSON.parse(res.stdout.toString('utf8') || '{}');
  } catch {
    throw new Error(lastErrorLine(res.stderr) || `Could not read ${basename(path)}`);
  }
  if (res.code !== 0 && !json.streams?.length) {
    const line = lastErrorLine(res.stderr);
    throw new Error(/invalid data/i.test(line) ? `Unsupported or damaged file: ${basename(path)}` : line || `ffprobe failed on ${basename(path)}`);
  }
  const result = parseProbe(path, stat.size, json);
  if (cache.size > 500) cache.clear();
  cache.set(key, result);
  return result;
}
