import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { composition, createCanvas, createRenderer, hasFont, layer, silentLogger, type Source } from '@tensorworks-net/tenvideo';
import { animatedEmoji, emojiCodepoints, emojiNames, lottie, lottieMarkers } from '../src/index.ts';

// a 100×100, one-second animation: a 20×20 red square crossing from x = 20 to x = 80 at a steady pace
const crossing = {
  v: '5.7.4', fr: 30, ip: 0, op: 30, w: 100, h: 100, nm: 'crossing', ddd: 0, assets: [],
  layers: [{
    ddd: 0, ind: 1, ty: 4, nm: 'box', sr: 1, ao: 0, ip: 0, op: 30, st: 0, bm: 0,
    ks: {
      o: { a: 0, k: 100 }, r: { a: 0, k: 0 }, a: { a: 0, k: [0, 0, 0] }, s: { a: 0, k: [100, 100, 100] },
      p: { a: 1, k: [{ t: 0, s: [20, 50, 0], e: [80, 50, 0], i: { x: [1], y: [1] }, o: { x: [0], y: [0] } }, { t: 30, s: [80, 50, 0] }] }
    },
    shapes: [{
      ty: 'gr', it: [
        { ty: 'rc', d: 1, s: { a: 0, k: [20, 20] }, p: { a: 0, k: [0, 0] }, r: { a: 0, k: 0 } },
        { ty: 'fl', c: { a: 0, k: [1, 0, 0, 1] }, o: { a: 0, k: 100 }, r: 1 },
        { ty: 'tr', p: { a: 0, k: [0, 0] }, a: { a: 0, k: [0, 0] }, s: { a: 0, k: [100, 100] }, r: { a: 0, k: 0 }, o: { a: 0, k: 100 } }
      ]
    }]
  }]
};

const dir = mkdtempSync(join(tmpdir(), 'tenvideo-lottie-'));
after(() => rmSync(dir, { recursive: true, force: true }));

async function alphaAt(source: Source, time: number, points: [number, number][], scale = 1) {
  const renderer = await createRenderer(source, { log: silentLogger, scale });
  try {
    const surface = await renderer.frame(Math.round(time * renderer.fps));
    return points.map(([x, y]) => [...surface.ctx.getImageData(x, y, 1, 1).data]);
  } finally { await renderer.close(); }
}

test('a Lottie animation has its own size and length, and plays in time', async () => {
  const animation = lottie(crossing);
  const comp = composition({ size: [100, 100], fps: 30, layers: [animation] });
  const [start, far] = await alphaAt(comp, 0, [[20, 50], [80, 50]]);
  assert.deepEqual(start, [255, 0, 0, 255], 'the square starts on the left');
  assert.equal(far[3], 0);
  const [left, middle] = await alphaAt(comp, 0.5, [[20, 50], [50, 50]]);
  assert.equal(left[3], 0, 'it has moved on');
  assert.deepEqual(middle, [255, 0, 0, 255], 'and is half way at half time');
  assert.deepEqual(animation.size, { width: 100, height: 100 });
  assert.equal(animation.duration, 1);
  assert.deepEqual(animation.info, { fps: 30, frames: 30, version: '5.7.4', markers: [] });
});

test('it loads from a file, and takes layer timing and scale like any source', async () => {
  const file = join(dir, 'crossing.json');
  writeFileSync(file, JSON.stringify(crossing));
  // at half speed, twice the size, in a 200×200 frame: half way across after one second
  const comp = composition({ size: [200, 200], fps: 30, layers: [layer(lottie(file), { speed: 0.5, scale: 2 })] });
  const renderer = await createRenderer(comp, { log: silentLogger });
  assert.equal(renderer.duration, 2);
  await renderer.close();
  const [middle, edge] = await alphaAt(comp, 1, [[100, 100], [119, 119]]);
  assert.deepEqual(middle, [255, 0, 0, 255]);
  assert.deepEqual(edge, [255, 0, 0, 255], 'drawn as vectors at the larger size (a 40×40 square)');
  // rendered at 2× the pixels, the edge stays sharp: fully red just inside, fully clear just outside
  const [inside, outside] = await alphaAt(comp, 1, [[238, 200], [242, 200]], 2);
  assert.equal(inside[3], 255);
  assert.equal(outside[3], 0);
});

test('it says so when the animation cannot be read', async () => {
  await assert.rejects(createRenderer(composition({ size: [10, 10], layers: [lottie(join(dir, 'missing.json'))] }), { log: silentLogger }), /could not load the Lottie animation/);
  await assert.rejects(createRenderer(composition({ size: [10, 10], layers: [lottie(join(dir, 'x.lottie'))] }), { log: silentLogger }), /unzip it/);
});

