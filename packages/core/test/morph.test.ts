import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  composition, defineTransition, drawOutline, ellipse, flattenPath, group, layer, layerOutlines, line, linear, linearGradient, mixOutline, mixOutlines, morph,
  outline, paint, pairsBetween, parted, path, polygon, rect, sequence, settledBy, splitOutline, subdivide, SurfacePool, transformOutline,
  createCanvas, type DrawContext, type FrameScope, type Outline, type Source, type Vec2
} from '../src/index.ts';
import { near, pixel, pixels } from './helpers.ts';

const size = [100, 60] as const;
const about = (actual: number, expected: number, tolerance = 1e-6, message = '') => assert.ok(Math.abs(actual - expected) <= tolerance, `${message ? `${message}: ` : ''}expected about ${expected}, got ${actual}`);
const samePoint = (actual: Vec2, expected: readonly number[], tolerance = 1e-6, message = '') => { about(actual[0], expected[0], tolerance, message); about(actual[1], expected[1], tolerance, message); };
// twice the area inside a ring, and how far round it is
const area = (points: readonly Vec2[]) => Math.abs(points.reduce((sum, [x, y], i) => { const [nx, ny] = points[(i + 1) % points.length]; return sum + (x * ny - nx * y); }, 0)) / 2;
const frameAt = (time: number, box: readonly [number, number] = size): DrawContext & FrameScope =>
  ({ time, frame: 0, fps: 30, size: { width: box[0], height: box[1] }, duration: Infinity, density: 1, pool: new SurfacePool(), preview: false });
const outlinesOf = (source: Source, time = 0, names?: string[]) => source.morphable!.outlines({ ...frameAt(time), size: source.size! }, names);

// ---- outlines ------------------------------------------------------------------------------------------------------
test('the makers start at the top and go clockwise', () => {
  assert.deepEqual(outline.box(10, 20, 30, 40).points, [[10, 20], [40, 20], [40, 60], [10, 60]]);
  const round = outline.circle(50, 50, 20, {}, 8);
  assert.equal(round.points.length, 8);
  samePoint(round.points[0], [50, 30], 1e-9, 'the top');
  samePoint(round.points[2], [70, 50], 1e-9, 'then the right');
  const soft = outline.roundBox(0, 0, 100, 60, 10);
  samePoint(soft.points[0], [50, 0], 1e-9, 'the middle of the top edge');
  assert.ok(soft.points.every(([x, y]) => x >= -1e-9 && x <= 100 + 1e-9 && y >= -1e-9 && y <= 60 + 1e-9));
  about(area(soft.points), 100 * 60 - (4 - Math.PI) * 100, 12, 'a box less its four corners');
  assert.deepEqual(outline.roundBox(0, 0, 10, 10, 0).points, [[5, 0], [10, 0], [10, 10], [0, 10], [0, 0]]);
  const bow = outline.arc(0, 0, 10, 0, Math.PI);
  assert.ok(!bow.closed);
  samePoint(bow.points[0], [10, 0]);
  samePoint(bow.points.at(-1)!, [-10, 0]);
  assert.equal(outline.halfDisc(0, 0, 10).closed, true);
});

test('trim keeps part of a line\'s length', () => {
  const bent: Vec2[] = [[0, 0], [10, 0], [10, 10]];
  assert.equal(outline.trim(bent, 1), bent, 'all of it is the line itself');
  assert.deepEqual(outline.trim(bent, 0.25), [[0, 0], [5, 0]]);
  assert.deepEqual(outline.trim(bent, 0.75), [[0, 0], [10, 0], [10, 5]]);
  assert.deepEqual(outline.trim(bent, 0.75, 0.25), [[5, 0], [10, 0], [10, 5]]);
  assert.deepEqual(outline.trim(bent, 0), [[0, 0], [0, 0]], 'none of it is a point where it starts');
});

test('subdivide adds corners and keeps the ones there were', () => {
  const square = outline.box(0, 0, 10, 10).points, more = subdivide(square, 11, true);
  assert.equal(more.length, 11);
  for (const corner of square) assert.ok(more.some(point => point[0] === corner[0] && point[1] === corner[1]));
  about(area(more), 100, 1e-9, 'the same shape');
  const open = subdivide([[0, 0], [10, 0]], 5, false);
  assert.deepEqual(open, [[0, 0], [2.5, 0], [5, 0], [7.5, 0], [10, 0]]);
  assert.equal(subdivide(square, 3, true), square, 'never fewer');
});

