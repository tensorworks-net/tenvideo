import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  blinds, clockWipe, composition, cover, createRenderer, cube, flip, layer, sequence, silentLogger, solid, split, uncover, whip, wipe, paint,
  type RendererOptions, type Source, type Transition
} from '../src/index.ts';
import { near, pixels, type Pixel } from './helpers.ts';

const size = [100, 100] as const;
const red = '#ff0000', blue = '#0000ff';
const R = [255, 0, 0, 255], B = [0, 0, 255, 255];
const linear = { duration: 1, ease: 'linear' as const };
// red, then the transition (a second long, from 1 s to 2 s), then blue
const between = (transition: Transition, first: Source = solid(red), second: Source = solid(blue)) =>
  composition({ size, fps: 10, layers: [sequence([layer(first, { duration: 2 }), transition, layer(second, { duration: 2 })])] });
const at = (transition: Transition, progress: number, points: [number, number][], options?: RendererOptions) => pixels(between(transition), 1 + progress, points, options);

async function frameOf(source: Source, time: number, options: RendererOptions = {}) {
  const renderer = await createRenderer(source, { log: silentLogger, ...options });
  try {
    const surface = await renderer.frame(Math.round(time * renderer.fps));
    const { data, width } = surface.ctx.getImageData(0, 0, surface.width, surface.height);
    return (x: number, y: number) => [...data.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)] as Pixel;
  } finally {
    await renderer.close();
  }
}

test('wipe still takes a side, and now an angle or a corner', async () => {
  let [left, right] = await at(wipe({ from: 'left', ...linear }), 0.5, [[25, 50], [75, 50]]);
  near(left, B); near(right, R);
  [left, right] = await at(wipe({ angle: 90, ...linear }), 0.5, [[25, 50], [75, 50]]);
  near(left, B, 2, 'angle 90 travels rightwards'); near(right, R);
  const [top, bottom] = await at(wipe({ angle: 0, ...linear }), 0.5, [[50, 75], [50, 25]]);
  near(top, B, 2, 'angle 0 travels upwards'); near(bottom, R);
  // from a corner the edge lies along the other diagonal, crossing the middle half way through
  const [corner, far, nearSide, farSide] = await at(wipe({ from: 'top-left', ...linear }), 0.5, [[5, 5], [95, 95], [45, 45], [55, 55]]);
  near(corner, B); near(far, R); near(nearSide, B); near(farSide, R);
  const [onDiagonalA, onDiagonalB] = await at(wipe({ from: 'bottom-right', ...linear }), 0.4, [[10, 90], [90, 10]]);
  near(onDiagonalA, R, 2, 'the far diagonal is reached at the same time at both ends'); near(onDiagonalB, R);
});

test('wipe with a feather: none of the second clip at the start, all of it at the end, at any scale', async () => {
  for (const scale of [1, 1.37]) {
    const points = [[1, 50], [50, 50], [98, 50]].map(([x, y]) => [Math.floor(x * scale), Math.floor(y * scale)] as [number, number]);
    for (const p of await at(wipe({ from: 'right', feather: 30, ...linear }), 0, points, { scale })) near(p, R, 2, 'the start');
    for (const p of await at(wipe({ from: 'right', feather: 30, ...linear }), 0.99, points, { scale })) near(p, B, 3, 'the end');
    const [a, b] = await at(wipe({ angle: 135, feather: 30, ...linear }), 0.5, [[20, 20], [80, 80]].map(([x, y]) => [Math.round(x * scale), Math.round(y * scale)] as [number, number]), { scale });
    near(a, B, 2, `an angled soft wipe at ${scale}`); near(b, R, 2, `ahead of it at ${scale}`);
  }
  // the second clip comes through the soft edge pixel for pixel, as through a hard one, not stretched again
  const edged = paint(ctx => { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 100, 100); ctx.fillStyle = '#000'; ctx.fillRect(60, 0, 40, 100); }, { size: [100, 100] });
  const soft = await frameOf(between(wipe({ from: 'left', feather: 20, ...linear }), solid(red), edged), 1.9, { scale: 1.37 });
  const hard = await frameOf(between(wipe({ from: 'left', ...linear }), solid(red), edged), 1.9, { scale: 1.37 });
  for (let x = 75; x < 90; x++) near(soft(x, 30), hard(x, 30), 2, `column ${x}`);
});

test('clockWipe sweeps from 12 o\'clock, either way round', async () => {
  const points: [number, number][] = [[75, 25], [75, 75], [25, 75], [25, 25]];
  const quarter = await at(clockWipe(linear), 0.3, points);
  near(quarter[0], B, 2, 'top right first'); near(quarter[1], R); near(quarter[2], R); near(quarter[3], R);
  const back = await at(clockWipe({ clockwise: false, ...linear }), 0.3, points);
  near(back[3], B, 2, 'top left first'); near(back[0], R); near(back[1], R);
  const fromNine = await at(clockWipe({ start: 270, ...linear }), 0.2, points);
  near(fromNine[3], B, 2, 'starting at 9 o\'clock'); near(fromNine[0], R);
  const soft = await at(clockWipe({ feather: 30, ...linear }), 0.55, [[60, 80], [40, 80], [25, 25]]);
  near(soft[0], B, 3, 'well behind the soft hand'); near(soft[2], R, 3, 'well ahead of it');
  const ends = await at(clockWipe({ feather: 30, ...linear }), 0.99, points);
  ends.forEach(p => near(p, B, 3, 'all of it by the end'));
});

