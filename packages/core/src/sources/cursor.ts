// A mouse pointer, drawn as vectors, for laying over a screen recording made elsewhere: it moves through
// keyframes, changes shape, and shows each click with a small press and a ring that spreads from where it landed.
//
//   layer(cursor({
//     position: keyframes([[0, [300, 700]], [1.2, [960, 540], 'reach'], [2.4, [1400, 380], 'reach']]),
//     style: keyframes([[0, 'arrow'], [1.2, 'hand']]),
//     clicks: [1.3, { at: 2.5, hold: 0.6 }]
//   }))
//
// The cursor's source fills the box it is placed in (or `size`), and `position` is where its hot spot is in that
// box: put the layer over the recording with the same size and placement, and positions are the recording's own.
// Its shapes are Tenvideo's own drawings (the same ones @tensorworks-net/tenvideo-browser draws into its recordings), in two
// colours: `ink` (dark) and `paper` (light).
import { resolve, type Animatable } from '../animate.ts';
import { native, Path2D, type Context2D, type Path } from '../canvas.ts';
import { formatColor, parseColor } from '../color.ts';
import { reach } from '../ease.ts';
import type { DrawContext, Source } from '../source.ts';
import { TenvideoError, toSize, type SizeLike, type Vec2 } from '../types.ts';

export type CursorStyle = 'arrow' | 'hand' | 'text' | 'grab' | 'grabbing' | 'crosshair' | 'wait';

// One stroke of a cursor's drawing: SVG path data, filled and/or stroked in one of its two colours. A part with
// both is filled first, as SVG paints them.
export interface CursorPart {
  d: string;
  fill?: 'ink' | 'paper';
  stroke?: 'ink' | 'paper';
  width?: number;
  cap?: 'butt' | 'round';
  join?: 'miter' | 'round';
}
export interface CursorShape {
  box: Vec2;            // its drawing's width and height, at scale 1
  hotspot: Vec2;        // the point that is where the pointer is (the arrow's tip), in the box
  parts: readonly CursorPart[];
}

// (fingers drawn as round-ended strokes: dark ones a little wider beneath light ones give the outline, and a
// thin dark line shows between fingers where the light ones do not quite meet)
const FINGERS = 'M9.5 15.5V5M13.9 15V3.5M18.3 15.5V5M22.7 17V8.5M5 15.2l3.8 5.3';
const PALM = 'M12.5 13h7a5 5 0 0 1 5 5v4.5a5 5 0 0 1-5 5h-7a5 5 0 0 1-5-5V18a5 5 0 0 1 5-5Z';
const KNUCKLES = 'M9.5 15.5v-3.8M13.9 15v-4.6M18.3 15.5v-4M22.7 16.5v-3.2M6.2 18.6l3.8 1.6';

