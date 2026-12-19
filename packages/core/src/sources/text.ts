// Text: one or more lines in one style, laid out once and drawn as vectors (sharp at any scale, and exactly where
// it is put, so that it moves and grows evenly however slowly). The source's size is the text's own box, so
// `anchor` and `position` place it exactly: anchor [0, 0] hangs it from its top left, [0.5, 0.5] centres it.
//
// Text can be split into characters, words or lines, and each piece animated on its own:
//   text('Ship faster', { reveal: tween(0, 1, { duration: 1 }) })                     typed on
//   text('Ship faster', { split: 'word', each: (unit, t) => rise(t - unit.index * 0.08) })   word by word
//
// It can size itself to fit, and sit on a box that hugs each line:
//   text(title, { fit: { width: 1600, lines: 2 } })                   as large as fits on two lines
//   text(caption, { maxWidth: 900, align: 'center', background: { fill: '#fff' }, fill: '#111' })
import { resolve, type Animatable } from '../animate.ts';
import { createCanvas, Path2D, type Context2D, type Path } from '../canvas.ts';
import { fillStyle, type Fill } from '../fill.ts';
import { fillTextExact, strokeTextExact } from '../glyphs.ts';
import type { DrawContext, Source } from '../source.ts';
import { clamp, TenvideoError, toSize, type Rect, type Size, type SizeLike, type Vec2 } from '../types.ts';
import { roundedPolygon } from './shape.ts';

export interface TextUnit {
  readonly text: string;
  readonly index: number;      // among all the units of the text
  readonly count: number;      // how many units there are
  readonly line: number;
}
export interface TextUnitState {
  opacity?: number;            // multiplies the text's
  offset?: Vec2;               // units
  scale?: number;              // about the unit's middle
  rotation?: number;           // degrees, about the unit's middle
  fill?: Fill;                 // instead of the text's
}

// How text sizes itself to a space: the largest size (between min and max) at which it fits `width`, on one line
// per paragraph; or wrapped at `width` onto at most `lines` lines; or wrapped at `width` within `height`.
export interface TextFit {
  width: number;               // units
  height?: number;             // units
  lines?: number;
  min?: number;                // the smallest size it may take, units. Default 1
  max?: number;                // the largest. Default 1000 (give the size you designed for to only ever shrink)
}

// A box behind each line, joined into one outline with rounded corners where lines of different widths meet
// (as captions on short videos are drawn)
export interface TextBackground {
  fill: Animatable<Fill>;
  padding?: number | Vec2;     // round each line, units: one for all sides or [across, down]. Default [0.4, 0.15] × size
  radius?: number;             // of the corners, units. Default 0.3 × size
}

export interface TextStyle {
  name?: string;
  font?: string;                       // family, as CSS would name it. Default 'sans-serif'
  size?: number;                       // units. Default 64
  weight?: number | string;            // Default 400
  italic?: boolean;
  fill?: Animatable<Fill>;             // Default white
  stroke?: string;
  strokeWidth?: number;                // units. Default 2 when there is a stroke
  align?: 'left' | 'center' | 'right'; // of lines within the text's box. Default 'left'
  lineHeight?: number;                 // as a multiple of `size`. Default 1.2
  letterSpacing?: number;              // units added between characters
  maxWidth?: number;                   // lines wrap at this width, units (a word longer than it is broken)
  fit?: TextFit;                       // the size is worked out to fit instead (per value, for text that changes)
  background?: TextBackground;
  box?: SizeLike;                      // a fixed box, instead of the measured one (for text whose content changes)
  split?: 'character' | 'word' | 'line';   // the pieces `reveal` and `each` work on. Default 'character'
  reveal?: Animatable<number>;         // 0 to 1: how many of the pieces are shown, from the first (a typewriter)
  each?: (unit: TextUnit, time: number) => TextUnitState | undefined;
}

interface Piece { text: string; x: number; width: number }
interface Line { text: string; width: number; pieces: Piece[] }
interface Layout {
  lines: Line[]; size: Size; ascent: number; lineGap: number;
  font: string; fontSize: number; lineHeight: number;
  offset: Vec2;                        // where the text's own box starts in the source's (the background's padding)
  backdrop?: Path;                     // the background's outline, in the source's coordinates
}

