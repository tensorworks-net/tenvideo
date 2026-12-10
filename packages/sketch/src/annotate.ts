// Annotations: the marks a presenter makes on a slide with a pen. An underline, a box, a circle round something,
// a highlighter stroke behind it, a strike-through, a cross, a bracket, drawn on over a moment.
//
//   import { annotate, annotateInTurn } from '@tensorworks-net/tenvideo-sketch';
//
//   const title = layer(text('Ship it on Friday', { size: 120 }), { position: [960, 400] });
//   layers: [
//     annotate(title, { type: 'highlight', start: 1 }),                 // beneath the words, multiplied over them
//     title,
//     annotate(title, { type: 'underline', color: '#e11d48', start: 2, duration: 0.6 }),
//     annotate({ x: 200, y: 700, width: 300, height: 80 }, { type: 'circle', start: 3 })    // any box, in units
//   ]
//   ...annotateInTurn([{ target: a, type: 'box' }, { target: b, type: 'circle' }], { start: 4 })   // one after another
//
// An annotation of a layer follows the layer's position, anchor, scale and rotation, animated or not. (It does not
// follow the layer's enter and exit motions, nor a `fit`.) A text source says where its lines are, and underlines,
// strike-throughs and highlights of it are drawn line by line, each as long as its line. For anything else of
// several lines, give `lines`: how many (equal rows of the box), or the box of each line.
import {
  TenvideoError, isLayer, isSource, layer, read, resolve, toSize,
  type Animatable, type Animation, type BlendMode, type DrawContext, type EaseLike, type Insets, type Layer, type Lazy, type Rect, type Size, type SizeLike, type Source, type Vec2
} from '@tensorworks-net/tenvideo';
import { drawMarks, lineMark, type Mark } from './marks.ts';
import { hashSeed, random, roughen, roughOval } from './rough.ts';
import { progressAt } from './shapes.ts';

export type AnnotationType = 'underline' | 'box' | 'circle' | 'highlight' | 'strike-through' | 'crossed-off' | 'bracket';
export type BracketSide = 'left' | 'right' | 'top' | 'bottom';

export interface AnnotationStyle {
  type: AnnotationType;
  name?: string;
  color?: Animatable<string>;           // Default red ('#ef4444'); a highlight's, yellow ('#fde047')
  strokeWidth?: Animatable<number>;     // units. Default 5. A highlight is as tall as the line it covers instead
  padding?: Insets;                     // room between the target and the mark, units: one number, or [top, right, bottom, left].
                                        //   Default 8 for box and circle, 10 for bracket, [0, 6, 0, 6] for highlight, 0 for the rest
  iterations?: number;                  // times the pen goes over it. Default 2
  rtl?: boolean;                        // drawn right to left (underline, strike-through, highlight, crossed-off)
  sides?: readonly BracketSide[];       // bracket: which sides. Default ['right']
  arm?: number;                         // bracket: the length of its ends, units. Default about an eighth of its side
  fit?: 'around' | 'inside';            // circle: round the target's corners, or touching its box's edges. Default 'around'
  lines?: number | readonly Rect[];     // the target's lines: how many (equal rows), or each one's box in the target's units.
                                        //   Default: a text source's own lines; one line for anything else
  roughness?: Animatable<number>;       // Default 1
  bowing?: Animatable<number>;          // Default 1
  seed?: number;                        // Default 1
  progress?: Animatable<number>;        // 0 to 1: how much is drawn. Takes the place of `duration`
  duration?: number;                    // seconds to draw it. Default 0.8
  ease?: EaseLike;                      // Default 'easeInOutSine'
}

export interface AnnotationOptions extends AnnotationStyle {
  size: SizeLike;                       // the box it annotates
  start?: number;                       // seconds into the source when the pen starts. Default 0
}

// A source whose box is the annotated box with `inset` units of room round it, for strokes that go outside it
export interface AnnotationSource extends Source {
  readonly inset: number;
}

export const ANNOTATION_DURATION = 0.8;
const PADDING: Record<AnnotationType, Insets> = { underline: 0, 'strike-through': 0, 'crossed-off': 0, box: 8, circle: 8, bracket: 10, highlight: [0, 6, 0, 6] };
const info = { duration: Infinity, fps: 60 };

// The rows of a box: the lines of text in it
function rowsOf(box: Size, lines: AnnotationStyle['lines']): Rect[] {
  if (lines === undefined) return [{ x: 0, y: 0, ...box }];
  if (typeof lines !== 'number') return lines.map(({ x, y, width, height }) => ({ x, y, width, height }));
  const count = Math.max(1, Math.round(lines));
  return Array.from({ length: count }, (_, i) => ({ x: 0, y: (box.height * i) / count, width: box.width, height: box.height / count }));
}