test('one outline part way to another', () => {
  const a = outline.box(0, 0, 10, 10, { fill: '#ff0000' }), b = outline.box(100, 0, 30, 30, { fill: '#0000ff', stroke: '#ffffff', width: 4 });
  assert.equal(mixOutline(a, b, 0), a);
  assert.equal(mixOutline(a, b, 1), b);
  const half = mixOutline(a, b, 0.5);
  assert.deepEqual(half.points, [[50, 0], [70, 0], [70, 20], [50, 20]]);
  assert.equal(half.fill, 'rgb(128, 0, 128)');
  assert.equal(half.stroke, 'rgba(255, 255, 255, 0.5)', 'a stroke the other does not have comes from nothing');
  assert.equal(half.width, 2);
  assert.equal(half.closed, true);
  // different numbers of corners; an open line and a closed shape
  const round = mixOutline(a, outline.circle(5, 5, 5, {}, 24), 0.5);
  assert.equal(round.points.length, 24);
  const closing = mixOutline(outline.line([[0, 0], [10, 0], [20, 0]], { stroke: '#fff', width: 2 }), a, 0.5);
  assert.equal(closing.closed, true);
  assert.equal(closing.points.length, 4, 'out along the line and back');
  about(mixOutline({ ...a, alpha: 0 }, a, 0.25).alpha!, 0.25);
});

test('align turns a closed outline to match the other', () => {
  const a = outline.box(0, 0, 10, 10);
  // the same square somewhere else, drawn from another corner and the other way round
  const b: Outline = { closed: true, points: [[30, 10], [30, 0], [20, 0], [20, 10]] };
  about(area(mixOutline(a, b, 0.5).points), 0, 1e-9, 'unmatched, it turns inside out on the way');
  const matched = mixOutline(a, b, 0.5, { align: true });
  about(area(matched.points), 100, 1e-9, 'matched, it only moves');
  assert.deepEqual(matched.points, [[10, 0], [20, 0], [20, 10], [10, 10]]);
});

test('an outline splits into pieces that are together itself', () => {
  const pieces = splitOutline(outline.line([[0, 0], [90, 0]], { stroke: '#fff' }), 3);
  assert.equal(pieces.length, 3);
  samePoint(pieces[0].points[0], [0, 0]);
  samePoint(pieces[2].points.at(-1)!, [90, 0]);
  assert.ok(pieces[0].points.at(-1)![0] >= 30 && pieces[1].points[0][0] === 30, 'each runs under the next');
  const bent = splitOutline(outline.line([[0, 0], [10, 0], [10, 10]]), 2);
  assert.deepEqual(bent[1].points[0], [10, 0]);
  const box = outline.box(0, 0, 10, 10);
  assert.deepEqual(splitOutline(box, 3), [box, box, box], 'a closed one is given over again');
  assert.deepEqual(splitOutline(box, 1), [box]);
});

test('many outlines on the way to many others', () => {
  const ring = outline.arc(50, 50, 40, 0, Math.PI * 2, { stroke: '#ff0000', width: 6 });
  const dots = [0, 1, 2, 3].map(n => outline.circle(10 + n * 20, 5, 3, { fill: '#0000ff' }));
  assert.equal(mixOutlines([ring], dots, 0.5).length, 4, 'one breaks into four');
  assert.equal(mixOutlines(dots, [ring], 0.5).length, 4, 'four gather into one');
  assert.deepEqual(mixOutlines([ring], dots, 1), dots);
  const two = mixOutlines(dots.slice(0, 2), dots.slice(2), 0.5);
  about(two[0].points[0][0], 30, 1e-9, 'the first goes to the first');
  about(two[1].points[0][0], 50, 1e-9);
  // each pair can have its own progress
  const staggered = mixOutlines(dots.slice(0, 2), dots.slice(2), 0.5, index => (index === 0 ? 1 : 0));
  assert.equal(staggered[0], dots[2]);
  assert.equal(staggered[1], dots[1]);
  // with nothing to come from or go to, they fade
  about(mixOutlines([], dots, 0.25)[0].alpha!, 0.25);
  about(mixOutlines(dots, [], 0.25)[0].alpha!, 0.75);
});

