// The scene API: what a recording does on camera, each action laid out on the timeline frame by frame. Durations
// are seconds of video and exact: a 0.65 s move is round(0.65 × fps) frames however long recording takes.
//
// Use these actions rather than Playwright's own click/fill/type: Playwright's wait in real time and send input
// without timestamps on the page's virtual clock. Locators are Playwright's.
import { easeInOutCubic, reach, seeded, type Ease, type Logger, type Rect } from '@tensorworks-net/tenvideo';
import type { Locator, Page } from 'playwright';
import { contains, type Camera } from './camera.ts';
import type { Input, Point } from './input.ts';
import type { Timeline } from './timeline.ts';

// what to point at: an element (its centre, or `at` as fractions of its box), or a point in CSS px
export type Target = Locator | Point;
export interface PointOptions { at?: [number, number] }
export interface MoveOptions extends PointOptions { duration?: number; ease?: Ease; arc?: number }
export interface ClickOptions extends MoveOptions { before?: number; hold?: number; after?: number }
export interface TypeOptions { perChar?: number; jitter?: number; after?: number; aside?: boolean }
export interface CameraOptions { zoom?: number; padding?: number; duration?: number; ease?: Ease; wait?: boolean }
export interface DragStop { to: Target; duration?: number; dwell?: number; until?: () => Promise<boolean>; timeout?: number }

export class Demo<Env = undefined> {
  readonly page: Page;
  // whatever the recording's `setup` returned (a server's address, ids, an account)
  readonly env: Env;
  readonly timeline: Timeline;
  private readonly input: Input;
  private readonly lens: Camera;
  private readonly log: Logger;
  private readonly random = seeded(20261201);
  // defaults a scene may change, in seconds
  // (a finger's tap is drawn a little longer than a click: it shows only while it touches)
  pace = { perChar: 0.07, jitter: 0.45, clickBefore: 0.11, clickHold: 0.075, clickAfter: 0.35 };

  constructor(page: Page, env: Env, timeline: Timeline, input: Input, camera: Camera, log: Logger) {
    this.page = page;
    this.env = env;
    this.timeline = timeline;
    this.input = input;
    this.lens = camera;
    this.log = log;
    if (input.touch) this.pace = { ...this.pace, clickHold: 0.12 };
  }

  get fps() { return this.timeline.fps; }
  // seconds of video recorded so far
  get time() { return this.timeline.time; }
  get pointer(): Point { return { ...this.input.position }; }
  locator(selector: string) { return this.page.locator(selector); }

  // ---- time ---------------------------------------------------------------------------------------------------
  async pause(seconds: number) { await this.timeline.hold(seconds); }

  // Names this moment, so a composition can time other layers by it (the recording's `marker('saved')`)
  mark(name: string) { this.timeline.markers[name] = this.timeline.time; }

  // frames until `ready()` holds (checked each frame, at most `timeout` seconds of video), then `after` more
  async until(ready: () => Promise<boolean>, { timeout = 8, after = 0 }: { timeout?: number; after?: number } = {}) {
    for (let n = this.timeline.frames(timeout); n > 0 && !(await ready()); n--) await this.timeline.tick();
    if (!(await ready())) throw new Error(`waited ${timeout} s of video for a condition that never held`);
    await this.timeline.hold(after);
  }
  async waitFor(locator: Locator, options?: { timeout?: number; after?: number }) { await this.until(() => locator.isVisible(), options); }

  // ---- the pointer ---------------------------------------------------------------------------------------------
  async point(target: Target, { at = [0.5, 0.5] }: PointOptions = {}): Promise<Point> {
    if (!('boundingBox' in target)) return target;
    const box = await target.boundingBox({ timeout: 2000 });
    if (!box) throw new Error(`nothing on screen to point at: ${target}`);
    return { x: box.x + box.width * at[0], y: box.y + box.height * at[1] };
  }
  async box(target: Locator): Promise<Rect> {
    const box = await target.boundingBox({ timeout: 2000 });
    if (!box) throw new Error(`nothing on screen: ${target}`);
    return box;
  }

  showPointer(visible = true) { this.input.visible = visible; }

