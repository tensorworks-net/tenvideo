// Ready-made pictures: light, weather, noise, patterns and textures, drawn by shaders. Each is a source, placed,
// timed and blended like any other. The ones that are light (lightLeak, lightning, rain, snow, filmBurn) are
// transparent where there is none, to lay over footage:
//
//   layer(lightLeak({ hue: 25, seed: 3 }), { blend: 'screen', duration: 2 })     a warm wash that comes and goes
//   layer(rain({ angle: 10 }), { opacity: 0.7 })
//   fractalNoise({ type: 'turbulent', colors: ['#000', '#3b82f6', '#fff'] })     After Effects' Fractal Noise
//   checkerboard({ size: 60, angle: time => time * 10 })
//   layer(paper(), { blend: 'multiply' })                                       a sheet of paper over everything
//
// Lengths are in units, points are fractions of the box from its top left, angles are degrees clockwise. The
// code is written for this module; `glsl` in library.ts has the text of each.
import { createCanvas, resolve, seeded, type Animatable, type Canvas, type Vec2 } from '@tensorworks-net/tenvideo';
import type { UniformInput } from '../program.ts';
import { shader, type ShaderSource } from '../shader.ts';
import { clockwise, COLOR, GRADIENT, lifetime, NOISE, PALETTE, paletteOf, point, px, seedOf, type PictureOptions } from './shared.ts';

const turns = (degrees: Animatable<number>): UniformInput => (time, info) => resolve(degrees, time, info) / 360;

// A picture that does not change, unless one of its options is animated: drawn once for each size it is drawn
// at and kept, so that a texture costs one frame's work, not every frame's
export function kept(source: ShaderSource, options: Record<string, unknown>): ShaderSource {
  if (Object.values(options).some(value => typeof value === 'function')) return source;
  let held: { key: string; canvas: Canvas } | undefined;
  return {
    ...source,
    async draw(ctx, frame) {
      const { width, height } = frame.size, key = `${width}x${height}@${frame.density}${frame.preview ? 'p' : ''}`;
      if (held?.key !== key) {
        const canvas = createCanvas(width * frame.density, height * frame.density), inner = canvas.getContext('2d');
        inner.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
        await source.draw(inner, frame);
        held = { key, canvas };
      }
      ctx.drawImage(held.canvas, 0, 0, width, height);
    }
  };
}

// ---- light leaks ----
export const LIGHT_LEAK = `
uniform float progress;
uniform float hue;
uniform float spread;
uniform float intensity;
uniform float scale;
uniform float speed;
uniform float seed;
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  uint s = uint(seed);
  vec2 res = iResolution.xy;
  float aspect = res.x / res.y;
  vec2 p = (fragCoord - 0.5 * res) / res.y;
  float pr = clamp(progress, 0.0, 1.0), bell = sin(3.14159265 * pr), t = iTime * speed;
  // the side it comes in from, and how far that side is from the middle
  float side = rand(1, s) * 6.2831853;
  vec2 dir = vec2(cos(side), sin(side)), along = vec2(-dir.y, dir.x);
  float edge = min(0.5 * aspect / max(abs(dir.x), 0.001), 0.5 / max(abs(dir.y), 0.001));
  // the plane bent by slow noise, so that the light has no round edges
  vec3 w = vec3(p * 1.3 / scale, t * 0.5);
  vec2 q = p + 0.25 * scale * vec2(fbm3(w, 4, 0.5, s), fbm3(w + vec3(19.1, 7.3, 0.0), 4, 0.5, s));
  float light = 0.0;
  for (int i = 0; i < 4; i++) {
    float r1 = rand(ivec3(i, 2, 0), s), r2 = rand(ivec3(i, 3, 0), s), r3 = rand(ivec3(i, 4, 0), s);
    // each bloom sits about the edge, slides along it as the leak runs its course, and swells and shrinks with it
    vec2 c = dir * edge * (0.65 + 0.55 * r1) + along * ((r2 - 0.5) * 1.3 + (pr - 0.5) * (0.5 + 0.9 * r3));
    float size = scale * (0.22 + 0.32 * r3) * (0.55 + 0.6 * bell);
    float d = length(q - c) / size;
    light += (0.55 + 0.6 * r2) * exp(-d * d);
  }
  // and a wash from that whole side
  light += 0.45 * exp(-max(0.0, edge - dot(q, dir)) / (0.3 * scale));
  light *= bell * intensity;
  // deep in colour where it is faint, the hue across most of it, pale where it is strongest
  float h = hue + spread * fbm3(vec3(q * 0.9 / scale, t * 0.3 + 5.0), 3, 0.5, s + 11u) + 0.05 * light;
  float glow = 1.0 - exp(-light * 1.3);
  fragColor = vec4(hsv(fract(h), mix(1.0, 0.4, smoothstep(0.6, 1.0, glow)), 1.0), glow);
}
`;
export interface LightLeakOptions extends PictureOptions {
  hue?: Animatable<number>;          // its colour, in degrees round the colour wheel: 0 red, 30 orange, 50 gold, 330 pink. Default 20
  spread?: Animatable<number>;       // how far the hue wanders across the wash, in degrees. Default 30
  // how far through its course it is, 0 to 1: it comes in, is strongest at 0.5, and goes. Default: how far
  // through its layer, so a layer of 2 seconds is a leak of 2 seconds
  progress?: Animatable<number>;
  intensity?: Animatable<number>;    // Default 1
  scale?: Animatable<number>;        // the size of its blooms, 1 about a third of the frame's height each. Default 1
  speed?: Animatable<number>;        // how fast its shape changes. Default 0.6
  seed?: number;                     // another seed is another leak, from another side
}
// Warm light washing in from an edge and drifting out again, as when light reaches the film. Transparent where
// there is none: lay it over footage with `blend: 'screen'`.
export function lightLeak({ hue = 20, spread = 30, progress, intensity = 1, scale = 1, speed = 0.6, seed = 0, resolution = 0.5, ...picture }: LightLeakOptions = {}): ShaderSource {
  return shader(LIGHT_LEAK, {
    name: 'light leak', ...picture, resolution, alpha: true, common: GRADIENT + COLOR,
    uniforms: { hue: turns(hue), spread: turns(spread), progress: lifetime(progress), intensity, scale, speed, seed: seedOf(seed) }
  });
}