let scratch: Context2D | undefined;
const measurer = () => (scratch ??= createCanvas(1, 1).getContext('2d'));
const segment = (text: string, by: 'grapheme' | 'word') => [...new Intl.Segmenter(undefined, { granularity: by }).segment(text)].map(part => part.segment);
const fontOf = (style: TextStyle, size: number) => `${style.italic ? 'italic ' : ''}${style.weight ?? 400} ${size}px ${style.font ?? 'sans-serif'}`;
const setFont = (ctx: Context2D, style: TextStyle, size: number) => {
  ctx.font = fontOf(style, size);
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.letterSpacing = style.letterSpacing ? `${style.letterSpacing}px` : '0px';
};

// punctuation that should not begin a line: it stays at the end of the line before, even a little past the width
const CLOSING = /^[\s.,;:!?%)\]}»”’、。，．：；！？）］｝〕〉》」』】〙〗〟ー々ゝゞぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ…‥・]+$/u;

// The text's lines: its own, each wrapped at `maxWidth` between words, and within a word too long for a line.
// Words are found by the platform's segmenter, which also knows where lines may break in Chinese and Japanese.
function wrap(value: string, maxWidth: number | undefined, width: (s: string) => number): string[] {
  const rows: string[] = [];
  for (const paragraph of value.split('\n')) {
    if (!maxWidth) { rows.push(paragraph); continue; }
    let row = '';
    for (const word of segment(paragraph, 'word')) {
      if (!row || width((row + word).trimEnd()) <= maxWidth || CLOSING.test(word)) { row += word; continue; }
      rows.push(row.trimEnd());
      row = word.trimStart();
    }
    rows.push(row.trimEnd());
  }
  // (a row still too wide is one word longer than the width: broken between its characters)
  return rows.flatMap(row => (maxWidth && width(row) > maxWidth ? breakLong(row, maxWidth, width) : [row]));
}
function breakLong(row: string, maxWidth: number, width: (s: string) => number): string[] {
  const trimmed = row.trimEnd();
  if (width(trimmed) <= maxWidth) return [trimmed];
  const out: string[] = [];
  let current = '';
  for (const grapheme of segment(trimmed, 'grapheme')) {
    if (current && width(current + grapheme) > maxWidth && !CLOSING.test(grapheme)) { out.push(current.trimEnd()); current = grapheme.trimStart(); } else current += grapheme;
  }
  out.push(current.trimEnd());
  return out;
}

// the widths of a value's rows at a size, for fitting
function rowsAt(value: string, style: TextStyle, size: number, maxWidth: number | undefined): { rows: string[]; widest: number } {
  const ctx = measurer();
  ctx.save();
  setFont(ctx, style, size);
  const width = (s: string) => ctx.measureText(s).width;
  const rows = wrap(value, maxWidth, width), widest = Math.max(0, ...rows.map(width));
  ctx.restore();
  return { rows, widest };
}

// The largest font size at which `content` fits as `fit` asks (see TextFit), in units
export function fitText(content: string, style: TextStyle & TextFit): number;
export function fitText(content: string, style: TextStyle, fit: TextFit): number;
export function fitText(content: string, style: TextStyle & Partial<TextFit>, fit: TextFit = style as TextFit): number {
  const { width, height, lines, min = 1, max = 1000 } = fit;
  if (!(width > 0)) throw new TenvideoError('fitText(): give a width above 0');
  if (!(max >= min) || !(min > 0)) throw new TenvideoError(`fitText(): min and max must be above 0, and max at least min (they were ${min} and ${max})`);
  const wraps = height !== undefined || lines !== undefined, lineHeight = style.lineHeight ?? 1.2;
  const fits = (size: number) => {
    const { rows, widest } = rowsAt(content, style, size, wraps ? width : undefined);
    if (widest > width) return false;
    if (lines !== undefined && rows.length > lines) return false;
    return height === undefined || rows.length * size * lineHeight <= height;
  };
  if (fits(max)) return max;
  if (!fits(min)) return min;
  // (bisection: wrapping makes it step rather than scale smoothly, so it is searched, not solved)
  let lo = min, hi = max;
  for (let i = 0; i < 40 && hi - lo > 0.01; i++) { const mid = (lo + hi) / 2; if (fits(mid)) lo = mid; else hi = mid; }
  return lo;
}

