// Effects that move the layer's picture about: pinned to four points, turned in space, mirrored, repeated.
//
//   layer(screenshot, { effects: [cornerPin({ topLeft: [120, 40], topRight: [1700, 160], bottomRight: [1650, 980], bottomLeft: [90, 1040] })] })
//   layer(card, { effects: [tilt({ rotateY: tween(-30, 30, { duration: 4 }) })] })
//   layer(photo, { effects: [mirror({ keep: 'left' })] })
//   layer(product, { effects: [reflection({ length: 0.4 })] })
//   layer(logo, { effects: [tile({ columns: 4, rows: 3, mirror: true })] })
//
// cornerPin and tilt draw with true perspective (warp.ts), so lines stay straight and text on the picture can
// still be read; they cost about 30–60 ms for a 1920×1080 layer.
import { param, type Effect, type EffectFrame } from './effect.ts';
import type { Animatable } from '../animate.ts';
import type { Side } from '../motion.ts';
import type { Surface } from '../surface.ts';
import type { Vec2 } from '../types.ts';
import { clamp } from '../types.ts';
import { drawQuad, mapPoint, quadToQuad, turnCorners, type Quad } from '../warp.ts';

// how far a quad (in units of the layer's box) reaches outside the box, at most
const overshoot = (quad: Quad, frame: EffectFrame) =>
  Math.max(0, ...quad.flatMap(([x, y]) => [-x, x - frame.size.width, -y, y - frame.size.height]));

// The surface redrawn with the layer's box moved to `quad` (units of the box). What lies around the box (a shadow
// from an effect before this one) goes along with it, by the same map, where it can.
function pinned(input: Surface, frame: EffectFrame, quad: Quad, shade = 0): Surface {
  const { density: k, inset, size, pool } = frame;
  const toDevice = ([x, y]: Vec2): Vec2 => [inset + x * k, inset + y * k];
  const box: Quad = [[0, 0], [size.width, 0], [size.width, size.height], [0, size.height]];
  const target = quad.map(toDevice) as unknown as Quad, from = box.map(toDevice) as unknown as Quad;
  const out = pool.acquire(input.width, input.height);
  const whole: Quad = [[0, 0], [input.width, 0], [input.width, input.height], [0, input.height]];
  const map = inset > 0 ? quadToQuad(from, target) : undefined;
  const around = map ? whole.map(p => mapPoint(map, p)) : undefined;
  if (map && around?.every(Boolean)) drawQuad(out.ctx, input.canvas, around as unknown as Quad, { pool, shade });
  else drawQuad(out.ctx, input.canvas, target, { pool, shade, source: { x: inset, y: inset, width: size.width * k, height: size.height * k } });
  return out;
}

export interface CornerPinOptions {
  topLeft?: Animatable<Vec2>;       // where each corner of the layer's box goes, in units of the box. Default where it is
  topRight?: Animatable<Vec2>;
  bottomRight?: Animatable<Vec2>;
  bottomLeft?: Animatable<Vec2>;
}
// The layer's four corners moved to four points, the picture following in perspective: a screenshot laid onto a
// phone in a photo, a sign onto a wall. The points can lie outside the box.
export function cornerPin({ topLeft, topRight, bottomRight, bottomLeft }: CornerPinOptions = {}): Effect {
  const quadAt = (frame: EffectFrame): Quad => {
    const { width: w, height: h } = frame.size;
    return [topLeft ? param(topLeft, frame) : [0, 0], topRight ? param(topRight, frame) : [w, 0], bottomRight ? param(bottomRight, frame) : [w, h], bottomLeft ? param(bottomLeft, frame) : [0, h]];
  };
  return {
    kind: 'cornerPin',
    padding: frame => overshoot(quadAt(frame), frame),
    apply: (input, frame) => pinned(input, frame, quadAt(frame))
  };
}

