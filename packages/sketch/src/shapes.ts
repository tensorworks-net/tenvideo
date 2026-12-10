// Hand-drawn shapes: lines, rectangles, ellipses, circles, polygons, arcs, SVG paths and arrows, outlined with a
// wandering, doubled pen line and filled with hatching, cross-hatching, zigzags, dots or a swept colour. Each
// shape is a source, and drawn on over time it is drawn the way a person would: the outline first, edge by edge
// or round in one go, then the fill.
//
//   import { roughArrow, roughCircle, roughRect, sketch } from '@tensorworks-net/tenvideo-sketch';
//
//   layer(roughCircle({ center: [120, 120], radius: 100, fill: '#f43f5e', duration: 1.5 }))     // one shape, drawn on in 1.5 s
//   layer(sketch([                                                                              // a diagram, drawn in order
//     roughRect({ x: 200, y: 400, width: 360, height: 200, stroke: '#111', fill: '#fde68a' }),
//     roughArrow([560, 500], [900, 500], { stroke: '#111', bend: 0.2 }),
//     roughRect({ x: 900, y: 400, width: 360, height: 200, stroke: '#111', fill: '#bae6fd', fillStyle: 'cross-hatch' })
//   ], { size: [1920, 1080], duration: 4 }))
//
// Coordinates are units in the source's box, from its top left. A shape's box reaches from (0, 0) to a little
// beyond the shape (strokes wander past their lines); give `size` for a box of your own, such as the whole frame.
// The strokes are the same at any render scale and in a still as in a render: their randomness is seeded from the
// shape's numbers and `seed`, never from pixels or the clock.
import {
  clamp, TenvideoError, flattenPath, resolve, toEase, toSize, easeInOutSine,
  type Animatable, type DrawContext, type EaseLike, type Rect, type SizeLike, type Source, type Vec2
} from '@tensorworks-net/tenvideo';
import { fillMarks, type FillStyle } from './fill.ts';
import { drawMarks, lineMark, pace, type Mark, type PaceOptions, areaMark } from './marks.ts';
import { distance, hashSeed, lengthsOf, quadratic, random, roughen, roughOval, trimLine, type HandOptions, type OvalOptions } from './rough.ts';

// When a drawing is drawn on. Leave out both `progress` and `duration` for a finished drawing.
export interface SketchTiming {
  progress?: Animatable<number>;   // 0 to 1: how much of it is drawn. Takes the place of `duration`
  duration?: number;               // seconds to draw it all, from `start`
  start?: number;                  // seconds into the source when the pen starts. Default 0
  ease?: EaseLike;                 // of the pen's progress over `duration`. Default 'easeInOutSine'
}

export interface SketchStyle extends SketchTiming {
  name?: string;
  stroke?: Animatable<string> | false;   // the outline's colour, or false for none. Default white
  strokeWidth?: Animatable<number>;      // units. Default 4
  fill?: Animatable<string>;             // the fill's colour. Default: no fill
  fillStyle?: FillStyle;                 // Default 'hachure'
  fillWeight?: Animatable<number>;       // the width of each hatching stroke (radius of each dot), units. Default half of strokeWidth
  hachureAngle?: number;                 // of the hatching, degrees clockwise from pointing right. Default -41 (rising to the right)
  hachureGap?: number;                   // between hatching strokes, units. Default 4 × strokeWidth
  fillSpeed?: number;                    // how much faster than the outline the pen goes over the fill. Default 2.5
  roughness?: Animatable<number>;        // 0 is a ruler; 1 a steady hand; 2 and more a hurried one. Default 1
  bowing?: Animatable<number>;           // how much long lines bend. Default 1
  passes?: number;                       // times the pen goes over the outline. Default 2
  seed?: number;                         // another number gives other strokes for the same shape. Default 1
  size?: SizeLike;                       // the source's box, units. Default: the shape's extent, and a margin
}