// How big `content` is in a style, and its lines, without making a source
export function measureText(content: string, style: TextStyle = {}): { width: number; height: number; lines: string[]; size: number } {
  const size = style.fit ? fitText(content, style, style.fit) : style.size ?? 64;
  const { rows, widest } = rowsAt(content, style, size, style.fit && (style.fit.lines !== undefined || style.fit.height !== undefined) ? style.fit.width : style.maxWidth);
  return { width: widest, height: rows.length * size * (style.lineHeight ?? 1.2), lines: rows, size };
}

// Boxes stacked one on another (each row's bottom the next one's top), joined into outlines: one for each run of
// rows that touch, with every corner rounded by `radius` (outwards where it sticks out, inwards where a narrower
// row meets a wider one). Edges closer than `radius` are evened out to the wider, so no tiny notch is left.
export function roundedLineBoxes(rows: readonly Rect[], radius: number): { path: Path; corners: Vec2[][] } {
  const path = new Path2D(), corners: Vec2[][] = [];
  const blocks: { x0: number; x1: number; y0: number; y1: number }[][] = [];
  for (const row of rows) {
    if (row.width <= 0 || row.height <= 0) { blocks.push([]); continue; }
    const box = { x0: row.x, x1: row.x + row.width, y0: row.y, y1: row.y + row.height };
    const block = blocks[blocks.length - 1], before = block?.[block.length - 1];
    if (before && Math.abs(before.y1 - box.y0) < 1e-6) block.push(box); else blocks.push([box]);
  }
  for (const block of blocks.filter(b => b.length)) {
    // (evened out until nothing changes: widening one row can bring it within reach of the next)
    for (let changed = true, pass = 0; changed && pass < block.length; pass++) {
      changed = false;
      for (let i = 0; i + 1 < block.length; i++) {
        const a = block[i], b = block[i + 1];
        if (a.x0 !== b.x0 && Math.abs(a.x0 - b.x0) < radius) { a.x0 = b.x0 = Math.min(a.x0, b.x0); changed = true; }
        if (a.x1 !== b.x1 && Math.abs(a.x1 - b.x1) < radius) { a.x1 = b.x1 = Math.max(a.x1, b.x1); changed = true; }
      }
    }
    // clockwise from the top left: down the right side, step by step, then up the left
    const points: Vec2[] = [[block[0].x0, block[0].y0]];
    block.forEach((row, i) => { points.push([row.x1, row.y0], [row.x1, row.y1]); if (i + 1 < block.length) points.push([block[i + 1].x1, row.y1]); });
    for (let i = block.length - 1; i >= 0; i--) { points.push([block[i].x0, block[i].y1]); if (i > 0) points.push([block[i].x0, block[i - 1].y1]); }
    // (no repeated points, and no corners that go straight on)
    const clean = points.filter((p, i) => { const q = points[(i + 1) % points.length]; return Math.abs(p[0] - q[0]) > 1e-9 || Math.abs(p[1] - q[1]) > 1e-9; });
    const kept = clean.filter((p, i) => {
      const a = clean[(i + clean.length - 1) % clean.length], b = clean[(i + 1) % clean.length];
      return Math.abs((p[0] - a[0]) * (b[1] - p[1]) - (p[1] - a[1]) * (b[0] - p[0])) > 1e-9;
    });
    const made = roundedPolygon(kept, radius);
    path.addPath(made.path);
    corners.push(made.corners);
  }
  return { path, corners };
}

// A laid-out line of a text source, after alignment, in the source's units: its box (as tall as the line height)
// and the y of its baseline
export interface TextLineBox { text: string; x: number; y: number; width: number; height: number; baseline: number }

// A text source, which can also say where its lines are (to underline, box or annotate them)
export interface TextSource extends Source {
  // the lines at `time` (default 0), laid out exactly as they are drawn: wrapped, fitted, aligned and padded
  lines(time?: number): TextLineBox[];
}

