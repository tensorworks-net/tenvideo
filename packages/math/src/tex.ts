// A formula as a source: typeset from TeX, drawn from its glyphs' outlines at whatever size it is shown, colored
// by its parts, and written on a glyph at a time.
import { clamp, resolve, TenvideoError, type Animatable, type Context2D, type DrawContext, type Rect, type Source, type Vec2 } from '@tensorworks-net/tenvideo';
import { outlineOf, select, typeset, unite, type Formula, type Glyph, type Macros } from './engine.ts';

// How one glyph is drawn at a moment, over what the formula says of it
export interface GlyphLook {
  opacity?: number;
  fill?: string;
  offset?: Vec2;        // units
  scale?: number;       // about its own middle
  rotation?: number;    // degrees, about its own middle
  written?: number;     // 0 to 1: how far it is written on (its outline drawn, then filled). Default 1
}

export interface TexOptions {
  name?: string;
  size?: number;                          // the height of an em, in units. Default 72
  fill?: Animatable<string>;              // Default white
  display?: boolean;                      // TeX's display style (large operators, limits above and below). Default true
  // Colors for parts of it: each key is a \part{name}{…}, the TeX of something in it ('x^2', '='), or a character
  colors?: Record<string, string>;
  // How far it is written on, 0 to 1: each glyph's outline is drawn and then filled, one after another
  write?: Animatable<number>;
  lag?: number;                           // how far into one glyph's writing the next begins, 0 to 1. Default 0.25
  // Every glyph its own way: return what to change for this one at this time
  each?: (glyph: Glyph, time: number, count: number) => GlyphLook | void;
  macros?: Macros;                        // TeX macros of your own: { R: '\\mathbb{R}', norm: ['\\lVert #1 \\rVert', 1] }
}

export interface TexSource extends Source {
  readonly kind: 'tex';
  readonly formula: Formula;
  readonly em: number;
  readonly fill: Animatable<string>;
  readonly colors: ReadonlyMap<Glyph, string>;     // the glyphs that were given colors of their own
  // where a part of it is, in units from the source's top left corner (undefined if nothing answers to the key)
  box(key: string): Rect | undefined;
  // …and as a layer's anchor: `layer(formula, { position: [960, 540], anchor: formula.anchorOf('=') })` puts its = there
  anchorOf(key: string): Vec2;
}

// The colors a formula's glyphs are given by key, most specific last
export function colorsOf(formula: Formula, colors: Record<string, string> | undefined): Map<Glyph, string> {
  const out = new Map<Glyph, string>();
  for (const [key, color] of Object.entries(colors ?? {})) {
    const found = select(formula, key);
    if (!found.length) throw new TenvideoError(`tex: nothing in ${JSON.stringify(formula.source)} answers to the color key ${JSON.stringify(key)} (a \\part name, the TeX of a part of it, or a character)`);
    for (const glyph of found) out.set(glyph, color);
  }
  return out;
}

const smooth = (t: number) => t * t * (3 - 2 * t);

// How far each of `count` things is along, when they go one after another and the whole is `progress` along:
// each begins `lag` of the way into the one before.
export function staggered(progress: number, index: number, count: number, lag: number): number {
  if (count <= 1) return clamp(progress);
  const each = 1 / (1 + lag * (count - 1));
  return clamp((progress - index * lag * each) / each);
}

// Draws one glyph. The context is in units, with the formula's top left corner at its origin; `scale` is units for
// each of the formula's own (an em over 1000).
export function drawGlyph(ctx: Context2D, glyph: Glyph, scale: number, fill: string, look: GlyphLook = {}): void {
  const opacity = look.opacity ?? 1, written = look.written ?? 1;
  if (opacity <= 0 || written <= 0) return;
  ctx.save();
  if (look.offset) ctx.translate(look.offset[0], look.offset[1]);
  if ((look.scale ?? 1) !== 1 || look.rotation) {
    const cx = (glyph.box.x + glyph.box.width / 2) * scale, cy = (glyph.box.y + glyph.box.height / 2) * scale;
    ctx.translate(cx, cy);
    if (look.rotation) ctx.rotate((look.rotation * Math.PI) / 180);
    if ((look.scale ?? 1) !== 1) ctx.scale(look.scale!, look.scale!);
    ctx.translate(-cx, -cy);
  }
  ctx.scale(scale, scale);
  if (glyph.clip) { ctx.beginPath(); ctx.rect(glyph.clip.x, glyph.clip.y, glyph.clip.width, glyph.clip.height); ctx.clip(); }
  const [a, b, c, d, e, f] = glyph.matrix;
  ctx.transform(a, b, c, d, e, f);
  ctx.globalAlpha *= opacity;
  ctx.fillStyle = look.fill ?? glyph.color ?? fill;
  if (glyph.kind === 'rule') {
    // (a rule is written from its left end)
    ctx.fillRect(0, 0, written < 1 ? smooth(written) : 1, 1);
  } else if (glyph.kind === 'text') {
    const [, font, text] = glyph.key.match(/^text:(.*?):([\s\S]*)$/) ?? [];
    ctx.globalAlpha *= smooth(written);
    ctx.font = font;
    ctx.fillText(text, 0, 0);
  } else {
    const outline = outlineOf(glyph.key);
    if (written >= 1) ctx.fill(outline.path);
    else {
      // The outline is drawn over the first half, then the glyph fills as the line thins away: a pen, then ink
      const drawn = clamp(written * 2), filled = clamp(written * 2 - 1), own = Math.hypot(a, b) * scale;
      if (filled > 0) { ctx.save(); ctx.globalAlpha *= smooth(filled); ctx.fill(outline.path); ctx.restore(); }
      const width = (1 - filled) * Math.max(1.2, scale * 28) / own;
      if (width > 0) {
        ctx.strokeStyle = ctx.fillStyle;
        ctx.lineWidth = width;
        ctx.lineJoin = 'round';
        if (drawn < 1) ctx.setLineDash([outline.length * smooth(drawn), outline.length]);
        ctx.stroke(outline.path);
      }
    }
  }
  ctx.restore();
}