  // Glides the pointer there along a slight arc, eased the way a hand reaches (fast, then a long settle). Its
  // length, unless given, grows with the distance (Fitts): 0.3 s to 1.1 s.
  // On a phone, a finger in the air isn't drawn: it takes the time a hand would to get there (0.18–0.48 s), then
  // is simply there; only a finger touching (a drag) is carried frame by frame.
  async moveTo(target: Target, { duration, ease = reach, arc, ...rest }: MoveOptions = {}) {
    const to = await this.point(target, rest);
    const from = this.input.position;
    const distance = Math.hypot(to.x - from.x, to.y - from.y);
    if (distance < 0.5) return;
    if (this.input.touch && !this.input.down) {
      await this.pause(duration ?? Math.min(0.48, 0.18 + distance * 0.0004));
      await this.input.move(to.x, to.y);
      return;
    }
    const frames = Math.max(2, this.timeline.frames(duration ?? Math.min(1.1, Math.max(0.3, 0.26 + distance * 0.00055))));
    // (bend to one side, a little, more for long moves)
    const bend = (arc ?? (this.random() < 0.5 ? -1 : 1) * Math.min(48, distance * 0.08));
    const nx = -(to.y - from.y) / distance, ny = (to.x - from.x) / distance;
    for (let i = 1; i <= frames; i++) {
      const t = ease(i / frames), lift = Math.sin(Math.PI * t) * bend;
      await this.input.move(from.x + (to.x - from.x) * t + nx * lift, from.y + (to.y - from.y) * t + ny * lift);
      await this.timeline.tick();
    }
  }

  async hover(target: Target, { dwell = 0.5, ...move }: MoveOptions & { dwell?: number } = {}) {
    await this.moveTo(target, move);
    await this.pause(dwell);
  }

  async click(target: Target, { before = this.pace.clickBefore, hold = this.pace.clickHold, after = this.pace.clickAfter, ...move }: ClickOptions = {}) {
    await this.moveTo(target, move);
    await this.pause(before);
    await this.input.press(1);
    this.timeline.note('click');
    await this.pause(hold);
    await this.input.release(1);
    await this.pause(after);
  }

  async doubleClick(target: Target, { before = this.pace.clickBefore, hold = 0.06, after = this.pace.clickAfter, gap = 0.09, ...move }: ClickOptions & { gap?: number } = {}) {
    await this.moveTo(target, move);
    await this.pause(before);
    await this.input.press(1); this.timeline.note('click'); await this.pause(hold); await this.input.release(1);
    await this.pause(gap);
    await this.input.press(2); this.timeline.note('click'); await this.pause(hold); await this.input.release(2);
    await this.pause(after);
  }

  // presses at `from`, holds `hold` seconds, carries to `to` (eased, `duration`), lets go. `html: true` for
  // draggable="true" elements. On a phone a long `hold` is a press-and-hold pick-up. `via`: places carried to on
  // the way, each held `dwell` seconds or `until` something shows (a list scrolling under an item held at its edge).
  async drag(from: Target, to: Target, { duration = 0.7, ease = easeInOutCubic, before = 0.14, after = 0.12, hold = 0.09, html = false, via = [], ...rest }: MoveOptions & { before?: number; after?: number; hold?: number; html?: boolean; via?: DragStop[] } = {}) {
    await this.moveTo(from, rest);
    if (html) await this.input.interceptDrags(true);
    await this.pause(before);
    await this.input.press(1, { hold: true });
    this.timeline.note('click');
    await this.pause(hold);
    for (const stop of via) {
      await this.moveTo(stop.to, { duration: stop.duration ?? 0.6, ease, arc: 0 });
      if (stop.until) await this.until(stop.until, { timeout: stop.timeout ?? 8 });
      await this.pause(stop.dwell ?? 0);
    }
    await this.moveTo(to, { duration, ease, arc: 0, at: rest.at });
    await this.pause(after);
    await this.input.release(1);
    if (html) await this.input.interceptDrags(false);
  }

