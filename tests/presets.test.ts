/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
import { describe, expect, it } from 'vitest';
import {
  boxForShortSide,
  buildAudioCodecArgs,
  buildEncodeArgs,
  buildEncodePasses,
  buildGifGraph,
  buildVideoCodecArgs,
  buildVideoFilters,
  commandPreview,
  convertSettings,
  convertTargetDetail,
  CONVERT_TARGETS,
  describeSettings,
  ENCODE_PRESETS,
  estimateSize,
  expectedDuration,
  fitSize,
  fmtNum,
  hwEncoderLabel,
  numberedPath,
  passLogToken,
  presetSettings,
  resolveVideoEncoder,
  splitArgs,
  suggestOutputPath,
  videoToolboxQuality,
  type EncodeSettings,
} from '@shared/presets';
import type { ProbeResult } from '@shared/types';

const CPU = ['libx264', 'libx265', 'libsvtav1', 'libvpx-vp9', 'prores_ks', 'dnxhd', 'gif', 'aac', 'libmp3lame', 'libopus', 'flac', 'alac', 'pcm_s16le', 'pcm_s24le'];
const ALL = [...CPU, 'h264_videotoolbox', 'hevc_videotoolbox', 'prores_videotoolbox', 'h264_nvenc', 'hevc_nvenc', 'av1_nvenc'];

function probe(p: Partial<ProbeResult> = {}): ProbeResult {
  return {
    path: '/media/in.mov',
    name: 'in.mov',
    size: 50_000_000,
    formatName: 'mov,mp4,m4a,3gp,3g2,mj2',
    duration: 60,
    streams: [
      { index: 0, type: 'video', codec: p.videoCodec ?? 'h264', width: p.width ?? 1920, height: p.height ?? 1080, fps: 30, pixFmt: 'yuv420p', bitRate: 8_000_000 },
      { index: 1, type: 'audio', codec: p.audioCodec ?? 'aac', sampleRate: 48000, channels: 2, channelLayout: 'stereo', bitRate: 192_000 },
    ],
    kind: 'video',
    width: 1920,
    height: 1080,
    fps: 30,
    videoCodec: 'h264',
    audioCodec: 'aac',
    hasVideo: true,
    hasAudio: true,
    previewable: true,
    ...p,
  };
}

const s = (patch: Partial<EncodeSettings> = {}, id = 'h264'): EncodeSettings => ({ ...presetSettings(id), ...patch });
const after = (args: string[], flag: string) => args[args.indexOf(flag) + 1];

describe('presets table', () => {
  it('every preset has a unique id and a complete settings object', () => {
    const ids = new Set(ENCODE_PRESETS.map((p) => p.id));
    expect(ids.size).toBe(ENCODE_PRESETS.length);
    for (const p of ENCODE_PRESETS) {
      expect(p.settings.presetId).toBe(p.id);
      const args = buildEncodeArgs('/in.mov', '/out.x', p.settings, probe(), ALL, ['h264_videotoolbox']);
      expect(args[args.length - 1]).toBe('/out.x');
      expect(args).toContain('-i');
    }
  });
});

