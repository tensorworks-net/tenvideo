// The hand: how a straight line, a curve or an oval comes out when a person draws it. A stroke is a list of
// points in units, worked out from the shape it is meant to be and a random sequence. The pen wanders a little
// from the line, bends long lines, starts and stops a little off the mark and runs past the ends; a closed
// curve goes on past where it began and does not quite meet itself.
//
//   import { hashSeed, random, roughen, roughOval } from '@tensorworks-net/tenvideo-sketch';
//
//   const next = random(hashSeed(1, 'my line', 0, 0, 400, 0));
//   const once = roughen([[0, 0], [400, 0]], { roughness: 1 }, next);       // a line, as a person draws it
//   const again = roughen([[0, 0], [400, 0]], { roughness: 1 }, next);      // the second pass over it
//
// Everything is in units and the random sequence is seeded from the shape's own numbers, so the same shape has
// the same strokes at any render scale, in a still and in a render. Each call takes the same number of values
// from the sequence whatever the roughness, so animating the roughness changes the strokes smoothly.
import { seeded, type Vec2 } from '@tensorworks-net/tenvideo';

const TAU = Math.PI * 2;

// A seed from a shape's numbers and names. Numbers are rounded to a thousandth of a unit, so a shape worked out
// in two ways that agree to that has one seed.
export function hashSeed(...values: readonly (number | string | boolean | undefined)[]): number {
  let hash = 2166136261;
  for (const value of values) {
    const text = typeof value === 'number' ? String(Math.round(value * 1000) || 0) : String(value);
    for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
    hash = Math.imul(hash ^ 0x7c, 16777619);
  }
  return ((hash >>> 0) % 2147483645) + 1;
}

// A random sequence (0 to 1) for a seed. (The first few values of the core's generator follow the seed closely,
// so they are passed over.)
export function random(seed: number): () => number {
  const next = seeded(seed);
  for (let i = 0; i < 4; i++) next();
  return next;
}

// ---- lines as lists of points ----------------------------------------------------------------------------------------
export const distance = (a: Vec2, b: Vec2) => Math.hypot(b[0] - a[0], b[1] - a[1]);

// The length along a line at each of its points, from 0 at the first to its whole length at the last
export function lengthsOf(points: readonly Vec2[]): number[] {
  const out = [0];
  for (let i = 1; i < points.length; i++) out.push(out[i - 1] + distance(points[i - 1], points[i]));
  return out;
}

// The first `along` units of a line (`lengths` from lengthsOf)
export function trimLine(points: readonly Vec2[], lengths: readonly number[], along: number): Vec2[] {
  if (along >= lengths[lengths.length - 1]) return [...points];
  const out: Vec2[] = [points[0]];
  for (let i = 1; i < points.length; i++) {
    if (lengths[i] <= along) { out.push(points[i]); continue; }
    const span = lengths[i] - lengths[i - 1], t = span > 0 ? (along - lengths[i - 1]) / span : 0;
    out.push([points[i - 1][0] + (points[i][0] - points[i - 1][0]) * t, points[i - 1][1] + (points[i][1] - points[i - 1][1]) * t]);
    break;
  }
  return out;
}

// Each edge cut into pieces no longer than `step`, keeping every corner where it is
function subdivide(points: readonly Vec2[], step: number): Vec2[] {
  const out: Vec2[] = [points[0]];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i], pieces = Math.max(1, Math.ceil(distance(a, b) / step));
    for (let k = 1; k <= pieces; k++) out.push([a[0] + ((b[0] - a[0]) * k) / pieces, a[1] + ((b[1] - a[1]) * k) / pieces]);
  }
  return out;
}

// ---- the hand --------------------------------------------------------------------------------------------------------
export interface HandOptions {
  roughness?: number;    // 0 is a ruler; 1 a steady hand; 2 and more a hurried one. Default 1
  bowing?: number;       // how much long lines bend, as a multiple of the usual. Default 1
  scale?: number;        // how far the pen wanders, in units: about the width of its line. Default 2
  overshoot?: number;    // how far the pen runs past the ends (and past the start of a closed curve), as a multiple of the usual. Default 1
}

export interface RoughenOptions extends HandOptions {
  closed?: boolean;      // the line goes back to its first point, and a little past it
}

