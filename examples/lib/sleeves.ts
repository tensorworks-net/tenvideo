// Sleeves for blank video cassettes, in the manner of the 1980s: six designs, each a function that returns a
// source, each with its words, colours and tempo as options. Drawn with the Canvas API; nothing is a file.
//
//   import { kubik, spektra } from './lib/sleeves.ts';
//
//   layer(spektra())                                                        as it comes
//   layer(spektra({ brand: 'AURORA', length: 'E-240', colors: ['#f0abfc', '#c4b5fd', '#93c5fd'] }))
//   layer(kubik({ levels: 4, bpm: 128 }), { scale: 0.5, effects: [blur(2)] })   and it is a layer like any other
//
// Every sleeve is 854×480 units (`SLEEVE`) and moves to a beat: give it the `bpm` of the music it plays over and
// start its layer on a beat.
//
// A sleeve is made of named parts (the core's `parted`), so that in a sequence one can turn into the next:
//
//   sequence([layer(spektra(), { duration: 5 }), morph(), layer(halcyon({ settled: ['sun'] }), { duration: 5 })])
//
// and the stripes of the first bend round into the bands of the second's sun. Each sleeve's notes say what its
// parts are called. To make another design, give `sleeve()` a background and a list of parts.
import { easeInOutCubic, easeOutBack, easeOutBounce, mixColor, outline, pairsBetween, parted, seeded, type MorphPair, type Outline, type Part, type Parted, type PartFrame, type Vec2 } from '@tensorworks-net/tenvideo';
import { beatNumber, beatPulse, clamp01, print, TAU } from './draw.ts';

const { arc, box, circle, line, polygon, trim } = outline;

export const SLEEVE = { width: 854, height: 480 };
const W = SLEEVE.width, H = SLEEVE.height;

// What every sleeve takes
export interface SleeveOptions {
  brand?: string;          // the name on it
  grade?: string;          // the line under the name
  length?: string;         // the tape's length, as sleeves give it: 'T-120', 'E-180'
  note?: string;           // the small print
  colors?: string[];       // the design's colours (how many and what for is in each sleeve's own notes)
  background?: string;
  bpm?: number;            // the tempo it moves to. Default 100
  ahead?: number;          // start this many seconds in: already drawn, and moving. Default 0
  edge?: boolean;          // a hairline round it, so a dark sleeve shows on a dark ground. Default false
  settled?: boolean | string[];   // parts that are there from the start, without their entrance: what something morphs into
  name?: string;           // for logs. Default: the brand
}
// Any of them, for code that takes "a sleeve" without minding which
// A sleeve is a parted picture that also says which design it is, whatever it is called (for `pairings`, below)
export type Sleeve = Parted & { design?: string };
export type SleeveMaker = (options?: SleeveOptions) => Sleeve;

