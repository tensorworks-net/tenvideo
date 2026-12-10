// Ready-made effects drawn by shaders: blurs that need many samples a pixel, distortions, wrapping a layer
// onto a shape, looks (thermal, night vision, edges), and effects on a layer's outline (shine, rough edges).
// Each goes wherever an effect goes: a layer's `effects`, adjustment([…]), masked([…], mask).
//
//   layer(photo, { effects: [lensBlur({ radius: 12, blades: 6 })] })
//   adjustment([tiltShift({ focus: 80, angle: 0 })])
//   layer(logo, { effects: [shine({ every: 3 })] })
//   layer(globe, { effects: [sphere({ spin: time => time * 40 })] })
//
// They work in colour multiplied by alpha, so a layer's transparent edges stay clean. Lengths are in units,
// points are fractions of the layer's box, angles are degrees clockwise.
import { resolve, type Animatable, type Effect, type Vec2 } from '@tensorworks-net/tenvideo';
import type { ShaderInfo, UniformInput } from '../program.ts';
import { shaderEffect } from '../shader.ts';
import { clockwise, COLOR, GRADIENT, made, NOISE, paletteOf, PALETTE, point, px, seedOf } from './shared.ts';

// the number of samples for a disc of `radius` pixels: enough to leave no gaps, within a budget
const SAMPLES = `
int samplesFor(float radius, float quality) { return int(clamp(radius * radius * 0.9 * quality, 12.0, 400.0)); }
`;
// a length that defaults to a share of the box's shorter side
const share = (value: Animatable<number> | undefined, part: number): UniformInput => (time, info: ShaderInfo) =>
  value === undefined ? Math.min(info.size.width, info.size.height) * part * info.density : resolve(value, time, info) * info.density;

// An effect that reads a half-size copy of the layer (iChannel0) as well as the layer itself (iChannel1)
const halved = (code: string, uniforms: Record<string, UniformInput>, padding: Animatable<number>, name: string): Effect =>
  shaderEffect(code, { name, common: NOISE, premultiplied: true, padding, uniforms, channels: ['A', 'input'], buffers: { A: { code: HALF, channels: ['input'], scale: 0.5 } } });

// ---- blurs ----
// A copy of the picture at half its size, for the blurs to gather from: a quarter of the samples
export const HALF = `
void mainImage(out vec4 fragColor, in vec2 fragCoord) { fragColor = texture(iChannel0, fragCoord / iResolution.xy); }
`;
// The sunflower spiral the blurs sample on, without trigonometry (software renderers are slow at it): the
// direction is turned by the golden angle from one sample to the next
const SPIRAL = `
const vec2 GOLDEN_TURN = vec2(-0.73736887, 0.67549029);
const vec2 GOLDEN_START = vec2(0.36235775, 0.93203909);
vec2 nextWay(vec2 w) { return vec2(w.x * GOLDEN_TURN.x - w.y * GOLDEN_TURN.y, w.x * GOLDEN_TURN.y + w.y * GOLDEN_TURN.x); }
`;
// lensBlur's half-size copies: in A each 2×2 block's colours weighed by how bright they are, in B the weights,
// so that a small bright point is not averaged away before it can bloom
const BOKEH_HALF = (what: string) => `
uniform float highlights;
uniform float threshold;
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  ivec2 at = ivec2(fragCoord) * 2, last = textureSize(iChannel0, 0) - 1;
  vec4 sum = vec4(0.0);
  float total = 0.0;
  for (int i = 0; i < 4; i++) {
    vec4 c = texelFetch(iChannel0, min(at + ivec2(i & 1, i >> 1), last), 0);
    float over = max(max(c.r, max(c.g, c.b)) - threshold, 0.0) / max(1.0 - threshold, 0.001), w = 1.0 + highlights * 60.0 * over * over;
    sum += c * w;
    total += w;
  }
  fragColor = ${what};
}
`;
export const BOKEH_LIGHT = BOKEH_HALF('sum / 4.0'), BOKEH_WEIGHT = BOKEH_HALF('vec4(total / 4.0)');
export const LENS_BLUR = `
uniform float radius;
uniform int blades;
uniform float rotation;
uniform float highlights;
uniform float threshold;
uniform float quality;
${SAMPLES}${SPIRAL}
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 res = iResolution.xy;
  if (radius < 0.5) { fragColor = texture(iChannel1, fragCoord / res); return; }
  // (from the half-size copy once the blur is large enough that the difference cannot be seen)
  bool half_ = radius >= 3.0;
  int n = samplesFor(half_ ? radius * 0.5 : radius, quality);
  float side = 6.2831853 / float(max(blades, 3)), edge = cos(0.5 * side);
  vec4 sum = vec4(0.0);
  float total = 0.0;
  vec2 way = GOLDEN_START;
  for (int i = 0; i < 400; i++) {
    if (i >= n) break;
    float k = float(i) + 0.5, reach = sqrt(k / float(n)) * radius;
    // the aperture's edge at this angle, for a polygon: cos(side / 2) / cos(x), with cos(x) by its series
    if (blades >= 3) {
      float x = mod(k * 2.39996323 - rotation, side) - 0.5 * side, x2 = x * x;
      reach *= edge / (1.0 - x2 * (0.5 - x2 * (0.041666667 - x2 * 0.0013888889)));
    }
    vec2 at = (fragCoord + way * reach) / res;
    if (half_) { sum += texture(iChannel0, at); total += texture(iChannel2, at).r; }
    else {
      // bright points count for more, so that they open into discs of light as they do through a lens
      vec4 c = texture(iChannel1, at);
      float over = max(max(c.r, max(c.g, c.b)) - threshold, 0.0) / max(1.0 - threshold, 0.001), w = 1.0 + highlights * 60.0 * over * over;
      sum += c * w;
      total += w;
    }
    way = nextWay(way);
  }
  fragColor = sum / total;
}
`;
export interface LensBlurOptions {
  radius?: Animatable<number>;       // of the blur, in units. Default 10
  blades?: number;                   // the aperture's sides: 0 for round, 5 to 8 for a camera's. Default 0
  rotation?: Animatable<number>;     // of the aperture, in degrees. Default 0
  highlights?: Animatable<number>;   // how much bright points bloom into discs, 0 for none. Default 1
  threshold?: Animatable<number>;    // how bright a point must be to bloom, 0 to 1. Default 0.75
  quality?: number;                  // samples, against the default 1: lower is faster and grainier. Default 1
}
// A blur through a camera's lens out of focus: bright points open into discs (or the aperture's polygon)
// instead of fading away
export function lensBlur({ radius = 10, blades = 0, rotation = 0, highlights = 1, threshold = 0.75, quality = 1 }: LensBlurOptions = {}): Effect {
  return shaderEffect(LENS_BLUR, {
    name: 'lens blur', common: NOISE, premultiplied: true, padding: radius, channels: ['A', 'input', 'B'],
    buffers: { A: { code: BOKEH_LIGHT, channels: ['input'], scale: 0.5 }, B: { code: BOKEH_WEIGHT, channels: ['input'], scale: 0.5 } },
    uniforms: { radius: px(radius), blades: Math.round(blades), rotation: clockwise(rotation), highlights, threshold, quality }
  });
}

