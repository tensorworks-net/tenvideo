// Shaders: GLSL as layers, effects, masks and transitions, with @tensorworks-net/tenvideo-shader.
//
//   npx tenvideo render examples/shaders.ts
//   npx tenvideo render examples/shaders.ts --set hold=2.5 --set fps=30 --set music=false
//   npx tenvideo render examples/shaders.ts --scale 1.5          1920×1080
//   npx tenvideo render examples/shaders.ts --comp effectsFilm   the six effects alone
//
// Four scenes and an end card, each joined to the next by a shader:
//   1. a shader is a layer          flowGradient, starfield, lightRays, and silk in a rounded window
//   2. a shader changes a layer     six cards, each through an effect
//   3. through a mask               a lens over everything beneath it, half a picture, and a shader as the mask
//   4. Shadertoy code, with a buffer that remembers the frame before
//
// Shaders run in Chromium (Playwright): `npx playwright install chromium` once. Every scene is exported, with its
// values as options:
//
//   import { asEffect, swatch, trails } from './shaders.ts';
//   layer(trails({ inks: ['#fff', '#f0f', '#0ff'] }), { duration: 6 })
import {
  adjustment, clipEllipse, clipRect, composition, dropShadow, easeInOutCubic, fade, group, keyframes, layer, masked, matte, paint, sequence, solid, text, tween,
  type Composition, type Effect, type Group, type Layer, type Source, type Vec2
} from '@tensorworks-net/tenvideo';
import {
  bulge, chromaticAberration, crt, displace, flowGradient, glitch, glitchCut, glsl, halftone, kaleidoscope, lightRays, liquid, mosaic, noiseDissolve, ripple, shader, silk, starfield,
  type ShaderSource
} from '@tensorworks-net/tenvideo-shader';
import { generate, song, type Style } from '@tensorworks-net/tenvideo-synth';

export const FRAME = { width: 1280, height: 720 };

export interface Look {
  ink?: string;            // titles. Default near white
  dim?: string;            // captions
  font?: string;
}
const INK = '#f8fafc', DIM = '#a8b3c7', FONT = 'Inter, sans-serif';
const BRIGHT = '#eef2f9';   // captions that lie on a bright picture

// A scene's title and the line under it, top left
export function heading(title: string, caption: string, { ink = INK, dim = DIM, font = FONT }: Look = {}): Layer[] {
  return [
    layer(text(title, { size: 54, weight: 700, fill: ink, font, letterSpacing: -1 }), { name: 'title', anchor: [0, 0], position: [72, 52], enter: fade({ duration: 0.4 }) }),
    layer(text(caption, { size: 23, weight: 500, fill: dim, font }), { name: 'caption', anchor: [0, 0], position: [74, 124], enter: fade({ duration: 0.4 }) })
  ];
}

// ---- 1. a shader is a layer ----
export interface AsLayerOptions extends Look {
  colors?: string[];       // the background's, two to six
  thread?: string;         // the lines in the window
}
export function asLayer({ colors = ['#0b1020', '#1d3a8a', '#7aa2ff', '#f472b6', '#111827'], thread = '#fbbf24', ...look }: AsLayerOptions = {}): Group {
  return group({
    name: 'a shader is a layer', size: FRAME,
    layers: [
      flowGradient({ colors, speed: 0.2 }),
      layer(starfield({ density: 1.6, drift: [0, 16] }), { name: 'stars', opacity: 0.85 }),
      layer(lightRays({ origin: [0.1, -0.2], strength: 0.55, color: '#cfe0ff' }), { name: 'rays', blend: 'screen' }),
      // (another shader, sized, placed, cut to a rounded box and given a shadow: all the layer's doing)
      layer(silk({ size: [470, 300], color: thread, background: '#1c1917', lines: 20 }), { name: 'window', position: [930, 430], mask: clipRect({ radius: 30 }), effects: [dropShadow({ y: 18, blur: 40 })], enter: fade({ duration: 0.5 }) }),
      ...heading('A shader is a layer', 'shader(code): placed, timed, masked and blended like any other', { dim: BRIGHT, ...look })
    ]
  });
}

