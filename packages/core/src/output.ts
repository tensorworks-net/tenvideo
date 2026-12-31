// Output formats. The renderer hands every finished frame, as raw RGBA, to one sink per format asked for; each
// sink is an FFmpeg process reading the frames from a pipe and writing a file. Nothing lossy ever sits between
// the compositor and an encoder, and one render pass can write several formats at once (an MP4 for the web and a
// ProRes master, say, or a video and its sound as a separate file).
//
//   render(film, { formats: [mp4({ chroma: '4:4:4' }), wav()] })      // a sharp screen recording, and its sound
//
// RGB becomes YUV with the BT.709 matrix into limited range, and every file is tagged so players do not guess.
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { basename, dirname, extname, join } from 'node:path';
import { threadId } from 'node:worker_threads';
import type { AudioClip } from './audio.ts';
import { audioMix, type AudioMix } from './mix.ts';
import { encoderWorks, hardwareArgs, hasEncoder, runFfmpeg } from './ffmpeg.ts';
import type { Logger } from './source.ts';
import { framePattern } from './store.ts';
import { TenvideoError } from './types.ts';

export interface OutputContext {
  readonly width: number;        // pixels
  readonly height: number;
  readonly fps: number;
  readonly frames: number;
  readonly duration: number;     // seconds: frames / fps
  readonly audio?: AudioMix;     // the mixed sound, if the composition has any (inputs numbered from 1)
  readonly clips: readonly AudioClip[];   // the same sound as clips in the file's time (empty when muted or silent)
  readonly preview: boolean;
  readonly log: Logger;
  // How the frames will come: 8 bits a channel, or 16 (only ever for a format that says it takes them, from a
  // render whose frames have more than 8 in them: one with motion blur, supersampling or linear light)
  readonly depth?: 8 | 16;
}

export interface Sink {
  readonly path: string;
  // One frame, top row first: width × height × 4 bytes of RGBA, or for a context with `depth: 16` as many 16-bit
  // numbers in the machine's byte order (never called for a format with `video: false`)
  write(pixels: Buffer): Promise<void>;
  finish(): Promise<void>;
  abort(): void;
}

export interface OutputFormat {
  readonly name: string;           // 'mp4', 'prores'…: also the name the CLI knows it by
  readonly extension: string;      // '.mp4'; '' when it writes a folder
  readonly alpha: boolean;         // keeps transparency (its frames arrive unpremultiplied)
  readonly even: boolean;          // needs an even width and height (4:2:0 video)
  readonly description: string;
  readonly video?: boolean;        // false: a sound file, which is given no frames. Default true
  // 16: it can take frames as 16 bits a channel and is given them when the render has them (OutputContext.depth
  // says which it is to be). Default 8
  readonly depth?: 8 | 16;
  // The sound on its own, encoded as this format encodes it: what a video made in parts is joined with (parts.ts).
  // Only for formats whose encoded parts can be put one after another
  readonly partSound?: () => OutputFormat;
  // why this machine cannot write it (no encoder for it), or undefined when it can
  check?(): string | undefined;
  open(path: string, context: OutputContext): Sink;
}

const tags = ['-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-color_range', 'tv'];
const toYuv = (format: string) =>
  `scale=in_range=full:out_range=tv:out_color_matrix=bt709:flags=accurate_rnd+full_chroma_int+full_chroma_inp,format=${format},` +
  // (the frames carry the tags too: older FFmpegs otherwise write some containers untagged, whatever the options say)
  'setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709';

// A bitrate as bits a second: 8_000_000, '8M', '800k'
export function parseBitrate(value: number | string): number {
  const match = String(value).trim().match(/^(\d+(?:\.\d+)?)\s*([kKmMgG]?)(?:bit\/s|bps|b)?$/);
  const bits = match ? Number(match[1]) * ({ '': 1, k: 1e3, m: 1e6, g: 1e9 } as Record<string, number>)[match[2].toLowerCase()] : NaN;
  if (!(bits > 0)) throw new TenvideoError(`"${value}" is not a bitrate (write it as 8M, 800k or a number of bits a second)`);
  return Math.round(bits);
}
// -b:v and the limits that keep a bitrate near its target
const rateArgs = (bits: number) => ['-b:v', String(bits), '-maxrate', String(Math.round(bits * 1.5)), '-bufsize', String(bits * 2)];

