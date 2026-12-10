// A recording of a real web page, as a source.
//
// A page cannot be asked for "the frame at 3.2 seconds": it has to be driven there, click by click. So a browser
// source records itself once, before the first frame of the render, into a frame store: Chromium is launched,
// the page's clock is stopped, the scene's `play` is run with every frame captured as it goes, and the lossless
// frames are kept in the cache. From then on the recording is footage, and the compositor can place it, time it,
// mask it and filter it like anything else.
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import {
  TenvideoError, frames, FrameStoreWriter, readStore, toSize, type FramesSource, type PrepareContext, type Size, type SizeLike,
  type Source, type StoreMeta, type Vec2
} from '@tensorworks-net/tenvideo';
import type { BrowserContext, Page } from 'playwright';
import { Camera } from './camera.ts';
import { launch, ready, type Hinting } from './chromium.ts';
import { Demo } from './director.ts';
import { Input } from './input.ts';
import { Timeline, type FrameRecord, type InputMoment, type SettleOptions } from './timeline.ts';
import { checkRecording, type RecordingData } from './verify.ts';

// a large phone's page: 432×768 CSS px (9:16). At 5× that is vertical 4K, 2160×3840.
export const phoneViewport: Size = { width: 432, height: 768 };
export const desktopViewport: Size = { width: 1920, height: 1080 };

// What `prepare` is given: the page, before anything is recorded
export interface Stage<Env> {
  readonly page: Page;
  readonly context: BrowserContext;
  readonly env: Env;
  // goes to a URL and waits until the page has loaded, its fonts and images are decoded, and it is quiet
  open(url: string): Promise<void>;
  // that same wait, after doing something to the page
  ready(): Promise<void>;
}

export interface BrowserOptions<Env = undefined> {
  name: string;                        // names the recording in logs and in the cache: each in a film needs its own
  url?: string;                        // opened before `prepare`
  device?: 'desktop' | 'phone';        // a phone: touch events, a finger for a pointer, 432×768 unless `viewport` says otherwise
  viewport?: SizeLike;                 // the page's size in CSS pixels, which is also the source's size in units. Default 1920×1080
  pixelRatio?: number;                 // device pixels per CSS pixel. Default: the render's scale, so a CSS pixel is a unit
  colorScheme?: 'light' | 'dark';
  locale?: string;                     // Default en-US
  timezone?: string;                   // Default America/New_York
  hide?: string[];                     // selectors kept out of the picture (visibility: hidden)
  pointer?: Vec2;                      // where the pointer starts, as fractions of the page. Default [0.62, 0.58]
  maxDuration?: number;                // a recording longer than this stops with an error. Default 120 s
  settle?: Partial<SettleOptions>;     // how long the page must be quiet before each frame, real ms
  fonts?: string;                      // a folder of extra fonts for the browser
  hinting?: Hinting;                   // Default none
  headlessShell?: boolean;             // Playwright's chromium-headless-shell instead of the full build
  // Recordings are made again on every render unless `--reuse` is passed. With `cache: true`, one already in the
  // cache is used whenever these options and the text of `prepare` and `play` are unchanged; bump `version` when
  // something else the recording shows has changed (the app itself, a helper the scene calls).
  cache?: boolean;
  version?: string | number;
  strict?: boolean;                    // a recording that fails its checks stops the render (default: it warns)

  // Starts whatever the page needs (a server, a seeded database) and returns what the scene wants to know about
  // it. `teardown` is given the same value when the recording is over, however it ended.
  setup?(context: PrepareContext): Env | Promise<Env>;
  teardown?(env: Env): void | Promise<void>;
  // Gets the page to its first frame, in real time, off camera: sign in, navigate, scroll into place.
  prepare?(stage: Stage<Env>): void | Promise<void>;
  // What happens on camera. Every action is frames on the timeline.
  play(demo: Demo<Env>): void | Promise<void>;
}

