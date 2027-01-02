// Outlines from masks, tracks on disk, what is drawn from them, and (with a model at hand) the tracker itself
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { deflateSync } from 'node:zlib';
import { composition, createCanvas, createRenderer, layer, matte, silentLogger, solid, type LayerLike, type Logger, type Source, type Vec2 } from '@tensorworks-net/tenvideo';
import {
  aura, contours, focusLines, ink, inside, loadTrack, normals, outline, readTrack, resample, saveTrack, silhouette, smooth, spotlight, tidy, track, Tracked, trail, writeTrack,
  type MatteData, type TrackData
} from '../src/index.ts';

const dir = mkdtempSync(join(tmpdir(), 'tenvideo-track-'));
after(() => rmSync(dir, { recursive: true, force: true }));

// ---- outlines ----

const N = 64, STEP = 10, places = Array.from({ length: N }, (_, i) => i * STEP);
const field = (score: (x: number, y: number) => number) => Float32Array.from({ length: N * N }, (_, i) => score((i % N) * STEP, Math.floor(i / N) * STEP));
const NEAT = { spacing: 4, smooth: 6, specks: 0.02, least: 100, holes: 600 };

test('an outline is found between the samples, not on them', () => {
  const [disc, ...others] = contours(field((x, y) => 200 - Math.hypot(x - 320, y - 300)), N, N, places, places);
  assert.equal(others.length, 0);
  assert.equal(disc.hole, false);
  // (samples are 10 apart; the outline is within a fraction of a pixel of the circle all the way round)
  for (let i = 0; i < disc.points.length; i += 2) assert.ok(Math.abs(Math.hypot(disc.points[i] - 320, disc.points[i + 1] - 300) - 200) < 0.7);
  assert.ok(Math.abs(disc.area - Math.PI * 200 * 200) < 400, `area ${disc.area}`);
  assert.ok(Math.abs(disc.length - Math.PI * 400) < 4, `length ${disc.length}`);
});

test('a hole is an outline of its own, running the other way', () => {
  const found = contours(field((x, y) => { const d = Math.hypot(x - 320, y - 300); return Math.min(200 - d, d - 80); }), N, N, places, places);
  assert.deepEqual(found.map(part => part.hole), [false, true]);
  assert.ok(Math.abs(found[1].area - Math.PI * 80 * 80) < 300);
  const turn = (points: Float32Array) => { let sum = 0; for (let i = 0, n = points.length / 2; i < n; i++) { const j = (i + 1) % n; sum += points[i * 2] * points[j * 2 + 1] - points[j * 2] * points[i * 2 + 1]; } return Math.sign(sum); };
  assert.equal(turn(found[0].points), 1);
  assert.equal(turn(found[1].points), -1);
  assert.ok(inside(found[0].points, 320, 300) && !inside(found[0].points, 5, 5));
});

test('a shape that runs off the picture is closed along its edge', () => {
  const [half] = contours(field((x, y) => 250 - Math.hypot(x, y - 300)), N, N, places, places);
  assert.ok(Math.abs(half.area - (Math.PI * 250 * 250) / 2) < 400);
  let least = Infinity;
  for (let i = 0; i < half.points.length; i += 2) least = Math.min(least, half.points[i]);
  assert.equal(least, 0);
  // …and one that fills it is the picture's own box
  const [all] = contours(field(() => 1), N, N, places, places);
  assert.equal(all.area, 630 * 630);
  assert.deepEqual(contours(field(() => -1), N, N, places, places), []);
});

test('two corners touching are told apart by what lies between them', () => {
  // (a checker of four samples: joined when the middle is inside, two pieces when it is not)
  const cell = (a: number, b: number) => contours(Float32Array.of(a, b, b, a), 2, 2, [0, 10], [0, 10]).length;
  assert.equal(cell(3, -1), 1);
  assert.equal(cell(1, -3), 2);
});

test('tidying drops specks, fills small holes, spaces the points evenly and smooths the line', () => {
  const rough = contours(field((x, y) => {
    const d = Math.hypot(x - 320, y - 300), body = Math.min(200 - d, Math.hypot(x - 320, y - 300 + 60) - 12);   // a disc with a pinhole in it
    return Math.max(body, 14 - Math.hypot(x - 600, y - 600));                                                     // and a speck beside it
  }), N, N, places, places);
  assert.equal(rough.length, 3);
  const neat = tidy(rough, NEAT);
  assert.equal(neat.length, 1);
  const [disc] = neat, count = disc.points.length / 2;
  assert.ok(Math.abs(count - Math.round((Math.PI * 400) / 4)) <= 2, `${count} points`);
  const gaps = Array.from({ length: count }, (_, i) => { const j = (i + 1) % count; return Math.hypot(disc.points[j * 2] - disc.points[i * 2], disc.points[j * 2 + 1] - disc.points[i * 2 + 1]); });
  assert.ok(Math.max(...gaps) - Math.min(...gaps) < 0.5, 'evenly spaced');
  // (smoothing leaves a circle a circle: a line smoothed along itself does not shrink to speak of)
  for (let i = 0; i < disc.points.length; i += 2) assert.ok(Math.abs(Math.hypot(disc.points[i] - 320, disc.points[i + 1] - 300) - 200) < 0.6);
  // a hole that is kept: only one inside a body that is kept
  assert.equal(tidy(rough, { ...NEAT, holes: 0 }).length, 2);
});