// ---- fractal noise ----
export const FRACTAL_NOISE = `
uniform vec3 colors[8];
uniform int count;
uniform int kind;
uniform int octaves;
uniform float scale;
uniform float roughness;
uniform float contrast;
uniform float brightness;
uniform float evolution;
uniform vec2 offset;
uniform float angle;
uniform float seed;
${PALETTE}
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  uint s = uint(seed);
  float c = cos(angle), n = sin(angle);
  // (angle is the turn the pattern is given, in radians anticlockwise as the shader sees it: negative is clockwise)
  vec2 p = mat2(c, -n, n, c) * (fragCoord - 0.5 * iResolution.xy - offset) / scale;
  vec3 q = vec3(p, evolution);
  float sum = 0.0, amp = 1.0, total = 0.0;
  for (int i = 0; i < 12; i++) {
    if (i >= octaves) break;
    float v = gnoise(q, s + uint(i) * 7919u);
    // basic: the noise as it is; turbulent: folded at zero, so it billows; ridged: sharp crests where it was zero
    v = kind == 0 ? v : kind == 1 ? abs(v) : (1.0 - abs(v)) * (1.0 - abs(v));
    sum += amp * v;
    total += amp;
    q = vec3(q.x * 1.6 - q.y * 1.2, q.x * 1.2 + q.y * 1.6, q.z * 1.4 + 3.1);
    amp *= roughness;
  }
  sum /= max(total, 0.0001);
  float x = kind == 0 ? 0.5 + 0.85 * sum : kind == 1 ? sum * 2.1 : (sum - 0.3) * 1.7;
  x = (x - 0.5) * contrast + 0.5 + brightness;
  fragColor = vec4(palette(x), 1.0);
}
`;
export interface FractalNoiseOptions extends PictureOptions {
  type?: 'basic' | 'turbulent' | 'ridged';   // soft clouds; billows folded at zero; sharp crests. Default 'basic'
  scale?: Animatable<number>;        // the size of the largest features, in units. Default 240
  octaves?: number;                  // layers of finer and finer detail (After Effects' Complexity), 1 to 12. Default 6
  roughness?: Animatable<number>;    // how strong each finer layer is next to the one before (Sub Influence), 0 to 1. Default 0.5
  contrast?: Animatable<number>;     // Default 1
  brightness?: Animatable<number>;   // added, -1 to 1. Default 0
  speed?: Animatable<number>;        // how fast it changes shape in place: 1 is a new shape every second. Default 0.25
  evolution?: Animatable<number>;    // how far it has changed shape, added to what `speed` does: animate it instead of speed for full control. Default 0
  offset?: Animatable<Vec2>;         // moves the pattern, in units: animate it to scroll. Default [0, 0]
  angle?: Animatable<number>;        // turns the pattern, in degrees. Default 0
  colors?: string[];                 // two to eight, from where the noise is lowest to where it is highest. Default black to white
  seed?: number;
}
// Noise in layers of finer and finer detail, changing shape over time: clouds, smoke, marble, a texture for a
// matte or a displacement
export function fractalNoise({ type = 'basic', scale = 240, octaves = 6, roughness = 0.5, contrast = 1, brightness = 0, speed = 0.25, evolution = 0, offset = [0, 0], angle = 0, colors = ['#000000', '#ffffff'], seed = 0, resolution = 0.5, ...picture }: FractalNoiseOptions = {}): ShaderSource {
  return shader(FRACTAL_NOISE, {
    name: 'fractal noise', ...picture, resolution, common: GRADIENT,
    uniforms: {
      ...paletteOf(colors), kind: type === 'turbulent' ? 1 : type === 'ridged' ? 2 : 0, octaves: Math.max(1, Math.min(12, Math.round(octaves))),
      scale: px(scale), roughness, contrast, brightness, angle: clockwise(angle), seed: seedOf(seed),
      evolution: (time, info) => resolve(evolution, time, info) + time * resolve(speed, time, info),
      offset: (time, info) => { const [x, y] = resolve(offset, time, info); return [x * info.density, -y * info.density]; }
    }
  });
}

