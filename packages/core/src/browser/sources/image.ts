// sources/image.ts in a browser: the page decodes. An editor has its film made again at every change, so a picture stays for the
// next one: those of the frame before do, and others while there is room.
import { drawPicture } from '../../canvas.ts';
import { probe } from '../../ffmpeg.ts';
import { fileName } from '../../files.ts';
import { Idle } from '../../idle.ts';
import type { Source } from '../../source.ts';
import type { ImageOptions } from '../../sources/image.ts';
import { TenvideoError, toSize, type Size } from '../../types.ts';
import { imageName, loadImage } from '../canvas.ts';
import { whenReady } from '../host.ts';

const pictures = new Map<unknown, Promise<ImageBitmap>>(), idle = new Idle({ patience: 1, room: 256 * 1024 * 1024 });

// (known before any of it is decoded, unless all there is of it is its bytes)
async function sizeOf(src: string | URL | Uint8Array): Promise<Size> {
  if (src instanceof Uint8Array) { const one = await loadImage(src), { width, height } = one; one.close(); return { width, height }; }
  const { video } = await probe(imageName(src));
  if (!video) throw new TenvideoError('This browser cannot show that picture.');
  return { width: video.width, height: video.height };
}

export function image(src: string | URL | Uint8Array, { name, size }: ImageOptions = {}): Source {
  const from = src instanceof Uint8Array ? src : imageName(src), named = typeof from === 'string' && from.length < 200 && !from.startsWith('data:');
  let own: Size = { width: 1, height: 1 }, wrong: unknown;
  const picture = () => {
    let loaded = pictures.get(from);
    if (!loaded) {
      pictures.set(from, (loaded = loadImage(src)));
      loaded.catch(() => pictures.delete(from));
    }
    return loaded;
  };
  const withIt = (frame: number, use: () => Promise<unknown>) => idle.draw(from, frame, own.width * own.height * 4,
    () => { void pictures.get(from)?.then(one => one.close(), () => {}); pictures.delete(from); }, use);
  const self: Source = {
    kind: 'image', name: name ?? (named ? fileName(from) : undefined), flat: true,
    size: size ? toSize(size) : undefined,
    async prepare() {
      // (as for a video: one that this browser cannot show is missed where it would be seen, and nowhere else)
      try { own = await sizeOf(src); } catch (error) { wrong = error; }
      self.size ??= own;
    },
    draw: async (ctx, { frame, size, density }) => {
      if (wrong) throw wrong;
      await withIt(frame, async () => drawPicture(ctx, await picture() as unknown as Parameters<typeof drawPicture>[1], size.width, size.height, density));
    },
    describe: () => `${own.width}×${own.height}`
  };
  whenReady(self, (_, frame) => { if (!wrong) void withIt(frame, picture).catch(() => {}); });
  return self;
}
