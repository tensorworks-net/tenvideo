import assert from 'node:assert/strict';
import { test } from 'node:test';
import { composition, createCanvas, createRenderer, layer, loadImage, renderStill, silentLogger, solid, text, type DrawContext, type Layer, type LayerLike, type Source, type Vec2 } from '@tensorworks-net/tenvideo';
import {
  annotate, annotateInTurn, annotation, markTime, random, roughArrow, roughCircle, roughen, roughEllipse, roughLine, roughPath, roughPolygon, roughRect, sketch,
  type AnnotationType, type FillStyle
} from '../src/index.ts';

// ---- helpers -----------------------------------------------------------------------------------------------------------
interface Picture { width: number; height: number; data: Uint8ClampedArray }

// (shapes are given the whole frame as their box, so their coordinates are the frame's)
const FULL: Vec2 = [400, 300];
const scene = (layers: LayerLike[], size: Vec2 = [400, 300]) => composition({ size, fps: 10, duration: 3, layers });

async function frameOf(source: Source, time: number, scale = 1): Promise<Picture> {
  const renderer = await createRenderer(source, { log: silentLogger, scale });
  try {
    const surface = await renderer.frame(Math.round(time * renderer.fps));
    const { data } = surface.ctx.getImageData(0, 0, surface.width, surface.height);
    return { width: surface.width, height: surface.height, data: new Uint8ClampedArray(data) };
  } finally { await renderer.close(); }
}

const alpha = (p: Picture, x: number, y: number) => p.data[(Math.round(y) * p.width + Math.round(x)) * 4 + 3];
const rgba = (p: Picture, x: number, y: number) => { const i = (Math.round(y) * p.width + Math.round(x)) * 4; return [...p.data.slice(i, i + 4)]; };
// is there ink (an opaque enough pixel, or one that differs from `paper`) within `r` pixels of (x, y)?
function inkNear(p: Picture, x: number, y: number, r = 4, paper?: readonly number[]): boolean {
  for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
    const px = Math.round(x + dx), py = Math.round(y + dy);
    if (px < 0 || py < 0 || px >= p.width || py >= p.height) continue;
    if (paper ? rgba(p, px, py).some((v, i) => Math.abs(v - paper[i]) > 40) : alpha(p, px, py) > 100) return true;
  }
  return false;
}
// every inked pixel, as [x, y]
function inked(p: Picture, threshold = 100): Vec2[] {
  const out: Vec2[] = [];
  for (let y = 0; y < p.height; y++) for (let x = 0; x < p.width; x++) if (p.data[(y * p.width + x) * 4 + 3] > threshold) out.push([x, y]);
  return out;
}
const frameAt = (time: number): DrawContext => ({ time, frame: 0, fps: 10, size: { width: 400, height: 300 }, duration: Infinity, density: 1, pool: undefined as never, preview: false });

// ---- determinism -------------------------------------------------------------------------------------------------------
test('the same seed gives the same strokes, another seed others', () => {
  const line: Vec2[] = [[10, 10], [300, 40]];
  assert.deepEqual(roughen(line, {}, random(7)), roughen(line, {}, random(7)));
  assert.notDeepEqual(roughen(line, {}, random(7)), roughen(line, {}, random(8)));
  const marks = (seed?: number) => roughRect({ x: 20, y: 30, width: 200, height: 100, fill: '#f00', seed }).shapes[0].marks(frameAt(0));
  assert.deepEqual(marks(), marks());
  assert.deepEqual(marks(3), marks(3));
  assert.notDeepEqual(marks(1), marks(2));
  // (two shapes of other sizes do not share strokes: the seed comes from the shape's numbers too)
  const a = roughLine([0, 0], [200, 0]).shapes[0].marks(frameAt(0))[0].points, b = roughLine([0, 0], [201, 0]).shapes[0].marks(frameAt(0))[0].points;
  assert.ok(Math.abs(a[a.length - 1][1] - b[b.length - 1][1]) > 1e-6);
});

test('a ruler (roughness 0) draws the shape exactly', () => {
  const points = roughen([[0, 0], [100, 0]], { roughness: 0 }, random(1));
  assert.ok(points.every(([, y]) => Math.abs(y) < 1e-9));
  assert.equal(points[0][0], 0);
  assert.equal(points.at(-1)![0], 100);
});

