// The Effect contract: something done to a layer's picture after it is drawn and masked, before it is placed.
// Effects run in order, each on the result of the one before, in the layer's own space (so a blur keeps its
// radius however the layer is scaled or turned).
//
// There are two ways to write one:
//  - `css`: a CSS filter string. Skia applies it natively, and effects of this kind that follow one another are
//    merged into a single pass. Lengths in the string are device pixels: multiply units by `frame.density`.
//  - `apply`: anything at all, on a surface. Change the surface in place and return it, or draw into another
//    from `frame.pool` and return that (the old one is released for you).
// An effect that reaches past the layer's edges (a blur, a shadow, a glow) says how far with `padding`, and the
// surface it is given has that much room around the layer.
//
// To apply effects to part of a layer only, wrap them: masked([blur(12)], clipEllipse()) (masked.ts).
import { resolve, type Animatable, type AnimationInfo } from '../animate.ts';
import type { Source } from '../source.ts';
import type { Surface, SurfacePool } from '../surface.ts';
import type { Size } from '../types.ts';

export interface EffectFrame extends AnimationInfo {
  readonly time: number;        // seconds into the layer
  readonly frame: number;       // the output frame
  readonly size: Size;          // the layer's box, in units
  readonly density: number;     // device pixels per unit on the surface
  readonly inset: number;       // device pixels between the surface's edge and the layer's box (the padding)
  readonly pool: SurfacePool;
  readonly preview: boolean;
}

export interface Effect {
  readonly kind: string;
  // how far it draws beyond its input, in units
  padding?(frame: EffectFrame): number;
  css?(frame: EffectFrame): string | undefined;
  apply?(input: Surface, frame: EffectFrame): Surface | Promise<Surface>;
  // Sources it needs ready: a picture it reads from, or whatever holds something it must set up before the first
  // frame and let go of after the last. They are prepared and disposed of with the layer's own source.
  sources?(): readonly Source[];
}

export const defineEffect = <T extends Effect>(effect: T): T => effect;

// an animatable parameter's value for this frame
export const param = <T>(value: Animatable<T>, frame: EffectFrame): T => resolve(value, frame.time, frame);

// An effect that works on the pixels themselves: `fn` is given straight (not premultiplied) RGBA bytes, row by
// row from the top left, to change in place. Reading and writing a 4K surface this way costs about 60 ms before
// `fn` has done anything, so prefer a CSS filter or canvas compositing where one will do.
export function pixelEffect(kind: string, fn: (data: Uint8ClampedArray, width: number, height: number, frame: EffectFrame) => void): Effect {
  return {
    kind,
    apply(input, frame) {
      const image = input.ctx.getImageData(0, 0, input.width, input.height);
      fn(image.data, input.width, input.height, frame);
      input.ctx.putImageData(image, 0, 0);
      return input;
    }
  };
}

// Runs a chain of effects on `surface`, which is released if another takes its place. Returns the result.
export async function applyEffects(surface: Surface, effects: readonly Effect[], frame: EffectFrame): Promise<Surface> {
  let current = surface;
  for (let i = 0; i < effects.length;) {
    // (a run of CSS filters: one pass)
    const filters: string[] = [];
    while (i < effects.length && effects[i].css) {
      const filter = effects[i].css!(frame);
      if (filter && filter !== 'none') filters.push(filter);
      i++;
    }
    if (filters.length) {
      const next = frame.pool.acquire(current.width, current.height);
      next.ctx.filter = filters.join(' ');
      next.ctx.drawImage(current.canvas, 0, 0);
      next.ctx.filter = 'none';
      frame.pool.release(current);
      current = next;
    }
    if (i < effects.length) {
      const effect = effects[i++];
      if (!effect.apply) continue;
      const result = await effect.apply(current, frame);
      if (result !== current) frame.pool.release(current);
      current = result;
    }
  }
  return current;
}
