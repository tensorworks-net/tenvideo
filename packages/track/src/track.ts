// track(): point at something in a clip once, and have its outline in every frame.
//
//   const skater = await track('rink.webm', { box: [700, 185, 925, 735] });
//
//   skater.shape(2.5).outlines          the outline at 2.5 s, in the clip's pixels
//   skater.path(2.5, { grow: 12 })      the same as a path, 12 pixels out
//   skater.point('top')                 an animation: the top of the target, for pinning a label to
//   layer(video('rink.webm'), { mask: matte(silhouette(skater)) })       the target cut out of its clip
//
// With { matte: true } the track also holds the target's alpha matte in every frame (MatAnyone's: see matte.ts), and
// the silhouette, and so that cut-out, has the target's own soft edge: hair, motion blur and all.
//
// The first time, the model follows the target through the clip (minutes: see the README for speeds) and the result
// goes in the cache; after that the same call reads it back at once. `keep` puts it in a file of your own choosing
// instead, which can then travel with the project: a machine with that file needs neither the model nor ONNX Runtime.
import { createHash } from 'node:crypto';
import { existsSync, statSync } from 'node:fs';
import { basename, join, resolve as resolvePath } from 'node:path';
import { inflateSync } from 'node:zlib';
import {
  createCanvas, defaultCacheDir, native, Path2D, probe, readPixels, TenvideoError, videoStream,
  type Animation, type ClipMask, type Logger, type Path, type Size, type Vec2, type VideoStream
} from '@tensorworks-net/tenvideo';
import { contours, tidy, type Outline } from './contour.ts';
import { padded, runMatte } from './matte.ts';
import { loadMatte, loadModel, matteDir, matteInfo, modelDir, modelInfo, type Device } from './model.ts';
import { readTrack, writeTrack, type MatteData, type TrackData } from './store.ts';
import { runTracker, slotsFor, type FramePrompt } from './tracker.ts';

export type Box = readonly [left: number, top: number, right: number, bottom: number];

// Where the target is, in one frame: a box round it, points on it, points that are not it. In the clip's pixels.
export interface Prompt {
  at?: number;                   // seconds into the clip. Default 0: its first frame
  box?: Box;
  points?: readonly Vec2[];
  not?: readonly Vec2[];
}

// How an outline is drawn from a frame's mask. Lengths are in the clip's pixels.
export interface ShapeOptions {
  smooth?: number;      // how far along itself the line is smoothed. Default 1/300 of the clip's longer side
  detail?: number;      // the distance between its points. Default 1/480 of the longer side
  specks?: number;      // a separate piece smaller than this fraction of the largest is dropped. Default 0.02
  holes?: number;       // a hole smaller than this many pixels² is filled. Default scales with the clip
  steady?: number;      // 0 to 1: how much of the frames either side is mixed in, against flicker. Default 0
  // What the outline is drawn from: the tracker's mask, or the matte (where it is half the target), which is finer.
  // Default 'matte' for a track that has one
  source?: 'mask' | 'matte';
}

// How a matte is made (see matte.ts)
export interface MatteOptions {
  model?: string;       // the folder with matte.onnx. Default: $TENVIDEO_MATTE_MODEL
  // The matte is made on a picture whose shorter side is at most this many pixels, and enlarged for a clip that is
  // bigger. Default 1080
  size?: number;
  device?: Device;      // default: the one the tracker is given
}

