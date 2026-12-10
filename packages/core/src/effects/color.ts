// Colour grading effects, on the pixels. Each builds a lookup table for the frame (256 entries, so the cost of the
// maths does not depend on the picture's size) and then makes one pass over the pixels, which is what the time
// goes on: about 15–40 ms for a 1920×1080 layer (docs/guide.md has the numbers). The pixels are straight RGBA, so
// a half-transparent pixel is graded by its colour, and its alpha is left as it is.
//
//   layer(clip, { effects: [exposure(0.5), whiteBalance({ temperature: 0.3 }), curves({ master: [[0, 0.05], [0.5, 0.55], [1, 1]] })] })
//   layer(clip, { effects: [lut('grades/film.cube', { amount: 0.8 })] })
//   layer(clip, { effects: [duotone('#1e1b4b', '#fde68a')] })
import { readFileSync } from 'node:fs';
import { param, pixelEffect, type Effect } from './effect.ts';
import type { Animatable } from '../animate.ts';
import { parseColor } from '../color.ts';
import type { ColorStop } from '../fill.ts';
import { clamp, TenvideoError, type Vec2 } from '../types.ts';

// ---- tables ----
// sRGB to linear light and back, for the effects that work in light (exposure, white balance)
const toLinear = new Float64Array(256).map((_, v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
const fromLinear = (l: number) => { const c = clamp(l); return (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055) * 255; };
// (Rec. 709 weights, on the stored values: the brightness the eye reads, close enough for mapping and keying)
const luma = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

// Applies one table to each colour channel (or three tables, one each), skipping transparent pixels
function applyTables(data: Uint8ClampedArray, red: Uint8ClampedArray, green = red, blue = red): void {
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    data[i] = red[data[i]]; data[i + 1] = green[data[i + 1]]; data[i + 2] = blue[data[i + 2]];
  }
}
const table = (fn: (v: number) => number) => { const t = new Uint8ClampedArray(256); for (let v = 0; v < 256; v++) t[v] = fn(v); return t; };

// Brighter or darker by `stops`, as a camera's exposure: +1 doubles the light, −1 halves it
export const exposure = (stops: Animatable<number>): Effect =>
  pixelEffect('exposure', (data, _w, _h, frame) => {
    const gain = 2 ** param(stops, frame);
    if (gain === 1) return;
    applyTables(data, table(v => fromLinear(toLinear[v] * gain)));
  });

// Saturation that spares what is already saturated: positive brings up muted colours more than vivid ones (skin
// stays skin), negative mutes them. −1 to 1, about
export const vibrance = (amount: Animatable<number>): Effect =>
  pixelEffect('vibrance', (data, _w, _h, frame) => {
    const k = param(amount, frame);
    if (k === 0) return;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] === 0) continue;
      const r = data[i], g = data[i + 1], b = data[i + 2];
      const saturation = (Math.max(r, g, b) - Math.min(r, g, b)) / 255, y = luma(r, g, b);
      const s = 1 + k * (1 - saturation) * (k > 0 ? 1.5 : 1);
      data[i] = y + (r - y) * s; data[i + 1] = y + (g - y) * s; data[i + 2] = y + (b - y) * s;
    }
  });

export interface WhiteBalanceOptions {
  temperature?: Animatable<number>;   // −1 (cooler, bluer) to 1 (warmer, more orange). Default 0
  tint?: Animatable<number>;          // −1 (greener) to 1 (more magenta). Default 0
}
// Warmer or cooler, greener or more magenta: each channel's light scaled, with the overall brightness kept
export function whiteBalance({ temperature = 0, tint = 0 }: WhiteBalanceOptions = {}): Effect {
  return pixelEffect('whiteBalance', (data, _w, _h, frame) => {
    const t = clamp(param(temperature, frame), -1, 1), m = clamp(param(tint, frame), -1, 1);
    if (t === 0 && m === 0) return;
    // (about a stop and a half of shift at the ends; divided by the luminance of white so grey stays as bright)
    const r = 2 ** (0.5 * t), b = 2 ** (-0.6 * t), g = 2 ** (-0.5 * m);
    const scale = 1 / luma(r, g, b);
    applyTables(data, table(v => fromLinear(toLinear[v] * r * scale)), table(v => fromLinear(toLinear[v] * g * scale)), table(v => fromLinear(toLinear[v] * b * scale)));
  });
}