// What a shape draws with: its style worked out for a frame, its random sequence, and the ways to make marks.
export interface Pen {
  readonly passes: number;
  readonly width: number;
  readonly stroke?: string;
  readonly hand: HandOptions;
  readonly next: () => number;
  // An outline stroke through `points`; none if the shape has no stroke (its randomness is used all the same,
  // so that a shape's strokes do not change when its fill does)
  line(points: readonly Vec2[], options?: { closed?: boolean; overshoot?: number }): Mark[];
  oval(center: Vec2, radii: Vec2, options?: OvalOptions): Mark[];
  // the shape's fill over `rings` (even-odd); none if it has no fill
  fill(rings: readonly (readonly Vec2[])[]): Mark[];
  // a solid area in the outline's colour (an arrow's head)
  solid(rings: readonly (readonly Vec2[])[]): Mark[];
}

export interface SketchShape {
  readonly kind: string;
  readonly bounds: Rect;           // where its lines are meant to be, units
  readonly margin: number;         // how far past them its strokes may go
  // its marks as they are at frame.time, in the order they are drawn
  marks(frame: DrawContext): readonly Mark[];
}

export interface Sketch extends Source {
  readonly shapes: readonly SketchShape[];
}

const info = { duration: Infinity, fps: 60 };

// A shape from its numbers (`geometry`, which seed its randomness), its extent, and how it is drawn with a pen
export function sketchShape(kind: string, geometry: readonly number[], bounds: Rect, style: SketchStyle, build: (pen: Pen) => Mark[]): SketchShape {
  const { stroke = '#fff', strokeWidth = 4, fill, fillStyle = 'hachure', fillWeight, hachureAngle = -41, hachureGap, fillSpeed = 2.5, roughness = 1, bowing = 1, passes = 2, seed = 1 } = style;
  if (!(passes >= 1)) throw new TenvideoError(`${kind}: \`passes\` must be 1 or more`);
  const first = resolve(strokeWidth, 0, info), gap = hachureGap ?? Math.max(2, first * 4);
  let last: { key: string; marks: Mark[] } | undefined;
  return {
    kind, bounds,
    margin: first * 2 + 8 * Math.max(1, resolve(roughness, 0, info)),
    marks(frame) {
      const at = <T>(value: Animatable<T>) => resolve(value, frame.time, frame);
      const width = at(strokeWidth), r = at(roughness), b = at(bowing);
      const ink = stroke === false ? undefined : at(stroke), paint = fill === undefined ? undefined : at(fill);
      const weight = fillWeight === undefined ? width / 2 : at(fillWeight);
      const key = JSON.stringify([width, r, b, ink, paint, weight]);
      if (last?.key === key) return last.marks;
      const next = random(hashSeed(seed, kind, ...geometry));
      const hand: HandOptions = { roughness: r, bowing: b, scale: width };
      const outline = (points: Vec2[]) => (ink === undefined || width <= 0 ? [] : [lineMark(points, { width, color: ink })]);
      const pen: Pen = {
        passes: Math.round(passes), width, stroke: ink, hand, next,
        line: (points, { closed = false, overshoot = 1 } = {}) => outline(roughen(points, { ...hand, overshoot, closed }, next)),
        oval: (center, radii, options = {}) => outline(roughOval(center, radii, { ...hand, ...options }, next)),
        fill: rings => (paint === undefined ? [] : fillMarks(rings, { style: fillStyle, color: paint, angle: hachureAngle, gap, weight, speed: fillSpeed, roughness: r, bowing: b }, next)),
        solid: rings => (ink === undefined ? [] : [areaMark(rings.map(ring => roughen(ring, { ...hand, roughness: r * 0.5, closed: true, overshoot: 0 }, next)), hachureAngle, { color: ink, gap: width * 2 })])
      };
      last = { key, marks: build(pen) };
      return last.marks;
    }
  };
}

const timingOf = ({ progress, duration, start, ease }: SketchTiming): SketchTiming => ({ progress, duration, start, ease });

// How much of a drawing is drawn at frame.time (0 to 1)
export function progressAt({ progress, duration, start = 0, ease }: SketchTiming, frame: DrawContext): number {
  if (progress !== undefined) return clamp(resolve(progress, frame.time, frame));
  if (duration === undefined) return 1;
  if (!(duration > 0)) return frame.time >= start ? 1 : 0;
  return toEase(ease, easeInOutSine)(clamp((frame.time - start) / duration));
}