// ---- lightning ----
export const LIGHTNING = `
uniform vec2 start;
uniform vec2 end;
uniform vec3 color;
uniform vec3 core;
uniform float width;
uniform float glow;
uniform float jag;
uniform int branches;
uniform float rate;
uniform float flicker;
uniform float reach;
uniform float seed;
// value noise with straight lines between its points, in octaves: lightning's kinks. The finer octaves are
// weighed by fine, so that far from a bolt, where they make no difference to be seen, they are not worked out.
float kinks(float x, uint s, float fine) {
  float v = 0.0, a = 0.5, f = 1.0;
  for (int o = 0; o < 6; o++) {
    if (o >= 2 && fine <= 0.0) break;
    float i = floor(x * f);
    uint so = s + uint(o) * 131u;
    v += a * (o >= 2 ? fine : 1.0) * (mix(rand(int(i), so), rand(int(i) + 1, so), fract(x * f)) * 2.0 - 1.0);
    f *= 2.0; a *= 0.55;
  }
  return v;
}
// how far from the straight line the bolt is at t, as a fraction of its length (pinned at both ends)
float wander(float t, uint s, float bends, float amount, float fine) { return kinks(t * bends, s, fine) * amount * sqrt(clamp(t * (1.0 - t) * 4.0, 0.0, 1.0)); }
// how far P is from a bolt from a to b that has grown to upto of its length, in pixels; t is how far along it P is
float bolt(vec2 P, vec2 a, vec2 b, uint s, float amount, float bends, float upto, out float t) {
  vec2 ab = b - a;
  float L = max(length(ab), 1.0);
  vec2 e = ab / L, n = vec2(-e.y, e.x), d = P - a;
  t = dot(d, e) / L;
  float tc = clamp(t, 0.0, upto);
  // (the fine kinks only within reach of the bolt; fading out, not cut off, so no edge shows in the glow)
  float near = 1.1 * amount * L + 6.0 * width + 2.0 * glow;
  float fine = smoothstep(near * 1.5, near, length(P - (a + e * L * tc)));
  float off = wander(tc, s, bends, amount, fine) * L;
  if (t < 0.0 || t > upto) return length(P - (a + e * L * tc + n * off));
  // (divided by the slope, so the line is as thick where it runs sideways as where it runs straight)
  float slope = (wander(tc + 1.0 / L, s, bends, amount, fine) * L - off);
  return abs(dot(d, n) - off) / sqrt(1.0 + slope * slope);
}
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  uint s0 = uint(seed);
  float strike = rate > 0.0 ? floor(iTime * rate) : 0.0, phase = rate > 0.0 ? fract(iTime * rate) : 0.0;
  uint s = s0 + uint(strike) * 977u;
  float t;
  float d = bolt(fragCoord, start, end, s, jag, 5.0, reach, t);
  float hot = smoothstep(width, width * 0.2, d);
  float light = hot + 0.6 * exp(-d / glow) + 0.2 * exp(-d / (glow * 5.0));
  vec2 ab = end - start;
  float L = max(length(ab), 1.0);
  vec2 e = ab / L, n = vec2(-e.y, e.x);
  for (int i = 0; i < 8; i++) {
    if (i >= branches) break;
    float t0 = 0.12 + 0.62 * rand(ivec3(i, 1, 0), s);
    if (t0 >= reach) continue;
    // a branch leaves the bolt at t0, at an angle of its own, and grows as the bolt goes on
    vec2 from = start + e * L * t0 + n * L * wander(t0, s, 5.0, jag, 1.0);
    float turn = (rand(ivec3(i, 2, 0), s) < 0.5 ? -1.0 : 1.0) * (0.3 + 0.5 * rand(ivec3(i, 3, 0), s));
    vec2 way = vec2(e.x * cos(turn) - e.y * sin(turn), e.x * sin(turn) + e.y * cos(turn));
    float len = L * (0.12 + 0.24 * rand(ivec3(i, 4, 0), s)) * (1.0 - 0.5 * t0);
    float tb;
    float db = bolt(fragCoord, from, from + way * len, s + uint(i) * 7u + 3u, jag * 1.5, 4.0, clamp((reach - t0) / 0.25, 0.0, 1.0), tb);
    float thin = 1.0 - 0.7 * clamp(tb, 0.0, 1.0);
    float bh = smoothstep(width * 0.6 * thin, width * 0.1, db) * thin;
    hot = max(hot, bh);
    light += bh + (0.35 * exp(-db / (glow * 0.6)) + 0.1 * exp(-db / (glow * 3.0))) * thin;
  }
  // a strike is brightest when it lands and dims until the next one
  light *= mix(1.0, 0.3 + 0.7 * exp(-phase * 4.0), flicker);
  fragColor = vec4(mix(color, core, clamp(hot, 0.0, 1.0)), clamp(light, 0.0, 1.0));
}
`;
export interface LightningOptions extends PictureOptions {
  from?: Animatable<Vec2>;           // where the bolt starts, as fractions of the box (it may be outside). Default [0.42, -0.05]
  to?: Animatable<Vec2>;             // where it ends. Default [0.56, 1.05]
  color?: Animatable<string>;        // its glow. Default '#9ec5ff'
  core?: Animatable<string>;         // its hottest middle. Default '#ffffff'
  width?: Animatable<number>;        // of its core, in units. Default 3
  glow?: Animatable<number>;         // how far its light carries, in units. Default 30
  jag?: Animatable<number>;          // how far it wanders from a straight line, as a fraction of its length. Default 0.12
  branches?: number;                 // forks off it, up to 8. Default 4
  rate?: Animatable<number>;         // new strikes a second, each a new shape; 0 holds one. Default 3
  flicker?: Animatable<number>;      // how much a strike dims before the next, 0 to 1. Default 0.6
  reach?: Animatable<number>;        // how far it has grown from its start, 0 to 1: animate it for the bolt to travel. Default 1
  seed?: number;
}
// A bolt of lightning between two points, with forks, striking again and again. Transparent around it.
export function lightning({ from = [0.42, -0.05], to = [0.56, 1.05], color = '#9ec5ff', core = '#ffffff', width = 3, glow = 30, jag = 0.12, branches = 4, rate = 3, flicker = 0.6, reach = 1, seed = 0, ...picture }: LightningOptions = {}): ShaderSource {
  return shader(LIGHTNING, {
    name: 'lightning', ...picture, alpha: true, common: GRADIENT,
    uniforms: { start: point(from), end: point(to), color, core, width: px(width), glow: px(glow), jag, branches: Math.max(0, Math.min(8, Math.round(branches))), rate, flicker, reach, seed: seedOf(seed) }
  });
}