// ---- 2. a shader changes a layer ----
export interface SwatchOptions {
  label?: string;
  colors?: string[];       // three, for the card's gradient
  size?: Vec2;
  font?: string;
}
// A card with enough colour, edge and letter in it to show what an effect does
export function swatch({ label = 'Aa', colors = ['#f97316', '#db2777', '#4f46e5'], size = [300, 190], font = FONT }: SwatchOptions = {}): Source {
  return paint(ctx => {
    const [w, h] = size;
    ctx.beginPath();
    ctx.roundRect(0, 0, w, h, 22);
    ctx.clip();
    const fill = ctx.createLinearGradient(0, 0, w, h);
    colors.forEach((color, n) => fill.addColorStop(n / Math.max(1, colors.length - 1), color));
    ctx.fillStyle = fill;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
    ctx.beginPath(); ctx.arc(w * 0.74, h * 0.36, h * 0.2, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
    ctx.fillRect(w * 0.56, h * 0.68, w * 0.34, h * 0.09);
    ctx.fillStyle = '#ffffff';
    ctx.font = `800 ${Math.round(h * 0.5)}px ${font}`;
    ctx.textBaseline = 'middle';
    ctx.fillText(label, w * 0.09, h * 0.54);
  }, { name: 'swatch', size });
}

// the effects scene 2 shows, by name: each made afresh for the card it goes on
export const shown: Record<string, () => Effect[]> = {
  glitch: () => [glitch({ amount: keyframes([[0, 0], [0.5, 0], [0.7, 1], [1.4, 0.85], [1.7, 0], [2.5, 0], [2.7, 0.9], [3.2, 0]]) })],
  halftone: () => [halftone({ size: 9, angle: time => 30 + time * 6 })],
  crt: () => [crt()],
  ripple: () => [ripple({ amplitude: tween(16, 2, { duration: 3.4 }), wavelength: 54 })],
  kaleidoscope: () => [kaleidoscope({ sides: 5, angle: time => time * 36 })],
  'bulge + chromaticAberration': () => [bulge({ radius: 150, strength: time => 0.65 * Math.sin(time * 2.2) }), chromaticAberration({ amount: 9 })]
};

export interface AsEffectOptions extends Look {
  effects?: Record<string, () => Effect[]>;    // up to six, by the name written under each card
  card?: SwatchOptions;
  background?: string;
}
export function asEffect({ effects = shown, card, background = '#0b1020', ...look }: AsEffectOptions = {}): Group {
  const { dim = DIM, font = FONT } = look;
  const cards = Object.entries(effects).slice(0, 6).flatMap(([name, make], n) => {
    const x = 250 + (n % 3) * 390, y = 312 + Math.floor(n / 3) * 250;
    return [
      layer(swatch(card), { name, position: [x, y], effects: make(), enter: fade({ duration: 0.35 }), start: 0.08 * n }),
      layer(text(name, { size: 21, weight: 600, fill: dim, font }), { name: `${name}, named`, position: [x, y + 122] })
    ];
  });
  return group({
    name: 'a shader changes a layer', size: FRAME, background,
    layers: [...cards, ...heading('A shader changes a layer', 'effects: [glitch()], or your own: shaderEffect(code)', look)]
  });
}

// The six cards alone, as a film of its own
//   npx tenvideo render examples/shaders.ts --comp effectsFilm
export function effectsFilm({ seconds = 5, fps = 60, ...cards }: AsEffectOptions & { seconds?: number; fps?: number } = {}): Composition {
  return composition({ name: 'effects', size: FRAME, fps, layers: [layer(asEffect(cards), { duration: seconds })] });
}

// ---- 3. through a mask ----
// white where noise has fallen below a rising level: as a luma matte, it lets a layer through in patches
const PATCHES = `
uniform float amount;
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  float n = fbm(fragCoord / iDensity / 46.0);
  fragColor = vec4(vec3(smoothstep(0.02, -0.02, smoothstep(0.2, 0.8, n) - amount * 1.1)), 1.0);
}
`;
export interface ThroughMasksOptions extends Look {
  colors?: string[];
  words?: string;          // the large text the lens passes over
  word?: string;           // the one the noise lets through
}
export function throughMasks({ colors = ['#022c22', '#0f766e', '#fde68a', '#0f172a'], words = 'BEND\nBLUR\nBREAK', word = 'REVEAL', ...look }: ThroughMasksOptions = {}): Group {
  const { ink = INK, dim = BRIGHT, font = FONT } = look;
  // (a lens that crosses the left half and back)
  const across = keyframes<Vec2>([[0, [0.14, 0.64]], [1.8, [0.44, 0.58], easeInOutCubic], [3.6, [0.16, 0.7], easeInOutCubic]]);
  const sweep = tween(0, 1, { start: 0.5, duration: 2.2 });
  return group({
    name: 'through a mask', size: FRAME,
    layers: [
      flowGradient({ colors, speed: 0.15, zoom: 0.9 }),
      layer(text(words, { size: 124, weight: 800, fill: ink, font, lineHeight: 1.02, letterSpacing: -3 }), { name: 'words', anchor: [0, 0], position: [72, 196], opacity: 0.94 }),
      // 1. an adjustment layer changes everything beneath it, inside its mask: here, a moving circle
      adjustment([displace({ amount: 30, scale: 2.4, speed: 0.9 }), chromaticAberration({ amount: 12 })], { name: 'lens', mask: clipEllipse({ center: across, radius: 150 }) }),
      // 2. masked() changes part of one layer: the halftone spreads across the card from its left
      layer(swatch({ size: [400, 230], label: 'Aa' }), {
        name: 'card', position: [960, 290],
        effects: [masked(halftone({ size: 8 }), clipRect({ inset: (time, info) => [0, 400 * (1 - sweep(time, info)), 0, 0] }))]
      }),
      layer(text('masked(halftone(), clipRect(…))', { size: 20, weight: 600, fill: dim, font }), { position: [960, 432] }),
      // 3. a shader as the mask: the word shows where the noise has let it
      layer(text(word, { size: 104, weight: 800, fill: ink, font, letterSpacing: -2 }), {
        name: 'word', position: [960, 548],
        mask: matte(shader(PATCHES, { common: glsl.noise, uniforms: { amount: tween(0, 1, { start: 0.6, duration: 2.2 }) } }), { mode: 'luma' })
      }),
      layer(text('mask: matte(shader(code), { mode: \'luma\' })', { size: 20, weight: 600, fill: dim, font }), { position: [960, 634] }),
      ...heading('Through a mask', 'adjustment([…], { mask }) for what is beneath; masked([…], mask) for part of a layer', { dim: BRIGHT, ...look })
    ]
  });
}

// ---- 4. Shadertoy code, with a buffer ----
// Buffer A: what it held a frame ago, spreading outwards and fading, with three lights added where they are now
const TRAIL = `
uniform vec2 points[3];
uniform vec3 inks[3];
uniform float size;
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec3 light = texture(iChannel0, (uv - 0.5) * 0.992 + 0.5).rgb * 0.962;
  for (int i = 0; i < 3; i++) light += inks[i] * 0.35 * smoothstep(size, 0.0, length(fragCoord - points[i]));
  fragColor = vec4(light, 1.0);
}
`;
// Image: the buffer, with its brightest parts rolled off instead of clipped
const TRAIL_SHOWN = `
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec3 light = texture(iChannel0, fragCoord / iResolution.xy).rgb;
  fragColor = vec4(1.0 - exp(-light * 1.6), 1.0);
}
`;
export interface TrailsOptions {
  inks?: [string, string, string];
  size?: number;           // of each light, in units. Default 46
  speed?: number;          // how fast they go round. Default 1
  name?: string;
}
// Three lights chasing each other, leaving trails: a buffer that reads itself keeps what earlier frames drew.
// (It fades by a fixed part each frame, so the trails are longer at 60 frames a second than at 30.)
export function trails({ inks = ['#60a5fa', '#f472b6', '#fbbf24'], size = 46, speed = 1, name = 'trails' }: TrailsOptions = {}): ShaderSource {
  const rgb = (hex: string) => [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16) / 255);
  return shader(TRAIL_SHOWN, {
    name, channels: ['A'],
    buffers: {
      A: {
        code: TRAIL, channels: ['A'],
        uniforms: {
          inks: inks.flatMap(rgb),
          size: (_, info) => size * info.density,
          // (worked out here, in units from the top left, and handed over in the shader's pixels, which count from the bottom)
          points: (time, info) => [0, 1, 2].flatMap(n => {
            const turn = time * speed * (1.5 + n * 0.45) + n * 2.1;
            const x = 640 + Math.cos(turn) * (330 - n * 70), y = 400 + Math.sin(turn * 1.3) * (190 - n * 30);
            return [x * info.density, info.pixels.height - y * info.density];
          })
        }
      }
    }
  });
}

