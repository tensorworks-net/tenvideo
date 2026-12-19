// What a frame is made of: motion blur across a shutter, supersampling, linear light, and the 16 bits that come of them
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  conicGradient, linearGradient, radialGradient, blendFloats, composition, createRenderer, crossfade, FrameSum, fromFloats, layer, LINEAR, motionBlur, paint, probe, prores, rect, render, sequence, silentLogger, solid, toFloats,
  type OutputFormat, type Source
} from '../src/index.ts';
import { near, noFfmpeg, pixel, pixels } from './helpers.ts';

// sRGB's number for a share of white's light
const srgb = (light: number) => Math.round((light <= 0.0031308 ? light * 12.92 : 1.055 * light ** (1 / 2.4) - 0.055) * 255);

// black and white stripes half a unit wide: two to a pixel at scale 1
const stripes = (size: [number, number]) => paint((ctx, { size: { width, height } }) => {
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#fff';
  for (let x = 0; x < width; x += 1) ctx.fillRect(x, 0, 0.5, height);
}, { size });

// a white bar crossing a black frame, 600 units a second
const crossing = () => composition({
  size: [200, 40], fps: 30, duration: 1,
  layers: [solid('#000'), layer(rect({ size: [40, 40], fill: '#fff' }), { anchor: [0, 0], position: t => [t * 600, 0] })]
});

test('8-bit pictures go to linear light and back unchanged', () => {
  const bytes = new Uint8Array(256 * 4), sum = new FrameSum(256, 1);
  for (let i = 0; i < 256; i++) bytes.set([i, 255 - i, (i * 7) % 256, 255], i * 4);
  sum.add(bytes);
  const out = new Uint8Array(256 * 4), wide = new Uint16Array(256 * 4);
  sum.bytes(out, false);
  sum.words(wide, true);
  assert.deepEqual([...out], [...bytes]);
  for (let i = 0; i < wide.length; i++) assert.ok(Math.abs(wide[i] - bytes[i] * 257) <= 2, `16-bit ${wide[i]} for ${bytes[i]}`);
  const floats = new Float32Array(256 * 4), back = new Uint8ClampedArray(256 * 4);
  toFloats(floats, bytes);
  fromFloats(back, floats);
  assert.deepEqual([...back], [...bytes]);
});

test('supersampling averages the pixels it draws as light', async () => {
  const film = composition({ size: [8, 4], duration: 1, layers: [stripes([8, 4])] });
  // (half the pixels white: half the light, which sRGB writes as 188, not 128)
  near(await pixel(film, 0, 3, 2, { supersample: 2 }), [srgb(0.5), srgb(0.5), srgb(0.5), 255], 1);
  near(await pixel(film, 0, 3, 2, { supersample: 4 }), [srgb(0.5), srgb(0.5), srgb(0.5), 255], 1);
  const renderer = await createRenderer(film, { log: silentLogger, supersample: 2 });
  assert.equal(renderer.width, 8);
  assert.equal(renderer.supersample, 2);
  assert.equal(renderer.deep, true);
  await renderer.close();
  await assert.rejects(createRenderer(film, { log: silentLogger, supersample: 1.5 }), /whole number from 1 to 4/);
});

test('sources are prepared and drawn at the supersampled density', async () => {
  let prepared = 0, drawn = 0;
  const probeSource: Source = { kind: 'probe', size: { width: 10, height: 10 }, prepare: context => { prepared = context.scale; }, draw: (_ctx, frame) => { drawn = frame.density; } };
  await pixel(composition({ size: [10, 10], duration: 1, layers: [probeSource] }), 0, 1, 1, { scale: 2, supersample: 3 });
  assert.equal(prepared, 6);
  assert.equal(drawn, 6);
});

