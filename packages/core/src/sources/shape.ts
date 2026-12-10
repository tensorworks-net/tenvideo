// Vector shapes: rectangles, ellipses, polygons, lines and SVG paths, filled and/or stroked. They are drawn as
// vectors every frame, so they are sharp at any scale and every number here can be animated.
//
// Each can also give itself as outlines (Source.morphable), which is what lets a morph() turn one into another.
// As an outline a shape has straight edges (curves become short ones), one colour for its fill and one for its
// stroke (a gradient gives the average of its colours), and no dashes.
import { resolve, type Animatable } from '../animate.ts';
import { Path2D, type Path } from '../canvas.ts';
import { formatColor, parseColor } from '../color.ts';
import { fillStyle, type Fill } from '../fill.ts';
import { flattenPath, outline as outlines, type Outline } from '../outline.ts';
import type { DrawContext, Source } from '../source.ts';
import { TenvideoError, toSize, type Size, type SizeLike, type Vec2 } from '../types.ts';

export interface ShapeStyle {
  name?: string;
  fill?: Animatable<Fill>;                       // default: white, unless there is a stroke and no fill
  stroke?: Animatable<Fill>;
  strokeWidth?: Animatable<number>;              // units. Default 2 when there is a stroke
  lineCap?: 'butt' | 'round' | 'square';
  lineJoin?: 'miter' | 'round' | 'bevel';
  dash?: readonly number[];                      // the stroke's dashes and gaps, units
  // the part of the outline that is stroked, as fractions of its length: animate [0, 0] → [0, 1] to draw it on
  trim?: Animatable<readonly [start: number, end: number]>;
}

// (the corners of an outline: one list for each stroke of the pen)
type Corners = { points: readonly Vec2[]; closed: boolean }[];

// a fill as one colour: a gradient is the average of its stops
function oneColor(fill: Fill): string {
  if (typeof fill === 'string') return fill;
  const sum = [0, 0, 0, 0];
  for (const [, color] of fill.stops) parseColor(color).forEach((value, i) => (sum[i] += value / fill.stops.length));
  return formatColor([sum[0], sum[1], sum[2], sum[3]]);
}

