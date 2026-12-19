// Pictures in more than eight bits, and in linear light.
//
// Skia draws into eight bits a channel, gamma-encoded as sRGB, and that is what a canvas holds. Wherever Tenvideo
// itself combines pictures it can do better, and this file is where it does:
//
//  - FrameSum     adds up the pictures a frame is made of (the moments of a shutter for motion blur, the extra
//                 pixels of a supersampled frame) as 32-bit floats of linear light, and gives the average back in
//                 8 or 16 bits. An average of many 8-bit pictures has more than 8 bits in it, and a 10-bit encoder
//                 is handed all of them;
//  - blendFloats  lays one layer over what is beneath it in linear light, for a group that composites that way
//                 (`linear: true`), with every blend mode worked out in floats.
//
// "Linear light" is what the numbers would be if they counted photons: half the light is half the number. sRGB's
// numbers are not that (its middle gray, 128, is about a fifth of the light of white), so averaging or blending
// them directly comes out too dark wherever light and dark meet: on a moving edge, an antialiased one, in a fade.
// Everything here is premultiplied: color times alpha, so a transparent pixel counts for nothing.
import type { BlendMode } from './layer.ts';
import type { SurfacePool } from './surface.ts';

// an sRGB byte as linear light, 0 to 1
export const LINEAR = new Float32Array(256);
for (let i = 0; i < 256; i++) { const v = i / 255; LINEAR[i] = v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }
// Decode premultiplied bytes without rounding the recovered color to a second byte.
const straightLight = new Float32Array(256 * 256);
for (let alpha = 1; alpha <= 255; alpha++) {
  for (let c = 0; c <= 255; c++) {
    const v = Math.min(1, c / alpha);
    straightLight[alpha * 256 + c] = v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  }
}
// Linear light back to sRGB, as a 16-bit number. Looked up in 2^18 steps: fine enough that an 8-bit picture taken
// to linear light and back comes out as the bytes it went in as.
const STEPS = (1 << 18) - 1;
const ENCODE = new Uint16Array(STEPS + 1);
for (let i = 0; i <= STEPS; i++) { const v = i / STEPS; ENCODE[i] = Math.round((v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055) * 65535); }
const encode = (light: number): number => ENCODE[light >= 1 ? STEPS : light > 0 ? (light * STEPS + 0.5) | 0 : 0];

export const toLinear = (value: number): number => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
export const fromLinear = (light: number): number => (light <= 0.0031308 ? light * 12.92 : 1.055 * light ** (1 / 2.4) - 0.055);

// Where a 16-bit value falls between two 8-bit ones it is rounded up or down by a fixed pattern of noise, in
// proportion to how near it is to each (dithering): a smooth ramp then stays smooth to the eye instead of
// breaking into bands. The pattern depends on the pixel alone, so a frame is still a function of time, and a
// value that is an exact byte already is never changed.
const MARGIN = 1 / 64;
const noise = (x: number, y: number): number => { const n = 52.9829189 * ((0.06711056 * x + 0.00583715 * y) % 1); return n - Math.floor(n); };

// The pictures of one frame, added up. Each is `factor` times the frame's size each way (1 when it is not
// supersampled): its pixels are averaged down as they are added, each frame pixel the mean of the factor × factor
// it covers, in linear light.
export class FrameSum {
  readonly width: number;      // the frame's size, in pixels
  readonly height: number;
  readonly factor: number;
  private readonly sum: Float32Array;
  private count = 0;

  constructor(width: number, height: number, factor = 1) {
    this.width = width;
    this.height = height;
    this.factor = factor;
    this.sum = new Float32Array(width * height * 4);
  }

  clear(): this {
    this.sum.fill(0);
    this.count = 0;
    return this;
  }

