// Paper, puppets, motions and characters
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { composition, createCanvas, createRenderer, layer, pathBounds, silentLogger, type LayerLike, type Source, type Vec2 } from '@tensorworks-net/tenvideo';
import {
  blink, box, character, characterParts, cloud, cut, cutOutline, held, hill, limb, lipsync, moods, oval, poses, puppet, ring, star, styles, swing, talk, together, union, visemes, waddle, walk, without,
  type CharacterLook, type PartSpec, type Pose
} from '../src/index.ts';

interface Picture { width: number; height: number; data: Uint8ClampedArray }
const scene = (layers: LayerLike[], size: Vec2 = [400, 300], fps = 24) => composition({ size, fps, duration: 4, layers });
async function frameOf(source: Source, time: number): Promise<Picture> {
  const renderer = await createRenderer(source, { log: silentLogger });
  try {
    const surface = await renderer.frame(Math.round(time * renderer.fps));
    const { data } = surface.ctx.getImageData(0, 0, surface.width, surface.height);
    return { width: surface.width, height: surface.height, data: new Uint8ClampedArray(data) };
  } finally { await renderer.close(); }
}
const rgba = (p: Picture, x: number, y: number) => { const i = (Math.round(y) * p.width + Math.round(x)) * 4; return [...p.data.slice(i, i + 4)]; };
const same = (a: Picture, b: Picture) => a.data.length === b.data.length && a.data.every((value, i) => Math.abs(value - b.data[i]) <= 2);
const is = (p: Picture, x: number, y: number, [r, g, b]: number[]) => { const [pr, pg, pb, pa] = rgba(p, x, y); return pa > 200 && Math.abs(pr - r) < 40 && Math.abs(pg - g) < 40 && Math.abs(pb - b) < 40; };
// how many pixels are (about) a color, and the box round them
function where(p: Picture, [r, g, b]: number[]) {
  let count = 0, x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let y = 0; y < p.height; y++) for (let x = 0; x < p.width; x++) if (is(p, x, y, [r, g, b])) { count++; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  return { count, x0, y0, x1, y1 };
}
const RED = [255, 0, 0], BLUE = [0, 0, 255], WHITE = [255, 255, 255];

// a red body with a blue arm pinned at its shoulder: 68 by 100, its middle at (4, 0) of its own coordinates
const figure = (arm: Partial<PartSpec> = {}): Record<string, PartSpec> => ({ body: { shape: box(60, 100), fill: '#ff0000', parts: { arm: { at: [30, -40], shape: limb(80, 16), fill: '#0000ff', ...arm } } } });
const onStage = ([x, y]: Vec2): Vec2 => [200 + x - 4, 150 + y];

test('shapes are path data of the size asked for', () => {
  const near = (shape: string, [x, y, w, h]: number[]) => { const b = pathBounds(shape); assert.ok([b.x - x, b.y - y, b.width - w, b.height - h].every(d => Math.abs(d) < 0.6), `${JSON.stringify(b)} is not ${[x, y, w, h]}`); };
  near(oval(100, 60), [-50, -30, 100, 60]);
  near(box(100, 60, 12), [-50, -30, 100, 60]);
  near(limb(80, 20), [-10, -10, 20, 100]);          // hangs from the origin, round at both ends
  near(hill(300, 100), [-150, -100, 300, 100]);     // stands on it
  near(star(5, 50), [-47.55, -50, 95.1, 90.45]);
  near(union(oval(100), box(200, 20)), [-100, -50, 200, 100]);
  near(without(oval(100), box(200, 100).replace(/-50/g, '0').replace(/50/g, '100')), [-50, -50, 100, 50]);   // its lower half cut away
  assert.ok(pathBounds(cloud(200, 80)).width <= 201 && pathBounds(cloud(200, 80, { seed: 2 })).height > 40);
  assert.throws(() => oval(0), /oval: width is 0/);
  assert.throws(() => ring(10, 12), /hole/);
});