// A shape from a function that builds its path for a box of `size` at each frame. `corners` gives the same
// outline as points, for morphing; without it they are worked out from the path.
export function shape(outline: (size: Size, frame: DrawContext) => Path, { size, ...style }: ShapeStyle & { size?: SizeLike }, kind = 'shape', corners?: (size: Size, frame: DrawContext) => Corners): Source {
  const both = style.fill !== undefined && style.stroke !== undefined;
  const self: Source = {
    kind, name: style.name,
    size: size ? toSize(size) : undefined,
    // (a fill and a stroke overlap along the edge)
    flat: !both,
    // (the stroke's outer half reaches outside the box; a mitred corner up to the miter limit, 10 half-widths)
    bleed: frame => {
      if (style.stroke === undefined) return 0;
      const width = style.strokeWidth === undefined ? 2 : resolve(style.strokeWidth, frame.time, frame);
      return (width / 2) * (style.lineJoin === undefined || style.lineJoin === 'miter' ? 10 : style.lineCap === 'square' ? Math.SQRT2 : 1);
    },
    morphable: {
      get names() { return [self.name ?? kind]; },
      outlines(frame, names) {
        if (names && !names.includes(self.name ?? kind)) return [];
        const fill = style.fill !== undefined ? oneColor(resolve(style.fill, frame.time, frame)) : style.stroke === undefined ? '#fff' : undefined;
        const width = style.stroke === undefined ? 0 : style.strokeWidth === undefined ? 2 : resolve(style.strokeWidth, frame.time, frame);
        const stroke = width > 0 ? oneColor(resolve(style.stroke!, frame.time, frame)) : undefined;
        const [start, end] = style.trim !== undefined ? resolve(style.trim, frame.time, frame) : [0, 1];
        const line = { stroke, width, join: style.lineJoin, cap: style.lineCap };
        return (corners?.(frame.size, frame) ?? flattenPath(outline(frame.size, frame))).flatMap(({ points, closed }): Outline[] => {
          if (!stroke) return fill ? [{ points, closed, fill }] : [];
          if (start <= 0 && end >= 1) return [{ points, closed, fill, ...line }];
          // (drawn on part of the way: the stroke is its own line, over the fill if there is one)
          const drawn: Outline[] = end > start ? [{ points: outlines.trim(closed ? [...points, points[0]] : points, end, start), ...line }] : [];
          return fill ? [{ points, closed, fill }, ...drawn] : drawn;
        });
      },
      without: names => (names.includes(self.name ?? kind) ? { kind, name: self.name, size: self.size, draw() {} } : self)
    },
    draw(ctx, frame) {
      const path = outline(frame.size, frame);
      const fill = style.fill !== undefined ? resolve(style.fill, frame.time, frame) : style.stroke === undefined ? '#fff' : undefined;
      if (fill !== undefined) { ctx.fillStyle = fillStyle(ctx, fill, frame.size); ctx.fill(path); }
      if (style.stroke !== undefined) {
        const width = style.strokeWidth === undefined ? 2 : resolve(style.strokeWidth, frame.time, frame);
        if (width <= 0) return;
        let line = path;
        if (style.trim !== undefined) {
          const [start, end] = resolve(style.trim, frame.time, frame);
          if (end <= start) return;
          // (a copy: trimming changes the path it is called on)
          if (start > 0 || end < 1) line = new Path2D(path).trim(Math.max(0, start), Math.min(1, end));
        }
        ctx.strokeStyle = fillStyle(ctx, resolve(style.stroke, frame.time, frame), frame.size);
        ctx.lineWidth = width;
        ctx.lineCap = style.lineCap ?? 'butt';
        ctx.lineJoin = style.lineJoin ?? 'miter';
        if (style.dash?.length) ctx.setLineDash([...style.dash]);
        ctx.stroke(line);
      }
    }
  };
  return self;
}

// A rectangle, with rounded corners if `radius` is given
export function rect({ size, radius = 0, ...style }: ShapeStyle & { size: SizeLike; radius?: Animatable<number> }): Source {
  return shape((box, frame) => {
    const r = Math.min(resolve(radius, frame.time, frame), box.width / 2, box.height / 2);
    const path = new Path2D();
    if (r > 0) path.roundRect(0, 0, box.width, box.height, r); else path.rect(0, 0, box.width, box.height);
    return path;
  }, { size, ...style }, 'rect', (box, frame) => [{ points: outlines.roundBox(0, 0, box.width, box.height, resolve(radius, frame.time, frame)).points, closed: true }]);
}

// An ellipse touching the edges of its box (a circle when the box is square)
export function ellipse({ size, ...style }: ShapeStyle & { size: SizeLike }): Source {
  return shape(box => {
    const path = new Path2D();
    path.ellipse(box.width / 2, box.height / 2, box.width / 2, box.height / 2, 0, 0, Math.PI * 2);
    return path;
  }, { size, ...style }, 'ellipse', box => [{ points: outlines.ellipse(box.width / 2, box.height / 2, box.width / 2, box.height / 2).points, closed: true }]);
}

const boundsOf = (points: readonly Vec2[]): Size => ({ width: Math.max(...points.map(p => p[0])), height: Math.max(...points.map(p => p[1])) });

