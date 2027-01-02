import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import {
  audioClip, audioMix, composition, conicGradient, createCanvas, createRenderer, ellipse, image, layer, layerAudio, line, paint, path, polygon, radialGradient,
  rect, silentLogger, solid, text, tween, type Source
} from '../src/index.ts';
import { loadImage } from '../src/canvas.ts';
import { statedSize } from '../src/picture-size.ts';
import { near, noFfmpeg, pixel, pixels } from './helpers.ts';

const size = [200, 100] as const;

test('gradients fill their box', async () => {
  const across = await pixels(composition({ size, duration: 1, layers: [solid({ type: 'linear', stops: [[0, '#000'], [1, '#fff']], angle: 90, center: [0.5, 0.5], radius: 1 })] }), 0, [[1, 50], [100, 50], [198, 50]]);
  assert.ok(across[0][0] < 8 && Math.abs(across[1][0] - 128) < 6 && across[2][0] > 247, 'left to right');
  const [centre, corner] = await pixels(composition({ size, duration: 1, layers: [solid(radialGradient(['#fff', '#000']))] }), 0, [[100, 50], [1, 1]]);
  assert.ok(centre[0] > 240 && corner[0] < 12, 'centre outwards');
  // conic, starting at the top and turning clockwise: red a little after 12 o'clock, blue a little before
  const [after, before] = await pixels(composition({ size, duration: 1, layers: [solid(conicGradient([[0, '#f00'], [0.5, '#0f0'], [1, '#00f']]))] }), 0, [[104, 10], [96, 10]]);
  assert.ok(after[0] > 200 && before[2] > 200, `starts at the top (${after}, ${before})`);
  near(await pixel(composition({ size, duration: 1, layers: [solid(tween('#000000', '#ffffff', { duration: 1, ease: 'linear' }))] }), 0.5, 5, 5), [128, 128, 128, 255], 3, 'an animated colour');
});

test('shapes: fills, strokes, rounded corners, polygons, paths', async () => {
  const on = (source: Source, points: [number, number][]) => pixels(composition({ size, duration: 1, layers: [source] }), 0, points);
  let [a, b] = await on(rect({ size: [100, 60], radius: 30, fill: '#f00' }), [[100, 50], [52, 22]]);
  near(a, [255, 0, 0, 255]); near(b, [0, 0, 0, 0], 2, 'the corner is rounded off');
  [a, b] = await on(ellipse({ size: [100, 60], stroke: '#0f0', strokeWidth: 6 }), [[50, 50], [100, 50]]);
  near(a, [0, 255, 0, 255], 2, 'on the outline'); near(b, [0, 0, 0, 0], 2, 'hollow');
  [a, b] = await on(polygon({ points: [[0, 60], [50, 0], [100, 60]], fill: '#00f' }), [[100, 60], [55, 25]]);
  near(a, [0, 0, 255, 255], 2, 'inside the triangle'); near(b, [0, 0, 0, 0], 2, 'outside it');
  [a] = await on(path('M0 0 H40 V40 H0 Z', { size: [40, 40], fill: '#ff0' }), [[100, 50]]);
  near(a, [255, 255, 0, 255]);
  // a line drawn on: half of it at 0.5
  const drawn = composition({ size, fps: 10, duration: 1, layers: [layer(line([0, 0], [100, 0], { trim: tween([0, 0], [0, 1], { duration: 1, ease: 'linear' }), strokeWidth: 10, lineCap: 'butt' }), { position: [50, 50], anchor: [0, 0] })] });
  const [early, late] = await pixels(drawn, 0.5, [[75, 50], [125, 50]]);
  near(early, [255, 255, 255, 255], 2, 'the first half is drawn'); near(late, [0, 0, 0, 0], 2, 'the second is not yet');
});

