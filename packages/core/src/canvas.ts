// The drawing surface. Everything in Tenvideo draws with the standard Canvas 2D API; this file is the one place
// that says whose. In Node it is Skia, through @napi-rs/canvas (prebuilt for Linux, macOS and Windows, no system
// libraries to install). Sources, effects and transitions should use what is exported here and the standard
// context methods, so they keep working if the backend ever changes; `native` is the escape hatch for modules
// that need something only the backend has (Lottie's player, PDF, text shaping settings).
import { readFileSync } from 'node:fs';
import * as native from '@napi-rs/canvas';
// (fonts.ts uses this file too; fontInfo is only called once both are loaded)
import { fontInfo } from './fonts.ts';
import { TenvideoError } from './types.ts';

export type Canvas = native.Canvas;
export type Context2D = native.SKRSContext2D;
export type Image = native.Image;
export type Path = native.Path2D;
export type PixelData = native.ImageData;
// anything drawImage takes
export type Drawable = Canvas | Image;

export const createCanvas = (width: number, height: number): Canvas => native.createCanvas(Math.max(1, Math.round(width)), Math.max(1, Math.round(height)));
export const Path2D = native.Path2D;
export const ImageData = native.ImageData;
export const DOMMatrix = native.DOMMatrix;
export { native };

// A canvas's pixels as it holds them: premultiplied sRGB bytes, row by row from the top left. They are a copy in
// memory of its own, and that memory is given back only when the garbage collector has seen the copy go and the
// event loop has then turned (it is freed by a callback, and callbacks wait for whatever is running to pause).
// Code that reads picture after picture without pausing, as a render does, would hold every one of them: gigabytes
// in a second of 4K frames. So what is read is counted here, and such code awaits breathe() between pictures,
// which pauses for one turn of the loop once enough has piled up.
let unreleased = 0;
export function readPixels(canvas: Canvas): Buffer {
  const data = canvas.data();
  unreleased += data.length;
  return data;
}
export async function breathe(): Promise<void> {
  if (unreleased < 192e6) return;
  unreleased = 0;
  await new Promise<void>(resolve => setImmediate(resolve));
}

// An image from a file path, a URL, a data: URL, an SVG string or bytes
export async function loadImage(source: string | URL | Buffer | Uint8Array): Promise<Image> {
  try {
    // (an SVG written out as text is given as bytes: as a string the backend would take it for a path or a URL)
    return await native.loadImage(typeof source === 'string' && source.trimStart().startsWith('<') ? Buffer.from(source) : source);
  } catch (error) {
    const what = typeof source === 'string' ? (source.length > 120 ? `${source.slice(0, 117)}…` : source) : source instanceof URL ? source.href : 'the image data';
    throw new TenvideoError(`could not load the image ${what}: ${(error as Error).message}`);
  }
}

// Makes a font file usable by family name in `font` strings and text sources. Fonts installed on the machine are
// there already, but a render that should look the same everywhere registers the files it uses.
// Each file is registered with the weight and style it says it has, so several files of one family (a regular
// and a bold) are told apart; without them the canvas draws the last one registered for every weight.
export function registerFont(path: string, family?: string): void {
  let face: ReturnType<typeof fontInfo> = {};
  try { face = fontInfo(readFileSync(path)); } catch { /* (unreadable here: the canvas reports it below) */ }
  const descriptors = { weight: face.weight ?? 400, style: face.italic ? 'italic' as const : 'normal' as const };
  if (!native.GlobalFonts.registerFromPath(path, family, descriptors)) throw new TenvideoError(`could not register the font ${path}`);
}
export const registerFontsFromDir = (dir: string): number => native.GlobalFonts.loadFontsFromDir(dir);
export const hasFont = (family: string): boolean => native.GlobalFonts.has(family);

// Draws a picture (an image, a decoded video frame, another canvas) over the box (0, 0) to (width, height),
// filtered for how much it is being shrunk: `density` is the context's device pixels per unit.
export function drawPicture(ctx: Context2D, picture: Drawable, width: number, height: number, density: number): void {
  const shrink = (width * density) / Math.max(1, picture.width);
  ctx.imageSmoothingEnabled = true;
  // (cubic for near 1:1 and enlarging; mipmaps once it is under about half size, where cubic alone would alias)
  ctx.imageSmoothingQuality = shrink < 0.55 ? 'medium' : 'high';
  ctx.drawImage(picture, 0, 0, width, height);
}
