// The model: SAM 2.1 as four ONNX graphs, run by ONNX Runtime's Node addon.
//
//   encoder.onnx   a frame                                   -> what is in it (three feature maps)
//   prompt.onnx    a frame's features, a box and clicks       -> the target's mask in that frame
//   track.onnx     a frame's features, memories of the target -> its mask in this one
//   memory.onnx    a frame's features and its mask            -> the memory that frame leaves
//
// The graphs are made from Meta's checkpoints by scripts/export-sam2-onnx.py, once. Nothing here runs Python.
//
// And, for the `matte` option, MatAnyone as one more (scripts/export-matanyone-onnx.py):
//
//   matte.onnx     a frame, the matte of the frame before, memories -> the target's alpha matte in this one
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { TenvideoError, type Logger } from '@tensorworks-net/tenvideo';
import type { InferenceSession, Tensor } from 'onnxruntime-node';

// Where the graphs run. 'auto' is the GPU if ONNX Runtime can reach one (through WebGPU, which it carries with it:
// Vulkan, Metal or Direct3D underneath), and the processor if not. The others are ONNX Runtime's own providers,
// for a machine set up for them.
export type Device = 'auto' | 'cpu' | 'webgpu' | 'cuda' | 'dml' | 'coreml';

type Ort = typeof import('onnxruntime-node');
const GRAPHS = ['encoder', 'prompt', 'track', 'memory'] as const;

export interface Model {
  readonly name: string;
  readonly device: string;                 // what it ended up running on
  readonly imageSize: number;              // frames are squeezed to this square
  readonly memories: number;               // frames remembered at a time, the prompted ones included
  readonly pointers: number;               // frames whose one-line summary of the target is kept
  readonly ort: Ort;
  readonly encoder: InferenceSession;
  readonly prompt: InferenceSession;
  readonly track: InferenceSession;
  readonly memory: InferenceSession;
  release(): Promise<void>;
}

export const modelDir = (model?: string): string => {
  const dir = model ?? process.env.TENVIDEO_TRACK_MODEL;
  if (!dir) throw new TenvideoError('track() needs a model: pass { model: \'folder\' } or set TENVIDEO_TRACK_MODEL to a folder holding encoder.onnx, prompt.onnx, track.onnx and memory.onnx (made once with scripts/export-sam2-onnx.py: see the README)');
  const folder = resolve(dir), missing = GRAPHS.filter(graph => !existsSync(join(folder, `${graph}.onnx`)));
  if (missing.length) throw new TenvideoError(`${folder} is not a tracking model: it has no ${missing.map(graph => `${graph}.onnx`).join(', ')}`);
  return folder;
};

// What a model folder says of itself (model.json, written by the export)
export const modelInfo = (folder: string): { model: string; imageSize: number; memories: number; pointers: number } => {
  const file = join(folder, 'model.json');
  const info = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  if ((info.format ?? 1) !== 2) throw new TenvideoError(`${folder} was made by another version of export-sam2-onnx.py than this tenvideo-track reads: make it again with the script that comes with the package`);
  return { model: info.model ?? 'sam2.1', imageSize: info.imageSize ?? 1024, memories: info.memories ?? 7, pointers: info.pointers ?? 16 };
};

async function runtime(): Promise<Ort> {
  try {
    const loaded = await import('onnxruntime-node'), ort = ((loaded as { default?: Ort }).default ?? loaded) as Ort;
    // (what goes wrong is reported by track() in its own words; ONNX Runtime's running commentary is not wanted)
    ort.env.logLevel = 'fatal';
    return ort;
  } catch (error) {
    throw new TenvideoError(`tracking runs the model with ONNX Runtime, which is not installed: npm install onnxruntime-node (${(error as Error).message.split('\n')[0]})`);
  }
}

// (the GPU provider is told to keep one buffer for each size it meets and use it again: its default rounds sizes
// up to make them easier to share, which for the one very large table in track.onnx asks for memory a 6 GB card
// has not got)
const provider = (device: string) => device === 'webgpu' ? { name: 'webgpu', storageBufferCacheMode: 'simple' } as const : device;

