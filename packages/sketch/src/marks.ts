// Marks: what a pen leaves, in the order it leaves them. A drawing is a list of marks (lines, dots and filled
// areas), and drawing it part of the way is drawing the marks up to a point, the last one only partly: the pen
// moving along its line, a filled area swept in.
//
//   import { drawMarks, lineMark, pace } from '@tensorworks-net/tenvideo-sketch';
//
//   const marks = pace([lineMark(points, { width: 4, color: '#111' }), lineMark(more, { width: 4, color: '#111' })]);
//   drawMarks(ctx, marks, 0.3);        // the first 30% of the pen's time: the start of the first line
//
// Each mark has a weight (how long the pen takes over it, as a length drawn) and a lift (how long it takes to get
// there from the last one), so progress is shared out as a person's time would be: long lines take longer than
// short ones, and hatching, done quickly, takes less than its length.
import { Path2D, type Context2D, type Path, type Vec2 } from '@tensorworks-net/tenvideo';
import { distance, lengthsOf, trimLine } from './rough.ts';

export interface Mark {
  readonly kind: 'line' | 'dot' | 'area';
  // line: the pen's path; dot: its centre; area: unused (see rings)
  readonly points: readonly Vec2[];
  // area: the outlines filled (even-odd), and the direction it is swept in, degrees clockwise from pointing right
  readonly rings?: readonly (readonly Vec2[])[];
  readonly angle?: number;
  readonly width: number;          // line: its width; dot: its radius
  readonly color: string;
  readonly cap?: 'round' | 'butt' | 'square';
  readonly alpha?: number;         // Default 1
  readonly weight: number;         // how long the pen takes over it, as units of length drawn
  readonly lift: number;           // how long it takes to get to it from the mark before, likewise
  readonly lengths?: readonly number[];   // line: lengthsOf(points)
}

export interface MarkOptions {
  width: number;
  color: string;
  cap?: 'round' | 'butt' | 'square';
  alpha?: number;
  speed?: number;      // how much faster than an outline the pen goes over it (hatching is quick). Default 1
}

export function lineMark(points: readonly Vec2[], { width, color, cap = 'round', alpha, speed = 1 }: MarkOptions): Mark {
  const lengths = lengthsOf(points);
  return { kind: 'line', points, width, color, cap, alpha, lengths, weight: lengths.at(-1)! / speed, lift: 0 };
}

export function dotMark(center: Vec2, { width, color, alpha, speed = 1 }: MarkOptions): Mark {
  return { kind: 'dot', points: [center], width, color, alpha, weight: (width * 4) / speed, lift: 0 };
}

// A filled area, swept in along `angle` (degrees clockwise from pointing right). Its weight is that of hatching it
// with lines `gap` apart.
export function areaMark(rings: readonly (readonly Vec2[])[], angle: number, { color, alpha, speed = 1, gap = 8 }: Omit<MarkOptions, 'width'> & { gap?: number }): Mark {
  let area = 0;
  for (const ring of rings) for (let i = 0; i < ring.length; i++) { const a = ring[i], b = ring[(i + 1) % ring.length]; area += a[0] * b[1] - b[0] * a[1]; }
  return { kind: 'area', points: [], rings, angle, width: 0, color, alpha, weight: Math.abs(area) / 2 / gap / speed, lift: 0 };
}

const startOf = (mark: Mark): Vec2 | undefined => mark.kind === 'area' ? mark.rings?.[0]?.[0] : mark.points[0];
const endOf = (mark: Mark): Vec2 | undefined => mark.kind === 'area' ? mark.rings?.[0]?.[0] : mark.points.at(-1);

export interface PaceOptions {
  travel?: number;     // the pen moves between marks this many times faster than it draws. Default 4
  pause?: number;      // and lifts and puts down again in the time it would draw this many units. Default 6
}

// The marks with lifts set from the distance the pen travels between them
export function pace(marks: readonly Mark[], { travel = 4, pause = 6 }: PaceOptions = {}): Mark[] {
  return marks.map((mark, i) => {
    if (i === 0) return { ...mark, lift: 0 };
    const from = endOf(marks[i - 1]), to = startOf(mark);
    return { ...mark, lift: pause + (from && to ? distance(from, to) / travel : 0) };
  });
}