export const FOCUS_BLUR = `
uniform int shape;
uniform vec2 center;
uniform vec2 toward;
uniform float angle;
uniform float focus;
uniform float falloff;
uniform float radius;
uniform float saturation;
uniform float quality;
${SAMPLES}${SPIRAL}
// how blurred the picture is at p, in pixels
float blurAt(vec2 p) {
  vec2 d = p - center;
  if (shape == 2) {
    // from none at center to all of it at toward
    vec2 line = toward - center;
    return radius * smoothstep(0.0, 1.0, clamp(dot(d, line) / max(dot(line, line), 1.0), 0.0, 1.0));
  }
  float far = shape == 0 ? abs(dot(d, vec2(-sin(angle), cos(angle)))) : length(d);
  return radius * smoothstep(0.0, 1.0, clamp((far - focus) / max(falloff, 1.0), 0.0, 1.0));
}
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  float r = blurAt(fragCoord);
  vec2 res = iResolution.xy;
  vec4 c;
  if (r < 0.5) c = texture(iChannel1, fragCoord / res);
  else {
    bool half_ = r >= 3.0;
    int n = samplesFor(half_ ? r * 0.5 : r, quality);
    c = vec4(0.0);
    vec2 way = GOLDEN_START;
    for (int i = 0; i < 400; i++) {
      if (i >= n) break;
      vec2 at = (fragCoord + way * sqrt((float(i) + 0.5) / float(n)) * r) / res;
      c += half_ ? texture(iChannel0, at) : texture(iChannel1, at);
      way = nextWay(way);
    }
    c /= float(n);
  }
  float grey = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
  fragColor = vec4(max(mix(vec3(grey), c.rgb, saturation), 0.0), c.a);
}
`;
export interface TiltShiftOptions {
  shape?: 'band' | 'circle';         // what stays sharp: a band across the picture, or a circle. Default 'band'
  center?: Animatable<Vec2>;         // the middle of the sharp part, as fractions of the box. Default [0.5, 0.55]
  angle?: Animatable<number>;        // the band's tilt, in degrees; 0 is level. Default 0
  focus?: Animatable<number>;        // how far the sharp part reaches from its middle, in units. Default: a tenth of the box's shorter side
  falloff?: Animatable<number>;      // how far beyond that the blur takes to reach its full strength, in units. Default: a third of the shorter side
  radius?: Animatable<number>;       // the full blur, in units. Default 12
  saturation?: Animatable<number>;   // colour, against the picture's 1: a little more makes a scene look like a model. Default 1.25
  quality?: number;                  // samples, against the default 1. Default 1
}
// Sharp in a band (or a circle) and blurred away from it, as through a tilted lens: a real scene looks like a model
export function tiltShift({ shape = 'band', center = [0.5, 0.55], angle = 0, focus, falloff, radius = 12, saturation = 1.25, quality = 1 }: TiltShiftOptions = {}): Effect {
  return halved(FOCUS_BLUR, {
    shape: shape === 'circle' ? 1 : 0, center: point(center), toward: [0, 0], angle: clockwise(angle), focus: share(focus, 0.1), falloff: share(falloff, 1 / 3),
    radius: px(radius), saturation, quality
  }, radius, 'tilt shift');
}
export interface ProgressiveBlurOptions {
  from?: Animatable<Vec2>;           // where it is sharp, as fractions of the box. Default [0.5, 0.4]
  to?: Animatable<Vec2>;             // where the blur is at its full strength; beyond, it stays so. Default [0.5, 1]
  radius?: Animatable<number>;       // the full blur, in units. Default 16
  quality?: number;                  // Default 1
}
// A blur that grows from nothing at one point to its full strength at another: behind text at the bottom of
// a picture, or a frosted edge
export function progressiveBlur({ from = [0.5, 0.4], to = [0.5, 1], radius = 16, quality = 1 }: ProgressiveBlurOptions = {}): Effect {
  return halved(FOCUS_BLUR, { shape: 2, center: point(from), toward: point(to), angle: 0, focus: 0, falloff: 1, radius: px(radius), saturation: 1, quality }, radius, 'progressive blur');
}

