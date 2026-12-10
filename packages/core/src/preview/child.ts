// The preview's renderer: a process of its own that imports the composition's module, prepares it and draws
// frames as JPEG when asked. When the module or a file it imports changes, the preview starts a fresh one of
// these and lets the old one go: a module, once imported, cannot be imported again in the same process.
//
// It is started by preview/server.ts with the module's path, and spoken to over Node's IPC channel.
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';
import { describeTree, isComposition } from '../group.ts';
import { candidateExports, compositionFrom, importModule, modulePath, optionFields, type OptionField } from '../load.ts';
import { createRenderer, type Renderer } from '../render.ts';
import type { Logger, Source } from '../source.ts';

// every file of the user's that is loaded from here on (their module and what it imports, not packages), for
// the preview to watch
const files = new Set<string>();
registerHooks({
  load(url, context, next) {
    if (url.startsWith('file:') && !url.includes('/node_modules/')) files.add(fileURLToPath(url));
    return next(url, context);
  }
});

export interface CompositionEntry {
  name: string;               // the export's name
  title?: string;             // the composition's own name, when it has one
  width: number;              // units
  height: number;
  fps: number;
  fn: boolean;                // a function export, which takes options
  fields: OptionField[];      // the options it takes, when they can be read from its code
}
export interface CurrentState {
  name: string;
  title?: string;
  width: number;              // pixels, at the preview's scale
  height: number;
  scale: number;
  fps: number;
  duration: number;
  frames: number;
  tree: string[];
  sound: boolean;
  options: Record<string, unknown>;
}
export interface ChildState { compositions: CompositionEntry[]; current: CurrentState; files: string[] }

export type ChildRequest =
  | { id: number; type: 'load'; comp: string; options: Record<string, unknown>; scale: number; cacheDir?: string; reuse?: boolean }
  | { id: number; type: 'frame'; n: number; scale: number; quality: number };

const send = (message: unknown) => process.send?.(message);
const log: Logger = {
  info: message => send({ type: 'log', level: 'info', message }),
  warn: message => send({ type: 'log', level: 'warn', message }),
  progress: (label, done, total) => send({ type: 'log', level: 'progress', label, done, total })
};

const path = modulePath(process.argv[2]);
let module: Record<string, unknown> | undefined;
let source: Source | undefined, renderer: Renderer | undefined, settings: Extract<ChildRequest, { type: 'load' }> | undefined;

async function prepare(scale: number): Promise<Renderer> {
  await renderer?.close();
  renderer = undefined;
  renderer = await createRenderer(source!, { scale, log, cacheDir: settings!.cacheDir, reuse: settings!.reuse });
  return renderer;
}

async function load(request: Extract<ChildRequest, { type: 'load' }>): Promise<ChildState> {
  settings = request;
  module ??= await importModule(path);
  const compositions: CompositionEntry[] = [];
  for (const name of candidateExports(module)) {
    try {
      const made = await compositionFrom(module, name, {}, path);
      if (!made.size) continue;
      const fn = typeof module[name] === 'function';
      compositions.push({ name, title: made.name !== name ? made.name : undefined, width: made.size.width, height: made.size.height, fps: isComposition(made) ? made.fps : 60, fn, fields: fn ? optionFields(module[name] as Function) : [] });
    } catch { /* not a composition, or not without options */ }
  }
  await renderer?.close();
  renderer = undefined;
  source = await compositionFrom(module, request.comp, request.options, path);
  const ready = await prepare(request.scale);
  return {
    compositions,
    current: {
      name: request.comp, title: source.name, width: ready.width, height: ready.height, scale: ready.scale, fps: ready.fps,
      duration: ready.duration, frames: ready.frames, tree: describeTree(source), sound: ready.audio().length > 0, options: request.options
    },
    files: [...files]
  };
}

async function frame(request: Extract<ChildRequest, { type: 'frame' }>): Promise<{ bytes: Uint8Array; ms: number }> {
  const began = performance.now();
  if (!renderer) throw new Error('nothing is loaded');
  if (Math.abs(renderer.scale - request.scale) > 1e-9) await prepare(request.scale);
  const index = Math.max(0, Math.min(renderer!.frames - 1, Math.floor(request.n)));
  const surface = await renderer!.frame(index);
  const bytes = await surface.canvas.encode('jpeg', request.quality);
  return { bytes, ms: performance.now() - began };
}

// (one request at a time: the renderer draws every frame on the same surface)
let queue: Promise<void> = Promise.resolve();
process.on('message', (request: ChildRequest) => {
  queue = queue.then(async () => {
    try {
      const result = request.type === 'load' ? await load(request) : await frame(request);
      send({ id: request.id, ok: true, result });
    } catch (error) {
      send({ id: request.id, ok: false, error: (error as Error)?.message ?? String(error), files: [...files, path] });
    }
  });
});
process.on('disconnect', () => { void renderer?.close().finally(() => process.exit(0)); });
