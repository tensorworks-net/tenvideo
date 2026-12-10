// Fills, the way they are done with a pen: parallel strokes at an angle (hachure), the same again across them
// (cross-hatch), one stroke going back and forth (zigzag), dots, or a solid colour swept in like a broad marker.
//
//   import { fillMarks, random } from '@tensorworks-net/tenvideo-sketch';
//
//   const square = [[0, 0], [200, 0], [200, 200], [0, 200]];
//   fillMarks([square], { style: 'hachure', color: '#e11d48', angle: -41, gap: 12, weight: 2 }, random(7));
//
// A fill is worked out against the outline the shape is meant to have (one or more rings, filled even-odd) and
// stays inside it: each stroke stops short of the edge by half its width and by as far as the hand wanders.
import type { Vec2 } from '@tensorworks-net/tenvideo';
import { areaMark, dotMark, lineMark, type Mark } from './marks.ts';
import { roughen, type HandOptions } from './rough.ts';

export type FillStyle = 'hachure' | 'cross-hatch' | 'zigzag' | 'dots' | 'solid';

export interface FillOptions extends Omit<HandOptions, 'scale'> {
  style?: FillStyle;     // Default 'hachure'
  color: string;
  angle?: number;        // of the strokes, degrees clockwise from pointing right. Default -41 (rising to the right)
  gap?: number;          // between strokes (or dots), units. Default 10
  weight?: number;       // the width of each stroke (the radius of each dot), units. Default 2
  speed?: number;        // how much faster than an outline the pen goes over a fill. Default 2.5
}

type Ring = readonly Vec2[];
export interface Span { a: Vec2; b: Vec2 }

// The straight strokes of a hatching: across `rings` at `angle`, `gap` apart, each stopped `inset` short of the
// edge. Rows come in order and go back and forth, as a hand does them. `offset` (0 to 1) moves the rows within a gap.
export function hatchSpans(rings: readonly Ring[], { angle = -41, gap = 10, inset = 0, offset = 0.5 }: { angle?: number; gap?: number; inset?: number; offset?: number } = {}): Span[][] {
  const a = (angle * Math.PI) / 180, cos = Math.cos(a), sin = Math.sin(a);
  // (turned so the strokes run along x: rows are then lines of constant y)
  const turned = rings.map(ring => ring.map(([x, y]): Vec2 => [x * cos + y * sin, -x * sin + y * cos]));
  const back = ([x, y]: Vec2): Vec2 => [x * cos - y * sin, x * sin + y * cos];
  let low = Infinity, high = -Infinity;
  for (const ring of turned) for (const [, y] of ring) { low = Math.min(low, y); high = Math.max(high, y); }
  if (!(gap > 0) || !Number.isFinite(low)) return [];
  const rows: Span[][] = [];
  for (let y = low + gap * offset, row = 0; y < high; y += gap, row++) {
    const xs: number[] = [];
    for (const ring of turned) {
      for (let i = 0; i < ring.length; i++) {
        const p = ring[i], q = ring[(i + 1) % ring.length];
        if ((p[1] <= y && q[1] > y) || (q[1] <= y && p[1] > y)) xs.push(p[0] + ((y - p[1]) * (q[0] - p[0])) / (q[1] - p[1]));
      }
    }
    xs.sort((m, n) => m - n);
    const spans: Span[] = [];
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const from = xs[i] + inset, to = xs[i + 1] - inset;
      if (to - from > inset * 0.5 + 1e-6) spans.push({ a: back([from, y]), b: back([to, y]) });
    }
    if (!spans.length) continue;
    // (every other row is drawn the other way, and its pieces in the other order)
    rows.push(row % 2 ? spans.reverse().map(({ a: s, b: e }) => ({ a: e, b: s })) : spans);
  }
  return rows;
}

// The marks of a fill, in the order a hand makes them
export function fillMarks(rings: readonly Ring[], { style = 'hachure', color, angle = -41, gap = 10, weight = 2, speed = 2.5, roughness = 1, bowing = 1, overshoot = 0 }: FillOptions, next: () => number): Mark[] {
  if (!rings.some(ring => ring.length > 2)) return [];
  // (hatching wanders less than an outline: it is quick, short and close to its neighbours)
  const hand = { roughness: roughness * 0.6, bowing: bowing * 0.5, scale: weight, overshoot };
  const wander = roughness * (0.3 * weight + 1.2);
  const stroke = { width: weight, color, speed };
  if (style === 'solid') {
    const edges = rings.map(ring => roughen(ring, { ...hand, closed: true, overshoot: 0 }, next));
    return [areaMark(edges, angle, { color, speed, gap: weight * 3 })];
  }
  if (style === 'dots') {
    const out: Mark[] = [];
    for (const row of hatchSpans(rings, { angle, gap, inset: weight + wander })) {
      for (const { a, b } of row) {
        const length = Math.hypot(b[0] - a[0], b[1] - a[1]), count = Math.max(1, Math.floor(length / gap) + 1);
        for (let i = 0; i < count; i++) {
          const t = count === 1 ? 0.5 : i / (count - 1), jx = (next() * 2 - 1) * wander * 0.5, jy = (next() * 2 - 1) * wander * 0.5;
          out.push(dotMark([a[0] + (b[0] - a[0]) * t + jx, a[1] + (b[1] - a[1]) * t + jy], { ...stroke, width: weight * (0.8 + 0.4 * next()) }));
        }
      }
    }
    return out;
  }
  const inset = weight / 2 + wander;
  if (style === 'zigzag') {
    // one line from the start of a row to the end of the next, and on, while each row is one piece (rows go
    // back and forth, so the start of each is on the other side from the last)
    const out: Mark[] = [];
    let run: Vec2[] = [];
    const end = () => { if (run.length > 1) out.push(lineMark(roughen(run, hand, next), stroke)); run = []; };
    for (const row of hatchSpans(rings, { angle, gap: gap / 2, inset })) {
      if (row.length !== 1) { end(); for (const span of row) out.push(lineMark(roughen([span.a, span.b], hand, next), stroke)); continue; }
      run.push(row[0].a);
    }
    end();
    return out;
  }
  // (each stroke stops a little short of the edge by its own amount, as a hand's do)
  const short = ({ a, b }: Span): Vec2[] => {
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, dx = (b[0] - a[0]) / length, dy = (b[1] - a[1]) / length;
    const s = Math.min(length * 0.2, next() * wander * 1.5), e = Math.min(length * 0.2, next() * wander * 1.5);
    return [[a[0] + dx * s, a[1] + dy * s], [b[0] - dx * e, b[1] - dy * e]];
  };
  const lines = (at: number) => hatchSpans(rings, { angle: at, gap, inset }).flat().map(span => lineMark(roughen(short(span), hand, next), stroke));
  return style === 'cross-hatch' ? [...lines(angle), ...lines(angle + 90)] : lines(angle);
}