describe('H.264 / hardware selection', () => {
  it('builds the tested libx264 CRF command', () => {
    const args = buildEncodeArgs('/in.mov', '/out.mp4', s(), probe(), ALL, []);
    expect(args.slice(0, 2)).toEqual(['-i', '/in.mov']);
    expect(args).toEqual(expect.arrayContaining(['-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-pix_fmt', 'yuv420p', '-profile:v', 'high']));
    expect(args).toEqual(expect.arrayContaining(['-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart']));
    expect(after(args, '-map')).toBe('0:V:0?');
    expect(args).toContain('0:a:0?');
  });

  it('auto picks the first detected hardware encoder, else falls back to CPU', () => {
    expect(resolveVideoEncoder('h264', 'auto', ALL, ['h264_videotoolbox']).encoder).toBe('h264_videotoolbox');
    expect(resolveVideoEncoder('h264', 'auto', ALL, ['h264_nvenc']).encoder).toBe('h264_nvenc');
    const none = resolveVideoEncoder('h264', 'auto', ALL, []);
    expect(none).toEqual({ encoder: 'libx264', hardware: false, fellBack: true });
    // A specific encoder that failed detection falls back too.
    expect(resolveVideoEncoder('hevc', 'hevc_nvenc', ALL, ['h264_videotoolbox'])).toEqual({ encoder: 'libx265', hardware: false, fellBack: true });
    // 'none' never uses hardware while a CPU encoder exists.
    expect(resolveVideoEncoder('h264', 'none', ALL, ['h264_videotoolbox']).encoder).toBe('libx264');
  });

  it('keeps the vendor when the codec changes (h264_nvenc → hevc_nvenc)', () => {
    expect(resolveVideoEncoder('hevc', 'h264_nvenc', ALL, ['h264_nvenc', 'hevc_nvenc']).encoder).toBe('hevc_nvenc');
  });

  it('uses hardware as a last resort when no CPU encoder is compiled in (LGPL build)', () => {
    const lgpl = ['h264_videotoolbox', 'aac'];
    expect(resolveVideoEncoder('h264', 'none', lgpl, ['h264_videotoolbox']).encoder).toBe('h264_videotoolbox');
  });

  it('VideoToolbox uses constant quality -q:v mapped from CRF', () => {
    const args = buildVideoCodecArgs(s({ hwAccel: 'auto' }), ALL, ['h264_videotoolbox']);
    expect(args).toEqual(['-c:v', 'h264_videotoolbox', '-q:v', '65', '-profile:v', 'high', '-pix_fmt', 'yuv420p']);
    expect(videoToolboxQuality(s({ videoCodec: 'hevc', crf: 24 }))).toBe(58);
    expect(videoToolboxQuality(s({ rateControl: 'quality', quality: 72 }))).toBe(72);
  });

  it('NVENC uses the tested vbr/cq recipe', () => {
    const args = buildVideoCodecArgs(s({ hwAccel: 'h264_nvenc', crf: 21 }), ALL, ['h264_nvenc']);
    expect(args).toEqual(['-c:v', 'h264_nvenc', '-preset', 'p5', '-tune', 'hq', '-rc', 'vbr', '-cq', '21', '-b:v', '0', '-spatial-aq', '1', '-profile:v', 'high', '-pix_fmt', 'yuv420p']);
  });

  it('AMF switches rate-control flags for ffmpeg 6', () => {
    const modern = buildVideoCodecArgs(s({ hwAccel: 'auto', crf: 21 }), [...ALL, 'h264_amf'], ['h264_amf'], { ffmpegMajor: 9 });
    expect(modern).toEqual(expect.arrayContaining(['-rc', 'qvbr', '-qvbr_quality_level', '21']));
    const legacy = buildVideoCodecArgs(s({ hwAccel: 'auto', crf: 21 }), [...ALL, 'h264_amf'], ['h264_amf'], { ffmpegMajor: 6 });
    expect(legacy).toEqual(expect.arrayContaining(['-rc', 'cqp', '-qp_i', '21', '-qp_p', '23', '-qp_b', '25']));
  });

  it('bitrate mode adds VBV limits for single-pass x264', () => {
    const args = buildVideoCodecArgs(s({ rateControl: 'bitrate', bitrateKbps: 6000 }), ALL, []);
    expect(args).toEqual(expect.arrayContaining(['-b:v', '6000k', '-maxrate', '9000k', '-bufsize', '12000k']));
    expect(args).not.toContain('-crf');
  });
});

