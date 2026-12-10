// Rive animations as layers: timeline animations set to a time, state machines stepped with inputs that change
// over time, text runs, fitting, and what is said when something is missing. The file most tests draw is made
// here (riv.ts), so what it holds is known exactly; one test also fetches two files from Rive's own runtime
// repository (MIT), and is skipped without the network.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { composition, createRenderer, keyframes, layer, silentLogger, type LayerLike, type Logger, type Source } from '@tensorworks-net/tenvideo';
import { near, pixel, pixels } from '../../core/test/helpers.ts';
import { closeRive, configureRive, rive, riveFit, riveInfo } from '../src/index.ts';
import { testFile } from './riv.ts';

before(() => configureRive({ keep: true }));
after(async () => { configureRive({ keep: false }); await closeRive(); });

const RED = [255, 0, 0, 255], BLUE = [0, 0, 255, 255], GREEN = [0, 255, 0, 255], CLEAR = [0, 0, 0, 0];
const FONT = ['/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf', '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', '/usr/share/fonts/opentype/inter/Inter-Regular.otf'].find(existsSync);
const noFont = FONT ? false : 'no font to embed was found';
const plain = testFile();
const frame = (source: LayerLike, size: [number, number] = [200, 100], seconds = 3) => composition({ size, fps: 30, duration: seconds, layers: [source] });

// the colour of pixels drawn, in a frame, counted
async function count(source: Source, time: number, size: [number, number] = [200, 100]): Promise<number> {
  const renderer = await createRenderer(frame(source, size), { log: silentLogger });
  try {
    const surface = await renderer.frame(Math.round(time * 30)), data = surface.ctx.getImageData(0, 0, size[0], size[1]).data;
    let dark = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 128 && data[i] < 80 && data[i + 1] < 80 && data[i + 2] < 80) dark++;
    return dark;
  } finally { await renderer.close(); }
}
// the frames at `times`, in that order from one renderer, as digests
async function digests(source: Source, times: readonly number[]): Promise<string[]> {
  const renderer = await createRenderer(frame(source), { log: silentLogger });
  try {
    const out: string[] = [];
    for (const time of times) { const surface = await renderer.frame(Math.round(time * 30)); out.push(createHash('sha1').update(surface.ctx.getImageData(0, 0, 200, 100).data).digest('hex')); }
    return out;
  } finally { await renderer.close(); }
}

test('fitting an artboard into a box', () => {
  const art = { width: 200, height: 100 };
  assert.deepEqual(riveFit('contain', 'center', { width: 400, height: 400 }, art).matrix, [2, 0, 0, 2, 0, 100]);
  assert.deepEqual(riveFit('contain', 'top', { width: 400, height: 400 }, art).matrix, [2, 0, 0, 2, 0, 0]);
  assert.deepEqual(riveFit('cover', 'center', { width: 400, height: 400 }, art).matrix, [4, 0, 0, 4, -200, 0]);
  assert.deepEqual(riveFit('fill', 'center', { width: 400, height: 400 }, art).matrix, [2, 0, 0, 4, 0, 0]);
  assert.deepEqual(riveFit('none', 'bottom-right', { width: 400, height: 400 }, art).matrix, [1, 0, 0, 1, 200, 300]);
  assert.deepEqual(riveFit('scale-down', [0, 0], { width: 400, height: 400 }, art).matrix, [1, 0, 0, 1, 0, 0]);
  assert.deepEqual(riveFit('height', 'left', { width: 400, height: 50 }, art).matrix, [0.5, 0, 0, 0.5, 0, 0]);
  assert.deepEqual(riveFit('layout', 'center', { width: 300, height: 120 }, art, 2), { matrix: [2, 0, 0, 2, 0, 0], layout: [150, 60] });
});

test('a timeline animation plays in time, with the artboard\'s size and the animation\'s length', async () => {
  const slide = rive(plain, { animation: 'slide' });
  near((await pixel(frame(slide), 0, 30, 50)), RED, 2, 'the box starts at x = 30');
  const [left, middle, lamp, marker] = await pixels(frame(slide), 0.5, [[30, 50], [100, 50], [170, 30], [100, 85]]);
  near(left, CLEAR, 2, 'and moves on');
  near(middle, RED, 2, 'half way at half time');
  near(lamp, BLUE, 2, 'what the animation does not key is as the file has it');
  near(marker, GREEN);
  assert.deepEqual(slide.size, { width: 200, height: 100 });
  assert.equal(slide.duration, 1);
  const board = slide.info!.artboards[0];
  assert.equal(board.name, 'Main');
  assert.deepEqual(board.animations.map(a => [a.name, a.duration, a.loop]).slice(0, 2), [['slide', 1, 'oneShot'], ['dark', 1 / 60, 'oneShot']]);
  assert.deepEqual(board.stateMachines, [{ name: 'machine', inputs: [{ name: 'lit', kind: 'boolean' }, { name: 'level', kind: 'number' }, { name: 'flash', kind: 'trigger' }] }]);
  // the end is held; played backwards, it starts there; at half speed it is half way at one second
  near(await pixel(frame(layer(slide, { duration: 3 })), 2, 170, 50), RED, 2, 'held at its end');
  near(await pixel(frame(rive(plain, { animation: { name: 'slide', reverse: true } })), 0, 170, 50), RED, 2, 'reversed');
  near(await pixel(frame(rive(plain, { animation: { name: 'slide', speed: 0.5 } })), 1, 100, 50), RED, 2, 'at half speed');
  assert.equal(rive(plain, { animation: { name: 'slide', speed: 0.5 } }).duration, undefined, 'not known until prepared');
});

