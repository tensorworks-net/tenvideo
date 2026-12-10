// Effects that add to the layer's shape: a stroke round it, a long extruded shadow, scanlines across it.
//
//   layer(text('SALE', { size: 200 }), { effects: [stroke({ width: 8, color: '#000' })] })
//   layer(logo, { effects: [longShadow({ angle: 135, length: 300, color: '#0003' })] })
//   layer(footage, { effects: [scanlines({ spacing: 4, strength: 0.3 })] })
import { param, type Effect } from './effect.ts';
import type { Animatable } from '../animate.ts';
import { createCanvas, ImageData, type Canvas } from '../canvas.ts';
import { parseColor } from '../color.ts';
import { clamp } from '../types.ts';

// ---- distance ----
// The exact Euclidean distance transform (Felzenszwalb and Huttenlocher's lower envelope of parabolas), in place:
// `grid` holds 0 at the pixels distances are measured from and a large number elsewhere, and comes back holding the
// squared distance in pixels to the nearest of them. Two passes, each linear in the number of pixels.
export function distanceTransform(grid: Float32Array, width: number, height: number): void {
  const longest = Math.max(width, height);
  const f = new Float32Array(longest), d = new Float32Array(longest), v = new Int32Array(longest), z = new Float32Array(longest + 1);
  const pass = (n: number) => {
    let k = 0;
    v[0] = 0; z[0] = -Infinity; z[1] = Infinity;
    for (let q = 1; q < n; q++) {
      let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      while (s <= z[k]) { k--; s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]); }
      k++; v[k] = q; z[k] = s; z[k + 1] = Infinity;
    }
    k = 0;
    for (let q = 0; q < n; q++) {
      while (z[k + 1] < q) k++;
      d[q] = (q - v[k]) * (q - v[k]) + f[v[k]];
    }
  };
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) f[y] = grid[y * width + x];
    pass(height);
    for (let y = 0; y < height; y++) grid[y * width + x] = d[y];
  }
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) f[x] = grid[row + x];
    pass(width);
    for (let x = 0; x < width; x++) grid[row + x] = d[x];
  }
}

export interface StrokeOptions {
  width?: Animatable<number>;                        // units. Default 4
  color?: Animatable<string>;                        // Default white
  position?: 'outside' | 'inside' | 'center';        // where the line lies against the layer's edge. Default outside
}
// A line round the layer's shape (the edge of its alpha), outside it, inside it or across it, of an even width
// however the shape bends. On the pixels: an exact distance transform over the part of the layer the shape covers,
// with the line's width round it (a quarter of a second for a shape filling 1920×1080; a line of text, much less).
export function stroke({ width = 4, color = '#fff', position = 'outside' }: StrokeOptions = {}): Effect {
  return {
    kind: 'stroke',
    padding: frame => (position === 'inside' ? 0 : Math.max(0, param(width, frame)) * (position === 'center' ? 0.5 : 1) + 1),
    apply(input, frame) {
      const line = Math.max(0, param(width, frame)) * frame.density;
      if (line <= 0) return input;
      const [r, g, b, a] = parseColor(param(color, frame));
      // (only the part of the surface the shape and its line can reach: a text layer's box is mostly empty)
      const full = input.ctx.getImageData(0, 0, input.width, input.height).data;
      let x0 = input.width, y0 = input.height, x1 = -1, y1 = -1;
      for (let y = 0, i = 3; y < input.height; y++) for (let x = 0; x < input.width; x++, i += 4) if (full[i] > 0) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      if (x1 < 0) return input;
      const reach = Math.ceil(line) + 2;
      x0 = Math.max(0, x0 - reach); y0 = Math.max(0, y0 - reach); x1 = Math.min(input.width - 1, x1 + reach); y1 = Math.min(input.height - 1, y1 + reach);
      const w = x1 - x0 + 1, h = y1 - y0 + 1, size = w * h;
      const pixels = new Uint8ClampedArray(size * 4);
      for (let y = 0; y < h; y++) pixels.set(full.subarray(((y + y0) * input.width + x0) * 4, ((y + y0) * input.width + x0 + w) * 4), y * w * 4);
      const outer = position === 'outside' ? line : position === 'center' ? line / 2 : 0;
      const inner = position === 'inside' ? line : position === 'center' ? line / 2 : 0;
      // (distances from the shape, to the outside; and from the outside, to the shape)
      const far = (w + h) ** 2;
      const toShape = outer > 0 ? new Float32Array(size) : undefined, toOutside = inner > 0 ? new Float32Array(size) : undefined;
      for (let i = 0; i < size; i++) {
        const inside = pixels[i * 4 + 3] >= 128;
        if (toShape) toShape[i] = inside ? 0 : far;
        if (toOutside) toOutside[i] = inside ? far : 0;
      }
      if (toShape) distanceTransform(toShape, w, h);
      if (toOutside) distanceTransform(toOutside, w, h);
      const out = new Uint8ClampedArray(size * 4);
      for (let i = 0; i < size; i++) {
        const alpha = pixels[i * 4 + 3] / 255;
        // Signed distance from the edge, in pixels (negative inside), from the nearest pixel centre on the other side,
        // refined by the pixel's own coverage where it is part covered
        let edge: number;
        if (alpha >= 0.5) edge = toOutside ? 0.5 - Math.sqrt(toOutside[i]) : -1;
        else edge = toShape ? Math.sqrt(toShape[i]) - 0.5 : 1;
        if (alpha > 0 && alpha < 1) edge = 0.5 - alpha;
        // (outside, the line runs under the shape, so it need not stop at the edge; inside, it is cut to the shape
        // as it is laid on, so it need not either; across, it does both)
        const coverage = clamp((position === 'outside' ? outer - edge : position === 'inside' ? inner + edge : Math.min(outer - edge, inner + edge)) + 0.5);
        if (coverage <= 0) continue;
        out[i * 4] = r; out[i * 4 + 1] = g; out[i * 4 + 2] = b; out[i * 4 + 3] = coverage * a * 255;
      }
      // the line, put on its own surface, then laid under the layer (outside), within it (inside) or over it (across)
      const lineSurface = frame.pool.acquire(input.width, input.height);
      lineSurface.ctx.putImageData(new ImageData(out, w, h), x0, y0);
      const ctx = input.ctx;
      ctx.save();
      ctx.globalCompositeOperation = position === 'outside' ? 'destination-over' : position === 'inside' ? 'source-atop' : 'source-over';
      ctx.drawImage(lineSurface.canvas, 0, 0);
      ctx.restore();
      frame.pool.release(lineSurface);
      return input;
    }
  };
}

