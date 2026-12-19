// Things to draw with a track. Each is a source the size and length of the clip, so a layer of it laid over the
// clip's own layer (same position, scale, start and trim) lines up with the picture.
//
//   silhouette   the target's shape, filled: a matte to cut the target out with, or a flat cut-out of it
//   outline      a line round it
//   ink          a brushed line, thick and thin, redrawn a few times a second
//   aura         flames in flat bands, rising off it
//   trail        afterimages: where it was a moment ago
//   spotlight    everything but the target, dimmed
//   focusLines   speed lines from the edges of the picture toward it
import { createCanvas, drawPicture, ImageData, noise2D, Path2D, resolve, type Animatable, type Canvas, type Context2D, type DrawContext, type Path, type Source } from '@tensorworks-net/tenvideo';
import { normals, type Outline } from './contour.ts';
import { trace, type ShapeOptions, type Tracked } from './track.ts';

const EPSILON = 1e-6;
const base = (tracked: Tracked, kind: string): Pick<Source, 'kind' | 'name' | 'size' | 'duration'> => ({ kind, name: kind, size: tracked.size, duration: tracked.duration });
const info = (frame: DrawContext) => ({ duration: frame.duration, fps: frame.fps });
// (lengths are given for a 1920-wide picture and follow the clip's size)
const unitOf = (tracked: Tracked) => Math.max(tracked.size.width, tracked.size.height) / 1920;
const random = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

// the whole picture with the target's shape taken out of it (filled with the even-odd rule)
const allBut = (tracked: Tracked, shape: Path): Path => {
  const all = new Path2D();
  all.rect(0, 0, tracked.size.width, tracked.size.height);
  all.addPath(shape);
  return all;
};

// Everything drawn inside stays off the target itself (it goes behind it, as far as the eye can tell)
function behind(ctx: Context2D, tracked: Tracked, frame: DrawContext, options: ShapeOptions, draw: () => void): void {
  ctx.save();
  ctx.beginPath();
  // (well past the picture, so a glow or a flame that leaves it is not cut at its edge)
  ctx.rect(-tracked.size.width, -tracked.size.height, tracked.size.width * 3, tracked.size.height * 3);
  for (const outline of tracked.shape(frame.time, options).outlines) trace(ctx, outline.points);
  ctx.clip('evenodd');
  draw();
  ctx.restore();
}

// each outline with the way out of the body at every point, pushed along it by `by` and upward by `lift`
interface Edge { outline: Outline; normals: Float32Array; along: Float32Array }
const edges = new WeakMap<Outline, Edge>();
const edgeOf = (outline: Outline): Edge => {
  let edge = edges.get(outline);
  if (!edge) edges.set(outline, edge = { outline, ...normals(outline) });
  return edge;
};
const pushed = ({ outline, normals }: Edge, by: (i: number) => number, lift: (i: number) => number = () => 0): Float32Array => {
  const { points } = outline, out = new Float32Array(points.length);
  for (let i = 0, count = points.length / 2; i < count; i++) {
    const distance = by(i);
    out[i * 2] = points[i * 2] + normals[i * 2] * distance;
    out[i * 2 + 1] = points[i * 2 + 1] + normals[i * 2 + 1] * distance - lift(i);
  }
  return out;
};

export interface SilhouetteOptions extends ShapeOptions {
  fill?: string;                  // default white
  grow?: Animatable<number>;      // pixels out from the edge (in, if negative)
  invert?: boolean;               // everything but the target
  // With a track that has a matte: the matte itself, soft where the target's edge is soft. Default true, wherever
  // `grow` is 0 (a grown shape is drawn from the outline, hard-edged)
  soft?: boolean;
}

// A frame's matte as a picture: `fill` wherever the target is, as strongly as it is there (or, inverted, wherever
// it is not). The last few made are kept, since the layers of one frame tend to ask for the same one.
const pictures = new WeakMap<Tracked, Map<string, Canvas>>();
function picture(tracked: Tracked, frame: number, fill: string, invert: boolean): Canvas | undefined {
  const alpha = tracked.alphaOf(frame);
  if (!alpha) return undefined;
  let made = pictures.get(tracked);
  if (!made) pictures.set(tracked, made = new Map());
  const key = `${frame}/${fill}/${invert}`;
  let canvas = made.get(key);
  if (!canvas) {
    const { width, height, data } = alpha, pixels = new Uint8ClampedArray(width * height * 4).fill(255);
    for (let i = 0; i < data.length; i++) pixels[i * 4 + 3] = data[i];
    canvas = createCanvas(width, height);
    const ctx = canvas.getContext('2d');
    ctx.putImageData(new ImageData(pixels, width, height), 0, 0);
    if (invert || fill !== '#ffffff') {
      // (the color goes in through the matte, or everywhere but)
      ctx.globalCompositeOperation = invert ? 'source-out' : 'source-in';
      ctx.fillStyle = fill;
      ctx.fillRect(0, 0, width, height);
    }
    if (made.size >= 6) made.delete(made.keys().next().value!);
    made.set(key, canvas);
  }
  return canvas;
}