test('smoothing rounds a corner, and resampling keeps the shape', () => {
  const square = Float32Array.of(0, 0, 100, 0, 100, 100, 0, 100), even = resample(square, 5);
  assert.equal(even.length / 2, 80);
  const corner = (points: Float32Array) => { let least = Infinity; for (let i = 0; i < points.length; i += 2) least = Math.min(least, Math.hypot(points[i] - 100, points[i + 1] - 100)); return least; };
  assert.ok(corner(even) < 0.01);
  assert.ok(corner(smooth(even, 2)) > 3);
  assert.equal(smooth(even, 0), even);
});

test('normals point out of the body, into its holes', () => {
  const [body, hole] = tidy(contours(field((x, y) => { const d = Math.hypot(x - 320, y - 300); return Math.min(200 - d, d - 80); }), N, N, places, places), NEAT);
  const outward = (part: typeof body) => { const { normals: n, along } = normals(part); let sum = 0; for (let i = 0; i < part.points.length; i += 2) sum += n[i] * (part.points[i] - 320) + n[i + 1] * (part.points[i + 1] - 300); return { sum, along }; };
  assert.ok(outward(body).sum > 0);
  assert.ok(outward(hole).sum < 0);
  const { along } = outward(body);
  assert.ok(along[1] > 3 && along[along.length - 1] < body.length && along[along.length - 1] > body.length - 8);
});

// ---- a track made by hand: a disc of radius 50 crossing a 640 × 360 clip in a second, gone for frames 12 to 14 ----

const W = 640, H = 360, GRID = 256, FRAMES = 30, RADIUS = 50;
const discAt = (frame: number): Vec2 => [100 + frame * 15, 180];
function handMade(first = 0): TrackData {
  const masks = new Int8Array(FRAMES * GRID * GRID), scores: number[] = [];
  for (let f = 0; f < FRAMES; f++) {
    const gone = f >= 12 && f <= 14, [cx, cy] = discAt(f);
    scores.push(gone ? -4 : 9);
    for (let y = 0; y < GRID; y++) for (let x = 0; x < GRID; x++) {
      const score = gone ? -1024 : (RADIUS - Math.hypot(((x + 0.5) * W) / GRID - cx, ((y + 0.5) * H) / GRID - cy)) * 0.6;
      masks[(f * GRID + y) * GRID + x] = Math.max(-127, Math.min(127, Math.round(score * 8)));
    }
  }
  return { width: W, height: H, rate: 30, duration: (first + FRAMES) / 30, first, count: FRAMES, grid: GRID, scale: 8, scores, model: 'by hand', masks };
}
const disc = new Tracked(handMade());

test('a track says where the target is, frame by frame', () => {
  assert.deepEqual(disc.size, { width: W, height: H });
  assert.deepEqual(disc.range, [0, 1]);
  assert.equal(disc.frameAt(0.5), 15);
  assert.equal(disc.frameAt(0.5 - 1e-9), 15);     // (the frame video() shows at that moment)
  const shape = disc.shape(0.2);
  assert.equal(shape.frame, 6);
  assert.equal(shape.present, true);
  assert.equal(shape.outlines.length, 1);
  const [cx, cy] = discAt(6);
  assert.ok(Math.hypot(shape.center[0] - cx, shape.center[1] - cy) < 0.5, `center ${shape.center}`);
  assert.ok(Math.abs(shape.area - Math.PI * RADIUS * RADIUS) < 80, `area ${shape.area}`);
  assert.ok(Math.abs(shape.bounds.x - (cx - RADIUS)) < 1 && Math.abs(shape.bounds.width - RADIUS * 2) < 1.5 && Math.abs(shape.bounds.height - RADIUS * 2) < 1.5);
  assert.equal(disc.shape(0.2), shape);            // (kept, not drawn again)
});

