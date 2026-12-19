// Keyframes that carry their speed through, an axis at a time, and positions on a curve at a pace of their own
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { axes, keyframes, measurePath, motionPath, motionPathData, splineThrough, springTween, tween, type Vec2 } from '../src/index.ts';

const info = { duration: Infinity, fps: 60 };
const speedAt = (value: (time: number) => number, time: number, step = 1e-4) => (value(time + step) - value(time - step)) / (2 * step);

test('smooth keyframes pass through their values, at a speed that does not jump', () => {
  const plain = keyframes([[0, 0], [1, 100], [2, 150], [4, 0]]), smooth = keyframes([[0, 0], [1, 100], [2, 150], [4, 0]], { smooth: true });
  const at = (time: number) => smooth(time, info);
  for (const [time, value] of [[0, 0], [1, 100], [2, 150], [4, 0], [-1, 0], [9, 0]]) assert.ok(Math.abs(at(time) - value) < 1e-9, `at ${time}`);
  // plain keyframes change speed at once at a keyframe: from 100 a second to 50; smooth ones do not
  const jump = (value: (time: number) => number, time: number) => Math.abs(speedAt(value, time + 1e-3) - speedAt(value, time - 1e-3));
  assert.ok(jump(time => plain(time, info), 1) > 40);
  for (const time of [1, 2]) assert.ok(jump(at, time) < 1, `the speed carries through ${time}: it changes by ${jump(at, time)}`);
  // it passes through 1 at the mean of the speeds either side, and sets off and arrives at rest
  assert.ok(Math.abs(speedAt(at, 1) - 75) < 0.5);
  assert.ok(Math.abs(speedAt(at, 1e-3)) < 1 && Math.abs(speedAt(at, 4 - 1e-3)) < 1);
});

test('smooth keyframes: monotone never passes a keyframe it turns at; points bend; loops close; words are refused', () => {
  const frames: [number, number][] = [[0, 0], [1, 100], [2, 100], [3, 20]];
  const natural = keyframes(frames, { smooth: true }), held = keyframes(frames, { smooth: 'monotone' });
  let over = 0, high = 0;
  for (let time = 0; time <= 3; time += 0.01) { over = Math.max(over, natural(time, info)); high = Math.max(high, held(time, info)); }
  assert.ok(over > 100.5, `the natural curve swings past 100: ${over}`);
  assert.ok(high <= 100 + 1e-9, `the monotone one does not: ${high}`);
  assert.ok(Math.abs(held(1.5, info) - 100) < 1e-9, 'and what holds still holds');
  // a point's axes each follow their own curve, so its path through three points is not two straight lines
  const path = keyframes<Vec2>([[0, [0, 0]], [1, [100, 100]], [2, [200, 0]]], { smooth: true });
  const [x, y] = path(0.5, info);
  assert.ok(Math.abs(y - x) > 5, `(${x}, ${y}) is off the straight line`);
  // looping from a value back to it, the speed carries through the join
  const round = keyframes([[0, 0], [1, 100], [3, 0]], { smooth: true, loop: true });
  assert.ok(Math.abs(speedAt(time => round(time, info), 3 - 1e-3) - speedAt(time => round(time, info), 3 + 1e-3)) < 2);
  assert.ok(Math.abs(speedAt(time => round(time, info), 3 - 1e-3)) > 20, 'and it does not stop there');
  assert.throws(() => keyframes([[0, 'left'], [1, 'right']], { smooth: true }), /numbers/);
  assert.deepEqual(splineThrough([0, 1], [[0, 5], [10, 5]])(0.5), [5, 5]);
});

test('axes: a point from an animation for each axis', () => {
  const position = axes(tween(0, 100, { duration: 2, ease: 'linear' }), springTween(500, 300, { stiffness: 200, damping: 20 }));
  assert.deepEqual(position(0, info), [0, 500]);
  const [x, y] = position(1, info);
  assert.equal(x, 50);
  assert.ok(y < 320 && y > 280, `the spring has nearly settled: ${y}`);
  assert.deepEqual(axes(1, t => t * 2, 3)(4, info), [1, 8, 3]);
  assert.throws(() => axes(), /each axis/);
});

