// Shaders that come with the module, ready to use: pictures to put behind things, effects for layers, and
// transitions. Each is a function with options, built on shader(), shaderEffect() and shaderTransition(), so each
// is also an example of writing one. Lengths are in units and points are fractions of the layer's box from its
// top left, as everywhere in Tenvideo; the functions turn them into the pixels a shader counts in.
//
// The code is written for this module (MIT, like the rest): `glsl` has the text of each, to start your own from.
import { resolve, type Animatable, type Effect, type Transition, type TransitionOptions, type Vec2 } from '@tensorworks-net/tenvideo';
import { shader, shaderTransition, type ShaderSource } from './shader.ts';
import { effectsGlsl } from './library/effects.ts';
import { generatorsGlsl } from './library/generators.ts';
import { clockwise, made, NOISE, point, px, rgb, type PictureOptions } from './library/shared.ts';
import { transitionsGlsl } from './library/transitions.ts';

export type { PictureOptions };

// ---- pictures ----
const FLOW = `
uniform vec3 colors[6];
uniform int count;
uniform float speed;
uniform float zoom;
uniform float warp;
uniform float grain;
uniform float seed;
vec3 palette(float x) {
  float at = clamp(x, 0.0, 1.0) * float(count - 1);
  int i = int(floor(at));
  return mix(colors[min(i, count - 1)], colors[min(i + 1, count - 1)], smoothstep(0.0, 1.0, at - float(i)));
}
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 p = (fragCoord - 0.5 * iResolution.xy) / iResolution.y * zoom;
  float t = iTime * speed + seed * 31.7;
  // the plane pulled about by slow noise, then two fields of colour laid over each other on it
  vec2 q = p + warp * vec2(fbm(p * 1.3 + vec2(t, -t * 0.7)), fbm(p * 1.3 + vec2(5.2 - t * 0.8, 1.3 + t)));
  float a = fbm(q * 1.1 + vec2(t * 0.5, 2.0));
  float b = fbm(q * 1.9 + vec2(9.0 - t * 0.4, t * 0.3));
  float m = smoothstep(0.3, 0.7, fbm(q * 0.7 + vec2(3.0, t * 0.35)));
  vec3 color = mix(palette(smoothstep(0.15, 0.85, a)), palette(1.0 - smoothstep(0.15, 0.85, b)), m);
  // (half a step of noise, so that slow dark gradients do not show as bands in 8 bits)
  color += (hash21(fragCoord + fract(iTime) * 61.0) - 0.5) * (1.0 / 255.0 + grain);
  fragColor = vec4(color, 1.0);
}
`;
export interface FlowGradientOptions extends PictureOptions {
  colors?: string[];             // two to six, mixed into each other. Default: four blues
  speed?: Animatable<number>;    // how fast it rolls; 0 holds it still. Default 0.12
  zoom?: Animatable<number>;     // larger shows more, smaller features. Default 1.2
  warp?: Animatable<number>;     // how much the colours swirl, 0 for plain clouds. Default 0.9
  grain?: Animatable<number>;    // noise on top, 0 to about 0.1. Default 0
  seed?: number;
}
// Colours rolling slowly through each other: a moving mesh gradient
export function flowGradient({ colors = ['#0b1020', '#27408b', '#8cb0ff', '#151d2b'], speed = 0.12, zoom = 1.2, warp = 0.9, grain = 0, seed = 0, resolution = 0.5, ...picture }: FlowGradientOptions = {}): ShaderSource {
  const list = colors.slice(0, 6);
  if (list.length < 2) list.push(list[0] ?? '#000');
  const flat = Array.from({ length: 6 }, (_, n) => rgb(list[Math.min(n, list.length - 1)])).flat();
  return shader(FLOW, { name: 'flow gradient', ...picture, resolution, common: NOISE, uniforms: { colors: flat, count: list.length, speed, zoom, warp, grain, seed } });
}

