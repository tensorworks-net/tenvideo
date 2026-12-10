// Animation: any property marked Animatable takes either a plain value or a function of time. Time is in
// seconds from the start of the layer the property belongs to, so an animation moves with its layer.
//
//   opacity: 0.5                                     a constant
//   opacity: t => Math.min(1, t / 0.4)               any function of time
//   opacity: tween(0, 1, { duration: 0.4 })          from one value to another
//   position: keyframes([[0, [200, 540]], [1.2, [960, 540], 'easeOutCubic'], [3, [960, 400]]])
//
// Numbers, lists of numbers (points, sizes) and colours are interpolated; anything else switches at the keyframe.
import { isColor, mixColor } from './color.ts';
import { easeInOutCubic, springAt, springDuration, toEase, type EaseLike, type SpringPhysics } from './ease.ts';
import { clamp, TenvideoError } from './types.ts';

// what an animation may want to know besides the time
export interface AnimationInfo {
  duration: number;   // how long its layer lasts, in seconds (Infinity when nothing bounds it)
  fps: number;
}
export type Animation<T> = (time: number, info: AnimationInfo) => T;
export type Animatable<T> = T | Animation<T>;

const still: AnimationInfo = { duration: Infinity, fps: 60 };

export function resolve<T>(value: Animatable<T>, time: number, info: AnimationInfo = still): T {
  return typeof value === 'function' ? (value as Animation<T>)(time, info) : value;
}
export const isAnimated = (value: unknown): boolean => typeof value === 'function';

// The value `t` of the way from `a` to `b`
export function interpolate<T>(a: T, b: T, t: number): T {
  if (typeof a === 'number' && typeof b === 'number') return (a + (b - a) * t) as T;
  if (Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every(n => typeof n === 'number'))
    return a.map((n, i) => n + (b[i] - n) * t) as T;
  if (typeof a === 'string' && typeof b === 'string' && isColor(a) && isColor(b)) return mixColor(a, b, t) as T;
  return t < 1 ? a : b;
}

// A keyframe: a time, the value held there, and optionally the easing of the move that arrives at it
export type Keyframe<T> = readonly [time: number, value: T, ease?: EaseLike] | { at: number; value: T; ease?: EaseLike };

export interface KeyframeOptions {
  ease?: EaseLike;                  // for moves that name none (default: linear)
  loop?: boolean | 'pingpong';      // repeat from the first keyframe after the last (or back and forth)
}

// The value is held before the first keyframe and after the last.
export function keyframes<T>(frames: readonly Keyframe<T>[], { ease, loop = false }: KeyframeOptions = {}): Animation<T> {
  if (!frames.length) throw new TenvideoError('keyframes: give at least one keyframe');
  const fallback = toEase(ease);
  // (told apart with isArray: an array has an `at` of its own)
  const isPair = (frame: Keyframe<T>): frame is readonly [number, T, EaseLike?] => Array.isArray(frame);
  const keys = frames.map(frame => (isPair(frame) ? { at: frame[0], value: frame[1], ease: toEase(frame[2], fallback) } : { at: frame.at, value: frame.value, ease: toEase(frame.ease, fallback) }));
  for (let i = 1; i < keys.length; i++)
    if (keys[i].at < keys[i - 1].at) throw new TenvideoError(`keyframes: times must not go backwards (${keys[i].at} follows ${keys[i - 1].at})`);
  const first = keys[0], last = keys[keys.length - 1], span = last.at - first.at;
  return time => {
    let t = time;
    if (loop && span > 0 && t > first.at) {
      const cycles = (t - first.at) / span, whole = Math.floor(cycles), part = cycles - whole;
      t = first.at + (loop === 'pingpong' && whole % 2 === 1 ? 1 - part : part) * span;
    }
    if (t <= first.at) return first.value;
    if (t >= last.at) return last.value;
    // (the last keyframe at or before t: a second one at the same time is a jump)
    let i = keys.length - 2;
    while (i > 0 && keys[i].at > t) i--;
    const from = keys[i], to = keys[i + 1];
    if (to.at === from.at) return to.value;
    return interpolate(from.value, to.value, to.ease((t - from.at) / (to.at - from.at)));
  };
}

export interface TweenOptions { start?: number; duration?: number; ease?: EaseLike }

// From one value to another: held at `from` until `start`, at `to` after `duration` (default: a second, eased in and out)
export function tween<T>(from: T, to: T, { start = 0, duration = 1, ease }: TweenOptions = {}): Animation<T> {
  const curve = toEase(ease, easeInOutCubic);
  return time => (time <= start ? from : time >= start + duration ? to : interpolate(from, to, curve((time - start) / duration)));
}

export interface SpringTweenOptions extends SpringPhysics {
  start?: number;          // when it is let go. Default 0
  duration?: number;       // squeezed or stretched to last this long. Default: as long as the spring takes to settle
  threshold?: number;      // how close to `to` counts as settled, as a fraction of the distance. Default 0.001
}