test('a frame without the target has no shape', () => {
  assert.equal(disc.present(0.39), true);
  assert.equal(disc.present(0.41), false);
  const gone = disc.shape(0.45);
  assert.equal(gone.present, false);
  assert.deepEqual(gone.outlines, []);
  assert.equal(gone.area, 0);
  // …nor do moments outside what was tracked
  assert.equal(disc.present(1.2), false);
  assert.equal(disc.shape(-1).present, true);       // (before the clip begins is its first frame, as with video())
  const later = new Tracked(handMade(30));
  assert.deepEqual(later.range, [1, 2]);
  assert.equal(later.present(0.5), false);
  assert.equal(later.present(1.5), true);
  assert.ok(Math.abs(later.shape(1.5).center[0] - discAt(15)[0]) < 0.5);
  // …and one whose picture begins after its sound is that much later too
  const late = new Tracked({ ...handMade(), late: 0.5 });
  assert.deepEqual([late.range, late.frameAt(0.7), late.present(0.91)], [[0.5, 1.5], 6, false]);
});

test('the outline can be drawn finer or coarser, and steadied', () => {
  const fine = disc.shape(0.2, { detail: 2 }).outlines[0], coarse = disc.shape(0.2, { detail: 12 }).outlines[0];
  assert.ok(fine.points.length > coarse.points.length * 4);
  // (steadying mixes in the frames either side: the disc at frame 6 is drawn wider, toward where it was and will be)
  const plain = disc.shape(0.2).bounds, steadied = disc.shape(0.2, { steady: 1 }).bounds;
  assert.ok(Math.abs(steadied.x + steadied.width / 2 - (plain.x + plain.width / 2)) < 1);
  assert.ok(steadied.height < plain.height);
});

test('a path of the target, grown or shrunk', () => {
  const canvas = createCanvas(W, H), ctx = canvas.getContext('2d');
  const filled = (grow: number) => { ctx.clearRect(0, 0, W, H); ctx.fillStyle = '#fff'; ctx.fill(disc.path(0.2, { grow })); const { data } = ctx.getImageData(0, 0, W, H); let count = 0; for (let i = 3; i < data.length; i += 4) if (data[i] > 127) count++; return count; };
  const area = (r: number) => Math.PI * r * r;
  assert.ok(Math.abs(filled(0) - area(50)) < 120);
  assert.ok(Math.abs(filled(10) - area(60)) < 150);
  assert.ok(Math.abs(filled(-10) - area(40)) < 120);
  assert.equal(disc.path(0.2, { grow: 10 }), disc.path(0.2, { grow: 10 }));
});

test('a point on the target, for pinning things to', () => {
  const info = { duration: 1, fps: 30 };
  const near = (got: Vec2, [x, y]: Vec2, by = 1) => assert.ok(Math.hypot(got[0] - x, got[1] - y) < by, `${got} is not ${[x, y]}`);
  const [cx, cy] = discAt(6);
  near(disc.point()(0.2, info), [cx, cy]);
  near(disc.point('top')(0.2, info), [cx, cy - RADIUS]);
  near(disc.point('right', { offset: [20, 0] })(0.2, info), [cx + RADIUS + 20, cy]);
  near(disc.point([0, 1])(0.2, info), [cx - RADIUS, cy + RADIUS]);
  // out of sight, it stays where it was last seen
  near(disc.point()(0.45, info), discAt(11));
  // smoothed, it lags a jolt: at the frame it comes back (15) it is between where it was (11) and where it is
  const eased = disc.point('center', { smooth: 0.2 })(0.5, info)[0];
  assert.ok(eased > discAt(11)[0] + 5 && eased < discAt(15)[0] - 5, `${eased}`);
  // …and through steady motion it is where the target is
  near(disc.point('center', { smooth: 0.2 })(0.8, info), discAt(24), 0.6);
});

test('a track goes to a file and comes back the same', () => {
  const file = join(dir, 'disc.track');
  saveTrack(disc, file);
  const back = loadTrack(file), data = readTrack(file);
  assert.equal(data.count, FRAMES);
  assert.equal(data.masks.length, FRAMES * GRID * GRID);
  assert.deepEqual(data.masks, disc.data.masks);
  assert.deepEqual(back.shape(0.2).center, disc.shape(0.2).center);
  assert.equal(back.present(0.45), false);
  writeFileSync(join(dir, 'not.track'), 'something else entirely');
  assert.throws(() => loadTrack(join(dir, 'not.track')), /not a track/);
  const whole = handMade();
  writeTrack(join(dir, 'short.track'), { ...whole, count: FRAMES + 1 });
  assert.throws(() => loadTrack(join(dir, 'short.track')), /cut short/);
});

// ---- drawing ----

