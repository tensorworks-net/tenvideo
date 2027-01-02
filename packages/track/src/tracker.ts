// Following a target through a clip: SAM 2's video loop.
//
// The target is pointed out in one frame (a box, clicks) and the model draws its mask there. Every other frame is
// then answered from memory: the model looks at the new frame beside what it kept of the prompted frame and of the
// six frames just before, and says where the target is now; that frame's answer becomes a memory in turn. Frames
// after the prompt are taken forward in time, frames before it backward.
//
// This is the loop of Meta's own predictor (sam2_video_predictor.py), for one target, with its settings: seven
// memories, the last fifteen frames' object pointers, masks from clicks made hard-edged before they are remembered.
import { closeSync, mkdirSync, openSync, readSync, rmSync, writeSync } from 'node:fs';
import { basename, join } from 'node:path';
import { runFfmpeg, TenvideoError, type Logger, type Vec2, type VideoStream } from '@tensorworks-net/tenvideo';
import type { Model, Tensor } from './model.ts';

export interface FramePrompt {
  frame: number;                                   // which frame of the clip
  box?: readonly [number, number, number, number]; // left, top, right, bottom, in the clip's pixels
  points: readonly Vec2[];                         // on the target
  not: readonly Vec2[];                            // not on it
}

export interface TrackerJob {
  file: string;
  stream: VideoStream;
  first: number;             // the frames to track: first … first + count - 1
  count: number;
  prompts: readonly FramePrompt[];
  model: Model;                // loaded for this job's slots (see slotsFor)
  tmpDir: string;
  log: Logger;
  signal?: AbortSignal;
  scale: number;             // scores are kept as bytes: score × scale
}

// Frames `from` … `from + count - 1` of the clip, three bytes a pixel, each put through `filter` (which says what
// size it comes out, `bytes` to a frame). Read at the same even rate and from the same timestamps as video() shows
// it, so frame 12 here is the picture on screen at 12 / rate.
export async function* frames(file: string, stream: VideoStream, from: number, count: number, { filter, bytes }: { filter: string; bytes: number }, signal?: AbortSignal): AsyncGenerator<Buffer> {
  const { rate, start, uneven } = stream, seconds = (value: number) => value.toFixed(6);
  const enter = Math.max(0, Math.floor((from / rate - (uneven ? 10 : Math.max(1, 4 / rate))) * rate) / rate), skip = from - Math.round(enter * rate);
  const running = runFfmpeg([
    ...(enter > 0 ? ['-ss', seconds(enter)] : []), '-copyts', ...(stream.decoder ? ['-c:v', stream.decoder] : []), '-i', file,
    '-an', '-sn', '-vf', `fps=${stream.rateText}:start_time=${seconds(start + enter)},${skip > 0 ? `select='gte(n,${skip})',` : ''}${filter}`,
    '-frames:v', String(count), '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1'
  ], `decoding ${basename(file)}`);
  running.child.stdin.end();
  running.done.catch(() => {});
  let frame = Buffer.allocUnsafe(bytes), filled = 0, given = 0;
  try {
    for await (const chunk of running.child.stdout as AsyncIterable<Buffer>) {
      let at = 0;
      while (at < chunk.length) {
        const take = Math.min(bytes - filled, chunk.length - at);
        chunk.copy(frame, filled, at, at + take);
        filled += take; at += take;
        if (filled === bytes) {
          if (signal?.aborted) throw new TenvideoError('tracking was cancelled');
          yield frame;
          given++;
          frame = Buffer.allocUnsafe(bytes); filled = 0;
          if (given === count) return;
        }
      }
    }
    await running.done;
  } finally {
    running.child.kill('SIGKILL');
  }
}

interface Kept { memory: Float32Array; pointer: Float32Array }

// How many memories and pointers track.onnx is handed on every frame: the prompted frames', and the most recent
// frames' (six memories, fifteen pointers, for the model as Meta ships it)
export const slotsFor = (prompts: number, frames: number, model: { memories: number; pointers: number }): { slots: number; lines: number; reach: number } => {
  const reach = Math.max(2, Math.min(frames, model.pointers));
  return { slots: prompts + model.memories - 1, lines: prompts + reach - 1, reach };
};

