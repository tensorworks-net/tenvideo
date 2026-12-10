// Rive animations (.riv files) as sources: an artboard, played by its timeline animations or driven by one of its
// state machines, with the machine's inputs set over time and its text runs filled in.
//
//   rive('switch.riv', { stateMachine: 'Switch', inputs: { On: t => t > 1.5 } })
//   rive('hero.riv', { artboard: 'Hero', animation: 'idle', size: [800, 800] })
//   rive('button.riv', { inputs: { Hover: true, Press: [2, 4.5] }, text: { Label: 'Sign up' } })
//
// Rive's own runtime draws it (@rive-app/canvas-advanced, the WebAssembly build for Canvas 2D), in a headless
// Chromium that the module starts and shares between every Rive layer of a render (runner.ts, engine.ts). The
// picture comes back at the pixel size the layer is shown at.
//
// A timeline animation is a function of time already: the animation is set to the frame's time and applied.
// A state machine is not: what it shows at 3 s depends on the inputs it was given before. So it is stepped from
// the layer's start, in steps of 1/rate seconds (the render's frame rate by default), with each input read as it is
// at each step; a render asks for frames in order and pays one step a frame, and a frame asked for out of order
// (a still, a jump back) starts the machine over from its first step. The same time always gives the same picture.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename, resolve as resolvePath } from 'node:path';
import { TenvideoError, ImageData, resolve, toSize, type Animatable, type AnimationInfo, type SizeLike, type Size, type Source } from '@tensorworks-net/tenvideo';
import type { InputKind, RiveAnimationInfo, RiveArtboardInfo, RiveFileInfo, WireFire, WireSet, WireStep, WireText } from './engine.ts';
import { keeper, useRunner, type Runner } from './runner.ts';

// How the artboard is fitted into the layer's box
//   contain     all of it, as large as fits (Default)        cover    the box filled, the overflow cut off
//   fill        stretched to the box                          none     at its own size
//   width       its width to the box's width                  height   its height to the box's height
//   scale-down  as contain, but never larger than its own size
//   layout      the artboard itself is resized to the box, for files made with Rive's layouts
export type RiveFit = 'contain' | 'cover' | 'fill' | 'none' | 'width' | 'height' | 'scale-down' | 'layout';
// Where it sits in the box when it does not fill it: a name, or [x, y] from 0 (left, top) to 1 (right, bottom)
export type RiveAlign = 'center' | 'top' | 'bottom' | 'left' | 'right' | 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | readonly [x: number, y: number];

// One timeline animation, by its name or its number in the artboard
export interface RiveAnimation {
  name: string | number;
  mix?: Animatable<number>;  // 0 to 1: how strongly it applies, when several are mixed. Default 1
  speed?: number;            // Default 1
  offset?: number;           // seconds into the animation at the layer's start. Default 0
  reverse?: boolean;         // played from its end to its start. Default false
}

// A state machine input's value over time: a number or a boolean (or a function of time giving one), or for a
// trigger the times it fires, in seconds from the layer's start
export type RiveInputValue = Animatable<number> | Animatable<boolean> | number | readonly number[];

export interface RiveOptions {
  name?: string;
  artboard?: string | number;      // Default: the file's first artboard
  // Timeline animations to play, mixed in the order given. Default: the first state machine if the artboard has
  // one, otherwise its first animation
  animation?: string | number | RiveAnimation | readonly (string | number | RiveAnimation)[];
  stateMachine?: string | number;  // a state machine to drive instead (by name or number)
  // The state machine's inputs, by name; an input of a nested artboard as 'path/to/nested/Name'
  inputs?: Record<string, RiveInputValue>;
  // Text runs to fill in, by name (nested: 'path/to/nested/Name'). The text may change over time
  text?: Record<string, Animatable<string>>;
  fit?: RiveFit;
  align?: RiveAlign;
  size?: SizeLike;                 // the box to draw it in, in units. Default: the artboard's own size
  layoutScale?: number;            // with fit 'layout': units of the box to one unit of the artboard. Default 1
  // Images, fonts and sounds the file refers to but does not hold, by their name in the file: a path or the bytes
  assets?: Record<string, string | Uint8Array>;
  cdn?: boolean;                   // fetch assets the file has hosted on Rive's CDN. Default false (renders need no network)
  rate?: number;                   // steps a second a state machine is advanced by. Default: the render's frame rate
  // its length in seconds. Default: a timeline animation's own (the longest of several) when none loops; a state
  // machine, or an animation that loops, lasts as long as its layer
  duration?: number;
  resolution?: number;             // pixels drawn per pixel shown (2 for supersampling). Default 1
}