interface FfmpegSinkOptions {
  label: string;
  video: readonly string[];               // filters and codec for the picture
  audio: readonly string[] | false;       // the sound's codec, or false for a format with none
  filterComplex?: string;                 // a whole graph for the picture ([0:v] in, [vout] out), instead of -vf in `video`
  fps?: number;                           // the file's frame rate, when it is not the render's
  // The frames keep their transparency (and arrive unpremultiplied). Without it the fourth byte of each pixel is
  // not read at all, so the picture is the frame over black for every encoder, a GIF's palette included
  alpha?: boolean;
  // `path` is a folder, and FFmpeg writes numbered pictures into it named after this pattern ('%06d.png')
  frames?: string;
  before?: readonly string[];             // options that go before the inputs (a hardware device to open)
}

export interface Staged { target: string; commit(): void; discard(): void }
const tag = () => `${process.pid}-${threadId}-${randomBytes(3).toString('hex')}`;

// A file is written under another name beside it and renamed into place when it is whole: a render that fails or
// is cancelled leaves the file from before as it was, and nothing ever sees half a video under the real name.
export function stageFile(path: string): Staged {
  mkdirSync(dirname(path), { recursive: true });
  const ext = extname(path), target = join(dirname(path), `.${basename(path, ext)}.part-${tag()}${ext}`);
  return { target, commit: () => renameSync(target, path), discard: () => rmSync(target, { force: true }) };
}
// …and a folder of frames is written into a folder beside it, whose frames replace the numbered frames there once
// all are written (frames left from a longer render before are taken away; other files in the folder stay)
function stageFolder(folder: string, pattern: string): Staged {
  const part = `${folder}.part-${tag()}`;
  mkdirSync(part, { recursive: true });
  return {
    target: join(part, pattern),
    commit() {
      mkdirSync(folder, { recursive: true });
      for (const name of readdirSync(folder)) if (numbered.test(name)) rmSync(join(folder, name), { force: true });
      for (const name of readdirSync(part)) renameSync(join(part, name), join(folder, name));
      rmSync(part, { recursive: true, force: true });
    },
    discard: () => rmSync(part, { recursive: true, force: true })
  };
}
// the names of a sequence's frames: 000000.png, 000001.jpg…
export const numbered = /^\d{6}\.(png|jpg|webp)$/;

const endian = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1 ? 'le' : 'be';

// A sink that pipes frames to FFmpeg, with the mixed sound as further inputs
export function ffmpegSink(path: string, context: OutputContext, options: FfmpegSinkOptions): Sink {
  const sound = options.audio !== false ? context.audio : undefined;
  const graphs = [options.filterComplex, sound?.filter].filter(Boolean).join(';');
  const staged = options.frames ? stageFolder(path, options.frames) : stageFile(path);
  const running = runFfmpeg([
    ...(options.before ?? []),
    // (16-bit frames are rgba64 either way: without transparency their alpha is all ones, and no format here that takes them reads it)
    '-f', 'rawvideo', '-pix_fmt', context.depth === 16 ? `rgba64${endian}` : options.alpha ? 'rgba' : 'rgb0', '-s', `${context.width}x${context.height}`, '-framerate', String(context.fps), '-i', 'pipe:0',
    ...(sound?.inputs.flat() ?? []),
    ...(graphs ? ['-filter_complex', graphs] : []),
    '-map', options.filterComplex ? '[vout]' : '0:v', ...(sound ? ['-map', `[${sound.label}]`] : []),
    ...options.video, ...(sound && options.audio ? options.audio : []),
    '-r', String(options.fps ?? context.fps), staged.target
  ], options.label);
  running.onProgress = frame => context.log.progress(`encoding ${options.label}`, frame, context.frames);
  const stdin = running.child.stdin;
  let failed: unknown;
  running.done.catch(error => { failed = error; });
  // (rejects once FFmpeg is gone, with its error if it had one: what a write waiting on a dead pipe is told)
  const stopped = running.done.then(() => { throw new TenvideoError(`${options.label}: FFmpeg stopped before the last frame`); });
  stopped.catch(() => {});
  return {
    path,
    async write(pixels) {
      if (failed) throw failed;
      if (stdin.write(pixels)) return;
      // (a pipe that breaks says only "EPIPE": what FFmpeg printed on its way out is the reason worth giving)
      try { await Promise.race([once(stdin, 'drain'), stopped]); }
      catch (error) { await stopped.catch(reason => { throw reason; }); throw error; }
    },
    async finish() {
      stdin.end();
      try { await running.done; } catch (error) { staged.discard(); throw error; }
      staged.commit();
    },
    abort() {
      running.child.kill('SIGKILL');
      if (running.child.exitCode !== null || running.child.signalCode !== null) staged.discard();
      else running.child.once('close', () => staged.discard());
    }
  };
}

