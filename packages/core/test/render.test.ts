// End to end: frames through FFmpeg and back. Skipped where FFmpeg is not installed.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import {
  audio, composition, createCanvas, fade, frames, FrameStoreWriter, gif, layer, mp4, paint, pngSequence, probe, prores, readStore, render, renderStill,
  silentLogger, solid, video, webm, loadImage, hasEncoder
} from '../src/index.ts';
import { near, noFfmpeg, pixel } from './helpers.ts';

const dir = mkdtempSync(join(tmpdir(), 'tenvideo-test-'));
after(() => rmSync(dir, { recursive: true, force: true }));
const quiet = { log: silentLogger };

// a composition whose frames can be told apart: a bar that crosses the frame in a second, over a colour
const moving = (duration = 1) => composition({
  name: 'moving', size: [64, 36], fps: 10, duration,
  layers: [solid('#204080'), paint((ctx, frame) => { ctx.fillStyle = '#fff'; ctx.fillRect(frame.time * 60, 0, 4, 36); })]
});

test('renders an MP4 with the right size, rate and frame count', { skip: noFfmpeg }, async () => {
  const result = await render(moving(), { ...quiet, out: join(dir, 'a.mp4') });
  assert.deepEqual(result.problems, []);
  assert.equal(result.frames, 10);
  const info = probe(result.files[0].path, { countFrames: true });
  assert.deepEqual([info.video!.codec, info.video!.width, info.video!.height, info.video!.fps, info.video!.frames, info.video!.pixelFormat], ['h264', 64, 36, 10, 10, 'yuv420p']);
  assert.equal(info.video!.color, 'bt709/bt709/bt709/tv');
  assert.equal(info.audio, undefined);
});

test('scale, fps and range are the render\'s to choose', { skip: noFfmpeg }, async () => {
  const result = await render(moving(2), { ...quiet, out: join(dir, 'b.mp4'), scale: 2, fps: 20, range: [0.5, 1.5] });
  assert.deepEqual(result.problems, []);
  assert.deepEqual([result.width, result.height, result.fps, result.frames, result.duration], [128, 72, 20, 20, 1]);
  await assert.rejects(render(moving(), { ...quiet, out: join(dir, 'odd.mp4'), scale: 0.25 }), /must be even/);
  await assert.rejects(render(moving(), { ...quiet, out: join(dir, 'none.mp4'), range: [5, 6] }), /nothing to render/);
});

test('several formats from one pass, into a folder', { skip: noFfmpeg }, async () => {
  const wanted = [mp4({ encoder: 'software' }), gif(), pngSequence(), ...(hasEncoder('prores_ks') ? [prores()] : []), ...(hasEncoder('libvpx-vp9') ? [webm()] : [])];
  const result = await render(moving(), { ...quiet, out: join(dir, 'many'), formats: wanted });
  assert.deepEqual(result.problems, []);
  assert.equal(result.files.length, wanted.length);
  const pngs = readdirSync(join(dir, 'many', 'moving')).sort();
  assert.equal(pngs.length, 10);
  assert.equal(pngs[9], '000009.png');
  assert.equal(probe(join(dir, 'many', 'moving.gif')).video!.codec, 'gif');
});

