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
//
// A frame can also be made of several pictures: drawn at several moments across a camera's open shutter (motion
// blur of everything that moves), drawn larger than the frame and averaged down (supersampling), or both. They are
// added up as floats of linear light (deep.ts), so the frame has more than the canvas's eight bits in it, and the
// encoders that can use them are given sixteen.
//
//   await render(film, { motionBlur: true, supersample: 2, formats: [prores()] });
import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { dirname, extname, join, resolve as resolvePath } from 'node:path';
import { defaultCacheDir } from './assets.ts';
import type { AudioClip } from './audio.ts';
import { breathe, ImageData, readPixels } from './canvas.ts';
import { FrameSum, releaseFloats } from './deep.ts';
import { probe, requireFfmpeg, type MediaInfo } from './ffmpeg.ts';
import { allSources, isComposition } from './group.ts';
import { isCompositionRef, loadComposition, type CompositionRef } from './load.ts';
import { consoleLogger } from './log.ts';
import { audioMix, mixedDown } from './mix.ts';
import { frameCount } from './project/parts.ts';
import { shutterTimes } from './motionblur.ts';
import { formats as outputFormats, mp4, type OutputFormat, type Sink } from './output.ts';
import { defaultConcurrency, parallelFrames } from './parallel.ts';
import type { Logger, PrepareContext, Source } from './source.ts';
import { MAX_SURFACE, SurfacePool, type Surface } from './surface.ts';
import { EPSILON, TenvideoError, type Size } from './types.ts';

export interface RendererOptions {
  scale?: number;            // device pixels per unit: 2 renders a 1920×1080 composition at 3840×2160. Default: the composition's own, or 1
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

  // ---- what each frame is made of ----
  // Motion blur of the whole picture: each frame is drawn at several moments while a shutter is open and the
  // pictures are averaged, as light. true for the defaults. Costs `samples` times the drawing (a frame in which
  // nothing moves is found out after two).
  motionBlur?: boolean | FrameBlur;
  // Each frame is drawn this many times larger each way (2: four pixels for every one) and averaged down, as
  // light: cleaner thin lines, small type and edges, and smoother gradients. A whole number, 1 to 4. Default 1.
  // Sources that bake pictures (a browser recording) make them that much larger too.
  supersample?: number;
  // Blend layers in linear light, wherever a composition does not say itself (composition({ linear })). Default false
  linear?: boolean;
}

// The shutter of a render's motion blur. (Plain numbers: they are sent to the threads that draw.)
export interface FrameBlur {
  samples?: number;          // moments drawn for each frame, 2 to 256. Default 8
  shutter?: number;          // how long it is open, in degrees of a frame: 360 the whole frame, 180 half. Default 180
  // When it opens, in degrees of a frame from the frame's own time. Default 0: it opens at the frame's time, so a
  // cut, or a layer that starts on a frame, is whole in its first frame and not half mixed with the frame before
  phase?: number;
}

// The pixels of a frame, as encoders take them: `opaque` is the picture over black, every pixel opaque; `straight`
// keeps its transparency, the color not premultiplied. Each as 8 bits a channel (RGBA bytes) or, with 16, as
// 16-bit numbers in the machine's byte order.
export interface FramePixels { opaque?: Buffer; straight?: Buffer; opaque16?: Buffer; straight16?: Buffer }
export type PixelLayout = keyof FramePixels;
export const pixelLayouts: readonly PixelLayout[] = ['opaque', 'straight', 'opaque16', 'straight16'];

export interface Renderer {
  readonly source: Source;
  readonly size: Size;           // units
  readonly width: number;        // pixels
  readonly height: number;
  readonly scale: number;
  readonly fps: number;
  readonly duration: number;     // seconds
  readonly frames: number;
  readonly supersample: number;  // how many times larger each way each frame is drawn (1: as it is)
  readonly samples: number;      // moments drawn for each frame (1: no motion blur)
  // Its frames have more than 8 bits a channel in them: they are averages of several pictures, or were blended as
  // floats. pixels() then has 16-bit layouts worth asking for, and frame() gives them dithered to 8.
  readonly deep: boolean;
  // Draws frame `index` and returns the surface it is on, which is the renderer's own: it is drawn over by the
  // next call, so take what is needed from it first.
  frame(index: number): Promise<Surface>;
  // Draws frame `index` and returns its pixels in the layouts asked for, each in memory of its own
  pixels(index: number, layouts: readonly PixelLayout[]): Promise<FramePixels>;
  // the sound the composition brings, in its own time
  audio(): AudioClip[];
  // lets every source go (decoders, browsers, file handles); once, however often it is called
  close(): Promise<void>;
}

const toEven = (value: number) => Math.max(2, 2 * Math.round(value / 2));