export interface TiltOptions {
  rotateX?: Animatable<number>;    // degrees about the horizontal axis; positive takes the top away. Default 0
  rotateY?: Animatable<number>;    // degrees about the vertical axis; positive takes the right side away. Default 0
  distance?: Animatable<number>;   // the camera's distance from the layer, units: nearer is a stronger perspective. Default twice the box's longer side
  origin?: Animatable<Vec2>;       // the point turned about, as fractions of the box. Default the middle
  shade?: Animatable<number>;      // how much darker it gets as it turns edge on, 0 to 1. Default 0
}
// The layer turned in space and seen in perspective, like CSS's rotateX and rotateY. Turned past 90°, its back
// shows (mirrored).
export function tilt({ rotateX = 0, rotateY = 0, distance, origin = [0.5, 0.5], shade = 0 }: TiltOptions = {}): Effect {
  const turned = (frame: EffectFrame) =>
    turnCorners(frame.size, { rotateX: param(rotateX, frame), rotateY: param(rotateY, frame), distance: distance === undefined ? undefined : param(distance, frame), origin: param(origin, frame), center: param(origin, frame) });
  return {
    kind: 'tilt',
    padding: frame => { const { corners } = turned(frame); return corners ? overshoot(corners, frame) : 0; },
    apply(input, frame) {
      const { corners, facing } = turned(frame);
      if (!corners) return frame.pool.acquire(input.width, input.height);
      return pinned(input, frame, corners, clamp(param(shade, frame)) * (1 - Math.abs(facing)));
    }
  };
}

export interface MirrorOptions {
  keep?: Side;                      // the half that is kept and reflected over the other. Default left
  position?: Animatable<number>;    // where the mirror stands across the box, 0 to 1. Default 0.5 (the middle)
}
// The layer folded about a line: one side kept and reflected over the other, so the two match
export function mirror({ keep = 'left', position = 0.5 }: MirrorOptions = {}): Effect {
  return {
    kind: 'mirror',
    apply(input, frame) {
      const { density: k, inset, size, pool } = frame, horizontal = keep === 'left' || keep === 'right';
      const line = inset + clamp(param(position, frame)) * (horizontal ? size.width : size.height) * k;
      const out = pool.acquire(input.width, input.height), ctx = out.ctx;
      for (const reflected of [false, true]) {
        ctx.save();
        ctx.beginPath();
        // (the kept side, then the other: everything past the line, to the surface's edge)
        const before = (keep === 'left' || keep === 'top') !== reflected;
        if (horizontal) ctx.rect(before ? 0 : line, 0, before ? line : input.width - line, input.height);
        else ctx.rect(0, before ? 0 : line, input.width, before ? line : input.height - line);
        ctx.clip();
        if (reflected) { if (horizontal) ctx.setTransform(-1, 0, 0, 1, 2 * line, 0); else ctx.setTransform(1, 0, 0, -1, 0, 2 * line); }
        ctx.drawImage(input.canvas, 0, 0);
        ctx.restore();
      }
      return out;
    }
  };
}

export interface ReflectionOptions {
  side?: Side;                      // where the reflection is. Default bottom (a floor)
  length?: Animatable<number>;      // how much of the layer shows in it before it fades out, 0 to 1 of its height (or width). Default 0.35
  opacity?: Animatable<number>;     // how strong it is next to the layer. Default 0.35
  gap?: Animatable<number>;         // units between the layer and its reflection. Default 0
}
// The layer standing on a shiny floor: a mirrored copy beneath it, fading away
export function reflection({ side = 'bottom', length = 0.35, opacity = 0.35, gap = 0 }: ReflectionOptions = {}): Effect {
  const vertical = side === 'top' || side === 'bottom';
  const reach = (frame: EffectFrame) => clamp(param(length, frame)) * (vertical ? frame.size.height : frame.size.width) + Math.max(0, param(gap, frame));
  return {
    kind: 'reflection',
    padding: reach,
    apply(input, frame) {
      const { density: k, inset, size, pool } = frame;
      const strength = clamp(param(opacity, frame)), space = Math.max(0, param(gap, frame)) * k, fade = clamp(param(length, frame)) * (vertical ? size.height : size.width) * k;
      if (strength <= 0 || fade <= 0) return input;
      // the edge it stands on, in device pixels, and which way is outwards
      const edge = side === 'bottom' ? inset + size.height * k : side === 'right' ? inset + size.width * k : inset;
      const out = side === 'bottom' || side === 'right' ? 1 : -1;
      const copy = pool.acquire(input.width, input.height), c = copy.ctx;
      const mirrorAt = edge + (out * space) / 2;
      if (vertical) c.setTransform(1, 0, 0, -1, 0, 2 * mirrorAt); else c.setTransform(-1, 0, 0, 1, 2 * mirrorAt, 0);
      c.drawImage(input.canvas, 0, 0);
      c.resetTransform();
      // (only beyond the edge, fading from `opacity` at it to nothing `length` away)
      const start = edge + out * space, end = start + out * fade;
      const ramp = vertical ? c.createLinearGradient(0, start, 0, end) : c.createLinearGradient(start, 0, end, 0);
      ramp.addColorStop(0, `rgba(0, 0, 0, ${strength})`);
      ramp.addColorStop(1, 'rgba(0, 0, 0, 0)');
      c.globalCompositeOperation = 'destination-in';
      c.fillStyle = ramp;
      c.beginPath();
      if (vertical) c.rect(0, Math.min(start, end), input.width, Math.abs(end - start)); else c.rect(Math.min(start, end), 0, Math.abs(end - start), input.height);
      c.fill();
      c.globalCompositeOperation = 'destination-out';
      c.beginPath();
      if (vertical) c.rect(0, out > 0 ? 0 : start, input.width, out > 0 ? start : input.height - start); else c.rect(out > 0 ? 0 : start, 0, out > 0 ? start : input.width - start, input.height);
      c.fill();
      input.ctx.save();
      input.ctx.globalCompositeOperation = 'destination-over';
      input.ctx.drawImage(copy.canvas, 0, 0);
      input.ctx.restore();
      pool.release(copy);
      return input;
    }
  };
}

