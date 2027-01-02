// FFmpeg and ffprobe: finding them, asking what they can do, reading a file's facts, and running them. Tenvideo
// uses FFmpeg for what it is best at (decoding and encoding video, mixing sound) and nothing else: no picture is
// ever composited there. Set FFMPEG_PATH / FFPROBE_PATH to use binaries that are not on the PATH.
import { execFileSync, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { TenvideoError } from './types.ts';

export const ffmpegPath = () => process.env.FFMPEG_PATH || 'ffmpeg';
export const ffprobePath = () => process.env.FFPROBE_PATH || 'ffprobe';

const missing = (tool: string) => new TenvideoError(`${tool} was not found. Install FFmpeg (https://ffmpeg.org/download.html) or set ${tool === 'ffprobe' ? 'FFPROBE_PATH' : 'FFMPEG_PATH'} to it.`);

let version: string | undefined | null = null;
// FFmpeg's version string, or undefined when there is none to run
export function ffmpegVersion(): string | undefined {
  if (version === null) {
    try { version = execFileSync(ffmpegPath(), ['-version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).split('\n')[0].replace(/^ffmpeg version\s*/, '').split(' ')[0]; }
    catch { version = undefined; }
  }
  return version;
}
export function requireFfmpeg(): void {
  if (!ffmpegVersion()) throw missing('ffmpeg');
}

let encoders: Set<string> | undefined;
// whether this FFmpeg was built with an encoder (libx264, prores_ks, libvpx-vp9…)
export function hasEncoder(name: string): boolean {
  if (!encoders) {
    encoders = new Set();
    try {
      const out = execFileSync(ffmpegPath(), ['-hide_banner', '-encoders'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
      for (const line of out.split('\n')) { const match = line.match(/^\s*[VAS][A-Z.]{5}\s+(\S+)/); if (match) encoders.add(match[1]); }
    } catch { /* (no ffmpeg: no encoders) */ }
  }
  return encoders.has(name);
}

let filters: Set<string> | undefined;
// whether this FFmpeg was built with an audio or video filter (rubberband, …)
export function hasFilter(name: string): boolean {
  if (!filters) {
    filters = new Set();
    try {
      const out = execFileSync(ffmpegPath(), ['-hide_banner', '-filters'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
      for (const line of out.split('\n')) { const match = line.match(/^\s*[T.][S.][C.]\s+(\S+)\s+\S+->\S+/); if (match) filters.add(match[1]); }
    } catch { /* (no ffmpeg: no filters) */ }
  }
  return filters.has(name);
}

// The render node VAAPI encoders use: $TENVIDEO_VAAPI_DEVICE, or the first GPU's
export const vaapiDevice = () => process.env.TENVIDEO_VAAPI_DEVICE || '/dev/dri/renderD128';

// What a hardware encoder needs around it to be tried: VAAPI takes its frames on the GPU (uploaded from an
// opened device), Quick Sync and VideoToolbox take NV12 from memory, NVENC takes what it is given.
export function hardwareArgs(name: string, pixelFormat = 'nv12'): { before: string[]; filter: string } {
  if (name.endsWith('_vaapi')) return { before: ['-vaapi_device', vaapiDevice()], filter: `format=${pixelFormat},hwupload` };
  return { before: [], filter: `format=${pixelFormat}` };
}

const hardware = new Map<string, boolean>();
// Whether a hardware encoder really works here (a driver, its library and a GPU that has it): being compiled in
// is not enough, so a few small frames are encoded with it, once.
export function encoderWorks(name: string): boolean {
  let works = hardware.get(name);
  if (works === undefined) {
    works = false;
    // (a VAAPI encoder with no render node to open cannot work: no need to start FFmpeg to find that out)
    if (hasEncoder(name) && (!name.endsWith('_vaapi') || existsSync(vaapiDevice()))) {
      const { before, filter } = hardwareArgs(name);
      try {
        execFileSync(ffmpegPath(), ['-hide_banner', '-nostdin', '-loglevel', 'error', ...before, '-f', 'lavfi', '-i', 'color=s=640x360:r=30', '-frames:v', '3', '-vf', filter, '-c:v', name, '-f', 'null', '-'], { stdio: 'ignore', timeout: 30_000 });
        works = true;
      } catch { /* (not on this machine) */ }
    }
    hardware.set(name, works);
  }
  return works;
}

export interface MediaInfo {
  duration: number;             // seconds
  start: number;                // the first timestamp in it, of picture or sound: what its times are counted from
  bytes: number;
  bitRate: number;              // bits a second
  video?: {
    codec: string; profile: string; pixelFormat: string;
    width: number; height: number;       // as displayed (a phone's sideways video is turned upright, and pixels that are not square made so)
    fps: number; fpsRatio: string;       // 29.97 and '30000/1001'
    frames: number;                      // counted when `countFrames`, estimated from the duration otherwise
    color: string;                       // matrix/primaries/transfer/range, as tagged
    alpha: boolean;
  };
  audio?: { codec: string; sampleRate: number; channels: number };
}

const ratio = (text: string | undefined): number => {
  const [a, b] = (text ?? '0/1').split('/').map(Number);
  return b ? a / b : a || 0;
};

// What a file was found to hold, for as long as it is the same file: a film can show one in hundreds of clips
export function once<T>(known: Map<string, T>, file: string, find: () => T): T {
  if (!existsSync(file)) return find();
  const { size, mtimeMs } = statSync(file), key = `${size} ${mtimeMs} ${file}`;
  if (!known.has(key)) known.set(key, find());
  return known.get(key)!;
}
// When the last packet of a file ends. (`each`: how long one lasts that does not say)
function lastEnd(file: string, each: number): number {
  let end = 0;
  for (const line of execFileSync(ffprobePath(), ['-v', 'error', '-show_entries', 'packet=pts_time,duration_time', '-of', 'csv=p=0', file], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 256 << 20 }).split('\n')) {
    const [at, length] = line.split(',').map(Number);
    if (Number.isFinite(at)) end = Math.max(end, at + (Number.isFinite(length) ? length : each));
  }
  return end;
}
const probed = new Map<string, MediaInfo>();

// What a media file holds. `countFrames` reads the whole file to count its video frames exactly.
export function probe(file: string, { countFrames = false }: { countFrames?: boolean } = {}): MediaInfo {
  return countFrames ? read(file, true) : once(probed, file, () => read(file, false));
}
function read(file: string, countFrames: boolean): MediaInfo {
  let json: { streams?: Record<string, any>[]; format?: Record<string, any> };
  try {
    // Request the stream list by name. FFprobe 4.x lacks the stream_side_data section alias.
    json = JSON.parse(execFileSync(ffprobePath(), ['-v', 'error', ...(countFrames ? ['-count_packets'] : []), '-show_entries',
      'stream=codec_type,codec_name,profile,pix_fmt,width,height,sample_aspect_ratio,avg_frame_rate,r_frame_rate,nb_frames,nb_read_packets,duration,sample_rate,channels,color_space,color_primaries,color_transfer,color_range:stream_tags=rotate:stream_side_data_list:format=duration,start_time,size,bit_rate',
      '-of', 'json', file], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 16 << 20 }));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw missing('ffprobe');
    throw new TenvideoError(`could not read ${file}: ${String((error as { stderr?: string }).stderr || (error as Error).message).trim()}`);
  }
  const format = json.format ?? {}, streams = json.streams ?? [];
  const v = streams.find(stream => stream.codec_type === 'video'), a = streams.find(stream => stream.codec_type === 'audio');
  const start = Number(format.start_time) || 0;
  // (a GIF and an APNG do not say how long they are, nor does what was recorded in a browser)
  const duration = Number(format.duration) || Number(v?.duration) || Number(a?.duration) || Math.max(0, lastEnd(file, 1 / (ratio(v?.r_frame_rate) || Infinity)) - start);
  const info: MediaInfo = { duration, start, bytes: Number(format.size) || 0, bitRate: Number(format.bit_rate) || 0 };
  if (v) {
    const fpsRatio = v.avg_frame_rate && v.avg_frame_rate !== '0/0' ? v.avg_frame_rate : v.r_frame_rate, fps = ratio(fpsRatio);
    const turned = Math.abs(Number(v.tags?.rotate ?? v.side_data_list?.find((d: Record<string, unknown>) => 'rotation' in d)?.rotation ?? 0)) % 180 === 90;
    // (pixels that are not square, as DV and HDV have: stretched, never shrunk, as browsers do it)
    const shape = ratio(v.sample_aspect_ratio?.replace(':', '/')) || 1, across = Math.round(v.width * Math.max(1, shape)), down = Math.round(v.height / Math.min(1, shape));
    info.video = {
      codec: v.codec_name, profile: v.profile ?? '', pixelFormat: v.pix_fmt ?? '',
      width: turned ? down : across, height: turned ? across : down,
      fps, fpsRatio,
      frames: Number(v.nb_read_packets) || Number(v.nb_frames) || Math.round(duration * fps),
      color: `${v.color_space ?? 'unknown'}/${v.color_primaries ?? 'unknown'}/${v.color_transfer ?? 'unknown'}/${v.color_range ?? 'unknown'}`,
      alpha: /^(yuva|rgba|bgra|argb|abgr|gbrap|ya)/.test(v.pix_fmt ?? '')
    };
  }
  if (a) info.audio = { codec: a.codec_name, sampleRate: Number(a.sample_rate) || 0, channels: Number(a.channels) || 0 };
  return info;
}

export interface FfmpegProcess {
  readonly child: ChildProcessWithoutNullStreams;
  // resolves when FFmpeg exits cleanly; rejects with the end of what it printed otherwise
  readonly done: Promise<void>;
  // the last progress line's frame number, as FFmpeg reports it
  onProgress?: (frame: number, fps: number) => void;
}

// Starts FFmpeg with pipes on stdin and stdout. Errors it prints are kept and become the rejection's message.
export function runFfmpeg(args: readonly string[], label = 'ffmpeg'): FfmpegProcess {
  requireFfmpeg();
  const child = spawn(ffmpegPath(), ['-hide_banner', '-nostdin', '-loglevel', 'error', '-stats', '-y', ...args], { stdio: ['pipe', 'pipe', 'pipe'] });
  let tail = '';
  const running: FfmpegProcess = {
    child,
    done: new Promise<void>((resolve, reject) => {
      child.on('error', error => reject((error as NodeJS.ErrnoException).code === 'ENOENT' ? missing('ffmpeg') : error));
      child.on('close', (code, signal) => {
        if (code === 0) resolve();
        else reject(new TenvideoError(`${label} failed (${signal ?? `exit ${code}`}):\n${tail.trim().split('\n').filter(line => !/^(frame=|size=|Svt\[info\])/.test(line.trim())).slice(-12).join('\n')}`));
      });
    })
  };
  child.stderr.on('data', (chunk: Buffer) => {
    const text = chunk.toString();
    tail = (tail + text).slice(-6000);
    const progress = text.match(/frame=\s*(\d+).*?fps=\s*([\d.]+)/);
    if (progress) running.onProgress?.(Number(progress[1]), Number(progress[2]));
  });
  // (a pipe closed under us is reported through `done`, not as an unhandled stream error)
  child.stdin.on('error', () => {});
  child.stdout.on('error', () => {});
  running.done.catch(() => {});
  return running;
}
