// Time: remapping, freezing, reversing, loops with trims, motion blur and trails, overlays at cuts, and a group's
// untimed layers lasting as long as it is shown.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  blur, composition, createRenderer, crossfade, describeTree, group, keyframes, layer, motionBlur, overlay, paint, rect, sequence, silentLogger, solid,
  speedRamp, text, timeOf, trail, type Source
} from '../src/index.ts';
import { near, pixel, pixels } from './helpers.ts';

const size = [100, 20] as const;
// a source that shows its own clock: red is a hundred times the time it is told
const clock = (duration?: number): Source => paint((ctx, frame) => {
  ctx.fillStyle = `rgb(${Math.round(frame.time * 100)}, 0, 0)`;
  ctx.fillRect(0, 0, frame.size.width, frame.size.height);
}, { duration, flat: true });
const shown = async (item: ReturnType<typeof layer>, time: number, fps = 10) =>
  (await pixel(composition({ size, fps, duration: 4, layers: [item] }), time, 5, 5))[0];

test('freeze holds one moment of the source for as long as the layer lasts', async () => {
  const frozen = layer(clock(2), { freeze: 1.2 });
  for (const time of [0, 0.5, 3.5]) assert.equal(await shown(frozen, time), 120, `at ${time}s`);
});

test('reverse plays the frames it would have played forwards, last first', async () => {
  const back = layer(clock(2), { reverse: true });
  assert.equal(await shown(back, 0), 190, 'the forward play\'s last frame first');
  assert.equal(await shown(back, 0.5), 140);
  assert.equal(await shown(back, 1.9), 0, 'and its first frame last');
  // trimmed and sped: the frames 0.5, 0.7 … 1.3 of the forward play, backwards
  const stretch = layer(clock(4), { trim: 0.5, speed: 2, duration: 0.5, reverse: true });
  assert.equal(await shown(stretch, 0), 130);
  assert.equal(await shown(stretch, 0.4), 50);
});

test('timeRemap says which moment of the source shows: holds, rewinds, loops', async () => {
  const hold = layer(clock(4), { timeRemap: keyframes([[0, 0], [1, 1], [2, 1], [3, 0]]), duration: 3 });
  assert.deepEqual([await shown(hold, 0.5), await shown(hold, 1.5), await shown(hold, 2.5)], [50, 100, 50]);
  const fast = layer(clock(2), { timeRemap: time => time * 3, loop: true, duration: 4 });
  assert.equal(await shown(fast, 1), 100, 'three seconds in, wrapped into two');
  const ramp = layer(clock(4), { timeRemap: speedRamp(keyframes([[0, 1], [1, 0]])), duration: 2 });
  assert.equal(await shown(ramp, 1), 50, 'slowing to a stop: half a second of source in the first second');
  assert.equal(await shown(ramp, 1.5), 50, 'and stopped there');
});

test('speedRamp adds up the speed', () => {
  const info = { duration: 10, fps: 60 };
  assert.equal(speedRamp(2, { from: 1 })(3, info), 7);
  const ramp = speedRamp(time => time);
  for (const time of [0.3, 1, 2.5]) assert.ok(Math.abs(ramp(time, info) - time * time / 2) < 1e-9, `∫t at ${time}`);
  const again = speedRamp(time => time);
  assert.equal(again(2.5, info), ramp(2.5, info), 'the same answer whatever was asked before');
});

test('a remapped or frozen layer has no length of its own, and says what is wrong with it', async () => {
  const renderer = await createRenderer(composition({ size, fps: 10, layers: [layer(clock(1), { duration: 2 }), layer(clock(1), { freeze: 0.5 })] }), { log: silentLogger });
  assert.equal(renderer.duration, 2, 'the frozen layer does not make the composition longer or shorter');
  await renderer.close();
  assert.throws(() => layer(clock(1), { timeRemap: time => time, speed: 2 }), /`speed` cannot be used/);
  assert.throws(() => layer(clock(1), { freeze: 1, trim: 1, reverse: true }), /`trim` and `reverse` cannot be used/);
  assert.throws(() => layer(clock(1), { freeze: 1, timeRemap: () => 0 }), /not both/);
  assert.throws(() => timeOf(layer(clock(), { reverse: true }), 1)(), /no length to be reversed over/);
});