// Straight lines through `points` (units, from the box's top left), closed into a polygon unless `closed: false`
export function polygon({ points, closed = true, size, ...style }: ShapeStyle & { points: Animatable<readonly Vec2[]>; closed?: boolean; size?: SizeLike }): Source {
  if (!size && typeof points === 'function') throw new TenvideoError('polygon(): animated points need a `size`');
  return shape((_box, frame) => {
    const path = new Path2D();
    resolve(points, frame.time, frame).forEach(([x, y], i) => (i ? path.lineTo(x, y) : path.moveTo(x, y)));
    if (closed) path.closePath();
    return path;
  }, { size: size ?? boundsOf(points as readonly Vec2[]), ...style }, closed ? 'polygon' : 'polyline', (_box, frame) => [{ points: resolve(points, frame.time, frame), closed }]);
}

// A line from one point to another: stroked white, 4 units wide, unless styled otherwise
export function line(from: Vec2, to: Vec2, style: ShapeStyle = {}): Source {
  return polygon({ points: [from, to], closed: false, size: boundsOf([from, to, [1, 1]]), stroke: '#fff', strokeWidth: 4, lineCap: 'round', ...style });
}

// SVG path data ("M10 80 C 40 10, 65 10, 95 80"), in a box of `size` (the SVG's viewBox width and height). The data
// may change over time: path(tweenPath(from, to), { size }) turns one path into another.
export function path(data: Animatable<string>, { size, ...style }: ShapeStyle & { size: SizeLike }): Source {
  if (typeof data === 'string') {
    const fixed = new Path2D(data), corners = flattenPath(fixed);
    return shape(() => fixed, { size, ...style }, 'path', () => corners);
  }
  // (an animated path is parsed once per value it takes, which for a tween is once per frame)
  let last: { data: string; path: Path; corners?: Corners } | undefined;
  const at = (frame: DrawContext) => {
    const value = resolve(data, frame.time, frame);
    if (last?.data !== value) last = { data: value, path: new Path2D(value) };
    return last;
  };
  return shape((_box, frame) => at(frame).path, { size, ...style }, 'path', (_box, frame) => { const now = at(frame); return (now.corners ??= flattenPath(now.path)); });
}

// ---- more shapes ---------------------------------------------------------------------------------------------------
// Each fills its box (`size`), is drawn from exact curves, and gives the same outline as corners for morphing,
// starting at its top and going clockwise like the outlines in outline.ts.

const TAU = Math.PI * 2;
const radians = (degrees: number) => (degrees * Math.PI) / 180;
const at = <T>(value: Animatable<T>, frame: DrawContext): T => resolve(value, frame.time, frame);