export interface SketchOptions extends SketchTiming {
  name?: string;
  size?: SizeLike;          // the source's box. Default: as far as the shapes reach, and a margin
  pace?: PaceOptions;       // how quickly the pen gets from one mark to the next
}

// Several shapes as one drawing, drawn on in the order given (each shape's own timing is not used: the drawing's is)
export function sketch(items: Sketch | SketchShape | readonly (Sketch | SketchShape)[], { name, size, pace: travel, ...timing }: SketchOptions = {}): Sketch {
  const list = Array.isArray(items) ? items : [items as Sketch | SketchShape];
  const shapes = list.flatMap(item => ('shapes' in item ? item.shapes : [item as SketchShape]));
  if (!shapes.length) throw new TenvideoError('sketch(): give it at least one shape (roughRect(…), roughLine(…)…)');
  const box = size ? toSize(size) : {
    width: Math.ceil(Math.max(1, ...shapes.map(s => s.bounds.x + s.bounds.width + s.margin))),
    height: Math.ceil(Math.max(1, ...shapes.map(s => s.bounds.y + s.bounds.height + s.margin)))
  };
  let last: { parts: readonly (readonly Mark[])[]; marks: Mark[] } | undefined;
  return {
    kind: 'sketch', name, shapes, size: box,
    describe: () => shapes.map(s => s.kind).join(', '),
    draw(ctx, frame) {
      const progress = progressAt(timing, frame);
      if (progress <= 0) return;
      const parts = shapes.map(s => s.marks(frame));
      if (!last || parts.some((part, i) => part !== last!.parts[i])) last = { parts, marks: pace(parts.flat(), travel) };
      drawMarks(ctx, last.marks, progress);
    }
  };
}

// ---- the shapes ------------------------------------------------------------------------------------------------------
const boundsOf = (points: readonly Vec2[]): Rect => {
  const xs = points.map(p => p[0]), ys = points.map(p => p[1]);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
};
const one = (kind: string, geometry: readonly number[], bounds: Rect, style: SketchStyle, build: (pen: Pen) => Mark[]): Sketch =>
  sketch(sketchShape(kind, geometry, bounds, style, build), { name: style.name, size: style.size, ...timingOf(style) });
const repeat = (count: number, each: (pass: number) => Mark[]) => Array.from({ length: count }, (_, pass) => each(pass)).flat();

// A straight line from one point to another
export function roughLine(from: Vec2, to: Vec2, style: SketchStyle = {}): Sketch {
  return one('line', [...from, ...to], boundsOf([from, to]), style, pen => repeat(pen.passes, () => pen.line([from, to])));
}

export interface RoughRectOptions extends SketchStyle { x?: number; y?: number; width: number; height: number }

// A rectangle from its top left corner: the pen goes round it clockwise, an edge at a time, so the corners cross
export function roughRect({ x = 0, y = 0, width, height, ...style }: RoughRectOptions): Sketch {
  const corners: Vec2[] = [[x, y], [x + width, y], [x + width, y + height], [x, y + height]];
  return one('rect', [x, y, width, height], { x, y, width, height }, style, pen => [
    ...repeat(pen.passes, () => corners.flatMap((corner, i) => pen.line([corner, corners[(i + 1) % 4]]))),
    ...pen.fill([corners])
  ]);
}

// An ellipse's outline as a ring of points, for filling
export function ellipseRing(center: Vec2, radii: Vec2): Vec2[] {
  const count = Math.max(24, Math.min(180, Math.ceil((radii[0] + radii[1]) / 4)));
  return Array.from({ length: count }, (_, i): Vec2 => [center[0] + radii[0] * Math.cos((i / count) * Math.PI * 2), center[1] + radii[1] * Math.sin((i / count) * Math.PI * 2)]);
}

export interface RoughEllipseOptions extends SketchStyle { x?: number; y?: number; width: number; height: number }

// An ellipse touching the edges of its box, drawn round in one movement that goes on a little past its start
export function roughEllipse({ x = 0, y = 0, width, height, ...style }: RoughEllipseOptions, kind = 'ellipse'): Sketch {
  const center: Vec2 = [x + width / 2, y + height / 2], radii: Vec2 = [width / 2, height / 2];
  return one(kind, [x, y, width, height], { x, y, width, height }, style, pen => [
    ...repeat(pen.passes, () => pen.oval(center, radii)),
    ...pen.fill([ellipseRing(center, radii)])
  ]);
}

