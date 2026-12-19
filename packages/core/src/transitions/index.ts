// The transitions that come with the core. More are beside this file: shapes that grow to uncover the second clip
// (wipes.ts: clockWipe, blinds, split) and turns in space (perspective.ts: flip, cube).
import { ImageData, readPixels } from '../canvas.ts';
import { mixBytes } from '../deep.ts';
import { streakSurface } from '../effects/blurs.ts';
import { easeInOutCubic, easeInOutQuart, linear } from '../ease.ts';
import type { Side } from '../motion.ts';
import { clamp, type Vec2 } from '../types.ts';
import { defineTransition, type Transition, type TransitionFrame, type TransitionOptions, type TransitionSide } from './transition.ts';
import { drawThrough, placePicture, sidePicture } from './wipes.ts';

export * from './transition.ts';
export * from './wipes.ts';
export * from './perspective.ts';

// One side mixed with another picture in linear light, `amount` of the way to it, and drawn: `paint` makes the
// other picture on a surface of the same size (deep.ts)
function mixLinear(ctx: Parameters<Transition['draw']>[0], side: TransitionSide, frame: TransitionFrame, amount: number, paint: (other: ReturnType<typeof sidePicture>) => void): void {
  const picture = sidePicture(side, frame), other = frame.pool.acquire(picture.width, picture.height);
  paint(other);
  const image = new ImageData(picture.width, picture.height);
  mixBytes(image.data, readPixels(picture.canvas), readPixels(other.canvas), amount);
  picture.ctx.putImageData(image, 0, 0);
  placePicture(ctx, picture, frame);
  frame.pool.release(picture);
  frame.pool.release(other);
}

// A dissolve: an exact mix of the two pictures
export const crossfade = (options: TransitionOptions = {}): Transition =>
  defineTransition('crossfade', options, linear, (ctx, frame) => {
    const { from, to, progress } = frame;
    if (frame.linear) {
      mixLinear(ctx, from, frame, progress, other => { other.ctx.setTransform(frame.density, 0, 0, frame.density, 0, 0); to.draw(other.ctx); });
      return;
    }
    from.draw(ctx, 1 - progress);
    // (added, not laid over: the two weights sum to one, so nothing dims in the middle)
    ctx.globalCompositeOperation = 'lighter';
    to.draw(ctx, progress);
  });

// Through a colour: the first clip fades to it, the second fades up from it
export const dip = ({ color = '#000', ...options }: TransitionOptions & { color?: string } = {}): Transition =>
  defineTransition('dip', { duration: 0.8, ...options }, linear, (ctx, frame) => {
    const { from, to, progress, size } = frame;
    if (frame.linear) {
      mixLinear(ctx, progress < 0.5 ? from : to, frame, progress < 0.5 ? progress * 2 : (1 - progress) * 2, other => { other.ctx.fillStyle = color; other.ctx.fillRect(0, 0, other.width, other.height); });
      return;
    }
    (progress < 0.5 ? from : to).draw(ctx);
    ctx.globalAlpha = progress < 0.5 ? progress * 2 : (1 - progress) * 2;
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, size.width, size.height);
  });