test('scale 1 and scale 2 draw the same shapes', async () => {
  const drawing = scene([sketch([
    roughRect({ x: 40, y: 40, width: 160, height: 100, stroke: '#000', fill: '#000', fillStyle: 'cross-hatch' }),
    roughCircle({ center: [300, 120], radius: 60, stroke: '#000' }),
    roughArrow([60, 240], [340, 230], { stroke: '#000', bend: 0.2 })
  ], { size: [400, 300] })]);
  const one = await frameOf(drawing, 0, 1), two = await frameOf(drawing, 0, 2);
  // the larger picture brought down to the smaller one's size, pixel by pixel
  let differ = 0, ink = 0;
  for (let y = 0; y < 300; y++) for (let x = 0; x < 400; x++) {
    const big = (alpha(two, 2 * x, 2 * y) + alpha(two, 2 * x + 1, 2 * y) + alpha(two, 2 * x, 2 * y + 1) + alpha(two, 2 * x + 1, 2 * y + 1)) / 4;
    const small = alpha(one, x, y);
    if (small > 128 || big > 128) ink++;
    if (Math.abs(big - small) > 128) differ++;
  }
  assert.ok(ink > 2000, `expected a drawing, got ${ink} inked pixels`);
  assert.ok(differ / ink < 0.06, `${differ} of ${ink} inked pixels differ between scales`);
});

test('a still is the same picture as that frame of a render, in whatever order frames are drawn', async () => {
  const drawing = scene([solid('#fff'), sketch([roughRect({ x: 40, y: 40, width: 300, height: 200, stroke: '#111', fill: '#e11d48' })], { duration: 2, size: [400, 300] })]);
  const renderer = await createRenderer(drawing, { log: silentLogger });
  const grab = async (n: number) => { const s = await renderer.frame(n); return Buffer.from(s.ctx.getImageData(0, 0, s.width, s.height).data); };
  let seven: Buffer, again: Buffer;
  try {
    seven = await grab(7);
    await grab(15);
    await grab(2);
    again = await grab(7);
  } finally { await renderer.close(); }
  assert.ok(seven.equals(again), 'frame 7 differs when drawn again after others');
  const png = await loadImage(await renderStill(drawing, 0.7));
  const canvas = createCanvas(400, 300), ctx = canvas.getContext('2d');
  ctx.drawImage(png, 0, 0);
  assert.ok(Buffer.from(ctx.getImageData(0, 0, 400, 300).data).equals(seven), 'the still at 0.7 s differs from frame 7');
});

// ---- drawn on ----------------------------------------------------------------------------------------------------------
test('drawn on: nothing at 0, the start but not the end at 0.3, all of it at 1', async () => {
  const line = sketch(roughLine([20, 50], [380, 50], { stroke: '#000', strokeWidth: 6 }), { progress: t => t, size: [400, 100] });
  const at = (p: number) => frameOf(scene([line], [400, 100]), p);
  const none = await at(0);
  assert.equal(inked(none, 0).length, 0, 'something is drawn at progress 0');
  const part = await at(0.3);
  assert.ok(inkNear(part, 40, 50, 8), 'the start is not drawn at 0.3');
  assert.ok(!inkNear(part, 360, 50, 8), 'the end is drawn at 0.3');
  const all = await at(1);
  assert.ok(inkNear(all, 40, 50, 8) && inkNear(all, 200, 50, 8) && inkNear(all, 360, 50, 8), 'not all of it is drawn at 1');
});

test('drawn on over a duration from a start, eased; the fill is hatched after the outline', async () => {
  const box = roughRect({ x: 50, y: 50, width: 300, height: 200, stroke: '#000', fill: '#f00', duration: 1, start: 0.5, ease: 'linear', size: FULL });
  assert.equal(inked(await frameOf(scene([box]), 0.4), 0).length, 0);
  // where the outline ends and the fill begins, as a share of the pen's time
  const marks = box.shapes[0].marks(frameAt(0)), outline = marks.filter(m => m.color === '#000'), total = markTime(marks);
  const share = markTime(outline) / total;
  assert.ok(share > 0.1 && share < 0.9, `the outline takes ${share} of the time`);
  const red = (p: { data: Uint8ClampedArray }) => { let n = 0; for (let i = 0; i < p.data.length; i += 4) if (p.data[i] > 200 && p.data[i + 1] < 80 && p.data[i + 3] > 200) n++; return n; };
  const before = await frameOf(scene([box]), 0.5 + share * 0.9), after = await frameOf(scene([box]), 1.6);
  assert.equal(red(before), 0, 'the fill starts before the outline is done');
  assert.ok(inkNear(before, 50, 150, 6) && inkNear(before, 350, 150, 6), 'the outline is not drawn first');
  assert.ok(red(after) > 2000, 'the fill is not there at the end');
});

