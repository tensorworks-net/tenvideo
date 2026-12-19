// Motion blur and trails. A frame is a function of time, so real motion blur is exact here: what a camera's open
// shutter would have caught is the picture drawn at several moments across the shutter and averaged.
//
//   motionBlur(scene)                                 everything that moves in it, blurred (8 moments a frame)
//   motionBlur(composition({ … }), { shutter: 360 })  a whole composition, still renderable as one
//   layer(card, { motionBlur: true })                 only the layer's own movement: cheaper, see below
//   trail(ball, { copies: 5, lag: 0.04 })             copies lagging behind it, each fainter
//
// The shutter is an angle, as on a film camera: 360° is open for the whole frame, 180° (the default) for half of
// it. Moments are spread evenly across it, centred on the frame's time unless `phase` says otherwise.
//
// Cost: motionBlur(source) draws its source `samples` times a frame and adds the pictures up in JavaScript, so
// a layer with it costs about `samples` times as much to draw, plus some 25 ms a sample for a 1080p picture. The
// layer prop `motionBlur` draws the source once and places that picture `samples` times where the layer is at
// each moment: it blurs a layer flying in, spinning or growing, not what moves inside the layer, and costs a
// few placements of one picture.
//
// The pictures are averaged as 16-bit sums of premultiplied pixels, so eight 8-bit pictures make an average that
// is right to the last bit, and a moving edge fades to transparent rather than to a dark fringe.
import { resolve, type Animatable, type AnimationInfo } from './animate.ts';
import { breathe, ImageData, readPixels, type Context2D } from './canvas.ts';
import { FrameSum } from './deep.ts';
import type { Matrix } from './outline.ts';
import type { DrawContext, PrepareContext, Source } from './source.ts';
import type { Surface, SurfacePool } from './surface.ts';
import { clamp, EPSILON, TenvideoError } from './types.ts';

export interface MotionBlurOptions {
  samples?: number;                 // moments drawn and averaged each frame, 1 to 256. Default 8
  shutter?: Animatable<number>;     // how long the shutter is open, in degrees of a frame: 360 is the whole frame,
                                    //   180 half of it (film's usual). Default 180
  phase?: number;                   // when it opens, in degrees of a frame from the frame's own time. Default:
                                    //   minus half the shutter, so the moments are centred on the frame
}

// The settings at a moment, filled in and checked; undefined when they would blur nothing
export function blurSettings({ samples = 8, shutter = 180, phase }: MotionBlurOptions, time: number, info: AnimationInfo): Required<MotionBlurOptions> & { shutter: number } | undefined {
  const count = Math.round(samples), angle = resolve(shutter, time, info);
  if (!(count >= 1) || count > 256) throw new TenvideoError(`motion blur: \`samples\` is ${samples}; give a whole number from 1 to 256`);
  if (count === 1 || !(angle > 0)) return undefined;
  return { samples: count, shutter: angle, phase: phase ?? -angle / 2 };
}

// The moments a frame at `time` is made of: `samples` of them, evenly across the shutter
export function shutterTimes(time: number, fps: number, { samples = 8, shutter = 180, phase }: MotionBlurOptions): number[] {
  const angle = typeof shutter === 'number' ? shutter : resolve(shutter, time);
  const frame = 1 / fps, opens = time + ((phase ?? -angle / 2) / 360) * frame, open = (angle / 360) * frame;
  return Array.from({ length: samples }, (_, k) => opens + ((k + 0.5) / samples) * open);
}

// The product of two matrices: `b` applied first, then `a`
export function multiply(a: Matrix, b: Matrix): Matrix {
  return [
    a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]
  ];
}