export type Corner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
export interface WipeOptions extends TransitionOptions {
  from?: Side | Corner;   // where the edge sets off. From a corner, the edge lies along the other diagonal. Default left
  angle?: number;         // …or the direction it travels, degrees clockwise from straight up (90: rightwards), instead of `from`
  feather?: number;       // the softness of the edge, units. Default 0
}
// The second clip uncovered by a straight edge crossing the frame
export const wipe = ({ from: side = 'left', angle, feather = 0, ...options }: WipeOptions = {}): Transition =>
  defineTransition('wipe', options, easeInOutCubic, (ctx, frame) => {
    const { from, to, progress, size } = frame, { width: w, height: h } = size;
    // the direction of travel, as a unit vector
    let dx: number, dy: number;
    if (angle !== undefined) { const a = (angle * Math.PI) / 180; dx = Math.sin(a); dy = -Math.cos(a); }
    else if (side.includes('-')) {
      const sx = side.endsWith('left') ? 1 : -1, sy = side.startsWith('top') ? 1 : -1, length = Math.hypot(w, h);
      dx = (sx * h) / length; dy = (sy * w) / length;
    } else [dx, dy] = side === 'left' ? [1, 0] : side === 'right' ? [-1, 0] : side === 'top' ? [0, 1] : [0, -1];
    // how far along that direction the frame's corners lie; the edge travels from the nearest to past the farthest
    // by its own softness, so the second clip is wholly hidden at the start and wholly shown at the end
    const along = [[0, 0], [w, 0], [w, h], [0, h]].map(([x, y]) => x * dx + y * dy);
    const near = Math.min(...along), soft = Math.max(0, feather);
    const edge = near + progress * (Math.max(...along) - near + soft);
    from.draw(ctx);
    if (progress <= 0) return;
    if (soft <= 0) {
      // (the half of the plane behind the edge, as a quad far bigger than the frame)
      const big = w + h, nx = -dy, ny = dx, ex = edge * dx, ey = edge * dy;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(ex + nx * big, ey + ny * big);
      ctx.lineTo(ex - nx * big, ey - ny * big);
      ctx.lineTo(ex - nx * big - dx * big * 2, ey - ny * big - dy * big * 2);
      ctx.lineTo(ex + nx * big - dx * big * 2, ey + ny * big - dy * big * 2);
      ctx.closePath();
      ctx.clip();
      to.draw(ctx);
      ctx.restore();
      return;
    }
    drawThrough(ctx, to, frame, mask => {
      // opaque behind the edge, fading out across `soft` units up to it (a gradient holds its end colours beyond its ends)
      const ramp = mask.createLinearGradient((edge - soft) * dx, (edge - soft) * dy, edge * dx, edge * dy);
      ramp.addColorStop(0, '#000');
      ramp.addColorStop(1, 'rgba(0, 0, 0, 0)');
      mask.fillStyle = ramp;
      mask.fillRect(0, 0, w, h);
    });
  });

const offsetOf = (side: Side, w: number, h: number): Vec2 => (side === 'left' ? [-w, 0] : side === 'right' ? [w, 0] : side === 'top' ? [0, -h] : [0, h]);

// The second clip pushes the first out: it comes in from a side as the first leaves by the other
export const push = ({ from: side = 'right', ...options }: TransitionOptions & { from?: Side } = {}): Transition =>
  defineTransition('push', options, easeInOutCubic, (ctx, { from, to, progress, size }) => {
    const [dx, dy] = offsetOf(side, size.width, size.height);
    ctx.save(); ctx.translate(-dx * progress, -dy * progress); from.draw(ctx); ctx.restore();
    ctx.save(); ctx.translate(dx * (1 - progress), dy * (1 - progress)); to.draw(ctx); ctx.restore();
  });

export interface CoverOptions extends TransitionOptions {
  from?: Side;        // the side the second clip comes in from. Default right
  shift?: number;     // how far the first clip drifts the same way meanwhile, as a part of the frame. Default 0 (it stays)
  dim?: number;       // how dark the first clip gets by the end, 0 to 1. Default 0
}
// The second clip slides in over the first. With `shift` and `dim`, the first drifts back and darkens as it is
// covered, as a phone's screens do: cover({ shift: 0.3, dim: 0.4 })
export const cover = ({ from: side = 'right', shift = 0, dim = 0, ...options }: CoverOptions = {}): Transition =>
  defineTransition('cover', options, easeInOutCubic, (ctx, { from, to, progress, size }) => {
    const [dx, dy] = offsetOf(side, size.width, size.height);
    ctx.save();
    ctx.translate(-dx * shift * progress, -dy * shift * progress);
    from.draw(ctx);
    if (dim > 0) { ctx.globalAlpha = clamp(dim) * progress; ctx.fillStyle = '#000'; ctx.fillRect(0, 0, size.width, size.height); }
    ctx.restore();
    ctx.translate(dx * (1 - progress), dy * (1 - progress));
    to.draw(ctx);
  });

// The first clip slides away off the second, uncovering it: cover the other way round. `from` is the side the first
// leaves by; with `shift` and `dim`, the second comes forward from a little way back and out of the dark.
export const uncover = ({ from: side = 'left', shift = 0, dim = 0, ...options }: CoverOptions = {}): Transition =>
  defineTransition('uncover', options, easeInOutCubic, (ctx, { from, to, progress, size }) => {
    const [dx, dy] = offsetOf(side, size.width, size.height), rest = 1 - progress;
    ctx.save();
    ctx.translate(-dx * shift * rest, -dy * shift * rest);
    to.draw(ctx);
    if (dim > 0) { ctx.globalAlpha = clamp(dim) * rest; ctx.fillStyle = '#000'; ctx.fillRect(0, 0, size.width, size.height); }
    ctx.restore();
    ctx.translate(dx * progress, dy * progress);
    from.draw(ctx);
  });

