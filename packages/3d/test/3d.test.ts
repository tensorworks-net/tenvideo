// 3D scenes as layers: shapes, cameras, lights, shadows, materials, pictures, models and one's own three.js,
// read back pixel by pixel from what the engine drew.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { composition, createCanvas, createRenderer, TenvideoError, layer, paint, silentLogger, solid, type Source } from '@tensorworks-net/tenvideo';
import { near, pixel, pixels } from '../../core/test/helpers.ts';
import {
  ambient, boundsOf, box, chrome, closeScenes, configureScenes, custom, extrude, floor, group3d, matte, model, modelInfo, orbit, pathShapes, plane, point, projectPoint, scene, sceneInfo,
  shapesOf, sphere, spot, sun, text3d, textShapes, type CameraOptions, type SceneOptions
} from '../src/index.ts';

// (one Chromium for the whole file, not one a render)
before(() => configureScenes({ keep: true }));
after(async () => { configureScenes({ keep: false }); await closeScenes(); rmSync(TMP, { recursive: true, force: true }); });

const TMP = mkdtempSync(join(tmpdir(), 'tenvideo-3d-'));
const FOX = new URL('../../../examples/assets/Fox.glb', import.meta.url).pathname;
const SIZE: [number, number] = [160, 120];
const frame = (source: Source, background?: string, seconds = 2) => composition({ size: SIZE, duration: seconds, fps: 30, background, layers: [source] });
// a scene with nothing in it that is not asked for: no surroundings, no lights, colours as they are given
const bare = (options: SceneOptions) => scene({ environment: false, lights: [], tone: 'none', ...options });
const unlit = (color: string) => ({ kind: 'unlit' as const, color });
const FRONT: CameraOptions = { position: [0, 0, 10], target: [0, 0, 0], fov: 30 };
// looking straight down, x to the right and z down the picture, 8 units tall
const ABOVE: CameraOptions = { kind: 'orthographic', position: [0, 10, 0], target: [0, 0, 0], up: [0, 0, -1], height: 8 };
const at = (made: ReturnType<typeof scene>, point3: readonly [number, number, number], time = 0): [number, number] => {
  const [x, y] = made.project(point3, time, SIZE)!;
  return [Math.round(x), Math.round(y)];
};
const digest = (data: Uint8ClampedArray) => createHash('sha1').update(data).digest('hex');
// the box round everything in a frame that is not clear, in pixels
async function extent(source: Source, time: number): Promise<{ left: number; right: number; top: number; bottom: number }> {
  const renderer = await createRenderer(source, { log: silentLogger });
  try {
    const surface = await renderer.frame(Math.round(time * renderer.fps)), { width, height } = surface.canvas, data = surface.ctx.getImageData(0, 0, width, height).data;
    const box = { left: width, right: -1, top: height, bottom: -1 };
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (data[(y * width + x) * 4 + 3] > 127) { box.left = Math.min(box.left, x); box.right = Math.max(box.right, x); box.top = Math.min(box.top, y); box.bottom = Math.max(box.bottom, y); }
    return box;
  } finally { await renderer.close(); }
}
async function frames(source: Source, times: readonly number[]): Promise<string[]> {
  const renderer = await createRenderer(source, { log: silentLogger });
  try {
    const out: string[] = [];
    for (const time of times) { const surface = await renderer.frame(Math.round(time * renderer.fps)); out.push(digest(surface.ctx.getImageData(0, 0, surface.canvas.width, surface.canvas.height).data)); }
    return out;
  } finally { await renderer.close(); }
}