// A sink that writes only the sound: FFmpeg reads the composition's sound files and mixes them, and no frames come
function soundSink(path: string, context: OutputContext, label: string, codec: readonly string[]): Sink {
  const mix = audioMix(context.clips, context.duration, 0);
  if (!mix) throw new TenvideoError(`there is no sound to write as ${label}`);
  const staged = stageFile(path);
  const running = runFfmpeg([...mix.inputs.flat(), '-filter_complex', mix.filter, '-map', `[${mix.label}]`, ...codec, staged.target], label);
  running.child.stdin.end();
  return {
    path,
    async write() { throw new TenvideoError(`${label} is a sound file: it takes no frames`); },
    async finish() {
      try { await running.done; } catch (error) { staged.discard(); throw error; }
      staged.commit();
    },
    abort() {
      running.child.kill('SIGKILL');
      if (running.child.exitCode !== null || running.child.signalCode !== null) staged.discard();
      else running.child.once('close', () => staged.discard());
    }
  };
}

interface Traits { alpha?: boolean; even?: boolean; video?: boolean; depth?: 8 | 16; check?: () => string | undefined; partSound?: () => OutputFormat }
const format = (name: string, extension: string, description: string, { alpha = false, even = true, video = true, depth = 8, check, partSound }: Traits, open: OutputFormat['open']): OutputFormat =>
  ({ name, extension, description, alpha, even, video, depth, check, partSound, open });
const needs = (...encoders: string[]) => () => encoders.some(hasEncoder) ? undefined : `this FFmpeg has no ${encoders.join(' or ')} encoder`;

// ---- video ----

// Where a video is encoded: 'auto' tries the hardware encoders this platform may have (each once, with a few
// frames, to see it really works), then the software one; 'gpu' insists on hardware; or name the kind.
export type VideoEncoder = 'auto' | 'gpu' | 'software' | HardwareEncoder;
export type HardwareEncoder = 'nvenc' | 'qsv' | 'vaapi' | 'videotoolbox';
export type X264Preset = 'ultrafast' | 'superfast' | 'veryfast' | 'faster' | 'fast' | 'medium' | 'slow' | 'slower' | 'veryslow' | 'placebo';
export const videoEncoders: readonly VideoEncoder[] = ['auto', 'gpu', 'software', 'nvenc', 'qsv', 'vaapi', 'videotoolbox'];
const x264Presets: readonly X264Preset[] = ['ultrafast', 'superfast', 'veryfast', 'faster', 'fast', 'medium', 'slow', 'slower', 'veryslow', 'placebo'];
const hardwareNames: Record<HardwareEncoder, string> = { nvenc: 'NVENC', qsv: 'Quick Sync', vaapi: 'VAAPI', videotoolbox: 'VideoToolbox' };

// The hardware encoders worth trying here, in the order 'auto' tries them
export const hardwareEncoders = (): HardwareEncoder[] =>
  process.platform === 'darwin' ? ['videotoolbox'] : process.platform === 'linux' ? ['nvenc', 'qsv', 'vaapi'] : ['nvenc', 'qsv'];

