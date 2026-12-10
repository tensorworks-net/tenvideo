import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  cubicBezier, delay, easeInOutCubic, easeOutBack, easings, formatColor, interpolate, keyframes, linear, map, mixColor, parseColor, resolve,
  seeded, spring, steps, toEase, tween, untilEnd, wiggle, TenvideoError
} from '../src/index.ts';

test('every easing starts at 0 and ends at 1', () => {
  for (const [name, ease] of Object.entries(easings)) {
    assert.ok(Math.abs(ease(0)) < 1e-9, `${name}(0)`);
    assert.ok(Math.abs(ease(1) - 1) < 1e-9, `${name}(1)`);
  }
});

test('cubicBezier matches CSS ease and is linear for (0,0,1,1)', () => {
  const ease = cubicBezier(0.25, 0.1, 0.25, 1);
  assert.ok(Math.abs(ease(0.5) - 0.8024) < 0.001);
  const straight = cubicBezier(0, 0, 1, 1);
  for (const t of [0.1, 0.37, 0.9]) assert.ok(Math.abs(straight(t) - t) < 1e-5);
  assert.throws(() => cubicBezier(1.2, 0, 0, 1), TenvideoError);
});

test('steps, spring and back', () => {
  assert.equal(steps(4)(0.49), 0.25);
  assert.equal(steps(4, 'start')(0.01), 0.25);
  const bouncy = spring({ bounce: 0.5 });
  assert.ok(Math.max(...Array.from({ length: 100 }, (_, i) => bouncy(i / 100))) > 1.02, 'a bouncy spring overshoots');
  assert.equal(bouncy(1), 1);
  assert.ok(Math.max(...Array.from({ length: 100 }, (_, i) => spring({ bounce: 0 })(i / 100))) <= 1, 'a critically damped one does not');
  assert.ok(easeOutBack(0.6) > 1);
});

test('toEase takes a name or a function, and refuses unknown names', () => {
  assert.equal(toEase('easeInOutCubic'), easeInOutCubic);
  assert.equal(toEase(undefined), linear);
  assert.throws(() => toEase('wobble' as never), /no easing named "wobble"/);
});

test('seeded gives the same sequence for the same seed', () => {
  const a = seeded(42), b = seeded(42), c = seeded(43);
  const first = [a(), a(), a()];
  assert.deepEqual(first, [b(), b(), b()]);
  assert.notDeepEqual(first, [c(), c(), c()]);
  assert.ok(first.every(n => n >= 0 && n < 1));
});

test('colours parse, format and mix', () => {
  assert.deepEqual(parseColor('#f80'), [255, 136, 0, 1]);
  assert.deepEqual(parseColor('#ff880080').map(n => +n.toFixed(2)), [255, 136, 0, 0.5]);
  assert.deepEqual(parseColor('rgb(10, 20, 30)'), [10, 20, 30, 1]);
  assert.deepEqual(parseColor('rgba(10 20 30 / 50%)'), [10, 20, 30, 0.5]);
  assert.deepEqual(parseColor('hsl(120, 100%, 50%)').map(Math.round), [0, 255, 0, 1]);
  assert.deepEqual(parseColor('white'), [255, 255, 255, 1]);
  assert.throws(() => parseColor('nope'), /cannot read the colour/);
  assert.equal(formatColor([1, 2, 3, 1]), 'rgb(1, 2, 3)');
  assert.equal(mixColor('#000', '#fff', 0.5), 'rgb(128, 128, 128)');
  // fading to transparent keeps the hue (premultiplied mixing)
  assert.equal(mixColor('#ff0000', 'rgba(0, 0, 255, 0)', 0.5), 'rgba(255, 0, 0, 0.5)');
});

test('interpolate: numbers, lists, colours, and a switch for the rest', () => {
  assert.equal(interpolate(10, 20, 0.25), 12.5);
  assert.deepEqual(interpolate([0, 100], [10, 0], 0.5), [5, 50]);
  assert.equal(interpolate('#000000', '#ffffff', 0.5), 'rgb(128, 128, 128)');
  assert.equal(interpolate('left', 'right', 0.5), 'left');
  assert.equal(interpolate('left', 'right', 1), 'right');
});

test('keyframes hold before the first and after the last, and ease the move that arrives', () => {
  const k = keyframes([[1, 0], [2, 10], [4, 30, 'easeInQuad']]);
  const at = (t: number) => k(t, { duration: Infinity, fps: 60 });
  assert.equal(at(0), 0);
  assert.equal(at(1.5), 5);
  assert.equal(at(2), 10);
  assert.equal(at(3), 15);   // easeInQuad(0.5) = 0.25 of the way from 10 to 30
  assert.equal(at(9), 30);
  assert.throws(() => keyframes([[2, 0], [1, 1]]), /must not go backwards/);
  assert.throws(() => keyframes([]), /at least one/);
});

test('keyframes: object form, a jump at a repeated time, and loops', () => {
  const k = keyframes([{ at: 0, value: 0 }, { at: 1, value: 10 }, { at: 1, value: 50 }, { at: 2, value: 60 }]);
  assert.equal(k(0.5, { duration: 9, fps: 60 }), 5);
  assert.equal(k(1, { duration: 9, fps: 60 }), 50);
  const loop = keyframes([[0, 0], [1, 10]], { loop: true }), ping = keyframes([[0, 0], [1, 10]], { loop: 'pingpong' });
  assert.equal(loop(2.25, { duration: 9, fps: 60 }), 2.5);
  assert.equal(ping(1.25, { duration: 9, fps: 60 }), 7.5);
});

test('tween, delay, map, untilEnd, resolve', () => {
  const t = tween(0, 100, { start: 1, duration: 2, ease: 'linear' });
  assert.equal(resolve(t, 0), 0);
  assert.equal(resolve(t, 2), 50);
  assert.equal(resolve(t, 5), 100);
  assert.equal(resolve(delay(t, 1), 3), 50);
  assert.deepEqual(resolve(map(t, v => [v, v * 2]), 2), [50, 100]);
  assert.equal(resolve(7, 3), 7);
  assert.equal(untilEnd(1)(4.5, { duration: 5, fps: 60 }), 0.5);
  assert.equal(untilEnd(1)(2, { duration: 5, fps: 60 }), 0);
});

test('wiggle stays within its amplitude and repeats exactly', () => {
  const w = wiggle(3, 20, { seed: 7 });
  const values = Array.from({ length: 200 }, (_, i) => w(i / 30, { duration: Infinity, fps: 30 }));
  assert.ok(values.every(v => Math.abs(v) <= 20));
  assert.ok(new Set(values.map(v => v.toFixed(3))).size > 50, 'it moves');
  assert.equal(w(1.234, { duration: Infinity, fps: 30 }), wiggle(3, 20, { seed: 7 })(1.234, { duration: Infinity, fps: 30 }));
});
