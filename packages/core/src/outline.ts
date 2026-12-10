// Outlines: shapes as data. An outline is a list of corners with a fill, a stroke or both, and because it is
// only numbers, one can be mixed with another: that is what a morph is made of (transitions/morph.ts).
//
//   import { drawOutline, mixOutline, outline } from '@tensorworks-net/tenvideo';
//
//   const door = outline.box(100, 100, 200, 300, { fill: '#e11d48' });
//   const moon = outline.circle(600, 200, 90, { fill: '#1d4ed8' });
//   drawOutline(ctx, mixOutline(door, moon, 0.5));     // half way from one to the other
//
// The built-in shape sources (rect, ellipse, polygon, line, path) can give themselves as outlines, and so can a
// group of them or a parted() picture: see `Source.morphable`.
//
// Edges are straight. A curve is many short edges: `flattenPath` makes them from an SVG path or a Path2D.
import { Path2D, type Context2D, type Path } from './canvas.ts';
import { mixColor, parseColor, type Rgba } from './color.ts';
import type { Vec2 } from './types.ts';

export interface OutlineStyle {
  fill?: string;                           // a colour
  stroke?: string;
  width?: number;                          // of the stroke. Default 1
  alpha?: number;                          // Default 1
  glow?: string;                           // a light round it, of this colour
  blur?: number;                           // …this far. Default 8
  join?: 'miter' | 'round' | 'bevel';      // Default 'miter'
  cap?: 'butt' | 'round' | 'square';       // Default 'butt'
}
// Its corners in order, closed or open. Closed ones match up best point for point when both start at the top
// and go clockwise (the ones made here do); `mixOutline`'s `align` finds the best match for those that do not.
export interface Outline extends OutlineStyle {
  points: readonly Vec2[];
  closed?: boolean;
}
// a, b, c, d, e, f of a 2D transform: x' = a·x + c·y + e, y' = b·x + d·y + f
export type Matrix = readonly [a: number, b: number, c: number, d: number, e: number, f: number];

const TAU = Math.PI * 2;
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const distance = (a: Vec2, b: Vec2) => Math.hypot(b[0] - a[0], b[1] - a[1]);

// ---- making them ---------------------------------------------------------------------------------------------------
const polygon = (points: readonly Vec2[], style: OutlineStyle = {}): Outline => ({ points, closed: true, ...style });
const line = (points: readonly Vec2[], style: OutlineStyle = {}): Outline => ({ points, ...style });
// from its top left corner, clockwise
const box = (x: number, y: number, width: number, height: number, style: OutlineStyle = {}): Outline =>
  polygon([[x, y], [x + width, y], [x + width, y + height], [x, y + height]], style);
// (a round shape is as many corners as it needs to look round at its size) From its top, clockwise
function ellipse(cx: number, cy: number, rx: number, ry: number, style: OutlineStyle = {}, corners = Math.max(12, Math.min(72, Math.round(Math.max(rx, ry) * 0.9)))): Outline {
  return polygon(Array.from({ length: corners }, (_, i): Vec2 => { const a = -Math.PI / 2 + (i / corners) * TAU; return [cx + rx * Math.cos(a), cy + ry * Math.sin(a)]; }), style);
}
const circle = (cx: number, cy: number, radius: number, style: OutlineStyle = {}, corners?: number): Outline => ellipse(cx, cy, radius, radius, style, corners);
// A box with round corners, from the middle of its top edge, clockwise (so it matches an ellipse without turning)
function roundBox(x: number, y: number, width: number, height: number, radius: number, style: OutlineStyle = {}): Outline {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2)), points: Vec2[] = [[x + width / 2, y]];
  const steps = r > 0 ? Math.max(2, Math.min(18, Math.round(r * 0.35))) : 0;
  // each corner: where its curve is centred, and the angle it starts at
  const corners: [number, number, number][] = [[x + width - r, y + r, -Math.PI / 2], [x + width - r, y + height - r, 0], [x + r, y + height - r, Math.PI / 2], [x + r, y + r, Math.PI]];
  for (const [cx, cy, from] of corners) {
    if (!steps) { points.push([cx, cy]); continue; }
    for (let i = 0; i <= steps; i++) { const a = from + (i / steps) * (Math.PI / 2); points.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); }
  }
  // (a corner that ends where the top's middle is, in a box that is all corner, would double the first point)
  if (distance(points[points.length - 1], points[0]) < 1e-9) points.pop();
  return polygon(points, style);
}
// An arc from one angle to another (radians, clockwise from three o'clock), open
function arc(cx: number, cy: number, radius: number, from: number, to: number, style: OutlineStyle = {}): Outline {
  const steps = Math.max(2, Math.ceil((Math.abs(to - from) * Math.max(8, radius)) / 9));
  return line(Array.from({ length: steps + 1 }, (_, i): Vec2 => { const a = from + ((to - from) * i) / steps; return [cx + radius * Math.cos(a), cy + radius * Math.sin(a)]; }), style);
}
// The top half of a disc, flat side down
const halfDisc = (cx: number, cy: number, radius: number, style: OutlineStyle = {}): Outline => ({ ...arc(cx, cy, radius, Math.PI, TAU, style), closed: true });