test('the encoded picture is the composited one', { skip: noFfmpeg }, async () => {
  // frame 5 of the MP4, decoded back to RGB: the bar where it should be, the colours within a codec's error
  await render(moving(), { ...quiet, out: join(dir, 'c.mp4'), formats: [mp4({ encoder: 'software' })] });
  const png = execFileSync('ffmpeg', ['-v', 'error', '-i', join(dir, 'c.mp4'), '-vf', 'select=eq(n\\,5),scale=in_range=tv:in_color_matrix=bt709', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', '-'], { maxBuffer: 1 << 24 });
  const decoded = await loadImage(png), canvas = createCanvas(64, 36), ctx = canvas.getContext('2d');
  ctx.drawImage(decoded, 0, 0);
  const at = (x: number, y: number) => [...ctx.getImageData(x, y, 1, 1).data] as [number, number, number, number];
  near(at(10, 18), [0x20, 0x40, 0x80, 255], 12, 'the background');
  near(at(32, 18), [255, 255, 255, 255], 30, 'the bar, at 0.5s × 60 = 30');
});

test('transparency survives in the formats that keep it', { skip: noFfmpeg }, async () => {
  const comp = composition({ name: 'alpha', size: [64, 36], fps: 10, duration: 0.5, layers: [layer(solid('#ff0000', { size: [32, 36] }), { position: [16, 18], opacity: 0.5 })] });
  const result = await render(comp, { ...quiet, out: join(dir, 'alpha'), formats: [pngSequence()] });
  const frame = await loadImage(join(result.files[0].path, '000000.png')), canvas = createCanvas(64, 36), ctx = canvas.getContext('2d');
  ctx.drawImage(frame, 0, 0);
  near([...ctx.getImageData(10, 18, 1, 1).data] as never, [255, 0, 0, 128], 3, 'half-transparent red, not darkened');
  near([...ctx.getImageData(50, 18, 1, 1).data] as never, [0, 0, 0, 0], 1, 'and nothing beside it');
});

test('sound is mixed in, placed and cut to the video', { skip: noFfmpeg }, async () => {
  const tone = join(dir, 'tone.wav');
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3', tone]);
  const comp = composition({ name: 'sound', size: [64, 36], fps: 10, duration: 2, layers: [solid('#000'), layer(audio(tone, { fadeOut: 0.2 }), { start: 0.5, duration: 1 })] });
  const result = await render(comp, { ...quiet, out: join(dir, 'sound.mp4') });
  assert.deepEqual(result.problems, []);
  const info = probe(result.files[0].path);
  assert.equal(info.audio!.codec, 'aac');
  assert.ok(Math.abs(info.duration - 2) < 0.1, `as long as the video (${info.duration})`);
  // loudness per half second: silent, loud, loud, silent
  const levels = [0, 0.5, 1, 1.5].map(at => {
    const out = spawnSync('ffmpeg', ['-v', 'info', '-ss', String(at), '-t', '0.5', '-i', result.files[0].path, '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
    return Number(out.match(/mean_volume: (-?[\d.]+|-inf)/)?.[1].replace('-inf', '-99'));
  });
  assert.ok(levels[0] < -50 && levels[1] > -30 && levels[2] > -30 && levels[3] < -50, `silent, loud, loud, silent: ${levels}`);
});

test('a video file plays as a layer, at any speed, with its sound', { skip: noFfmpeg }, async () => {
  // a clip whose frames are flat colours that change every frame: red rising 0, 25, 50…
  const clip = join(dir, 'clip.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=black:s=64x36:r=10:d=1,format=rgb24,geq=r=\'N*25\':g=0:b=0', '-f', 'lavfi', '-i', 'sine=frequency=300:duration=1', '-c:v', 'libx264', '-qp', '0', '-pix_fmt', 'yuv444p', '-c:a', 'aac', '-shortest', clip]);
  const source = video(clip);
  const comp = composition({ size: [64, 36], fps: 10, duration: 1, layers: [source] });
  near(await pixel(comp, 0.4, 5, 5), [100, 0, 0, 255], 6, 'frame 4');
  assert.deepEqual(source.size, { width: 64, height: 36 });
  assert.ok(Math.abs(source.duration! - 1) < 0.15);
  // out of order, and twice as fast
  near(await pixel(composition({ size: [64, 36], fps: 10, duration: 1, layers: [layer(video(clip), { speed: 2 })] }), 0.3, 5, 5), [150, 0, 0, 255], 6, 'frame 6 at double speed');
  near(await pixel(composition({ size: [64, 36], fps: 10, duration: 1, layers: [layer(video(clip), { trim: 0.7 })] }), 0, 5, 5), [175, 0, 0, 255], 6, 'frame 7 after a seek');
  const result = await render(composition({ name: 'with-video', size: [64, 36], fps: 10, layers: [video(clip)] }), { ...quiet, out: join(dir, 'with-video.mp4') });
  assert.deepEqual(result.problems, []);
  assert.ok(result.files[0].info!.audio, 'its sound came along');
  assert.equal(result.frames, 10);
});

test('a frame store plays as footage; a plain folder needs its rate', async () => {
  const store = join(dir, 'store'), writer = new FrameStoreWriter(store, { fps: 10, key: 'k1' });
  for (let i = 0; i < 5; i++) {
    const canvas = createCanvas(8, 8), ctx = canvas.getContext('2d');
    ctx.fillStyle = `rgb(${i * 50}, 0, 0)`; ctx.fillRect(0, 0, 8, 8);
    await writer.write(canvas.toBuffer('image/png'));
  }
  assert.equal(readStore(store), undefined, 'not a store until it is finished');
  await writer.finish({ width: 8, height: 8, size: { width: 4, height: 4 }, markers: { third: 0.2 } });
  assert.equal(readStore(store)!.frames, 5);
  const source = frames(store);
  const comp = composition({ size: [4, 4], fps: 10, layers: [source] });
  near(await pixel(comp, 0.3, 2, 2), [150, 0, 0, 255], 2);
  assert.deepEqual([source.duration, source.size, source.markers], [0.5, { width: 4, height: 4 }, { third: 0.2 }]);
  // (the same pictures as a plain folder)
  rmSync(join(store, 'meta.json'));
  await assert.rejects(pixel(composition({ size: [4, 4], fps: 10, layers: [frames(store)] }), 0, 0, 0), /say how fast they play/);
  near(await pixel(composition({ size: [8, 8], fps: 5, layers: [frames(store, { fps: 5 })] }), 0.4, 2, 2), [100, 0, 0, 255], 2);
});

test('renderStill gives one frame as a PNG, and motions show in it', async () => {
  const comp = composition({ size: [64, 36], fps: 10, duration: 2, layers: [solid('#fff'), layer(solid('#000'), { enter: fade({ duration: 1, ease: 'linear' }) })] });
  const out = join(dir, 'still.png');
  const png = await renderStill(comp, 0.5, { ...quiet, out, scale: 2 });
  const picture = await loadImage(out);
  assert.deepEqual([picture.width, picture.height], [128, 72]);
  assert.equal(png.readUInt32BE(16), 128);
  const canvas = createCanvas(128, 72), ctx = canvas.getContext('2d');
  ctx.drawImage(picture, 0, 0);
  near([...ctx.getImageData(5, 5, 1, 1).data] as never, [128, 128, 128, 255], 3);
});

test('the command line: info, still, render', { skip: noFfmpeg }, () => {
  const file = join(dir, 'comp.ts');
  writeFileSync(file, `import { composition, layer, solid, text, fade } from '@tensorworks-net/tenvideo';
export default composition({ size: [64, 36], fps: 10, duration: 1, layers: [solid('#102030'), layer(text('Hi', { size: 20 }), { enter: fade() })] });
export const other = composition({ size: [32, 32], fps: 10, duration: 0.5, layers: [solid('#f00')] });
export const film = ({ words = 'Hi', seconds = 1, look = { size: [64, 36] } } = {}) => composition({ size: look.size, fps: 10, duration: seconds, layers: [solid('#000'), text(words, { size: 12 })] });
`);
  const cli = join(import.meta.dirname, '..', 'src', 'cli.ts');
  const run = (...args: string[]) => spawnSync(process.execPath, ['--conditions=source', cli, ...args], { encoding: 'utf8', cwd: dir, env: { ...process.env, NODE_PATH: join(import.meta.dirname, '..', '..', '..', 'node_modules') } });
  // (the fixture lives outside the workspace: point its import of '@tensorworks-net/tenvideo' at this checkout)
  execFileSync('mkdir', ['-p', join(dir, 'node_modules', '@tensorworks-net')]);
  execFileSync('ln', ['-sfn', join(import.meta.dirname, '..'), join(dir, 'node_modules', '@tensorworks-net', 'tenvideo')]);
  const info = run('info', file);
  assert.equal(info.status, 0, info.stderr);
  assert.match(info.stdout, /comp \[composition\]\s+64×36 units → 64×36 px, 10 fps, 1\.000s \(10 frames\)/);
  assert.match(info.stdout, /• text \[text\] "Hi"/);
  const still = run('still', file, '--at', '0.5', '-o', 'frame.png', '--scale', '2');
  assert.equal(still.status, 0, still.stderr);
  const rendered = run('render', file, '--comp', 'other', '-o', 'other.mp4', '-q', '--encoder', 'software');
  assert.equal(rendered.status, 0, rendered.stderr);
  assert.equal(probe(join(dir, 'other.mp4'), { countFrames: true }).video!.frames, 5);
  // (--crf: the encoder's quality number. A worse one makes a smaller file of the same frames)
  const noisy = join(dir, 'noisy.ts');
  writeFileSync(noisy, `import { composition, paint } from '@tensorworks-net/tenvideo';
export default composition({ size: [160, 90], fps: 10, duration: 1, layers: [paint((ctx, { time }) => { for (let i = 0; i < 400; i++) { ctx.fillStyle = 'hsl(' + ((i * 47 + time * 900) % 360) + ', 80%, 50%)'; ctx.fillRect((i * 37) % 160, (i * 53 + Math.round(time * 40)) % 90, 9, 9); } }, { size: [160, 90] })] });
`);
  const sizes = ['4', '40'].map(crf => {
    const made = run('render', noisy, '-o', `crf${crf}.mp4`, '-q', '--encoder', 'software', '--crf', crf);
    assert.equal(made.status, 0, made.stderr);
    assert.equal(probe(join(dir, `crf${crf}.mp4`), { countFrames: true }).video!.frames, 10);
    return statSync(join(dir, `crf${crf}.mp4`)).size;
  });
  assert.ok(sizes[0] > sizes[1] * 2, `crf 4 is ${sizes[0]} bytes, crf 40 is ${sizes[1]}`);
  assert.match(run('render', file, '--crf', 'best').stderr, /--crf is a number from 0 to 63/);
  // a script that exports a function takes values from the command line: text, JSON, and inside an object
  const set = run('info', file, '--comp', 'film', '--set', 'words=Good day', '--set', 'seconds=2.5', '--set', 'look.size=[48,48]');
  assert.equal(set.status, 0, set.stderr);
  assert.match(set.stdout, /48×48 units → 48×48 px, 10 fps, 2\.500s/);
  assert.match(set.stdout, /"Good day"/);
  assert.match(run('info', file, '--comp', 'film').stdout, /64×36 units.*1\.000s/, 'and has its own values without them');
  assert.match(run('info', file, '--set', 'words=no').stderr, /options \(--set, --props\) need .* to be a function that takes options/);
  assert.match(run('info', file, '--comp', 'film', '--set', 'words').stderr, /--set takes name=value/);
  const wrong = run('render', file, '--comp', 'nope');
  assert.equal(wrong.status, 1);
  assert.match(wrong.stderr, /no export named "nope" \(it exports: default, film, other/);
  assert.match(run('formats').stdout, /prores-alpha/);
  assert.equal(run('doctor').status, 0);
});
