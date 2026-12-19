// Paths as geometry: how long an SVG path is, where a point a given way along it is and which way it faces
// there, its bounds; things moved along a path; one path turned into another.
//
//   const road = measurePath('M100 800 C 600 100, 1300 1000, 1800 300');
//   road.length                                    in units
//   road.at(0.5)                                   { point, angle } half way along
//   layer(car, { ...alongPath(road, { duration: 4 }) })                 drives along it, turning with the road
//   layer(ball, { ...motionPath([[0, [200, 800]], [1, [900, 300]], [2.4, [1700, 700]]]) })   through points at times, on a curve
//   path(tweenPath(circleData, starData, { duration: 1 }), { size })    one outline becoming another
//
// A path is SVG path data or a Path2D, in the units of whatever it is used in. Curves are measured by cutting
// them into many short straight pieces, finely enough that the error is far below a pixel.
import { resolve, splineThrough, tween, type Animatable, type Animation, type TweenOptions } from './animate.ts';
import { Path2D, type Path } from './canvas.ts';
import { toEase, type EaseLike } from './ease.ts';
import { TenvideoError, type Rect, type Vec2 } from './types.ts';

export type PathLike = string | Path | PathMeasure;

// one stroke of the pen, as points and the distance along the whole path at each
interface Run { points: Vec2[]; along: number[]; closed: boolean }

export interface PathMeasure {
  readonly length: number;
  readonly bounds: Rect;                     // the curves' own extent, not their control points'
  readonly closed: boolean;                  // every stroke of it is closed
  // the point `distance` units along (clamped to the path), the way it faces there as a unit vector, and as an
  // angle: degrees clockwise from pointing right, without jumps of 360 along the way (so a layer can turn by it)
  pointAt(distance: number): Vec2;
  tangentAt(distance: number): Vec2;
  angleAt(distance: number): number;
  // the same, at a fraction of the length
  at(fraction: number): { point: Vec2; angle: number };
  // `count` points evenly spaced along it, the ends included
  points(count: number): Vec2[];
  // its strokes, as points (for drawing or mixing your own)
  readonly runs: readonly { points: readonly Vec2[]; closed: boolean }[];
}

const distance = (a: Vec2, b: Vec2) => Math.hypot(b[0] - a[0], b[1] - a[1]);

// The strokes of a path as fine polylines (the backend writes any path back out as absolute M, L, Q, C and Z)
function flatten(path: Path): { points: Vec2[]; closed: boolean }[] {
  const data = path.toSVGString();
  const [left, top, right, bottom] = path.getBounds();
  const span = Math.max(right - left, bottom - top, 1e-9);
  const runs: { points: Vec2[]; closed: boolean }[] = [];
  let current: { points: Vec2[]; closed: boolean } | undefined, pen: Vec2 = [0, 0], start: Vec2 = [0, 0];
  const ensure = () => { if (!current) runs.push((current = { points: [pen], closed: false })); return current; };
  const curve = (controls: Vec2[], point: (t: number) => Vec2) => {
    const run = ensure();
    // (pieces in proportion to the curve's size against the whole path's: about 64 across the longest side)
    const reach = controls.reduce((sum, control, i) => sum + distance(i ? controls[i - 1] : pen, control), 0);
    const steps = Math.max(8, Math.min(1024, Math.ceil((64 * reach) / span) + 8));
    for (let i = 1; i <= steps; i++) run.points.push(point(i / steps));
    pen = controls[controls.length - 1];
  };
  for (const [, command, numbers] of data.matchAll(/([MLQCZ])([^MLQCZ]*)/g)) {
    const n = (numbers.match(/-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) ?? []).map(Number);
    if (command === 'M') { current = undefined; pen = start = [n[0], n[1]]; ensure(); }
    else if (command === 'L') { ensure().points.push((pen = [n[0], n[1]])); }
    else if (command === 'Q') {
      const [p0, p1, p2]: Vec2[] = [pen, [n[0], n[1]], [n[2], n[3]]];
      curve([p1, p2], t => [(1 - t) ** 2 * p0[0] + 2 * (1 - t) * t * p1[0] + t * t * p2[0], (1 - t) ** 2 * p0[1] + 2 * (1 - t) * t * p1[1] + t * t * p2[1]]);
    } else if (command === 'C') {
      const [p0, p1, p2, p3]: Vec2[] = [pen, [n[0], n[1]], [n[2], n[3]], [n[4], n[5]]];
      const along = (t: number, k: 0 | 1) => (1 - t) ** 3 * p0[k] + 3 * (1 - t) ** 2 * t * p1[k] + 3 * (1 - t) * t * t * p2[k] + t ** 3 * p3[k];
      curve([p1, p2, p3], t => [along(t, 0), along(t, 1)]);
    } else if (current) {
      // (closed: the last point joins the first, which is where the pen goes)
      current.closed = true;
      pen = start;
      current = undefined;
    }
  }
  return runs.filter(run => run.points.length > 1);
}