// The scale and pixel size asked for: a scale, or a width or height that the scale follows
function sizing(source: Source, options: RendererOptions): { scale: number; width?: number; height?: number } {
  const { width, height } = options;
  if (width === undefined && height === undefined) return { scale: options.scale ?? (isComposition(source) ? source.scale : undefined) ?? 1 };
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

// The shutter asked for, filled in and checked; undefined when it would blur nothing
export function frameBlur(option: boolean | FrameBlur | undefined): Required<FrameBlur> | undefined {
  if (!option) return undefined;
  const { samples = 8, shutter = 180, phase = 0 } = option === true ? {} : option;
  if (!(Number.isInteger(samples) && samples >= 1 && samples <= 256)) throw new TenvideoError(`motion blur: \`samples\` is ${samples}; give a whole number from 2 to 256`);
  if (!(shutter >= 0 && shutter <= 720)) throw new TenvideoError(`motion blur: \`shutter\` is ${shutter}; give an angle from 0 to 720 degrees (180 is half the frame)`);
  if (!Number.isFinite(phase)) throw new TenvideoError(`motion blur: \`phase\` is ${phase}; give an angle in degrees`);
  return samples === 1 || shutter === 0 ? undefined : { samples, shutter, phase };
}

// a 16-bit picture's numbers as the bytes a pipe carries (and back): the same memory
const words = (buffer: Buffer) => new Uint16Array(buffer.buffer, buffer.byteOffset, buffer.byteLength >> 1);
const ownBuffer = (bytes: number) => Buffer.from(new ArrayBuffer(bytes));

export async function createRenderer(source: Source, options: RendererOptions = {}): Promise<Renderer> {
  const sized = sizing(source, options), scale = sized.scale;
  const fps = options.fps ?? (isComposition(source) ? source.fps : 60);
  if (!(scale > 0)) throw new TenvideoError('scale must be greater than 0');
  if (!(fps > 0)) throw new TenvideoError('fps must be greater than 0');
  const factor = options.supersample ?? 1;
  if (!(Number.isInteger(factor) && factor >= 1 && factor <= 4)) throw new TenvideoError(`supersample is how many times larger each way a frame is drawn: a whole number from 1 to 4, not ${factor}`);
  const blur = frameBlur(options.motionBlur);
  // (at the top, a composition's own word on linear light, or the render's)
  const linear = (source as { linear?: boolean }).linear ?? options.linear ?? false;
  const deep = factor > 1 || !!blur || linear;
  const log = options.log ?? consoleLogger();
  const signal = options.signal ?? new AbortController().signal;
  // (every thread has one of these, so it keeps no more than eight frames' worth for the next)
  const area = (source.size?.width ?? 1920) * (source.size?.height ?? 1080) * (scale * factor) ** 2;
  const pool = new SurfacePool({ budget: Math.min(768 << 20, Math.max(96 << 20, area * 4 * 8)) });
  const preview = options.preview ?? false;

  // ---- prepare ----
  const prepared = new Map<Source, Promise<void>>();
  const context: PrepareContext = {
    // (what is drawn larger is to be made larger: a recording at the frame's own size would only be enlarged and averaged back)
    fps, scale: scale * factor, preview, log, signal,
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
  const frames = frameCount(duration, fps);
  if (width * factor > MAX_SURFACE || height * factor > MAX_SURFACE) { await close(); throw new TenvideoError(`${width}×${height} supersampled ${factor}× is ${width * factor}×${height * factor}: larger than ${MAX_SURFACE} px a side`); }
  // the surface the source draws on (larger than the frame when it is supersampled), and the frame's own
  let surface: Surface | undefined, shown: Surface | undefined, sum: FrameSum | undefined;

  // One picture of the composition, at `time`: left on `surface`, or handed over as floats by a source that has them
  const draw = async (time: number, index: number): Promise<Float32Array | undefined> => {
    signal.throwIfAborted();
    surface ??= pool.acquire(width * factor, height * factor);
    const ctx = surface.ctx;
    ctx.reset();
    // (units to pixels: exactly the frame, whatever rounding the size took)
    ctx.setTransform((width * factor) / size.width, 0, 0, (height * factor) / size.height, 0, 0);
    let floats: Float32Array | undefined;
    await source.draw(ctx, {
      time, frame: index, fps, size, duration, density: scale * factor, pool, preview, linear: options.linear,
      floats: deep ? { canvas: surface.canvas, take(taken) { floats = taken; } } : undefined
    });
    return floats;
  };

  // Sample in time order for streaming decoders. Identical endpoints cannot rule out motion
  // or a flash inside the exposure, even when the first few samples are identical.
  const expose = async (index: number): Promise<FrameSum> => {
    const total = (sum ??= new FrameSum(width, height, factor)).clear();
    const end = Math.max(0, duration - 2 * EPSILON);
    const times = blur ? shutterTimes(index / fps, fps, blur).map(time => Math.min(end, Math.max(0, time))) : [index / fps];
    for (const time of times) {
      const floats = await draw(time, index);
      if (floats) {
        try { total.addFloats(floats); }
        finally { releaseFloats(pool, floats); }
      } else total.add(readPixels(surface!.canvas));
      await breathe();
    }
    return total;
  };

  return {
    source, size, width, height, scale, fps, duration, frames, supersample: factor, samples: blur?.samples ?? 1, deep,
    async frame(index) {
      if (!deep) { await draw(index / fps, index); return surface!; }
      const total = await expose(index);
      shown ??= pool.acquire(width, height);
      const image = new ImageData(width, height);
      total.bytes(image.data, true);
      shown.ctx.putImageData(image, 0, 0);
      return shown;
    },
    async pixels(index, layouts) {
      const out: FramePixels = {};
      if (!deep) {
        await draw(index / fps, index);
        // (as stored, premultiplied: the picture over black; and unpremultiplied for what keeps transparency)
        const opaque = layouts.some(layout => layout.startsWith('opaque')) ? readPixels(surface!.canvas) : undefined;
        await breathe();
        const straight = layouts.some(layout => layout.startsWith('straight')) ? Buffer.from(surface!.ctx.getImageData(0, 0, width, height).data.buffer) : undefined;
        // (eight bits is all there is: as 16 they are the same numbers, written wider)
        const wide = (bytes: Buffer, alpha: boolean) => { const made = ownBuffer(bytes.length * 2), to = words(made); for (let i = 0; i < bytes.length; i++) to[i] = alpha || i % 4 !== 3 ? bytes[i] * 257 : 65535; return made; };
        for (const layout of layouts) out[layout] = layout === 'opaque' ? opaque : layout === 'straight' ? straight : layout === 'opaque16' ? wide(opaque!, false) : wide(straight!, true);
        return out;
      }
      const total = await expose(index);
      for (const layout of layouts) {
        const straight = layout.startsWith('straight');
        if (layout.endsWith('16')) total.words(words(out[layout] = ownBuffer(width * height * 8)), straight);
        else total.bytes(out[layout] = ownBuffer(width * height * 4), straight);
      }
      return out;
    },
    audio: () => source.audio?.() ?? [],
    close
  };
}

export const renderProfiles = {
  production: { supersample: 2, format: 'hevc' },
  master: { supersample: 4, format: 'prores' }
} as const;
export type RenderProfile = keyof typeof renderProfiles;

export interface RenderOptions extends RendererOptions {
  /** Defaults for supersampling and output format. Explicit options take precedence. */
  profile?: RenderProfile;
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
  const { profile } = options;
  if (profile !== undefined && !Object.hasOwn(renderProfiles, profile)) throw new TenvideoError('profile must be production or master');
  if (profile && options.preview) throw new TenvideoError('Choose either a render profile or preview mode');
  const defaults = profile && renderProfiles[profile];
  const formats = options.formats?.length ? options.formats : [defaults ? outputFormats[defaults.format]() : mp4()];
  const ref = isCompositionRef(input) ? input : undefined;
  const sinks: { sink: Sink; format: OutputFormat }[] = [];
  let renderer: Renderer | undefined, sounds: string | undefined;
  try {
    if (options.concurrency !== undefined && options.concurrency !== 'auto' && !(Number.isInteger(options.concurrency) && options.concurrency >= 1)) {
      throw new TenvideoError(`concurrency is a whole number of threads, 1 or more, or 'auto'; not ${options.concurrency}`);
    }
    const source = ref ? await loadComposition(ref) : input as Source;
    const even = formats.some(format => format.even && format.video !== false);
    renderer = await createRenderer(source, { ...options, supersample: options.supersample ?? defaults?.supersample, log, even });
    const { width, height, fps } = renderer;
    const uneven = formats.find(format => format.even && format.video !== false && (width % 2 || height % 2));
    if (uneven) throw new TenvideoError(`${width}×${height} cannot be encoded as ${uneven.name}: the width and height must be even (change the scale, or give a width or height in pixels and the other is made even)`);

    const [first, last] = frameSpan(renderer.frames, fps, options);
    const count = last - first;
    if (count <= 0) throw new TenvideoError(`nothing to render between ${options.range?.[0]}s and ${options.range?.[1]}s (the composition is ${renderer.duration.toFixed(2)}s long)`);
    const seconds = count / fps;

    // (sound, moved to the stretch being rendered: its first frame is the file's 0)
    const paths = outputPaths(formats, options.out, source.name ?? 'video');
    sounds = join(dirname(paths[0]), `.sound-${process.pid}-${Math.random().toString(36).slice(2)}`);
    const clips = options.muted ? [] : await mixedDown(renderer.audio().map(clip => ({ ...clip, start: clip.start - first / fps })), seconds, sounds, options.signal);
    const mix = audioMix(clips, seconds);
    const soundOnly = formats.filter(format => format.video === false);
    if (soundOnly.length && !mix) throw new TenvideoError(`${source.name ?? 'the composition'} has ${options.muted ? 'been muted' : 'no sound'}${options.range || options.frameRange ? ' in that stretch' : ''}: there is nothing to write as ${soundOnly.map(format => format.name).join(', ')}`);
    const pictures = formats.filter(format => format.video !== false);

    // what each format is to be given: with or without transparency, and 16 bits where the frames have them
    const { deep, supersample, samples } = renderer, blended = (source as { linear?: boolean }).linear ?? options.linear ?? false;
    const layoutOf = (format: OutputFormat): PixelLayout => `${format.alpha ? 'straight' : 'opaque'}${deep && format.depth === 16 ? '16' : ''}`;
    const layouts = pixelLayouts.filter(layout => pictures.some(format => layoutOf(format) === layout));
    const sentBytes = layouts.reduce((bytes, layout) => bytes + width * height * (layout.endsWith('16') ? 8 : 4), 0);

    // threads: as asked, but never more than there are frames, and only for a composition loaded from a module
    let workers = 1;
    if (pictures.length && options.concurrency !== undefined && options.concurrency !== 1) {
      const chromium = allSources(source).some(inner => chromiumKinds.has(inner.kind));
      // (what a thread holds while it draws: its surfaces at the size it draws at, the sum of a deep frame, and the frames it has sent)
      const surfaceBytes = width * height * 4 * supersample * supersample;
      const frameBytes = surfaceBytes + ((deep ? width * height * 16 + sentBytes : 0) + (blended ? surfaceBytes * 8 : deep ? surfaceBytes * 4 : 0)) / 6;
      workers = options.concurrency === 'auto' ? defaultConcurrency({ frames: count, frameBytes, chromium, held: Math.max(0, ...allSources(source).map(({ holds = 0 }) => holds)) }) : Math.min(options.concurrency, count);
      if (workers > 1 && !ref) {
        if (options.concurrency !== 'auto') throw new TenvideoError('rendering on several threads needs the composition as a module, which each thread loads for itself: render({ module: import.meta.url, export: \'film\' }, { concurrency }) (or concurrency 1)');
        workers = 1;
      }
    }

    const made = [
      samples > 1 ? `motion blur (${samples} moments a frame)` : '', supersample > 1 ? `supersampled ${supersample}×` : '',
      blended ? 'blended in linear light' : '', layouts.some(layout => layout.endsWith('16')) ? '16 bits to the encoder' : ''
    ].filter(Boolean).join(', ');
    log.info(`Rendering ${source.name ?? 'composition'}: ${pictures.length ? `${width}×${height} at ${fps} fps, ` : 'the sound only, '}${seconds.toFixed(2)}s (${count} frames)${mix ? ', with sound' : ''}${workers > 1 ? `, on ${workers} threads` : ''}${pictures.length && made ? `; ${made}` : ''}`);
    const context = { width, height, fps, frames: count, duration: seconds, audio: mix, clips: mix ? clips : [], preview: options.preview ?? false, log };
    formats.forEach((format, i) => sinks.push({ format, sink: format.open(paths[i], { ...context, depth: format.video !== false && layoutOf(format).endsWith('16') ? 16 : 8 }) }));

    const drawn = sinks.filter(({ format }) => format.video !== false);
    if (drawn.length) {
      let frames: AsyncIterable<FramePixels>;
      if (workers > 1) {
        // (the workers prepare for themselves; what the main thread prepared can go, Chromiums and all)
        await renderer.close();
        frames = parallelFrames({
          ref: ref!, workers, first, last, log, signal: options.signal,
          // (sized as the main thread was, from the same numbers, so that every pixel comes out the same)
          setup: {
            scale: options.scale, width: options.width, height: options.height, even, fps, cacheDir: options.cacheDir ? resolvePath(options.cacheDir) : defaultCacheDir(), preview: options.preview ?? false,
            motionBlur: frameBlur(options.motionBlur), supersample, linear: options.linear, layouts
          },
          expect: { width, height, frames: renderer.frames }
        });
      } else {
        frames = drawFrames(renderer, first, last, layouts);
      }
      let done = 0;
      for await (const frame of frames) {
        await Promise.all(drawn.map(({ sink, format }) => sink.write(frame[layoutOf(format)]!)));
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
    if (sounds) rmSync(sounds, { recursive: true, force: true });
    (log as { end?(): void }).end?.();
  }
}

// frames first ≤ n < last, drawn here, one at a time
async function* drawFrames(renderer: Renderer, first: number, last: number, layouts: readonly PixelLayout[]) {
  for (let index = first; index < last; index++) yield await renderer.pixels(index, layouts);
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