interface Picture { width: number; height: number; data: Uint8ClampedArray }
const scene = (layers: LayerLike[]) => composition({ size: [W, H], fps: 30, duration: 1, layers });
async function frameOf(source: Source, time: number): Promise<Picture> {
  const renderer = await createRenderer(source, { log: silentLogger });
  try {
    const surface = await renderer.frame(Math.round(time * renderer.fps));
    const { data } = surface.ctx.getImageData(0, 0, surface.width, surface.height);
    return { width: surface.width, height: surface.height, data: new Uint8ClampedArray(data) };
  } finally { await renderer.close(); }
}
const rgba = (p: Picture, [x, y]: Vec2) => { const i = (Math.round(y) * p.width + Math.round(x)) * 4; return [...p.data.slice(i, i + 4)]; };
const at6 = discAt(6), from = ([dx, dy]: Vec2): Vec2 => [at6[0] + dx, at6[1] + dy];

test('a silhouette fills the target, or everything else', async () => {
  const picture = await frameOf(scene([silhouette(disc, { fill: '#ff0000' })]), 0.2);
  assert.deepEqual(rgba(picture, at6), [255, 0, 0, 255]);
  assert.deepEqual(rgba(picture, from([45, 0])), [255, 0, 0, 255]);
  assert.equal(rgba(picture, from([55, 0]))[3], 0);
  assert.equal(rgba(await frameOf(scene([silhouette(disc, { grow: 10 })]), 0.2), from([55, 0]))[3], 255);
  const inverted = await frameOf(scene([silhouette(disc, { invert: true })]), 0.2);
  assert.equal(rgba(inverted, at6)[3], 0);
  assert.deepEqual(rgba(inverted, [5, 5]), [255, 255, 255, 255]);
  // with the target gone: nothing, or (inverted) everything
  assert.equal(rgba(await frameOf(scene([silhouette(disc)]), 0.45), discAt(13))[3], 0);
  assert.equal(rgba(await frameOf(scene([silhouette(disc, { invert: true })]), 0.45), discAt(13))[3], 255);
});

test('as a matte, a silhouette cuts the target out of a layer', async () => {
  const cut = await frameOf(scene([layer(solid('#00ff00'), { mask: matte(silhouette(disc)) })]), 0.2);
  assert.deepEqual(rgba(cut, at6), [0, 255, 0, 255]);
  assert.equal(rgba(cut, from([70, 0]))[3], 0);
  // …and as a clip, without a matte's extra surface
  const clipped = await frameOf(scene([layer(solid('#00ff00'), { mask: disc.clip() })]), 0.2);
  assert.deepEqual(rgba(clipped, at6), [0, 255, 0, 255]);
  assert.equal(rgba(clipped, from([70, 0]))[3], 0);
  assert.equal(rgba(await frameOf(scene([layer(solid('#00ff00'), { mask: disc.clip({ invert: true }) })]), 0.2), at6)[3], 0);
});

test('an outline runs round the target, just outside it', async () => {
  const picture = await frameOf(scene([outline(disc, { width: 8, color: '#0000ff' })]), 0.2);
  assert.deepEqual(rgba(picture, from([54, 0])), [0, 0, 255, 255]);
  assert.deepEqual(rgba(picture, from([0, -54])), [0, 0, 255, 255]);
  assert.equal(rgba(picture, from([46, 0]))[3], 0);
  assert.equal(rgba(picture, from([62, 0]))[3], 0);
  assert.equal(rgba(picture, at6)[3], 0);
  // on the edge itself when asked, and dashed
  assert.equal(rgba(await frameOf(scene([outline(disc, { width: 8, grow: 0 })]), 0.2), from([48, 0]))[3], 255);
  const dashed = await frameOf(scene([outline(disc, { width: 8, dash: [20, 20] })]), 0.2);
  let on = 0, off = 0;
  for (let a = 0; a < 360; a += 2) { const r = (a * Math.PI) / 180; if (rgba(dashed, from([Math.cos(r) * 54, Math.sin(r) * 54]))[3] > 127) on++; else off++; }
  assert.ok(on > 40 && off > 40, `${on} on, ${off} off`);
  assert.equal(rgba(await frameOf(scene([outline(disc)]), 0.45), [discAt(13)[0] + 54, 180])[3], 0);
});