const measured = new Map<string, PathMeasure>();

// A path measured once, for asking many questions of (alongPath and tweenPath measure theirs once, up front)
export function measurePath(path: PathLike): PathMeasure {
  if (typeof path === 'object' && 'pointAt' in path) return path;
  const key = typeof path === 'string' ? path : undefined;
  const known = key !== undefined ? measured.get(key) : undefined;
  if (known) return known;
  const shape = typeof path === 'string' ? new Path2D(path) : path;
  const raw = flatten(shape);
  if (!raw.length) throw new TenvideoError(`measurePath(): the path has no length${key ? ` ("${key.length > 40 ? `${key.slice(0, 39)}…` : key}")` : ''}`);
  const [left, top, right, bottom] = shape.computeTightBounds();
  const result = measureRuns(raw, { x: left, y: top, width: right - left, height: bottom - top });
  if (key !== undefined) {
    if (measured.size > 64) measured.delete(measured.keys().next().value!);
    measured.set(key, result);
  }
  return result;
}

// the same, from strokes already cut into straight pieces
function measureRuns(raw: readonly { points: readonly Vec2[]; closed: boolean }[], bounds: Rect): PathMeasure {
  const runs: Run[] = [];
  let total = 0;
  for (const { points, closed } of raw) {
    const all = closed && distance(points[0], points[points.length - 1]) > 1e-12 ? [...points, points[0]] : [...points];
    const along = [total];
    for (let i = 1; i < all.length; i++) along.push((total += distance(all[i - 1], all[i])));
    runs.push({ points: all, along, closed });
  }

  // the way each piece faces, as continuous angles (each turn taken the short way from the one before)
  const angles: number[][] = [];
  let previous: number | undefined;
  for (const run of runs) {
    const list: number[] = [];
    for (let i = 1; i < run.points.length; i++) {
      const [a, b] = [run.points[i - 1], run.points[i]];
      if (distance(a, b) < 1e-12) { list.push(previous ?? 0); continue; }
      let angle = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
      if (previous !== undefined) angle = previous + ((((angle - previous) % 360) + 540) % 360) - 180;
      list.push((previous = angle));
    }
    angles.push(list);
  }

  // the piece `d` falls in: its run, and its index there
  const find = (d: number): [run: number, piece: number, t: number] => {
    const target = Math.max(0, Math.min(total, d));
    let r = 0;
    while (r < runs.length - 1 && runs[r].along[runs[r].along.length - 1] < target) r++;
    const { along } = runs[r];
    let lo = 0, hi = along.length - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (along[mid] <= target) lo = mid; else hi = mid; }
    const piece = along[hi] - along[lo];
    return [r, lo, piece > 0 ? Math.max(0, Math.min(1, (target - along[lo]) / piece)) : 0];
  };
  const pointAt = (d: number): Vec2 => {
    const [r, i, t] = find(d), a = runs[r].points[i], b = runs[r].points[i + 1];
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  };
  const angleAt = (d: number): number => {
    const [r, i, t] = find(d), list = angles[r];
    // (eased from one piece's direction to the next across the middle of each, so a curve turns smoothly; a
    // sharp corner of the path still turns at once)
    const here = list[i];
    if (t >= 0.5 && i + 1 < list.length) return here + (list[i + 1] - here) * Math.min(1, (t - 0.5) * 2) * smoothness(runs[r].points, i);
    if (t < 0.5 && i > 0) return here + (list[i - 1] - here) * Math.min(1, (0.5 - t) * 2) * smoothness(runs[r].points, i - 1);
    return here;
  };
  return {
    length: total,
    bounds,
    closed: runs.every(run => run.closed),
    runs: runs.map(run => ({ points: run.closed ? run.points.slice(0, -1) : run.points, closed: run.closed })),
    pointAt,
    tangentAt: d => { const a = (angleAt(d) * Math.PI) / 180; return [Math.cos(a), Math.sin(a)]; },
    angleAt,
    at: fraction => ({ point: pointAt(fraction * total), angle: angleAt(fraction * total) }),
    points: count => { const n = Math.max(2, Math.round(count)); return Array.from({ length: n }, (_, i) => pointAt((i / (n - 1)) * total)); }
  };
}