// A polygon with rounded corners: the path (exact arcs) and the same outline as points. `radius` is one for every
// corner or one per corner; a corner's rounding is shrunk to fit when its edges are too short for it.
export function roundedPolygon(points: readonly Vec2[], radius: number | readonly number[] = 0): { path: Path; corners: Vec2[] } {
  const n = points.length, path = new Path2D(), corners: Vec2[] = [];
  if (n < 3) {
    points.forEach(([x, y], i) => (i ? path.lineTo(x, y) : path.moveTo(x, y)));
    return { path, corners: [...points] };
  }
  const rounds = points.map((p, i) => {
    const r = Math.max(0, typeof radius === 'number' ? radius : radius[i] ?? 0);
    const a = points[(i + n - 1) % n], b = points[(i + 1) % n];
    const la = Math.hypot(a[0] - p[0], a[1] - p[1]), lb = Math.hypot(b[0] - p[0], b[1] - p[1]);
    if (r <= 0 || la < 1e-9 || lb < 1e-9) return { p, r: 0, from: p, to: p, b };
    const u: Vec2 = [(a[0] - p[0]) / la, (a[1] - p[1]) / la], v: Vec2 = [(b[0] - p[0]) / lb, (b[1] - p[1]) / lb];
    const angle = Math.acos(Math.max(-1, Math.min(1, u[0] * v[0] + u[1] * v[1])));
    // (a straight-through corner has nothing to round)
    if (angle > Math.PI - 1e-6 || angle < 1e-6) return { p, r: 0, from: p, to: p, b };
    const tan = Math.tan(angle / 2), d = Math.min(r / tan, la / 2, lb / 2), fit = d * tan;
    const from: Vec2 = [p[0] + u[0] * d, p[1] + u[1] * d], to: Vec2 = [p[0] + v[0] * d, p[1] + v[1] * d];
    // the centre of the rounding, along the corner's bisector
    const bx = u[0] + v[0], by = u[1] + v[1], bl = Math.hypot(bx, by), reach = fit / Math.sin(angle / 2);
    return { p, r: fit, from, to, b, centre: [p[0] + (bx / bl) * reach, p[1] + (by / bl) * reach] as Vec2 };
  });
  let first = 0;
  rounds.forEach(({ p, r, from, to, b, centre }, i) => {
    if (i === 0) path.moveTo(from[0], from[1]); else path.lineTo(from[0], from[1]);
    if (r <= 0 || !centre) { corners.push(p); return; }
    path.arcTo(p[0], p[1], b[0], b[1], r);
    // (the same arc as points: the short way round from one tangent point to the other)
    const a0 = Math.atan2(from[1] - centre[1], from[0] - centre[0]);
    let sweep = Math.atan2(to[1] - centre[1], to[0] - centre[0]) - a0;
    if (sweep > Math.PI) sweep -= TAU; else if (sweep < -Math.PI) sweep += TAU;
    const steps = Math.max(2, Math.min(18, Math.round(r * 0.35)));
    if (i === 0) first = Math.floor(steps / 2);
    for (let k = 0; k <= steps; k++) { const a = a0 + (sweep * k) / steps; corners.push([centre[0] + r * Math.cos(a), centre[1] + r * Math.sin(a)]); }
  });
  path.closePath();
  // (the outline starts at the middle of the first corner's rounding, where the corner itself was)
  return { path, corners: first ? [...corners.slice(first), ...corners.slice(0, first)] : corners };
}

// a shape that is a polygon worked out from its box each frame, with rounding
function rounded(kind: string, style: ShapeStyle & { size: SizeLike }, build: (box: Size, frame: DrawContext) => { points: readonly Vec2[]; radius: number | readonly number[] }): Source {
  let last: { box: Size; time: number; made: { path: Path; corners: Vec2[] } } | undefined;
  // (worked out once per frame, though both the drawing and a morph may ask)
  const made = (box: Size, frame: DrawContext) => {
    if (last && last.time === frame.time && last.box.width === box.width && last.box.height === box.height) return last.made;
    const { points, radius } = build(box, frame);
    last = { box: { ...box }, time: frame.time, made: roundedPolygon(points, radius) };
    return last.made;
  };
  return shape((box, frame) => made(box, frame).path, style, kind, (box, frame) => [{ points: made(box, frame).corners, closed: true }]);
}

// points round an ellipse filling the box, the first at the top turned by `rotation` degrees, going clockwise
const around = (box: Size, count: number, rotation: number, scale = 1, phase = 0): Vec2[] => Array.from({ length: count }, (_, i): Vec2 => {
  const a = radians(rotation - 90) + ((i + phase) / count) * TAU;
  return [box.width / 2 + (box.width / 2) * scale * Math.cos(a), box.height / 2 + (box.height / 2) * scale * Math.sin(a)];
});

export interface RegularPolygonOptions extends ShapeStyle {
  size: SizeLike;
  sides?: Animatable<number>;          // Default 6 (rounded to a whole number, at least 3)
  cornerRadius?: Animatable<number>;   // units. Default 0
  rotation?: Animatable<number>;       // degrees clockwise; at 0 a corner points straight up
}
// A regular polygon (a hexagon unless told otherwise) touching the edges of its box's ellipse
export function regularPolygon({ size, sides = 6, cornerRadius = 0, rotation = 0, ...style }: RegularPolygonOptions): Source {
  return rounded('regularPolygon', { size, ...style }, (box, frame) => ({ points: around(box, Math.max(3, Math.round(at(sides, frame))), at(rotation, frame)), radius: at(cornerRadius, frame) }));
}

