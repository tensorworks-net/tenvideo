// Effects through a mask: the effects change the layer only where the mask shows, and the rest stays as it was.
//
//   effects: [masked([blur(14), saturate(0)], clipRect({ inset: [0, 960, 0, 0] }))]     the left half, blurred and grey
//   effects: [masked(ripple(), matte(spotlight), { amount: 0.8 })]                      where another layer is opaque
//
// The mask is in the layer's own box and time, like the layer's own `mask`: a clip (a shape), a matte (another
// layer's alpha or brightness), or just a layer or a source, taken as an alpha matte. Where the mask is partly
// transparent, or its edge soft, the two pictures are mixed by that much.
//
// (To change everything beneath a layer instead, within a mask, use an adjustment layer: adjustment(effects, { mask }).)
import { resolve, type Animatable } from '../animate.ts';
import { drawLayer } from '../compositor.ts';
import { layerSources } from '../group.ts';
import { isLayer, type LayerLike } from '../layer.ts';
import { clipOutline, lumaToAlpha, matte, type Mask } from '../mask.ts';
import { isSource } from '../source.ts';
import { clamp } from '../types.ts';
import { applyEffects, type Effect } from './effect.ts';

export interface MaskedOptions {
  amount?: Animatable<number>;   // how much of the effect shows inside the mask, 0 to 1. Default 1
}

export function masked(effects: Effect | readonly Effect[], mask: Mask | LayerLike, { amount = 1 }: MaskedOptions = {}): Effect {
  const list = Array.isArray(effects) ? (effects as readonly Effect[]) : [effects as Effect];
  const shape: Mask = isLayer(mask) || isSource(mask) ? matte(mask) : mask;
  return {
    kind: 'masked',
    padding: frame => list.reduce((sum, effect) => sum + Math.max(0, effect.padding?.(frame) ?? 0), 0),
    sources: () => [...list.flatMap(effect => [...(effect.sources?.() ?? [])]), ...(shape.kind === 'matte' ? layerSources(shape.layer) : [])],
    async apply(input, frame) {
      const { pool, density, inset, size, time } = frame;
      const strength = clamp(resolve(amount, time, frame));
      if (strength <= 0) return input;
      const copy = pool.acquire(input.width, input.height);
      copy.ctx.drawImage(input.canvas, 0, 0);
      const changed = await applyEffects(copy, list, frame);

      // the mask as a picture: opaque where the effect shows
      const cut = pool.acquire(input.width, input.height);
      cut.ctx.setTransform(density, 0, 0, density, inset, inset);
      if (shape.kind === 'clip') {
        const { path, rule } = clipOutline(shape, size, time, frame);
        cut.ctx.fillStyle = '#fff';
        cut.ctx.fill(path, rule);
      } else {
        await drawLayer(cut.ctx, shape.layer, { time, size, duration: frame.duration, frame: frame.frame, fps: frame.fps, pool, preview: frame.preview });
        if (shape.mode === 'luma') lumaToAlpha(cut);
        if (shape.invert) {
          // (what the matte leaves uncovered instead)
          cut.ctx.resetTransform();
          cut.ctx.globalCompositeOperation = 'source-out';
          cut.ctx.fillStyle = '#fff';
          cut.ctx.fillRect(0, 0, cut.width, cut.height);
          cut.ctx.globalCompositeOperation = 'source-over';
        }
      }

      // result = input × (1 − mask) + changed × mask, exactly: each is cut by the mask and the two are added
      for (const [surface, operation] of [[changed, 'destination-in'], [input, 'destination-out']] as const) {
        const ctx = surface.ctx;
        ctx.save();
        ctx.resetTransform();
        ctx.globalAlpha = 1;
        ctx.globalCompositeOperation = operation;
        if (operation === 'destination-out') ctx.globalAlpha = strength;
        ctx.drawImage(cut.canvas, 0, 0);
        ctx.restore();
      }
      const ctx = input.ctx;
      ctx.save();
      ctx.resetTransform();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = strength;
      ctx.drawImage(changed.canvas, 0, 0);
      ctx.restore();
      pool.release(changed);
      pool.release(cut);
      return input;
    }
  };
}