// ---- distortions ----
export const WAVE_WARP = `
uniform float amplitude;
uniform float wavelength;
uniform float angle;
uniform float phase;
uniform int shape;
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 way = vec2(cos(angle), sin(angle)), across = vec2(-way.y, way.x);
  float x = dot(fragCoord, way) / wavelength * 6.2831853 - phase;
  // sine; a triangle; a square with its corners rounded by a pixel or so; a sawtooth, likewise
  float w = shape == 0 ? sin(x) : shape == 1 ? asin(sin(x)) / 1.5707963 : shape == 2 ? clamp(sin(x) * 6.0, -1.0, 1.0) : 1.0 - 2.0 * fract(x / 6.2831853);
  fragColor = texture(iChannel0, (fragCoord + across * w * amplitude) / iResolution.xy);
}
`;
export interface WaveWarpOptions {
  amplitude?: Animatable<number>;    // how far the picture is pushed, in units. Default 12
  wavelength?: Animatable<number>;   // units from crest to crest. Default 160
  angle?: Animatable<number>;        // the way the waves travel, in degrees: 0 is to the right. Default 0
  speed?: Animatable<number>;        // crests a second; 0 holds them still. Default 1
  shape?: 'sine' | 'triangle' | 'square' | 'sawtooth';   // Default 'sine'
}
// Waves running through the picture, as a flag in the wind or a reflection in water
export function waveWarp({ amplitude = 12, wavelength = 160, angle = 0, speed = 1, shape = 'sine' }: WaveWarpOptions = {}): Effect {
  return made(WAVE_WARP, {
    amplitude: px(amplitude), wavelength: px(wavelength), angle: clockwise(angle), shape: ['sine', 'triangle', 'square', 'sawtooth'].indexOf(shape),
    phase: (time, info) => time * resolve(speed, time, info) * Math.PI * 2
  }, amplitude, 'wave warp');
}

export const FISHEYE = `
uniform float amount;
uniform vec2 center;
uniform float fill;
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  // distances as fractions of the half diagonal, so the corners are at about 1 whatever the shape
  float unit = 0.5 * length(iResolution.xy);
  vec2 d = (fragCoord - center) / unit;
  float k = amount, r2 = dot(d, d);
  // filled: shrunk by what the farthest corner grows by, so the edges stay covered
  vec2 corner = max(abs(center), abs(iResolution.xy - center)) / unit;
  float grow = 1.0 + k * dot(corner, corner);
  float scale = (1.0 + k * r2) / mix(1.0, max(grow, 0.0001), fill * step(0.0, k));
  vec2 uv = (center + d * scale * unit) / iResolution.xy;
  float inside = step(0.0, uv.x) * step(uv.x, 1.0) * step(0.0, uv.y) * step(uv.y, 1.0);
  fragColor = texture(iChannel0, uv) * inside;
}
`;
export interface FisheyeOptions {
  amount?: Animatable<number>;       // above 0 bows the picture out, as a wide lens; below 0 pinches it in. Default 0.4
  center?: Animatable<Vec2>;         // Default [0.5, 0.5]
  fill?: boolean;                    // scale it up so that the bowed picture still covers its box. Default true
}
// The picture through a wide lens (barrel distortion), or the opposite (pincushion)
export function fisheye({ amount = 0.4, center = [0.5, 0.5], fill = true }: FisheyeOptions = {}): Effect {
  return made(FISHEYE, { amount, center: point(center), fill: fill ? 1 : 0 }, 0, 'fisheye');
}