test('outlines become shapes by what is inside what, and words become their letters', () => {
  const square = (x: number, y: number, half: number): [number, number][] => [[x - half, y - half], [x + half, y - half], [x + half, y + half], [x - half, y + half]];
  const shapes = shapesOf([square(0, 0, 10), square(0, 0, 6), square(0, 0, 2), square(30, 0, 3)]);
  // (a ring with an island in its hole, and a square beside it)
  assert.deepEqual(shapes.map(shape => [Math.abs(shape.outer[0][0] - (shape.outer[0][0] > 20 ? 30 : 0)), shape.holes.length]).sort(), [[10, 1], [2, 0], [3, 0]]);

  const ring = pathShapes('M0 0 H200 V100 H0 Z M50 25 H150 V75 H50 Z', { size: 4 });
  assert.equal(ring.length, 1);
  assert.equal(ring[0].holes.length, 1);
  assert.deepEqual(boundsOf(ring), { left: -2, right: 2, bottom: -1, top: 1 });
  // (a path's y goes down, a scene's up: what was its top is still its top)
  const corner = pathShapes('M0 0 H10 V2 H2 V10 H0 Z', { size: false });
  assert.deepEqual(boundsOf(corner), { left: 0, right: 10, bottom: -10, top: 0 });
  assert.throws(() => pathShapes('M0 0 L10 0'), /no closed shape/);

  const o = textShapes('O', { size: 2 });
  assert.equal(o.length, 1);
  assert.equal(o[0].holes.length, 1);
  const bounds = boundsOf(o);
  assert.ok(Math.abs(bounds.left + bounds.right) < 1e-9 && Math.abs(bounds.top + bounds.bottom) < 1e-9, 'its middle is at the origin');
  assert.ok(bounds.top - bounds.bottom > 1.2 && bounds.top - bounds.bottom < 2, `a capital of size 2 is ${bounds.top - bounds.bottom} tall`);
  assert.equal(textShapes('i').length, 2);
  assert.equal(textShapes('LIT').length, 3);
  assert.ok(Math.abs(boundsOf(textShapes('LIT', { align: 'left' })).left) < 1e-9);
  assert.ok(Math.abs(boundsOf(textShapes('LIT', { valign: 'bottom' })).bottom) < 1e-9);
  // (two lines: the second is under the first)
  const lines = boundsOf(textShapes('A\nA', { size: 1, lineHeight: 2, valign: 'baseline' }));
  assert.ok(lines.top > 0.5 && lines.bottom < -1.9 && lines.bottom > -2.1, JSON.stringify(lines));
  assert.throws(() => textShapes('   '), /nothing to draw/);
});

test('the camera puts a point where the engine draws it, and the picture is clear where nothing is', async () => {
  const eye = { kind: 'perspective' as const, position: [0, 0, 10] as [number, number, number], target: [0, 0, 0] as [number, number, number], up: [0, 1, 0] as [number, number, number], fov: 30, height: 4, near: 0.05, far: 500 };
  assert.deepEqual(projectPoint(eye, [0, 0, 0], { width: 160, height: 120 }), [80, 60]);
  assert.equal(projectPoint(eye, [0, 0, 11], { width: 160, height: 120 }), undefined);
  const [x, y] = projectPoint(eye, [1, 1, 0], { width: 160, height: 120 })!;
  assert.ok(x > 80 && y < 60, 'x goes right and y goes up');

  const places: [number, number, number][] = [[-2, 1, 0], [1.5, -1.2, 2], [0.5, 1.5, -6]];
  const colors = ['#ff0000', '#00ff00', '#0000ff'];
  const made = bare({ objects: places.map((position, i) => sphere({ radius: 0.3, position, material: unlit(colors[i]) })), camera: { position: [1, 2, 9], target: [0, 0.2, 0], fov: 32 } });
  const [red, green, blue, nothing] = await pixels(frame(made), 0, [...places.map(place => at(made, place)), [4, 4]]);
  near(red, [255, 0, 0, 255]);
  near(green, [0, 255, 0, 255]);
  near(blue, [0, 0, 255, 255]);
  assert.deepEqual(nothing, [0, 0, 0, 0]);
  // (over a film that has something there, that shows; a background of the scene's own is that colour, exactly)
  near(await pixel(frame(made, '#123456'), 0, 4, 4), [0x12, 0x34, 0x56, 255]);
  const backed = scene({ objects: [], background: '#804020' });
  near(await pixel(frame(backed), 0, 80, 60), [0x80, 0x40, 0x20, 255], 1);
  const info = await sceneInfo();
  assert.ok(info.renderer.length > 0 && Number(info.three) >= 170, JSON.stringify(info));
});