const SILK = `
uniform vec3 color;
uniform vec3 background;
uniform float lines;
uniform float speed;
uniform float width;
uniform float sway;
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 p = vec2(fragCoord.x / iResolution.y, fragCoord.y / iResolution.y);
  float t = iTime * speed;
  float bend = sway * (fbm(vec2(p.x * 0.9 + t, p.y * 0.6 - t * 0.5)) - 0.5) + 0.06 * sway * sin(p.x * 2.2 + t * 1.7);
  float v = (p.y + bend) * lines;
  float edge = fwidth(v) * 1.2;
  float line = 1.0 - smoothstep(width * 0.5, width * 0.5 + edge, abs(fract(v) - 0.5));
  // (each line brighter and dimmer along its length, by itself)
  float shade = 0.25 + 0.75 * fbm(vec2(p.x * 1.5 - t * 0.8, floor(v) * 0.37));
  fragColor = vec4(mix(background, color, line * shade), 1.0);
}
`;
export interface SilkOptions extends PictureOptions {
  color?: Animatable<string>;        // the lines. Default '#8cb0ff'
  background?: Animatable<string>;   // Default '#0b1020'
  lines?: Animatable<number>;        // how many, top to bottom. Default 36
  width?: Animatable<number>;        // of a line, as a fraction of the gap between two. Default 0.12
  sway?: Animatable<number>;         // how far they bend. Default 0.5
  speed?: Animatable<number>;        // Default 0.15
}
// Thin lines flowing across like threads in a current
export function silk({ color = '#8cb0ff', background = '#0b1020', lines = 36, width = 0.12, sway = 0.5, speed = 0.15, ...picture }: SilkOptions = {}): ShaderSource {
  return shader(SILK, { name: 'silk', ...picture, common: NOISE, uniforms: { color, background, lines, width, sway, speed } });
}

const RAYS = `
uniform vec2 origin;
uniform vec3 color;
uniform float strength;
uniform float speed;
uniform float count;
uniform float reach;
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 d = fragCoord - origin;
  float far = length(d) / (reach * length(iResolution.xy));
  vec2 way = d / max(length(d), 0.0001);
  float t = iTime * speed;
  float rays = vnoise(way * count + vec2(t, -t)) * 0.6 + vnoise(way * count * 2.3 + vec2(4.0 - t * 1.4, t)) * 0.4;
  rays = smoothstep(0.35, 0.9, rays);
  float light = rays * exp(-far * 2.2) + 0.6 * exp(-far * 9.0);
  fragColor = vec4(color, clamp(light * strength, 0.0, 1.0));
}
`;
export interface LightRaysOptions extends PictureOptions {
  origin?: Animatable<Vec2>;         // where the light is, as fractions of the box (it may be outside). Default [0.5, -0.1]
  color?: Animatable<string>;        // Default '#ffffff'
  strength?: Animatable<number>;     // Default 0.8
  count?: Animatable<number>;        // more is finer rays. Default 5
  reach?: Animatable<number>;        // how far they carry, as a fraction of the box's diagonal. Default 1
  speed?: Animatable<number>;        // Default 0.2
}
// Shafts of light fanning out from a point. It is transparent where there is no light: lay it over a scene
// (with `blend: 'screen'` or 'add' for light that brightens what is under it).
export function lightRays({ origin = [0.5, -0.1], color = '#ffffff', strength = 0.8, count = 5, reach = 1, speed = 0.2, resolution = 0.5, ...picture }: LightRaysOptions = {}): ShaderSource {
  return shader(RAYS, { name: 'light rays', ...picture, resolution, alpha: true, common: NOISE, uniforms: { origin: point(origin), color, strength, count, reach, speed } });
}

