// Formulas, their transforms, and planes
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { composition, createRenderer, layer, silentLogger, type LayerLike, type Source, type Vec2 } from '@tensorworks-net/tenvideo';
import { counter, derive, inPi, matrixMap, plane, roundStep, select, staggered, tex, transformTex, typeset, warp } from '../src/index.ts';

interface Picture { width: number; height: number; data: Uint8ClampedArray }
const scene = (layers: LayerLike[], size: Vec2 = [400, 300]) => composition({ size, fps: 10, duration: 4, layers });
async function frameOf(source: Source, time: number): Promise<Picture> {
  const renderer = await createRenderer(source, { log: silentLogger });
  try {
    const surface = await renderer.frame(Math.round(time * renderer.fps));
    const { data } = surface.ctx.getImageData(0, 0, surface.width, surface.height);
    return { width: surface.width, height: surface.height, data: new Uint8ClampedArray(data) };
  } finally { await renderer.close(); }
}
const rgba = (p: Picture, x: number, y: number) => { const i = (Math.round(y) * p.width + Math.round(x)) * 4; return [...p.data.slice(i, i + 4)]; };
const ink = (p: Picture) => { let count = 0; for (let i = 3; i < p.data.length; i += 4) if (p.data[i] > 100) count++; return count; };
// the box round everything opaque enough
function extent(p: Picture) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let y = 0; y < p.height; y++) for (let x = 0; x < p.width; x++) if (p.data[(y * p.width + x) * 4 + 3] > 100) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  return { x0, y0, x1, y1 };
}
const same = (a: Picture, b: Picture) => a.data.length === b.data.length && a.data.every((value, i) => Math.abs(value - b.data[i]) <= 2);
// is there a pixel near (x, y) that is mostly this color?
function colored(p: Picture, x: number, y: number, [r, g, b]: number[], reach = 4): boolean {
  for (let dy = -reach; dy <= reach; dy++) for (let dx = -reach; dx <= reach; dx++) {
    const [pr, pg, pb, pa] = rgba(p, Math.min(p.width - 1, Math.max(0, x + dx)), Math.min(p.height - 1, Math.max(0, y + dy)));
    if (pa > 200 && Math.abs(pr - r) < 40 && Math.abs(pg - g) < 40 && Math.abs(pb - b) < 40) return true;
  }
  return false;
}

test('TeX is typeset into glyphs that know what they are and what they belong to', () => {
  const formula = typeset(String.raw`\part{left}{a^2} + \frac{\color{red}{x}}{2} = \sqrt{y}`);
  assert.equal(formula.glyphs.map(glyph => glyph.char ?? glyph.kind).join(' '), '𝑎 2 + 𝑥 2 rule = √ 𝑦 rule');
  assert.ok(formula.width > 5000 && formula.height > 1500 && formula.baseline > 0 && formula.baseline < formula.height);
  assert.deepEqual(select(formula, 'left').map(glyph => glyph.index), [0, 1]);
  assert.deepEqual(select(formula, 'a^2').map(glyph => glyph.index), [0, 1]);         // by its TeX
  assert.deepEqual(select(formula, '2').map(glyph => glyph.index), [1, 4]);           // by character
  assert.deepEqual(select(formula, String.raw`\sqrt{y}`).map(glyph => glyph.index), [7, 8, 9]);
  assert.equal(formula.glyphs[3].color, 'red');
  assert.equal(formula.glyphs[0].color, undefined);
  // the exponent is the same outline as the denominator, smaller and higher
  const [exponent, denominator] = select(formula, '2');
  assert.equal(exponent.key, denominator.key);
  assert.ok(exponent.box.height < denominator.box.height && exponent.box.y < denominator.box.y);
  // every glyph is inside the formula's box
  for (const glyph of formula.glyphs) assert.ok(glyph.box.x >= -1 && glyph.box.y >= -1 && glyph.box.x + glyph.box.width <= formula.width + 1 && glyph.box.y + glyph.box.height <= formula.height + 1, glyph.char);
  assert.equal(typeset(String.raw`\part{left}{a^2} + \frac{\color{red}{x}}{2} = \sqrt{y}`), formula);       // typeset once
});

