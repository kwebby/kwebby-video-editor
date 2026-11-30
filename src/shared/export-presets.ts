/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
/**
 * Output formats for exporting a sequence (Export dialog). Codec arguments are the tested rows from
 * docs/research/ffmpeg-engine.md §1. Pure TS.
 */
export type ExportFormatId =
  | 'h264'
  | 'hevc'
  | 'av1'
  | 'vp9'
  | 'prores422'
  | 'prores422hq'
  | 'prores4444'
  | 'dnxhr'
  | 'gif'
  | 'mp3'
  | 'aac'
  | 'wav';

export type ExportQuality = 'high' | 'balanced' | 'small';

export interface ExportFormat {
  id: ExportFormatId;
  label: string;
  description: string;
  ext: string;
  video: boolean;
  audio: boolean;
  /** CPU encoder name (must be in the ffmpeg encoder list). */
  cpuEncoder: string | null;
  /** Hardware encoders in order of preference. */
  hwEncoders: string[];
}

export const EXPORT_FORMATS: ExportFormat[] = [
  { id: 'h264', label: 'H.264 · MP4', description: 'Best compatibility: YouTube, social, any player', ext: 'mp4', video: true, audio: true, cpuEncoder: 'libx264', hwEncoders: ['h264_videotoolbox', 'h264_nvenc', 'h264_qsv', 'h264_amf'] },
  { id: 'hevc', label: 'H.265 / HEVC · MP4', description: 'Half the size of H.264 at the same quality', ext: 'mp4', video: true, audio: true, cpuEncoder: 'libx265', hwEncoders: ['hevc_videotoolbox', 'hevc_nvenc', 'hevc_qsv', 'hevc_amf'] },
  { id: 'av1', label: 'AV1 · MP4', description: 'Smallest files, slower to encode', ext: 'mp4', video: true, audio: true, cpuEncoder: 'libsvtav1', hwEncoders: ['av1_nvenc', 'av1_qsv', 'av1_amf'] },
  { id: 'vp9', label: 'VP9 · WebM', description: 'Open format for the web', ext: 'webm', video: true, audio: true, cpuEncoder: 'libvpx-vp9', hwEncoders: [] },
  { id: 'prores422', label: 'ProRes 422 · MOV', description: 'Editing master, large files', ext: 'mov', video: true, audio: true, cpuEncoder: 'prores_ks', hwEncoders: [] },
  { id: 'prores422hq', label: 'ProRes 422 HQ · MOV', description: 'High-quality master', ext: 'mov', video: true, audio: true, cpuEncoder: 'prores_ks', hwEncoders: [] },
  { id: 'prores4444', label: 'ProRes 4444 · MOV', description: 'Master with alpha channel', ext: 'mov', video: true, audio: true, cpuEncoder: 'prores_ks', hwEncoders: [] },
  { id: 'dnxhr', label: 'DNxHR HQ · MOV', description: 'Avid-friendly intermediate', ext: 'mov', video: true, audio: true, cpuEncoder: 'dnxhd', hwEncoders: [] },
  { id: 'gif', label: 'Animated GIF', description: 'Short loops, no audio', ext: 'gif', video: true, audio: false, cpuEncoder: 'gif', hwEncoders: [] },
  { id: 'mp3', label: 'MP3 audio', description: 'Audio only', ext: 'mp3', video: false, audio: true, cpuEncoder: null, hwEncoders: [] },
  { id: 'aac', label: 'AAC audio · M4A', description: 'Audio only', ext: 'm4a', video: false, audio: true, cpuEncoder: null, hwEncoders: [] },
  { id: 'wav', label: 'WAV audio', description: 'Uncompressed audio', ext: 'wav', video: false, audio: true, cpuEncoder: null, hwEncoders: [] },
];

export function exportFormat(id: ExportFormatId): ExportFormat {
  return EXPORT_FORMATS.find((f) => f.id === id) ?? EXPORT_FORMATS[0];
}

/** Pick the encoder: preferred hardware encoder that passed detection, else the CPU encoder (if compiled in). */
export function pickEncoder(format: ExportFormat, useHardware: boolean, available: string[], hwWorking: string[]): string | null {
  if (useHardware) {
    const hw = format.hwEncoders.find((e) => hwWorking.includes(e));
    if (hw) return hw;
  }
  if (format.cpuEncoder && (available.length === 0 || available.includes(format.cpuEncoder))) return format.cpuEncoder;
  const hw = format.hwEncoders.find((e) => hwWorking.includes(e));
  return hw ?? format.cpuEncoder;
}

