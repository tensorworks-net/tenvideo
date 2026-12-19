// 3D in a film: words with depth, materials, shapes, a model that walks and runs, a 2D film on a screen in a 3D
// room, coloured lights and their shadows. Every scene is three.js drawing a description written here as values.
//
//   npx tenvideo render examples/3d.ts
//   npx tenvideo render examples/3d.ts --set music=false
//   npx tenvideo render examples/3d.ts --comp materialsFilm        the row of materials alone
//
// Each scene is a function with its values as options, to use in a film of your own:
//
//   import { materialsScene, titleScene } from './3d.ts';
//   layer(titleScene({ word: 'HELLO', metal: chrome() }), { duration: 5 })
//   layer(materialsScene({ samples: [{ name: 'Brass', material: metal({ color: '#d4a94e' }) }] }), { duration: 6 })
import {
  clamp, composition, crossfade, easeInOutCubic, easeOutBack, easeOutCubic, fade, group, layer, linearGradient, paint, rect, sequence, solid, text, tween,
  type Composition, type Group, type Layer, type Vec2
} from '@tensorworks-net/tenvideo';
import {
  ambient, box, chrome, cone, custom, cylinder, extrude, floor, glass, glowing, gold, group3d, matte, metal, model, orbit, plane, plastic, point, rubber, scene, sphere, spin, spot,
  sun, text3d, threePoint, torus,
  type MaterialOptions, type SceneObject, type SceneSource, type ShapeOptions, type Vec3
} from '@tensorworks-net/tenvideo-3d';
import { FRAME, heading, score, type Look, type MusicOptions } from './maps.ts';

const FONT = 'Inter, sans-serif';
const FOX = new URL('./assets/Fox.glb', import.meta.url).pathname;
const SPARKS = new URL('./lib/sparks.js', import.meta.url).pathname;
const smooth = (from: number, to: number, time: number) => { const t = clamp((time - from) / (to - from), 0, 1); return t * t * (3 - 2 * t); };
// a 2D layer held on a place in a 3D scene: where the camera puts that place, frame by frame
const pinned = (made: SceneSource, place: Vec3, shift: Vec2 = [0, 0]) => (time: number): Vec2 => {
  const [x, y] = made.project(place, time, FRAME) ?? [-9999, -9999];
  return [x + shift[0], y + shift[1]];
};

// ---- words with depth -------------------------------------------------------------------------------------------------
export interface TitleOptions extends Look {
  word?: string;                 // Default 'TENVIDEO'
  sub?: string;                  // the smaller word above it. Default '3D'
  line?: string;                 // the caption under the picture
  metal?: MaterialOptions;       // what the word is made of. Default gold
  glow?: string;                 // the colour the smaller word shines. Default '#ff3b6b'
  lamps?: [string, string];      // the two lamps going round. Default blue and magenta
  background?: string;           // Default '#06080c'
  sparks?: boolean;              // the drifting lights (a custom three.js object). Default true
}
// A word standing on a dark floor, lamps going round it, the camera coming in
export function titleScene({ word = 'TENVIDEO', sub = '3D', line = 'Models, materials, lights and cameras, as layers', metal: made = gold(), glow = '#ff3b6b', lamps = ['#3b82f6', '#d946ef'], background = '#06080c', sparks = true, ink = '#f8fafc', dim = '#a8b3c7', font = FONT }: TitleOptions = {}): Group {
  const lamp = (color: string, phase: number) => point({ color, intensity: 60, position: time => [Math.cos(time * 0.7 + phase) * 5.5, 1.6, Math.sin(time * 0.7 + phase) * 4 + 1.5] });
  const picture = scene({
    name: 'title', background, fog: { color: background, near: 9, far: 24 }, environmentIntensity: 0.5, environmentRotation: time => time * 14,
    objects: [
      text3d(word, { size: 1.35, depth: 0.42, bevel: 0.035, valign: 'bottom', font, material: made, position: [0, 0, 0] }),
      text3d(sub, { size: 1.05, depth: 0.2, bevel: 0.02, valign: 'bottom', font, material: glowing(glow, 1.25), position: [0, 1.45, -0.7] }),
      floor({ material: { color: '#10131a', roughness: 0.62, metalness: 0, envMapIntensity: 0.15 } }),
      ...(sparks ? [custom(SPARKS, { props: { color: '#ffd9a0', size: 0.035, speed: 5 } })] : [])
    ],
    lights: [sun({ color: '#ffe6c4', intensity: 2.2, direction: [-3, 6, 5], target: [0, 0.5, 0], shadow: { area: 7, radius: 4 } }), lamp(lamps[0], 0), lamp(lamps[1], Math.PI), point({ color: glow, intensity: 14, position: [0, 2.1, 0.3] })],
    camera: orbit({ target: [0, 1, 0], distance: tween(14.5, 10.5, { duration: 5, ease: easeOutCubic }), azimuth: time => -24 + time * 7, elevation: tween(4, 9, { duration: 5, ease: easeOutCubic }), fov: 30 })
  });
  return group({
    name: 'title', size: FRAME, background,
    layers: [
      layer(picture),
      layer(rect({ size: [FRAME.width, 260], fill: linearGradient([[0, 'rgba(6, 8, 12, 0)'], [1, 'rgba(6, 8, 12, 0.9)']], { angle: 180 }) }), { anchor: [0, 1], position: [0, FRAME.height] }),
      layer(text(line, { size: 34, weight: 500, fill: dim, font }), { position: [FRAME.width / 2, FRAME.height - 92], start: 1.2, enter: fade({ duration: 0.6 }) }),
      layer(text('@tensorworks-net/tenvideo-3d', { size: 26, weight: 700, fill: ink, font, letterSpacing: 4 }), { position: [FRAME.width / 2, FRAME.height - 146], start: 0.9, enter: fade({ duration: 0.6 }) })
    ]
  });
}