export interface BrowserSource extends Source {
  readonly size: Size;
  // the time (seconds into the recording) of a `demo.mark(name)`, for timing other layers: usable before the
  // recording exists, as a layer's `start`
  marker(name: string): () => number;
  // where the pointer is in the picture at `time` seconds, in the source's units (the page's CSS pixels, moved and
  // scaled with the camera when it is zoomed in): for placing other layers at it
  pointerAt(time: number): { x: number; y: number; shown: boolean } | undefined;
  // every click and keystroke of the recording and when it happened, once it has been prepared (empty before):
  // for sound effects, or anything else that should happen with them
  readonly moments: readonly InputMoment[];
  // the frame store it was recorded into, once prepared
  store?: { dir: string; meta: StoreMeta };
}

const slug = (name: string) => name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'recording';
// The recordings prepared and not yet disposed of, by the folder they are kept in. A recording's folder comes from
// its name: two of the same name in one film would record over each other, and one would show the other's frames.
const claimed = new Map<string, BrowserSource>();

export function browser<Env = undefined>(options: BrowserOptions<Env>): BrowserSource {
  const touch = options.device === 'phone';
  const viewport = options.viewport ? toSize(options.viewport) : touch ? phoneViewport : desktopViewport;
  let footage: FramesSource | undefined, records: FrameRecord[] = [], moments: InputMoment[] = [], fps = 60, folder: string | undefined;

  const self: BrowserSource = {
    kind: 'browser', name: options.name, flat: true,
    size: viewport,
    get moments() { return moments; },

    async prepare(context: PrepareContext) {
      fps = context.fps;
      const pixelRatio = options.pixelRatio ?? context.scale;
      const pixels = { width: Math.round(viewport.width * pixelRatio), height: Math.round(viewport.height * pixelRatio) };
      const dir = join(context.cacheDir, 'browser', `${slug(options.name)}_${pixels.width}x${pixels.height}_${fps}fps`);
      const other = claimed.get(dir);
      if (other && other !== self) throw new TenvideoError(`two recordings are called "${options.name}"${other.name !== options.name ? ` and "${other.name}"` : ''}: they would be kept in the same folder of the cache (${dir}) and record over each other. Give each its own \`name\``);
      claimed.set(dir, self);
      folder = dir;
      // (what the frames were made from: the same key means the same recording, as far as the options can tell)
      const key = createHash('sha1').update(JSON.stringify({
        ...options, setup: undefined, teardown: undefined, viewport, pixelRatio, fps, prepare: options.prepare?.toString(), play: options.play.toString()
      })).digest('hex');
      let meta = readStore(dir);
      if (meta && (context.reuse || (options.cache && meta.key === key))) {
        context.log.info(`Using the recording of ${options.name} from the cache (${meta.frames} frames)`);
      } else {
        meta = await record(options, context, { dir, key, viewport, pixelRatio, pixels, touch });
      }
      records = ((meta.data as Partial<RecordingData> | undefined)?.records ?? []) as FrameRecord[];
      moments = (meta.data as Partial<RecordingData> | undefined)?.moments ?? [];
      self.store = { dir, meta };
      footage = frames(dir, { name: options.name, size: viewport });
      await context.prepare(footage);
      self.duration = footage.duration;
      self.markers = footage.markers ?? {};
    },

    draw(ctx, frame) { return footage?.draw(ctx, frame); },
    describe: () => `${viewport.width}×${viewport.height}${touch ? ' phone' : ''}${footage?.duration ? `, ${footage.duration.toFixed(2)}s` : ''}`,
    dispose() {
      if (folder && claimed.get(folder) === self) claimed.delete(folder);
      folder = undefined;
      return footage?.dispose?.();
    },

    marker(name) {
      return () => {
        const at = self.markers?.[name];
        if (at === undefined) throw new TenvideoError(`the recording ${options.name} has no marker "${name}"${self.markers ? ` (it has: ${Object.keys(self.markers).join(', ') || 'none'})` : ': it has not been recorded yet'}`);
        return at;
      };
    },
    pointerAt(time) {
      const record = records[Math.min(records.length - 1, Math.max(0, Math.floor(time * fps + 1e-6)))];
      if (!record) return undefined;
      const [x, y] = record.cursor, view = record.view;
      return { x: view ? (x - view.x) * record.zoom : x, y: view ? (y - view.y) * record.zoom : y, shown: record.shown !== false };
    }
  };
  return self;
}

