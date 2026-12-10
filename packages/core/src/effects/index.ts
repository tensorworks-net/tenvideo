// The effects that come with the core. Every numeric parameter is animatable.
//
// Skia runs the first group natively (CSS filters): blur, brightness, contrast, saturate, grayscale, sepia,
// invert, hueRotate, dropShadow. The second group is canvas compositing: tint, vignette, pixelate, glow. The
// third works on the pixels in JavaScript and is the slowest: colorMatrix, levels, chromaKey, grain.
//
// More are in the files beside this one: colour grading (color.ts: exposure, curves, LUTs, gradient maps…), blurs
// with a direction and sharpening (blurs.ts), perspective, mirrors and tiling (distort.ts), and strokes, long
// shadows and scanlines (stylize.ts).
import type { Animatable } from '../animate.ts';
import { parseColor } from '../color.ts';
import { clamp, TenvideoError } from '../types.ts';
import { param, pixelEffect, type Effect } from './effect.ts';

export * from './effect.ts';
export * from './color.ts';
export * from './blurs.ts';
export * from './distort.ts';
export * from './stylize.ts';

const px = (units: number, density: number) => `${+(units * density).toFixed(3)}px`;
const filter = (kind: string, name: string, amount: Animatable<number>, identity: number, unit = ''): Effect => ({
  kind,
  css(frame) {
    const value = param(amount, frame);
    return value === identity ? undefined : `${name}(${+value.toFixed(5)}${unit})`;
  }
});

// A Gaussian blur of `radius` units (the standard deviation, as in CSS)
export const blur = (radius: Animatable<number>): Effect => ({
  kind: 'blur',
  padding: frame => Math.max(0, param(radius, frame)) * 2.5,
  css(frame) {
    const r = Math.max(0, param(radius, frame));
    return r > 0 ? `blur(${px(r, frame.density)})` : undefined;
  }
});

// 1 leaves the picture as it is; 0 is black, 2 twice as bright
export const brightness = (amount: Animatable<number>): Effect => filter('brightness', 'brightness', amount, 1);
// 1 leaves it; 0 is flat grey
export const contrast = (amount: Animatable<number>): Effect => filter('contrast', 'contrast', amount, 1);
// 1 leaves it; 0 is greyscale, 2 twice as vivid
export const saturate = (amount: Animatable<number>): Effect => filter('saturate', 'saturate', amount, 1);
// 0 leaves it; 1 is fully grey
export const grayscale = (amount: Animatable<number> = 1): Effect => filter('grayscale', 'grayscale', amount, 0);
export const sepia = (amount: Animatable<number> = 1): Effect => filter('sepia', 'sepia', amount, 0);
export const invert = (amount: Animatable<number> = 1): Effect => filter('invert', 'invert', amount, 0);
// turns every hue by `degrees` round the colour wheel
export const hueRotate = (degrees: Animatable<number>): Effect => filter('hueRotate', 'hue-rotate', degrees, 0, 'deg');

export interface DropShadowOptions {
  x?: Animatable<number>;        // offset, units. Default 0
  y?: Animatable<number>;        // Default 12
  blur?: Animatable<number>;     // Default 32
  color?: Animatable<string>;    // Default rgba(0, 0, 0, 0.35)
}
// A shadow of the layer's shape (its alpha), beneath it
export function dropShadow({ x = 0, y = 12, blur: radius = 32, color = 'rgba(0, 0, 0, 0.35)' }: DropShadowOptions = {}): Effect {
  return {
    kind: 'dropShadow',
    padding: frame => Math.max(Math.abs(param(x, frame)), Math.abs(param(y, frame))) + Math.max(0, param(radius, frame)) * 2,
    css: frame => `drop-shadow(${px(param(x, frame), frame.density)} ${px(param(y, frame), frame.density)} ${px(Math.max(0, param(radius, frame)), frame.density)} ${param(color, frame)})`
  };
}

// The layer's colours pulled towards one colour: `amount` 1 replaces them, keeping the layer's shape
export function tint(color: Animatable<string>, amount: Animatable<number> = 1): Effect {
  return {
    kind: 'tint',
    apply(input, frame) {
      const { ctx } = input;
      ctx.save();
      ctx.globalCompositeOperation = 'source-atop';
      ctx.globalAlpha = clamp(param(amount, frame));
      ctx.fillStyle = param(color, frame);
      ctx.fillRect(0, 0, input.width, input.height);
      ctx.restore();
      return input;
    }
  };
}

