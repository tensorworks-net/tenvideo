import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  adjustment, backdrop, blur, clipEllipse, clipRect, colorMatrix, composition, dropShadow, ellipse, fade, group, grow, invert, layer, levels,
  linearGradient, matte, paint, rect, reveal, slide, solid, tint, tween, chromaKey, grayscale, pixelate, glow, vignette, grain, TenvideoError,
  createRenderer, silentLogger, layerName, timeOf, masked, crossfade, sequence, type Effect, type LayerProps, type Source
} from '../src/index.ts';
import { near, pixel, pixels } from './helpers.ts';

const size = [100, 100] as const;
const red = '#ff0000', green = '#00ff00', blue = '#0000ff', white = '#ffffff';

test('layers stack bottom to top; nothing drawn is transparent', async () => {
  const comp = composition({ size, duration: 1, layers: [solid(red), layer(rect({ size: [50, 50], fill: blue }))] });
  const [corner, middle] = await pixels(comp, 0, [[5, 5], [50, 50]]);
  near(corner, [255, 0, 0, 255]);
  near(middle, [0, 0, 255, 255]);
  near(await pixel(composition({ size, duration: 1, layers: [] }), 0, 5, 5), [0, 0, 0, 0]);
});

test('a composition background is painted beneath its layers', async () => {
  near(await pixel(composition({ size, duration: 1, background: green, layers: [] }), 0, 5, 5), [0, 255, 0, 255]);
});

test('position places the anchor; the default is the middle of the group', async () => {
  const box = rect({ size: [20, 20], fill: white });
  const at = (props: LayerProps, x: number, y: number) => pixel(composition({ size, duration: 1, layers: [layer(box, props)] }), 0, x, y);
  near(await at({}, 50, 50), [255, 255, 255, 255], 2, 'centred');
  near(await at({}, 35, 35), [0, 0, 0, 0], 2, 'outside the centred box');
  near(await at({ position: [0, 0], anchor: [0, 0] }, 10, 10), [255, 255, 255, 255], 2, 'hung from its top left');
  near(await at({ position: [100, 100], anchor: [1, 1] }, 90, 90), [255, 255, 255, 255], 2, 'hung from its bottom right');
});

test('scale, rotation and fit', async () => {
  const box = rect({ size: [20, 10], fill: white });
  const comp = (props: LayerProps) => composition({ size, duration: 1, layers: [layer(box, props)] });
  // scaled ×3: 60 wide, 30 high
  let [inside, outside] = await pixels(comp({ scale: 3 }), 0, [[22, 50], [50, 30]]);
  near(inside, [255, 255, 255, 255]); near(outside, [0, 0, 0, 0]);
  // turned a quarter: 10 wide, 20 high
  [inside, outside] = await pixels(comp({ rotation: 90 }), 0, [[50, 42], [42, 50]]);
  near(inside, [255, 255, 255, 255]); near(outside, [0, 0, 0, 0]);
  // contain: 100 wide, 50 high; cover: 200 wide, 100 high; fill: everything
  [inside, outside] = await pixels(comp({ fit: 'contain' }), 0, [[3, 50], [50, 10]]);
  near(inside, [255, 255, 255, 255]); near(outside, [0, 0, 0, 0]);
  near(await pixel(comp({ fit: 'cover' }), 0, 50, 3), [255, 255, 255, 255]);
  near(await pixel(comp({ fit: 'fill' }), 0, 2, 2), [255, 255, 255, 255]);
});

test('a layer is on screen from its start for its duration', async () => {
  const comp = composition({ size, fps: 10, duration: 3, layers: [layer(solid(red), { start: 1, duration: 1 })] });
  near(await pixel(comp, 0.9, 5, 5), [0, 0, 0, 0], 2, 'before');
  near(await pixel(comp, 1, 5, 5), [255, 0, 0, 255], 2, 'first frame');
  near(await pixel(comp, 1.9, 5, 5), [255, 0, 0, 255], 2, 'last frame');
  near(await pixel(comp, 2, 5, 5), [0, 0, 0, 0], 2, 'after');
  assert.throws(() => layer(solid(red), { duration: 1, end: 2 }), TenvideoError);
  assert.throws(() => layer(solid(red), { speed: 0 }), TenvideoError);
});