// One frame's matte: how much of each pixel is the target, 0 to 255, row by row. It may be smaller than the clip.
export interface Alpha {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

export interface TrackOptions extends Prompt, ShapeOptions {
  prompts?: readonly Prompt[];   // the target pointed out in more than one frame (where it comes back from behind something, say)
  from?: number;                 // the part of the clip to track, seconds. Default: all of it
  to?: number;
  model?: string;                // the folder with the model's .onnx files. Default: $TENVIDEO_TRACK_MODEL
  device?: Device;               // default 'auto': the GPU if ONNX Runtime can reach one, the processor if not
  // The target's alpha matte as well as its shape: true, the matting model's folder, or how to make it
  matte?: boolean | string | MatteOptions;
  keep?: string;                 // a file to keep the track in. Default: in the cache folder
  cacheDir?: string;             // default ./.tenvideo, or $TENVIDEO_CACHE
  fresh?: boolean;               // track again even if it has been done
  log?: Logger;
  signal?: AbortSignal;
}

export interface Bounds { x: number; y: number; width: number; height: number }

// The target in one frame
export interface Shape {
  readonly frame: number;
  readonly present: boolean;               // false when the target is out of the picture, or hidden
  readonly outlines: readonly Outline[];   // the body's outlines first, then the holes in it
  readonly bounds: Bounds;
  readonly center: Vec2;                   // the middle of its area
  readonly area: number;                   // pixels²
}

const FORMAT = 1, MATTE_FORMAT = 1, SCALE = 8, EPSILON = 1e-6;
const stderrLogger: Logger = {
  info: message => { process.stderr.write(`${message}\n`); },
  warn: message => { process.stderr.write(`! ${message}\n`); },
  progress() {}
};

// A closed curve through an outline's points
export function trace(path: { moveTo(x: number, y: number): void; quadraticCurveTo(cx: number, cy: number, x: number, y: number): void; closePath(): void }, points: ArrayLike<number>): void {
  const count = points.length / 2;
  if (count < 3) return;
  path.moveTo((points[count * 2 - 2] + points[0]) / 2, (points[count * 2 - 1] + points[1]) / 2);
  for (let i = 0; i < count; i++) {
    const j = (i + 1) % count;
    path.quadraticCurveTo(points[i * 2], points[i * 2 + 1], (points[i * 2] + points[j * 2]) / 2, (points[i * 2 + 1] + points[j * 2 + 1]) / 2);
  }
  path.closePath();
}

export class Tracked {
  readonly size: Size;
  readonly rate: number;            // the clip's frames a second
  readonly duration: number;        // the clip's length, seconds
  readonly range: readonly [from: number, to: number];   // the part of it that was tracked, seconds
  readonly model: string;
  readonly matted: boolean;         // whether it holds the target's alpha matte as well as its shape
  readonly #data: TrackData;
  readonly #defaults: Required<ShapeOptions>;
  readonly #shapes = new Map<string, Shape>();
  readonly #alphas = new Map<number, Alpha>();
  readonly #paths = new Map<string, Path>();

  constructor(data: TrackData, defaults: ShapeOptions = {}) {
    this.#data = data;
    this.size = { width: data.width, height: data.height };
    this.rate = data.rate;
    this.duration = data.duration;
    this.range = [data.first / data.rate, (data.first + data.count) / data.rate];
    this.model = data.model;
    this.matted = !!data.matte;
    const side = Math.max(data.width, data.height), unit = side / 1920;
    this.#defaults = {
      smooth: defaults.smooth ?? side / 300, detail: defaults.detail ?? side / 480, specks: defaults.specks ?? 0.02,
      holes: defaults.holes ?? 120 * unit * unit, steady: defaults.steady ?? 0, source: defaults.source ?? 'matte'
    };
  }