test('scissors cut a curve in straight snips, leave straight sides alone, and cut the same way every time', () => {
  const circle = Array.from({ length: 360 }, (_, i): Vec2 => [Math.cos((i * Math.PI) / 180) * 100, Math.sin((i * Math.PI) / 180) * 100]);
  const [snipped] = cutOutline([circle], { facet: 20, wobble: 1 }, 7);
  assert.ok(snipped.length >= 26 && snipped.length <= 36, `${snipped.length} snips round a circle 628 long`);
  for (const [x, y] of snipped) assert.ok(Math.abs(Math.hypot(x, y) - 100) <= 1.01, `a snip strays ${Math.hypot(x, y) - 100}`);
  assert.deepEqual(cutOutline([circle], { facet: 20, wobble: 1 }, 7)[0], snipped);
  assert.notDeepEqual(cutOutline([circle], { facet: 20, wobble: 1 }, 8)[0], snipped);

  const square: Vec2[] = [];
  for (const [[ax, ay], [bx, by]] of [[[0, 0], [100, 0]], [[100, 0], [100, 100]], [[100, 100], [0, 100]], [[0, 100], [0, 0]]]) for (let i = 0; i < 20; i++) square.push([ax + ((bx - ax) * i) / 20, ay + ((by - ay) * i) / 20]);
  const [corners] = cutOutline([square], { facet: 20, wobble: 0.5 }, 3);
  assert.equal(corners.length, 4);
  for (const [x, y] of corners) assert.ok(Math.min(Math.abs(x), Math.abs(x - 100)) < 0.5 && Math.min(Math.abs(y), Math.abs(y - 100)) < 0.5);

  // a small piece is cut finer than the style says, and a torn edge has many more points than a cut one
  const small = circle.map(([x, y]): Vec2 => [x / 20, y / 20]);
  assert.ok(cutOutline([small], { facet: 20 }, 1)[0].length >= 12);
  const [torn] = cutOutline([circle], { tear: 3 }, 1);
  assert.ok(torn.length > 150 && torn.some(([x, y]) => Math.abs(Math.hypot(x, y) - 100) > 1) && torn.every(([x, y]) => Math.abs(Math.hypot(x, y) - 100) < 5));
});

test('a puppet is its parts at rest, and a pose turns a part about its pin', async () => {
  const still = puppet(figure(), { style: 'flat' });
  assert.deepEqual(still.size, { width: 68, height: 100 });
  assert.deepEqual(still.parts, ['all', 'body', 'arm']);
  assert.deepEqual(still.ground, [34 / 68, 1]);
  const rest = await frameOf(scene([still]), 0);
  assert.ok(is(rest, ...onStage([0, 0]), RED) && is(rest, ...onStage([30, 20]), BLUE) && rgba(rest, ...onStage([90, -40]))[3] === 0);

  const raised = await frameOf(scene([puppet(figure(), { style: 'flat', pose: { arm: { rotate: -90 } } })]), 0);
  assert.ok(is(raised, ...onStage([90, -40]), BLUE) && is(raised, ...onStage([25, 20]), RED), 'the arm points right from its shoulder');
  // under its parent, hidden, flipped, and the whole of it turned about its base
  const behind = await frameOf(scene([puppet(figure({ behind: true }), { style: 'flat' })]), 0);
  assert.ok(is(behind, ...onStage([27, 20]), RED) && is(behind, ...onStage([35, 20]), BLUE));
  const hidden = await frameOf(scene([puppet(figure(), { style: 'flat', pose: { arm: { hide: true } } })]), 0);
  assert.equal(where(hidden, BLUE).count, 0);
  const tipped = await frameOf(scene([puppet(figure(), { style: 'flat', pose: { all: { rotate: 90 } } })]), 0);
  assert.ok(is(tipped, ...onStage([4 + 50, 50 - 4]), RED) && rgba(tipped, ...onStage([0, -30]))[3] === 0, 'lying on its side, its head to the right of where its feet were');
  const twice = puppet(figure(), { style: 'flat', scale: 2 });
  assert.deepEqual(twice.size, { width: 136, height: 200 });

  // where a part is: its pin at rest, and the far end of the arm when it is raised
  const moving = puppet(figure(), { style: 'flat', pose: time => ({ arm: { rotate: -90 * time } }) });
  assert.deepEqual(moving.partAt('arm', 0), [60, 10]);
  const [x, y] = moving.partAt('arm', 1, [0, 80]);
  assert.ok(Math.abs(x - 140) < 1e-6 && Math.abs(y - 10) < 1e-6);
  assert.deepEqual(moving.anchorOf('arm'), [60 / 68, 0.1]);
});