const STARS = `
uniform vec3 color;
uniform float density;
uniform float speed;
uniform float twinkle;
uniform vec2 drift;
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  float light = 0.0;
  // three depths: the farther, the smaller, the slower and the more of them
  for (int depth = 0; depth < 3; depth++) {
    float far = 1.0 + float(depth) * 0.8;
    float cell = 90.0 / sqrt(max(density, 0.01)) / far;
    vec2 p = (fragCoord / iDensity + vec2(drift.x, -drift.y) * iTime * speed / far) / cell + float(depth) * 37.1;
    vec2 home = floor(p);
    float h = hash21(home + 3.1);
    float radius = (0.8 + 1.8 * h * h) / far / cell;
    float blink = 1.0 - twinkle * (0.5 + 0.5 * sin(iTime * (1.0 + 3.0 * h) + 6.2831853 * hash21(home + 9.7)));
    light += (1.0 - smoothstep(radius * 0.4, radius, length(fract(p) - (0.2 + 0.6 * hash22(home))))) * blink * (0.5 + 0.5 * h) / sqrt(far);
  }
  fragColor = vec4(color, clamp(light, 0.0, 1.0));
}
`;
export interface StarfieldOptions extends PictureOptions {
  color?: Animatable<string>;        // Default '#ffffff'
  density?: Animatable<number>;      // 1 is about one star for every 90 units square, nearest layer. Default 1
  twinkle?: Animatable<number>;      // 0 steady, 1 blinking right out. Default 0.5
  drift?: Animatable<Vec2>;          // which way they move, units a second (nearer ones faster). Default [0, 0]
  speed?: Animatable<number>;        // multiplies drift. Default 1
}
// Points of light at three depths. Transparent between them: lay it over a background.
export function starfield({ color = '#ffffff', density = 1, twinkle = 0.5, drift = [0, 0], speed = 1, ...picture }: StarfieldOptions = {}): ShaderSource {
  return shader(STARS, { name: 'starfield', ...picture, alpha: true, common: NOISE, uniforms: { color, density, twinkle, drift, speed } });
}

// ---- effects ----
const ABERRATION = `
uniform float amount;
uniform vec2 center;
uniform float radial;
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 shift = mix(vec2(1.0, 0.0), (fragCoord - center) / (0.5 * length(iResolution.xy)), radial) * amount;
  vec4 r = texture(iChannel0, (fragCoord + shift) / iResolution.xy), g = texture(iChannel0, fragCoord / iResolution.xy), b = texture(iChannel0, (fragCoord - shift) / iResolution.xy);
  fragColor = vec4(r.r, g.g, b.b, max(g.a, max(r.a, b.a)));
}
`;
export interface ChromaticAberrationOptions {
  amount?: Animatable<number>;   // how far red and blue part, in units (at the corners, when radial). Default 6
  radial?: boolean;              // growing from the centre outwards, as a lens does. Default true; false is sideways everywhere
  center?: Animatable<Vec2>;     // Default [0.5, 0.5]
}
// Red and blue pulled apart, as by a cheap lens
export function chromaticAberration({ amount = 6, radial = true, center = [0.5, 0.5] }: ChromaticAberrationOptions = {}): Effect {
  return made(ABERRATION, { amount: px(amount), radial: radial ? 1 : 0, center: point(center) }, amount, 'chromatic aberration');
}