const Q = { high: 0, balanced: 1, small: 2 } as const;

function videoArgs(encoder: string, quality: ExportQuality, ffmpegMajor: number): string[] {
  const q = Q[quality];
  switch (encoder) {
    case 'libx264':
      return ['-c:v', 'libx264', '-preset', 'medium', '-crf', ['18', '21', '25'][q], '-pix_fmt', 'yuv420p', '-profile:v', 'high'];
    case 'h264_videotoolbox':
      return ['-c:v', 'h264_videotoolbox', '-q:v', ['72', '62', '50'][q], '-profile:v', 'high', '-pix_fmt', 'yuv420p'];
    case 'h264_nvenc':
      return ['-c:v', 'h264_nvenc', '-preset', 'p5', '-tune', 'hq', '-rc', 'vbr', '-cq', ['19', '22', '26'][q], '-b:v', '0', '-spatial-aq', '1', '-profile:v', 'high', '-pix_fmt', 'yuv420p'];
    case 'h264_qsv':
      return ['-c:v', 'h264_qsv', '-preset', 'slow', '-global_quality', ['19', '22', '26'][q], '-pix_fmt', 'nv12'];
    case 'h264_amf':
      return ffmpegMajor >= 7
        ? ['-c:v', 'h264_amf', '-usage', 'transcoding', '-quality', 'quality', '-rc', 'qvbr', '-qvbr_quality_level', ['19', '22', '26'][q], '-bf', '2', '-pix_fmt', 'yuv420p']
        : ['-c:v', 'h264_amf', '-rc', 'cqp', '-qp_i', ['18', '21', '25'][q], '-qp_p', ['20', '23', '27'][q], '-qp_b', ['22', '25', '29'][q]];
    case 'libx265':
      return ['-c:v', 'libx265', '-preset', 'medium', '-crf', ['21', '24', '28'][q], '-pix_fmt', 'yuv420p', '-tag:v', 'hvc1'];
    case 'hevc_videotoolbox':
      return ['-c:v', 'hevc_videotoolbox', '-q:v', ['68', '58', '46'][q], '-tag:v', 'hvc1', '-pix_fmt', 'yuv420p'];
    case 'hevc_nvenc':
      return ['-c:v', 'hevc_nvenc', '-preset', 'p5', '-tune', 'hq', '-rc', 'vbr', '-cq', ['22', '25', '29'][q], '-b:v', '0', '-tag:v', 'hvc1'];
    case 'hevc_qsv':
      return ['-c:v', 'hevc_qsv', '-preset', 'slow', '-global_quality', ['22', '25', '29'][q], '-tag:v', 'hvc1', '-pix_fmt', 'nv12'];
    case 'hevc_amf':
      return ['-c:v', 'hevc_amf', '-usage', 'transcoding', '-quality', 'quality', '-rc', 'cqp', '-qp_i', ['20', '23', '27'][q], '-qp_p', ['22', '25', '29'][q], '-tag:v', 'hvc1'];
    case 'libsvtav1':
      return ['-c:v', 'libsvtav1', '-preset', '6', '-crf', ['28', '33', '38'][q], '-pix_fmt', 'yuv420p10le', '-svtav1-params', 'tune=0'];
    case 'libaom-av1':
      return ['-c:v', 'libaom-av1', '-crf', ['26', '31', '36'][q], '-b:v', '0', '-cpu-used', '6', '-row-mt', '1'];
    case 'av1_nvenc':
      return ['-c:v', 'av1_nvenc', '-preset', 'p5', '-tune', 'hq', '-rc', 'vbr', '-cq', ['28', '32', '36'][q], '-b:v', '0'];
    case 'av1_qsv':
      return ['-c:v', 'av1_qsv', '-preset', 'slow', '-global_quality', ['28', '32', '36'][q]];
    case 'av1_amf':
      return ['-c:v', 'av1_amf', '-quality', 'quality', '-rc', 'cqp', '-qp_i', ['28', '32', '36'][q], '-qp_p', ['30', '34', '38'][q]];
    case 'libvpx-vp9':
      return ['-c:v', 'libvpx-vp9', '-crf', ['28', '32', '37'][q], '-b:v', '0', '-row-mt', '1', '-deadline', 'good', '-cpu-used', '4', '-pix_fmt', 'yuv420p'];
    case 'dnxhd':
      return ['-c:v', 'dnxhd', '-profile:v', 'dnxhr_hq', '-pix_fmt', 'yuv422p'];
    default:
      return ['-c:v', encoder];
  }
}