export const SPHERE = `
uniform vec2 center;
uniform float radius;
uniform float spin;
uniform float tilt;
uniform float light;
uniform vec3 sun;
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 d = (fragCoord - center) / radius;
  float r = length(d);
  if (r > 1.0 + 1.5 / radius) { fragColor = vec4(0.0); return; }
  vec3 n = vec3(d, sqrt(max(0.0, 1.0 - r * r)));
  // tipped towards or away from the viewer, then turned about its own axis
  vec3 q = vec3(n.x, n.y * cos(tilt) - n.z * sin(tilt), n.y * sin(tilt) + n.z * cos(tilt));
  float longitude = atan(q.x, q.z) + spin, latitude = asin(clamp(q.y, -1.0, 1.0));
  vec4 c = texture(iChannel0, vec2(fract(longitude / 6.2831853 + 0.5), latitude / 3.14159265 + 0.5));
  // lit from one side, with a highlight
  float diffuse = max(dot(n, sun), 0.0), shine = pow(max(dot(reflect(-sun, n), vec3(0.0, 0.0, 1.0)), 0.0), 24.0);
  c.rgb = c.rgb * mix(1.0, 0.2 + 0.9 * diffuse, light) + c.a * light * 0.35 * shine;
  fragColor = c * clamp((1.0 - r) * radius + 0.5, 0.0, 1.0);
}
`;
export interface SphereOptions {
  center?: Animatable<Vec2>;         // Default [0.5, 0.5]
  radius?: Animatable<number>;       // in units. Default: half the box's shorter side
  spin?: Animatable<number>;         // how far it has turned about its axis, in degrees: animate it. Default 0
  tilt?: Animatable<number>;         // tips the top towards the viewer, in degrees. Default 15
  light?: Animatable<number>;        // how much it is shaded, 0 flat to 1. Default 0.8
  lightAngle?: Animatable<number>;   // where the light comes from, in degrees clockwise from straight above. Default -45
}
// The layer wrapped round a ball: its width goes once round the middle, its height from pole to pole. A map
// turns into a globe.
export function sphere({ center = [0.5, 0.5], radius, spin = 0, tilt = 15, light = 0.8, lightAngle = -45 }: SphereOptions = {}): Effect {
  return made(SPHERE, {
    center: point(center), radius: share(radius, 0.5), spin: (time, info) => (resolve(spin, time, info) * Math.PI) / 180, tilt: (time, info) => (resolve(tilt, time, info) * Math.PI) / 180, light,
    sun: (time, info) => { const a = (resolve(lightAngle, time, info) * Math.PI) / 180; return [Math.sin(a) * 0.6, Math.cos(a) * 0.6, 0.53]; }
  }, 0, 'sphere');
}

export const CYLINDER = `
uniform vec2 center;
uniform float radius;
uniform float spin;
uniform float light;
uniform float back;
uniform float perspective;
// the picture at angle a round the cylinder (0 facing the viewer); nearer parts look a little taller
vec4 side(float a, float y) {
  float u = 0.5 + radius * (mod(a + spin + 3.14159265, 6.2831853) - 3.14159265) / iResolution.x;
  float v = 0.5 + (y - 0.5) / (1.0 + perspective * cos(a));
  return texture(iChannel0, vec2(u, v)) * step(0.0, u) * step(u, 1.0) * step(0.0, v) * step(v, 1.0);
}
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  float x = (fragCoord.x - center.x) / radius, y = fragCoord.y / iResolution.y;
  if (abs(x) > 1.0) { fragColor = vec4(0.0); return; }
  float a = asin(x);
  // lit from the front and a little to the left, with a highlight running down it
  vec3 n = vec3(x, 0.0, sqrt(1.0 - x * x)), sun = normalize(vec3(-0.35, 0.0, 1.0));
  float lit = mix(1.0, 0.15 + 0.95 * max(dot(n, sun), 0.0), light), gleam = light * 0.3 * pow(max(dot(reflect(-sun, n), vec3(0.0, 0.0, 1.0)), 0.0), 18.0);
  vec4 near = side(a, y);
  near.rgb = near.rgb * lit + near.a * gleam;
  // where the near side is clear, the far side seen through it: from behind, so mirrored, and in shadow
  vec4 far = side(3.14159265 - a, y) * back;
  far.rgb *= mix(1.0, 0.35, light);
  fragColor = near + far * (1.0 - near.a);
}
`;
export interface CylinderOptions {
  center?: Animatable<Vec2>;         // its axis, as fractions of the box (only the left to right counts). Default [0.5, 0.5]
  radius?: Animatable<number>;       // in units. Default: the box's width over pi, so the layer covers the near half
  spin?: Animatable<number>;         // how far it has turned, in degrees: animate it. Default 0
  light?: Animatable<number>;        // how much it is shaded, 0 flat to 1. Default 0.7
  back?: Animatable<number>;         // how much of the far side shows through where the layer is clear, 0 to 1. Default 0.6
  perspective?: Animatable<number>;  // how much taller the near side looks than the far, 0 for none. Default 0.12
}
// The layer wrapped round an upright cylinder, as a label on a can, and turning
export function cylinder({ center = [0.5, 0.5], radius, spin = 0, light = 0.7, back = 0.6, perspective = 0.12 }: CylinderOptions = {}): Effect {
  return made(CYLINDER, {
    center: point(center), spin: (time, info) => (resolve(spin, time, info) * Math.PI) / 180, light, back, perspective,
    radius: (time, info) => (radius === undefined ? info.size.width / Math.PI : resolve(radius, time, info)) * info.density
  }, 0, 'cylinder');
}

