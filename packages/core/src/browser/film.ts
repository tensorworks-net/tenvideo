import type { Composition } from '../group.ts';
import { allSources } from '../group.ts';
import type { PrepareContext, Source } from '../source.ts';
import { silentLogger } from '../log.ts';
import { SurfacePool } from '../surface.ts';
import { EPSILON } from '../types.ts';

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
  // the picture at a time, so many pixels wide
  draw(time: number, width: number): Promise<ImageBitmap>;
  close(): Promise<void>;
}

const pool = new SurfacePool({ budget: 256 * 1024 * 1024 });

// A composition made ready to be looked at, as createRenderer() makes one ready to be rendered
export async function openFilm(source: Composition): Promise<Film> {
  const prepared = new Map<Source, Promise<void>>(), { fps } = source;
  const context: PrepareContext = {
    fps, scale: 1, preview: true, log: silentLogger, signal: new AbortController().signal, cacheDir: '', reuse: true,
    prepare(inner) {
      let ready = prepared.get(inner);
      if (!ready) prepared.set(inner, (ready = Promise.resolve().then(() => inner.prepare?.(context))));
      return ready;
    }
  };
  const close = async () => { for (const inner of allSources(source)) await inner.dispose?.(); };
  try { await context.prepare(source); } catch (error) { await close(); throw error; }
  const size = source.size!, duration = source.duration ?? 0;
  return {
    sounds: (source.audio?.() ?? []).filter(clip => clip.duration > EPSILON && clip.start < duration).map(clip => {
      const { file, start, trim, speed, volume, fadeIn, fadeOut, envelope } = clip, length = Math.min(clip.duration, duration - start);
      const at = (time: number) => volume * (envelope?.(time) ?? 1) * (fadeIn > 0 ? Math.min(1, time / fadeIn) : 1) * (fadeOut > 0 ? Math.min(1, Math.max(0, clip.duration - time) / fadeOut) : 1);
      return {
        file, start, duration: length, trim, speed, pitch: clip.pitch ?? 0, reverse: clip.reverse === true, loop: clip.cycle ?? clip.loop,
        level: envelope || fadeIn > 0 || fadeOut > 0 ? Float32Array.from({ length: Math.ceil(length * levels) + 1 }, (_, i) => at(i / levels)) : volume
      };
    }),
    async draw(time, width) {
      // (the same scale across and down, so a layer drawn on a surface of its own lands on whole pixels and stays sharp)
      const wide = Math.max(1, Math.round(width)), density = wide / size.width, high = Math.max(1, Math.floor(size.height * density + 1e-6));
      const canvas = new OffscreenCanvas(wide, high), ctx = canvas.getContext('2d')!;
      ctx.setTransform(density, 0, 0, density, 0, 0);
      const at = Math.min(Math.max(0, time), Math.max(0, duration - 1 / fps));
      await source.draw(ctx as unknown as Parameters<Source['draw']>[0], { time: at, frame: Math.floor(at * fps + EPSILON), fps, size, duration, density, pool, preview: true });
      return canvas.transferToImageBitmap();
    },
    close
  };
}