// ---- weather ----
export const RAIN = `
uniform float density;
uniform float slant;
uniform float speed;
uniform float len;
uniform float width;
uniform vec3 color;
uniform float opacity;
uniform float seed;
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  uint s = uint(seed);
  // turned so that the rain falls straight down (it falls along (sin slant, -cos slant))
  float c = cos(slant), n = sin(slant);
  vec2 p = vec2(dot(fragCoord, vec2(c, n)), dot(fragCoord, vec2(-n, c)));
  float light = 0.0;
  // three depths: the farther, the shorter, thinner, slower and fainter
  for (int depth = 0; depth < 3; depth++) {
    float near = 1.0 / (1.0 + float(depth) * 0.75);
    float cw = 24.0 * iDensity * near / sqrt(max(density, 0.05));
    float l = len * near, ch = l * 2.6;
    float column = floor(p.x / cw);
    float pace = 0.8 + 0.4 * rand(ivec3(int(column), depth, 7), s);
    float y = p.y + iTime * speed * near * pace + rand(ivec3(int(column), depth, 8), s) * ch;
    float row = floor(y / ch);
    ivec3 id = ivec3(int(column), int(row), depth * 31 + 1);
    if (rand(id, s) > 0.75) continue;
    float x = column * cw + (0.15 + 0.7 * rand(id, s + 1u)) * cw;
    float head = rand(id, s + 2u) * (ch - l);
    // bright at its leading end, trailing off behind
    float k = (y - row * ch - head) / l;
    float along = step(0.0, k) * step(k, 1.0) * pow(1.0 - clamp(k, 0.0, 1.0), 1.4) * smoothstep(0.0, 0.06, k);
    float half_ = max(width * near, 0.6) * 0.5;
    float across = 1.0 - smoothstep(half_ - 0.5, half_ + 0.5, abs(p.x - x));
    light += along * across * (0.35 + 0.65 * near);
  }
  fragColor = vec4(color, clamp(light * opacity, 0.0, 1.0));
}
`;
export interface RainOptions extends PictureOptions {
  density?: Animatable<number>;      // 1 is a steady shower; 3 is a downpour. Default 1
  slant?: Animatable<number>;        // how far it leans from straight down as it falls, in degrees: positive falls to the right, negative to the left. Default 8
  speed?: Animatable<number>;        // units a second, nearest drops. Default 1600
  length?: Animatable<number>;       // of the nearest streaks, in units. Default 70
  width?: Animatable<number>;        // of the nearest streaks, in units. Default 1.6
  color?: Animatable<string>;        // Default '#d6e6ff'
  opacity?: Animatable<number>;      // Default 0.55
  seed?: number;
}
// Streaks of rain at three depths. Transparent between them: lay it over a scene.
export function rain({ density = 1, slant = 8, speed = 1600, length = 70, width = 1.6, color = '#d6e6ff', opacity = 0.55, seed = 0, ...picture }: RainOptions = {}): ShaderSource {
  return shader(RAIN, {
    name: 'rain', ...picture, alpha: true, common: GRADIENT,
    uniforms: { density, slant: (time, info) => (resolve(slant, time, info) * Math.PI) / 180, speed: px(speed), len: px(length), width: px(width), color, opacity, seed: seedOf(seed) }
  });
}

export const SNOW = `
uniform float density;
uniform float size;
uniform float speed;
uniform float wind;
uniform float sway;
uniform float blur;
uniform vec3 color;
uniform float seed;
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  uint s = uint(seed);
  float light = 0.0;
  // four depths: the nearest large, soft and quick; the farthest small, sharp, slow and faint
  for (int depth = 0; depth < 4; depth++) {
    float near = 1.0 / (1.0 + float(depth) * 0.7);
    float cell = size * 13.0 * near / sqrt(max(density, 0.05));
    vec2 q = fragCoord + vec2(-wind, speed) * near * iTime + float(depth) * 1013.0;
    vec2 home = floor(q / cell);
    ivec3 id = ivec3(ivec2(home), depth);
    if (rand(id, s) > 0.8) continue;
    vec2 at = (0.25 + 0.5 * vec2(rand(id, s + 1u), rand(id, s + 2u))) * cell;
    at.x += sin(iTime * (0.5 + rand(id, s + 3u)) + 6.2831853 * rand(id, s + 4u)) * min(sway * near, cell * 0.24);
    float r = size * near * (0.45 + 0.75 * rand(id, s + 5u));
    float soft = 0.7 + r * blur * near * near * 1.6;
    float d = length(q - home * cell - at);
    light = max(light, (1.0 - smoothstep(r - soft, r + soft * 0.5, d)) * (0.4 + 0.6 * near));
  }
  fragColor = vec4(color, light);
}
`;
export interface SnowOptions extends PictureOptions {
  density?: Animatable<number>;      // Default 1
  flake?: Animatable<number>;        // radius of the nearest flakes, in units. Default 4
  speed?: Animatable<number>;        // how fast the nearest fall, units a second. Default 90
  wind?: Animatable<number>;         // units a second to the right (negative to the left). Default 20
  sway?: Animatable<number>;         // how far a flake drifts side to side, in units. Default 16
  blur?: Animatable<number>;         // how out of focus the nearest are, 0 sharp. Default 0.6
  color?: Animatable<string>;        // Default '#ffffff'
  seed?: number;
}
// Snowflakes falling at four depths, the nearest out of focus. Transparent between them.
export function snow({ density = 1, flake = 4, speed = 90, wind = 20, sway = 16, blur = 0.6, color = '#ffffff', seed = 0, ...picture }: SnowOptions = {}): ShaderSource {
  return shader(SNOW, {
    name: 'snow', ...picture, alpha: true, common: GRADIENT,
    uniforms: { density, size: px(flake), speed: px(speed), wind: px(wind), sway: px(sway), blur, color, seed: seedOf(seed) }
  });
}