test('animations that loop go round, and several mix', async () => {
  const bob = rive(plain, { animation: 'pingpong' });
  const at = async (time: number) => (await pixels(frame(bob), time, [[30, 30], [30, 70]])).map(p => p[3] > 128);
  assert.deepEqual(await at(0), [true, false], 'up at the start');
  assert.deepEqual(await at(1), [false, true], 'down after one second');
  assert.deepEqual(await at(2), [true, false], 'and back up: ping-pong');
  assert.equal(bob.duration, undefined, 'a looping animation lasts as long as its layer');
  // slide and pingpong together: the box moves right and down at once
  const both = rive(plain, { animation: ['slide', 'pingpong'] });
  near(await pixel(frame(both), 0.9, 156, 66), RED, 2, 'both applied');
  // mixed in at half strength: half way from where slide has it (156) to where home puts it (30)
  const half = rive(plain, { animation: ['slide', { name: 'home', mix: 0.5 }] });
  const [mixed, slid] = await pixels(frame(half), 0.9, [[93, 50], [160, 50]]);
  near(mixed, RED, 2, 'a mix of 0.5');
  near(slid, CLEAR);
});

test('the box it is drawn in: size, fit and align, and sharp at any scale', async () => {
  const big = rive(plain, { animation: 'slide', size: [400, 400] });
  const [box, above] = await pixels(frame(big, [400, 400]), 0, [[60, 200], [60, 120]]);
  near(box, RED, 2, 'twice the size, in the middle');
  near(above, CLEAR);
  near(await pixel(frame(rive(plain, { animation: 'slide', size: [400, 400], align: 'top' }), [400, 400]), 0, 60, 100), RED, 2, 'at the top');
  near(await pixel(frame(rive(plain, { animation: 'slide', size: [400, 400], fit: 'fill' }), [400, 400]), 0, 60, 200), RED, 2, 'stretched');
  // a layer scaled up four times is drawn at that size: the square's edge is sharp
  const scaled = composition({ size: [800, 400], fps: 30, duration: 1, layers: [layer(rive(plain, { animation: 'slide' }), { scale: 4 })] });
  const [inside, outside] = await pixels(scaled, 0, [[158, 200], [162, 200]]);
  near(inside, RED, 2, 'just inside the edge');
  near(outside, CLEAR, 2, 'just outside it');
});

test('a state machine: inputs over time, triggers at their moments, and the same picture in any order', async () => {
  const driven = () => rive(plain, { stateMachine: 'machine', inputs: { lit: t => t >= 1, level: keyframes([[0, 0], [1.5, 1]]), flash: [0.5] } });
  const early = await pixels(frame(driven()), 0.2, [[170, 30], [20, 85], [30, 50]]);
  near(early[0], CLEAR, 2, 'the lamp is dark before `lit`');
  near(early[1], GREEN, 2, 'the marker is left while `level` is low');
  near(early[2], RED, 2, 'the box waits for the trigger');
  // 1.2 s: lit, level past 0.5 since 0.75 s, and 0.7 s of slide since the trigger at 0.5 s (x ≈ 128)
  const late = await pixels(frame(driven()), 1.2, [[170, 30], [180, 85], [128, 50], [30, 50]]);
  near(late[0], BLUE, 2, 'lit');
  near(late[1], GREEN, 2, 'the marker has gone right');
  near(late[2], RED, 2, 'the box slides after the trigger');
  near(late[3], CLEAR);
  const source = driven();
  assert.equal(source.duration, undefined, 'a state machine lasts as long as its layer');
  // in order, backwards, and jumping about: each time always looks the same
  const times = [0.2, 0.6, 0.8, 1.2, 2];
  const forwards = await digests(source, times), backwards = await digests(source, [...times].reverse()), jumping = await digests(source, [1.2, 0.2, 2, 0.6, 0.8]);
  assert.deepEqual(backwards.reverse(), forwards);
  assert.deepEqual(jumping, [forwards[3], forwards[0], forwards[4], forwards[1], forwards[2]]);
  assert.equal(new Set(forwards).size, 5, 'and the frames differ');
  // with no animation named, the artboard's state machine plays
  near(await pixel(frame(rive(plain)), 0.2, 20, 85), GREEN, 2, 'the first state machine by default');
});

