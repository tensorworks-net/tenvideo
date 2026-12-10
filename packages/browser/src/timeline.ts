// The recording's timeline: frame N shows the page at exactly N/fps seconds of video time, however long it took
// to draw. One tick:
//   1. if input was sent, or the page's workers/fetches were busy, wait (in real time) for the page to settle;
//   2. advance every document's virtual clock by 1/fps (timers, animation frames, CSS/Web Animations), moving
//      the drawn pointer to where the mouse is (the documents side by side, each given 1.5 s to answer);
//   3. if that frame's timers set off work in a worker or the network, wait for it to settle too;
//   4. capture the frame (through the camera) as a PNG, into the frame store.
// Time never moves while the recorder waits, so waiting only makes recordings slower, never different.
import { TenvideoError, pngSize, type FrameStoreWriter, type Logger, type Rect, type Size } from '@tensorworks-net/tenvideo';
import type { CDPSession, Page } from 'playwright';
import type { Camera } from './camera.ts';
import { capture } from './capture.ts';
import { settle } from './chromium.ts';
import type { Input } from './input.ts';

// (a frame that is still loading, or never will, has no page to run in yet, and Playwright would wait for it for
// ever: each frame gets this long, and one that doesn't answer is left until the next tick)
const frameAnswer = 1500;
const within = <T>(work: Promise<T>, ms = frameAnswer) =>
  Promise.race([work.catch(() => undefined), new Promise<undefined>(resolve => setTimeout(() => resolve(undefined), ms))]);

// What is kept about each frame, beside its picture
export interface FrameRecord {
  frame: number;
  pageTime: number;        // the page's virtual performance.now(), ms
  cursor: [number, number];
  zoom: number;
  animations: number;      // animations the frame moved on
  waitedMs: number;        // real time spent letting the page settle before this frame
  shown?: boolean;         // the pointer is drawn (a finger only while it touches)
  view?: Rect;             // the part of the page shown, in CSS px, when the camera is zoomed in
  field?: Rect;            // the text field being typed in, while it is
}

// Something the scene did that a viewer would hear: a mouse button going down, a key
export interface InputMoment { type: 'click' | 'key'; time: number; x: number; y: number; key?: string }

// How long the page must be quiet before a frame is taken, in real milliseconds
export interface SettleOptions { quiet: number; afterInput: number; max: number }

export interface TimelineOptions { fps: number; maxFrames: number; output: Size; label: string; settle?: Partial<SettleOptions>; log: Logger; signal: AbortSignal }

export class Timeline {
  readonly page: Page;
  readonly cdp: CDPSession;
  readonly camera: Camera;
  readonly input: Input;
  readonly writer: FrameStoreWriter;
  readonly fps: number;
  readonly dt: number;                          // ms a frame
  readonly records: FrameRecord[] = [];
  readonly markers: Record<string, number> = {};
  readonly moments: InputMoment[] = [];
  pixels: Size = { width: 0, height: 0 };       // of the frames as captured
  private readonly options: TimelineOptions;
  private pageTime = 0;
  private activity = -1;
  private began = 0;
  // the text field being typed in (set by the director while it types), kept with each frame for the checks
  field?: Rect;

  constructor(page: Page, cdp: CDPSession, camera: Camera, input: Input, writer: FrameStoreWriter, options: TimelineOptions) {
    this.page = page;
    this.cdp = cdp;
    this.camera = camera;
    this.input = input;
    this.writer = writer;
    this.options = options;
    this.fps = options.fps;
    this.dt = 1000 / options.fps;
  }

  get frame() { return this.records.length; }
  // the page's virtual clock, ms
  get now() { return this.pageTime; }
  // seconds of video recorded so far
  get time() { return this.frame / this.fps; }
  get elapsed() { return (Date.now() - this.began) / 1000; }
  // how many frames `seconds` of video is
  frames(seconds: number) { return Math.max(0, Math.round(seconds * this.fps)); }

  // stops the page's clock: from here it moves only a frame at a time
  async start() {
    await Promise.all(this.page.frames().filter(frame => frame !== this.page.mainFrame()).map(frame => within(frame.evaluate(() => window.__rec?.freeze()))));
    this.pageTime = await this.page.evaluate(() => window.__rec!.freeze());
    this.began = Date.now();
  }

  private async quiet(heavy: boolean) {
    const { quiet = 50, afterInput = 220, max = 6000 } = this.options.settle ?? {};
    return settle(this.page, { minMs: heavy ? 40 : 0, quietMs: heavy ? afterInput : quiet, maxMs: max });
  }

  async tick() {
    this.options.signal.throwIfAborted();
    if (this.frame >= this.options.maxFrames) throw new TenvideoError(`${this.options.label}: the recording is longer than ${(this.options.maxFrames / this.fps).toFixed(0)} s (raise \`maxDuration\` if it is meant to be)`);
    let waitedMs = 0;
    // 1. what the last input set off
    const status = await this.page.evaluate(() => window.__rec!.status());
    if (this.input.dirty || status.activity !== this.activity || status.pending > 0) waitedMs += await this.quiet(this.input.heavy);
    this.input.dirty = this.input.heavy = false;
    // 2. one frame of time, in every document
    const main = this.page.mainFrame();
    await Promise.all(this.page.frames().filter(frame => frame !== main).map(frame => within(frame.evaluate(dt => window.__rec?.advance(dt), this.dt))));
    const result = await main.evaluate(([dt, cursor]) => window.__rec!.advance(dt, cursor), [this.dt, this.input.cursor()] as const);
    this.input.observe(result.inputStamp);
    this.pageTime = result.now;
    // 3. what this frame's timers set off
    if (result.activity !== status.activity || result.pending > 0) {
      waitedMs += await this.quiet(false);
      // (the caret's blink runs on real time: after a wait, shown again just before the frame)
      await main.evaluate(() => window.__rec!.caret());
    }
    this.activity = (await this.page.evaluate(() => window.__rec!.status())).activity;
    // 4. the frame
    const clip = this.camera.clip(this.frame);
    const png = await capture(this.cdp, clip);
    if (this.frame === 0 || clip) {
      const { width, height } = pngSize(png), want = this.options.output;
      if (Math.abs(width - want.width) > 1 || Math.abs(height - want.height) > 1) throw new TenvideoError(`${this.options.label}: frame ${this.frame} is ${width}×${height}, not ${want.width}×${want.height}`);
      if (this.frame === 0) this.pixels = { width, height };
    }
    await this.writer.write(png);
    this.records.push({
      frame: this.frame, pageTime: result.now, cursor: [this.input.position.x, this.input.position.y],
      zoom: clip?.scale ?? 1, animations: result.animations, waitedMs, shown: this.input.shown,
      ...(clip ? { view: { x: clip.x, y: clip.y, width: clip.width, height: clip.height } } : {}),
      ...(this.field ? { field: this.field } : {})
    });
    if (this.frame % Math.max(1, Math.round(this.fps / 4)) === 0) this.options.log.progress(`recording ${this.options.label} (frames)`, this.frame);
  }

  // notes a click or a keystroke at this moment (it shows in the next frame)
  note(type: InputMoment['type'], key?: string) {
    this.moments.push({ type, time: this.time, x: this.input.position.x, y: this.input.position.y, ...(key === undefined ? {} : { key }) });
  }

  // `seconds` of video with nothing sent to the page
  async hold(seconds: number) { for (let n = this.frames(seconds); n > 0; n--) await this.tick(); }
}