export function withBuffers({ lights, ...look }: Look & { lights?: TrailsOptions } = {}): Group {
  return group({
    name: 'with buffers', size: FRAME,
    layers: [trails(lights), ...heading('Shadertoy code, buffers and all', 'a buffer that reads itself remembers the frame before', look)]
  });
}

// ---- the end card ----
export function endCard({ title = '@tensorworks-net/tenvideo-shader', line = 'Shadertoy  ·  gl-transitions  ·  ISF  ·  plain GLSL', ink = INK, dim = DIM, font = FONT }: Look & { title?: string; line?: string } = {}): Group {
  return group({
    name: 'end card', size: FRAME,
    layers: [
      flowGradient({ colors: ['#05070d', '#111a2b', '#27408b', '#0a101c'], speed: 0.1 }),
      layer(solid('#000'), { opacity: 0.25 }),
      layer(text(title, { size: 76, weight: 800, fill: ink, font, letterSpacing: -2 }), { position: [640, 330] }),
      layer(text(line, { size: 26, weight: 500, fill: dim, font }), { position: [640, 412] })
    ]
  });
}

// ---- the film ----
export interface ShadersFilmOptions extends Look {
  hold?: number;           // seconds each scene has. Default 3.6
  turn?: number;           // seconds a transition takes. Default 0.8
  fps?: number;            // Default 60
  music?: boolean | MusicOptions;    // a score written by the synth, looped under the film. Default true
}
export interface MusicOptions {
  style?: Style;           // Default 'synthwave'
  seed?: number;           // another seed is another tune. Default 7
  volume?: number;         // Default 0.8
}
// Music for as long as whatever it is placed in lasts, fading in and out
export function score({ style = 'synthwave', seed = 7, volume = 0.8 }: MusicOptions = {}): Layer {
  return layer(song(generate({ style, seed }), { name: style, loop: true, fadeIn: 0.4, fadeOut: 1.6 }), { name: 'music', volume });
}
export function shadersFilm({ hold = 3.6, turn = 0.8, fps = 60, music = true, ...look }: ShadersFilmOptions = {}): Composition {
  return composition({
    name: 'shaders', size: FRAME, fps, background: '#000',
    layers: [
      sequence([
        layer(asLayer(look), { duration: hold }), noiseDissolve({ duration: turn, edge: '#bfd4ff' }),
        layer(asEffect(look), { duration: hold }), glitchCut({ duration: turn * 0.75 }),
        layer(throughMasks(look), { duration: hold }), liquid({ duration: turn }),
        layer(withBuffers(look), { duration: hold }), mosaic({ duration: turn }),
        layer(endCard(look), { duration: 2.4 })
      ]),
      ...(music ? [score(music === true ? {} : music)] : [])
    ]
  });
}

export default shadersFilm;