// (on the processor a graph gives back what it used after each frame: keeping it for the next, ONNX Runtime's default,
// holds 4.4 GB where 1.8 will do, and is no faster)
// `slots` and `lines` are how many memories and pointers the tracking loop will hand track.onnx (see tracker.ts).
// On 'auto' each placement is proved with one frame's worth of work before it is trusted: everything on the GPU;
// failing that (too little memory on the card, most likely) the encoder there and the rest on the processor;
// failing that, the processor for all of it.
export async function loadModel(model: string | undefined, device: Device, log: Logger, { slots = 7, lines = 16 }: { slots?: number; lines?: number } = {}): Promise<Model> {
  const folder = modelDir(model), info = modelInfo(folder), ort = await runtime();
  type Placement = Record<typeof GRAPHS[number], string>;
  const all = (on: string): Placement => ({ encoder: on, prompt: on, track: on, memory: on });
  const placements: Placement[] = device === 'auto' ? [all('webgpu'), { ...all('cpu'), encoder: 'webgpu' }, all('cpu')] : [all(device)];
  const float = (dims: number[], fill = 0) => new ort.Tensor('float32', new Float32Array(dims.reduce((a, b) => a * b, 1)).fill(fill), dims);
  let why = '';
  for (const placement of placements) {
    const sessions: InferenceSession[] = [], gpu = Object.values(placement).some(on => on !== 'cpu');
    try {
      for (const graph of GRAPHS) sessions.push(await ort.InferenceSession.create(join(folder, `${graph}.onnx`), { executionProviders: placement[graph] === 'cpu' ? ['cpu'] : [provider(placement[graph]), 'cpu'], logSeverityLevel: 4, enableCpuMemArena: placement[graph] !== 'cpu' }));
      const [encoder, prompt, track, memory] = sessions, size = info.imageSize;
      if (gpu) {
        const { feat, high0, high1 } = await encoder.run({ image: float([1, 3, size, size], 127) });
        const out = await prompt.run({ feat, high0, high1, coords: float([1, 2, 2], size / 2), labels: new ort.Tensor('int32', Int32Array.of(2, 3), [1, 2]), multi: float([1]) });
        const kept = await memory.run({ feat, mask: out.mask, score: out.score, from_points: float([1], 1) });
        await track.run({
          feat, high0, high1, memories: float([slots, ...kept.memory.dims.slice(1)]), memory_ages: new ort.Tensor('int64', new BigInt64Array(slots), [slots]), memory_keep: float([slots], 1),
          pointers: float([lines, 256]), pointer_ages: float([lines]), pointer_keep: float([lines], 1)
        });
      }
      const on = [...new Set(Object.values(placement))];
      return {
        name: info.model, device: on.length === 1 ? on[0] : `${placement.encoder} for the encoder, ${placement.track} for the rest`, imageSize: info.imageSize, memories: info.memories, pointers: info.pointers, ort, encoder, prompt, track, memory,
        async release() { await Promise.all(sessions.map(session => session.release().catch(() => {}))); }
      };
    } catch (error) {
      await Promise.all(sessions.map(session => session.release().catch(() => {})));
      why = String((error as Error).message).split('\n')[0].slice(0, 200);
      if (device !== 'auto') throw new TenvideoError(`the tracking model would not run on '${device}': ${why}`);
      // (a card without room says so in the graphics layer's terms: a buffer that could not be made)
      if (placement === placements[0]) log.info(`the tracking model does not all run on the GPU here (${/Invalid Buffer|memory/i.test(why) ? 'most likely too little memory free on the card' : why})`);
    }
  }
  throw new TenvideoError(`the tracking model would not run: ${why}`);
}

// ---- the matting model ----

export interface MatteModel {
  readonly name: string;
  readonly device: string;
  readonly multiple: number;               // a picture's sides are padded up to a multiple of this
  readonly memories: number;               // frames remembered at a time, the first included
  readonly every: number;                  // every so many frames one is kept as a memory
  readonly warmup: number;                 // how many more times the first frame is gone over, for its matte to settle
  readonly key: number;                    // channels of a memory's key, of its value, and the size of a summary
  readonly value: number;
  readonly summaries: readonly [number, number];
  readonly ort: Ort;
  readonly session: InferenceSession;
  release(): Promise<void>;
}