export interface ExportArgsInput {
  formatId: ExportFormatId;
  encoder: string | null;
  quality: ExportQuality;
  audioBitrateKbps: number;
  ffmpegMajor: number;
  /** The video output label from the graph, e.g. "[vout]". */
  videoLabel: string | null;
  audioLabel: string | null;
  output: string;
}

/**
 * Output-side arguments (maps, codecs, container flags). For GIF the palette pipeline is appended to the graph by the
 * caller via `gifTail()` and the video label must be the GIF label.
 */
export function buildExportOutputArgs(i: ExportArgsInput): string[] {
  const f = exportFormat(i.formatId);
  const args: string[] = [];
  if (f.video && i.videoLabel) args.push('-map', i.videoLabel);
  if (f.audio && i.audioLabel) args.push('-map', i.audioLabel);
  if (f.video && i.videoLabel) {
    switch (f.id) {
      case 'prores422':
        args.push('-c:v', 'prores_ks', '-profile:v', '2', '-vendor', 'apl0', '-pix_fmt', 'yuv422p10le');
        break;
      case 'prores422hq':
        args.push('-c:v', 'prores_ks', '-profile:v', '3', '-vendor', 'apl0', '-pix_fmt', 'yuv422p10le');
        break;
      case 'prores4444':
        args.push('-c:v', 'prores_ks', '-profile:v', '4', '-vendor', 'apl0', '-pix_fmt', 'yuva444p10le', '-alpha_bits', '16');
        break;
      case 'gif':
        args.push('-loop', '0');
        break;
      default:
        args.push(...videoArgs(i.encoder ?? f.cpuEncoder ?? 'libx264', i.quality, i.ffmpegMajor));
    }
  }
  if (f.audio && i.audioLabel) {
    const br = `${Math.round(i.audioBitrateKbps)}k`;
    switch (f.id) {
      case 'vp9':
        args.push('-c:a', 'libopus', '-b:a', br);
        break;
      case 'av1':
        args.push('-c:a', 'aac', '-b:a', br);
        break;
      case 'prores422':
      case 'dnxhr':
        args.push('-c:a', 'pcm_s16le');
        break;
      case 'prores422hq':
      case 'prores4444':
        args.push('-c:a', 'pcm_s24le');
        break;
      case 'mp3':
        args.push('-c:a', 'libmp3lame', '-b:a', br);
        break;
      case 'wav':
        args.push('-c:a', 'pcm_s16le');
        break;
      default:
        args.push('-c:a', 'aac', '-b:a', br);
    }
    args.push('-ar', '48000', '-ac', '2');
  }
  if (f.ext === 'mp4' || f.ext === 'mov' || f.ext === 'm4a') args.push('-movflags', '+faststart');
  args.push(i.output);
  return args;
}

/** GIF palette pipeline appended to the graph: [in] → [gif]. */
export function gifTail(inLabel: string, width: number, fps = 12): string {
  const w = Math.min(width, 640);
  return `${inLabel}fps=${fps},scale=${w}:-1:flags=lanczos,split[gifa][gifb];[gifa]palettegen=max_colors=256:stats_mode=diff[gifp];[gifb][gifp]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle[gif]`;
}

/** Rough size estimate for the summary (MB). Returns null when it can't be estimated (CRF). */
export function estimateSizeMB(formatId: ExportFormatId, duration: number, width: number, height: number, quality: ExportQuality, audioKbps: number): number {
  const px = width * height;
  const base1080 = 1920 * 1080;
  const q = [1.6, 1, 0.6][Q[quality]];
  const videoMbps: Record<ExportFormatId, number> = {
    h264: 12, hevc: 7, av1: 5, vp9: 6, prores422: 147, prores422hq: 220, prores4444: 330, dnxhr: 145, gif: 6, mp3: 0, aac: 0, wav: 0,
  };
  const v = (videoMbps[formatId] * q * px) / base1080;
  const a = formatId === 'wav' || formatId.startsWith('prores') || formatId === 'dnxhr' ? 1.536 : audioKbps / 1000;
  return ((v + (exportFormat(formatId).audio ? a : 0)) * duration) / 8;
}