// The pen's whole time over the marks, in units of length drawn
export const markTime = (marks: readonly Mark[]): number => marks.reduce((sum, mark) => sum + mark.lift + mark.weight, 0);

// Draws `progress` (0 to 1) of the marks, in order: everything before the pen whole, the mark under it in part.
export function drawMarks(ctx: Context2D, marks: readonly Mark[], progress = 1): void {
  if (!(progress > 0) || !marks.length) return;
  let left = progress >= 1 ? Infinity : progress * markTime(marks);
  // (whole lines of one style are gathered into one path: hatching is hundreds of them)
  let batch: { path: Path; width: number; color: string; cap: string; alpha: number } | undefined;
  const flush = () => {
    if (!batch) return;
    ctx.save();
    ctx.globalAlpha *= batch.alpha;
    ctx.strokeStyle = batch.color;
    ctx.lineWidth = batch.width;
    ctx.lineCap = batch.cap as CanvasLineCap;
    ctx.lineJoin = 'round';
    ctx.stroke(batch.path);
    ctx.restore();
    batch = undefined;
  };
  for (const mark of marks) {
    left -= mark.lift;
    if (left <= 0) break;
    const part = mark.weight > 0 ? Math.min(1, left / mark.weight) : 1;
    left -= mark.weight;
    if (mark.kind === 'line') {
      const points = part >= 1 ? mark.points : trimLine(mark.points, mark.lengths ?? lengthsOf(mark.points), part * (mark.lengths?.at(-1) ?? 0));
      if (points.length < 2 || mark.width <= 0) continue;
      const cap = mark.cap ?? 'round', alpha = mark.alpha ?? 1;
      if (!batch || batch.width !== mark.width || batch.color !== mark.color || batch.cap !== cap || batch.alpha !== alpha) {
        flush();
        batch = { path: new Path2D(), width: mark.width, color: mark.color, cap, alpha };
      }
      batch.path.moveTo(points[0][0], points[0][1]);
      for (let i = 1; i < points.length; i++) batch.path.lineTo(points[i][0], points[i][1]);
      continue;
    }
    flush();
    ctx.save();
    ctx.globalAlpha *= mark.alpha ?? 1;
    ctx.fillStyle = mark.color;
    if (mark.kind === 'dot') {
      const [x, y] = mark.points[0];
      ctx.beginPath();
      ctx.arc(x, y, mark.width * Math.min(1, part * 1.5), 0, Math.PI * 2);
      ctx.fill();
    } else if (mark.rings?.length) {
      const area = new Path2D();
      for (const ring of mark.rings) ring.forEach(([x, y], i) => (i ? area.lineTo(x, y) : area.moveTo(x, y)));
      if (part < 1) ctx.clip(sweptTo(mark.rings, mark.angle ?? 0, part));
      ctx.fill(area, 'evenodd');
    }
    ctx.restore();
  }
  flush();
}

// The half of the plane already swept by a broad pen moving across `rings` along `angle`, `part` of the way
function sweptTo(rings: readonly (readonly Vec2[])[], angle: number, part: number): Path {
  // (the sweep goes across the lines of a hatching at that angle, so it moves along the angle turned a quarter)
  const a = ((angle + 90) * Math.PI) / 180, dx = Math.cos(a), dy = Math.sin(a);
  let low = Infinity, high = -Infinity, far = 0;
  for (const ring of rings) for (const [x, y] of ring) { const d = x * dx + y * dy; low = Math.min(low, d); high = Math.max(high, d); far = Math.max(far, Math.abs(x) + Math.abs(y)); }
  const edge = low + (high - low) * part, span = far * 2 + 10;
  // a band from far behind the sweep's start up to its edge, as wide as everything
  const path = new Path2D();
  const at = (along: number, side: number): Vec2 => [dx * along - dy * side, dy * along + dx * side];
  [at(low - 10, -span), at(edge, -span), at(edge, span), at(low - 10, span)].forEach(([x, y], i) => (i ? path.lineTo(x, y) : path.moveTo(x, y)));
  path.closePath();
  return path;
}
