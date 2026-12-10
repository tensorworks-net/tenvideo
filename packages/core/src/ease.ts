// Easing curves: functions from progress in [0, 1] to progress (which may overshoot, for back and spring).
//
//   tween(0, 1, { ease: 'easeOutCubic' })                              a named curve
//   tween(0, 1, { ease: easeOut(power(2.5)) })                         one built from another
//   tween(0, 1, { duration: springDuration(soft), ease: spring(soft) })   a spring, at its own speed
import { clamp, TenvideoError } from './types.ts';

export type Ease = (t: number) => number;

const inOut = (easeIn: Ease): Ease => t => (t < 0.5 ? easeIn(t * 2) / 2 : 1 - easeIn((1 - t) * 2) / 2);
const out = (easeIn: Ease): Ease => t => 1 - easeIn(1 - t);

export const linear: Ease = t => t;
export const easeInQuad = power(2), easeOutQuad = out(easeInQuad), easeInOutQuad = inOut(easeInQuad);
export const easeInCubic = power(3), easeOutCubic = out(easeInCubic), easeInOutCubic = inOut(easeInCubic);
export const easeInQuart = power(4), easeOutQuart = out(easeInQuart), easeInOutQuart = inOut(easeInQuart);
export const easeInQuint = power(5), easeOutQuint = out(easeInQuint), easeInOutQuint = inOut(easeInQuint);
export const easeInSine: Ease = t => 1 - Math.cos((t * Math.PI) / 2);
export const easeOutSine = out(easeInSine), easeInOutSine = inOut(easeInSine);
export const easeInExpo: Ease = t => (t <= 0 ? 0 : 2 ** (10 * t - 10));
export const easeOutExpo = out(easeInExpo), easeInOutExpo = inOut(easeInExpo);
export const easeInCirc: Ease = t => 1 - Math.sqrt(1 - Math.min(1, t) ** 2);
export const easeOutCirc = out(easeInCirc), easeInOutCirc = inOut(easeInCirc);
// (a little past the end and back: 1.70158 overshoots by a tenth)
export const easeInBack: Ease = t => 2.70158 * t ** 3 - 1.70158 * t ** 2;
export const easeOutBack = out(easeInBack), easeInOutBack = inOut(easeInBack);
export const easeOutBounce: Ease = t => {
  const n = 7.5625, d = 2.75;
  if (t < 1 / d) return n * t * t;
  if (t < 2 / d) return n * (t -= 1.5 / d) * t + 0.75;
  if (t < 2.5 / d) return n * (t -= 2.25 / d) * t + 0.9375;
  return n * (t -= 2.625 / d) * t + 0.984375;
};
export const easeOutElastic: Ease = t => (t <= 0 ? 0 : t >= 1 ? 1 : 2 ** (-10 * t) * Math.sin((t * 10 - 0.75) * ((2 * Math.PI) / 3)) + 1);
// a hand's reach: quick start, long gentle landing (the minimum-jerk profile)
export const reach: Ease = t => t * t * t * (10 - 15 * t + 6 * t * t);

// CSS's cubic-bezier(x1, y1, x2, y2): solved for t by Newton's method, then bisection where the slope is flat
export function cubicBezier(x1: number, y1: number, x2: number, y2: number): Ease {
  if (x1 < 0 || x1 > 1 || x2 < 0 || x2 > 1) throw new TenvideoError('cubicBezier: x1 and x2 must be between 0 and 1');
  const curve = (a: number, b: number, t: number) => ((1 - 3 * b + 3 * a) * t + (3 * b - 6 * a)) * t * t + 3 * a * t;
  const slope = (a: number, b: number, t: number) => 3 * (1 - 3 * b + 3 * a) * t * t + 2 * (3 * b - 6 * a) * t + 3 * a;
  return x => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let t = x;
    for (let i = 0; i < 8; i++) {
      const dx = curve(x1, x2, t) - x, d = slope(x1, x2, t);
      if (Math.abs(dx) < 1e-7) return curve(y1, y2, t);
      if (Math.abs(d) < 1e-6) break;
      t -= dx / d;
    }
    let lo = 0, hi = 1;
    t = x;
    for (let i = 0; i < 40; i++) {
      const dx = curve(x1, x2, t) - x;
      if (Math.abs(dx) < 1e-7) break;
      if (dx > 0) hi = t; else lo = t;
      t = (lo + hi) / 2;
    }
    return curve(y1, y2, t);
  };
}

// `count` equal steps, each jumping at its end (CSS's steps(n, jump-end)) or its start
export const steps = (count: number, jump: 'end' | 'start' = 'end'): Ease => t =>
  clamp((jump === 'end' ? Math.floor(t * count) : Math.ceil(t * count)) / count);