export interface VignetteOptions {
  amount?: Animatable<number>;   // how dark the corners get, 0 to 1. Default 0.5
  size?: Animatable<number>;     // where the darkening begins, as a fraction of the way from centre to corner. Default 0.45
  color?: string;                // Default black
}
// Darkened (or coloured) corners
export function vignette({ amount = 0.5, size = 0.45, color = '#000' }: VignetteOptions = {}): Effect {
  const [r, g, b] = parseColor(color);
  return {
    kind: 'vignette',
    apply(input, frame) {
      const { ctx } = input, w = frame.size.width * frame.density, h = frame.size.height * frame.density;
      const cx = frame.inset + w / 2, cy = frame.inset + h / 2, reach = Math.hypot(w, h) / 2;
      const gradient = ctx.createRadialGradient(cx, cy, reach * clamp(param(size, frame)), cx, cy, reach);
      gradient.addColorStop(0, `rgba(${r}, ${g}, ${b}, 0)`);
      gradient.addColorStop(1, `rgba(${r}, ${g}, ${b}, ${clamp(param(amount, frame))})`);
      ctx.save();
      ctx.globalCompositeOperation = 'source-atop';
      ctx.fillStyle = gradient;
      // (the layer's box only: what an effect before this one drew around it, a shadow or a glow, is not the picture's corner)
      ctx.fillRect(frame.inset, frame.inset, w, h);
      ctx.restore();
      return input;
    }
  };
}

// Blocks of `size` units, lined up with the layer's top left corner (so they stay put as padding comes and goes)
export function pixelate(size: Animatable<number>): Effect {
  return {
    kind: 'pixelate',
    apply(input, frame) {
      const block = param(size, frame) * frame.density;
      if (block <= 1) return input;
      // the grid starts a whole number of blocks before the box, at or beyond the surface's edge
      const start = frame.inset - Math.ceil(frame.inset / block) * block;
      const w = Math.ceil((input.width - start) / block), h = Math.ceil((input.height - start) / block);
      const small = frame.pool.acquire(w, h), out = frame.pool.acquire(input.width, input.height);
      // (each block's average colour: shrunk with mipmaps, so every pixel of a block counts)
      small.ctx.imageSmoothingEnabled = true;
      small.ctx.imageSmoothingQuality = 'medium';
      small.ctx.setTransform(1 / block, 0, 0, 1 / block, -start / block, -start / block);
      small.ctx.drawImage(input.canvas, 0, 0);
      out.ctx.imageSmoothingEnabled = false;
      out.ctx.drawImage(small.canvas, start, start, w * block, h * block);
      frame.pool.release(small);
      return out;
    }
  };
}

export interface GlowOptions {
  radius?: Animatable<number>;     // Default 24
  strength?: Animatable<number>;   // how much of the blurred copy is added, 0 to 1 and beyond. Default 0.8
}
// The layer's light spread around it: a blurred copy added over it
export function glow({ radius = 24, strength = 0.8 }: GlowOptions = {}): Effect {
  return {
    kind: 'glow',
    padding: frame => Math.max(0, param(radius, frame)) * 2.5,
    apply(input, frame) {
      const r = Math.max(0, param(radius, frame)), amount = Math.max(0, param(strength, frame));
      if (r <= 0 || amount <= 0) return input;
      // (blurred once, then added as many times as the strength asks: a strength of 2.5 is two whole copies and a half)
      const halo = frame.pool.acquire(input.width, input.height);
      halo.ctx.filter = `blur(${px(r, frame.density)})`;
      halo.ctx.drawImage(input.canvas, 0, 0);
      const out = frame.pool.acquire(input.width, input.height);
      out.ctx.drawImage(input.canvas, 0, 0);
      out.ctx.globalCompositeOperation = 'lighter';
      for (let left = Math.min(amount, 16); left > 1e-3; left -= 1) {
        out.ctx.globalAlpha = Math.min(1, left);
        out.ctx.drawImage(halo.canvas, 0, 0);
      }
      frame.pool.release(halo);
      return out;
    }
  };
}

// Each output channel as a weighted sum of the input's: 20 numbers, four rows of [r, g, b, a, offset], colours and
// offset in 0–1. The identity is [1,0,0,0,0, 0,1,0,0,0, 0,0,1,0,0, 0,0,0,1,0].
export function colorMatrix(matrix: readonly number[]): Effect {
  if (matrix.length !== 20) throw new TenvideoError('colorMatrix: the matrix has 20 numbers (four rows of r, g, b, a, offset)');
  const m = matrix;
  return pixelEffect('colorMatrix', data => {
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i], g = data[i + 1], b = data[i + 2], a = data[i + 3];
      if (a === 0) continue;
      data[i] = m[0] * r + m[1] * g + m[2] * b + m[3] * a + m[4] * 255;
      data[i + 1] = m[5] * r + m[6] * g + m[7] * b + m[8] * a + m[9] * 255;
      data[i + 2] = m[10] * r + m[11] * g + m[12] * b + m[13] * a + m[14] * 255;
      data[i + 3] = m[15] * r + m[16] * g + m[17] * b + m[18] * a + m[19] * 255;
    }
  });
}