test('a part shows one of its looks, and what cannot be is said plainly', async () => {
  const faced = (pose?: Pose) => puppet({ head: { shape: oval(120), fill: '#ff0000', parts: { mouth: { at: [0, 20], looks: { shut: { shape: box(40, 6), fill: '#0000ff' }, open: [{ shape: oval(40, 30), fill: '#0000ff' }, { shape: oval(16, 10), fill: '#ffffff', at: [0, 6] }] } } } } }, { style: 'flat', pose });
  const shut = where(await frameOf(scene([faced()]), 0), BLUE), open = await frameOf(scene([faced({ mouth: { look: 'open' } })]), 0);
  assert.ok(shut.count > 180 && shut.count < 300 && where(open, BLUE).count > 600 && where(open, WHITE).count > 80);

  await assert.rejects(frameOf(scene([faced({ mouth: { look: 'grin' } })]), 0), /mouth look "grin", but its looks are shut, open/);
  await assert.rejects(frameOf(scene([faced({ nose: { rotate: 3 } })]), 0), /a pose moves "nose", but there is no part of that name; its parts are all, head, mouth/);
  assert.throws(() => puppet({ a: { shape: oval(10), parts: { a: { shape: oval(5) } } } }), /two parts are called "a"/);
  assert.throws(() => puppet({ all: { shape: oval(10) } }), /"all", which is the name of the whole puppet/);
  assert.throws(() => puppet({ a: { shape: 'nothing' } }), /is not a shape|no area to cut/);
  assert.throws(() => puppet({ a: { shape: oval(10) } }, { style: 'crayon' as never }), /no style called "crayon"; there are paper, flat, sticker, silhouette, collage, felt, storybook/);
  assert.throws(() => puppet({ a: { shape: oval(10), hide: true } }), /nothing of it shows at rest/);
});

test('poses are held: on twos, a frame and the next are one picture', async () => {
  const turning = (fps?: number) => scene([puppet(figure(), { style: { fps: 12 }, fps, pose: time => ({ arm: { rotate: -200 * time } }) })]);
  const frames = await Promise.all([0, 1, 2, 3].map(frame => frameOf(turning(), frame / 24)));
  assert.ok(same(frames[0], frames[1]) && same(frames[2], frames[3]) && !same(frames[1], frames[2]));
  const smooth = await Promise.all([0, 1].map(frame => frameOf(turning(0), frame / 24)));
  assert.ok(!same(smooth[0], smooth[1]), 'fps: 0 on the puppet overrides the style');
  assert.equal(held((time: number) => time, 12)(0.2, { duration: 1, fps: 24 }), 2 / 12);
});