export interface StarOptions extends ShapeStyle {
  size: SizeLike;
  points?: Animatable<number>;              // Default 5
  inner?: Animatable<number>;               // the inner corners' distance from the middle, as a fraction of the outer. Default 0.45
  cornerRadius?: Animatable<number>;        // the tips' rounding, units. Default 0
  innerCornerRadius?: Animatable<number>;   // the inner corners'. Default: the same as the tips'
  rotation?: Animatable<number>;            // degrees clockwise; at 0 a tip points straight up
}
// A star with its tips on the ellipse that fills its box
export function star({ size, points = 5, inner = 0.45, cornerRadius = 0, innerCornerRadius, rotation = 0, ...style }: StarOptions): Source {
  return rounded('star', { size, ...style }, (box, frame) => {
    const count = Math.max(2, Math.round(at(points, frame))), turn = at(rotation, frame), depth = Math.max(0, at(inner, frame));
    const tips = around(box, count, turn), dips = around(box, count, turn, depth, 0.5);
    const outer = at(cornerRadius, frame), dip = innerCornerRadius === undefined ? outer : at(innerCornerRadius, frame);
    return { points: tips.flatMap((tip, i) => [tip, dips[i]]), radius: tips.flatMap(() => [outer, dip]) };
  });
}

export type ShapeDirection = 'up' | 'down' | 'left' | 'right';

export interface TriangleOptions extends ShapeStyle {
  size: SizeLike;
  direction?: ShapeDirection;               // where its point is. Default 'up'
  cornerRadius?: Animatable<number>;   // units. Default 0
}
// An isosceles triangle filling its box, pointing up (or `direction`)
export function triangle({ size, direction = 'up', cornerRadius = 0, ...style }: TriangleOptions): Source {
  return rounded('triangle', { size, ...style }, ({ width: w, height: h }, frame) => {
    const points: Record<ShapeDirection, Vec2[]> = {
      up: [[w / 2, 0], [w, h], [0, h]], down: [[0, 0], [w, 0], [w / 2, h]],
      right: [[0, 0], [w, h / 2], [0, h]], left: [[0, h / 2], [w, 0], [w, h]]
    };
    return { points: points[direction], radius: at(cornerRadius, frame) };
  });
}

export interface PieOptions extends ShapeStyle {
  size: SizeLike;
  from?: Animatable<number>;     // where it starts, degrees clockwise from twelve o'clock. Default 0
  to?: Animatable<number>;       // where it ends. Default 360 (a whole disc)
  inner?: Animatable<number>;    // a hole in the middle, as a fraction of the radius: a ring, or a segment of one. Default 0
}
// A slice of the ellipse that fills its box: a pie chart's wedge, a progress ring (`inner`), a whole ring
export function pie({ size, from = 0, to = 360, inner = 0, ...style }: PieOptions): Source {
  const angles = (frame: DrawContext) => {
    let a = at(from, frame), b = at(to, frame);
    if (b < a) [a, b] = [b, a];
    return { a, b: Math.min(b, a + 360), hole: Math.max(0, Math.min(1, at(inner, frame))) };
  };
  return shape((box, frame) => {
    const { a, b, hole } = angles(frame), cx = box.width / 2, cy = box.height / 2, rx = box.width / 2, ry = box.height / 2, path = new Path2D();
    if (b - a <= 0) return path;
    const whole = b - a >= 360 - 1e-9, start = radians(a - 90), end = radians(b - 90);
    if (whole) {
      path.ellipse(cx, cy, rx, ry, 0, start, start + TAU);
      path.closePath();
      // (a hole wound the other way, so the fill leaves it out)
      if (hole > 0) { path.moveTo(cx + rx * hole * Math.cos(start), cy + ry * hole * Math.sin(start)); path.ellipse(cx, cy, rx * hole, ry * hole, 0, start, start - TAU, true); path.closePath(); }
      return path;
    }
    if (hole > 0) {
      path.ellipse(cx, cy, rx, ry, 0, start, end);
      path.ellipse(cx, cy, rx * hole, ry * hole, 0, end, start, true);
    } else {
      path.moveTo(cx, cy);
      path.ellipse(cx, cy, rx, ry, 0, start, end);
    }
    path.closePath();
    return path;
  }, { size, ...style }, 'pie', (box, frame) => {
    const { a, b, hole } = angles(frame), cx = box.width / 2, cy = box.height / 2, rx = box.width / 2, ry = box.height / 2;
    const sweep = b - a, steps = Math.max(2, Math.ceil((sweep / 360) * Math.max(24, Math.min(144, Math.max(rx, ry)))));
    const ring = (scale: number, reverse: boolean) => Array.from({ length: steps + 1 }, (_, i): Vec2 => {
      const t = reverse ? 1 - i / steps : i / steps, angle = radians(a + sweep * t - 90);
      return [cx + rx * scale * Math.cos(angle), cy + ry * scale * Math.sin(angle)];
    });
    // (a whole ring as one outline: round the outside, across, and back round the inside the other way)
    const points = hole > 0 ? [...ring(1, false), ...ring(hole, true)] : [[cx, cy] as Vec2, ...ring(1, false)];
    return sweep > 0 ? [{ points, closed: true }] : [];
  });
}