export async function runTracker(job: TrackerJob): Promise<{ masks: Int8Array; scores: number[]; grid: number }> {
  const { model, stream, first, count, log } = job, { ort } = model, size = model.imageSize, last = first + count - 1;
  const float = (data: Float32Array, dims: number[]): Tensor => new ort.Tensor('float32', data, dims);
  const prompts = new Map(job.prompts.map(prompt => [prompt.frame, prompt]));
  if (!prompts.size) throw new TenvideoError('track() needs to be shown the target: a box, or points on it');
  for (const frame of prompts.keys()) if (frame < first || frame > last) throw new TenvideoError(`the target is pointed out in frame ${frame}, which is not among the frames tracked (${first} to ${last})`);

  // (the tracker sees every frame squeezed to its own square)
  const picture = { filter: `scale=${size}:${size}:flags=bicubic${stream.matrix ? `:in_color_matrix=${stream.matrix}` : ''}`, bytes: size * size * 3 };
  const image = new Float32Array(3 * size * size), plane = size * size;
  const encode = async (rgb: Buffer) => {
    for (let i = 0, at = 0; i < plane; i++, at += 3) { image[i] = rgb[at]; image[plane + i] = rgb[at + 1]; image[plane * 2 + i] = rgb[at + 2]; }
    return model.encoder.run({ image: float(image, [1, 3, size, size]) });
  };

  let grid = 0, masks = new Int8Array(0);
  const scores: number[] = new Array(count).fill(0), kept = new Map<number, Kept>(), prompted = [...prompts.keys()].sort((a, b) => a - b);
  // (what a frame leaves behind: its mask for the track, a memory and a pointer for the frames after it)
  const keep = async (frame: number, features: Record<string, Tensor>, out: Record<string, Tensor>, fromPoints: boolean) => {
    const mask = out.mask.data as Float32Array, score = (out.score.data as Float32Array)[0];
    if (!grid) { grid = out.mask.dims[3]; masks = new Int8Array(count * grid * grid); }
    const into = masks.subarray((frame - first) * grid * grid, (frame - first + 1) * grid * grid);
    for (let i = 0; i < into.length; i++) into[i] = Math.max(-127, Math.min(127, Math.round(mask[i] * job.scale)));
    scores[frame - first] = score;
    const { memory } = await model.memory.run({ feat: features.feat, mask: out.mask, score: out.score, from_points: float(Float32Array.of(fromPoints ? 1 : 0), [1]) });
    kept.set(frame, { memory: Float32Array.from(memory.data as Float32Array), pointer: Float32Array.from(out.pointer.data as Float32Array) });
  };

  // The prompted frames first: each is answered from its own box and clicks alone, and every other frame may look
  // at all of them, the ones ahead of it too.
  const sx = size / stream.width, sy = size / stream.height;
  for (const frame of prompted) {
    const { box, points, not } = prompts.get(frame)!, coords: number[] = [], labels: number[] = [];
    if (box) { coords.push(box[0] * sx, box[1] * sy, box[2] * sx, box[3] * sy); labels.push(2, 3); }
    for (const [x, y] of points) { coords.push(x * sx, y * sy); labels.push(1); }
    for (const [x, y] of not) { coords.push(x * sx, y * sy); labels.push(0); }
    if (!labels.length) throw new TenvideoError('track() needs to be shown the target: a box, or points on it');
    for await (const rgb of frames(job.file, stream, frame, 1, picture, job.signal)) {
      const features = await encode(rgb);
      const out = await model.prompt.run({
        feat: features.feat, high0: features.high0, high1: features.high1,
        coords: float(Float32Array.from(coords), [1, labels.length, 2]), labels: new ort.Tensor('int32', Int32Array.from(labels), [1, labels.length]),
        // (one click could mean the shirt or the person: the model offers three masks and its best is taken)
        multi: float(Float32Array.of(labels.length <= 1 ? 1 : 0), [1])
      });
      await keep(frame, features, out, true);
    }
    if (!kept.has(frame)) throw new TenvideoError(`${basename(job.file)} has no frame ${frame} to point the target out in`);
  }

  const cells = 64 * 64 * 64, { slots, lines, reach } = slotsFor(prompted.length, count, model);
  // One frame answered from memory. `way` is 1 going forward in time, -1 going back.
  const follow = async (frame: number, features: Record<string, Tensor>, way: 1 | -1) => {
    const memories: [age: number, memory: Float32Array][] = prompted.map(at => [model.memories - 1, kept.get(at)!.memory]);
    for (let back = model.memories - 1; back >= 1; back--) {
      const at = frame - way * back, entry = prompts.has(at) ? undefined : kept.get(at);
      if (entry) memories.push([back - 1, entry.memory]);
    }
    const pointers: [age: number, pointer: Float32Array][] = prompted.filter(at => (frame - at) * way >= 0).map(at => [(frame - at) * way, kept.get(at)!.pointer]);
    for (let back = 1; back < reach; back++) {
      const at = frame - way * back;
      if (at < first || at > last) break;
      const entry = prompts.has(at) ? undefined : kept.get(at);
      if (entry) pointers.push([back, entry.pointer]);
    }
    // The graph is given the same number of slots on every frame, the ones not yet filled marked empty: sizes that
    // never change are what a GPU runs fastest, and without holding on to memory for every size it has seen.
    const memory = new Float32Array(slots * cells), pointer = new Float32Array(lines * 256);
    memories.forEach(([, data], i) => memory.set(data, i * cells));
    pointers.forEach(([, data], i) => pointer.set(data, i * 256));
    const filled = (count: number, of: number) => float(Float32Array.from({ length: of }, (_, i) => i < count ? 1 : 0), [of]);
    const out = await model.track.run({
      feat: features.feat, high0: features.high0, high1: features.high1,
      memories: float(memory, [slots, 64, 64, 64]), memory_ages: new ort.Tensor('int64', BigInt64Array.from({ length: slots }, (_, i) => BigInt(memories[i]?.[0] ?? 0)), [slots]), memory_keep: filled(memories.length, slots),
      pointers: float(pointer, [lines, 256]), pointer_ages: float(Float32Array.from({ length: lines }, (_, i) => (pointers[i]?.[0] ?? 0) / (reach - 1)), [lines]), pointer_keep: filled(pointers.length, lines)
    });
    await keep(frame, features, out, false);
  };
  // (a frame's memory is wanted by the six frames after it, and its pointer by fifteen; the first frames after the
  // prompt are wanted again by the frames before it, when those are taken backward)
  const start = prompted[0], backward = start > first;
  const forget = (frame: number, way: 1 | -1) => {
    const old = frame - way * reach;
    if (prompts.has(old) || (backward && way === 1 && old > start && old <= start + reach)) return;
    kept.delete(old);
  };

  let done = prompted.length;
  const report = () => log.progress(`tracking ${basename(job.file)}`, done, count);
  report();

  // Backward needs the frames before the prompt last-first, which a decoder will not give: they are set aside as
  // they go by, in a file that is thrown away afterward.
  const { bytes } = picture, aside = backward ? join(job.tmpDir, `frames-${process.pid}-${Date.now()}.rgb`) : undefined;
  let handle: number | undefined;
  try {
    if (aside) { mkdirSync(job.tmpDir, { recursive: true }); handle = openSync(aside, 'w+'); }
    let frame = first;
    for await (const rgb of frames(job.file, stream, first, count, picture, job.signal)) {
      if (frame < start) writeSync(handle!, rgb, 0, bytes, (frame - first) * bytes);
      else if (!prompts.has(frame)) { await follow(frame, await encode(rgb), 1); forget(frame, 1); done++; report(); }
      frame++;
    }
    // (a file's last frames can be fewer than its length promised: the track ends where the picture does)
    const got = frame - first;
    if (got < count) { for (let missing = got; missing < count; missing++) scores[missing] = -10; if (grid) masks.fill(-127, got * grid * grid); done += count - got; }
    if (handle !== undefined) {
      const rgb = Buffer.allocUnsafe(bytes);
      for (let at = Math.min(start, first + got) - 1; at >= first; at--) {
        if (job.signal?.aborted) throw new TenvideoError('tracking was cancelled');
        readSync(handle, rgb, 0, bytes, (at - first) * bytes);
        await follow(at, await encode(rgb), -1); forget(at, -1); done++; report();
      }
    }
  } finally {
    if (handle !== undefined) closeSync(handle);
    if (aside) rmSync(aside, { force: true });
  }
  return { masks, scores, grid };
}
