// Scratch surfaces. Compositing needs offscreen canvases all the time (a layer flattened before its effects, a
// transition's two sides), and a 4K one is 33 MB, so they are handed out from a pool and given back, not made
// and dropped every frame.
import { createCanvas, type Canvas, type Context2D } from './canvas.ts';
import { TenvideoError } from './types.ts';

export interface Surface {
  readonly canvas: Canvas;
  readonly ctx: Context2D;
  readonly width: number;    // device pixels
  readonly height: number;
}

// the largest surface side Tenvideo will allocate (Skia's own limit is higher; this catches runaway sizes)
export const MAX_SURFACE = 16384;

export class SurfacePool {
  private idle = new Map<string, Surface[]>();
  private idleBytes = 0;
  private readonly budget: number;
  created = 0;
  live = 0;

  // `budget`: bytes of idle surfaces kept for reuse before the oldest are dropped
  constructor({ budget = 768 * 1024 * 1024 }: { budget?: number } = {}) {
    this.budget = budget;
  }

  // a transparent surface with a context in its default state
  acquire(width: number, height: number): Surface {
    const w = Math.max(1, Math.ceil(width)), h = Math.max(1, Math.ceil(height));
    if (w > MAX_SURFACE || h > MAX_SURFACE) throw new TenvideoError(`a ${w}×${h} surface was asked for: larger than ${MAX_SURFACE} px (a layer scaled up very far with effects on it?)`);
    this.live++;
    const stack = this.idle.get(`${w}x${h}`);
    const reused = stack?.pop();
    if (reused) {
      this.idleBytes -= w * h * 4;
      reused.ctx.reset();
      return reused;
    }
    this.created++;
    const canvas = createCanvas(w, h);
    return { canvas, ctx: canvas.getContext('2d'), width: w, height: h };
  }

  release(surface: Surface | undefined): void {
    if (!surface) return;
    this.live--;
    const key = `${surface.width}x${surface.height}`;
    let stack = this.idle.get(key);
    if (!stack) this.idle.set(key, (stack = []));
    stack.push(surface);
    this.idleBytes += surface.width * surface.height * 4;
    // over budget: forget idle surfaces of other sizes first (the size just used is the likeliest to be wanted again)
    if (this.idleBytes > this.budget) {
      for (const [size, others] of this.idle) {
        if (size === key) continue;
        while (others.length && this.idleBytes > this.budget) { const dropped = others.pop()!; this.idleBytes -= dropped.width * dropped.height * 4; }
        if (!others.length) this.idle.delete(size);
        if (this.idleBytes <= this.budget) break;
      }
      while (stack.length > 1 && this.idleBytes > this.budget) { stack.pop(); this.idleBytes -= surface.width * surface.height * 4; }
    }
  }

  clear(): void {
    this.idle.clear();
    this.idleBytes = 0;
  }
}