// The hardware encoder to use for `codec` at this size, if the options allow one and it works; why not, otherwise
function chooseHardware(codec: 'h264' | 'hevc', encoder: VideoEncoder, chroma: '4:2:0' | '4:4:4', width: number, height: number): { kind?: HardwareEncoder; why?: string } {
  if (encoder === 'software') return {};
  const kinds = encoder === 'auto' || encoder === 'gpu' ? hardwareEncoders() : [encoder];
  // (most hardware stops at 4096 px a side for H.264; of the hardware encoders only NVENC does 4:4:4, and only H.264)
  const limit = codec === 'hevc' ? 8192 : 4096;
  if (Math.max(width, height) > limit) return { why: `the hardware encoders cannot encode ${width}×${height} as ${codec === 'hevc' ? 'H.265' : 'H.264'}` };
  // (and each has a smallest frame, which differs by chip and codec: a GTX 1060 refuses 32×32 as H.264 and 64×256
  // as H.265. Under 256 px a side the software encoders are as quick, so small frames never go to hardware)
  if (Math.min(width, height) < 256) return { why: `${width}×${height} is too small for the hardware encoders (some refuse a side under 256 px)` };
  if (width % 2 || height % 2) return { why: `the hardware encoders need an even width and height, not ${width}×${height}` };
  for (const kind of kinds) {
    if (chroma === '4:4:4' && !(kind === 'nvenc' && codec === 'h264')) continue;
    if (encoderWorks(`${codec}_${kind}`)) return { kind };
  }
  return { why: chroma === '4:4:4' ? `no working hardware encoder for ${codec} 4:4:4 here (only NVENC does it, for H.264)` : `no working ${kinds.map(kind => `${codec}_${kind}`).join(', ')} on this machine` };
}

export interface Mp4Options {
  codec?: 'h264' | 'hevc';                  // Default h264, which plays everywhere; hevc is H.265 Main10, about half the size
  encoder?: VideoEncoder;                   // Default auto: hardware that works and fits the frame, else x264/x265
  quality?: 'high' | 'draft';               // Default high (visually lossless); draft is quick and smaller, as are previews
  crf?: number;                             // the encoder's quality number, instead of `quality`'s
  bitrate?: number | string;                // a target bitrate (8_000_000 or '8M') instead of a quality number
  preset?: X264Preset;                      // x264/x265's speed. Default slow (veryfast for drafts). Hardware keeps its own
  // 4:4:4 keeps every pixel's colour, so coloured text and thin lines in screen recordings stay sharp; 4:2:0 (the
  // default) halves colour resolution and is what every player takes. 4:4:4 plays in browsers that decode in software
  chroma?: '4:2:0' | '4:4:4';
  audioBitrate?: number | string;           // AAC. Default 192k
}

