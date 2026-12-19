// A coordinate plane, and what is drawn in one: grids, axes, graphs, areas, points, vectors, fields.
//
//   const p = plane({ size: [1400, 800], x: [-4, 4] });
//   layer(p.figure([p.grid(), p.axes(), p.plot(Math.sin, { draw: tween(0, 1, { duration: 2 }) })]))
//
// Everything a plane makes is a source the size of the plane, drawn in the plane's coordinates, so they stack: put
// them in p.figure([...]) (a group of that size) and place the figure like any layer. Every number may be a
// function of time, the functions being graphed included, so a parameter that changes redraws what depends on it.
//
// A plane may have a map: a function every point goes through before it is drawn. A matrix bends the grid the way
// a linear transformation does; any function of a point does the same for the rest (matrixMap, warp).
import {
  clamp, group, layer, mixColor, resolve, TenvideoError, toSize, type Animatable, type Context2D, type DrawContext, type Group, type Layer, type LayerLike,
  type LayerProps, type Size, type SizeLike, type Source, type Vec2
} from '@tensorworks-net/tenvideo';
import { typeset } from './engine.ts';
import { drawGlyph, tex, type TexOptions } from './tex.ts';

// where a point of the plane goes before it is drawn
export type PlaneMap = (point: Vec2, time: number) => Vec2;
export type Matrix2 = readonly [readonly [number, number], readonly [number, number]];     // rows

export interface PlaneOptions {
  size: SizeLike;                         // its box, in units
  x?: Animatable<Vec2>;                   // the numbers at its left and right edges. Default [-8, 8]
  y?: Animatable<Vec2>;                   // …and bottom and top. Default: so that a unit is as tall as it is wide, around 0
  map?: PlaneMap;
  clip?: boolean;                         // cut what is drawn off at the box's edges. Default true
}

export interface LineStyle {
  name?: string;
  stroke?: Animatable<string>;
  width?: Animatable<number>;             // units
  dash?: readonly number[];
  opacity?: Animatable<number>;
  draw?: Animatable<number>;              // how much of it is drawn, 0 to 1, from its start. Default 1
}

export interface GridOptions extends LineStyle {
  step?: number | Vec2;                   // between lines. Default: a round number that gives a dozen or so
  minor?: number;                         // fainter lines between: how many parts each step is cut into. Default 1 (none)
  minorStroke?: Animatable<string>;
  // How far past the plane's edges the lines go, as a multiple of its ranges: a mapped grid needs lines from
  // outside the box to keep the box full once they have moved. Default 1, or 3 with a map
  extent?: number;
}

export interface AxesOptions extends LineStyle {
  ticks?: number | Vec2 | false;          // between ticks. Default: the grid's default step
  labels?: boolean | ((value: number, axis: 'x' | 'y') => string | undefined);     // numbers at the ticks; or the TeX for each
  labelSize?: number;                     // Default 30
  labelFill?: string;
  arrows?: boolean;                       // Default true
  names?: readonly [x: string, y: string] | false;     // TeX at the ends of the axes
}

export interface PlotOptions extends LineStyle {
  domain?: Animatable<Vec2>;              // Default: the plane's x range
  samples?: number;                       // Default 400
}

export interface AreaOptions {
  name?: string;
  from: Animatable<number>;
  to: Animatable<number>;
  base?: number | ((x: number, time: number) => number);     // the other edge: a height, or another function. Default 0
  fill?: Animatable<string>;
  opacity?: Animatable<number>;
  samples?: number;
}

export interface RiemannOptions {
  name?: string;
  from: Animatable<number>;
  to: Animatable<number>;
  count: Animatable<number>;              // how many rectangles (rounded)
  sample?: 'left' | 'middle' | 'right';   // where in each the height is read. Default 'left'
  fill?: Animatable<string>;
  stroke?: Animatable<string>;
  width?: number;
  opacity?: Animatable<number>;
}