const grow = (r: Rect, [top, right, bottom, left]: readonly number[]): Rect => ({ x: r.x - left, y: r.y - top, width: r.width + left + right, height: r.height + top + bottom });
const union = (rows: readonly Rect[]): Rect => {
  const x = Math.min(...rows.map(r => r.x)), y = Math.min(...rows.map(r => r.y));
  return { x, y, width: Math.max(...rows.map(r => r.x + r.width)) - x, height: Math.max(...rows.map(r => r.y + r.height)) - y };
};

// The radii of an oval round a box. 'around' passes outside the box's corners, by less on the long side than a
// circle scaled up would (people circle a word with a flat oval); 'inside' touches the middle of each edge.
export function ovalAround(box: Size, fit: 'around' | 'inside' = 'around'): Vec2 {
  const half: Vec2 = [box.width / 2, box.height / 2];
  if (fit === 'inside') return half;
  const wide = half[0] >= half[1], long = Math.max(...half), short = Math.min(...half);
  const k = 1.2 + 0.2 * (long > 0 ? short / long : 1);
  const across = short / Math.sqrt(1 - 1 / (k * k));
  return wide ? [long * k, across] : [across, long * k];
}

export interface AnnotationLook {
  color: string;
  width: number;
  roughness: number;
  bowing: number;
}

// The marks of an annotation of a box at the origin, in the order the pen makes them
export function annotationMarks(box: Size, style: AnnotationStyle, look: AnnotationLook): Mark[] {
  const { type, iterations = 2, rtl = false, sides = ['right'], arm, fit = 'around', seed = 1 } = style;
  const padding = style.padding ?? PADDING[type];
  const pad = typeof padding === 'number' ? [padding, padding, padding, padding] : padding;
  const rows = rowsOf(box, style.lines);
  const next = random(hashSeed(seed, type, box.width, box.height, ...rows.flatMap(r => [r.x, r.y, r.width, r.height]), ...sides));
  const { color, width, roughness, bowing } = look;
  const hand = { roughness, bowing, scale: width };
  const times = Math.max(1, Math.round(iterations));
  const stroke = (points: Vec2[], options: { closed?: boolean; overshoot?: number } = {}) => lineMark(roughen(points, { ...hand, ...options }, next), { width, color });
  const repeat = (each: () => Mark[]) => Array.from({ length: times }, each).flat();
  const across = (r: Rect, at: number): Vec2[] => (rtl ? [[r.x + r.width, r.y + r.height * at], [r.x, r.y + r.height * at]] : [[r.x, r.y + r.height * at], [r.x + r.width, r.y + r.height * at]]);

  switch (type) {
    case 'underline': return rows.flatMap(row => repeat(() => [stroke(across(grow(row, pad), 1))]));
    case 'strike-through': return rows.flatMap(row => repeat(() => [stroke(across(grow(row, pad), 0.5))]));
    case 'highlight':
      // A broad, flat-ended marker along each line. Each pass covers part of the line's height, one above the
      // other, overlapping, so that together they cover it with uneven edges.
      return rows.flatMap(row => {
        const r = grow(row, pad), band = times === 1 ? r.height : r.height * 0.62;
        return Array.from({ length: times }, (_, i) => {
          const at = times === 1 ? 0.5 : (band / 2 + ((r.height - band) * i) / (times - 1)) / r.height;
          const points = across(r, at);
          return lineMark(roughen(points, { roughness, bowing: bowing * 0.4, scale: Math.max(width, band * 0.15), overshoot: 0.8 }, next), { width: band, color, cap: 'butt' });
        });
      });
    case 'box': {
      const r = grow(union(rows), pad);
      const corners: Vec2[] = [[r.x, r.y], [r.x + r.width, r.y], [r.x + r.width, r.y + r.height], [r.x, r.y + r.height]];
      return repeat(() => corners.map((corner, i) => stroke([corner, corners[(i + 1) % 4]])));
    }
    case 'circle': {
      const r = grow(union(rows), pad);
      const center: Vec2 = [r.x + r.width / 2, r.y + r.height / 2], radii = ovalAround(r, fit);
      return repeat(() => [lineMark(roughOval(center, radii, hand, next), { width, color })]);
    }
    case 'crossed-off': {
      const r = grow(union(rows), pad), [x0, y0, x1, y1] = [r.x, r.y, r.x + r.width, r.y + r.height];
      const lines: Vec2[][] = [[[x0, y0], [x1, y1]], [[x1, y0], [x0, y1]]];
      return (rtl ? [lines[1], lines[0]] : lines).flatMap(points => repeat(() => [stroke(points)]));
    }
    case 'bracket': {
      const r = grow(union(rows), pad), [x0, y0, x1, y1] = [r.x, r.y, r.x + r.width, r.y + r.height];
      const end = (span: number) => arm ?? Math.min(30, Math.max(6, span * 0.12));
      const shapes: Record<BracketSide, () => Vec2[]> = {
        left: () => { const a = end(r.height); return [[x0 + a, y0], [x0, y0], [x0, y1], [x0 + a, y1]]; },
        right: () => { const a = end(r.height); return [[x1 - a, y0], [x1, y0], [x1, y1], [x1 - a, y1]]; },
        top: () => { const a = end(r.width); return [[x0, y0 + a], [x0, y0], [x1, y0], [x1, y0 + a]]; },
        bottom: () => { const a = end(r.width); return [[x0, y1 - a], [x0, y1], [x1, y1], [x1, y1 - a]]; }
      };
      return sides.flatMap(side => {
        if (!shapes[side]) throw new TenvideoError(`annotate(): no bracket side "${side}" (there are left, right, top and bottom)`);
        return repeat(() => [stroke(shapes[side](), { overshoot: 0.4 })]);
      });
    }
    default: throw new TenvideoError(`annotate(): no annotation type "${type as string}" (there are underline, box, circle, highlight, strike-through, crossed-off and bracket)`);
  }
}