test('a layer given to layer() is that layer again, with other values', async () => {
  const made = layer(rect({ size: [50, 50], fill: blue }), { position: [25, 25], start: 1, duration: 1, opacity: 0.5 });
  const again = layer(made, { start: 0, end: 3, opacity: 1 });
  assert.notEqual(again, made);
  assert.equal(again.source, made.source);
  assert.deepEqual(again.props, { position: [25, 25], start: 0, end: 3, opacity: 1 }, 'what was given replaces; `end` takes the place of `duration`');
  assert.deepEqual(made.props, { position: [25, 25], start: 1, duration: 1, opacity: 0.5 }, 'the first is left as it was');
  assert.equal(layer(made, { opacity: 1 }).props.duration, 1, 'a length it had is kept when none is given');
  const comp = composition({ size, fps: 10, duration: 3, layers: [solid(red), again] });
  near(await pixel(comp, 0, 25, 25), [0, 0, 255, 255], 2, 'there from the start, solid');
  near(await pixel(comp, 2.5, 25, 25), [0, 0, 255, 255], 2, 'and still there');
  near(await pixel(comp, 2.5, 75, 75), [255, 0, 0, 255], 2);
});

test('trim, speed and loop map layer time to source time', async () => {
  // a source that paints its own time as a shade of grey: 0 at 0s, white at 1s
  const clock = paint((ctx, frame) => { const v = Math.round(Math.min(1, frame.time) * 255); ctx.fillStyle = `rgb(${v}, ${v}, ${v})`; ctx.fillRect(0, 0, frame.size.width, frame.size.height); }, { duration: 1, flat: true });
  const comp = (props: LayerProps) => composition({ size, fps: 10, duration: 4, layers: [layer(clock, props)] });
  near(await pixel(comp({}), 0.5, 5, 5), [128, 128, 128, 255], 3, 'as it is');
  near(await pixel(comp({ trim: 0.2 }), 0.5, 5, 5), [179, 179, 179, 255], 3, 'trimmed');
  near(await pixel(comp({ speed: 0.5 }), 1, 5, 5), [128, 128, 128, 255], 3, 'half speed');
  near(await pixel(comp({ speed: 0.5 }), 1.9, 5, 5), [242, 242, 242, 255], 3, 'half speed lasts twice as long');
  near(await pixel(comp({ speed: 0.5 }), 2, 5, 5), [0, 0, 0, 0], 3, 'and then ends');
  near(await pixel(comp({ loop: true }), 2.5, 5, 5), [128, 128, 128, 255], 3, 'looped');
  near(await pixel(comp({ start: 1 }), 1.5, 5, 5), [128, 128, 128, 255], 3, 'started later');
});

test('opacity and animated properties', async () => {
  const comp = composition({ size, fps: 10, duration: 2, layers: [solid(white), layer(solid('#000000'), { opacity: tween(0, 1, { duration: 1, ease: 'linear' }) })] });
  near(await pixel(comp, 0, 5, 5), [255, 255, 255, 255]);
  near(await pixel(comp, 0.5, 5, 5), [128, 128, 128, 255], 3);
  near(await pixel(comp, 1.5, 5, 5), [0, 0, 0, 255]);
});

test('blend modes combine with what is beneath', async () => {
  const over = (blend: LayerProps['blend'], top: string, bottom: string) =>
    pixel(composition({ size, duration: 1, layers: [solid(bottom), layer(solid(top), { blend })] }), 0, 5, 5);
  near(await over('multiply', '#808080', '#ff8000'), [128, 64, 0, 255], 3);
  near(await over('screen', '#808080', '#ff8000'), [255, 192, 128, 255], 3);
  near(await over('add', '#404040', '#208000'), [96, 192, 64, 255], 3);
  near(await over('difference', '#ffffff', '#ff8000'), [0, 127, 255, 255], 3);
  near(await over('normal', '#123456', '#ff8000'), [0x12, 0x34, 0x56, 255], 3);
});