// ---- materials --------------------------------------------------------------------------------------------------------
export interface Sample { name: string; material: MaterialOptions }
export const SAMPLES: Sample[] = [
  { name: 'Matte', material: matte({ color: '#e2725b' }) },
  { name: 'Plastic', material: plastic({ color: '#2563eb' }) },
  { name: 'Rubber', material: rubber({ color: '#1f2937' }) },
  { name: 'Metal', material: metal({ color: '#b9c0c9' }) },
  { name: 'Chrome', material: chrome() },
  { name: 'Gold', material: gold() },
  { name: 'Glass', material: glass({ color: '#ffffff', attenuationColor: '#7dd3c8', attenuationDistance: 5, thickness: 1.1 }) }
];
export interface MaterialsOptions extends Look {
  samples?: readonly Sample[];
  gap?: number;                  // from one ball to the next, in units. Default 1.75
  backdrop?: string;             // Default '#dfe3ea'
  stand?: MaterialOptions;       // what the stands are made of
  title?: string;
  caption?: string;
}
// A row of balls, each of one material, with its name under it: the names are 2D layers pinned to 3D places
export function materialsScene({ samples = SAMPLES, gap = 1.75, backdrop = '#dfe3ea', stand = matte({ color: '#f4f5f7' }), title = 'Materials', caption = 'Rough to mirror, metal, lacquer, glass: three.js\'s physical materials, every value animatable', ink = '#111827', dim = '#4b5563', font = FONT }: MaterialsOptions = {}): Group {
  const across = (i: number) => (i - (samples.length - 1) / 2) * gap;
  const picture = scene({
    name: 'materials', background: backdrop, fog: { color: backdrop, near: 14, far: 34 }, environmentIntensity: 0.75, environmentRotation: time => 40 + time * 22,
    objects: [
      ...samples.flatMap((sample, i): SceneObject[] => [
        sphere({ name: sample.name, radius: 0.62, material: sample.material, position: [across(i), 1.02, 0], scale: tween(0.001, 1, { start: 0.15 + i * 0.1, duration: 0.6, ease: easeOutBack }) }),
        cylinder({ radius: 0.5, height: 0.4, material: stand, position: [across(i), 0.2, 0] })
      ]),
      floor({ material: matte({ color: backdrop }) })
    ],
    lights: threePoint({ key: 2.6, fill: 0.5, rim: 0.8, target: [0, 0.8, 0], shadow: { area: 9, radius: 5 } }),
    camera: orbit({ target: [0, 1.5, 0], distance: 13.2, azimuth: time => -10 + time * 2.6, elevation: 15, fov: 30 })
  });
  return group({
    name: 'materials', size: FRAME, background: backdrop,
    layers: [
      layer(picture),
      ...samples.map((sample, i) => layer(text(sample.name, { size: 27, weight: 700, fill: ink, font }), { name: sample.name, position: pinned(picture, [across(i), -0.02, 0.95], [0, 26]), start: 0.5 + i * 0.1, enter: fade({ duration: 0.4 }) })),
      ...heading(title, caption, { ink, dim, font })
    ]
  });
}

