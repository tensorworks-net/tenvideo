// A fill: one colour or gradient over its whole box. With no size it fills whatever it is placed in, which makes
// it the usual background layer.
import { resolve, type Animatable } from '../animate.ts';
import { fillStyle, type Fill, type Gradient } from '../fill.ts';
import type { Source } from '../source.ts';
import { toSize, type SizeLike } from '../types.ts';

// Only an unsized static fill can replace the entire background without evaluating user code.
export const solidGradients = new WeakMap<Source, Gradient>();

export function solid(fill: Animatable<Fill>, { size, name }: { size?: SizeLike; name?: string } = {}): Source {
  const source: Source = {
    kind: 'solid', name, flat: true,
    size: size ? toSize(size) : undefined,
    draw(ctx, frame) {
      ctx.fillStyle = fillStyle(ctx, resolve(fill, frame.time, frame), frame.size);
      ctx.fillRect(0, 0, frame.size.width, frame.size.height);
    },
    describe: () => (typeof fill === 'string' ? fill : typeof fill === 'function' ? 'animated' : `${fill.type} gradient`)
  };
  if (!size && typeof fill === 'object') solidGradients.set(source, fill);
  return source;
}