// The part of a line between two fractions of its length: trim(points, 0.4) is its first two fifths, for a line
// that draws itself on
function trim(points: readonly Vec2[], to: number, from = 0): readonly Vec2[] {
  if (from <= 0 && to >= 1) return points;
  const lengths = points.slice(1).map((point, i) => distance(points[i], point));
  const total = lengths.reduce((sum, length) => sum + length, 0), start = total * Math.max(0, from), end = total * Math.min(1, to);
  const at = (along: number): Vec2 => {
    let left = along;
    for (let i = 0; i < lengths.length; i++) {
      if (left <= lengths[i] || i === lengths.length - 1) { const t = lengths[i] ? Math.min(1, left / lengths[i]) : 0; return [mix(points[i][0], points[i + 1][0], t), mix(points[i][1], points[i + 1][1], t)]; }
      left -= lengths[i];
    }
    return points[points.length - 1];
  };
  if (end <= start || points.length < 2) { const point = points.length < 2 ? points[0] : at(start); return [point, point]; }
  const out: Vec2[] = [at(start)];
  for (let i = 0, passed = 0; i < lengths.length - 1; i++) { passed += lengths[i]; if (passed > start && passed < end) out.push(points[i + 1]); }
  out.push(at(end));
  return out;
}

// The ways to make an outline: `outline.box(…)`, `outline.circle(…)`, `outline.line([…])`
export const outline = { polygon, line, box, roundBox, ellipse, circle, arc, halfDisc, trim };

// ---- drawing them --------------------------------------------------------------------------------------------------
export function drawOutline(ctx: Context2D, shape: Outline): void {
  const { points, alpha = 1 } = shape;
  if (alpha <= 0 || points.length < 2) return;
  ctx.save();
  ctx.globalAlpha *= Math.min(1, alpha);
  if (shape.glow) {
    // (a shadow's blur is in pixels whatever the transform: scaled here, so it is in units like everything else)
    const m = ctx.getTransform();
    ctx.shadowColor = shape.glow;
    ctx.shadowBlur = (shape.blur ?? 8) * Math.sqrt(Math.abs(m.a * m.d - m.b * m.c));
  }
  ctx.beginPath();
  ctx.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) ctx.lineTo(points[i][0], points[i][1]);
  if (shape.closed) ctx.closePath();
  if (shape.fill) { ctx.fillStyle = shape.fill; ctx.fill(); }
  if (shape.stroke && (shape.width ?? 1) > 0) {
    ctx.strokeStyle = shape.stroke;
    ctx.lineWidth = shape.width ?? 1;
    ctx.lineJoin = shape.join ?? 'miter';
    ctx.lineCap = shape.cap ?? 'butt';
    ctx.stroke();
  }
  ctx.restore();
}
export const drawOutlines = (ctx: Context2D, shapes: readonly Outline[]): void => { for (const shape of shapes) drawOutline(ctx, shape); };