// ---- curves from curves ----------------------------------------------------------------------------------------
// The named curves come in, out and in-out forms. These make the same three from any curve that starts slowly
// (an "in" curve): easeOut(power(2.5)), easeInOut(back(3)), easeInOut('easeInExpo').
export const easeIn = (curve: EaseLike): Ease => toEase(curve);
export const easeOut = (curve: EaseLike): Ease => out(toEase(curve));
export const easeInOut = (curve: EaseLike): Ease => inOut(toEase(curve));
// slow in the middle: out for the first half, in for the second
export const easeOutIn = (curve: EaseLike): Ease => { const c = toEase(curve); return t => (t < 0.5 ? (1 - c(1 - t * 2)) / 2 : 0.5 + c(t * 2 - 1) / 2); };

// t to the power `exponent`, any exponent above 0 (2 is quad, 3 cubic; 1.5 is gentler than quad)
export function power(exponent: number): Ease {
  if (!(exponent > 0)) throw new TenvideoError(`power(): the exponent must be above 0 (it was ${exponent})`);
  return t => (t <= 0 ? 0 : t ** exponent);
}
// Pulls back before it goes: `overshoot` is how far, 1.70158 (the named back curves) dipping a tenth below 0
export const back = (overshoot = 1.70158): Ease => t => (overshoot + 1) * t ** 3 - overshoot * t * t;
// Winds up with growing swings before it goes, as an "in" curve (easeOut(elastic()) springs past and settles).
// `period` is the length of one swing as a fraction of the whole: smaller swings more often.
export function elastic({ period = 0.3, amplitude = 1 }: { period?: number; amplitude?: number } = {}): Ease {
  if (!(period > 0)) throw new TenvideoError('elastic(): the period must be above 0');
  // (an amplitude under 1 cannot reach the ends: the swing then starts a quarter period in, as Penner's does)
  const a = Math.max(1, amplitude), shift = (period / (2 * Math.PI)) * Math.asin(1 / a);
  return t => (t <= 0 ? 0 : t >= 1 ? 1 : -(a * 2 ** (10 * (t - 1)) * Math.sin(((t - 1 - shift) * 2 * Math.PI) / period)));
}

// ---- springs ---------------------------------------------------------------------------------------------------
// A spring described by its physics, as in motion design tools. A mass on a spring is pulled from 0 towards 1:
// stiffer is faster, more damping rings less, more mass is slower and swings further. `velocity` is how fast it
// is already moving at the start, in distances (0 to 1) per second: a flick.
export interface SpringPhysics {
  mass?: number;          // Default 1
  stiffness?: number;     // Default 100
  damping?: number;       // Default 10 (15 or so just stops it ringing; 2 rings for a long time)
  velocity?: number;      // Default 0
}
const physics = ({ mass = 1, stiffness = 100, damping = 10, velocity = 0 }: SpringPhysics) => {
  if (!(mass > 0) || !(stiffness > 0) || !(damping >= 0)) throw new TenvideoError('a spring needs a mass and a stiffness above 0, and a damping of 0 or more');
  return { mass, stiffness, damping, velocity };
};

// The spring's offset from where it comes to rest (it starts at -1) and its speed, at `time` seconds. Solved in
// closed form, so any moment costs the same and nothing is stepped through.
function springState(spec: SpringPhysics, time: number): { offset: number; speed: number; bound: number } {
  const { mass, stiffness, damping, velocity } = physics(spec);
  const w = Math.sqrt(stiffness / mass), zeta = damping / (2 * Math.sqrt(stiffness * mass)), x0 = -1, v0 = velocity;
  const t = Math.max(0, time);
  if (zeta < 1 - 1e-9) {
    const wd = w * Math.sqrt(1 - zeta * zeta), a = x0, b = (v0 + zeta * w * x0) / wd, decay = Math.exp(-zeta * w * t);
    const cos = Math.cos(wd * t), sin = Math.sin(wd * t);
    return { offset: decay * (a * cos + b * sin), speed: decay * ((b * wd - zeta * w * a) * cos - (a * wd + zeta * w * b) * sin), bound: decay * Math.hypot(a, b) };
  }
  if (zeta <= 1 + 1e-9) {
    const b = v0 + w * x0, decay = Math.exp(-w * t);
    return { offset: decay * (x0 + b * t), speed: decay * (b - w * (x0 + b * t)), bound: decay * (Math.abs(x0) + Math.abs(b) * t) };
  }
  // (overdamped: two exponentials, one slow and one fast)
  const root = Math.sqrt(zeta * zeta - 1), r1 = -w * (zeta - root), r2 = -w * (zeta + root);
  const c2 = (v0 - r1 * x0) / (r2 - r1), c1 = x0 - c2, e1 = Math.exp(r1 * t), e2 = Math.exp(r2 * t);
  return { offset: c1 * e1 + c2 * e2, speed: c1 * r1 * e1 + c2 * r2 * e2, bound: Math.abs(c1) * e1 + Math.abs(c2) * e2 };
}

