// glyphs.ts in a browser, whose canvas places letters by parts of a pixel itself when asked to
type Context = OffscreenCanvasRenderingContext2D;

function exact(ctx: Context, draw: () => void): void {
  const before = ctx.textRendering;
  ctx.textRendering = 'geometricPrecision';
  draw();
  ctx.textRendering = before;
}
export const fillTextExact = (ctx: Context, text: string, x: number, y: number): void => exact(ctx, () => ctx.fillText(text, x, y));
export const strokeTextExact = (ctx: Context, text: string, x: number, y: number): void => exact(ctx, () => ctx.strokeText(text, x, y));