  // adds a picture as a canvas holds it: premultiplied sRGB bytes, (width × factor) by (height × factor)
  add(data: Uint8Array): void {
    const { width, height, factor, sum } = this, row = width * factor * 4;
    for (let y = 0; y < height * factor; y++) {
      let i = y * row, o = ((y / factor) | 0) * width * 4;
      for (let x = 0; x < width; x++, o += 4) {
        let r = 0, g = 0, b = 0, a = 0;
        for (let k = 0; k < factor; k++, i += 4) {
          const alpha = data[i + 3];
          if (alpha === 255) { r += LINEAR[data[i]]; g += LINEAR[data[i + 1]]; b += LINEAR[data[i + 2]]; a += 1; }
          else if (alpha !== 0) {
            const rowIndex = alpha * 256, part = alpha / 255;
            r += straightLight[rowIndex + data[i]] * part;
            g += straightLight[rowIndex + data[i + 1]] * part;
            b += straightLight[rowIndex + data[i + 2]] * part;
            a += part;
          }
        }
        sum[o] += r; sum[o + 1] += g; sum[o + 2] += b; sum[o + 3] += a;
      }
    }
    this.count++;
  }

  // counts a picture with nothing in it
  addNothing(): void {
    this.count++;
  }

  // adds a picture that is floats of linear light already (premultiplied), of the same size as add() takes
  addFloats(data: Float32Array): void {
    const { width, height, factor, sum } = this, row = width * factor * 4;
    if (factor === 1) { for (let i = 0; i < sum.length; i++) sum[i] += data[i]; this.count++; return; }
    for (let y = 0; y < height * factor; y++) {
      let i = y * row, o = ((y / factor) | 0) * width * 4;
      for (let x = 0; x < width; x++, o += 4) {
        let r = 0, g = 0, b = 0, a = 0;
        for (let k = 0; k < factor; k++, i += 4) { r += data[i]; g += data[i + 1]; b += data[i + 2]; a += data[i + 3]; }
        sum[o] += r; sum[o + 1] += g; sum[o + 2] += b; sum[o + 3] += a;
      }
    }
    this.count++;
  }

  // The average as 8-bit sRGB, dithered, into `out` (width × height × 4 bytes). `straight`: with its transparency,
  // color not premultiplied (what ImageData and an encoder that keeps alpha take); otherwise the picture over
  // black, every pixel opaque.
  bytes(out: Uint8Array | Uint8ClampedArray, straight: boolean): void {
    const { width, height, sum } = this, mean = 1 / (Math.max(1, this.count) * this.factor * this.factor), spread = 1 - 2 * MARGIN;
    for (let y = 0, i = 0; y < height; y++) {
      for (let x = 0; x < width; x++, i += 4) {
        const alpha = Math.min(1, sum[i + 3] * mean);
        if (!(alpha > 0)) { out[i] = out[i + 1] = out[i + 2] = 0; out[i + 3] = straight ? 0 : 255; continue; }
        const k = straight ? mean / alpha : mean, lift = MARGIN + noise(x, y) * spread;
        out[i] = Math.min(255, (encode(sum[i] * k) / 257 + lift) | 0);
        out[i + 1] = Math.min(255, (encode(sum[i + 1] * k) / 257 + lift) | 0);
        out[i + 2] = Math.min(255, (encode(sum[i + 2] * k) / 257 + lift) | 0);
        out[i + 3] = straight ? Math.round(alpha * 255) : 255;
      }
    }
  }

  // The average as 16-bit sRGB into `out` (width × height × 4 numbers): every bit the average has
  words(out: Uint16Array, straight: boolean): void {
    const { sum } = this, mean = 1 / (Math.max(1, this.count) * this.factor * this.factor);
    for (let i = 0; i < sum.length; i += 4) {
      const alpha = Math.min(1, sum[i + 3] * mean);
      if (!(alpha > 0)) { out[i] = out[i + 1] = out[i + 2] = 0; out[i + 3] = straight ? 0 : 65535; continue; }
      const k = straight ? mean / alpha : mean;
      out[i] = encode(sum[i] * k);
      out[i + 1] = encode(sum[i + 1] * k);
      out[i + 2] = encode(sum[i + 2] * k);
      out[i + 3] = straight ? Math.round(alpha * 65535) : 65535;
    }
  }
}