// The target's shape, filled. As a matte it cuts the target out of its clip (or, inverted, out of whatever is laid
// over it, so that a title goes behind a person). From a track made with { matte: true } it has the target's own
// soft edge; without one, soften it with a blur effect on its layer.
export function silhouette(tracked: Tracked, { fill = '#ffffff', grow = 0, invert = false, soft = true, ...options }: SilhouetteOptions = {}): Source {
  return {
    ...base(tracked, 'silhouette'), flat: true,
    draw(ctx, frame) {
      const out = resolve(grow, frame.time, info(frame));
      if (soft && tracked.matted && out === 0 && options.source !== 'mask') {
        const made = picture(tracked, tracked.frameAt(frame.time), fill, invert);
        if (made) drawPicture(ctx, made, tracked.size.width, tracked.size.height, frame.density);
        else if (invert) { ctx.fillStyle = fill; ctx.fillRect(0, 0, tracked.size.width, tracked.size.height); }
        return;
      }
      const path = tracked.path(frame.time, { grow: out, ...options });
      ctx.fillStyle = fill;
      if (!invert) { ctx.fill(path, 'nonzero'); return; }
      ctx.fill(allBut(tracked, path), 'evenodd');
    }
  };
}

export interface OutlineOptions extends ShapeOptions {
  width?: Animatable<number>;     // default 6
  color?: string;                 // default white
  grow?: Animatable<number>;      // how far out from the edge the line runs. Default: half its width, so it sits just outside
  dash?: readonly number[];       // a dashed line: lengths of dash and gap
  march?: number;                 // …that travels round, pixels a second
  glow?: number;                  // a glow of the line's color, this many pixels wide
  glowColor?: string;
  opacity?: Animatable<number>;
}

// A line round the target
export function outline(tracked: Tracked, { width = 6, color = '#ffffff', grow, dash, march = 0, glow = 0, glowColor, opacity = 1, ...options }: OutlineOptions = {}): Source {
  return {
    ...base(tracked, 'outline'),
    bleed: frame => resolve(width, frame.time, info(frame)) + glow * 2,
    draw(ctx, frame) {
      const line = resolve(width, frame.time, info(frame)), alpha = resolve(opacity, frame.time, info(frame));
      if (!(line > 0) || !(alpha > 0)) return;
      const path = tracked.path(frame.time, { grow: grow === undefined ? line / 2 : resolve(grow, frame.time, info(frame)), ...options });
      ctx.save();
      ctx.globalAlpha *= alpha;
      ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      ctx.lineWidth = line;
      ctx.strokeStyle = color;
      if (dash) { ctx.setLineDash([...dash]); ctx.lineDashOffset = -march * frame.time; }
      // (a shadow is measured in the frame's own pixels, whatever the layer's scale)
      if (glow > 0) { ctx.shadowColor = glowColor ?? color; ctx.shadowBlur = glow * frame.density; }
      ctx.stroke(path);
      ctx.restore();
    }
  };
}

export interface InkOptions extends ShapeOptions {
  color?: string;                          // the line. Default white
  edge?: string | false;                   // a dark line under it, so it reads on any picture. Default a deep blue
  accent?: string | false;                 // a hairline along its inner side. Default cyan
  weight?: readonly [number, number];      // its thinnest and thickest, pixels. Default [5, 10.5]
  wobble?: number;                         // how far it strays, pixels. Default 1.3
  fps?: number;                            // how often it is redrawn. Default 12: on twos and a bit, as such lines are animated
  seed?: number;
}