// A line through `points` (two for a straight one, more for a curve or a line with corners) as a person draws it
// in one movement of the pen. Corners stay corners; the line around them wanders.
export function roughen(points: readonly Vec2[], { roughness = 1, bowing = 1, scale = 2, overshoot = 1, closed = false }: RoughenOptions, next: () => number): Vec2[] {
  const signed = () => next() * 2 - 1;
  // (always the same values in the same order, whatever the numbers above)
  const startX = signed(), startY = signed(), endX = signed(), endY = signed(), bow = signed(), before = next(), after = next();
  const slow = { size: signed(), cycles: 0.5 + next() * 0.8, phase: next() * TAU };
  const quick = { size: signed(), cycles: 1.5 + next() * 1.5, phase: next() * TAU };
  const line = closed && points.length > 2 ? [...points, points[0]] : [...points];
  const length = lengthsOf(line).at(-1)!;
  if (line.length < 2 || !(length > 1e-9)) return line;
  const r = Math.max(0, roughness);

  // where the pen starts and stops: a little past the ends, or on round past the start
  let path = line;
  if (closed) {
    const reach = r * overshoot * (0.3 + 0.7 * after) * Math.min(0.06 * length, 3 * scale + 8);
    if (reach > 0) path = [...line, ...trimLine(line, lengthsOf(line), reach).slice(1)];
  } else {
    const reach = r * overshoot * Math.min(0.05 * length, 1.5 * scale + 4);
    const [a, b] = [line[0], line[1]], [c, d] = [line[line.length - 2], line[line.length - 1]];
    const ab = distance(a, b) || 1, cd = distance(c, d) || 1;
    const first: Vec2 = [a[0] - ((b[0] - a[0]) / ab) * reach * before, a[1] - ((b[1] - a[1]) / ab) * reach * before];
    const last: Vec2 = [d[0] + ((d[0] - c[0]) / cd) * reach * after, d[1] + ((d[1] - c[1]) / cd) * reach * after];
    path = [first, ...line, last];
  }

  const fine = subdivide(path, Math.min(4, Math.max(1, length / 40)));
  const along = lengthsOf(fine), total = along.at(-1)! || 1;
  // how far it is all moved (the ends), bent (the middle of an open line) and wavered (all along)
  const shift = r * (0.35 * scale + Math.min(0.008 * length, 2.5));
  const bend = closed ? 0 : r * bowing * Math.min(0.015 * length, 2 * scale + 8);
  const waver = r * Math.min(0.004 * length + 0.2 * scale, 2 + 0.3 * scale);
  return fine.map((point, i): Vec2 => {
    const q = along[i] / total;
    const a = fine[Math.max(0, i - 1)], b = fine[Math.min(fine.length - 1, i + 1)], span = distance(a, b) || 1;
    const nx = -(b[1] - a[1]) / span, ny = (b[0] - a[0]) / span;
    const off = bend * bow * Math.sin(Math.PI * q)
      + waver * (slow.size * Math.sin(TAU * slow.cycles * q + slow.phase) + 0.5 * quick.size * Math.sin(TAU * quick.cycles * q + quick.phase));
    return [
      point[0] + shift * (startX + (endX - startX) * q) + nx * off,
      point[1] + shift * (startY + (endY - startY) * q) + ny * off
    ];
  });
}

export interface OvalOptions extends HandOptions {
  // An arc instead of a whole oval: the angles it runs between, in degrees clockwise from twelve o'clock
  arc?: readonly [from: number, to: number];
  // where a whole oval starts, in degrees clockwise from twelve o'clock. Default about -40, up and to the left,
  // where most people start a circle
  start?: number;
}

// An oval (a circle when the radii are equal) round `center`, as a person draws it in one movement: started up
// and to the left, gone round once and a little more, not quite the same size where it ends as where it began.
export function roughOval(center: Vec2, radii: Vec2, { roughness = 1, scale = 2, overshoot = 1, arc, start = -40 }: OvalOptions, next: () => number): Vec2[] {
  const signed = () => next() * 2 - 1;
  const from = signed(), past = next(), second = signed(), secondPhase = next() * TAU, third = signed(), thirdPhase = next() * TAU;
  const drift = signed(), moveX = signed(), moveY = signed(), stretchX = signed(), stretchY = signed(), tilt = signed();
  const r = Math.max(0, roughness);
  const [rx, ry] = [Math.abs(radii[0]), Math.abs(radii[1])], small = Math.min(rx, ry);
  // (angles as the canvas has them: radians clockwise from three o'clock)
  const toCanvas = (degrees: number) => ((degrees - 90) * Math.PI) / 180;
  const begin = arc ? toCanvas(arc[0]) : toCanvas(start) + r * from * 0.35;
  const sweep = arc ? toCanvas(arc[1]) - toCanvas(arc[0]) : TAU + r * overshoot * (0.2 + 0.4 * past);
  const cx = center[0] + r * moveX * (0.25 * scale + 0.012 * small), cy = center[1] + r * moveY * (0.25 * scale + 0.012 * small);
  const ax = rx * (1 + r * 0.03 * stretchX), ay = ry * (1 + r * 0.03 * stretchY);
  const turn = r * tilt * 0.05, cos = Math.cos(turn), sin = Math.sin(turn);
  const around = Math.PI * (3 * (rx + ry) - Math.sqrt((3 * rx + ry) * (rx + 3 * ry)));
  const count = Math.max(arc ? 8 : 24, Math.ceil((around * Math.abs(sweep)) / TAU / 3));
  const points: Vec2[] = [];
  for (let i = 0; i <= count; i++) {
    const q = i / count, angle = begin + sweep * q;
    // (lumps that repeat each time round, and a drift that does not, so the end misses the start)
    const k = 1 + r * (0.022 * second * Math.sin(2 * angle + secondPhase) + 0.012 * third * Math.sin(3 * angle + thirdPhase) + 0.035 * drift * ((angle - begin) / TAU));
    const x = ax * k * Math.cos(angle), y = ay * k * Math.sin(angle);
    points.push([cx + x * cos - y * sin, cy + x * sin + y * cos]);
  }
  return points;
}

// A smooth curve's points: the quadratic Bézier from `a` to `b` pulled towards `control`
export function quadratic(a: Vec2, control: Vec2, b: Vec2, step = 4): Vec2[] {
  const count = Math.max(2, Math.ceil((distance(a, control) + distance(control, b)) / step));
  return Array.from({ length: count + 1 }, (_, i): Vec2 => {
    const t = i / count, u = 1 - t;
    return [u * u * a[0] + 2 * u * t * control[0] + t * t * b[0], u * u * a[1] + 2 * u * t * control[1] + t * t * b[1]];
  });
}