// where each line goes in a box of `box` (the source's own size, or the one it is drawn at)
function placeLines(layout: Layout, box: Size, align: TextStyle['align']): TextLineBox[] {
  const [ox, oy] = layout.offset, inner = box.width - ox * 2;
  return layout.lines.map((row, i) => {
    const x = ox + (align === 'center' ? (inner - row.width) / 2 : align === 'right' ? inner - row.width : 0);
    const y = oy + i * layout.lineHeight;
    return { text: row.text, x, y, width: row.width, height: layout.lineHeight, baseline: y + layout.lineGap + layout.ascent };
  });
}

export function text(content: Animatable<string>, style: TextStyle = {}): TextSource {
  const split = style.split ?? 'character';
  const pieces = style.reveal !== undefined || style.each !== undefined;

  let last: { content: string; layout: Layout } | undefined;
  const layoutOf = (value: string): Layout => {
    if (last?.content === value) return last.layout;
    const fit = style.fit;
    const size = fit ? fitText(value, style, fit) : style.size ?? 64, lineHeight = (style.lineHeight ?? 1.2) * size;
    const wrapAt = fit && (fit.lines !== undefined || fit.height !== undefined) ? fit.width : style.maxWidth;
    const ctx = measurer();
    ctx.save();
    setFont(ctx, style, size);
    const width = (s: string) => ctx.measureText(s).width;
    const lines = wrap(value, wrapAt, width).map((row): Line => {
      const units = !pieces || split === 'line' ? [row] : split === 'word' ? row.split(/(?<=\s)(?=\S)/) : segment(row, 'grapheme');
      // (each piece placed by the width of what comes before it, so kerning across pieces is kept)
      let before = '';
      const placed = units.filter(unit => unit.length).map(unit => {
        const piece = { text: unit, x: width(before), width: width(unit) };
        before += unit;
        return piece;
      });
      return { text: row, width: width(row), pieces: placed };
    });
    const metrics = ctx.measureText('Hg');
    ctx.restore();
    const ascent = metrics.fontBoundingBoxAscent || size * 0.8, descent = metrics.fontBoundingBoxDescent || size * 0.2;
    const lineGap = (lineHeight - (ascent + descent)) / 2;
    const measured = { width: Math.ceil(Math.max(1, ...lines.map(l => l.width))), height: Math.ceil(lines.length * lineHeight) };
    const own = style.box ? toSize(style.box) : measured;
    let layout: Layout = { lines, size: own, ascent, lineGap, font: fontOf(style, size), fontSize: size, lineHeight, offset: [0, 0] };
    if (style.background) layout = withBackground(layout, style.background, style.align);
    last = { content: value, layout };
    return layout;
  };

  const self: TextSource = {
    kind: 'text', name: style.name,
    lines: (time = 0) => { const layout = layoutOf(resolve(content, time)); return placeLines(layout, self.size ?? layout.size, style.align); },
    flat: style.stroke === undefined && style.background === undefined,
    // (the stroke's outer half reaches outside the box)
    bleed: () => (style.stroke === undefined ? 0 : (style.strokeWidth ?? 2) / 2),
    // (measured now, so layouts can be computed from it; measured again in prepare, once every font is registered)
    size: layoutOf(resolve(content, 0)).size,
    prepare() { last = undefined; self.size = layoutOf(resolve(content, 0)).size; },
    describe: () => { const value = resolve(content, 0).replace(/\s+/g, ' '); return `"${value.length > 32 ? `${value.slice(0, 31)}…` : value}"`; },

    draw(ctx: Context2D, frame: DrawContext) {
      const layout = layoutOf(resolve(content, frame.time, frame));
      const box = frame.size, fill = resolve(style.fill ?? '#fff', frame.time, frame);
      if (layout.backdrop && style.background) {
        ctx.fillStyle = fillStyle(ctx, resolve(style.background.fill, frame.time, frame), box);
        ctx.fill(layout.backdrop);
      }
      const lineHeight = layout.lineHeight;
      ctx.font = layout.font;
      ctx.textBaseline = 'alphabetic';
      ctx.textAlign = 'left';
      if (style.letterSpacing) ctx.letterSpacing = `${style.letterSpacing}px`;
      ctx.fillStyle = fillStyle(ctx, fill, box);
      if (style.stroke !== undefined) { ctx.strokeStyle = style.stroke; ctx.lineWidth = style.strokeWidth ?? 2; ctx.lineJoin = 'round'; }
      const count = layout.lines.reduce((sum, l) => sum + l.pieces.length, 0);
      const shown = style.reveal === undefined ? count : Math.round(clamp(resolve(style.reveal, frame.time, frame)) * count);
      // Every letter exactly where it belongs, to the part of a pixel: the canvas's own fillText keeps a line on
      // whole pixels, and text on a layer that moves or grows slowly would go a pixel at a time (glyphs.ts)
      const toneOf = (of: Fill) => (typeof of === 'string' ? undefined : of.stops.map(stop => stop[1]));
      const paint = (value: string, x: number, y: number, tone = toneOf(fill)) => {
        if (style.stroke !== undefined) strokeTextExact(ctx, value, x, y);
        fillTextExact(ctx, value, x, y, tone);
      };
      let index = 0;
      const placed = placeLines(layout, box, style.align);
      layout.lines.forEach((row, lineIndex) => {
        const { x, baseline: y } = placed[lineIndex];
        if (!pieces) { paint(row.text, x, y); return; }
        for (const piece of row.pieces) {
          const unit: TextUnit = { text: piece.text, index: index++, count, line: lineIndex };
          if (unit.index >= shown) continue;
          const state = style.each?.(unit, frame.time);
          if (!state) { paint(piece.text, x + piece.x, y); continue; }
          const opacity = clamp(state.opacity ?? 1);
          if (opacity <= 0) continue;
          // (moved, scaled and turned about its own middle)
          const cx = x + piece.x + piece.width / 2, cy = y - layout.ascent + (lineHeight - layout.lineGap * 2) / 2;
          ctx.save();
          ctx.translate(cx + (state.offset?.[0] ?? 0), cy + (state.offset?.[1] ?? 0));
          if (state.rotation) ctx.rotate((state.rotation * Math.PI) / 180);
          if (state.scale !== undefined && state.scale !== 1) ctx.scale(state.scale, state.scale);
          ctx.globalAlpha *= opacity;
          if (state.fill !== undefined) ctx.fillStyle = fillStyle(ctx, state.fill, box);
          paint(piece.text, -piece.width / 2, y - cy, toneOf(state.fill ?? fill));
          ctx.restore();
        }
      });
    }
  };
  return self;
}