test('text runs, from a font in the file or one given as an asset', { skip: noFont }, async () => {
  const font = readFileSync(FONT!);
  const withFont = testFile({ font });
  const hi = await count(rive(withFont, { animation: 'pingpong' }), 0);
  const long = await count(rive(withFont, { animation: 'pingpong', text: { label: 'Hello there' } }), 0);
  assert.ok(hi > 20, `the file's own text is drawn (${hi} dark pixels)`);
  assert.ok(long > hi * 2, `and a longer one in its place (${long})`);
  // changing over time
  const counting = rive(withFont, { animation: 'pingpong', text: { label: t => (t < 1 ? 'a' : 'a much longer line') } });
  assert.ok(await count(counting, 1.5) > (await count(counting, 0.5)) * 3);
  // a font the file names but does not hold: given, it is used; not given, it is said
  const bare = testFile({ withText: true });
  assert.ok(await count(rive(bare, { animation: 'slide', assets: { Inter: FONT! } }), 0) > 20, 'the asset given is used');
  const warnings: string[] = [];
  const log: Logger = { ...silentLogger, warn: message => warnings.push(message) };
  const renderer = await createRenderer(frame(rive(bare, { animation: 'slide' })), { log });
  await renderer.close();
  assert.match(warnings.join('\n'), /refers to the font 'Inter', which it does not hold: give it in `assets: \{ 'Inter': 'path' \}`/);
  await assert.rejects(createRenderer(frame(rive(withFont, { animation: 'slide', text: { nothing: 'x' } })), { log: silentLogger }).then(r => r.frame(0)), /no text run 'nothing'/);
});

test('it says what is wrong, and what there is instead', async () => {
  const fails = (source: Source, pattern: RegExp) => assert.rejects(createRenderer(frame(source), { log: silentLogger }).then(async r => { try { await r.frame(0); } finally { await r.close(); } }), pattern);
  await fails(rive(plain, { animation: 'walk' }), /artboard 'Main' has no animation 'walk' \(it has 'slide', 'dark', 'lit', 'left', 'right', 'pingpong', 'home'\)/);
  await fails(rive(plain, { artboard: 'Other' }), /has no artboard 'Other' \(it has 'Main'\)/);
  await fails(rive(plain, { inputs: { speed: 2 } }), /state machine 'machine' has no input 'speed' \(it has 'lit', 'level', 'flash'\)/);
  await fails(rive(plain, { inputs: { flash: () => true } }), /'flash' is a trigger: give the times it fires/);
  await fails(rive(plain, { inputs: { lit: [1, 2] } }), /'lit' is a boolean input, not a trigger/);
  await fails(rive(plain, { animation: 'slide', stateMachine: 'machine' }), /either `animation` or `stateMachine`/);
  await fails(rive(Buffer.from('not a rive file')), /could not load the Rive file/);
  await fails(rive(join(tmpdir(), 'missing-file.riv')), /could not read the Rive file/);
});

// Two files from Rive's runtime repository, which is MIT licensed, at a fixed commit; kept in the temporary folder
const COMMIT = '95ac43df1786ee392c3a0ff0f4fecfe1a72da55a';
const FIXTURES = join(tmpdir(), 'tenvideo-rive-fixtures');
async function fetched(name: string): Promise<string | undefined> {
  const file = join(FIXTURES, `${COMMIT.slice(0, 8)}-${name}`);
  if (existsSync(file)) return file;
  try {
    const reply = await fetch(`https://raw.githubusercontent.com/rive-app/rive-runtime/${COMMIT}/tests/unit_tests/assets/${name}`, { signal: AbortSignal.timeout(10000) });
    if (!reply.ok) return undefined;
    mkdirSync(FIXTURES, { recursive: true });
    writeFileSync(file, Buffer.from(await reply.arrayBuffer()));
    return file;
  } catch { return undefined; }
}

test('files made in Rive\'s editor (fetched from Rive\'s runtime repository)', async t => {
  const [lightSwitch, coin] = [await fetched('light_switch.riv'), await fetched('coin.riv')];
  if (!lightSwitch || !coin) { t.skip('the files could not be fetched (offline?)'); return; }
  const info = await riveInfo(lightSwitch);
  assert.deepEqual(info.artboards.map(board => [board.name, board.width, board.height, board.animations.map(a => a.name), board.stateMachines]), [
    ['New Artboard', 500, 500, ['Off', 'On'], [{ name: 'Switch', inputs: [{ name: 'On', kind: 'boolean' }] }]]
  ]);
  // the switch turned on after half a second looks different from one left off
  const off = await digests(rive(lightSwitch, { inputs: { On: false } }), [1]);
  const on = await digests(rive(lightSwitch, { inputs: { On: t => t > 0.5 } }), [0.25, 1]);
  assert.equal(on[0], off[0], 'the same until the input changes');
  assert.notEqual(on[1], off[0]);
  // (the coin's shading has feathered edges, which the canvas runtime draws through WebGL)
  const [middle] = await pixels(frame(rive(coin, { size: [200, 200] }), [200, 200]), 0.5, [[100, 100]]);
  assert.ok(middle[3] > 200, 'the coin is drawn');
});