test('a transform moves an outline and scales its stroke', () => {
  const moved = transformOutline(outline.box(0, 0, 10, 10, { stroke: '#fff', width: 2, glow: '#fff' }), [2, 0, 0, 2, 5, 7], 0.5);
  assert.deepEqual(moved.points, [[5, 7], [25, 7], [25, 27], [5, 27]]);
  assert.equal(moved.width, 4);
  assert.equal(moved.blur, 16);
  assert.equal(moved.alpha, 0.5);
  const turned = transformOutline(outline.line([[10, 0]]), [0, 1, -1, 0, 0, 0]);
  samePoint(turned.points[0], [0, 10]);
});

test('paths are flattened to corners, one list for each stroke of the pen', () => {
  assert.deepEqual(flattenPath('M0 0 h10 v10 h-10 z'), [{ points: [[0, 0], [10, 0], [10, 10], [0, 10]], closed: true }]);
  const two = flattenPath('M0 0 L10 0 L10 10 Z M20 20 l10 0');
  assert.equal(two.length, 2);
  assert.deepEqual(two[1], { points: [[20, 20], [30, 20]], closed: false });
  // a circle, as two arcs: closed, round, and with about as many corners as asked for
  const [round] = flattenPath('M 100 50 A 50 50 0 1 1 0 50 A 50 50 0 1 1 100 50');
  assert.equal(round.closed, true, 'it ends where it began');
  assert.ok(round.points.length > 40 && round.points.length < 400, `${round.points.length} corners`);
  for (const [x, y] of round.points) about(Math.hypot(x - 50, y - 50), 50, 0.3);
  about(area(round.points), Math.PI * 2500, 30);
  assert.ok(flattenPath('M 100 50 A 50 50 0 1 1 0 50 A 50 50 0 1 1 100 50', 16)[0].points.length < round.points.length, 'less detail, fewer corners');
  // a curve keeps the corners at its ends
  const [curve] = flattenPath('M0 0 L50 0 C 80 0 100 20 100 50 L100 100');
  assert.ok(curve.points.some(([x, y]) => x === 50 && y === 0) && curve.points.some(([x, y]) => x === 100 && y === 50));
  assert.equal(curve.closed, false);
  assert.deepEqual(flattenPath(''), []);
});

test('an outline draws as it says', () => {
  const canvas = createCanvas(40, 40), ctx = canvas.getContext('2d');
  drawOutline(ctx, outline.box(10, 10, 20, 20, { fill: '#ff0000', alpha: 0.5 }));
  drawOutline(ctx, outline.line([[0, 35], [40, 35]], { stroke: '#0000ff', width: 4 }));
  const at = (x: number, y: number) => [...ctx.getImageData(x, y, 1, 1).data];
  near(at(20, 20) as [number, number, number, number], [255, 0, 0, 128], 2);
  near(at(20, 35) as [number, number, number, number], [0, 0, 255, 255], 2);
  assert.equal(at(2, 2)[3], 0);
  assert.equal(ctx.globalAlpha, 1, 'and leaves the context as it found it');
});

// ---- what sources are made of --------------------------------------------------------------------------------------
test('the shapes give themselves as outlines', () => {
  const box = rect({ size: [40, 20], fill: '#ff0000' });
  assert.deepEqual(box.morphable!.names, ['rect']);
  const [plain] = outlinesOf(box);
  assert.deepEqual(plain, { points: [[20, 0], [40, 0], [40, 20], [0, 20], [0, 0]], closed: true, fill: '#ff0000' });
  const soft = outlinesOf(rect({ size: [40, 20], radius: time => 10 * time, stroke: '#ffffff', strokeWidth: 3, lineJoin: 'round' }), 0.5)[0];
  assert.ok(soft.points.length > 8, 'round corners, at the radius it has now');
  assert.equal(soft.fill, undefined, 'a stroke alone has no fill');
  assert.deepEqual([soft.stroke, soft.width, soft.join], ['#ffffff', 3, 'round']);

  const [round] = outlinesOf(ellipse({ size: [40, 20], name: 'ball' }));
  assert.equal(round.fill, '#fff', 'white unless told otherwise');
  samePoint(round.points[0], [20, 0], 1e-9, 'from the top');
  assert.ok(round.points.every(([x, y]) => ((x - 20) / 20) ** 2 + ((y - 10) / 10) ** 2 < 1 + 1e-9));
  assert.deepEqual(outlinesOf(ellipse({ size: [40, 20], name: 'ball' }), 0, ['other']), [], 'only when it is the part asked for');
  assert.equal(outlinesOf(ellipse({ size: [40, 20], name: 'ball' }), 0, ['ball']).length, 1);

  const moving = polygon({ size: [50, 50], points: time => [[0, 0], [50, 0], [50 * time, 50]], fill: linearGradient(['#ff0000', '#0000ff']) });
  const [corner] = outlinesOf(moving, 0.5);
  assert.deepEqual(corner.points, [[0, 0], [50, 0], [25, 50]]);
  assert.equal(corner.fill, 'rgb(128, 0, 128)', 'a gradient is the average of its colours');

  const [stroke] = outlinesOf(line([0, 0], [30, 40]));
  assert.deepEqual([stroke.points, stroke.closed, stroke.stroke, stroke.width, stroke.cap, stroke.fill], [[[0, 0], [30, 40]], false, '#fff', 4, 'round', undefined]);
  // drawn on part of the way
  const [drawn] = outlinesOf(line([0, 0], [30, 40], { trim: time => [0, time] }), 0.5);
  assert.deepEqual(drawn.points, [[0, 0], [15, 20]]);
  assert.deepEqual(outlinesOf(line([0, 0], [30, 40], { trim: [0, 0] })), []);

  const drawing = outlinesOf(path('M0 0 L20 0 L20 20 Z M30 0 L50 0', { size: [50, 20], fill: '#00ff00' }));
  assert.equal(drawing.length, 2, 'one for each stroke of the pen');
  assert.deepEqual(drawing[0], { points: [[0, 0], [20, 0], [20, 20]], closed: true, fill: '#00ff00' });
});

