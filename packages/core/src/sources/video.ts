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
import { audioClip, clipLevel, type AudioClip } from '../audio.ts';
import { createCanvas, drawPicture, ImageData, type Canvas } from '../canvas.ts';
import { ffmpegPath, ffmpegVersion, ffprobePath, probe, runFfmpeg, type FfmpegProcess, type MediaInfo } from '../ffmpeg.ts';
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
  uneven: boolean;       // its frames are not evenly spaced
  decoder?: string;      // the FFmpeg decoder to use, when its default is not the right one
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
export function videoStream(file: string, info: MediaInfo): VideoStream {
  const video = info.video!;
  const json = JSON.parse(ffprobe(file, ['-show_entries', 'stream=codec_name,r_frame_rate,avg_frame_rate,duration,start_time:stream_tags', '-of', 'json']));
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
  // as long as the file says, to within the sampling
  const average = ratio(stream.avg_frame_rate), finest = ratio(stream.r_frame_rate);
  let rate = average > 0 ? average : video.fps, rateText = average > 0 ? stream.avg_frame_rate : video.fpsRatio;
  const uneven = finest > rate * 1.01;
  if (uneven) {
    rate = Math.min(finest, Math.max(rate, 120));
    rateText = rate === finest ? stream.r_frame_rate : String(rate);
  }

  // (the picture's own length: the file's can be its sound's, which may run on; GIF and APNG may have neither, and
  // then it is when the last frame ends)
  let duration = Number(stream.duration) || Number(tags.duration ? parseDuration(tags.duration) : 0) || info.duration;
  if (!(duration > 0)) {
    let end = 0;
    for (const line of ffprobe(file, ['-show_entries', 'packet=pts_time,duration_time', '-of', 'csv=p=0']).split('\n')) {
      const [at, length] = line.split(',').map(Number);
      if (Number.isFinite(at)) end = Math.max(end, at + (Number.isFinite(length) ? length : 1 / rate));
    }
    duration = end;
  }
  return { width: video.width, height: video.height, rate, rateText, duration, start: Number(stream.start_time) || 0, uneven, decoder };
}

// '00:00:01.500000000' (Matroska's DURATION tag) in seconds
const parseDuration = (text: string): number => {
  const parts = text.split(':').map(Number);
  return parts.length === 3 && parts.every(Number.isFinite) ? parts[0] * 3600 + parts[1] * 60 + parts[2] : 0;
};

// One FFmpeg stream of raw RGBA frames, read a frame at a time
class Decoder {
  private running?: FfmpegProcess;
  private began = 0;              // the index of the frame the stream started at
  private next = 0;               // the index of the frame the stream will give next
  private shown = -1;             // the index of the frame on `canvas`
  private last = Infinity;        // the index of the file's last frame, once a stream has run out
  private chunks?: AsyncIterator<Buffer>;
  private pending: Buffer[] = [];
  private buffered = 0;
  private readonly bytes: number;                // of one frame
  private readonly file: string;
  private readonly stream: VideoStream;
  readonly canvas: Canvas;

  constructor(file: string, stream: VideoStream) {
    this.file = file;
    this.stream = stream;
    this.bytes = stream.width * stream.height * 4;
    this.canvas = createCanvas(stream.width, stream.height);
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
    const { rate, start, uneven } = this.stream, seconds = (value: number) => value.toFixed(6);
    const from = Math.max(0, Math.floor((index / rate - (uneven ? 10 : Math.max(1, 4 / rate))) * rate) / rate), skip = index - Math.round(from * rate);
    this.running = runFfmpeg([
      ...(from > 0 ? ['-ss', seconds(from)] : []), '-copyts', ...(this.stream.decoder ? ['-c:v', this.stream.decoder] : []), '-i', this.file,
      '-an', '-sn', '-vf', `fps=${this.stream.rateText}:start_time=${seconds(start + from)}${skip > 0 ? `,select='gte(n,${skip})'` : ''}`,
      '-pix_fmt', 'rgba', '-f', 'rawvideo', 'pipe:1'
    ], `decoding ${basename(this.file)}`);
    this.running.child.stdin.end();
    this.began = this.next = index;
    // (pulled a chunk at a time, so FFmpeg decodes no faster than the frames are used)
    this.chunks = this.running.child.stdout[Symbol.asyncIterator]();
    this.pending = [];
    this.buffered = 0;
  }

  // the next frame's pixels, or null once the stream is over
  private async read(): Promise<Buffer | null> {
    while (this.buffered < this.bytes) {
      const next = await this.chunks!.next().catch(() => ({ done: true as const, value: undefined }));
      if (next.done) return null;
      this.pending.push(next.value as Buffer);
      this.buffered += (next.value as Buffer).length;
    }
    const all = this.pending.length === 1 ? this.pending[0] : Buffer.concat(this.pending);
    const rest = all.subarray(this.bytes);
    this.pending = rest.length ? [rest] : [];
    this.buffered = rest.length;
    return all.subarray(0, this.bytes);
  }

  private put(pixels: Buffer, index: number) {
    this.canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(pixels.buffer, pixels.byteOffset, pixels.length), this.stream.width, this.stream.height), 0, 0);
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

  stop() {
    this.running?.child.kill('SIGKILL');
    this.running = undefined;
  }
}

export function video(file: string, { name, size, muted = false, volume = 1, pitch = 0, loop = false }: VideoOptions = {}): Source {
  let info: MediaInfo | undefined, stream: VideoStream | undefined, decoder: Decoder | undefined;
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
      // (as long as its picture or its sound, whichever is longer: past the picture's end its last frame stays)
      const length = Math.max(info.duration, stream.duration);
      self.duration = loop ? undefined : length;
      decoder = new Decoder(file, stream);
    },
    async draw(ctx, frame) {
      if (!decoder || !stream) return;
      const last = Math.max(0, Math.round(stream.duration * stream.rate) - 1);
      const time = loop && stream.duration > 0 ? ((frame.time % stream.duration) + stream.duration) % stream.duration : frame.time;
      await decoder.show(Math.min(last, Math.max(0, Math.floor(time * stream.rate + EPSILON))));
      drawPicture(ctx, decoder.canvas, frame.size.width, frame.size.height, frame.density);
    },
    audio: (): AudioClip[] => {
      if (!info?.audio || muted || (typeof volume === 'number' && volume <= 0)) return [];
      const length = loop ? stream!.duration : info.duration;
      // (looping, it goes round its picture's length, so sound and picture start over together)
      return [audioClip(file, {
        duration: loop ? 86_400 : length, ...clipLevel(volume, loop ? Infinity : length), ...(pitch ? { pitch } : {}),
        ...(loop ? { cycle: { from: 0, length } } : {})
      })];
    },
    describe: () => (info?.video && stream
      ? `${stream.width}×${stream.height}, ${stream.duration.toFixed(2)}s at ${+stream.rate.toFixed(3)} fps${info.audio && !muted ? ', with sound' : ''}${loop ? ', looping' : ''}${stream.decoder ? `, alpha (${stream.decoder})` : ''}`
      : ''),
    dispose() { decoder?.stop(); decoder = undefined; }
  };
  return self;
}

// whether a VP8/VP9 file says it has an alpha channel (for the warning when it cannot be read)
function probeAlpha(file: string): boolean {
  try { return /alpha_mode=1/i.test(ffprobe(file, ['-show_entries', 'stream_tags', '-of', 'default=nw=1'])); } catch { return false; }
}