// The static shapes. `wait` is not here: it spins, so it is drawn from the time (see drawWait).
export const cursorShapes: Readonly<Record<Exclude<CursorStyle, 'wait'>, CursorShape>> = {
  arrow: { box: [23, 33], hotspot: [2, 1.5], parts: [{ d: 'M2 1.5v24.2l5.6-5.4 4 9.4 4.3-1.8-3.9-9.3h8Z', fill: 'ink', stroke: 'paper', width: 2, join: 'round' }] },
  hand: {
    box: [28, 31], hotspot: [9.5, 1.5],
    parts: [
      { d: 'M9.6 1.5c1.3 0 2.3 1 2.3 2.3v8.4l.8-.1c.4-1 1.3-1.7 2.4-1.7 1.2 0 2.2.8 2.4 1.9.4-.2.9-.4 1.4-.4 1.2 0 2.2.8 2.4 1.9.4-.2.8-.3 1.2-.3 1.4 0 2.5 1.1 2.5 2.5v5.6c0 4.6-3.4 8.4-8 8.4h-2c-2.8 0-4.8-1.2-6.4-3.4l-5.2-7.1c-.8-1.1-.6-2.6.5-3.4 1.1-.8 2.6-.6 3.4.4l.1.2V3.8c0-1.3 1-2.3 2.2-2.3Z', fill: 'paper', stroke: 'ink', width: 1.7, join: 'round' },
      { d: 'M13.2 18.5v5.5M16.7 18.5v5.5M20.2 18.5v5.5', stroke: 'ink', width: 1.4, cap: 'round' }
    ]
  },
  text: {
    box: [14, 28], hotspot: [7, 14],
    parts: [
      { d: 'M2 2c2.4 0 4 .6 5 1.8C8 2.6 9.6 2 12 2M2 26c2.4 0 4-.6 5-1.8 1 1.2 2.6 1.8 5 1.8M7 3.8v20.4M4.5 14h5', stroke: 'paper', width: 4, cap: 'round' },
      { d: 'M2 2c2.4 0 4 .6 5 1.8C8 2.6 9.6 2 12 2M2 26c2.4 0 4-.6 5-1.8 1 1.2 2.6 1.8 5 1.8M7 3.8v20.4M4.5 14h5', stroke: 'ink', width: 1.6, cap: 'round' }
    ]
  },
  grab: {
    box: [28, 30], hotspot: [15, 17],
    parts: [
      { d: FINGERS, stroke: 'ink', width: 7.2, cap: 'round' },
      { d: PALM, stroke: 'ink', width: 3.2, join: 'round' },
      { d: FINGERS, stroke: 'paper', width: 4, cap: 'round' },
      { d: PALM, fill: 'paper' }
    ]
  },
  grabbing: {
    box: [28, 30], hotspot: [15, 18],
    parts: [
      { d: KNUCKLES, stroke: 'ink', width: 7.2, cap: 'round' },
      { d: PALM, stroke: 'ink', width: 3.2, join: 'round' },
      { d: KNUCKLES, stroke: 'paper', width: 4, cap: 'round' },
      { d: PALM, fill: 'paper' },
      { d: 'M12.5 19.5c1.2.8 2.8.8 4 0', stroke: 'ink', width: 1.3, cap: 'round' }
    ]
  },
  crosshair: {
    box: [24, 24], hotspot: [12, 12],
    parts: [
      { d: 'M12 2v7M12 15v7M2 12h7M15 12h7', stroke: 'paper', width: 4.2, cap: 'round' },
      { d: 'M12 2v7M12 15v7M2 12h7M15 12h7', stroke: 'ink', width: 1.8, cap: 'round' }
    ]
  }
};

// A cursor shape as an SVG element, in the given colours (for drawing it in a web page, as the browser module does)
export function cursorSvg(style: Exclude<CursorStyle, 'wait'>, { ink = '#0b0b0c', paper = '#fff' }: { ink?: string; paper?: string } = {}): string {
  const shape = cursorShapes[style];
  if (!shape) throw new TenvideoError(`cursorSvg(): no cursor named "${style}" (there are: ${Object.keys(cursorShapes).join(', ')})`);
  const colour = (role: 'ink' | 'paper' | undefined) => (role === 'ink' ? ink : role === 'paper' ? paper : 'none');
  const parts = shape.parts.map(p => `<path d="${p.d}" fill="${colour(p.fill)}"${p.stroke ? ` stroke="${colour(p.stroke)}" stroke-width="${p.width ?? 1}"` : ''}${p.cap ? ` stroke-linecap="${p.cap}"` : ''}${p.join ? ` stroke-linejoin="${p.join}"` : ''}/>`);
  return `<svg width="${shape.box[0]}" height="${shape.box[1]}" viewBox="0 0 ${shape.box[0]} ${shape.box[1]}">${parts.join('')}</svg>`;
}

// ---- drawing ----
interface Compiled { parts: { path: Path; part: CursorPart }[]; silhouette: Path }
const compiled = new Map<string, Compiled>();
// a shape's paths, and its whole outline (for the shadow: one shadow for the whole pointer, not one for each part)
function compile(style: Exclude<CursorStyle, 'wait'>): Compiled {
  let done = compiled.get(style);
  if (done) return done;
  const parts = cursorShapes[style].parts.map(part => ({ path: new Path2D(part.d), part }));
  let silhouette = new Path2D();
  for (const { path, part } of parts) {
    if (part.fill) silhouette = silhouette.op(new Path2D(path), native.PathOp.Union);
    if (part.stroke) {
      const outline = new Path2D(path).stroke({ width: part.width ?? 1, cap: part.cap === 'round' ? native.StrokeCap.Round : native.StrokeCap.Butt, join: part.join === 'round' ? native.StrokeJoin.Round : native.StrokeJoin.Miter });
      silhouette = silhouette.op(outline, native.PathOp.Union);
    }
  }
  compiled.set(style, (done = { parts, silhouette }));
  return done;
}