const CRT = `
uniform float curve;
uniform float scanlines;
uniform float pitch;
uniform float vignette;
uniform float aberration;
uniform float flicker;
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 c = fragCoord / iResolution.xy * 2.0 - 1.0;
  c *= 1.0 + curve * dot(c, c) * 0.5;
  vec2 at = c * 0.5 + 0.5, off = vec2(aberration / iResolution.x, 0.0);
  vec4 r = texture(iChannel0, at + off), g = texture(iChannel0, at), b = texture(iChannel0, at - off);
  vec4 color = vec4(r.r, g.g, b.b, max(g.a, max(r.a, b.a)));
  color.rgb *= 1.0 - scanlines * (0.5 - 0.5 * sin(at.y * iResolution.y / pitch * 6.2831853));
  color.rgb *= 1.0 - flicker * (0.5 + 0.5 * sin(iTime * 97.0));
  color.rgb *= 1.0 - vignette * dot(c, c) * 0.5;
  // (the glass ends where the bent picture does)
  vec2 inside = smoothstep(vec2(0.0), vec2(0.01), at) * smoothstep(vec2(0.0), vec2(0.01), 1.0 - at);
  fragColor = color * inside.x * inside.y;
}
`;
export interface CrtOptions {
  curve?: Animatable<number>;        // how bowed the glass is, 0 flat. Default 0.12
  scanlines?: Animatable<number>;    // how dark the gaps between lines, 0 to 1. Default 0.35
  pitch?: Animatable<number>;        // units from one line to the next. Default 4
  vignette?: Animatable<number>;     // Default 0.35
  aberration?: Animatable<number>;   // colour fringing, in units. Default 1.5
  flicker?: Animatable<number>;      // Default 0.03
}
// An old tube television: bowed glass, scan lines, colour fringes, darker corners
export function crt({ curve = 0.12, scanlines = 0.35, pitch = 4, vignette = 0.35, aberration = 1.5, flicker = 0.03 }: CrtOptions = {}): Effect {
  return made(CRT, { curve, scanlines, pitch: px(pitch), vignette, aberration: px(aberration), flicker }, 0, 'crt');
}

const GLITCH = `
uniform float amount;
uniform float rate;
uniform float split;
uniform float seed;
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  float tick = floor(iTime * rate) + seed * 13.0;
  // bands of rows, a different cut of them each tick; some slide sideways
  float band = floor(uv.y * mix(6.0, 28.0, hash21(vec2(tick, 1.0))));
  float moved = step(1.0 - amount * 0.6, hash21(vec2(band, tick)));
  vec2 at = vec2(uv.x + (hash21(vec2(band + 7.0, tick)) - 0.5) * 0.25 * amount * moved, uv.y);
  vec2 apart = vec2(split * amount * (0.3 + moved) / iResolution.x, 0.0);
  vec4 r = texture(iChannel0, at + apart), g = texture(iChannel0, at), b = texture(iChannel0, at - apart);
  vec4 color = vec4(r.r, g.g, b.b, max(g.a, max(r.a, b.a)));
  // now and then a block shows in negative
  float flash = step(1.0 - amount * 0.08, hash21(floor(uv * vec2(8.0, 14.0)) + tick * 1.7));
  color.rgb = mix(color.rgb, color.a - color.rgb, flash * 0.8);
  fragColor = color;
}
`;
export interface GlitchOptions {
  amount?: Animatable<number>;   // 0 leaves the layer alone, 1 is badly broken. Animate it for a burst. Default 0.5
  rate?: Animatable<number>;     // changes a second. Default 12
  split?: Animatable<number>;    // how far the colours part, in units. Default 10
  seed?: number;
}
// A broken signal: rows slipping sideways, colours parting, blocks flashing
export function glitch({ amount = 0.5, rate = 12, split = 10, seed = 0 }: GlitchOptions = {}): Effect {
  return made(GLITCH, { amount, rate, split: px(split), seed }, (time, info) => resolve(split, time, info) * 1.5, 'glitch');
}

