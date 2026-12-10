// A numbered run of pictures as moving footage: a frame store (see store.ts), or any folder of images in name
// order (a render from another tool, a timelapse). Every frame can be reached directly, so it plays at any
// speed, backwards, or held.
import { readdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { drawPicture, loadImage, type Image } from '../canvas.ts';
import type { Source } from '../source.ts';
import { frameFile, readStore, type StoreMeta } from '../store.ts';
import { EPSILON, TenvideoError, toSize, type SizeLike } from '../types.ts';

export interface FramesOptions {
  name?: string;
  fps?: number;          // how fast the pictures were meant to play. A store knows; a plain folder needs it
  size?: SizeLike;       // units the frames stand for. Default: the store's, or their pixel size
}

export interface FramesSource extends Source {
  // the store's meta.json, once prepared (undefined for a plain folder)
  meta?: StoreMeta;
}

export function frames(dir: string, { name, fps, size }: FramesOptions = {}): FramesSource {
  let files: string[] = [], rate = fps ?? 0;
  // (a frame is often asked for more than once: slow motion, a held frame, the two sides of a transition)
  const recent = new Map<number, Promise<Image>>();
  const load = (index: number): Promise<Image> => {
    let picture = recent.get(index);
    if (!picture) {
      picture = loadImage(files[index]);
      recent.set(index, picture);
      if (recent.size > 3) recent.delete(recent.keys().next().value!);
    }
    return picture;
  };
  const self: FramesSource = {
    kind: 'frames', name: name ?? basename(dir), flat: true,
    size: size ? toSize(size) : undefined,
    async prepare() {
      const meta = (self.meta = readStore(dir));
      if (meta) {
        files = Array.from({ length: meta.frames }, (_, i) => join(dir, frameFile(i)));
        rate = fps ?? meta.fps;
        self.markers = meta.markers;
        self.size ??= meta.size ?? { width: meta.width, height: meta.height };
      } else {
        let names: string[];
        try { names = readdirSync(dir); } catch { throw new TenvideoError(`frames(): there is no folder ${dir}`); }
        files = names.filter(file => /\.(png|jpe?g|webp|avif)$/i.test(file)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).map(file => join(dir, file));
        if (!files.length) throw new TenvideoError(`frames(): no pictures in ${dir}`);
        if (!fps) throw new TenvideoError(`frames(): ${dir} is a plain folder of pictures: say how fast they play with \`fps\``);
        if (!self.size) { const first = await load(0); self.size = { width: first.width, height: first.height }; }
      }
      self.duration = files.length / rate;
    },
    async draw(ctx, frame) {
      // (the frame showing at this time; the last one is held past the end)
      const index = Math.min(files.length - 1, Math.max(0, Math.floor(frame.time * rate + EPSILON)));
      drawPicture(ctx, await load(index), frame.size.width, frame.size.height, frame.density);
    },
    describe: () => `${files.length} frames at ${rate} fps`,
    dispose() { recent.clear(); }
  };
  return self;
}
