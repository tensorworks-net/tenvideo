// Video files: transparency in each format that has it, GIF and APNG with their own frame timing, loops, a
// variable frame rate, a phone's sideways video, and the last frame of a file whose sound runs on. The files are
// made with FFmpeg first. Skipped where FFmpeg is not installed.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { audio, composition, createRenderer, hasEncoder, hasFilter, image, layer, probe, silentLogger, video, videoStream, type Source, type VideoOptions } from '../src/index.ts';
import { decodesAnimatedWebp } from '../src/sources/video.ts';
import { noFfmpeg, pixel } from './helpers.ts';

const dir = mkdtempSync(join(tmpdir(), 'tenvideo-video-'));
after(() => rmSync(dir, { recursive: true, force: true }));
const file = (name: string) => join(dir, name);
const ffmpeg = (...args: string[]) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args], { stdio: ['ignore', 'ignore', 'pipe'] });

// frames that say which they are: red is `step` times the frame's number
const numbered = (step: number, rate: number, seconds: number) => `color=c=black:s=32x32:r=${rate}:d=${seconds},format=rgb24,geq=r='${step}*N':g=0:b=0`;
const translucent = 'color=c=red@0.5:s=32x32:r=10:d=1,format=rgba';

before(() => {
  if (noFfmpeg) return;
  ffmpeg('-f', 'lavfi', '-i', translucent, '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', file('alpha9.webm'));
  ffmpeg('-f', 'lavfi', '-i', translucent, '-c:v', 'libvpx', '-pix_fmt', 'yuva420p', '-auto-alt-ref', '0', file('alpha8.webm'));
  if (hasEncoder('prores_ks')) ffmpeg('-f', 'lavfi', '-i', translucent, '-c:v', 'prores_ks', '-profile:v', '4444', '-pix_fmt', 'yuva444p10le', file('alpha.mov'));
  ffmpeg('-f', 'lavfi', '-i', translucent, '-c:v', 'qtrle', file('qtrle.mov'));
  ffmpeg('-f', 'lavfi', '-i', translucent, '-c:v', 'png', file('png.mov'));
  // a GIF whose frames last 0.1 s, then 0.4 s each: frames 0 to 4 at 10 a second, then three more far apart
  // (in steps of 255/7, the levels of the GIF encoder's own palette)
  ffmpeg('-f', 'lavfi', '-i', numbered(255 / 7, 10, 0.8), '-vf', "settb=1/100,setpts='if(lt(N,5),N*10,50+(N-5)*40)'", '-fps_mode', 'vfr', '-frames:v', '8', file('timed.gif'));
  // a transparent GIF: an opaque square on nothing
  ffmpeg('-f', 'lavfi', '-i', 'color=c=black@0:s=32x32:r=10:d=0.5,format=rgba', '-f', 'lavfi', '-i', 'color=c=blue:s=16x16:r=10:d=0.5',
    '-filter_complex', '[0][1]overlay=8:8,split[a][b];[a]palettegen=reserve_transparent=1[p];[b][p]paletteuse=alpha_threshold=128', file('cutout.gif'));
  ffmpeg('-f', 'lavfi', '-i', numbered(40, 10, 0.5), '-plays', '0', '-f', 'apng', file('numbered.png'));
  ffmpeg('-f', 'lavfi', '-i', 'color=c=red:s=32x32:r=10:d=0.5', '-c:v', 'libwebp_anim', '-loop', '0', file('animated.webp'));
  // 20 frames a second for a second, then a half-second gap before the rest, as a phone's variable rate has
  ffmpeg('-f', 'lavfi', '-i', numbered(12, 20, 1.5), '-vf', "setpts='N/20/TB+if(gte(N,20),0.5/TB,0)'", '-fps_mode', 'vfr', '-c:v', 'libx264', '-qp', '0', '-pix_fmt', 'yuv444p', file('vfr.mp4'));
  // a landscape picture, left half red and right half blue, marked as shown turned a quarter
  ffmpeg('-f', 'lavfi', '-i', 'color=c=red:s=32x16:r=10:d=0.5', '-f', 'lavfi', '-i', 'color=c=blue:s=32x16:r=10:d=0.5', '-filter_complex', '[0][1]hstack', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', file('flat.mp4'));
  ffmpeg('-display_rotation', '90', '-i', file('flat.mp4'), '-c', 'copy', file('turned.mp4'));
  // 30 and 24 frames a second, whose frame times do not come out even in decimals
  ffmpeg('-f', 'lavfi', '-i', numbered(8, 30, 1), '-c:v', 'libx264', '-qp', '0', '-pix_fmt', 'yuv444p', file('thirty.mp4'));
  ffmpeg('-f', 'lavfi', '-i', numbered(8, 24, 1), '-c:v', 'libx264', '-qp', '0', '-pix_fmt', 'yuv444p', file('twentyfour.mp4'));
  // a second of picture with a second and a half of sound
  ffmpeg('-f', 'lavfi', '-i', numbered(24, 10, 1), '-f', 'lavfi', '-i', 'sine=d=1.5', '-c:v', 'libx264', '-qp', '0', '-pix_fmt', 'yuv444p', '-c:a', 'aac', file('long-sound.mp4'));
});

const at = (name: string, time: number, x = 16, y = 16, options: VideoOptions = {}, props = {}, duration = 3) =>
  pixel(composition({ size: [32, 32], fps: 20, duration, layers: [layer(video(file(name), options), { fit: 'fill', ...props })] }), time, x, y);

test('transparent video keeps its alpha: VP9, VP8, ProRes 4444, QuickTime Animation, PNG', { skip: noFfmpeg }, async () => {
  for (const name of ['alpha9.webm', 'alpha8.webm', 'qtrle.mov', 'png.mov', ...(hasEncoder('prores_ks') ? ['alpha.mov'] : [])]) {
    const [r, g, b, a] = await at(name, 0.5);
    assert.ok(Math.abs(a - 128) <= 3 && r > 240 && g < 10 && b < 10, `${name}: half-transparent red (${[r, g, b, a]})`);
  }
});

test('a GIF shows each frame for as long as the file says, with its transparency', { skip: noFfmpeg }, async () => {
  const frame = async (time: number) => Math.round(((await at('timed.gif', time))[0] * 7) / 255);
  assert.deepEqual([await frame(0.05), await frame(0.15), await frame(0.45)], [0, 1, 4], 'the quick frames');
  assert.equal(await frame(0.6), 5, 'frame 5 lasts from 0.5 s');
  assert.equal(await frame(0.85), 5, 'until 0.9 s');
  assert.equal(await frame(0.95), 6);
  const renderer = await createRenderer(composition({ size: [32, 32], fps: 20, layers: [video(file('timed.gif'))] }), { log: silentLogger });
  // (frames start at 0, 0.1 … 0.4, 0.5, 0.9, 1.3; the last is given a tenth of a second)
  assert.ok(Math.abs(renderer.duration - 1.4) < 0.01, `as long as its frames (${renderer.duration})`);
  await renderer.close();
  const corner = await at('cutout.gif', 0.1, 2, 2), middle = await at('cutout.gif', 0.1, 16, 16);
  assert.equal(corner[3], 0, 'clear where it is clear');
  assert.ok(middle[2] > 250 && middle[3] === 255, `opaque blue where it is not (${middle})`);
});

test('an APNG has a length though its file does not say one; loop goes round', { skip: noFfmpeg }, async () => {
  const renderer = await createRenderer(composition({ size: [32, 32], fps: 20, layers: [video(file('numbered.png'))] }), { log: silentLogger });
  assert.ok(Math.abs(renderer.duration - 0.5) < 0.01, `half a second (${renderer.duration})`);
  await renderer.close();
  assert.equal((await at('numbered.png', 0.35))[0], 120, 'frame 3');
  assert.equal((await at('numbered.png', 1.35, 16, 16, { loop: true }))[0], 120, 'frame 3 again, a second later');
  assert.equal((await at('numbered.png', 2.1, 16, 16, {}, { loop: true }))[0], 40, 'the layer\'s own loop does the same');
});

test('an animated WebP plays where FFmpeg decodes it, and says so where it does not', { skip: noFfmpeg }, async () => {
  if (decodesAnimatedWebp()) assert.ok((await at('animated.webp', 0.1))[0] > 240);
  else await assert.rejects(at('animated.webp', 0.1), /animated WebP, which this FFmpeg \(.+\) cannot decode/);
});

test('a variable frame rate: each frame when the file says', { skip: noFfmpeg }, async () => {
  const frame = async (time: number) => Math.round((await at('vfr.mp4', time))[0] / 12);
  assert.equal(await frame(0.5), 10);
  assert.equal(await frame(1.2), 19, 'the last frame before the gap holds through it');
  assert.equal(await frame(1.55), 21, 'and the frames after it come half a second late');
});

test('a phone\'s sideways video stands upright, at its turned size', { skip: noFfmpeg }, async () => {
  const source = video(file('turned.mp4'));
  const renderer = await createRenderer(composition({ size: [16, 64], fps: 10, layers: [source] }), { log: silentLogger });
  assert.deepEqual(source.size, { width: 16, height: 64 });
  const surface = await renderer.frame(1);
  const top = [...surface.ctx.getImageData(8, 8, 1, 1).data], bottom = [...surface.ctx.getImageData(8, 56, 1, 1).data];
  await renderer.close();
  // (turned a quarter anticlockwise, as FFmpeg's display rotation of 90 is: the right-hand blue half is on top)
  assert.ok(top[2] > 200 && top[0] < 50, `blue on top (${top})`);
  assert.ok(bottom[0] > 200 && bottom[2] < 50, `red below (${bottom})`);
});

test('whichever frame a decode begins at, it is that frame: 30 and 24 frames a second', { skip: noFfmpeg }, async () => {
  // (each asked for by itself, as a still asks, or a render's worker beginning its share of the frames)
  for (const [name, rate] of [['thirty.mp4', 30], ['twentyfour.mp4', 24]] as const) {
    for (let index = 0; index < rate; index++) {
      const [r] = await pixel(composition({ size: [32, 32], fps: rate, duration: 1, layers: [layer(video(file(name)), { fit: 'fill' })] }), index / rate, 16, 16);
      assert.ok(Math.abs(r - 8 * index) <= 3, `${name}: frame ${index} is shown as frame ${(r / 8).toFixed(1)}`);
    }
  }
});

test('past the end of the picture its last frame stays, even when the first frame asked for is there', { skip: noFfmpeg }, async () => {
  // (each time a new renderer, so the decoder starts cold at that point, as a still or --from does)
  for (const time of [0.95, 1.2, 1.45]) {
    const [r, , , a] = await at('long-sound.mp4', time, 16, 16, {}, {}, 1.5);
    assert.ok(Math.abs(r - 216) <= 3 && a === 255, `frame 9 at ${time}s (${r}, ${a})`);
  }
  const source = video(file('long-sound.mp4'));
  const renderer = await createRenderer(composition({ size: [32, 32], fps: 20, layers: [source] }), { log: silentLogger });
  assert.ok(Math.abs(renderer.duration - 1.5) < 0.05, 'as long as its sound');
  for (const index of [29, 10, 25]) {
    const [r, , , a] = (await renderer.frame(index)).ctx.getImageData(16, 16, 1, 1).data;
    const expected = index >= 20 ? 216 : 24 * Math.floor(index / 2);
    assert.ok(Math.abs(r - expected) <= 3 && a === 255, `frame ${index}: ${r}, not ${expected}`);
  }
  await renderer.close();
});

test('a picture that begins after the sound of its file is seen that much later', { skip: noFfmpeg }, async () => {
  ffmpeg('-f', 'lavfi', '-i', 'sine=d=1.5', '-itsoffset', '0.5', '-f', 'lavfi', '-i', numbered(24, 10, 1), '-map', '1:v', '-map', '0:a', '-c:v', 'libx264', '-qp', '0', '-pix_fmt', 'yuv444p', '-c:a', 'aac', file('late-picture.mp4'));
  for (const [time, frame] of [[0.1, 0], [0.55, 0], [0.65, 1], [1, 5], [1.45, 9], [1.2, 7]]) {
    const [r] = await at('late-picture.mp4', time, 16, 16, {}, {}, 1.5);
    assert.ok(Math.abs(r - 24 * frame) <= 3, `frame ${frame} at ${time}s, not ${(r / 24).toFixed(1)}`);
  }
  // (going round, sound and picture start over together)
  const [again] = await at('late-picture.mp4', 2.5, 16, 16, { loop: true });
  assert.ok(Math.abs(again - 24 * 5) <= 3, `frame 5 a lap later, not ${(again / 24).toFixed(1)}`);
});

test('a video goes round when all of it is over, its sound too, whether it loops itself or its layer does', { skip: noFfmpeg }, async () => {
  for (const [options, props] of [[{ loop: true }, {}], [{}, { loop: true }]]) for (const [time, frame] of [[0.35, 3], [1.25, 9], [1.55, 0], [1.85, 3]]) {
    const [r] = await at('long-sound.mp4', time, 16, 16, options, props);
    assert.ok(Math.abs(r - 24 * frame) <= 3, `frame ${frame} at ${time}s, not ${(r / 24).toFixed(1)}`);
  }
});

test('a file that does not say how long it is, as a browser records them, lasts as long as what is in it', { skip: noFfmpeg }, async () => {
  writeFileSync(file('recorded.webm'), execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', numbered(24, 10, 1), '-f', 'lavfi', '-i', 'sine=d=1.5', '-c:v', 'libvpx', '-c:a', 'libopus', '-f', 'webm', 'pipe:1'], { maxBuffer: 16 << 20 }));
  const picture = video(file('recorded.webm')), sound = audio(file('recorded.webm'));
  const renderer = await createRenderer(composition({ size: [32, 32], fps: 20, layers: [layer(picture, { fit: 'fill' }), sound] }), { log: silentLogger });
  await renderer.close();
  for (const length of [picture.duration!, sound.duration!, ...renderer.audio().map(({ duration }) => duration)]) assert.ok(Math.abs(length - 1.5) < 0.05, `${length} s`);
  assert.equal(renderer.audio().length, 2);
});

test('what gives its clock for its frames a second, as a browser\'s recordings do, is not decoded at that', { skip: noFfmpeg || process.platform === 'win32' }, async () => {
  const script = file('thousand.sh'), was = process.env.FFPROBE_PATH, path = file('thousand.mp4');
  ffmpeg('-i', file('thirty.mp4'), '-c', 'copy', path);
  writeFileSync(script, `#!/bin/sh\n'${was || 'ffprobe'}' "$@" | sed -E 's#("(r|avg)_frame_rate": ")[^"]*#\\11000/1#'\n`);
  chmodSync(script, 0o755);
  process.env.FFPROBE_PATH = script;
  try {
    assert.equal(probe(path).video!.fps, 1000);
    assert.equal(videoStream(path, probe(path)).rate, 120);
    for (const [time, frame] of [[0, 0], [0.1, 3], [0.55, 16], [0.95, 28]] as const) {
      const [r] = await at('thousand.mp4', time);
      assert.ok(Math.abs(r - 8 * frame) <= 3, `frame ${frame} at ${time}s, not ${(r / 8).toFixed(1)}`);
    }
  } finally { if (was === undefined) delete process.env.FFPROBE_PATH; else process.env.FFPROBE_PATH = was; }
});

test('pixels that are not square are made so, and HD that does not name its colors has those of HD', { skip: noFfmpeg }, async () => {
  ffmpeg('-f', 'lavfi', '-i', 'color=c=red:s=24x32:r=10:d=0.5', '-vf', 'setsar=4/3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', file('narrow.mp4'));
  ffmpeg('-display_rotation', '90', '-i', file('narrow.mp4'), '-c', 'copy', file('narrow-turned.mp4'));
  for (const [name, size] of [['narrow.mp4', { width: 32, height: 32 }], ['narrow-turned.mp4', { width: 32, height: 32 }], ['flat.mp4', { width: 64, height: 16 }]] as const) {
    const source = video(file(name)), renderer = await createRenderer(composition({ size: [32, 32], fps: 10, layers: [source] }), { log: silentLogger });
    assert.deepEqual(source.size, size, name);
    assert.equal((await renderer.frame(1)).ctx.getImageData(2, 16, 1, 1).data[3], 255, name);
    await renderer.close();
  }
  for (const [height, matrix] of [[720, 'bt709'], [360, 'bt601']] as const) {
    const name = `untagged-${height}.mp4`;
    ffmpeg('-f', 'lavfi', '-i', `color=c=0x20a060:s=640x${height}:r=10:d=0.3,format=rgb24`, '-vf', `scale=out_color_matrix=${matrix},format=yuv420p,setparams=colorspace=unknown:color_primaries=unknown:color_trc=unknown`, '-c:v', 'libx264', '-qp', '4', file(name));
    const [r, g, b] = await at(name, 0.1);
    assert.ok([r - 0x20, g - 0xa0, b - 0x60].every(off => Math.abs(off) <= 3), `${name}: ${[r, g, b]}`);
  }
});

test('what was filmed in HDR has the colors it has on a screen', { skip: noFfmpeg || !hasFilter('zscale') || !hasFilter('tonemap') }, async () => {
  // (the signal of HLG and of PQ, and what a browser shows of it: a face in the sun, a green, and white paper)
  for (const [curve, signal, meant] of [['arib-std-b67', [0.75, 0.6, 0.5], [213, 126, 105]], ['arib-std-b67', [0.3, 0.7, 0.3], [0, 182, 44]], ['arib-std-b67', [0.75, 0.75, 0.75], [191, 191, 191]], ['smpte2084', [0.5, 0.5, 0.5], [153, 153, 153]]] as const) {
    const [r, g, b] = signal, y = 0.2627 * r + 0.678 * g + 0.0593 * b, yuv = [64 + 876 * y, 512 + 896 * (b - y) / 1.8814, 512 + 896 * (r - y) / 1.4746].map(Math.round);
    for (const size of ['32x32', '1400x901']) {
      ffmpeg('-f', 'lavfi', '-i', `color=s=${size}:r=10:d=0.3,format=yuv444p10le,lutyuv=y=${yuv[0]}:u=${yuv[1]}:v=${yuv[2]}`, '-c:v', 'ffv1', '-colorspace', 'bt2020nc', '-color_primaries', 'bt2020', '-color_trc', curve, '-color_range', 'tv', file('bright.mkv'));
      const made = await at('bright.mkv', 0.1);
      assert.ok(meant.every((value, i) => Math.abs(made[i] - value) <= 12), `${curve} ${signal} at ${size}: ${made}, not ${meant}`);
    }
  }
});

test('a large picture is decoded no larger than it is shown, which looks the same', { skip: noFfmpeg || process.platform === 'win32' }, async () => {
  const log = file('ffmpegs.log'), script = file('ffmpeg.sh'), was = process.env.FFMPEG_PATH;
  writeFileSync(script, `#!/bin/sh\necho "$*" >> '${log}'\nexec '${was || 'ffmpeg'}' "$@"\n`);
  chmodSync(script, 0o755);
  ffmpeg('-f', 'lavfi', '-i', 'testsrc2=s=1600x1000:r=10:d=0.6', '-vf', 'format=yuv444p,setparams=colorspace=smpte170m', '-c:v', 'libx264', '-qp', '2', file('large.mp4'));
  ffmpeg('-i', file('large.mp4'), '-vf', "select='eq(n,3)'", '-frames:v', '1', file('large.png'));
  ffmpeg('-i', file('thirty.mp4'), '-vf', 'scale=1280:800:flags=neighbor,setparams=colorspace=smpte170m', '-c:v', 'libx264', '-qp', '0', file('large-thirty.mp4'));
  process.env.FFMPEG_PATH = script;
  const drawn = async (source: Source, size: [number, number]) => {
    const renderer = await createRenderer(composition({ size, fps: 10, duration: 0.5, layers: [layer(source, { fit: 'fill' })] }), { log: silentLogger });
    try { return (await renderer.frame(3)).ctx.getImageData(0, 0, ...size).data; } finally { await renderer.close(); }
  };
  try {
    for (const [shown, scale] of [[1, ''], [0.6, ''], [0.5, '800:500'], [0.3, '800:500'], [0.25, '400:250'], [0.1, '400:250']] as const) {
      const size: [number, number] = [1600 * shown, 1000 * shown];
      writeFileSync(log, '');
      const made = await drawn(video(file('large.mp4')), size), meant = await drawn(image(file('large.png')), size);
      assert.equal(/scale=(\d+:\d+)/.exec(readFileSync(log, 'utf8'))?.[1] ?? '', scale, `shown at ${shown}`);
      let off = 0;
      for (let i = 0; i < made.length; i++) off += Math.abs(made[i] - meant[i]);
      assert.ok(off / made.length < 3, `shown at ${shown} it is ${(off / made.length).toFixed(2)} off`);
    }
    // it grows past that, and the frames go on where they were
    const renderer = await createRenderer(composition({ size: [1280, 800], fps: 30, duration: 1, layers: [layer(video(file('large-thirty.mp4')), { scale: time => 0.2 + 0.6 * time })] }), { log: silentLogger });
    writeFileSync(log, '');
    for (let index = 0; index < 30; index++) { const [red] = (await renderer.frame(index)).ctx.getImageData(640, 400, 1, 1).data; assert.ok(Math.abs(red - 8 * index) <= 3, `frame ${index} is ${(red / 8).toFixed(1)}`); }
    await renderer.close();
    assert.equal(readFileSync(log, 'utf8').split('\n').length - 1, 3);
  } finally { if (was === undefined) delete process.env.FFMPEG_PATH; else process.env.FFMPEG_PATH = was; }
});

test('a clip that is over keeps no decoder, one that comes back is right, and a file is looked into once', { skip: noFfmpeg || process.platform === 'win32' }, async () => {
  const log = file('probes.log'), script = file('ffprobe.sh'), was = process.env.FFPROBE_PATH;
  writeFileSync(log, '');
  writeFileSync(script, `#!/bin/sh\necho one >> '${log}'\nexec '${was || 'ffprobe'}' "$@"\n`);
  chmodSync(script, 0o755);
  // (large enough that what is not drawn yet does not fit the pipe: a decoder nobody stops then waits there for good)
  ffmpeg('-i', file('thirty.mp4'), '-vf', 'scale=256:256:flags=neighbor', '-c:v', 'libx264', '-qp', '0', file('cuts.mp4'));
  process.env.FFPROBE_PATH = script;
  const count = 4, each = 6, from = (clip: number) => (clip * 11) % 24;
  const running = () => { try { return execFileSync('pgrep', ['-P', String(process.pid)], { encoding: 'utf8' }).trim().split('\n').length; } catch { return 0; } };
  const layers = Array.from({ length: count }, (_, i) => layer(video(file('cuts.mp4')), { start: i * each / 30, duration: each / 30, trim: from(i) / 30, fit: 'fill' }));
  const renderer = await createRenderer(composition({ size: [32, 32], fps: 30, duration: count * each / 30, layers }), { log: silentLogger });
  try {
    assert.ok(readFileSync(log, 'utf8').split('\n').length - 1 <= 2, 'not once for every clip');
    const shows = async (index: number) => { const red = (await renderer.frame(index)).ctx.getImageData(16, 16, 1, 1).data[0], frame = from(Math.floor(index / each)) + index % each; assert.ok(Math.abs(red - 8 * frame) <= 3, `frame ${index} is ${(red / 8).toFixed(1)} of the file, not ${frame}`); };
    for (let index = 0; index < count * each; index++) await shows(index);
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal(running(), 1, 'decoders still there in the last clip');
    for (const index of [3, 20, 4]) await shows(index);
  } finally {
    await renderer.close();
    if (was === undefined) delete process.env.FFPROBE_PATH; else process.env.FFPROBE_PATH = was;
  }
});