test('text measures itself, wraps, and draws', async () => {
  const title = text('Hello', { size: 40, weight: 700 });
  assert.ok(title.size!.width > 60 && title.size!.width < 160, `a plausible width (${title.size!.width})`);
  assert.equal(title.size!.height, 48, 'one line at 1.2 line height');
  const wrapped = text('one two three four five six', { size: 20, maxWidth: 80 });
  assert.ok(wrapped.size!.width <= 80 && wrapped.size!.height >= 24 * 3, 'wrapped onto several lines');
  assert.equal(text('a\nb\nc', { size: 10 }).size!.height, 36);
  // something white is drawn inside the text's box and nothing outside it
  const comp = composition({ size, duration: 1, layers: [title] });
  const renderer = await (await import('../src/index.ts')).createRenderer(comp, { log: (await import('../src/index.ts')).silentLogger });
  const data = (await renderer.frame(0)).ctx.getImageData(0, 0, 200, 100).data;
  let inked = 0, stray = 0;
  const left = 100 - title.size!.width / 2 - 2, right = 100 + title.size!.width / 2 + 2;
  for (let y = 0; y < 100; y++) for (let x = 0; x < 200; x++) if (data[(y * 200 + x) * 4 + 3] > 128) { if (x < left || x > right || y < 24 || y > 76) stray++; else inked++; }
  await renderer.close();
  assert.ok(inked > 300, `the text is drawn (${inked} px)`);
  assert.equal(stray, 0, 'and stays in its box');
});

test('text can be revealed piece by piece and animated per piece', async () => {
  const count = async (source: Source, time: number) => {
    const { createRenderer, silentLogger } = await import('../src/index.ts');
    const renderer = await createRenderer(composition({ size, fps: 10, duration: 2, layers: [source] }), { log: silentLogger });
    const data = (await renderer.frame(Math.round(time * 10))).ctx.getImageData(0, 0, 200, 100).data;
    await renderer.close();
    let inked = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i] > 128) inked++;
    return inked;
  };
  const typed = text('IIIIIIII', { size: 40, reveal: tween(0, 1, { duration: 1, ease: 'linear' }) });
  const none = await count(typed, 0), half = await count(typed, 0.5), all = await count(typed, 1.5);
  assert.equal(none, 0);
  assert.ok(Math.abs(half / all - 0.5) < 0.08, `half the letters at half way (${half} of ${all})`);
  const units: string[] = [];
  await count(text('to be or', { size: 30, split: 'word', each: unit => { units.push(unit.text.trim()); return unit.index === 1 ? { opacity: 0 } : undefined; } }), 0);
  assert.deepEqual(units, ['to', 'be', 'or']);
});

test('images load from bytes and keep their pixel size unless told otherwise', async () => {
  const canvas = createCanvas(4, 2), ctx = canvas.getContext('2d');
  ctx.fillStyle = '#f00'; ctx.fillRect(0, 0, 2, 2); ctx.fillStyle = '#00f'; ctx.fillRect(2, 0, 2, 2);
  const png = canvas.toBuffer('image/png');
  const comp = composition({ size, duration: 1, layers: [layer(image(png), { fit: 'fill' })] });
  const [left, right] = await pixels(comp, 0, [[40, 50], [160, 50]]);
  near(left, [255, 0, 0, 255], 3); near(right, [0, 0, 255, 255], 3);
  const sized = image(png, { size: [40, 20] });
  await pixel(composition({ size, duration: 1, layers: [sized] }), 0, 0, 0);
  assert.deepEqual(sized.size, { width: 40, height: 20 });
  await assert.rejects(pixel(composition({ size, duration: 1, layers: [image('/no/such/file.png')] }), 0, 0, 0), /could not load the image/);
});

