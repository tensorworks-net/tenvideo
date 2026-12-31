// A picture from a file, a URL, a data: URL, an SVG string or bytes. PNG, JPEG, WebP, AVIF, GIF (first frame)
// and SVG. Its size in units is its size in pixels unless `size` says otherwise (an SVG, or a 2× asset).
import { drawPicture, loadImage, type Image } from '../canvas.ts';
import { fileName } from '../files.ts';
import type { Source } from '../source.ts';
import { toSize, type SizeLike } from '../types.ts';

export interface ImageOptions {
  name?: string;
  size?: SizeLike;       // default: the image's pixel size
}

export function image(src: string | URL | Buffer | Uint8Array, { name, size }: ImageOptions = {}): Source {
  let picture: Image | undefined;
  const label = typeof src === 'string' && src.length < 200 && !src.trimStart().startsWith('<') && !src.startsWith('data:') ? fileName(src) : src instanceof URL ? fileName(src.pathname) : undefined;
  const self: Source = {
    kind: 'image', name: name ?? label, flat: true,
    size: size ? toSize(size) : undefined,
    async prepare() {
      picture ??= await loadImage(src);
      self.size ??= { width: picture.width, height: picture.height };
    },
    draw(ctx, frame) {
      if (picture) drawPicture(ctx, picture, frame.size.width, frame.size.height, frame.density);
    },
    describe: () => (picture ? `${picture.width}×${picture.height}` : ''),
    dispose() { picture = undefined; }
  };
  return self;
}