// How far the marks reach outside a box at the origin
function overflow(box: Size, marks: readonly Mark[]): number {
  let out = 0;
  for (const mark of marks) {
    const half = mark.width / 2;
    for (const [x, y] of mark.points) out = Math.max(out, half - x, x + half - box.width, half - y, y + half - box.height);
  }
  return out;
}

// The boxes of a source's lines at a time in its own time, if it can say (the core's text() can)
type LineSource = Source & { lines(time?: number): readonly Rect[] };
const hasLines = (source: Source | undefined): source is LineSource => typeof (source as Partial<LineSource> | undefined)?.lines === 'function';

// `rowsAt` gives the target's lines at a time in the annotation's own time, when they are not given in the style
function annotationSource(boxOf: () => Size | undefined, style: AnnotationStyle, start: number, target?: Source, rowsAt?: (time: number) => readonly Rect[] | undefined): AnnotationSource {
  const { color = style.type === 'highlight' ? '#fde047' : '#ef4444', strokeWidth = 5, roughness = 1, bowing = 1, progress, duration = ANNOTATION_DURATION, ease } = style;
  let box: Size | undefined, inset = 0, last: { key: string; marks: Mark[] } | undefined;
  const look = (time: number, frame?: DrawContext): AnnotationLook => ({
    color: resolve(color, time, frame ?? info), width: resolve(strokeWidth, time, frame ?? info),
    roughness: resolve(roughness, time, frame ?? info), bowing: resolve(bowing, time, frame ?? info)
  });
  // (without a time, the target's own lines are not asked for: the room round the box is set before a start
  // given as a marker's time can be read, and lines inside the box need no more room than the box's rows)
  const marksFor = (size: Size, values: AnnotationLook, time?: number) => {
    // (a text's lines, boxes only: the words in them do not matter here)
    const rows = style.lines === undefined && time !== undefined ? rowsAt?.(time)?.map(({ x, y, width, height }) => ({ x, y, width, height })) : undefined;
    const key = JSON.stringify([values, rows]);
    if (last?.key !== key) last = { key, marks: annotationMarks(size, rows?.length ? { ...style, lines: rows } : style, values) };
    return last.marks;
  };
  // (the room round the box is set once, from the marks as they first are, with some to spare for change)
  const settle = (): boolean => {
    const size = boxOf();
    if (!size) return false;
    box = { width: size.width, height: size.height };
    const values = look(0);
    inset = Math.ceil(overflow(box, marksFor(box, values)) + values.width + 4);
    self.size = { width: box.width + inset * 2, height: box.height + inset * 2 };
    return true;
  };
  const self: AnnotationSource = {
    kind: 'annotation', name: style.name,
    get inset() { return inset; },
    async prepare(context) {
      if (target) await context.prepare(target);
      if (!settle()) throw new TenvideoError(`annotate(): the ${target?.kind ?? 'target'} has no size of its own to annotate. Annotate a box ({ x, y, width, height }) instead`);
    },
    describe: () => style.type,
    draw(ctx, frame) {
      if (!box) return;
      const amount = progressAt({ progress, duration, start, ease }, frame);
      if (amount <= 0) return;
      ctx.save();
      ctx.translate(inset, inset);
      drawMarks(ctx, marksFor(box, look(frame.time, frame), frame.time), amount);
      ctx.restore();
    }
  };
  settle();
  return self;
}