test('a group fades as one picture, not layer by layer', async () => {
  // two opaque layers, the top hiding the bottom: at half opacity the bottom must still not show through
  const stack = group({ layers: [solid(red), solid(blue)] });
  near(await pixel(composition({ size, duration: 1, layers: [solid(white), layer(stack, { opacity: 0.5 })] }), 0, 5, 5), [128, 128, 255, 255], 3);
});

test('a group with nothing applied passes blend modes through to what is beneath it', async () => {
  const inner = group({ layers: [layer(solid('#808080'), { blend: 'multiply' })] });
  near(await pixel(composition({ size, duration: 1, layers: [solid('#ff8000'), inner] }), 0, 5, 5), [128, 64, 0, 255], 3);
});

test('nested compositions keep their own size and time, and clip to their box', async () => {
  const inner = composition({ size: [20, 20], fps: 10, layers: [layer(solid(green), { duration: 1 }), layer(rect({ size: [200, 200], fill: red }), { start: 1, duration: 1 })] });
  const comp = composition({ size, fps: 10, layers: [layer(inner, { start: 1 })] });
  near(await pixel(comp, 0.5, 50, 50), [0, 0, 0, 0], 2, 'before it starts');
  near(await pixel(comp, 1.5, 50, 50), [0, 255, 0, 255], 2, 'its first layer');
  const [inside, outside] = await pixels(comp, 2.5, [[50, 50], [70, 70]]);
  near(inside, [255, 0, 0, 255], 2, 'its second layer');
  near(outside, [0, 0, 0, 0], 2, 'cut off at its edges');
  const renderer = await createRenderer(comp, { log: silentLogger });
  assert.equal(renderer.duration, 3, 'as long as its last layer');
  assert.equal(renderer.frames, 30);
  await renderer.close();
});

test('clip masks: rounded box, ellipse, inverted', async () => {
  const comp = (mask: LayerProps['mask']) => composition({ size, duration: 1, layers: [layer(solid(red), { mask })] });
  let [corner, middle] = await pixels(comp(clipRect({ radius: 40 })), 0, [[3, 3], [50, 50]]);
  near(corner, [0, 0, 0, 0]); near(middle, [255, 0, 0, 255]);
  [corner, middle] = await pixels(comp(clipRect({ inset: 20 })), 0, [[10, 50], [50, 50]]);
  near(corner, [0, 0, 0, 0]); near(middle, [255, 0, 0, 255]);
  [corner, middle] = await pixels(comp(clipEllipse({ radius: 20, invert: true })), 0, [[5, 5], [50, 50]]);
  near(corner, [255, 0, 0, 255]); near(middle, [0, 0, 0, 0]);
});

test('mattes: another layer\'s alpha or brightness as the mask', async () => {
  const dot = ellipse({ size: [40, 40], fill: white });
  const comp = (mask: LayerProps['mask']) => composition({ size, duration: 1, layers: [layer(solid(red), { mask })] });
  let [corner, middle] = await pixels(comp(matte(dot)), 0, [[5, 5], [50, 50]]);
  near(corner, [0, 0, 0, 0]); near(middle, [255, 0, 0, 255]);
  [corner, middle] = await pixels(comp(matte(dot, { invert: true })), 0, [[5, 5], [50, 50]]);
  near(corner, [255, 0, 0, 255]); near(middle, [0, 0, 0, 0]);
  // luma: a left-to-right black-to-white ramp lets the layer through in proportion
  const ramp = solid(linearGradient(['#000', '#fff'], { angle: 90 }));
  const [left, mid, right] = await pixels(comp(matte(ramp, { mode: 'luma' })), 0, [[2, 50], [50, 50], [97, 50]]);
  assert.ok(left[3] < 15 && Math.abs(mid[3] - 128) < 12 && right[3] > 240, `alpha rises left to right: ${left[3]}, ${mid[3]}, ${right[3]}`);
});