// Where the spring is at `time` seconds after it is let go: 0 at the start, 1 at rest, past 1 when it overshoots
export const springAt = (spec: SpringPhysics, time: number): number => 1 + springState(spec, time).offset;

// How long the spring takes to settle, in seconds: the moment after which it stays within `threshold` of where it
// comes to rest (a fraction of the distance; default a thousandth). For timing a layer or a tween by it.
export function springDuration(spec: SpringPhysics = {}, { threshold = 0.001 }: { threshold?: number } = {}): number {
  if (!(threshold > 0)) throw new TenvideoError('springDuration(): the threshold must be above 0');
  // (find when even the envelope of its swings is inside the threshold, then walk back to its last time outside)
  const limit = 600, step = 1 / 1000;
  let end = 0;
  while (springState(spec, end).bound > threshold && end < limit) end = Math.max(step, end * 2);
  let t = end;
  while (t > 0 && Math.abs(springState(spec, t).offset) <= threshold) t -= step;
  // (then exactly, between the two samples, by bisection)
  let lo = Math.max(0, t), hi = Math.min(end, t + step);
  for (let i = 0; i < 30; i++) { const mid = (lo + hi) / 2; if (Math.abs(springState(spec, mid).offset) > threshold) lo = mid; else hi = mid; }
  return hi;
}

const isPhysics = (options: object): options is SpringPhysics => ['mass', 'stiffness', 'damping', 'velocity'].some(key => key in options);

// A damped spring released at 0 and coming to rest at 1 as t reaches 1. `bounce` 0 is critically damped (no
// overshoot); towards 1 it rings more. Given physics instead ({ stiffness, damping, mass, velocity }), it is that
// spring, played out over whatever duration it is used for: give the tween springDuration(physics) to see it move
// at its own speed.
export function spring(options: { bounce?: number } | (SpringPhysics & { threshold?: number }) = {}): Ease {
  if (isPhysics(options)) {
    const { threshold, ...spec } = options as SpringPhysics & { threshold?: number };
    const length = springDuration(spec, { threshold });
    return t => (t >= 1 ? 1 : t <= 0 ? 0 : springAt(spec, t * length));
  }
  const { bounce = 0.25 } = options as { bounce?: number };
  const zeta = clamp(1 - bounce, 0.05, 1);
  // (the envelope e^(-ζωt) is down to a thousandth at t = 1)
  const omega = Math.log(1000) / zeta;
  if (zeta >= 1) return t => (t >= 1 ? 1 : 1 - Math.exp(-omega * t) * (1 + omega * t));
  const damped = omega * Math.sqrt(1 - zeta * zeta);
  return t => (t >= 1 ? 1 : 1 - Math.exp(-zeta * omega * t) * (Math.cos(damped * t) + ((zeta * omega) / damped) * Math.sin(damped * t)));
}

export const easings = {
  linear, easeInQuad, easeOutQuad, easeInOutQuad, easeInCubic, easeOutCubic, easeInOutCubic, easeInQuart, easeOutQuart, easeInOutQuart,
  easeInQuint, easeOutQuint, easeInOutQuint, easeInSine, easeOutSine, easeInOutSine, easeInExpo, easeOutExpo, easeInOutExpo,
  easeInCirc, easeOutCirc, easeInOutCirc, easeInBack, easeOutBack, easeInOutBack, easeOutBounce, easeOutElastic, reach
} as const;
export type EaseName = keyof typeof easings;
export type EaseLike = Ease | EaseName;

export function toEase(ease: EaseLike | undefined, fallback: Ease = linear): Ease {
  if (ease === undefined) return fallback;
  if (typeof ease === 'function') return ease;
  const named = easings[ease];
  if (!named) throw new TenvideoError(`no easing named "${ease}" (there are: ${Object.keys(easings).join(', ')})`);
  return named;
}

// A small deterministic random sequence (typing rhythm, grain, wiggle): the same every render
export function seeded(seed: number): () => number {
  let state = Math.abs(Math.floor(seed)) % 2147483647 || 1;
  return () => { state = (state * 16807) % 2147483647; return (state - 1) / 2147483646; };
}