test('a group\'s parts are its layers, where the layers put them', async () => {
  const scene = group({
    size, background: '#000000',
    layers: [
      layer(rect({ size: [20, 10], fill: '#ff0000' }), { name: 'box', position: [50, 30], scale: 2, rotation: 90, opacity: 0.5 }),
      layer(ellipse({ size: [10, 10] }), { name: 'ball', position: [10, 10], start: 1 }),
      layer(paint(() => {}), { name: 'other' })
    ]
  });
  assert.deepEqual(scene.morphable!.names, ['box', 'ball'], 'the layers that have outlines');
  assert.equal(scene.morphable!.background, '#000000');
  assert.equal(group({ layers: [], background: linearGradient(['#000', '#fff']) }).morphable!.background, undefined, 'only a plain colour is one to mix');
  // (a 20×10 box about its middle, twice the size, a quarter turn: 20 wide and 40 tall about (50, 30))
  const [box] = outlinesOf(scene, 0, ['box']);
  assert.equal(box.alpha, 0.5);
  const xs = box.points.map(p => p[0]), ys = box.points.map(p => p[1]);
  [Math.min(...xs) - 40, Math.max(...xs) - 60, Math.min(...ys) - 10, Math.max(...ys) - 50].forEach(off => about(off, 0, 1e-9));
  samePoint(box.points[0], [60, 30], 1e-9, 'the middle of its top edge is now on its right');
  assert.equal(outlinesOf(scene, 0).length, 1, 'a layer that has not started has none yet');
  assert.equal(outlinesOf(scene, 1.5).length, 2);
  // as a layer itself: where that layer puts it
  const placed = layer(scene, { position: [100, 60], scale: 0.5, anchor: [0, 0] });
  const [small] = layerOutlines(placed, frameAt(0, [200, 120]), ['box']);
  samePoint(small.points[0], [130, 75], 1e-9);
  // without a part, and without its background
  const rest = composition({ size, fps: 10, duration: 3, layers: [scene.morphable!.without(['box'])] });
  const [middle, ball, corner] = await pixels(rest, 1.5, [[50, 30], [10, 10], [90, 50]]);
  assert.equal(middle[3], 0, 'the box is gone');
  near(ball, [255, 255, 255, 255]);
  assert.equal(corner[3], 0, 'and so is the background');
});

// ---- parted pictures -----------------------------------------------------------------------------------------------
const door = (options: { settled?: boolean | string[] } = {}) => parted({
  size, background: '#000000', heroes: ['door'], ...options,
  parts: [
    { name: 'door', outlines: ({ enter }) => [outline.box(10, 20, 20 * enter(0, 1, linear), 20, { fill: '#ff0000' })] },
    { name: 'sign', draw(ctx, { time, enter }) { ctx.globalAlpha *= enter(1, 1, linear); ctx.fillStyle = '#00ff00'; ctx.fillRect(60, 0, 40, 10 + time); } }
  ]
});
const moon = (options: { settled?: boolean | string[] } = {}) => parted({
  size, background: '#ffffff', ...options,
  parts: [
    { name: 'moon', outlines: () => [outline.circle(80, 30, 10, { fill: '#0000ff' }, 24)] },
    { name: 'words', draw(ctx) { ctx.fillStyle = '#000000'; ctx.fillRect(0, 50, 100, 10); } }
  ]
});