// ---- floats of a picture, for compositing in linear light ------------------------------------------------------------

// Arrays of floats are handed out and given back like surfaces, a few kept per render: one for a 4K picture is
// 133 MB, too much to make for every frame.
const idle = new WeakMap<SurfacePool, Float32Array[]>();
export function acquireFloats(pool: SurfacePool, length: number): Float32Array {
  const kept = idle.get(pool);
  const i = kept ? kept.findIndex(floats => floats.length === length) : -1;
  return i >= 0 ? kept!.splice(i, 1)[0].fill(0) : new Float32Array(length);
}
export function releaseFloats(pool: SurfacePool, floats: Float32Array | undefined): void {
  if (!floats) return;
  const kept = idle.get(pool) ?? [];
  idle.set(pool, kept);
  kept.push(floats);
  if (kept.length > 3) kept.shift();
}

// A canvas's bytes (premultiplied sRGB) as premultiplied floats of linear light, over whatever `out` held
export function toFloats(out: Float32Array, data: Uint8Array): void {
  for (let i = 0; i < data.length; i += 4) {
    const alpha = data[i + 3];
    if (alpha === 255) { out[i] = LINEAR[data[i]]; out[i + 1] = LINEAR[data[i + 1]]; out[i + 2] = LINEAR[data[i + 2]]; out[i + 3] = 1; }
    else if (alpha === 0) { out[i] = out[i + 1] = out[i + 2] = out[i + 3] = 0; }
    else {
      const rowIndex = alpha * 256, part = alpha / 255;
      out[i] = straightLight[rowIndex + data[i]] * part;
      out[i + 1] = straightLight[rowIndex + data[i + 1]] * part;
      out[i + 2] = straightLight[rowIndex + data[i + 2]] * part;
      out[i + 3] = part;
    }
  }
}

// Floats of linear light as 8-bit sRGB with straight alpha (what ImageData takes; a clamped array rounds)
export function fromFloats(out: Uint8ClampedArray, floats: Float32Array): void {
  for (let i = 0; i < floats.length; i += 4) {
    const alpha = Math.min(1, floats[i + 3]);
    if (!(alpha > 0)) { out[i] = out[i + 1] = out[i + 2] = out[i + 3] = 0; continue; }
    const k = 1 / alpha;
    out[i] = encode(floats[i] * k) / 257;
    out[i + 1] = encode(floats[i + 1] * k) / 257;
    out[i + 2] = encode(floats[i + 2] * k) / 257;
    out[i + 3] = alpha * 255;
  }
}

// How each blend mode mixes a color with the one beneath it, channel by channel (both 0 to 1, not premultiplied):
// the formulas of CSS compositing, which are Photoshop's.
const softLight = (b: number, s: number) => s <= 0.5 ? b - (1 - 2 * s) * b * (1 - b) : b + (2 * s - 1) * ((b <= 0.25 ? ((16 * b - 12) * b + 4) * b : Math.sqrt(b)) - b);
const hardLight = (b: number, s: number) => (s <= 0.5 ? b * 2 * s : b + (2 * s - 1) - b * (2 * s - 1));
const separable: Partial<Record<BlendMode, (below: number, layer: number) => number>> = {
  multiply: (b, s) => b * s,
  screen: (b, s) => b + s - b * s,
  overlay: (b, s) => hardLight(s, b),
  darken: Math.min,
  lighten: Math.max,
  'color-dodge': (b, s) => (b <= 0 ? 0 : s >= 1 ? 1 : Math.min(1, b / (1 - s))),
  'color-burn': (b, s) => (b >= 1 ? 1 : s <= 0 ? 0 : 1 - Math.min(1, (1 - b) / s)),
  'hard-light': hardLight,
  'soft-light': softLight,
  difference: (b, s) => Math.abs(b - s),
  exclusion: (b, s) => b + s - 2 * b * s
};