// From one value to another on a physical spring: it moves at the spring's own speed, overshoots if the spring
// does, and is exactly `to` once it has settled (springDuration says when).
//   scale: springTween(0.6, 1, { stiffness: 180, damping: 12 })
export function springTween<T>(from: T, to: T, { start = 0, duration, threshold, ...spec }: SpringTweenOptions = {}): Animation<T> {
  const settle = springDuration(spec, { threshold });
  const length = duration ?? settle;
  if (!(length > 0)) throw new TenvideoError('springTween(): the duration must be above 0');
  return time => {
    if (time <= start) return from;
    if (time >= start + length) return to;
    return interpolate(from, to, springAt(spec, ((time - start) / length) * settle));
  };
}

// ---- remapping -------------------------------------------------------------------------------------------------
// What happens to a value outside the input range: held at the end ('clamp'), carried on along the first or last
// segment's slope ('extend'), passed through unchanged ('identity'), or wrapped round to repeat the range ('wrap').
export type Extrapolate = 'clamp' | 'extend' | 'identity' | 'wrap';

export interface RemapOptions {
  ease?: EaseLike | readonly EaseLike[];   // within each segment: one for all, or one per segment. Default linear
  extrapolate?: Extrapolate;               // both sides. Default 'clamp'
  left?: Extrapolate;                      // below the first input, instead
  right?: Extrapolate;                     // above the last input, instead
}

// A value carried from one range to another through matching points: remap(time, [0, 1, 3, 4], [0, 1, 1, 0])
// rises over the first second, holds, and falls over the last. Inputs must not go backwards; outputs may be
// numbers, lists of numbers or colours ('extend' and 'identity' are for numbers).
//   opacity: t => remap(t, [0, 0.4], [0, 1])
//   position: t => remap(t, [0, 2], [[0, 540], [1920, 540]], { ease: 'easeInOutSine' })
export function remap<T>(value: number, input: readonly number[], output: readonly T[], { ease, extrapolate = 'clamp', left = extrapolate, right = extrapolate }: RemapOptions = {}): T {
  if (input.length < 2 || input.length !== output.length) throw new TenvideoError(`remap(): give at least two inputs and as many outputs as inputs (there were ${input.length} and ${output.length})`);
  for (let i = 1; i < input.length; i++)
    if (!(input[i] >= input[i - 1])) throw new TenvideoError(`remap(): inputs must not go backwards (${input[i]} follows ${input[i - 1]})`);
  const first = input[0], last = input[input.length - 1];
  let x = value;
  const side = x < first ? left : x > last ? right : undefined;
  if (side === 'identity') return x as T;
  if (side === 'clamp') return x < first ? output[0] : output[output.length - 1];
  if (side === 'wrap' && last > first) x = first + ((((x - first) % (last - first)) + (last - first)) % (last - first));
  // the segment it is in (or the end one it carries on from)
  let i = 0;
  while (i < input.length - 2 && x > input[i + 1]) i++;
  const a = input[i], b = input[i + 1];
  if (b === a) return x < a ? output[i] : output[i + 1];
  const curve = toEase(Array.isArray(ease) ? (ease as readonly EaseLike[])[Math.min(i, ease.length - 1)] : (ease as EaseLike | undefined));
  const t = (x - a) / (b - a);
  // (outside the range the line carries on straight: the curve is only for the inside)
  return interpolate(output[i], output[i + 1], t < 0 || t > 1 ? t : curve(t));
}

// Smooth pseudo-random drift around zero, the same every render: `frequency` changes of direction a second, within
// ±`amplitude`. For a point, use two with different seeds.
export function wiggle(frequency: number, amplitude: number, { seed = 1 }: { seed?: number } = {}): Animation<number> {
  // (a lattice of fixed random values, eased between)
  const value = (n: number) => {
    const x = Math.sin((n + seed * 101.7) * 12.9898) * 43758.5453;
    return (x - Math.floor(x)) * 2 - 1;
  };
  return time => {
    const x = time * frequency, i = Math.floor(x), f = x - i, s = f * f * (3 - 2 * f);
    return (value(i) + (value(i + 1) - value(i)) * s) * amplitude;
  };
}

// An animation started `seconds` later (and held at its first value until then)
export const delay = <T>(animation: Animation<T>, seconds: number): Animation<T> => (time, info) => animation(Math.max(0, time - seconds), info);

// One animation's value passed through a function: map(tween(0, 1), v => [960, 540 - v * 40])
export const map = <T, U>(value: Animatable<T>, fn: (value: T, time: number) => U): Animation<U> => (time, info) => fn(resolve(value, time, info), time);

// Progress from 0 to 1 over the layer's last `seconds` (0 before that), for moves timed against a layer's end
export const untilEnd = (seconds: number): Animation<number> => (time, info) =>
  Number.isFinite(info.duration) ? clamp((time - (info.duration - seconds)) / seconds) : 0;