// An annotation of a box of `size` as a source (see AnnotationSource for where the box is in it)
export function annotation({ size, start = 0, ...style }: AnnotationOptions): AnnotationSource {
  const box = toSize(size);
  return annotationSource(() => box, style, start);
}

export type AnnotationTarget = Rect | Layer | Source;

export interface AnnotateOptions extends AnnotationStyle {
  start?: Lazy<number>;                 // when the pen starts, in the time of the group it is in. Default 0
  blend?: BlendMode;                    // Default 'multiply' for a highlight, so it can lie over its target too
  // for a target given as a bare source: where it is (the layer it would be placed with)
  position?: Animatable<Vec2>;
  anchor?: Animatable<Vec2>;
}

const isRect = (value: unknown): value is Rect => !!value && typeof value === 'object' && !isLayer(value) && !isSource(value)
  && ['x', 'y', 'width', 'height'].every(key => typeof (value as Record<string, unknown>)[key] === 'number');

// An annotation of a box in units, or of a layer (a source alone is placed as layer() would place it), as a layer
// that stays on once drawn. Put a highlight beneath its target, or leave it over it: it multiplies.
export function annotate(target: AnnotationTarget, { start = 0, blend, position, anchor, ...style }: AnnotateOptions): Layer {
  const mode = blend ?? (style.type === 'highlight' ? 'multiply' : undefined);
  const name = style.name ?? `${style.type}`;
  if (isRect(target)) {
    const source = annotation({ size: [target.width, target.height], ...style });
    return layer(source, { name, start, blend: mode, anchor: [0, 0], position: [target.x - source.inset, target.y - source.inset] });
  }
  const item = isLayer(target) ? target : isSource(target) ? layer(target, { position, anchor }) : undefined;
  if (!item) throw new TenvideoError('annotate(): the target must be a box ({ x, y, width, height } in units), a layer or a source');
  if (item.props.fit && item.props.fit !== 'none') throw new TenvideoError(`annotate(): the layer "${item.props.name ?? item.source.kind}" is sized by \`fit\`, which an annotation cannot follow. Annotate a box ({ x, y, width, height }) instead`);
  // (the target's animations run in its own time, which starts when it does)
  const shift = () => read(start) - (read(item.props.start) ?? 0);
  const shown = item.source, speed = item.props.speed ?? 1, trim = item.props.trim ?? 0;
  const rowsAt = hasLines(shown) ? (time: number) => shown.lines(trim + Math.max(0, time + shift()) * speed) : undefined;
  const source = annotationSource(() => shown.size, style, 0, shown, rowsAt);
  const follow = <T>(value: Animatable<T> | undefined): Animatable<T> | undefined =>
    typeof value === 'function' ? (time, about) => (value as Animation<T>)(time + shift(), about) : value;
  const own = item.props.anchor ?? [0.5, 0.5];
  return layer(source, {
    name, start, blend: mode,
    position: follow(item.props.position), scale: follow(item.props.scale), rotation: follow(item.props.rotation),
    // the same point of the target's box, in the annotation's larger one
    anchor: (time, about) => {
      const [ax, ay] = resolve(own, time + shift(), about), size = source.size!, m = source.inset;
      return [(ax * (size.width - m * 2) + m) / size.width, (ay * (size.height - m * 2) + m) / size.height];
    }
  });
}

export interface AnnotateItem extends AnnotateOptions {
  target: AnnotationTarget;
}

// Annotations one after another: each starts `gap` seconds after the one before it is drawn. An item's own
// `start` is a pause before it.
export function annotateInTurn(items: readonly AnnotateItem[], { start = 0, gap = 0.2 }: { start?: Lazy<number>; gap?: number } = {}): Layer[] {
  // (read when the layers are laid out, so a start or a pause can be a marker's time)
  let previous: (() => number) | undefined;
  return items.map(({ target, start: pause = 0, ...options }) => {
    const after = previous;
    const at = () => (after ? after() : read(start)) + read(pause);
    previous = () => at() + (options.duration ?? ANNOTATION_DURATION) + gap;
    return annotate(target, { ...options, start: at });
  });
}