// ---- curves ----
// A smooth curve through points [input, output] (0–1), monotone between them (Fritsch and Carlson's method), so it
// never overshoots the way a plain spline can and a rising set of points gives a rising curve. Flat beyond the
// first and last points. Returned as a 256-entry table.
export function curveTable(points: readonly Vec2[]): Uint8ClampedArray {
  const sorted = [...points].sort((a, b) => a[0] - b[0]).filter((p, i, list) => i === 0 || p[0] > list[i - 1][0] + 1e-6);
  if (sorted.length === 0) return table(v => v);
  if (sorted.length === 1) return table(() => sorted[0][1] * 255);
  const n = sorted.length, x = sorted.map(p => p[0]), y = sorted.map(p => p[1]);
  const slope = Array.from({ length: n - 1 }, (_, i) => (y[i + 1] - y[i]) / (x[i + 1] - x[i]));
  const tangent = new Array<number>(n);
  tangent[0] = slope[0]; tangent[n - 1] = slope[n - 2];
  for (let i = 1; i < n - 1; i++) tangent[i] = slope[i - 1] * slope[i] <= 0 ? 0 : (slope[i - 1] + slope[i]) / 2;
  // (tangents cut back where they would make the curve bulge past its neighbours)
  for (let i = 0; i < n - 1; i++) {
    if (slope[i] === 0) { tangent[i] = 0; tangent[i + 1] = 0; continue; }
    const a = tangent[i] / slope[i], b = tangent[i + 1] / slope[i], length = Math.hypot(a, b);
    if (length > 3) { tangent[i] = (3 / length) * a * slope[i]; tangent[i + 1] = (3 / length) * b * slope[i]; }
  }
  return table(v => {
    const at = v / 255;
    if (at <= x[0]) return y[0] * 255;
    if (at >= x[n - 1]) return y[n - 1] * 255;
    let i = 0;
    while (at > x[i + 1]) i++;
    const h = x[i + 1] - x[i], t = (at - x[i]) / h, t2 = t * t, t3 = t2 * t;
    return ((2 * t3 - 3 * t2 + 1) * y[i] + (t3 - 2 * t2 + t) * h * tangent[i] + (-2 * t3 + 3 * t2) * y[i + 1] + (t3 - t2) * h * tangent[i + 1]) * 255;
  });
}

export interface CurvesOptions {
  master?: Animatable<readonly Vec2[]>;   // [input, output] points, 0–1, for all three channels
  red?: Animatable<readonly Vec2[]>;
  green?: Animatable<readonly Vec2[]>;
  blue?: Animatable<readonly Vec2[]>;
}
// Photoshop's Curves: each channel through its own curve, then all three through the master curve.
//   curves({ master: [[0, 0], [0.25, 0.2], [0.75, 0.82], [1, 1]] })      an S: more contrast
//   curves({ blue: [[0, 0.1], [1, 0.9]] })                               blue shadows, yellow highlights
export function curves({ master, red, green, blue }: CurvesOptions = {}): Effect {
  return pixelEffect('curves', (data, _w, _h, frame) => {
    const all = master ? curveTable(param(master, frame)) : undefined;
    const channel = (points: Animatable<readonly Vec2[]> | undefined) => {
      const own = points ? curveTable(param(points, frame)) : undefined;
      return own && all ? table(v => all[own[v]]) : own ?? all ?? table(v => v);
    };
    applyTables(data, channel(red), channel(green), channel(blue));
  });
}