export const MAGNIFY = `
uniform vec2 center;
uniform float radius;
uniform float zoom;
uniform float border;
uniform vec4 rim;
uniform float shadow;
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 d = fragCoord - center;
  float r = length(d);
  vec4 under = texture(iChannel0, fragCoord / iResolution.xy);
  // under the glass: the picture larger, a little more so towards its edge, as through a real lens
  float bend = 1.0 + 0.15 * clamp(zoom - 1.0, 0.0, 1.0) * (r / radius) * (r / radius);
  vec4 seen = texture(iChannel0, (center + d / (zoom * bend)) / iResolution.xy);
  vec4 frame = vec4(rim.rgb * rim.a, rim.a);
  float glass = clamp(radius - r + 0.5, 0.0, 1.0), ring = clamp(radius + border - r + 0.5, 0.0, 1.0);
  // a soft shadow round the outside of the ring
  float dark = shadow * exp(-max(r - radius - border, 0.0) / max(radius * 0.08, 1.0)) * (1.0 - ring);
  vec4 outside = under * (1.0 - dark) + vec4(0.0, 0.0, 0.0, dark) * (1.0 - under.a);
  fragColor = mix(mix(outside, frame, ring), seen, glass);
}
`;
export interface MagnifyOptions {
  center?: Animatable<Vec2>;         // Default [0.5, 0.5]
  radius?: Animatable<number>;       // of the glass, in units. Default 120
  zoom?: Animatable<number>;         // how much larger things look through it. Default 2
  border?: Animatable<number>;       // the ring round it, in units; 0 for none. Default 6
  color?: Animatable<string>;        // of the ring. Default '#ffffff'
  shadow?: Animatable<number>;       // under the ring, 0 to 1. Default 0.35
}
// A magnifying glass over the picture
export function magnify({ center = [0.5, 0.5], radius = 120, zoom = 2, border = 6, color = '#ffffff', shadow = 0.35 }: MagnifyOptions = {}): Effect {
  return made(MAGNIFY, { center: point(center), radius: px(radius), zoom, border: px(border), rim: color, shadow }, 0, 'magnify');
}

// ---- looks ----
export const EMBOSS = `
uniform float angle;
uniform float depth;
uniform float strength;
uniform float color;
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 at = fragCoord / iResolution.xy, step_ = vec2(cos(angle), sin(angle)) * depth / iResolution.xy;
  vec4 c = texture(iChannel0, at), lit = texture(iChannel0, at + step_), shaded = texture(iChannel0, at - step_);
  // brighter where the picture rises towards the light, darker where it falls away
  float relief = (luma(lit.rgb) + lit.a * 0.5 - luma(shaded.rgb) - shaded.a * 0.5) * strength;
  vec3 grey = vec3(0.5 + relief) * c.a, kept = clamp(c.rgb + relief * c.a, 0.0, c.a);
  fragColor = vec4(mix(grey, kept, color), c.a);
}
`;
export interface EmbossOptions {
  angle?: Animatable<number>;        // where the light comes from, in degrees clockwise from the right. Default -45 (top right)
  depth?: Animatable<number>;        // how far apart the samples are, in units: larger is a deeper relief. Default 2
  strength?: Animatable<number>;     // Default 2
  color?: Animatable<number>;        // 0 a grey relief, 1 the picture's own colours with the relief on them. Default 0
}
// The picture pressed into metal or paper: lit on one side of every edge and shaded on the other
export function emboss({ angle = -45, depth = 2, strength = 2, color = 0 }: EmbossOptions = {}): Effect {
  return made(EMBOSS, { angle: clockwise(angle), depth: px(depth), strength, color }, 0, 'emboss', COLOR);
}

export const EDGES = `
uniform vec4 line;
uniform float own;
uniform vec4 background;
uniform float keep;
uniform float width;
uniform float threshold;
uniform float softness;
float level(vec2 o) { vec4 c = texture(iChannel0, (gl_FragCoord.xy + o * width) / iResolution.xy); return luma(c.rgb) + c.a * 0.25; }
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  // how steeply the brightness changes here, across and down (Sobel's weights)
  float tl = level(vec2(-1, 1)), t = level(vec2(0, 1)), tr = level(vec2(1, 1)), l = level(vec2(-1, 0)), r = level(vec2(1, 0)), bl = level(vec2(-1, -1)), b = level(vec2(0, -1)), br = level(vec2(1, -1));
  float gx = tr + 2.0 * r + br - tl - 2.0 * l - bl, gy = tl + 2.0 * t + tr - bl - 2.0 * b - br;
  float edge = smoothstep(threshold, threshold + softness, length(vec2(gx, gy)));
  vec4 c = texture(iChannel0, fragCoord / iResolution.xy);
  // the line in one colour, or in the picture's own colour at full brightness
  vec3 hue = c.a > 0.0 ? c.rgb / c.a : vec3(1.0);
  vec4 ink = mix(vec4(line.rgb * line.a, line.a), vec4(hue / max(max(hue.r, max(hue.g, hue.b)), 0.15), 1.0), own);
  vec4 base = mix(vec4(background.rgb * background.a, background.a), c, keep);
  fragColor = mix(base, ink, edge);
}
`;
export interface EdgeDetectOptions {
  color?: Animatable<string>;        // of the lines. Default: each in the picture's own colour, at full brightness
  background?: Animatable<string>;   // between them. Default 'transparent'
  keep?: Animatable<number>;         // how much of the picture stays under the lines, 0 to 1. Default 0
  width?: Animatable<number>;        // of the lines, in units. Default 1
  threshold?: Animatable<number>;    // how sharp an edge must be to be drawn, 0 to about 2. Default 0.15
  softness?: Animatable<number>;     // Default 0.25
}
// The picture's edges as lines: a drawing of it, or glowing outlines when the lines keep its colours
export function edgeDetect({ color, background = 'transparent', keep = 0, width = 1, threshold = 0.15, softness = 0.25 }: EdgeDetectOptions = {}): Effect {
  return made(EDGES, { line: color ?? '#ffffff', own: color === undefined ? 1 : 0, background, keep, width: px(width), threshold, softness }, 0, 'edge detect', COLOR);
}

