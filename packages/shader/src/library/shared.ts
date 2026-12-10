// What the ready-made shaders share: the noise they are built on, and the turning of Tenvideo's units, points
// and angles into the pixels and radians a shader counts in.
//
//   import { NOISE, px, point } from './shared.ts';
//   shaderEffect(code, { common: NOISE, uniforms: { radius: px(40), center: point([0.5, 0.5]) } })
import { parseColor, resolve, type Animatable, type Effect, type SizeLike, type Vec2 } from '@tensorworks-net/tenvideo';
import type { ShaderInfo, UniformInput } from '../program.ts';
import { shaderEffect } from '../shader.ts';

// Value noise and fbm in two dimensions. Plain GLSL that compiles in every dialect (transitions are GLSL ES 1.00).
// (no sin() in the hashes: they come out the same on every GPU)
export const NOISE = `
float hash21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
vec2 hash22(vec2 p) { float n = hash21(p); return vec2(n, hash21(p + n + 17.17)); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x), mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 5; i++) { v += a * vnoise(p); p = p * 2.03 + 17.7; a *= 0.5; }
  return v;
}
`;

// Gradient noise in three dimensions, for GLSL ES 3.00 (Shadertoy-style code): the third is time, so a pattern
// changes shape in place instead of sliding. Integer hashing, so a seed of 1 and of 1000 are equally random and
// nothing repeats within any size a film uses.
//   ihash(…)        a well-mixed 32-bit number from up to three integers and a seed
//   rand(…)         the same as a float, 0 to 1
//   gnoise(p)       about -1 to 1, smooth, 0 on every whole number
//   fbm3(p, n, g)   n octaves of it, each twice as fine and g times as strong as the last; about -1 to 1
export const GRADIENT = `
uint fw_mix(uint x) { x ^= x >> 16; x *= 0x7feb352du; x ^= x >> 15; x *= 0x846ca68bu; x ^= x >> 16; return x; }
uint ihash(ivec3 c, uint seed) { return fw_mix((uint(c.x) * 0x8da6b343u) ^ (uint(c.y) * 0xd8163841u) ^ (uint(c.z) * 0xcb1ab31fu) ^ (seed * 0x9e3779b9u)); }
float rand(ivec3 c, uint seed) { return float(ihash(c, seed) >> 8) / 16777216.0; }
float rand(ivec2 c, uint seed) { return rand(ivec3(c, 0), seed); }
float rand(int c, uint seed) { return rand(ivec3(c, 0, 0), seed); }
// f against one of the eight directions to a cube's corners, chosen by three bits of the hash: no trigonometry
// and no branches, which software renderers are slow at
float fw_gdot(uint h, vec3 f) { return dot(vec3(uvec3(h, h >> 1, h >> 2) & 1u) * 2.0 - 1.0, f); }
float gnoise(vec3 p, uint seed) {
  ivec3 i = ivec3(floor(p));
  vec3 f = fract(p), u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float n000 = fw_gdot(ihash(i, seed), f), n100 = fw_gdot(ihash(i + ivec3(1, 0, 0), seed), f - vec3(1, 0, 0));
  float n010 = fw_gdot(ihash(i + ivec3(0, 1, 0), seed), f - vec3(0, 1, 0)), n110 = fw_gdot(ihash(i + ivec3(1, 1, 0), seed), f - vec3(1, 1, 0));
  float n001 = fw_gdot(ihash(i + ivec3(0, 0, 1), seed), f - vec3(0, 0, 1)), n101 = fw_gdot(ihash(i + ivec3(1, 0, 1), seed), f - vec3(1, 0, 1));
  float n011 = fw_gdot(ihash(i + ivec3(0, 1, 1), seed), f - vec3(0, 1, 1)), n111 = fw_gdot(ihash(i + ivec3(1, 1, 1), seed), f - vec3(1, 1, 1));
  return mix(mix(mix(n000, n100, u.x), mix(n010, n110, u.x), u.y), mix(mix(n001, n101, u.x), mix(n011, n111, u.x), u.y), u.z) * 1.1;
}
float gnoise(vec3 p) { return gnoise(p, 0u); }
float fbm3(vec3 p, int octaves, float gain, uint seed) {
  float sum = 0.0, amp = 1.0, total = 0.0;
  for (int i = 0; i < 12; i++) {
    if (i >= octaves) break;
    sum += amp * gnoise(p, seed + uint(i) * 7919u);
    total += amp;
    // (each octave turned a little, so their grids do not line up into a visible lattice)
    p = vec3(p.x * 1.6 - p.y * 1.2, p.x * 1.2 + p.y * 1.6, p.z * 1.5);
    amp *= gain;
  }
  return sum / max(total, 0.0001);
}
`;

