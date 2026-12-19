// Shapes to cut: each is SVG path data, in units, about the origin unless it says otherwise. Any path data will
// do for a piece; these are the ones that come up.
import { native, Path2D, TenvideoError, type Vec2 } from '@tensorworks-net/tenvideo';

const n = (value: number) => String(Math.round(value * 100) / 100);
const check = (who: string, values: Record<string, number>) => {
  for (const [name, value] of Object.entries(values)) if (!(value > 0)) throw new TenvideoError(`${who}: ${name} is ${value}; give a length in units`);
};

// an ellipse `width` wide and `height` tall
export function oval(width: number, height = width): string {
  check('oval', { width, height });
  const rx = width / 2, ry = height / 2;
  return `M${n(-rx)} 0A${n(rx)} ${n(ry)} 0 1 1 ${n(rx)} 0A${n(rx)} ${n(ry)} 0 1 1 ${n(-rx)} 0Z`;
}

// a rectangle, its corners rounded by `radius`
export function box(width: number, height: number, radius = 0): string {
  check('box', { width, height });
  const w = width / 2, h = height / 2, r = Math.max(0, Math.min(radius, w, h));
  if (!r) return `M${n(-w)} ${n(-h)}H${n(w)}V${n(h)}H${n(-w)}Z`;
  const arc = (x: number, y: number) => `A${n(r)} ${n(r)} 0 0 1 ${n(x)} ${n(y)}`;
  return `M${n(-w + r)} ${n(-h)}H${n(w - r)}${arc(w, -h + r)}V${n(h - r)}${arc(w - r, h)}H${n(-w + r)}${arc(-w, h - r)}V${n(-h + r)}${arc(-w + r, -h)}Z`;
}

// straight edges through these points
export function polygon(points: readonly Vec2[]): string {
  if (points.length < 3) throw new TenvideoError(`polygon: ${points.length} points; a shape needs three`);
  return `M${points.map(([x, y]) => `${n(x)} ${n(y)}`).join('L')}Z`;
}

// `top` wide at the top and `bottom` wide at the bottom
export function trapezoid(top: number, bottom: number, height: number, radius = 0): string {
  check('trapezoid', { height });
  const h = height / 2, shape = polygon([[-top / 2, -h], [top / 2, -h], [bottom / 2, h], [-bottom / 2, h]]);
  return radius > 0 ? rounded(shape, radius) : shape;
}

// a dome standing on the origin: flat along the bottom, `height` tall
export function dome(width: number, height = width / 2): string {
  check('dome', { width, height });
  const rx = width / 2;
  return `M${n(-rx)} 0A${n(rx)} ${n(height)} 0 0 1 ${n(rx)} 0Z`;
}

// A limb hanging from the origin: `length` long, `width` wide where it is pinned and `end` wide at its far end,
// both ends round. Its pivot is the origin, so it turns about its joint as it is.
export function limb(length: number, width: number, end = width): string {
  check('limb', { length, width, end });
  const a = width / 2, b = end / 2;
  return `M${n(-a)} 0A${n(a)} ${n(a)} 0 0 1 ${n(a)} 0L${n(b)} ${n(length)}A${n(b)} ${n(b)} 0 0 1 ${n(-b)} ${n(length)}Z`;
}

// a star of `points` points
export function star(points: number, outer: number, inner = outer * 0.45): string {
  check('star', { points, outer, inner });
  return polygon(Array.from({ length: points * 2 }, (_, i): Vec2 => {
    const angle = (i * Math.PI) / points - Math.PI / 2, r = i % 2 ? inner : outer;
    return [Math.cos(angle) * r, Math.sin(angle) * r];
  }));
}

// a ring: a circle with a circle cut out of it
export function ring(outer: number, inner: number): string {
  check('ring', { outer, inner });
  if (inner >= outer) throw new TenvideoError(`ring: the hole (${inner}) is as large as the ring (${outer})`);
  return `${oval(outer * 2)}M${n(-inner)} 0A${n(inner)} ${n(inner)} 0 1 0 ${n(inner)} 0A${n(inner)} ${n(inner)} 0 1 0 ${n(-inner)} 0Z`;
}

// A crescent lying on its back (a smile): `width` across, `depth` deep at the middle, `thick` thick there.
// Turn it over with flip() for a frown.
export function crescent(width: number, depth: number, thick = depth * 0.5): string {
  check('crescent', { width, depth, thick });
  const w = width / 2;
  return `M${n(-w)} 0Q0 ${n(depth * 2)} ${n(w)} 0Q0 ${n((depth - thick) * 2)} ${n(-w)} 0Z`;
}