export interface CursorColours {
  ink?: string;        // the dark colour. Default '#0b0b0c'
  paper?: string;      // the light one. Default white
  shadow?: string | false;   // under the pointer. Default a soft dark one
}

// One cursor shape, at `time` (for the spinner), with its hot spot at the origin, at scale 1
export function drawCursor(ctx: Context2D, style: CursorStyle, { ink = '#0b0b0c', paper = '#fff', shadow = 'rgba(0, 0, 0, 0.32)' }: CursorColours = {}, time = 0): void {
  if (style === 'wait') { drawWait(ctx, { ink, paper, shadow }, time); return; }
  if (!cursorShapes[style]) throw new TenvideoError(`cursor(): no style named "${style}" (there are: ${[...Object.keys(cursorShapes), 'wait'].join(', ')})`);
  const { parts, silhouette } = compile(style), [hx, hy] = cursorShapes[style].hotspot;
  ctx.save();
  ctx.translate(-hx, -hy);
  if (shadow) withShadow(ctx, shadow, () => ctx.fill(silhouette));
  for (const { path, part } of parts) {
    if (part.fill) { ctx.fillStyle = part.fill === 'ink' ? ink : paper; ctx.fill(path); }
    if (part.stroke) {
      ctx.strokeStyle = part.stroke === 'ink' ? ink : paper;
      ctx.lineWidth = part.width ?? 1;
      ctx.lineCap = part.cap ?? 'butt';
      ctx.lineJoin = part.join ?? 'miter';
      ctx.stroke(path);
    }
  }
  ctx.restore();
}

// a soft shadow below whatever `paint` draws, in units whatever the transform (a canvas shadow is in pixels)
function withShadow(ctx: Context2D, colour: string, paint: () => void): void {
  const m = ctx.getTransform(), scale = Math.sqrt(Math.abs(m.a * m.d - m.b * m.c));
  ctx.save();
  ctx.fillStyle = colour;
  ctx.strokeStyle = colour;
  ctx.shadowColor = colour;
  ctx.shadowBlur = 4 * scale;
  ctx.shadowOffsetY = 1.5 * scale;
  paint();
  ctx.restore();
}

// A spinner: an arc going round a faint ring, one and a fifth turns a second
function drawWait(ctx: Context2D, { ink, paper, shadow }: Required<CursorColours>, time: number): void {
  const r = 8, turn = (time * 1.2 * 360 * Math.PI) / 180;
  ctx.save();
  ctx.lineCap = 'round';
  const ring = new Path2D();
  ring.arc(0, 0, r, 0, Math.PI * 2);
  if (shadow) withShadow(ctx, shadow, () => { ctx.lineWidth = 6; ctx.stroke(ring); });
  ctx.lineWidth = 6;
  ctx.strokeStyle = paper;
  ctx.stroke(ring);
  ctx.lineWidth = 2.6;
  ctx.strokeStyle = ink;
  ctx.globalAlpha *= 0.22;
  ctx.stroke(ring);
  ctx.globalAlpha /= 0.22;
  const arc = new Path2D();
  arc.arc(0, 0, r, turn - Math.PI / 2, turn - Math.PI / 2 + Math.PI * 0.6);
  ctx.stroke(arc);
  ctx.restore();
}

export interface CursorClick {
  at: number;          // seconds
  hold?: number;       // how long the button stays down, for a drag. Default: a quick click
}

