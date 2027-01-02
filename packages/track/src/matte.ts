// A matte of a tracked target: MatAnyone's loop.
//
// The tracker's answer is a shape: in or out, on a coarse grid. A matte is how much of each pixel is the target: a
// strand of hair, the blur of a moving hand, the soft rim every real edge has. MatAnyone makes one for every frame
// from a mask of the target in a single frame, which here is the tracker's own, from the frame the target was
// pointed out in.
//
// It works much as the tracker does. The pointed-out frame is gone over a dozen times, each matte made from the
// last, until it settles. Every frame after is answered from memory: the first frame's, kept for good, and those
// of the four most recent of every fifth frame; and from the frame just before, whose values are kept wherever the
// picture has not changed (that is what holds a matte still from frame to frame). Frames before the pointed-out
// one are taken backward from it, in a pass of their own.
//
// This is the loop of MatAnyone's own code (inference_matanyone2.py), for one target; one frame's work is one run
// of matte.onnx (see scripts/export-matanyone-onnx.py, which proves the two against each other).
import { closeSync, mkdirSync, openSync, readSync, rmSync, writeSync } from 'node:fs';
import { basename, join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { TenvideoError, type Logger, type VideoStream } from '@tensorworks-net/tenvideo';
import { matteFeed, type MatteModel } from './model.ts';
import { frames } from './tracker.ts';

export interface MatteJob {
  file: string;
  stream: VideoStream;
  first: number;             // the frames to matte: first … first + count - 1
  count: number;
  start: number;             // the frame the target is pointed out in
  seed: Float32Array;        // its mask there: width × height, 0 to 1
  width: number;             // the size the matte is made at: the clip's own, or smaller
  height: number;
  model: MatteModel;
  tmpDir: string;
  log: Logger;
  signal?: AbortSignal;
}

// The model wants sides that are multiples of sixteen: the picture is set in the middle of the next size up, in black
export const padded = (width: number, height: number, multiple: number): { wide: number; high: number; left: number; top: number } => {
  const wide = Math.ceil(width / multiple) * multiple, high = Math.ceil(height / multiple) * multiple;
  return { wide, high, left: Math.floor((wide - width) / 2), top: Math.floor((high - height) / 2) };
};

interface Memory { key: Float32Array; shrink: Float32Array; value: Float32Array }

// Each frame's matte, width × height bytes (255: all target), compressed; none for a frame the clip turned out not to have
export async function runMatte(job: MatteJob): Promise<(Uint8Array | undefined)[]> {
  const { model, stream, first, count, start, width, height, log } = job;
  if (start < first || start >= first + count) throw new TenvideoError(`the target is pointed out in frame ${start}, which is not among the frames matted (${first} to ${first + count - 1})`);
  const { wide, high, left, top } = padded(width, height, model.multiple), cells = (wide / model.multiple) * (high / model.multiple);
  const picture = {
    filter: [
      (width !== stream.width || height !== stream.height || stream.stretched || stream.matrix) && `scale=${width}:${height}:flags=${width < stream.width ? 'area' : 'bicubic'}${stream.matrix ? `:in_color_matrix=${stream.matrix}` : ''}`,
      (wide !== width || high !== height) && `pad=${wide}:${high}:${left}:${top}:black`
    ].filter(Boolean).join(',') || 'null',
    bytes: wide * high * 3
  };

  // One pass through the clip, in whichever direction: what the model is fed, kept from frame to frame
  const pass = () => {
    const feed = matteFeed(model, wide, high), of = (name: string) => feed[name].data as Float32Array;
    let kept: Memory | undefined, recent: Memory[] = [], since = 0;
    const run = async (rgb: Buffer, flags: { first?: boolean; given?: boolean; deep?: boolean }) => {
      if (job.signal?.aborted) throw new TenvideoError('matting was cancelled');
      const image = of('image'), plane = wide * high;
      for (let i = 0, at = 0; i < plane; i++, at += 3) { image[i] = rgb[at]; image[plane + i] = rgb[at + 1]; image[plane * 2 + i] = rgb[at + 2]; }
      // (the same number of memories every time, the ones not yet made marked empty: see tracker.ts)
      const slots = [...(kept ? [kept] : []), ...recent];
      slots.forEach((slot, i) => { of('mem_keys').set(slot.key, i * model.key * cells); of('mem_shrink').set(slot.shrink, i * cells); of('mem_values').set(slot.value, i * model.value * cells); });
      of('mem_keep').fill(0).fill(1, 0, slots.length);
      of('first')[0] = flags.first ? 1 : 0; of('given')[0] = flags.given ? 1 : 0; of('deep')[0] = flags.deep ? 1 : 0;
      const out = await model.session.run(feed);
      of('last').set(out.alpha.data as Float32Array); of('sensory').set(out.sensory_out.data as Float32Array);
      of('last_feat').set(out.feat.data as Float32Array); of('last_value').set(out.value.data as Float32Array);
      return { alpha: out.alpha.data as Float32Array, memory: { key: out.key.data as Float32Array, shrink: out.shrink.data as Float32Array, value: out.value.data as Float32Array }, summary: out.summary.data as Float32Array };
    };
    return {
      // The frame the target is pointed out in: remembered with the mask as given, then answered and remembered
      // again, each time from the answer before
      async begin(rgb: Buffer): Promise<Float32Array> {
        const last = of('last').fill(0);
        for (let y = 0; y < height; y++) last.set(job.seed.subarray(y * width, (y + 1) * width), (y + top) * wide + left);
        let made = await run(rgb, { first: true, given: true, deep: true });
        for (let again = 0; again <= model.warmup; again++) {
          kept = made.memory; of('summaries').set(made.summary);
          made = await run(rgb, { first: true, deep: true });
        }
        kept = made.memory; of('summaries').set(made.summary);
        return made.alpha;
      },
      async next(rgb: Buffer): Promise<Float32Array> {
        const deep = ++since >= model.every, made = await run(rgb, { deep });
        if (deep) {
          recent = [...recent, made.memory].slice(-(model.memories - 1));
          const summaries = of('summaries');
          for (let i = 0; i < summaries.length; i++) summaries[i] += made.summary[i];
          since = 0;
        }
        return made.alpha;
      }
    };
  };

  const mattes: (Uint8Array | undefined)[] = new Array(count).fill(undefined);
  let done = 0;
  const keep = (frame: number, alpha: Float32Array) => {
    const bytes = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) {
      const from = (y + top) * wide + left, into = y * width;
      for (let x = 0; x < width; x++) bytes[into + x] = Math.round(Math.min(1, Math.max(0, alpha[from + x])) * 255);
    }
    mattes[frame - first] = deflateSync(bytes);
    log.progress(`matting ${basename(job.file)}`, ++done, count);
  };

  // Frames before the pointed-out one are wanted last-first, which a decoder will not give: they are set aside as
  // they go by (with that frame itself, where the backward pass begins), in a file thrown away afterward.
  const backward = start > first, { bytes } = picture, aside = backward ? join(job.tmpDir, `frames-${process.pid}-${Date.now()}.rgb`) : undefined;
  let handle: number | undefined;
  try {
    if (aside) { mkdirSync(job.tmpDir, { recursive: true }); handle = openSync(aside, 'w+'); }
    const forward = pass();
    let frame = first;
    for await (const rgb of frames(job.file, stream, first, count, picture, job.signal)) {
      if (frame <= start && handle !== undefined) writeSync(handle, rgb, 0, bytes, (frame - first) * bytes);
      if (frame === start) keep(frame, await forward.begin(rgb));
      else if (frame > start) keep(frame, await forward.next(rgb));
      frame++;
    }
    if (frame <= start) throw new TenvideoError(`${basename(job.file)} has no frame ${start} to point the target out in`);
    if (handle !== undefined) {
      const back = pass(), rgb = Buffer.allocUnsafe(bytes);
      readSync(handle, rgb, 0, bytes, (start - first) * bytes);
      await back.begin(rgb);
      for (let at = start - 1; at >= first; at--) {
        readSync(handle, rgb, 0, bytes, (at - first) * bytes);
        keep(at, await back.next(rgb));
      }
    }
  } finally {
    if (handle !== undefined) closeSync(handle);
    if (aside) rmSync(aside, { force: true });
  }
  return mattes;
}
