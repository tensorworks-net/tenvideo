import assert from 'node:assert/strict';
import { test } from 'node:test';
import { audioClip, composition, cover, createRenderer, crossfade, defineTransition, dip, irisWipe, layer, linear, paint, push, sequence, silentLogger, solid, wipe, zoom, type Source } from '../src/index.ts';
import { near, pixel, pixels } from './helpers.ts';

const size = [100, 100] as const;
const clip = (color: string, duration: number) => layer(solid(color), { duration });
const red = '#ff0000', blue = '#0000ff', green = '#00ff00';

test('clips play one after another', async () => {
  const comp = composition({ size, fps: 10, layers: [sequence([clip(red, 1), clip(blue, 2), clip(green, 1)])] });
  const renderer = await createRenderer(comp, { log: silentLogger });
  assert.equal(renderer.duration, 4);
  await renderer.close();
  near(await pixel(comp, 0.5, 5, 5), [255, 0, 0, 255]);
  near(await pixel(comp, 1, 5, 5), [0, 0, 255, 255]);
  near(await pixel(comp, 2.9, 5, 5), [0, 0, 255, 255]);
  near(await pixel(comp, 3, 5, 5), [0, 255, 0, 255]);
});

test('a transition overlaps its neighbours by its duration', async () => {
  const comp = composition({ size, fps: 10, layers: [sequence([clip(red, 2), crossfade({ duration: 1 }), clip(blue, 2)])] });
  const renderer = await createRenderer(comp, { log: silentLogger });
  assert.equal(renderer.duration, 3, 'two seconds each, sharing one');
  await renderer.close();
  near(await pixel(comp, 0.9, 5, 5), [255, 0, 0, 255], 2, 'before the overlap');
  near(await pixel(comp, 1.5, 5, 5), [128, 0, 128, 255], 3, 'an exact mix half way');
  near(await pixel(comp, 2, 5, 5), [0, 0, 255, 255], 2, 'after it');
});

test('a transition is told which clips it is between and how far into each it is', async () => {
  const first = clip(red, 2), second = clip(blue, 2);
  const seen: { from: unknown; to: unknown; fromTime: number; toTime: number; time: number; duration: number; progress: number }[] = [];
  // (it draws neither picture: only what it works out itself, a green that grows with its own time)
  const own = defineTransition('own', { duration: 1 }, linear, (ctx, frame) => {
    seen.push({ from: frame.from.layer, to: frame.to.layer, fromTime: frame.from.time, toTime: frame.to.time, time: frame.time, duration: frame.duration, progress: frame.progress });
    ctx.fillStyle = `rgb(0, ${Math.round(255 * frame.to.time)}, 0)`;
    ctx.fillRect(0, 0, frame.size.width, frame.size.height);
  });
  const comp = composition({ size, fps: 10, layers: [sequence([first, own, second])] });
  near(await pixel(comp, 1.5, 5, 5), [0, 128, 0, 255], 3, 'the frame is whatever the transition drew');
  const frame = seen.at(-1)!;
  assert.equal(frame.from, first);
  assert.equal(frame.to, second);
  [frame.fromTime - 1.5, frame.toTime - 0.5, frame.time - 0.5, frame.duration - 1, frame.progress - 0.5].forEach(off => assert.ok(Math.abs(off) < 1e-9, 'a second and a half into the first, half a second into the second and into itself'));
});

test('a clip\'s start is a pause before it', async () => {
  const comp = composition({ size, fps: 10, layers: [sequence([clip(red, 1), layer(solid(blue), { start: 0.5, duration: 1 })])] });
  near(await pixel(comp, 1.2, 5, 5), [0, 0, 0, 0]);
  near(await pixel(comp, 1.5, 5, 5), [0, 0, 255, 255]);
});

test('each transition draws its own way', async () => {
  const half = (transition: Parameters<typeof sequence>[0][number], points: [number, number][]) =>
    pixels(composition({ size, fps: 10, layers: [sequence([clip(red, 2), transition, clip(blue, 2)])] }), 1.5, points);
  const linear = { duration: 1, ease: 'linear' as const };
  let [left, right] = await half(wipe({ from: 'left', ...linear }), [[25, 50], [75, 50]]);
  near(left, [0, 0, 255, 255], 2, 'wipe: the new clip from the left'); near(right, [255, 0, 0, 255], 2);
  [left, right] = await half(wipe({ from: 'left', feather: 40, ...linear }), [[5, 50], [95, 50]]);
  near(left, [0, 0, 255, 255], 2, 'soft wipe: clean at the ends'); near(right, [255, 0, 0, 255], 2);
  [left, right] = await half(push({ from: 'right', ...linear }), [[25, 50], [75, 50]]);
  near(left, [255, 0, 0, 255], 2, 'push: the old clip half way out'); near(right, [0, 0, 255, 255], 2);
  [left, right] = await half(cover({ from: 'right', ...linear }), [[25, 50], [75, 50]]);
  near(left, [255, 0, 0, 255], 2, 'cover: the old clip stays'); near(right, [0, 0, 255, 255], 2);
  const [centre, corner] = await half(irisWipe(linear), [[50, 50], [3, 3]]);
  near(centre, [0, 0, 255, 255], 2, 'iris: the new clip in the middle'); near(corner, [255, 0, 0, 255], 2);
  near((await half(zoom(linear), [[50, 50]]))[0], [128, 0, 128, 255], 3, 'zoom: a mix in the middle');
  near(await pixel(composition({ size, fps: 10, layers: [sequence([clip(red, 2), dip({ duration: 1, color: '#00ff00' }), clip(blue, 2)])] }), 1.5, 5, 5), [0, 255, 0, 255], 3, 'dip: all the colour half way');
});

test('sequences say what is wrong with them', async () => {
  assert.throws(() => sequence([crossfade(), clip(red, 1)]), /between two clips/);
  assert.throws(() => sequence([clip(red, 1), crossfade()]), /not after the last/);
  assert.throws(() => sequence([clip(red, 1), crossfade(), wipe(), clip(blue, 1)]), /between two clips/);
  assert.throws(() => sequence([]), /at least one clip/);
  await assert.rejects(createRenderer(composition({ size, layers: [sequence([solid(red), clip(blue, 1)])] }), { log: silentLogger }), /has no length/);
});

test('sound crosses over through a transition', async () => {
  const noisy = (file: string, duration: number): Source => Object.assign(paint(() => {}, { duration }), { audio: () => [audioClip(file, { duration })] });
  const comp = composition({ size, fps: 10, layers: [sequence([noisy('a.wav', 2), crossfade({ duration: 1 }), noisy('b.wav', 2)])] });
  const renderer = await createRenderer(comp, { log: silentLogger });
  const [a, b] = renderer.audio();
  await renderer.close();
  assert.deepEqual([a.start, a.duration, a.fadeIn, a.fadeOut], [0, 2, 0, 1]);
  assert.deepEqual([b.start, b.duration, b.fadeIn, b.fadeOut], [1, 2, 1, 0]);
});