export interface CursorOptions extends CursorColours {
  name?: string;
  size?: SizeLike;                       // the box it moves in. Default: whatever it is placed in
  position?: Animatable<Vec2>;           // where the hot spot is, in units. Default: the middle of the box
  style?: Animatable<CursorStyle>;       // Default 'arrow' (a held 'grab' shows 'grabbing')
  scale?: Animatable<number>;            // 1 is an arrow about 33 units tall. Default 1
  visible?: Animatable<boolean>;         // Default true
  clicks?: readonly (number | CursorClick)[];
  press?: { depth?: number; duration?: number } | false;   // the pointer shrinking as it clicks. Default 0.1 smaller, for 0.16 s
  ring?: { color?: string; size?: number; duration?: number } | false;   // spreading from each click. Default blue, 44 units across, 0.48 s
}

// A pointer moving over its box, clicking at `clicks`
export function cursor({ name, size, position, style = 'arrow', scale = 1, visible = true, clicks = [], press = {}, ring = {}, ...colours }: CursorOptions = {}): Source {
  const presses = clicks.map(click => (typeof click === 'number' ? { at: click, hold: 0 } : { at: click.at, hold: Math.max(0, click.hold ?? 0) })).sort((a, b) => a.at - b.at);
  const depth = press ? press.depth ?? 0.1 : 0, pressTime = press ? Math.max(1e-3, press.duration ?? 0.16) : 1;
  const ringColor = ring ? ring.color ?? 'rgb(37, 99, 235)' : '', ringSize = ring ? ring.size ?? 44 : 0, ringTime = ring ? Math.max(1e-3, ring.duration ?? 0.48) : 1;
  // CSS's cubic-bezier(.16, .84, .32, 1), as the browser module's ring uses: quick to spread, slow to fade
  const spread = (t: number) => 1 - (1 - t) ** 3.2;
  return {
    kind: 'cursor', name,
    size: size ? toSize(size) : undefined,
    describe: () => (typeof style === 'string' ? style : 'animated'),
    // (a pointer near the edge of its box, and its ring, reach past it)
    bleed: frame => Math.max(36, ringSize / 2 + 2) * Math.max(0, resolve(scale, frame.time, frame)),
    draw(ctx, frame: DrawContext) {
      const at = <T>(value: Animatable<T>, time = frame.time): T => resolve(value, time, frame);
      const where = (time: number): Vec2 => (position === undefined ? [frame.size.width / 2, frame.size.height / 2] : at(position, time));
      const sized = Math.max(0, at(scale));
      ctx.save();
      // the rings, beneath the pointer, each where its click landed
      if (ring) for (const { at: start } of presses) {
        const t = (frame.time - start) / ringTime;
        if (t < 0 || t >= 1) continue;
        const [x, y] = where(start), k = spread(t), r = (ringSize / 2) * sized * (0.3 + 0.85 * k);
        ctx.save();
        ctx.globalAlpha *= 1 - k;
        const glow = ctx.createRadialGradient(x, y, 0, x, y, r);
        glow.addColorStop(0, withAlpha(ringColor, 0.22));
        glow.addColorStop(0.55, withAlpha(ringColor, 0.22));
        glow.addColorStop(0.7, withAlpha(ringColor, 0));
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = withAlpha(ringColor, 0.55);
        ctx.lineWidth = 2 * sized;
        ctx.stroke();
        ctx.restore();
      }
      if (at(visible) && sized > 0) {
        // pressed: down quickly, held, back up (eased the way a finger lets go)
        let down = 0, held = false;
        for (const { at: start, hold } of presses) {
          const t = frame.time - start;
          if (t < 0) break;
          const half = pressTime / 2;
          if (t < half) down = Math.max(down, t / half);
          else if (t < half + hold) { down = 1; held = true; }
          else if (t < half * 2 + hold) down = Math.max(down, 1 - reach((t - half - hold) / half));
        }
        let shape = at(style);
        if (held && shape === 'grab') shape = 'grabbing';
        const [x, y] = where(frame.time);
        ctx.translate(x, y);
        const s = sized * (1 - depth * down);
        ctx.scale(s, s);
        drawCursor(ctx, shape, colours, frame.time);
      }
      ctx.restore();
    }
  };
}

// a colour with its alpha multiplied by `alpha`
const withAlpha = (color: string, alpha: number) => { const [r, g, b, a] = parseColor(color); return formatColor([r, g, b, a * alpha]); };
