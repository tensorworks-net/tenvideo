import type { Context2D, Drawable } from './canvas.ts';

// Draws a picture (an image, a decoded video frame, another canvas) over the box (0, 0) to (width, height),
// filtered for how much it is being shrunk: `density` is the context's device pixels per unit.
export function drawPicture(ctx: Context2D, picture: Drawable, width: number, height: number, density: number): void {
  const shrink = (width * density) / Math.max(1, picture.width);
  ctx.imageSmoothingEnabled = true;
  // (cubic for near 1:1 and enlarging; mipmaps once it is under about half size, where cubic alone would alias)
  ctx.imageSmoothingQuality = shrink < 0.55 ? 'medium' : 'high';
  ctx.drawImage(picture, 0, 0, width, height);
}
