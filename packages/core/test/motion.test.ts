// Noise, springs, remapping, easing builders, paths and the shapes made from them.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  alongPath, arc, arrow, back, callout, composition, drift, driftPoint, easeIn, easeInBack, easeInOut, easeInOutCubic, easeOut, easeOutQuad,
  elastic, heart, layer, measurePath, mixPaths, noise2D, noise3D, noise4D, path, pathBounds, pathLength, pie, power, rays, regularPolygon,
  remap, spring, springAt, springDuration, springTween, star, triangle, tweenPath, type Source
} from '../src/index.ts';
import { near, pixels } from './helpers.ts';

const close = (actual: number, expected: number, tolerance: number, message = '') =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${message ? `${message}: ` : ''}expected ${expected} ± ${tolerance}, got ${actual}`);

test('simplex noise is deterministic, smooth, about -1 to 1, and seeded', () => {
  assert.equal(noise2D(3, 1.23, 4.56), noise2D(3, 1.23, 4.56));
  assert.notEqual(noise2D(3, 1.23, 4.56), noise2D(4, 1.23, 4.56), 'another seed, another field');
  assert.equal(noise3D('a', 1, 2, 3), noise3D('a', 1, 2, 3));
  assert.notEqual(noise3D('a', 1.1, 2.2, 3.3), noise3D('b', 1.1, 2.2, 3.3));
  for (const [name, f] of [['2D', (x: number) => noise2D(7, x, x * 0.7)], ['3D', (x: number) => noise3D(7, x, x * 0.7, x * 0.3)], ['4D', (x: number) => noise4D(7, x, x * 0.7, x * 0.3, x * 0.1)]] as const) {
    let lo = Infinity, hi = -Infinity, sum = 0, jump = 0;
    const n = 4000;
    for (let i = 0; i < n; i++) {
      const x = i * 0.037, v = f(x);
      lo = Math.min(lo, v); hi = Math.max(hi, v); sum += v;
      jump = Math.max(jump, Math.abs(f(x + 0.001) - v));
    }
    assert.ok(lo >= -1 && hi <= 1, `${name} stays within -1 to 1 (${lo}, ${hi})`);
    assert.ok(hi - lo > 1, `${name} uses most of its range (${lo} to ${hi})`);
    close(sum / n, 0, 0.15, `${name} averages about 0`);
    assert.ok(jump < 0.02, `${name} is smooth (largest change over 0.001: ${jump})`);
  }
});

test('drift wanders within its amplitude around a value, the same every time', () => {
  const info = { duration: 10, fps: 60 };
  const wander = drift(2, 10, { around: 100, octaves: 3 });
  let lo = Infinity, hi = -Infinity;
  for (let t = 0; t < 10; t += 0.01) { const v = wander(t, info); lo = Math.min(lo, v); hi = Math.max(hi, v); }
  assert.ok(lo >= 90 && hi <= 110 && hi - lo > 5, `within 100 ± 10 and moving (${lo} to ${hi})`);
  assert.equal(wander(3.3, info), drift(2, 10, { around: 100, octaves: 3 })(3.3, info));
  const point = driftPoint(1, [20, 5], { around: [960, 540], seed: 'cam' });
  const [x, y] = point(1.7, info);
  assert.ok(Math.abs(x - 960) <= 20 && Math.abs(y - 540) <= 5);
  assert.notEqual(x - 960, (y - 540) * 4, 'the axes move separately');
});

test('physical springs: closed form, overshoot, settling time, as an ease and as a tween', () => {
  const bouncy = { stiffness: 100, damping: 8 }, stiff = { stiffness: 100, damping: 20 };
  assert.equal(springAt(bouncy, 0), 0);
  close(springAt(bouncy, 30), 1, 1e-9, 'at rest in the end');
  let peak = 0;
  for (let t = 0; t < 3; t += 0.001) peak = Math.max(peak, springAt(bouncy, t));
  assert.ok(peak > 1.2, `a light damping overshoots (${peak})`);
  for (let t = 0; t < 3; t += 0.001) assert.ok(springAt(stiff, t) <= 1 + 1e-9, 'critically damped does not');
  assert.ok(springAt({ stiffness: 100, damping: 40 }, 0.2) < springAt(stiff, 0.2), 'overdamped is slower');
  // a flick: starting with speed, it moves at once
  assert.ok(springAt({ ...stiff, velocity: 20 }, 0.02) > springAt(stiff, 0.02) + 0.2);

  const settle = springDuration(bouncy);
  for (let t = settle; t < settle + 3; t += 0.003) assert.ok(Math.abs(springAt(bouncy, t) - 1) <= 0.001 + 1e-9, `settled after ${settle}`);
  assert.ok(Math.abs(springAt(bouncy, settle - 0.01) - 1) > 0.0005, 'and not much before');
  assert.ok(springDuration(stiff) < settle, 'more damping settles sooner');
  assert.ok(springDuration(bouncy, { threshold: 0.01 }) < settle);

  const ease = spring(bouncy);
  assert.equal(ease(0), 0); assert.equal(ease(1), 1);
  close(ease(0.25), springAt(bouncy, settle * 0.25), 1e-12, 'the spring played over the tween');
  const old = spring({ bounce: 0.3 });
  assert.equal(old(1), 1);
  assert.ok(Array.from({ length: 100 }, (_, i) => old(i / 100)).some(v => v > 1), 'the bounce form still overshoots');

  const tween = springTween(0, 100, { start: 1, ...bouncy });
  const info = { duration: 10, fps: 60 };
  assert.equal(tween(0.5, info), 0); assert.equal(tween(1 + settle, info), 100);
  close(tween(1.3, info), 100 * springAt(bouncy, 0.3), 1e-9);
  const squeezed = springTween([0, 0], [10, 20], { duration: 0.5, ...bouncy });
  assert.deepEqual(squeezed(0.5, info), [10, 20]);
});

test('remap carries values through ranges, with each side extrapolated its own way', () => {
  const up = [0, 1, 3, 4], level = [0, 1, 1, 0];
  assert.equal(remap(0.5, up, level), 0.5);
  assert.equal(remap(2, up, level), 1);
  assert.equal(remap(3.75, up, level), 0.25);
  assert.equal(remap(-1, up, level), 0, 'clamped by default');
  assert.equal(remap(9, up, level), 0);
  assert.equal(remap(-1, [0, 1], [0, 10], { extrapolate: 'extend' }), -10);
  assert.equal(remap(3, [0, 1], [0, 10], { left: 'clamp', right: 'extend' }), 30);
  assert.equal(remap(-3, [0, 1], [0, 10], { left: 'clamp', right: 'extend' }), 0);
  assert.equal(remap(7, [0, 1], [0, 10], { right: 'identity' }), 7);
  close(remap(2.25, [0, 1], [0, 10], { extrapolate: 'wrap' }), 2.5, 1e-9);
  assert.equal(remap(0.5, [0, 1], [0, 1], { ease: 'easeInQuad' }), 0.25);
  assert.equal(remap(2, [0, 1, 3], [0, 1, 0], { ease: ['linear', 'easeInQuad'] }), 0.75, 'one easing per segment');
  assert.deepEqual(remap(0.5, [0, 1], [[0, 0], [10, 20]]), [5, 10]);
  assert.equal(remap(0.5, [0, 1], ['#000000', '#ffffff']), 'rgb(128, 128, 128)');
  assert.throws(() => remap(0, [1, 0], [0, 1]), /backwards/);
  assert.throws(() => remap(0, [0, 1], [0]), /as many outputs/);
});

test('easing builders make in, out and in-out from any curve', () => {
  for (const t of [0, 0.1, 0.37, 0.5, 0.8, 1]) {
    close(easeOut(power(2))(t), easeOutQuad(t), 1e-12);
    close(easeInOut(power(3))(t), easeInOutCubic(t), 1e-12);
    close(back()(t), easeInBack(t), 1e-12);
    close(easeIn('easeInQuad')(t), t * t, 1e-12);
  }
  const springy = easeOut(elastic({ period: 0.4 }));
  assert.equal(springy(0), 0); assert.equal(springy(1), 1);
  let over = 0;
  for (let t = 0; t <= 1; t += 0.01) over = Math.max(over, springy(t));
  assert.ok(over > 1.05, 'an elastic out overshoots');
  assert.ok(back(4)(0.3) < back(1)(0.3), 'more overshoot pulls back further');
  close(power(1.5)(0.25), 0.125, 1e-12);
  assert.throws(() => power(0), /above 0/);
});

const size = [200, 200] as const;
const on = (source: Source, points: [number, number][], time = 0) => pixels(composition({ size, duration: 2, layers: [source] }), time, points);
const RED = [255, 0, 0, 255], NONE = [0, 0, 0, 0];

test('stars, polygons and triangles fill their boxes, round their corners, and give corners for morphing', async () => {
  // a five-point star 200 across: filled at the middle and at the top tip, empty between two tips
  let [middle, tip, between] = await on(star({ size: [200, 200], fill: '#f00' }), [[100, 100], [100, 4], [100 + 95 * Math.sin(Math.PI / 5), 100 - 95 * Math.cos(Math.PI / 5)]]);
  near(middle, RED); near(tip, RED, 2, 'the top tip'); near(between, NONE, 2, 'between the tips');
  // rounded tips lose their points
  [tip] = await on(star({ size: [200, 200], fill: '#f00', cornerRadius: 12 }), [[100, 4]]);
  near(tip, NONE, 2, 'a rounded tip');
  // a hexagon: a corner straight up, flat sides left and right
  const [top, side] = await on(regularPolygon({ size: [200, 200], fill: '#f00' }), [[100, 3], [16, 100]]);
  near(top, RED); near(side, RED);
  const [corner] = await on(regularPolygon({ size: [200, 200], sides: 4, fill: '#f00' }), [[30, 30]]);
  near(corner, NONE, 2, 'a square on its point leaves its box corners empty');
  const [low, high] = await on(triangle({ size: [200, 200], direction: 'down', fill: '#f00' }), [[100, 20], [100, 190]]);
  near(low, RED); near(high, RED, 30, 'down to its point');
  const [beside] = await on(triangle({ size: [200, 200], direction: 'down', fill: '#f00' }), [[30, 180]]);
  near(beside, NONE);

  const frame = { time: 0, frame: 0, fps: 60, size: { width: 200, height: 200 }, duration: 1, density: 1, preview: false } as never;
  const outlines = star({ size: [200, 200], fill: '#f00', cornerRadius: 10 }).morphable!.outlines(frame);
  assert.equal(outlines.length, 1);
  assert.ok(outlines[0].points.length > 10 * 3, 'the rounding is in the corners');
  const first = outlines[0].points[0];
  assert.ok(first[1] < 20 && Math.abs(first[0] - 100) < 15, `it starts at the top (${first})`);
  // clockwise: the second point is to the right of the first
  assert.ok(outlines[0].points[3][0] > first[0]);
});

test('pies, rings and arcs follow their angles', async () => {
  // a quarter from twelve to three o'clock
  const quarter = pie({ size: [200, 200], from: 0, to: 90, fill: '#f00' });
  const [ne, nw, se] = await on(quarter, [[150, 50], [50, 50], [150, 150]]);
  near(ne, RED); near(nw, NONE); near(se, NONE);
  // a ring: hollow in the middle
  const [hole, band] = await on(pie({ size: [200, 200], inner: 0.6, fill: '#f00' }), [[100, 100], [100, 10]]);
  near(hole, NONE, 2, 'the hole'); near(band, RED, 2, 'the band');
  // a growing ring segment
  const grow = pie({ size: [200, 200], inner: 0.6, to: t => t * 360, fill: '#f00' });
  const [right, left] = await on(grow, [[190, 100], [10, 100]], 0.5);
  near(right, RED, 2, 'half way round: three o’clock'); near(left, NONE, 2, 'nine o’clock is not reached yet');
  const [stroke, inside] = await on(arc({ size: [200, 200], from: 0, to: 180, strokeWidth: 10 }), [[198, 100], [100, 100]]);
  near(stroke, [255, 255, 255, 255], 3, 'the arc'); near(inside, NONE);
  const [open] = await on(arc({ size: [200, 200], from: 0, to: 180, strokeWidth: 10 }), [[2, 100]]);
  near(open, NONE, 2, 'only half of it');
});

test('hearts, arrows, callouts and rays', async () => {
  const [centre, dip, point] = await on(heart({ size: [200, 200], fill: '#f00' }), [[100, 100], [100, 20], [100, 196]]);
  near(centre, RED); near(dip, NONE, 2, 'the dip between the lobes'); near(point, RED, 40, 'the point');
  // an arrow pointing up: a narrow shaft at the bottom, the full width at the head
  const [shaft, beside, head] = await on(arrow({ size: [100, 200], direction: 'up', fill: '#f00' }), [[100, 190], [65, 190], [60, 95]]);
  near(shaft, RED); near(beside, NONE, 2, 'beside the shaft'); near(head, RED, 2, 'the head');
  // a callout with its tail at the bottom, a quarter of the way along
  const bubble = callout({ size: [200, 200], tailAt: 0.25, tailLength: 40, fill: '#f00' });
  const [body, tail, under] = await on(bubble, [[100, 100], [50, 170], [150, 170]]);
  near(body, RED); near(tail, RED, 2, 'the tail'); near(under, NONE, 2, 'no tail on the right');
  // twelve rays, the first straight up; turned by half a ray, the gap is straight up instead
  const [up, gap] = await on(rays({ size: [200, 200], count: 12, fill: '#f00' }), [[100, 10], [100 + 90 * Math.sin(Math.PI / 12), 100 - 90 * Math.cos(Math.PI / 12)]]);
  near(up, RED); near(gap, NONE, 2, 'between two rays');
  const [turned] = await on(rays({ size: [200, 200], count: 12, rotation: 15, fill: '#f00' }), [[100, 10]]);
  near(turned, NONE, 2, 'turned');
  const [corner] = await on(rays({ size: [200, 200], count: 4, rotation: 45, width: 0.3, fill: '#f00' }), [[198, 198]]);
  near(corner, RED, 2, 'they reach the box’s corners');
  const frame = { time: 0, frame: 0, fps: 60, size: { width: 200, height: 200 }, duration: 1, density: 1, preview: false } as never;
  assert.equal(rays({ size: [200, 200], count: 8 }).morphable!.outlines(frame).length, 8, 'each ray is an outline');
  for (const points of rays({ size: [200, 200], count: 7 }).morphable!.outlines(frame).map(o => o.points))
    assert.ok(points.every(([x, y]) => x >= -1e-6 && y >= -1e-6 && x <= 200 + 1e-6 && y <= 200 + 1e-6), 'cut to the box');
});

test('new shapes draw on with trim, like the others', async () => {
  const drawn = star({ size: [200, 200], stroke: '#0f0', strokeWidth: 8, trim: t => [0, t] });
  // the first edge runs from the top tip down to the right: drawn at the start, the last edge (back up from the left) is not
  const dip = [100 + 45 * Math.sin(Math.PI / 5), 100 - 45 * Math.cos(Math.PI / 5)];
  const firstEdge: [number, number] = [(100 + dip[0]) / 2, (0 + dip[1]) / 2];
  const lastEdge: [number, number] = [200 - firstEdge[0], firstEdge[1]];
  const [a, b] = await on(drawn, [firstEdge, lastEdge], 0.2);
  near(a, [0, 255, 0, 255], 40, 'the first edge'); near(b, NONE, 2, 'not yet the last');
});

test('paths are measured: length, points, angles, bounds', () => {
  const circle = 'M150 100 A50 50 0 1 1 50 100 A50 50 0 1 1 150 100 Z';
  close(pathLength(circle), 2 * Math.PI * 50, 0.05, 'a circle');
  close(pathLength('M0 0 L30 40 L30 0'), 90, 1e-9, 'straight lines');
  const road = measurePath('M0 0 L100 0 L100 100');
  assert.deepEqual(road.pointAt(150), [100, 50]);
  assert.deepEqual(road.at(0.25).point, [50, 0]);
  close(road.angleAt(50), 0, 1e-9, 'heading right');
  close(road.angleAt(150), 90, 1e-9, 'then down');
  assert.deepEqual(road.tangentAt(150).map(v => Math.round(v * 1e9) / 1e9), [0, 1]);
  assert.deepEqual(road.pointAt(-5), [0, 0], 'clamped');
  // round a circle clockwise from three o'clock, the angle keeps growing past 180 without jumping
  const round = measurePath(circle);
  const angles = Array.from({ length: 101 }, (_, i) => round.at(i / 100).angle);
  for (let i = 1; i < angles.length; i++) assert.ok(Math.abs(angles[i] - angles[i - 1]) < 10, `no jumps (${angles[i - 1]} → ${angles[i]})`);
  close(angles[100] - angles[0], 360, 6, 'one whole turn');
  const box = pathBounds('M10 20 C 10 120, 110 120, 110 20');
  close(box.x, 10, 1e-6); close(box.width, 100, 1e-6); close(box.y, 20, 1e-6);
  close(box.height, 75, 0.01, 'the curve’s own extent, not its control points');
  assert.equal(road.points(3).length, 3);
  assert.throws(() => measurePath('M10 10'), /no length/);
});

test('alongPath moves a layer and turns it with the path', async () => {
  const motion = alongPath('M20 100 L180 100', { duration: 1, ease: 'linear' });
  const info = { duration: 2, fps: 60 };
  assert.deepEqual(motion.position(0.5, info), [100, 100]);
  close(motion.rotation!(0.5, info), 0, 1e-9);
  const down = alongPath('M100 20 L100 180', { duration: 1, angle: -90 });
  close(down.rotation!(0.3, info), 0, 1e-9, 'facing down, less a quarter turn');
  assert.equal(alongPath('M0 0 L1 1', { rotate: false }).rotation, undefined);
  const looped = alongPath('M0 0 L100 0', { duration: 1, loop: true, ease: 'linear' });
  close(looped.position(1.25, info)[0], 25, 1e-9, 'round again');
  const by = alongPath('M0 0 L100 0', { progress: t => t / 2 });
  close(by.position(1, info)[0], 50, 1e-9);
  // in a composition: a dot carried from left to right
  const dot = layer(star({ size: [20, 20], fill: '#f00' }), { ...alongPath('M20 100 L180 100', { duration: 1, ease: 'linear' }) });
  const [atStart, atEnd] = await pixels(composition({ size, fps: 10, duration: 1, layers: [dot] }), 0.9, [[20, 100], [164, 100]]);
  near(atStart, NONE); near(atEnd, RED);
});

test('one path turns into another', async () => {
  const square = 'M50 50 H150 V150 H50 Z', diamond = 'M100 30 L170 100 L100 170 L30 100 Z';
  const morph = tweenPath(square, diamond, { duration: 1, ease: 'linear' });
  const info = { duration: 2, fps: 60 };
  assert.equal(morph(0, info), square); assert.equal(morph(1, info), diamond);
  const half = measurePath(morph(0.5, info));
  assert.ok(half.closed);
  // half way, its top is between the square's (50) and the diamond's (30)
  close(half.bounds.y, 40, 3);
  assert.equal(mixPaths(square, diamond, 0).split('L').length, 160, 'resampled');
  // two strokes into one: the missing one shrinks away
  const two = mixPaths('M0 0 L10 0 M20 0 L30 0', 'M0 0 L10 0', 1);
  assert.ok(two.split('M').length === 3);
  // drawn as a path that changes
  const [corner, middle] = await on(path(morph, { size: [200, 200], fill: '#f00' }), [[55, 55], [100, 100]], 1);
  near(corner, NONE, 2, 'the square’s corner has gone'); near(middle, RED);
});