// H.264 or H.265 in an MP4, fast start: what browsers, phones and social sites play
export function mp4({ codec = 'h264', encoder = 'auto', quality, crf, bitrate: rate, preset, chroma = '4:2:0', audioBitrate = '192k' }: Mp4Options = {}): OutputFormat {
  if (!videoEncoders.includes(encoder)) throw new TenvideoError(`mp4: encoder is one of ${videoEncoders.join(', ')}, not "${encoder}"`);
  if (preset !== undefined && !x264Presets.includes(preset)) throw new TenvideoError(`mp4: preset is one of ${x264Presets.join(', ')}, not "${preset}"`);
  if (chroma !== '4:2:0' && chroma !== '4:4:4') throw new TenvideoError(`mp4: chroma is '4:2:0' or '4:4:4', not "${chroma}"`);
  const bits = rate === undefined ? undefined : parseBitrate(rate), audioBits = parseBitrate(audioBitrate);
  const full = chroma === '4:4:4', hevc = codec === 'hevc';
  const software = hevc ? 'libx265' : 'libx264';
  const name = hevc ? 'hevc' : 'mp4';
  const description = `${hevc ? 'H.265 Main10' : 'H.264'} MP4${full ? ' 4:4:4 (sharp colour; not every player)' : hevc ? ' (smaller; Apple-compatible)' : ' (plays everywhere)'}`;
  const check = () => hasEncoder(software) || hardwareEncoders().some(kind => hasEncoder(`${codec}_${kind}`)) ? undefined : `this FFmpeg has no ${software} encoder`;
  // (16-bit frames into 8-bit H.264 are dithered on the way by FFmpeg, which keeps a smooth ramp smooth)
  return format(name, '.mp4', description, { even: !full, depth: 16, check, partSound: () => aac({ bitrate: audioBits }) }, (path, context) => {
    const draft = (quality ?? (context.preview ? 'draft' : 'high')) === 'draft';
    const { kind, why } = chooseHardware(codec, encoder, chroma, context.width, context.height);
    if (!kind && encoder !== 'auto' && encoder !== 'software') throw new TenvideoError(`${why} (use encoder: 'auto' or 'software')`);
    if (!kind && !hasEncoder(software)) throw new TenvideoError(`this FFmpeg has no ${software} encoder${why ? `, and ${why}` : ''}`);
    const gop = ['-g', String(Math.round(context.fps * 2))];
    // (the quality number: x264's scale, which the hardware encoders' quantizers roughly follow)
    const q = String(crf ?? (hevc ? (draft ? 22 : 16) : draft ? 18 : 14));
    let video: string[], before: string[] = [];
    if (!kind) {
      const speed = preset ?? (draft ? 'veryfast' : 'slow');
      const amount = bits ? rateArgs(bits) : ['-crf', q];
      video = hevc
        // (10-bit: the RGB frames lose less to rounding)
        ? ['-vf', toYuv(full ? 'yuv444p10le' : 'yuv420p10le'), '-c:v', software, '-preset', speed, ...amount, '-profile:v', full ? 'main444-10' : 'main10', '-x265-params', 'log-level=error']
        : ['-vf', toYuv(full ? 'yuv444p' : 'yuv420p'), '-c:v', software, '-preset', speed, ...amount, ...(draft ? [] : ['-x264-params', 'aq-mode=3:deblock=-1,-1']), '-profile:v', full ? 'high444' : 'high'];
    } else {
      const encoderName = `${codec}_${kind}`, yuv = hevc ? 'p010le' : full ? 'yuv444p' : 'nv12';
      before = hardwareArgs(encoderName, yuv).before;
      // (the frame is made YUV in software, exactly as for x264, and only then handed over: uploaded, for VAAPI)
      const filter = toYuv(yuv) + (kind === 'vaapi' ? ',hwupload' : '');
      const profile = ['-profile:v', hevc ? 'main10' : full ? 'high444p' : 'high'];
      let amount: string[];
      if (kind === 'nvenc') {
        amount = bits ? ['-rc', 'vbr', ...rateArgs(bits)] : ['-rc', 'vbr', '-cq', q, '-b:v', '0', ...(draft || hevc ? [] : ['-maxrate', '200M', '-bufsize', '400M'])];
        amount.unshift('-preset', draft ? 'p4' : 'p7', ...(draft ? [] : hevc ? ['-tune', 'hq'] : ['-tune', 'hq', '-spatial-aq', '1', '-bf', '3']));
      } else if (kind === 'qsv') {
        amount = ['-preset', draft ? 'faster' : 'slower', ...(bits ? rateArgs(bits) : ['-global_quality', q])];
      } else if (kind === 'vaapi') {
        amount = bits ? ['-rc_mode', 'VBR', ...rateArgs(bits)] : ['-rc_mode', 'CQP', '-qp', q];
      } else {
        // (VideoToolbox's quality setting is Apple Silicon only: a bitrate works on every Mac. Without one it is
        // worked out from the frame: about 0.15 bits a pixel for a master, half that for a draft)
        amount = rateArgs(bits ?? Math.round(context.width * context.height * context.fps * (draft ? 0.07 : 0.15) * (hevc ? 0.7 : 1)));
        amount.push('-allow_sw', '0');
      }
      video = ['-vf', filter, '-c:v', encoderName, ...amount, ...profile];
    }
    return ffmpegSink(path, context, {
      label: `${hevc ? 'H.265' : 'H.264'}${full ? ' 4:4:4' : ''} (${kind ? hardwareNames[kind] : software})`,
      before,
      video: [...video, ...(hevc ? ['-tag:v', 'hvc1'] : []), ...gop, ...tags, '-movflags', '+faststart'],
      audio: ['-c:a', 'aac', '-b:a', String(audioBits)]
    });
  });
}

export interface Av1Options {
  encoder?: 'auto' | 'svt' | 'aom';         // Default auto: SVT-AV1 (fast) where it is and the frame is 64 px or more a side, else libaom
  quality?: 'high' | 'draft';
  crf?: number;                             // 0 to 63, lower is better. Default 28 (38 for drafts)
  bitrate?: number | string;                // a target bitrate instead of a quality number
  preset?: number;                          // speed: SVT-AV1's 0 (slowest) to 13, libaom's cpu-used 0 to 8. Default 6 (10 for drafts; libaom 4 and 8)
  audioBitrate?: number | string;           // AAC. Default 192k
}