test('the effects that go behind the target stay off it', async () => {
  const covered = (p: Picture, points: Vec2[]) => points.filter(point => rgba(p, point)[3] > 20).length;
  const body: Vec2[] = [at6, from([30, 0]), from([-30, 0]), from([0, 30]), from([0, -30])];
  const flames = await frameOf(scene([aura(disc, { size: 2 })]), 0.2);
  assert.equal(covered(flames, body), 0);
  // (flames rise: there is more of them above the target than below)
  const band = (p: Picture, dy: number) => { let count = 0; for (let dx = -60; dx <= 60; dx += 3) for (let k = 0; k < 40; k += 3) if (rgba(p, from([dx, dy + Math.sign(dy) * k]))[3] > 20) count++; return count; };
  assert.ok(band(flames, -52) > band(flames, 52) && band(flames, -52) > 50, `${band(flames, -52)} above, ${band(flames, 52)} below`);
  const lines = await frameOf(scene([focusLines(disc)]), 0.2);
  assert.equal(covered(lines, body), 0);
  // (thin wedges with gaps between: a ring round the target crosses some of them, and more open picture)
  const ring = Array.from({ length: 360 }, (_, a): Vec2 => from([Math.cos((a * Math.PI) / 180) * 150, Math.sin((a * Math.PI) / 180) * 150]));
  assert.ok(covered(lines, ring) > 25 && covered(lines, ring) < 150, `${covered(lines, ring)} of 360`);
  assert.equal(covered(await frameOf(scene([focusLines(disc, { amount: 0 })]), 0.2), ring), 0);
  // afterimages: where it was (to the left: it moves right), not where it is
  const ghosts = await frameOf(scene([trail(disc, { colors: ['#ff0000', '#00ff00'], gap: 0.1, blend: 'source-over' })]), 0.3);
  const now = discAt(9), was = discAt(6);
  assert.equal(rgba(ghosts, now)[3], 0);
  assert.deepEqual(rgba(ghosts, [was[0] - 40, was[1]]), [0, 255, 0, 255]);
  assert.deepEqual(rgba(ghosts, [discAt(3)[0] - 40, 180]), [255, 0, 0, 255]);
});

test('a spotlight dims everything but the target; ink draws a line on its edge', async () => {
  const dimmed = await frameOf(scene([solid('#ffffff'), spotlight(disc, { color: '#000000', amount: 0.5 })]), 0.2);
  assert.deepEqual(rgba(dimmed, at6), [255, 255, 255, 255]);
  const [grey] = rgba(dimmed, [5, 5]);
  assert.ok(grey > 120 && grey < 135, `${grey}`);
  const line = await frameOf(scene([ink(disc, { color: '#ff0000', edge: false, accent: false })]), 0.2);
  assert.equal(rgba(line, at6)[3], 0);
  let on = 0;
  for (let a = 0; a < 360; a += 3) { const r = (a * Math.PI) / 180; if (rgba(line, from([Math.cos(r) * 50.5, Math.sin(r) * 50.5]))[0] > 200) on++; }
  assert.equal(on, 120);
  assert.equal(rgba(line, from([62, 0]))[3], 0);
});

// ---- a matte made by hand: the same disc, with an edge that fades over ten pixels, at the clip's own size ----

const SOFT = 10;
function matteOf(scale = 1, last = FRAMES - 1): MatteData {
  const width = W * scale, height = H * scale, frames: (Uint8Array | undefined)[] = [];
  for (let f = 0; f < FRAMES; f++) {
    if (f > last) { frames.push(undefined); continue; }
    const [cx, cy] = discAt(f), bytes = new Uint8Array(width * height);
    // (unlike the mask, the matte has the disc in every frame)
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) bytes[y * width + x] = Math.round(Math.max(0, Math.min(1, 0.5 + (RADIUS - Math.hypot((x + 0.5) / scale - cx, (y + 0.5) / scale - cy)) / SOFT)) * 255);
    frames.push(deflateSync(bytes));
  }
  return { width, height, model: 'by hand', frames };
}
const soft = new Tracked({ ...handMade(), matte: matteOf() });

test('a track with a matte gives each frame\'s, and draws its outline from it', () => {
  assert.equal(disc.matted, false);
  assert.equal(disc.alpha(0.2), undefined);
  assert.equal(soft.matted, true);
  const alpha = soft.alpha(0.2)!, [cx, cy] = discAt(6);
  assert.deepEqual([alpha.width, alpha.height, alpha.data.length], [W, H, W * H]);
  assert.equal(alpha.data[cy * W + cx], 255);
  assert.equal(alpha.data[cy * W + cx + RADIUS + 20], 0);
  const rim = alpha.data[cy * W + cx + RADIUS];
  assert.ok(rim > 100 && rim < 155, `${rim}`);
  assert.equal(soft.alphaOf(6), alpha);                 // (kept, not opened again)
  assert.equal(soft.alphaOf(FRAMES), undefined);
  // the outline is where the matte is half: the same disc, found to a fraction of a pixel
  const shape = soft.shape(0.2);
  assert.ok(Math.hypot(shape.center[0] - cx, shape.center[1] - cy) < 0.3, `center ${shape.center}`);
  assert.ok(Math.abs(shape.area - Math.PI * RADIUS * RADIUS) < 60, `area ${shape.area}`);
  // …in the frames the tracker lost it too (the matte here has it), unless the mask is asked for
  assert.equal(soft.shape(0.45).present, true);
  assert.equal(soft.shape(0.45, { source: 'mask' }).present, false);
  assert.equal(new Tracked({ ...handMade(), matte: matteOf() }, { source: 'mask' }).shape(0.45).present, false);
  // a matte made smaller than the clip is still in the clip's pixels
  const half = new Tracked({ ...handMade(), matte: matteOf(0.5) }).shape(0.2);
  assert.ok(Math.hypot(half.center[0] - cx, half.center[1] - cy) < 0.6 && Math.abs(half.bounds.width - RADIUS * 2) < 2, `${half.center} ${half.bounds.width}`);
});