test('an orthographic camera measures: a unit is the same size wherever it is', async () => {
  // (the picture is 8 units tall and 120 pixels: a 2-unit box is 30 pixels, near or far)
  const made = bare({ objects: [box({ size: 2, position: [0, 0, 0], material: unlit('#ffffff') }), box({ size: 2, position: [3, -6, 0], material: unlit('#ff0000') })], camera: ABOVE });
  const [inside, outside, far, beyond] = await pixels(frame(made, '#000000'), 0, [[80 + 13, 60], [80 + 17, 60], [80 + 45 + 13, 60], [80 + 45 + 17, 60]]);
  near(inside, [255, 255, 255, 255]);
  near(outside, [0, 0, 0, 255]);
  near(far, [255, 0, 0, 255]);
  near(beyond, [0, 0, 0, 255]);
});

test('lights: a sun lights what is turned to it, a lamp what is near it, a spot what is in its cone', async () => {
  const ball = (lights: SceneOptions['lights']) => bare({ objects: [sphere({ radius: 1, material: matte({ color: '#ffffff' }) })], lights, camera: FRONT });
  const sunny = ball([sun({ direction: [1, 0, 0.3], intensity: Math.PI, shadow: false })]);
  const [lit, dark] = await pixels(frame(sunny), 0, [at(sunny, [0.8, 0, 0.6]), at(sunny, [-0.8, 0, 0.6])]);
  // (a white thing facing a sun of intensity π is white: three.js's lights are in its own physical units)
  assert.ok(lit[0] > 230 && lit[3] === 255, `the side to the sun is ${lit}`);
  near(dark, [0, 0, 0, 255], 4, 'the side away from it');
  // (a red sun, and the light of the room on top: every colour of every light adds up)
  const red = ball([sun({ direction: [0, 0, 1], color: '#ff0000', intensity: Math.PI, shadow: false }), ambient({ color: '#0000ff', intensity: Math.PI })]);
  const middle = await pixel(frame(red), 0, 80, 60);
  assert.ok(middle[0] > 200 && middle[1] < 10 && middle[2] > 200, `red light and blue light make ${middle}`);

  const ground = (lights: SceneOptions['lights']) => bare({ objects: [floor({ material: matte({ color: '#ffffff' }) })], lights, camera: ABOVE });
  const lamp = ground([point({ position: [-2, 1, 0], intensity: 6 })]);
  const [under, away] = await pixels(frame(lamp), 0, [at(lamp, [-2, 0, 0]), at(lamp, [3, 0, 0])]);
  assert.ok(under[0] > 200 && away[0] < under[0] / 4, `under the lamp ${under[0]}, five units away ${away[0]}`);
  const cone = ground([spot({ position: [0, 6, 0], target: [0, 0, 0], angle: 15, penumbra: 0, intensity: 150 })]);
  const [inCone, outOfCone] = await pixels(frame(cone), 0, [at(cone, [1, 0, 0]), at(cone, [2.5, 0, 0])]);
  assert.ok(inCone[0] > 200, `in the cone ${inCone}`);
  near(outOfCone, [0, 0, 0, 255], 2, 'out of it');
});

test('shadows fall where the light is kept off, and a floor can be nothing but its shadows', async () => {
  const lights = [sun({ direction: [1, 1, 0], intensity: Math.PI })];
  const objects = (ground: ReturnType<typeof floor>) => [box({ size: 1, position: [0, 0.5, 0], material: matte({ color: '#ffffff' }) }), ground];
  const shaded = bare({ objects: objects(floor({ material: matte({ color: '#ffffff' }) })), lights, camera: ABOVE });
  // (the sun is to the right and half way up: the box's shadow lies a box's length to its left)
  const where = [at(shaded, [-1, 0, 0]), at(shaded, [1, 0, 0]), at(shaded, [-1, 0, 1.5])];
  const [shadow, light, beside] = await pixels(frame(shaded), 0, where);
  near(shadow, [0, 0, 0, 255], 3, 'in the shadow');
  assert.ok(light[0] > 150 && Math.abs(light[0] - beside[0]) < 3, `in the light ${light}, beside the shadow ${beside}`);
  const none = bare({ objects: objects(floor({ material: matte({ color: '#ffffff' }) })), lights, camera: ABOVE, shadows: false });
  near(await pixel(frame(none), 0, ...where[0]), light, 3, 'with shadows off');

  const catcher = bare({ objects: objects(floor({ shadow: 0.5 })), lights, camera: ABOVE });
  const [caught, clear] = await pixels(frame(catcher), 0, where);
  near(caught, [0, 0, 0, 128], 4, 'the shadow alone');
  assert.deepEqual(clear, [0, 0, 0, 0]);
  // (which is what lets a scene stand on a layer beneath it: the shadow darkens the film's own background)
  const [onFilm, offFilm] = await pixels(frame(catcher, '#ffffff'), 0, where);
  near(onFilm, [127, 127, 127, 255], 5);
  near(offFilm, [255, 255, 255, 255]);
});