test('a picture is decoded where it is seen, is let go of once it is over and had again if it comes back', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tenvideo-pictures-')), file = join(dir, 'one.png');
  // (a file that changes meanwhile tells when it is read)
  const paintFile = (color: string) => { const canvas = createCanvas(8, 4), ctx = canvas.getContext('2d'); ctx.fillStyle = color; ctx.fillRect(0, 0, 8, 4); writeFileSync(file, canvas.toBuffer('image/png')); };
  try {
    paintFile('#f00');
    const one = image(file), other = image('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="4"><rect width="8" height="4" fill="#0f0"/></svg>');
    const renderer = await createRenderer(composition({ size: [8, 4], fps: 30, layers: [layer(one, { duration: 1 }), layer(other, { start: 1, duration: 4 }), layer(one, { start: 5, duration: 1 })] }), { log: silentLogger });
    assert.deepEqual(one.size, { width: 8, height: 4 });
    const color = async (index: number) => [...(await renderer.frame(index)).ctx.getImageData(4, 2, 1, 1).data.slice(0, 3)];
    paintFile('#00f');
    assert.deepEqual(await color(0), [0, 0, 255], 'not before it is seen');
    paintFile('#f00');
    assert.deepEqual([await color(20), await color(40), await color(2)], [[0, 0, 255], [0, 255, 0], [0, 0, 255]], 'kept for a moment');
    for (let index = 40; index < 90; index++) assert.deepEqual(await color(index), [0, 255, 0]);
    assert.deepEqual(await color(160), [255, 0, 0]);
    await renderer.close();
    writeFileSync(file, 'no picture');
    for (const broken of [file, join(dir, 'gone.png'), new Uint8Array()]) await assert.rejects(createRenderer(composition({ size: [8, 4], fps: 30, duration: 1, layers: [image(broken)] }), { log: silentLogger }), /could not load the image/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('how large a picture is shown is known from the beginning of its file', async () => {
  const canvas = createCanvas(40, 24), ctx = canvas.getContext('2d'), dir = mkdtempSync(join(tmpdir(), 'tenvideo-pictures-'));
  ctx.fillStyle = '#f80';
  ctx.fillRect(0, 0, 40, 20);
  const jpeg = canvas.toBuffer('image/jpeg'), after = (...parts: Buffer[]) => Buffer.concat([jpeg.subarray(0, 2), ...parts, jpeg.subarray(2)]);
  // (as a phone writes that its photo is to be turned, in either order of bytes)
  const exif = (turn: number, little: boolean) => {
    const at = Buffer.alloc(36), short = (value: number, place: number) => little ? at.writeUInt16LE(value, place) : at.writeUInt16BE(value, place);
    at.writeUInt16BE(0xffe1, 0); at.writeUInt16BE(34, 2); at.write(`Exif\0\0${little ? 'II' : 'MM'}`, 4, 'latin1');
    short(42, 12); short(8, little ? 14 : 16); short(1, 18); short(0x112, 20); short(3, 22); short(1, little ? 24 : 26); short(turn, 28);
    return at;
  };
  const other = Buffer.alloc(60_002); other.writeUInt16BE(0xffe2, 0); other.writeUInt16BE(60_000, 2);
  try {
    const same = async (bytes: Buffer, what: string) => { const { width, height } = await loadImage(bytes); assert.deepEqual(await statedSize(bytes), { width, height }, what); return width; };
    for (const turn of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]) for (const little of [false, true]) assert.equal(await same(after(other, exif(turn, little), exif(1, little)), `turned ${turn}`), turn > 4 && turn < 9 ? 24 : 40);
    for (const kind of ['image/jpeg', 'image/png', 'image/webp'] as const) assert.equal(await same(canvas.toBuffer(kind as 'image/png'), kind), 40);
    ctx.fillRect(0, 0, 40, 24);
    assert.equal(await same(canvas.toBuffer('image/webp'), 'an opaque WebP'), 40);
    const path = join(dir, 'one.jpg'), plain = join(dir, 'plain.png'), png = canvas.toBuffer('image/png');
    writeFileSync(path, after(exif(6, true)));
    writeFileSync(plain, png);
    for (const source of [path, pathToFileURL(path)]) assert.deepEqual(await statedSize(source), { width: 24, height: 40 });
    if (!noFfmpeg) {
      for (const [name, lossless] of [['lossless.webp', '1'], ['lossy.webp', '0']] as const) {
        execFileSync('ffmpeg', ['-v', 'error', '-i', plain, '-lossless', lossless, join(dir, name)]);
        const { width, height } = await loadImage(join(dir, name));
        assert.deepEqual(await statedSize(join(dir, name)), { width, height }, name);
      }
    }
    // what its beginning does not tell for certain is for the canvas to find out, and what is no picture for it to say
    const meant = Buffer.concat([png.subarray(0, 33), Buffer.from([0, 0, 0, 0, ...Buffer.from('eXIf'), 0, 0, 0, 0]), png.subarray(33)]);
    for (const source of [meant, jpeg.subarray(0, 40), Buffer.from('no picture, though it is longer than a header'), new Uint8Array(), '<svg/>', 'https://x.test/a.png', join(dir, 'gone.png'), dir]) assert.equal(await statedSize(source), undefined);
    // (none of it is decoded for that: this one ends where its picture would begin)
    const cut = image(jpeg.subarray(0, jpeg.indexOf(Buffer.from([0xff, 0xda])))), renderer = await createRenderer(composition({ size: [40, 24], duration: 1, layers: [cut] }), { log: silentLogger });
    assert.deepEqual(cut.size, { width: 40, height: 24 });
    await renderer.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a layer\'s sound is moved, cut and sped with it', () => {
  const noisy = (clips: ReturnType<typeof audioClip>[]): Source => Object.assign(paint(() => {}, { duration: 10 }), { audio: () => clips });
  const span = (start: number, duration: number) => ({ start, duration });
  // as it is
  assert.deepEqual(layerAudio(layer(noisy([audioClip('a.wav', { duration: 10, fadeIn: 1, fadeOut: 1 })])), span(0, 10))[0], { file: 'a.wav', start: 0, duration: 10, trim: 0, speed: 1, volume: 1, fadeIn: 1, fadeOut: 1, loop: false });
  // started at 5, trimmed by 2, shown for 4 seconds: the file from 2 to 6, at 5; the cut ends lose their fades
  const cut = layerAudio(layer(noisy([audioClip('a.wav', { duration: 10, fadeIn: 1, fadeOut: 1 })]), { start: 5, trim: 2, volume: 0.5 }), span(5, 4))[0];
  assert.deepEqual([cut.start, cut.duration, cut.trim, cut.volume, cut.fadeIn, cut.fadeOut], [5, 4, 2, 0.5, 0, 0]);
  // double speed: 8 seconds of the file in 4
  const fast = layerAudio(layer(noisy([audioClip('a.wav', { duration: 10 })]), { speed: 2 }), span(0, 4))[0];
  assert.deepEqual([fast.duration, fast.speed], [4, 2]);
  assert.equal(layerAudio(layer(noisy([audioClip('a.wav', { duration: 10 })]), { volume: 0 }), span(0, 4)).length, 0, 'a muted layer brings none');
  // music asks for its fades wherever it is cut: looping under four seconds, it still fades out at the end
  const bed = layerAudio(layer(noisy([audioClip('a.wav', { duration: 86_400, loop: true, fadeOut: 1, fadeAtCuts: true })])), span(0, 4))[0];
  assert.deepEqual([bed.duration, bed.fadeOut, bed.loop, bed.fadeAtCuts], [4, 1, true, true]);
  assert.equal(layerAudio(layer(noisy([audioClip('a.wav', { start: 8, duration: 1 })])), span(0, 4)).length, 0, 'nor does a clip outside the layer\'s span');
});

test('the sound mix is one FFmpeg graph', () => {
  assert.equal(audioMix([], 5), undefined);
  const one = audioMix([audioClip('a.wav', { duration: 3, start: 1, volume: 0.5, fadeOut: 1 })], 5)!;
  assert.deepEqual(one.inputs, [['-i', 'a.wav']]);
  assert.equal(one.filter, '[1:a]aresample=48000:async=1:first_pts=0,atrim=start_sample=0:end_sample=144000,asetpts=PTS-STARTPTS,aformat=sample_fmts=fltp:channel_layouts=stereo,volume=0.5,afade=t=out:st=2:d=1,adelay=48000S:all=1,aresample=48000:async=1:first_pts=0,asetpts=N/SR/TB[a0];[a0]apad,atrim=end_sample=240000[aout]');
  const two = audioMix([audioClip('a.wav', { duration: 9, start: -1, speed: 4 }), audioClip('b.wav', { duration: 2, loop: true })], 5)!;
  // (starting a second before the composition, at four times speed: four seconds into the file, which is read from a second before; cut to the end)
  assert.deepEqual(two.inputs, [['-ss', '3', '-i', 'a.wav'], ['-stream_loop', '-1', '-i', 'b.wav']]);
  assert.match(two.filter, /^\[1:a\]aresample=48000:async=1:first_pts=0,atrim=start_sample=48000:end_sample=1027200,asetpts=PTS-STARTPTS,atempo=2,atempo=2,/);
  assert.match(two.filter, /\[a0\]\[a1\]amix=inputs=2:normalize=0:dropout_transition=0,apad,atrim=end_sample=240000\[aout\]$/);
});