export interface RiveSource extends Source {
  // the whole file (its artboards, their animations, state machines and inputs, its assets), once prepared
  info?: RiveFileInfo;
}

const ALIGN: Record<string, [number, number]> = {
  center: [0.5, 0.5], top: [0.5, 0], bottom: [0.5, 1], left: [0, 0.5], right: [1, 0.5],
  'top-left': [0, 0], 'top-right': [1, 0], 'bottom-left': [0, 1], 'bottom-right': [1, 1]
};

// Where an artboard of `content` size goes in a box of `box` size: the transform from artboard units to box
// units [a, b, c, d, e, f], and for fit 'layout' the size the artboard is made
export function riveFit(fit: RiveFit, align: RiveAlign, box: Size, content: Size, layoutScale = 1): { matrix: [number, number, number, number, number, number]; layout?: [number, number] } {
  const [ax, ay] = typeof align === 'string' ? ALIGN[align] ?? ALIGN.center : align;
  if (fit === 'layout') return { matrix: [layoutScale, 0, 0, layoutScale, 0, 0], layout: [box.width / layoutScale, box.height / layoutScale] };
  const w = content.width || 1, h = content.height || 1, sx = box.width / w, sy = box.height / h;
  let x = 1, y = 1;
  switch (fit) {
    case 'contain': x = y = Math.min(sx, sy); break;
    case 'cover': x = y = Math.max(sx, sy); break;
    case 'fill': x = sx; y = sy; break;
    case 'width': x = y = sx; break;
    case 'height': x = y = sy; break;
    case 'scale-down': x = y = Math.min(1, sx, sy); break;
    case 'none': break;
    default: throw new TenvideoError(`rive: fit '${fit}' is not one of contain, cover, fill, none, width, height, scale-down, layout`);
  }
  return { matrix: [x, 0, 0, y, (box.width - w * x) * ax, (box.height - h * y) * ay] };
}

// [name, nested path or null] from 'path/to/Name'
function splitPath(key: string): [string, string | null] {
  const at = key.lastIndexOf('/');
  return at < 0 ? [key, null] : [key.slice(at + 1), key.slice(0, at)];
}

const listOf = (names: string[]) => (names.length ? names.map(name => `'${name}'`).join(', ') : 'none');

// The index of what `want` names (a name or a number) among `names`
function pick(want: string | number, names: string[], what: string, where: string): number {
  const index = typeof want === 'number' ? want : names.indexOf(want);
  if (!(index >= 0 && index < names.length)) throw new TenvideoError(`rive: ${where} has no ${what} ${typeof want === 'number' ? `number ${want}` : `'${want}'`} (it has ${listOf(names)})`);
  return index;
}

// An animation's own time at `local` seconds of play, as its loop has it
function animationTime(animation: RiveAnimationInfo, local: number): number {
  const length = animation.duration;
  if (!(length > 0)) return animation.start;
  let t: number;
  if (animation.loop === 'loop') t = ((local % length) + length) % length;
  else if (animation.loop === 'pingPong') { const p = ((local % (2 * length)) + 2 * length) % (2 * length); t = p > length ? 2 * length - p : p; }
  else t = Math.min(length, Math.max(0, local));
  return animation.start + t;
}

