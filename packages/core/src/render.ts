// Rendering: a composition in, files out.
//
//   1. prepare    every source gets ready, once: files are probed and loaded, recordings are recorded (or found
//                 in the cache), and with their lengths known the layers are laid out in time;
//   2. frames     frame n is the composition at exactly n / fps seconds, drawn from scratch. A frame is a function
//                 of the composition and n alone: nothing carries over from the frame before, and nothing depends
//                 on how long it took to draw. So frames can be drawn on several threads at once (parallel.ts);
//   3. encode     each frame goes, as raw pixels, to every output format's encoder, with the mixed sound;
//   4. verify     each file is read back and checked against what was meant (size, frame rate, frame count).
//
// `createRenderer` is the first two steps on their own, for drawing frames to do something else with.
//
//   await render(film, { out: 'out/film.mp4' });
//   await render({ module: 'film.ts', export: 'teaser' }, { concurrency: 'auto' });   // on several threads
import { mkdirSync, readdirSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { dirname, extname, join, resolve as resolvePath } from 'node:path';
import { audioMix, type AudioClip } from './audio.ts';
import { probe, requireFfmpeg, type MediaInfo } from './ffmpeg.ts';
import { allSources, isComposition } from './group.ts';
import { isCompositionRef, loadComposition, type CompositionRef } from './load.ts';
import { consoleLogger } from './log.ts';
import { mp4, type OutputFormat, type Sink } from './output.ts';
import { defaultConcurrency, parallelFrames } from './parallel.ts';
import type { Logger, PrepareContext, Source } from './source.ts';
import { SurfacePool, type Surface } from './surface.ts';
import { EPSILON, TenvideoError, type Size } from './types.ts';

export interface RendererOptions {
  scale?: number;            // device pixels per unit: 2 renders a 1920×1080 composition at 3840×2160. Default 1
  // …or the frame's width or height in pixels, and the scale follows (give one: the other keeps the composition's
  // shape). Needs a source with a size of its own before it is prepared, as a composition has.
  width?: number;
  height?: number;
  even?: boolean;            // round the side worked out from `width` or `height` to an even number (4:2:0 video needs it)
  fps?: number;              // Default: the composition's own (60 for a bare source)
  cacheDir?: string;         // where sources keep what is slow to make. Default ./.tenvideo (or $TENVIDEO_CACHE)
  reuse?: boolean;           // use what is in the cache without asking sources whether it is still right
  preview?: boolean;         // a quick look: sources and encoders trade quality for speed
  log?: Logger;
  signal?: AbortSignal;
}

export interface Renderer {
  readonly source: Source;
  readonly size: Size;           // units
  readonly width: number;        // pixels
  readonly height: number;
  readonly scale: number;
  readonly fps: number;
  readonly duration: number;     // seconds
  readonly frames: number;
  // Draws frame `index` and returns the surface it is on, which is the renderer's own: it is drawn over by the
  // next call, so take what is needed from it first.
  frame(index: number): Promise<Surface>;
  // the sound the composition brings, in its own time
  audio(): AudioClip[];
  // lets every source go (decoders, browsers, file handles); once, however often it is called
  close(): Promise<void>;
}

export const defaultCacheDir = () => resolvePath(process.env.TENVIDEO_CACHE || '.tenvideo');

const toEven = (value: number) => Math.max(2, 2 * Math.round(value / 2));

// The scale and pixel size asked for: a scale, or a width or height that the scale follows
function sizing(source: Source, options: RendererOptions): { scale: number; width?: number; height?: number } {
  const { width, height } = options;
  if (width === undefined && height === undefined) return { scale: options.scale ?? 1 };
  if (options.scale !== undefined) throw new TenvideoError('give a scale, or a width or height in pixels, not both');
  for (const [name, value] of [['width', width], ['height', height]] as const) {
    if (value !== undefined && !(Number.isInteger(value) && value > 0)) throw new TenvideoError(`${name} is a whole number of pixels greater than 0, not ${value}`);
  }
  const size = source.size;
  if (!size) throw new TenvideoError(`${source.name ?? source.kind} has no size of its own to scale to ${width ?? height} px: give a scale instead`);
  const scale = width !== undefined ? width / size.width : height! / size.height;
  if (width !== undefined && height !== undefined && Math.abs(height - size.height * scale) > 2) {
    throw new TenvideoError(`${width}×${height} is not the shape of the composition (${size.width}×${size.height}): give the width or the height, and the other follows`);
  }
  const follow = (value: number) => options.even ? toEven(value) : Math.max(1, Math.round(value));
  return { scale, width: width ?? follow(size.width * scale), height: height ?? follow(size.height * scale) };
}

export async function createRenderer(source: Source, options: RendererOptions = {}): Promise<Renderer> {
  const sized = sizing(source, options), scale = sized.scale;
  const fps = options.fps ?? (isComposition(source) ? source.fps : 60);
  if (!(scale > 0)) throw new TenvideoError('scale must be greater than 0');
  if (!(fps > 0)) throw new TenvideoError('fps must be greater than 0');
  const log = options.log ?? consoleLogger();
  const signal = options.signal ?? new AbortController().signal;
  const pool = new SurfacePool();
  const preview = options.preview ?? false;

  // ---- prepare ----
  const prepared = new Map<Source, Promise<void>>();
  const context: PrepareContext = {
    fps, scale, preview, log, signal,
    cacheDir: options.cacheDir ? resolvePath(options.cacheDir) : defaultCacheDir(),
    reuse: options.reuse ?? false,
    prepare(inner) {
      let ready = prepared.get(inner);
      if (!ready) prepared.set(inner, (ready = Promise.resolve().then(() => inner.prepare?.(context))));
      return ready;
    }
  };
  let closed: Promise<void> | undefined;
  const close = () => closed ??= (async () => {
    for (const inner of allSources(source)) {
      try { await inner.dispose?.(); } catch (error) { log.warn(`closing ${inner.name ?? inner.kind}: ${(error as Error).message}`); }
    }
    pool.clear();
  })();
  try {
    await context.prepare(source);
  } catch (error) {
    await close();
    throw error;
  }

  const size = source.size;
  if (!size) { await close(); throw new TenvideoError(`${source.name ?? source.kind} has no size of its own to render at: wrap it in composition({ size, layers: […] })`); }
  const duration = source.duration;
  if (duration === undefined || !Number.isFinite(duration) || duration <= 0) {
    await close();
    throw new TenvideoError(`${source.name ?? 'the composition'} has no length: nothing in it has an end. Give it a \`duration\`, or a layer that has one.`);
  }
  const width = sized.width ?? Math.round(size.width * scale), height = sized.height ?? Math.round(size.height * scale);
  if (width < 1 || height < 1) { await close(); throw new TenvideoError(`${size.width}×${size.height} at scale ${scale} is less than a pixel`); }
  // (every n with n / fps before the end)
  const frames = Math.max(1, Math.ceil(duration * fps - EPSILON));
  let surface: Surface | undefined;

  return {
    source, size, width, height, scale, fps, duration, frames,
    async frame(index) {
      signal.throwIfAborted();
      surface ??= pool.acquire(width, height);
      const ctx = surface.ctx;
      ctx.reset();
      // (units to pixels: exactly the frame, whatever rounding the size took)
      ctx.setTransform(width / size.width, 0, 0, height / size.height, 0, 0);
      await source.draw(ctx, { time: index / fps, frame: index, fps, size, duration, density: scale, pool, preview });
      return surface;
    },
    audio: () => source.audio?.() ?? [],
    close
  };
}

export interface RenderOptions extends RendererOptions {
  // Where the video goes: a file ("out/intro.mp4") or, for several formats at once, a folder. Several formats and
  // a file name put each beside it under its own extension (out/intro.mp4, out/intro.wav). Default ./out/<name>.<ext>
  out?: string;
  formats?: readonly OutputFormat[];           // Default: [mp4()]
  range?: readonly [from: number, to: number]; // render only this stretch, in seconds
  frameRange?: readonly [first: number, last: number];   // …or these frames, both included
  muted?: boolean;                             // leave the sound out
  verify?: boolean;                            // read each file back and check it. Default true
  // Threads to draw frames on: a number, or 'auto' for what the machine has room for. Default 1. More than one
  // needs the composition as a module (render({ module, export, options })), which each thread loads for itself.
  concurrency?: number | 'auto';
}

export interface RenderedFile { path: string; format: string; info?: MediaInfo }
export interface RenderResult {
  files: RenderedFile[];
  width: number;
  height: number;
  fps: number;
  frames: number;
  duration: number;         // seconds of video
  elapsed: number;          // seconds it took
  workers: number;          // threads that drew the frames
  report: string[];         // one line per fact checked
  problems: string[];       // what did not come out as meant (empty when all is well)
}

const slug = (name: string) => name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'video';

// Kinds of source that start a Chromium of their own to draw, which every render thread then starts again
const chromiumKinds = new Set(['shader-runner', '3d']);

// The frames first ≤ n < last of a range given in seconds or frames
export function frameSpan(frames: number, fps: number, { range, frameRange }: Pick<RenderOptions, 'range' | 'frameRange'>): [first: number, last: number] {
  if (range && frameRange) throw new TenvideoError('give a range in seconds or in frames, not both');
  if (frameRange) {
    const [a, b] = frameRange;
    if (!Number.isInteger(a) || !Number.isInteger(b) || a < 0 || b < a) throw new TenvideoError(`frames ${a}–${b}: give the first and the last frame, whole numbers from 0, the first no later than the last`);
    if (a >= frames) throw new TenvideoError(`there is no frame ${a}: the composition has ${frames} (0 to ${frames - 1})`);
    return [a, Math.min(frames, b + 1)];
  }
  if (!range) return [0, frames];
  return [Math.max(0, Math.floor(range[0] * fps + EPSILON)), Math.min(frames, Math.ceil(range[1] * fps - EPSILON))];
}

// Where each format's file goes
export function outputPaths(formats: readonly OutputFormat[], out: string | undefined, name: string): string[] {
  const target = out ? resolvePath(out) : undefined, ext = target ? extname(target) : '';
  return formats.map(format => {
    if (formats.length === 1 && target !== undefined && (ext !== '' || format.extension === '')) return target;
    const shared = formats.filter(other => other.extension === format.extension).length > 1;
    const suffix = shared ? `_${format.name}` : '';
    // (several formats and a file name: each beside it, film.mp4 and film.wav)
    if (target !== undefined && ext !== '') return format.extension === ext && !shared ? target : `${target.slice(0, -ext.length)}${suffix}${format.extension}`;
    return join(target ?? resolvePath('out'), `${slug(name)}${suffix}${format.extension}`);
  });
}

export async function render(input: Source | CompositionRef, options: RenderOptions = {}): Promise<RenderResult> {
  requireFfmpeg();
  const began = Date.now();
  const log = options.log ?? consoleLogger();
  const formats = options.formats?.length ? options.formats : [mp4()];
  const ref = isCompositionRef(input) ? input : undefined;
  const sinks: { sink: Sink; format: OutputFormat }[] = [];
  let renderer: Renderer | undefined;
  try {
    if (options.concurrency !== undefined && options.concurrency !== 'auto' && !(Number.isInteger(options.concurrency) && options.concurrency >= 1)) {
      throw new TenvideoError(`concurrency is a whole number of threads, 1 or more, or 'auto'; not ${options.concurrency}`);
    }
    const source = ref ? await loadComposition(ref) : input as Source;
    const even = formats.some(format => format.even && format.video !== false);
    renderer = await createRenderer(source, { ...options, log, even });
    const { width, height, fps } = renderer;
    const uneven = formats.find(format => format.even && format.video !== false && (width % 2 || height % 2));
    if (uneven) throw new TenvideoError(`${width}×${height} cannot be encoded as ${uneven.name}: the width and height must be even (change the scale, or give a width or height in pixels and the other is made even)`);

    const [first, last] = frameSpan(renderer.frames, fps, options);
    const count = last - first;
    if (count <= 0) throw new TenvideoError(`nothing to render between ${options.range?.[0]}s and ${options.range?.[1]}s (the composition is ${renderer.duration.toFixed(2)}s long)`);
    const seconds = count / fps;

    // (sound, moved to the stretch being rendered: its first frame is the file's 0)
    const clips = options.muted ? [] : renderer.audio().map(clip => ({ ...clip, start: clip.start - first / fps }));
    const mix = audioMix(clips, seconds);
    const soundOnly = formats.filter(format => format.video === false);
    if (soundOnly.length && !mix) throw new TenvideoError(`${source.name ?? 'the composition'} has ${options.muted ? 'been muted' : 'no sound'}${options.range || options.frameRange ? ' in that stretch' : ''}: there is nothing to write as ${soundOnly.map(format => format.name).join(', ')}`);
    const pictures = formats.filter(format => format.video !== false);

    // threads: as asked, but never more than there are frames, and only for a composition loaded from a module
    let workers = 1;
    if (pictures.length && options.concurrency !== undefined && options.concurrency !== 1) {
      const chromium = allSources(source).some(inner => chromiumKinds.has(inner.kind));
      const frameBytes = width * height * 4;
      workers = options.concurrency === 'auto' ? defaultConcurrency({ frames: count, frameBytes, chromium }) : Math.min(options.concurrency, count);
      if (workers > 1 && !ref) {
        if (options.concurrency !== 'auto') throw new TenvideoError('rendering on several threads needs the composition as a module, which each thread loads for itself: render({ module: import.meta.url, export: \'film\' }, { concurrency }) (or concurrency 1)');
        workers = 1;
      }
    }

    const paths = outputPaths(formats, options.out, source.name ?? 'video');
    log.info(`Rendering ${source.name ?? 'composition'}: ${pictures.length ? `${width}×${height} at ${fps} fps, ` : 'the sound only, '}${seconds.toFixed(2)}s (${count} frames)${mix ? ', with sound' : ''}${workers > 1 ? `, on ${workers} threads` : ''}`);
    const context = { width, height, fps, frames: count, duration: seconds, audio: mix, clips: mix ? clips : [], preview: options.preview ?? false, log };
    formats.forEach((format, i) => sinks.push({ format, sink: format.open(paths[i], context) }));

    const drawn = sinks.filter(({ format }) => format.video !== false);
    if (drawn.length) {
      const opaque = drawn.some(({ format }) => !format.alpha), straight = drawn.some(({ format }) => format.alpha);
      let frames: AsyncIterable<{ opaque?: Buffer; straight?: Buffer }>;
      if (workers > 1) {
        // (the workers prepare for themselves; what the main thread prepared can go, Chromiums and all)
        await renderer.close();
        frames = parallelFrames({
          ref: ref!, workers, first, last, log, signal: options.signal,
          // (sized as the main thread was, from the same numbers, so that every pixel comes out the same)
          setup: { scale: options.scale, width: options.width, height: options.height, even, fps, cacheDir: options.cacheDir ? resolvePath(options.cacheDir) : defaultCacheDir(), preview: options.preview ?? false, opaque, straight },
          expect: { width, height, frames: renderer.frames }
        });
      } else {
        frames = drawFrames(renderer, first, last, opaque, straight);
      }
      let done = 0;
      for await (const frame of frames) {
        // (as stored, premultiplied: the picture over black, which is what a format without alpha wants;
        // unpremultiplied for formats that keep transparency)
        await Promise.all(drawn.map(({ sink, format }) => sink.write((format.alpha ? frame.straight : frame.opaque)!)));
        log.progress('rendering', ++done, count);
      }
    }
    await Promise.all(sinks.map(({ sink }) => sink.finish()));

    const files: RenderedFile[] = sinks.map(({ sink, format }) => ({ path: sink.path, format: format.name }));
    const report: string[] = [], problems: string[] = [];
    if (options.verify !== false) {
      sinks.forEach(({ format }, i) => verify(files[i], format, { width, height, fps, count, seconds, sound: !!mix }, report, problems));
    }
    const elapsed = (Date.now() - began) / 1000;
    for (const line of report) log.info(`  ${line}`);
    for (const problem of problems) log.warn(problem);
    log.info(`Done in ${elapsed.toFixed(1)}s (${(elapsed / seconds).toFixed(1)}× the video's length):\n${files.map(file => `  ${file.path}`).join('\n')}`);
    return { files, width, height, fps, frames: count, duration: seconds, elapsed, workers, report, problems };
  } catch (error) {
    for (const { sink } of sinks) sink.abort();
    throw error;
  } finally {
    await renderer?.close();
    (log as { end?(): void }).end?.();
  }
}

// frames first ≤ n < last, drawn here, one at a time
async function* drawFrames(renderer: Renderer, first: number, last: number, opaque: boolean, straight: boolean) {
  for (let index = first; index < last; index++) {
    const surface = await renderer.frame(index);
    yield {
      opaque: opaque ? surface.canvas.data() : undefined,
      straight: straight ? Buffer.from(surface.ctx.getImageData(0, 0, renderer.width, renderer.height).data.buffer) : undefined
    };
  }
}

interface Expected { width: number; height: number; fps: number; count: number; seconds: number; sound: boolean }

// A written file read back and compared with what was asked for: a line for the report, and any problems
function verify(file: RenderedFile, format: OutputFormat, expected: Expected, report: string[], problems: string[]): void {
  const { width, height, fps, count, seconds, sound } = expected;
  // a folder of frames: as many as were drawn, numbered from 0
  if (!extname(file.path) && format.extension === '') {
    let names: string[] = [];
    try { names = readdirSync(file.path).filter(name => /^\d{6}\.\w+$/.test(name)).sort(); } catch { /* none: below */ }
    report.push(`${file.format}: ${names.length} frames in ${file.path}`);
    if (names.length !== count) problems.push(`${file.format} has ${names.length} frames in ${file.path}, not ${count}`);
    else if (names.length && !names[names.length - 1].startsWith(String(count - 1).padStart(6, '0'))) problems.push(`${file.format}'s frames in ${file.path} are not numbered 0 to ${count - 1}`);
    return;
  }
  const info = (file.info = probe(file.path, { countFrames: format.video !== false })), v = info.video, a = info.audio;
  // (a sound file, AAC's priming and a last frame's worth of samples aside, lasts as long as the video would)
  if (format.video === false) {
    report.push(`${file.format}: ${a ? `${a.codec} ${a.sampleRate} Hz ${a.channels === 2 ? 'stereo' : `${a.channels} channels`}` : 'no sound'}, ${info.duration.toFixed(3)}s, ${(info.bytes / 1e6).toFixed(1)} MB`);
    if (!a) problems.push(`${file.path} has no sound in it`);
    else if (Math.abs(info.duration - seconds) > 0.05 + 1 / fps) problems.push(`${file.format} lasts ${info.duration.toFixed(3)}s, not ${seconds.toFixed(3)}s`);
    return;
  }
  if (!v) { problems.push(`${file.path} has no video in it`); return; }
  report.push(`${file.format}: ${v.codec}${v.profile ? ` ${v.profile}` : ''} ${v.pixelFormat} ${v.width}×${v.height} at ${+v.fps.toFixed(3)} fps, ${v.frames} frames, ${info.duration.toFixed(3)}s, ${(info.bitRate / 1e6).toFixed(1)} Mbit/s, ${(info.bytes / 1e6).toFixed(1)} MB${a ? `, ${a.codec} sound` : ''}`);
  if (format.alpha && !v.alpha) problems.push(`${file.format} has no transparency (${v.pixelFormat})`);
  if (file.format === 'gif') return;   // (a GIF has its own frame rate and may be resized)
  if (v.width !== width || v.height !== height) problems.push(`${file.format} is ${v.width}×${v.height}, not ${width}×${height}`);
  if (Math.abs(v.fps - fps) > 0.001) problems.push(`${file.format} plays at ${v.fps} fps, not ${fps}`);
  if (v.frames !== count) problems.push(`${file.format} has ${v.frames} frames, not ${count}`);
  if (!!a !== sound) problems.push(`${file.format} ${a ? 'has sound that was not expected' : 'is missing its sound'}`);
}

export interface StillOptions extends RendererOptions {
  out?: string;                         // also write the picture here
  format?: 'png' | 'jpeg' | 'webp';     // Default: by the extension of `out` (.jpg, .webp), else png
  quality?: number;                     // for jpeg and webp, 1 to 100. Default 92
}

export const stillFormat = (out: string | undefined): 'png' | 'jpeg' | 'webp' => {
  const ext = out ? extname(out).toLowerCase() : '';
  if (ext === '.jpg' || ext === '.jpeg') return 'jpeg';
  if (ext === '.webp') return 'webp';
  if (ext && ext !== '.png') throw new TenvideoError(`a still is written as .png, .jpg or .webp, not ${ext}`);
  return 'png';
};

// One frame of a composition, as PNG (or JPEG, WebP) bytes: the frame showing at `time` seconds. The very end of
// the composition (time = its length, or 'end' when the length is not known until it is prepared) is its last frame.
export async function renderStill(input: Source | CompositionRef, at: number | 'end', options: StillOptions = {}): Promise<Buffer> {
  const kind = options.format ?? stillFormat(options.out);
  const quality = options.quality ?? 92;
  if (!(quality >= 1 && quality <= 100)) throw new TenvideoError('quality is a number from 1 to 100');
  const source = isCompositionRef(input) ? await loadComposition(input) : input;
  const renderer = await createRenderer(source, options);
  try {
    const time = at === 'end' ? renderer.duration : at;
    if (!(time >= 0) || time > renderer.duration + EPSILON) throw new TenvideoError(`there is no frame at ${time}s: ${source.name ?? 'the composition'} is ${+renderer.duration.toFixed(3)}s long`);
    const index = Math.min(renderer.frames - 1, Math.floor(time * renderer.fps + EPSILON));
    const surface = await renderer.frame(index);
    const bytes = kind === 'png' ? await surface.canvas.encode('png') : await surface.canvas.encode(kind, quality);
    if (options.out) {
      mkdirSync(dirname(resolvePath(options.out)), { recursive: true });
      await writeFile(resolvePath(options.out), bytes);
    }
    return bytes;
  } finally {
    await renderer.close();
  }
}