// the square's centre, x = 20 + 60 t, at time t of the animation; red there, and not a little behind it
const at = (t: number) => 20 + 60 * t;
async function redAt(source: Source, time: number, x: number, y = 50) {
  const [pixel] = await alphaAt(source, time, [[Math.round(x), y]]);
  return pixel[0] > 200 && pixel[3] > 200;
}
const marked = { ...crossing, markers: [{ tm: 0, cm: 'first', dr: 15 }, { tm: 15, cm: '{"name":"second"}', dr: 15 }] };
const framed = (source: Source, size: [number, number] = [100, 100]) => composition({ size, fps: 30, duration: 3, layers: [source] });

test('speed, direction, loops and segments: by a marker\'s name or in seconds', async () => {
  assert.deepEqual(lottieMarkers(marked), [{ name: 'first', time: 0, duration: 0.5 }, { name: 'second', time: 0.5, duration: 0.5 }]);
  const fast = lottie(crossing, { speed: 2 });
  assert.ok(await redAt(framed(fast), 0.25, at(0.5)), 'twice as fast: half way at a quarter second');
  assert.equal(fast.duration, 0.5);
  const back = lottie(crossing, { reverse: true });
  assert.ok(await redAt(framed(back), 0, at(1)) && await redAt(framed(back), 0.75, at(0.25)), 'backwards: from the end to the start');
  const twice = lottie(crossing, { loop: 2 });
  assert.ok(await redAt(framed(twice), 1.25, at(0.25)), 'the second time round');
  assert.ok(await redAt(framed(twice), 1.95, at(0.95)), 'to its end');
  assert.equal(twice.duration, 2);
  const forever = lottie(crossing, { loop: true });
  assert.ok(await redAt(framed(forever), 2.5, at(0.5)));
  assert.equal(forever.duration, undefined, 'round and round lasts as long as its layer');
  const second = lottie(marked, { segment: 'second' });
  assert.ok(await redAt(framed(second), 0, at(0.5)) && await redAt(framed(second), 0.25, at(0.75)), 'the marker\'s stretch, from its start');
  assert.equal(second.duration, 0.5);
  const stretch = lottie(marked, { segment: [0.25, 0.75], speed: 0.5 });
  assert.ok(await redAt(framed(stretch), 0.5, at(0.5)));
  assert.equal(stretch.duration, 1);
  const played = lottie(marked, { reverse: true, speed: 2 });
  await createRenderer(framed(played), { log: silentLogger }).then(renderer => renderer.close());
  assert.deepEqual(played.markers, { first: 0.5, second: 0.25 }, 'markers in the time it is played in');
  assert.deepEqual(played.info?.markers.map(one => one.name), ['first', 'second']);
  await assert.rejects(createRenderer(framed(lottie(marked, { segment: 'third' })), { log: silentLogger }), /no marker is named 'third' \(its markers: 'first', 'second'\)/);
  assert.throws(() => lottie(crossing, { speed: 0 }), /speed must be more than 0/);
});

test('fitted into a box of another shape', async () => {
  const contained = framed(lottie(crossing, { size: [200, 100] }), [200, 100]);
  assert.ok(await redAt(contained, 0, at(0) + 50), 'kept square, in the middle');
  assert.ok(!(await redAt(contained, 0, at(0))));
  const filled = framed(lottie(crossing, { size: [200, 100], fit: 'fill' }), [200, 100]);
  assert.ok(await redAt(filled, 0, at(0) * 2) && await redAt(filled, 0, at(0) * 2 + 18), 'stretched to fill it: twice as wide');
});

// a 100×100 animation with one image layer (asset 'image_0', 'img_0.png', 40×40, in the middle) and one text layer
const withAssets = (font: string) => ({
  v: '5.7.4', fr: 30, ip: 0, op: 30, w: 100, h: 100, ddd: 0,
  assets: [{ id: 'image_0', w: 40, h: 40, u: 'images/', p: 'img_0.png', e: 0 }],
  fonts: { list: [{ fName: font, fFamily: font, fStyle: 'Regular', ascent: 75 }] },
  layers: [
    { ddd: 0, ind: 1, ty: 5, nm: 'Title', sr: 1, ip: 0, op: 30, st: 0, ks: { o: { a: 0, k: 100 }, r: { a: 0, k: 0 }, p: { a: 0, k: [5, 20, 0] }, a: { a: 0, k: [0, 0, 0] }, s: { a: 0, k: [100, 100, 100] } },
      t: { d: { k: [{ t: 0, s: { s: 14, f: font, t: 'I', j: 0, tr: 0, lh: 16, ls: 0, fc: [0, 0, 0] } }] }, p: {}, m: { g: 1, a: { a: 0, k: [0, 0] } }, a: [] } },
    { ddd: 0, ind: 2, ty: 2, nm: 'picture', refId: 'image_0', sr: 1, ip: 0, op: 30, st: 0, ks: { o: { a: 0, k: 100 }, r: { a: 0, k: 0 }, p: { a: 0, k: [30, 50, 0] }, a: { a: 0, k: [0, 0, 0] }, s: { a: 0, k: [100, 100, 100] } } }
  ]
});
const blue = () => { const canvas = createCanvas(40, 40), ctx = canvas.getContext('2d'); ctx.fillStyle = '#0000ff'; ctx.fillRect(0, 0, 40, 40); return canvas.toBuffer('image/png'); };
const inked = async (source: Source) => {
  const renderer = await createRenderer(framed(source), { log: silentLogger });
  try {
    const { data } = (await renderer.frame(0)).ctx.getImageData(0, 0, 100, 30);
    let count = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i] > 128) count++;
    return count;
  } finally { await renderer.close(); }
};