test('motion blur smears what moves across the shutter, and leaves what is still alone', async () => {
  const film = crossing();
  // at 0.1 s the bar's left edge is at x = 60; in a frame (1/30 s) it moves 20 units, 10 while the shutter is open
  const [sharpEdge] = await pixels(film, 0.1, [[62, 20]]);
  near(sharpEdge, [255, 255, 255, 255]);
  const [behind, edge, inside, ahead] = await pixels(film, 0.1, [[55, 20], [64, 20], [85, 20], [108, 20]], { motionBlur: { samples: 16 } });
  near(behind, [0, 0, 0, 255]);                    // the shutter opens at the frame's time: nothing of the frame before
  assert.ok(edge[0] > 20 && edge[0] < 250, `the edge the bar is leaving is part bar, part black: ${edge[0]}`);
  near(inside, [255, 255, 255, 255]);
  assert.ok(ahead[0] > 20 && ahead[0] < 250, `the edge it is arriving at too: ${ahead[0]}`);
  // (the pixel from 65 to 66 is under the bar until its edge, on its way from 60 to 70, has passed: 55% of the
  // time the shutter is open, and so it gets 55% of the light)
  const [part] = await pixels(film, 0.1, [[65, 20]], { motionBlur: { samples: 100 } });
  near(part, [srgb(0.55), srgb(0.55), srgb(0.55), 255], 3);
  // a wider shutter smears further
  const [wide] = await pixels(film, 0.1, [[114, 20]], { motionBlur: { samples: 16, shutter: 360 } });
  assert.ok(wide[0] > 20, `360° reaches ${wide[0]}`);
  await assert.rejects(createRenderer(film, { log: silentLogger, motionBlur: { samples: 0 } }), /whole number from 2 to 256/);
});

test('static and moving scenes sample the entire exposure', async () => {
  let draws = 0;
  const counted = paint((ctx, { size }) => { draws++; ctx.fillStyle = '#336699'; ctx.fillRect(0, 0, size.width, size.height); }, { size: [16, 16] });
  const film = composition({ size: [16, 16], fps: 30, duration: 1, layers: [counted] });
  near(await pixel(film, 0.5, 8, 8, { motionBlur: { samples: 12 } }), [0x33, 0x66, 0x99, 255], 0);
  assert.equal(draws, 12);
  draws = 0;
  const moving = composition({ size: [16, 16], fps: 30, duration: 1, layers: [layer(counted, { position: t => [8 + t * 30, 8] })] });
  await pixel(moving, 0.5, 8, 8, { motionBlur: { samples: 12 } });
  assert.equal(draws, 12);
});

test('what happens late in the shutter is in the frame, though its first moments are alike', async () => {
  // white from 0.6 of the way through a full shutter of ten moments: moments 0 to 5 are black, 6 to 9 white
  let draws = 0;
  const flash = paint((ctx, { size, time }) => { draws++; ctx.fillStyle = time >= 0.5 + 0.6 / 30 ? '#ffffff' : '#000000'; ctx.fillRect(0, 0, size.width, size.height); }, { size: [16, 16] });
  const film = composition({ size: [16, 16], fps: 30, duration: 1, layers: [flash] });
  const mixed = await pixel(film, 0.5, 8, 8, { motionBlur: { samples: 10, shutter: 360 } });
  assert.equal(draws, 10);
  near(mixed, [srgb(0.4), srgb(0.4), srgb(0.4), 255], 1);
});

test('motion blur keeps a cut clean and stays inside the composition', async () => {
  const film = composition({ size: [16, 16], fps: 30, duration: 1, layers: [sequence([layer(solid('#ff0000'), { duration: 0.5 }), layer(solid('#0000ff'), { duration: 0.5 })])] });
  const options = { motionBlur: { samples: 8, shutter: 360 } };
  near(await pixel(film, 14 / 30, 8, 8, options), [255, 0, 0, 255], 0);   // the last frame before the cut
  near(await pixel(film, 15 / 30, 8, 8, options), [0, 0, 255, 255], 0);   // the first after it
  near(await pixel(film, 29 / 30, 8, 8, options), [0, 0, 255, 255], 0);   // the last frame does not fade into nothing
});