test('everything can move, frames can be drawn in any order, and what is in a group goes with it', async () => {
  const moving = bare({
    objects: [
      box({ size: 1, position: time => [-3 + time * 3, 0, 0], material: { kind: 'unlit', color: time => (time < 1 ? '#ff0000' : '#00ff00') } }),
      group3d([sphere({ radius: 0.5, position: [0, 2, 0], material: unlit('#ffffff'), opacity: 0.5 }), sphere({ radius: 0.5, position: [2, 2, 0], material: unlit('#ffffff'), visible: time => time < 1 })], { opacity: time => (time < 1 ? 1 : 0.5), position: time => [0, time < 1 ? 0 : -4, 0] })
    ],
    camera: { ...FRONT, fov: time => (time < 1.5 ? 30 : 60) }
  });
  const film = frame(moving, '#000000');
  const [boxAt0, leftAt0, half, shown] = await pixels(film, 0, [at(moving, [-3, 0, 0]), at(moving, [0, 0, 0]), at(moving, [0, 2, 0]), at(moving, [2, 2, 0])]);
  near(boxAt0, [255, 0, 0, 255]);
  near(leftAt0, [0, 0, 0, 255]);
  near(half, [128, 128, 128, 255], 3, 'a half-clear ball');
  near(shown, [255, 255, 255, 255]);
  const [boxAt1, wasAt, quarter, hidden] = await pixels(film, 1, [at(moving, [0, 0, 0]), at(moving, [-3, 0, 0]), at(moving, [0, -2, 0]), at(moving, [2, -2, 0])]);
  near(boxAt1, [0, 255, 0, 255]);
  near(wasAt, [0, 0, 0, 255]);
  near(quarter, [64, 64, 64, 255], 3, 'half-clear in a half-clear group');
  near(hidden, [0, 0, 0, 255]);
  // (a longer lens at the end: project() follows the camera through time)
  assert.ok(at(moving, [3, 0, 0], 1.6)[0] < at(moving, [3, 0, 0], 1)[0]);

  const [first, second, again, back] = await frames(film, [0, 1, 1, 0]);
  assert.equal(second, again);
  assert.equal(first, back, 'a frame drawn after a later one is the frame it was');
  assert.notEqual(first, second);
});