const bytesOf = (from: string | Uint8Array, what: string): Uint8Array => {
  if (typeof from !== 'string') return from;
  try { return readFileSync(resolvePath(from)); } catch (error) { throw new TenvideoError(`rive: could not read ${what} ${from}: ${(error as Error).message}`); }
};

// Loads a file into the page (once, however many layers show it) and says what is in it
async function load(runner: Runner, bytes: Uint8Array, assets: Record<string, string | Uint8Array>, cdn: boolean, label: string): Promise<{ file: number; info: RiveFileInfo }> {
  const given = Object.entries(assets).map(([name, from]) => [name, bytesOf(from, `the asset '${name}'`)] as const);
  const hash = createHash('sha1').update(bytes);
  for (const [name, data] of given) hash.update(`\u0000${name}\u0000`).update(data);
  const key = `${hash.digest('hex')}${cdn ? '+cdn' : ''}`;
  let loading = runner.loaded.get(key) as Promise<{ file: number; info: RiveFileInfo }> | undefined;
  if (!loading) {
    const file = runner.number();
    const payload = Buffer.concat([bytes, ...given.map(([, data]) => data)]);
    loading = runner.call({ op: 'load', file, size: bytes.byteLength, cdn, assets: given.map(([name, data]) => ({ name, bytes: data.byteLength })) }, payload)
      .then(({ header }) => ({ file, info: header.info as RiveFileInfo }));
    runner.loaded.set(key, loading);
    loading.catch(() => runner.loaded.delete(key));
  }
  try { return await loading; } catch (error) { throw new TenvideoError(`rive: could not load ${label}: ${(error as Error).message.replace(/^rive: /, '')}`); }
}

// What is in a Rive file: its artboards, their animations and state machines (with their inputs), and its
// assets. Starts the engine to find out (closeRive() when done, if nothing is rendered after).
export async function riveInfo(file: string | Uint8Array, { assets = {}, cdn = false }: Pick<RiveOptions, 'assets' | 'cdn'> = {}): Promise<RiveFileInfo> {
  const runner = await useRunner();
  return (await load(runner, bytesOf(file, 'the Rive file'), assets, cdn, typeof file === 'string' ? file : 'the Rive file')).info;
}