// The row of balls alone, as a film of its own
//   npx tenvideo render examples/3d.ts --comp materialsFilm
export function materialsFilm({ seconds = 8, fps = 30, ...materials }: MaterialsOptions & { seconds?: number; fps?: number } = {}): Composition {
  return composition({ name: 'materials', size: FRAME, fps, layers: [layer(materialsScene(materials), { duration: seconds })] });
}

// ---- shapes -----------------------------------------------------------------------------------------------------------
export const STAR = 'M0 -10 L2.9 -4 L9.5 -3.1 L4.7 1.5 L5.9 8.1 L0 5 L-5.9 8.1 L-4.7 1.5 L-9.5 -3.1 L-2.9 -4 Z';
export const HEART = 'M0 9 C-12 0 -8 -9 0 -4 C8 -9 12 0 0 9 Z';
export interface ShapesOptions extends Look {
  colors?: readonly string[];
  backdrop?: string;             // Default '#171532'
  star?: string;                 // SVG paths to give depth to
  heart?: string;
  word?: string;                 // Default 'Aa'
  title?: string;
  caption?: string;
}
// The shapes there are, each turning in its place: boxes, balls, rings, cones, and any path or word given depth
export function shapesScene({ colors = ['#f43f5e', '#f59e0b', '#10b981', '#38bdf8', '#a78bfa', '#f472b6', '#facc15', '#e2e8f0'], backdrop = '#171532', star = STAR, heart = HEART, word = 'Aa', title = 'Shapes', caption = 'Boxes, balls, rings and cones; any SVG path or any word, given depth', ink = '#f8fafc', dim = '#b4b8d4', font = FONT }: ShapesOptions = {}): Group {
  const tint = (i: number) => plastic({ color: colors[i % colors.length] });
  const makers: ((options: ShapeOptions) => SceneObject)[] = [
    options => box({ size: 1.1, radius: 0.12, ...options }),
    options => sphere({ radius: 0.68, segments: 10, ...options, material: { ...options.material, flat: true } }),
    options => torus({ radius: 0.5, tube: 0.2, ...options }),
    options => cone({ radius: 0.62, height: 1.25, ...options }),
    options => extrude(star, { size: 1.35, depth: 0.32, bevel: 0.05, ...options }),
    options => cylinder({ radius: 0.5, height: 1.15, ...options }),
    options => extrude(heart, { size: 1.3, depth: 0.36, bevel: 0.08, bevelSegments: 5, ...options }),
    options => text3d(word, { size: 1.15, depth: 0.3, bevel: 0.03, font, ...options })
  ];
  // (the flat ones turn about their upright, to show their depth; the round ones take turns about x and y)
  const axis = (i: number) => ([4, 6, 7].includes(i) || i % 2 === 0 ? 'y' as const : 'x' as const);
  const picture = scene({
    name: 'shapes', background: backdrop, fog: { color: backdrop, near: 11, far: 30 }, environmentIntensity: 0.6,
    objects: [
      // (each in a group: the group rises and bobs, the shape in it turns)
      ...makers.map((make, i) => group3d([make({ material: tint(i), rotation: spin({ axis: axis(i), speed: 34 + i * 5, from: [i === 2 ? 20 : 0, i * 25, 0] }) })], {
        position: time => [((i % 4) - 1.5) * 2.35, (i < 4 ? 1.75 : 1.05) + Math.sin(time * 1.5 + i * 0.9) * 0.1, i < 4 ? -1.25 : 1.35],
        scale: tween(0.001, 1, { start: 0.1 + i * 0.08, duration: 0.55, ease: easeOutBack })
      })),
      floor({ material: matte({ color: backdrop }) })
    ],
    lights: [...threePoint({ key: 2.8, fill: 0.5, rim: 1.2, target: [0, 1, 0], shadow: { area: 8, radius: 5 } }), ambient({ color: '#8b8cf8', intensity: 0.5 })],
    camera: orbit({ target: [0, 1.15, 0], distance: 12.2, azimuth: time => 12 - time * 3.2, elevation: 17, fov: 30 })
  });
  return group({ name: 'shapes', size: FRAME, background: backdrop, layers: [layer(picture), ...heading(title, caption, { ink, dim, font })] });
}