export const matteDir = (model?: string): string => {
  const dir = model ?? process.env.TENVIDEO_MATTE_MODEL;
  if (!dir) throw new TenvideoError('a matte needs the matting model: pass { matte: \'folder\' } or set TENVIDEO_MATTE_MODEL to a folder holding matte.onnx (made once with scripts/export-matanyone-onnx.py: see the README)');
  const folder = resolve(dir);
  if (!existsSync(join(folder, 'matte.onnx'))) throw new TenvideoError(`${folder} is not a matting model: it has no matte.onnx`);
  return folder;
};

export const matteInfo = (folder: string): Pick<MatteModel, 'multiple' | 'memories' | 'every' | 'warmup' | 'key' | 'value' | 'summaries'> & { model: string } => {
  const file = join(folder, 'model.json');
  const info = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  if (info.kind !== 'matte' || info.format !== 1) throw new TenvideoError(`${folder} was not made by the export-matanyone-onnx.py this tenvideo-track reads: make it again with the script that comes with the package`);
  return { model: info.model ?? 'matanyone', multiple: info.multiple ?? 16, memories: info.memories ?? 5, every: info.every ?? 5, warmup: info.warmup ?? 10, key: info.key ?? 64, value: info.value ?? 256, summaries: info.summaries ?? [16, 257] };
};

// What matte.onnx is fed for one frame of a picture `width` by `height` (multiples of the model's own), everything
// in it empty: the caller fills in what it has.
export function matteFeed(model: Pick<MatteModel, 'ort' | 'multiple' | 'memories' | 'key' | 'value' | 'summaries'>, width: number, height: number): Record<string, Tensor> {
  const { ort } = model, rows = height / model.multiple, columns = width / model.multiple, slots = model.memories;
  const float = (dims: number[]) => new ort.Tensor('float32', new Float32Array(dims.reduce((a, b) => a * b, 1)), dims);
  return {
    image: float([1, 3, height, width]), last: float([1, 1, height, width]),
    sensory: float([1, model.value, rows, columns]), last_feat: float([1, model.value, rows, columns]), last_value: float([1, model.value, rows, columns]), summaries: float([1, ...model.summaries]),
    mem_keys: float([slots, model.key, rows, columns]), mem_shrink: float([slots, 1, rows, columns]), mem_values: float([slots, model.value, rows, columns]), mem_keep: float([slots]),
    first: float([1]), given: float([1]), deep: float([1])
  };
}

// On 'auto' the GPU is proved with one frame's worth of work at the size the clip will be matted at, and the
// processor used if that fails (a matte at full size wants a good deal of the card's memory).
export async function loadMatte(model: string | undefined, device: Device, log: Logger, { width, height }: { width: number; height: number }): Promise<MatteModel> {
  const folder = matteDir(model), info = matteInfo(folder), ort = await runtime();
  let why = '';
  for (const on of device === 'auto' ? ['webgpu', 'cpu'] : [device]) {
    let session: InferenceSession | undefined;
    try {
      session = await ort.InferenceSession.create(join(folder, 'matte.onnx'), { executionProviders: on === 'cpu' ? ['cpu'] : [provider(on), 'cpu'], logSeverityLevel: 4 });
      const made = session;
      if (on !== 'cpu') await made.run(matteFeed({ ...info, ort }, width, height));
      return { ...info, name: info.model, device: on, ort, session: made, async release() { await made.release().catch(() => {}); } };
    } catch (error) {
      await session?.release().catch(() => {});
      why = String((error as Error).message).split('\n')[0].slice(0, 200);
      if (device !== 'auto') throw new TenvideoError(`the matting model would not run on '${device}': ${why}`);
      if (on !== 'cpu') log.info(`the matting model does not run on the GPU here at ${width} × ${height} (${/Invalid Buffer|memory/i.test(why) ? 'most likely too little memory free on the card: a smaller matte, { matte: { size: 720 } }, may fit' : why}); using the processor`);
    }
  }
  throw new TenvideoError(`the matting model would not run: ${why}`);
}

export type { Tensor };
