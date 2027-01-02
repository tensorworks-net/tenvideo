import { layerState } from '../compositor.ts';
import type { Composition } from '../group.ts';
import { allSources } from '../group.ts';
import type { Layer } from '../layer.ts';
import type { PrepareContext, Source } from '../source.ts';
import { silentLogger } from '../log.ts';
import { SurfacePool } from '../surface.ts';
import { frameCount } from '../project/parts.ts';
import { EPSILON, type Size } from '../types.ts';
import { makeReady } from './host.ts';

// A sound of a composition, for a page to play: `duration` seconds of a file from `start` on
export interface Sound {
  file: string;
  start: number;
  duration: number;
  trim: number;                               // seconds into the file where it begins
  speed: number;
  pitch: number;                              // semitones it is shifted by, apart from what its speed does
  reverse: boolean;
  loop: false | { from: number; length: number } | true;   // the stretch of the file it goes round, or all of it
  level: number | Float32Array;               // 1 is the file's own: one for all of it, or `levels` a second
}
export const levels = 30;

export interface Film {
  readonly sounds: Sound[];
  // The picture at a time, so many pixels wide: that of the frame which a rendered file shows then. As it plays, what is
  // seen `ahead` seconds later is made ready.
  draw(time: number, width: number, ahead?: number): Promise<ImageBitmap>;
  close(): Promise<void>;
}

const pool = new SurfacePool({ budget: 256 * 1024 * 1024 });

// Every source that is seen at a time of `source`, with the time in it that is then
type Scope = { time: number; size: Size; duration: number; fps: number };
function* seenIn(source: Source, scope: Scope): Generator<[Source, number]> {
  yield [source, scope.time];
  for (const item of source.children?.() ?? []) yield* seenOn(item, scope);
  for (const inner of source.sources?.() ?? []) yield* seenIn(inner, scope);
}
function* seenOn(item: Layer, scope: Scope): Generator<[Source, number]> {
  const state = layerState(item, scope), { effects, mask } = item.props;
  if (!state) return;
  const { time, duration, size } = state, own = { ...scope, time, size, duration };
  yield* seenIn(item.source, { ...own, time: state.sourceTime, duration: Math.max(item.source.duration ?? 0, state.sourceSpan) });
  for (const effect of effects ?? []) for (const inner of effect.sources?.() ?? []) yield* seenIn(inner, own);
  if (mask?.kind === 'matte') yield* seenOn(mask.layer, own);
}

// A composition made ready to be looked at, as createRenderer() makes one ready to be rendered
export async function openFilm(source: Composition): Promise<Film> {
  const prepared = new Map<Source, Promise<void>>(), { fps } = source;
  const context: PrepareContext = {
    fps, scale: 1, preview: true, log: silentLogger, signal: new AbortController().signal, cacheDir: '', reuse: true,
    prepare(inner) {
      let ready = prepared.get(inner);
      // (a sound that this browser cannot play is not heard, and all else is as it was: it can still be rendered)
      if (!ready) prepared.set(inner, (ready = Promise.resolve().then(() => inner.prepare?.(context)).catch(error => { if (inner.kind !== 'audio') throw error; })));
      return ready;
    }
  };
  const close = async () => { for (const inner of allSources(source)) await inner.dispose?.(); };
  // (all at once: each has to wait for the page to answer)
  try { await Promise.all(allSources(source).map(inner => context.prepare(inner))); } catch (error) { await close(); throw error; }
  const size = source.size!, duration = source.duration ?? 0;
  const frameAt = (time: number) => Math.min(frameCount(duration, fps) - 1, Math.max(0, Math.floor(time * fps + EPSILON)));
  return {
    sounds: (source.audio?.() ?? []).filter(clip => clip.duration > EPSILON && clip.start < duration).map(clip => {
      const { file, start, trim, speed, volume, fadeIn, fadeOut, envelope } = clip, length = Math.min(clip.duration, duration - start);
      const at = (time: number) => volume * (envelope?.(time) ?? 1) * (fadeIn > 0 ? Math.min(1, time / fadeIn) : 1) * (fadeOut > 0 ? Math.min(1, Math.max(0, clip.duration - time) / fadeOut) : 1);
      return {
        file, start, duration: length, trim, speed, pitch: clip.pitch ?? 0, reverse: clip.reverse === true, loop: clip.cycle ?? clip.loop,
        level: envelope || fadeIn > 0 || fadeOut > 0 ? Float32Array.from({ length: Math.ceil(length * levels) + 1 }, (_, i) => at(i / levels)) : volume
      };
    }),
    async draw(time, width, ahead = 0) {
      // (the same scale across and down, so a layer drawn on a surface of its own lands on whole pixels and stays sharp)
      const wide = Math.max(1, Math.round(width)), density = wide / size.width, high = Math.max(1, Math.floor(size.height * density + 1e-6));
      const canvas = new OffscreenCanvas(wide, high), ctx = canvas.getContext('2d')!, frame = frameAt(time);
      ctx.setTransform(density, 0, 0, density, 0, 0);
      await source.draw(ctx as unknown as Parameters<Source['draw']>[0], { time: frame / fps, frame, fps, size, duration, density, pool, preview: true });
      // (what goes wrong there is for the frame it happens in to say)
      if (ahead > 0) try { for (const [inner, at] of seenIn(source, { time: frameAt(time + ahead) / fps, size, duration, fps })) makeReady(inner, at, frame); } catch {}
      return canvas.transferToImageBitmap();
    },
    close
  };
}