interface Take { dir: string; key: string; viewport: Size; pixelRatio: number; pixels: Size; touch: boolean }

async function record<Env>(options: BrowserOptions<Env>, context: PrepareContext, take: Take): Promise<StoreMeta> {
  const { log } = context, { viewport, touch } = take;
  log.info(`Recording ${options.name}: ${viewport.width}×${viewport.height} CSS px at ${+take.pixelRatio.toFixed(3)}× (${take.pixels.width}×${take.pixels.height}), ${context.fps} fps`);
  const env = (await options.setup?.(context)) as Env;
  try {
    const session = await launch({
      viewport, pixelRatio: take.pixelRatio, touch, colorScheme: options.colorScheme, locale: options.locale, timezone: options.timezone,
      hinting: options.hinting, headlessShell: options.headlessShell, fonts: options.fonts, scratchDir: join(context.cacheDir, 'browser')
    });
    try {
      const { page, cdp } = session;
      // ---- before the recording: real time ----
      const wait = async () => { const loading = await ready(page); if (loading) log.warn(`${options.name}: ${loading}`); };
      const hide = async () => { if (options.hide?.length) await page.addStyleTag({ content: `${options.hide.join(', ')} { visibility: hidden !important; }` }); };
      const stage: Stage<Env> = { page, context: session.context, env, open: async url => { await page.goto(url); await wait(); }, ready: wait };
      if (options.url) await stage.open(options.url);
      await options.prepare?.(stage);
      await hide();
      await wait();

      // ---- the recording: virtual time ----
      const camera = new Camera(viewport);
      const writer = new FrameStoreWriter(take.dir, { fps: context.fps, key: take.key });
      let timeline: Timeline | undefined;
      let meta: StoreMeta, data: RecordingData;
      // (a recording that fails part way leaves no half-made store behind; one made earlier stays as it was)
      try {
        const input = new Input(cdp, page, () => timeline!.now, { touch });
        timeline = new Timeline(page, cdp, camera, input, writer, {
          fps: context.fps, output: take.pixels, label: options.name, settle: options.settle, log, signal: context.signal,
          maxFrames: Math.round((options.maxDuration ?? 120) * context.fps)
        });
        await timeline.start();
        const [px, py] = options.pointer ?? [0.62, 0.58];
        await input.start({ x: viewport.width * px, y: viewport.height * py });
        await options.play(new Demo(page, env, timeline, input, camera, log));
        if (!timeline.frame) throw new TenvideoError(`${options.name}: \`play\` recorded no frames (did it await its actions?)`);

        data = { records: timeline.records, viewport, seconds: timeline.elapsed, moments: timeline.moments };
        meta = await writer.finish({ ...timeline.pixels, size: viewport, markers: timeline.markers, data: data as unknown as Record<string, unknown> });
      } catch (error) {
        writer.abort();
        throw error;
      }
      const report = checkRecording(take.dir, data, context.fps, timeline.pixels.width);
      for (const line of report.lines) log.info(`  ${line}`);
      for (const problem of report.problems) log.warn(`${options.name}: ${problem}`);
      if (options.strict && report.problems.length) throw new TenvideoError(`the recording ${options.name} failed its checks: ${report.problems.join('; ')}`);
      return meta;
    } finally {
      await session.browser.close();
    }
  } finally {
    await options.teardown?.(env);
  }
}