export interface PointOptions { name?: string; radius?: Animatable<number>; fill?: Animatable<string>; stroke?: Animatable<string>; width?: number; opacity?: Animatable<number> }
export interface VectorOptions extends LineStyle { from?: Animatable<Vec2>; head?: number }     // head: its length in units. Default 4.5 widths
export interface ShapeOptions extends LineStyle { fill?: Animatable<string> }

export interface FieldOptions {
  name?: string;
  step?: number | Vec2;                   // between arrows, in the plane's numbers
  length?: number;                        // how long the longest arrow is, as a part of the step. Default 0.85
  max?: number;                           // the strength that gets the longest arrow and the last color. Default: the strongest there is
  colors?: readonly string[];             // from weak to strong
  width?: number;
  opacity?: Animatable<number>;
}

export interface LabelOptions extends TexOptions {
  offset?: Vec2;                          // units, from the point: [0, -40] is above it
  anchor?: Vec2;
  props?: LayerProps;                     // anything else of the layer's (start, enter, opacity…)
}

export interface Plane {
  readonly size: Size;
  // where a point of the plane is in the plane's box, in units (through its map)
  toUnits(point: Vec2, time?: number): Vec2;
  // …and the point of the plane that is at a place in the box (the map left out)
  fromUnits(units: Vec2, time?: number): Vec2;
  // the same box and ranges with something changed: `p.with({ map })` is a second, bent copy to lay over the first
  with(options: Partial<Omit<PlaneOptions, 'size'>>): Plane;
  // a group the size of the plane, for what it has made
  figure(layers: readonly LayerLike[], options?: { name?: string }): Group;
  grid(options?: GridOptions): Source;
  axes(options?: AxesOptions): Source;
  plot(fn: (x: number, time: number) => number, options?: PlotOptions): Source;
  parametric(fn: (t: number, time: number) => Vec2, options: LineStyle & { t: Animatable<Vec2>; samples?: number }): Source;
  area(fn: (x: number, time: number) => number, options: AreaOptions): Source;
  riemann(fn: (x: number, time: number) => number, options: RiemannOptions): Source;
  point(at: Animatable<Vec2>, options?: PointOptions): Source;
  segment(from: Animatable<Vec2>, to: Animatable<Vec2>, options?: LineStyle): Source;
  vector(to: Animatable<Vec2>, options?: VectorOptions): Source;
  polygon(points: Animatable<readonly Vec2[]>, options?: ShapeOptions): Source;
  tangent(fn: (x: number, time: number) => number, x: Animatable<number>, options?: LineStyle & { length?: number }): Source;
  field(fn: (point: Vec2, time: number) => Vec2, options?: FieldOptions): Source;
  // a layer whose position is a point of the plane, for inside its figure (`at` is in the figure's time, whenever the layer starts)
  place(source: LayerLike, at: Animatable<Vec2>, props?: LayerProps & { offset?: Vec2 }): Layer;
  // …a formula there: `p.label('f(x)', [2, 4], { offset: [0, -40] })`
  label(formula: string, at: Animatable<Vec2>, options?: LabelOptions): Layer;
}

// The matrix as a map, `amount` of the way there from the identity: `matrixMap([[1, 1], [0, 1]], tween(0, 1, { start: 1, duration: 2 }))`
export function matrixMap(matrix: Animatable<Matrix2>, amount: Animatable<number> = 1): PlaneMap {
  return ([x, y], time) => {
    const [[a, b], [c, d]] = resolve(matrix, time), t = resolve(amount, time);
    return [x + (a * x + b * y - x) * t, y + (c * x + d * y - y) * t];
  };
}

// Any function of a point as a map, `amount` of the way there from where the point was: z² on the complex plane is
// `warp(([x, y]) => [x * x - y * y, 2 * x * y], amount)`
export function warp(fn: (point: Vec2, time: number) => Vec2, amount: Animatable<number> = 1): PlaneMap {
  return (point, time) => {
    const t = resolve(amount, time);
    if (t === 0) return point;
    const [x, y] = fn(point, time);
    return [point[0] + (x - point[0]) * t, point[1] + (y - point[1]) * t];
  };
}

