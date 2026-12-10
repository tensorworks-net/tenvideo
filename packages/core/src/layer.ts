// A layer: one source placed in a group. The source says what is drawn; the layer says when (start, duration,
// trim, speed), where (position, anchor, scale, rotation, fit), and how (opacity, blend mode, mask, effects, the
// moves it enters and leaves with). Layers are drawn in order, the first at the bottom.
import { resolve, type Animatable, type AnimationInfo } from './animate.ts';
import type { Effect } from './effects/effect.ts';
import type { Mask } from './mask.ts';
import type { Motion } from './motion.ts';
import type { MotionBlurOptions } from './motionblur.ts';
import { isSource, type Source } from './source.ts';
import { EPSILON, TenvideoError, read, type Lazy, type Size, type Vec2 } from './types.ts';

// How a layer's colours combine with what is beneath it: Photoshop's blend modes, by their CSS names ('add' is
// CSS's 'lighter'), and the Porter-Duff operators for cutting holes ('destination-out') and such.
export type BlendMode =
  | 'normal' | 'multiply' | 'screen' | 'overlay' | 'darken' | 'lighten' | 'color-dodge' | 'color-burn' | 'hard-light' | 'soft-light'
  | 'difference' | 'exclusion' | 'hue' | 'saturation' | 'color' | 'luminosity' | 'add'
  | 'source-atop' | 'source-in' | 'source-out' | 'destination-over' | 'destination-in' | 'destination-out' | 'destination-atop' | 'xor';

export const compositeOperation = (blend: BlendMode | undefined): GlobalCompositeOperation =>
  !blend || blend === 'normal' ? 'source-over' : blend === 'add' ? 'lighter' : blend;

// How a source is sized to the group it is placed in, before `scale`: its own size ('none'), as large as fits
// inside ('contain'), large enough to cover it ('cover'), or stretched to it exactly ('fill').
export type Fit = 'none' | 'contain' | 'cover' | 'fill';

export interface LayerProps {
  name?: string;
  visible?: boolean;

  // ---- when (seconds, in the time of the group it is in) ----
  start?: Lazy<number>;         // when it appears. Default 0
  duration?: Lazy<number>;      // how long it stays. Default: the source's own length, or until its group ends
  end?: Lazy<number>;           // …or when it goes, instead of `duration`
  trim?: number;                // seconds of the source skipped at its beginning. Default 0
  speed?: number;               // how fast the source plays: 2 is double speed, 0.5 is slow motion. Default 1
  loop?: boolean;               // the source starts over when it ends, for as long as the layer lasts
  reverse?: boolean;            // plays backwards: the layer as it would play forwards, from its last frame to its first
  // Time remapping: which moment of the source shows, in seconds into it, as a function of the layer's time (After
  // Effects' "time remap"). Holds, ramps, rewinds: timeRemap: keyframes([[0, 0], [1, 1], [3, 1], [4, 0]]). It sets
  // the source's time itself, so `trim`, `speed` and `reverse` are not used with it; `loop` wraps what it gives.
  // The layer has no length of its own: give it a `duration`. See also speedRamp().
  timeRemap?: Animatable<number>;
  freeze?: number;              // holds the source at this many seconds into it: a freeze frame. No length of its own

  // ---- where (the group's units) ----
  position?: Animatable<Vec2>;          // where the anchor point sits. Default: the middle of the group
  anchor?: Animatable<Vec2>;            // the point of the layer that `position` places and that scale and rotation
                                        //   turn about, as fractions of its box. Default [0.5, 0.5], its middle
  scale?: Animatable<number | Vec2>;    // Default 1
  rotation?: Animatable<number>;        // degrees, clockwise. Default 0
  fit?: Fit;                            // Default 'none'

  // ---- how ----
  opacity?: Animatable<number>;         // 0 to 1. Default 1
  blend?: BlendMode;                    // Default 'normal'
  mask?: Mask;                          // what of the layer shows: a shape, or another layer's alpha or brightness
  effects?: Effect[];                   // applied in order to the masked layer, before it is placed
  enter?: Motion;                       // how it arrives (fade, slide, wipe…)
  exit?: Motion;                        // how it leaves
  motionBlur?: boolean | MotionBlurOptions;   // blurs the layer's own movement (position, scale, rotation,
                                        //   opacity) across a shutter; motionBlur(source) blurs what moves inside it
  // ---- its sound ----
  volume?: Animatable<number>;          // of the sound its source brings, 1 as it is, 0 silent: a number, or a
                                        //   function of the layer's time for fades and ducking. Default 1
  pitch?: number;                       // semitones its sound is shifted by, without changing its speed. Default 0
  keepPitch?: boolean;                  // at a changed `speed`, its sound keeps its pitch (true, the default) or rises
                                        //   and falls with the speed, as a tape played faster does (false)
}

export interface Timing { start: number; duration: number }   // duration may be Infinity: until the group ends

const LAYER = Symbol.for('tenvideo.layer');

