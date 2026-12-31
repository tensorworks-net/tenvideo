// Groups and compositions: sources made of layers.
//
// A group is a stack of layers treated as one: place it, fade it, mask it, filter it, time it, like any source.
// It has no size of its own unless given one (it takes the size of what it is placed in), and it is as long as
// its longest layer unless told otherwise.
//
// A composition is a group that is also a picture: it has a size, a frame rate, a background, and it cuts its
// layers off at its edges. A composition is what gets rendered. It is also still a source, so one composition
// can be a layer in another (a precomp): build a scene once, then place, scale and time it as a whole.
import { layerAudio, type AudioClip } from './audio.ts';
import { gradientRaster } from './gradient.ts';
import { solidGradients } from './sources/solid.ts';
import { acquireFloats } from './deep.ts';
import { readPixels, type Context2D } from './canvas.ts';
import { drawLayers, drawLayersLinear, layerOutlines } from './compositor.ts';
import { fillStyle, type Fill } from './fill.ts';
import { layerName, resolveTiming, toLayer, type Layer, type LayerLike } from './layer.ts';
import type { DrawContext, PrepareContext, Source } from './source.ts';
import { TenvideoError, read, toSize, type Lazy, type Size, type SizeLike } from './types.ts';

export interface GroupOptions {
  name?: string;
  layers: readonly LayerLike[];      // bottom first
  size?: SizeLike;                   // default: the size of what it is placed in
  duration?: Lazy<number>;           // default: until its last layer ends
  background?: Fill;                 // painted beneath the layers
  clip?: boolean;                    // cut the layers off at its edges. Default false
  // Blend its layers in linear light, as floats: fades, soft edges, glows and `add` then mix the way light does
  // (deep.ts). It changes how a picture looks, so it is a choice: default, as the group it is in does (and at the
  // top, as the render is told: off unless asked for). Slower: every layer costs a pass over the picture.
  linear?: boolean;
}

export interface Group extends Source {
  readonly layers: readonly Layer[];
}

// Every source a layer needs ready: its own, the ones its effects name and, when its mask is a matte, the matte's
export function* layerSources(item: Layer): Generator<Source> {
  yield item.source;
  for (const effect of item.props.effects ?? []) yield* effect.sources?.() ?? [];
  if (item.props.mask?.kind === 'matte') yield* layerSources(item.props.mask.layer);
}

// Lays a list of layers out in time, now that their sources know their lengths. Returns when the last one that
// has an end ends (undefined if none has).
export function layout(layers: readonly Layer[]): number | undefined {
  let end: number | undefined;
  const place = (item: Layer) => {
    item.timing = resolveTiming(item);
    if (item.props.mask?.kind === 'matte') place(item.props.mask.layer);
    return item.timing;
  };
  for (const item of layers) {
    const timing = place(item);
    if (Number.isFinite(timing.duration)) end = Math.max(end ?? 0, timing.start + timing.duration);
  }
  return end;
}

export function group(options: GroupOptions): Group {
  const layers = options.layers.map(toLayer);
  const background = options.background, clip = options.clip ?? false;
  let fps = 60;
  // How long its layers that have no end of their own last: as long as it is shown. When its length comes from
  // its timed layers and the layer showing it is made longer (a `duration`, or `loop`), they last that long too:
  // stopping them at the last timed layer's end would leave the layer on screen with nothing in it.
  const until = (shown: number | undefined) =>
    options.duration !== undefined ? self.duration ?? shown ?? Infinity : Math.max(self.duration ?? 0, shown ?? self.duration ?? Infinity);
  const drawGroup = async (ctx: Context2D, frame: DrawContext, shown: readonly Layer[], ground: Fill | undefined) => {
    const { width, height } = frame.size;
    if (clip) { ctx.save(); ctx.beginPath(); ctx.rect(0, 0, width, height); ctx.clip(); }
    const scope = { ...frame, duration: until(frame.duration), linear: options.linear ?? frame.linear };
    const target = frame.floats;
    if (target && target.canvas === ctx.canvas) {
      const first = shown[0];
      const base = first && !Object.keys(first.props).length ? solidGradients.get(first.source) : undefined;
      const gradient = base ?? (typeof ground === 'object' ? ground : undefined);
      if (gradient) {
        const above = base ? shown.slice(1) : shown;
        const { width: w, height: h } = ctx.canvas;
        const raster = gradientRaster(gradient, frame.size, w, h);
        // Flatten only independent source-over layers. A backdrop or blend mode must see
        // the original canvas. Linear compositing already handles these layer by layer.
        if (raster && (scope.linear || above.every(({ source, props }) => source.flat && !source.backdrop && !props.blend))) {
          if (scope.linear) await drawLayersLinear(ctx, above, scope, raster);
          else {
            await drawLayers(ctx, above, scope);
            const floats = acquireFloats(frame.pool, w * h * 4);
            raster(floats, above.length ? readPixels(ctx.canvas) : undefined);
            target.take(floats);
          }
          if (clip) ctx.restore();
          return;
        }
      }
    }
    if (ground) { ctx.save(); ctx.fillStyle = fillStyle(ctx, ground, frame.size); ctx.fillRect(0, 0, width, height); ctx.restore(); }
    await drawLayers(ctx, shown, scope);
    if (clip) ctx.restore();
  };
  const self: Group = {
    kind: 'group',
    name: options.name,
    layers,
    size: options.size ? toSize(options.size) : undefined,
    duration: undefined,
    children: () => layers,

    async prepare(context: PrepareContext) {
      fps = context.fps;
      for (const item of layers) for (const source of layerSources(item)) await context.prepare(source);
      const end = layout(layers);
      self.duration = options.duration !== undefined ? read(options.duration) : end;
    },

    draw: (ctx, frame) => drawGroup(ctx, frame, layers, background),

    // Its parts are its layers, by name, where the layer's source has outlines to give (a shape, another group, a
    // parted picture). Only its own layers are parts: what is inside a layer comes and goes with it.
    morphable: {
      get names() { return layers.filter(item => item.source.morphable).map(layerName); },
      background: typeof background === 'string' ? background : undefined,
      outlines: (frame, names) =>
        layers.filter(item => !names || names.includes(layerName(item))).flatMap(item => layerOutlines(item, { ...frame, duration: until(frame.duration) })),
      without: names => ({
        kind: self.kind, name: self.name, size: self.size, duration: self.duration,
        // (a background that is one colour is the morph's to draw: it is on its way to the next clip's)
        draw: (ctx, frame) => drawGroup(ctx, frame, layers.filter(item => !names.includes(layerName(item))), typeof background === 'string' ? undefined : background)
      })
    },

    // (`shown`: how much of its time the layer showing it plays, as for drawing; the render asks with nothing)
    audio(shown?: number): AudioClip[] {
      const total = until(shown);
      return layers.flatMap(item => {
        const timing = item.timing ?? resolveTiming(item);
        return layerAudio(item, { start: timing.start, duration: Math.min(timing.duration, total - timing.start) }, fps);
      });
    },

    describe: () => `${layers.length} layer${layers.length === 1 ? '' : 's'}`
  };
  return self;
}