// ---- gradient maps ----
// The colours of a gradient as a table from brightness: 256 entries of r, g, b, a (a in 0–255)
function gradientTable(stops: readonly (string | ColorStop)[], ramp?: (t: number) => number): Uint8ClampedArray {
  if (stops.length < 2) throw new TenvideoError('a gradient map needs at least two colours');
  const list = stops.map((stop, i) => (typeof stop === 'string' ? [i / (stops.length - 1), stop] as const : stop)).map(([at, color]) => [at, parseColor(color)] as const).sort((a, b) => a[0] - b[0]);
  const out = new Uint8ClampedArray(256 * 4);
  for (let v = 0; v < 256; v++) {
    const t = ramp ? ramp(v / 255) : v / 255;
    let i = 0;
    while (i < list.length - 2 && t > list[i + 1][0]) i++;
    const [a, ca] = list[i], [b, cb] = list[i + 1];
    const k = b > a ? clamp((t - a) / (b - a)) : t >= b ? 1 : 0;
    for (let c = 0; c < 3; c++) out[v * 4 + c] = ca[c] + (cb[c] - ca[c]) * k;
    out[v * 4 + 3] = (ca[3] + (cb[3] - ca[3]) * k) * 255;
  }
  return out;
}

function mapThrough(data: Uint8ClampedArray, colors: Uint8ClampedArray, amount: number): void {
  const keep = 1 - amount, fades = colors.some((v, i) => i % 4 === 3 && v !== 255);
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    const r = data[i], g = data[i + 1], b = data[i + 2];
    // (the Rec. 709 weights in 256ths, rounded: an integer index without a multiply in floating point)
    const at = ((54 * r + 183 * g + 19 * b + 128) >> 8) << 2;
    if (amount === 1) { data[i] = colors[at]; data[i + 1] = colors[at + 1]; data[i + 2] = colors[at + 2]; }
    else { data[i] = r * keep + colors[at] * amount; data[i + 1] = g * keep + colors[at + 1] * amount; data[i + 2] = b * keep + colors[at + 2] * amount; }
    if (fades) data[i + 3] = data[i + 3] * (keep + (colors[at + 3] / 255) * amount);
  }
}

export interface GradientMapOptions {
  amount?: Animatable<number>;   // how much of the mapped colour replaces the original, 0 to 1. Default 1
}
// Each pixel's brightness looked up in a gradient: the darkest pixels take its first colour, the brightest its last.
// Colours are evenly spaced, or [offset, colour] pairs, as in linearGradient. A colour's alpha fades the pixel.
export const gradientMap = (stops: Animatable<readonly (string | ColorStop)[]>, { amount = 1 }: GradientMapOptions = {}): Effect =>
  pixelEffect('gradientMap', (data, _w, _h, frame) => {
    const k = clamp(param(amount, frame));
    if (k > 0) mapThrough(data, gradientTable(param(stops, frame)), k);
  });

// Two colours: shadows become `dark`, highlights `light`, and everything between a mix of the two
export const duotone = (dark: Animatable<string>, light: Animatable<string>, { amount = 1 }: GradientMapOptions = {}): Effect =>
  pixelEffect('duotone', (data, _w, _h, frame) => {
    const k = clamp(param(amount, frame));
    if (k > 0) mapThrough(data, gradientTable([param(dark, frame), param(light, frame)]), k);
  });

export interface ThresholdOptions {
  softness?: Animatable<number>;   // the width of the ramp between the two, in brightness 0–1. Default 0 (a hard step)
  dark?: string;                   // Default black
  light?: string;                  // Default white
}
// Two colours only: pixels brighter than `level` (0–1) become `light`, the rest `dark`
export const threshold = (level: Animatable<number> = 0.5, { softness = 0, dark = '#000', light = '#fff' }: ThresholdOptions = {}): Effect =>
  pixelEffect('threshold', (data, _w, _h, frame) => {
    const at = param(level, frame), soft = Math.max(1 / 512, param(softness, frame));
    mapThrough(data, gradientTable([dark, light], t => clamp((t - at) / soft + 0.5)), 1);
  });

// Each channel cut to `levels` steps (2 or more): flat bands of colour, like a screen print
export const posterize = (levels: Animatable<number>): Effect =>
  pixelEffect('posterize', (data, _w, _h, frame) => {
    const n = Math.max(2, Math.round(param(levels, frame)));
    if (n >= 256) return;
    applyTables(data, table(v => (Math.round((v / 255) * (n - 1)) / (n - 1)) * 255));
  });