test('a parted picture draws its parts, each making its entrance unless settled', async () => {
  const comp = composition({ size, fps: 10, duration: 3, layers: [door()] });
  const [left, right, sign, ground] = await pixels(comp, 0.5, [[12, 30], [28, 30], [80, 5], [50, 50]]);
  near(left, [255, 0, 0, 255], 2, 'the door is half open');
  near(right, [0, 0, 0, 255], 2);
  near(sign, [0, 0, 0, 255], 2, 'the sign has not begun');
  near(ground, [0, 0, 0, 255], 2, 'on its background');
  near(await pixel(comp, 1.5, 80, 5), [0, 128, 0, 255], 3, 'the sign half way in');
  near(await pixel(comp, 2.5, 80, 11), [0, 255, 0, 255], 2, 'a part that draws itself knows the time: it has grown');
  near(await pixel(comp, 2.5, 80, 14), [0, 0, 0, 255], 2);
  // settled: there from the start
  const [wide, shown] = await pixels(composition({ size, fps: 10, duration: 3, layers: [door({ settled: true })] }), 0, [[28, 30], [80, 5]]);
  near(wide, [255, 0, 0, 255]);
  near(shown, [0, 255, 0, 255]);
  near(await pixel(composition({ size, fps: 10, duration: 3, layers: [door({ settled: ['door'] })] }), 0, 80, 5), [0, 0, 0, 255], 2, 'only the parts named');
});

test('a parted picture says what it is made of', () => {
  const able = door().morphable;
  assert.deepEqual(able.names, ['door'], 'the parts with outlines');
  assert.deepEqual(able.heroes, [['door']]);
  assert.equal(moon().morphable.heroes, undefined);
  assert.equal(able.background, '#000000');
  assert.deepEqual(outlinesOf(door(), 0.5)[0].points, [[10, 20], [20, 20], [20, 40], [10, 40]]);
  assert.deepEqual(outlinesOf(door(), 0.5, ['sign']), []);
  assert.deepEqual(pairsBetween(door(), moon()), [[['door'], ['moon']]], 'heroes, or failing them every part with outlines');
  assert.deepEqual(pairsBetween([['a'], ['b'], ['c']], [['x'], ['y', 'z']]), [[['a'], ['x']], [['b', 'c'], ['y', 'z']]], 'what is left over goes with the last');
  assert.deepEqual(pairsBetween([['a']], [['x'], ['y']]), [[['a'], ['x']]]);
  assert.deepEqual(pairsBetween(paint(() => {}), moon()), []);
  assert.deepEqual(settledBy([['a', 'x'], [['b', 'c'], ['y', 'z']]]), ['x', 'y', 'z']);
});

// ---- the transition ------------------------------------------------------------------------------------------------
test('morph turns a part of one clip into a part of the next', async () => {
  // (a second each side of a one-second morph, travelling evenly, everything at once)
  const film = (first: Source, second: Source, options = {}) =>
    composition({ size, fps: 10, layers: [sequence([layer(first, { duration: 2 }), morph({ duration: 1, ease: linear, stagger: 0, ...options }), layer(second, { duration: 2 })])] });
  const comp = film(door({ settled: true }), moon({ settled: true }), { pairs: [['door', 'moon']] });
  const before = await pixels(comp, 0.5, [[20, 30], [80, 30], [50, 45]]);
  near(before[0], [255, 0, 0, 255], 2, 'before: the first clip');
  near(before[1], [0, 0, 0, 255], 2);
  // half way: the shape is half way there and half way between the colours, on a ground half way between the two
  const [was, between, willBe, ground, sign, words] = await pixels(comp, 1.5, [[12, 30], [50, 30], [86, 30], [50, 45], [80, 5], [50, 55]]);
  near(between, [128, 0, 128, 255], 3, 'the shape, half way');
  near(was, [128, 128, 128, 255], 3, 'it has left where it was');
  near(willBe, [128, 128, 128, 255], 3, 'and is not yet where it will be');
  near(ground, [128, 128, 128, 255], 3);
  near(sign, [128, 128, 128, 255], 3, 'the first clip\'s other parts have gone by now');
  assert.ok(words[0] < 115 && words[0] > 60, `the second clip's are on their way in: ${words}`);
  const after = await pixels(comp, 2.5, [[20, 30], [80, 30], [50, 45]]);
  near(after[1], [0, 0, 255, 255], 2, 'after: the second clip');
  near(after[0], [255, 255, 255, 255], 2);
  // by default the pairs come from what the clips say they are made of
  near(await pixel(film(door({ settled: true }), moon({ settled: true })), 1.5, 50, 30), [128, 0, 128, 255], 3);
  // both clips keep moving: the door is still opening as it leaves (a tenth open, a tenth of the way)
  const opening = film(door(), moon({ settled: true }), { pairs: [['door', 'moon']] });
  const [edge, past] = await pixels(opening, 1.1, [[17, 30], [40, 30]]);
  assert.ok(edge[0] > 200 && edge[2] < 60, `still mostly red, still at the left: ${edge}`);
  assert.ok(past[0] < 60, `and not yet as wide as it will be: ${past}`);
});