// A Rive animation from a .riv file's path or its bytes
export function rive(file: string | Uint8Array, options: RiveOptions = {}): RiveSource {
  const { name, artboard: artboardWanted, animation: animationWanted, stateMachine: machineWanted, inputs = {}, text = {}, fit = 'contain', align = 'center', size, layoutScale = 1, assets = {}, cdn = false, rate, duration, resolution = 1 } = options;
  const label = typeof file === 'string' ? file : 'the Rive file';
  const keep = keeper();
  let runner: Runner | undefined;
  let player = 0;
  let board: RiveArtboardInfo;
  // ---- what plays ----
  let animations: { info: RiveAnimationInfo; spec: RiveAnimation }[] = [];
  let machine = false;
  let numbers: { key: string; where: [string, string | null]; value: Animatable<number | boolean> }[] = [];
  const fires = new Map<number, WireFire[]>();       // triggers, by the step they fire before
  let fireTimes: { where: [string, string | null]; times: number[] }[] = [];
  const texts = Object.entries(text).map(([key, value]) => ({ where: splitPath(key), value }));
  // ---- where the page's state machine is ----
  let step = 0;
  let at: number | undefined;                        // the last step taken since the machine was made
  const sent = new Map<string, number | boolean>();  // what each input was last set to
  let tail: Promise<unknown> = Promise.resolve();

  const self: RiveSource = {
    kind: 'rive', name: name ?? (typeof file === 'string' ? basename(file) : undefined), flat: true,
    size: size ? toSize(size) : undefined,
    async prepare(context) {
      runner = await keep.prepare(context);
      const loaded = await load(runner, bytesOf(file, 'the Rive file'), assets, cdn, label);
      self.info = loaded.info;
      const boards = loaded.info.artboards;
      if (!boards.length) throw new TenvideoError(`rive: ${label} has no artboards`);
      const boardIndex = artboardWanted === undefined ? 0 : pick(artboardWanted, boards.map(one => one.name), 'artboard', label);
      board = boards[boardIndex];
      const where = `artboard '${board.name}'`;
      for (const asset of loaded.info.assets) {
        if (!asset.embedded && !asset.given && !(asset.hosted && cdn))
          context.log.warn(`rive: ${label} refers to the ${asset.kind} '${asset.name}', which it does not hold${asset.hosted ? ' (it is on Rive\'s CDN)' : ''}: give it in \`assets: { '${asset.name}': 'path' }\`${asset.hosted ? ' or set `cdn: true`' : ''}`);
      }

      // a state machine when one is named, or inputs are given, or nothing else is asked for and there is one
      const useMachine = machineWanted !== undefined || (animationWanted === undefined && (Object.keys(inputs).length > 0 || board.stateMachines.length > 0));
      let machineIndex = -1;
      animations = [];
      if (useMachine) {
        if (animationWanted !== undefined) throw new TenvideoError('rive: give either `animation` or `stateMachine`, not both');
        if (!board.stateMachines.length) throw new TenvideoError(`rive: ${where} has no state machine${Object.keys(inputs).length ? ' for the inputs given' : ''}`);
        machineIndex = machineWanted === undefined ? 0 : pick(machineWanted, board.stateMachines.map(one => one.name), 'state machine', where);
        const found = board.stateMachines[machineIndex];
        numbers = [];
        fireTimes = [];
        for (const [key, value] of Object.entries(inputs)) {
          const [inputName, path] = splitPath(key);
          // (a nested artboard's inputs are not known until the page is asked for them; their kind is taken from the value)
          const own = path === null ? found.inputs.find(input => input.name === inputName) : undefined;
          if (path === null && !own) throw new TenvideoError(`rive: state machine '${found.name}' has no input '${inputName}' (it has ${listOf(found.inputs.map(input => input.name))})`);
          const kind: InputKind = own?.kind ?? (Array.isArray(value) ? 'trigger' : typeof value === 'boolean' ? 'boolean' : 'number');
          if (kind === 'trigger') {
            if (typeof value === 'function' || typeof value === 'boolean') throw new TenvideoError(`rive: '${key}' is a trigger: give the times it fires, in seconds (${key}: [1.5, 3])`);
            fireTimes.push({ where: [inputName, path], times: (Array.isArray(value) ? value : [value]) as number[] });
          } else {
            if (Array.isArray(value)) throw new TenvideoError(`rive: '${key}' is a ${kind} input, not a trigger: give its value, or a function of time`);
            numbers.push({ key, where: [inputName, path], value: value as Animatable<number | boolean> });
          }
        }
        machine = true;
      } else {
        machine = false;
        if (Object.keys(inputs).length) throw new TenvideoError('rive: inputs belong to a state machine, and an animation is asked for instead');
        const wanted = animationWanted === undefined ? (board.animations.length ? [0] : []) : Array.isArray(animationWanted) ? animationWanted : [animationWanted];
        for (const one of wanted as (string | number | RiveAnimation)[]) {
          const spec: RiveAnimation = typeof one === 'object' ? one : { name: one };
          animations.push({ info: board.animations[pick(spec.name, board.animations.map(a => a.name), 'animation', where)], spec });
        }
      }

      self.size ??= { width: board.width, height: board.height };
      if (duration !== undefined) self.duration = duration;
      else if (!machine && animations.length && animations.every(({ info }) => info.loop === 'oneShot'))
        self.duration = Math.max(...animations.map(({ info, spec }) => Math.max(0, info.duration - (spec.offset ?? 0)) / Math.abs(spec.speed ?? 1)));
      else self.duration = undefined;

      step = 1 / (rate ?? context.fps);
      fires.clear();
      for (const { where, times } of fireTimes)
        for (const time of times) { const k = Math.max(0, Math.ceil(time / step - 1e-6)); fires.set(k, [...(fires.get(k) ?? []), where]); }

      player = runner.number();
      await runner.call({ op: 'player', player, file: loaded.file, artboard: boardIndex, animations: animations.map(({ info }) => board.animations.indexOf(info)), machine: machineIndex });
      at = undefined;
      sent.clear();
    },

    async draw(ctx, frame) {
      const run = async () => {
        if (!runner || !player) throw new TenvideoError('rive: draw() before prepare()');
        const info: AnimationInfo = { duration: frame.duration, fps: frame.fps };
        const { width, height } = frame.size;
        const density = Math.min(frame.density * resolution * (frame.preview ? 0.5 : 1), 8192 / Math.max(width, height));
        const w = Math.max(1, Math.round(width * density)), h = Math.max(1, Math.round(height * density));

        if (machine) {
          // the machine stepped to the step nearest this time: on from where it is, or from its start
          const target = Math.max(0, Math.round(frame.time / step));
          if (at === undefined || target < at) { await runner.call({ op: 'reset', player }); at = -1; sent.clear(); }
          let steps: (WireStep & { dt: number })[] = [];
          for (let k = at + 1; k <= target; k++) {
            const time = k * step, set: WireSet[] = [];
            for (const input of numbers) {
              const value = resolve(input.value, time, info);
              if (sent.get(input.key) !== value) { sent.set(input.key, value); set.push([...input.where, value]); }
            }
            steps.push({ dt: k === 0 ? 0 : step, ...(set.length ? { set } : {}), ...(fires.has(k) ? { fire: fires.get(k) } : {}) });
            // (a long jump goes in pieces)
            if (steps.length >= 2000) { await runner.call({ op: 'advance', player, steps }); steps = []; }
          }
          if (steps.length) await runner.call({ op: 'advance', player, steps });
          at = target;
        } else if (animations.length) {
          const poses = animations.map(({ info: animation, spec }) => {
            const played = (spec.offset ?? 0) + frame.time * (spec.speed ?? 1);
            const local = spec.reverse ? animation.duration - played : played;
            return [animationTime(animation, local), Math.min(1, Math.max(0, resolve(spec.mix ?? 1, frame.time, info)))];
          });
          await runner.call({ op: 'pose', player, animations: poses });
        }

        const placed = riveFit(fit, align, { width, height }, { width: board.width, height: board.height }, layoutScale);
        const matrix = placed.matrix.map(n => n * density);
        const wireTexts: WireText[] = texts.map(({ where, value }) => [...where, String(resolve(value, frame.time, info))]);
        const { payload } = await runner.call({ op: 'draw', player, width: w, height: h, matrix, texts: wireTexts, layout: placed.layout ?? null });
        const surface = frame.pool.acquire(w, h);
        try {
          surface.ctx.putImageData(new ImageData(new Uint8ClampedArray(payload!.buffer, payload!.byteOffset, payload!.byteLength), w, h), 0, 0);
          ctx.save();
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(surface.canvas, 0, 0, w, h, 0, 0, width, height);
          ctx.restore();
        } finally { frame.pool.release(surface); }
      };
      // (one frame at a time: a frame's steps and its drawing, and another's must not come between)
      const done = tail.then(run, run);
      tail = done.catch(() => {});
      await done;
    },

    describe: () => board ? `artboard '${board.name}', ${machine ? 'a state machine' : animations.length ? animations.map(({ info }) => `'${info.name}'`).join(' + ') : 'still'}` : '',
    async dispose() {
      const used = runner;
      runner = undefined;
      if (used && player) { try { await used.call({ op: 'forget', player }); } catch { /* the runner has gone already */ } }
      player = 0;
      await keep.dispose();
    }
  };
  return self;
}
