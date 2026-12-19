// Paper: what a piece is cut from and how. A style says how the edge is cut (snipped in facets, torn, or drawn
// freehand), what the sheet looks like (its texture), and what the piece does to what lies under it (a shadow, a
// rim of another color, a line round it). The same shapes in another style are another kind of film.
import {
  createCanvas, fillStyle, isGradient, measurePath, native, noise2D, Path2D, TenvideoError,
  type Canvas, type Context2D, type Fill, type Image, type Path, type Rect, type Vec2
} from '@tensorworks-net/tenvideo';

// ---- styles -------------------------------------------------------------------------------------------------------

// Lengths are units of the puppet's own coordinates, times its `detail`.
export interface EdgeStyle {
  facet?: number;     // scissors: a curve is cut in straight snips about this long. 0: the curve as it is
  wobble?: number;    // how far the cut strays from the line
  tear?: number;      // torn, not cut: how rough the edge is
}
export interface ShadowStyle {
  offset?: Vec2;      // where the light puts it: [x, y]. Default [2, 4]
  blur?: number;      // Default 5
  color?: string;     // Default 'rgba(0, 0, 0, 0.35)'
}
export interface RimStyle {
  width: number;      // a border of another color all round: a sticker's white edge, the pale core of torn paper
  color?: string;     // Default white
  ragged?: boolean;   // its outer edge is cut on its own, so its width varies
}
export interface LineStyle {
  width: number;      // a line along the edge: ink, or stitches
  color?: string;     // Default '#1c1917'
  dash?: readonly number[];
  inset?: number;     // how far inside the edge it runs (stitching). Default 0: on the edge
}
export type Texture = (ctx: Context2D, tile: { size: number; random: () => number; wrap(x: number, y: number, reach: number, mark: (x: number, y: number) => void): void }) => void;
export type TextureName = 'paper' | 'felt' | 'newsprint' | 'watercolor' | 'cardboard' | 'canvas';

export interface PaperStyle {
  edge?: EdgeStyle;
  texture?: TextureName | Texture | false;   // the sheet's surface: one of the names, or a function that paints a tile of it
  grain?: number;                            // how strongly it shows, 0 to 1. Default 0.5
  shadow?: ShadowStyle | false;              // each piece's shadow on what is under it
  rim?: RimStyle | false;
  line?: LineStyle | false;
  ink?: string;                              // every piece is this color, whatever its own (silhouettes). A piece whose own
                                             // style says `ink: undefined` keeps its color: light through a hole
  whole?: boolean;                           // the rim and the shadow go round the puppet as a whole, not round each piece
  boil?: number;                             // the edges are cut afresh this many times a second, so they shimmer. Default 0
  fps?: number;                              // poses are held at this rate (12: on twos, at 24 frames a second). Default 0: smooth
  slip?: { move?: number; turn?: number };   // how far a piece slips, in units and degrees, each time it is moved by hand
}

export const styles = {
  // construction paper, cut with scissors and moved by hand
  paper: { edge: { facet: 16, wobble: 0.7 }, texture: 'paper', grain: 0.6, shadow: { offset: [2, 4], blur: 5, color: 'rgba(0, 0, 0, 0.36)' }, fps: 12, slip: { move: 0.5, turn: 0.4 } },
  // clean vector shapes
  flat: {},
  // die-cut stickers: a white border and a soft shadow round the whole figure
  sticker: { rim: { width: 7, color: '#ffffff' }, shadow: { offset: [0, 5], blur: 12, color: 'rgba(0, 0, 0, 0.3)' }, whole: true },
  // shadow theatre: black card against the light
  silhouette: { ink: '#0d0b14', edge: { facet: 22, wobble: 0.5 }, fps: 12, slip: { move: 0.4, turn: 0.5 } },
  // torn from magazines: ragged pale edges, newsprint dots
  collage: { edge: { tear: 2.4 }, rim: { width: 2.2, color: '#f3ecdd', ragged: true }, texture: 'newsprint', grain: 0.55, shadow: { offset: [3, 5], blur: 7, color: 'rgba(0, 0, 0, 0.4)' }, fps: 8, slip: { move: 0.8, turn: 0.8 } },
  // felt: fuzzy, with stitching inside every edge
  felt: { edge: { wobble: 1 }, texture: 'felt', grain: 0.6, line: { width: 1.8, color: 'rgba(255, 255, 255, 0.7)', dash: [7, 5], inset: 6 }, shadow: { offset: [1, 3], blur: 8, color: 'rgba(0, 0, 0, 0.32)' }, fps: 12 },
  // a picture book: washes of color inside an ink line that is never drawn the same way twice
  storybook: { edge: { wobble: 1.5 }, texture: 'watercolor', grain: 0.5, line: { width: 3, color: '#2a2019' }, boil: 6, fps: 12 }
} satisfies Record<string, PaperStyle>;
export type StyleName = keyof typeof styles;