// A formula, from TeX: `tex('e^{i\\pi} + 1 = 0')`. String.raw saves doubling the backslashes: tex(String.raw`\frac{a}{b}`).
export function tex(source: string, options: TexOptions = {}): TexSource {
  const { size = 72, fill = '#fff', display = true, write, lag = 0.25, each, macros } = options;
  if (!(size > 0)) throw new TenvideoError(`tex: size is ${size}; give the height of an em in units`);
  const formula = typeset(source, { display, macros }), scale = size / 1000;
  const colors = colorsOf(formula, options.colors), count = formula.glyphs.length;
  const width = formula.width * scale, height = formula.height * scale;
  const box = (key: string): Rect | undefined => {
    const found = select(formula, key);
    if (!found.length) return undefined;
    const all = unite(found.map(glyph => glyph.box));
    return { x: all.x * scale, y: all.y * scale, width: all.width * scale, height: all.height * scale };
  };
  return {
    kind: 'tex', name: options.name ?? source, formula, em: size, fill, colors,
    size: { width, height },
    bleed: () => size * 0.05,
    box,
    anchorOf(key) {
      const found = box(key);
      if (!found) throw new TenvideoError(`tex: nothing in ${JSON.stringify(source)} answers to ${JSON.stringify(key)}`);
      return [(found.x + found.width / 2) / width, (found.y + found.height / 2) / height];
    },
    draw(ctx: Context2D, frame: DrawContext) {
      const color = resolve(fill, frame.time, frame), progress = write === undefined ? 1 : clamp(resolve(write, frame.time, frame));
      if (progress <= 0) return;
      for (const glyph of formula.glyphs) {
        const look = each?.(glyph, frame.time, count) ?? {};
        const written = (look.written ?? 1) * (progress >= 1 ? 1 : staggered(progress, glyph.index, count, lag));
        drawGlyph(ctx, glyph, scale, colors.get(glyph) ?? color, { ...look, written });
      }
    },
    describe: () => `${JSON.stringify(source)}, ${count} glyphs`
  };
}

export interface CounterOptions extends Omit<TexOptions, 'write' | 'each' | 'colors'> {
  decimals?: number;                       // Default 0
  prefix?: string;                         // TeX before the number: 'x = '
  suffix?: string;                         // …and after: '\\%'
  // The widest value it will show, for its box: the number keeps its left edge and grows to the right. Default: the value at 0
  widest?: number;
}

// A number that changes, typeset like the formulas it sits beside: `counter(tween(0, 3.14159, { duration: 2 }), { decimals: 3 })`
export function counter(value: Animatable<number>, { decimals = 0, prefix = '', suffix = '', widest, size = 72, fill = '#fff', display = true, macros, name }: CounterOptions = {}): Source {
  const written = (number: number) => `${prefix}${Object.is(Math.round(number * 10 ** decimals), -0) ? (0).toFixed(decimals) : number.toFixed(decimals).replace('-', '{-}')}${suffix}`;
  const scale = size / 1000;
  const widestFormula = typeset(written(widest ?? resolve(value, 0)), { display, macros });
  // (every number is as tall as the tallest digit and as deep as a comma, so the baseline stays where it is)
  const reference = typeset(`${prefix}0123456789{-}.,${suffix}`, { display, macros });
  return {
    kind: 'tex', name: name ?? 'counter',
    size: { width: widestFormula.width * scale, height: reference.height * scale },
    bleed: () => size * 0.05,
    draw(ctx, frame) {
      const formula = typeset(written(resolve(value, frame.time, frame)), { display, macros }), color = resolve(fill, frame.time, frame);
      ctx.save();
      ctx.translate(0, (reference.baseline - formula.baseline) * scale);
      for (const glyph of formula.glyphs) drawGlyph(ctx, glyph, scale, color);
      ctx.restore();
    }
  };
}