// one map after another
export const chainMaps = (...maps: PlaneMap[]): PlaneMap => (point, time) => maps.reduce((at, map) => map(at, time), point);

// a round number near a length: 1, 2 or 5 times a power of ten
export function roundStep(length: number): number {
  if (!(length > 0)) return 1;
  const power = 10 ** Math.floor(Math.log10(length)), part = length / power;
  return (part < 1.5 ? 1 : part < 3.5 ? 2 : part < 7.5 ? 5 : 10) * power;
}

// A number as TeX in multiples of π, for axes of angles: `p.axes({ ticks: Math.PI / 2, labels: inPi })`
export function inPi(value: number): string {
  const quarters = Math.round((value / Math.PI) * 12);
  if (Math.abs(value / Math.PI - quarters / 12) > 1e-9) return String(+value.toFixed(3));
  if (quarters === 0) return '0';
  const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : Math.abs(a));
  const shared = gcd(quarters, 12), top = Math.abs(quarters / shared), bottom = 12 / shared, sign = quarters < 0 ? '-' : '';
  return bottom === 1 ? `${sign}${top === 1 ? '' : top}\\pi` : `${sign}\\frac{${top === 1 ? '' : top}\\pi}{${bottom}}`;
}

const plain = (value: number) => String(+value.toFixed(6));

interface View { x0: number; x1: number; y0: number; y1: number; time: number; to(point: Vec2): Vec2; flat(point: Vec2): Vec2 }

// Strokes runs of points, as much of their whole length as `drawn` says
function strokeRuns(ctx: Context2D, runs: readonly (readonly Vec2[])[], drawn: number): void {
  if (drawn <= 0) return;
  let budget = Infinity;
  if (drawn < 1) {
    let total = 0;
    for (const run of runs) for (let i = 1; i < run.length; i++) total += Math.hypot(run[i][0] - run[i - 1][0], run[i][1] - run[i - 1][1]);
    budget = total * drawn;
  }
  ctx.beginPath();
  for (const run of runs) {
    if (run.length < 2 || budget <= 0) continue;
    ctx.moveTo(run[0][0], run[0][1]);
    for (let i = 1; i < run.length; i++) {
      const length = Math.hypot(run[i][0] - run[i - 1][0], run[i][1] - run[i - 1][1]);
      if (length > budget) {
        const part = budget / length;
        ctx.lineTo(run[i - 1][0] + (run[i][0] - run[i - 1][0]) * part, run[i - 1][1] + (run[i][1] - run[i - 1][1]) * part);
        budget = 0;
        break;
      }
      ctx.lineTo(run[i][0], run[i][1]);
      budget -= length;
    }
  }
  ctx.stroke();
}

function arrowHead(ctx: Context2D, tip: Vec2, from: Vec2, length: number, fill: string): void {
  const dx = tip[0] - from[0], dy = tip[1] - from[1], size = Math.hypot(dx, dy);
  if (!(size > 0)) return;
  const ux = dx / size, uy = dy / size, half = length * 0.42;
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.moveTo(tip[0], tip[1]);
  ctx.lineTo(tip[0] - ux * length - uy * half, tip[1] - uy * length + ux * half);
  ctx.lineTo(tip[0] - ux * length * 0.82, tip[1] - uy * length * 0.82);
  ctx.lineTo(tip[0] - ux * length + uy * half, tip[1] - uy * length - ux * half);
  ctx.closePath();
  ctx.fill();
}