test('timeOf finds a moment in looping, trimmed, reversed and remapped layers', () => {
  const near = (a: number, b: number, what: string) => assert.ok(Math.abs(a - b) < 1e-3, `${what}: ${a}, not ${b}`);
  // (looping from 1.5 s into a 2 s source: 0.5 s comes round a second later)
  near(timeOf(layer(clock(2), { start: 1, trim: 1.5, loop: true }), 0.5)(), 2, 'loop and trim');
  near(timeOf(layer(clock(2), { start: 1, trim: 0.5 }), 1.5)(), 2, 'trim');
  near(timeOf(layer(clock(2), { reverse: true }), 1.5)(), 0.5, 'reversed');
  near(timeOf(layer(clock(4), { start: 1, timeRemap: keyframes([[0, 0], [2, 2]]), duration: 2 }), 0.5)(), 1.5, 'remapped');
  near(timeOf(layer(clock(4), { timeRemap: keyframes([[0, 3], [3, 0]]), duration: 3 }), 1)(), 2, 'remapped backwards');
  near(timeOf(layer(clock(4), { start: 2, freeze: 1 }), 1)(), 2, 'frozen on it');
  assert.throws(() => timeOf(layer(clock(4), { freeze: 1 }), 2)(), /never shows/);
});

test('tenvideo info says how each layer plays its source', async () => {
  const comp = composition({ size, fps: 10, duration: 2, layers: [layer(clock(4), { trim: 1, speed: 0.5, reverse: true, duration: 1 }), layer(clock(4), { freeze: 1.5 }), layer(clock(4), { timeRemap: time => time, duration: 1 })] });
  const renderer = await createRenderer(comp, { log: silentLogger });
  const lines = describeTree(comp);
  await renderer.close();
  assert.match(lines[0], /trim 1s ×0\.5 reversed/);
  assert.match(lines[1], /frozen at 1\.5s/);
  assert.match(lines[2], /remapped/);
});

test('a group\'s untimed layers last as long as the group is shown', async () => {
  // its length comes from the short timed layer, but its layer shows it for three seconds
  const lockup = group({ layers: [solid('#00ff00'), layer(solid('#ff0000'), { duration: 0.5, opacity: 0 })] });
  const comp = composition({ size, fps: 10, duration: 3, layers: [layer(lockup, { duration: 3 })] });
  near(await pixel(comp, 2, 5, 5), [0, 255, 0, 255], 2, 'still there after the timed layer has gone');
  const looped = composition({ size, fps: 10, duration: 3, layers: [layer(group({ layers: [clock(), layer(solid('#000'), { duration: 1, opacity: 0 })] }), { loop: true })] });
  assert.equal((await pixel(looped, 2.5, 5, 5))[0], 50, 'a loop still starts over at the group\'s own length');
});

// ---- motion blur ----

// a white bar 10 wide crossing at 200 units a second (20 a frame at 10 fps)
const bar = () => paint((ctx, frame) => { ctx.fillStyle = '#fff'; ctx.fillRect(frame.time * 200, 0, 10, 20); }, { flat: true });
const row = async (source: Source, time: number) => {
  const comp = composition({ size, fps: 10, duration: 1, layers: [source] });
  return (await pixels(comp, time, Array.from({ length: 100 }, (_, x) => [x, 10] as const))).map(p => p[3]);
};

test('motionBlur smears what moves across the shutter, and keeps how much there is of it', async () => {
  // (at 0.2 s the bar is at 40 to 50; the moments of a 360° shutter put it at 31.25, 33.75 … 48.75)
  const sharp = await row(bar(), 0.2), soft = await row(motionBlur(bar(), { shutter: 360 }), 0.2);
  assert.deepEqual([sharp[35], sharp[42], sharp[55]], [0, 255, 0]);
  assert.ok(soft[32] > 0 && soft[32] < 128, `a faint leading edge behind (${soft[32]})`);
  assert.ok(soft[54] > 0 && soft[54] < 128, `and ahead (${soft[54]})`);
  assert.ok(Math.abs(soft[42] - 128) <= 6, `the middle covered at half the moments (${soft[42]})`);
  const total = (values: number[]) => values.reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(total(soft) - total(sharp)) < 255 * 0.1, `as much bar as before (${total(soft)} and ${total(sharp)})`);
  const half = await row(motionBlur(bar(), { shutter: 180 }), 0.2);
  assert.ok(half[32] === 0 && half[36] > 0, 'a half-open shutter smears half as far');
  const late = await row(motionBlur(bar(), { shutter: 180, phase: 0 }), 0.2);
  assert.ok(late[39] === 0 && late[57] > 0, 'a shutter that opens at the frame smears ahead of it');
});