// ---- film burn ----
// (in plain GLSL with value noise, so that the transition, which is GLSL ES 1.00, can use it too)
export const BURN = `
// Burning film at p (in a frame aspect wide and 1 high, its middle at 0), for a burn that started at origin
// and has spread by amount: 0 is nothing, 1 the whole frame white hot. Its alpha is how much of the picture it hides.
vec4 burnAt(vec2 p, vec2 origin, float amount, float aspect, float t, float charring, float seed) {
  float far = length(vec2(0.5 * aspect, 0.5) + abs(origin));
  float d = length(p - origin) / far;
  vec2 n = p + seed * 3.7;
  d += (fbm(n * 2.4 + vec2(t * 0.3, -t * 0.2)) - 0.5) * 0.5 + (fbm(n * 8.0 - vec2(0.0, t * 0.6)) - 0.5) * 0.12;
  float heat = amount * 2.1 - 0.35 - d;
  // from the outside in: deep red, orange, yellow, white
  vec3 c = mix(vec3(0.45, 0.03, 0.0), vec3(1.0, 0.32, 0.02), smoothstep(0.0, 0.07, heat));
  c = mix(c, vec3(1.0, 0.75, 0.22), smoothstep(0.05, 0.18, heat));
  c = mix(c, vec3(1.0, 0.97, 0.88), smoothstep(0.16, 0.36, heat));
  float a = smoothstep(-0.01, 0.025, heat) * mix(0.8, 1.0, smoothstep(0.04, 0.16, heat));
  // and just outside it, a thin dark line where the film has charred
  float rim = charring * smoothstep(-0.06, -0.012, heat) * (1.0 - smoothstep(-0.012, 0.01, heat)) * (1.0 - a);
  float alpha = a + rim * 0.9;
  return vec4((c * a + vec3(0.06, 0.02, 0.0) * rim * 0.9) / max(alpha, 0.0001), alpha);
}
`;
export const FILM_BURN = `
uniform float progress;
uniform float reach;
uniform vec2 origin;
uniform float charring;
uniform float speed;
uniform float seed;
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 res = iResolution.xy;
  float aspect = res.x / res.y, pr = clamp(progress, 0.0, 1.0), t = iTime * speed + seed * 17.0;
  vec2 p = (fragCoord - 0.5 * res) / res.y, o = vec2((origin.x - 0.5) * aspect, 0.5 - origin.y);
  // it spreads through its course, flaring and dimming as it goes, and fades at the end
  float amount = reach * (0.45 + 0.55 * smoothstep(0.0, 0.75, pr)) * (1.0 + 0.06 * sin(t * 7.0) + 0.04 * sin(t * 13.0));
  vec4 burn = burnAt(p, o, amount, aspect, t, charring, seed);
  fragColor = vec4(burn.rgb, burn.a * smoothstep(0.0, 0.12, pr) * (1.0 - smoothstep(0.7, 1.0, pr)));
}
`;
export interface FilmBurnOptions extends PictureOptions {
  progress?: Animatable<number>;     // how far through its course, 0 to 1. Default: how far through its layer
  reach?: Animatable<number>;        // how much of the frame it burns at its height, 0 to 1 (1 is all of it, white). Default 0.4
  origin?: Animatable<Vec2>;         // where it starts, as fractions of the box. Default: a place on the left or right edge, from the seed
  charring?: Animatable<number>;     // the dark line at its edge, 0 to 1. Default 0.6
  speed?: Animatable<number>;        // how fast its edge flickers and crawls. Default 1
  seed?: number;
}
// Film burning through from an edge: white hot, then yellow, orange and red, with a charred rim. Transparent
// elsewhere: lay it over a clip. filmBurnCut() is the same burn as a transition.
export function filmBurn({ progress, reach = 0.4, origin, charring = 0.6, speed = 1, seed = 0, resolution = 0.5, ...picture }: FilmBurnOptions = {}): ShaderSource {
  return shader(FILM_BURN, {
    name: 'film burn', ...picture, resolution, alpha: true, common: NOISE + BURN,
    uniforms: { progress: lifetime(progress), reach, origin: origin ?? edgePoint(seed), charring, speed, seed: seed % 97 }
  });
}
// a point on the left or right edge, from a seed
export function edgePoint(seed: number): Vec2 {
  const random = seeded(seed * 7 + 1);
  return [random() < 0.5 ? -0.04 : 1.04, 0.15 + 0.7 * random()];
}

