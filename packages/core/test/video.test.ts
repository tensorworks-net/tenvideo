// Video files: transparency in each format that has it, GIF and APNG with their own frame timing, loops, a
// variable frame rate, a phone's sideways video, and the last frame of a file whose sound runs on. The files are
// made with FFmpeg first. Skipped where FFmpeg is not installed.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { composition, createRenderer, hasEncoder, layer, silentLogger, video, type VideoOptions } from '../src/index.ts';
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