export interface ShadowsHighlightsOptions {
  shadows?: Animatable<number>;      // how much to lift what is dark, 0 to 1. Default 0.3
  highlights?: Animatable<number>;   // how much to bring down what is bright, 0 to 1. Default 0
  radius?: Animatable<number>;       // the size of the neighbourhood that decides what counts as dark, units. Default 40
}
// Detail out of the shadows (and highlights): dark areas lifted and bright ones lowered, judged by the brightness
// of each pixel's surroundings, not the pixel alone, so the picture keeps its contrast up close.
export function shadowsHighlights({ shadows = 0.3, highlights = 0, radius = 40 }: ShadowsHighlightsOptions = {}): Effect {
  return {
    kind: 'shadowsHighlights',
    apply(input, frame) {
      const lift = clamp(param(shadows, frame)), lower = clamp(param(highlights, frame));
      if (lift <= 0 && lower <= 0) return input;
      // (the surroundings: a blurred grey copy, which Skia makes quickly)
      const around = frame.pool.acquire(input.width, input.height);
      around.ctx.filter = `grayscale(1) blur(${+(Math.max(0, param(radius, frame)) * frame.density).toFixed(2)}px)`;
      around.ctx.drawImage(input.canvas, 0, 0);
      const local = around.ctx.getImageData(0, 0, input.width, input.height).data;
      frame.pool.release(around);
      const image = input.ctx.getImageData(0, 0, input.width, input.height), data = image.data;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] === 0) continue;
        const m = local[i] / 255, dark = 1 - m;
        const gain = 1 + lift * 3 * dark * dark * dark - lower * 0.6 * m * m * m;
        data[i] *= gain; data[i + 1] *= gain; data[i + 2] *= gain;
      }
      input.ctx.putImageData(image, 0, 0);
      return input;
    }
  };
}

// ---- LUTs ----
export interface CubeLut {
  readonly title?: string;
  readonly dimensions: 1 | 3;
  readonly size: number;                    // entries along each side
  readonly data: Float32Array;              // r, g, b output triples; for 3D, red changes fastest, then green, then blue
  readonly domainMin: readonly [number, number, number];
  readonly domainMax: readonly [number, number, number];
}

// Reads the text of an Adobe/Resolve .cube file (1D or 3D)
export function parseCube(text: string): CubeLut {
  let title: string | undefined, size = 0, dimensions: 1 | 3 = 3;
  let domainMin: [number, number, number] = [0, 0, 0], domainMax: [number, number, number] = [1, 1, 1];
  const values: number[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const [word, ...rest] = line.split(/\s+/);
    if (word === 'TITLE') title = line.slice(5).trim().replace(/^"|"$/g, '');
    else if (word === 'LUT_3D_SIZE') { size = parseInt(rest[0]); dimensions = 3; }
    else if (word === 'LUT_1D_SIZE') { size = parseInt(rest[0]); dimensions = 1; }
    else if (word === 'DOMAIN_MIN') domainMin = rest.slice(0, 3).map(Number) as [number, number, number];
    else if (word === 'DOMAIN_MAX') domainMax = rest.slice(0, 3).map(Number) as [number, number, number];
    else if (/^[-+.\d]/.test(word)) values.push(Number(word), Number(rest[0]), Number(rest[1]));
    // (other keywords, LUT_1D_INPUT_RANGE and the like, change nothing here)
  }
  if (!(size >= 2)) throw new TenvideoError('the .cube file has no LUT_3D_SIZE or LUT_1D_SIZE line (is it a .cube LUT?)');
  const expected = dimensions === 3 ? size ** 3 * 3 : size * 3;
  if (values.length !== expected || values.some(v => !Number.isFinite(v)))
    throw new TenvideoError(`the .cube file should have ${expected / 3} rows of three numbers for its size of ${size}, and has ${Math.floor(values.length / 3)}`);
  return { title, dimensions, size, data: Float32Array.from(values), domainMin, domainMax };
}

// A .cube file from disk
export function readCube(path: string): CubeLut {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    throw new TenvideoError(`could not read the LUT ${path}: ${(error as Error).message}`);
  }
  return parseCube(text);
}