// ---- television ----
export const TV_STATIC = `
uniform float grain;
uniform float rate;
uniform float colored;
uniform float contrast;
uniform float roll;
uniform float lines;
uniform float pitch;
uniform float seed;
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  uint s = uint(seed);
  int tick = int(floor(iTime * rate));
  ivec2 cell = ivec2(floor(fragCoord / max(grain, 1.0)));
  float v = rand(ivec3(cell, tick), s);
  vec3 c = mix(vec3(v), vec3(v, rand(ivec3(cell, tick), s + 1u), rand(ivec3(cell, tick), s + 2u)), colored);
  // each row a little brighter or darker than the next, as a signal that is not quite there
  c *= 0.82 + 0.36 * rand(ivec3(0, cell.y, tick), s + 3u);
  c = clamp((c - 0.5) * contrast + 0.5, 0.0, 1.0);
  // a dark band rolling up the screen, and scan lines
  float y = fragCoord.y / iResolution.y, band = (fract(y - iTime * 0.3) - 0.5) / 0.12;
  c *= 1.0 - roll * exp(-band * band);
  c *= 1.0 - lines * (0.5 + 0.5 * cos(fragCoord.y / pitch * 6.2831853));
  fragColor = vec4(c, 1.0);
}
`;
export interface TvStaticOptions extends PictureOptions {
  grain?: Animatable<number>;        // the size of a speck, in units. Default 2
  rate?: Animatable<number>;         // new specks a second. Default 30
  colored?: boolean;                 // specks of every colour, not grey. Default false
  contrast?: Animatable<number>;     // Default 1.2
  roll?: Animatable<number>;         // how dark the band rolling up the screen is, 0 to 1. Default 0.3
  lines?: Animatable<number>;        // how dark the gaps between scan lines are, 0 to 1. Default 0.15
  pitch?: Animatable<number>;        // units from one scan line to the next. Default 4
  seed?: number;
}
// A television tuned to nothing: white noise, a rolling band and scan lines
export function tvStatic({ grain = 2, rate = 30, colored = false, contrast = 1.2, roll = 0.3, lines = 0.15, pitch = 4, seed = 0, ...picture }: TvStaticOptions = {}): ShaderSource {
  return shader(TV_STATIC, {
    name: 'tv static', ...picture, common: GRADIENT,
    uniforms: { grain: px(grain), rate, colored: colored ? 1 : 0, contrast, roll, lines, pitch: px(pitch), seed: seedOf(seed) }
  });
}

// ---- patterns ----
export const PATTERN = `
uniform int kind;
uniform vec4 color;
uniform vec4 background;
uniform float size;
uniform float thickness;
uniform float angle;
uniform vec2 center;
uniform vec2 offset;
uniform float stagger;
uniform float amplitude;
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  float c = cos(angle), n = sin(angle);
  vec2 d = fragCoord - center - offset;
  vec2 p = mat2(c, -n, n, c) * d / size;
  float m = 0.0;
  if (kind == 0) {
    // checkerboard: a triangle wave across each axis, its sign the square's colour, its slope the edge's softness
    vec2 tri = abs(fract(p * 0.5) - 0.5) * 4.0 - 1.0, w = fwidth(p) * 2.0 + 0.0001;
    vec2 side = clamp(tri / w, -1.0, 1.0);
    m = 0.5 + 0.5 * side.x * side.y;
  } else if (kind == 1) {
    float y = abs(fract(p.y) - 0.5), w = fwidth(p.y) * 0.5;
    m = smoothstep(thickness * 0.5 + w, thickness * 0.5 - w, y);
  } else if (kind == 2) {
    vec2 q = p + vec2(0.5 * stagger * mod(floor(p.y), 2.0), 0.0);
    float r = length(fract(q) - 0.5), w = fwidth(r) * 0.75 + 0.0001;
    m = smoothstep(thickness * 0.5 + w, thickness * 0.5 - w, r);
  } else if (kind == 3) {
    vec2 e = abs(fract(p + 0.5) - 0.5), w = fwidth(p) * 0.5;
    vec2 on = smoothstep(vec2(thickness * 0.5) + w, vec2(thickness * 0.5) - w, e);
    m = max(on.x, on.y);
  } else if (kind == 4) {
    float r = (length(d) - amplitude) / size, y = abs(fract(r) - 0.5), w = fwidth(r) * 0.5;
    m = smoothstep(thickness * 0.5 + w, thickness * 0.5 - w, y);
  } else {
    float y = p.y + amplitude * (abs(fract(p.x) - 0.5) * 2.0), f = abs(fract(y) - 0.5), w = fwidth(y) * 0.5;
    m = smoothstep(thickness * 0.5 + w, thickness * 0.5 - w, f);
  }
  vec4 a = vec4(background.rgb * background.a, background.a), b = vec4(color.rgb * color.a, color.a);
  vec4 o = mix(a, b, m);
  fragColor = vec4(o.rgb / max(o.a, 0.0001), o.a);
}
`;
export interface PatternOptions extends PictureOptions {
  color?: Animatable<string>;        // Default '#ffffff'
  background?: Animatable<string>;   // 'transparent' for the pattern alone. Default '#111827'
  cell?: Animatable<number>;         // units from one repeat to the next (a square's side, in a checkerboard). Default 48
  angle?: Animatable<number>;        // in degrees. Default 0
  offset?: Animatable<Vec2>;         // moves the pattern, in units: animate it to scroll. Default [0, 0]
  center?: Animatable<Vec2>;         // what it turns about, as fractions of the box. Default [0.5, 0.5]
}
export interface StripesOptions extends PatternOptions {
  thickness?: Animatable<number>;    // of a stripe, as a fraction of the repeat. Default 0.5
}
export interface DotGridOptions extends PatternOptions {
  thickness?: Animatable<number>;    // a dot's diameter, as a fraction of the repeat. Default 0.3
  stagger?: boolean;                 // every other row moved along by half a step. Default false
}
export interface GridlinesOptions extends PatternOptions {
  thickness?: Animatable<number>;    // of a line, as a fraction of the repeat. Default 0.04
}
export interface RingsOptions extends PatternOptions {
  thickness?: Animatable<number>;    // of a ring, as a fraction of the repeat. Default 0.5
  phase?: Animatable<number>;        // how far the rings have moved outwards, in units: animate it. Default 0
}
export interface ZigzagOptions extends PatternOptions {
  thickness?: Animatable<number>;    // of a band, as a fraction of the repeat. Default 0.5
  amplitude?: Animatable<number>;    // how deep the zigzags are, as a fraction of their width. Default 0.5
}
function pattern(kind: number, name: string, { color = '#ffffff', background = '#111827', cell = 48, angle = 0, offset = [0, 0], center = [0.5, 0.5], ...picture }: PatternOptions, extra: Record<string, UniformInput>): ShaderSource {
  return shader(PATTERN, {
    name, ...picture, alpha: true,
    uniforms: {
      kind, color, background, size: px(cell), angle: clockwise(angle), center: point(center), stagger: 0, amplitude: 0, thickness: 0.5,
      offset: (time, info) => { const [x, y] = resolve(offset, time, info); return [x * info.density, -y * info.density]; },
      ...extra
    }
  });
}
// Squares of two colours
export function checkerboard(options: PatternOptions = {}): ShaderSource { return pattern(0, 'checkerboard', options, {}); }
// Bands of colour. Turn them with `angle` for diagonal stripes.
export function stripes({ thickness = 0.5, ...options }: StripesOptions = {}): ShaderSource { return pattern(1, 'stripes', options, { thickness }); }
// Dots in rows and columns
export function dotGrid({ thickness = 0.3, stagger = false, ...options }: DotGridOptions = {}): ShaderSource { return pattern(2, 'dot grid', options, { thickness, stagger: stagger ? 1 : 0 }); }
// Lines in a square grid, as on graph paper
export function gridlines({ thickness = 0.04, ...options }: GridlinesOptions = {}): ShaderSource { return pattern(3, 'gridlines', options, { thickness }); }
// Rings round a point (its `center`)
export function rings({ thickness = 0.5, phase = 0, ...options }: RingsOptions = {}): ShaderSource {
  return pattern(4, 'rings', options, { thickness, amplitude: (time, info) => resolve(phase, time, info) * info.density });
}
// Bands that zigzag across
export function zigzag({ thickness = 0.5, amplitude = 0.5, ...options }: ZigzagOptions = {}): ShaderSource { return pattern(5, 'zigzag', options, { thickness, amplitude }); }

