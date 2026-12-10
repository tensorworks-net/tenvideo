// Transitions that uncover the second clip through a shape that grows: a sweep like a clock's hand, blinds, a
// split from the middle. And the helpers they share with the others.
//
//   sequence([one, clockWipe(), two, blinds({ slats: 10, stagger: 0.4 }), three, split({ axis: 'horizontal' }), four])
import { easeInOutCubic } from '../ease.ts';
import type { Context2D } from '../canvas.ts';
import type { Side } from '../motion.ts';
import type { Surface } from '../surface.ts';
import { clamp, type Vec2 } from '../types.ts';
import { defineTransition, type Transition, type TransitionFrame, type TransitionOptions, type TransitionSide } from './transition.ts';

// One side drawn to a surface of its own at the frame's density, for a transition that needs it as a picture (to
// warp it, blur it, cut it). Release it to `frame.pool` when done.
export function sidePicture(side: TransitionSide, frame: TransitionFrame): Surface {
  const { size, density, pool } = frame;
  const surface = pool.acquire(size.width * density, size.height * density);
  surface.ctx.setTransform(density, 0, 0, density, 0, 0);
  side.draw(surface.ctx);
  return surface;
}

// Draws a surface made by sidePicture over the box, pixel for pixel
export function placePicture(ctx: Context2D, picture: Surface, frame: TransitionFrame): void {
  ctx.drawImage(picture.canvas, 0, 0, picture.width / frame.density, picture.height / frame.density);
}

// Draws one side through a soft mask: `paint` fills the mask in units (its alpha is how much of the side shows),
// on a context set to cut the side to whatever it paints.
export function drawThrough(ctx: Context2D, side: TransitionSide, frame: TransitionFrame, paint: (mask: Context2D) => void): void {
  const picture = sidePicture(side, frame);
  picture.ctx.globalCompositeOperation = 'destination-in';
  paint(picture.ctx);
  placePicture(ctx, picture, frame);
  frame.pool.release(picture);
}

export interface ClockWipeOptions extends TransitionOptions {
  start?: number;          // where the hand starts, degrees clockwise from 12 o'clock. Default 0
  clockwise?: boolean;     // Default true
  center?: Vec2;           // the hand's pivot, fractions of the box. Default the middle
  feather?: number;        // the softness of the hand's edge, degrees. Default 0
}
// The second clip uncovered by a hand sweeping round, as on a clock
export const clockWipe = ({ start = 0, clockwise = true, center = [0.5, 0.5], feather = 0, ...options }: ClockWipeOptions = {}): Transition =>
  defineTransition('clockWipe', options, easeInOutCubic, (ctx, frame) => {
    const { from, to, progress, size } = frame;
    const cx = center[0] * size.width, cy = center[1] * size.height;
    const reach = Math.hypot(Math.max(cx, size.width - cx), Math.max(cy, size.height - cy)) + 1;
    const soft = Math.max(0, feather), base = ((start - 90) * Math.PI) / 180;
    from.draw(ctx);
    // (counter-clockwise is the same sweep seen in a mirror stood on the line from the pivot to the start)
    const turned = (mask: Context2D) => {
      mask.translate(cx, cy);
      mask.rotate(base);
      if (!clockwise) mask.scale(1, -1);
    };
    if (soft <= 0) {
      ctx.save();
      const plain = ctx.getTransform();
      turned(ctx);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, reach, 0, progress * Math.PI * 2);
      ctx.closePath();
      // (the path keeps the turn it was drawn under; the clip and the clip's contents go back to the box's own)
      ctx.setTransform(plain);
      ctx.clip();
      to.draw(ctx);
      ctx.restore();
      return;
    }
    drawThrough(ctx, to, frame, mask => {
      // The hand is a ramp `soft` degrees wide, travelling from 0° to 360° + soft. A conic gradient holds the
      // alpha at each angle: 1 behind the ramp, 0 ahead of it.
      const edge = progress * (360 + soft);
      const alphaAt = (angle: number) => clamp((edge - angle) / soft);
      turned(mask);
      const ramp = mask.createConicGradient(0, 0, 0);
      const marks = [0, 360, edge - soft, edge].filter(a => a >= 0 && a <= 360).sort((a, b) => a - b);
      for (const angle of marks) ramp.addColorStop(angle / 360, `rgba(0, 0, 0, ${alphaAt(angle)})`);
      mask.fillStyle = ramp;
      mask.fillRect(-reach, -reach, reach * 2, reach * 2);
    });
  });