export interface RoughCircleOptions extends SketchStyle { center?: Vec2; radius: number }

// A circle round `center` (default: where it fits in its box at the top left)
export function roughCircle({ center, radius, ...style }: RoughCircleOptions): Sketch {
  const [cx, cy] = center ?? [radius, radius];
  return roughEllipse({ x: cx - radius, y: cy - radius, width: radius * 2, height: radius * 2, ...style }, 'circle');
}

export interface RoughPolygonOptions extends SketchStyle {
  points: readonly Vec2[];
  closed?: boolean;         // Default true. An open one is a line with corners, drawn in one movement, and not filled
}

// Straight edges through `points`. A closed polygon is drawn an edge at a time, so its corners cross
export function roughPolygon({ points, closed = true, ...style }: RoughPolygonOptions): Sketch {
  if (points.length < 2) throw new TenvideoError('roughPolygon(): give at least two points');
  return one(closed ? 'polygon' : 'polyline', points.flat(), boundsOf(points), style, pen => closed
    ? [...repeat(pen.passes, () => points.flatMap((point, i) => pen.line([point, points[(i + 1) % points.length]]))), ...pen.fill([points])]
    : repeat(pen.passes, () => pen.line(points)));
}

export interface RoughArcOptions extends SketchStyle {
  center: Vec2;
  radius: number | Vec2;    // one radius, or two for part of an ellipse
  from: number;             // where it starts and ends, in degrees clockwise from twelve o'clock
  to: number;
}

// Part of a circle (or of an ellipse), from one angle to another
export function roughArc({ center, radius, from, to, ...style }: RoughArcOptions): Sketch {
  const radii: Vec2 = typeof radius === 'number' ? [radius, radius] : radius;
  return one('arc', [...center, ...radii, from, to], { x: center[0] - radii[0], y: center[1] - radii[1], width: radii[0] * 2, height: radii[1] * 2 }, style,
    pen => repeat(pen.passes, () => pen.oval(center, radii, { arc: [from, to] })));
}

// A line's pieces between its sharp corners (more than `angle` degrees of turn), each drawn in its own movement
export function splitAtCorners(points: readonly Vec2[], closed: boolean, angle = 50): { points: Vec2[]; closed: boolean }[] {
  const n = points.length, limit = Math.cos((angle * Math.PI) / 180);
  const sharp = (i: number) => {
    const a = points[(i - 1 + n) % n], b = points[i], c = points[(i + 1) % n];
    const ux = b[0] - a[0], uy = b[1] - a[1], vx = c[0] - b[0], vy = c[1] - b[1], d = Math.hypot(ux, uy) * Math.hypot(vx, vy);
    return d > 0 && (ux * vx + uy * vy) / d < limit;
  };
  const corners = Array.from({ length: n }, (_, i) => i).filter(i => (closed || (i > 0 && i < n - 1)) && sharp(i));
  if (!corners.length) return [{ points: [...points], closed }];
  const out: { points: Vec2[]; closed: boolean }[] = [];
  if (!closed) {
    let from = 0;
    for (const corner of [...corners, n - 1]) { out.push({ points: points.slice(from, corner + 1), closed: false }); from = corner; }
    return out;
  }
  // (round from the first corner back to it)
  const round = [...points.slice(corners[0]), ...points.slice(0, corners[0] + 1)];
  const at = corners.map(c => (c - corners[0] + n) % n).concat(n);
  for (let i = 0; i + 1 < at.length; i++) out.push({ points: round.slice(at[i], at[i + 1] + 1), closed: false });
  return out;
}

export interface RoughPathOptions extends SketchStyle {
  detail?: number;          // how many straight pieces a curve of the path's size becomes. Default 120
}