// AV1 in an MP4: about a third smaller than H.264 for the same picture, slow to encode; plays in current browsers
export function av1({ encoder = 'auto', quality, crf, bitrate: rate, preset, audioBitrate = '192k' }: Av1Options = {}): OutputFormat {
  if (!['auto', 'svt', 'aom'].includes(encoder)) throw new TenvideoError(`av1: encoder is auto, svt or aom, not "${encoder}"`);
  if (crf !== undefined && !(crf >= 0 && crf <= 63)) throw new TenvideoError('av1: crf is a number from 0 to 63');
  const bits = rate === undefined ? undefined : parseBitrate(rate), audioBits = parseBitrate(audioBitrate);
  return format('av1', '.mp4', 'AV1 MP4 (small; slow to encode)', { depth: 16, check: needs('libsvtav1', 'libaom-av1'), partSound: () => aac({ bitrate: audioBits }) }, (path, context) => {
    const draft = (quality ?? (context.preview ? 'draft' : 'high')) === 'draft';
    // (SVT-AV1 refuses frames under 64 px a side)
    const svt = encoder === 'svt' || (encoder === 'auto' && hasEncoder('libsvtav1') && Math.min(context.width, context.height) >= 64);
    const name = svt ? 'libsvtav1' : 'libaom-av1';
    if (!hasEncoder(name)) throw new TenvideoError(`this FFmpeg has no ${name} encoder`);
    const q = String(crf ?? (draft ? 38 : 28));
    const video = svt
      ? ['-c:v', name, '-preset', String(preset ?? (draft ? 10 : 6)), ...(bits ? ['-b:v', String(bits)] : ['-crf', q]), '-svtav1-params', 'tune=0']
      : ['-c:v', name, '-cpu-used', String(preset ?? (draft ? 8 : 4)), '-row-mt', '1', ...(bits ? rateArgs(bits) : ['-crf', q, '-b:v', '0'])];
    return ffmpegSink(path, context, {
      label: `AV1 (${name})`,
      video: ['-vf', toYuv('yuv420p10le'), ...video, '-g', String(Math.round(context.fps * 4)), ...tags, '-movflags', '+faststart'],
      audio: ['-c:a', 'aac', '-b:a', String(audioBits)]
    });
  });
}

export interface ProresOptions {
  alpha?: boolean;        // keep transparency (ProRes 4444 with an alpha channel). Default false
  profile?: 'proxy' | 'lt' | 'standard' | 'hq' | '4444' | '4444xq';   // Default 4444
}
const proresProfiles = { proxy: 0, lt: 1, standard: 2, hq: 3, '4444': 4, '4444xq': 5 } as const;

// ProRes in a QuickTime file: an editing master. 4444 keeps full colour resolution (10-bit 4:4:4), so coloured text
// and thin lines stay sharp, and can carry transparency. Large and slow to encode.
export function prores({ alpha = false, profile = '4444' }: ProresOptions = {}): OutputFormat {
  const full = profile === '4444' || profile === '4444xq';
  if (alpha && !full) throw new TenvideoError('prores: only the 4444 profiles carry transparency');
  return format(alpha ? 'prores-alpha' : 'prores', '.mov', `ProRes ${profile} master${alpha ? ' with transparency' : ''}`, { alpha, even: !full, depth: 16, check: needs('prores_ks'), partSound: () => wav() }, (path, context) => {
    if (!hasEncoder('prores_ks')) throw new TenvideoError('this FFmpeg has no prores_ks encoder');
    return ffmpegSink(path, context, {
      label: `ProRes ${profile}`, alpha,
      video: ['-vf', toYuv(alpha ? 'yuva444p10le' : full ? 'yuv444p10le' : 'yuv422p10le'), '-c:v', 'prores_ks', '-profile:v', String(proresProfiles[profile]), '-vendor', 'apl0', ...tags],
      audio: ['-c:a', 'pcm_s16le']
    });
  });
}