// An open arc round the ellipse that fills its box, stroked (white, 4 units, round ends unless styled otherwise):
// from and to are degrees clockwise from twelve o'clock. A progress ring is arc({ to: tween(0, 360) }).
export function arc({ size, from = 0, to = 360, ...style }: ShapeStyle & { size: SizeLike; from?: Animatable<number>; to?: Animatable<number> }): Source {
  const sweepOf = (frame: DrawContext) => { const a = at(from, frame); return { a, b: Math.max(a, Math.min(a + 360, at(to, frame))) }; };
  return shape((box, frame) => {
    const { a, b } = sweepOf(frame), path = new Path2D();
    if (b > a) path.ellipse(box.width / 2, box.height / 2, box.width / 2, box.height / 2, 0, radians(a - 90), radians(b - 90));
    return path;
  }, { stroke: '#fff', strokeWidth: 4, lineCap: 'round', ...style, size }, 'arc', (box, frame) => {
    const { a, b } = sweepOf(frame);
    if (b <= a) return [];
    const r = Math.max(box.width, box.height) / 2, steps = Math.max(2, Math.ceil(((b - a) / 360) * Math.max(24, Math.min(144, r))));
    return [{ points: Array.from({ length: steps + 1 }, (_, i): Vec2 => { const angle = radians(a + ((b - a) * i) / steps - 90); return [box.width / 2 + (box.width / 2) * Math.cos(angle), box.height / 2 + (box.height / 2) * Math.sin(angle)]; }), closed: false }];
  });
}

// A heart filling its box, its point at the bottom
export function heart({ size, ...style }: ShapeStyle & { size: SizeLike }): Source {
  const build = ({ width: w, height: h }: Size) => {
    // (two lobes and a point, drawn clockwise from the dip at the top)
    const p = (x: number, y: number) => `${x * w} ${y * h}`;
    return new Path2D(`M${p(0.5, 0.24)} C${p(0.53, 0.09)} ${p(0.66, 0)} ${p(0.77, 0)} C${p(0.91, 0)} ${p(1, 0.12)} ${p(1, 0.29)} ` +
      `C${p(1, 0.56)} ${p(0.72, 0.76)} ${p(0.5, 1)} C${p(0.28, 0.76)} ${p(0, 0.56)} ${p(0, 0.29)} C${p(0, 0.12)} ${p(0.09, 0)} ${p(0.23, 0)} ` +
      `C${p(0.34, 0)} ${p(0.47, 0.09)} ${p(0.5, 0.24)} Z`);
  };
  return shape(box => build(box), { size, ...style }, 'heart', box => flattenPath(build(box), 120));
}

