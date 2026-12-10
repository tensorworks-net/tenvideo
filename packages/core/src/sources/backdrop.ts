// What is already in the frame, as a source. On its own it changes nothing (it draws what is beneath it over
// itself); with effects, a mask, opacity or a blend mode on its layer it becomes:
//  - an adjustment layer: adjustment([saturate(0), contrast(1.2)]) grades everything below it;
//  - frosted glass: a sized backdrop with a blur and rounded corners, under a panel's text.
// In a group that is being flattened, "beneath" is the group's own layers; otherwise it is everything drawn so far.
import type { Effect } from '../effects/effect.ts';
import { layer, type Layer, type LayerProps } from '../layer.ts';
import type { Source } from '../source.ts';
import { toSize, type SizeLike } from '../types.ts';

export function backdrop({ size, name }: { size?: SizeLike; name?: string } = {}): Source {
  return {
    kind: 'backdrop', name, backdrop: true,
    size: size ? toSize(size) : undefined,
    draw(ctx, frame) { frame.drawBackdrop?.(ctx); }
  };
}

// A layer that applies `effects` to everything beneath it (within its mask, at its opacity, for its time span)
export const adjustment = (effects: Effect[], props: Omit<LayerProps, 'effects'> = {}): Layer =>
  layer(backdrop({ name: props.name ?? 'adjustment' }), { ...props, effects });