export interface Layer {
  readonly [LAYER]: true;
  readonly source: Source;
  readonly props: LayerProps;
  // set when the group holding it is laid out (after its sources are prepared)
  timing?: Timing;
}

export type LayerLike = Layer | Source;

export const isLayer = (value: unknown): value is Layer => !!value && typeof value === 'object' && (value as Layer)[LAYER] === true;

// A source placed in space and time. Given a layer instead of a source, it is that layer again with these values
// over the ones it had (a value given replaces the old one whole; `duration` and `end` replace each other): the
// way to use a layer another script made, a little differently.
//   const card = titleCard('Hello');                          from someone else's module
//   layer(card, { duration: 5, effects: [sepia()] })          the same card, longer and brown
export function layer(source: LayerLike, props: LayerProps = {}): Layer {
  if (isLayer(source)) {
    const { duration, end, ...kept } = source.props;
    return layer(source.source, { ...kept, ...(props.duration !== undefined || props.end !== undefined ? {} : { duration, end }), ...props });
  }
  if (!isSource(source)) throw new TenvideoError('layer(): the first argument must be a source (text(…), image(…), a composition…)');
  if (props.duration !== undefined && props.end !== undefined) throw new TenvideoError(`layer${props.name ? ` "${props.name}"` : ''}: give \`duration\` or \`end\`, not both`);
  if (props.speed !== undefined && !(props.speed > 0)) throw new TenvideoError('layer: `speed` must be greater than 0');
  const remapped = props.timeRemap !== undefined ? '`timeRemap`' : props.freeze !== undefined ? '`freeze`' : undefined;
  if (remapped) {
    const named = props.name ? ` "${props.name}"` : '';
    if (props.timeRemap !== undefined && props.freeze !== undefined) throw new TenvideoError(`layer${named}: give \`remap\` or \`freeze\`, not both`);
    const clash = (['trim', 'speed', 'reverse'] as const).filter(key => props[key] !== undefined && props[key] !== false);
    if (clash.length) throw new TenvideoError(`layer${named}: ${remapped} says which moment of the source shows, so ${clash.map(key => `\`${key}\``).join(' and ')} cannot be used with it (leave ${clash.length > 1 ? 'them' : 'it'} out)`);
    if (props.freeze !== undefined && !Number.isFinite(props.freeze)) throw new TenvideoError(`layer${named}: \`freeze\` is a time in the source, in seconds`);
  }
  return { [LAYER]: true, source, props };
}

// a bare source is a layer with every default
export function toLayer(item: LayerLike): Layer {
  if (isLayer(item)) return item;
  if (isSource(item)) return layer(item);
  throw new TenvideoError('expected a layer or a source');
}

export const layerName = (item: Layer): string => item.props.name ?? item.source.name ?? item.source.kind;

// When a layer is shown, once its source's length is known.
export function resolveTiming(item: Layer): Timing {
  const { props, source } = item;
  const start = read(props.start) ?? 0;
  const trim = props.trim ?? 0, speed = props.speed ?? 1;
  let duration: number;
  if (props.duration !== undefined) duration = read(props.duration);
  else if (props.end !== undefined) duration = read(props.end) - start;
  // (a remapped or frozen layer could show any part of its source for any time: like a still, it has no length)
  else if (source.duration !== undefined && !props.loop && props.timeRemap === undefined && props.freeze === undefined) duration = Math.max(0, (source.duration - trim) / speed);
  else duration = Infinity;
  if (!Number.isFinite(start) || Number.isNaN(duration) || duration < 0)
    throw new TenvideoError(`layer "${layerName(item)}": start ${start} and duration ${duration} do not make a time span`);
  return { start, duration };
}

const wrap = (value: number, length: number) => ((value % length) + length) % length;

// Which moment of its source a layer shows, `time` seconds after it begins. `info` is the layer's: its length
// (cut to its group's end) and the frame rate. A reversed layer plays the frames it would have played forwards in
// the opposite order, so its first frame is the forward play's last (a frame before its end), not its end.
export function sourceTimeAt(item: Layer, time: number, info: AnimationInfo): number {
  const { props, source } = item;
  let at: number;
  if (props.freeze !== undefined) at = props.freeze;
  else if (props.timeRemap !== undefined) at = resolve(props.timeRemap, time, info);
  else {
    let played = time;
    if (props.reverse) {
      if (!Number.isFinite(info.duration)) throw new TenvideoError(`layer "${layerName(item)}": \`reverse\` plays it from its end, and it has none: give the layer a \`duration\``);
      played = Math.max(0, info.duration - time - 1 / info.fps);
    }
    at = (props.trim ?? 0) + played * (props.speed ?? 1);
  }
  return props.loop && source.duration ? wrap(at, source.duration) : at;
}

// How much of its source's time a layer goes through while it lasts `duration` seconds: what its source is told as
// DrawContext.duration. One pass for a loop; the source's own length (or none) when the layer is remapped.
export function sourceSpan(item: Layer, duration: number): number {
  const { props, source } = item;
  if (props.timeRemap !== undefined || props.freeze !== undefined) return source.duration ?? Infinity;
  if (props.loop && source.duration) return source.duration;
  return (props.trim ?? 0) + duration * (props.speed ?? 1);
}