test('a piece slips when it is moved, and only then', async () => {
  // the arm changes its look on every held frame (to one just like it); the body is never touched
  const looks = { a: { shape: limb(80, 16), fill: '#0000ff' }, b: { shape: limb(80, 16), fill: '#0000ff' } };
  const fidget = (slip: number) => puppet({ body: { shape: box(60, 100), fill: '#ff0000', parts: { arm: { at: [60, -40], looks } } } }, {
    style: { fps: 12, slip: { move: slip, turn: slip } }, pose: time => ({ arm: { look: Math.round(time * 12) % 2 ? 'b' : 'a' } })
  });
  const at = await Promise.all([1, 3, 5, 7].map(frame => frameOf(scene([fidget(4)]), frame / 24)));
  const arms = at.map(p => where(p, BLUE)), bodies = at.map(p => where(p, RED));
  assert.ok(arms.some(arm => arm.x0 !== arms[0].x0 || arm.y0 !== arms[0].y0 || arm.x1 !== arms[0].x1), JSON.stringify(arms));
  assert.ok(bodies.every(body => body.x0 === bodies[0].x0 && body.y0 === bodies[0].y0 && body.count === bodies[0].count), 'the body stays where it was put');
  assert.ok(arms.every(arm => Math.abs(arm.x0 - arms[0].x0) <= 12), 'a slip is small');
  const steady = await Promise.all([1, 3].map(frame => frameOf(scene([fidget(0)]), frame / 24)));
  assert.ok(same(steady[0], steady[1]));
});

test('the same puppet in other paper: a shadow, a rim, a silhouette, a line', async () => {
  const dressed = (style: Parameters<typeof puppet>[1] & object) => frameOf(scene([puppet(figure(), style)]), 0);
  const count = (p: Picture, test: (r: number, g: number, b: number, a: number) => boolean) => { let n = 0; for (let i = 0; i < p.data.length; i += 4) if (test(p.data[i], p.data[i + 1], p.data[i + 2], p.data[i + 3])) n++; return n; };
  const soft = (p: Picture) => count(p, (r, g, b, a) => a > 12 && a < 150 && r + g + b < 60);

  const flat = await dressed({ style: 'flat' }), paper = await dressed({ style: 'paper' });
  assert.equal(soft(flat), 0);
  assert.ok(soft(paper) > 300, 'paper casts a shadow');
  assert.ok(rgba(paper, ...onStage([-25, 55]))[3] > 20 && rgba(paper, ...onStage([-25, -56]))[3] === 0, 'below it, not above');
  assert.ok(!same(paper, await dressed({ style: 'paper', seed: 2 })), 'another seed cuts it another way');
  assert.ok(same(paper, await dressed({ style: 'paper' })));

  const black = await dressed({ style: 'silhouette' });
  assert.equal(where(black, RED).count + where(black, BLUE).count, 0);
  assert.ok(count(black, (r, g, b, a) => a > 200 && r < 30 && g < 30 && b < 40) > 6000);

  // a sticker's rim goes round the whole figure: none of it between the arm and the body it lies on
  const sticker = await dressed({ style: 'sticker' }), each = await dressed({ style: { ...styles.sticker, whole: false } });
  const between = (p: Picture) => { let n = 0; for (let y = -30; y <= 30; y++) for (let x = 12; x <= 28; x++) if (is(p, ...onStage([x, y]), WHITE)) n++; return n; };
  assert.ok(is(sticker, ...onStage([-34, 0]), WHITE) && is(sticker, ...onStage([42, 0]), WHITE), 'white outside both edges');
  assert.equal(between(sticker), 0);
  assert.ok(between(each) > 100, 'with a rim of its own, the arm has white round it on the body');

  const stitched = await dressed({ style: { line: { width: 2, color: '#ffffff', dash: [6, 4], inset: 6 } } });
  assert.ok(is(stitched, ...onStage([-24, 0]), WHITE) || is(stitched, ...onStage([-24, 5]), WHITE), 'stitches run inside the edge');
  assert.ok(is(stitched, ...onStage([-29, 0]), RED) && is(stitched, ...onStage([0, 0]), RED));
  const inked = await dressed({ style: 'storybook' });
  assert.ok(count(inked, (r, g, b, a) => a > 200 && r < 70 && g < 60 && b < 55) > 400, 'an ink line round every piece');
});