describe('HEVC / AV1 / VP9 / intermediates', () => {
  it('tags HEVC hvc1 in MP4 and supports 10-bit', () => {
    const args = buildVideoCodecArgs(s({}, 'hevc-10bit'), ALL, []);
    expect(args).toEqual(expect.arrayContaining(['-c:v', 'libx265', '-crf', '22', '-pix_fmt', 'yuv420p10le', '-profile:v', 'main10', '-tag:v', 'hvc1']));
    const vt = buildVideoCodecArgs(s({ hwAccel: 'auto' }, 'hevc'), ALL, ['hevc_videotoolbox']);
    expect(vt).toEqual(['-c:v', 'hevc_videotoolbox', '-q:v', '58', '-pix_fmt', 'yuv420p', '-tag:v', 'hvc1']);
    const mkv = buildVideoCodecArgs(s({ container: 'mkv' }, 'hevc'), ALL, []);
    expect(mkv).not.toContain('-tag:v');
  });

  it('SVT-AV1 maps the speed preset and uses 10-bit', () => {
    const args = buildVideoCodecArgs(s({}, 'av1'), ALL, []);
    expect(args).toEqual(['-c:v', 'libsvtav1', '-preset', '6', '-crf', '32', '-pix_fmt', 'yuv420p10le', '-svtav1-params', 'tune=0']);
  });

  it('VP9 constant quality uses -b:v 0', () => {
    const args = buildVideoCodecArgs(s({}, 'vp9'), ALL, []);
    expect(args).toEqual(expect.arrayContaining(['-c:v', 'libvpx-vp9', '-crf', '32', '-b:v', '0', '-row-mt', '1', '-deadline', 'good', '-cpu-used', '4']));
  });

  it('ProRes and DNxHR use the tested profiles', () => {
    expect(buildVideoCodecArgs(s({}, 'prores-422hq'), ALL, [])).toEqual(['-c:v', 'prores_ks', '-profile:v', '3', '-vendor', 'apl0', '-pix_fmt', 'yuv422p10le']);
    expect(buildVideoCodecArgs(s({}, 'prores-4444'), ALL, [])).toEqual(['-c:v', 'prores_ks', '-profile:v', '4', '-vendor', 'apl0', '-pix_fmt', 'yuva444p10le', '-alpha_bits', '16']);
    expect(buildVideoCodecArgs(s({ hwAccel: 'auto' }, 'prores-422hq'), ALL, ['prores_videotoolbox'])).toEqual(['-c:v', 'prores_videotoolbox', '-profile:v', 'hq']);
    expect(buildVideoCodecArgs(s({}, 'dnxhr-hq'), ALL, [])).toEqual(['-c:v', 'dnxhd', '-profile:v', 'dnxhr_hq', '-pix_fmt', 'yuv422p']);
    const mov = buildEncodeArgs('/in.mp4', '/out.mov', s({}, 'prores-422'), probe(), ALL, []);
    expect(mov).toEqual(expect.arrayContaining(['-c:a', 'pcm_s16le']));
    expect(mov).not.toContain('-movflags');
  });
});

describe('scaling', () => {
  it('fit computes even dimensions from the probe and never upscales when asked', () => {
    expect(fitSize(1080, 1920, 1280, 720)).toEqual({ width: 406, height: 720 });
    expect(fitSize(1920, 1080, 3840, 2160, true)).toEqual({ width: 1920, height: 1080 });
    expect(buildVideoFilters(s({ width: 1280, height: 720 }), { width: 1920, height: 1080 })).toEqual(['scale=1280:720:flags=lanczos', 'setsar=1']);
    expect(buildVideoFilters(s({ width: 1280, height: 720 }), { width: 1080, height: 1920 })).toEqual(['scale=406:720:flags=lanczos', 'setsar=1']);
    expect(buildVideoFilters(s({ width: 3840, height: 2160, noUpscale: true }), { width: 1920, height: 1080 })).toEqual([]);
  });

  it('rounds odd requested sizes to even numbers', () => {
    expect(buildVideoFilters(s({ width: 1281, height: 721, scaleMode: 'stretch' }), null)).toEqual(['scale=1282:722:flags=lanczos', 'setsar=1']);
    expect(buildVideoFilters(s({ width: 853 }), null)).toEqual(['scale=854:-2:flags=lanczos', 'setsar=1']);
  });

  it('crops odd-sized sources to even dimensions for 4:2:0 encoders', () => {
    expect(buildVideoFilters(s(), { width: 1281, height: 721 })).toEqual(['crop=trunc(iw/2)*2:trunc(ih/2)*2']);
    expect(buildVideoFilters(s(), { width: 1280, height: 720 })).toEqual([]);
  });

  it('letterbox pads and fill crops to the exact frame, fps is appended', () => {
    expect(buildVideoFilters(s({ width: 1920, height: 1080, scaleMode: 'letterbox', fps: 25 }), { width: 1080, height: 1920 })).toEqual([
      'scale=1920:1080:force_original_aspect_ratio=decrease:force_divisible_by=2:flags=lanczos',
      'pad=1920:1080:(ow-iw)/2:(oh-ih)/2:color=black',
      'setsar=1',
      'fps=25',
    ]);
    expect(buildVideoFilters(s({ width: 1080, height: 1920, scaleMode: 'fill' }), { width: 1920, height: 1080 })).toEqual([
      'scale=1080:1920:force_original_aspect_ratio=increase:flags=lanczos',
      'crop=1080:1920',
      'setsar=1',
    ]);
  });

  it('orientation-aware converter boxes', () => {
    expect(boxForShortSide(720, { width: 1920, height: 1080 })).toEqual({ width: 1280, height: 720 });
    expect(boxForShortSide(720, { width: 1080, height: 1920 })).toEqual({ width: 720, height: 1280 });
    expect(boxForShortSide(480)).toEqual({ width: 854, height: 480 });
  });
});

