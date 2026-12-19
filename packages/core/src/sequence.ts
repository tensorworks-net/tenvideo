// A sequence: clips one after another, with transitions written between them where they are wanted.
//
//   sequence([intro, crossfade({ duration: 0.6 }), demo, wipe({ from: 'left' }), outro])
//
// Each clip starts when the one before ends. A transition makes its two neighbours overlap by its duration and
// draws the overlap from both. A clip's own `start` is a pause before it. Every clip needs a length: its
// source's (a video, a recording, a group with timed layers) or a `duration` on its layer.
//
// An overlay sits between two clips the same way, and is drawn over the cut without making them overlap: a
// flash, a light leak, a whoosh's sound.
//
//   sequence([intro, overlay(layer(video('leak.mp4'), { blend: 'screen' })), demo])
import { layerAudio, type AudioClip } from './audio.ts';
import type { Context2D } from './canvas.ts';
import { drawLayer, layerOutlines, type FrameScope } from './compositor.ts';
import { layerSources, layout } from './group.ts';
import { layer, layerName, resolveTiming, toLayer, type Layer, type LayerLike } from './layer.ts';
import type { DrawContext, PrepareContext, Source } from './source.ts';
import type { Surface } from './surface.ts';
import { isTransition, type SideParts, type Transition, type TransitionSide } from './transitions/transition.ts';
import { clamp, EPSILON, TenvideoError, toSize, type Size, type SizeLike } from './types.ts';

export interface OverlayOptions {
  duration?: number;     // seconds it is drawn for. Default: its layer's own length (a video's, say)
  offset?: number;       // seconds it is moved from being centred on the cut, later if positive. Default 0
}

const OVERLAY = Symbol.for('tenvideo.overlay');

export interface Overlay {
  readonly [OVERLAY]: true;
  readonly layer: Layer;
  readonly options: OverlayOptions;
}

// Something drawn over the cut between the two clips it is put between in a sequence, centred on the cut (the
// middle of the transition, if there is one there too). It is a layer like any other, with its own blend mode,
// opacity and sound; its `start`, if it has one, moves it later. The clips do not overlap for it.
export function overlay(item: LayerLike, options: OverlayOptions = {}): Overlay {
  return { [OVERLAY]: true, layer: toLayer(item), options };
}

export const isOverlay = (value: unknown): value is Overlay => !!value && typeof value === 'object' && (value as Overlay)[OVERLAY] === true;

export type SequenceItem = LayerLike | Transition | Overlay;
export interface SequenceOptions { name?: string; size?: SizeLike }

interface Join { transition: Transition; start: number; duration: number }