test('motionBlur averages exactly: what does not move comes out as it went in', async () => {
  const still = paint((ctx, frame) => { ctx.fillStyle = 'rgba(200, 100, 50, 0.5)'; ctx.fillRect(10, 0, 30, frame.size.height); ctx.fillStyle = 'rgba(20, 240, 130, 1)'; ctx.fillRect(60, 0, 30, frame.size.height); });
  const points = [[20, 5], [70, 5], [50, 5]] as const;
  const plain = await pixels(composition({ size, fps: 10, duration: 1, layers: [still] }), 0.5, points);
  const blurred = await pixels(composition({ size, fps: 10, duration: 1, layers: [motionBlur(still, { samples: 16 })] }), 0.5, points);
  blurred.forEach((value, i) => near(value, plain[i], 1, `point ${i}`));
});

test('motionBlur around a whole composition is still a composition to render', async () => {
  const comp = composition({ size, fps: 10, duration: 1, layers: [solid('#000'), bar()] });
  const blurred = motionBlur(comp, { shutter: 360 });
  assert.equal(blurred.kind, 'composition');
  const renderer = await createRenderer(blurred, { log: silentLogger });
  assert.deepEqual([renderer.fps, renderer.duration, renderer.size.width], [10, 1, 100]);
  const surface = await renderer.frame(2);
  const [r] = surface.ctx.getImageData(33, 10, 1, 1).data;
  await renderer.close();
  assert.ok(r > 0 && r < 128, `blurred over its own background (${r})`);
});

test('the layer prop motionBlur blurs the layer\'s own movement', async () => {
  const block = paint((ctx, frame) => { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, frame.size.width, frame.size.height); }, { size: [10, 20], flat: true });
  const moving = (motionBlur?: boolean) => layer(block, { position: time => [time * 200 + 5, 10], motionBlur: motionBlur && { shutter: 360 } });
  const sharp = await row(composition({ size, duration: 1, layers: [moving()] }), 0.2);
  const soft = await row(composition({ size, duration: 1, layers: [moving(true)] }), 0.2);
  const exact = await row(motionBlur(bar(), { shutter: 360 }), 0.2);
  assert.deepEqual([sharp[35], sharp[45]], [0, 255]);
  for (const x of [32, 36, 45, 54]) assert.ok(Math.abs(soft[x] - exact[x]) <= 3, `the same smear as redrawing the bar, at ${x}: ${soft[x]} and ${exact[x]}`);
});

test('trail draws fading copies of what moves, behind it', async () => {
  const ball = paint((ctx, frame) => { ctx.fillStyle = '#fff'; ctx.fillRect(30 + frame.time * 100, 0, 5, 20); }, { flat: true });
  const alphas = await row(trail(ball, { copies: 2, lag: 0.2, opacity: 0.6 }), 0.5);
  const about = (actual: number, expected: number, what: string) => assert.ok(Math.abs(actual - expected) <= 2, `${what}: ${actual}, not ${expected}`);
  about(alphas[82], 255, 'the ball itself');
  about(alphas[62], 153, 'a fifth of a second behind, at 0.6');
  about(alphas[42], 77, 'two fifths behind, at 0.3');
  const early = await row(trail(ball, { copies: 2, lag: 0.2 }), 0.1);
  assert.deepEqual([early[42], early[22]], [255, 0], 'nothing copied from before the start');
});

// ---- overlays ----

test('an overlay is drawn over a cut without the clips overlapping', async () => {
  const clip = (color: string) => layer(solid(color), { duration: 1 });
  const flash = overlay(layer(solid('#ffffff'), { opacity: 0.5 }), { duration: 0.4 });
  const seq = sequence([clip('#ff0000'), flash, clip('#0000ff')]);
  const comp = composition({ size, fps: 10, layers: [seq] });
  const renderer = await createRenderer(comp, { log: silentLogger });
  assert.equal(renderer.duration, 2, 'one after the other, as without it');
  await renderer.close();
  near(await pixel(comp, 0.7, 5, 5), [255, 0, 0, 255], 2, 'before the overlay');
  near(await pixel(comp, 0.9, 5, 5), [255, 128, 128, 255], 2, 'over the end of the first clip');
  near(await pixel(comp, 1.1, 5, 5), [128, 128, 255, 255], 2, 'over the start of the second');
  near(await pixel(comp, 1.2, 5, 5), [0, 0, 255, 255], 2, 'after it');
  // with a transition at the same cut it is centred on the transition; `offset` moves it
  const both = composition({ size, fps: 10, layers: [sequence([clip('#ff0000'), crossfade({ duration: 0.4 }), overlay(solid('#00ff00'), { duration: 0.2, offset: 0.3 }), clip('#0000ff')])] });
  near(await pixel(both, 0.8, 5, 5), [128, 0, 128, 255], 3, 'the crossfade, half way');
  near(await pixel(both, 1.1, 5, 5), [0, 255, 0, 255], 2, 'the overlay, 0.3 s after the middle of it');
  assert.throws(() => sequence([clip('#ff0000'), flash]), /not after the last/);
  assert.throws(() => sequence([flash, clip('#ff0000')]), /not before the first/);
  await assert.rejects(createRenderer(composition({ size, layers: [sequence([clip('#f00'), overlay(solid('#fff')), clip('#00f')])] }), { log: silentLogger }), /overlay .* has no length/);
});