// Buffer A of contourLines: the brightness, smoothed over a disc so that the lines follow shapes and not grain
// or 8-bit steps, at half size
export const CONTOUR_LEVEL = `
uniform float smoothing;
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy, step_ = smoothing / (iResolution.xy * 2.0);
  vec4 sum = texture(iChannel0, uv);
  for (int i = 0; i < 16; i++) {
    float k = float(i) + 0.5, a = k * 2.39996323;
    sum += texture(iChannel0, uv + vec2(cos(a), sin(a)) * sqrt(k / 16.0) * step_);
  }
  sum /= 17.0;
  fragColor = vec4(luma(sum.rgb), sum.a, 0.0, 1.0);
}
`;
export const CONTOURS = `
uniform float levels;
uniform float width;
uniform vec4 line;
uniform float own;
uniform vec4 background;
uniform float keep;
uniform float smoothing;
float level(vec2 p) { return texture(iChannel0, p / iResolution.xy).r * levels; }
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec4 c = texture(iChannel1, fragCoord / iResolution.xy);
  float v = level(fragCoord), h = max(smoothing * 0.5, 1.0);
  // a line wherever the brightness crosses a level, as wide on gentle slopes as on steep ones
  float slope = length(vec2(level(fragCoord + vec2(h, 0.0)) - level(fragCoord - vec2(h, 0.0)), level(fragCoord + vec2(0.0, h)) - level(fragCoord - vec2(0.0, h)))) / (2.0 * h);
  float f = abs(fract(v + 0.5) - 0.5) / max(slope, 0.00001);
  float on = 1.0 - smoothstep(width * 0.5 - 0.5, width * 0.5 + 0.5, f);
  vec3 hue = c.a > 0.0 ? c.rgb / c.a : vec3(1.0);
  vec4 ink = mix(vec4(line.rgb * line.a, line.a), vec4(hue / max(max(hue.r, max(hue.g, hue.b)), 0.15), 1.0), own);
  fragColor = mix(mix(vec4(background.rgb * background.a, background.a), c, keep), ink, on);
}
`;
export interface ContourLinesOptions {
  levels?: Animatable<number>;       // lines from black to white. Default 12
  width?: Animatable<number>;        // of a line, in pixels. Default 1.5
  color?: Animatable<string>;        // Default: each in the picture's own colour, at full brightness
  background?: Animatable<string>;   // Default '#000000'
  keep?: Animatable<number>;         // how much of the picture stays under the lines, 0 to 1. Default 0
  smoothing?: Animatable<number>;    // how much the picture is smoothed first, in units. Default 4
}
// Lines along which the picture is equally bright, as on a map of hills
export function contourLines({ levels = 12, width = 1.5, color, background = '#000000', keep = 0, smoothing = 4 }: ContourLinesOptions = {}): Effect {
  return shaderEffect(CONTOURS, {
    name: 'contour lines', common: COLOR, premultiplied: true, channels: ['A', 'input'], buffers: { A: { code: CONTOUR_LEVEL, channels: ['input'], scale: 0.5 } },
    uniforms: { levels, width, line: color ?? '#ffffff', own: color === undefined ? 1 : 0, background, keep, smoothing: px(smoothing) }
  });
}

export const THERMAL = `
uniform vec3 colors[8];
uniform int count;
uniform float contrast;
uniform float softness;
uniform float grain;
uniform float seed;
${PALETTE}
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 at = fragCoord / iResolution.xy;
  // a heat camera sees softly
  vec4 c = texture(iChannel0, at) * 0.36;
  for (int i = 0; i < 8; i++) {
    float a = float(i) * 0.785398;
    c += texture(iChannel0, at + vec2(cos(a), sin(a)) * softness / iResolution.xy) * 0.08;
  }
  float heat = c.a > 0.0 ? luma(c.rgb / c.a) : 0.0;
  heat = clamp((heat - 0.5) * contrast + 0.5, 0.0, 1.0);
  heat += (rand(ivec3(ivec2(fragCoord), int(iTime * 24.0)), uint(seed)) - 0.5) * grain;
  fragColor = vec4(palette(heat) * c.a, c.a);
}
`;
export interface ThermalOptions {
  colors?: string[];                 // from cold to hot, two to eight. Default: black, blue, purple, red, orange, yellow, white
  contrast?: Animatable<number>;     // Default 1.2
  softness?: Animatable<number>;     // blur, in units. Default 2
  grain?: Animatable<number>;        // sensor noise, 0 to about 0.1. Default 0.03
  seed?: number;
}
// The picture as a heat camera shows it: brightness as temperature, in false colour
export function thermal({ colors = ['#000008', '#1f1080', '#7a1fa2', '#d02f5a', '#f57b20', '#fbd23c', '#fffde8'], contrast = 1.2, softness = 2, grain = 0.03, seed = 0 }: ThermalOptions = {}): Effect {
  return made(THERMAL, { ...paletteOf(colors), contrast, softness: px(softness), grain, seed: seedOf(seed) }, 0, 'thermal', GRADIENT + COLOR);
}