export function toStyle(style: PaperStyle | StyleName | undefined, who = 'cutout'): PaperStyle {
  if (style === undefined) return styles.paper;
  if (typeof style !== 'string') return style;
  if (!(style in styles)) throw new TenvideoError(`${who}: no style called ${JSON.stringify(style)}; there are ${Object.keys(styles).join(', ')}, or give one of your own`);
  return styles[style];
}

// ---- cutting ------------------------------------------------------------------------------------------------------

export const hash = (text: string | number): number => {
  let h = 2166136261;
  for (const ch of String(text)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  return h >>> 0;
};
export const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const far = (a: Vec2, b: Vec2) => Math.hypot(b[0] - a[0], b[1] - a[1]);

// A closed outline snipped out with scissors: its corners stay; a curve between two of them becomes straight cuts
// about `facet` long (or stays a curve that wanders, without one); every cut strays by up to `wobble`.
function snip(points: readonly Vec2[], facet: number, wobble: number, seed: number): Vec2[] {
  const count = points.length, next = random(seed);
  const at = (i: number) => points[((i % count) + count) % count];
  const corners: number[] = [];
  for (let i = 0; i < count; i++) {
    const [a, b, c] = [at(i - 1), at(i), at(i + 1)];
    const bend = Math.atan2(c[1] - b[1], c[0] - b[0]) - Math.atan2(b[1] - a[1], b[0] - a[0]);
    if (Math.abs(Math.atan2(Math.sin(bend), Math.cos(bend))) > 0.5) corners.push(i);
  }
  if (!corners.length) corners.push(Math.floor(next() * count));
  const out: Vec2[] = [];
  corners.forEach((from, k) => {
    const steps = ((corners[(k + 1) % corners.length] - from + count) % count) || count;
    const along = [0];
    for (let j = 1; j <= steps; j++) along.push(along[j - 1] + far(at(from + j - 1), at(from + j)));
    const length = along[steps], a = at(from), b = at(from + steps), chord = far(a, b);
    out.push(facet > 0 ? [a[0] + (next() - 0.5) * wobble * 0.8, a[1] + (next() - 0.5) * wobble * 0.8] : a);
    // (a straight side is one cut)
    let bow = 0;
    for (let j = 1; j < steps; j++) {
      const p = at(from + j);
      bow = Math.max(bow, chord > 1e-9 ? Math.abs((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) / chord : far(a, p));
    }
    if (bow < 0.01 * length + 0.02) return;
    if (facet > 0) {
      const cuts = Math.max(2, Math.round(length / facet));
      let j = 1;
      for (let c = 1; c < cuts; c++) {
        const want = ((c + (next() - 0.5) * 0.5) / cuts) * length;
        while (j < steps && along[j] < want) j++;
        const p = at(from + j - 1), q = at(from + j), t = (want - along[j - 1]) / Math.max(1e-9, along[j] - along[j - 1]);
        const span = far(p, q) || 1, stray = (next() * 2 - 1) * wobble;
        out.push([p[0] + (q[0] - p[0]) * t + ((q[1] - p[1]) / span) * stray, p[1] + (q[1] - p[1]) * t - ((q[0] - p[0]) / span) * stray]);
      }
    } else {
      // (drawn freehand: the curve drifts off its line and back, and meets itself where it began)
      const drift = 46;
      for (let j = 1; j < steps; j++) {
        const p = at(from + j), before = at(from + j - 1), after = at(from + j + 1), span = far(before, after) || 1;
        const stray = wobble * noise2D(seed, along[j] / drift, k * 7.3) * 1.6 * Math.min(1, along[j] / drift, (length - along[j]) / drift);
        out.push([p[0] + ((after[1] - before[1]) / span) * stray, p[1] - ((after[0] - before[0]) / span) * stray]);
      }
    }
  });
  return out;
}

// An outline torn along: fibers pull away unevenly, in large bites and small ones
function rip(points: readonly Vec2[], tear: number, seed: number): Vec2[] {
  const count = points.length, along = [0];
  for (let i = 1; i <= count; i++) along.push(along[i - 1] + far(points[i - 1], points[i % count]));
  const length = along[count], pieces = Math.max(8, Math.round(length / Math.max(1.2, tear * 0.8))), out: Vec2[] = [];
  let j = 1;
  for (let i = 0; i < pieces; i++) {
    const want = (i / pieces) * length;
    while (j < count && along[j] < want) j++;
    const p = points[j - 1], q = points[j % count], t = (want - along[j - 1]) / Math.max(1e-9, along[j] - along[j - 1]), span = far(p, q) || 1;
    const stray = tear * (0.65 * noise2D(seed, want / (tear * 5), 0.5) + 0.35 * noise2D(seed + 1, want / (tear * 1.4), 9.5)) * 1.5;
    out.push([p[0] + (q[0] - p[0]) * t + ((q[1] - p[1]) / span) * stray, p[1] + (q[1] - p[1]) * t - ((q[0] - p[0]) / span) * stray]);
  }
  return out;
}

// The strokes of a shape as they come out of the paper. `runs` are closed outlines as fine points.
export function cutOutline(runs: readonly (readonly Vec2[])[], edge: EdgeStyle, seed: number): Vec2[][] {
  const { facet = 0, wobble = 0, tear = 0 } = edge;
  return runs.map((run, index) => {
    const points: Vec2[] = [];
    for (const p of run) if (!points.length || far(p, points[points.length - 1]) > 1e-6) points.push(p);
    if (points.length > 1 && far(points[0], points[points.length - 1]) < 1e-6) points.pop();
    if (points.length < 3) return points;
    // (a small piece is cut with more care: an eye is not an octagon, and a torn button is still a button)
    const round = points.reduce((sum, p, i) => sum + far(p, points[(i + 1) % points.length]), 0);
    const snips = Math.min(facet, round / 14), stray = Math.min(wobble, round / 90), rough = Math.min(tear, round / 70);
    let out = snips > 0 || stray > 0 ? snip(points, snips, stray, seed + index * 101) : points;
    if (rough > 0 && out.length >= 3) out = rip(out, rough, seed + index * 101);
    return out;
  });
}

// ---- a piece ------------------------------------------------------------------------------------------------------

interface Edge { path: Path; rim?: Path; inset?: Path }

// A shape ready to be cut: its outline, and the ways it has been cut so far
export interface Piece {
  readonly data: string;
  readonly bounds: Rect;
  readonly seed: number;
  readonly runs: readonly (readonly Vec2[])[];
  readonly edges: Map<string, Edge>;
}

export function piece(shape: string, seed: number | string = 1): Piece {
  let measure;
  try { measure = measurePath(shape); } catch (error) { throw new TenvideoError(`cutout: ${JSON.stringify(shape.slice(0, 40))} is not a shape: ${(error as Error).message}`); }
  const runs = measure.runs.filter(run => run.points.length >= 3).map(run => run.points);
  if (!runs.length) throw new TenvideoError(`cutout: ${JSON.stringify(shape.slice(0, 40))} has no area to cut; give SVG path data of a closed shape`);
  return { data: shape, bounds: measure.bounds, seed: typeof seed === 'number' ? seed : hash(seed), runs, edges: new Map() };
}

const toPath = (runs: readonly (readonly Vec2[])[]): Path => {
  const path = new Path2D();
  for (const run of runs) {
    run.forEach(([x, y], i) => (i ? path.lineTo(x, y) : path.moveTo(x, y)));
    path.closePath();
  }
  return path;
};
const widened = (path: Path, by: number): Path => new Path2D(path).op(new Path2D(path).stroke({ width: by * 2, join: native.StrokeJoin.Round }), native.PathOp.Union);

function edgeOf(piece: Piece, style: PaperStyle, detail: number, variation: number): Edge {
  const { facet = 0, wobble = 0, tear = 0 } = style.edge ?? {};
  const rim = style.rim && !style.whole ? style.rim : undefined, inset = style.line ? (style.line.inset ?? 0) * detail : 0;
  const key = [facet, wobble, tear, detail, variation, rim?.width ?? 0, rim?.ragged ? 1 : 0, inset].join('/');
  let edge = piece.edges.get(key);
  if (!edge) {
    const scaled = { facet: facet * detail, wobble: wobble * detail, tear: tear * detail }, seed = piece.seed + variation * 7919;
    const path = facet || wobble || tear ? toPath(cutOutline(piece.runs, scaled, seed)) : new Path2D(piece.data);
    edge = { path };
    if (rim) edge.rim = widened(rim.ragged ? toPath(cutOutline(piece.runs, scaled, seed + 77)) : path, rim.width * detail);
    // (stitches only where there is room for them)
    if (inset > 0 && Math.min(piece.bounds.width, piece.bounds.height) > inset * 4) edge.inset = new Path2D(path).op(new Path2D(path).stroke({ width: inset * 2, join: native.StrokeJoin.Round }), native.PathOp.Difference);
    piece.edges.set(key, edge);
  }
  return edge;
}

// ---- textures -----------------------------------------------------------------------------------------------------

const TILE = 256;   // a tile of texture is this many units across (times `detail`)
const shade = (dark: boolean, alpha: number) => (dark ? `rgba(0, 0, 0, ${alpha})` : `rgba(255, 255, 255, ${alpha})`);

const speckle = (count: number, strength: number): Texture => (ctx, { size, random: next }) => {
  for (let i = 0; i < count; i++) {
    ctx.fillStyle = shade(next() < 0.55, (0.03 + next() * 0.07) * strength);
    const s = 0.5 + next() * 0.9;
    ctx.fillRect(next() * size, next() * size, s, s);
  }
};
const fibers = (count: number, [short, long]: Vec2, strength: number): Texture => (ctx, { size, random: next, wrap }) => {
  ctx.lineCap = 'round';
  for (let i = 0; i < count; i++) {
    const length = short + next() * (long - short), angle = next() * Math.PI * 2, bend = (next() - 0.5) * length * 0.5;
    const dx = Math.cos(angle) * length, dy = Math.sin(angle) * length;
    ctx.strokeStyle = shade(next() < 0.5, (0.05 + next() * 0.11) * strength);
    ctx.lineWidth = 0.4 + next() * 0.5;
    wrap(next() * size, next() * size, length, (x, y) => {
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.quadraticCurveTo(x + dx / 2 - (dy / length) * bend, y + dy / 2 + (dx / length) * bend, x + dx, y + dy);
      ctx.stroke();
    });
  }
};
const blotches = (count: number, [small, large]: Vec2, strength: number): Texture => (ctx, { size, random: next, wrap }) => {
  for (let i = 0; i < count; i++) {
    const r = small + next() * (large - small), dark = next() < 0.5, alpha = (0.04 + next() * 0.07) * strength;
    wrap(next() * size, next() * size, r, (x, y) => {
      const wash = ctx.createRadialGradient(x, y, r * 0.2, x, y, r);
      wash.addColorStop(0, shade(dark, alpha));
      wash.addColorStop(0.8, shade(dark, alpha * 0.7));
      wash.addColorStop(1, shade(dark, 0));
      ctx.fillStyle = wash;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    });
  }
};
const all = (...textures: Texture[]): Texture => (ctx, tile) => { for (const texture of textures) { ctx.save(); texture(ctx, tile); ctx.restore(); } };

export const textures: Record<TextureName, Texture> = {
  paper: all(speckle(2600, 1), fibers(420, [5, 20], 1)),
  felt: all(blotches(140, [18, 60], 0.3), fibers(5200, [2.5, 8], 1.5)),
  newsprint: all((ctx, { size }) => {
    // (halftone: rows of dots, every other row moved over by half)
    ctx.fillStyle = shade(true, 0.2);
    for (let row = 0; row * 4 < size; row++) for (let x = row % 2 ? 4 : 0; x < size; x += 8) {
      ctx.beginPath();
      ctx.arc(x + 2, row * 4 + 2, 1.25, 0, Math.PI * 2);
      ctx.fill();
    }
  }, speckle(900, 1)),
  watercolor: all(blotches(70, [30, 100], 0.16), speckle(1800, 0.9)),
  cardboard: all((ctx, { size }) => {
    for (let y = 0; y < size; y += 8) {
      ctx.fillStyle = shade(true, 0.07);
      ctx.fillRect(0, y, size, 2.5);
      ctx.fillStyle = shade(false, 0.06);
      ctx.fillRect(0, y + 4, size, 2);
    }
  }, speckle(2200, 1.2), fibers(160, [6, 16], 0.8)),
  canvas: (ctx, { size }) => {
    for (let at = 0; at < size; at += 4) {
      ctx.fillStyle = shade(true, 0.09);
      ctx.fillRect(at, 0, 1.2, size);
      ctx.fillRect(0, at, size, 1.2);
      ctx.fillStyle = shade(false, 0.07);
      ctx.fillRect(at + 2, 0, 1, size);
      ctx.fillRect(0, at + 2, size, 1);
    }
  }
};

const tiles = new Map<Texture, Map<number, Canvas>>();

// a tile of a texture, at `sharpness` pixels a unit (1, 2 or 4)
function tileOf(texture: Texture, sharpness: number): Canvas {
  let made = tiles.get(texture);
  if (!made) tiles.set(texture, (made = new Map()));
  let tile = made.get(sharpness);
  if (!tile) {
    tile = createCanvas(TILE * sharpness, TILE * sharpness);
    const ctx = tile.getContext('2d');
    ctx.scale(sharpness, sharpness);
    texture(ctx, {
      size: TILE,
      random: random(20251),
      // (a mark near an edge of the tile is made on the far side too, so the tiles join)
      wrap(x, y, reach, mark) {
        const xs = x < reach ? [x, x + TILE] : x > TILE - reach ? [x, x - TILE] : [x], ys = y < reach ? [y, y + TILE] : y > TILE - reach ? [y, y - TILE] : [y];
        for (const px of xs) for (const py of ys) mark(px, py);
      }
    });
    made.set(sharpness, tile);
  }
  return tile;
}

// ---- painting -----------------------------------------------------------------------------------------------------

export interface PaintOptions {
  fill: Fill;
  style: PaperStyle;
  density: number;      // device pixels per unit of the frame (shadows are measured in the frame, not the piece)
  detail?: number;      // the style's lengths are multiplied by this. Default 1
  variation?: number;   // which cutting of the edge (a boiling edge goes round a few of them)
  picture?: Image;      // a photograph the piece is cut from, in place of its color
}

// Paints one piece of paper, in its own coordinates
export function paint(ctx: Context2D, piece: Piece, { fill, style, density, detail = 1, variation = 0, picture }: PaintOptions): void {
  const edge = edgeOf(piece, style, detail, variation), { bounds } = piece;
  const color = style.ink ?? fill, own = !style.whole;
  ctx.save();
  if (own && style.shadow) {
    const { offset = [2, 4], blur = 5, color: dark = 'rgba(0, 0, 0, 0.35)' } = style.shadow;
    ctx.shadowColor = dark;
    ctx.shadowBlur = blur * detail * density;
    ctx.shadowOffsetX = offset[0] * detail * density;
    ctx.shadowOffsetY = offset[1] * detail * density;
  }
  const fillPiece = (path: Path) => {
    if (!isGradient(color)) { ctx.fillStyle = color; ctx.fill(path); return; }
    // (a gradient is laid over a box at the origin: the piece is moved there to be filled)
    ctx.save();
    ctx.translate(bounds.x, bounds.y);
    ctx.fillStyle = fillStyle(ctx, color, { width: bounds.width, height: bounds.height });
    ctx.fill(new Path2D(path).transform({ a: 1, b: 0, c: 0, d: 1, e: -bounds.x, f: -bounds.y }));
    ctx.restore();
  };
  if (edge.rim && style.rim) {
    ctx.fillStyle = style.rim.color ?? '#ffffff';
    ctx.fill(edge.rim);
    ctx.shadowColor = 'transparent';
    fillPiece(edge.path);
  } else {
    fillPiece(edge.path);
    ctx.shadowColor = 'transparent';
  }

  const texture = style.ink ? undefined : typeof style.texture === 'string' ? textures[style.texture] : style.texture || undefined;
  if (picture || texture) {
    ctx.save();
    ctx.clip(edge.path);
    if (picture) {
      // (the photograph covers the piece, cropped about its middle)
      const scale = Math.max(bounds.width / picture.width, bounds.height / picture.height), w = picture.width * scale, h = picture.height * scale;
      ctx.drawImage(picture, bounds.x + (bounds.width - w) / 2, bounds.y + (bounds.height - h) / 2, w, h);
    }
    if (texture) {
      const sharpness = density * detail > 2.4 ? 4 : density * detail > 1.2 ? 2 : 1, tile = tileOf(texture, sharpness), by = detail / sharpness;
      // (every piece is cut from another part of the sheet)
      const dx = bounds.x - (piece.seed % TILE) * detail, dy = bounds.y - ((piece.seed >>> 8) % TILE) * detail;
      ctx.translate(dx, dy);
      ctx.scale(by, by);
      ctx.globalAlpha *= Math.min(1, Math.max(0, (style.grain ?? 0.5) * 2));
      ctx.fillStyle = ctx.createPattern(tile, 'repeat')!;
      ctx.fillRect((bounds.x - dx) / by - 2, (bounds.y - dy) / by - 2, bounds.width / by + 4, bounds.height / by + 4);
    }
    ctx.restore();
  }

  if (style.line && (edge.inset || !style.line.inset)) {
    const { width, color: lineColor = '#1c1917', dash } = style.line;
    ctx.strokeStyle = lineColor;
    ctx.lineWidth = width * detail;
    ctx.lineJoin = ctx.lineCap = 'round';
    if (dash) ctx.setLineDash(dash.map(length => length * detail));
    ctx.stroke(edge.inset ?? edge.path);
  }
  ctx.restore();
}

// how far past its own outline a piece in this style may paint
export function reach(style: PaperStyle, detail = 1): number {
  const shadow = style.shadow ? Math.hypot(...(style.shadow.offset ?? [2, 4])) + (style.shadow.blur ?? 5) * 1.5 : 0;
  const { wobble = 0, tear = 0 } = style.edge ?? {};
  return (shadow + (style.rim ? style.rim.width : 0) + (style.line ? style.line.width : 0) + wobble * 2 + tear * 2) * detail;
}