// ---- edges ----

test('a clip shorter than the transitions on both sides of it is never skipped', async () => {
  const clip = (color: string, duration: number) => layer(solid(color), { duration });
  const comp = composition({ size, fps: 10, layers: [sequence([clip('#ff0000', 2), crossfade({ duration: 0.6 }), clip('#00ff00', 1), crossfade({ duration: 0.6 }), clip('#0000ff', 2)])] });
  // (the second transition gets what the first left of the green clip: 0.4 s, from 2.0 to 2.4)
  const [r, g, b] = await pixel(comp, 1.8, 5, 5);
  assert.ok(b === 0 && r > 0 && g > 0, `red into green at 1.8 s, no blue yet (${r}, ${g}, ${b})`);
  near(await pixel(comp, 2.2, 5, 5), [0, 128, 128, 255], 3, 'green into blue, half way');
  const renderer = await createRenderer(comp, { log: silentLogger });
  assert.ok(Math.abs(renderer.duration - 4) < 1e-9, `0.6 and 0.4 of overlap taken from 5 s (${renderer.duration})`);
  await renderer.close();
});

test('a stroke outside its shape\'s box is not cut off when the layer is faded or filtered', async () => {
  const ring = rect({ size: [40, 10], fill: '#000000', stroke: '#ffffff', strokeWidth: 8 });
  for (const props of [{ opacity: 0.5 }, { effects: [blur(0.1)] }]) {
    const comp = composition({ size, fps: 10, duration: 1, layers: [layer(ring, props)] });
    // (the box is 30 to 70 by 5 to 15; the stroke's outer half reaches 4 units beyond it)
    const [outside] = await pixels(comp, 0, [[28, 10]]);
    assert.ok(outside[3] > 64, `the outer half of the stroke is there (${JSON.stringify(props)}: ${outside})`);
  }
  const outlined = text('I', { size: 40, fill: '#000', stroke: '#fff', strokeWidth: 10 });
  const plain = await pixels(composition({ size, fps: 10, duration: 1, layers: [outlined] }), 0, Array.from({ length: 100 }, (_, x) => [x, 10] as const));
  const faded = await pixels(composition({ size, fps: 10, duration: 1, layers: [layer(outlined, { opacity: 0.999 })] }), 0, Array.from({ length: 100 }, (_, x) => [x, 10] as const));
  const ink = (row: number[][]) => row.reduce((sum, p) => sum + p[3], 0);
  assert.ok(Math.abs(ink(plain) - ink(faded)) < 255, `a text's stroke the same, faded or not (${ink(plain)}, ${ink(faded)})`);
});

test('a transition at a scale whose product has floating-point error does not shift the picture', async () => {
  // (100 × 1.37 is 137.00000000000003: the sides of a transition were drawn into 138 pixels and squeezed into 137)
  const stripes = paint((ctx, frame) => { ctx.fillStyle = '#fff'; for (let x = 10; x < 100; x += 20) ctx.fillRect(x, 0, 10, frame.size.height); });
  const comp = composition({ size: [100, 100], fps: 10, layers: [sequence([layer(stripes, { duration: 2 }), crossfade({ duration: 1 }), layer(stripes, { duration: 2 })])] });
  const renderer = await createRenderer(comp, { log: silentLogger, scale: 1.37 });
  const row = async (index: number) => [...(await renderer.frame(index)).ctx.getImageData(0, 50, renderer.width, 1).data];
  const outside = await row(5), during = await row(15);
  await renderer.close();
  const worst = Math.max(...outside.map((value, i) => Math.abs(value - during[i])));
  assert.ok(worst <= 3, `the same picture through a crossfade between two copies of it (off by ${worst})`);
});
