// Morph: three scenes made of ordinary shapes, with no cut between them. Across each join the shapes of one scene
// turn into the shapes of the next: three dots stretch into three bars, one bar opens into a ring and the other
// two fold into a star.
//
//   npx tenvideo render examples/morph.ts
//   npx tenvideo render examples/morph.ts --set hold=1.5 --set turn=0.8
//
// Nothing here is special to morphing. A scene is a group of layers, and `morph()` between two groups pairs their
// layers up by name: here, in the order they are listed (first with first; when one scene has fewer, the rest go
// to its last). Give `morph({ pairs: [['one', 'star'], …] })` to say which becomes which yourself.
//
// Every scene is exported, with its values as options:
//
//   import { bars, dots } from './morph.ts';
//   sequence([layer(dots({ colors: ['#fff', '#fff', '#fff'] }), { duration: 3 }), morph(), layer(bars({ values: [0.2, 0.9, 0.5] }), { duration: 3 })])
import { composition, ellipse, group, layer, morph, path, pop, rect, sequence, text, type Composition, type Group, type Layer, type MorphOptions, type Vec2 } from '@tensorworks-net/tenvideo';

export const FRAME = { width: 1280, height: 720 };
const NAMES = ['one', 'two', 'three'];

export interface SceneOptions {
  colors?: string[];       // one for each shape
  background?: string;
  ink?: string;            // the caption's colour
  caption?: string;
  font?: string;
}
const words = (caption: string, ink: string, font = 'Inter, sans-serif'): Layer =>
  layer(text(caption, { size: 30, weight: 600, fill: ink, font, letterSpacing: 8 }), { name: 'caption', position: [FRAME.width / 2, 628] });

// Three dots in a row, bobbing one after another
export interface DotsOptions extends SceneOptions {
  radius?: number;         // Default 64
  gap?: number;            // between their middles. Default 230
  entrance?: boolean;      // pop in, one by one: for a scene nothing morphs into. Default false
}
export function dots({ colors = ['#fb7185', '#fbbf24', '#2dd4bf'], background = '#0f172a', ink = '#94a3b8', caption = 'THREE DOTS', font, radius = 64, gap = 230, entrance = false }: DotsOptions = {}): Group {
  return group({
    name: 'dots', size: FRAME, background,
    layers: [
      ...colors.slice(0, 3).map((color, n) => layer(ellipse({ size: [radius * 2, radius * 2], fill: color }), {
        name: NAMES[n],
        position: (time): Vec2 => [FRAME.width / 2 + (n - 1) * gap, 330 - 22 * Math.max(0, Math.sin(time * 4 - n * 0.9))],
        enter: entrance ? pop({ duration: 0.45 }) : undefined, start: entrance ? 0.15 * n : 0
      })),
      words(caption, ink, font)
    ]
  });
}

// Three bars standing on a line, breathing a little
export interface BarsOptions extends SceneOptions {
  values?: number[];       // how tall each is, 0 to 1. Default [0.45, 1, 0.7]
  width?: number;          // Default 120
  height?: number;         // of the tallest it could be. Default 360
}
export function bars({ colors = ['#38bdf8', '#818cf8', '#e879f9'], background = '#1e1b4b', ink = '#a5b4fc', caption = 'THREE BARS', font, values = [0.45, 1, 0.7], width = 120, height = 360 }: BarsOptions = {}): Group {
  return group({
    name: 'bars', size: FRAME, background,
    layers: [
      ...colors.slice(0, 3).map((color, n) => layer(rect({ size: [width, Math.max(width / 2, height * (values[n] ?? 0.5))], radius: 18, fill: color }), {
        name: NAMES[n],
        // (standing on its base, which stays put while it breathes)
        anchor: [0.5, 1], position: [FRAME.width / 2 + (n - 1) * (width + 60), 520],
        scale: (time): Vec2 => [1, 1 + 0.05 * Math.sin(time * 3 + n * 1.3)]
      })),
      words(caption, ink, font)
    ]
  });
}

// A star in a ring. The star is an SVG path: any path can morph
export interface BadgeOptions extends SceneOptions {
  points?: number;         // of the star. Default 5
  size?: number;           // of the ring. Default 380
}
export function badge({ colors = ['#fde68a', '#f59e0b'], background = '#451a03', ink = '#fcd34d', caption = 'ONE STAR', font, points = 5, size = 380 }: BadgeOptions = {}): Group {
  const box = size * 0.62, middle = box / 2;
  // (from its top point, clockwise: the way round the other shapes go, so nothing twists on the way)
  const corners = Array.from({ length: points * 2 }, (_, i) => {
    const angle = -Math.PI / 2 + (i * Math.PI) / points, reach = i % 2 ? middle * 0.42 : middle;
    return `${(middle + reach * Math.cos(angle)).toFixed(2)} ${(middle + reach * Math.sin(angle)).toFixed(2)}`;
  });
  return group({
    name: 'badge', size: FRAME, background,
    layers: [
      layer(ellipse({ size: [size, size], stroke: colors[0], strokeWidth: 14 }), { name: 'ring', position: [FRAME.width / 2, 320], scale: time => 1 + 0.025 * Math.sin(time * 3) }),
      layer(path(`M${corners.join(' L')} Z`, { size: [box, box], fill: colors[1] ?? colors[0] }), { name: 'star', position: [FRAME.width / 2, 320], rotation: time => 6 * Math.sin(time * 2) }),
      words(caption, ink, font)
    ]
  });
}

export interface MorphFilmOptions {
  scenes?: Group[];        // Default: dots, bars, badge
  hold?: number;           // seconds each scene has to itself. Default 2
  turn?: number;           // seconds one takes to turn into the next. Default 1.1
  fps?: number;            // Default 30
  morphing?: MorphOptions; // anything else for morph(): pairs, stagger, ease…
}
export function morphFilm({ scenes = [dots({ entrance: true }), bars(), badge()], hold = 2, turn = 1.1, fps = 30, morphing }: MorphFilmOptions = {}): Composition {
  return composition({
    name: 'morph', size: FRAME, fps,
    layers: [sequence(scenes.flatMap((scene, n) => {
      // (a scene is on screen for its hold and for the turns either side of it)
      const clip = layer(scene, { duration: hold + (n > 0 ? turn : 0) + (n < scenes.length - 1 ? turn : 0) });
      return n ? [morph({ duration: turn, ...morphing }), clip] : [clip];
    }))]
  });
}

export default morphFilm;