// A layout with the background's outline added, and its box grown to hold the padding
function withBackground(layout: Layout, background: TextBackground, align: TextStyle['align']): Layout {
  const { fontSize: size, lineHeight, lineGap } = layout;
  const [padX, padY] = background.padding === undefined ? [size * 0.4, size * 0.15] : typeof background.padding === 'number' ? [background.padding, background.padding] : background.padding;
  const radius = background.radius ?? size * 0.3;
  // (the padding reaches past the text's box only where it is more than the space the line height leaves)
  const offset: Vec2 = [padX, Math.max(0, padY - lineGap)];
  const n = layout.lines.length, width = Math.ceil(layout.size.width + padX * 2) - padX * 2;
  // each line's box: as wide as its words and the padding, from the middle of the gap above it to the middle of
  // the gap below (so that lines touch), and out by the padding above the first and below the last of a run
  const rows = layout.lines.map((line, i): Rect => {
    const x = offset[0] + (align === 'center' ? (width - line.width) / 2 : align === 'right' ? width - line.width : 0) - padX;
    const empty = !line.text.trim();
    const above = i === 0 || !layout.lines[i - 1].text.trim(), below = i === n - 1 || !layout.lines[i + 1].text.trim();
    const top = offset[1] + i * lineHeight + (above ? lineGap - padY : 0), bottom = offset[1] + (i + 1) * lineHeight - (below ? lineGap - padY : 0);
    return empty ? { x, y: top, width: 0, height: 0 } : { x, y: top, width: line.width + padX * 2, height: bottom - top };
  });
  return {
    ...layout,
    offset,
    size: { width: Math.ceil(layout.size.width + padX * 2), height: Math.ceil(layout.size.height + offset[1] * 2) },
    backdrop: roundedLineBoxes(rows, radius).path
  };
}
