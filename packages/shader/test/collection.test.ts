// The newer ready-made shaders (library/generators.ts, effects.ts, transitions.ts): each compiles where it is
// used, draws what it should, follows its options, and leaves a picture alone when told to do nothing.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { composition, createRenderer, layer, paint, sequence, silentLogger, solid, type Effect, type LayerLike, type Transition } from '@tensorworks-net/tenvideo';
import {
  burlap, checkerboard, closeShaders, configureShaders, contourLines, crossZoom, cylinder, doorway, dotGrid, dreamyZoom, edgeDetect, emboss, filmBurn, filmBurnCut, fisheye,
  fractalNoise, gridlines, halftone, lensBlur, lightLeak, lightning, magnify, nightVision, pageCurl, paper, pixelDissolve, progressiveBlur, rain, rings, rippleWipe, roughenEdges,
  shine, snow, sphere, starburst, stripes, swirl, thermal, tiltShift, tvStatic, tvSwitchOff, waveWarp, zigzag
} from '../src/index.ts';

before(() => configureShaders({ keep: true }));
after(async () => { configureShaders({ keep: false }); await closeShaders(); });

const W = 96, H = 64;
async function picture(source: LayerLike, time = 0.5, size: [number, number] = [W, H], duration = 2): Promise<Uint8ClampedArray> {
  const renderer = await createRenderer(composition({ size, duration, fps: 30, layers: [source] }), { log: silentLogger });
  try { return (await renderer.frame(Math.round(time * 30))).ctx.getImageData(0, 0, size[0], size[1]).data; } finally { await renderer.close(); }
}
const colours = (data: Uint8ClampedArray) => { const seen = new Set<number>(); for (let i = 0; i < data.length; i += 4) seen.add(data[i + 3] * 16777216 + ((data[i] << 16) | (data[i + 1] << 8) | data[i + 2])); return seen.size; };
const apart = (a: Uint8ClampedArray, b: Uint8ClampedArray) => { let sum = 0; for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]); return sum / a.length; };
const at = (data: Uint8ClampedArray, x: number, y: number, width = W) => [...data.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)];
const alphas = (data: Uint8ClampedArray) => { let low = 255, high = 0; for (let i = 3; i < data.length; i += 4) { low = Math.min(low, data[i]); high = Math.max(high, data[i]); } return { low, high }; };
// how far a picture is from itself moved by (dx, dy) pixels, on average over the middle of it
function shifted(data: Uint8ClampedArray, dx: number, dy: number, width = W, height = H): number {
  let sum = 0, count = 0;
  for (let y = 12; y < height - 12; y++) for (let x = 12; x < width - 12; x++) for (let c = 0; c < 4; c++) { sum += Math.abs(data[(y * width + x) * 4 + c] - data[((y + dy) * width + x + dx) * 4 + c]); count++; }
  return (sum / count) * 4;
}

// a picture with edges, colours and a transparent border to try effects on
const card = () => paint(ctx => {
  ctx.fillStyle = '#2255cc'; ctx.fillRect(16, 12, 64, 40);
  ctx.fillStyle = '#ffcc00'; ctx.fillRect(28, 22, 18, 18);
  ctx.fillStyle = '#ffffff'; ctx.fillRect(52, 20, 20, 6);
}, { size: [W, H] });
const on = (effect: Effect, source = card()) => layer(source, { effects: [effect] });

test('the pictures draw, change over time, and come out the same twice', async () => {
  const moving = {
    lightLeak: () => lightLeak({ resolution: 1 }), fractalNoise: () => fractalNoise({ resolution: 1 }), lightning: () => lightning({ rate: 4 }), rain: () => rain({ density: 3 }),
    snow: () => snow({ density: 4 }), filmBurn: () => filmBurn({ resolution: 1, reach: 0.8 }), tvStatic: () => tvStatic(), starburst: () => starburst({ speed: 30 }), rings: () => rings({ phase: time => time * 20 })
  };
  for (const [name, make] of Object.entries(moving)) {
    const first = await picture(make(), 0.6);
    assert.ok(colours(first) > 8, `${name} draws more than a flat colour (${colours(first)} colours)`);
    assert.equal(apart(first, await picture(make(), 0.6)), 0, `${name} is the same when drawn again`);
    assert.ok(apart(first, await picture(make(), 1.3)) > 0.2, `${name} changes`);
  }
  for (const [name, still] of Object.entries({ checkerboard: checkerboard({ cell: 16 }), stripes: stripes(), dotGrid: dotGrid({ cell: 16 }), gridlines: gridlines({ cell: 16, thickness: 0.15 }), zigzag: zigzag(), paper: paper(), burlap: burlap() }))
    assert.ok(colours(await picture(still)) >= 2, `${name} draws`);
});