// ---- starburst ----
export const STARBURST = `
uniform int rays;
uniform vec4 color;
uniform vec4 background;
uniform vec2 center;
uniform float angle;
uniform float share;
uniform float softness;
uniform float twist;
uniform float vignette;
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 d = fragCoord - center;
  float r = length(d), count = float(rays);
  float a = atan(d.y, d.x) - angle + twist * r / iResolution.y;
  float f = fract(a / 6.2831853 * count);
  // how far into a ray this is, in turns of the ray, against how wide a pixel is there
  float inside = f < share ? min(f, share - f) : -min(f - share, 1.0 - f);
  float w = count / 6.2831853 / max(r, 0.5) * 0.7 + softness * 0.5 * min(share, 1.0 - share);
  float m = smoothstep(-w, w, inside);
  vec4 a0 = vec4(background.rgb * background.a, background.a), a1 = vec4(color.rgb * color.a, color.a);
  vec4 o = mix(a0, a1, m);
  o.rgb *= 1.0 - vignette * smoothstep(0.0, 1.0, r / (0.75 * length(iResolution.xy)));
  fragColor = vec4(o.rgb / max(o.a, 0.0001), o.a);
}
`;
export interface StarburstOptions extends PictureOptions {
  rays?: number;                     // how many of each colour. Default 12
  color?: Animatable<string>;        // Default '#fbbf24'
  background?: Animatable<string>;   // the rays between; 'transparent' for rays alone. Default '#f59e0b'
  center?: Animatable<Vec2>;         // where they meet, as fractions of the box. Default [0.5, 0.5]
  angle?: Animatable<number>;        // turns them, in degrees: animate it to spin. Default 0
  speed?: Animatable<number>;        // degrees a second they spin by themselves. Default 6
  share?: Animatable<number>;        // how much of each pair is the first colour, 0 to 1. Default 0.5
  softness?: Animatable<number>;     // of their edges, 0 sharp to 1 blended. Default 0
  twist?: Animatable<number>;        // bends them into a spiral, in turns across the frame's height. Default 0
  vignette?: Animatable<number>;     // darkens them towards the edges, 0 to 1. Default 0.25
}
// Rays of two colours meeting at a point, turning slowly: the sunburst behind a title
export function starburst({ rays = 12, color = '#fbbf24', background = '#f59e0b', center = [0.5, 0.5], angle = 0, speed = 6, share = 0.5, softness = 0, twist = 0, vignette = 0.25, ...picture }: StarburstOptions = {}): ShaderSource {
  return shader(STARBURST, {
    name: 'starburst', ...picture, alpha: true,
    uniforms: {
      rays: Math.max(1, Math.round(rays)), color, background, center: point(center), share, softness, vignette,
      angle: (time, info) => (-(resolve(angle, time, info) + time * resolve(speed, time, info)) * Math.PI) / 180,
      twist: (time, info) => resolve(twist, time, info) * Math.PI * 2
    }
  });
}

