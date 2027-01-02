// canvas.ts in a browser: its own canvas, in a worker or a page
import { host } from './host.ts';
import { Path2D, PathOp, StrokeCap, StrokeJoin } from './path.ts';

export type Canvas = OffscreenCanvas;
export type Context2D = OffscreenCanvasRenderingContext2D;
export type Image = ImageBitmap;
export type Path = Path2D;
export type PixelData = ImageData;
export type Drawable = Canvas | Image;

export { drawPicture } from '../picture.ts';
export { Path2D };
export const ImageData = globalThis.ImageData;
export const DOMMatrix = globalThis.DOMMatrix;
export const native = { PathOp, StrokeCap, StrokeJoin };

export const createCanvas = (width: number, height: number): Canvas => new OffscreenCanvas(Math.max(1, Math.round(width)), Math.max(1, Math.round(height)));

// (premultiplied, as the engine reckons with them)
export function readPixels(canvas: Canvas): Uint8ClampedArray {
  const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
  for (let i = 0; i < data.length; i += 4) {
    const alpha = data[i + 3];
    if (alpha === 255) continue;
    data[i] = (data[i] * alpha) / 255; data[i + 1] = (data[i + 1] * alpha) / 255; data[i + 2] = (data[i + 2] * alpha) / 255;
  }
  return data;
}
export const breathe = async (): Promise<void> => {};

// An image the page has, an SVG written out, a data: URL (both of which it draws too) or bytes
export async function loadImage(source: string | URL | Uint8Array): Promise<Image> {
  return source instanceof Uint8Array ? createImageBitmap(new Blob([source as Uint8Array<ArrayBuffer>])) : host().image(imageName(source));
}
// What the page is asked for it by
export const imageName = (source: string | URL): string => {
  const name = String(source);
  return name.trimStart().startsWith('<') ? `data:image/svg+xml,${encodeURIComponent(name)}` : name;
};