test('images put in place of its own, by id or file name', async () => {
  const font = 'Liberation Sans';
  const file = join(dir, 'blue.png');
  writeFileSync(file, blue());
  for (const images of [{ image_0: blue() }, { 'img_0.png': file }] as Record<string, string | Uint8Array>[]) {
    const [pixel] = await alphaAt(framed(lottie(withAssets(font), { images })), 0, [[50, 70]]);
    assert.deepEqual(pixel, [0, 0, 255, 255], `the given image is drawn (${Object.keys(images)[0]})`);
  }
  await assert.rejects(createRenderer(framed(lottie(withAssets(font), { images: { image_9: file } })), { log: silentLogger }), /no image asset has the id or file name 'image_9' \(its images: 'image_0' \(img_0.png\)\)/);
});

test('text layers given new text, by name', { skip: !hasFont('Liberation Sans') && 'no Liberation Sans' }, async () => {
  const font = 'Liberation Sans';
  const before = await inked(lottie(withAssets(font)));
  const after = await inked(lottie(withAssets(font), { text: { Title: 'WWWWWW' } }));
  assert.ok(before > 5, `its own text (one thin letter) is drawn (${before} pixels)`);
  assert.ok(after > before * 4, `and the new, longer text in its place (${after} pixels against ${before})`);
  const lines = await inked(lottie(withAssets(font), { text: { Title: 'W\nW' } }));
  assert.ok(lines > before, 'a new line is a new line');
  await assert.rejects(createRenderer(framed(lottie(withAssets(font), { text: { Heading: 'x' } })), { log: silentLogger }), /no text layer is named 'Heading' \(its text layers: 'Title'\)/);
});

// Google's animated emoji are fetched from its CDN: skipped when it cannot be reached
const online = await fetch('https://fonts.gstatic.com/s/e/notoemoji/latest/1f389/lottie.json', { method: 'HEAD', signal: AbortSignal.timeout(5000) }).then(reply => reply.ok, () => false);
test('animated emoji, by name or character, fetched once', { skip: !online && 'offline' }, async () => {
  assert.equal(emojiCodepoints('🎉'), '1f389');
  assert.equal(emojiCodepoints('👍🏽'), '1f44d_1f3fd');
  assert.ok(emojiNames.includes('party') && emojiNames.includes('thumbs-up'));
  const cacheDir = join(dir, 'cache');
  const party = animatedEmoji('🎉', { cacheDir, size: 128 });
  const renderer = await createRenderer(composition({ size: [128, 128], fps: 10, duration: 1, layers: [party] }), { log: silentLogger, cacheDir });
  const { data } = (await renderer.frame(5)).ctx.getImageData(0, 0, 128, 128);
  await renderer.close();
  let colour = 0;
  for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 128 && Math.max(data[i], data[i + 1], data[i + 2]) - Math.min(data[i], data[i + 1], data[i + 2]) > 60) colour++;
  assert.ok(colour > 1000, `it is drawn, in colour (${colour} pixels)`);
  assert.deepEqual(party.size, { width: 128, height: 128 });
  assert.ok(party.info!.fps > 0 && party.info!.frames > 0);
  assert.equal(party.duration, undefined, 'it loops by default');
  const cached = join(cacheDir, 'lottie', 'emoji', '1f389.json');
  assert.ok(JSON.parse(readFileSync(cached, 'utf8')).layers, 'kept in the cache folder');
  // by name ('tada' is the same emoji), from the cache this time
  const named = animatedEmoji('tada', { cacheDir, loop: false });
  await createRenderer(composition({ size: [64, 64], layers: [named] }), { log: silentLogger, cacheDir }).then(renderer => renderer.close());
  assert.ok(named.duration! > 0.5);
  await assert.rejects(createRenderer(composition({ size: [64, 64], layers: [animatedEmoji('not-an-emoji', { cacheDir })] }), { log: silentLogger, cacheDir }), /emoji/);
});