// ---- textures ----
export const PAPER = `
uniform vec3 color;
uniform float grain;
uniform float fibers;
uniform float mottle;
uniform float scale;
uniform float seed;
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  uint s = uint(seed);
  vec2 p = fragCoord / iDensity / scale;
  // broad, soft unevenness; then the fine tooth of the surface
  float blotch = fbm3(vec3(p / 180.0, 0.5), 4, 0.55, s);
  float tooth = gnoise(vec3(p / 1.4, 1.5), s + 3u) * 0.6 + gnoise(vec3(p / 3.5, 2.5), s + 4u) * 0.4;
  // fibres: long thin strands lying every which way, here and there
  float strand = 0.0;
  for (int i = 0; i < 4; i++) {
    float a = rand(i, s + 9u) * 3.14159265;
    vec2 q = mat2(cos(a), -sin(a), sin(a), cos(a)) * p;
    float v = gnoise(vec3(q.x / 36.0, q.y / 2.2, float(i) * 3.7), s + uint(i) + 20u);
    float where = smoothstep(0.1, 0.5, gnoise(vec3(q / 50.0, float(i) + 9.0), s + uint(i) + 40u));
    strand += smoothstep(0.06, 0.0, abs(v)) * where;
  }
  float shade = 1.0 + mottle * blotch * 0.12 + grain * tooth * 0.07 - fibers * min(strand, 1.0) * 0.07;
  fragColor = vec4(color * shade, 1.0);
}
`;
export interface PaperOptions extends PictureOptions {
  color?: Animatable<string>;        // Default '#f4efe4'
  grain?: Animatable<number>;        // the fine tooth of its surface, 0 to about 2. Default 1
  fibers?: Animatable<number>;       // strands in it, 0 to about 2. Default 1
  mottle?: Animatable<number>;       // broad unevenness, 0 to about 2. Default 1
  scale?: Animatable<number>;        // the size of everything in it. Default 1
  seed?: number;
}
// A sheet of paper. Lay it over a scene with `blend: 'multiply'` and the scene looks printed on it.
export function paper({ color = '#f4efe4', grain = 1, fibers = 1, mottle = 1, scale = 1, seed = 0, ...picture }: PaperOptions = {}): ShaderSource {
  return kept(shader(PAPER, { name: 'paper', ...picture, common: GRADIENT, uniforms: { color, grain, fibers, mottle, scale, seed: seedOf(seed) } }), { color, grain, fibers, mottle, scale });
}

export const BURLAP = `
uniform vec3 color;
uniform float thread;
uniform float gap;
uniform float roughness;
uniform float seed;
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  uint s = uint(seed);
  vec2 p = fragCoord / thread;
  // the threads wander a little, so they are not ruled lines
  p += roughness * 0.22 * vec2(gnoise(vec3(p * 0.11, 0.0), s), gnoise(vec3(p * 0.11, 4.0), s));
  ivec2 cell = ivec2(floor(p));
  vec2 f = fract(p);
  // each thread its own thickness and shade
  float wx = 0.5 * (1.0 - gap) * (0.75 + 0.5 * rand(ivec3(cell.y, 0, 1), s)), wy = 0.5 * (1.0 - gap) * (0.75 + 0.5 * rand(ivec3(cell.x, 0, 2), s));
  float tx = 0.8 + 0.35 * rand(ivec3(cell.y, 0, 3), s), ty = 0.8 + 0.35 * rand(ivec3(cell.x, 0, 4), s);
  float ex = abs(f.y - 0.5) / max(wx, 0.01), ey = abs(f.x - 0.5) / max(wy, 0.01);
  float inx = smoothstep(1.0, 0.8, ex), iny = smoothstep(1.0, 0.8, ey);
  // round in section, hairy along their length
  float hx = 0.65 + 0.35 * roughness * gnoise(vec3(p.x * 1.4, p.y * 14.0, 1.0), s + 5u);
  float hy = 0.65 + 0.35 * roughness * gnoise(vec3(p.x * 14.0, p.y * 1.4, 2.0), s + 6u);
  vec3 cx = color * tx * hx * (0.45 + 0.55 * sqrt(max(0.0, 1.0 - ex * ex)));
  vec3 cy = color * ty * hy * (0.45 + 0.55 * sqrt(max(0.0, 1.0 - ey * ey)));
  // over one, under the next: the thread on top rises in the middle of the crossing and dips at its ends
  bool across = ((cell.x + cell.y) & 1) == 0;
  cx *= across ? 0.75 + 0.25 * sin(3.14159265 * f.x) : 0.7;
  cy *= across ? 0.7 : 0.75 + 0.25 * sin(3.14159265 * f.y);
  vec3 c = color * 0.12;
  if (across) { c = mix(c, cy, iny); c = mix(c, cx, inx); } else { c = mix(c, cx, inx); c = mix(c, cy, iny); }
  fragColor = vec4(c, 1.0);
}
`;
export interface BurlapOptions extends PictureOptions {
  color?: Animatable<string>;        // Default '#b08d5f'
  thread?: Animatable<number>;       // units from one thread to the next. Default 8
  gap?: Animatable<number>;          // how open the weave is, 0 to 1. Default 0.25
  roughness?: Animatable<number>;    // how uneven and hairy the threads are, 0 to 1. Default 0.8
  seed?: number;
}
// Coarse woven cloth. A background, or laid over a scene with `blend: 'multiply'` or 'overlay'.
export function burlap({ color = '#b08d5f', thread = 8, gap = 0.25, roughness = 0.8, seed = 0, ...picture }: BurlapOptions = {}): ShaderSource {
  return kept(shader(BURLAP, { name: 'burlap', ...picture, common: GRADIENT, uniforms: { color, thread: px(thread), gap, roughness, seed: seedOf(seed) } }), { color, thread, gap, roughness });
}

export const generatorsGlsl = {
  gradientNoise: GRADIENT, lightLeak: LIGHT_LEAK, fractalNoise: FRACTAL_NOISE, lightning: LIGHTNING, rain: RAIN, snow: SNOW, burn: BURN, filmBurn: FILM_BURN,
  tvStatic: TV_STATIC, pattern: PATTERN, starburst: STARBURST, paper: PAPER, burlap: BURLAP
};