// Colour helpers in GLSL. palette() needs `uniform vec3 colors[8]; uniform int count;` declared before it.
export const COLOR = `
vec3 hsv(float h, float s, float v) {
  vec3 k = clamp(abs(mod(h * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0);
  return v * mix(vec3(1.0), k, s);
}
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
`;
export const PALETTE = `
vec3 palette(float x) {
  float at = clamp(x, 0.0, 1.0) * float(count - 1);
  int i = int(floor(at));
  return mix(colors[min(i, count - 1)], colors[min(i + 1, count - 1)], at - float(i));
}
`;

export const rgb = (color: string): number[] => { const [r, g, b] = parseColor(color); return [r / 255, g / 255, b / 255]; };
// Up to eight colours as the `colors` and `count` uniforms palette() reads
export const paletteOf = (colors: readonly string[]): { colors: number[]; count: number } => {
  const list = colors.slice(0, 8);
  if (!list.length) list.push('#000');
  if (list.length < 2) list.push(list[0]);
  return { colors: Array.from({ length: 8 }, (_, n) => rgb(list[Math.min(n, list.length - 1)])).flat(), count: list.length };
};
// a length in units, as the shader's pixels
export const px = (value: Animatable<number>): UniformInput => (time, info) => resolve(value, time, info) * info.density;
// a point as fractions of the box from its top left, as the shader's pixels from the picture's bottom left
export const point = (value: Animatable<Vec2>): UniformInput => (time, info: ShaderInfo) => {
  const [x, y] = resolve(value, time, info), { width, height } = info.pixels, inset = info.inset;
  return [inset + x * (width - inset * 2), height - (inset + y * (height - inset * 2))];
};
// An angle in degrees clockwise, as Tenvideo counts them, in the radians a shader counts in: anticlockwise,
// because its y axis points up, so clockwise comes out negative. A shader turns a picture by `angle` with
// rotate(-angle) on the point it samples at.
export const clockwise = (degrees: Animatable<number>): UniformInput => (time, info) => (-resolve(degrees, time, info) * Math.PI) / 180;
// a seed as a whole number a float holds exactly, for the shader to turn into its hash's uint
export const seedOf = (seed: number): number => (Math.floor(Math.abs(seed) * 7919) + 1) % 16777216;
// The default for a `progress` option: how far through its layer it is, so the thing comes and goes over the
// layer's life. A layer with no end gets 0.5, the middle.
export const lifetime = (value: Animatable<number> | undefined): UniformInput => (time, info) =>
  value === undefined ? (Number.isFinite(info.duration) && info.duration > 0 ? info.progress : 0.5) : resolve(value, time, info);

export interface PictureOptions {
  name?: string;
  size?: SizeLike;           // Default: the size of what it is placed in
  duration?: number;
  resolution?: number;       // see shader(): soft pictures render several times faster at 0.5
}

// An effect from the library: it works in colour multiplied by alpha, so the edges of a layer with transparent
// parts stay clean
export const made = (code: string, uniforms: Record<string, UniformInput>, padding: Animatable<number> = 0, name?: string, common = NOISE): Effect =>
  shaderEffect(code, { name, common, premultiplied: true, padding, uniforms });