// Pictures added up and averaged. They are summed premultiplied (as the canvas keeps them), so a pixel that is
// transparent in some of them counts for nothing there, and the average is turned back to straight colour once.
// `linear`: the pictures are averaged as linear light, for a group that blends its layers that way (deep.ts).
export class Accumulator {
  readonly width: number;
  readonly height: number;
  private sum?: Uint16Array;
  private light?: FrameSum;
  private linear = false;
  private count = 0;

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
  }

  clear(linear = false): this {
    this.linear = linear;
    if (linear) (this.light ??= new FrameSum(this.width, this.height)).clear();
    else (this.sum ??= new Uint16Array(this.width * this.height * 4)).fill(0);
    this.count = 0;
    return this;
  }

  // adds a surface of the same size
  add(surface: Surface): void {
    const data = readPixels(surface.canvas);
    if (this.linear) this.light!.add(data);
    else { const sum = (this.sum ??= new Uint16Array(this.width * this.height * 4)); for (let i = 0; i < sum.length; i++) sum[i] += data[i]; }
    this.count++;
  }

  // counts a moment at which there was nothing to draw
  skip(): void {
    if (this.linear) this.light!.addNothing();
    this.count++;
  }

  // the average, written over everything on `target` (a surface of the same size)
  write(target: Surface): void {
    if (this.linear) {
      const image = new ImageData(this.width, this.height);
      this.light!.bytes(image.data, true);
      target.ctx.putImageData(image, 0, 0);
      return;
    }
    const sum = (this.sum ??= new Uint16Array(this.width * this.height * 4)), count = Math.max(1, this.count);
    const out = new Uint8ClampedArray(sum.length);
    for (let i = 0; i < sum.length; i += 4) {
      const alpha = sum[i + 3];
      if (!alpha) continue;
      const toStraight = 255 / alpha;
      out[i] = Math.round(sum[i] * toStraight);
      out[i + 1] = Math.round(sum[i + 1] * toStraight);
      out[i + 2] = Math.round(sum[i + 2] * toStraight);
      out[i + 3] = Math.round(alpha / count);
    }
    target.ctx.putImageData(new ImageData(out, this.width, this.height), 0, 0);
  }
}

// Accumulators are handed out and given back like surfaces, a few kept per render for the next frame: a 1080p one
// is 16 MB, too much to make every frame. (One blur can be inside another, so each user has its own while it works.)
const idle = new WeakMap<SurfacePool, Accumulator[]>();
export function acquireAccumulator(pool: SurfacePool, width: number, height: number, linear = false): Accumulator {
  const kept = idle.get(pool) ?? [];
  idle.set(pool, kept);
  const i = kept.findIndex(sum => sum.width === width && sum.height === height);
  return (i >= 0 ? kept.splice(i, 1)[0] : new Accumulator(width, height)).clear(linear);
}
export function releaseAccumulator(pool: SurfacePool, sum: Accumulator): void {
  const kept = idle.get(pool) ?? [];
  idle.set(pool, kept);
  kept.push(sum);
  if (kept.length > 4) kept.shift();
}

// A flattened layer is never drawn larger than this on a side (as in the compositor)
const MAX_RASTER = 8192;

export interface WrapOptions {
  name?: string;
  padding?: number;      // units drawn around its box, for what moves outside it. Default 0
}

// A surface for drawing a source alone: its box at the density it will be shown at, with `padding` around it.
// Release it to the frame's pool when done.
interface Alone { surface: Surface; at: number; inset: number }
function alone(frame: DrawContext, padding: number): Alone {
  const { width, height } = frame.size;
  const at = Math.min(frame.density, MAX_RASTER / Math.max(width + padding * 2, height + padding * 2));
  // (rounded before the ceiling, so floating-point error in a product such as 100 × 1.37 adds no pixel)
  const whole = (value: number) => Math.ceil(value - 1e-6);
  const inset = whole(padding * at);
  return { surface: frame.pool.acquire(whole(width * at) + inset * 2, whole(height * at) + inset * 2), at, inset };
}

// Draws the source at `time` on such a surface, over whatever was there
async function drawAlone(inner: Source, frame: DrawContext, time: number, { surface, at, inset }: Alone): Promise<void> {
  surface.ctx.reset();
  surface.ctx.setTransform(at, 0, 0, at, inset, inset);
  await inner.draw(surface.ctx, { ...frame, time, density: at });
}

// Places such a surface back in the source's box
function place(ctx: Context2D, { surface, at, inset }: Alone, opacity = 1): void {
  ctx.save();
  ctx.scale(1 / at, 1 / at);
  ctx.globalAlpha *= opacity;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(surface.canvas, -inset, -inset);
  ctx.restore();
}