test('pictures lie on surfaces the right way up: a file, a Tenvideo source, and one that changes', async () => {
  // red in its top left, green top right, blue bottom left, white bottom right
  const quarters = (ctx: { fillStyle: unknown; fillRect(x: number, y: number, w: number, h: number): void }, turn = false) => {
    (turn ? ['#ffffff', '#0000ff', '#00ff00', '#ff0000'] : ['#ff0000', '#00ff00', '#0000ff', '#ffffff']).forEach((color, i) => { ctx.fillStyle = color; ctx.fillRect((i % 2) * 32, Math.floor(i / 2) * 32, 32, 32); });
  };
  const canvas = createCanvas(64, 64);
  quarters(canvas.getContext('2d'));
  const file = join(TMP, 'quarters.png');
  writeFileSync(file, await canvas.encode('png'));
  const drawn = paint((ctx, { time }) => quarters(ctx, time >= 1), { size: [64, 64] });
  const corners: [number, number, number][] = [[-1, 1, 0], [1, 1, 0], [-1, -1, 0], [1, -1, 0]];
  for (const [what, map] of [['a file', file], ['a source', drawn]] as const) {
    const made = bare({ objects: [plane({ size: 4, material: { kind: 'unlit', map } })], camera: FRONT });
    const seen = await pixels(frame(made), 0, corners.map(corner => at(made, corner)));
    near(seen[0], [255, 0, 0, 255], 2, `${what}, top left`);
    near(seen[1], [0, 255, 0, 255], 2, `${what}, top right`);
    near(seen[2], [0, 0, 255, 255], 2, `${what}, bottom left`);
    near(seen[3], [255, 255, 255, 255], 2, `${what}, bottom right`);
    if (map === drawn) near(await pixel(frame(made), 1, ...at(made, corners[0])), [255, 255, 255, 255], 2, 'a second later the source has changed');
  }
  // (seen from behind a sheet is its mirror image, and it is still there: a plane has two sides)
  const behind = bare({ objects: [plane({ size: 4, material: { kind: 'unlit', map: file } })], camera: { ...FRONT, position: [0, 0, -10] } });
  near(await pixel(frame(behind), 0, 80 - 20, 60 - 20), [0, 255, 0, 255], 2);
  // (a picture repeated: twice across is four quarters across)
  const tiled = bare({ objects: [plane({ size: 4, material: { kind: 'unlit', map: { file, repeat: [2, 2] } } })], camera: FRONT });
  near(await pixel(frame(tiled), 0, ...at(tiled, [-1.5, 1.5, 0])), [255, 0, 0, 255], 2);
  near(await pixel(frame(tiled), 0, ...at(tiled, [-0.5, 1.5, 0])), [0, 255, 0, 255], 2);
  near(await pixel(frame(tiled), 0, ...at(tiled, [0.5, 1.5, 0])), [255, 0, 0, 255], 2);
  await assert.rejects(pixel(frame(bare({ objects: [plane({ material: { map: join(TMP, 'none.png') } })] })), 0, 1, 1), /there is no picture at .*none\.png/);
});

test('surroundings light the scene and show in what is shiny: the studio, or a panorama from a file', async () => {
  const ball = (options: Partial<SceneOptions>) => scene({ objects: [sphere({ radius: 1, material: chrome() })], lights: [], tone: 'none', camera: FRONT, ...options });
  near(await pixel(frame(ball({ environment: false })), 0, 80, 60), [0, 0, 0, 255], 1, 'a mirror with nothing round it');
  const studio = await pixel(frame(ball({})), 0, 80, 50);
  assert.ok(studio[0] > 20 && studio[3] === 255, `a mirror in the studio shows it: ${studio}`);

  // a Radiance picture, 16 × 8, every pixel of it bright red (each: mantissas and a shared exponent)
  const hdr = join(TMP, 'red.hdr');
  writeFileSync(hdr, Buffer.concat([Buffer.from('#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 8 +X 16\n', 'latin1'), Buffer.from(Array.from({ length: 16 * 8 }, () => [200, 0, 0, 129]).flat())]));
  const red = await pixel(frame(ball({ environment: hdr, environmentIntensity: 1 })), 0, 80, 60);
  assert.ok(red[0] > 240 && red[1] < 8 && red[2] < 8, `a mirror in a red room is ${red}`);
  near(await pixel(frame(ball({ environment: hdr, environmentIntensity: 1, background: 'environment' })), 0, 4, 4), [255, 0, 0, 255], 4, 'and the room can be the background');
  assert.throws(() => scene({ objects: [], environment: false, background: 'environment' }), /needs an environment/);
  await assert.rejects(pixel(frame(scene({ objects: [], environment: 'room.jpg' })), 0, 1, 1), /must be 'studio', or an .hdr or .exr file/);
});

