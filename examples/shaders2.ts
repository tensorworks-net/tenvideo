// More ready-made shaders from @tensorworks-net/tenvideo-shader: light, weather, noise and patterns; effects that need a GPU
// to be practical; and the newer transitions.
//
//   npx tenvideo render examples/shaders2.ts
//   npx tenvideo render examples/shaders2.ts --set hold=3 --set music=false
//
// Five scenes, each joined to the next by a different shader transition:
//   1. light        a painted landscape with a light leak, then a film burn, laid over it
//   2. weather      rain and lightning, and snow beside it
//   3. pictures     fractal noise, a starburst and four patterns, each a source
//   4. effects      six cards through lensBlur, tiltShift, sphere, cylinder, shine and roughenEdges
//   5. an end card that switches off like an old television
//
// Every scene is exported with its values as options, and so is the landscape:
//
//   import { landscape, weather } from './shaders2.ts';
//   layer(landscape({ sky: ['#111', '#335'] }))
import { composition, fade, group, layer, paint, sequence, solid, text, type Composition, type Effect, type Group, type Source } from '@tensorworks-net/tenvideo';
import {
  checkerboard, crossZoom, cylinder, dotGrid, doorway, filmBurn, filmBurnCut, fractalNoise, lensBlur, lightLeak, lightning, pageCurl, rain, rings, roughenEdges,
  shine, snow, sphere, starburst, tiltShift, tvSwitchOff, zigzag
} from '@tensorworks-net/tenvideo-shader';
import { FRAME, heading, score, swatch, type Look, type MusicOptions } from './shaders.ts';

const INK = '#f8fafc', DIM = '#a8b3c7', FONT = 'Inter, sans-serif';

// ---- a picture to lay things over ----
export interface LandscapeOptions {
  sky?: [string, string];      // top and horizon
  hills?: [string, string];    // far and near
  sun?: string;
  size?: [number, number];
}
// Hills under a sky with a low sun: something with depth and light in it for overlays to sit on
export function landscape({ sky = ['#1e3a5f', '#d98b5f'], hills = ['#3b4a5a', '#1c2a22'], sun = '#ffe0a8', size = [FRAME.width, FRAME.height] }: LandscapeOptions = {}): Source {
  return paint(ctx => {
    const [w, h] = size;
    const air = ctx.createLinearGradient(0, 0, 0, h * 0.7);
    air.addColorStop(0, sky[0]); air.addColorStop(1, sky[1]);
    ctx.fillStyle = air; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = sun; ctx.beginPath(); ctx.arc(w * 0.68, h * 0.55, h * 0.07, 0, Math.PI * 2); ctx.fill();
    const ridge = (base: number, height: number, color: string, phase: number) => {
      ctx.fillStyle = color; ctx.beginPath(); ctx.moveTo(0, h);
      for (let x = 0; x <= w; x += 8) ctx.lineTo(x, h * base - Math.sin(x / w * 7 + phase) * h * height - Math.sin(x / w * 17 + phase * 2) * h * height * 0.3);
      ctx.lineTo(w, h); ctx.fill();
    };
    ridge(0.66, 0.05, hills[0], 1);
    ridge(0.8, 0.06, hills[1], 3);
  }, { name: 'landscape', size });
}

// ---- 1. light ----
export interface LightOptions extends Look { hue?: number; seed?: number }
export function light({ hue = 22, seed = 3, ...look }: LightOptions = {}): Group {
  return group({
    name: 'light', size: FRAME,
    layers: [
      landscape(),
      // (a leak for the first half of the scene, a burn for the second: each comes and goes over its own layer)
      layer(lightLeak({ hue, seed }), { name: 'leak', blend: 'screen', duration: 2 }),
      layer(filmBurn({ seed, reach: 0.35 }), { name: 'burn', start: 1.8, duration: 1.6 }),
      ...heading('Light', 'lightLeak() with blend: \'screen\', then filmBurn()', { dim: '#e2e8f0', ...look })
    ]
  });
}

// ---- 2. weather ----
export function weather(look: Look = {}): Group {
  const half = { width: FRAME.width / 2, height: FRAME.height };
  const storm = landscape({ sky: ['#0b1220', '#2b3a4f'], hills: ['#1f2a36', '#0e1612'], sun: '#2b3a4f', size: [half.width, half.height] });
  const winter = landscape({ sky: ['#6b7f99', '#c9d3df'], hills: ['#9aa9b8', '#e8eef4'], sun: '#f4f6f8', size: [half.width, half.height] });
  return group({
    name: 'weather', size: FRAME,
    layers: [
      layer(group({ size: half, layers: [storm, rain({ density: 1.6 }), lightning({ from: [0.7, -0.05], to: [0.55, 0.8], rate: 1.5 })] }), { anchor: [0, 0], position: [0, 0] }),
      layer(group({ size: half, layers: [winter, snow({ density: 1.4, wind: 30 })] }), { anchor: [0, 0], position: [half.width, 0] }),
      ...heading('Weather', 'rain() and lightning(); snow()', look)
    ]
  });
}