test('effects change the layer, in order', async () => {
  const comp = (effects: LayerProps['effects'], fill = '#ff8000') => composition({ size, duration: 1, layers: [layer(solid(fill), { effects })] });
  near(await pixel(comp([invert()]), 0, 5, 5), [0, 127, 255, 255], 3, 'invert');
  near(await pixel(comp([grayscale()]), 0, 5, 5), [146, 146, 146, 255], 6, 'grayscale');
  near(await pixel(comp([tint(blue)]), 0, 5, 5), [0, 0, 255, 255], 3, 'tint');
  near(await pixel(comp([tint(blue, 0.5)]), 0, 5, 5), [128, 64, 128, 255], 3, 'half tint');
  near(await pixel(comp([colorMatrix([0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0])]), 0, 5, 5), [128, 255, 0, 255], 3, 'channels swapped');
  near(await pixel(comp([levels({ black: 0.5 })], '#c08040'), 0, 5, 5), [129, 1, 0, 255], 4, 'levels');
  near(await pixel(comp([invert(), tint(blue, 0.5)]), 0, 5, 5), [0, 64, 255, 255], 3, 'in order');
  near(await pixel(comp([chromaKey()], green), 0, 5, 5), [0, 0, 0, 0], 3, 'a green screen is keyed out');
  near(await pixel(comp([chromaKey()], red), 0, 5, 5), [255, 0, 0, 255], 3, 'other colours are kept');
});

test('effects that spread get room around the layer', async () => {
  const dot = rect({ size: [20, 20], fill: white });
  const comp = (effects: LayerProps['effects']) => composition({ size, duration: 1, layers: [layer(dot, { effects })] });
  // just outside the 20×20 box (40–60): transparent without a blur, soft with one
  near(await pixel(comp([]), 0, 36, 50), [0, 0, 0, 0]);
  const soft = await pixel(comp([blur(4)]), 0, 37, 50);
  assert.ok(soft[3] > 10 && soft[3] < 200, `the blur reaches past the box (alpha ${soft[3]})`);
  const shadow = await pixel(comp([dropShadow({ x: 0, y: 20, blur: 0, color: '#ff0000' })]), 0, 50, 75);
  near(shadow, [255, 0, 0, 255], 3, 'a hard shadow, offset down');
  const lit = await pixel(comp([glow({ radius: 6, strength: 1 })]), 0, 35, 50);
  assert.ok(lit[3] > 5, 'a glow spreads too');
});

test('pixelate, vignette and grain do what they say', async () => {
  const ramp = solid(linearGradient(['#000', '#fff'], { angle: 90 }));
  const blocks = await pixels(composition({ size, duration: 1, layers: [layer(ramp, { effects: [pixelate(25)] })] }), 0, [[2, 50], [22, 50], [30, 50]]);
  assert.deepEqual(blocks[0], blocks[1], 'the same block');
  assert.notDeepEqual(blocks[1], blocks[2], 'the next block');
  const [edge, centre] = await pixels(composition({ size, duration: 1, layers: [layer(solid(white), { effects: [vignette({ amount: 1, size: 0.2 })] })] }), 0, [[1, 1], [50, 50]]);
  assert.ok(edge[0] < 40 && centre[0] > 250, 'dark corners, clear middle');
  const noisy = composition({ size, fps: 10, duration: 1, layers: [layer(solid('#808080'), { effects: [grain({ amount: 0.3 })] })] });
  const a = await pixels(noisy, 0, [[10, 10], [11, 10], [12, 10], [13, 10]]), again = await pixels(noisy, 0, [[10, 10], [11, 10], [12, 10], [13, 10]]), later = await pixels(noisy, 0.1, [[10, 10], [11, 10], [12, 10], [13, 10]]);
  assert.ok(new Set(a.map(p => p[0])).size > 1, 'it is noise');
  assert.deepEqual(a, again, 'the same every render');
  assert.notDeepEqual(a, later, 'new each frame');
});

