// The cursor source: drawn shapes, moved by keyframes, pressed and ringed at clicks.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { composition, cursor, cursorShapes, cursorSvg, keyframes, layer, solid } from '../src/index.ts';
import { near, pixels } from './helpers.ts';

const size = [200, 200] as const;
const over = (source: ReturnType<typeof cursor>, time: number, points: [number, number][]) =>
  pixels(composition({ size, fps: 50, duration: 3, layers: [solid('#808080'), source] }), time, points);

test('the arrow is drawn with its tip at the position, dark inside a light outline', async () => {
  const pointer = cursor({ position: [50, 50], shadow: false });
  // the arrow's inside: a little below and right of the tip; its outline at the tip; nothing up and left of it
  const [inside, outline, away] = await over(pointer, 0, [[53, 60], [50, 50], [40, 40]]);
  near(inside, [11, 11, 12, 255], 3, 'ink inside');
  assert.ok(outline[0] > 200, `paper at the tip (${outline})`);
  near(away, [128, 128, 128, 255], 2, 'nothing beyond the tip');
  // twice the size: the inside reaches twice as far down
  const [far] = await over(cursor({ position: [50, 50], scale: 2, shadow: false }), 0, [[54, 79]]);
  near(far, [11, 11, 12, 255], 3, 'scaled');
});

test('it moves along keyframes and changes shape', async () => {
  const pointer = cursor({ position: keyframes([[0, [20, 20]], [1, [150, 150]]]), style: keyframes([[0, 'arrow'], [1, 'crosshair']]), shadow: false });
  const [early] = await over(pointer, 0, [[23, 30]]);
  near(early, [11, 11, 12, 255], 3, 'the arrow at the start');
  // the crosshair: centred on the point, its arms dark and its middle empty
  const [arm, middle] = await over(pointer, 2, [[150, 140], [150, 150]]);
  near(arm, [11, 11, 12, 255], 30, 'an arm of the crosshair');
  near(middle, [128, 128, 128, 255], 2, 'the gap in its middle');
});

test('a click presses the pointer and spreads a ring from where it landed', async () => {
  const pointer = cursor({ position: keyframes([[0, [100, 100]], [1, [100, 100]], [1.5, [180, 30]]]), clicks: [0.5], shadow: false });
  // the ring, a quarter of the way through its 0.48 s: its edge about 18 units out (it spreads quickly, then slows)
  const r = 22 * (0.3 + 0.85 * (1 - 0.75 ** 3.2));
  const [ringLeft, centreLeft] = await over(pointer, 0.62, [[Math.round(100 - r), 100], [100 - 4, 100]]);
  assert.ok(ringLeft[2] > ringLeft[0] + 15, `blue at the ring (${ringLeft})`);
  near(centreLeft, [128, 128, 128, 255], 40, 'the inside is lightly tinted, not ringed');
  // gone once it has finished
  const [after] = await over(pointer, 1.2, [[Math.round(100 - r), 100]]);
  near(after, [128, 128, 128, 255], 2, 'gone');
  // pressed: at the bottom of the press the arrow is drawn smaller, so it covers fewer pixels
  const still = cursor({ position: [50, 50], clicks: [1], shadow: false, ring: false });
  const grid: [number, number][] = [];
  for (let y = 45; y < 95; y++) for (let x = 45; x < 80; x++) grid.push([x, y]);
  const dark = async (time: number) => (await over(still, time, grid)).filter(p => p[0] < 60).length;
  const [before, pressed, afterwards] = [await dark(0.5), await dark(1.08), await dark(1.5)];
  assert.ok(pressed < before * 0.9, `smaller while pressed (${before} → ${pressed})`);
  assert.equal(afterwards, before, 'and back after');
});

test('grab shows grabbing while held; wait spins; every shape draws', async () => {
  for (const style of [...Object.keys(cursorShapes), 'wait'] as const) {
    const [hot] = await over(cursor({ position: [100, 100], style: style as never, shadow: false }), 0.3, [[100, 100]]);
    assert.ok(hot, style);
  }
  const hand = cursor({ position: [100, 100], style: 'grab', clicks: [{ at: 1, hold: 1 }], shadow: false, ring: false, press: false });
  // the open hand's fingers reach up past the fist's knuckles
  const finger: [number, number] = [100 - 15 + 13.9, 100 - 17 + 4];
  const [open, held] = [(await over(hand, 0.5, [finger]))[0], (await over(hand, 1.5, [finger]))[0]];
  assert.ok(open[0] > 200, `a finger, open (${open})`);
  near(held, [128, 128, 128, 255], 2, 'curled up while held');
  // the spinner turns: the same point is covered by the arc at one moment and not at another
  const spin = cursor({ position: [100, 100], style: 'wait', shadow: false });
  const top: [number, number] = [104, 92];
  const a = (await over(spin, 0, [top]))[0], b = (await over(spin, 0.4, [top]))[0];
  assert.notDeepEqual(a, b, 'it spins');
});

test('the shapes can be had as SVG, for drawing in a page', () => {
  const svg = cursorSvg('arrow', { ink: '#000', paper: '#fff' });
  assert.match(svg, /^<svg width="23" height="33" viewBox="0 0 23 33"><path d="M2 1\.5v24\.2[^"]*" fill="#000" stroke="#fff" stroke-width="2" stroke-linejoin="round"\/><\/svg>$/);
  assert.throws(() => cursorSvg('nope' as never), /no cursor named/);
  // in a layer of its own size, like any source
  assert.equal(layer(cursor({ size: [300, 200] })).source.size!.width, 300);
});
