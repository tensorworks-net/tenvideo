// Blurs with a direction, and sharpening.
//
//   layer(car, { effects: [directionalBlur({ angle: 90, length: 60 })] })      a streak left and right, as if moving fast
//   layer(title, { effects: [zoomBlur({ amount: tween(0.4, 0) })] })            rushing out from the middle, settling
//   layer(photo, { effects: [sharpen({ amount: 0.8 })] })
//
// The streaks are made by canvas compositing, not by visiting pixels: the picture is averaged with a copy of itself
// moved half the way, then the result with a copy moved a quarter, and so on, so a streak of n pixels takes about
// log2(n) draws, each over the whole surface (a 60 px streak at 1920×1080: seven).
import { param, type Effect, type EffectFrame } from './effect.ts';
import type { Animatable } from '../animate.ts';
import type { Surface, SurfacePool } from '../surface.ts';
import type { Vec2 } from '../types.ts';

// How many halvings a streak of `pixels` needs so that neighbouring copies are under a pixel apart
const passesFor = (pixels: number) => Math.max(1, Math.ceil(Math.log2(Math.max(2, pixels))));

// A copy of `input` smeared evenly along the vector [dx, dy] (device pixels), centred where it was: the average of
// copies spread from −half to +half the vector. `input` is left as it was.
export function streakSurface(input: Surface, [dx, dy]: Vec2, pool: SurfacePool): Surface {
  const passes = passesFor(Math.hypot(dx, dy));
  let current = input;
  // (2^passes copies, the gap between them halving: [−½, ½] of the vector covered by evenly spaced taps)
  for (let pass = 0, gap = 0.5; pass < passes; pass++, gap /= 2) {
    const next = pool.acquire(input.width, input.height), ctx = next.ctx;
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.5;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'low';
    // (whole-pixel steps where they are a pixel or more: a plain copy, much quicker than a filtered one, and the
    // taps stay as good as evenly spread)
    let ox = (dx * gap) / 2, oy = (dy * gap) / 2;
    if (Math.hypot(ox, oy) >= 1.5) { ox = Math.round(ox); oy = Math.round(oy); }
    ctx.drawImage(current.canvas, -ox, -oy);
    ctx.drawImage(current.canvas, ox, oy);
    if (current !== input) pool.release(current);
    current = next;
  }
  return current;
}

// A copy of `input` smeared towards and away from `center` (device pixels): the average of copies scaled about it
// from 1/√(1 + amount) to √(1 + amount) times
export function zoomSurface(input: Surface, center: Vec2, amount: number, pool: SurfacePool): Surface {
  const reach = Math.max(...[[0, 0], [input.width, 0], [0, input.height], [input.width, input.height]].map(([x, y]) => Math.hypot(x - center[0], y - center[1])));
  const passes = passesFor(reach * amount);
  const spread = Math.log(1 + amount);
  let current = input;
  for (let pass = 0, gap = 0.5; pass < passes; pass++, gap /= 2) {
    const next = pool.acquire(input.width, input.height), ctx = next.ctx;
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.5;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'low';
    for (const sign of [-1, 1]) {
      const scale = Math.exp((sign * spread * gap) / 2);
      ctx.setTransform(scale, 0, 0, scale, center[0] * (1 - scale), center[1] * (1 - scale));
      ctx.drawImage(current.canvas, 0, 0);
    }
    if (current !== input) pool.release(current);
    current = next;
  }
  return current;
}

export interface DirectionalBlurOptions {
  angle?: Animatable<number>;    // the direction of the streak, degrees clockwise from straight up (90: left and right). Default 90
  length?: Animatable<number>;   // how long the streak is, units, end to end. Default 40
}
// Motion blur in one direction, as a camera sees something moving fast
export function directionalBlur({ angle = 90, length = 40 }: DirectionalBlurOptions = {}): Effect {
  const vector = (frame: EffectFrame): Vec2 => {
    const a = (param(angle, frame) * Math.PI) / 180, l = Math.max(0, param(length, frame)) * frame.density;
    return [Math.sin(a) * l, -Math.cos(a) * l];
  };
  return {
    kind: 'directionalBlur',
    padding: frame => Math.max(0, param(length, frame)) / 2,
    apply(input, frame) {
      const v = vector(frame);
      return Math.hypot(v[0], v[1]) < 0.5 ? input : streakSurface(input, v, frame.pool);
    }
  };
}

export interface ZoomBlurOptions {
  amount?: Animatable<number>;   // how far the streaks reach, as a part of each point's distance from the centre. Default 0.2
  center?: Animatable<Vec2>;     // fractions of the layer's box. Default the middle
}
// A radial blur: streaks running out from a point, as when the camera rushes in
export function zoomBlur({ amount = 0.2, center = [0.5, 0.5] }: ZoomBlurOptions = {}): Effect {
  return {
    kind: 'zoomBlur',
    // (the farthest corner moves out by half the amount of its distance)
    padding: frame => (Math.max(0, param(amount, frame)) / 2) * Math.hypot(frame.size.width, frame.size.height),
    apply(input, frame) {
      const k = Math.max(0, param(amount, frame));
      if (k <= 0) return input;
      const [cx, cy] = param(center, frame);
      return zoomSurface(input, [frame.inset + cx * frame.size.width * frame.density, frame.inset + cy * frame.size.height * frame.density], k, frame.pool);
    }
  };
}

export interface SharpenOptions {
  amount?: Animatable<number>;   // how much the edges are strengthened: 0 none, 1 strong. Default 0.5
  radius?: Animatable<number>;   // the size of the detail sharpened, units. Default 1.5
}
// An unsharp mask: the picture plus the difference between it and a blurred copy of it. On the pixels; about 30 ms
// for a 1920×1080 layer.
export function sharpen({ amount = 0.5, radius = 1.5 }: SharpenOptions = {}): Effect {
  return {
    kind: 'sharpen',
    apply(input, frame) {
      const k = Math.max(0, param(amount, frame)) * 1.5, r = Math.max(0, param(radius, frame)) * frame.density;
      if (k <= 0 || r <= 0) return input;
      const soft = frame.pool.acquire(input.width, input.height);
      soft.ctx.filter = `blur(${+r.toFixed(3)}px)`;
      soft.ctx.drawImage(input.canvas, 0, 0);
      const blurred = soft.ctx.getImageData(0, 0, input.width, input.height).data;
      frame.pool.release(soft);
      const image = input.ctx.getImageData(0, 0, input.width, input.height), data = image.data;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] === 0) continue;
        data[i] += (data[i] - blurred[i]) * k;
        data[i + 1] += (data[i + 1] - blurred[i + 1]) * k;
        data[i + 2] += (data[i + 2] - blurred[i + 2]) * k;
      }
      input.ctx.putImageData(image, 0, 0);
      return input;
    }
  };
}