test('an adjustment layer changes everything beneath it, within its mask', async () => {
  const comp = composition({ size, duration: 1, layers: [solid('#ff8000'), adjustment([invert()], { mask: clipRect({ inset: [0, 50, 0, 0] }) }), layer(rect({ size: [10, 10], fill: white }), { position: [25, 25] })] });
  const [left, right, above] = await pixels(comp, 0, [[10, 80], [90, 80], [25, 25]]);
  near(left, [0, 127, 255, 255], 3, 'inverted under the adjustment');
  near(right, [255, 128, 0, 255], 3, 'untouched outside its mask');
  near(above, [255, 255, 255, 255], 3, 'layers above it are not adjusted');
});

test('a backdrop with a blur is frosted glass', async () => {
  const stripes = paint((ctx, frame) => { for (let x = 0; x < frame.size.width; x += 10) { ctx.fillStyle = (x / 10) % 2 ? '#000' : '#fff'; ctx.fillRect(x, 0, 10, frame.size.height); } });
  const comp = composition({ size, duration: 1, layers: [stripes, layer(backdrop({ size: [60, 60] }), { effects: [blur(12)] })] });
  const [outside, inside] = await pixels(comp, 0, [[5, 5], [55, 50]]);
  near(outside, [255, 255, 255, 255], 3, 'sharp outside the panel');
  assert.ok(inside[0] > 60 && inside[0] < 200, `blurred to grey inside it (${inside[0]})`);
});

test('motions bring a layer in and take it out', async () => {
  const comp = (props: LayerProps) => composition({ size, fps: 10, duration: 2, layers: [solid(white), layer(solid('#000000'), props)] });
  near(await pixel(comp({ enter: fade({ duration: 1, ease: 'linear' }) }), 0.5, 5, 5), [128, 128, 128, 255], 3, 'half faded in');
  near(await pixel(comp({ exit: fade({ duration: 1, ease: 'linear' }) }), 1.5, 5, 5), [128, 128, 128, 255], 3, 'half faded out');
  const [uncovered, covered] = await pixels(comp({ enter: reveal({ from: 'left', duration: 1, ease: 'linear' }) }), 0.5, [[25, 50], [75, 50]]);
  near(uncovered, [0, 0, 0, 255], 3, 'revealed from the left'); near(covered, [255, 255, 255, 255], 3);
  const small = rect({ size: [20, 20], fill: '#000' });
  const moved = composition({ size, fps: 10, duration: 2, layers: [solid(white), layer(small, { enter: slide({ from: 'left', distance: 40, duration: 1, ease: 'linear', fade: false }) })] });
  near(await pixel(moved, 0, 10, 50), [0, 0, 0, 255], 3, 'starts 40 units to the left');
  near(await pixel(moved, 1, 50, 50), [0, 0, 0, 255], 3, 'ends in place');
  const grown = composition({ size, fps: 10, duration: 2, layers: [solid(white), layer(small, { enter: grow({ from: 3, duration: 1, ease: 'linear', fade: false }) })] });
  near(await pixel(grown, 0, 25, 50), [0, 0, 0, 255], 3, 'three times the size at first');
});

test('a layer without an end lasts as long as its group; timing helpers', async () => {
  const marker = paint(() => {}, { duration: 4 });
  marker.markers = { hit: 2 };
  const shown = layer(marker, { start: 1, speed: 2, trim: 1 });
  assert.equal(timeOf(shown, () => marker.markers!.hit)(), 1.5);
  assert.equal(layerName(layer(solid(red), { name: 'bg' })), 'bg');
  await assert.rejects(createRenderer(composition({ size, layers: [solid(red)] }), { log: silentLogger }), /has no length/);
  await assert.rejects(createRenderer(group({ layers: [layer(solid(red), { duration: 1 })] }), { log: silentLogger }), /has no size/);
});