test('a matte goes to the file with the track, frame by frame', () => {
  const file = join(dir, 'soft.track'), short = new Tracked({ ...handMade(), matte: { ...matteOf(1, 24), asked: 'this clip' } });
  saveTrack(short, file);
  const back = loadTrack(file), data = readTrack(file);
  assert.equal(back.matted, true);
  assert.deepEqual([data.matte!.width, data.matte!.height, data.matte!.model, data.matte!.asked, data.matte!.frames.length], [W, H, 'by hand', 'this clip', FRAMES]);
  assert.deepEqual(back.alphaOf(20)!.data, short.alphaOf(20)!.data);
  assert.deepEqual(data.masks, short.data.masks);
  // (frames the clip did not have are without one)
  assert.equal(back.alphaOf(25), undefined);
  assert.equal(back.shapeOf(25).present, false);
  // a track without a matte is the file it always was
  saveTrack(disc, join(dir, 'plain.track'));
  assert.equal(readTrack(join(dir, 'plain.track')).matte, undefined);
});

test('a silhouette of a matted track has the matte\'s soft edge', async () => {
  const picture = await frameOf(scene([silhouette(soft, { fill: '#ff0000' })]), 0.2);
  assert.deepEqual(rgba(picture, at6), [255, 0, 0, 255]);
  assert.equal(rgba(picture, from([RADIUS + 8, 0]))[3], 0);
  const edge = rgba(picture, from([RADIUS, 0]))[3], inner = rgba(picture, from([RADIUS - 3, 0]))[3], outer = rgba(picture, from([RADIUS + 3, 0]))[3];
  assert.ok(edge > 90 && edge < 165 && inner > edge + 40 && outer < edge - 40, `${inner} ${edge} ${outer}`);
  // inverted: everything else, as softly
  const inverted = await frameOf(scene([silhouette(soft, { invert: true })]), 0.2);
  assert.equal(rgba(inverted, at6)[3], 0);
  assert.deepEqual(rgba(inverted, [5, 5]), [255, 255, 255, 255]);
  assert.ok(Math.abs(rgba(inverted, from([RADIUS, 0]))[3] + edge - 255) < 12);
  // as a matte it cuts a layer with that edge
  const cut = await frameOf(scene([layer(solid('#00ff00'), { mask: matte(silhouette(soft)) })]), 0.2);
  assert.deepEqual(rgba(cut, at6), [0, 255, 0, 255]);
  assert.ok(Math.abs(rgba(cut, from([RADIUS, 0]))[3] - edge) < 12);
  // hard-edged when asked, or when it is grown
  assert.ok([0, 255].includes(rgba(await frameOf(scene([silhouette(soft, { soft: false })]), 0.2), from([RADIUS - 3, 0]))[3]));
  assert.equal(rgba(await frameOf(scene([silhouette(soft, { grow: 10 })]), 0.2), from([RADIUS + 5, 0]))[3], 255);
});

// ---- tracking itself ----

const ffmpeg = (() => { try { execFileSync('ffprobe', ['-v', 'error', '-f', 'lavfi', '-i', 'color=s=16x16:d=0.1', '-show_entries', 'stream_side_data=rotation', '-of', 'json'], { stdio: 'pipe' }); return true; } catch { return false; } })();
const collect = (): Logger & { said: string[] } => { const said: string[] = []; return { said, info: message => { said.push(message); }, warn: message => { said.push(`! ${message}`); }, progress() {} }; };
// an orange square crossing a blue-grey picture, left to right, 200 pixels a second
const clip = (name: string) => {
  const file = join(dir, name);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x26323d:s=640x360:r=20:d=1', '-f', 'lavfi', '-i', 'color=c=0xff8a1e:s=110x110:r=20:d=1',
    '-filter_complex', '[0][1]overlay=x=80+200*t:y=125', '-c:v', 'libx264', '-qp', '0', '-pix_fmt', 'yuv444p', file]);
  return file;
};