// A sleeve from its parts, back to front (a part is the core's `Part`: a name, and its outlines or a draw function)
export function sleeve(background: string, parts: Part[], heroes: (string | string[])[], { ahead = 0, edge = false, settled, name, design }: Pick<SleeveOptions, 'ahead' | 'edge' | 'settled' | 'name'> & { design?: string } = {}): Sleeve {
  // (started `ahead` seconds in: every part is told a later time, and its entrances began that much sooner)
  const later = (frame: PartFrame): PartFrame => ({ ...frame, time: frame.time + ahead, enter: (start, length, ease) => frame.enter(start - ahead, length, ease) });
  const all = parts.map((part): Part => (ahead ? { name: part.name, outlines: part.outlines && (frame => part.outlines!(later(frame))), draw: part.draw && ((ctx, frame) => part.draw!(ctx, later(frame))) } : part));
  if (edge) all.push({ name: 'edge', draw(ctx) { ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)'; ctx.lineWidth = 7; ctx.strokeRect(0, 0, W, H); } });
  return Object.assign(parted({ size: SLEEVE, background, parts: all, heroes, settled, name }), { design });
}

// (type comes in from a little to one side)
const arriving = ({ enter }: PartFrame, start: number) => { const alpha = enter(start, 0.45); return { alpha, shift: -18 * (1 - alpha) }; };

// ---- SPEKTRA: stripes, turning a corner ----------------------------------------------------------------------------
// Parts: 'stripes' (outlines), 'glint', 'type'
export interface SpektraOptions extends SleeveOptions {
  // colors: one per stripe, top to bottom, as many as you like
  ink?: string;            // the type. Default white
  muted?: string;          // the small type
  thickness?: number;      // of a stripe. Default 15
  gap?: number;            // between stripes. Default 3
  corner?: [number, number];   // where the top stripe turns. Default [360, 236]
  glint?: boolean;         // a light that runs along each stripe once it is drawn. Default true
}
export function spektra({
  brand = 'SPEKTRA', grade = 'HIGH GRADE', length = 'T-120', note = 'VIDEO CASSETTE  ·  2 HRS SP  ·  6 HRS EP',
  colors = ['#e11d48', '#f97316', '#facc15', '#22c55e', '#06b6d4', '#3b82f6', '#8b5cf6'], background = '#0b0b0f',
  ink = '#fff', muted = '#a1a1aa', thickness = 15, gap = 3, corner = [360, 236], glint = true, name = brand, ...common
}: SpektraOptions = {}): Sleeve {
  const pitch = thickness + gap;
  // (stripes that stay parallel round a 45° bend turn a little later the lower they are)
  const paths = colors.map((_, i) => {
    const offset = i * pitch, x = corner[0] + offset * Math.tan(Math.PI / 8), y = corner[1] + offset, rise = y + 40;
    return { points: [[-40, y], [x, y], [x + rise, y - rise]] as Vec2[], run: x + 40 + rise * Math.SQRT2 };
  });
  return sleeve(background, [
    { name: 'stripes', outlines: ({ enter }) => colors.map((color, i) => line(trim(paths[i].points, enter(0.07 * i, 1.1, easeInOutCubic)), { stroke: color, width: thickness })) },
    { name: 'glint', draw(ctx, { time, settled }) {
      const since = settled ? time : time - 1.5;
      if (!glint || since <= 0) return;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.38)';
      ctx.lineWidth = thickness;
      paths.forEach(({ points, run }, i) => {
        ctx.setLineDash([46, run * 2]);
        ctx.lineDashOffset = -(((((since * 420 - i * 34) % (run + 400)) + run + 400) % (run + 400)) - 46);
        ctx.beginPath();
        points.forEach(([x, y], n) => (n ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        ctx.stroke();
      });
    } },
    { name: 'type', draw(ctx, frame) {
      const first = arriving(frame, 0.5), then = arriving(frame, 0.8);
      print(ctx, brand, 46 + first.shift, 84, { size: 58, color: ink, slant: 0.2, wide: 1.2, alpha: first.alpha });
      print(ctx, grade, 50 + then.shift, 112, { size: 14, spacing: 5, color: muted, weight: 600, alpha: then.alpha });
      print(ctx, length, 810 - then.shift, 432, { size: 96, color: ink, align: 'right', slant: 0.2, alpha: then.alpha });
      print(ctx, note, 50, 440, { size: 11, spacing: 3, color: muted, weight: 600, alpha: 0.75 * frame.enter(1.1, 0.5) });
    } }
  ], ['stripes'], { name, design: 'spektra', ...common });
}

// ---- HALCYON: a sun coming up over water ---------------------------------------------------------------------------
// Parts: 'rays', 'sun' (outlines), 'water' (outlines), 'type'
export interface HalcyonOptions extends SleeveOptions {
  // colors: the sun's bands from the outside in, as many as you like. The brand takes the first, the length the third
  rays?: string;           // the colour of the rays behind it
  horizon?: number;        // how far down the water starts. Default 326
}
export function halcyon({
  brand = 'HALCYON', grade = 'EXTRA QUALITY', length = 'E-180', note = 'VIDEO CASSETTE  ·  180 MIN',
  colors = ['#1e2a5a', '#6d2a6e', '#b3264f', '#e2472f', '#f28a1c', '#f9c22e', '#fdeb8f'], background = '#f2e8d0',
  rays = '#e8dab8', horizon = 326, bpm = 100, name = brand, ...common
}: HalcyonOptions = {}): Sleeve {
  const cx = W / 2, count = colors.length, pick = (i: number) => colors[Math.min(i, count - 1)];
  return sleeve(background, [
    // rays, turning slowly behind it
    { name: 'rays', draw(ctx, { time: t, enter }) {
      ctx.beginPath();
      ctx.rect(0, 0, W, horizon);
      ctx.clip();
      ctx.fillStyle = rays;
      const spokes = 22, reach = 640 * enter(0.15, 1.2);
      for (let i = 0; i < spokes; i++) {
        const angle = (i / spokes) * TAU + t * 0.09;
        ctx.beginPath();
        ctx.moveTo(cx, horizon);
        ctx.arc(cx, horizon, reach, angle, angle + TAU / spokes / 2);
        ctx.closePath();
        ctx.fill();
      }
    } },
    // (each band is an arc as thick as the band is wide, and the innermost one thick enough to be a half disc: a
    // stripe can bend round into one. They sweep over from the left, one after another)
    { name: 'sun', outlines: ({ time: t, enter }) => colors.map((color, i) => {
      const swell = (0.9 + 0.1 * enter(0, 1, easeOutBack)) * (1 + 0.012 * beatPulse(t, bpm)), outer = 254 - (i * 238) / count, wide = i === count - 1 ? outer : 238 / count + 1;
      const whole = arc(cx, horizon, (outer - wide / 2) * swell, Math.PI, TAU, { stroke: color, width: wide * swell });
      return { ...whole, points: trim(whole.points, enter(0.07 * i, 0.75, easeInOutCubic)) };
    }) },
    // its reflection: bars that narrow as they come toward us, and shimmer
    { name: 'water', outlines: ({ time: t, enter }) => colors.map((color, i) => {
      const half = Math.max(0.01, (246 - (i * 217) / count) * (0.92 + 0.08 * Math.sin(t * 2.4 + i * 0.9)) * enter(0.55 + 0.06 * i, 0.6));
      return box(cx - half, horizon + 9 + (i * 105) / count, half * 2, Math.min(8, 56 / count), { fill: color });
    }) },
    { name: 'type', draw(ctx, frame) {
      const first = arriving(frame, 0.5), then = arriving(frame, 0.8);
      print(ctx, brand, 44 + first.shift, 64, { size: 44, color: pick(0), wide: 1.15, alpha: first.alpha });
      print(ctx, length, 812 - then.shift, 64, { size: 44, color: pick(2), align: 'right', alpha: then.alpha });
      print(ctx, grade, 46 + then.shift, 88, { size: 12, spacing: 5, color: pick(1), weight: 700, alpha: then.alpha });
      print(ctx, note, cx, 462, { size: 11, spacing: 4, color: pick(0), weight: 700, align: 'center', alpha: frame.enter(1.1, 0.5) });
    } }
  ], ['sun', 'water'], { name, design: 'halcyon', ...common });
}

// ---- VEKTOR: a wire shape turning over a floor that never ends -----------------------------------------------------
// Parts: 'sky', 'floor', 'rows' (outlines: the lines across the floor), 'shape' (outlines: its twelve edges), 'type'
export interface VektorOptions extends SleeveOptions {
  // colors: the sky, from the top down to the horizon (four)
  floor?: string;          // the ground's colour
  grid?: string;           // …and its lines'
  wire?: string;           // the shape's lines
  glow?: string;           // …and the light round them
  ink?: string;            // the brand
  accent?: string;         // the length
  spin?: number;           // how fast the shape turns, in radians a second. Default 1.3
  speed?: number;          // how fast the floor comes toward us, in rows a second. Default 1.1
  stars?: number;          // Default 60
  seed?: number;           // where the stars are
}
const corners: [number, number, number][] = [[1, 0, 0], [-1, 0, 0], [0, 1.25, 0], [0, -1.25, 0], [0, 0, 1], [0, 0, -1]];
export function vektor({
  brand = 'VEKTOR', grade = 'SUPER HG  ·  VIDEO CASSETTE', length = 'T-160', note = '',
  colors = ['#0d0628', '#3b0f6b', '#c2257f', '#ff8a3d'], background = '#07031a', floor = background,
  grid = '#ff4fd8', wire = '#a5f3fc', glow = '#22d3ee', ink = '#fff', accent = '#ffd23f',
  spin = 1.3, speed = 1.1, stars = 60, seed = 7, bpm = 100, name = brand, ...common
}: VektorOptions = {}): Sleeve {
  const horizon = 292, cx = W / 2, rows = 12, random = seeded(seed), stops = [0, 0.55, 0.86, 1];
  const sky = Array.from({ length: stars }, () => ({ x: random() * W, y: random() * 230, size: 0.6 + random() * 1.3, phase: random() * TAU }));
  return sleeve(background, [
    { name: 'sky', draw(ctx, { time: t, enter }) {
      const fill = ctx.createLinearGradient(0, 0, 0, horizon);
      colors.forEach((color, i) => fill.addColorStop(colors.length === stops.length ? stops[i] : i / Math.max(1, colors.length - 1), color));
      ctx.fillStyle = fill;
      ctx.fillRect(0, 0, W, horizon);
      ctx.fillStyle = '#fff';
      const all = ctx.globalAlpha;
      for (const star of sky) {
        ctx.globalAlpha = all * clamp01((0.35 + 0.45 * Math.sin(t * 2.2 + star.phase)) * enter(0, 0.8));
        ctx.fillRect(star.x, star.y, star.size, star.size);
      }
    } },
    // the floor rolls out toward us, then keeps coming
    { name: 'floor', draw(ctx, { enter }) {
      ctx.fillStyle = floor;
      ctx.fillRect(0, horizon, W, H - horizon);
      ctx.beginPath();
      ctx.rect(0, horizon, W, (H - horizon) * enter(0, 0.9));
      ctx.clip();
      ctx.strokeStyle = ctx.shadowColor = grid;
      ctx.shadowBlur = 6;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      for (let k = -16; k <= 16; k++) { ctx.moveTo(cx + k * 13, horizon); ctx.lineTo(cx + k * 150, H); }
      ctx.stroke();
    } },
    { name: 'rows', outlines({ time: t, enter }) {
      const passed = t * speed, shown = horizon + (H - horizon) * enter(0, 0.9);
      // (each line keeps its place in the list from the horizon to our feet, and only then starts again)
      return Array.from({ length: rows }, (_, slot): Outline => {
        const depth = ((((slot + passed) % rows) + rows) % rows) / rows, y = horizon + (H - horizon) * depth ** 2.4;
        return line([[0, y], [W, y]], { stroke: grid, width: 1.4, glow: grid, blur: 6, alpha: y <= shown ? Math.min(1, depth * 6) * (0.25 + 0.75 * depth) : 0 });
      });
    } },
    // the shape: eight faces, turning
    { name: 'shape', outlines({ time: t, enter }) {
      const size = Math.max(0.01, 68 * enter(0.35, 0.7, easeOutBack) * (1 + 0.05 * beatPulse(t, bpm))), turn = t * spin, tilt = 0.38;
      const points = corners.map(([x, y, z]) => {
        const x1 = x * Math.cos(turn) + z * Math.sin(turn), z1 = z * Math.cos(turn) - x * Math.sin(turn);
        return [cx + x1 * size, 176 + 7 * Math.sin(t * 2) + (y * Math.cos(tilt) - z1 * Math.sin(tilt)) * size, y * Math.sin(tilt) + z1 * Math.cos(tilt)];
      });
      const edges: Outline[] = [];
      for (let a = 0; a < 6; a++) for (let b = a + 1; b < 6; b++) {
        if (a >> 1 === b >> 1) continue;                                       // opposite corners share no edge
        edges.push(line([[points[a][0], points[a][1]], [points[b][0], points[b][1]]], {
          stroke: wire, width: 2.6, glow, blur: 12, join: 'round', cap: 'round',
          alpha: 0.45 + 0.55 * clamp01(0.5 - ((points[a][2] + points[b][2]) / 2) * 0.6)      // fainter at the back
        }));
      }
      return edges;
    } },
    { name: 'type', draw(ctx, frame) {
      const then = arriving(frame, 0.8);
      print(ctx, brand, cx + 9, 58, { size: 40, spacing: 18, color: ink, align: 'center', alpha: frame.enter(0.5, 0.5) });
      print(ctx, [grade, note].filter(Boolean).join('  ·  '), 42 + then.shift, 456, { size: 12, spacing: 4, color: wire, weight: 700, alpha: then.alpha });
      print(ctx, length, 814 - then.shift, 458, { size: 42, color: accent, align: 'right', slant: 0.18, alpha: then.alpha });
    } }
  ], ['shape', 'rows'], { name, design: 'vektor', ...common });
}

// ---- KUBIK: blocks dropping into a corner --------------------------------------------------------------------------
// Parts: 'pinstripes', 'bars' (outlines), 'blocks' (outlines: three faces a block), 'type'
export interface KubikOptions extends SleeveOptions {
  // colors: the blocks' paints, used in turn. The three bars under the brand take the first three
  stripe?: string;         // the pinstripe on the background
  ink?: string;            // the brand
  accent?: string;         // the length. Default: the second colour
  muted?: string;          // the small type
  levels?: number;         // how high the pile is: 3 is ten blocks, 4 is twenty. Default 3
  side?: number;           // a block's edge. Default 52 (smaller for a higher pile)
  center?: [number, number];   // where the pile's top block's nearest corner lands, two levels up. Default [596, 262]
}
export function kubik({
  brand = 'KUBIK', grade = 'PRO-X  ·  HIGH RESOLUTION', length = 'T-120', note = 'VIDEO CASSETTE',
  colors = ['#ec4899', '#facc15', '#14b8a6', '#fb923c', '#8b5cf6', '#38bdf8'], background = '#272c33',
  stripe = '#2f353e', ink = '#fff', accent = colors[1 % colors.length], muted = '#9aa3ad', levels = 3, side = 52 * Math.min(1, 3 / levels), center = [596, 262],
  bpm = 100, name = brand, ...common
}: KubikOptions = {}): Sleeve {
  const blocks: { i: number; j: number; k: number; order: number }[] = [];
  for (let k = 0; k < levels; k++) for (let sum = 0; sum < levels - k; sum++) for (let i = 0; i <= sum; i++) blocks.push({ i, j: sum - i, k, order: blocks.length });
  // (drawn from the back and the bottom forward, whatever order they fall in)
  blocks.sort((a, b) => a.i + a.j + a.k - (b.i + b.j + b.k) || a.k - b.k);
  const across = side * Math.cos(Math.PI / 6), every = Math.min(0.13, 1.2 / blocks.length), landedBy = 0.1 + blocks.length * every + 0.55;
  return sleeve(background, [
    { name: 'pinstripes', draw(ctx) {
      ctx.strokeStyle = stripe;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = -H; x < W; x += 7) { ctx.moveTo(x, H); ctx.lineTo(x + H, 0); }
      ctx.stroke();
    } },
    { name: 'bars', outlines: ({ enter }) => colors.slice(0, 3).map((color, n) => box(48, 186 + n * 15, Math.max(0.01, 250 * enter(0.9 + n * 0.1, 0.7, easeInOutCubic)), 7, { fill: color })) },
    { name: 'blocks', outlines({ time: t, settled, enter }) {
      // (once they have all landed, one lights on every beat)
      const lit = settled || t > landedBy ? beatNumber(t, bpm) % blocks.length : -1;
      return blocks.flatMap(({ i, j, k, order }) => {
        const start = 0.1 + order * every, alpha = enter(start, 0.12);
        const x = center[0] + (i - j) * across, y = center[1] + ((i + j) * side) / 2 - k * side - 330 * (1 - enter(start, 0.55, easeOutBounce));
        const color = colors[(i * 2 + j + k * 3) % colors.length], shine = order === lit ? 0.4 * beatPulse(t, bpm) : 0;
        return [
          polygon([[x, y - side], [x + across, y - side / 2], [x, y], [x - across, y - side / 2]], { alpha, fill: mixColor(color, '#ffffff', 0.2 + shine) }),
          polygon([[x - across, y - side / 2], [x, y], [x, y + side], [x - across, y + side / 2]], { alpha, fill: shine ? mixColor(color, '#ffffff', shine) : mixColor(color, '#000000', 0.16) }),
          polygon([[x, y], [x + across, y - side / 2], [x + across, y + side / 2], [x, y + side]], { alpha, fill: shine ? mixColor(color, '#ffffff', shine * 0.5) : mixColor(color, '#000000', 0.36) })
        ];
      });
    } },
    { name: 'type', draw(ctx, frame) {
      const first = arriving(frame, 0.4), then = arriving(frame, 0.7);
      print(ctx, brand, 44 + first.shift, 116, { size: 68, color: ink, slant: 0.2, wide: 1.2, alpha: first.alpha });
      print(ctx, grade, 48 + then.shift, 144, { size: 12, spacing: 4, color: muted, weight: 700, alpha: then.alpha });
      print(ctx, length, 44 + then.shift, 424, { size: 76, color: accent, slant: 0.2, alpha: then.alpha });
      print(ctx, note, 50, 448, { size: 11, spacing: 5, color: muted, weight: 700, alpha: frame.enter(1.1, 0.5) });
    } }
  ], ['blocks', 'bars'], { name, design: 'kubik', ...common });
}

// ---- ORBITAL: rings going round, and a scatter of shapes -----------------------------------------------------------
// Parts: 'rings' (outlines), 'dot' (outlines), 'scatter' (outlines), 'type'
export interface OrbitalOptions extends SleeveOptions {
  // colors: the palette for the rings and the shapes. The first is also the middle and the grade, the second the length
  ink?: string;            // the brand, the small print and the innermost ring
  rings?: number;          // Default 6
  shapes?: number;         // Default 15
  seed?: number;           // where the shapes fall
}
const kinds = ['triangle', 'dot', 'squiggle', 'plus', 'square'] as const;
// (each little shape about its own middle, one unit to its size)
const glyphs: Record<(typeof kinds)[number], Vec2[]> = {
  triangle: [[0, -0.8], [0.75, 0.5], [-0.75, 0.5]],
  dot: Array.from({ length: 14 }, (_, i): Vec2 => [0.55 * Math.sin((i / 14) * TAU), -0.55 * Math.cos((i / 14) * TAU)]),
  square: [[-0.55, -0.55], [0.55, -0.55], [0.55, 0.55], [-0.55, 0.55]],
  plus: [[-0.15, -0.75], [0.15, -0.75], [0.15, -0.15], [0.75, -0.15], [0.75, 0.15], [0.15, 0.15], [0.15, 0.75], [-0.15, 0.75], [-0.15, 0.15], [-0.75, 0.15], [-0.75, -0.15], [-0.15, -0.15]],
  squiggle: Array.from({ length: 27 }, (_, i): Vec2 => { const x = -1.3 + (i * 2.6) / 26; return [x, 0.32 * Math.sin(x * 4.2)]; })
};
export function orbital({
  brand = 'ORBITAL', grade = 'EQ  ·  EXTRA QUALITY', length = 'E-240', note = 'VIDEO CASSETTE',
  colors = ['#e63946', '#1d4ed8', '#f5b700', '#0f9d8a'], background = '#f3efe6', ink = '#111827',
  rings = 6, shapes = 15, seed = 23, bpm = 100, name = brand, ...common
}: OrbitalOptions = {}): Sleeve {
  const cx = 258, cy = 246, random = seeded(seed), palette = [...colors, ink], gap = Math.min(30, 150 / Math.max(1, rings - 1));
  // (a loose grid, each shape nudged off its place, so none sit on top of each other)
  const scatter = Array.from({ length: shapes }, (_, n) => ({
    kind: kinds[n % kinds.length], color: palette[(n * 3 + 1) % palette.length],
    x: 520 + (n % 5) * 66 + (random() - 0.5) * 30, y: 150 + (Math.floor(n / 5) % 3) * 84 + (random() - 0.5) * 34,
    size: 11 + random() * 9, turn: random() * TAU, phase: random() * TAU
  }));
  return sleeve(background, [
    { name: 'rings', outlines: ({ time: t, enter }) => Array.from({ length: rings }, (_, i) => {
      const span = Math.max(0.001, (0.5 + 0.3 * ((i * 37) % 5) / 4) * TAU * enter(0.08 * i, 0.9, easeInOutCubic));
      const from = i * 1.3 + t * (i % 2 ? -1 : 1) * (0.55 + 0.12 * i);
      return arc(cx, cy, 40 + i * gap, from, from + span, { stroke: i === 0 ? ink : colors[(i - 1) % colors.length], width: Math.min(16, gap * 0.55), join: 'round' });
    }) },
    { name: 'dot', outlines: ({ time: t, enter }) => [circle(cx, cy, Math.max(0.01, 13 * enter(0, 0.4, easeOutBack) * (1 + 0.3 * beatPulse(t, bpm))), { fill: colors[0] }, 24)] },
    { name: 'scatter', outlines: ({ time: t, enter }) => scatter.map((shape, n): Outline => {
      const grown = Math.max(0.001, enter(0.5 + n * 0.07, 0.45, easeOutBack)) * shape.size, angle = shape.turn + 0.25 * Math.sin(t * 1.4 + shape.phase);
      const cos = Math.cos(angle) * grown, sin = Math.sin(angle) * grown, y = shape.y + 4 * Math.sin(t * 2 + shape.phase);
      const points = glyphs[shape.kind].map(([px, py]): Vec2 => [shape.x + px * cos - py * sin, y + px * sin + py * cos]);
      return shape.kind === 'squiggle' ? line(points, { stroke: shape.color, width: 4.5 * Math.min(1, grown / shape.size), join: 'round', cap: 'round' }) : polygon(points, { fill: shape.color });
    }) },
    { name: 'type', draw(ctx, frame) {
      const first = arriving(frame, 0.4), then = arriving(frame, 0.7);
      print(ctx, brand, 812 - first.shift, 76, { size: 52, color: ink, align: 'right', wide: 1.1, alpha: first.alpha });
      print(ctx, grade, 810 - then.shift, 100, { size: 12, spacing: 4, color: colors[0], weight: 700, align: 'right', alpha: then.alpha });
      print(ctx, length, 812 - then.shift, 446, { size: 66, color: colors[1 % colors.length], align: 'right', alpha: then.alpha });
      print(ctx, note, 50, 448, { size: 11, spacing: 5, color: ink, weight: 700, alpha: frame.enter(1.1, 0.5) });
    } }
  ], [['rings', 'dot'], 'scatter'], { name, design: 'orbital', ...common });
}

// ---- SONAR: a wave passing through a field of dots -----------------------------------------------------------------
// Parts: 'dots' (outlines), 'type'
export interface SonarOptions extends SleeveOptions {
  // (it has no `colors`: the dots run through `hues`)
  hues?: [number, number]; // the dots' hue at the left and at the right, in degrees. Default [186, 343]: cyan to pink
  ink?: string;            // the brand
  accent?: string;         // the length
  cool?: string;           // the grade
  muted?: string;          // the small print
  columns?: number;        // Default 30
  rows?: number;           // Default 9
  speed?: number;          // how fast the wave passes. Default 3.2
}
export function sonar({
  brand = 'SONAR', grade = 'HI-FI STEREO', length = 'T-120', note = 'PREMIUM GRADE VIDEO CASSETTE', background = '#060709',
  hues = [186, 343], ink = '#fff', accent = '#f472b6', cool = '#7dd3fc', muted = '#6b7280', columns = 30, rows = 9, speed = 3.2,
  bpm = 100, name = brand, ...common
}: SonarOptions = {}): Sleeve {
  // (the field is as wide as thirty columns at their usual spacing, however many there are)
  const pitch = Math.min(754 / Math.max(1, columns - 1), 234 / Math.max(1, rows - 1)), left = (W - (columns - 1) * pitch) / 2, top = 268 - ((rows - 1) * pitch) / 2;
  const paints = Array.from({ length: columns }, (_, c) => `hsl(${hues[0] + ((hues[1] - hues[0]) * c) / Math.max(1, columns - 1)}, 92%, 62%)`);
  return sleeve(background, [
    { name: 'dots', outlines({ time: t, enter }) {
      const beat = 1 + 0.14 * beatPulse(t, bpm), dots: Outline[] = [];
      for (let c = 0; c < columns; c++) {
        const grown = Math.max(0.001, enter((c * 0.9) / columns, 0.5, easeOutBack));
        for (let r = 0; r < rows; r++) {
          const wave = 0.5 + 0.5 * Math.sin(c * 0.42 + r * 0.5 - t * speed);
          dots.push(circle(left + c * pitch, top + r * pitch, (0.054 + 0.37 * wave ** 1.6) * pitch * grown * beat, { fill: paints[c] }, 14));
        }
      }
      return dots;
    } },
    { name: 'type', draw(ctx, frame) {
      const first = arriving(frame, 0.4), then = arriving(frame, 0.7);
      print(ctx, brand, 46 + first.shift, 86, { size: 60, color: ink, slant: 0.18, wide: 1.25, alpha: first.alpha });
      print(ctx, grade, 50 + then.shift, 114, { size: 12, spacing: 5, color: cool, weight: 700, alpha: then.alpha });
      print(ctx, length, 810 - then.shift, 86, { size: 46, color: accent, align: 'right', slant: 0.18, alpha: then.alpha });
      print(ctx, note, W / 2, 446, { size: 11, spacing: 6, color: muted, weight: 700, align: 'center', alpha: frame.enter(1.1, 0.5) });
    } }
  ], ['dots'], { name, design: 'sonar', ...common });
}

// All six, by name and in the order the film shows them
export const sleeves = { spektra, halcyon, vektor, kubik, orbital, sonar };

// What turns into what between two designs, where it has been chosen by eye: 'from>to', then pairs of part names.
// Add to it for designs of your own.
export const pairings: Record<string, MorphPair[]> = {
  'cassette>spektra': [['label', 'stripes']],                       // the label pulls out into the stripes
  'spektra>halcyon': [['stripes', 'sun']],                          // the stripes bend round into the sun's bands
  'halcyon>vektor': [['sun', 'shape'], ['water', 'rows']],          // the sun folds up into the wire shape; its reflection becomes the floor
  'vektor>kubik': [['shape', 'blocks'], ['rows', 'bars']],          // the shape opens into blocks
  'kubik>orbital': [['bars', ['rings', 'dot']], ['blocks', 'scatter']],   // the bars curl into rings; the blocks break into the scatter
  'orbital>sonar': [[['rings', 'dot', 'scatter'], 'dots']]          // everything breaks into the field of dots
};
// The pairs for going from one parted picture to another: the chosen ones if there are any, otherwise by their heroes
export const sleevePairs = (a: Sleeve, b: Sleeve): MorphPair[] => pairings[`${a.design}>${b.design}`] ?? pairsBetween(a, b);