// ---- a model ----------------------------------------------------------------------------------------------------------
export interface Gait { clip: string; from: number; speed: number; label?: string }
export interface CreatureOptions extends Look {
  file?: string;                 // a glTF model with animations. Default: the Fox that comes with these examples
  gaits?: readonly Gait[];       // which animation from when, and how fast the ground goes by under it (units a second)
  size?: number;                 // its length, in units. Default 3.4
  turn?: number;                 // degrees it is turned from facing the camera. Default 68
  sky?: [string, string];
  ground?: string;
  title?: string;
  caption?: string;
}
// A model with its own animations, going from one to the next, on a floor that is only its shadow: the sky and
// the ground under it are ordinary 2D layers, and the stones it passes are 3D again
export function creatureScene({
  file = FOX, gaits = [{ clip: 'Survey', from: 0, speed: 0 }, { clip: 'Walk', from: 2.2, speed: 1.5 }, { clip: 'Run', from: 4.6, speed: 5.2 }], size = 3.4, turn = 68,
  sky = ['#fde7c3', '#f7b07a'], ground = '#d9a066', title = 'Models', caption = 'glTF, OBJ, STL, PLY and FBX; bones, and animations mixed from one into the next', ink = '#3b1d0c', dim = '#7a4a2a', font = FONT
}: CreatureOptions = {}): Group {
  const blend = 0.45;
  const weight = (i: number) => (time: number) => (i === 0 ? 1 : smooth(gaits[i].from, gaits[i].from + blend, time)) * (i === gaits.length - 1 ? 1 : 1 - smooth(gaits[i + 1].from, gaits[i + 1].from + blend, time));
  // how far the ground has gone by: each gait's speed, eased into from the one before
  const travelled = (time: number) => { let sum = 0; const step = 1 / 60; for (let t = 0; t < time; t += step) sum += gaits.reduce((speed, gait, i) => speed + gait.speed * weight(i)(t), 0) * step; return sum; };
  const stones = Array.from({ length: 16 }, (_, i) => ({ x: ((i * 7.31) % 22) - 11, z: -3.2 + ((i * 3.77) % 5.4), size: 0.14 + ((i * 0.37) % 0.2), turn: i * 47 })).filter(stone => Math.abs(stone.z) > 0.75);
  const picture = scene({
    name: 'creature', environmentIntensity: 0.7, tone: 'neutral',
    objects: [
      model(file, { fit: size, ground: true, rotation: [0, turn, 0], animation: gaits.map((gait, i) => ({ clip: gait.clip, weight: weight(i) })) }),
      ...stones.map(stone => box({ size: [stone.size * 1.6, stone.size, stone.size * 1.2], radius: stone.size * 0.3, material: matte({ color: '#8d6e4f' }), rotation: [0, stone.turn, 0], position: time => [((((stone.x - travelled(time)) % 22) + 33) % 22) - 11, stone.size / 2, stone.z] })),
      floor({ shadow: 0.42 })
    ],
    lights: [sun({ color: '#fff1dc', intensity: 3.2, direction: [-4, 6, 3], target: [0, 0, 0], shadow: { area: 12, radius: 4 } }), ambient({ color: '#ffd9b0', intensity: 0.6 })],
    camera: orbit({ target: [0, 1.05, 0], distance: 9.5, azimuth: time => -8 + time * 2.2, elevation: 7, fov: 30 })
  });
  const horizon = (picture.project([0, 0, -60], 0, FRAME) ?? [0, 620])[1];
  return group({
    name: 'creature', size: FRAME,
    layers: [
      layer(rect({ size: FRAME, fill: linearGradient([[0, sky[0]], [1, sky[1]]], { angle: 180 }) }), { name: 'sky' }),
      layer(rect({ size: [FRAME.width, FRAME.height - horizon], fill: ground }), { name: 'ground', anchor: [0, 0], position: [0, horizon] }),
      layer(picture),
      ...gaits.map((gait, i) => layer(text(gait.label ?? gait.clip, { size: 30, weight: 800, fill: ink, font, letterSpacing: 2 }), {
        name: gait.clip, anchor: [0, 0.5], position: [100, FRAME.height - 110], start: gait.from, duration: gaits[i + 1] ? gaits[i + 1].from - gait.from : undefined, enter: fade({ duration: 0.3 }), exit: fade({ duration: 0.3 })
      })),
      ...heading(title, caption, { ink, dim, font })
    ]
  });
}