export interface LongShadowOptions {
  angle?: Animatable<number>;    // the direction it falls, degrees clockwise from straight up. Default 135 (down and right)
  length?: Animatable<number>;   // units. Default 200
  color?: Animatable<string>;    // Default rgba(0, 0, 0, 0.3)
}
// The layer's shape extruded in one direction, behind it: the flat design long shadow
export function longShadow({ angle = 135, length = 200, color = 'rgba(0, 0, 0, 0.3)' }: LongShadowOptions = {}): Effect {
  return {
    kind: 'longShadow',
    padding: frame => Math.max(0, param(length, frame)),
    apply(input, frame) {
      const { pool } = frame;
      const l = Math.max(0, param(length, frame)) * frame.density, a = (param(angle, frame) * Math.PI) / 180;
      if (l < 0.5) return input;
      const dx = Math.sin(a) * l, dy = -Math.cos(a) * l;
      // the shape, solid, then joined with itself moved along: by 1/2^n of the way, doubling each pass, so after n
      // passes it covers every step from nothing to the whole length
      let shape = pool.acquire(input.width, input.height);
      shape.ctx.drawImage(input.canvas, 0, 0);
      shape.ctx.globalCompositeOperation = 'source-in';
      shape.ctx.fillStyle = '#000';
      shape.ctx.fillRect(0, 0, input.width, input.height);
      const passes = Math.max(1, Math.ceil(Math.log2(l)));
      for (let pass = 0; pass < passes; pass++) {
        const step = 2 ** pass / 2 ** passes;
        const next = pool.acquire(input.width, input.height);
        next.ctx.drawImage(shape.canvas, 0, 0);
        // (whole pixels once the step is long enough: a plain copy is much quicker than a filtered one)
        const ox = dx * step, oy = dy * step, whole = Math.hypot(ox, oy) >= 1.5;
        next.ctx.drawImage(shape.canvas, whole ? Math.round(ox) : ox, whole ? Math.round(oy) : oy);
        pool.release(shape);
        shape = next;
      }
      // (coloured, then put beneath the layer)
      shape.ctx.globalCompositeOperation = 'source-in';
      shape.ctx.fillStyle = param(color, frame);
      shape.ctx.fillRect(0, 0, input.width, input.height);
      input.ctx.save();
      input.ctx.globalCompositeOperation = 'destination-over';
      input.ctx.drawImage(shape.canvas, 0, 0);
      input.ctx.restore();
      pool.release(shape);
      return input;
    }
  };
}

export interface ScanlinesOptions {
  spacing?: Animatable<number>;    // from one line to the next, units. Default 4
  strength?: Animatable<number>;   // how dark the lines are, 0 to 1. Default 0.25
  offset?: Animatable<number>;     // moves the lines down by this many units (animate it to roll them). Default 0
  color?: string;                  // Default black
}
// Dark lines across the layer, like a television's
export function scanlines({ spacing = 4, strength = 0.25, offset = 0, color = '#000' }: ScanlinesOptions = {}): Effect {
  // one period, drawn large and smooth once, then scaled to the spacing (any spacing, whole pixels or not)
  let period: Canvas | undefined;
  const tile = () => {
    if (period) return period;
    period = createCanvas(1, 64);
    const ctx = period.getContext('2d');
    const ramp = ctx.createLinearGradient(0, 0, 0, 64);
    for (const [at, alpha] of [[0, 0], [0.15, 1], [0.45, 1], [0.6, 0], [1, 0]] as const) ramp.addColorStop(at, `rgba(0, 0, 0, ${alpha})`);
    ctx.fillStyle = ramp;
    ctx.fillRect(0, 0, 1, 64);
    return period;
  };
  return {
    kind: 'scanlines',
    apply(input, frame) {
      const k = clamp(param(strength, frame)), every = Math.max(0.5, param(spacing, frame)) * frame.density;
      if (k <= 0) return input;
      const lines = frame.pool.acquire(input.width, input.height), l = lines.ctx;
      const pattern = l.createPattern(tile(), 'repeat')!;
      pattern.setTransform({ a: 1, b: 0, c: 0, d: every / 64, e: 0, f: frame.inset + param(offset, frame) * frame.density });
      l.fillStyle = pattern;
      l.fillRect(0, 0, input.width, input.height);
      l.globalCompositeOperation = 'source-in';
      l.fillStyle = color;
      l.fillRect(0, 0, input.width, input.height);
      const ctx = input.ctx;
      ctx.save();
      ctx.globalCompositeOperation = 'source-atop';
      ctx.globalAlpha = k;
      ctx.drawImage(lines.canvas, 0, 0);
      ctx.restore();
      frame.pool.release(lines);
      return input;
    }
  };
}