test('track() says what it was not given', { skip: !ffmpeg && 'needs a newer FFmpeg' }, async () => {
  const file = clip('errors.mp4'), log = collect();
  await assert.rejects(track(join(dir, 'nothing.mp4'), { box: [0, 0, 10, 10] }), /there is no/);
  await assert.rejects(track(file, { log }), /needs to be shown the target/);
  await assert.rejects(track(file, { not: [[5, 5]], log }), /needs to be shown the target/);
  await assert.rejects(track(file, { box: [50, 50, 50, 90], log }), /has no area/);
  await assert.rejects(track(file, { box: [80, 125, 190, 235], at: 0.8, to: 0.5, log }), /outside the part/);
  await assert.rejects(track(file, { prompts: [{ box: [80, 125, 190, 235] }, { points: [[100, 150]] }], log }), /same frame/);
  await assert.rejects(track(file, { box: [80, 125, 190, 235], model: join(dir, 'no-model'), cacheDir: join(dir, 'cache'), log }), /is not a tracking model.*encoder\.onnx/);
});

test('a kept track is used where there is no model', { skip: !ffmpeg && 'needs a newer FFmpeg' }, async () => {
  const file = clip('kept.mp4'), kept = join(dir, 'kept.track'), log = collect(), model = process.env.TENVIDEO_TRACK_MODEL;
  saveTrack(disc, kept);
  delete process.env.TENVIDEO_TRACK_MODEL;
  try {
    const tracked = await track(file, { box: [80, 125, 190, 235], keep: kept, log });
    assert.ok(Math.abs(tracked.shape(0.2).center[0] - discAt(6)[0]) < 0.5);
    assert.match(log.said.join('\n'), /no model here to track again/);
    await assert.rejects(track(file, { box: [80, 125, 190, 235], cacheDir: join(dir, 'cache'), log }), /needs a model/);
  } finally { if (model !== undefined) process.env.TENVIDEO_TRACK_MODEL = model; }
});

test('a kept matte is used where there is no matting model, and asked for where there is none', { skip: !ffmpeg && 'needs a newer FFmpeg' }, async () => {
  const file = clip('kept-matte.mp4'), kept = join(dir, 'kept-matte.track'), plain = join(dir, 'kept-plain.track'), log = collect();
  const models = [process.env.TENVIDEO_TRACK_MODEL, process.env.TENVIDEO_MATTE_MODEL];
  saveTrack(soft, kept);
  saveTrack(disc, plain);
  delete process.env.TENVIDEO_TRACK_MODEL; delete process.env.TENVIDEO_MATTE_MODEL;
  try {
    const tracked = await track(file, { box: [80, 125, 190, 235], keep: kept, matte: true, log });
    assert.equal(tracked.matted, true);
    assert.match(log.said.join('\n'), /no matting model here to make it again/);
    // not asked for, the matte in the file is left alone
    assert.equal((await track(file, { box: [80, 125, 190, 235], keep: kept, log })).matted, false);
    await assert.rejects(track(file, { box: [80, 125, 190, 235], keep: plain, matte: true, log }), /a matte needs the matting model/);
    await assert.rejects(track(file, { box: [80, 125, 190, 235], keep: plain, matte: join(dir, 'no-model'), log }), /is not a matting model.*matte\.onnx/);
  } finally {
    if (models[0] !== undefined) process.env.TENVIDEO_TRACK_MODEL = models[0];
    if (models[1] !== undefined) process.env.TENVIDEO_MATTE_MODEL = models[1];
  }
});

