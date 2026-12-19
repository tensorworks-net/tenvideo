import { setTimeout as sleep } from 'node:timers/promises';
import { clamp, easeInOutCubic, reach, seeded, TenvideoError, type Ease, type Size, type Vec2 } from '@tensorworks-net/tenvideo';
import type { Display } from './display.ts';
import type { Screen } from './capture.ts';

export interface Point { x: number; y: number }
export interface Pointer extends Point { shown: boolean }
export interface InputMoment extends Point { type: 'click' | 'key'; time: number; key?: string; hold?: number }
type Ready<T extends unknown[] = []> = (...args: T) => boolean | Promise<boolean>;
export const defaultSettle = 0.06;
export interface MoveOptions { duration?: number; ease?: Ease; arc?: number; hover?: Ready<[point: Point]> }
export interface ClickOptions extends MoveOptions { before?: number; hold?: number; after?: number; button?: 1 | 2 | 3; ready?: Ready }
export interface TypeOptions { perChar?: number; jitter?: number; after?: number; ready?: Ready<[key: string, index: number]> }

const keyNames: Record<string, string> = {
  Enter: 'Return', Backspace: 'BackSpace', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right',
  PageUp: 'Page_Up', PageDown: 'Page_Down', Space: 'space', Meta: 'Super_L'
};

function seconds(n: number) {
  if (!Number.isFinite(n) || n < 0) throw new TenvideoError(`desktop(): expected a non-negative duration, got ${n}`);
  return n;
}

export class DesktopDemo {
  readonly fps: number;
  readonly home: string;
  readonly pixelRatio: number;
  readonly viewport: Size;
  readonly markers: Record<string, number> = Object.create(null);
  readonly moments: InputMoment[] = [];
  private readonly display: Display;
  private readonly screen: Pick<Screen, 'pixel'>;
  private readonly random = seeded(20261201);
  private readonly capture?: (pointer: Pointer) => Promise<void>;
  private position: Point = { x: 0, y: 0 };
  private shown = true;
  private frame = 0;
  private clock = 0;
  private readonly settleMs: number;
  private paintAt = 0;

  constructor(display: Display, screen: Pick<Screen, 'pixel'>, viewport: Size, fps: number, pixelRatio: number,
    capture?: (pointer: Pointer) => Promise<void>, settle = defaultSettle) {
    this.display = display;
    this.screen = screen;
    this.home = display.home;
    this.viewport = viewport;
    this.fps = fps;
    this.pixelRatio = pixelRatio;
    this.capture = capture;
    this.settleMs = seconds(settle) * 1000;
  }

  get time() { return this.frame / this.fps; }
  get pointer() { return { ...this.position }; }
  showPointer(visible = true) { this.shown = visible; }
  mark(name: string) { this.markers[name] = this.time; }

  private xy(point: Point | Vec2): Point {
    const { x, y } = 'x' in point ? point : { x: point[0], y: point[1] };
    if (!(x >= 0 && x < this.viewport.width && y >= 0 && y < this.viewport.height)) {
      throw new TenvideoError(`desktop(): point (${x}, ${y}) is outside the viewport`);
    }
    return { x: Math.floor(x), y: Math.floor(y) };
  }

  pixel(point: Point | Vec2) {
    const { x, y } = this.xy(point);
    return this.screen.pixel(x * this.pixelRatio, y * this.pixelRatio);
  }

  // xdotool returning only means X received the event. Give the application
  // time to paint even if encoding the previous frame exhausted this tick.
  private async input(...args: string[]) {
    await this.display.input(...args);
    this.paintAt = performance.now() + this.settleMs;
  }

  // A slow UI can take several refreshes. Poll off the video clock, keeping the
  // input, its visible result and its sound cue on the same scripted frame.
  private async waitForPaint<T extends unknown[]>(ready: Ready<T> | undefined, ...args: T) {
    if (!ready) return;
    const deadline = performance.now() + 8000;
    while (!(await ready(...args))) {
      if (performance.now() >= deadline) throw new TenvideoError(`desktop(): input at ${this.time}s still waiting for paint after 8s`);
      await sleep(10, undefined, { signal: this.display.signal });
    }
  }

  private async tick() {
    this.display.signal.throwIfAborted();
    const dt = 1000 / this.fps;
    const now = performance.now();
    this.clock = Math.max(this.clock ? this.clock + dt : now + dt, now, this.paintAt);
    const delay = this.clock - performance.now();
    if (delay > 0) await sleep(delay, undefined, { signal: this.display.signal });
    await this.capture?.({ ...this.position, shown: this.shown });
    this.frame++;
  }

  private frames(duration: number) { return Math.round(seconds(duration) * this.fps); }