test('linear light: a layer at half opacity lets half the light through', async () => {
  const layers = [solid('#000'), layer(solid('#fff'), { opacity: 0.5 })];
  near(await pixel(composition({ size: [8, 8], duration: 1, layers }), 0, 4, 4), [128, 128, 128, 255], 1);
  near(await pixel(composition({ size: [8, 8], duration: 1, layers, linear: true }), 0, 4, 4), [srgb(0.5), srgb(0.5), srgb(0.5), 255], 1);
  // the render can say so for a composition that does not, and a composition's own word wins
  near(await pixel(composition({ size: [8, 8], duration: 1, layers }), 0, 4, 4, { linear: true }), [srgb(0.5), srgb(0.5), srgb(0.5), 255], 1);
  near(await pixel(composition({ size: [8, 8], duration: 1, layers, linear: false }), 0, 4, 4, { linear: true }), [128, 128, 128, 255], 1);
});

test('linear light: groups inside take it from the composition, blend modes work in floats, what is beneath is kept', async () => {
  const inner = composition({ size: [8, 8], layers: [solid('#000'), layer(solid('#fff'), { opacity: 0.5 })] });
  // (a composition placed in a linear one blends its own layers that way too, and is cut to its own box)
  const film = composition({ size: [16, 8], duration: 1, linear: true, background: '#204060', layers: [layer(inner, { anchor: [0, 0], position: [0, 0] })] });
  const [left, right] = await pixels(film, 0, [[4, 4], [12, 4]]);
  near(left, [srgb(0.5), srgb(0.5), srgb(0.5), 255], 1);
  near(right, [0x20, 0x40, 0x60, 255], 0);
  const gray = (value: number) => `rgb(${value}, ${value}, ${value})`;
  const blended = (blend: 'add' | 'multiply' | 'screen' | 'destination-out', opacity = 1) =>
    pixel(composition({ size: [8, 8], duration: 1, linear: true, layers: [solid(gray(srgb(0.25))), layer(solid(gray(srgb(0.5))), { blend, opacity })] }), 0, 4, 4);
  near(await blended('add'), [srgb(0.75), srgb(0.75), srgb(0.75), 255], 1);
  near(await blended('multiply'), [srgb(0.125), srgb(0.125), srgb(0.125), 255], 1);
  near(await blended('screen'), [srgb(0.625), srgb(0.625), srgb(0.625), 255], 1);
  assert.equal((await blended('destination-out', 0.5))[3], 128);
});

test('linear light: a crossfade is half of each as light, and motion blur of a layer is averaged as light', async () => {
  const clips = () => sequence([layer(solid('#000'), { duration: 1 }), crossfade({ duration: 1 }), layer(solid('#fff'), { duration: 1 })]);
  near(await pixel(composition({ size: [8, 8], fps: 10, layers: [clips()] }), 0.5, 4, 4), [128, 128, 128, 255], 2);
  near(await pixel(composition({ size: [8, 8], fps: 10, layers: [clips()], linear: true }), 0.5, 4, 4), [srgb(0.5), srgb(0.5), srgb(0.5), 255], 2);
  const moving = (linear: boolean) => composition({
    size: [200, 40], fps: 30, duration: 1, linear,
    layers: [motionBlur(composition({ size: [200, 40], layers: [solid('#000'), layer(rect({ size: [40, 40], fill: '#fff' }), { anchor: [0, 0], position: t => [t * 600, 0] })] }), { samples: 100, shutter: 180, phase: 0 })]
  });
  // (as in the test of the render's own blur: 55% of the bar; as numbers that is 140, as light 196)
  near(await pixel(moving(false), 0.1, 65, 20), [140, 140, 140, 255], 4);
  near(await pixel(moving(true), 0.1, 65, 20), [srgb(0.55), srgb(0.55), srgb(0.55), 255], 4);
});