test('a boiling edge is cut afresh, and comes round again', async () => {
  const boiling = scene([layer(cut(oval(160), { fill: '#ff0000', style: { edge: { wobble: 3 }, boil: 6 } }))]);
  const [a, b, again] = await Promise.all([0, 4, 12].map(frame => frameOf(boiling, frame / 24)));
  assert.ok(!same(a, b) && same(a, again));
});

test('a piece cut from a picture shows the picture, and a cut is the size of its shape', async () => {
  const photo = createCanvas(40, 40), ctx = photo.getContext('2d');
  ctx.fillStyle = '#0000ff';
  ctx.fillRect(0, 0, 40, 40);
  const piece = cut(star(5, 60), { picture: photo.toBuffer('image/png'), style: 'flat' });
  assert.ok(Math.abs(piece.size!.width - 114.1) < 0.2 && Math.abs(piece.size!.height - 108.5) < 0.2);
  const p = await frameOf(scene([layer(piece)]), 0);
  assert.ok(is(p, 200, 150, BLUE) && where(p, BLUE).count > 3000 && rgba(p, 200 - 50, 150 - 50)[3] === 0);
});

test('motions are poses worked out from the time', () => {
  const info = { duration: 10, fps: 24 };
  const step = walk()(0.25, info);
  assert.equal(step.legL.rotate, 24);
  assert.equal(step.legR.rotate, -24);
  assert.equal(step.armL.rotate, -18);
  assert.deepEqual(step.body, { move: [0, 4], rotate: 3 });
  assert.deepEqual(walk({ amount: 0, arms: [] })(0.25, info), { legL: { rotate: 0 }, legR: { rotate: -0 }, body: { move: [0, 0], rotate: 0 } });
  const rock = waddle({ pace: 2 })(0.25, info).all;
  assert.ok(Math.abs(rock.rotate! - 5) < 1e-9 && Math.abs(rock.move![1]) < 1e-9);
  assert.ok(Math.abs(swing('tail', { rotate: 30, period: 2 })(0.5, info).tail.rotate! - 30) < 1e-9);

  // blinks: one in every stretch, never two alike, always the same
  const blinking = blink({ every: 3, length: 0.2, seed: 5 });
  const shutAt = (from: number) => { const times: number[] = []; for (let t = from; t < from + 3; t += 0.01) if (blinking(t, info).eyeL) times.push(t); return times; };
  const first = shutAt(0), second = shutAt(3);
  assert.ok(first.length >= 19 && first.length <= 21 && second.length >= 19 && second.length <= 21);
  assert.notEqual(Math.round(first[0] * 100), Math.round((second[0] - 3) * 100));
  assert.deepEqual(blinking(first[5], info), { eyeL: { look: 'shut' }, eyeR: { look: 'shut' }, pupilL: { hide: true }, pupilR: { hide: true } });
  assert.deepEqual(blinking(first[0] - 0.05, info), {});

  assert.deepEqual([0, 0.1, 0.4, 0.7, 1].map(level => talk(level)(0, info).mouth.look), ['closed', 'small', 'open', 'wide', 'wide']);
  assert.deepEqual(visemes('mama'), ['closed', 'wide', 'closed', 'wide']);
  assert.deepEqual(visemes('hope'), ['small', 'o', 'closed']);
  assert.deepEqual(visemes('Wow!'), ['o']);
  const speaking = lipsync([{ text: 'mama', start: 1, end: 2 }, { text: 'oh', start: 2.5, end: 3 }]);
  assert.deepEqual([0.5, 1.1, 1.3, 1.6, 1.9, 2.2, 2.6, 3.5].map(time => speaking(time, info).mouth.look), ['closed', 'closed', 'wide', 'closed', 'wide', 'closed', 'o', 'closed']);
  assert.equal(lipsync([{ text: 'oh', start: 2.5, end: 3 }], { offset: 2, looks: { o: 'round' }, rest: 'shut' })(0.6, info).mouth.look, 'round');

  // from pose to pose, and poses added together
  const wave = poses([[0, {}], [1, { arm: { rotate: -120, look: 'point' } }], [2, { arm: { rotate: -100 } }]], { ease: 'linear' });
  assert.equal(wave(0.5, info).arm.rotate, -60);
  assert.equal(wave(0.5, info).arm.look, undefined);
  assert.equal(wave(1.5, info).arm.rotate, -110);
  assert.equal(wave(1.5, info).arm.look, 'point');
  assert.deepEqual(wave(5, info), { arm: { rotate: -100 } });
  assert.deepEqual(poses([[0, {}], [1, { arm: { rotate: 10 } }]], { hold: true })(0.9, info), {});
  assert.throws(() => poses([[1, {}], [0, {}]]), /in order/);
  assert.deepEqual(together({ arm: { rotate: 10, move: [1, 2] } }, () => ({ arm: { rotate: 5, move: [1, 1], look: 'open', scale: 2 } }), { arm: { scale: [1, 0.5] } })(0, info), { arm: { rotate: 15, move: [2, 3], look: 'open', scale: [2, 1] } });
});

