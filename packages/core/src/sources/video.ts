// A video file as a layer: anything FFmpeg can decode, including animated GIFs and APNGs. Frames are decoded as
// they are needed by an FFmpeg process that streams raw pixels: playing forwards (at any speed) reads straight
// through the file, and a jump backwards or far ahead restarts the stream at the new place. Its sound comes along
// unless `muted`.
//
//   video('take.mp4')
//   video('spinner.gif', { loop: true })          a GIF that goes round for as long as its layer lasts
//   video('cutout.webm')                          VP8/VP9 with an alpha channel keeps its transparency
//
// Transparency is kept wherever the file has it: VP8 and VP9 WebM with alpha (decoded by libvpx, since FFmpeg's
// own VP9 decoder drops the alpha), ProRes 4444, PNG and QuickTime Animation in a .mov, GIF and APNG. Files whose
// frames are not evenly spaced (a GIF's own delays, a phone's variable frame rate) show each frame for as long as
// the file says. A phone's sideways video is turned upright, as players show it.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import type { Animatable } from '../animate.ts';
import { audioClip, clipLevel, wrap, type AudioClip } from '../audio.ts';
import { createCanvas, drawPicture, ImageData, type Canvas } from '../canvas.ts';
import { ffmpegPath, ffmpegVersion, ffprobePath, hasFilter, once, probe, runFfmpeg, type FfmpegProcess, type MediaInfo } from '../ffmpeg.ts';
import { idle } from '../idle.ts';
import type { Source } from '../source.ts';
import { EPSILON, TenvideoError, toSize, type SizeLike } from '../types.ts';

export interface VideoOptions {
  name?: string;
  size?: SizeLike;               // units. Default: the video's pixel size
  muted?: boolean;               // leave its sound out. Default false
  volume?: Animatable<number>;   // a number, or a function of the video's own time. Default 1
  pitch?: number;                // semitones its sound is shifted by, at the same speed. Default 0
  // Starts over when it ends, picture and sound, for as long as it is shown. It then has no length of its own,
  // like a still: give its layer a duration. (A layer's own `loop` does the same; this one also loops where there
  // is no layer, as a texture or a matte.)
  loop?: boolean;
}

// What the decoder needs to know about the file's picture, beyond what probe() says
export interface VideoStream {
  width: number;
  height: number;
  rate: number;          // frames a second it is decoded at
  rateText: string;      // the same, as FFmpeg is told it ('30000/1001')
  duration: number;      // seconds of picture (a file's sound can run on past it)
  start: number;         // the first frame's timestamp, seconds (not always 0)
  late: number;          // how long after the file begins that is: its sound can begin first
  uneven: boolean;       // its frames are not evenly spaced
  decoder?: string;      // the FFmpeg decoder to use, when its default is not the right one
  stretched: boolean;    // its pixels are not square: its frames have to be scaled to width × height
  matrix?: string;       // the colors to take it to be in, where it does not say
  hdr?: string;          // it is filmed in HDR, with this curve, and has to be brought into the colors of a screen
}

const ratio = (text: string | undefined): number => {
  const [a, b] = (text ?? '0/1').split('/').map(Number);
  return b ? a / b : a || 0;
};