test('words and paths with depth are drawn as their shapes, holes and all', async () => {
  const letter = bare({ objects: [text3d('O', { size: 6, depth: 0.5, material: unlit('#ffaa00') })], camera: FRONT });
  const shape = boundsOf(textShapes('O', { size: 6 }));
  const [middle, stroke, outside] = await pixels(frame(letter), 0, [[80, 60], at(letter, [shape.right - 0.3, 0, 0.25]), at(letter, [shape.right + 0.5, 0, 0])]);
  assert.deepEqual(middle, [0, 0, 0, 0], 'the middle of an O is a hole');
  near(stroke, [255, 170, 0, 255]);
  assert.deepEqual(outside, [0, 0, 0, 0]);
  // (seen from the side it is as deep as it was asked to be)
  const side = bare({ objects: [extrude('M0 0 H10 V10 H0 Z', { size: 2, depth: 3, bevel: 0.2, material: unlit('#ffffff') })], camera: { kind: 'orthographic', position: [10, 0, 0], target: [0, 0, 0], height: 8 } });
  const [inDepth, pastDepth, inHeight, pastHeight] = await pixels(frame(side, '#000000'), 0, [[80 + 20, 60], [80 + 25, 60], [80, 60 - 13], [80, 60 - 17]]);
  near(inDepth, [255, 255, 255, 255]);
  near(pastDepth, [0, 0, 0, 255]);
  near(inHeight, [255, 255, 255, 255]);
  near(pastHeight, [0, 0, 0, 255]);
});

test('a model: read, fitted and stood on the ground, its animations played at the film\'s time, its materials replaced', async () => {
  const info = await modelInfo(FOX);
  assert.deepEqual(info.clips.map(clip => clip.name), ['Survey', 'Walk', 'Run']);
  assert.deepEqual(info.materials, ['fox_material']);
  assert.ok(info.size[2] > info.size[0] && info.size[2] > 100, `in its own units it is ${info.size}`);

  const green = { fox_material: { kind: 'unlit' as const, color: '#00ff00' } };
  const fox = (options: Parameters<typeof model>[1]) => bare({ objects: [model(FOX, { fit: 4, ground: true, rotation: [0, 90, 0], materials: green, ...options })], camera: { ...FRONT, target: [0, 2, 0], position: [0, 2, 12] } });
  const standing = fox({ animation: false });
  // (its longest side, nose to tail, is 4 units and turned across the picture; its feet are at 0)
  near(await pixel(frame(standing), 0, ...at(standing, [0, 1.3, 0])), [0, 255, 0, 255], 2, 'its body, in the material it was given');
  const seen = await extent(frame(standing), 0), tall = (4 * info.size[1]) / info.size[2];
  assert.ok(Math.abs(seen.left - at(standing, [-2, 1, 0])[0]) <= 4 && Math.abs(seen.right - at(standing, [2, 1, 0])[0]) <= 4, `across: ${JSON.stringify(seen)}`);
  assert.ok(Math.abs(seen.bottom - at(standing, [0, 0, 0])[1]) <= 4 && Math.abs(seen.top - at(standing, [0, tall, 0])[1]) <= 4, `up and down: ${JSON.stringify(seen)}, ${at(standing, [0, 0, 0])}, ${at(standing, [0, tall, 0])}`);
  assert.deepEqual(standing.models['Fox.glb'].clips.length, 3);

  const [still0, still1] = await frames(frame(standing), [0, 0.3]);
  assert.equal(still0, still1, 'with no animation it does not move');
  const [run0, run1, runLoop, runAgain] = await frames(frame(fox({ animation: 'Run' })), [0, 0.3, 0.3 + 1.1583333, 0.3]);
  assert.notEqual(run0, run1, 'running, it moves');
  assert.equal(run1, runAgain);
  assert.notEqual(run0, still0);
  // (its own time: held on one pose whatever the film's time is; and two clips mixed are neither)
  const [held0, held1] = await frames(frame(fox({ animation: { clip: 'Run', time: 0.3 } })), [0, 1]);
  assert.equal(held0, held1);
  assert.equal(held0, run1);
  const [mixed] = await frames(frame(fox({ animation: [{ clip: 'Run', time: 0.3, weight: 0.5 }, { clip: 'Survey', time: 1, weight: 0.5 }] })), [0]);
  assert.ok(mixed !== run1 && mixed !== still0);
  // (its own material is lit like anything else: in a dark room it is black, and it fades with its opacity)
  const own = bare({ objects: [model(FOX, { fit: 4, ground: true, rotation: [0, 90, 0], animation: false, opacity: 0.5 })], lights: [ambient({ intensity: 3 })], camera: { ...FRONT, target: [0, 2, 0], position: [0, 2, 12] } });
  const faded = await pixel(frame(own), 0, ...at(own, [0, 1.3, 0]));
  assert.ok(faded[3] > 100 && faded[3] < 160 && faded[0] > 150, `half clear, and orange: ${faded}`);

  await assert.rejects(pixel(frame(fox({ animation: 'Gallop' })), 0, 1, 1), /no animation called 'Gallop'. It has: 0 'Survey', 1 'Walk', 2 'Run'/);
  await assert.rejects(pixel(frame(fox({ materials: { fur: {} } })), 0, 1, 1), /no material or mesh called 'fur'. Its materials: fox_material/);
  await assert.rejects(pixel(frame(bare({ objects: [model(join(TMP, 'none.glb'))] })), 0, 1, 1), /there is no model at/);
  await assert.rejects(pixel(frame(bare({ objects: [model('thing.blend')] })), 0, 1, 1), /models of the kind 'blend' are not read/);
});