  // What the track holds, for saving (see saveTrack)
  get data(): TrackData { return this.#data; }

  // The frame of the clip showing at `time`: the one video() shows
  frameAt(time: number): number {
    return Math.max(0, Math.floor(time * this.rate + EPSILON));
  }

  // Whether the target is in the picture at `time`, by the tracker's own reckoning
  present(time: number): boolean {
    const index = this.frameAt(time) - this.#data.first;
    return index >= 0 && index < this.#data.count && this.#data.scores[index] > 0;
  }

  // The target at `time`: its outlines, where it is and how big
  shape(time: number, options: ShapeOptions = {}): Shape {
    return this.shapeOf(this.frameAt(time), options);
  }

  shapeOf(frame: number, options: ShapeOptions = {}): Shape {
    const settings = { ...this.#defaults, ...Object.fromEntries(Object.entries(options).filter(([, value]) => value !== undefined)) } as Required<ShapeOptions>;
    const key = `${frame}/${settings.smooth}/${settings.detail}/${settings.specks}/${settings.holes}/${settings.steady}/${settings.source}`;
    let shape = this.#shapes.get(key);
    if (!shape) {
      shape = this.#draw(frame, settings);
      // (a render asks for the same few frames over and over: the last couple of hundred are kept)
      if (this.#shapes.size >= 240) this.#shapes.delete(this.#shapes.keys().next().value!);
      this.#shapes.set(key, shape);
    }
    return shape;
  }

  // The matte at `time`, if the track has one (and the frame is among those tracked)
  alpha(time: number): Alpha | undefined {
    return this.alphaOf(this.frameAt(time));
  }

  alphaOf(frame: number): Alpha | undefined {
    const matte = this.#data.matte, packed = matte?.frames[frame - this.#data.first];
    if (!matte || !packed) return undefined;
    let alpha = this.#alphas.get(frame);
    if (!alpha) {
      const data = inflateSync(packed);
      if (data.length !== matte.width * matte.height) throw new TenvideoError(`the matte of frame ${frame} is ${data.length} bytes, not ${matte.width} × ${matte.height}: the track file is damaged`);
      alpha = { width: matte.width, height: matte.height, data: new Uint8Array(data.buffer, data.byteOffset, data.length) };
      // (opened as they are drawn, and only the last few kept: a clip's worth would be the clip uncompressed)
      if (this.#alphas.size >= 12) this.#alphas.delete(this.#alphas.keys().next().value!);
      this.#alphas.set(frame, alpha);
    }
    return alpha;
  }

  // The tracker's mask of a frame, as a field that is positive on the target
  #mask(index: number, steady: number): { field: Float32Array; columns: number; rows: number; xs: Float32Array; ys: Float32Array } {
    const { count, grid, masks, scores, width, height } = this.#data;
    // The scores sit at the middle of each cell of the grid; out to the picture's rim the nearest one holds (as
    // it does when the model's own code enlarges a mask), so one more row and column are put there.
    const side = grid + 2, cells = grid * grid, field = new Float32Array(side * side), mask = masks.subarray(index * cells, (index + 1) * cells);
    const before = steady > 0 && index > 0 && scores[index - 1] > 0 ? masks.subarray((index - 1) * cells, index * cells) : mask;
    const after = steady > 0 && index + 1 < count && scores[index + 1] > 0 ? masks.subarray((index + 1) * cells, (index + 2) * cells) : mask;
    for (let y = 0; y < side; y++) {
      const row = Math.min(grid - 1, Math.max(0, y - 1)) * grid;
      for (let x = 0; x < side; x++) {
        const at = row + Math.min(grid - 1, Math.max(0, x - 1));
        field[y * side + x] = steady > 0 ? mask[at] * (1 - steady * 0.5) + (before[at] + after[at]) * steady * 0.25 : mask[at];
      }
    }
    const xs = Float32Array.from({ length: side }, (_, i) => i === 0 ? 0 : i === side - 1 ? width : ((i - 0.5) * width) / grid);
    const ys = Float32Array.from({ length: side }, (_, i) => i === 0 ? 0 : i === side - 1 ? height : ((i - 0.5) * height) / grid);
    return { field, columns: side, rows: side, xs, ys };
  }

  // …and the matte of one: positive where more than half of the pixel is the target. Only the part of the picture
  // the target is in is looked at.
  #half(frame: number, steady: number): { field: Float32Array; columns: number; rows: number; xs: Float32Array; ys: Float32Array } | undefined {
    const alpha = this.alphaOf(frame);
    if (!alpha) return undefined;
    const { width: wide, height: high, data } = alpha, before = (steady > 0 && this.alphaOf(frame - 1)?.data) || data, after = (steady > 0 && this.alphaOf(frame + 1)?.data) || data;
    const value = steady > 0 ? (at: number) => data[at] * (1 - steady * 0.5) + (before[at] + after[at]) * steady * 0.25 - 127.5 : (at: number) => data[at] - 127.5;
    let left = wide, top = high, right = -1, bottom = -1;
    for (let y = 0; y < high; y++) {
      for (let x = 0, at = y * wide; x < wide; x++, at++) {
        if (value(at) > 0) { if (x < left) left = x; if (x > right) right = x; if (y < top) top = y; bottom = y; }
      }
    }
    if (right < 0) return undefined;
    left = Math.max(0, left - 1); top = Math.max(0, top - 1); right = Math.min(wide - 1, right + 1); bottom = Math.min(high - 1, bottom + 1);
    const columns = right - left + 1, rows = bottom - top + 1, field = new Float32Array(columns * rows);
    for (let y = 0; y < rows; y++) for (let x = 0; x < columns; x++) field[y * columns + x] = value((y + top) * wide + x + left);
    // (a pixel's value is taken to sit at its middle)
    const xs = Float32Array.from({ length: columns }, (_, i) => ((left + i + 0.5) * this.#data.width) / wide), ys = Float32Array.from({ length: rows }, (_, i) => ((top + i + 0.5) * this.#data.height) / high);
    return { field, columns, rows, xs, ys };
  }

  #draw(frame: number, settings: Required<ShapeOptions>): Shape {
    const { first, count, scores, width, height } = this.#data, index = frame - first;
    const none: Shape = { frame, present: false, outlines: [], bounds: { x: 0, y: 0, width: 0, height: 0 }, center: [width / 2, height / 2], area: 0 };
    if (index < 0 || index >= count) return none;
    const steady = Math.max(0, Math.min(1, settings.steady)), fine = this.matted && settings.source === 'matte';
    if (!fine && !(scores[index] > 0)) return none;
    const sampled = fine ? this.#half(frame, steady) : this.#mask(index, steady);
    if (!sampled) return none;
    const unit = Math.max(width, height) / 1920;
    const outlines = tidy(contours(sampled.field, sampled.columns, sampled.rows, sampled.xs, sampled.ys), { spacing: settings.detail, smooth: settings.smooth, specks: settings.specks, least: 400 * unit * unit, holes: settings.holes });
    if (!outlines.length) return none;

    // (the middle of the area: each side of an outline adds its triangle's share, and a hole, which runs the
    // other way round, takes its own away)
    let twice = 0, mx = 0, my = 0, left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    for (const { points, hole } of outlines) {
      for (let i = 0, total = points.length / 2; i < total; i++) {
        const j = (i + 1) % total, x0 = points[i * 2], y0 = points[i * 2 + 1], x1 = points[j * 2], y1 = points[j * 2 + 1], cross = x0 * y1 - x1 * y0;
        twice += cross; mx += (x0 + x1) * cross; my += (y0 + y1) * cross;
        if (!hole) { left = Math.min(left, x0); right = Math.max(right, x0); top = Math.min(top, y0); bottom = Math.max(bottom, y0); }
      }
    }
    const area = twice / 2;
    if (!(area > 0)) return none;
    return { frame, present: true, outlines, bounds: { x: left, y: top, width: right - left, height: bottom - top }, center: [mx / (3 * twice), my / (3 * twice)], area };
  }

  // The target at `time` as a path, in the clip's pixels. `grow` moves the edge out by that much (in, if negative).
  path(time: number, options: ShapeOptions & { grow?: number } = {}): Path {
    return this.pathOf(this.frameAt(time), options);
  }

  pathOf(frame: number, { grow = 0, ...options }: ShapeOptions & { grow?: number } = {}): Path {
    const shape = this.shapeOf(frame, options), key = `${frame}/${grow}/${JSON.stringify(options)}`;
    let path = this.#paths.get(key);
    if (!path) {
      path = new Path2D();
      for (const outline of shape.outlines) trace(path, outline.points);
      if (grow && shape.present) {
        const edge = new Path2D(path).stroke({ width: Math.abs(grow) * 2, join: native.StrokeJoin.Round });
        path = path.op(edge, grow > 0 ? native.PathOp.Union : native.PathOp.Difference);
      }
      if (this.#paths.size >= 240) this.#paths.delete(this.#paths.keys().next().value!);
      this.#paths.set(key, path);
    }
    return path;
  }

  // A place on the target, as an animation: for pinning a label, an arrow, a camera to it. `where` is 'center' (the
  // middle of its area), a side of its box, or fractions of its box ([0.5, 0] is the middle of the top). `smooth`
  // evens the motion out over that many seconds; `offset` moves the point, in pixels. While the target is out of
  // the picture the point stays where it was last seen.
  point(where: 'center' | 'top' | 'bottom' | 'left' | 'right' | Vec2 = 'center', { smooth = 0, offset = [0, 0] }: { smooth?: number; offset?: Vec2 } = {}): Animation<Vec2> {
    const { first, count } = this.#data;
    const fractions: Vec2 | undefined = where === 'center' ? undefined : where === 'top' ? [0.5, 0] : where === 'bottom' ? [0.5, 1] : where === 'left' ? [0, 0.5] : where === 'right' ? [1, 0.5] : where;
    const seen = new Map<number, Vec2 | undefined>();
    const own = (frame: number): Vec2 | undefined => {
      if (!seen.has(frame)) {
        const shape = this.shapeOf(frame);
        seen.set(frame, !shape.present ? undefined : fractions ? [shape.bounds.x + shape.bounds.width * fractions[0], shape.bounds.y + shape.bounds.height * fractions[1]] : shape.center);
      }
      return seen.get(frame);
    };
    const held = (frame: number): Vec2 => {
      const clamped = Math.min(first + count - 1, Math.max(first, frame));
      for (let at = clamped; at >= first; at--) { const found = own(at); if (found) return found; }
      for (let at = clamped + 1; at < first + count; at++) { const found = own(at); if (found) return found; }
      return [this.size.width / 2, this.size.height / 2];
    };
    const reach = Math.round((smooth * this.rate) / 2);
    return time => {
      const frame = this.frameAt(time);
      let x = 0, y = 0, total = 0;
      for (let k = -reach; k <= reach; k++) {
        // (weighted toward the middle, so the point eases through a jolt)
        const weight = reach ? 1 - Math.abs(k) / (reach + 1) : 1, [px, py] = held(frame + k);
        x += px * weight; y += py * weight; total += weight;
      }
      return [x / total + offset[0], y / total + offset[1]];
    };
  }

  // The target's shape as a layer's mask: the layer shows only where the target is (or, inverted, only where it
  // is not). It is cut in the layer's own box, so it suits a layer showing the clip at its own size; `trim` is the
  // layer's, if it has one (a mask is told the layer's time, not the clip's). For anything else, matte(silhouette()).
  clip({ grow = 0, invert = false, trim = 0, ...options }: ShapeOptions & { grow?: number; invert?: boolean; trim?: number } = {}): ClipMask {
    return { kind: 'clip', invert, path: (_size, time) => this.path(time + trim, { grow, ...options }) };
  }
}

const promptsOf = (options: TrackOptions): Prompt[] => {
  const single: Prompt | undefined = options.box || options.points?.length ? { at: options.at, box: options.box, points: options.points, not: options.not } : undefined;
  const prompts = [...(single ? [single] : []), ...(options.prompts ?? [])];
  if (!prompts.length) throw new TenvideoError('track() needs to be shown the target: { box: [left, top, right, bottom] } round it, or { points: [[x, y]] } on it');
  for (const prompt of prompts) {
    if (!prompt.box && !prompt.points?.length) throw new TenvideoError('a prompt needs a box or a point on the target (points that are not the target cannot stand alone)');
    if (prompt.box && !(prompt.box[2] > prompt.box[0] && prompt.box[3] > prompt.box[1])) throw new TenvideoError(`a box is [left, top, right, bottom]: [${prompt.box.join(', ')}] has no area`);
  }
  return prompts;
};

const shapeDefaults = ({ smooth, detail, specks, holes, steady, source }: ShapeOptions): ShapeOptions => ({ smooth, detail, specks, holes, steady, source });

// A track read back from a file made with `keep` or saveTrack()
export const loadTrack = (file: string, options: ShapeOptions = {}): Tracked => new Tracked(readTrack(resolvePath(file)), shapeDefaults(options));
export const saveTrack = (tracked: Tracked, file: string): void => writeTrack(resolvePath(file), tracked.data);

export async function track(file: string, options: TrackOptions): Promise<Tracked> {
  const path = resolvePath(file), prompts = promptsOf(options), log = options.log ?? stderrLogger;
  if (!existsSync(path)) throw new TenvideoError(`there is no ${file} to track`);
  const info = probe(path);
  if (!info.video) throw new TenvideoError(`${file} has no video in it`);
  const stream = videoStream(path, info), total = Math.max(1, Math.round(stream.duration * stream.rate));
  const frameOf = (seconds: number) => Math.min(total - 1, Math.max(0, Math.floor(seconds * stream.rate + EPSILON)));
  const first = frameOf(options.from ?? 0), last = options.to === undefined ? total - 1 : Math.max(first, Math.min(total - 1, Math.ceil(options.to * stream.rate - EPSILON) - 1));
  const at: FramePrompt[] = prompts.map(prompt => ({ frame: frameOf(prompt.at ?? first / stream.rate), box: prompt.box, points: prompt.points ?? [], not: prompt.not ?? [] }));
  for (const prompt of at) if (prompt.frame < first || prompt.frame > last) throw new TenvideoError(`the target is pointed out at ${(prompt.frame / stream.rate).toFixed(2)} s, outside the part of ${basename(file)} being tracked (${(first / stream.rate).toFixed(2)} to ${((last + 1) / stream.rate).toFixed(2)} s)`);
  if (new Set(at.map(prompt => prompt.frame)).size < at.length) throw new TenvideoError('two prompts are for the same frame: put the box and the points in one');

  // What the track is of: the same clip, target and model give the same file. (The model only if one is at hand:
  // a kept track is still good on a machine that has none.)
  let folder: string | undefined;
  try { folder = modelDir(options.model); } catch { /* (no model here: only a track already made will do) */ }
  const asked = JSON.stringify([FORMAT, statSync(path).size, stream.width, stream.height, stream.rateText, first, last, at]);
  const key = createHash('sha1').update(asked).update(folder ? `${modelInfo(folder).model}/${statSync(join(folder, 'encoder.onnx')).size}` : '').digest('hex').slice(0, 16);
  const cached = options.keep ? resolvePath(options.keep) : join(options.cacheDir ? resolvePath(options.cacheDir) : defaultCacheDir(), 'track', `${basename(path).replace(/[^\w.-]+/g, '_')}-${key}.track`);
  let data: (TrackData & { asked?: string }) | undefined;
  if (!options.fresh && existsSync(cached)) {
    const found = readTrack(cached) as TrackData & { asked?: string };
    // (a kept file is taken as it is unless it is plainly of something else and the model is here to redo it)
    if (!options.keep || found.asked === asked || !folder) {
      if (options.keep && found.asked !== asked) log.warn(`${basename(cached)} was tracked with a different clip or target, and there is no model here to track again: using it as it is`);
      data = found;
    }
  }
  const tmpDir = join(options.cacheDir ? resolvePath(options.cacheDir) : defaultCacheDir(), 'track'), device = options.device ?? 'auto';
  if (!data) {
    if (!folder) modelDir(options.model);   // (says what is missing)
    const model = await loadModel(folder, device, log, slotsFor(at.length, last - first + 1, modelInfo(folder!))), began = Date.now();
    try {
      log.info(`tracking ${basename(path)}: ${last - first + 1} frames with ${model.name} on ${where(model.device)}`);
      const { masks, scores, grid } = await runTracker({ file: path, stream, first, count: last - first + 1, prompts: at, model, tmpDir, log, signal: options.signal, scale: SCALE });
      data = { width: stream.width, height: stream.height, rate: stream.rate, duration: stream.duration, first, count: last - first + 1, grid, scale: SCALE, scores, model: model.name, asked, masks };
      writeTrack(cached, data);
      const seconds = (Date.now() - began) / 1000, lost = scores.filter(score => !(score > 0)).length;
      log.info(`tracked ${data.count} frames in ${seconds.toFixed(0)} s (${(data.count / seconds).toFixed(2)} a second)${lost ? `; the target is out of sight in ${lost} of them` : ''}`);
    } finally {
      await model.release();
    }
  }

  // The matte, if one is asked for: made from the track, and kept in the same file
  const wants: MatteOptions | undefined = !options.matte ? undefined : options.matte === true ? {} : typeof options.matte === 'string' ? { model: options.matte } : options.matte;
  if (!wants) return new Tracked(data.matte ? { ...data, matte: undefined } : data, shapeDefaults(options));
  let matting: string | undefined;
  try { matting = matteDir(wants.model); } catch { /* (no matting model here: only a matte already made will do) */ }
  const shrink = Math.min(1, (wants.size ?? 1080) / Math.min(stream.width, stream.height)), width = Math.max(16, Math.round(stream.width * shrink)), height = Math.max(16, Math.round(stream.height * shrink));
  const start = Math.min(...at.map(prompt => prompt.frame)), askedMatte = JSON.stringify([MATTE_FORMAT, asked, width, height, start]);
  if (data.matte && !options.fresh) {
    const same = data.matte.asked === askedMatte && (!matting || matteInfo(matting).model === data.matte.model);
    if (same || !matting) {
      if (!same) log.warn(`the matte in ${basename(cached)} was made of a different clip or target, or at a different size, and there is no matting model here to make it again: using it as it is`);
      return new Tracked(data, shapeDefaults(options));
    }
  }
  if (!matting) matteDir(wants.model);   // (says what is missing)
  data = { ...data, matte: await matteOf(new Tracked({ ...data, matte: undefined }), { file: path, stream, first: data.first, count: data.count, start, width, height, asked: askedMatte, folder: matting!, device: wants.device ?? device, tmpDir, log, signal: options.signal }) };
  writeTrack(cached, data);
  return new Tracked(data, shapeDefaults(options));
}

const where = (device: string) => device === 'cpu' ? 'the processor' : device === 'webgpu' ? 'the GPU' : device;

// The tracker's mask of the target in one frame, as the matting model is shown it: width × height, 1 on the target
function seedOf(tracked: Tracked, frame: number, width: number, height: number): Float32Array {
  if (!tracked.shapeOf(frame, { source: 'mask' }).present) throw new TenvideoError('the target is not in the frame it was pointed out in, so there is nothing to make a matte from');
  const sx = width / tracked.size.width, sy = height / tracked.size.height, reach = 5 / Math.min(sx, sy);
  // (small gaps in the mask are closed first, as MatAnyone's own code does: out by a few pixels, and back in)
  let path = new Path2D(tracked.pathOf(frame, { grow: reach, source: 'mask' }));
  path = path.op(new Path2D(path).stroke({ width: reach * 2, join: native.StrokeJoin.Round }), native.PathOp.Difference);
  const canvas = createCanvas(width, height), ctx = canvas.getContext('2d');
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, width, height);
  ctx.scale(sx, sy);
  ctx.fillStyle = '#ffffff';
  ctx.fill(path, 'nonzero');
  const pixels = readPixels(canvas), seed = new Float32Array(width * height);
  for (let i = 0; i < seed.length; i++) seed[i] = pixels[i * 4] > 127 ? 1 : 0;
  return seed;
}

async function matteOf(tracked: Tracked, job: { file: string; stream: VideoStream; first: number; count: number; start: number; width: number; height: number; asked: string; folder: string; device: Device; tmpDir: string; log: Logger; signal?: AbortSignal }): Promise<MatteData> {
  const { width, height, log } = job, seed = seedOf(tracked, job.start, width, height), { wide, high } = padded(width, height, matteInfo(job.folder).multiple);
  const model = await loadMatte(job.folder, job.device, log, { width: wide, height: high }), began = Date.now();
  try {
    log.info(`matting ${basename(job.file)}: ${job.count} frames at ${width} × ${height} with ${model.name} on ${where(model.device)}`);
    const frames = await runMatte({ file: job.file, stream: job.stream, first: job.first, count: job.count, start: job.start, seed, width, height, model, tmpDir: job.tmpDir, log, signal: job.signal });
    const seconds = (Date.now() - began) / 1000;
    log.info(`matted ${job.count} frames in ${seconds.toFixed(0)} s (${(job.count / seconds).toFixed(2)} a second)`);
    return { width, height, model: model.name, asked: job.asked, frames };
  } finally {
    await model.release();
  }
}