  async pause(duration: number) {
    if (!this.capture) return sleep(seconds(duration) * 1000, undefined, { signal: this.display.signal });
    for (let n = this.frames(duration); n > 0; n--) await this.tick();
  }

  async until(ready: () => boolean | Promise<boolean>, { timeout = 8, after = 0 } = {}) {
    for (let n = this.frames(timeout); !(await ready()); n--) {
      if (n === 0) throw new TenvideoError(`desktop(): condition still false after ${timeout}s`);
      await this.tick();
    }
    await this.pause(after);
  }

  async moveTo(target: Point | Vec2, { duration, ease = reach, arc = 0, hover }: MoveOptions = {}) {
    const to = this.xy(target), from = this.position;
    const dx = to.x - from.x, dy = to.y - from.y, distance = Math.hypot(dx, dy);
    const count = this.capture && distance ? this.frames(duration ?? clamp(0.26 + distance * 0.00055, 0.3, 1.1)) : 0;
    for (let i = 1; i <= Math.max(1, count); i++) {
      const t = i < count ? ease(i / count) : 1;
      const lift = Math.sin(Math.PI * t) * arc / (distance || 1);
      const x = clamp(Math.round(from.x + dx * t - dy * lift), 0, this.viewport.width - 1);
      const y = clamp(Math.round(from.y + dy * t + dx * lift), 0, this.viewport.height - 1);
      await this.input('mousemove', String(x * this.pixelRatio), String(y * this.pixelRatio));
      this.position = { x, y };
      await this.waitForPaint(hover, this.pointer);
      if (count) await this.tick();
    }
  }

  private async down(button: number, hold: number, dragTo?: () => Promise<void>) {
    await this.input('mousedown', String(button));
    const time = this.time, start = this.pointer;
    await this.pause(hold);
    await dragTo?.();
    await this.input('mouseup', String(button));
    this.moments.push({ type: 'click', ...start, time, hold: this.time - time });
  }

  async click(target: Point | Vec2, { before = 0.11, hold = 0.075, after = 0.35, button = 1, ready, ...move }: ClickOptions = {}) {
    await this.moveTo(target, move);
    await this.pause(before);
    await this.down(button, hold);
    await this.waitForPaint(ready);
    await this.pause(after);
  }

  async doubleClick(target: Point | Vec2, { before = 0.11, hold = 0.06, after = 0.35, button = 1, ready, ...move }: ClickOptions = {}) {
    await this.moveTo(target, move);
    await this.pause(before);
    await this.down(button, hold);
    await this.pause(0.09);
    await this.down(button, hold);
    await this.waitForPaint(ready);
    await this.pause(after);
  }

  async drag(from: Point | Vec2, to: Point | Vec2, { before = 0.14, hold = 0.09, after = 0.12, button = 1, ready, ...move }: ClickOptions = {}) {
    await this.moveTo(from);
    await this.pause(before);
    await this.down(button, hold, () => this.moveTo(to, { duration: 0.7, ease: easeInOutCubic, ...move }));
    await this.waitForPaint(ready);
    await this.pause(after);
  }

  // Signed wheel notches at the current pointer position. Positive is down, or right.
  async scroll(notches: number, { horizontal = false, duration = 0.5 } = {}) {
    if (!Number.isInteger(notches)) throw new TenvideoError('desktop(): scroll takes whole wheel notches');
    const button = String((horizontal ? 6 : 4) + (notches > 0 ? 1 : 0));
    const count = Math.abs(notches), frames = this.frames(duration);
    for (let i = 0; i < count; i++) {
      await this.input('click', '--delay', '0', button);
      await this.pause((Math.round((i + 1) * frames / count) - Math.round(i * frames / count)) / this.fps);
    }
  }

  async press(chord: string, { after = 0.25, ready }: { after?: number; ready?: Ready } = {}) {
    const keys = chord.split('+').map(key => Object.hasOwn(keyNames, key) ? keyNames[key] : key).join('+');
    await this.input('key', '--delay', '0', keys);
    this.moments.push({ type: 'key', ...this.pointer, key: chord, time: this.time });
    await this.waitForPaint(ready);
    await this.pause(after);
  }

  async type(text: string, { perChar = 0.07, jitter = 0.4, after = 0, ready }: TypeOptions = {}) {
    if (!(jitter >= 0 && jitter <= 1)) throw new TenvideoError('desktop(): jitter must be between 0 and 1');
    let index = 0;
    for (const key of text) {
      await this.input('type', '--delay', '0', '--', key);
      this.moments.push({ type: 'key', ...this.pointer, time: this.time, key });
      await this.waitForPaint(ready, key, index++);
      await this.pause(perChar * (1 - jitter + this.random() * jitter * 2) * (key === ' ' ? 1.5 : 1));
    }
    await this.pause(after);
  }
}
