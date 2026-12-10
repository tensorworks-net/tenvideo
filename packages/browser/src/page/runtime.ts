// The recorder's runtime inside the page, installed in every document before any of the page's own scripts run
// (context.addInitScript). It runs in the page, so it is serialized with Function.prototype.toString: it must
// not refer to anything outside itself.
//
// Two modes:
//  - live (from load until the recording begins): the page's clock is the real one, timers fire on time.
//  - frame (the recording): time moves only when the recorder calls advance(ms). Each advance fires the timers
//    due in that slice in order, then the animation frame callbacks once with the frame's time, then idle
//    callbacks, then sets every CSS / Web Animation to the same time, so the frame captured after it shows the
//    page exactly `ms` after the one before.
//
// What it virtualizes: setTimeout/setInterval (and clears), requestAnimationFrame, requestIdleCallback,
// performance.now, Date, CSS animations and transitions and Web Animations (element.animate), and smooth
// scrolling (scrollTo/scrollBy/scrollIntoView with behavior 'smooth' glide on the virtual clock instead).
// What it cannot: anything in a Worker, the network, media playback, canvas work driven by worker timers. For
// those the recorder waits in real time for the page to go quiet (status()).

export interface CursorState { x: number; y: number; down: boolean; press: boolean; visible: boolean; touch?: boolean }
export interface AdvanceResult { now: number; animations: number; activity: number; pending: number; inputStamp: number; timers: number }
export interface RuntimeStatus { now: number; frameMode: boolean; activity: number; pending: number; images: number; fonts: string; timers: number; inputStamp: number }
export interface RecorderRuntime {
  freeze(): number;
  advance(ms: number, cursor?: CursorState | null): Promise<AdvanceResult>;
  status(): RuntimeStatus;
  caret(): void;           // shows the focused field's caret again (it never blinks)
}
declare global {
  interface Window { __rec?: RecorderRuntime; __recCursor?: { update(state: CursorState): void } }
}