const RIPPLE = `
uniform vec2 center;
uniform float amplitude;
uniform float wavelength;
uniform float speed;
uniform float decay;
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 d = fragCoord - center;
  float far = length(d);
  float wave = sin((far - iTime * speed) / wavelength * 6.2831853) * amplitude * exp(-far * decay / length(iResolution.xy));
  fragColor = texture(iChannel0, (fragCoord + d / max(far, 0.0001) * wave) / iResolution.xy);
}
`;
export interface RippleOptions {
  center?: Animatable<Vec2>;         // Default [0.5, 0.5]
  amplitude?: Animatable<number>;    // how far the picture is pushed, in units. Animate it to 0 to calm the water. Default 8
  wavelength?: Animatable<number>;   // units from crest to crest. Default 80
  speed?: Animatable<number>;        // units a second, outwards. Default 160
  decay?: Animatable<number>;        // how fast the waves die with distance, 0 for never. Default 2
}
// Rings spreading from a point, as on water
export function ripple({ center = [0.5, 0.5], amplitude = 8, wavelength = 80, speed = 160, decay = 2 }: RippleOptions = {}): Effect {
  return made(RIPPLE, { center: point(center), amplitude: px(amplitude), wavelength: px(wavelength), speed: px(speed), decay }, amplitude, 'ripple');
}

const HALFTONE = `
uniform float size;
uniform float angle;
uniform vec3 ink;
uniform float inked;
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  float c = cos(angle), s = sin(angle);
  mat2 turn = mat2(c, -s, s, c);
  vec2 p = turn * fragCoord / size, home = floor(p) + 0.5;
  vec4 seen = texture(iChannel0, (transpose(turn) * home) * size / iResolution.xy);
  // in colour: a dot of the cell's own hue, as big as it is bright. In ink: one colour, as big as the cell is dark
  float value = max(seen.r, max(seen.g, seen.b));
  float amount = mix(value, seen.a - dot(seen.rgb, vec3(0.2126, 0.7152, 0.0722)), inked);
  vec3 color = mix(value > 0.0 ? seen.rgb / value : vec3(0.0), ink, inked);
  float radius = 0.62 * sqrt(clamp(amount, 0.0, 1.0)), edge = 1.0 / size;
  float cover = 1.0 - smoothstep(radius - edge, radius + edge, length(p - home));
  fragColor = vec4(color * cover, cover);
}
`;
export interface HalftoneOptions {
  size?: Animatable<number>;     // units from one dot to the next. Default 10
  angle?: Animatable<number>;    // of the rows of dots, in degrees. Default 30
  ink?: Animatable<string>;      // one colour for every dot, sized by how dark the picture is (print). Default: each dot its own colour, sized by brightness
}
// The picture as a grid of dots, as in print. Transparent between the dots.
export function halftone({ size = 10, angle = 30, ink }: HalftoneOptions = {}): Effect {
  return made(HALFTONE, { size: px(size), angle: clockwise(angle), ink: ink ?? '#000000', inked: ink === undefined ? 0 : 1 }, 0, 'halftone');
}

const KALEIDOSCOPE = `
uniform float sides;
uniform float turn;
uniform vec2 center;
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 d = fragCoord - center;
  float wedge = 3.14159265 / max(sides, 1.0);
  // (mirrors turned by turn, radians anticlockwise as the shader sees it, over a picture that stays still)
  float a = abs(mod(atan(d.y, d.x) - turn, 2.0 * wedge) - wedge) + turn;
  vec2 at = (center + length(d) * vec2(cos(a), sin(a))) / iResolution.xy;
  // (past the picture's edges it is mirrored back in)
  fragColor = texture(iChannel0, abs(mod(at + 1.0, 2.0) - 1.0));
}
`;
export interface KaleidoscopeOptions {
  sides?: Animatable<number>;    // how many mirrored wedges, in pairs. Default 6
  angle?: Animatable<number>;    // turns the mirrors, in degrees: animate it. Default 0
  center?: Animatable<Vec2>;     // Default [0.5, 0.5]
}
// The picture seen through mirrors set in a ring
export function kaleidoscope({ sides = 6, angle = 0, center = [0.5, 0.5] }: KaleidoscopeOptions = {}): Effect {
  return made(KALEIDOSCOPE, { sides, turn: clockwise(angle), center: point(center) }, 0, 'kaleidoscope');
}