describe('GIF', () => {
  it('uses one palettegen/paletteuse graph and drops audio', () => {
    const args = buildEncodeArgs('/in.mp4', '/out.gif', s({}, 'gif'), probe(), ALL, []);
    const graph = after(args, '-filter_complex');
    expect(graph).toBe(
      '[0:v]fps=12,scale=480:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=256:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle[gif]',
    );
    expect(args).toEqual(expect.arrayContaining(['-map', '[gif]', '-an', '-loop', '0']));
    expect(args).not.toContain('-c:a');
  });

  it('never upscales a small source', () => {
    expect(buildGifGraph(s({ width: 640, noUpscale: true }, 'gif'), { width: 320, height: 240 })).toContain('scale=320:-1');
  });
});

describe('two-pass', () => {
  it('splits into two argument lists sharing a pass-log placeholder', () => {
    const settings = s({ rateControl: 'bitrate', bitrateKbps: 3000, twoPass: true });
    const passes = buildEncodePasses('/in.mov', '/out.mp4', settings, probe(), ALL, [], { passLogId: 'job42' });
    expect(passes).toHaveLength(2);
    const [p1, p2] = passes;
    const token = passLogToken('job42');
    expect(token).toBe('@@passlog:job42@@');
    expect(p1).toEqual(expect.arrayContaining(['-pass', '1', '-passlogfile', token, '-an', '-f', 'null', '-']));
    expect(p1).not.toContain('/out.mp4');
    expect(p1).not.toContain('-maxrate');
    expect(p1).not.toContain('0:a:0?');
    expect(p2).toEqual(expect.arrayContaining(['-pass', '2', '-passlogfile', token, '-c:a', 'aac']));
    expect(p2[p2.length - 1]).toBe('/out.mp4');
  });

  it('uses -x265-params stats for x265', () => {
    const settings = s({ rateControl: 'bitrate', bitrateKbps: 2000, twoPass: true }, 'hevc');
    const [p1, p2] = buildEncodePasses('/in.mov', '/out.mp4', settings, probe(), ALL, [], { passLogId: 'x' });
    expect(after(p1, '-x265-params')).toBe("log-level=error:pass=1:stats='@@passlog:x@@.log'");
    expect(after(p2, '-x265-params')).toBe("log-level=error:pass=2:stats='@@passlog:x@@.log'");
    expect(p1).not.toContain('-pass');
  });

  it('stays single-pass for CRF mode and hardware encoders', () => {
    expect(buildEncodePasses('/in', '/out.mp4', s({ twoPass: true }), probe(), ALL, [], { passLogId: 'a' })).toHaveLength(1);
    const hw = s({ twoPass: true, rateControl: 'bitrate', hwAccel: 'auto' });
    const passes = buildEncodePasses('/in', '/out.mp4', hw, probe(), ALL, ['h264_videotoolbox'], { passLogId: 'b' });
    expect(passes).toHaveLength(1);
    expect(passes[0]).not.toContain('-pass');
  });
});