// 1 between two pieces of a curve (they meet at a slight angle), 0 at a real corner (where a path turns sharply)
function smoothness(points: readonly Vec2[], i: number): number {
  const a = points[i], b = points[i + 1], c = points[i + 2];
  if (!c) return 0;
  const ux = b[0] - a[0], uy = b[1] - a[1], vx = c[0] - b[0], vy = c[1] - b[1];
  const cos = (ux * vx + uy * vy) / (Math.hypot(ux, uy) * Math.hypot(vx, vy) || 1);
  // (pieces of a curve here turn by a few degrees at most; a corner by more than 15)
  return cos > Math.cos((15 * Math.PI) / 180) ? 1 : 0;
}

export const pathLength = (path: PathLike): number => measurePath(path).length;
export const pathBounds = (path: PathLike): Rect => measurePath(path).bounds;

export interface AlongPathOptions extends TweenOptions {
  progress?: Animatable<number>;   // how far along, 0 to 1, instead of start, duration and ease
  rotate?: boolean;                // also turn the layer to face the way the path goes. Default true
  angle?: number;                  // degrees added to that turn, for a picture that faces up (90) or left (180)
  loop?: boolean;                  // go round again (a closed path's start follows its end). Default false
}

// A layer's position (and rotation) moving along a path over time, as props to spread into the layer:
//   layer(plane, { ...alongPath('M0 900 Q 960 0 1920 900', { duration: 3, angle: 90 }) })
// The path is in the units of the group the layer is in; the layer's anchor is the point that follows it.
export function alongPath(path: PathLike, { progress, rotate = true, angle = 0, loop = false, start = 0, duration = 1, ease }: AlongPathOptions = {}): { position: Animation<Vec2>; rotation?: Animation<number> } {
  const measure = measurePath(path);
  const curve = toEase(ease as EaseLike | undefined, toEase('easeInOutCubic'));
  const fraction = (time: number, info: Parameters<Animation<number>>[1]) => {
    if (progress !== undefined) { const p = resolve(progress, time, info); return loop ? p - Math.floor(p) : p; }
    if (duration <= 0) return 1;
    const t = (time - start) / duration;
    if (loop) return t <= 0 ? 0 : curve(t - Math.floor(t));
    return curve(Math.max(0, Math.min(1, t)));
  };
  const position: Animation<Vec2> = (time, info) => measure.pointAt(fraction(time, info) * measure.length);
  if (!rotate) return { position };
  return { position, rotation: (time, info) => measure.angleAt(fraction(time, info) * measure.length) + angle };
}