// ---- 3. pictures ----
// the sources scene 3 shows, by name
export const pictures: Record<string, () => Source> = {
  fractalNoise: () => fractalNoise({ type: 'turbulent', colors: ['#020617', '#1d4ed8', '#93c5fd', '#ffffff'], size: [340, 190] }),
  starburst: () => starburst({ size: [340, 190], rays: 14, color: '#fbbf24', background: '#f97316', speed: 20 }),
  checkerboard: () => checkerboard({ size: [340, 190], cell: 24, angle: time => time * 12, color: '#e2e8f0', background: '#334155' }),
  dotGrid: () => dotGrid({ size: [340, 190], cell: 22, stagger: true, color: '#f472b6', background: '#1e1b4b' }),
  rings: () => rings({ size: [340, 190], cell: 22, phase: time => time * 18, color: '#34d399', background: '#022c22' }),
  zigzag: () => zigzag({ size: [340, 190], cell: 30, offset: time => [time * 30, 0], color: '#fde68a', background: '#78350f' })
};
export interface PicturesOptions extends Look { shown?: Record<string, () => Source>; background?: string }
export function picturesScene({ shown = pictures, background = '#0b1020', ...look }: PicturesOptions = {}): Group {
  const { dim = DIM, font = FONT } = look;
  return group({
    name: 'pictures', size: FRAME, background,
    layers: [
      ...Object.entries(shown).slice(0, 6).flatMap(([name, make], n) => {
        const x = 250 + (n % 3) * 390, y = 300 + Math.floor(n / 3) * 250;
        return [
          layer(make(), { name, position: [x, y], enter: fade({ duration: 0.35 }), start: 0.08 * n }),
          layer(text(`${name}()`, { size: 21, weight: 600, fill: dim, font }), { position: [x, y + 118] })
        ];
      }),
      ...heading('Pictures', 'noise and patterns, every option animatable', look)
    ]
  });
}

// ---- 4. effects ----
export const effects: Record<string, () => Effect[]> = {
  lensBlur: () => [lensBlur({ radius: time => 2 + 6 * Math.abs(Math.sin(time * 1.5)), blades: 6 })],
  tiltShift: () => [tiltShift({ radius: 8, focus: 20, falloff: 50 })],
  sphere: () => [sphere({ spin: time => time * 60 })],
  cylinder: () => [cylinder({ spin: time => -40 + time * 30 })],
  shine: () => [shine({ every: 1.6, delay: 0.4, width: 80 })],
  roughenEdges: () => [roughenEdges({ amount: 7, scale: 30, speed: 0.6 })]
};
export interface EffectsOptions extends Look { shown?: Record<string, () => Effect[]>; background?: string }
export function effectsScene({ shown = effects, background = '#0b1020', ...look }: EffectsOptions = {}): Group {
  const { dim = DIM, font = FONT } = look;
  return group({
    name: 'effects', size: FRAME, background,
    layers: [
      ...Object.entries(shown).slice(0, 6).flatMap(([name, make], n) => {
        const x = 250 + (n % 3) * 390, y = 300 + Math.floor(n / 3) * 250;
        return [
          layer(swatch({ label: 'Aa' }), { name, position: [x, y], effects: make(), enter: fade({ duration: 0.35 }), start: 0.08 * n }),
          layer(text(`${name}()`, { size: 21, weight: 600, fill: dim, font }), { position: [x, y + 122] })
        ];
      }),
      ...heading('Effects', 'blurs, wraps and edges that want a GPU', look)
    ]
  });
}

// ---- 5. the end card ----
export function endCard({ title = '@tensorworks-net/tenvideo-shader', line = 'more shaders, ready-made', ink = INK, dim = DIM, font = FONT, off = 0.7 }: Look & { title?: string; line?: string; off?: number } = {}): Group {
  return group({
    name: 'end card', size: FRAME, background: '#000',
    layers: [
      // (the whole card switches off over its last `off` seconds)
      layer(group({
        size: FRAME,
        layers: [
          layer(solid('#0b1020')),
          layer(text(title, { size: 76, weight: 800, fill: ink, font, letterSpacing: -2 }), { position: [640, 330] }),
          layer(text(line, { size: 26, weight: 500, fill: dim, font }), { position: [640, 412] })
        ]
      }), { effects: [tvSwitchOff({ duration: off })] })
    ]
  });
}

// ---- the film ----
export interface Shaders2FilmOptions extends Look {
  hold?: number;           // seconds each scene has. Default 3.6
  turn?: number;           // seconds a transition takes. Default 1
  fps?: number;            // Default 30
  music?: boolean | MusicOptions;
}
export function shaders2Film({ hold = 3.6, turn = 1, fps = 30, music = true, ...look }: Shaders2FilmOptions = {}): Composition {
  return composition({
    name: 'shaders2', size: FRAME, fps, background: '#000',
    layers: [
      sequence([
        layer(light(look), { duration: hold }), filmBurnCut({ duration: turn * 1.2, seed: 4 }),
        layer(weather(look), { duration: hold }), pageCurl({ duration: turn }),
        layer(picturesScene(look), { duration: hold }), doorway({ duration: turn }),
        layer(effectsScene(look), { duration: hold }), crossZoom({ duration: turn * 0.8 }),
        layer(endCard(look), { duration: 2.6 })
      ]),
      ...(music ? [score(music === true ? { style: 'ambient' } : music)] : [])
    ]
  });
}
// (rippleWipe, swirl, dreamyZoom and pixelDissolve are the others: swap any of them in above)

export default shaders2Film;