test('other kinds of model: OBJ and STL', async () => {
  // a square, two units a side, facing +z
  const obj = join(TMP, 'square.obj'), stl = join(TMP, 'square.stl');
  writeFileSync(obj, 'v -1 -1 0\nv 1 -1 0\nv 1 1 0\nv -1 1 0\nvn 0 0 1\nf 1//1 2//1 3//1\nf 1//1 3//1 4//1\n');
  const facet = (a: string, b: string, c: string) => `facet normal 0 0 1\nouter loop\nvertex ${a}\nvertex ${b}\nvertex ${c}\nendloop\nendfacet\n`;
  writeFileSync(stl, `solid square\n${facet('-1 -1 0', '1 -1 0', '1 1 0')}${facet('-1 -1 0', '1 1 0', '-1 1 0')}endsolid square\n`);
  for (const file of [obj, stl]) {
    const made = bare({ objects: [model(file)], lights: [ambient({ color: '#ffffff', intensity: 4 })], camera: FRONT });
    const [inside, outside] = await pixels(frame(made), 0, [at(made, [0.8, 0.8, 0]), at(made, [1.2, 0.8, 0])]);
    assert.ok(inside[3] === 255 && inside[0] > 150, `${file}: ${inside}`);
    assert.deepEqual(outside, [0, 0, 0, 0]);
  }
});

test("three.js of one's own: a module makes the object and is told its values each frame", async () => {
  const blob = new URL('./fixtures/blob.js', import.meta.url).pathname;
  const made = bare({ objects: [custom(blob, { position: [1, 0, 0], props: { color: (time: number) => (time < 1 ? '#ff00ff' : '#00ffff'), size: (time: number) => (time < 1 ? 1 : 2) } })], camera: FRONT });
  const [first, edge] = await pixels(frame(made), 0, [at(made, [1, 0, 0]), at(made, [2.5, 0, 0])]);
  near(first, [255, 0, 255, 255]);
  assert.deepEqual(edge, [0, 0, 0, 0]);
  const [later, grown] = await pixels(frame(made), 1, [at(made, [1, 0, 0]), at(made, [2.5, 0, 0])]);
  near(later, [0, 255, 255, 255]);
  near(grown, [0, 255, 255, 255]);
  writeFileSync(join(TMP, 'nothing.js'), 'export const other = 1;\n');
  await assert.rejects(pixel(frame(bare({ objects: [custom(join(TMP, 'nothing.js'))] })), 0, 1, 1), /must export a function/);
});