export interface WhipOptions extends TransitionOptions {
  from?: Side;        // the side the second clip comes in from. Default right
  blur?: number;      // how long the streaks are at the fastest moment, as a part of the frame's width (or height). Default 0.15
}
// A whip pan: a fast push, the pictures streaked along the way they move
export function whip({ from: side = 'right', blur = 0.15, ...options }: WhipOptions = {}): Transition {
  const transition: Transition = defineTransition('whip', { duration: 0.45, ...options }, easeInOutQuart, (ctx, frame) => {
    const { from, to, progress, size, density, pool, time, duration } = frame;
    const [dx, dy] = offsetOf(side, size.width, size.height);
    // streaked by how fast it is moving now, against how fast it moves at its fastest
    const speed = speedAt(transition, duration > 0 ? time / duration : 0) / fastest(transition);
    const length = clamp(blur, 0, 1) * speed * density, sx = dx * length, sy = dy * length;
    // the pushed frame, as a picture with room round it for the streaks, its edge pixels repeated into the room
    // (so the frame's edges smear into themselves, not into the dark)
    const mx = Math.ceil(Math.abs(sx) / 2) + 1, my = Math.ceil(Math.abs(sy) / 2) + 1;
    const pw = Math.ceil(size.width * density), ph = Math.ceil(size.height * density);
    const both = pool.acquire(pw + mx * 2, ph + my * 2), b = both.ctx;
    b.setTransform(density, 0, 0, density, mx, my);
    b.save(); b.translate(-dx * progress, -dy * progress); from.draw(b); b.restore();
    b.save(); b.translate(dx * (1 - progress), dy * (1 - progress)); to.draw(b); b.restore();
    b.resetTransform();
    b.drawImage(both.canvas, mx, my, 1, ph, 0, my, mx, ph);
    b.drawImage(both.canvas, mx + pw - 1, my, 1, ph, mx + pw, my, mx, ph);
    b.drawImage(both.canvas, 0, my, both.width, 1, 0, 0, both.width, my);
    b.drawImage(both.canvas, 0, my + ph - 1, both.width, 1, 0, my + ph, both.width, my);
    const streaked = Math.hypot(sx, sy) > 0.5 ? streakSurface(both, [sx, sy], pool) : both;
    ctx.drawImage(streaked.canvas, mx, my, pw, ph, 0, 0, pw / density, ph / density);
    if (streaked !== both) pool.release(streaked);
    pool.release(both);
  });
  return transition;
}

// how fast a transition's eased progress is changing at `t` (0–1 of its time), and at its fastest
const speedAt = (transition: Transition, t: number) => {
  const step = 1 / 240, a = clamp(t - step), b = clamp(t + step);
  return b > a ? Math.abs(transition.ease(b) - transition.ease(a)) / (b - a) : 0;
};
const fastest = (transition: Transition) => {
  let most = 1e-6;
  for (let i = 0; i <= 64; i++) most = Math.max(most, speedAt(transition, i / 64));
  return most;
};

// The second clip uncovered by a growing circle about `center` (fractions of the frame)
export const irisWipe = ({ center = [0.5, 0.5], ...options }: TransitionOptions & { center?: Vec2 } = {}): Transition =>
  defineTransition('iris', options, easeInOutCubic, (ctx, { from, to, progress, size }) => {
    const cx = center[0] * size.width, cy = center[1] * size.height;
    from.draw(ctx);
    ctx.beginPath();
    ctx.arc(cx, cy, Math.hypot(Math.max(cx, size.width - cx), Math.max(cy, size.height - cy)) * progress, 0, Math.PI * 2);
    ctx.clip();
    to.draw(ctx);
  });

// A dissolve while both clips grow: the first up to `amount` times its size as it goes, the second from 1/amount
export const zoom = ({ amount = 1.4, ...options }: TransitionOptions & { amount?: number } = {}): Transition =>
  defineTransition('zoom', options, easeInOutCubic, (ctx, { from, to, progress, size }) => {
    const about = (scale: number) => { ctx.translate(size.width / 2, size.height / 2); ctx.scale(scale, scale); ctx.translate(-size.width / 2, -size.height / 2); };
    ctx.save(); about(1 + (amount - 1) * progress); from.draw(ctx, 1 - progress); ctx.restore();
    ctx.globalCompositeOperation = 'lighter';
    about(1 / amount + (1 - 1 / amount) * progress);
    to.draw(ctx, progress);
  });