let decoders: Set<string> | undefined;
const hasDecoder = (name: string): boolean => {
  if (!decoders) {
    decoders = new Set();
    try {
      const out = execFileSync(ffmpegPath(), ['-hide_banner', '-decoders'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
      for (const line of out.split('\n')) { const match = line.match(/^\s*[VAS][A-Z.]{5}\s+(\S+)/); if (match) decoders.add(match[1]); }
    } catch { /* (no ffmpeg: no decoders) */ }
  }
  return decoders.has(name);
};

// Whether this FFmpeg decodes animated WebP. Asked of FFmpeg itself, once, not worked out from its version: 6.1 and
// 8.0.1 both read only a first frame, or none (FFmpeg's webp decoder takes still pictures). The test file is two
// 8×8 frames, red then blue, 0.1 s each; a decoder that reads both frames does the job
let animatedWebp: boolean | undefined;
const twoFrameWebp = 'UklGRoQAAABXRUJQVlA4WAoAAAACAAAABwAABwAAQU5JTQYAAAD/////AABBTk1GKAAAAAAAAAAAAAcAAAcAAGQAAAJWUDhMDwAAAC8HwAEABxD1j/4HIqL/AQBBTk1GKAAAAAAAAAAAAAcAAAcAAGQAAABWUDhMDwAAAC8HwAEABxDR//4HIqL/AQA=';
export function decodesAnimatedWebp(): boolean {
  if (animatedWebp === undefined) {
    const dir = mkdtempSync(join(tmpdir(), 'tenvideo-webp-'));
    try {
      const file = join(dir, 'two.webp');
      writeFileSync(file, Buffer.from(twoFrameWebp, 'base64'));
      const out = execFileSync(ffprobePath(), ['-v', 'quiet', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', file], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
      animatedWebp = Number(out.trim()) === 2;
    } catch { animatedWebp = false; }
    finally { rmSync(dir, { recursive: true, force: true }); }
  }
  return animatedWebp;
}

const ffprobe = (file: string, args: string[]): string =>
  execFileSync(ffprobePath(), ['-v', 'error', '-select_streams', 'v:0', ...args, file], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 << 20 });

// The facts about a file's picture that decoding it right depends on
const streams = new Map<string, VideoStream>();
export const videoStream = (file: string, info: MediaInfo): VideoStream => once(streams, file, () => findStream(file, info));
function findStream(file: string, info: MediaInfo): VideoStream {
  const video = info.video!;
  const json = JSON.parse(ffprobe(file, ['-show_entries', 'stream=codec_name,width,height,sample_aspect_ratio,pix_fmt,color_space,color_transfer,r_frame_rate,avg_frame_rate,duration,start_time:stream_tags', '-of', 'json']));
  const stream: Record<string, any> = json.streams?.[0] ?? {};
  const tags: Record<string, string> = Object.fromEntries(Object.entries(stream.tags ?? {}).map(([key, value]) => [key.toLowerCase(), String(value)]));
  const codec = String(stream.codec_name ?? video.codec);

  if (codec === 'webp' && !decodesAnimatedWebp())
    throw new TenvideoError(`${file} is an animated WebP, which this FFmpeg (${ffmpegVersion()}) cannot decode: convert it to a GIF or a WebM, or show a still WebP with image()`);

  // (VP8 and VP9 keep their alpha in a side channel that only libvpx's decoders read)
  let decoder: string | undefined;
  if (tags.alpha_mode === '1' && (codec === 'vp8' || codec === 'vp9')) {
    const wanted = codec === 'vp9' ? 'libvpx-vp9' : 'libvpx';
    if (hasDecoder(wanted)) decoder = wanted;
  }

  // Frames that are not evenly spaced are sampled at the finest rate their timestamps need (a GIF with delays of
  // 0.1 s and 0.4 s at 10 a second, not at the 4.5 its average works out to), up to 120: each frame then shows for
  // as long as the file says, to within the sampling. (What a browser recorded says it has a thousand a second, its
  // clock's rate: no camera has more than 300)
  const average = ratio(stream.avg_frame_rate), finest = ratio(stream.r_frame_rate);
  let rate = average > 0 ? average : video.fps, rateText = average > 0 ? stream.avg_frame_rate : video.fpsRatio;
  const uneven = finest > rate * 1.01 || rate > 300;
  if (uneven) {
    rate = rate > 300 ? 120 : Math.min(finest, Math.max(rate, 120));
    rateText = rate === finest ? stream.r_frame_rate : String(rate);
  }

  // (the picture's own length: the file's can be its sound's, which may run on)
  const start = Number(stream.start_time) || 0, late = Math.max(0, start - info.start);
  const duration = Number(stream.duration) || (Number(tags.duration ? parseDuration(tags.duration) : 0) || info.duration) - late;

  // (a file that does not say which colors it is in has those of HD if it is that large, as browsers take it)
  const unsaid = /^yuv/.test(stream.pix_fmt ?? '') && !/^(vp9|av1)$/.test(codec) && (!stream.color_space || stream.color_space === 'unknown') && stream.height >= 720;
  const stretched = !/^(0:\d+|1:1|N\/A)$/.test(stream.sample_aspect_ratio ?? '1:1');
  const hdr = ['arib-std-b67', 'smpte2084'].includes(stream.color_transfer) && hasFilter('zscale') && hasFilter('tonemap') ? stream.color_transfer : undefined;
  return { width: video.width, height: video.height, rate, rateText, duration, start, late, uneven, decoder, stretched, matrix: unsaid ? 'bt709' : undefined, hdr };
}

// HDR, which iPhones film in unless they are told otherwise, in the colors of a screen: about as browsers do it, with 1000 nits at
// most and the brightest channel of each pixel deciding how far it is turned down. Left as it is, it is pale and has no contrast.
const toScreen = (curve: string) => `format=yuv444p10le,zscale=tin=${curve}:pin=bt2020:min=bt2020nc:rin=tv:t=linear:p=bt2020:m=gbr:r=pc:npl=1000:agamma=0,format=gbrpf32le,tonemap=reinhard:param=0.78:peak=1:desat=0,zscale=p=bt709:t=iec61966-2-1:m=gbr:r=pc,format=gbrp`;

// '00:00:01.500000000' (Matroska's DURATION tag) in seconds
const parseDuration = (text: string): number => {
  const parts = text.split(':').map(Number);
  return parts.length === 3 && parts.every(Number.isFinite) ? parts[0] * 3600 + parts[1] * 60 + parts[2] : 0;
};

// One FFmpeg stream of raw RGBA frames, each `part` times smaller than they are in the file, read a frame at a time
class Decoder {
  private running?: FfmpegProcess;
  private began = 0;              // the index of the frame the stream started at
  private next = 0;               // the index of the frame the stream will give next
  private shown = -1;             // the index of the frame on `canvas`
  private last = Infinity;        // the index of the file's last frame, once a stream has run out
  private chunks?: AsyncIterator<Buffer>;
  private rest: Buffer = nothing;                // what came of the next frame along with the last one
  private frames: Buffer[] = [];                 // the last frame read, and the one being read: a 4K frame has 33 MB, too much to have anew each time
  private readonly file: string;
  private readonly stream: VideoStream;
  private readonly part: number;
  private readonly width: number;
  private readonly height: number;
  canvas?: Canvas;

  constructor(file: string, stream: VideoStream, part: number) {
    this.file = file;
    this.stream = stream;
    this.part = part;
    this.width = Math.max(1, Math.round(stream.width / part));
    this.height = Math.max(1, Math.round(stream.height / part));
  }

  private start(index: number) {
    this.stop();
    // Frame `index` is the one showing at index / rate. The stream is entered a little before that (a second, or
    // ten for a file whose frames can last that long), keeping the file's own timestamps, so that the frame that
    // began before the moment and still shows at it is among those decoded; the even-rate frames are made from
    // those timestamps, and the ones before the moment dropped. (Entering exactly at the moment would lose a frame
    // that began earlier, and shift every frame after it.) They are dropped by count, not by time: the even-rate
    // frames begin at `from`, so the one wanted is so many along, whereas a time half a frame before it, written
    // out in decimals, comes out a hair short at 30 frames a second and lets the frame before through.
    const { rate, start, uneven, stretched, matrix, hdr } = this.stream, seconds = (value: number) => value.toFixed(6);
    const scale = [(stretched || this.part > 1) && `${this.width}:${this.height}`, this.part > 1 && 'flags=area', matrix && `in_color_matrix=${matrix}`].filter(Boolean).join(':');
    const from = Math.max(0, Math.floor((index / rate - (uneven ? 10 : Math.max(1, 4 / rate))) * rate) / rate), skip = index - Math.round(from * rate);
    this.running = runFfmpeg([
      ...(from > 0 ? ['-ss', seconds(from)] : []), '-copyts', ...(this.stream.decoder ? ['-c:v', this.stream.decoder] : []), '-i', this.file,
      '-an', '-sn', '-vf', `fps=${this.stream.rateText}:start_time=${seconds(start + from)}${skip > 0 ? `,select='gte(n,${skip})'` : ''}${scale && `,scale=${scale}`}${hdr ? `,${toScreen(hdr)}` : ''}`,
      '-pix_fmt', 'rgba', '-f', 'rawvideo', 'pipe:1'
    ], `decoding ${basename(this.file)}`);
    this.running.child.stdin.end();
    this.began = this.next = index;
    // (pulled a chunk at a time, so FFmpeg decodes no faster than the frames are used)
    this.chunks = this.running.child.stdout[Symbol.asyncIterator]();
    this.rest = nothing;
  }

  // the next frame's pixels, which stay until the one after the next is read, or null once the stream is over
  private async read(): Promise<Buffer | null> {
    const frame = (this.frames.length > 1 ? this.frames.shift() : undefined) ?? Buffer.allocUnsafeSlow(this.width * this.height * 4);
    this.frames.push(frame);
    for (let filled = 0; filled < frame.length;) {
      if (!this.rest.length) {
        const next = await this.chunks!.next().catch(() => ({ done: true as const, value: undefined }));
        if (next.done) return null;
        this.rest = next.value as Buffer;
      }
      const taken = this.rest.copy(frame, filled);
      this.rest = this.rest.subarray(taken);
      filled += taken;
    }
    return frame;
  }

  private put(pixels: Buffer, index: number) {
    (this.canvas ??= createCanvas(this.width, this.height)).getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(pixels.buffer, pixels.byteOffset, pixels.length), this.width, this.height), 0, 0);
    this.shown = index;
  }

  // puts frame `index` on the canvas (or the last frame there is, past the end)
  async show(wanted: number): Promise<void> {
    let index = Math.min(wanted, this.last);
    if (index === this.shown) return;
    // (forwards a little: read on through; backwards or a long way ahead: start again there)
    if (!this.running || index < this.next || index > this.next + Math.max(48, this.stream.rate * 2)) this.start(index);
    let previous: Buffer | undefined;
    while (this.next <= index) {
      const pixels = await this.read();
      if (!pixels) {
        // The stream ended before the frame wanted: a file's last frames are often fewer than its length promises.
        // (A decoder that failed says why.)
        await this.running?.done;
        this.stop();
        if (this.next > this.began) {
          // (the last frame it gave is the file's last: that is what shows from here to the end)
          this.last = this.next - 1;
          if (previous) this.put(previous, this.last);
          return;
        }
        // (a seek past the last frame gives nothing at all: back a second, and read on to the end from there)
        if (this.began === 0) { this.last = 0; return; }
        this.last = index = this.began - 1;
        this.start(Math.max(0, this.began - Math.ceil(this.stream.rate)));
        continue;
      }
      if (this.next === index) this.put(pixels, index);
      previous = pixels;
      this.next++;
    }
  }

  private stop() {
    this.running?.child.kill('SIGKILL');
    this.running = undefined;
  }
  close() {
    this.stop();
    this.canvas = undefined;
    this.frames = [];
    this.rest = nothing;
    this.shown = -1;
  }
}
const nothing: Buffer = Buffer.alloc(0);

export function video(file: string, { name, size, muted = false, volume = 1, pitch = 0, loop = false }: VideoOptions = {}): Source {
  let info: MediaInfo | undefined, stream: VideoStream | undefined, length = 0;
  const decoders = new Map<number, Decoder>();
  const self: Source = {
    kind: 'video', name: name ?? basename(file), flat: true,
    size: size ? toSize(size) : undefined,
    prepare(context) {
      info = probe(file);
      if (!info.video || !(info.video.fps > 0)) throw new TenvideoError(`${file} has no video in it`);
      stream = videoStream(file, info);
      if (/^vp[89]$/.test(info.video.codec) && !stream.decoder && probeAlpha(file))
        context.log.warn(`${basename(file)} has transparency, but this FFmpeg has no libvpx decoder to read it: it will be opaque`);
      self.size ??= { width: stream.width, height: stream.height };
      // (as long as its picture or its sound, whichever is longer: past the picture's end its last frame stays. Going round, the
      // two start over together after that)
      length = Math.max(info.duration, stream.late + stream.duration);
      self.duration = loop ? undefined : length;
      // (FFmpeg itself, the frames it decodes from, and those of it that are here)
      self.holds = 80e6 + stream.width * stream.height * (1.5 * 12 + 4 * 4);
    },
    async draw(ctx, frame) {
      if (!stream) return;
      const last = Math.max(0, Math.round(stream.duration * stream.rate) - 1), time = loop && length > 0 ? wrap(frame.time, length) : frame.time;
      // A large picture is decoded no larger than it is needed: of a 4K one in a 1080p film that is a quarter of the pixels, and looks
      // the same. (By how large it is in this frame alone, so that whichever thread draws it makes it the same.)
      const { a, b, c, d } = ctx.getTransform(), { width, height } = frame.size, large = stream.width * stream.height > 1e6;
      const shown = Math.max(Math.hypot(a, b) * width / stream.width, Math.hypot(c, d) * height / stream.height) - EPSILON, part = !large || shown > 0.5 ? 1 : shown > 0.25 ? 2 : 4;
      let decoder = decoders.get(part);
      if (!decoder) decoders.set(part, decoder = new Decoder(file, stream, part));
      const own = decoder, index = Math.min(last, Math.max(0, Math.floor((time - stream.late) * stream.rate + EPSILON)));
      await idle.draw(own, frame.frame, 0, () => own.close(), async () => {
        await own.show(index);
        if (own.canvas) drawPicture(ctx, own.canvas, width, height, frame.density);
      });
    },
    audio: (): AudioClip[] => {
      if (!info?.audio || muted || (typeof volume === 'number' && volume <= 0)) return [];
      return [audioClip(file, {
        duration: loop ? 86_400 : length, ...clipLevel(volume, loop ? Infinity : length), ...(pitch ? { pitch } : {}),
        ...(loop ? { cycle: { from: 0, length } } : {})
      })];
    },
    describe: () => (info?.video && stream
      ? `${stream.width}×${stream.height}, ${stream.duration.toFixed(2)}s at ${+stream.rate.toFixed(3)} fps${info.audio && !muted ? ', with sound' : ''}${loop ? ', looping' : ''}${stream.decoder ? `, alpha (${stream.decoder})` : ''}`
      : ''),
    dispose() {
      for (const decoder of decoders.values()) { idle.forget(decoder); decoder.close(); }
      decoders.clear();
      stream = undefined;
    }
  };
  return self;
}

// whether a VP8/VP9 file says it has an alpha channel (for the warning when it cannot be read)
function probeAlpha(file: string): boolean {
  try { return /alpha_mode=1/i.test(ffprobe(file, ['-show_entries', 'stream_tags', '-of', 'default=nw=1'])); } catch { return false; }
}