// …and the four that work on a color as a whole: its hue, its saturation and how light it is
type Rgb = [number, number, number];
const lum = (c: Rgb) => 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
const sat = (c: Rgb) => Math.max(c[0], c[1], c[2]) - Math.min(c[0], c[1], c[2]);
function setLum(c: Rgb, light: number): Rgb {
  const d = light - lum(c), out: Rgb = [c[0] + d, c[1] + d, c[2] + d];
  const l = lum(out), low = Math.min(out[0], out[1], out[2]), high = Math.max(out[0], out[1], out[2]);
  if (low < 0) for (let k = 0; k < 3; k++) out[k] = l + ((out[k] - l) * l) / (l - low);
  if (high > 1) for (let k = 0; k < 3; k++) out[k] = l + ((out[k] - l) * (1 - l)) / (high - l);
  return out;
}
function setSat(c: Rgb, amount: number): Rgb {
  const low = Math.min(c[0], c[1], c[2]), high = Math.max(c[0], c[1], c[2]);
  if (high <= low) return [0, 0, 0];
  return [((c[0] - low) * amount) / (high - low), ((c[1] - low) * amount) / (high - low), ((c[2] - low) * amount) / (high - low)];
}
const whole: Partial<Record<BlendMode, (below: Rgb, layer: Rgb) => Rgb>> = {
  hue: (b, s) => setLum(setSat(s, sat(b)), lum(b)),
  saturation: (b, s) => setLum(setSat(b, sat(s)), lum(b)),
  color: (b, s) => setLum(s, lum(b)),
  luminosity: (b, s) => setLum(b, lum(s))
};

// The operators that keep or cut by alpha: how much of the layer and of what is beneath stays, given each one's alpha
const operators: Partial<Record<BlendMode, (layer: number, below: number) => [keepLayer: number, keepBelow: number]>> = {
  'source-atop': (as, ab) => [ab, 1 - as],
  'source-in': (as, ab) => [ab, 0],
  'source-out': (as, ab) => [1 - ab, 0],
  'destination-over': (as, ab) => [1 - ab, 1],
  'destination-in': as => [0, as],
  'destination-out': as => [0, 1 - as],
  'destination-atop': (as, ab) => [1 - ab, as],
  xor: (as, ab) => [1 - ab, 1 - as]
};
// (those that change what is beneath even where the layer is transparent)
const everywhere = new Set<BlendMode>(['source-in', 'source-out', 'destination-in', 'destination-atop']);