export interface LutOptions {
  amount?: Animatable<number>;   // how much of the graded colour replaces the original, 0 to 1. Default 1
}
// A colour grade from a .cube LUT (a path, the file's text, or one already read), looked up with trilinear
// interpolation. The file is read the first time a frame needs it.
export function lut(cube: string | CubeLut, { amount = 1 }: LutOptions = {}): Effect {
  let table: CubeLut | undefined = typeof cube === 'string' ? undefined : cube;
  const load = () => (table ??= /LUT_(1D|3D)_SIZE/.test(cube as string) && (cube as string).includes('\n') ? parseCube(cube as string) : readCube(cube as string));
  return pixelEffect('lut', (data, _w, _h, frame) => {
    const k = clamp(param(amount, frame));
    if (k <= 0) return;
    const { size, data: grid, domainMin, domainMax, dimensions } = load();
    // where each byte value falls on each axis: the entry below and how far towards the next
    const below = [0, 1, 2].map(() => new Int32Array(256)), toward = [0, 1, 2].map(() => new Float32Array(256));
    for (let c = 0; c < 3; c++) {
      for (let v = 0; v < 256; v++) {
        const at = clamp((v / 255 - domainMin[c]) / (domainMax[c] - domainMin[c] || 1)) * (size - 1);
        const i = Math.min(size - 2, Math.floor(at));
        below[c][v] = i; toward[c][v] = at - i;
      }
    }
    const keep = 1 - k;
    if (dimensions === 1) {
      const tables = [0, 1, 2].map(c => Float32Array.from({ length: 256 }, (_, v) => { const i = below[c][v], f = toward[c][v]; return (grid[i * 3 + c] * (1 - f) + grid[(i + 1) * 3 + c] * f) * 255; }));
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] === 0) continue;
        data[i] = data[i] * keep + tables[0][data[i]] * k;
        data[i + 1] = data[i + 1] * keep + tables[1][data[i + 1]] * k;
        data[i + 2] = data[i + 2] * keep + tables[2][data[i + 2]] * k;
      }
      return;
    }
    const [br, bg, bb] = below, [tr, tg, tb] = toward, s1 = size * 3, s2 = size * size * 3, s3 = s1 + s2;
    // (each output channel along red, then green, then blue; written out three times, which runs much faster than a loop or a call)
    let o = 0, c00 = 0, c10 = 0, c01 = 0, c11 = 0, c0 = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] === 0) continue;
      const r = data[i], g = data[i + 1], b = data[i + 2];
      const fr = tr[r], fg = tg[g], fb = tb[b], base = br[r] * 3 + bg[g] * s1 + bb[b] * s2;
      o = base + 0;
      c00 = grid[o] + (grid[o + 3] - grid[o]) * fr; c10 = grid[o + s1] + (grid[o + s1 + 3] - grid[o + s1]) * fr;
      c01 = grid[o + s2] + (grid[o + s2 + 3] - grid[o + s2]) * fr; c11 = grid[o + s3] + (grid[o + s3 + 3] - grid[o + s3]) * fr;
      c0 = c00 + (c10 - c00) * fg;
      data[i + 0] = r * keep + (c0 + (c01 + (c11 - c01) * fg - c0) * fb) * 255 * k;
      o = base + 1;
      c00 = grid[o] + (grid[o + 3] - grid[o]) * fr; c10 = grid[o + s1] + (grid[o + s1 + 3] - grid[o + s1]) * fr;
      c01 = grid[o + s2] + (grid[o + s2 + 3] - grid[o + s2]) * fr; c11 = grid[o + s3] + (grid[o + s3 + 3] - grid[o + s3]) * fr;
      c0 = c00 + (c10 - c00) * fg;
      data[i + 1] = g * keep + (c0 + (c01 + (c11 - c01) * fg - c0) * fb) * 255 * k;
      o = base + 2;
      c00 = grid[o] + (grid[o + 3] - grid[o]) * fr; c10 = grid[o + s1] + (grid[o + s1 + 3] - grid[o + s1]) * fr;
      c01 = grid[o + s2] + (grid[o + s2 + 3] - grid[o + s2]) * fr; c11 = grid[o + s3] + (grid[o + s3 + 3] - grid[o + s3]) * fr;
      c0 = c00 + (c10 - c00) * fg;
      data[i + 2] = b * keep + (c0 + (c01 + (c11 - c01) * fg - c0) * fb) * 255 * k;
    }
  });
}