const BULGE = `
uniform vec2 center;
uniform float radius;
uniform float strength;
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 d = fragCoord - center;
  float r = length(d) / max(radius, 0.0001);
  float keep = r < 1.0 ? 1.0 - strength * (1.0 - r) * (1.0 - r) : 1.0;
  fragColor = texture(iChannel0, (center + d * keep) / iResolution.xy);
}
`;
export interface BulgeOptions {
  center?: Animatable<Vec2>;         // Default [0.5, 0.5]
  radius?: Animatable<number>;       // of the lens, in units. Default 200
  strength?: Animatable<number>;     // 0 none; towards 1 magnifies the middle; below 0 pinches it. Default 0.5
}
// A lens laid on the picture: what is under it swells (or, with a negative strength, shrinks)
export function bulge({ center = [0.5, 0.5], radius = 200, strength = 0.5 }: BulgeOptions = {}): Effect {
  return made(BULGE, { center: point(center), radius: px(radius), strength }, 0, 'bulge');
}

const DISPLACE = `
uniform float amount;
uniform float scale;
uniform float speed;
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 p = fragCoord / iDensity / 100.0 * scale;
  float t = iTime * speed;
  vec2 push = vec2(fbm(p + vec2(t, 0.0)), fbm(p + vec2(7.3, t + 2.1))) - 0.48;
  fragColor = texture(iChannel0, (fragCoord + push * 2.0 * amount) / iResolution.xy);
}
`;
export interface DisplaceOptions {
  amount?: Animatable<number>;   // how far the picture is pushed about, in units. Default 12
  scale?: Animatable<number>;    // 1 is swirls about 100 units across; more is finer. Default 1
  speed?: Animatable<number>;    // Default 0.4
}
// The picture seen through moving heat, or water, or old glass
export function displace({ amount = 12, scale = 1, speed = 0.4 }: DisplaceOptions = {}): Effect {
  return made(DISPLACE, { amount: px(amount), scale, speed }, amount, 'displace');
}

// ---- transitions (written the gl-transitions way: transition(uv), progress, getFromColor, getToColor) ----
const DISSOLVE = `
uniform float scale; // = 6.0
uniform float softness; // = 0.08
uniform vec3 edge; // = vec3(1.0)
uniform float glow; // = 0.6
vec4 transition(vec2 uv) {
  float n = smoothstep(0.15, 0.85, fbm(vec2(uv.x * ratio, uv.y) * scale));
  float at = progress * (1.0 + 2.0 * softness) - softness;
  float old = smoothstep(at - softness, at + softness, n);
  vec4 color = mix(getToColor(uv), getFromColor(uv), old);
  // (a lit rim where the one is giving way to the other)
  color.rgb += edge * glow * (1.0 - abs(2.0 * old - 1.0)) * step(0.001, progress) * step(progress, 0.999);
  return color;
}
`;
export interface NoiseDissolveOptions extends TransitionOptions {
  scale?: number;        // how fine the pattern is. Default 6
  softness?: number;     // of the boundary, 0 to about 0.3. Default 0.08
  edge?: string;         // the colour of the rim where the pictures meet. Default '#ffffff'
  glow?: number;         // how bright that rim is, 0 for none. Default 0.6
}
// The first clip eaten away in patches, with a lit rim where the second shows through
export function noiseDissolve({ scale = 6, softness = 0.08, edge = '#ffffff', glow = 0.6, duration = 0.9, ease }: NoiseDissolveOptions = {}): Transition {
  return shaderTransition(DISSOLVE, { name: 'noise dissolve', common: NOISE, duration, ease, uniforms: { scale, softness, edge, glow } });
}