// a row of points along the top of a box: a crown, grass, spiked hair. It stands on the origin
export function spikes(width: number, height: number, count: number, base = height * 0.35): string {
  check('spikes', { width, height, count });
  const w = width / 2, step = width / count, points: Vec2[] = [[-w, 0], [-w, -base]];
  for (let i = 0; i < count; i++) {
    points.push([-w + step * (i + 0.5), -height]);
    if (i < count - 1) points.push([-w + step * (i + 1), -base]);
  }
  points.push([w, -base], [w, 0]);
  return polygon(points);
}

const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

// a rounded lump, no two alike: `lumps` bulges round a circle of about `radius`
export function blob(radius: number, { seed = 1, lumps = 6, rough = 0.25 }: { seed?: number; lumps?: number; rough?: number } = {}): string {
  check('blob', { radius, lumps });
  const next = random(seed);
  const points = Array.from({ length: lumps }, (_, i): Vec2 => {
    const angle = ((i + (next() - 0.5) * 0.5) / lumps) * Math.PI * 2, r = radius * (1 + (next() - 0.5) * 2 * rough);
    return [Math.cos(angle) * r, Math.sin(angle) * r];
  });
  // a closed curve through the points (Catmull-Rom, as cubic Béziers)
  const at = (i: number) => points[(i + lumps) % lumps];
  let data = `M${n(points[0][0])} ${n(points[0][1])}`;
  for (let i = 0; i < lumps; i++) {
    const [p0, p1, p2, p3] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    data += `C${n(p1[0] + (p2[0] - p0[0]) / 6)} ${n(p1[1] + (p2[1] - p0[1]) / 6)} ${n(p2[0] - (p3[0] - p1[0]) / 6)} ${n(p2[1] - (p3[1] - p1[1]) / 6)} ${n(p2[0])} ${n(p2[1])}`;
  }
  return `${data}Z`;
}

// a cloud: puffs along a flat bottom, `width` across and about `height` tall, standing on the origin
export function cloud(width: number, height: number, { seed = 1, puffs = 4 }: { seed?: number; puffs?: number } = {}): string {
  check('cloud', { width, height, puffs });
  const next = random(seed), base = height * 0.45, parts = [move(box(width, base, base / 2), 0, -base / 2)];
  for (let i = 0; i < puffs; i++) {
    const r = (height * (0.3 + next() * 0.2)) * (i === 0 || i === puffs - 1 ? 0.8 : 1.15);
    const x = -width / 2 + r + ((width - 2 * r) * i) / Math.max(1, puffs - 1);
    parts.push(move(oval(r * 2), x, -Math.min(height - r, base * 0.6 + r * 0.5)));
  }
  return union(...parts);
}

// a hill: a hump `width` across and `height` tall standing on the origin, its top off-center by `lean` (-1 to 1)
export function hill(width: number, height: number, lean = 0): string {
  check('hill', { width, height });
  const w = width / 2, top = lean * w * 0.5;
  return `M${n(-w)} 0C${n(-w * 0.55)} 0 ${n(top - w * 0.45)} ${n(-height)} ${n(top)} ${n(-height)}C${n(top + w * 0.45)} ${n(-height)} ${n(w * 0.55)} 0 ${n(w)} 0Z`;
}

// ---- changing a shape ---------------------------------------------------------------------------------------------

const changed = (shape: string, matrix: { a: number; b: number; c: number; d: number; e: number; f: number }) => new Path2D(shape).transform(matrix).toSVGString();

export const move = (shape: string, x: number, y: number): string => changed(shape, { a: 1, b: 0, c: 0, d: 1, e: x, f: y });
export function turn(shape: string, degrees: number): string {
  const angle = (degrees * Math.PI) / 180, cos = Math.cos(angle), sin = Math.sin(angle);
  return changed(shape, { a: cos, b: sin, c: -sin, d: cos, e: 0, f: 0 });
}
export const grow = (shape: string, x: number, y = x): string => changed(shape, { a: x, b: 0, c: 0, d: y, e: 0, f: 0 });
// mirrored left to right ('x', the default) or top to bottom ('y')
export const flip = (shape: string, axis: 'x' | 'y' = 'x'): string => (axis === 'x' ? grow(shape, -1, 1) : grow(shape, 1, -1));

// its corners rounded
export const rounded = (shape: string, radius: number): string => new Path2D(shape).round(radius).toSVGString();

// several shapes as one piece of paper, with no edges where they overlap
export function union(...shapes: string[]): string {
  if (!shapes.length) throw new TenvideoError('union: no shapes');
  let all = new Path2D(shapes[0]);
  for (const shape of shapes.slice(1)) all = all.op(new Path2D(shape), native.PathOp.Union);
  return all.toSVGString();
}

// one shape with another cut out of it
export const without = (shape: string, hole: string): string => new Path2D(shape).op(new Path2D(hole), native.PathOp.Difference).toSVGString();

// the part of one shape that is inside another
export const within = (shape: string, other: string): string => new Path2D(shape).op(new Path2D(other), native.PathOp.Intersect).toSVGString();
