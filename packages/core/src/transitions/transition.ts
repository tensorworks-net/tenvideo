// The Transition contract: how one clip gives way to the next in a sequence. While two clips overlap, each is
// drawn to a surface of its own and the transition is handed both, with the progress from 0 (all the first clip)
// to 1 (all the second), and draws the frame from them however it likes: a dissolve, a wipe, a push, anything
// two pictures and a number can make.
//
// (How a single layer arrives or leaves, without a second clip, is a Motion: see motion.ts.)
import type { Context2D } from '../canvas.ts';
import { toEase, type Ease, type EaseLike } from '../ease.ts';
import type { Layer } from '../layer.ts';
import type { Outline } from '../outline.ts';
import type { Source } from '../source.ts';
import type { SurfacePool } from '../surface.ts';
import type { Size } from '../types.ts';

// What one of the two clips is made of, when its source can say (Source.morphable): for a transition that takes
// the clips apart. Everything is in the sequence's box, where the clip's own layer puts it.
export interface SideParts {
  readonly heroes: readonly (readonly string[])[];   // the parts worth turning into something, most important first
  readonly background?: string;                      // the colour beneath it
  // the outlines of the parts named (all of them if none are), as they are at this frame
  outlines(names?: readonly string[]): Outline[];
  // draws the clip without the parts named and without its background
  drawWithout(ctx: Context2D, names: readonly string[], opacity?: number): Promise<void>;
}

// One of the two clips, as a finished picture of the sequence's box
export interface TransitionSide {
  // draws it over the box, (0, 0) to (size.width, size.height), under the context's current transform
  draw(ctx: Context2D, opacity?: number): void;
  // The clip itself and how many seconds into it this frame is, for a transition that knows what its clips are
  // made of and draws something of its own between them (one shape of the first becoming a shape of the second)
  // instead of mixing the two pictures.
  readonly layer: Layer;
  readonly time: number;
  readonly parts?: SideParts;
}

export interface TransitionFrame {
  readonly from: TransitionSide;
  readonly to: TransitionSide;
  readonly progress: number;     // 0 to 1, already eased
  readonly time: number;         // seconds since the transition began
  readonly duration: number;     // seconds it lasts
  readonly frame: number;        // the output frame being rendered
  readonly fps: number;
  readonly size: Size;           // the box, in units
  readonly density: number;      // device pixels per unit
  readonly pool: SurfacePool;
  readonly preview: boolean;
  readonly linear?: boolean;     // the sequence is in a group that blends in linear light: mix the two that way too
}

export interface Transition {
  readonly kind: string;
  readonly duration: number;     // seconds the two clips overlap
  readonly ease: Ease;
  // True for a transition that draws from the clips' parts when both have them. The two pictures are then not
  // made (nothing would use them), and the sides' draw() is not to be called.
  readonly apart?: boolean;
  // draws the frame into `ctx`: a transparent surface of the box, in units
  draw(ctx: Context2D, frame: TransitionFrame): void | Promise<void>;
  // Sources it needs ready (see Effect.sources): prepared and disposed of with the sequence's clips.
  sources?(): readonly Source[];
}

export interface TransitionOptions { duration?: number; ease?: EaseLike }

const TRANSITION = Symbol.for('tenvideo.transition');

export function defineTransition(kind: string, { duration = 0.5, ease }: TransitionOptions, fallback: Ease, draw: Transition['draw']): Transition {
  return Object.assign({ kind, duration, ease: toEase(ease, fallback), draw }, { [TRANSITION]: true });
}

export const isTransition = (value: unknown): value is Transition => !!value && typeof value === 'object' && (value as Record<symbol, unknown>)[TRANSITION] === true;