test('seeds and options reach the pictures', async () => {
  assert.ok(apart(await picture(lightLeak({ seed: 1, resolution: 1 })), await picture(lightLeak({ seed: 2, resolution: 1 }))) > 2, 'another seed is another leak');
  // a leak at the very start or end of its course is nothing; in the middle it is light
  assert.equal(alphas(await picture(lightLeak({ progress: 0, resolution: 1 }))).high, 0);
  assert.ok(alphas(await picture(lightLeak({ progress: 0.5, resolution: 1 }))).high > 100);
  // the overlays are clear between what they draw
  for (const [name, overlay] of Object.entries({ rain: rain(), snow: snow(), lightning: lightning({ glow: 3 }), filmBurn: filmBurn({ progress: 0.5 }) })) {
    const { low, high } = alphas(await picture(overlay));
    assert.ok(low <= 2 && high > 80, `${name} is clear in places and drawn in others (${low} to ${high})`);
  }
  // fractal noise in red and green only
  const warm = await picture(fractalNoise({ colors: ['#ff0000', '#00ff00'], resolution: 1 }));
  let blue = 0;
  for (let i = 2; i < warm.length; i += 4) blue = Math.max(blue, warm[i]);
  assert.ok(blue <= 2, `no blue (found ${blue})`);
  // a checkerboard of 16-unit squares, from the middle of the box
  const board = await picture(checkerboard({ cell: 16, color: '#fff', background: '#000' }));
  assert.deepEqual([at(board, 8 + 4, 8)[0], at(board, 8 + 20, 8)[0], at(board, 8 + 36, 8)[0]], [at(board, 8 + 4, 8)[0], 255 - at(board, 8 + 4, 8)[0], at(board, 8 + 4, 8)[0]]);
});

test('angles turn clockwise, as everywhere in Tenvideo', async () => {
  // turned clockwise by atan(3/4), a pattern repeats along (8, 6) on the screen, which counts y downwards; turned
  // the other way it would repeat along (8, -6)
  const angle = (Math.atan2(3, 4) * 180) / Math.PI;
  for (const [name, make] of Object.entries({ stripes: () => stripes({ cell: 10, angle, background: '#000' }), halftone: () => on(halftone({ size: 10, angle, ink: '#000' }), solid('#808080')) })) {
    const data = await picture(make());
    assert.ok(shifted(data, 8, 6) < 4 && shifted(data, 8, -6) > 20, `${name}: ${shifted(data, 8, 6).toFixed(1)} along the turn, ${shifted(data, 8, -6).toFixed(1)} across it`);
  }
});

test('each effect changes the picture, and does nothing when told to do nothing', async () => {
  const plain = await picture(layer(card()));
  const strong: Record<string, Effect> = {
    lensBlur: lensBlur({ radius: 4 }), 'lensBlur, hexagonal': lensBlur({ radius: 4, blades: 6 }), tiltShift: tiltShift({ radius: 6, focus: 4, falloff: 10 }), progressiveBlur: progressiveBlur({ radius: 6 }),
    waveWarp: waveWarp({ amplitude: 6, wavelength: 30 }), fisheye: fisheye({ amount: 0.6 }), sphere: sphere(), cylinder: cylinder({ spin: 40 }), magnify: magnify({ radius: 20, center: [0.4, 0.5] }),
    emboss: emboss(), edgeDetect: edgeDetect(), contourLines: contourLines({ smoothing: 1 }), thermal: thermal(), nightVision: nightVision(), shine: shine({ progress: 0.5 }),
    roughenEdges: roughenEdges({ amount: 4, scale: 12 }), tvSwitchOff: tvSwitchOff({ progress: 0.3 })
  };
  for (const [name, effect] of Object.entries(strong)) assert.ok(apart(plain, await picture(on(effect))) > 1, `${name} changes the picture`);
  const none: Record<string, Effect> = {
    lensBlur: lensBlur({ radius: 0 }), tiltShift: tiltShift({ radius: 0, saturation: 1 }), progressiveBlur: progressiveBlur({ radius: 0 }), waveWarp: waveWarp({ amplitude: 0 }),
    fisheye: fisheye({ amount: 0 }), magnify: magnify({ zoom: 1, border: 0, shadow: 0 }), shine: shine({ progress: 2 }), tvSwitchOff: tvSwitchOff({ progress: 0 }), 'tvSwitchOff by itself': tvSwitchOff()
  };
  for (const [name, effect] of Object.entries(none)) {
    const same = await picture(on(effect));
    let worst = 0;
    for (let i = 0; i < plain.length; i++) worst = Math.max(worst, Math.abs(plain[i] - same[i]));
    assert.ok(worst <= 2, `${name}, doing nothing, leaves the picture as it was (off by up to ${worst})`);
  }
});

