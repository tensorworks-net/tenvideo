import { createHash } from 'node:crypto';
import { join } from 'node:path';
import {
  cursor, frames, FrameStoreWriter, readStore, TenvideoError, toSize, type CursorOptions, type PrepareContext,
  type Size, type SizeLike, type Source, type StoreMeta, type Vec2
} from '@tensorworks-net/tenvideo';
import { Screen } from './capture.ts';
import { defaultSettle, DesktopDemo, type InputMoment, type Pointer } from './demo.ts';
import { withDisplay, type LaunchOptions } from './display.ts';

export interface DesktopOptions extends LaunchOptions {
  name: string;
  viewport?: SizeLike;        // size in units, independent of output scale
  pixelRatio?: number;       // X11 pixels per unit. Match the app's own UI scale. Default 1
  settle?: number;           // minimum real seconds from input to capture, outside the video clock
  pointer?: Vec2;             // initial position as fractions of the viewport
  cursor?: false | Omit<CursorOptions, 'position' | 'clicks' | 'visible' | 'size'>;
  maxDuration?: number;
  cache?: boolean;
  version?: string | number;
  prepare?(stage: DesktopDemo): void | Promise<void>;   // off camera
  play(demo: DesktopDemo): void | Promise<void>;
}

export interface DesktopSource extends Source {
  readonly size: Size;
  marker(name: string): () => number;
  pointerAt(time: number): Pointer | undefined;
  readonly moments: readonly InputMoment[];
  store?: { dir: string; meta: StoreMeta };
}

async function record(options: DesktopOptions, context: PrepareContext, size: Size, dir: string, key: string) {
  const { fps, log } = context, { name, maxDuration = 120 } = options;
  const pixelRatio = options.pixelRatio ?? 1;
  const pixels = { width: size.width * pixelRatio, height: size.height * pixelRatio };
  const writer = new FrameStoreWriter(dir, { fps, key });
  const pointers: Pointer[] = [];
  log.info(`Recording ${name} on Linux at ${pixels.width}×${pixels.height}, ${fps} fps`);
  try {
    const { markers, moments } = await withDisplay(options, pixels, context, async display => {
      const screen = new Screen(display.file, pixels);
      try {
        await options.prepare?.(new DesktopDemo(display, screen, size, fps, pixelRatio));
        const demo = new DesktopDemo(display, screen, size, fps, pixelRatio, async pointer => {
          if (pointers.length >= Math.round(maxDuration * fps)) throw new TenvideoError(`${name}: recording exceeded maxDuration (${maxDuration}s)`);
          await screen.capture(writer);
          pointers.push(pointer);
          if (pointers.length % Math.max(1, Math.round(fps / 4)) === 0) log.progress(`recording ${name} (frames)`, pointers.length);
        }, options.settle);
        const [x, y] = options.pointer ?? [0.62, 0.58];
        await demo.moveTo([x * size.width, y * size.height], { duration: 0 });
        await options.play(demo);
        if (!pointers.length) throw new TenvideoError(`${name}: play recorded no frames (did it await its actions?)`);
        await screen.flush(writer);
        return demo;
      } finally {
        screen.close();
      }
    });
    context.signal.throwIfAborted();
    return await writer.finish({ ...pixels, size, markers: { ...markers }, data: { pointers, moments } });
  } catch (error) {
    writer.abort();
    throw error;
  }
}

const claimed = new Set<string>();

export function desktop(options: DesktopOptions): DesktopSource {
  const size = toSize(options.viewport ?? [1920, 1080]);
  if (![size.width, size.height].every(n => Number.isInteger(n) && n > 0)) throw new TenvideoError('desktop(): viewport dimensions must be positive integers');
  const ratio = options.pixelRatio ?? 1;
  if (!Number.isInteger(ratio) || ratio < 1) throw new TenvideoError('desktop(): pixelRatio must be a positive integer');
  const settle = options.settle ?? defaultSettle;
  if (!Number.isFinite(settle) || settle < 0) throw new TenvideoError('desktop(): settle must be non-negative');
  if (!options.name.trim() || !options.command) throw new TenvideoError('desktop(): give the recording a name and a command');
  if (![options.maxDuration ?? 120, options.startupTimeout ?? 20].every(n => Number.isFinite(n) && n > 0)) {
    throw new TenvideoError('desktop(): time limits must be finite and positive');
  }
  if (options.pointer && !options.pointer.every(n => n >= 0 && n < 1)) throw new TenvideoError('desktop(): pointer coordinates are fractions in [0, 1)');
  const slug = options.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'recording';
  let footage: Source, mouse: Source | undefined, folder: string | undefined;
  let pointers: Pointer[] = [], moments: InputMoment[] = [], fps = 0;
  const self: DesktopSource = {
    kind: 'desktop', name: options.name, size,
    get moments() { return moments; },
    async prepare(context) {
      fps = context.fps;
      const dir = join(context.cacheDir, 'desktop', `${slug}_${size.width}x${size.height}_${ratio}x_${fps}fps`);
      if (claimed.has(dir)) throw new TenvideoError(`desktop(): two recordings share the name "${options.name}". Give each a distinct name.`);
      claimed.add(dir);
      folder = dir;
      const key = createHash('sha256').update(JSON.stringify({
        ...options, settle, cache: undefined, cursor: undefined, viewport: size, fps, setup: options.setup?.toString(),
        prepare: options.prepare?.toString(), play: options.play.toString()
      })).digest('hex');
      let meta = readStore(dir);
      if (meta && (context.reuse || (options.cache && meta.key === key))) {
        context.log.info(`Using the recording of ${options.name} from the cache (${meta.frames} frames)`);
      } else {
        meta = await record(options, context, size, dir, key);
      }
      self.store = { dir, meta };
      pointers = meta.data!.pointers as Pointer[];
      moments = meta.data!.moments as InputMoment[];
      footage = frames(dir, { size });
      await context.prepare(footage);
      self.duration = footage.duration;
      self.markers = footage.markers;
      mouse = options.cursor === false ? undefined : cursor({
        ...options.cursor, size, visible: time => self.pointerAt(time)!.shown,
        position: time => { const { x, y } = self.pointerAt(time)!; return [x, y]; },
        clicks: moments.filter(m => m.type === 'click' && self.pointerAt(m.time)!.shown).map(m => ({ at: m.time, hold: m.hold }))
      });
    },
    sources: () => footage ? [footage] : [],
    async draw(ctx, frame) {
      ctx.save();
      try {
        ctx.beginPath();
        ctx.rect(0, 0, size.width, size.height);
        ctx.clip();
        await footage.draw(ctx, frame);
        await mouse?.draw(ctx, frame);
      } finally { ctx.restore(); }
    },
    marker(name) {
      return () => {
        if (!self.markers || !Object.hasOwn(self.markers, name)) throw new TenvideoError(`${options.name}: no marker "${name}"`);
        return self.markers[name];
      };
    },
    pointerAt(time) {
      const point = pointers[Math.max(0, Math.min(pointers.length - 1, Math.floor(time * fps + 1e-6)))];
      return point && { ...point, shown: point.shown && options.cursor !== false };
    },
    describe: () => `${options.command}, ${size.width}×${size.height}`,
    dispose() {
      if (folder) claimed.delete(folder);
      folder = undefined;
    }
  };
  return self;
}