test('blendFloats: opacity is applied in floats, with every tone the layer has', () => {
  const below = new Float32Array(4 * 256), data = new Uint8Array(4 * 256);
  for (let i = 0; i < 256; i++) data.set([i, i, i, 255], i * 4);
  blendFloats(below, data, 0.1, 'normal');
  // (a tenth of each of 256 tones is 256 different amounts of light; drawn at a tenth in 8 bits there would be 26)
  assert.equal(new Set(Array.from({ length: 256 }, (_, i) => below[i * 4])).size, 256);
  assert.ok(Math.abs(below[255 * 4] - 0.1) < 1e-6 && Math.abs(below[255 * 4 + 3] - 0.1) < 1e-6);
  assert.ok(Math.abs(below[128 * 4] - LINEAR[128] * 0.1) < 1e-6);
});

test('deep frames reach an encoder that takes them as 16 bits, and one that does not as 8', async () => {
  const seen: { depth?: number; bytes: number; values: Set<number> }[] = [];
  const capture = (name: string, depth: 8 | 16): OutputFormat => ({
    name, extension: `.${name}`, alpha: false, even: false, description: 'kept in memory', depth,
    open(path, context) {
      const entry = { depth: context.depth, bytes: 0, values: new Set<number>() };
      seen.push(entry);
      return {
        path,
        async write(buffer) {
          entry.bytes = buffer.length;
          const numbers = context.depth === 16 ? new Uint16Array(buffer.buffer, buffer.byteOffset, buffer.length / 2) : buffer;
          for (let i = 0; i < numbers.length; i += 4) entry.values.add(numbers[i]);
        },
        async finish() {}, abort() {}
      };
    }
  });
  const dir = mkdtempSync(join(tmpdir(), 'tenvideo-deep-'));
  try {
    const film = crossing(), formats = [capture('wide', 16), capture('narrow', 8)];
    await render(film, { formats, out: dir, log: silentLogger, verify: false, frameRange: [3, 3], motionBlur: { samples: 64 } });
    const [wide, narrow] = seen;
    assert.equal(wide.depth, 16);
    assert.equal(wide.bytes, 200 * 40 * 8);
    assert.equal(narrow.depth, 8);
    assert.equal(narrow.bytes, 200 * 40 * 4);
    // (an average of 64 pictures has tones between the 8-bit ones: numbers that are not a byte written twice)
    assert.ok([...wide.values].some(value => value % 257 !== 0), 'the 16-bit frame has more than 8 bits in it');
    // a render with nothing deep about it gives 8 bits to both
    seen.length = 0;
    await render(film, { formats, out: dir, log: silentLogger, verify: false, frameRange: [3, 3] });
    assert.deepEqual(seen.map(entry => entry.depth), [8, 8]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('deep frames from several threads are the frames from one', { skip: noFfmpeg }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tenvideo-deep-'));
  const module = fileURLToPath(new URL('./fixtures/busy.ts', import.meta.url));
  const hashed = async (concurrency: number) => {
    const seen: string[] = [];
    const format: OutputFormat = {
      name: 'hashes', extension: '.hash', alpha: false, even: false, description: 'frame hashes', depth: 16,
      open: (path, context) => ({ path, async write(buffer) { assert.equal(context.depth, 16); seen.push(createHash('sha1').update(buffer).digest('hex')); }, async finish() {}, abort() {} })
    };
    const result = await render({ module, options: { seconds: 0.5 } }, { log: silentLogger, verify: false, cacheDir: join(dir, 'cache'), out: join(dir, 'x.hash'), formats: [format], concurrency, motionBlur: { samples: 4 }, supersample: 2, linear: true });
    return { seen, workers: result.workers };
  };
  try {
    const one = await hashed(1), three = await hashed(3);
    assert.equal(three.workers, 3);
    assert.equal(one.seen.length, 15);
    assert.deepEqual(three.seen, one.seen);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a deep render encodes to ProRes, in more than 8 bits', { skip: noFfmpeg }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tenvideo-deep-'));
  try {
    const out = join(dir, 'one.mov');
    const result = await render(crossing(), { out, formats: [prores()], log: silentLogger, frameRange: [0, 5], motionBlur: true, supersample: 2 });
    assert.deepEqual(result.problems, []);
    assert.ok(existsSync(out));
    assert.match(probe(out).video?.pixelFormat ?? '', /^yuv444p1[02]le$/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a flash inside the shutter survives matching first, second and final samples', async () => {
  const flash = paint((ctx, { time }) => {
    ctx.fillStyle = time >= 1 / 240 && time < 1 / 80 ? 'white' : 'black';
    ctx.fillRect(0, 0, 16, 16);
  }, { size: [16, 16] });
  const film = composition({ size: [16, 16], fps: 30, duration: 1, layers: [flash] });
  for (const samples of [4, 8, 16]) {
    near(await pixel(film, 0, 8, 8, { motionBlur: { samples } }), [188, 188, 188, 255], 1);
  }
});

test('deep gradient backgrounds retain fractional sRGB codes through compositing', async () => {
  const ramp = linearGradient(['#101010', '#202020'], { angle: 90 });
  const size: [number, number] = [1024, 8];
  for (const linear of [false, true]) {
    const overlay = layer(rect({ size: [20, 8], fill: '#fff' }), { position: [10, 4] });
    const film = composition({ size, duration: 1, linear, background: linear ? ramp : undefined,
      layers: linear ? [overlay] : [solid(ramp), overlay] });
    const r = await createRenderer(film, { supersample: 2, log: silentLogger });
    try {
      const data = (await r.pixels(0, ['opaque16'])).opaque16!;
      const words = new Uint16Array(data.buffer, data.byteOffset, data.length / 2);
      assert.equal(words[0], 65535);
      for (let x = 21; x < size[0]; x++) {
        const expected = (16 + 16 * (x + 0.5) / size[0]) * 257;
        assert.ok(Math.abs(words[x * 4] - expected) < 4, 'gradient quantized at x=' + x);
      }
    } finally { await r.close(); }
  }
});

test('deep gradient geometry matches canvas for all three types and preserves transparent stops', async () => {
  const stops = ['#104060', '#e08020', '#0070ff'];
  for (const background of [linearGradient(stops, { angle: 32 }), radialGradient(stops, { center: [0.3, 0.8] }),
    conicGradient(stops, { angle: 43 }), linearGradient(['transparent', '#fff'])]) {
    const film = composition({ size: [100, 60], duration: 1, background, layers: [] });
    const points = [[8, 12], [24, 26], [50, 12], [90, 44]] as const;
    const native = await pixels(film, 0, points);
    const deep = await pixels(film, 0, points, { linear: true });
    deep.forEach((sample, i) => near(sample, native[i], 3, background.type));
  }
});

test('unpremultiplication keeps fractional colors until output quantization', () => {
  const values = new Float32Array(4);
  toFloats(values, new Uint8Array([64, 0, 0, 128]));
  const expected = ((0.5 + 0.055) / 1.055) ** 2.4 * 128 / 255;
  assert.ok(Math.abs(values[0] - expected) < 1e-7);
});

test('render profiles set sampling and codec defaults and accept explicit overrides', { skip: noFfmpeg }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tenvideo-profiles-'));
  try {
    let density = 0;
    const film = composition({ size: [128, 72], duration: 1, layers: [paint((ctx, frame) => {
      density = frame.density;
      ctx.fillRect(0, 0, 128, 72);
    }, { size: [128, 72] })] });
    const options = { log: silentLogger, frameRange: [0, 1] as const };
    for (const profile of ['production', 'master'] as const) {
      const result = await render(film, { ...options, profile, out: join(dir, profile) });
      assert.deepEqual(result.problems, []);
      const video = result.files[0].info!.video!;
      assert.equal(density, profile === 'production' ? 2 : 4);
      assert.equal(video.codec, profile === 'production' ? 'hevc' : 'prores');
      assert.match(video.pixelFormat, profile === 'production' ? /^yuv420p10/ : /^yuv444p1[02]/);
    }
    const overridden = await render(film, { ...options, profile: 'production', formats: [prores()], supersample: 1, out: join(dir, 'override.mov') });
    assert.equal(density, 1);
    assert.equal(overridden.files[0].format, 'prores');
    await assert.rejects(render(film, { preview: true, profile: 'master' }), /preview/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