// A wrapper source that passes everything but drawing through to the source inside it. Wrapping a composition
// gives a composition (same size, frame rate and layers), so the result can be rendered as it is.
function wrapper(kind: string, inner: Source, name: string | undefined, draw: Source['draw'], flat: boolean): Source {
  const self: Source = {
    kind, name: name ?? inner.name, flat,
    size: inner.size, duration: inner.duration, markers: inner.markers,
    async prepare(context: PrepareContext) {
      await context.prepare(inner);
      self.size = inner.size;
      self.duration = inner.duration;
      self.markers = inner.markers;
    },
    draw,
    audio: shown => inner.audio?.(shown) ?? [],
    children: () => inner.children?.() ?? [],
    sources: () => [inner],
    describe: () => [inner.kind, inner.describe?.()].filter(Boolean).join(': ')
  };
  const comp = inner as Source & { fps?: number; layers?: unknown; background?: unknown; linear?: boolean };
  if (inner.kind === 'composition' && typeof comp.fps === 'number')
    return Object.assign(self, { kind: 'composition', fps: comp.fps, layers: comp.layers, background: comp.background, linear: comp.linear });
  return self;
}

// The moments a source is drawn at are kept inside its own time: before 0 or at its end there is nothing to see,
// and a frame at the very start would otherwise fade in from transparent
function within(time: number, frame: DrawContext, inner: Source): number {
  let end = Math.min(frame.duration, inner.duration ?? Infinity);
  if (Number.isFinite(end)) end = Math.max(0, end - 2 * EPSILON);
  return clamp(time, 0, end);
}

export interface MotionBlurSourceOptions extends MotionBlurOptions, WrapOptions {}

// Real motion blur of everything that moves in `inner`: each frame it is drawn at `samples` moments across the
// shutter and the pictures are averaged. Use it around one source, a group, or a whole composition. (In a layer
// with `speed`, the shutter is measured in the source's own time.)
export function motionBlur(inner: Source, { name, padding = 0, ...options }: MotionBlurSourceOptions = {}): Source {
  return wrapper('motion-blur', inner, name, async (ctx, frame) => {
    const settings = blurSettings(options, frame.time, { duration: frame.duration, fps: frame.fps });
    if (!settings && inner.flat) return inner.draw(ctx, frame);
    const own = alone(frame, padding);
    if (!settings) await drawAlone(inner, frame, frame.time, own);
    else {
      const sum = acquireAccumulator(frame.pool, own.surface.width, own.surface.height, frame.linear);
      for (const time of shutterTimes(frame.time, frame.fps, settings)) {
        await drawAlone(inner, frame, within(time, frame, inner), own);
        sum.add(own.surface);
        await breathe();
      }
      sum.write(own.surface);
      releaseAccumulator(frame.pool, sum);
    }
    place(ctx, own);
    frame.pool.release(own.surface);
  }, true);
}

export interface TrailOptions extends WrapOptions {
  copies?: number;                  // how many copies lag behind it. Default 4
  lag?: number;                     // seconds each copy is behind the one before. Default 0.05
  opacity?: Animatable<number>;     // the nearest copy's opacity; each further one is fainter, down to nothing. Default 0.5
}

// Copies of `inner` as it was a moment ago, and a moment before that, drawn behind it and fading with age: a trail
// behind whatever moves in it. Before the source's time 0 there is nothing to copy.
export function trail(inner: Source, { name, padding = 0, copies = 4, lag = 0.05, opacity = 0.5 }: TrailOptions = {}): Source {
  if (!(copies >= 0) || !Number.isInteger(copies)) throw new TenvideoError(`trail: \`copies\` is ${copies}; give a whole number`);
  if (!(lag > 0)) throw new TenvideoError('trail: `lag` must be greater than 0');
  return wrapper('trail', inner, name, async (ctx, frame) => {
    const nearest = clamp(resolve(opacity, frame.time, { duration: frame.duration, fps: frame.fps }));
    for (let k = copies; k >= 1; k--) {
      const time = frame.time - k * lag, alpha = (nearest * (copies + 1 - k)) / copies;
      if (time < -EPSILON || alpha <= 0) continue;
      if (inner.flat) {
        ctx.save();
        ctx.globalAlpha *= alpha;
        await inner.draw(ctx, { ...frame, time });
        ctx.restore();
      } else {
        const own = alone(frame, padding);
        await drawAlone(inner, frame, time, own);
        place(ctx, own, alpha);
        frame.pool.release(own.surface);
      }
    }
    await inner.draw(ctx, frame);
  }, false);
}