// ---- a path through keyframes --------------------------------------------------------------------------------------
// A position keyframed in space and in time separately, as in an animation program: where it goes is a curve
// through the keyframes' points (a Bézier, its handles worked out so that it bends smoothly through each point, or
// given), and how fast it goes along that curve is another matter. Distance along the curve is what is animated, so
// the speed is what the timing says it is however the curve bends or its handles are spaced; a position keyframed
// as plain numbers slows wherever the curve is tight.
//
//   layer(ball, { ...motionPath([[0, [200, 800]], [1, [900, 300]], [2.4, [1700, 700]]]) })
//
// With no eases it passes through the keyframes without stopping, its speed changing smoothly from one move's to
// the next's, and sets off and arrives at rest. With `ease` (for every move, or on a keyframe for the move that
// arrives at it) each move is eased along its own stretch of the curve, as keyframes() does on straight lines.
export interface MotionKey {
  at: number;                 // when, in seconds of the layer's time
  point: Vec2;                // where, in the units of the group the layer is in
  in?: Vec2;                  // the curve's handle on its way in, from the point, as a pen tool's. Default: worked out
  out?: Vec2;                 // …and on its way out
  corner?: boolean;           // no handles worked out here: the path turns sharply at this point
  ease?: EaseLike;            // the pace of the move that arrives here
}
export type MotionKeyLike = MotionKey | readonly [at: number, point: Vec2, ease?: EaseLike];

export interface MotionPathOptions {
  ease?: EaseLike;            // every move's pace, where its keyframe names none. Default: none, the smooth pacing above
  tension?: number;           // how far the worked-out handles reach: 1 a round curve (the default), 0 straight lines
  rotate?: boolean;           // also turn the layer to face the way it is going. Default false
  angle?: number;             // degrees added to that turn, for a picture that faces up (90) or left (180)
  loop?: boolean;             // start over after the last keyframe. Default false
}

interface MotionSegment { from: Vec2; to: Vec2; data: string; measure?: PathMeasure; length: number; turn: number }