export interface BlindsOptions extends TransitionOptions {
  slats?: number;          // Default 12
  from?: Side;             // the edge of each slat it opens from: top or bottom for slats across, left or right for slats down. Default top
  stagger?: number;        // how far behind the first slat the last one starts, as a part of the whole. Default 0 (all together)
}
// The second clip seen through slats that open, like venetian blinds
export const blinds = ({ slats = 12, from: side = 'top', stagger = 0, ...options }: BlindsOptions = {}): Transition =>
  defineTransition('blinds', options, easeInOutCubic, (ctx, { from, to, progress, size }) => {
    const across = side === 'top' || side === 'bottom', count = Math.max(1, Math.round(slats));
    const length = across ? size.height : size.width, slat = length / count, lag = clamp(stagger, 0, 0.95);
    from.draw(ctx);
    ctx.save();
    ctx.beginPath();
    for (let i = 0; i < count; i++) {
      // (the slats open in turn from the side they open from)
      const order = side === 'top' || side === 'left' ? i : count - 1 - i;
      const own = clamp((progress - (count > 1 ? (lag * order) / (count - 1) : 0)) / (1 - lag));
      const open = slat * own, at = i * slat + (side === 'bottom' || side === 'right' ? slat - open : 0);
      if (across) ctx.rect(0, at, size.width, open); else ctx.rect(at, 0, open, size.height);
    }
    ctx.clip();
    to.draw(ctx);
    ctx.restore();
  });

export interface SplitOptions extends TransitionOptions {
  axis?: 'vertical' | 'horizontal';   // the line the picture splits along: vertical opens left and right, like barn doors. Default vertical
  from?: 'center' | 'edges';          // the second clip spreads from the middle line, or closes in from both edges. Default center
  doors?: boolean;                    // the first clip's two halves slide away instead of being wiped. Default false
  feather?: number;                   // the softness of the edges, units (not with doors). Default 0
}
// The picture split in two along a line through the middle, opening onto the second clip (barn doors)
export const split = ({ axis = 'vertical', from: origin = 'center', doors = false, feather = 0, ...options }: SplitOptions = {}): Transition =>
  defineTransition('split', options, easeInOutCubic, (ctx, frame) => {
    const { from, to, progress, size } = frame;
    const vertical = axis === 'vertical', length = vertical ? size.width : size.height, half = length / 2;
    if (doors) {
      // the second clip beneath, the first's halves sliding out over it
      to.draw(ctx);
      for (const sign of [-1, 1]) {
        ctx.save();
        // (moved first, so the half and its clip go together)
        const shift = sign * half * progress;
        if (vertical) ctx.translate(shift, 0); else ctx.translate(0, shift);
        ctx.beginPath();
        if (vertical) ctx.rect(sign < 0 ? 0 : half, 0, half, size.height); else ctx.rect(0, sign < 0 ? 0 : half, size.width, half);
        ctx.clip();
        from.draw(ctx);
        ctx.restore();
      }
      return;
    }
    from.draw(ctx);
    const soft = Math.max(0, feather);
    // how far from the middle line the second clip shows (from the middle), or the first still does (from the edges)
    const open = progress * (half + soft);
    const band = origin === 'center' ? open : half + soft - open;
    if (soft <= 0) {
      ctx.save();
      ctx.beginPath();
      if (origin === 'center') { if (vertical) ctx.rect(half - band, 0, band * 2, size.height); else ctx.rect(0, half - band, size.width, band * 2); }
      else if (vertical) { ctx.rect(0, 0, half - band, size.height); ctx.rect(half + band, 0, half - band, size.height); }
      else { ctx.rect(0, 0, size.width, half - band); ctx.rect(0, half + band, size.width, half - band); }
      ctx.clip();
      to.draw(ctx);
      ctx.restore();
      return;
    }
    drawThrough(ctx, to, frame, mask => {
      // (a ramp across the whole length, symmetric about the middle; a gradient holds its end colours beyond its ends)
      const ramp = vertical ? mask.createLinearGradient(0, 0, size.width, 0) : mask.createLinearGradient(0, 0, 0, size.height);
      // distances from the middle: within `band - soft` one way, beyond `band` the other, a ramp between
      const alpha = (at: number) => { const t = clamp((band - Math.abs(at - half)) / soft); return origin === 'center' ? t : 1 - t; };
      const marks = [0, length, half - band, half - band + soft, half + band - soft, half + band, half].filter(v => v >= 0 && v <= length).sort((a, b) => a - b);
      for (const mark of marks) ramp.addColorStop(mark / length, `rgba(0, 0, 0, ${alpha(mark)})`);
      mask.fillStyle = ramp;
      mask.fillRect(0, 0, size.width, size.height);
    });
  });