// ---- a 2D film on a 3D screen -----------------------------------------------------------------------------------------
export interface ChartOptions { values?: readonly number[]; colors?: readonly string[]; title?: string; font?: string; size?: [number, number] }
// Something flat that moves: bars growing. A Tenvideo source like any other, which is the point
export function chart({ values = [0.42, 0.66, 0.5, 0.82, 0.61, 0.95, 0.74], colors = ['#38bdf8', '#818cf8'], title = 'Frames rendered', font = FONT, size = [1280, 800] }: ChartOptions = {}): Group {
  const [width, height] = size, left = 90, base = height - 110, room = height - 330, gap = (width - left * 2) / values.length;
  const bars = paint((ctx, { time }) => {
    values.forEach((value, i) => {
      const grown = easeOutCubic(clamp((time - 0.5 - i * 0.14) / 0.9, 0, 1)), tall = room * value * grown;
      const fill = ctx.createLinearGradient(0, base - tall, 0, base);
      fill.addColorStop(0, colors[0]); fill.addColorStop(1, colors[1] ?? colors[0]);
      ctx.fillStyle = fill;
      ctx.beginPath(); ctx.roundRect(left + i * gap + gap * 0.16, base - tall, gap * 0.68, tall, 12); ctx.fill();
    });
    ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.fillRect(left, base + 6, width - left * 2, 3);
  }, { size: [width, height] });
  return group({
    name: 'chart', size: [width, height], background: '#0f172a',
    layers: [
      layer(bars),
      layer(text(title, { size: 58, weight: 800, fill: '#f8fafc', font }), { anchor: [0, 0], position: [left, 70] }),
      layer(text('a Tenvideo group, drawn every frame', { size: 30, weight: 500, fill: '#94a3b8', font }), { anchor: [0, 0], position: [left + 2, 148] })
    ]
  });
}
export interface ScreenOptions extends Look {
  content?: Group;               // what the screen shows: anything Tenvideo draws. Default chart()
  backdrop?: [string, string];
  notes?: [string, string];      // the two notes pinned to the screen's corners
  title?: string;
  caption?: string;
}
// A slab with a film on its face, the camera going round it; notes pinned to its corners follow it
export function screenScene({ content = chart(), backdrop = ['#1e293b', '#020617'], notes = ['2D layers as a texture', 'A shadow on the film beneath'], title = '2D in 3D, 3D in 2D', caption = 'Any Tenvideo source is a texture; a scene is a layer, clear where nothing is', ink = '#f8fafc', dim = '#a8b3c7', font = FONT }: ScreenOptions = {}): Group {
  const wide = 4.8, tall = wide * ((content.size?.height ?? 800) / (content.size?.width ?? 1280)), lift = 1.95;
  const picture = scene({
    name: 'screen', environmentIntensity: 0.8, environmentRotation: time => time * 10,
    objects: [
      group3d([
        box({ size: [wide + 0.24, tall + 0.24, 0.16], radius: 0.07, material: metal({ color: '#30343c', roughness: 0.35 }) }),
        plane({ size: [wide, tall], material: { kind: 'unlit', map: content }, position: [0, 0, 0.082], castShadow: false })
      ], { position: [0, lift, 0], rotation: [-6, 0, 0] }),
      cylinder({ radius: 0.07, height: lift - tall / 2, material: metal({ color: '#30343c' }), position: [0, (lift - tall / 2) / 2, -0.12] }),
      cylinder({ radius: 0.9, height: 0.06, material: metal({ color: '#30343c' }), position: [0, 0.03, -0.12] }),
      sphere({ radius: 0.38, material: chrome(), position: [-3.1, 0.38, 1.1] }),
      torus({ radius: 0.36, tube: 0.13, material: gold(), position: [3.2, 0.5, 0.9], rotation: spin({ speed: 40 }) }),
      floor({ shadow: 0.5 })
    ],
    lights: [sun({ color: '#ffffff', intensity: 2.6, direction: [3, 7, 5], target: [0, 1, 0], shadow: { area: 9, radius: 5 } }), point({ color: '#38bdf8', intensity: 26, position: [-3.5, 2.5, 3] })],
    camera: orbit({ target: [0, 2.15, 0], distance: tween(11.8, 10.6, { duration: 7, ease: easeInOutCubic }), azimuth: tween(32, -24, { duration: 7, ease: easeInOutCubic }), elevation: 9, fov: 30 })
  });
  const note = (words: string, place: Vec3, shift: Vec2, start: number) => [
    layer(rect({ size: [14, 14], radius: 7, fill: '#facc15' }), { name: `${words} dot`, position: pinned(picture, place), start, enter: fade({ duration: 0.3 }) }),
    layer(text(words, { size: 28, weight: 700, fill: ink, font }), { name: words, anchor: [shift[0] < 0 ? 1 : 0, 0.5], position: pinned(picture, place, shift), start, enter: fade({ duration: 0.3 }) })
  ];
  return group({
    name: 'screen', size: FRAME,
    layers: [
      layer(rect({ size: FRAME, fill: linearGradient([[0, backdrop[0]], [1, backdrop[1]]], { angle: 180 }) }), { name: 'backdrop' }),
      layer(rect({ size: [FRAME.width, 300], fill: linearGradient([[0, 'rgba(56, 189, 248, 0)'], [1, 'rgba(56, 189, 248, 0.14)']], { angle: 180 }) }), { name: 'floor light', anchor: [0, 1], position: [0, FRAME.height] }),
      layer(picture),
      ...note(notes[0], [wide / 2 + 0.12, lift + tall / 2, 0.08], [22, -4], 1.6),
      ...note(notes[1], [-1.6, 0, 1.9], [22, 0], 2.6),
      ...heading(title, caption, { ink, dim, font })
    ]
  });
}