test('effects do what they say', async () => {
  // a bright point through a lens out of focus opens into a disc, brighter with highlights than without
  const point = () => paint(ctx => { ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H); ctx.fillStyle = '#fff'; ctx.fillRect(47, 31, 2, 2); }, { size: [W, H] });
  const bokeh = await picture(on(lensBlur({ radius: 8 }), point())), dull = await picture(on(lensBlur({ radius: 8, highlights: 0 }), point()));
  assert.ok(at(bokeh, 48 + 5, 32)[0] > at(dull, 48 + 5, 32)[0] + 20, 'highlights bloom');
  assert.ok(at(bokeh, 48 + 5, 32)[0] > 30 && at(bokeh, 48 + 12, 32)[0] < 3, 'into a disc of the radius');
  // the corners of a sphere are clear; its middle is the picture
  const ball = await picture(on(sphere({ light: 0 }), solid('#3366ff')));
  assert.equal(at(ball, 1, 1)[3], 0);
  assert.ok(at(ball, 48, 32)[2] > 200);
  // a heat camera shows white as its hottest colour and black as its coldest
  near3(at(await picture(on(thermal({ grain: 0, contrast: 1, colors: ['#0000ff', '#ff0000'] }), solid('#fff'))), 48, 32), [255, 0, 0]);
  // edges are drawn where the picture changes, and nothing where it is flat
  const edges = await picture(on(edgeDetect({ color: '#fff' })));
  assert.equal(at(edges, 60, 45)[3], 0, 'flat');
  assert.ok(at(edges, 16, 30)[3] > 150, 'an edge');
  // the shine lies only on the layer
  const shone = await picture(on(shine({ progress: 0.5, width: 200 })));
  assert.equal(at(shone, 4, 4)[3], 0);
  assert.ok(at(shone, 40, 46)[0] > at(await picture(layer(card())), 40, 46)[0] + 30);
});
function near3(actual: number[], expected: number[], tolerance = 3) { assert.ok(expected.every((value, i) => Math.abs(actual[i] - value) <= tolerance), `expected about [${expected}], got [${actual}]`); }

test('each transition starts as the first clip, ends as the second, and is neither in between', async () => {
  const one = () => layer(paint(ctx => { ctx.fillStyle = '#c33'; ctx.fillRect(0, 0, W, H); ctx.fillStyle = '#fff'; ctx.fillRect(10, 10, 30, 20); }, { size: [W, H] }), { duration: 1 });
  const two = () => layer(paint(ctx => { ctx.fillStyle = '#36c'; ctx.fillRect(0, 0, W, H); ctx.fillStyle = '#000'; ctx.fillRect(50, 30, 36, 24); }, { size: [W, H] }), { duration: 1 });
  const first = await picture(one(), 0), second = await picture(two(), 0);
  const all: Record<string, () => Transition> = {
    pageCurl: () => pageCurl({ duration: 0.6 }), pixelDissolve: () => pixelDissolve({ duration: 0.6 }), crossZoom: () => crossZoom({ duration: 0.6 }), dreamyZoom: () => dreamyZoom({ duration: 0.6 }),
    rippleWipe: () => rippleWipe({ duration: 0.6 }), filmBurnCut: () => filmBurnCut({ duration: 0.6 }), swirl: () => swirl({ duration: 0.6 }), doorway: () => doorway({ duration: 0.6 })
  };
  for (const [name, make] of Object.entries(all)) {
    const film = () => sequence([one(), make(), two()], { size: [W, H] });
    assert.ok(apart(first, await picture(film(), 0.4)) < 1.5, `${name} begins as the first clip`);
    assert.ok(apart(second, await picture(film(), 1 - 1 / 30)) < 8, `${name} is nearly the second clip at its last frame`);
    const middle = await picture(film(), 0.7);
    assert.ok(apart(first, middle) > 5 && apart(second, middle) > 5, `${name} is something of its own in the middle`);
  }
});