export function sequence(items: readonly SequenceItem[], options: SequenceOptions = {}): Source {
  const clips: Layer[] = [];
  const between: (Transition | undefined)[] = [];   // between[i]: from clip i to clip i + 1
  const over: { layer: Layer; options: OverlayOptions; cut: number }[] = [];   // overlays, and which cut each is at
  for (const item of items) {
    if (isTransition(item)) {
      if (!clips.length || between[clips.length - 1]) throw new TenvideoError('sequence(): a transition goes between two clips');
      between[clips.length - 1] = item;
    } else if (isOverlay(item)) {
      if (!clips.length) throw new TenvideoError('sequence(): an overlay goes between two clips, not before the first');
      // (a layer of its own each time, so one overlay can be used at several cuts)
      over.push({ layer: layer(item.layer), options: item.options, cut: clips.length - 1 });
    } else clips.push(toLayer(item));
  }
  if (!clips.length) throw new TenvideoError('sequence(): give at least one clip');
  if (between[clips.length - 1]) throw new TenvideoError('sequence(): a transition goes between two clips, not after the last');
  if (over.some(item => item.cut === clips.length - 1)) throw new TenvideoError('sequence(): an overlay goes between two clips, not after the last');
  const overlays = over.map(item => item.layer);
  const joins: (Join | undefined)[] = [];
  let fps = 60;

  const self: Source = {
    kind: 'sequence',
    name: options.name,
    size: options.size ? toSize(options.size) : undefined,
    duration: undefined,
    children: () => [...clips, ...overlays],
    sources: () => between.flatMap(transition => transition?.sources?.() ?? []),

    async prepare(context: PrepareContext) {
      fps = context.fps;
      for (const clip of [...clips, ...overlays]) for (const source of layerSources(clip)) await context.prepare(source);
      for (const transition of between) for (const source of transition?.sources?.() ?? []) await context.prepare(source);
      layout(clips);
      // (`free`: how much of the clip before is not already taken by the transition into it. A transition is cut
      // short to fit, so that two transitions never overlap: a clip is only ever in one at a time)
      let cursor = 0, free = 0;
      clips.forEach((clip, i) => {
        const { start: pause, duration } = clip.timing!;
        if (!Number.isFinite(duration)) throw new TenvideoError(`sequence(): clip ${i + 1} ("${layerName(clip)}") has no length: give its layer a \`duration\``);
        const transition = i > 0 ? between[i - 1] : undefined;
        const overlap = transition ? Math.max(0, Math.min(transition.duration, free, duration)) : 0;
        const start = cursor + pause - overlap;
        if (i > 0) joins[i - 1] = transition && overlap > EPSILON ? { transition, start, duration: overlap } : undefined;
        clip.timing = { start, duration };
        cursor = start + duration;
        free = duration - overlap;
      });
      self.duration = cursor;
      // (each overlay centred on its cut: halfway through the transition there, or between the two clips)
      layout(overlays);
      for (const { layer: item, options: { duration, offset = 0 }, cut } of over) {
        const own = item.timing ?? resolveTiming(item), before = clips[cut].timing!, after = clips[cut + 1].timing!;
        const length = duration ?? own.duration;
        if (!Number.isFinite(length) || length < 0) throw new TenvideoError(`sequence(): the overlay "${layerName(item)}" has no length: give it one with overlay(…, { duration })`);
        const middle = (before.start + before.duration + after.start) / 2;
        item.timing = { start: middle - length / 2 + offset + own.start, duration: length };
      }
    },

    async draw(ctx: Context2D, frame: DrawContext) {
      const scope: FrameScope = { ...frame, duration: self.duration ?? frame.duration };
      for (let i = 0; i < clips.length; i++) {
        const join = joins[i];
        if (join && frame.time >= join.start - EPSILON && frame.time < join.start + join.duration - EPSILON) {
          await drawJoin(ctx, clips[i], clips[i + 1], join, scope, frame.density);
          i++;
        } else await drawLayer(ctx, clips[i], scope);
      }
      for (const item of overlays) await drawLayer(ctx, item, scope);
    },

    audio(): AudioClip[] {
      const total = self.duration ?? Infinity;
      const cut = (item: Layer) => ({ start: item.timing!.start, duration: Math.min(item.timing!.duration, total - item.timing!.start) });
      return clips.flatMap((clip, i) => {
        const timing = clip.timing!, sounds = layerAudio(clip, timing, fps);
        // (through a transition the sound crosses over as the picture does)
        const arriving = i > 0 ? joins[i - 1] : undefined, leaving = joins[i];
        for (const sound of sounds) {
          if (arriving && sound.start <= timing.start + EPSILON) sound.fadeIn = Math.max(sound.fadeIn, arriving.duration);
          if (leaving && sound.start + sound.duration >= timing.start + timing.duration - EPSILON) sound.fadeOut = Math.max(sound.fadeOut, leaving.duration);
        }
        return sounds;
      }).concat(overlays.flatMap(item => layerAudio(item, cut(item), fps)));
    },

    describe: () => {
      const count = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`;
      return [count(clips.length, 'clip'), count(joins.filter(Boolean).length, 'transition'), ...(overlays.length ? [count(overlays.length, 'overlay')] : [])].join(', ');
    }
  };
  return self;
}

async function drawJoin(ctx: Context2D, from: Layer, to: Layer, join: Join, scope: FrameScope, density: number): Promise<void> {
  const size: Size = scope.size, { pool } = scope;
  const at = Math.min(density, 8192 / Math.max(size.width, size.height));
  // (rounded before the ceiling: 100 × 1.37 is 137.00000000000003 in floating point, and a 138th pixel would
  // squeeze each side of the transition a little, so the picture jumped when the transition ended)
  const whole = (value: number) => Math.ceil(value - 1e-6);
  const width = whole(size.width * at), height = whole(size.height * at);
  const picture = async (clip: Layer): Promise<Surface> => {
    const surface = pool.acquire(width, height);
    surface.ctx.setTransform(at, 0, 0, at, 0, 0);
    await drawLayer(surface.ctx, clip, scope);
    return surface;
  };
  const place = (target: Context2D, surface: Surface, opacity: number) => {
    target.save();
    target.globalAlpha *= clamp(opacity);
    target.drawImage(surface.canvas, 0, 0, size.width, size.height);
    target.restore();
  };
  // what a clip is made of, for a transition that takes it apart
  const partsOf = (clip: Layer): SideParts | undefined => {
    const able = clip.source.morphable;
    if (!able) return undefined;
    // (the clip's own name stands for all of it)
    const whole = (names?: readonly string[]) => !!names?.includes(layerName(clip));
    return {
      heroes: able.heroes ?? able.names.map(name => [name]),
      background: able.background,
      outlines: names => layerOutlines(clip, scope, whole(names) ? undefined : names),
      async drawWithout(target, names, opacity = 1) {
        if (opacity <= 0 || whole(names)) return;
        const surface = pool.acquire(width, height);
        surface.ctx.setTransform(at, 0, 0, at, 0, 0);
        await drawLayer(surface.ctx, { ...clip, source: able.without(names) }, scope);
        place(target, surface, opacity);
        pool.release(surface);
      }
    };
  };
  const side = (clip: Layer, parts: SideParts | undefined, surface: Surface | undefined): TransitionSide => ({
    layer: clip,
    time: scope.time - clip.timing!.start,
    parts,
    draw(target, opacity = 1) {
      if (!surface) throw new TenvideoError(`the "${join.transition.kind}" transition takes its clips apart, so their pictures were not made: draw from \`parts\``);
      place(target, surface, opacity);
    }
  });
  const fromParts = partsOf(from), toParts = partsOf(to), apart = join.transition.apart === true && !!fromParts && !!toParts;
  const a = apart ? undefined : await picture(from), b = apart ? undefined : await picture(to);
  const out = pool.acquire(width, height);
  out.ctx.setTransform(at, 0, 0, at, 0, 0);
  const progress = join.transition.ease(clamp((scope.time - join.start) / join.duration));
  await join.transition.draw(out.ctx, { from: side(from, fromParts, a), to: side(to, toParts, b), progress, time: scope.time - join.start, duration: join.duration, frame: scope.frame, fps: scope.fps, size, density: at, pool, preview: scope.preview, linear: scope.linear });
  ctx.save();
  ctx.scale(1 / at, 1 / at);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(out.canvas, 0, 0);
  ctx.restore();
  pool.release(a); pool.release(b); pool.release(out);
}