test('morph works between shapes and groups of them', async () => {
  const one = group({ size, background: '#000000', layers: [layer(rect({ size: [20, 20], fill: '#ff0000' }), { name: 'box', position: [20, 30] })] });
  const two = group({ size, background: '#000000', layers: [layer(ellipse({ size: [20, 20], fill: '#0000ff' }), { name: 'ball', position: [80, 30] })] });
  const comp = composition({ size, fps: 10, layers: [sequence([layer(one, { duration: 2 }), morph({ duration: 1, ease: linear, stagger: 0 }), layer(two, { duration: 2 })])] });
  const [was, between, willBe] = await pixels(comp, 1.5, [[20, 30], [50, 30], [80, 30]]);
  near(between, [128, 0, 128, 255], 3, 'half way between them');
  near(was, [0, 0, 0, 255], 2);
  near(willBe, [0, 0, 0, 255], 2);
  near(await pixel(comp, 2.5, 80, 30), [0, 0, 255, 255], 2);
  // shapes as the clips themselves, named by pair
  const bare = composition({
    size, fps: 10,
    layers: [sequence([
      layer(rect({ size: [20, 20], fill: '#ff0000' }), { duration: 2, position: [20, 30] }),
      morph({ duration: 1, ease: linear, pairs: [['rect', 'ellipse']] }),
      layer(ellipse({ size: [20, 20], fill: '#0000ff' }), { duration: 2, position: [80, 30] })
    ])]
  });
  const [left, middle] = await pixels(bare, 1.5, [[20, 30], [50, 30]]);
  near(middle, [128, 0, 128, 255], 3);
  assert.equal(left[3], 0, 'nothing is left behind');
});

test('between clips that cannot be taken apart, morph is a crossfade', async () => {
  const flat = (color: string) => layer(paint((ctx, frame) => { ctx.fillStyle = color; ctx.fillRect(0, 0, frame.size.width, frame.size.height); }), { duration: 2 });
  const comp = composition({ size, fps: 10, layers: [sequence([flat('#ff0000'), morph({ duration: 1 }), flat('#0000ff')])] });
  near(await pixel(comp, 1.5, 50, 30), [128, 0, 128, 255], 3);
  // one side with parts and one without: still a crossfade, of the whole pictures
  const mixed = composition({ size, fps: 10, layers: [sequence([layer(moon({ settled: true }), { duration: 2 }), morph({ duration: 1 }), flat('#000000')])] });
  near(await pixel(mixed, 1.5, 50, 20), [128, 128, 128, 255], 3);
});

test('a transition that takes its clips apart is not given their pictures', async () => {
  let made = 0;
  const counted = (source: Source) => layer(Object.assign(paint(async (ctx, frame) => { made++; await source.draw(ctx, frame); }, { size }), { morphable: source.morphable }), { duration: 2 });
  const seen: string[][] = [];
  const own = Object.assign(defineTransition('own', { duration: 1 }, linear, (_ctx, { from, to }) => {
    seen.push([...from.parts!.heroes.flat(), ...to.parts!.heroes.flat()]);
    from.draw(_ctx);
  }), { apart: true });
  const comp = composition({ size, fps: 10, layers: [sequence([counted(door()), own, counted(moon())])] });
  await assert.rejects(() => pixel(comp, 1.5, 5, 5), /takes its clips apart/);
  assert.equal(made, 0, 'neither clip was drawn');
  assert.deepEqual(seen, [['door', 'moon']]);
});
