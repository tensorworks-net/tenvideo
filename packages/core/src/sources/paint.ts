// Anything the Canvas 2D API can draw, as a source: the escape hatch for one-off graphics (a chart, a progress
// bar, a particle field) without writing a module. The function is called for every frame it is on screen and
// must draw from `frame.time` alone, so the same frame always comes out the same.
import type { Context2D } from '../canvas.ts';
import type { DrawContext, Source } from '../source.ts';
import { toSize, type SizeLike } from '../types.ts';

export interface PaintOptions {
  name?: string;
  size?: SizeLike;       // default: the size of what it is placed in
  duration?: number;     // default: as long as its layer
  flat?: boolean;        // true if it paints one thing (see Source.flat). Default false
}

export function paint(draw: (ctx: Context2D, frame: DrawContext) => void | Promise<void>, { name, size, duration, flat = false }: PaintOptions = {}): Source {
  return {
    kind: 'paint', name, flat, duration,
    size: size ? toSize(size) : undefined,
    async draw(ctx, frame) {
      ctx.save();
      try { await draw(ctx, frame); } finally { ctx.restore(); }
    }
  };
}