// A brushed line round the target: thick here and thin there, and redrawn a little differently a few times a second
export function ink(tracked: Tracked, { color = '#ffffff', edge = '#0b1030', accent = 'rgba(34, 211, 238, 0.95)', weight = [5, 10.5], wobble = 1.3, fps = 12, seed = 7, ...options }: InkOptions = {}): Source {
  const unit = unitOf(tracked);
  return {
    ...base(tracked, 'ink'),
    bleed: () => (weight[1] + wobble + 8) * unit,
    draw(ctx, frame) {
      const shape = tracked.shape(frame.time, options), step = Math.floor(frame.time * fps + EPSILON);
      if (!shape.present) return;
      const lines = shape.outlines.map(part => {
        const line = edgeOf(part), size = (part.hole ? 0.5 : 1) * unit;
        const stray = (i: number) => noise2D(seed, line.along[i] / (46 * unit), step * 1.7) * wobble * unit;
        const heavy = (i: number) => (weight[0] + (weight[1] - weight[0]) * (0.5 + 0.5 * noise2D(seed + 4, line.along[i] / (150 * unit), step * 0.9))) * size;
        return { outer: pushed(line, i => heavy(i) + stray(i)), inner: pushed(line, i => -2.5 * size + stray(i)) };
      });
      ctx.save();
      ctx.lineJoin = 'round';
      if (edge) {
        ctx.strokeStyle = edge; ctx.lineWidth = 7 * unit;
        ctx.beginPath();
        for (const { outer } of lines) trace(ctx, outer);
        ctx.stroke();
      }
      ctx.fillStyle = color;
      ctx.beginPath();
      for (const { outer, inner } of lines) { trace(ctx, outer); trace(ctx, inner); }
      ctx.fill('evenodd');
      if (accent) {
        ctx.strokeStyle = accent; ctx.lineWidth = 2 * unit;
        ctx.beginPath();
        for (const { inner } of lines) trace(ctx, inner);
        ctx.stroke();
      }
      ctx.restore();
    }
  };
}

export interface AuraOptions extends ShapeOptions {
  colors?: readonly string[];        // the bands, outermost first. Default blue, cyan, white
  size?: Animatable<number>;         // how far the flames reach: 1 is about a sixth of a 1080-high picture. Default 1
  rise?: number;                     // how much they lean upward, 0 (straight out all round) to 1. Default 1
  fps?: number;                      // how often they are redrawn. Default 12
  glow?: number;                     // 0 for hard-edged bands. Default 1
  seed?: number;
}

// Flames rising off the target, in flat bands of color, drawn behind it
export function aura(tracked: Tracked, { colors = ['rgba(72, 61, 255, 0.78)', 'rgba(34, 211, 238, 0.9)', 'rgba(240, 253, 255, 0.96)'], size = 1, rise = 1, fps = 12, glow = 1, seed = 31, ...options }: AuraOptions = {}): Source {
  const unit = unitOf(tracked), bands = colors.length;
  return {
    ...base(tracked, 'aura'),
    bleed: frame => 220 * unit * resolve(size, frame.time, info(frame)),
    draw(ctx, frame) {
      const shape = tracked.shape(frame.time, options), power = resolve(size, frame.time, info(frame)) * unit, step = Math.floor(frame.time * fps + EPSILON);
      if (!shape.present || !(power > 0)) return;
      behind(ctx, tracked, frame, options, () => {
        colors.forEach((color, b) => {
          // (each band inside the last: shorter, finer, and its glow tighter)
          const depth = bands > 1 ? b / (bands - 1) : 0, reach = 86 - 61 * depth, lift = (84 - 66 * depth) * rise, scale = (78 - 28 * depth) * unit;
          ctx.fillStyle = color;
          if (glow > 0) { ctx.shadowColor = color; ctx.shadowBlur = (34 - 26 * depth) * glow * power * frame.density; }
          ctx.beginPath();
          for (const part of shape.outlines) {
            const line = edgeOf(part), small = part.hole ? 0.22 : 1;
            const tongue = (i: number) => Math.max(0, noise2D(seed + b, line.along[i] / scale + step * 0.31, step * 0.47 + b * 9.1) * 1.5 + 0.12) ** 1.25;
            // (taller where the body faces up: flames rise)
            const up = (i: number) => 1 - rise * 0.7 + rise * 0.7 * Math.max(0, -line.normals[i * 2 + 1]);
            trace(ctx, pushed(line, i => (7 + reach * tongue(i) * (0.5 + 0.5 * up(i))) * small * power, i => lift * tongue(i) * up(i) * small * power));
          }
          ctx.fill();
        });
      });
    }
  };
}