test('a scene is a layer like any other: sized, placed, faded, and drawn finer when asked', async () => {
  const made = bare({ size: [40, 40], objects: [], background: '#ff0000' });
  const film = composition({ size: SIZE, duration: 1, fps: 30, background: '#000000', layers: [layer(made, { anchor: [0, 0], position: [100, 20], opacity: 0.5 }), layer(solid('#0000ff', { size: [10, 10] }), { anchor: [0, 0], position: [0, 0] })] });
  const [inside, outside, other] = await pixels(film, 0, [[120, 40], [90, 40], [5, 5]]);
  near(inside, [128, 0, 0, 255], 2);
  near(outside, [0, 0, 0, 255]);
  near(other, [0, 0, 255, 255]);
  assert.deepEqual(made.project([0, 0, 0])!.map(Math.round), [20, 20]);
  assert.throws(() => bare({ objects: [] }).project([0, 0, 0]), /give the size/);
  // (an edge drawn four times as fine and scaled down is the same edge, in the same place)
  const edge = (resolution: number) => bare({ objects: [box({ size: 2, material: unlit('#ffffff') })], camera: ABOVE, resolution });
  const [coarse, fine] = [await pixels(frame(edge(1), '#000000'), 0, [[80, 60], [80 + 20, 60]]), await pixels(frame(edge(2), '#000000'), 0, [[80, 60], [80 + 20, 60]])];
  assert.deepEqual(coarse, fine);
  assert.throws(() => scene({ objects: [], resolution: 0 }), TenvideoError);
  assert.throws(() => scene({ objects: undefined as never }), /must be a list/);
  // (a camera going round: at a quarter turn, what was to its right is straight ahead)
  const orbiting = bare({ objects: [sphere({ position: [0, 0, 0], material: unlit('#ffffff') })], camera: orbit({ distance: 10, azimuth: time => time * 90, elevation: 0, fov: 30 }) });
  assert.deepEqual(at(orbiting, [1, 0, 0], 0), [80 + Math.round(60 / Math.tan((15 * Math.PI) / 180) / 10), 60]);
  assert.equal(at(orbiting, [1, 0, 0], 1)[0], 80, 'a quarter turn on, what was to the right is straight ahead');
});

test('the example film: every scene is a function with its values as options', async () => {
  const { chart, materialsScene, screenScene, threeDFilm, titleScene } = await import('../../../examples/3d.ts');
  const small = { log: silentLogger, scale: 0.1 };
  const count = (data: Uint8ClampedArray, is: (r: number, g: number, b: number) => boolean) => { let n = 0; for (let i = 0; i < data.length; i += 4) if (is(data[i], data[i + 1], data[i + 2])) n++; return n; };
  async function shot(source: Source, time: number): Promise<Uint8ClampedArray> {
    const renderer = await createRenderer(composition({ size: [1920, 1080], fps: 30, duration: 8, layers: [layer(source)] }), small);
    try { const surface = await renderer.frame(Math.round(time * 30)); return surface.ctx.getImageData(0, 0, surface.canvas.width, surface.canvas.height).data; } finally { await renderer.close(); }
  }
  // a row of balls of one's own: one, of plain green, on black
  const green = (r: number, g: number, b: number) => r < 30 && g > 225 && b < 30;
  const one = await shot(materialsScene({ samples: [{ name: 'One', material: { kind: 'unlit', color: '#00ff00' } }], backdrop: '#000000', title: '', caption: '' }), 3);
  assert.ok(count(one, green) > 60, `${count(one, green)} green pixels`);
  // a screen showing something else: a chart of magenta bars
  const magenta = (r: number, g: number, b: number) => r > 200 && g < 60 && b > 200;
  const screen = await shot(screenScene({ content: chart({ values: [1, 1, 1], colors: ['#ff00ff'] }) }), 4);
  assert.ok(count(screen, magenta) > 150, `${count(screen, magenta)} magenta pixels`);
  assert.equal(count(await shot(screenScene(), 4), magenta), 0);
  // another word, of another metal
  const [gold, other] = [digest(await shot(titleScene({ sparks: false }), 2)), digest(await shot(titleScene({ word: 'HELLO', sparks: false }), 2))];
  assert.notEqual(gold, other);

  const film = await createRenderer(threeDFilm({ music: false }), small);
  try {
    assert.ok(Math.abs(film.duration - 39.2) < 0.05, `the film is ${film.duration} s`);
    const seen = new Set<string>();
    for (const time of [2, 8, 14, 20, 28, 34, 38]) {
      const surface = await film.frame(Math.round(time * film.fps)), data = surface.ctx.getImageData(0, 0, surface.canvas.width, surface.canvas.height).data;
      assert.ok(count(data, (r, g, b) => r + g + b > 60) > 400, `the frame at ${time} s has a picture in it`);
      seen.add(digest(data));
    }
    assert.equal(seen.size, 7);
  } finally { await film.close(); }
});