describe('remux, audio and trimming', () => {
  it('remux copies compatible streams and tags HEVC', () => {
    const args = buildEncodeArgs('/in.mkv', '/out.mp4', s({}, 'remux'), probe({ videoCodec: 'hevc', audioCodec: 'aac' }), ALL, []);
    expect(args).toEqual(expect.arrayContaining(['-c:v', 'copy', '-tag:v', 'hvc1', '-c:a', 'copy', '-write_tmcd', '0', '-movflags', '+faststart']));
    expect(args).not.toContain('-vf');
  });

  it('remux transcodes PCM audio to AAC for MP4 and VP9 for an H.264 → WebM remux', () => {
    const mp4 = buildEncodeArgs('/in.mov', '/out.mp4', s({}, 'remux'), probe({ audioCodec: 'pcm_s16le' }), ALL, []);
    expect(mp4).toEqual(expect.arrayContaining(['-c:v', 'copy', '-c:a', 'aac']));
    const webm = buildEncodeArgs('/in.mov', '/out.webm', s({ container: 'webm' }, 'remux'), probe(), ALL, []);
    expect(webm).toEqual(expect.arrayContaining(['-c:v', 'libvpx-vp9', '-c:a', 'libopus']));
  });

  it('uses AV1 when FFmpeg has no VP9 encoder (Windows Arm), for presets, conversions and remuxes', () => {
    const arm = ALL.filter((e) => e !== 'libvpx-vp9');
    const av1 = ['-c:v', 'libsvtav1', '-crf', '32', '-pix_fmt', 'yuv420p', '-c:a', 'libopus'];
    expect(buildEncodeArgs('/in.mov', '/out.webm', s({}, 'vp9'), probe(), arm, [])).toEqual(expect.arrayContaining(av1));
    expect(buildEncodeArgs('/in.mov', '/out.webm', convertSettings('webm', 'balanced', probe()), probe(), arm, [])).toEqual(expect.arrayContaining(av1));
    expect(buildEncodeArgs('/in.mov', '/out.webm', s({ container: 'webm' }, 'remux'), probe(), arm, [])).toEqual(expect.arrayContaining(['-c:v', 'libsvtav1']));
    expect(describeSettings(s({}, 'vp9'), probe(), arm, []).video).toBe('AV1 · CRF 32');
    const twoPass = s({ rateControl: 'bitrate', twoPass: true }, 'vp9');
    expect(buildEncodePasses('/in.mov', '/out.webm', twoPass, probe(), arm, [], { passLogId: 'a' }).map((p) => p.includes('libsvtav1'))).toEqual([true, true]);
    const webm = CONVERT_TARGETS.find((t) => t.id === 'webm')!;
    expect([convertTargetDetail(webm, arm), convertTargetDetail(webm, ALL), convertTargetDetail(webm, [])]).toEqual(['AV1 · Opus', webm.detail, webm.detail]);
  });

  it('audio presets extract the first audio stream', () => {
    const args = buildEncodeArgs('/in.mov', '/out.mp3', s({}, 'mp3'), probe(), ALL, []);
    expect(args).toEqual(['-i', '/in.mov', '-map', '0:a:0', '-vn', '-c:a', 'libmp3lame', '-b:a', '320k', '/out.mp3']);
    expect(buildAudioCodecArgs(s({ audioCodec: 'opus', sampleRate: 44100 }), ALL)).toEqual(['-c:a', 'libopus', '-b:a', '192k', '-vbr', 'on', '-ar', '48000']);
    expect(buildAudioCodecArgs(s({ removeAudio: true }), ALL)).toEqual(['-an']);
  });

  it('drops audio mapping when the source has none', () => {
    const args = buildEncodeArgs('/in.mov', '/out.mp4', s(), probe({ hasAudio: false, audioCodec: undefined }), ALL, []);
    expect(args).toContain('-an');
    expect(args).not.toContain('0:a:0?');
  });

  it('trims with input seeking and an output duration', () => {
    const settings = s({ trimStart: 5.5, trimEnd: 12 });
    const args = buildEncodeArgs('/in.mov', '/out.mp4', settings, probe(), ALL, []);
    expect(args.slice(0, 6)).toEqual(['-ss', '5.5', '-i', '/in.mov', '-t', '6.5']);
    expect(expectedDuration(settings, probe())).toBe(6.5);
    expect(expectedDuration(s({ trimStart: 50 }), probe())).toBe(10);
  });

  it('appends extra arguments before the output path', () => {
    const args = buildEncodeArgs('/in.mov', '/out.mp4', s({ extraArgs: `-metadata title="My clip" -tune film` }), probe(), ALL, []);
    expect(args.slice(-5)).toEqual(['-metadata', 'title=My clip', '-tune', 'film', '/out.mp4']);
  });
});