export interface TrailOptions extends ShapeOptions {
  colors?: readonly string[];     // the afterimages, oldest first. Default blue, violet, pink, each fainter the older it is
  gap?: number;                   // seconds between them. Default 0.13
  blend?: GlobalCompositeOperation;   // default 'screen': they add light
  over?: boolean;                 // drawn over the target too. Default false: behind it
}

// Afterimages: the target's shape where it was a moment ago, and a moment before that
export function trail(tracked: Tracked, { colors = ['rgba(59, 130, 246, 0.16)', 'rgba(168, 85, 247, 0.24)', 'rgba(255, 79, 216, 0.32)'], gap = 0.13, blend = 'screen', over = false, ...options }: TrailOptions = {}): Source {
  return {
    ...base(tracked, 'trail'),
    draw(ctx, frame) {
      const draw = () => {
        ctx.globalCompositeOperation = blend;
        colors.forEach((color, i) => {
          const earlier = frame.time - gap * (colors.length - i);
          if (earlier < tracked.range[0] || !tracked.present(earlier)) return;
          ctx.fillStyle = color;
          ctx.fill(tracked.path(earlier, options), 'nonzero');
        });
      };
      if (over) { ctx.save(); draw(); ctx.restore(); } else behind(ctx, tracked, frame, options, draw);
    }
  };
}

export interface SpotlightOptions extends ShapeOptions {
  color?: string;                    // what the rest of the picture is washed with. Default a dark blue
  amount?: Animatable<number>;       // 0 (nothing) to 1 (the color at its full strength). Default 0.5
  grow?: Animatable<number>;         // room left round the target, pixels
}

// Everything but the target, dimmed
export function spotlight(tracked: Tracked, { color = 'rgb(10, 8, 44)', amount = 0.5, grow = 0, ...options }: SpotlightOptions = {}): Source {
  return {
    ...base(tracked, 'spotlight'),
    draw(ctx, frame) {
      const strength = resolve(amount, frame.time, info(frame));
      if (!(strength > 0)) return;
      ctx.save();
      ctx.globalAlpha *= Math.min(1, strength);
      ctx.fillStyle = color;
      ctx.fill(allBut(tracked, tracked.path(frame.time, { grow: resolve(grow, frame.time, info(frame)), ...options })), 'evenodd');
      ctx.restore();
    }
  };
}

export interface FocusLinesOptions extends ShapeOptions {
  color?: string;                    // default white
  amount?: Animatable<number>;       // 0 (none) to 1. Default 1: animate it to bring them in for a moment
  count?: number;                    // how many, before the gaps. Default 84
  clear?: number;                    // how far from the target's middle they stop, as a multiple of its size. Default 0.6
  fps?: number;                      // how often they are redrawn. Default 12
  seed?: number;
}

// Speed lines: wedges from the edges of the picture toward the target, never the same twice, behind it
export function focusLines(tracked: Tracked, { color = '#ffffff', amount = 1, count = 84, clear = 0.6, fps = 12, seed = 13, ...options }: FocusLinesOptions = {}): Source {
  return {
    ...base(tracked, 'focus lines'),
    draw(ctx, frame) {
      const shape = tracked.shape(frame.time, options), strength = resolve(amount, frame.time, info(frame));
      if (!shape.present || !(strength > 0)) return;
      const next = random(Math.floor(frame.time * fps + EPSILON) * 7919 + seed), [cx, cy] = shape.center;
      const near = Math.max(shape.bounds.width, shape.bounds.height) * clear, far = Math.hypot(tracked.size.width, tracked.size.height);
      behind(ctx, tracked, frame, options, () => {
        ctx.globalAlpha *= Math.min(1, strength);
        ctx.fillStyle = color;
        ctx.beginPath();
        for (let i = 0; i < count; i++) {
          const angle = ((i + next()) / count) * Math.PI * 2, inner = near * (1 + next() * 0.8), width = 0.004 + next() * 0.011;
          if (next() < 0.25) continue;
          ctx.moveTo(cx + Math.cos(angle) * inner, cy + Math.sin(angle) * inner * 0.8);
          ctx.lineTo(cx + Math.cos(angle - width) * far, cy + Math.sin(angle - width) * far);
          ctx.lineTo(cx + Math.cos(angle + width) * far, cy + Math.sin(angle + width) * far);
          ctx.closePath();
        }
        ctx.fill();
      });
    }
  };
}