test('blinds open slat by slat, all together or in turn', async () => {
  // four slats of 25: half open, the top half of each shows the second clip
  const [a, b, c, d] = await at(blinds({ slats: 4, ...linear }), 0.5, [[50, 5], [50, 20], [50, 55], [50, 70]]);
  near(a, B); near(b, R); near(c, B); near(d, R);
  const [l, r] = await at(blinds({ slats: 4, from: 'right', ...linear }), 0.5, [[5, 50], [20, 50]]);
  near(l, R, 2, 'down slats opening from their right'); near(r, B);
  const [first, last] = await at(blinds({ slats: 4, stagger: 0.5, ...linear }), 0.4, [[50, 5], [50, 80]]);
  near(first, B, 2, 'the first slat has started'); near(last, R, 2, 'the last has not');
});

test('split opens from the middle, closes from the edges, or slides doors apart', async () => {
  const points: [number, number][] = [[50, 50], [10, 50], [90, 50], [50, 5]];
  let [middle, left, right, top] = await at(split(linear), 0.5, points);
  near(middle, B); near(left, R); near(right, R); near(top, B, 2, 'a vertical split runs top to bottom');
  [middle, left, right] = await at(split({ from: 'edges', ...linear }), 0.5, points);
  near(middle, R); near(left, B); near(right, B);
  [middle, , , top] = await at(split({ axis: 'horizontal', ...linear }), 0.5, points);
  near(middle, B); near(top, R);
  const doors = paint(ctx => { ctx.fillStyle = '#f00'; ctx.fillRect(0, 0, 50, 100); ctx.fillStyle = '#ff0'; ctx.fillRect(50, 0, 50, 100); }, { size: [100, 100] });
  const [gap, leftDoor, rightDoor] = await pixels(between(split({ doors: true, ...linear }), doors), 1.5, [[50, 50], [10, 50], [90, 50]]);
  near(gap, B, 2, 'the doors part'); near(leftDoor, R, 2, 'each half slides its own way'); near(rightDoor, [255, 255, 0, 255]);
  const [soft] = await at(split({ feather: 20, ...linear }), 0.99, [[2, 50]]);
  near(soft, B, 3, 'all of it by the end');
});

test('cover can drift and dim the clip it covers; uncover is the other way round', async () => {
  const [under] = await at(cover({ from: 'right', dim: 0.5, ...linear }), 0.5, [[20, 50]]);
  near(under, [191, 0, 0, 255], 3, 'dimmed by a quarter half way');
  const [plainUnder] = await at(cover(linear), 0.5, [[20, 50]]);
  near(plainUnder, R, 2, 'the old options still work');
  const [over, beneath] = await at(uncover({ from: 'left', ...linear }), 0.5, [[20, 50], [80, 50]]);
  near(over, R, 2, 'the first clip slides away to the left'); near(beneath, B, 2, 'uncovering the second');
});

test('whip pushes with streaks, and is clean at both ends', async () => {
  const halves = paint(ctx => { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 50, 100); ctx.fillStyle = '#000'; ctx.fillRect(50, 0, 50, 100); }, { size: [100, 100] });
  const comp = between(whip({ from: 'right', blur: 0.3, ...linear }), halves, solid(blue));
  const middle = await frameOf(comp, 1.5);
  const row = Array.from({ length: 100 }, (_, x) => middle(x, 50));
  // (half way, the first clip's black half meets the second clip's blue in the middle)
  assert.ok(row.filter(([r, , b]) => r < 5 && b > 30 && b < 220).length > 5, `a streak where black meets blue: ${row.slice(40, 60).map(p => p[2])}`);
  near((await frameOf(comp, 1))(25, 50), [255, 255, 255, 255], 2, 'the first clip as it was at the start');
});

test('flip turns a card over: the first clip on the front, the second on the back, no gaps on the face', async () => {
  const early = await frameOf(between(flip(linear)), 1.25);
  near(early(50, 50), [...R.slice(0, 3), 255], 70, 'the front, shaded a little');
  assert.equal(early(3, 50)[3], 0, 'narrower than the frame as it turns');
  // the face is solid: every pixel across its middle is the face's colour
  const across = Array.from({ length: 40 }, (_, i) => early(30 + i, 50));
  assert.ok(across.every(([r, g, b, a]) => a === 255 && r > 150 && g === 0 && b === 0), 'no background through the face');
  const late = await frameOf(between(flip(linear)), 1.75);
  const [r, , b] = late(50, 50);
  assert.ok(b > 150 && r === 0, `the back is the second clip: ${late(50, 50)}`);
  const vertical = await frameOf(between(flip({ from: 'top', ...linear })), 1.25);
  assert.equal(vertical(50, 2)[3], 0, 'from the top it turns about the horizontal axis');
});

test('cube turns the two clips as faces of a cube', async () => {
  const middle = await frameOf(between(cube(linear)), 1.5);
  const [lr, , lb] = middle(25, 50), [rr, , rb] = middle(75, 50);
  assert.ok(lr > 100 && lb === 0, `the first clip turning away on the left: ${middle(25, 50)}`);
  assert.ok(rb > 100 && rr === 0, `the second coming round on the right: ${middle(75, 50)}`);
  const run = Array.from({ length: 100 }, (_, x) => middle(x, 50));
  assert.ok(run.filter(p => p[3] === 255).length > 90, 'the two faces meet with no gap between them');
  const up = await frameOf(between(cube({ from: 'bottom', ...linear })), 1.5);
  assert.ok(up(50, 25)[0] > 100 && up(50, 75)[2] > 100, 'from the bottom: the first goes up, the second comes from below');
  near((await frameOf(between(cube(linear)), 2))(50, 50), B, 2, 'all the second at the end');
});
