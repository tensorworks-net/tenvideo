// Motions: how a layer arrives and leaves. A motion describes the layer on its way in, from progress 0 (not
// there yet) to 1 (in place); the same motion run backwards takes it out. So `enter: fade()` and `exit: fade()`
// are a fade in and a fade out, and `enter: slide({ from: 'left' }), exit: slide({ from: 'right' })` crosses
// the frame. (They are named apart from the transitions between clips: a layer is revealed, two clips wipe.)
//
// A motion changes nothing about the layer for good: at each frame it gives a few adjustments (opacity and scale
// multiplied in, an offset and a turn added, a clip, a blur) on top of the layer's own properties.
import { Path2D, type Path } from './canvas.ts';
import { easeOutBack, easeOutCubic, toEase, type Ease, type EaseLike } from './ease.ts';
import type { Size, Vec2 } from './types.ts';

export interface MotionState {
  opacity?: number;               // multiplies the layer's
  offset?: Vec2;                  // added to its position, in its group's units
  scale?: number | Vec2;          // multiplies its scale
  rotation?: number;              // added to its rotation, degrees
  clip?: Path;                    // what of its box shows, in its own units
  blur?: number;                  // a blur of this radius (units) on top of its effects
}

export interface MotionFrame { size: Size; parent: Size }

export interface Motion {
  readonly kind: string;
  readonly duration: number;      // seconds
  readonly ease: Ease;
  // the adjustments at `progress` (0: gone, 1: in place), already eased
  at(progress: number, frame: MotionFrame): MotionState;
}

export interface MotionOptions { duration?: number; ease?: EaseLike }
export type Side = 'left' | 'right' | 'top' | 'bottom';

const motion = (kind: string, { duration = 0.5, ease }: MotionOptions, fallback: Ease, at: Motion['at']): Motion => ({ kind, duration, ease: toEase(ease, fallback), at });

// Opacity from nothing
export const fade = (options: MotionOptions = {}): Motion => motion('fade', options, easeOutCubic, p => ({ opacity: p }));

// In from a side: by `distance` units (default: a twelfth of the group's shorter side), fading as it comes unless
// `fade: false`. `from` may also be an offset in units, for any direction.
export function slide({ from = 'bottom', distance, fade: fading = true, ...options }: MotionOptions & { from?: Side | Vec2; distance?: number; fade?: boolean } = {}): Motion {
  return motion('slide', options, easeOutCubic, (p, { parent }) => {
    const d = distance ?? Math.min(parent.width, parent.height) / 12;
    const [dx, dy] = typeof from !== 'string' ? from : from === 'left' ? [-d, 0] : from === 'right' ? [d, 0] : from === 'top' ? [0, -d] : [0, d];
    return { offset: [dx * (1 - p), dy * (1 - p)], ...(fading ? { opacity: p } : {}) };
  });
}

// Growing (or shrinking) into place from `from` times its size
export function grow({ from = 0.8, fade: fading = true, ...options }: MotionOptions & { from?: number; fade?: boolean } = {}): Motion {
  return motion('grow', options, easeOutCubic, p => ({ scale: from + (1 - from) * p, ...(fading ? { opacity: Math.min(1, p * 1.5) } : {}) }));
}

// A scale with a little overshoot
export const pop = ({ from = 0.6, ...options }: MotionOptions & { from?: number } = {}): Motion =>
  motion('pop', { duration: 0.45, ...options }, easeOutBack, p => ({ scale: from + (1 - from) * p, opacity: Math.min(1, Math.max(0, p) * 2.5) }));

// Uncovered from a side: a straight edge crossing the layer's box
export function reveal({ from = 'left', ...options }: MotionOptions & { from?: Side } = {}): Motion {
  return motion('reveal', options, easeOutCubic, (p, { size }) => {
    const { width: w, height: h } = size, path = new Path2D();
    if (from === 'left') path.rect(0, 0, w * p, h);
    else if (from === 'right') path.rect(w * (1 - p), 0, w * p, h);
    else if (from === 'top') path.rect(0, 0, w, h * p);
    else path.rect(0, h * (1 - p), w, h * p);
    return { clip: path };
  });
}

// Uncovered by a growing circle about `center` (fractions of its box)
export function iris({ center = [0.5, 0.5], ...options }: MotionOptions & { center?: Vec2 } = {}): Motion {
  return motion('iris', options, easeOutCubic, (p, { size }) => {
    const cx = center[0] * size.width, cy = center[1] * size.height;
    const reach = Math.hypot(Math.max(cx, size.width - cx), Math.max(cy, size.height - cy));
    const path = new Path2D();
    path.arc(cx, cy, reach * p, 0, Math.PI * 2);
    return { clip: path };
  });
}

// Coming into focus: blurred by `amount` units at first, fading in
export const focus = ({ amount = 24, ...options }: MotionOptions & { amount?: number } = {}): Motion =>
  motion('focus', options, easeOutCubic, p => ({ blur: amount * (1 - p), opacity: p }));

// Several motions at once, over the longest of their durations
export function combine(...motions: Motion[]): Motion {
  const duration = Math.max(...motions.map(m => m.duration));
  return {
    kind: motions.map(m => m.kind).join('+'), duration, ease: t => t,
    at(progress, frame) {
      let state: MotionState = {};
      // (each on its own clock and curve within the whole)
      for (const m of motions) state = mergeMotion(state, m.at(m.ease(Math.min(1, (progress * duration) / m.duration)), frame));
      return state;
    }
  };
}

const pair = (value: number | Vec2 | undefined): Vec2 => (value === undefined ? [1, 1] : typeof value === 'number' ? [value, value] : value);

export function mergeMotion(a: MotionState, b: MotionState): MotionState {
  const sa = pair(a.scale), sb = pair(b.scale);
  return {
    opacity: (a.opacity ?? 1) * (b.opacity ?? 1),
    offset: [(a.offset?.[0] ?? 0) + (b.offset?.[0] ?? 0), (a.offset?.[1] ?? 0) + (b.offset?.[1] ?? 0)],
    scale: [sa[0] * sb[0], sa[1] * sb[1]],
    rotation: (a.rotation ?? 0) + (b.rotation ?? 0),
    // (two clips: both apply; the compositor clips to each in turn)
    clip: a.clip && b.clip ? a.clip.op(b.clip, 1 /* PathOp.Intersect */) : a.clip ?? b.clip,
    blur: (a.blur ?? 0) + (b.blur ?? 0)
  };
}