const LIQUID = `
uniform float strength; // = 0.25
uniform float scale; // = 3.0
vec4 transition(vec2 uv) {
  vec2 p = vec2(uv.x * ratio, uv.y) * scale;
  vec2 push = vec2(fbm(p + 1.7), fbm(p + 8.3)) - 0.48;
  float e = smoothstep(0.0, 1.0, progress);
  return mix(getFromColor(uv + push * strength * e * 2.0), getToColor(uv - push * strength * (1.0 - e) * 2.0), e);
}
`;
export interface LiquidOptions extends TransitionOptions {
  strength?: number;     // how far the pictures run, as a fraction of the frame. Default 0.25
  scale?: number;        // how fine the swirls are. Default 3
}
// The first clip runs like wet paint into the second
export function liquid({ strength = 0.25, scale = 3, duration = 0.9, ease }: LiquidOptions = {}): Transition {
  return shaderTransition(LIQUID, { name: 'liquid', common: NOISE, duration, ease, uniforms: { strength, scale } });
}

const GLITCH_CUT = `
uniform float strength; // = 0.6
vec4 transition(vec2 uv) {
  float heat = 1.0 - abs(2.0 * progress - 1.0);
  float tick = floor(progress * 14.0);
  float band = floor(uv.y * mix(8.0, 30.0, hash21(vec2(tick, 2.0))));
  float pick = hash21(vec2(band, tick));
  vec2 at = vec2(fract(uv.x + (hash21(vec2(band + 5.0, tick)) - 0.5) * strength * heat * step(0.4, pick)), uv.y);
  // (each band goes over to the second clip at a moment of its own)
  float over = step(pick * 0.6 + 0.2, progress);
  vec2 apart = vec2(0.012 * strength * heat, 0.0);
  vec4 r = mix(getFromColor(at + apart), getToColor(at + apart), over);
  vec4 g = mix(getFromColor(at), getToColor(at), over);
  vec4 b = mix(getFromColor(at - apart), getToColor(at - apart), over);
  return vec4(r.r, g.g, b.b, g.a);
}
`;
export interface GlitchCutOptions extends TransitionOptions {
  strength?: number;     // how far the rows slip and the colours part. Default 0.6
}
// A cut through a burst of interference: rows slip, colours part, and band by band it is the second clip
export function glitchCut({ strength = 0.6, duration = 0.5, ease }: GlitchCutOptions = {}): Transition {
  return shaderTransition(GLITCH_CUT, { name: 'glitch cut', common: NOISE, duration, ease, uniforms: { strength } });
}

const MOSAIC = `
uniform float blocks; // = 24.0
vec4 transition(vec2 uv) {
  float heat = 1.0 - abs(2.0 * progress - 1.0);
  float side = heat / max(blocks, 1.0);
  vec2 cell = vec2(side, side * ratio);
  vec2 at = side > 0.0 ? (floor(uv / cell) + 0.5) * cell : uv;
  return mix(getFromColor(at), getToColor(at), smoothstep(0.3, 0.7, progress));
}
`;
export interface MosaicOptions extends TransitionOptions {
  blocks?: number;       // squares across the frame when they are largest. Default 24
}
// The first clip breaks into larger and larger squares, which resolve into the second
export function mosaic({ blocks = 24, duration = 0.8, ease }: MosaicOptions = {}): Transition {
  return shaderTransition(MOSAIC, { name: 'mosaic', duration, ease, uniforms: { blocks } });
}

// The code of every shader the module comes with, to read or to start your own from. `noise` (value noise, for
// any dialect) and `gradientNoise` (three-dimensional gradient noise and integer hashes, for Shadertoy code) go
// in `common`; `burn` needs `noise` before it.
export const glsl = {
  noise: NOISE, flowGradient: FLOW, silk: SILK, lightRays: RAYS, starfield: STARS,
  chromaticAberration: ABERRATION, crt: CRT, glitch: GLITCH, ripple: RIPPLE, halftone: HALFTONE, kaleidoscope: KALEIDOSCOPE, bulge: BULGE, displace: DISPLACE,
  noiseDissolve: DISSOLVE, liquid: LIQUID, glitchCut: GLITCH_CUT, mosaic: MOSAIC,
  ...generatorsGlsl, ...effectsGlsl, ...transitionsGlsl
};
