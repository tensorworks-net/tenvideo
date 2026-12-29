// Text drawn exactly where it is asked for.
//
// A canvas draws text from pictures of its letters that it keeps, and it keeps them for a few places only: a
// baseline on a whole pixel, and a letter at each quarter of a pixel across. Text that stands still is the sharper
// for it. Text that moves slowly is in the wrong place in most frames: a line growing by a few percent over some
// seconds climbs a pixel at a time, each line at a moment of its own, and its letters close up and part by quarters
// of a pixel. It wobbles.
//
//   fillTextExact(ctx, 'MARA ELLISON', x, y)        // as ctx.fillText, with the context's font, fill and letterSpacing
//   strokeTextExact(ctx, 'MARA ELLISON', x, y)      // as ctx.strokeText
//
// fills each letter's own outline from the font instead, and an outline can be anywhere. The canvas also makes its
// letters' edges heavier or lighter by their color (light letters on dark would look thin otherwise, mixed in sRGB
// as they are); the same is done to the outlines here, with a curve measured from the canvas itself, so text looks
// as it does when the canvas draws it.
//
// Each letter is placed where the canvas would have put it, with the font's kerning. It is one letter at a time, so
// this is for scripts whose letters stand apart: text that joins or stacks its letters (Arabic, Devanagari,
// accents written as marks of their own), emoji, and anything else it cannot draw this way is drawn by ctx.fillText,
// as it would have been.
import { createCanvas, native, Path2D, type Canvas, type Context2D, type Path, type PixelData } from './canvas.ts';

interface Face { italic: boolean; weight: string; size: number; family: string }
interface Glyph { path?: Path; box: readonly [number, number, number, number] }   // (no path: a space)
interface Line { glyphs: Glyph[]; at: Float64Array; box: readonly [number, number, number, number] }   // its letters that have outlines, where each begins, and the box round them all
interface Kept { canvas: Canvas; width: number; height: number; dx: number; dy: number }

const faces = new Map<string, Face | null>(), glyphs = new Map<string, Glyph | null>(), lines = new Map<string, Line | null>();
const colors = new Map<string, readonly [number, number, number, number]>(), curves = new Map<string, Uint8Array | null>();
let measure: Context2D | undefined;

// the letters this can place one at a time: those of scripts written that way, and what all scripts share
const APART = /^[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Script=Armenian}\p{Script=Georgian}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Common}]*$/u;
const JOINED = /[\p{M}\p{Cf}\p{Extended_Pictographic}]/u;

// a font as ctx.font has it: 'italic 300 25.2px "Cormorant Garamond", serif'
function faceOf(font: string): Face | null {
  let face = faces.get(font);
  if (face !== undefined) return face;
  const parts = /^\s*(.*?)(\d*\.?\d+)px\s+(\S.*?)\s*$/.exec(font);
  face = parts ? { italic: false, weight: '400', size: Number(parts[2]), family: parts[3] } : null;
  for (const word of parts?.[1].split(/\s+/).filter(Boolean) ?? []) {
    if (!face) break;
    if (word === 'italic' || word === 'oblique') face.italic = true;
    else if (/^\d+$/.test(word) || word === 'bold') face.weight = word;
    else if (word !== 'normal') face = null;                // (small-caps, a width: not drawn here)
  }
  if (face && !(face.size > 0)) face = null;
  faces.set(font, face);
  return face;
}