// SVG path data ("M10 80 C 40 10, 65 10, 95 80"), in the source's units. Each run between sharp corners is one
// movement of the pen, so corners cross as a rectangle's do and curves stay smooth
export function roughPath(data: string, { detail = 120, ...style }: RoughPathOptions = {}): Sketch {
  const parts = flattenPath(data, detail);
  if (!parts.length) throw new TenvideoError(`roughPath(): "${data.slice(0, 40)}" has nothing to draw`);
  const all = parts.flatMap(part => part.points);
  return one('path', all.flat(), boundsOf(all), style, pen => [
    ...repeat(pen.passes, () => parts.flatMap(part => splitAtCorners(part.points, part.closed).flatMap(piece => pen.line(piece.points, { closed: piece.closed })))),
    ...pen.fill(parts.filter(part => part.closed).map(part => part.points))
  ]);
}

export interface RoughArrowOptions extends SketchStyle {
  bend?: number;                              // how far the middle bows out to the left of the way it goes, as a fraction of its length; negative bows right. Default 0
  head?: 'open' | 'triangle' | 'none';        // a V, a filled triangle, or nothing. Default 'open'
  heads?: 'end' | 'start' | 'both';           // Default 'end'
  headLength?: number;                        // units. Default 5 × strokeWidth + 12, and no more than 40% of the arrow
  headAngle?: number;                         // between the shaft and each side of the head, degrees. Default 28
}

const unit = (a: Vec2, b: Vec2): Vec2 => { const d = distance(a, b) || 1; return [(b[0] - a[0]) / d, (b[1] - a[1]) / d]; };
const turned = ([x, y]: Vec2, degrees: number): Vec2 => { const a = (degrees * Math.PI) / 180; return [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)]; };

// The first `from` and last `to` units of a line taken off
function shorten(points: readonly Vec2[], from: number, to: number): Vec2[] {
  const reversed = (list: readonly Vec2[]) => [...list].reverse();
  const total = lengthsOf(points).at(-1)!;
  const kept = trimLine(points, lengthsOf(points), Math.max(0, total - to));
  const back = reversed(kept);
  return reversed(trimLine(back, lengthsOf(back), Math.max(0, lengthsOf(back).at(-1)! - from)));
}

// An arrow from one point to another, straight or bent, with hand-drawn heads: the shaft first, then each head
export function roughArrow(from: Vec2, to: Vec2, { bend = 0, head = 'open', heads = 'end', headLength, headAngle = 28, ...style }: RoughArrowOptions = {}): Sketch {
  const length = distance(from, to);
  if (!(length > 0)) throw new TenvideoError('roughArrow(): its two ends are the same point');
  const [dx, dy] = unit(from, to);
  const control: Vec2 = [(from[0] + to[0]) / 2 + dy * bend * length, (from[1] + to[1]) / 2 - dx * bend * length];
  const shaft = bend ? quadratic(from, control, to) : [from, to];
  const size = Math.min(length * 0.4, headLength ?? 5 * resolve(style.strokeWidth ?? 4, 0, info) + 12);
  // each head: its tip and the way back along the shaft from it
  const ends: [Vec2, Vec2][] = [];
  if (head !== 'none' && heads !== 'start') ends.push([to, unit(to, bend ? control : from)]);
  if (head !== 'none' && heads !== 'end') ends.push([from, unit(from, bend ? control : to)]);
  const barbs = ends.map(([tip, back]): [Vec2, Vec2, Vec2] => {
    const [l, r] = [turned(back, headAngle), turned(back, -headAngle)];
    return [[tip[0] + l[0] * size, tip[1] + l[1] * size], tip, [tip[0] + r[0] * size, tip[1] + r[1] * size]];
  });
  // (a filled head covers the end of the shaft, so the shaft stops inside it)
  const cut = head === 'triangle' ? size * 0.6 : 0;
  const line = cut ? shorten(shaft, heads !== 'end' ? cut : 0, heads !== 'start' ? cut : 0) : shaft;
  return one('arrow', [...from, ...to, bend, size, headAngle, head.length, heads.length], boundsOf([...shaft, ...barbs.flat()]), style, pen => [
    ...repeat(pen.passes, () => pen.line(line)),
    ...barbs.flatMap(([a, tip, b]) => head === 'triangle'
      ? [...repeat(pen.passes, () => pen.line([tip, a, b], { closed: true, overshoot: 0.5 })), ...pen.solid([[tip, a, b]])]
      : repeat(pen.passes, () => pen.line([a, tip, b], { overshoot: 0.5 })))
  ]);
}