function motion(keysLike: readonly MotionKeyLike[], { ease, tension = 1, loop = false }: MotionPathOptions) {
  const keys: MotionKey[] = keysLike.map(key => ('point' in key ? key : { at: key[0], point: key[1], ease: key[2] }));
  if (keys.length < 2) throw new TenvideoError('motionPath(): give at least two keyframes');
  for (let i = 1; i < keys.length; i++)
    if (!(keys[i].at > keys[i - 1].at)) throw new TenvideoError(`motionPath(): each keyframe is later than the one before (${keys[i].at} follows ${keys[i - 1].at})`);
  const same = (a: Vec2, b: Vec2) => distance(a, b) < 1e-9;
  // the way the path is heading as it passes through a point: from the point before it towards the one after
  // (the nearest that are somewhere else: where it waits, the same point comes twice)
  const heading = (i: number): Vec2 => {
    let before = i - 1, after = i + 1;
    while (before >= 0 && same(keys[before].point, keys[i].point)) before--;
    while (after < keys.length && same(keys[after].point, keys[i].point)) after++;
    const a = before >= 0 ? keys[before].point : keys[i].point, b = after < keys.length ? keys[after].point : keys[i].point, d = distance(a, b);
    return d > 0 ? [(b[0] - a[0]) / d, (b[1] - a[1]) / d] : [0, 0];
  };
  const handle = (i: number, towards: number, given: Vec2 | undefined, sign: number): Vec2 => {
    const [x, y] = keys[i].point;
    if (given) return [x + given[0], y + given[1]];
    if (keys[i].corner) return [x, y];
    const [dx, dy] = heading(i), reach = (tension * distance(keys[i].point, keys[towards].point)) / 3;
    return [x + dx * reach * sign, y + dy * reach * sign];
  };
  const n = (value: number) => String(Math.round(value * 1e4) / 1e4);
  const segments: MotionSegment[] = [];
  for (let i = 0; i < keys.length - 1; i++) {
    const from = keys[i].point, to = keys[i + 1].point;
    const c1 = handle(i, i + 1, keys[i].out, 1), c2 = handle(i + 1, i, keys[i + 1].in, -1);
    const data = `C${n(c1[0])} ${n(c1[1])} ${n(c2[0])} ${n(c2[1])} ${n(to[0])} ${n(to[1])}`;
    const measure = same(from, to) && same(from, c1) && same(to, c2) ? undefined : measurePath(`M${n(from[0])} ${n(from[1])}${data}`);
    segments.push({ from, to, data, measure, length: measure?.length ?? 0, turn: 0 });
  }
  // each stretch's angles carried on from the last one's, the short way round (a corner turns at once)
  let facing: number | undefined;
  for (const segment of segments) {
    if (!segment.measure) continue;
    const begins = segment.measure.angleAt(0);
    if (facing !== undefined) segment.turn = facing + ((((begins - facing) % 360) + 540) % 360) - 180 - begins;
    facing = segment.measure.angleAt(segment.length) + segment.turn;
  }
  const times = keys.map(key => key.at), totals = [0];
  for (const segment of segments) totals.push(totals[totals.length - 1] + segment.length);
  const eased = ease !== undefined || keys.some(key => key.ease !== undefined);
  const eases = keys.map(key => toEase(key.ease ?? ease));
  // (distance along the whole path against time: never backwards, its slope carried through each keyframe)
  const smooth = splineThrough(times, totals.map(total => [total]), { monotone: true });
  const first = times[0], last = times[times.length - 1];

  // the stretch a time falls in, and how far along that stretch it is, in units
  const locate = (time: number): [segment: MotionSegment, along: number] => {
    let t = time;
    if (loop && t > last) t = first + ((t - first) % (last - first));
    if (t <= first) return [segments[0], 0];
    if (t >= last) return [segments[segments.length - 1], segments[segments.length - 1].length];
    let i = times.length - 2;
    while (i > 0 && times[i] > t) i--;
    const segment = segments[i];
    const along = eased ? segment.length * eases[i + 1]((t - times[i]) / (times[i + 1] - times[i])) : smooth(t)[0] - totals[i];
    return [segment, Math.max(0, Math.min(segment.length, along))];
  };
  const resting = (segment: MotionSegment): number => {
    // (where it waits it keeps facing the way it arrived, or the way it will leave)
    const i = segments.indexOf(segment);
    for (let k = i - 1; k >= 0; k--) if (segments[k].measure) return segments[k].measure!.angleAt(segments[k].length) + segments[k].turn;
    for (let k = i + 1; k < segments.length; k++) if (segments[k].measure) return segments[k].measure!.angleAt(0) + segments[k].turn;
    return 0;
  };
  return {
    position: (time: number): Vec2 => { const [segment, along] = locate(time); return segment.measure ? segment.measure.pointAt(along) : segment.from; },
    facing: (time: number): number => { const [segment, along] = locate(time); return segment.measure ? segment.measure.angleAt(along) + segment.turn : resting(segment); },
    distance: (time: number): number => { const [segment, along] = locate(time); return totals[segments.indexOf(segment)] + along; },
    data: `M${n(keys[0].point[0])} ${n(keys[0].point[1])}${segments.map(segment => segment.data).join('')}`,
    length: totals[totals.length - 1]
  };
}

// A layer's position (and, with `rotate`, its rotation) through keyframed points on a curve, as props to spread
// into the layer. The layer's anchor is the point that follows the path.
export function motionPath(keys: readonly MotionKeyLike[], options: MotionPathOptions = {}): { position: Animation<Vec2>; rotation?: Animation<number> } {
  const made = motion(keys, options), angle = options.angle ?? 0;
  return options.rotate ? { position: time => made.position(time), rotation: time => made.facing(time) + angle } : { position: time => made.position(time) };
}