  // Scrolls what is under the pointer (or `target`, pointed at first) by `by` CSS px, eased over `duration`. The
  // scroller's position is set each frame, in device pixels, so every frame shows exactly its share. (Chromium
  // applies a wheel event's scroll asynchronously, so wheel scrolling now and then lands a frame late.) With
  // `wheel: true`, real wheel events instead, one a frame, each waited on until its scroll has landed, for pages
  // that act on wheel events themselves.
  async scroll(by: number, { target, duration = 0.7, ease = easeInOutCubic, horizontal = false, wheel = false }: { target?: Target; duration?: number; ease?: Ease; horizontal?: boolean; wheel?: boolean } = {}) {
    if (target) await this.moveTo(target);
    const { x, y } = this.input.position;
    const scroller = await this.page.evaluateHandle(([x, y, horizontal]) => {
      for (let el = document.elementFromPoint(x, y); el; el = el.parentElement) {
        const style = getComputedStyle(el), overflow = horizontal ? style.overflowX : style.overflowY;
        const room = horizontal ? el.scrollWidth - el.clientWidth : el.scrollHeight - el.clientHeight;
        if (room > 0 && /auto|scroll|overlay/.test(overflow)) return el;
      }
      return document.scrollingElement ?? document.documentElement;
    }, [x, y, horizontal] as const);
    const read = () => scroller.evaluate((el, horizontal) => (horizontal ? el.scrollLeft : el.scrollTop), horizontal);
    const start = await read();
    const frames = Math.max(1, this.timeline.frames(duration));
    let done = 0;
    for (let i = 1; i <= frames; i++) {
      if (wheel) {
        const step = Math.round(by * ease(i / frames)) - done;
        done += step;
        if (step) {
          await this.input.wheel(horizontal ? step : 0, horizontal ? 0 : step);
          // (until the position stops changing: the wheel's scroll has landed)
          for (let last = NaN, tries = 0; tries < 40; tries++) {
            const now = await read();
            if (now === last) break;
            last = now;
            await new Promise(resolve => setTimeout(resolve, 15));
          }
        }
      } else {
        await scroller.evaluate((el, [to, horizontal]) => {
          const snapped = Math.round(to * devicePixelRatio) / devicePixelRatio;
          if (horizontal) el.scrollLeft = snapped; else el.scrollTop = snapped;
        }, [start + by * ease(i / frames), horizontal] as const);
      }
      await this.timeline.tick();
    }
    await scroller.dispose();
  }