export function installRuntime(): void {
  const w = window as any;
  if (w.__rec) return;
  const native = {
    setTimeout: w.setTimeout.bind(w) as typeof setTimeout,
    clearTimeout: w.clearTimeout.bind(w) as typeof clearTimeout,
    requestAnimationFrame: w.requestAnimationFrame.bind(w) as typeof requestAnimationFrame,
    now: performance.now.bind(performance),
    Date: w.Date as DateConstructor
  };
  const dateOrigin = native.Date.now() - native.now();
  let frameMode = false;
  let vnow = 0;
  const now = () => (frameMode ? vnow : native.now());

  // an error thrown by a page callback is reported as the browser would (window 'error'), not swallowed
  const report = (error: unknown) => queueMicrotask(() => { throw error; });
  // a real task boundary (microtasks drain, the page's own messages get in), much quicker than setTimeout(0)
  const channel = new MessageChannel();
  const waiting: Array<() => void> = [];
  channel.port1.onmessage = () => waiting.shift()?.();
  const yieldTask = () => new Promise<void>(resolve => { waiting.push(resolve); channel.port2.postMessage(null); });

  // ---- timers -----------------------------------------------------------------------------------------------
  type Timer = { id: number; due: number; fn: Function | string; args: unknown[]; interval: number | null; nesting: number; seq: number };
  const timers = new Map<number, Timer>();
  let nextId = 1, seq = 0, nesting = 0;
  let pumpHandle: ReturnType<typeof setTimeout> | undefined, pumpAt = Infinity;

  function run(timer: Timer) {
    if (timer.interval === null) timers.delete(timer.id);
    else { timer.due = frameMode ? timer.due + timer.interval : Math.max(timer.due + timer.interval, native.now()); timer.seq = seq++; }
    const outer = nesting;
    nesting = timer.nesting + 1;
    try {
      if (typeof timer.fn === 'function') timer.fn.apply(w, timer.args);
      else (0, eval)(timer.fn);
    } catch (error) { report(error); } finally { nesting = outer; }
  }
  function add(fn: Function | string, delay: unknown, args: unknown[], repeat: boolean) {
    const id = nextId++;
    let ms = Number(delay) || 0;
    if (ms < 0) ms = 0;
    if (nesting >= 5 && ms < 4) ms = 4;
    timers.set(id, { id, due: now() + ms, fn, args, interval: repeat ? Math.max(ms, 4) : null, nesting, seq: seq++ });
    pump();
    return id;
  }
  const earliest = (limit: number) => {
    let next: Timer | undefined;
    for (const timer of timers.values()) if (timer.due <= limit && (!next || timer.due < next.due || (timer.due === next.due && timer.seq < next.seq))) next = timer;
    return next;
  };
  // live mode: one native timeout for the earliest due timer
  function pump() {
    if (frameMode) return;
    let min = Infinity;
    for (const timer of timers.values()) if (timer.due < min) min = timer.due;
    if (min === Infinity || (pumpHandle !== undefined && pumpAt <= min)) return;
    if (pumpHandle !== undefined) native.clearTimeout(pumpHandle);
    pumpAt = min;
    pumpHandle = native.setTimeout(() => {
      pumpHandle = undefined; pumpAt = Infinity;
      if (frameMode) return;
      const limit = native.now();
      for (let guard = 0, timer; guard < 1000 && (timer = earliest(limit)); guard++) run(timer);
      pump();
    }, Math.max(0, min - native.now()));
  }
  w.setTimeout = (fn: Function | string, delay?: number, ...args: unknown[]) => add(fn, delay, args, false);
  w.setInterval = (fn: Function | string, delay?: number, ...args: unknown[]) => add(fn, delay, args, true);
  w.clearTimeout = w.clearInterval = (id?: number) => { timers.delete(Number(id)); };

  // ---- animation frames and idle callbacks -------------------------------------------------------------------
  const frames = new Map<number, FrameRequestCallback>();
  const idles = new Map<number, IdleRequestCallback>();
  let nativeFrame = false, nativeIdle = false;
  const runFrames = (time: number) => {
    const callbacks = [...frames.values()];
    frames.clear();
    for (const callback of callbacks) try { callback(time); } catch (error) { report(error); }
  };
  const runIdles = () => {
    const callbacks = [...idles.values()];
    idles.clear();
    for (const callback of callbacks) try { callback({ didTimeout: false, timeRemaining: () => 8 }); } catch (error) { report(error); }
    return callbacks.length;
  };
  w.requestAnimationFrame = (callback: FrameRequestCallback) => {
    const id = nextId++;
    frames.set(id, callback);
    if (!frameMode && !nativeFrame) { nativeFrame = true; native.requestAnimationFrame(() => { nativeFrame = false; if (!frameMode) runFrames(native.now()); }); }
    return id;
  };
  w.cancelAnimationFrame = (id: number) => { frames.delete(id); };
  w.requestIdleCallback = (callback: IdleRequestCallback) => {
    const id = nextId++;
    idles.set(id, callback);
    if (!frameMode && !nativeIdle) { nativeIdle = true; native.setTimeout(() => { nativeIdle = false; if (!frameMode) runIdles(); }, 1); }
    return id;
  };
  w.cancelIdleCallback = (id: number) => { idles.delete(id); };

  // ---- clocks ---------------------------------------------------------------------------------------------------
  Object.defineProperty(performance, 'now', { configurable: true, writable: true, value: () => now() });
  const NativeDate = native.Date;
  const VirtualDate = function (this: unknown, ...args: unknown[]) {
    if (!new.target) return new NativeDate(dateOrigin + now()).toString();
    return args.length ? new (NativeDate as any)(...args) : new NativeDate(dateOrigin + now());
  } as unknown as DateConstructor & { prototype: Date };
  (VirtualDate as any).prototype = NativeDate.prototype;
  VirtualDate.now = () => Math.floor(dateOrigin + now());
  VirtualDate.parse = NativeDate.parse;
  VirtualDate.UTC = NativeDate.UTC;
  w.Date = VirtualDate;

  // ---- animations ----------------------------------------------------------------------------------------------
  // Each animation is paused and its time set from the virtual clock: base + (now - start) * rate. One the page
  // pauses stays paused; one it plays, seeks or reverses is anchored again where it is.
  type Anchor = { start: number; base: number };
  const anchors = new WeakMap<Animation, Anchor>();
  const held = new WeakSet<Animation>();
  const done = new WeakSet<Animation>();
  // paused by CSS (animation-play-state) when last seen, and where: resumed from there
  const parked = new WeakMap<Animation, number>();
  const proto = Animation.prototype;
  const original = {
    pause: proto.pause, play: proto.play, finish: proto.finish, reverse: proto.reverse, updatePlaybackRate: proto.updatePlaybackRate,
    currentTime: Object.getOwnPropertyDescriptor(proto, 'currentTime')!, animate: Element.prototype.animate
  };
  const time = (animation: Animation) => Number(original.currentTime.get!.call(animation)) || 0;
  const reanchor = (animation: Animation) => { done.delete(animation); if (frameMode) anchors.set(animation, { start: vnow, base: time(animation) }); else anchors.delete(animation); };
  proto.pause = function (this: Animation) { held.add(this); anchors.delete(this); return original.pause.call(this); };
  proto.play = function (this: Animation) { held.delete(this); const result = original.play.call(this); reanchor(this); return result; };
  proto.reverse = function (this: Animation) { held.delete(this); const result = original.reverse.call(this); reanchor(this); return result; };
  proto.updatePlaybackRate = function (this: Animation, rate: number) { const result = original.updatePlaybackRate.call(this, rate); reanchor(this); return result; };
  Object.defineProperty(proto, 'currentTime', {
    configurable: true, enumerable: original.currentTime.enumerable,
    get(this: Animation) { return original.currentTime.get!.call(this); },
    set(this: Animation, value: CSSNumberish | null) { original.currentTime.set!.call(this, value); if (value !== null) reanchor(this); }
  });
  Element.prototype.animate = function (this: Element, ...args: Parameters<Element['animate']>) {
    const animation = original.animate.apply(this, args);
    if (frameMode) anchors.set(animation, { start: vnow, base: 0 });
    return animation;
  };
  let firstSeek = true;
  function seek(at: number) {
    let moved = 0;
    for (const animation of document.getAnimations()) {
      if (held.has(animation) || done.has(animation)) continue;
      let anchor = anchors.get(animation);
      if (!anchor) {
        // (running when the recording began: kept where it was; begun since: from its start)
        if (animation.playState === 'paused') parked.set(animation, time(animation));
        if (animation.playState !== 'running') continue;
        anchor = { start: at, base: parked.get(animation) ?? (firstSeek ? time(animation) : 0) };
        parked.delete(animation);
        anchors.set(animation, anchor);
      }
      if (animation.playState === 'running') original.pause.call(animation);
      const rate = animation.playbackRate;
      const t = anchor.base + (at - anchor.start) * rate;
      const end = Number(animation.effect?.getComputedTiming().endTime);
      if ((rate > 0 && Number.isFinite(end) && t >= end) || (rate < 0 && t <= 0)) {
        done.add(animation);
        anchors.delete(animation);
        original.finish.call(animation);
        continue;
      }
      original.currentTime.set!.call(animation, t);
      moved++;
    }
    firstSeek = false;
    return moved;
  }

  // ---- smooth scrolling on the virtual clock --------------------------------------------------------------------
  type Scroller = Element | Window;
  const scrolling = {
    elTo: Element.prototype.scrollTo, elBy: Element.prototype.scrollBy, intoView: Element.prototype.scrollIntoView,
    winTo: w.scrollTo.bind(w) as Window['scrollTo']
  };
  const position = (s: Scroller): [number, number] => (s === w ? [w.scrollX, w.scrollY] : [(s as Element).scrollLeft, (s as Element).scrollTop]);
  const limit = (s: Scroller): [number, number] => {
    const el = s === w ? document.scrollingElement ?? document.documentElement : (s as Element);
    return [Math.max(0, el.scrollWidth - el.clientWidth), Math.max(0, el.scrollHeight - el.clientHeight)];
  };
  const place = (s: Scroller, x: number, y: number) => {
    const options = { left: x, top: y, behavior: 'instant' as ScrollBehavior };
    if (s === w) scrolling.winTo(options); else (scrolling.elTo as (this: Element, o: ScrollToOptions) => void).call(s as Element, options);
  };
  const glides = new Map<Scroller, object>();
  function glide(s: Scroller, to: [number, number]) {
    const [mx, my] = limit(s);
    const target: [number, number] = [Math.min(mx, Math.max(0, to[0])), Math.min(my, Math.max(0, to[1]))];
    const from = position(s);
    const distance = Math.hypot(target[0] - from[0], target[1] - from[1]);
    if (distance < 1) { place(s, ...target); return; }
    const ms = Math.min(700, 240 + Math.sqrt(distance) * 12), begun = now(), token = {};
    glides.set(s, token);
    const step = () => {
      if (glides.get(s) !== token) return;
      const p = Math.min(1, (now() - begun) / ms), e = p < 0.5 ? 4 * p * p * p : 1 - (-2 * p + 2) ** 3 / 2;
      place(s, from[0] + (target[0] - from[0]) * e, from[1] + (target[1] - from[1]) * e);
      if (p < 1) w.requestAnimationFrame(step); else glides.delete(s);
    };
    w.requestAnimationFrame(step);
  }
  const smooth = (options: unknown): options is ScrollToOptions => !!options && typeof options === 'object' && (options as ScrollToOptions).behavior === 'smooth';
  const to = (s: Scroller, o: ScrollToOptions): [number, number] => { const [x, y] = position(s); return [o.left ?? x, o.top ?? y]; };
  const by = (s: Scroller, o: ScrollToOptions): [number, number] => { const [x, y] = position(s); return [x + (o.left ?? 0), y + (o.top ?? 0)]; };
  Element.prototype.scrollTo = Element.prototype.scroll = function (this: Element, ...args: any[]) { if (!smooth(args[0])) return scrolling.elTo.apply(this, args as any); glide(this, to(this, args[0])); };
  Element.prototype.scrollBy = function (this: Element, ...args: any[]) { if (!smooth(args[0])) return scrolling.elBy.apply(this, args as any); glide(this, by(this, args[0])); };
  const winBy = w.scrollBy.bind(w);
  w.scrollTo = w.scroll = (...args: any[]) => { if (!smooth(args[0])) return scrolling.winTo(...(args as [any])); glide(w, to(w, args[0])); };
  w.scrollBy = (...args: any[]) => { if (!smooth(args[0])) return winBy(...(args as [any])); glide(w, by(w, args[0])); };
  Element.prototype.scrollIntoView = function (this: Element, arg?: boolean | ScrollIntoViewOptions) {
    if (!smooth(arg)) return scrolling.intoView.call(this, arg);
    // where the browser would scroll each box to, glided there instead of jumped
    const scrollers: Scroller[] = [w];
    for (let el = this.parentElement; el; el = el.parentElement) if (el.scrollHeight > el.clientHeight || el.scrollWidth > el.clientWidth) scrollers.push(el);
    const before = scrollers.map(position);
    scrolling.intoView.call(this, { ...(arg as ScrollIntoViewOptions), behavior: 'instant' });
    const after = scrollers.map(position);
    scrollers.forEach((s, i) => place(s, ...before[i]));
    scrollers.forEach((s, i) => glide(s, after[i]));
  };
  const noSmoothCss = () => {
    const style = document.createElement('style');
    style.dataset.recorder = '';
    style.textContent = '*, *::before, *::after { scroll-behavior: auto !important; }';
    (document.head ?? document.documentElement).append(style);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', noSmoothCss, { once: true }); else noSmoothCss();

  // ---- activity the recorder waits on ---------------------------------------------------------------------------
  // every message from a worker (where many apps keep their data and their socket) and every fetch the page makes itself
  let activity = 0, pending = 0;
  const counting = <T extends Function>(Ctor: T | undefined, listen: (instance: any) => void) =>
    Ctor && new Proxy(Ctor, { construct(target, args, newTarget) { const instance = Reflect.construct(target as any, args, newTarget); listen(instance); return instance; } });
  if (w.Worker) w.Worker = counting(w.Worker, worker => worker.addEventListener('message', () => { activity++; }));
  if (w.SharedWorker) w.SharedWorker = counting(w.SharedWorker, worker => worker.port.addEventListener('message', () => { activity++; }));
  w.addEventListener('message', () => { activity++; }, true);
  const nativeFetch = w.fetch?.bind(w);
  if (nativeFetch) w.fetch = (...args: Parameters<typeof fetch>) => { pending++; activity++; return nativeFetch(...args).finally(() => { pending--; activity++; }); };

  // the timeStamp of the last input event, which the recorder steers onto the virtual clock
  let inputStamp = -1;
  for (const type of ['mousemove', 'mousedown', 'mouseup', 'wheel', 'keydown', 'keyup', 'touchstart', 'touchmove', 'touchend']) w.addEventListener(type, (event: Event) => { inputStamp = event.timeStamp; }, true);

  // ---- the text caret, solid ---------------------------------------------------------------------------------------
  // Chromium blinks the caret on its own real clock, which would flicker at random from frame to frame, and a blink
  // makes cuts harder to place when editing. So the caret never blinks: each frame, while a focused field shows one,
  // its selection is set again, which restarts Chromium's blink in its visible half (500 ms of real time, longer
  // than a frame takes to draw). The timeline does it again just before a frame that waited on the app.
  const textual = /^(text|search|url|tel|password|email|)$/;
  function caret() {
    const el = document.hasFocus() ? (document.activeElement as HTMLElement | null) : null;
    try {
      if (el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && textual.test(el.type))) {
        const start = el.selectionStart, end = el.selectionEnd;
        if (start === null || start !== end) return;
        // (an empty field has nowhere else to put the caret: a character in and out again, which fires no input event)
        if (el.value === '') { el.value = '\u200b'; el.setSelectionRange(1, 1); el.value = ''; return; }
        el.setSelectionRange(start, start === el.value.length ? start - 1 : start + 1);
        el.setSelectionRange(start, end);
      } else if (el?.isContentEditable) {
        const selection = getSelection();
        if (!selection?.rangeCount || !selection.isCollapsed) return;
        const range = selection.getRangeAt(0).cloneRange();
        selection.removeAllRanges();
        selection.addRange(range);
      }
    } catch { /* (a field with no selection API) */ }
  }

  function freeze() {
    if (!frameMode) {
      vnow = native.now();
      frameMode = true;
      if (pumpHandle !== undefined) native.clearTimeout(pumpHandle);
      pumpHandle = undefined;
      // (animations already running are held where they are, now: one begun between here and the first frame
      // starts from its beginning on that frame, however long the recorder took to get there)
      seek(vnow);
    }
    return vnow;
  }
  async function advance(ms: number, cursor?: CursorState | null): Promise<AdvanceResult> {
    freeze();
    const target = vnow + ms;
    for (let guard = 0, timer; (timer = earliest(target)); guard++) {
      if (guard > 5000) { console.warn('[recorder] more than 5000 timers in one frame; moving on'); break; }
      vnow = Math.max(vnow, timer.due);
      run(timer);
      await yieldTask();
    }
    vnow = target;
    runFrames(vnow);
    await yieldTask();
    if (runIdles()) await yieldTask();
    if (cursor) w.__recCursor?.update(cursor);
    caret();
    const animations = seek(vnow);
    return { now: vnow, animations, activity, pending, inputStamp, timers: timers.size };
  }
  const status = (): RuntimeStatus => ({
    now: now(), frameMode, activity, pending, timers: timers.size, inputStamp,
    images: [...document.images].filter(image => !image.complete).length,
    fonts: document.fonts?.status ?? 'loaded'
  });
  Object.defineProperty(w, '__rec', { value: { freeze, advance, status, caret } satisfies RecorderRuntime, enumerable: false });
}