export interface ArrowOptions extends ShapeStyle {
  size: SizeLike;                      // its length and the width of its head (across, for up and down)
  direction?: ShapeDirection;               // where it points. Default 'right'
  headLength?: Animatable<number>;     // units. Default: the head's width, up to half the length
  shaftWidth?: Animatable<number>;     // units. Default: two fifths of the head's width
  cornerRadius?: Animatable<number>;   // units. Default 0
}
// A block arrow filling its box
export function arrow({ size, direction = 'right', headLength, shaftWidth, cornerRadius = 0, ...style }: ArrowOptions): Source {
  return rounded('arrow', { size, ...style }, (box, frame) => {
    const along = direction === 'up' || direction === 'down' ? box.height : box.width, across = along === box.width ? box.height : box.width;
    const head = Math.min(along, headLength === undefined ? Math.min(across, along / 2) : at(headLength, frame));
    const shaft = Math.min(across, shaftWidth === undefined ? across * 0.4 : at(shaftWidth, frame)), top = (across - shaft) / 2, bottom = (across + shaft) / 2;
    // pointing right, clockwise from the tail's top corner
    const right: Vec2[] = [[0, top], [along - head, top], [along - head, 0], [along, across / 2], [along - head, across], [along - head, bottom], [0, bottom]];
    // (turned for the other directions; a mirror image runs the other way round, so it is reversed)
    const points = direction === 'right' ? right
      : direction === 'left' ? right.map(([x, y]): Vec2 => [along - x, y]).reverse()
      : direction === 'down' ? right.map(([x, y]): Vec2 => [across - y, x])
      : right.map(([x, y]): Vec2 => [y, along - x]);
    return { points, radius: right.map((_, i) => (i === 3 ? 0 : at(cornerRadius, frame))) };
  });
}

export interface CalloutOptions extends ShapeStyle {
  size: SizeLike;                        // the whole shape, its tail included
  radius?: Animatable<number>;           // the body's corners, units. Default 16
  tail?: 'top' | 'right' | 'bottom' | 'left';   // the side the tail comes out of. Default 'bottom'
  tailAt?: Animatable<number>;           // where along that side (0 left or top, 1 right or bottom). Default 0.25
  tailTip?: Animatable<number>;          // where its point is, along the same side. Default: straight out from tailAt
  tailWidth?: Animatable<number>;        // units. Default 28
  tailLength?: Animatable<number>;       // units. Default 24
}
// A speech bubble: a rounded box with a pointed tail
export function callout({ size, radius = 16, tail = 'bottom', tailAt = 0.25, tailTip, tailWidth = 28, tailLength = 24, ...style }: CalloutOptions): Source {
  return rounded('callout', { size, ...style }, (box, frame) => {
    const length = Math.max(0, at(tailLength, frame)), r = at(radius, frame);
    const l = tail === 'left' ? length : 0, t = tail === 'top' ? length : 0, rgt = box.width - (tail === 'right' ? length : 0), btm = box.height - (tail === 'bottom' ? length : 0);
    const horizontal = tail === 'top' || tail === 'bottom', low = horizontal ? l : t, high = horizontal ? rgt : btm;
    // the tail's base, kept on the straight part of its side
    const half = Math.min(at(tailWidth, frame), high - low - 2 * r) / 2;
    const centre = Math.max(low + r + half, Math.min(high - r - half, low + (high - low) * at(tailAt, frame)));
    const tip = tailTip === undefined ? centre : low + (high - low) * at(tailTip, frame);
    const base = (a: number, b: number): Vec2[] => {
      // a and b: along the side, in its clockwise order; the tip out beyond it
      if (tail === 'top') return [[a, t], [tip, 0], [b, t]];
      if (tail === 'right') return [[rgt, a], [box.width, tip], [rgt, b]];
      if (tail === 'bottom') return [[a, btm], [tip, box.height], [b, btm]];
      return [[l, a], [0, tip], [l, b]];
    };
    const corners: Vec2[] = [[l, t], [rgt, t], [rgt, btm], [l, btm]];
    const after = { top: 0, right: 1, bottom: 2, left: 3 }[tail];
    const run = tail === 'top' || tail === 'right' ? base(centre - half, centre + half) : base(centre + half, centre - half);
    const points = half > 0 && length > 0 ? [...corners.slice(0, after + 1), ...run, ...corners.slice(after + 1)] : corners;
    return { points, radius: points.map(p => (corners.includes(p) ? r : 0)) };
  });
}