test('a character is a puppet with the parts the motions expect, whatever it looks like', async () => {
  const looks: CharacterLook[] = [];
  const heads = ['round', 'oval', 'square', 'bean', 'wide'] as const, hairs = ['none', 'short', 'bob', 'long', 'spiky', 'bun', 'curly', 'mohawk'] as const;
  const hats = ['none', 'beanie', 'cap', 'top', 'party', 'bowler'] as const, bodies = ['coat', 'shirt', 'dress', 'round'] as const;
  for (let i = 0; i < 8; i++) looks.push({ head: heads[i % 5], hair: hairs[i], hat: hats[i % 6], body: bodies[i % 4], eyes: (['dots', 'ovals', 'round'] as const)[i % 3], nose: (['none', 'dot', 'button', 'pointy'] as const)[i % 4], beard: i % 2 === 0, glasses: i % 3 === 0, scarf: i % 4 === 1 });
  for (const look of looks) {
    const parts = characterParts(look), made = character(look, { style: 'flat' });
    for (const name of ['body', 'legL', 'legR', 'armL', 'armR', 'head', 'eyeL', 'eyeR', 'pupilL', 'pupilR', 'browL', 'browR', 'mouth']) assert.ok(made.parts.includes(name), `${JSON.stringify(look)} has no ${name}`);
    assert.ok(parts.body.parts!.head.parts!.mouth.looks!.wide && made.size!.height > 280 && made.size!.height < 400, `${made.size!.height} tall`);
  }
  // every style draws every one of them, walking, blinking and pulling every face
  const names = Object.keys(styles) as (keyof typeof styles)[], faces = Object.values(moods);
  const cast = looks.map((look, i) => layer(character({ ...look, height: 120 }, { style: names[i % names.length], name: `c${i}`, pose: [walk(), blink({ every: 0.3, length: 0.1 }), faces[i % faces.length]] }), { position: [60 + i * 80, 150] }));
  const crowd = scene(cast, [700, 300]);
  for (const time of [0, 0.3, 1.1]) assert.ok((await frameOf(crowd, time)).data.some(value => value > 0));

  const small = character({ height: 150 }, { style: 'flat' }), tall = character({ height: 450 }, { style: 'flat' });
  assert.ok(Math.abs(tall.size!.height / small.size!.height - 3) < 1e-6);
  const [mx, my] = tall.partAt('mouth', 0);
  assert.ok(Math.abs(mx - tall.size!.width / 2) < 2 && my > 0 && my < tall.size!.height * 0.35, 'its mouth is in its head');
  assert.ok(Math.abs(tall.ground[0] - 0.5) < 0.02 && tall.ground[1] === 1);
  assert.throws(() => character({ hair: 'quiff' as never }), /hair is "quiff"; it can be none, short, bob, long, spiky, bun, curly, mohawk/);
  assert.throws(() => character({ height: 0 }), /height is 0/);
});
