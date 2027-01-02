// A picture from a file, a URL, a data: URL, an SVG string or bytes. PNG, JPEG, WebP, AVIF, GIF (first frame)
// and SVG. Its size in units is its size in pixels unless `size` says otherwise (an SVG, or a 2× asset).
import { drawPicture, loadImage, type Image } from '../canvas.ts';
import { fileName } from '../files.ts';
import { idle } from '../idle.ts';
import { statedSize } from '../picture-size.ts';
import type { Source } from '../source.ts';
import { toSize, type Size, type SizeLike } from '../types.ts';

export interface ImageOptions {
  name?: string;
  size?: SizeLike;       // default: the image's pixel size
}

export function image(src: string | URL | Buffer | Uint8Array, { name, size }: ImageOptions = {}): Source {
  let picture: Promise<Image> | undefined, own: Size | undefined;
  const label = typeof src === 'string' && src.length < 200 && !src.trimStart().startsWith('<') && !src.startsWith('data:') ? fileName(src) : src instanceof URL ? fileName(src.pathname) : undefined;
  // (one from the web is fetched once, before the first frame)
  const web = /^https?:/i.test(src instanceof URL ? src.href : typeof src === 'string' ? src : '');
  const self: Source = {
    kind: 'image', name: name ?? label, flat: true,
    size: size ? toSize(size) : undefined,
    async prepare() {
      own ??= await statedSize(src) ?? await (picture ??= loadImage(src));
      self.size ??= { width: own.width, height: own.height };
    },
    // (decoded where it is seen and let go of afterward: a film can have hundreds, of fifty megabytes each)
    draw: (ctx, frame) => idle.draw(self, frame.frame, 0, () => { if (!web) picture = undefined; }, async () =>
      drawPicture(ctx, await (picture ??= loadImage(src)), frame.size.width, frame.size.height, frame.density)),
    describe: () => (own ? `${own.width}×${own.height}` : ''),
    dispose() { idle.forget(self); picture = undefined; }
  };
  return self;
}