export const NIGHT_VISION = `
uniform vec3 tint;
uniform float gain;
uniform float grain;
uniform float vignette;
uniform float lines;
uniform float seed;
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 at = fragCoord / iResolution.xy;
  vec4 c = texture(iChannel0, at);
  float l = c.a > 0.0 ? luma(c.rgb / c.a) : 0.0;
  // amplified light, with the tube's noise, which is worst in the dark
  l = 1.0 - exp(-l * gain);
  l += (rand(ivec3(ivec2(fragCoord / max(iDensity, 1.0)), int(iTime * 30.0)), uint(seed)) - 0.5) * grain * (1.4 - l);
  l *= 1.0 - lines * (0.5 + 0.5 * cos(fragCoord.y / max(iDensity, 1.0) * 3.14159265));
  // the round view of the goggles, dark at its rim
  vec2 d = (fragCoord - 0.5 * iResolution.xy) / (0.5 * min(iResolution.x, iResolution.y));
  l *= 1.0 - vignette * smoothstep(0.6, 1.5, length(d));
  vec3 color = mix(tint * l, vec3(1.0), smoothstep(0.75, 1.0, l) * 0.5);
  fragColor = vec4(clamp(color, 0.0, 1.0) * c.a, c.a);
}
`;
export interface NightVisionOptions {
  tint?: Animatable<string>;         // the tube's colour. Default '#4dff6a'
  gain?: Animatable<number>;         // how much the light is amplified. Default 2.5
  grain?: Animatable<number>;        // noise, 0 to 1. Default 0.25
  vignette?: Animatable<number>;     // the dark rim of the view, 0 to 1. Default 0.8
  lines?: Animatable<number>;        // faint scan lines, 0 to 1. Default 0.1
  seed?: number;
}
// The picture through night vision goggles: amplified, green, grainy, dark at the rim
export function nightVision({ tint = '#4dff6a', gain = 2.5, grain = 0.25, vignette = 0.8, lines = 0.1, seed = 0 }: NightVisionOptions = {}): Effect {
  return made(NIGHT_VISION, { tint, gain, grain, vignette, lines, seed: seedOf(seed) }, 0, 'night vision', GRADIENT + COLOR);
}

// ---- on a layer's shape ----
export const SHINE = `
uniform float progress;
uniform float angle;
uniform float width;
uniform vec3 color;
uniform float intensity;
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec4 c = texture(iChannel0, fragCoord / iResolution.xy);
  // a band of light, tilted, crossing the box from one side to the other as progress goes from 0 to 1
  vec2 across = vec2(cos(angle), sin(angle));
  float reach = 0.5 * (abs(across.x) * iResolution.x + abs(across.y) * iResolution.y) + width;
  float at = dot(fragCoord - 0.5 * iResolution.xy, across) - mix(-reach, reach, progress);
  float band = exp(-at * at / (width * width * 0.18));
  // only where the layer is: light on its shape, not round it
  fragColor = vec4(min(c.rgb + color * band * intensity * c.a, vec3(c.a)), c.a);
}
`;
export interface ShineOptions {
  // how far across the band is, 0 to 1 (outside that, it is off the layer). Default: across in `duration`
  // seconds, every `every` seconds, from `delay`
  progress?: Animatable<number>;
  duration?: number;                 // seconds a sweep takes. Default 0.8
  every?: number;                    // seconds from one sweep to the next; 0 for once. Default 0
  delay?: number;                    // seconds before the first. Default 0.2
  angle?: Animatable<number>;        // the band's tilt from upright, in degrees. Default 20
  width?: Animatable<number>;        // of the band, in units. Default 60
  color?: Animatable<string>;        // Default '#ffffff'
  intensity?: Animatable<number>;    // Default 0.7
}
// A band of light sweeping across a layer's shape, as across polished metal or glass: a logo catching the light
export function shine({ progress, duration = 0.8, every = 0, delay = 0.2, angle = 20, width = 60, color = '#ffffff', intensity = 0.7 }: ShineOptions = {}): Effect {
  return made(SHINE, {
    angle: (time, info) => (-resolve(angle, time, info) * Math.PI) / 180, width: px(width), color, intensity,
    progress: progress !== undefined ? (time, info) => resolve(progress, time, info) : time => {
      const since = time - delay;
      if (since < 0) return 0;
      return (every > 0 ? since % every : since) / Math.max(duration, 0.001);
    }
  }, 0, 'shine');
}

