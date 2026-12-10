// Masks: what of a layer shows.
//
// A clip is a vector shape in the layer's own box, cut with antialiased edges and no extra surface: rounded
// corners, a circle, any SVG path, each animatable (a growing circle is an iris reveal).
//
// A matte is another layer, drawn in the masked layer's box and time: the layer shows where the matte is opaque
// ('alpha') or bright ('luma'). Anything can be a matte (blurred shapes for feathered edges, text, a gradient,
// a video), which makes it the general tool; a clip is the fast one.
import { resolve, type Animatable, type AnimationInfo } from './animate.ts';
import { Path2D, type Path } from './canvas.ts';
import { toLayer, type Layer, type LayerLike } from './layer.ts';
import type { Surface } from './surface.ts';
import type { Size, Vec2 } from './types.ts';

export interface ClipMask {
  readonly kind: 'clip';
  // the shape, in the layer's units, for a box of `size` at `time`
  path(size: Size, time: number, info: AnimationInfo): Path;
  readonly invert: boolean;
}
export interface MatteMask {
  readonly kind: 'matte';
  readonly layer: Layer;
  readonly mode: 'alpha' | 'luma';
  readonly invert: boolean;
}
export type Mask = ClipMask | MatteMask;

export type Insets = number | readonly [top: number, right: number, bottom: number, left: number];

// The layer's box, optionally inset from its edges (units) and with rounded corners
export function clipRect({ inset = 0, radius = 0, invert = false }: { inset?: Animatable<Insets>; radius?: Animatable<number>; invert?: boolean } = {}): ClipMask {
  return {
    kind: 'clip', invert,
    path(size, time, info) {
      const i = resolve(inset, time, info), r = resolve(radius, time, info);
      const [top, right, bottom, left] = typeof i === 'number' ? [i, i, i, i] : i;
      const width = Math.max(0, size.width - left - right), height = Math.max(0, size.height - top - bottom);
      const path = new Path2D();
      if (r > 0) path.roundRect(left, top, width, height, Math.min(r, width / 2, height / 2)); else path.rect(left, top, width, height);
      return path;
    }
  };
}

// An ellipse: `center` as fractions of the box (default its middle), `radius` in units (default: touching the
// box's edges). A number is a circle.
export function clipEllipse({ center = [0.5, 0.5], radius, invert = false }: { center?: Animatable<Vec2>; radius?: Animatable<number | Vec2>; invert?: boolean } = {}): ClipMask {
  return {
    kind: 'clip', invert,
    path(size, time, info) {
      const [cx, cy] = resolve(center, time, info);
      const r = radius === undefined ? ([size.width / 2, size.height / 2] as const) : resolve(radius, time, info);
      const [rx, ry] = typeof r === 'number' ? [r, r] : r;
      const path = new Path2D();
      path.ellipse(cx * size.width, cy * size.height, Math.max(0, rx), Math.max(0, ry), 0, 0, Math.PI * 2);
      return path;
    }
  };
}

// Any shape: SVG path data in the layer's units, or a function that builds the path for each frame
export function clipPath(path: string | ((size: Size, time: number, info: AnimationInfo) => Path), { invert = false }: { invert?: boolean } = {}): ClipMask {
  const fixed = typeof path === 'string' ? new Path2D(path) : undefined;
  return { kind: 'clip', invert, path: (size, time, info) => fixed ?? (path as (size: Size, time: number, info: AnimationInfo) => Path)(size, time, info) };
}

// Another layer (or source) as the mask
export function matte(item: LayerLike, { mode = 'alpha', invert = false }: { mode?: 'alpha' | 'luma'; invert?: boolean } = {}): MatteMask {
  return { kind: 'matte', layer: toLayer(item), mode, invert };
}

// The path to clip to, the inverse taken if asked for (everything but the shape)
export function clipOutline(mask: ClipMask, size: Size, time: number, info: AnimationInfo): { path: Path; rule: 'nonzero' | 'evenodd' } {
  const shape = mask.path(size, time, info);
  if (!mask.invert) return { path: shape, rule: 'nonzero' };
  const all = new Path2D();
  const reach = Math.max(size.width, size.height) * 8 + 1e4;
  all.rect(-reach, -reach, size.width + reach * 2, size.height + reach * 2);
  all.addPath(shape);
  return { path: all, rule: 'evenodd' };
}

// A surface's brightness made its alpha (Rec. 709 luma), for luma mattes
export function lumaToAlpha(surface: Surface): void {
  const image = surface.ctx.getImageData(0, 0, surface.width, surface.height), data = image.data;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    data[i + 3] = (data[i + 3] * (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2])) / 255;
  }
  surface.ctx.putImageData(image, 0, 0);
}