describe('converter targets', () => {
  it('MP4 balanced = x264 CRF 21 + AAC 192, hardware → quality mode', () => {
    const cpu = convertSettings('mp4', 'balanced', probe());
    expect(cpu).toMatchObject({ container: 'mp4', videoCodec: 'h264', crf: 21, audioBitrateKbps: 192, hwAccel: 'none' });
    const hw = convertSettings('mp4', 'high', probe(), { hardware: true });
    const args = buildEncodeArgs('/in.mov', '/out.mp4', hw, probe(), ALL, ['h264_videotoolbox']);
    expect(args).toEqual(expect.arrayContaining(['-c:v', 'h264_videotoolbox', '-q:v', '72']));
  });

  it('web-ready copies H.264/AAC and only adds faststart', () => {
    const args = buildEncodeArgs('/in.mov', '/out.mp4', convertSettings('web-ready', 'high', probe()), probe(), ALL, []);
    expect(args).toEqual(expect.arrayContaining(['-c:v', 'copy', '-c:a', 'copy', '-movflags', '+faststart']));
    const hevc = convertSettings('web-ready', 'high', probe({ videoCodec: 'hevc' }));
    expect(hevc.videoCodec).toBe('h264');
  });

  it('extract audio picks a container that can hold the stream without re-encoding', () => {
    expect(convertSettings('extract-audio', 'high', probe({ audioCodec: 'aac' }))).toMatchObject({ container: 'm4a', audioCodec: 'copy' });
    expect(convertSettings('extract-audio', 'high', probe({ audioCodec: 'pcm_s24le' }))).toMatchObject({ container: 'wav', audioCodec: 'copy' });
    expect(convertSettings('extract-audio', 'high', probe({ audioCodec: 'ac3' }))).toMatchObject({ container: 'm4a', audioCodec: 'aac' });
  });

  it('resolution limit is orientation-aware and never upscales', () => {
    const settings = convertSettings('mp4', 'balanced', probe({ width: 1080, height: 1920 }), { maxShortSide: 720 });
    expect(settings).toMatchObject({ width: 720, height: 1280, scaleMode: 'fit', noUpscale: true });
    expect(buildVideoFilters(settings, { width: 1080, height: 1920 })).toEqual(['scale=720:1280:flags=lanczos', 'setsar=1']);
  });
});

describe('helpers', () => {
  it('suggests output paths and never overwrites the source', () => {
    expect(suggestOutputPath('/a/b/clip.mov', '/out', 'mp4')).toBe('/out/clip.mp4');
    expect(suggestOutputPath('/a/b/clip.mov', null, 'mp4')).toBe('/a/b/clip.mp4');
    expect(suggestOutputPath('/a/b/clip.mp4', '', 'mp4')).toBe('/a/b/clip_converted.mp4');
    expect(suggestOutputPath('C:\\Videos\\clip.mkv', 'D:\\Out', '.mp4')).toBe('D:\\Out\\clip.mp4');
    expect(numberedPath('/out/clip.mp4', 2)).toBe('/out/clip (2).mp4');
  });

  it('splits extra args with quotes', () => {
    expect(splitArgs(`-a 1 -b "two words" -c 'x y' ""`)).toEqual(['-a', '1', '-b', 'two words', '-c', 'x y', '']);
    expect(splitArgs('   ')).toEqual([]);
  });

  it('formats numbers without exponents', () => {
    expect(fmtNum(1e-7)).toBe('0');
    expect(fmtNum(29.97)).toBe('29.97');
    expect(fmtNum(12)).toBe('12');
  });

  it('quotes the preview command for the shell', () => {
    expect(commandPreview(['-i', '/My Videos/a,b.mov', '-map', '0:V:0?', '/out.mp4'])).toBe("ffmpeg -i '/My Videos/a,b.mov' -map '0:V:0?' /out.mp4");
    expect(commandPreview(['-i', 'C:\\My Videos\\a.mov'], 'win32')).toBe('ffmpeg -i "C:\\My Videos\\a.mov"');
  });

  it('estimates bitrate-mode sizes', () => {
    const size = estimateSize(s({ rateControl: 'bitrate', bitrateKbps: 8000, audioBitrateKbps: 192 }), probe());
    expect(size).toBe(Math.round((8192 * 1000 * 60) / 8));
    expect(estimateSize(s(), probe())).toBeNull();
    expect(estimateSize(s({}, 'wav'), probe())).toBe(Math.round((48000 * 2 * 16 * 60) / 8));
  });

  it('estimates ProRes sizes from the published data rates', () => {
    // ProRes 422 HQ at 1080p29.97 ≈ 220 Mb/s video + PCM 24-bit stereo 48 kHz.
    const size = estimateSize(s({ fps: 29.97 }, 'prores-422hq'), probe());
    expect(size).toBe(Math.round(((220_000 + 2304) * 1000 * 60) / 8));
  });

  it('writes audio-only output when the source has no video', () => {
    const args = buildEncodeArgs('/in.wav', '/out.mp4', s(), probe({ hasVideo: false, videoCodec: undefined, kind: 'audio' }), ALL, []);
    expect(args).toContain('-vn');
    expect(args).not.toContain('libx264');
    expect(args).toEqual(expect.arrayContaining(['-c:a', 'aac']));
  });

  it('labels hardware encoders', () => {
    expect(hwEncoderLabel('h264_videotoolbox')).toBe('Apple VideoToolbox · H.264');
    expect(hwEncoderLabel('av1_nvenc')).toBe('NVIDIA NVENC · AV1');
    expect(hwEncoderLabel('libx264')).toBe('libx264');
  });
});