// ---- lights -----------------------------------------------------------------------------------------------------------
export interface LightsOptions extends Look {
  colors?: readonly string[];    // one spot each. Default red, green and blue: together they are white
  power?: number;                // Default 420
  title?: string;
  caption?: string;
}
// White things in a dark room under coloured spots that go round: where two meet the colours add, and each
// thing has a shadow of every colour
export function lightsScene({ colors = ['#ff2a2a', '#22ff44', '#2a5cff'], power = 420, title = 'Lights and shadows', caption = 'Suns, lamps and spots that move and change colour, each casting its own shadows', ink = '#f8fafc', dim = '#a8b3c7', font = FONT }: LightsOptions = {}): Group {
  const white = matte({ color: '#f1f1f1', roughness: 0.75 });
  const picture = scene({
    name: 'lights', background: '#030305', environment: false, tone: 'aces', exposure: 1.05,
    objects: [
      sphere({ radius: 0.8, material: white, position: [0, 0.8, 0] }),
      box({ size: [0.9, 1.7, 0.9], radius: 0.05, material: white, position: [-2.3, 0.85, -0.6], rotation: [0, 24, 0] }),
      cone({ radius: 0.7, height: 1.6, material: white, position: [2.3, 0.8, -0.4] }),
      torus({ radius: 0.5, tube: 0.17, material: white, position: [-1.1, 0.67, 1.9], rotation: spin({ speed: 30 }) }),
      cylinder({ radius: 0.42, height: 1.1, material: white, position: [1.4, 0.55, 1.8] }),
      floor({ material: matte({ color: '#e8e8e8' }) })
    ],
    lights: [
      ...colors.map((color, i) => spot({
        color, intensity: power, angle: 26, penumbra: 0.55, shadow: { size: 2048, radius: 4 }, target: [0, 0.3, 0.4],
        position: time => { const turn = time * 0.55 + (i * Math.PI * 2) / colors.length; return [Math.cos(turn) * 4.6, 7.2, Math.sin(turn) * 4.6 + 0.4]; }
      })),
      ambient({ color: '#8090ff', intensity: 0.05 })
    ],
    camera: orbit({ target: [0, 0.7, 0.4], distance: 12.5, azimuth: time => 14 - time * 3, elevation: 24, fov: 30 })
  });
  return group({ name: 'lights', size: FRAME, background: '#030305', layers: [layer(picture), ...heading(title, caption, { ink, dim, font })] });
}