test('masked() applies effects to part of a layer: a shape, a matte, an amount', async () => {
  const white = (effects: Effect[]) => composition({ size: [100, 40], duration: 1, background: '#00f', layers: [layer(solid('#fff'), { effects })] });
  // the left half inverted; the right as it was
  let [left, right] = await pixels(white([masked(invert(), clipRect({ inset: [0, 50, 0, 0] }))]), 0, [[20, 20], [80, 20]]);
  near(left, [0, 0, 0, 255]);
  near(right, [255, 255, 255, 255]);
  // several effects, through another layer's alpha (a bare source or layer is an alpha matte), and its inverse
  const spot = layer(rect({ size: [40, 40], fill: '#fff' }), { position: [20, 20] });
  [left, right] = await pixels(white([masked([invert(), tint('#f00', 1)], spot)]), 0, [[20, 20], [80, 20]]);
  near(left, [255, 0, 0, 255]);
  near(right, [255, 255, 255, 255]);
  [left, right] = await pixels(white([masked(invert(), matte(spot, { invert: true }))]), 0, [[20, 20], [80, 20]]);
  near(left, [255, 255, 255, 255]);
  near(right, [0, 0, 0, 255]);
  // a luma matte that goes from black to white mixes the two by that much; `amount` scales the whole
  const ramp = solid(linearGradient(['#000', '#fff'], { angle: 90 }));
  const mixed = await pixels(white([masked(invert(), matte(ramp, { mode: 'luma' }))]), 0, [[5, 20], [50, 20], [95, 20]]);
  assert.ok(mixed[0][0] > 230 && mixed[2][0] < 25 && Math.abs(mixed[1][0] - 128) < 14, `white to black across the ramp: ${mixed.map(p => p[0])}`);
  near(await pixel(white([masked(invert(), clipRect(), { amount: 0.25 })]), 0, 50, 20), [191, 191, 191, 255], 3);
  near(await pixel(white([masked(invert(), clipRect(), { amount: time => time })]), 0, 50, 20), [255, 255, 255, 255]);
  // the mask is in the layer's box: the right half of a small square blurs (its edge fades), the left stays sharp
  const dot = composition({ size: [100, 40], duration: 1, background: '#000', layers: [layer(rect({ size: [10, 10], fill: '#fff' }), { position: [50, 20], effects: [masked(blur(4), clipRect({ inset: [0, 0, 0, 5] }))] })] });
  const [sharp, soft] = await pixels(dot, 0, [[46, 20], [54, 20]]);
  near(sharp, [255, 255, 255, 255], 2, 'outside the mask');
  assert.ok(soft[0] < 240 && soft[0] > 60, `inside it, the square's blurred edge (${soft[0]})`);
});

test('effects and transitions can name sources, which are prepared and disposed of with the rest', async () => {
  const log: string[] = [];
  const helper = (name: string): Source => ({ kind: 'helper', name, prepare() { log.push(`prepare ${name}`); }, draw() {}, dispose() { log.push(`dispose ${name}`); } });
  const one = helper('effect'), two = helper('transition'), three = helper('inside masked');
  const uses = (source: Source): Effect => ({ kind: 'uses', sources: () => [source], apply: input => input });
  const cut = Object.assign(crossfade({ duration: 0.2 }), { sources: () => [two] });
  const film = composition({ size: [20, 20], layers: [
    sequence([layer(solid('#f00'), { duration: 0.5, effects: [uses(one), masked(uses(three), clipRect())] }), cut, layer(solid('#00f'), { duration: 0.5 })])
  ] });
  await pixel(film, 0.4, 5, 5);
  assert.deepEqual(log.filter(line => line.startsWith('prepare')).sort(), ['prepare effect', 'prepare inside masked', 'prepare transition']);
  assert.deepEqual(log.filter(line => line.startsWith('dispose')).sort(), ['dispose effect', 'dispose inside masked', 'dispose transition']);
});