// (set TENVIDEO_TRACK_MODEL to a folder made by scripts/export-sam2-onnx.py to run the model itself)
const model = process.env.TENVIDEO_TRACK_MODEL;
test('the model follows a square across the picture, forward and backward', { skip: !ffmpeg ? 'needs a newer FFmpeg' : !model && 'needs TENVIDEO_TRACK_MODEL' }, async () => {
  const file = clip('square.mp4'), log = collect(), cacheDir = join(dir, 'cache');
  const square = (time: number): Vec2 => [80 + 200 * (Math.floor(time * 20 + 1e-6) / 20) + 55, 180];
  const check = (tracked: Tracked, times: number[]) => {
    for (const time of times) {
      const shape = tracked.shape(time), [x, y] = square(time);
      assert.ok(shape.present, `present at ${time}`);
      assert.ok(Math.hypot(shape.center[0] - x, shape.center[1] - y) < 4, `at ${time} s the square is at ${[x, y]}, tracked at ${shape.center.map(Math.round)}`);
      assert.ok(Math.abs(shape.area - 110 * 110) < 110 * 110 * 0.08, `area ${Math.round(shape.area)} at ${time}`);
    }
  };
  // pointed out in the first frame
  const forward = await track(file, { box: [80, 125, 190, 235], cacheDir, log });
  assert.deepEqual(forward.size, { width: 640, height: 360 });
  assert.equal(forward.rate, 20);
  check(forward, [0, 0.25, 0.5, 0.75, 0.95]);
  assert.match(log.said.join('\n'), /tracked 20 frames/);
  // the same again comes from the cache
  log.said.length = 0;
  const again = await track(file, { box: [80, 125, 190, 235], cacheDir, log });
  assert.deepEqual(log.said, []);
  assert.deepEqual(again.shape(0.5).center, forward.shape(0.5).center);
  // pointed out in the middle with one click, part of the clip: the frames before it are followed backward
  const middle = await track(file, { at: 0.5, points: [square(0.5)], from: 0.2, to: 0.8, cacheDir, log });
  assert.deepEqual(middle.range.map(value => Math.round(value * 100) / 100), [0.2, 0.8]);
  check(middle, [0.2, 0.35, 0.5, 0.65, 0.75]);
  assert.equal(middle.present(0.1), false);
  assert.equal(middle.present(0.85), false);
});

// (…and TENVIDEO_MATTE_MODEL to one made by scripts/export-matanyone-onnx.py for the matte)
const matting = process.env.TENVIDEO_MATTE_MODEL;
test('the matting model gives the square its matte, forward and backward', { skip: !ffmpeg ? 'needs a newer FFmpeg' : !(model && matting) && 'needs TENVIDEO_TRACK_MODEL and TENVIDEO_MATTE_MODEL' }, async () => {
  const file = clip('matted.mp4'), log = collect(), cacheDir = join(dir, 'cache-matte');
  const left = (time: number) => 80 + 200 * (Math.floor(time * 20 + 1e-6) / 20);
  const check = (tracked: Tracked, times: number[]) => {
    for (const time of times) {
      const alpha = tracked.alpha(time)!, x = Math.round(left(time)), at = (dx: number, dy: number) => alpha.data[(125 + dy) * 640 + x + dx];
      assert.deepEqual([alpha.width, alpha.height], [640, 360]);
      // all square inside it, none of it outside, and its edge within a few pixels of where it is
      assert.ok(at(55, 55) > 245 && at(12, 12) > 235 && at(98, 98) > 235, `inside at ${time}: ${[at(55, 55), at(12, 12), at(98, 98)]}`);
      assert.ok(at(-12, 55) < 12 && at(122, 55) < 12 && at(55, -12) < 12 && at(55, 122) < 12, `outside at ${time}: ${[at(-12, 55), at(122, 55), at(55, -12), at(55, 122)]}`);
      const shape = tracked.shape(time);
      assert.ok(Math.abs(shape.area - 110 * 110) < 110 * 110 * 0.06, `area ${Math.round(shape.area)} at ${time}`);
      assert.ok(Math.abs(shape.center[0] - (left(time) + 55)) < 3, `center ${shape.center} at ${time}`);
    }
  };
  // pointed out in the middle of a part of the clip: the frames before it are matted backward
  const middle = await track(file, { at: 0.5, box: [left(0.5), 125, left(0.5) + 110, 235], from: 0.2, to: 0.8, matte: true, cacheDir, log });
  assert.equal(middle.matted, true);
  assert.match(log.said.join('\n'), /matted 12 frames/);
  check(middle, [0.2, 0.35, 0.5, 0.65, 0.75]);
  assert.equal(middle.alpha(0.1), undefined);
  // the same again comes from the cache; without `matte` the track comes back without one, and is not made again
  log.said.length = 0;
  const again = await track(file, { at: 0.5, box: [left(0.5), 125, left(0.5) + 110, 235], from: 0.2, to: 0.8, matte: true, cacheDir, log });
  assert.deepEqual(again.alpha(0.65)!.data, middle.alpha(0.65)!.data);
  assert.equal((await track(file, { at: 0.5, box: [left(0.5), 125, left(0.5) + 110, 235], from: 0.2, to: 0.8, cacheDir, log })).matted, false);
  assert.deepEqual(log.said, []);
  // made smaller than the clip when asked: the matte is 320 × 180, and the shape still in the clip's pixels
  const small = await track(file, { box: [80, 125, 190, 235], to: 0.3, matte: { size: 180 }, cacheDir, log });
  assert.deepEqual([small.alpha(0.2)!.width, small.alpha(0.2)!.height], [320, 180]);
  assert.ok(Math.abs(small.shape(0.2).center[0] - (left(0.2) + 55)) < 4, `${small.shape(0.2).center}`);
});