export interface WebmOptions {
  alpha?: boolean;        // keep transparency. Default false
  crf?: number;           // quality, lower is better. Default 24 (32 for drafts)
  bitrate?: number | string;      // a target bitrate instead of a quality number
  audioBitrate?: number | string; // Opus. Default 160k
}
// VP9 in a WebM: open, plays in browsers, and can carry transparency for video laid over a page
export function webm({ alpha = false, crf, bitrate: rate, audioBitrate = '160k' }: WebmOptions = {}): OutputFormat {
  const bits = rate === undefined ? undefined : parseBitrate(rate), audioBits = parseBitrate(audioBitrate);
  return format(alpha ? 'webm-alpha' : 'webm', '.webm', `VP9 WebM${alpha ? ' with transparency' : ''}`, { alpha, depth: 16, check: needs('libvpx-vp9') }, (path, context) => {
    if (!hasEncoder('libvpx-vp9')) throw new TenvideoError('this FFmpeg has no libvpx-vp9 encoder');
    return ffmpegSink(path, context, {
      label: 'VP9', alpha,
      video: ['-vf', toYuv(alpha ? 'yuva420p' : 'yuv420p'), '-c:v', 'libvpx-vp9', ...(bits ? ['-b:v', String(bits)] : ['-b:v', '0', '-crf', String(crf ?? (context.preview ? 32 : 24))]), '-row-mt', '1', '-deadline', context.preview ? 'realtime' : 'good', '-cpu-used', context.preview ? '8' : '2', ...tags, '-g', String(Math.round(context.fps * 2))],
      audio: hasEncoder('libopus') ? ['-c:a', 'libopus', '-b:a', String(audioBits)] : ['-c:a', 'libvorbis', '-q:a', '6']
    });
  });
}

export interface GifOptions {
  fps?: number;           // Default: the render's, up to 30
  width?: number;         // pixels: scaled down to this width. Default: the render's
  // how often it plays: true for ever (the default), false once, or a number of times in all
  loop?: boolean | number;
}
// An animated GIF, with a palette made from the whole clip. No sound, 256 colours: for short loops
export function gif({ fps, width, loop = true }: GifOptions = {}): OutputFormat {
  if (typeof loop === 'number' && !(Number.isInteger(loop) && loop >= 1)) throw new TenvideoError('gif: loop is true, false or how many times it plays (1 or more)');
  // (the GIF's own count is of repeats after the first showing, with 0 meaning for ever and -1 none)
  const repeats = loop === true ? 0 : loop === false || loop === 1 ? -1 : loop - 1;
  return format('gif', '.gif', 'animated GIF (256 colours, no sound)', { even: false, check: needs('gif') }, (path, context) => {
    const rate = Math.min(fps ?? 30, context.fps);
    const resize = width && width < context.width ? `,scale=${width}:-1:flags=lanczos` : '';
    return ffmpegSink(path, context, {
      label: 'GIF', fps: rate,
      filterComplex: `[0:v]fps=${rate}${resize},split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle[vout]`,
      video: ['-loop', String(repeats)],
      audio: false
    });
  });
}

// ---- frames as pictures ----

// a folder of numbered pictures (000000.png…) written by FFmpeg's image muxer
const sequence = (path: string, context: OutputContext, label: string, extension: string, alpha: boolean, video: readonly string[]) =>
  ffmpegSink(path, context, { label, alpha, frames: framePattern.replace('.png', extension), video: [...video, '-start_number', '0', '-f', 'image2'], audio: false });

export interface PngSequenceOptions {
  depth?: 8 | 16;         // 16: 16 bits a channel, from a render whose frames have them (twice the size). Default 8
}
// Every frame as a PNG in a folder (000000.png…), losslessly, with transparency: for another tool to pick up
export function pngSequence({ depth = 8 }: PngSequenceOptions = {}): OutputFormat {
  if (depth !== 8 && depth !== 16) throw new TenvideoError('pngSequence: depth is 8 or 16');
  return format(depth === 16 ? 'png16' : 'png', '', `a folder of PNG frames (lossless, with transparency${depth === 16 ? ', 16 bits a channel' : ''})`, { alpha: true, even: false, depth, check: needs('png') }, (path, context) =>
    sequence(path, context, 'PNG frames', '.png', true, ['-c:v', 'png', '-pred', 'mixed', ...(context.depth === 16 ? ['-pix_fmt', 'rgba64be'] : [])]));
}

export interface JpegSequenceOptions {
  quality?: number;       // 1 to 100. Default 90
}
// Every frame as a JPEG (000000.jpg…), full colour resolution: small, no transparency
export function jpegSequence({ quality = 90 }: JpegSequenceOptions = {}): OutputFormat {
  if (!(quality >= 1 && quality <= 100)) throw new TenvideoError('jpegSequence: quality is a number from 1 to 100');
  // (FFmpeg's JPEG quality runs from 2, the best, to 31; JPEG's colour is BT.601 in full range)
  const q = Math.round(2 + ((100 - quality) / 100) * 29);
  return format('jpeg', '', 'a folder of JPEG frames (small, no transparency)', { even: false, check: needs('mjpeg') }, (path, context) =>
    sequence(path, context, 'JPEG frames', '.jpg', false, ['-vf', 'scale=out_range=full:out_color_matrix=bt601:flags=accurate_rnd+full_chroma_int+full_chroma_inp,format=yuvj444p', '-c:v', 'mjpeg', '-q:v', String(q), '-qmin', '1']));
}