test('motionPath: through its points at their times, on a curve, at the pace the timing gives', () => {
  const keys: [number, Vec2][] = [[0, [100, 500]], [1, [500, 100]], [3, [900, 500]]];
  const { position, rotation } = motionPath(keys, { rotate: true });
  const at = (time: number) => position(time, info);
  for (const [time, point] of keys) assert.ok(Math.hypot(at(time)[0] - point[0], at(time)[1] - point[1]) < 1e-6, `at ${time}`);
  assert.deepEqual(at(-1), [100, 500]);
  assert.deepEqual(at(5), [900, 500]);
  // a curve: half way to the top it is off the straight line from the first point to the second
  const [x, y] = at(0.5);
  assert.ok(Math.abs((x - 100) + (y - 500)) > 20, `(${x}, ${y}) is on a curve`);
  // speed along the path carries through the middle keyframe (it neither stops nor jumps), and is nothing at the ends
  const speed = (time: number) => Math.hypot(at(time + 1e-4)[0] - at(time - 1e-4)[0], at(time + 1e-4)[1] - at(time - 1e-4)[1]) / 2e-4;
  assert.ok(speed(1) > 100, `it is moving through the middle keyframe: ${speed(1)}`);
  assert.ok(Math.abs(speed(1 - 0.01) - speed(1 + 0.01)) < speed(1) * 0.1, `at one speed either side: ${speed(0.99)}, ${speed(1.01)}`);
  assert.ok(speed(0.001) < 20 && speed(2.999) < 20, 'at rest at both ends');
  // it faces along the path: up and to the right at first, level over the top, without a jump of 360
  assert.ok(rotation!(0.05, info) < -20 && rotation!(0.05, info) > -90);
  assert.ok(Math.abs(rotation!(1, info)) < 10, `level at the top: ${rotation!(1, info)}`);
  assert.ok(rotation!(2.9, info) > 20);
});

test('motionPath: an ease paces each move by distance along the curve, whatever the handles', () => {
  // one move on a curve whose handles are very uneven: plain numbers would rush one end of it
  const lopsided = motionPath([{ at: 0, point: [0, 0], out: [900, 0] }, { at: 2, point: [1000, 500], in: [0, -10], ease: 'linear' }]);
  const data = motionPathData([{ at: 0, point: [0, 0], out: [900, 0] }, { at: 2, point: [1000, 500], in: [0, -10] }]);
  assert.match(data, /^M0 0C900 0 1000 490 1000 500$/);
  const length = measurePath(data).length, at = (time: number) => lopsided.position(time, info);
  const speed = (time: number) => Math.hypot(at(time + 1e-3)[0] - at(time - 1e-3)[0], at(time + 1e-3)[1] - at(time - 1e-3)[1]) / 2e-3;
  for (const time of [0.2, 0.7, 1, 1.5, 1.9]) assert.ok(Math.abs(speed(time) - length / 2) < length * 0.01, `a steady ${(length / 2).toFixed(0)} a second at ${time}: ${speed(time).toFixed(1)}`);
  // an ease for every move stops at each keyframe, like keyframes() on straight lines
  const stopping = motionPath([[0, [0, 0]], [1, [300, 0]], [2, [300, 300]]], { ease: 'easeInOutCubic' });
  const moved = (time: number) => Math.hypot(stopping.position(time + 1e-3, info)[0] - stopping.position(time - 1e-3, info)[0], stopping.position(time + 1e-3, info)[1] - stopping.position(time - 1e-3, info)[1]);
  assert.ok(moved(1) < 0.01);
  assert.ok(moved(0.5) > 0.5);
});

test('motionPath: corners, waits, loops and mistakes', () => {
  // a corner: straight lines either side of it
  const cornered = motionPath([{ at: 0, point: [0, 0], corner: true }, { at: 1, point: [100, 0], corner: true }, { at: 2, point: [100, 100], corner: true }], { ease: 'linear', rotate: true });
  assert.deepEqual(cornered.position(0.5, info).map(Math.round), [50, 0]);
  assert.deepEqual(cornered.position(1.5, info).map(Math.round), [100, 50]);
  assert.ok(Math.abs(cornered.rotation!(0.5, info)) < 1e-6 && Math.abs(cornered.rotation!(1.5, info) - 90) < 1e-6);
  // a wait: the same point twice. It comes to rest, stays, and leaves facing as it arrived
  const waiting = motionPath([[0, [0, 0]], [1, [200, 0]], [2, [200, 0]], [3, [200, 300]]], { rotate: true });
  assert.deepEqual(waiting.position(1.5, info), [200, 0]);
  assert.ok(Number.isFinite(waiting.rotation!(1.5, info)));
  assert.ok(Math.hypot(waiting.position(0.999, info)[0] - 200, waiting.position(0.999, info)[1]) < 0.01, 'it has slowed to a stop as it arrives');
  const looping = motionPath([[0, [0, 0]], [1, [100, 0]]], { ease: 'linear', loop: true });
  assert.ok(Math.abs(looping.position(1.25, info)[0] - 25) < 1e-6);
  assert.throws(() => motionPath([[0, [0, 0]]]), /two keyframes/);
  assert.throws(() => motionPath([[1, [0, 0]], [1, [5, 5]]]), /later than the one before/);
});