// An outline moved by a transform (a layer's): its corners, and its stroke and glow scaled to match
export function transformOutline(shape: Outline, [a, b, c, d, e, f]: Matrix, opacity = 1): Outline {
  const scale = Math.sqrt(Math.abs(a * d - b * c));
  return {
    ...shape,
    points: shape.points.map(([x, y]): Vec2 => [a * x + c * y + e, b * x + d * y + f]),
    ...(shape.stroke ? { width: (shape.width ?? 1) * scale } : {}),
    ...(shape.glow ? { blur: (shape.blur ?? 8) * scale } : {}),
    ...(opacity === 1 ? {} : { alpha: (shape.alpha ?? 1) * opacity })
  };
}

// ---- one outline part way to another -------------------------------------------------------------------------------
// The same outline with `count` corners: every corner it had is kept, and the new ones are spread along its edges
// in proportion to their length. So an outline is still exactly itself, however many corners its partner has.
export function subdivide(points: readonly Vec2[], count: number, closed: boolean): readonly Vec2[] {
  const edges = closed ? points.length : points.length - 1, extra = count - points.length;
  if (extra <= 0 || edges < 1) return points;
  const lengths = Array.from({ length: edges }, (_, i) => distance(points[i], points[(i + 1) % points.length]));
  const total = lengths.reduce((sum, length) => sum + length, 0);
  const share = lengths.map(length => (total > 0 ? (extra * length) / total : extra / edges)), more = share.map(Math.floor);
  // (what rounding down left over goes to the edges that were closest to another corner)
  const order = share.map((value, i) => [value - more[i], i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (let left = extra - more.reduce((sum, n) => sum + n, 0), k = 0; left > 0; left--, k++) more[order[k % edges][1]]++;
  const out: Vec2[] = [];
  for (let i = 0; i < edges; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    out.push(a);
    for (let k = 1; k <= more[i]; k++) { const t = k / (more[i] + 1); out.push([mix(a[0], b[0], t), mix(a[1], b[1], t)]); }
  }
  if (!closed) out.push(points[points.length - 1]);
  return out;
}

// (an open line as a closed outline with nothing inside: out along it and back)
const loop = (points: readonly Vec2[]): readonly Vec2[] => [...points, ...points.slice(1, -1).reverse()];
const clear = (color: string): Rgba => { const [r, g, b] = parseColor(color); return [r, g, b, 0]; };
// a colour on the way to another, where either may be missing: it comes from, or goes to, nothing
const between = (a: string | undefined, b: string | undefined, t: number): string | undefined =>
  a === undefined && b === undefined ? undefined : mixColor(a ?? clear(b!), b ?? clear(a!), t);
// twice the area inside a ring: positive when it goes clockwise on screen (y down)
const turning = (points: readonly Vec2[]) => points.reduce((sum, [x, y], i) => { const [nx, ny] = points[(i + 1) % points.length]; return sum + (x * ny - nx * y); }, 0);

// The ring `to` going the same way round as `from` and starting at the corner that makes the corners travel
// least: for two closed outlines that were not drawn to match. Both must have the same number of corners.
function aligned(from: readonly Vec2[], to: readonly Vec2[]): readonly Vec2[] {
  const count = from.length, way = turning(from) * turning(to) < 0 ? [to[0], ...to.slice(1).reverse()] : to;
  let best = 0, least = Infinity;
  for (let offset = 0; offset < count; offset++) {
    let cost = 0;
    for (let i = 0; i < count && cost < least; i++) { const a = from[i], b = way[(i + offset) % count]; cost += (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2; }
    // (a later start has to be clearly better: between equals, the first wins, frame after frame)
    if (cost < least * (1 - 1e-6)) { least = cost; best = offset; }
  }
  return best === 0 ? way : [...way.slice(best), ...way.slice(0, best)];
}

export interface MixOptions {
  // Match two closed outlines up by turning one to start where the other does, going the same way round. For
  // outlines that hold still: on ones that spin, the match can jump from one frame to the next. Default false
  align?: boolean;
}

// `t` of the way from one outline to another: its corners, colours, stroke and glow
export function mixOutline(a: Outline, b: Outline, t: number, { align = false }: MixOptions = {}): Outline {
  if (t <= 0) return a;
  if (t >= 1) return b;
  const closed = !!(a.closed || b.closed);
  let from = closed && !a.closed ? loop(a.points) : a.points, to = closed && !b.closed ? loop(b.points) : b.points;
  const count = Math.max(from.length, to.length);
  from = subdivide(from, count, closed);
  to = subdivide(to, count, closed);
  if (align && a.closed && b.closed) to = aligned(from, to);
  return {
    points: from.map(([x, y], i): Vec2 => [mix(x, to[i][0], t), mix(y, to[i][1], t)]),
    closed,
    fill: between(a.fill, b.fill, t),
    stroke: between(a.stroke, b.stroke, t),
    width: mix(a.stroke ? a.width ?? 1 : 0, b.stroke ? b.width ?? 1 : 0, t),
    alpha: mix(a.alpha ?? 1, b.alpha ?? 1, t),
    glow: between(a.glow, b.glow, t),
    blur: mix(a.glow ? a.blur ?? 8 : 0, b.glow ? b.blur ?? 8 : 0, t),
    join: (t < 0.5 ? a : b).join ?? 'miter',
    cap: (t < 0.5 ? a : b).cap
  };
}

// An outline as several that together are it. A line is cut into lengths of itself, each running a little way
// under the next so that no seam shows; a closed one is simply given that many times over, one on another (a
// filled shape cut into slices shows the cuts).
export function splitOutline(shape: Outline, pieces: number): Outline[] {
  if (pieces <= 1) return [shape];
  if (shape.closed) return Array.from({ length: pieces }, () => shape);
  const { points } = shape, lengths = points.slice(1).map((point, i) => distance(points[i], point));
  const total = lengths.reduce((sum, length) => sum + length, 0), under = Math.min(3, (total / pieces) * 0.25);
  // the point `along` it
  const at = (along: number): Vec2 => {
    let left = along;
    for (let i = 0; i < lengths.length; i++) {
      if (left <= lengths[i] || i === lengths.length - 1) { const t = lengths[i] ? Math.min(1, left / lengths[i]) : 0; return [mix(points[i][0], points[i + 1][0], t), mix(points[i][1], points[i + 1][1], t)]; }
      left -= lengths[i];
    }
    return points[points.length - 1];
  };
  return Array.from({ length: pieces }, (_, k): Outline => {
    const from = (total * k) / pieces, to = Math.min(total, (total * (k + 1)) / pieces + under), run: Vec2[] = [at(from)];
    for (let i = 0, passed = 0; i < lengths.length - 1; i++) { passed += lengths[i]; if (passed > from + 1e-9 && passed < to - 1e-9) run.push(points[i + 1]); }
    run.push(at(to));
    return { ...shape, points: run };
  });
}

// Many outlines on the way to many others. When there are more on one side, those on the other are split (see
// above) and dealt out in order: a ring becomes twelve dots by breaking into twelve lengths, each of which closes
// up into a dot. With none on one side, the others fade. `at` gives each pair its own progress (so they can go
// one after another); default: `t`.
export function mixOutlines(from: readonly Outline[], to: readonly Outline[], t: number, at: (index: number, count: number) => number = () => t, options?: MixOptions): Outline[] {
  if (!from.length) return to.map(shape => ({ ...shape, alpha: (shape.alpha ?? 1) * t }));
  if (!to.length) return from.map(shape => ({ ...shape, alpha: (shape.alpha ?? 1) * (1 - t) }));
  const merging = from.length >= to.length, few = merging ? to : from, more = merging ? from : to, out: Outline[] = [];
  few.forEach((shape, i) => {
    const count = Math.floor(((i + 1) * more.length) / few.length) - Math.floor((i * more.length) / few.length);
    for (const piece of splitOutline(shape, count)) {
      const other = more[out.length], own = at(out.length, more.length);
      out.push(merging ? mixOutline(other, piece, own, options) : mixOutline(piece, other, own, options));
    }
  });
  return out;
}

// ---- from paths ----------------------------------------------------------------------------------------------------
// The corners of an SVG path (or a Path2D), one list for each stroke of the pen. Curves become short straight
// edges: `detail` is about how many of them the path's longer side is worth (default 80).
export function flattenPath(path: string | Path, detail = 80): { points: Vec2[]; closed: boolean }[] {
  // (the backend writes any path back out as absolute M, L, Q, C and Z, whatever it was written with)
  const data = (typeof path === 'string' ? new Path2D(path) : path).toSVGString();
  interface Corner { at: Vec2; sharp: boolean }
  const strokes: { corners: Corner[]; closed: boolean }[] = [];
  let current: { corners: Corner[]; closed: boolean } | undefined, pen: Vec2 = [0, 0];
  const begin = (at: Vec2) => { strokes.push((current = { corners: [{ at, sharp: true }], closed: false })); pen = at; };
  const curve = (controls: Vec2[], point: (t: number) => Vec2) => {
    if (!current) begin(pen);
    // (enough samples to decide from later: these are thinned to `detail` below)
    const steps = Math.max(1, Math.min(24, Math.ceil(controls.reduce((sum, control, i) => sum + distance(i ? controls[i - 1] : pen, control), 0) / 2)));
    for (let i = 1; i <= steps; i++) current!.corners.push({ at: point(i / steps), sharp: false });
    pen = controls[controls.length - 1];
  };
  for (const [, command, numbers] of data.matchAll(/([MLQCZ])([^MLQCZ]*)/g)) {
    const n = (numbers.match(/-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) ?? []).map(Number);
    if (command === 'M') begin([n[0], n[1]]);
    else if (command === 'L') {
      if (!current) begin(pen);
      // (a line starts and ends at a real corner)
      current!.corners[current!.corners.length - 1].sharp = true;
      current!.corners.push({ at: (pen = [n[0], n[1]]), sharp: true });
    } else if (command === 'Q') {
      const [p0, p1, p2]: Vec2[] = [pen, [n[0], n[1]], [n[2], n[3]]];
      curve([p1, p2], t => [(1 - t) ** 2 * p0[0] + 2 * (1 - t) * t * p1[0] + t * t * p2[0], (1 - t) ** 2 * p0[1] + 2 * (1 - t) * t * p1[1] + t * t * p2[1]]);
    } else if (command === 'C') {
      const [p0, p1, p2, p3]: Vec2[] = [pen, [n[0], n[1]], [n[2], n[3]], [n[4], n[5]]];
      const along = (t: number, k: 0 | 1) => (1 - t) ** 3 * p0[k] + 3 * (1 - t) ** 2 * t * p1[k] + 3 * (1 - t) * t * t * p2[k] + t ** 3 * p3[k];
      curve([p1, p2, p3], t => [along(t, 0), along(t, 1)]);
    } else if (current) { current.closed = true; pen = current.corners[0].at; current = undefined; }
  }
  const all = strokes.flatMap(stroke => stroke.corners.map(corner => corner.at));
  if (!all.length) return [];
  const span = Math.max(Math.max(...all.map(p => p[0])) - Math.min(...all.map(p => p[0])), Math.max(...all.map(p => p[1])) - Math.min(...all.map(p => p[1])));
  const step = span / Math.max(4, detail);
  return strokes.filter(stroke => stroke.corners.length > 1).map(({ corners, closed }) => {
    // (a path that ends where it began is closed, whether or not it says so)
    const meets = corners.length > 2 && distance(corners[0].at, corners[corners.length - 1].at) <= Math.max(1e-6, span * 1e-6);
    const points: Vec2[] = [corners[0].at];
    corners.forEach((corner, i) => {
      if (i === 0) return;
      const last = i === corners.length - 1;
      if (corner.sharp || last || distance(points[points.length - 1], corner.at) >= step) points.push(corner.at);
    });
    if (meets) points.pop();
    return { points, closed: closed || meets };
  });
}