// The curve such a motion follows, as SVG path data: to draw it with path(), to measure it, to move something else
// along it with alongPath()
export const motionPathData = (keys: readonly MotionKeyLike[], options: Pick<MotionPathOptions, 'tension'> = {}): string => motion(keys, options).data;

// ---- one path into another ---------------------------------------------------------------------------------------
// The strokes of a path, each as `count` points evenly spaced along it. Closed strokes go clockwise and start at
// the point straight above their middle, so two of them match up point for point.
export function resamplePath(path: PathLike, count = 160): { points: Vec2[]; closed: boolean }[] {
  const measure = measurePath(path);
  return measure.runs.map(run => {
    const sub = measureRuns([run], measure.bounds);
    if (!run.closed) return { points: sub.points(count), closed: false };
    const points = Array.from({ length: count }, (_, i) => sub.pointAt((i / count) * sub.length));
    // clockwise on screen (y down): the area inside, by the shoelace formula, is positive
    const area = points.reduce((sum, [x, y], i) => { const [nx, ny] = points[(i + 1) % count]; return sum + (x * ny - nx * y); }, 0);
    if (area < 0) points.reverse();
    const cx = points.reduce((s, p) => s + p[0], 0) / count, cy = points.reduce((s, p) => s + p[1], 0) / count;
    let first = 0, best = Infinity;
    points.forEach(([x, y], i) => { const off = Math.abs(Math.atan2(x - cx, cy - y)); if (off < best - 1e-9) { best = off; first = i; } });
    return { points: [...points.slice(first), ...points.slice(0, first)], closed: true };
  });
}

const format = (n: number) => String(Math.round(n * 1000) / 1000);
const toData = (runs: readonly { points: readonly Vec2[]; closed: boolean }[]) =>
  runs.map(({ points, closed }) => `M${points.map(([x, y]) => `${format(x)} ${format(y)}`).join('L')}${closed ? 'Z' : ''}`).join('');

// Two paths as matching lists of points, ready to mix: a stroke that one has and the other lacks grows from
// (or shrinks to) the middle of the one it has
function matched(a: PathLike, b: PathLike, samples: number) {
  const from = resamplePath(a, samples), to = resamplePath(b, samples);
  const point = (run: { points: readonly Vec2[]; closed: boolean }) => {
    const c: Vec2 = [run.points.reduce((s, p) => s + p[0], 0) / run.points.length, run.points.reduce((s, p) => s + p[1], 0) / run.points.length];
    return { points: run.points.map(() => c), closed: run.closed };
  };
  const count = Math.max(from.length, to.length);
  return Array.from({ length: count }, (_, i) => {
    const x = from[i] ?? point(to[i]), y = to[i] ?? point(from[i]);
    return { from: x.points, to: y.points, closed: x.closed && y.closed };
  });
}

// SVG path data `t` of the way from one path to another (as straight pieces: `samples` points a stroke)
export function mixPaths(a: PathLike, b: PathLike, t: number, { samples = 160 }: { samples?: number } = {}): string {
  return toData(matched(a, b, samples).map(({ from, to, closed }) => ({ points: from.map(([x, y], i): Vec2 => [x + (to[i][0] - x) * t, y + (to[i][1] - y) * t]), closed })));
}

// One path turning into another over time, as SVG path data for path(), clipPath() or your own drawing. It is
// exactly `from` before it starts and exactly `to` once it has finished.
export function tweenPath(from: string, to: string, { samples = 160, ...options }: TweenOptions & { samples?: number } = {}): Animation<string> {
  const pairs = matched(from, to, samples);
  const progress = tween(0, 1, options), begin = options.start ?? 0, end = begin + (options.duration ?? 1);
  return (time, info) => {
    if (time <= begin) return from;
    if (time >= end) return to;
    const t = progress(time, info);
    return toData(pairs.map(({ from: a, to: b, closed }) => ({ points: a.map(([x, y], i): Vec2 => [x + (b[i][0] - x) * t, y + (b[i][1] - y) * t]), closed })));
  };
}