// The time in the layer's group at which its source reaches `sourceTime` (a marker's, say): the first time, for a
// layer that loops or is remapped. On a reversed layer it is exact to within a frame.
export function timeOf(item: Layer, sourceTime: Lazy<number>): () => number {
  return () => {
    const { props, source } = item;
    const start = read(props.start) ?? 0, target = read(sourceTime);
    if (props.freeze !== undefined || props.timeRemap !== undefined) return start + firstReached(item, target);
    const trim = props.trim ?? 0, speed = props.speed ?? 1;
    let into = target - trim;
    if (props.loop && source.duration) into = wrap(into, source.duration);
    if (!props.reverse) return start + into / speed;
    const { duration } = resolveTiming(item);
    if (!Number.isFinite(duration)) throw new TenvideoError(`timeOf(): layer "${layerName(item)}" is reversed and has no length to be reversed over: give it a \`duration\``);
    return start + Math.max(0, duration - into / speed);
  };
}

// The first time a remapped layer shows `target` in its source, found by walking its remap
function firstReached(item: Layer, target: number): number {
  const { props } = item;
  const never = () => new TenvideoError(`timeOf(): layer "${layerName(item)}" never shows ${target}s of its source`);
  if (props.freeze !== undefined) {
    if (Math.abs(props.freeze - target) > EPSILON) throw never();
    return 0;
  }
  const { duration } = resolveTiming(item);
  // (a remap is any function: it is walked in small steps, ten minutes at most when the layer has no length)
  const length = Number.isFinite(duration) ? duration : 600, info: AnimationInfo = { duration, fps: 60 };
  const at = (time: number) => sourceTimeAt(item, time, info) - target;
  const step = 1 / 240;
  let before = at(0);
  if (Math.abs(before) <= EPSILON) return 0;
  for (let time = step; time < length + step / 2; time += step) {
    const now = at(Math.min(time, length));
    if (Math.abs(now) <= EPSILON || Math.sign(now) !== Math.sign(before)) {
      // (closer, by halving the step it crossed in. A remap that jumps over the moment, or a loop starting over,
      // changes sign without passing through it: that is not a time it shows, and the walk goes on.)
      let low = Math.max(0, time - step), high = Math.min(time, length);
      for (let i = 0; i < 40; i++) {
        const middle = (low + high) / 2;
        if (Math.sign(at(middle)) === Math.sign(before) && Math.abs(at(middle)) > EPSILON) low = middle; else high = middle;
      }
      if (Math.abs(at(high)) < 1e-3) return high;
    }
    before = now;
  }
  throw never();
}

// A remap that plays the source at a speed that changes over time: the source's time is where playing at `speed`
// (a function of the layer's time, like any animation) has got to. A ramp from normal speed to slow motion and back:
//   timeRemap: speedRamp(keyframes([[0, 1], [1, 0.25], [2.5, 0.25], [3, 1]]))
export interface SpeedRampOptions {
  from?: number;      // where in the source it begins, seconds. Default 0
  step?: number;      // seconds between the points the speed is added up at. Default 1/600
}
export function speedRamp(speed: Animatable<number>, { from = 0, step = 1 / 600 }: SpeedRampOptions = {}): (time: number, info: AnimationInfo) => number {
  if (typeof speed === 'number') return time => from + speed * time;
  if (!(step > 0)) throw new TenvideoError('speedRamp: `step` must be greater than 0');
  // (the running total at each whole step, worked out as far as it has been asked for: the same numbers whatever
  // order frames are drawn in, so this is a cache, not state)
  const totals = [0];
  let seen: AnimationInfo | undefined;
  return (time, info) => {
    if (seen && (seen.duration !== info.duration || seen.fps !== info.fps)) totals.length = 1;
    seen = info;
    const t = Math.max(0, time), whole = Math.floor(t / step);
    const rate = (at: number) => resolve(speed, at, info);
    // (each step by Simpson's rule: exact for speeds that change in straight lines or parabolas)
    const area = (a: number, b: number) => ((b - a) / 6) * (rate(a) + 4 * rate((a + b) / 2) + rate(b));
    while (totals.length <= whole) { const k = totals.length - 1; totals.push(totals[k] + area(k * step, (k + 1) * step)); }
    return from + totals[whole] + area(whole * step, t);
  };
}

// The scale that fits a box of `size` into `into`
export function fitScale(fit: Fit | undefined, size: Size, into: Size): Vec2 {
  if (!fit || fit === 'none' || !size.width || !size.height) return [1, 1];
  const sx = into.width / size.width, sy = into.height / size.height;
  if (fit === 'fill') return [sx, sy];
  const s = fit === 'contain' ? Math.min(sx, sy) : Math.max(sx, sy);
  return [s, s];
}