// Buffer A of roughenEdges, at half size: the push (red, green) and the bites (blue), each stored as 0.5 + v / 2
// so that they keep their sign in a buffer of bytes too
export const ROUGH_NOISE = `
uniform float scale;
uniform float evolution;
uniform float seed;
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  uint s = uint(seed);
  vec2 p = fragCoord * 2.0 / scale;
  vec2 push = vec2(fbm3(vec3(p, evolution), 4, 0.5, s), fbm3(vec3(p + 31.7, evolution), 4, 0.5, s));
  float bite = fbm3(vec3(p * 3.1, evolution * 1.7 + 9.0), 3, 0.55, s + 5u);
  fragColor = vec4(clamp(0.5 + 0.5 * vec3(push, bite), 0.0, 1.0), 1.0);
}
`;
export const ROUGH_EDGES = `
uniform float amount;
uniform float bite;
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 res = iResolution.xy;
  vec3 noise = texture(iChannel0, fragCoord / res).rgb * 2.0 - 1.0;
  // the edge pushed in and out by noise
  vec2 at = fragCoord + amount * noise.xy * 1.6;
  // the alpha nearby, softened, so that the noise below can eat into it near the edge and nowhere else
  vec4 soft = vec4(0.0);
  for (int i = 0; i < 8; i++) {
    float a = float(i) * 0.785398;
    soft += texture(iChannel1, (at + vec2(cos(a), sin(a)) * amount * 0.6) / res) * 0.1;
  }
  vec4 c = texture(iChannel1, at / res);
  soft += c * 0.2;
  float level = soft.a + noise.z * bite * 0.7;
  float edge = 0.5 / max(amount * 0.6, 1.0);
  float a = smoothstep(0.5 - edge, 0.5 + edge, level);
  vec3 color = c.a > 0.02 ? c.rgb / c.a : soft.rgb / max(soft.a, 0.0001);
  fragColor = vec4(color * a, a);
}
`;
export interface RoughenEdgesOptions {
  amount?: Animatable<number>;       // how far the edge is pushed in and out, in units. Default 6
  scale?: Animatable<number>;        // the size of its bumps, in units. Default 40
  bite?: Animatable<number>;         // small pieces eaten out of the edge, 0 to 1. Default 0.6
  speed?: Animatable<number>;        // how fast the edge changes shape; 0 holds it. Default 0
  seed?: number;
}
// Edges eaten away by noise, as torn paper, burnt card or a rough stamp
export function roughenEdges({ amount = 6, scale = 40, bite = 0.6, speed = 0, seed = 0 }: RoughenEdgesOptions = {}): Effect {
  return shaderEffect(ROUGH_EDGES, {
    name: 'roughen edges', common: GRADIENT, premultiplied: true, padding: amount, channels: ['A', 'input'],
    buffers: { A: { code: ROUGH_NOISE, scale: 0.5 } },
    uniforms: { amount: px(amount), scale: px(scale), bite, evolution: (time, info) => time * resolve(speed, time, info), seed: seedOf(seed) }
  });
}

export const SWITCH_OFF = `
uniform float progress;
uniform vec4 background;
uniform float glow;
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  float p = clamp(progress, 0.0, 1.0);
  // squashed to a line, then the line drawn in to a point, which fades; the picture going white as it shrinks
  vec2 squash = vec2(mix(1.0, 0.0, smoothstep(0.45, 0.85, p)), mix(1.0, 0.0, smoothstep(0.0, 0.5, p)));
  float white = smoothstep(0.1, 0.45, p), fade = 1.0 - smoothstep(0.82, 1.0, p);
  vec2 mid = 0.5 * iResolution.xy, d = fragCoord - mid, half_ = mid * squash;
  vec4 c = texture(iChannel0, (d / max(squash, vec2(0.0001)) + mid) / iResolution.xy) * step(abs(d.x), half_.x) * step(abs(d.y), half_.y);
  c.rgb = mix(c.rgb, vec3(c.a), white);
  // light round the line and the point, so that they show even when thinner than a pixel
  vec2 out_ = max(abs(d) - half_, 0.0);
  float light = white * exp(-dot(out_, out_) / max(glow * glow, 0.0001)) * step(0.0001, p) * (1.0 - smoothstep(0.85, 1.0, p));
  vec4 lit = c * fade + vec4(vec3(light), light) * (1.0 - c.a * fade);
  vec4 under = vec4(background.rgb * background.a, background.a) * step(0.0001, p);
  fragColor = lit + under * (1.0 - lit.a);
}
`;
export interface TvSwitchOffOptions {
  // how far it has gone, 0 to 1. Default: over the last `duration` seconds of the layer (or from `at`, if given)
  progress?: Animatable<number>;
  duration?: number;                 // seconds it takes. Default 0.6
  at?: number;                       // when it starts, in seconds from the layer's start. Default: in time to end with the layer
  background?: Animatable<string>;   // around the picture as it shrinks. Default '#000000'
  glow?: Animatable<number>;         // of the line and the point, in units. Default 4
}
// An old television switched off: the picture collapses to a bright line, the line to a point, and the point fades
export function tvSwitchOff({ progress, duration = 0.6, at, background = '#000000', glow = 4 }: TvSwitchOffOptions = {}): Effect {
  return made(SWITCH_OFF, {
    background, glow: px(glow),
    progress: (time, info) => {
      if (progress !== undefined) return resolve(progress, time, info);
      const start = at ?? (Number.isFinite(info.duration) ? info.duration - duration : Infinity);
      return Math.min(1, Math.max(0, (time - start) / Math.max(duration, 0.001)));
    }
  }, 0, 'tv switch-off');
}

export const effectsGlsl = {
  halfSize: HALF, bokehLight: BOKEH_LIGHT, bokehWeight: BOKEH_WEIGHT, lensBlur: LENS_BLUR, contourLevel: CONTOUR_LEVEL, focusBlur: FOCUS_BLUR, waveWarp: WAVE_WARP, fisheye: FISHEYE, sphere: SPHERE, cylinder: CYLINDER, magnify: MAGNIFY,
  emboss: EMBOSS, edgeDetect: EDGES, contourLines: CONTOURS, thermal: THERMAL, nightVision: NIGHT_VISION, shine: SHINE, roughNoise: ROUGH_NOISE, roughenEdges: ROUGH_EDGES, tvSwitchOff: SWITCH_OFF
};