export interface LevelsOptions {
  black?: Animatable<number>;   // input level that becomes black, 0–1. Default 0
  white?: Animatable<number>;   // input level that becomes white. Default 1
  gamma?: Animatable<number>;   // midtones: above 1 lightens, below darkens. Default 1
}
// Photoshop's Levels, on all three colour channels
export function levels({ black = 0, white = 1, gamma = 1 }: LevelsOptions = {}): Effect {
  return pixelEffect('levels', (data, _w, _h, frame) => {
    const lo = param(black, frame), hi = param(white, frame), g = 1 / Math.max(0.01, param(gamma, frame));
    const table = new Uint8ClampedArray(256);
    for (let v = 0; v < 256; v++) table[v] = clamp((v / 255 - lo) / Math.max(1e-6, hi - lo)) ** g * 255;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] === 0) continue;
      data[i] = table[data[i]]; data[i + 1] = table[data[i + 1]]; data[i + 2] = table[data[i + 2]];
    }
  });
}

export interface ChromaKeyOptions {
  color?: string;         // the screen's colour. Default pure green
  tolerance?: number;     // how far from it (in chroma, 0–1) still counts as screen. Default 0.25
  softness?: number;      // the width of the edge between keyed and kept. Default 0.1
  spill?: boolean;        // take the screen's cast off what is kept. Default true
}
// Makes a green (or any colour) screen transparent
export function chromaKey({ color = '#00ff00', tolerance = 0.25, softness = 0.1, spill = true }: ChromaKeyOptions = {}): Effect {
  const [kr, kg, kb] = parseColor(color);
  // (chroma only, so shadows and highlights on the screen key the same)
  const cb = (r: number, g: number, b: number) => (-0.168736 * r - 0.331264 * g + 0.5 * b) / 255;
  const cr = (r: number, g: number, b: number) => (0.5 * r - 0.418688 * g - 0.081312 * b) / 255;
  const keyCb = cb(kr, kg, kb), keyCr = cr(kr, kg, kb);
  const dominant = kg >= kr && kg >= kb ? 1 : kb >= kr ? 2 : 0;
  return pixelEffect('chromaKey', data => {
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] === 0) continue;
      const r = data[i], g = data[i + 1], b = data[i + 2];
      const distance = Math.hypot(cb(r, g, b) - keyCb, cr(r, g, b) - keyCr);
      const keep = clamp((distance - tolerance) / Math.max(1e-6, softness));
      data[i + 3] *= keep;
      if (spill && keep > 0) {
        // (the screen's channel no stronger than the other two's average)
        const others = dominant === 1 ? (r + b) / 2 : dominant === 2 ? (r + g) / 2 : (g + b) / 2;
        if (data[i + dominant] > others) data[i + dominant] = others;
      }
    }
  });
}

export interface GrainOptions {
  amount?: Animatable<number>;   // 0 to 1. Default 0.08
  size?: Animatable<number>;     // the size of a grain, units. Default 1
  seed?: number;
  animated?: boolean;            // new grain as time passes (film), or the same throughout (paper). Default true
  rate?: number;                 // how many times a second the grain changes when animated. Default 24, as film does
  monochrome?: boolean;          // Default true
}
// Film grain: noise added to the colours. Each grain is a cell of the layer's own box, `size` units square, so the
// grain looks the same at any render scale (at 2× a grain covers four pixels, not one) and stays put on the layer
// whatever its effects add round it. It changes with the layer's time, not the frame number, so the same moment
// has the same grain at any frame rate and wherever the layer is placed.
export function grain({ amount = 0.08, size = 1, seed = 1, animated = true, rate = 24, monochrome = true }: GrainOptions = {}): Effect {
  return pixelEffect('grain', (data, width, height, frame) => {
    const strength = param(amount, frame) * 255;
    if (strength <= 0) return;
    const step = animated ? Math.floor(frame.time * rate + 1e-6) : 0;
    const key = Math.imul(seed + 1, 0x9e3779b1) ^ Math.imul(step + 1, 0x85ebca77);
    // (a hash of the cell and the channel: any cell's noise without walking through the others)
    const noise = (cx: number, cy: number, channel: number) => {
      let h = key ^ Math.imul(cx, 0x27d4eb2d) ^ Math.imul(cy, 0x165667b1) ^ Math.imul(channel + 1, 0x3c6ef372);
      h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
      h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
      return ((h ^ (h >>> 15)) >>> 0) / 4294967296 - 0.5;
    };
    const cell = Math.max(1e-3, param(size, frame)) * frame.density;
    // which cell each column and row falls in, counted from the layer's top left corner
    const column = new Int32Array(width), row = new Int32Array(height);
    for (let x = 0; x < width; x++) column[x] = Math.floor((x + 0.5 - frame.inset) / cell);
    for (let y = 0; y < height; y++) row[y] = Math.floor((y + 0.5 - frame.inset) / cell);
    for (let y = 0, i = 0; y < height; y++) {
      const cy = row[y];
      for (let x = 0; x < width; x++, i += 4) {
        if (data[i + 3] === 0) continue;
        const cx = column[x], n = noise(cx, cy, 0) * strength;
        data[i] += n;
        data[i + 1] += monochrome ? n : noise(cx, cy, 1) * strength;
        data[i + 2] += monochrome ? n : noise(cx, cy, 2) * strength;
      }
    }
  });
}