// ---- the end ----------------------------------------------------------------------------------------------------------
export interface EndOptions extends Look { title?: string; line?: string; credit?: string }
export function endScene({ title = '@tensorworks-net/tenvideo-3d', line = 'Drawn by three.js, in the Chromium Playwright already brings', credit = 'Fox: PixelMannen (CC0), rigged and animated by tomkranis, glTF by AsoboStudio and scurest (CC BY 4.0)', ink = '#f8fafc', dim = '#a8b3c7', font = FONT }: EndOptions = {}): Group {
  const picture = scene({
    name: 'end', environmentIntensity: 1.5, environmentRotation: time => time * 30,
    objects: [text3d(title, { size: 1, depth: 0.22, bevel: 0.02, font, weight: 700, material: chrome({ roughness: 0.16 }), rotation: time => [0, -10 + time * 5, 0] })],
    lights: [sun({ intensity: 4, direction: [2, 3, 5], shadow: false })],
    camera: { position: [0, 0.1, 13], target: [0, -0.35, 0], fov: 30 }
  });
  return group({
    name: 'end', size: FRAME, background: '#06080c',
    layers: [
      layer(picture, { enter: fade({ duration: 0.5 }) }),
      layer(text(line, { size: 30, weight: 500, fill: dim, font }), { position: [FRAME.width / 2, 650], start: 0.3, enter: fade({ duration: 0.5 }) }),
      layer(text(credit, { size: 20, weight: 500, fill: 'rgba(168, 179, 199, 0.7)', font }), { position: [FRAME.width / 2, FRAME.height - 60], start: 0.5, enter: fade({ duration: 0.5 }) })
    ]
  });
}

// ---- the film ---------------------------------------------------------------------------------------------------------
export interface ThreeDFilmOptions extends Look {
  music?: boolean | MusicOptions;        // Default true
  turn?: number;                         // seconds each scene takes to give way to the next. Default 0.6
  fps?: number;                          // Default 30
}
export function threeDFilm({ music = true, turn = 0.6, fps = 30, font = FONT }: ThreeDFilmOptions = {}): Composition {
  return composition({
    name: '3d', size: FRAME, fps, background: '#000',
    layers: [
      solid('#000'),
      sequence([
        layer(titleScene({ font }), { duration: 5.4 }), crossfade({ duration: turn }),
        layer(materialsScene({ font }), { duration: 6.4 }), crossfade({ duration: turn }),
        layer(shapesScene({ font }), { duration: 6 }), crossfade({ duration: turn }),
        layer(creatureScene({ font }), { duration: 7.6 }), crossfade({ duration: turn }),
        layer(screenScene({ font }), { duration: 7.4 }), crossfade({ duration: turn }),
        layer(lightsScene({ font }), { duration: 6.4 }), crossfade({ duration: turn }),
        layer(endScene({ font }), { duration: 3.6 })
      ]),
      ...(music ? [score(music === true ? { style: 'cinematic', seed: 31 } : music)] : [])
    ]
  });
}

export default threeDFilm;
