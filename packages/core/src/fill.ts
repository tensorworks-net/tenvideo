// Fills: what a solid, a shape or a line of text is painted with. A CSS colour string, or a gradient described
// against the box it fills (so the same gradient fits any size).
import type { Context2D } from './canvas.ts';
import { TenvideoError, type Size, type Vec2 } from './types.ts';

export type ColorStop = readonly [offset: number, color: string];
export interface Gradient {
  readonly type: 'linear' | 'radial' | 'conic';
  readonly stops: readonly ColorStop[];
  readonly angle: number;       // linear: the direction it runs, CSS's (0 up, 90 right, 180 down); conic: where it starts
  readonly center: Vec2;        // radial and conic: fractions of the box
  readonly radius: number;      // radial: a fraction of the distance from the centre to the farthest corner
}
export type Fill = string | Gradient;

// colours evenly spaced, or [offset, colour] pairs
function stopsOf(stops: readonly (string | ColorStop)[]): ColorStop[] {
  if (stops.length < 2) throw new TenvideoError('a gradient needs at least two colours');
  return stops.map((stop, i) => (typeof stop === 'string' ? [i / (stops.length - 1), stop] : stop));
}

// linearGradient(['#f0f', '#0ff']) runs top to bottom; { angle: 90 } left to right
export const linearGradient = (stops: readonly (string | ColorStop)[], { angle = 180 }: { angle?: number } = {}): Gradient =>
  ({ type: 'linear', stops: stopsOf(stops), angle, center: [0.5, 0.5], radius: 1 });
export const radialGradient = (stops: readonly (string | ColorStop)[], { center = [0.5, 0.5], radius = 1 }: { center?: Vec2; radius?: number } = {}): Gradient =>
  ({ type: 'radial', stops: stopsOf(stops), angle: 0, center, radius });
export const conicGradient = (stops: readonly (string | ColorStop)[], { center = [0.5, 0.5], angle = 0 }: { center?: Vec2; angle?: number } = {}): Gradient =>
  ({ type: 'conic', stops: stopsOf(stops), angle, center, radius: 1 });

export const isGradient = (fill: unknown): fill is Gradient => !!fill && typeof fill === 'object' && 'stops' in fill && 'type' in fill;

// The canvas fill style for `fill` over a box of `size` at the origin
export function fillStyle(ctx: Context2D, fill: Fill, size: Size): string | CanvasGradient {
  if (typeof fill === 'string') return fill;
  const { width: w, height: h } = size;
  const cx = fill.center[0] * w, cy = fill.center[1] * h;
  let gradient: CanvasGradient;
  if (fill.type === 'linear') {
    // (CSS's gradient line: through the centre, long enough that the corners get the end colours)
    const a = (fill.angle * Math.PI) / 180, dx = Math.sin(a), dy = -Math.cos(a);
    const half = (Math.abs(w * dx) + Math.abs(h * dy)) / 2;
    gradient = ctx.createLinearGradient(w / 2 - dx * half, h / 2 - dy * half, w / 2 + dx * half, h / 2 + dy * half);
  } else if (fill.type === 'radial') {
    const reach = Math.hypot(Math.max(cx, w - cx), Math.max(cy, h - cy)) * fill.radius;
    gradient = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.max(reach, 1e-3));
  } else {
    gradient = ctx.createConicGradient(((fill.angle - 90) * Math.PI) / 180, cx, cy);
  }
  for (const [offset, color] of fill.stops) gradient.addColorStop(Math.min(1, Math.max(0, offset)), color);
  return gradient;
}