// Lays a layer's picture over `below` in linear light. `data` is the layer alone as a canvas holds it (premultiplied
// sRGB bytes, the same size); `opacity` and `blend` are the layer's, applied here in floats: a layer at a tenth
// of its opacity has all its tones, where eight bits would leave it twenty-five.
export function blendFloats(below: Float32Array, data: Uint8Array, opacity: number, blend: BlendMode | undefined): void {
  const mode = !blend || blend === 'normal' ? undefined : blend;
  const pixels = new Uint32Array(data.buffer, data.byteOffset, data.length >> 2);
  if (!mode) {
    const plain = opacity >= 1;
    for (let p = 0, i = 0; p < pixels.length; p++, i += 4) {
      if (pixels[p] === 0) continue;
      const alpha = data[i + 3];
      if (alpha === 255 && plain) { below[i] = LINEAR[data[i]]; below[i + 1] = LINEAR[data[i + 1]]; below[i + 2] = LINEAR[data[i + 2]]; below[i + 3] = 1; continue; }
      if (alpha === 0) continue;
      const rowIndex = alpha * 256, part = (alpha / 255) * opacity, rest = 1 - part;
      below[i] = straightLight[rowIndex + data[i]] * part + below[i] * rest;
      below[i + 1] = straightLight[rowIndex + data[i + 1]] * part + below[i + 1] * rest;
      below[i + 2] = straightLight[rowIndex + data[i + 2]] * part + below[i + 2] * rest;
      below[i + 3] = part + below[i + 3] * rest;
    }
    return;
  }
  const mix = separable[mode], mixWhole = whole[mode], operator = operators[mode], all = everywhere.has(mode);
  for (let p = 0, i = 0; p < pixels.length; p++, i += 4) {
    const alpha = data[i + 3];
    if (alpha === 0 && !all) continue;
    const rowIndex = alpha * 256, as = (alpha / 255) * opacity, ab = below[i + 3];
    // the layer's color, and the color beneath, neither premultiplied
    const sr = alpha ? straightLight[rowIndex + data[i]] : 0, sg = alpha ? straightLight[rowIndex + data[i + 1]] : 0, sb = alpha ? straightLight[rowIndex + data[i + 2]] : 0;
    if (mode === 'add') {
      // (light added to light, which in linear light is what two projectors on one screen do)
      below[i] += sr * as; below[i + 1] += sg * as; below[i + 2] += sb * as; below[i + 3] = Math.min(1, ab + as);
      continue;
    }
    if (operator) {
      const [keepLayer, keepBelow] = operator(as, ab);
      below[i] = sr * as * keepLayer + below[i] * keepBelow;
      below[i + 1] = sg * as * keepLayer + below[i + 1] * keepBelow;
      below[i + 2] = sb * as * keepLayer + below[i + 2] * keepBelow;
      below[i + 3] = as * keepLayer + ab * keepBelow;
      continue;
    }
    const k = ab > 0 ? 1 / ab : 0, br = Math.min(1, below[i] * k), bg = Math.min(1, below[i + 1] * k), bb = Math.min(1, below[i + 2] * k);
    let mr: number, mg: number, mb: number;
    if (mix) { mr = mix(br, sr); mg = mix(bg, sg); mb = mix(bb, sb); }
    else [mr, mg, mb] = mixWhole!([br, bg, bb], [sr, sg, sb]);
    // (the mode's color where both are, the layer's own where nothing is beneath, what is beneath where the layer is not)
    const both = as * ab, layerOnly = as * (1 - ab), rest = 1 - as;
    below[i] = mr * both + sr * layerOnly + below[i] * rest;
    below[i + 1] = mg * both + sg * layerOnly + below[i + 1] * rest;
    below[i + 2] = mb * both + sb * layerOnly + below[i + 2] * rest;
    below[i + 3] = as + ab * rest;
  }
}

// Two pictures mixed in linear light, `t` of the way from the first to the second, as straight 8-bit sRGB: a
// dissolve as light does it, without the dip in brightness a mix of sRGB numbers has in the middle
export function mixBytes(out: Uint8ClampedArray, from: Uint8Array, to: Uint8Array, t: number): void {
  const keep = 1 - t;
  const light = (data: Uint8Array, i: number, alpha: number) => (alpha === 255 ? LINEAR[data[i]] : alpha === 0 ? 0 : straightLight[alpha * 256 + data[i]] * (alpha / 255));
  for (let i = 0; i < out.length; i += 4) {
    const a = from[i + 3], b = to[i + 3], alpha = (a * keep + b * t) / 255;
    if (!(alpha > 0)) { out[i] = out[i + 1] = out[i + 2] = out[i + 3] = 0; continue; }
    const k = 1 / alpha;
    out[i] = encode((light(from, i, a) * keep + light(to, i, b) * t) * k) / 257;
    out[i + 1] = encode((light(from, i + 1, a) * keep + light(to, i + 1, b) * t) * k) / 257;
    out[i + 2] = encode((light(from, i + 2, a) * keep + light(to, i + 2, b) * t) * k) / 257;
    out[i + 3] = alpha * 255;
  }
}