export interface TileOptions {
  columns?: Animatable<number>;    // how many times the layer repeats across its box (any number, not only whole ones). Default 3
  rows?: Animatable<number>;       // …and down it. Default as many as columns
  mirror?: boolean;                // every other tile flipped, so neighbours meet seamlessly. Default false
  offset?: Animatable<Vec2>;       // the tiles moved by this much, as fractions of a tile (animate it to scroll them). Default [0, 0]
}
// The layer shrunk and repeated across its own box, like a wallpaper
export function tile({ columns = 3, rows, mirror: flip = false, offset = [0, 0] }: TileOptions = {}): Effect {
  return {
    kind: 'tile',
    apply(input, frame) {
      const { density: k, inset, size, pool } = frame;
      const across = Math.max(1e-3, param(columns, frame)), down = Math.max(1e-3, rows === undefined ? across : param(rows, frame));
      const w = Math.round(size.width * k), h = Math.round(size.height * k);
      // one tile (two by two for mirroring: as it is, flipped across, flipped down, both)
      const unit = pool.acquire(flip ? w * 2 : w, flip ? h * 2 : h), u = unit.ctx;
      for (const [fx, fy] of flip ? [[1, 1], [-1, 1], [1, -1], [-1, -1]] : [[1, 1]]) {
        u.setTransform(fx, 0, 0, fy, fx < 0 ? w * 2 : 0, fy < 0 ? h * 2 : 0);
        u.drawImage(input.canvas, inset, inset, w, h, 0, 0, w, h);
      }
      // (drawn tile by tile into the box, from the one the offset pushes in at the top left)
      const out = pool.acquire(input.width, input.height), o = out.ctx;
      const [ox, oy] = param(offset, frame), tw = (size.width * k) / across, th = (size.height * k) / down;
      const step = flip ? 2 : 1;
      o.beginPath();
      o.rect(inset, inset, size.width * k, size.height * k);
      o.clip();
      o.imageSmoothingEnabled = true;
      o.imageSmoothingQuality = tw < w * 0.55 ? 'medium' : 'high';
      const startX = (((ox % step) + step) % step) - step, startY = (((oy % step) + step) % step) - step;
      for (let y = startY; y < down; y += step) {
        for (let x = startX; x < across; x += step) {
          // (on whole pixels, so neighbouring tiles meet without a faint seam between them)
          const left = Math.round(inset + x * tw), top = Math.round(inset + y * th);
          o.drawImage(unit.canvas, left, top, Math.round(inset + (x + step) * tw) - left, Math.round(inset + (y + step) * th) - top);
        }
      }
      pool.release(unit);
      return out;
    }
  };
}