const escape = (text: string) => text.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
// A letter's outline at the face's size, its origin at the start of its baseline. null: the font has none for it
function glyphOf(face: Face, letter: string): Glyph | null {
  const key = `${face.italic ? 'i' : 'n'}${face.weight}/${face.size}/${face.family}\u0000${letter}`;
  let glyph = glyphs.get(key);
  if (glyph !== undefined) return glyph;
  if (!letter.trim()) glyph = { box: [0, 0, 0, 0] };
  else {
    // (at the size it is drawn at, not scaled from another: a font may draw its small sizes differently)
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><text x="0" y="0" xml:space="preserve" font-family="${escape(face.family)}" font-weight="${face.weight}" font-style="${face.italic ? 'italic' : 'normal'}" font-size="${face.size}">${escape(letter)}</text></svg>`;
    const path = new Path2D();
    let drawn = '';
    try { drawn = native.convertSVGTextToPath(svg).toString('utf8'); } catch { /* (nothing to draw it from: null) */ }
    let any = false;
    for (const [tag] of drawn.matchAll(/<path\b[^>]*>/g)) {
      const d = /\sd="([^"]*)"/.exec(tag)?.[1], shift = /transform="translate\(\s*(-?[\d.e+-]+)[\s,]*(-?[\d.e+-]+)?\s*\)"/.exec(tag);
      if (!d) continue;
      path.addPath(new Path2D(d), { e: Number(shift?.[1] ?? 0), f: Number(shift?.[2] ?? 0) });
      any = true;
    }
    glyph = any ? { path, box: path.computeTightBounds() } : null;
  }
  if (glyphs.size > 20000) glyphs.clear();
  glyphs.set(key, glyph);
  return glyph;
}

// A line's letters, each where the canvas puts it. That is as far along as the text up to and with it is wide,
// less its own width (so a pair the font kerns is as close as the canvas sets it), and `spacing` more for every
// letter before it. null: a letter of it has no outline
function lineOf(font: string, face: Face, text: string, spacing: number): Line | null {
  const key = `${font}\u0000${spacing}\u0000${text}`;
  let line = lines.get(key);
  if (line !== undefined) return line;
  const ctx = (measure ??= createCanvas(1, 1).getContext('2d'));
  ctx.font = font;
  ctx.letterSpacing = '0px';
  const found: Glyph[] = [], at: number[] = [], box = [Infinity, Infinity, -Infinity, -Infinity];
  let said = '', index = 0, whole = true;
  for (const letter of text) {
    said += letter;
    const glyph = glyphOf(face, letter), x = (index ? ctx.measureText(said).width - ctx.measureText(letter).width : 0) + spacing * index++;
    if (!glyph) { whole = false; break; }
    if (!glyph.path) continue;
    found.push(glyph); at.push(x);
    box[0] = Math.min(box[0], x + glyph.box[0]); box[1] = Math.min(box[1], glyph.box[1]);
    box[2] = Math.max(box[2], x + glyph.box[2]); box[3] = Math.max(box[3], glyph.box[3]);
  }
  line = whole ? { glyphs: found, at: Float64Array.from(at), box: [box[0], box[1], box[2], box[3]] } : null;
  if (lines.size > 3000) lines.clear();
  lines.set(key, line);
  return line;
}

// a CSS color's red, green, blue and alpha, 0 to 255
function colorOf(color: string): readonly [number, number, number, number] {
  let rgba = colors.get(color);
  if (!rgba) {
    const ctx = createCanvas(1, 1).getContext('2d');
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
    colors.set(color, (rgba = [r, g, b, a]));
  }
  return rgba;
}

// the mean of some colors
function meanOf(tone: string | readonly string[]): readonly [number, number, number, number] {
  if (typeof tone === 'string') return colorOf(tone);
  const key = tone.join('\u0000');
  let mean = colors.get(key);
  if (!mean) {
    const all = tone.map(colorOf), of = (channel: number) => Math.round(all.reduce((sum, color) => sum + color[channel], 0) / Math.max(1, all.length));
    colors.set(key, (mean = [of(0), of(1), of(2), 255]));
  }
  return mean;
}

// What the canvas makes of a letter's edge, for letters of one color: how much of a pixel it fills when the
// outline covers so much of it (both 0 to 255). It is measured. Letters with upright stems are drawn large both
// ways, many times over at slightly different widths so that the stems' sides fall everywhere across a pixel, and
// where a side runs straight down, each pixel of the one is set against the same pixel of the other. (Only there:
// the canvas fits its letters to the pixels up and down, so a level edge of its is not where the outline's is.)
// null: this canvas's letters could not be matched to their outlines, and the curve is not to be relied on.
function curveOf(face: Face, [r, g, b]: readonly [number, number, number, number]): Uint8Array | null {
  // The calibration uses this face at a fixed size. Sharing a curve across faces would let
  // each worker's first use of a color change the edges of every later label in that color.
  const key = `${r},${g},${b}/${face.italic}/${face.weight}/${face.family}`;
  let curve = curves.get(key);
  if (curve !== undefined) return curve;
  const size = 64, across = 18, down = 8, cell = [112, 76], sample = [...'HIlNEd1[|'], large: Face = { ...face, size };
  const width = cell[0] * across, height = cell[1] * down, font = `${face.italic ? 'italic ' : ''}${face.weight} ${size}px ${face.family}`;
  const coverOf = (draw: (ctx: Context2D, letter: string) => void) => {
    const ctx = createCanvas(width, height).getContext('2d');
    ctx.font = font;
    ctx.fillStyle = `rgb(${r}, ${g}, ${b})`;
    for (let i = 0; i < across * down; i++) {
      ctx.setTransform(1 + (i * 0.37) / (across * down), 0, 0, 1, (i % across) * cell[0] + 24, Math.floor(i / across) * cell[1] + 60);
      draw(ctx, sample[i % sample.length]);
    }
    return ctx.getImageData(0, 0, width, height).data;
  };
  const drawn = coverOf((ctx, letter) => ctx.fillText(letter, 0, 0));
  const filled = coverOf((ctx, letter) => { const path = glyphOf(large, letter)?.path; if (path) ctx.fill(path); });
  const sum = new Float64Array(256), count = new Float64Array(256), stray = new Float64Array(256), row = width * 4;
  for (let y = 2; y < height - 2; y++) for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 4 + 3, cover = filled[i];
    if (cover === 0 || cover === 255) continue;
    // (the side of a stem: the same for two pixels above and two below, in both pictures)
    let upright = true;
    for (const other of [i - row * 2, i - row, i + row, i + row * 2]) if (filled[other] !== cover || drawn[other] !== drawn[i]) { upright = false; break; }
    if (!upright) continue;
    sum[cover] += drawn[i]; count[cover]++;
    stray[cover] += drawn[i] * drawn[i];
  }
  const known: number[] = [];
  let loose = 0;
  for (let level = 1; level < 255; level++) {
    if (count[level] < 5) continue;
    known.push(level);
    // (how far apart the canvas's answers to one level are: far, and the two pictures are not of the same thing)
    loose += Math.sqrt(Math.max(0, stray[level] / count[level] - (sum[level] / count[level]) ** 2));
  }
  if (known.length < 100 || loose / known.length > 6) curve = null;
  else {
    curve = new Uint8Array(256);
    // what is between the levels seen is on the line between them, and the curve never goes down
    const points = [[0, 0], ...known.map(level => [level, sum[level] / count[level]]), [255, 255]];
    let floor = 0;
    for (let p = 0; p < points.length - 1; p++) {
      const [x0, y0] = points[p], [x1, y1] = points[p + 1];
      for (let level = x0; level < x1; level++) curve[level] = floor = Math.max(floor, Math.round(y0 + ((y1 - y0) * (level - x0)) / (x1 - x0)));
    }
    curve[0] = 0; curve[255] = 255;
  }
  curves.set(key, curve);
  return curve;
}

// Above this many pixels the canvas fills outlines itself, exactly and with no curve
const LARGEST = 256;
// How many times finer than the canvas an outline is placed, up and down
const FINER = 4;
const WHITE = [255, 255, 255, 255] as const;
// where a pixel's alpha is in the four bytes of it read as one number (by which end this machine keeps first)
const ALPHA_SHIFT = new Uint32Array(new Uint8Array([0, 0, 0, 1]).buffer)[0] === 1 ? 0 : 24;

// A pixel of a color for every cover a letter's edge can have, each made what the canvas would have made it: red,
// green, blue and alpha as the one number they are in a picture's memory
const inks = new Map<Uint8Array, Map<string, Uint32Array>>();
function inkOf([r, g, b, a]: readonly [number, number, number, number], curve: Uint8Array): Uint32Array {
  let byColor = inks.get(curve);
  if (!byColor) inks.set(curve, (byColor = new Map()));
  const key = `${r},${g},${b},${a}`;
  let inked = byColor.get(key);
  if (!inked) {
    const bytes = new Uint8Array(256 * 4);
    for (let cover = 1; cover < 256; cover++) bytes.set([r, g, b, Math.round((curve[cover] * a) / 255)], cover * 4);
    byColor.set(key, (inked = new Uint32Array(bytes.buffer)));
  }
  return inked;
}

// As ctx.fillText(text, x, y), with every letter exactly where it is asked to be. It draws with the context's
// font, fillStyle, letterSpacing, textAlign and textBaseline, under its transform, clip, opacity and blend mode.
// `tone` is for a fill that is not one color: a gradient's colors (or one color to stand for them). The canvas
// shapes the edges of such letters as it would those of the mean of the gradient's colors, and has to be told
// them here. Without it such a fill is left to ctx.fillText.
export function fillTextExact(ctx: Context2D, text: string, x: number, y: number, tone?: string | readonly string[]): void {
  if (!drawExact(ctx, text, x, y, false, tone)) ctx.fillText(text, x, y);
}
// As ctx.strokeText(text, x, y), likewise: with the context's strokeStyle, lineWidth, joins and dashes
export function strokeTextExact(ctx: Context2D, text: string, x: number, y: number, tone?: string | readonly string[]): void {
  if (!drawExact(ctx, text, x, y, true, tone)) ctx.strokeText(text, x, y);
}

// Somewhere to fill outlines: a canvas no more than twice as wide and as tall as is asked for. (What is drawn
// from a canvas is a copy of all of it, so one large canvas for everything would make a single letter cost what a
// whole line does.)
const masks = new Map<number, Canvas>();
function maskOf(width: number, height: number): Canvas {
  const wide = Math.max(6, Math.ceil(Math.log2(width))), tall = Math.max(5, Math.ceil(Math.log2(height))), key = wide * 64 + tall;
  let mask = masks.get(key);
  if (!mask) masks.set(key, (mask = createCanvas(2 ** wide, 2 ** tall)));
  return mask;
}

// Text that is drawn again just as it was (the same words in the same style, as large, and at the same part of a
// pixel) is not filled again: its picture is kept, from the second time it is seen. Text that moves or grows is
// different every frame, and nothing of it is kept.
const seen = new Set<string>(), kept = new Map<string, Kept>();
const KEEP = 24e6;          // pixels of kept pictures, at most
let keeping = 0;
function keep(key: string, picture: PixelData, width: number, height: number, dx: number, dy: number): void {
  if (width * height > KEEP / 4) return;
  const canvas = createCanvas(width, height);
  canvas.getContext('2d').putImageData(picture, 0, 0, 0, 0, width, height);
  kept.set(key, { canvas, width, height, dx, dy });
  keeping += width * height;
  // (the longest unused go first: a picture is put at the end again each time it is used)
  for (const [old, entry] of kept) {
    if (keeping <= KEEP && kept.size <= 1200) break;
    kept.delete(old);
    keeping -= entry.width * entry.height;
  }
}
function lay(ctx: Context2D, picture: Canvas, width: number, height: number, left: number, top: number): void {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(picture, 0, 0, width, height, left, top, width, height);
  ctx.restore();
}

function drawExact(ctx: Context2D, text: string, x: number, y: number, stroke: boolean, tone?: string | readonly string[]): boolean {
  const paint = stroke ? ctx.strokeStyle : ctx.fillStyle, font = ctx.font, face = faceOf(font), plain = typeof paint === 'string';
  if ((!plain && tone === undefined) || !face || ctx.direction === 'rtl') return false;
  if (!APART.test(text) || JOINED.test(text)) return false;
  const m = ctx.getTransform(), scale = Math.max(Math.hypot(m.a, m.b), Math.hypot(m.c, m.d)), turn = m.a * m.d - m.b * m.c;
  if (!(scale > 0) || !turn || face.size * scale > LARGEST) return false;
  const color = plain ? colorOf(paint) : meanOf(tone!), curve = curveOf(face, color);
  if (!curve) return false;
  const spacing = parseFloat(ctx.letterSpacing) || 0, line = lineOf(font, face, text, spacing), align = ctx.textAlign;
  if (!line) return false;
  if (!line.glyphs.length) return true;
  // Glyph paths start on the alphabetic baseline. Resolve both anchors in text space before
  // transforming, clipping or caching, so a centered label can move by fractions of a pixel too.
  if (ctx.textBaseline !== 'alphabetic' || align === 'center' || align === 'right' || align === 'end') {
    const metrics = ctx.measureText(text);
    if (align === 'center') x -= metrics.width / 2;
    else if (align === 'right' || align === 'end') x -= metrics.width;
    if (ctx.textBaseline !== 'alphabetic') y -= metrics.alphabeticBaseline;
  }
  // (a stroke reaches half its width outside the outline, and a mitred corner further)
  const reach = stroke ? (ctx.lineWidth / 2) * (ctx.lineJoin === 'miter' ? Math.max(1, ctx.miterLimit) : 1) : 0;
  const l = x + line.box[0] - reach, t = y + line.box[1] - reach, r = x + line.box[2] + reach, b = y + line.box[3] + reach;
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (let corner = 0; corner < 4; corner++) {
    const px = corner & 1 ? r : l, py = corner & 2 ? b : t, dx = m.a * px + m.c * py + m.e, dy = m.b * px + m.d * py + m.f;
    if (dx < left) left = dx;
    if (dx > right) right = dx;
    if (dy < top) top = dy;
    if (dy > bottom) bottom = dy;
  }
  // the pixels it reaches, of those the canvas has
  left = Math.floor(left) - 1; top = Math.floor(top) - 1; right = Math.ceil(right) + 1; bottom = Math.ceil(bottom) + 1;
  const inside = left >= 0 && top >= 0 && right <= ctx.canvas.width && bottom <= ctx.canvas.height;
  left = Math.max(0, left); top = Math.max(0, top); right = Math.min(ctx.canvas.width, right); bottom = Math.min(ctx.canvas.height, bottom);
  const width = right - left, height = bottom - top;
  if (!(width > 0 && height > 0)) return true;

  // where its first letter begins, in pixels: the whole pixel, and the part of one
  const ox = m.e + m.a * x + m.c * y, oy = m.f + m.b * x + m.d * y, wholeX = Math.floor(ox), wholeY = Math.floor(oy);
  // (kept only when all of it is on the canvas, and of one color: a gradient is made anew for every frame)
  const key = inside && plain
    ? `${stroke ? `${ctx.lineWidth}/${ctx.lineJoin}/${ctx.lineCap}/${ctx.miterLimit}/${ctx.getLineDash()}/${ctx.lineDashOffset}` : ''}\u0000${paint}\u0000${m.a}/${m.b}/${m.c}/${m.d}/${ox - wholeX}/${oy - wholeY}\u0000${spacing}\u0000${font}\u0000${text}`
    : undefined;
  const had = key === undefined ? undefined : kept.get(key);
  if (had) {
    kept.delete(key!); kept.set(key!, had);
    lay(ctx, had.canvas, had.width, had.height, wholeX + had.dx, wholeY + had.dy);
    return true;
  }

  // The outlines, filled on a canvas of their own; then every pixel's cover is made what the canvas would have
  // made it, in the text's color, and that picture is laid on the context pixel for pixel.
  // (A filled outline's corners are put on quarters of a pixel up and down, which a slow climb would show as
  // steps. So each outline is filled FINER times over, each time a part of a quarter higher or lower and that
  // much fainter, and the fills added up: an edge between two quarters is then partly on each.)
  const mask = maskOf(width, height), own = mask.getContext('2d');
  own.setTransform(1, 0, 0, 1, 0, 0);
  own.globalCompositeOperation = 'source-over';
  own.globalAlpha = 1;
  own.clearRect(0, 0, width, height);
  own.fillStyle = own.strokeStyle = '#fff';
  if (stroke) {
    own.lineWidth = ctx.lineWidth; own.lineJoin = ctx.lineJoin; own.lineCap = ctx.lineCap; own.miterLimit = ctx.miterLimit;
    own.setLineDash(ctx.getLineDash()); own.lineDashOffset = ctx.lineDashOffset;
  }
  own.globalCompositeOperation = 'lighter';
  own.globalAlpha = 1 / FINER;
  for (let k = 0; k < FINER; k++) {
    const lift = (k - (FINER - 1) / 2) / (FINER * 4);
    for (let i = 0; i < line.glyphs.length; i++) {
      const gx = line.at[i];
      own.setTransform(m.a, m.b, m.c, m.d, ox - left + m.a * gx, oy - top + m.b * gx + lift);
      if (stroke) own.stroke(line.glyphs[i].path!); else own.fill(line.glyphs[i].path!);
    }
  }
  own.setTransform(1, 0, 0, 1, 0, 0);
  own.globalCompositeOperation = 'source-over';
  own.globalAlpha = 1;
  // (a fill of many colors is put on afterwards, where the letters are: until then they are white)
  const picture = own.getImageData(0, 0, width, height), pixels = new Uint32Array(picture.data.buffer, picture.data.byteOffset, width * height);
  const inked = inkOf(plain ? color : WHITE, curve);
  for (let i = 0; i < pixels.length; i++) { const pixel = pixels[i]; if (pixel) pixels[i] = inked[(pixel >>> ALPHA_SHIFT) & 255]; }
  if (key !== undefined) {
    if (seen.has(key)) { seen.delete(key); keep(key, picture, width, height, left - wholeX, top - wholeY); } else { if (seen.size > 4000) seen.clear(); seen.add(key); }
  }
  own.putImageData(picture, 0, 0, 0, 0, width, height);
  if (!plain) {
    // (painted as the context would paint it: under its transform, over the same pixels)
    const corner = (dx: number, dy: number): [number, number] => [(m.d * (dx - m.e) - m.c * (dy - m.f)) / turn, (m.a * (dy - m.f) - m.b * (dx - m.e)) / turn];
    own.globalCompositeOperation = 'source-in';
    own.setTransform(m.a, m.b, m.c, m.d, m.e - left, m.f - top);
    own.fillStyle = paint;
    own.beginPath();
    [[left, top], [right, top], [right, bottom], [left, bottom]].forEach(([dx, dy], i) => { const [ux, uy] = corner(dx, dy); if (i) own.lineTo(ux, uy); else own.moveTo(ux, uy); });
    own.fill();
    own.setTransform(1, 0, 0, 1, 0, 0);
    own.globalCompositeOperation = 'source-over';
  }
  lay(ctx, mask, width, height, left, top);
  return true;
}
