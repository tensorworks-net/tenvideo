// Drawing frames on several threads. A frame is a function of the composition and its number, so frames can be
// drawn anywhere in any order; this hands runs of them to worker threads and gives them back in order.
//
// Each worker loads the composition from its module (a composition is functions and cannot be sent: see load.ts),
// prepares it and draws the runs it is given. The render has prepared the composition once already, on the main
// thread, so whatever is slow to make (a browser recording, a synthesized score) is in the cache by then, and
// the workers prepare with `reuse` and find it there instead of making it again, N times at once.
//
// Threads, not processes: a frame goes from a worker to the main thread by moving its memory (an ArrayBuffer is
// transferred, not copied), and the threads share one Node and one copy of Skia's fonts. A worker still has its
// own module instances, so anything a module starts for itself (the Chromium that @tensorworks-net/tenvideo-shader and
// @tensorworks-net/tenvideo-3d draw with) is started once per worker.
//
//   for await (const frame of parallelFrames({ ref, workers: 4, first: 0, last: 300, ... })) sink.write(frame.opaque!)
import { availableParallelism, freemem } from 'node:os';
import { Worker } from 'node:worker_threads';
import type { CompositionRef } from './load.ts';
import type { FrameBlur, FramePixels, PixelLayout } from './render.ts';
import type { Logger } from './source.ts';
import { TenvideoError } from './types.ts';

// What a worker is told when it starts
export interface WorkerSetup {
  ref: CompositionRef;
  scale?: number;
  width?: number;
  height?: number;
  even?: boolean;
  fps: number;
  cacheDir: string;
  preview: boolean;
  motionBlur?: FrameBlur;     // what each frame is made of, as the render was told
  supersample?: number;
  linear?: boolean;
  layouts: readonly PixelLayout[];   // how to send each frame: over black or with its transparency, in 8 or 16 bits
}

// What it sends back
export type WorkerMessage =
  | { type: 'ready'; width: number; height: number; frames: number }
  | { type: 'frame'; index: number; pixels: Partial<Record<PixelLayout, ArrayBuffer>> }
  | { type: 'done' }
  | { type: 'warn'; message: string }
  | { type: 'error'; message: string; stack?: string; tenvideo: boolean }
  | { type: 'closed' };

export interface ParallelFrame extends FramePixels { index: number }

export interface ParallelOptions {
  ref: CompositionRef;
  workers: number;
  first: number;              // the frames to draw: first ≤ n < last
  last: number;
  setup: Omit<WorkerSetup, 'ref'>;
  expect: { width: number; height: number; frames: number };   // what the main thread's renderer made of it
  chunk?: number;             // frames in a run. Default: see planChunks
  window?: number;            // frames that may be drawn ahead of the next one wanted. Default: see planChunks
  log: Logger;
  signal?: AbortSignal;
}

// How many workers to use when not told: one per core but one (the main thread feeds the encoders), as many as
// the memory leaves room for, and none for a short render, where starting them costs more than they save.
// `held`: how much the largest of the film's sources takes to be drawn from (Source.holds).
export function defaultConcurrency({ frames, frameBytes, chromium = false, held = 0 }: { frames: number; frameBytes: number; chromium?: boolean; held?: number }): number {
  const cores = availableParallelism();
  const memory = (process as { availableMemory?: () => number }).availableMemory?.() || freemem();
  // (a worker is a Node thread with its own modules, a few frames in flight, for shaders and 3D a Chromium, and two sources at once,
  // where one clip follows another)
  const each = 200e6 + frameBytes * 6 + (chromium ? 400e6 : 0) + held * 2;
  return Math.max(1, Math.min(16, cores - 1, Math.floor((memory * 0.6) / each), Math.floor(frames / 30)));
}

// Runs of frames, and how far ahead of the encoders the workers may get: about a gigabyte of frames waiting at
// most, runs no longer than a second, and enough runs that every worker has several. Longer runs suit video
// layers (a decoder reads on through a run, and starts again at the next) and shaders with buffers; shorter ones
// keep the workers evenly busy.
export function planChunks({ workers, frames, frameBytes, fps }: { workers: number; frames: number; frameBytes: number; fps: number }): { chunk: number; window: number } {
  const memory = (process as { availableMemory?: () => number }).availableMemory?.() || freemem();
  const window = Math.max(workers * 2, Math.floor(Math.min(1 << 30, memory / 4) / Math.max(1, frameBytes)));
  const chunk = Math.max(1, Math.min(Math.floor(window / (2 * workers)), Math.ceil(fps), Math.ceil(frames / (workers * 4))));
  return { chunk, window: Math.max(window, chunk * workers * 2) };
}