export interface WebpSequenceOptions {
  quality?: number;       // 1 to 100. Default 90
  lossless?: boolean;     // Default false
}
// Every frame as a WebP (000000.webp…), with transparency: smaller than PNG
export function webpSequence({ quality = 90, lossless = false }: WebpSequenceOptions = {}): OutputFormat {
  if (!(quality >= 1 && quality <= 100)) throw new TenvideoError('webpSequence: quality is a number from 1 to 100');
  return format('webp', '', `a folder of WebP frames (${lossless ? 'lossless' : 'small'}, with transparency)`, { alpha: true, even: false, check: needs('libwebp') }, (path, context) =>
    // (given RGB, libwebp makes its own YUV, with the matrix WebP decoders assume)
    sequence(path, context, 'WebP frames', '.webp', true, ['-pix_fmt', 'bgra', '-c:v', 'libwebp', '-lossless', lossless ? '1' : '0', '-quality', String(quality)]));
}

// ---- sound only ----

export interface SoundFileOptions {
  bitrate?: number | string;      // for the lossy ones (mp3, aac). Default 192k
  sampleRate?: number;            // Default 48000
}
const soundFormat = (name: string, extension: string, description: string, encoder: string, codec: (options: { bits: number; rate: number }) => string[], { bitrate: bits = '192k', sampleRate = 48000 }: SoundFileOptions) => {
  const rate = parseBitrate(bits);
  return format(name, extension, description, { even: false, video: false, check: needs(encoder) }, (path, context) => {
    if (!hasEncoder(encoder)) throw new TenvideoError(`this FFmpeg has no ${encoder} encoder`);
    return soundSink(path, context, name, [...codec({ bits: rate, rate: sampleRate }), '-ar', String(sampleRate)]);
  });
};

// The composition's sound, mixed, as a WAV (16-bit unless asked otherwise): for an editor or a sound engineer
export function wav({ depth = 16, ...options }: SoundFileOptions & { depth?: 16 | 24 | 32 } = {}): OutputFormat {
  if (![16, 24, 32].includes(depth)) throw new TenvideoError('wav: depth is 16, 24 or 32');
  return soundFormat('wav', '.wav', `the sound only, as a ${depth}-bit WAV`, `pcm_s${depth}le`, () => ['-c:a', `pcm_s${depth}le`], options);
}
// …as an MP3
export const mp3 = (options: SoundFileOptions = {}): OutputFormat =>
  soundFormat('mp3', '.mp3', 'the sound only, as an MP3', 'libmp3lame', ({ bits }) => ['-c:a', 'libmp3lame', '-b:a', String(bits)], options);
// …as AAC in an M4A
export const aac = (options: SoundFileOptions = {}): OutputFormat =>
  soundFormat('aac', '.m4a', 'the sound only, as AAC in an M4A', 'aac', ({ bits }) => ['-c:a', 'aac', '-b:a', String(bits), '-movflags', '+faststart'], options);
// …as FLAC, losslessly
export const flac = (options: SoundFileOptions = {}): OutputFormat =>
  soundFormat('flac', '.flac', 'the sound only, as FLAC (lossless)', 'flac', () => ['-c:a', 'flac'], options);

// The formats the CLI knows by name
export const formats: Record<string, () => OutputFormat> = {
  mp4: () => mp4(),
  hevc: () => mp4({ codec: 'hevc' }),
  av1: () => av1(),
  prores: () => prores(),
  'prores-alpha': () => prores({ alpha: true }),
  webm: () => webm(),
  'webm-alpha': () => webm({ alpha: true }),
  gif: () => gif(),
  png: () => pngSequence(),
  png16: () => pngSequence({ depth: 16 }),
  jpeg: () => jpegSequence(),
  webp: () => webpSequence(),
  wav: () => wav(),
  mp3: () => mp3(),
  aac: () => aac(),
  flac: () => flac()
};