export function plane(options: PlaneOptions): Plane {
  const size = toSize(options.size), { map, clip = true } = options;
  if (!(size.width > 0) || !(size.height > 0)) throw new TenvideoError('plane: give a size ([1400, 800])');
  const rangeX = options.x ?? ([-8, 8] as Vec2);

  const view = (time: number): View => {
    const [x0, x1] = resolve(rangeX, time);
    let y0: number, y1: number;
    if (options.y) [y0, y1] = resolve(options.y, time);
    else { const half = (((x1 - x0) / size.width) * size.height) / 2; y0 = -half; y1 = half; }
    if (!(x1 > x0) || !(y1 > y0)) throw new TenvideoError(`plane: its ranges are [${x0}, ${x1}] and [${y0}, ${y1}]; each needs its second number greater than its first`);
    const flat = ([x, y]: Vec2): Vec2 => [((x - x0) / (x1 - x0)) * size.width, (1 - (y - y0) / (y1 - y0)) * size.height];
    return { x0, x1, y0, y1, time, flat, to: map ? point => flat(map(point, time)) : flat };
  };

  // a source the size of the plane that draws with the plane's view of the moment
  const element = (name: string, draw: (ctx: Context2D, seen: View, frame: DrawContext) => void, bleed = 8): Source => ({
    kind: 'math', name, size: { ...size }, bleed: () => (clip ? 0 : bleed),
    draw(ctx, frame) {
      ctx.save();
      if (clip) { ctx.beginPath(); ctx.rect(0, 0, size.width, size.height); ctx.clip(); }
      draw(ctx, view(frame.time), frame);
      ctx.restore();
    }
  });

  const pen = (ctx: Context2D, style: LineStyle, frame: DrawContext, stroke: string, width: number): number => {
    ctx.strokeStyle = resolve(style.stroke ?? stroke, frame.time, frame);
    ctx.lineWidth = resolve(style.width ?? width, frame.time, frame);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.setLineDash(style.dash ? [...style.dash] : []);
    ctx.globalAlpha *= clamp(resolve(style.opacity ?? 1, frame.time, frame));
    return clamp(resolve(style.draw ?? 1, frame.time, frame));
  };

  // a straight line of the plane as points on the screen: two when nothing bends it, many when a map may
  const line = (seen: View, from: Vec2, to: Vec2, parts = map ? 160 : 1): Vec2[] =>
    Array.from({ length: parts + 1 }, (_, i) => seen.to([from[0] + ((to[0] - from[0]) * i) / parts, from[1] + ((to[1] - from[1]) * i) / parts]));

  const stepsOf = (seen: View, step: number | Vec2 | undefined): Vec2 => {
    if (typeof step === 'number') return [step, step];
    if (step) return step;
    const round = roundStep(Math.max(seen.x1 - seen.x0, ((seen.y1 - seen.y0) * size.width) / size.height) / 12);
    return [round, round];
  };
  // the multiples of a step between two numbers
  const multiples = (from: number, to: number, step: number): number[] => {
    const out: number[] = [];
    if (!(step > 0) || (to - from) / step > 2000) return out;
    for (let k = Math.ceil(from / step - 1e-9); k * step <= to + step * 1e-9; k++) out.push(k * step);
    return out;
  };

  // a graph as runs of points, broken where the function has no value or jumps
  const graph = (seen: View, fn: (x: number, time: number) => number, from: number, to: number, samples: number): Vec2[][] => {
    const runs: Vec2[][] = [], jump = (seen.y1 - seen.y0) * 4;
    let run: Vec2[] = [], last: number | undefined;
    for (let i = 0; i <= samples; i++) {
      const x = from + ((to - from) * i) / samples, y = fn(x, seen.time);
      const broken = !Number.isFinite(y) || (last !== undefined && Math.abs(y - last) > jump && Math.sign(y) !== Math.sign(last));
      if (broken) { if (run.length > 1) runs.push(run); run = []; }
      if (Number.isFinite(y)) { run.push(seen.to([x, y])); last = y; } else last = undefined;
    }
    if (run.length > 1) runs.push(run);
    return runs;
  };

  const self: Plane = {
    size,
    toUnits: (point, time = 0) => view(time).to(point),
    fromUnits([ux, uy], time = 0) {
      const seen = view(time);
      return [seen.x0 + (ux / size.width) * (seen.x1 - seen.x0), seen.y0 + (1 - uy / size.height) * (seen.y1 - seen.y0)];
    },
    with: changed => plane({ ...options, ...changed }),
    figure: (layers, { name } = {}) => group({ name: name ?? 'figure', size, layers }),

    grid(style = {}) {
      return element(style.name ?? 'grid', (ctx, seen, frame) => {
        const [stepX, stepY] = stepsOf(seen, style.step), minor = Math.max(1, Math.round(style.minor ?? 1)), extent = style.extent ?? (map ? 3 : 1);
        const growX = ((seen.x1 - seen.x0) * (extent - 1)) / 2, growY = ((seen.y1 - seen.y0) * (extent - 1)) / 2;
        const x0 = seen.x0 - growX, x1 = seen.x1 + growX, y0 = seen.y0 - growY, y1 = seen.y1 + growY;
        const drawn = pen(ctx, style, frame, '#38bdf8', 2), width = ctx.lineWidth, stroke = ctx.strokeStyle;
        const sets: { runs: Vec2[][]; main: boolean }[] = [{ runs: [], main: false }, { runs: [], main: true }];
        const whole = (value: number, step: number) => Math.abs(value / step - Math.round(value / step)) < 1e-6;
        for (const x of multiples(x0, x1, stepX / minor)) sets[whole(x, stepX) ? 1 : 0].runs.push(line(seen, [x, y0], [x, y1]));
        for (const y of multiples(y0, y1, stepY / minor)) sets[whole(y, stepY) ? 1 : 0].runs.push(line(seen, [x0, y], [x1, y]));
        for (const { runs, main } of sets) {
          if (!runs.length) continue;
          ctx.strokeStyle = main ? stroke : resolve(style.minorStroke ?? mixColor(String(stroke), 'rgba(0, 0, 0, 0)', 0.6), frame.time, frame);
          ctx.lineWidth = main ? width : width * 0.5;
          // (each line is drawn on at once, not one after another)
          for (const run of runs) strokeRuns(ctx, [run], drawn);
        }
      });
    },

    axes(style = {}) {
      const { ticks, labels = true, labelSize = 30, arrows = true, names = false } = style;
      return element(style.name ?? 'axes', (ctx, seen, frame) => {
        const drawn = pen(ctx, style, frame, '#e2e8f0', 3), stroke = String(ctx.strokeStyle), width = ctx.lineWidth;
        const [stepX, stepY] = ticks === false ? [0, 0] : stepsOf(seen, ticks);
        const ends: [Vec2, Vec2, 'x' | 'y', number][] = [[[seen.x0, 0], [seen.x1, 0], 'x', stepX], [[0, seen.y0], [0, seen.y1], 'y', stepY]];
        for (const [from, to, axis, step] of ends) {
          const run = line(seen, from, to);
          strokeRuns(ctx, [run], drawn);
          if (drawn <= 0) continue;
          const tip = run[run.length - 1], before = run[run.length - 2];
          if (arrows && drawn >= 1) arrowHead(ctx, tip, before, width * 5, stroke);
          // ticks, and their numbers, appear as the axis reaches them
          const along = (value: number): Vec2 => (axis === 'x' ? [value, 0] : [0, value]);
          const [low, high] = axis === 'x' ? [seen.x0, seen.x1] : [seen.y0, seen.y1];
          const shown = low + (high - low) * drawn, inset = (high - low) * 0.03;
          for (const value of multiples(low + inset, Math.min(shown, high - (arrows ? inset * 1.6 : inset)), step)) {
            if (Math.abs(value) < step * 1e-6) continue;
            const at = seen.to(along(value)), ahead = seen.to(along(value + step * 0.01));
            const size = Math.hypot(ahead[0] - at[0], ahead[1] - at[1]) || 1, nx = -(ahead[1] - at[1]) / size, ny = (ahead[0] - at[0]) / size, reach = width * 3;
            ctx.beginPath(); ctx.moveTo(at[0] - nx * reach, at[1] - ny * reach); ctx.lineTo(at[0] + nx * reach, at[1] + ny * reach); ctx.stroke();
            const written = labels === true ? plain(value) : labels ? labels(value, axis) : undefined;
            if (written === undefined) continue;
            const formula = typeset(written, { display: false }), scale = labelSize / 1000, w = formula.width * scale, h = formula.height * scale;
            // (beneath the x axis; to the left of the y axis)
            const side = axis === 'x' ? 1 : -1, gap = reach + labelSize * 0.25;
            const corner: Vec2 = axis === 'x'
              ? [at[0] + nx * side * (gap + h / 2) - w / 2, at[1] + ny * side * (gap + h / 2) - h / 2]
              : [at[0] + nx * side * (gap + w / 2) - w / 2, at[1] + ny * side * (gap + w / 2) - h / 2];
            ctx.save();
            ctx.translate(corner[0], corner[1]);
            for (const glyph of formula.glyphs) drawGlyph(ctx, glyph, scale, style.labelFill ?? stroke);
            ctx.restore();
          }
          if (names && drawn >= 1) {
            const formula = typeset(names[axis === 'x' ? 0 : 1], { display: false }), scale = (labelSize * 1.3) / 1000, w = formula.width * scale, h = formula.height * scale;
            ctx.save();
            if (axis === 'x') ctx.translate(tip[0] - w - width * 2, tip[1] - h - labelSize * 0.5);
            else ctx.translate(tip[0] + labelSize * 0.5, tip[1] + width * 2);
            for (const glyph of formula.glyphs) drawGlyph(ctx, glyph, scale, style.labelFill ?? stroke);
            ctx.restore();
          }
        }
      });
    },

    plot(fn, style = {}) {
      return element(style.name ?? 'plot', (ctx, seen, frame) => {
        const [from, to] = style.domain ? resolve(style.domain, frame.time, frame) : [seen.x0, seen.x1];
        strokeRuns(ctx, graph(seen, fn, from, to, style.samples ?? 400), pen(ctx, style, frame, '#facc15', 5));
      });
    },

    parametric(fn, style) {
      return element(style.name ?? 'curve', (ctx, seen, frame) => {
        const [from, to] = resolve(style.t, frame.time, frame), samples = style.samples ?? 400, run: Vec2[] = [];
        for (let i = 0; i <= samples; i++) run.push(seen.to(fn(from + ((to - from) * i) / samples, frame.time)));
        strokeRuns(ctx, [run], pen(ctx, style, frame, '#facc15', 5));
      });
    },

    area(fn, style) {
      return element(style.name ?? 'area', (ctx, seen, frame) => {
        const from = resolve(style.from, frame.time, frame), to = resolve(style.to, frame.time, frame), samples = style.samples ?? 200;
        if (from === to) return;
        const base = style.base ?? 0, floor = (x: number) => (typeof base === 'number' ? base : base(x, frame.time));
        const top: Vec2[] = [], bottom: Vec2[] = [];
        for (let i = 0; i <= samples; i++) {
          const x = from + ((to - from) * i) / samples, y = fn(x, frame.time);
          if (!Number.isFinite(y)) continue;
          top.push(seen.to([x, y]));
          bottom.push(seen.to([x, floor(x)]));
        }
        if (top.length < 2) return;
        ctx.globalAlpha *= clamp(resolve(style.opacity ?? 1, frame.time, frame));
        ctx.fillStyle = resolve(style.fill ?? 'rgba(250, 204, 21, 0.35)', frame.time, frame);
        ctx.beginPath();
        top.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        for (let i = bottom.length - 1; i >= 0; i--) ctx.lineTo(bottom[i][0], bottom[i][1]);
        ctx.closePath();
        ctx.fill();
      });
    },

    riemann(fn, style) {
      return element(style.name ?? 'riemann', (ctx, seen, frame) => {
        const from = resolve(style.from, frame.time, frame), to = resolve(style.to, frame.time, frame);
        const count = Math.max(1, Math.min(4000, Math.round(resolve(style.count, frame.time, frame)))), each = (to - from) / count;
        const where = style.sample === 'right' ? 1 : style.sample === 'middle' ? 0.5 : 0;
        ctx.globalAlpha *= clamp(resolve(style.opacity ?? 1, frame.time, frame));
        ctx.fillStyle = resolve(style.fill ?? 'rgba(56, 189, 248, 0.45)', frame.time, frame);
        ctx.strokeStyle = resolve(style.stroke ?? '#0f172a', frame.time, frame);
        ctx.lineWidth = Math.min(style.width ?? 2, (Math.abs(each) / (seen.x1 - seen.x0)) * size.width * 0.25);
        ctx.lineJoin = 'round';
        for (let i = 0; i < count; i++) {
          const left = from + each * i, height = fn(left + each * where, frame.time);
          if (!Number.isFinite(height)) continue;
          const corners = [...line(seen, [left, 0], [left, height]), ...line(seen, [left + each, height], [left + each, 0])];
          ctx.beginPath();
          corners.forEach(([x, y], k) => (k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
          ctx.closePath();
          ctx.fill();
          if (ctx.lineWidth > 0.05) ctx.stroke();
        }
      });
    },

    point(at, style = {}) {
      return element(style.name ?? 'point', (ctx, seen, frame) => {
        const [x, y] = seen.to(resolve(at, frame.time, frame)), radius = resolve(style.radius ?? 9, frame.time, frame);
        if (!Number.isFinite(x) || !Number.isFinite(y) || !(radius > 0)) return;
        ctx.globalAlpha *= clamp(resolve(style.opacity ?? 1, frame.time, frame));
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, Math.PI * 2);
        ctx.fillStyle = resolve(style.fill ?? '#f8fafc', frame.time, frame);
        ctx.fill();
        if (style.stroke) { ctx.strokeStyle = resolve(style.stroke, frame.time, frame); ctx.lineWidth = style.width ?? 3; ctx.stroke(); }
      });
    },

    segment(from, to, style = {}) {
      return element(style.name ?? 'segment', (ctx, seen, frame) => {
        strokeRuns(ctx, [line(seen, resolve(from, frame.time, frame), resolve(to, frame.time, frame))], pen(ctx, style, frame, '#e2e8f0', 4));
      });
    },

    vector(to, style = {}) {
      return element(style.name ?? 'vector', (ctx, seen, frame) => {
        const drawn = pen(ctx, style, frame, '#facc15', 6), width = ctx.lineWidth, stroke = String(ctx.strokeStyle);
        if (drawn <= 0) return;
        // (an arrow stays straight: its two ends are what a map moves)
        const tail = seen.to(resolve(style.from ?? [0, 0], frame.time, frame)), whole = seen.to(resolve(to, frame.time, frame));
        const tip: Vec2 = [tail[0] + (whole[0] - tail[0]) * drawn, tail[1] + (whole[1] - tail[1]) * drawn];
        const length = Math.hypot(tip[0] - tail[0], tip[1] - tail[1]), head = Math.min(style.head ?? width * 4.5, length);
        if (!(length > 0)) return;
        const shaft: Vec2 = [tip[0] - ((tip[0] - tail[0]) / length) * head * 0.8, tip[1] - ((tip[1] - tail[1]) / length) * head * 0.8];
        ctx.lineCap = 'butt';
        ctx.setLineDash([]);
        ctx.beginPath(); ctx.moveTo(tail[0], tail[1]); ctx.lineTo(shaft[0], shaft[1]); ctx.stroke();
        arrowHead(ctx, tip, tail, head, stroke);
      });
    },

    polygon(points, style = {}) {
      return element(style.name ?? 'polygon', (ctx, seen, frame) => {
        const corners = resolve(points, frame.time, frame);
        if (corners.length < 2) return;
        const run = corners.flatMap((corner, i) => line(seen, corner, corners[(i + 1) % corners.length]).slice(0, -1));
        run.push(run[0]);
        if (style.fill) {
          ctx.save();
          ctx.globalAlpha *= clamp(resolve(style.opacity ?? 1, frame.time, frame));
          ctx.fillStyle = resolve(style.fill, frame.time, frame);
          ctx.beginPath();
          run.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        }
        if (style.stroke || !style.fill) strokeRuns(ctx, [run], pen(ctx, style, frame, '#e2e8f0', 4));
      });
    },

    tangent(fn, x, style = {}) {
      return element(style.name ?? 'tangent', (ctx, seen, frame) => {
        const at = resolve(x, frame.time, frame), h = (seen.x1 - seen.x0) * 1e-5;
        const y = fn(at, frame.time), slope = (fn(at + h, frame.time) - fn(at - h, frame.time)) / (2 * h);
        if (!Number.isFinite(y) || !Number.isFinite(slope)) return;
        const half = (style.length ?? (seen.x1 - seen.x0) * 0.25) / 2 / Math.hypot(1, slope);
        strokeRuns(ctx, [line(seen, [at - half, y - slope * half], [at + half, y + slope * half])], pen(ctx, style, frame, '#f472b6', 4));
      });
    },

    field(fn, style = {}) {
      const colors = style.colors ?? ['#38bdf8', '#a3e635', '#facc15', '#f97316'];
      return element(style.name ?? 'field', (ctx, seen, frame) => {
        const [stepX, stepY] = stepsOf(seen, style.step), arrows: { at: Vec2; vector: Vec2; strength: number }[] = [];
        for (const x of multiples(seen.x0, seen.x1, stepX)) for (const y of multiples(seen.y0, seen.y1, stepY)) {
          const vector = fn([x, y], frame.time), strength = Math.hypot(vector[0], vector[1]);
          if (Number.isFinite(strength) && strength > 0) arrows.push({ at: [x, y], vector, strength });
        }
        const strongest = style.max ?? Math.max(1e-9, ...arrows.map(arrow => arrow.strength)), reach = (style.length ?? 0.85) * Math.min(stepX, stepY);
        ctx.globalAlpha *= clamp(resolve(style.opacity ?? 1, frame.time, frame));
        ctx.lineWidth = style.width ?? 3;
        ctx.lineCap = 'butt';
        for (const { at, vector, strength } of arrows) {
          // (strength shows as length up to the longest arrow, and as color all the way)
          const part = Math.min(1, strength / strongest), scaled = (reach * (0.35 + 0.65 * part)) / strength;
          const place = part * (colors.length - 1), lower = Math.min(colors.length - 2, Math.floor(place));
          const color = colors.length > 1 ? mixColor(colors[lower], colors[lower + 1], place - lower) : colors[0];
          const tail = seen.to([at[0] - (vector[0] * scaled) / 2, at[1] - (vector[1] * scaled) / 2]), tip = seen.to([at[0] + (vector[0] * scaled) / 2, at[1] + (vector[1] * scaled) / 2]);
          const length = Math.hypot(tip[0] - tail[0], tip[1] - tail[1]), head = Math.min(ctx.lineWidth * 3.5, length * 0.6);
          if (!(length > 0)) continue;
          ctx.strokeStyle = color;
          ctx.beginPath();
          ctx.moveTo(tail[0], tail[1]);
          ctx.lineTo(tip[0] - ((tip[0] - tail[0]) / length) * head * 0.8, tip[1] - ((tip[1] - tail[1]) / length) * head * 0.8);
          ctx.stroke();
          arrowHead(ctx, tip, tail, head, color);
        }
      });
    },

    place(source, at, { offset = [0, 0], ...props } = {}) {
      // (A layer's own clock starts when the layer does. The plane's is the figure's: a label that starts late is
      // still where the plane, and its map, are at that moment.)
      const begun = typeof props.start === 'number' ? props.start : 0;
      return layer(source, { ...props, position: (time: number) => { const [x, y] = view(time + begun).to(resolve(at, time + begun)); return [x + offset[0], y + offset[1]] as Vec2; } });
    },

    label(formula, at, { offset, anchor, props, size = 44, ...look } = {}) {
      return self.place(tex(formula, { size, display: false, ...look }), at, { ...props, offset, ...(anchor ? { anchor } : {}) });
    }
  };
  return self;
}