// ---- fills -------------------------------------------------------------------------------------------------------------
const insidePolygon = (points: readonly Vec2[], [x, y]: Vec2) => {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [xi, yi] = points[i], [xj, yj] = points[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};
const toSegment = ([x, y]: Vec2, [ax, ay]: Vec2, [bx, by]: Vec2) => {
  const dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(x - ax - t * dx, y - ay - t * dy);
};
const nearPolygon = (points: readonly Vec2[], p: Vec2, tolerance: number) =>
  insidePolygon(points, p) || points.some((a, i) => toSegment(p, a, points[(i + 1) % points.length]) <= tolerance);

for (const style of ['hachure', 'cross-hatch', 'zigzag', 'dots', 'solid'] as FillStyle[]) {
  test(`${style} fills stay inside their shape`, async () => {
    const square: Vec2[] = [[60, 50], [340, 50], [340, 250], [60, 250]];
    const ell = { x: 80, y: 40, width: 240, height: 220 };
    const shapes = [
      [roughRect({ x: 60, y: 50, width: 280, height: 200, stroke: false, fill: '#000', fillStyle: style, roughness: 1.5, size: FULL }), (p: Vec2) => nearPolygon(square, p, 3)],
      [roughEllipse({ ...ell, stroke: false, fill: '#000', fillStyle: style, roughness: 1.5, size: FULL }),
        ([x, y]: Vec2) => Math.hypot((x - 200) / 123, (y - 150) / 113) <= 1]
    ] as const;
    // an L, whose inside corner hatching must not cross (zigzag joins rows only where a row is one piece)
    const ell2: Vec2[] = [[50, 40], [200, 40], [200, 160], [350, 160], [350, 260], [50, 260]];
    const all = [...shapes, [roughPolygon({ points: ell2, stroke: false, fill: '#000', fillStyle: style, hachureGap: 12, size: FULL }), (p: Vec2) => nearPolygon(ell2, p, 3)] as const];
    for (const [shape, inside] of all) {
      const picture = await frameOf(scene([shape]), 0);
      const ink = inked(picture);
      assert.ok(ink.length > 400, `${shape.shapes[0].kind}: hardly anything is drawn (${ink.length} pixels)`);
      const outside = ink.filter(p => !inside([p[0] + 0.5, p[1] + 0.5]));
      assert.ok(outside.length <= ink.length * 0.002, `${shape.shapes[0].kind}: ${outside.length} of ${ink.length} pixels are outside, e.g. ${outside.slice(0, 3).join(' ')}`);
    }
  });
}

test('a path is drawn where its data says, and closed parts of it are filled', async () => {
  const picture = await frameOf(scene([roughPath('M 50 50 L 350 50 L 200 250 Z', { stroke: '#000', fill: '#000', fillStyle: 'solid', size: FULL })]), 0);
  assert.ok(inkNear(picture, 50, 50) && inkNear(picture, 350, 50) && inkNear(picture, 200, 250));
  assert.ok(inkNear(picture, 200, 110, 1), 'not filled');
  assert.ok(!inkNear(picture, 80, 200, 6), 'drawn outside the triangle');
});

// ---- annotations -------------------------------------------------------------------------------------------------------
const BOX = { x: 100, y: 100, width: 200, height: 60 };
const annotated = (type: AnnotationType, options = {}) => frameOf(scene([solid('#fff'), annotate(BOX, { type, color: '#000', duration: 0.5, ...options })]), 1);
const WHITE = [255, 255, 255, 255];

test('underline: under the box, not through it', async () => {
  const p = await annotated('underline');
  assert.ok(inkNear(p, 120, 160, 6, WHITE) && inkNear(p, 200, 160, 6, WHITE) && inkNear(p, 280, 160, 6, WHITE));
  assert.ok(!inkNear(p, 200, 130, 10, WHITE) && !inkNear(p, 200, 100, 10, WHITE));
});

test('strike-through: across the middle', async () => {
  const p = await annotated('strike-through');
  assert.ok(inkNear(p, 120, 130, 6, WHITE) && inkNear(p, 280, 130, 6, WHITE));
  assert.ok(!inkNear(p, 200, 105, 6, WHITE) && !inkNear(p, 200, 158, 6, WHITE));
});

test('box: round the box, with its padding', async () => {
  const p = await annotated('box');
  for (const [x, y] of [[200, 92], [200, 168], [92, 130], [308, 130]] as Vec2[]) assert.ok(inkNear(p, x, y, 6, WHITE), `no edge near ${x}, ${y}`);
  assert.ok(!inkNear(p, 200, 130, 20, WHITE));
});

test('circle: an oval outside the box, nothing inside it', async () => {
  const p = await annotated('circle');
  assert.ok(!inkNear(p, 200, 130, 25, WHITE));
  // (the box with its padding is 216 × 76; the oval passes outside its corners)
  assert.ok(inkNear(p, 200, 130 - 62, 8, WHITE) && inkNear(p, 200, 130 + 62, 8, WHITE), 'not above and below');
  assert.ok(inkNear(p, 200 - 137, 130, 8, WHITE) && inkNear(p, 200 + 137, 130, 8, WHITE), 'not left and right');
  const inside = await annotated('circle', { fit: 'inside' });
  assert.ok(inkNear(inside, 200, 130 - 38, 6, WHITE) && inkNear(inside, 200 - 108, 130, 6, WHITE), 'inside: not touching the edges');
});

test('highlight: a yellow marker over the box, multiplied over what is beneath', async () => {
  const p = await frameOf(scene([solid('#fff'), annotate(BOX, { type: 'highlight', duration: 0.5 })]), 1);
  const middle = rgba(p, 200, 130);
  assert.ok(middle[0] > 230 && middle[1] > 200 && middle[2] < 120, `not yellow in the middle: ${middle}`);
  assert.ok(rgba(p, 120, 110)[2] < 120 && rgba(p, 280, 150)[2] < 120, 'does not cover the box');
  assert.deepEqual(rgba(p, 200, 200), WHITE);
  // multiplied: over black text it stays black
  const over = await frameOf(scene([solid('#fff'), layer(solid('#000'), { position: [200, 130], scale: 0.05 }), annotate(BOX, { type: 'highlight', duration: 0.5 })]), 1);
  assert.ok(rgba(over, 200, 130)[0] < 30, 'the marker covers what is beneath it instead of multiplying');
});

test('crossed-off: an X from corner to corner', async () => {
  const p = await annotated('crossed-off');
  for (const [x, y] of [[200, 130], [110, 103], [290, 157], [290, 103], [110, 157]] as Vec2[]) assert.ok(inkNear(p, x, y, 6, WHITE), `no line near ${x}, ${y}`);
  assert.ok(!inkNear(p, 200, 104, 5, WHITE) && !inkNear(p, 130, 130, 5, WHITE));
});

test('bracket: on the sides asked for', async () => {
  const right = await annotated('bracket');
  assert.ok(inkNear(right, 310, 130, 6, WHITE) && !inkNear(right, 90, 130, 8, WHITE));
  const both = await annotated('bracket', { sides: ['left', 'top'] });
  assert.ok(inkNear(both, 90, 130, 6, WHITE) && inkNear(both, 200, 90, 6, WHITE) && !inkNear(both, 310, 130, 8, WHITE));
});

test('several lines: an underline under each', async () => {
  const p = await annotated('underline', { lines: 2 });
  assert.ok(inkNear(p, 200, 130, 6, WHITE) && inkNear(p, 200, 160, 6, WHITE));
  const boxes = await annotated('underline', { lines: [{ x: 0, y: 0, width: 200, height: 30 }, { x: 0, y: 30, width: 80, height: 30 }] });
  assert.ok(inkNear(boxes, 250, 130, 6, WHITE) && inkNear(boxes, 150, 160, 6, WHITE) && !inkNear(boxes, 250, 160, 10, WHITE));
});

test('a text source\'s own lines: each underline as long as its line; `lines` overrides them', async () => {
  const words = text('A much longer first line\nshort', { size: 40, align: 'center' }), size = words.size!;
  const [first, second] = words.lines();
  assert.ok(second.width < first.width / 2, 'the test needs a short second line');
  const at = [20, 40] as const, place = layer(words, { anchor: [0, 0], position: [...at] });
  const p = await frameOf(scene([solid('#fff'), annotate(place, { type: 'underline', color: '#000', duration: 0.2 })], [700, 300]), 1);
  const under = (line: typeof first, x: number) => inkNear(p, at[0] + x, at[1] + line.y + line.height, 5, WHITE);
  assert.ok(under(first, first.x + 10) && under(first, first.x + first.width - 10), 'the first line is not underlined end to end');
  assert.ok(under(second, second.x + second.width / 2), 'the second line is not underlined');
  assert.ok(!under(second, first.x + 8) && !under(second, first.x + first.width - 8), 'the second line\'s underline is as long as the first line');
  // given `lines: 1`, the whole box is one line, underlined at its foot from edge to edge
  const one = await frameOf(scene([solid('#fff'), annotate(place, { type: 'underline', color: '#000', duration: 0.2, lines: 1 })], [700, 300]), 1);
  assert.ok(inkNear(one, at[0] + 8, at[1] + size.height, 5, WHITE) && !inkNear(one, at[0] + size.width / 2, at[1] + first.y + first.height, 5, WHITE));
});

test('an annotation of a layer follows its position, anchor and scale', async () => {
  const word = text('Hello', { size: 40 }), size = word.size!;
  const target: Layer = layer(word, { anchor: [0, 0], position: [50, 60], scale: 2 });
  const p = await frameOf(scene([solid('#fff'), annotate(target, { type: 'box', color: '#f00', padding: 0, duration: 0.2 })]), 1);
  const red = (x: number, y: number) => { for (let d = -4; d <= 4; d++) for (let e = -4; e <= 4; e++) { const [r, g] = rgba(p, x + d, y + e); if (r > 200 && g < 80) return true; } return false; };
  const [right, bottom] = [50 + size.width * 2, 60 + size.height * 2];
  assert.ok(red(50, 60 + size.height) && red(right, 60 + size.height) && red(50 + size.width, 60) && red(50 + size.width, bottom), 'the box is not round the scaled text');
  // and a bare source is placed as layer() would place it: in the middle
  const middle = await frameOf(scene([solid('#fff'), annotate(word, { type: 'box', color: '#f00', padding: 0, duration: 0.2 })]), 1);
  assert.ok(inkNear(middle, 200 - size.width / 2, 150, 5, WHITE) && inkNear(middle, 200 + size.width / 2, 150, 5, WHITE), 'a bare source is not annotated in the middle');
  assert.ok(!inkNear(middle, 200, 150, 8, WHITE));
});

test('an annotation is drawn on over its duration from its start', async () => {
  const layers = [annotate(BOX, { type: 'underline', color: '#000', start: 1, duration: 1, ease: 'linear', iterations: 1 })];
  assert.equal(inked(await frameOf(scene(layers), 0.9), 0).length, 0);
  const part = await frameOf(scene(layers), 1.3);
  assert.ok(inkNear(part, 110, 160, 6) && !inkNear(part, 290, 160, 6), 'at a third: not the start only');
  const right = await frameOf(scene([annotate(BOX, { type: 'underline', color: '#000', duration: 1, ease: 'linear', iterations: 1, rtl: true })]), 0.3);
  assert.ok(inkNear(right, 290, 160, 6) && !inkNear(right, 110, 160, 6), 'right to left: not from the right');
});

test('annotateInTurn: one after another', async () => {
  const layers = annotateInTurn([
    { target: { x: 20, y: 20, width: 100, height: 40 }, type: 'box', color: '#000', duration: 0.5 },
    { target: { x: 220, y: 20, width: 100, height: 40 }, type: 'box', color: '#000', duration: 0.5 }
  ], { start: 0.2, gap: 0.3 });
  assert.equal(layers.length, 2);
  const early = await frameOf(scene(layers), 0.8);
  assert.ok(inkNear(early, 70, 12, 6) && !inkNear(early, 270, 12, 8), 'the second is drawn with the first');
  const late = await frameOf(scene(layers), 1.6);
  assert.ok(inkNear(late, 70, 12, 6) && inkNear(late, 270, 12, 6), 'the second is not drawn after the first');
});

test('an annotation source has room round its box for strokes that go outside it', () => {
  const circle = annotation({ type: 'circle', size: [200, 60] });
  assert.ok(circle.inset > 30, `inset ${circle.inset}`);
  assert.equal(circle.size!.width, 200 + circle.inset * 2);
  assert.throws(() => annotate({ x: 0, y: 0, width: 10, height: 10 }, { type: 'scribble' as AnnotationType }), /no annotation type "scribble"/);
});