const workerUrl = () => new URL(import.meta.url.endsWith('.ts') ? './worker.ts' : './worker.js', import.meta.url);

// Frames first to last, in order, drawn by `workers` threads
export async function* parallelFrames(options: ParallelOptions): AsyncGenerator<ParallelFrame> {
  const { ref, first, last, setup, expect, log, signal } = options;
  const count = Math.max(1, Math.min(options.workers, last - first));
  const frameBytes = setup.layouts.reduce((bytes, layout) => bytes + expect.width * expect.height * (layout.endsWith('16') ? 8 : 4), 0);
  const plan = planChunks({ workers: count, frames: last - first, frameBytes, fps: setup.fps });
  const chunk = options.chunk ?? plan.chunk, window = options.window ?? Math.max(plan.window, chunk * count);

  const waiting = new Map<number, ParallelFrame>();
  const idle = new Set<Worker>(), warned = new Set<string>();
  let failure: Error | undefined, wake: (() => void) | undefined, nextRun = first, nextOut = first, closing = false;
  const notify = () => { const go = wake; wake = undefined; go?.(); };
  const fail = (error: Error) => { failure ??= error; notify(); };
  // (a run is handed out only while it is near enough to the frame wanted next, so frames waiting their turn
  // never take more memory than the window allows)
  const handOut = () => {
    for (const worker of [...idle]) {
      if (nextRun >= last || nextRun - nextOut >= window) return;
      idle.delete(worker);
      worker.postMessage({ type: 'run', from: nextRun, to: Math.min(last, nextRun + chunk) });
      nextRun += chunk;
    }
  };

  const workers: Worker[] = [], exited: Promise<void>[] = [];
  const abort = () => fail(signal?.reason instanceof Error ? signal.reason : new TenvideoError('the render was cancelled'));
  signal?.addEventListener('abort', abort, { once: true });
  try {
    for (let i = 0; i < count; i++) {
      const worker = new Worker(workerUrl(), { workerData: { ...setup, ref: { ...ref, module: String(ref.module) } } satisfies WorkerSetup });
      workers.push(worker);
      exited.push(new Promise(resolve => worker.once('exit', code => {
        if (!closing && code !== 0) fail(new TenvideoError(`a render worker stopped (exit ${code})`));
        resolve();
      })));
      worker.on('error', error => fail(error instanceof Error ? error : new Error(String(error))));
      worker.on('message', (message: WorkerMessage) => {
        switch (message.type) {
          case 'ready':
            // (each worker made the composition again from its module: it has to have come out the same)
            if (message.width !== expect.width || message.height !== expect.height || message.frames !== expect.frames) {
              fail(new TenvideoError(`the composition came out differently in a worker (${message.width}×${message.height}, ${message.frames} frames, not ${expect.width}×${expect.height}, ${expect.frames}): its module must make the same composition every time it is loaded. Render it with concurrency 1`));
              return;
            }
            idle.add(worker); handOut(); break;
          case 'frame':
            waiting.set(message.index, { index: message.index, ...Object.fromEntries(Object.entries(message.pixels).map(([layout, memory]) => [layout, Buffer.from(memory)])) });
            if (message.index === nextOut) notify();
            break;
          case 'done': idle.add(worker); handOut(); break;
          // (its sources are let go: whatever else keeps the thread up need not be waited for)
          case 'closed': void worker.terminate(); break;
          case 'warn':
            // (every worker warns of the same things: once is enough)
            if (!warned.has(message.message)) { warned.add(message.message); log.warn(message.message); }
            break;
          case 'error': {
            const error = new (message.tenvideo ? TenvideoError : Error)(message.message);
            if (message.stack && !message.tenvideo) error.stack = message.stack;
            fail(error);
            break;
          }
        }
      });
    }

    while (nextOut < last) {
      if (failure) throw failure;
      const frame = waiting.get(nextOut);
      if (!frame) { await new Promise<void>(resolve => { wake = resolve; }); continue; }
      waiting.delete(nextOut);
      nextOut++;
      handOut();
      yield frame;
    }
  } finally {
    signal?.removeEventListener('abort', abort);
    closing = true;
    // (asked to close, a worker lets its sources go: decoders and browsers are processes of their own, which
    // stopping the thread outright would leave running. One that does not answer is stopped)
    for (const worker of workers) worker.postMessage({ type: 'close' });
    const late = setTimeout(() => { for (const worker of workers) void worker.terminate(); }, 15_000);
    await Promise.all(exited);
    clearTimeout(late);
  }
}