export interface CompositionOptions extends Omit<GroupOptions, 'size' | 'clip'> {
  size?: SizeLike;                   // or width and height
  width?: number;
  height?: number;
  fps?: number;                      // Default 60. A render may ask for another: animation is in seconds, not frames
  scale?: number;                    // pixels per unit when a render asks for no size or scale of its own. Default 1
}

export interface Composition extends Group {
  readonly kind: 'composition';
  readonly size: Size;
  readonly fps: number;
  readonly scale?: number;
  readonly background?: Fill;
  readonly linear?: boolean;         // as it was given: whether its layers blend in linear light
}

export function composition(options: CompositionOptions): Composition {
  const size = options.size ? toSize(options.size) : options.width && options.height ? { width: options.width, height: options.height } : undefined;
  if (!size || !(size.width > 0) || !(size.height > 0)) throw new TenvideoError('composition(): give a size ({ size: [1920, 1080] } or width and height)');
  const fps = options.fps ?? 60;
  if (!(fps > 0)) throw new TenvideoError('composition(): fps must be greater than 0');
  if (options.scale !== undefined && !(options.scale > 0)) throw new TenvideoError('composition(): scale must be greater than 0');
  // (with no background a composition is transparent where nothing is drawn: black in a video that has no alpha)
  return Object.assign(group({ ...options, size, clip: true }), { kind: 'composition' as const, size, fps, scale: options.scale, background: options.background, linear: options.linear }) as Composition;
}

export const isComposition = (value: unknown): value is Composition =>
  !!value && typeof value === 'object' && (value as Composition).kind === 'composition' && typeof (value as Composition).fps === 'number';

// Every source in a tree of layers, each once, children before the sources that contain them
export function allSources(root: Source): Source[] {
  const seen = new Set<Source>(), out: Source[] = [];
  const visit = (source: Source) => {
    if (seen.has(source)) return;
    seen.add(source);
    for (const item of source.children?.() ?? []) for (const inner of layerSources(item)) visit(inner);
    for (const inner of source.sources?.() ?? []) visit(inner);
    out.push(source);
  };
  visit(root);
  return out;
}

// The layer tree as indented lines, for `tenvideo info`
export function describeTree(root: Source, indent = ''): string[] {
  const lines: string[] = [];
  for (const item of root.children?.() ?? []) {
    const timing = item.timing;
    const when = timing ? `${timing.start.toFixed(2)}s → ${Number.isFinite(timing.duration) ? `${(timing.start + timing.duration).toFixed(2)}s` : 'end'}` : '';
    const detail = item.source.describe?.();
    const extras = [...timingNotes(item), item.props.blend && item.props.blend !== 'normal' ? item.props.blend : '', item.props.effects?.length ? item.props.effects.map(effect => effect.kind).join('+') : '', item.props.mask ? `mask:${item.props.mask.kind}` : ''].filter(Boolean).join(' ');
    lines.push(`${indent}• ${layerName(item)} [${item.source.kind}]${detail ? ` ${detail}` : ''}  ${when}${extras ? `  (${extras})` : ''}`);
    lines.push(...describeTree(item.source, `${indent}  `));
  }
  return lines;
}

// How a layer plays its source, in a few words: trim 2s, ×0.5, loop, reversed, frozen at 1.5s, remapped
export function timingNotes({ props }: Layer): string[] {
  const seconds = (value: number) => `${+value.toFixed(3)}s`;
  return [
    props.freeze !== undefined ? `frozen at ${seconds(props.freeze)}` : '',
    props.timeRemap !== undefined ? 'remapped' : '',
    props.trim ? `trim ${seconds(props.trim)}` : '',
    props.speed !== undefined && props.speed !== 1 ? `×${+props.speed.toFixed(3)}` : '',
    props.reverse ? 'reversed' : '',
    props.loop ? 'loop' : '',
    props.motionBlur ? 'motion blur' : ''
  ].filter(Boolean);
}
