// A render worker: one thread of a parallel render (parallel.ts). It loads the composition from its module,
// prepares it with what the main thread already put in the cache, and draws the runs of frames it is sent, each
// frame moved to the main thread rather than copied. Not for importing: parallel.ts starts it.
import { parentPort, workerData } from 'node:worker_threads';
import { loadComposition } from './load.ts';
import type { WorkerMessage, WorkerSetup } from './parallel.ts';
import { createRenderer, type PixelLayout, type Renderer } from './render.ts';
import type { Logger } from './source.ts';

const port = parentPort!;
const setup = workerData as WorkerSetup;
const send = (message: WorkerMessage, transfer: ArrayBuffer[] = []) => port.postMessage(message, transfer);

// (what the sources say as they prepare was said already on the main thread; only warnings are passed on)
const log: Logger = { info() {}, progress() {}, warn: message => send({ type: 'warn', message }) };
const failed = (error: unknown) => send({
  type: 'error', message: (error as Error)?.message ?? String(error), stack: (error as Error)?.stack,
  tenvideo: (error as Error)?.name === 'TenvideoError'
});

// a frame's pixels in memory of their own, which can be handed over (the surface is drawn over by the next frame)
const own = (pixels: Uint8Array | Uint8ClampedArray): ArrayBuffer => {
  const buffer = new ArrayBuffer(pixels.byteLength);
  new Uint8Array(buffer).set(pixels);
  return buffer;
};

let renderer: Renderer | undefined, closing = false, work: Promise<void> = Promise.resolve();

async function run(from: number, to: number): Promise<void> {
  for (let index = from; index < to && !closing; index++) {
    const made = await renderer!.pixels(index, setup.layouts);
    const pixels: Partial<Record<PixelLayout, ArrayBuffer>> = {};
    // (a deep frame's pixels are in memory of their own already; a canvas's are copied out of it)
    for (const layout of setup.layouts) {
      const bytes = made[layout]!;
      pixels[layout] = renderer!.deep && bytes.byteOffset === 0 && bytes.buffer instanceof ArrayBuffer && bytes.byteLength === bytes.buffer.byteLength ? bytes.buffer : own(bytes);
    }
    send({ type: 'frame', index, pixels }, Object.values(pixels));
  }
  send({ type: 'done' });
}

async function close(): Promise<void> {
  try { await renderer?.close(); } catch { /* going anyway */ }
  send({ type: 'closed' });
  port.close();
}

port.on('message', (message: { type: 'run'; from: number; to: number } | { type: 'close' }) => {
  if (message.type === 'close') { closing = true; work = work.then(close); return; }
  work = work.then(() => run(message.from, message.to)).catch(error => { failed(error); });
});

work = work.then(async () => {
  const source = await loadComposition(setup.ref);
  renderer = await createRenderer(source, {
    scale: setup.scale, width: setup.width, height: setup.height, even: setup.even, fps: setup.fps,
    cacheDir: setup.cacheDir, preview: setup.preview, log,
    motionBlur: setup.motionBlur, supersample: setup.supersample, linear: setup.linear,
    // (the main thread prepared it first: what is slow to make is in the cache, and is taken as it is)
    reuse: true
  });
  send({ type: 'ready', width: renderer.width, height: renderer.height, frames: renderer.frames });
}).catch(error => { failed(error); });