test('an inline formula is one line, and macros are the caller\'s to add', () => {
  const inline = typeset(String.raw`y = \sin x`, { display: false });
  assert.equal(inline.glyphs.length, 6);
  const own = typeset(String.raw`\R^2 \norm{v}`, { macros: { R: '\\mathbb{R}', norm: ['\\lVert #1 \\rVert', 1] } });
  assert.equal(own.glyphs.map(glyph => glyph.char).join(''), 'ℝ2‖𝑣‖');
});

test('TeX that cannot be typeset says what is wrong with it', () => {
  assert.throws(() => typeset(String.raw`\frac{1}{`), /tex: .*\\\\frac\{1\}\{/);
  assert.throws(() => typeset(String.raw`\nosuchthing`), /Undefined control sequence/);
  assert.throws(() => tex('x', { colors: { q: '#f00' } }), /nothing in "x" answers to the color key "q"/);
  assert.throws(() => tex('x', { size: 0 }), /size is 0/);
});

test('a formula is a source of its own size, colored by its parts', async () => {
  const formula = tex('x + y', { size: 100, colors: { x: '#ff0000', y: '#0000ff' } });
  assert.ok(Math.abs(formula.size!.width - formula.formula.width / 10) < 1e-9);
  const picture = await frameOf(scene([layer(formula, { position: [200, 150] })]), 0);
  const seen = extent(picture), left = 200 - formula.size!.width / 2;
  // drawn where its box says (within a pixel or two of the glyphs' own side bearings)
  assert.ok(Math.abs(seen.x0 - left) < 6 && Math.abs(seen.x1 - (left + formula.size!.width)) < 6, JSON.stringify(seen));
  const boxX = formula.box('x')!, boxY = formula.box('y')!;
  const top = 150 - formula.size!.height / 2;
  assert.ok(colored(picture, left + boxX.x + boxX.width / 2, top + boxX.y + boxX.height / 2, [255, 0, 0], 12));
  assert.ok(colored(picture, left + boxY.x + boxY.width / 2, top + boxY.y + boxY.height / 2, [0, 0, 255], 12));
  // a layer anchored on a part puts that part at the layer's position
  const anchored = await frameOf(scene([layer(formula, { position: [200, 150], anchor: formula.anchorOf('+') })]), 0);
  assert.ok(colored(anchored, 200, 150, [255, 255, 255], 2));
  assert.equal(formula.box('z'), undefined);
});

test('a formula is written on a glyph at a time: outline, then ink', async () => {
  const written = (amount: number) => scene([layer(tex('a + b = c', { size: 80, write: amount }), { position: [200, 150] })]);
  const none = await frameOf(written(0), 0), part = await frameOf(written(0.4), 0), all = await frameOf(written(1), 0);
  const plain = await frameOf(scene([layer(tex('a + b = c', { size: 80 }), { position: [200, 150] })]), 0);
  assert.equal(ink(none), 0);
  assert.ok(same(all, plain));
  assert.ok(ink(part) > 0 && ink(part) < ink(all));
  // the first glyph is ahead of the last
  assert.ok(extent(part).x1 < extent(all).x1 - 20);
  assert.equal(staggered(0.5, 0, 1, 0.25), 0.5);
  assert.ok(staggered(0.5, 0, 5, 0.25) === 1 && staggered(0.5, 4, 5, 0.25) === 0 && staggered(1, 4, 5, 0.25) === 1);
});

test('a formula turns into another: what they share moves, the rest goes and comes', async () => {
  const from = tex('a + b', { size: 80 }), to = tex('b + a', { size: 80 });
  const swap = transformTex(from, to, { progress: time => time / 2 });
  assert.match(swap.describe!(), /^3 glyphs move, 0 parts reshaped, 0 go, 0 come$/);
  const film = scene([layer(swap, { position: [200, 150] })]);
  const start = await frameOf(film, 0), middle = await frameOf(film, 1), end = await frameOf(film, 2);
  assert.ok(same(start, await frameOf(scene([layer(from, { position: [200, 150] })]), 0)));
  assert.ok(same(end, await frameOf(scene([layer(to, { position: [200, 150] })]), 0)));
  assert.ok(!same(middle, start) && !same(middle, end) && ink(middle) > ink(start) * 0.5);

  const grown = transformTex('x^2', 'x^2 + 1', { size: 80 });
  assert.match(grown.describe!(), /^2 glyphs move, 0 parts reshaped, 0 go, 2 come$/);
  const matched = transformTex(String.raw`\part{p}{x \cdot x}`, String.raw`\part{p}{x^2}`, { size: 80 });
  assert.match(matched.describe!(), /^0 glyphs move, 1 parts reshaped, 0 go, 0 come$/);
  const told = transformTex('a b', 'c d', { size: 80, match: { a: 'd' } });
  assert.match(told.describe!(), /^0 glyphs move, 1 parts reshaped, 1 go, 1 come$/);
  assert.throws(() => transformTex('a', 'b', { match: { z: 'b' } }), /nothing in "a" answers to "z"/);
});

test('formulas aligned on a part keep it where it is', async () => {
  const change = transformTex('x = 1', 'x + 100 = 101', { size: 60, align: '=', progress: time => time / 2 });
  const film = scene([layer(change, { position: [200, 150], anchor: change.anchor })]);
  for (const time of [0, 2]) {
    const picture = await frameOf(film, time);
    // the two bars of the = are either side of the anchor
    assert.ok(colored(picture, 200, 150 - 5, [255, 255, 255], 3) && colored(picture, 200, 150 + 5, [255, 255, 255], 3), `at ${time}`);
  }
  assert.throws(() => transformTex('x', 'y = 1', { align: '=' }), /nothing in "x" answers to "="/);
});

test('a derivation goes through its steps at its times', async () => {
  const steps = derive(['a + b', 'b + a', 'c'], { size: 80, write: 1, hold: 0.5, duration: 0.5 });
  assert.deepEqual(steps.times, [1, 2, 3]);
  assert.deepEqual(steps.markers, { step1: 1, step2: 2, step3: 3 });
  const film = scene([layer(steps, { position: [200, 150] })]);
  const picture = (formula: string) => frameOf(scene([layer(derive([formula, 'a + b', 'b + a', 'c'].slice(0, 1), { size: 80 }), { position: [200, 150] })]), 0);
  assert.ok(ink(await frameOf(film, 0)) === 0);
  // being written: the last glyphs have not begun; once written it is where the finished line is
  const writing = extent(await frameOf(film, 0.15)), written = extent(await frameOf(film, 1.2)), nearly = extent(await frameOf(film, 0.9));
  assert.ok(writing.x1 < written.x1 - 20 && Math.abs(writing.x0 - written.x0) < 4, JSON.stringify([writing, written]));
  assert.ok(Math.abs(nearly.x1 - written.x1) < 4 && Math.abs(nearly.y0 - written.y0) < 4 && Math.abs(nearly.y1 - written.y1) < 4, JSON.stringify([nearly, written]));
  const second = await frameOf(film, 2.2), last = await frameOf(film, 3.5);
  assert.ok(ink(second) > ink(last));
  assert.ok(extent(await picture('c')).x1 - extent(await picture('c')).x0 > 10);
  assert.throws(() => derive(['a', 'b'], { at: [1, 2] }), /`at` has 2 times for 1 changes/);
  assert.throws(() => derive([]), /at least one/);
});

test('a counter shows a number as it changes, on one baseline', async () => {
  const film = scene([layer(counter(time => time * 10 - 5, { decimals: 1, size: 80, prefix: 'x = ', widest: -55.5 }), { position: [200, 150] })]);
  const early = await frameOf(film, 0), later = await frameOf(film, 3);
  assert.ok(ink(early) > 0 && !same(early, later));
  // -0.0 is written 0.0
  const zero = await frameOf(scene([layer(counter(-0.01, { decimals: 1, size: 80 }), { position: [200, 150] })]), 0);
  const plain = await frameOf(scene([layer(counter(0, { decimals: 1, size: 80 }), { position: [200, 150] })]), 0);
  assert.ok(same(zero, plain));
});

test('a plane turns its numbers into places, and back', () => {
  const p = plane({ size: [400, 200], x: [-2, 2] });
  assert.deepEqual(p.toUnits([0, 0]), [200, 100]);
  assert.deepEqual(p.toUnits([2, 1]), [400, 0]);                       // a unit is as tall as it is wide
  assert.deepEqual(p.fromUnits([400, 0]), [2, 1]);
  const moving = plane({ size: [400, 200], x: time => [-2 - time, 2 + time], y: [0, 10] });
  assert.deepEqual(moving.toUnits([0, 5], 2), [200, 100]);
  assert.deepEqual(moving.toUnits([4, 0], 2), [400, 200]);
  const sheared = p.with({ map: matrixMap([[1, 1], [0, 1]], time => time) });
  assert.deepEqual(sheared.toUnits([0, 1], 0), [200, 0]);
  assert.deepEqual(sheared.toUnits([0, 1], 1), [300, 0]);
  assert.deepEqual(sheared.toUnits([0, 1], 0.5), [250, 0]);
  const squared = p.with({ map: warp(([x, y]) => [x * x - y * y, 2 * x * y]) });
  assert.deepEqual(squared.toUnits([1, 1]), [200, -100]);              // (1 + i)² = 2i
  assert.throws(() => plane({ size: [400, 200], x: [2, -2] }).toUnits([0, 0]), /second number greater/);
  assert.equal(roundStep(1.3), 1);
  assert.equal(roundStep(17), 20);
  assert.equal(roundStep(0.06), 0.05);
  assert.deepEqual([0, Math.PI, -Math.PI / 2, (3 * Math.PI) / 4, 2 * Math.PI, 1].map(inPi), ['0', '\\pi', '-\\frac{\\pi}{2}', '\\frac{3\\pi}{4}', '2\\pi', '1']);
});

test('what a plane draws is where the numbers say', async () => {
  const p = plane({ size: [400, 300], x: [-2, 2], y: [-1.5, 1.5] });
  const film = scene([p.figure([
    p.plot(x => x / 2, { stroke: '#ff0000', width: 4 }),
    p.point([1, -1], { fill: '#00ff00', radius: 8 }),
    p.area(() => 1, { from: -2, to: -1, fill: '#0000ff' }),
    p.vector([-1, -1], { stroke: '#ffff00' })
  ])]);
  const picture = await frameOf(film, 0);
  for (const x of [-1.5, 0.5, 1.8]) { const [ux, uy] = p.toUnits([x, x / 2]); assert.ok(colored(picture, ux, uy, [255, 0, 0], 2), `the line at ${x}`); }
  assert.ok(colored(picture, ...p.toUnits([1, -1]), [0, 255, 0], 1));
  assert.ok(colored(picture, ...p.toUnits([-1.5, 0.3]), [0, 0, 255], 1));
  assert.ok(!colored(picture, ...p.toUnits([-0.5, 0.9]), [0, 0, 255], 1));
  assert.ok(colored(picture, ...p.toUnits([-0.5, -0.5]), [255, 255, 0], 2));
  // drawn on: half the line is the left half
  const half = await frameOf(scene([p.figure([p.plot(x => x / 2, { stroke: '#ff0000', width: 4, draw: 0.5 })])]), 0);
  assert.ok(colored(half, ...p.toUnits([-1, -0.5]), [255, 0, 0], 2) && !colored(half, ...p.toUnits([1, 0.5]), [255, 0, 0], 2));
  // a graph breaks where the function has no value, and where it jumps
  const broken = await frameOf(scene([p.figure([p.plot(x => 1 / x, { stroke: '#ff0000', width: 4 })])]), 0);
  assert.ok(!colored(broken, 200, 150, [255, 0, 0], 3) && colored(broken, ...p.toUnits([1, 1]), [255, 0, 0], 2));
});

test('rectangles under a graph, a grid, axes and a field all draw', async () => {
  const p = plane({ size: [400, 300], x: [0, 4], y: [0, 3] });
  const steps = await frameOf(scene([p.figure([p.riemann(x => x / 2, { from: 0, to: 4, count: 2, fill: '#ff0000', stroke: '#ff0000' })])]), 0);
  // two rectangles: nothing under the first (its height is read at its left edge, 0), one unit high under the second
  assert.ok(!colored(steps, ...p.toUnits([1, 0.5]), [255, 0, 0], 1) && colored(steps, ...p.toUnits([3, 0.5]), [255, 0, 0], 1) && !colored(steps, ...p.toUnits([3, 1.5]), [255, 0, 0], 1));
  const right = await frameOf(scene([p.figure([p.riemann(x => x / 2, { from: 0, to: 4, count: 2, sample: 'right', fill: '#ff0000', stroke: '#ff0000' })])]), 0);
  assert.ok(colored(right, ...p.toUnits([1, 0.5]), [255, 0, 0], 1) && colored(right, ...p.toUnits([3, 1.5]), [255, 0, 0], 1));
  const q = plane({ size: [400, 300], x: [-4, 4] });
  const lines = await frameOf(scene([q.figure([q.grid({ stroke: '#00ffff', step: 1 }), q.axes({ stroke: '#ffffff', ticks: 1 })])]), 0);
  assert.ok(colored(lines, ...q.toUnits([2, 2.5]), [0, 255, 255], 2));                 // a grid line at x = 2
  assert.ok(colored(lines, ...q.toUnits([2.5, 0]), [255, 255, 255], 2));               // the x axis
  assert.ok(!colored(lines, ...q.toUnits([2.5, 2.5]), [0, 255, 255], 6));
  const labelled = ink(lines), bare = ink(await frameOf(scene([q.figure([q.grid({ stroke: '#00ffff', step: 1 }), q.axes({ stroke: '#ffffff', ticks: 1, labels: false })])]), 0));
  assert.ok(labelled > bare);
  const arrows = await frameOf(scene([q.figure([q.field(([x, y]) => [-y, x], { step: 1 })])]), 0);
  assert.ok(ink(arrows) > 500);
  // a label is a layer at a point of the plane
  const named = await frameOf(scene([q.figure([q.label('x', [2, 1], { fill: '#ff00ff', size: 60 })])]), 0);
  const seen = extent(named), [lx, ly] = q.toUnits([2, 1]);
  assert.ok(Math.abs((seen.x0 + seen.x1) / 2 - lx) < 6 && Math.abs((seen.y0 + seen.y1) / 2 - ly) < 6, JSON.stringify(seen));
  // …and one that starts late is where the plane is then, not where it was when the label's own clock began
  const sliding = q.with({ map: matrixMap([[1, 0], [0, 1]], 1) }), moved = q.label('x', time => [time, 0], { fill: '#ff00ff', size: 60, props: { start: 1 } });
  const late = extent(await frameOf(scene([sliding.figure([moved])]), 3));
  assert.ok(Math.abs((late.x0 + late.x1) / 2 - q.toUnits([3, 0])[0]) < 6, JSON.stringify(late));
});

test('a mapped grid bends with its map', async () => {
  const p = plane({ size: [400, 400], x: [-2, 2] });
  const bent = p.with({ map: matrixMap([[0, -1], [1, 0]], time => time / 2) });       // a quarter turn, by 2s
  const film = scene([bent.figure([bent.vector([1, 0], { stroke: '#ff0000', width: 6 })])], [400, 400]);
  assert.ok(colored(await frameOf(film, 0), ...p.toUnits([0.5, 0]), [255, 0, 0], 2));
  const turned = await frameOf(film, 2);
  assert.ok(colored(turned, ...p.toUnits([0, 0.5]), [255, 0, 0], 2) && !colored(turned, ...p.toUnits([0.5, 0]), [255, 0, 0], 2));
});