export interface RaysOptions extends ShapeStyle {
  size: SizeLike;
  count?: Animatable<number>;      // Default 12
  width?: Animatable<number>;      // how much of its share of the circle each ray takes, 0 to 1. Default 0.5
  rotation?: Animatable<number>;   // degrees clockwise; at 0 the first ray points straight up
  inner?: Animatable<number>;      // where the rays begin, as a fraction of their length. Default 0
  length?: Animatable<number>;     // how far they reach: 1 is the box's corners. Default 1
}
// A starburst: wedges out from the middle of the box, cut off at its edges. Turn it with an animated `rotation`.
export function rays({ size, count = 12, width = 0.5, rotation = 0, inner = 0, length = 1, ...style }: RaysOptions): Source {
  const wedges = (box: Size, frame: DrawContext): Vec2[][] => {
    const n = Math.max(1, Math.round(at(count, frame))), share = Math.max(0, Math.min(1, at(width, frame))) * (TAU / n);
    const reach = (Math.hypot(box.width, box.height) / 2) * Math.max(0, at(length, frame)), start = Math.max(0, Math.min(1, at(inner, frame))) * reach;
    if (share <= 0 || reach <= 0) return [];
    const cx = box.width / 2, cy = box.height / 2, turn = radians(at(rotation, frame) - 90);
    const steps = Math.max(1, Math.ceil(share / 0.15));
    return Array.from({ length: n }, (_, k) => {
      const mid = turn + (k / n) * TAU, a = mid - share / 2;
      const edge = (r: number, reverse: boolean) => Array.from({ length: steps + 1 }, (_, i): Vec2 => {
        const angle = a + share * (reverse ? 1 - i / steps : i / steps);
        return [cx + r * Math.cos(angle), cy + r * Math.sin(angle)];
      });
      const wedge = start > 0 ? [...edge(reach, false), ...edge(start, true)] : [[cx, cy] as Vec2, ...edge(reach, false)];
      return clipToBox(wedge, box);
    }).filter(points => points.length >= 3);
  };
  return shape((box, frame) => {
    const path = new Path2D();
    for (const points of wedges(box, frame)) { points.forEach(([x, y], i) => (i ? path.lineTo(x, y) : path.moveTo(x, y))); path.closePath(); }
    return path;
  }, { size, ...style }, 'rays', (box, frame) => wedges(box, frame).map(points => ({ points, closed: true })));
}

// A polygon cut to a box (Sutherland and Hodgman's method: against each edge in turn)
function clipToBox(points: readonly Vec2[], box: Size): Vec2[] {
  const edges: [(p: Vec2) => number][] = [[p => p[0]], [p => box.width - p[0]], [p => p[1]], [p => box.height - p[1]]];
  let out: Vec2[] = [...points];
  for (const [inside] of edges) {
    const input = out;
    out = [];
    input.forEach((p, i) => {
      const q = input[(i + 1) % input.length], dp = inside(p), dq = inside(q);
      if (dp >= 0) out.push(p);
      if ((dp >= 0) !== (dq >= 0)) { const t = dp / (dp - dq); out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]); }
    });
    if (!out.length) break;
  }
  return out;
}
