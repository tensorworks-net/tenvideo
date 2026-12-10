// Flat shapes to give depth to: from an SVG path, from points, from text. A shape is an outline and the holes in
// it, in the scene's units with y up, which is what extrude() (scene.ts) takes.
import { TenvideoError, flattenPath, native, type Path, type Vec2 } from '@tensorworks-net/tenvideo';

export interface Shape { outer: Vec2[]; holes: Vec2[][] }

const area = (points: readonly Vec2[]): number => { let sum = 0; for (let i = 0; i < points.length; i++) { const a = points[i], b = points[(i + 1) % points.length]; sum += a[0] * b[1] - b[0] * a[1]; } return sum / 2; };
function within(point: Vec2, ring: readonly Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if ((a[1] > point[1]) !== (b[1] > point[1]) && point[0] < ((b[0] - a[0]) * (point[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}
// Closed outlines into shapes, by what is inside what: an outline inside another is a hole in it, one inside
// that hole is a shape again (the even-odd rule, which is how a letter's counters are drawn)
export function shapesOf(rings: readonly (readonly Vec2[])[]): Shape[] {
  const kept = rings.filter(ring => ring.length >= 3 && Math.abs(area(ring)) > 1e-12).map(ring => ({ ring: ring.map(p => [p[0], p[1]] as Vec2), size: Math.abs(area(ring)) }));
  const parents = kept.map((item, i) => kept.filter((other, j) => j !== i && other.size > item.size && within(item.ring[0], other.ring)));
  const shapes = new Map<object, Shape>();
  kept.forEach((item, i) => { if (parents[i].length % 2 === 0) shapes.set(item, { outer: item.ring, holes: [] }); });
  kept.forEach((item, i) => {
    if (parents[i].length % 2 === 0) return;
    const parent = parents[i].reduce((a, b) => (b.size < a.size ? b : a));
    shapes.get(parent)?.holes.push(item.ring);
  });
  return [...shapes.values()];
}

export interface Box2 { left: number; right: number; bottom: number; top: number }
export function boundsOf(shapes: readonly Shape[]): Box2 {
  const box = { left: Infinity, right: -Infinity, bottom: Infinity, top: -Infinity };
  for (const shape of shapes) for (const [x, y] of shape.outer) { box.left = Math.min(box.left, x); box.right = Math.max(box.right, x); box.bottom = Math.min(box.bottom, y); box.top = Math.max(box.top, y); }
  return box;
}
const moved = (shapes: readonly Shape[], fn: (point: Vec2) => Vec2): Shape[] => shapes.map(shape => ({ outer: shape.outer.map(fn), holes: shape.holes.map(hole => hole.map(fn)) }));

export interface PathShapeOptions {
  // How many units its longer side is, with its middle at the origin. Default 1. `false`: the path's own numbers
  // are the units (its y still turned over: a path's y goes down, a scene's goes up)
  size?: number | false;
  detail?: number;         // how many edges a curve as long as the whole shape is made of. Default 96
}
// The shapes an SVG path (or a Path2D) draws
export function pathShapes(path: string | Path, { size = 1, detail = 96 }: PathShapeOptions = {}): Shape[] {
  const shapes = shapesOf(flattenPath(path, detail).filter(stroke => stroke.closed || stroke.points.length > 2).map(stroke => stroke.points));
  if (!shapes.length) throw new TenvideoError('extrude: the path has no closed shape in it');
  if (size === false) return moved(shapes, ([x, y]) => [x, -y || 0]);
  const box = boundsOf(shapes), k = size / Math.max(box.right - box.left, box.top - box.bottom, 1e-9), cx = (box.left + box.right) / 2, cy = (box.top + box.bottom) / 2;
  return moved(shapes, ([x, y]) => [(x - cx) * k, -(y - cy) * k || 0]);
}

export interface TextShapeOptions {
  font?: string;           // a family, or several: 'Inter, sans-serif'. Default 'Inter, sans-serif'
  weight?: number | string;  // Default 800
  italic?: boolean;
  size?: number;           // the height of a line of type, in units (the font's size). Default 1
  letterSpacing?: number;  // added between letters, as a part of `size`. Default 0
  lineHeight?: number;     // from one line to the next, in sizes. Default 1.1
  align?: 'left' | 'center' | 'right';             // which part of each line is at x = 0. Default 'center'
  valign?: 'middle' | 'baseline' | 'bottom';       // what is at y = 0: the middle of the text, its first line's baseline, or its lowest point. Default 'middle'
  detail?: number;         // how many edges a curve as long as a letter is made of. Default 40
}
const EM = 200;
const escape = (text: string) => text.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
// The shapes of a text's letters: the fonts are the ones Tenvideo's own text uses (the system's, and any
// registered with registerFont), and the outlines are the font's own curves.
export function textShapes(text: string, { font = 'Inter, sans-serif', weight = 800, italic = false, size = 1, letterSpacing = 0, lineHeight = 1.1, align = 'center', valign = 'middle', detail = 40 }: TextShapeOptions = {}): Shape[] {
  const k = size / EM, all: Shape[] = [];
  text.split('\n').forEach((line, index) => {
    if (!line.trim()) return;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><text x="0" y="0" xml:space="preserve" font-family="${escape(font)}" font-weight="${weight}" font-style="${italic ? 'italic' : 'normal'}" font-size="${EM}" letter-spacing="${letterSpacing * EM}">${escape(line)}</text></svg>`;
    const drawn = native.convertSVGTextToPath(svg).toString('utf8');
    let shapes: Shape[] = [];
    for (const [tag] of drawn.matchAll(/<path\b[^>]*>/g)) {
      const d = /\sd="([^"]*)"/.exec(tag)?.[1], shift = /transform="translate\(\s*(-?[\d.e+-]+)[\s,]*(-?[\d.e+-]+)?\s*\)"/.exec(tag);
      if (!d) continue;
      const dx = Number(shift?.[1] ?? 0), dy = Number(shift?.[2] ?? 0);
      // (a letter at a time: a letter's holes are its own, and each has its curves made as fine as the next)
      shapes.push(...moved(shapesOf(flattenPath(d, detail).map(stroke => stroke.points)), ([x, y]) => [(x + dx) * k, -(y + dy) * k - index * lineHeight * size]));
    }
    if (!shapes.length) return;
    const box = boundsOf(shapes), by = align === 'left' ? -box.left : align === 'right' ? -box.right : -(box.left + box.right) / 2;
    shapes = moved(shapes, ([x, y]) => [x + by, y]);
    all.push(...shapes);
  });
  if (!all.length) throw new TenvideoError(`text3d: nothing to draw in '${text}' (is the font '${font}' there?)`);
  if (valign === 'baseline') return all;
  const box = boundsOf(all), up = valign === 'bottom' ? -box.bottom : -(box.top + box.bottom) / 2;
  return moved(all, ([x, y]) => [x, y + up]);
}