  // ---- the keyboard --------------------------------------------------------------------------------------------
  // Out of the way of what is typed: if the pointer is over the focused field (or just beside it), it glides to
  // just below the field, so the text appears with nothing on top of it. Nothing happens if it's already clear.
  async stepAside({ duration = 0.42 }: { duration?: number } = {}) {
    if (this.input.touch) return;   // (a finger isn't drawn once lifted)
    const field = await this.page.evaluate(() => {
      const el = document.activeElement;
      if (!el || !el.matches('input, textarea, [contenteditable]:not([contenteditable="false"])')) return null;
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height, vw: innerWidth, vh: innerHeight };
    });
    if (!field) return;
    const { x, y } = this.input.position, margin = 18;
    if (x < field.x - margin || x > field.x + field.width + margin || y < field.y - margin || y > field.y + field.height + margin) return;
    await this.moveTo({ x: Math.min(field.vw - 24, x + 34), y: Math.min(field.vh - 12, field.y + field.height + 30) }, { duration, arc: 0 });
  }

  // Types into whatever has focus, a key at a time at a typist's uneven pace (the same every recording), the
  // pointer first moved off the field (stepAside) unless `aside: false`.
  // Whatever the camera does, the field stays wholly in the picture: measured before the first key and after
  // each one (a field grows as it wraps), and if it reaches past the edge of where the camera is headed, the
  // camera eases out or across just enough to take it in. (The recording's checks count any frame that still
  // cuts it off: a scene should frame the field to begin with, this is the safety net.)
  async type(text: string, { perChar = this.pace.perChar, jitter = this.pace.jitter, after = 0, aside = true }: TypeOptions = {}) {
    if (aside) await this.stepAside();
    await this.keepFieldInView();
    try {
      for (const char of text) {
        await this.input.typeChar(char);
        this.timeline.note('key', char);
        await this.keepFieldInView();
        const gap = perChar * (1 - jitter + this.random() * jitter * 2) * (char === ' ' ? 1.5 : 1);
        await this.timeline.hold(gap);
      }
    } finally {
      this.timeline.field = undefined;
    }
    await this.pause(after);
  }

  // the focused text field's box (in the page itself, not inside a frame), or undefined
  private async focusedField(): Promise<Rect | undefined> {
    const box = await this.page.evaluate(() => {
      const el = document.activeElement;
      if (!el || !el.matches('input, textarea, [contenteditable]:not([contenteditable="false"])')) return null;
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    });
    return box ?? undefined;
  }

  private async keepFieldInView() {
    const field = await this.focusedField();
    this.timeline.field = field;
    const shot = this.lens.target;
    if (!field || shot.zoom <= 1 + 1e-4 || contains(this.lens.view(shot), field, 0.5)) return;
    const next = this.lens.including(shot, field, 12);
    this.log.info(`  camera: the field typed in (${fmt(field)}) reached out of the shot at ${shot.zoom.toFixed(2)}×; eased to ${next.zoom.toFixed(2)}×`);
    this.lens.move(this.timeline.frame, next, this.timeline.frames(0.45));
  }

  // a key or a chord: 'Enter', 'Escape', 'Control+a', 'Meta+Shift+z'
  async press(chord: string, { after = 0.25 }: { after?: number } = {}) {
    await this.input.key(chord);
    this.timeline.note('key', chord);
    await this.pause(after);
  }

  // frames until nothing animates the element's box (its own animations or an ancestor's, ones that end), at most
  // `timeout` seconds
  async settled(locator: Locator, { timeout = 1 }: { timeout?: number } = {}) {
    const moving = () => locator.evaluate(el => {
      for (let node: Element | null = el; node; node = node.parentElement)
        if (node.getAnimations().some(a => a.playState === 'running' && a.effect?.getComputedTiming().endTime !== Infinity)) return true;
      return false;
    }).catch(() => false);
    for (let n = this.timeline.frames(timeout); n > 0 && (await moving()); n--) await this.timeline.tick();
  }

  // ---- the camera ----------------------------------------------------------------------------------------------
  // The camera zooms by having Chromium draw the region at a higher scale: a 2× zoom is still full-resolution
  // pixels. (To move or scale the whole recording inside a composition, animate its layer instead.)
  readonly camera = {
    // eases the view onto `target` (framed with `padding`, or at `zoom`), over `duration`; returns at once unless
    // `wait` (an element is measured once it has finished arriving: a dialog scaling in is smaller than it will be)
    // `zoom` is a most: the camera never comes so close that it cuts into the target and its padding
    zoomTo: async (target: Target | Rect, { zoom, padding, duration = 0.9, ease = easeInOutCubic, wait = false }: CameraOptions = {}) => {
      if ('boundingBox' in target) await this.settled(target);
      const rect = 'boundingBox' in target ? await this.box(target) : 'width' in target ? target : { ...target, width: 0, height: 0 };
      const shot = this.lens.framing(rect, { zoom, padding });
      if (zoom && shot.zoom < zoom - 0.005) this.log.info(`  camera: ${fmt(rect)} framed at ${shot.zoom.toFixed(2)}×, not ${zoom}×, to keep it all in`);
      this.lens.move(this.timeline.frame, shot, this.timeline.frames(duration), ease);
      if (wait) await this.pause(duration);
    },
    // back to the whole page
    reset: async ({ duration = 0.9, ease = easeInOutCubic, wait = false }: CameraOptions = {}) => {
      this.lens.move(this.timeline.frame, { cx: this.lens.viewport.width / 2, cy: this.lens.viewport.height / 2, zoom: 1 }, this.timeline.frames(duration), ease);
      if (wait) await this.pause(duration);
    }
  };
}

const fmt = (r: Rect) => `${Math.round(r.width)}×${Math.round(r.height)} at ${Math.round(r.x)},${Math.round(r.y)}`;
