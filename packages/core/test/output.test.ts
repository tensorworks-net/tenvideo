// Output formats and what render() does around them: sound files, AV1, mp4's options, GIF loops, picture
// sequences, stills by extension, file naming, sizes made even, and what happens when things fail.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import {
  aac, audio, av1, composition, consoleLogger, createCanvas, ffmpegSink, flac, FrameStoreWriter, frameSpan, gif, hasEncoder, jpegSequence, layer, loadImage, mp3, mp4,
  outputPaths, paint, parseBitrate, pngSequence, probe, readStore, render, renderStill, silentLogger, solid, wav, webpSequence, type OutputFormat
} from '../src/index.ts';
import { near, noFfmpeg } from './helpers.ts';

const dir = mkdtempSync(join(tmpdir(), 'tenvideo-output-'));
after(() => rmSync(dir, { recursive: true, force: true }));
const quiet = { log: silentLogger };

const moving = (duration = 1, size: [number, number] = [64, 36]) => composition({
  name: 'moving', size, fps: 10, duration,
  layers: [solid('#204080'), paint((ctx, frame) => { ctx.fillStyle = '#fff'; ctx.fillRect(frame.time * 60, 0, 4, size[1]); })]
});
let toneFile: string | undefined;
const tone = () => {
  if (!toneFile) { toneFile = join(dir, 'tone.wav'); execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3', toneFile]); }
  return toneFile;
};
// a tone from 1 s to 2 s of a 3 s composition
const beep = () => composition({ name: 'beep', size: [64, 36], fps: 10, duration: 3, layers: [solid('#000'), layer(audio(tone()), { start: 1, duration: 1 })] });
// loudness of each half second of a file
const levels = (file: string, count: number) => Array.from({ length: count }, (_, i) => {
  const out = spawnSync('ffmpeg', ['-v', 'info', '-ss', String(i * 0.5), '-t', '0.5', '-i', file, '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
  return Number(out.match(/mean_volume: (-?[\d.]+|-inf)/)?.[1].replace('-inf', '-99'));
});
const loud = (level: number) => level > -30, silent = (level: number) => level < -50;
const decode = async (file: string) => {
  const picture = await loadImage(file), canvas = createCanvas(picture.width, picture.height), ctx = canvas.getContext('2d');
  ctx.drawImage(picture, 0, 0);
  return (x: number, y: number) => [...ctx.getImageData(x, y, 1, 1).data] as [number, number, number, number];
};

test('the sound alone, as WAV, MP3, AAC and FLAC, beside the video', { skip: noFfmpeg }, async () => {
  const wanted = [mp4(), wav(), ...(hasEncoder('libmp3lame') ? [mp3()] : []), aac(), flac()];
  const result = await render(beep(), { ...quiet, out: join(dir, 'beep', 'film.mp4'), formats: wanted });
  assert.deepEqual(result.problems, []);
  assert.deepEqual(result.files.map(file => file.path.split('/').pop()), ['film.mp4', 'film.wav', ...(hasEncoder('libmp3lame') ? ['film.mp3'] : []), 'film.m4a', 'film.flac']);
  const codecs = result.files.slice(1).map(file => probe(file.path).audio!.codec);
  assert.deepEqual(codecs, ['pcm_s16le', ...(hasEncoder('libmp3lame') ? ['mp3'] : []), 'aac', 'flac']);
  const wavFile = result.files[1].path;
  assert.ok(Math.abs(probe(wavFile).duration - 3) < 0.01, 'as long as the composition');
  const [a, b, c, d, e, f] = levels(wavFile, 6);
  assert.ok(silent(a) && silent(b) && loud(c) && loud(d) && silent(e) && silent(f), `silent, then loud from 1 s to 2 s: ${[a, b, c, d, e, f]}`);
  // a sound file of nothing is a mistake
  await assert.rejects(render(moving(), { ...quiet, out: join(dir, 'none.wav'), formats: [wav()] }), /has no sound: there is nothing to write as wav/);
  await assert.rejects(render(beep(), { ...quiet, out: join(dir, 'muted.wav'), formats: [wav()], muted: true }), /has been muted/);
});

test('a stretch keeps its sound where it was', { skip: noFfmpeg }, async () => {
  // 0.5 s to 2.5 s of the beep: the tone is heard from 0.5 s to 1.5 s of the file
  const result = await render(beep(), { ...quiet, out: join(dir, 'stretch.wav'), formats: [wav()], range: [0.5, 2.5] });
  assert.ok(Math.abs(result.files[0].info!.duration - 2) < 0.01);
  const [a, b, c, d] = levels(result.files[0].path, 4);
  assert.ok(silent(a) && loud(b) && loud(c) && silent(d), `silent, loud, loud, silent: ${[a, b, c, d]}`);
  // and in frames: 15 to 24 is 1.5 s to 2.5 s
  const frames = await render(beep(), { ...quiet, out: join(dir, 'frames.wav'), formats: [wav()], frameRange: [15, 24] });
  const [g, h] = levels(frames.files[0].path, 2);
  assert.ok(loud(g) && silent(h), `loud, then silent: ${[g, h]}`);
  assert.deepEqual(frameSpan(30, 10, { frameRange: [15, 24] }), [15, 25]);
  assert.throws(() => frameSpan(30, 10, { frameRange: [40, 50] }), /there is no frame 40/);
  // muted, a video has no sound and is not expected to
  const muted = await render(beep(), { ...quiet, out: join(dir, 'muted.mp4'), muted: true });
  assert.deepEqual(muted.problems, []);
  assert.equal(muted.files[0].info!.audio, undefined);
});

test('AV1, and mp4 at 4:4:4, at a bitrate, at a preset', { skip: noFfmpeg }, async () => {
  const wanted: OutputFormat[] = [mp4({ chroma: '4:4:4', encoder: 'software' }), mp4({ codec: 'hevc', chroma: '4:4:4', encoder: 'software' })];
  if (hasEncoder('libsvtav1') || hasEncoder('libaom-av1')) wanted.push(av1());
  const result = await render(moving(1, [64, 64]), { ...quiet, out: join(dir, 'codecs'), formats: wanted });
  assert.deepEqual(result.problems, []);
  const videos = result.files.map(file => file.info!.video!);
  assert.deepEqual([videos[0].codec, videos[0].pixelFormat, videos[0].profile], ['h264', 'yuv444p', 'High 4:4:4 Predictive']);
  assert.deepEqual([videos[1].codec, videos[1].pixelFormat], ['hevc', 'yuv444p10le']);
  if (videos[2]) assert.deepEqual([videos[2].codec, videos[2].pixelFormat], ['av1', 'yuv420p10le']);
  // 4:4:4 needs no even size
  assert.equal(mp4({ chroma: '4:4:4' }).even, false);
  // a bitrate: a busy picture comes out near it, not at the quality number's size
  const noisy = composition({ name: 'noisy', size: [320, 180], fps: 30, duration: 2, layers: [paint((ctx, frame) => {
    for (let y = 0; y < 180; y += 4) for (let x = 0; x < 320; x += 4) { ctx.fillStyle = `hsl(${(x * 7 + y * 13 + frame.frame * 37) % 360}, 80%, 50%)`; ctx.fillRect(x, y, 4, 4); }
  })] });
  const low = await render(noisy, { ...quiet, out: join(dir, 'low.mp4'), formats: [mp4({ bitrate: '300k', preset: 'veryfast', encoder: 'software' })] });
  const rate = low.files[0].info!.bitRate;
  assert.ok(rate > 150_000 && rate < 500_000, `about 300 kbit/s: ${rate}`);
  assert.equal(parseBitrate('8M'), 8_000_000);
  assert.equal(parseBitrate(' 2500k'), 2_500_000);
  assert.throws(() => parseBitrate('fast'), /not a bitrate/);
  assert.throws(() => mp4({ preset: 'quick' as never }), /preset is one of/);
});

test('hardware encoders are tried, and one that is asked for and missing says so', { skip: noFfmpeg }, async () => {
  // (auto uses a GPU where one works and x264 where none does; VAAPI by name, where there is none, is an error that
  // says what to do)
  const result = await render(moving(1, [256, 256]), { ...quiet, out: join(dir, 'auto.mp4'), formats: [mp4({ encoder: 'auto' })] });
  assert.deepEqual(result.problems, []);
  if (!existsSync('/dev/dri/renderD128')) await assert.rejects(render(moving(1, [256, 256]), { ...quiet, out: join(dir, 'vaapi.mp4'), formats: [mp4({ encoder: 'vaapi' })] }), /no working h264_vaapi.*use encoder: 'auto' or 'software'/);
  // a small frame never goes to hardware (a GTX 1060's NVENC refuses 32×32): auto encodes it with x264, and a GPU
  // insisted on says why it cannot
  const small = await render(moving(1, [32, 32]), { ...quiet, out: join(dir, 'small.mp4'), formats: [mp4({ encoder: 'auto' })] });
  assert.deepEqual(small.problems, []);
  await assert.rejects(render(moving(1, [32, 32]), { ...quiet, out: join(dir, 'small-gpu.mp4'), formats: [mp4({ encoder: 'gpu' })] }), /32×32 is too small for the hardware encoders/);
  assert.throws(() => mp4({ encoder: 'cuda' as never }), /encoder is one of/);
});

// the loop count a GIF carries: undefined when it plays once (it has no loop block then)
const loops = (file: string) => {
  const bytes = readFileSync(file), at = bytes.indexOf('NETSCAPE2.0');
  return at < 0 ? undefined : bytes.readUInt16LE(at + 13);
};

test('a GIF plays for ever, once, or so many times, and is the picture over black', { skip: noFfmpeg }, async () => {
  const forever = await render(moving(), { ...quiet, out: join(dir, 'forever.gif'), formats: [gif()] });
  const once = await render(moving(), { ...quiet, out: join(dir, 'once.gif'), formats: [gif({ loop: false })] });
  const thrice = await render(moving(), { ...quiet, out: join(dir, 'thrice.gif'), formats: [gif({ loop: 3 })] });
  assert.deepEqual([loops(forever.files[0].path), loops(once.files[0].path), loops(thrice.files[0].path)], [0, undefined, 2]);
  assert.throws(() => gif({ loop: 0 }), /how many times it plays/);
  // half-transparent red over nothing: dark red, as in an MP4, not a hole and not a darkened edge in a hole
  const comp = composition({ name: 'see-through', size: [64, 36], fps: 10, duration: 0.3, layers: [layer(solid('#ff0000', { size: [32, 36] }), { position: [16, 18], opacity: 0.5 })] });
  const result = await render(comp, { ...quiet, out: join(dir, 'see-through.gif'), formats: [gif()] });
  const at = await decode(result.files[0].path);
  near(at(10, 18), [128, 0, 0, 255], 12, 'half red over black');
  near(at(50, 18), [0, 0, 0, 255], 4, 'black beside it');
});

test('JPEG and WebP frames, and a folder that is written again', { skip: noFfmpeg }, async () => {
  const wanted = [jpegSequence({ quality: 95 }), ...(hasEncoder('libwebp') ? [webpSequence()] : [])];
  const result = await render(moving(), { ...quiet, out: join(dir, 'pictures'), formats: wanted });
  assert.deepEqual(result.problems, []);
  const jpegs = readdirSync(join(dir, 'pictures', 'moving_jpeg')).filter(name => name.endsWith('.jpg')).sort();
  assert.equal(jpegs.length, 10);
  const at = await decode(join(dir, 'pictures', 'moving_jpeg', '000005.jpg'));
  near(at(10, 18), [0x20, 0x40, 0x80, 255], 6, 'the background');
  near(at(32, 18), [255, 255, 255, 255], 12, 'the bar');
  if (wanted[1]) assert.equal(readdirSync(join(dir, 'pictures', 'moving_webp')).filter(name => name.endsWith('.webp')).length, 10);
  // a shorter render into the same folder leaves no frames of the longer one behind (and other files alone)
  const folder = join(dir, 'again');
  await render(moving(1), { ...quiet, out: folder, formats: [pngSequence()] });
  writeFileSync(join(folder, 'notes.txt'), 'mine');
  const short = await render(moving(0.5), { ...quiet, out: folder, formats: [pngSequence()] });
  assert.deepEqual(short.problems, []);
  assert.deepEqual(readdirSync(folder).sort(), ['000000.png', '000001.png', '000002.png', '000003.png', '000004.png', 'notes.txt']);
  assert.deepEqual(readdirSync(dir).filter(name => name.includes('.part-')), [], 'nothing left over');
});

test('a still as PNG, JPEG or WebP, at any moment up to the very end', async () => {
  const comp = composition({ name: 'end', size: [64, 36], fps: 10, duration: 2, layers: [solid('#fff'), layer(solid('#f00'), { start: 1.9 })] });
  const jpeg = await renderStill(comp, 2, { ...quiet, out: join(dir, 'end.jpg') });
  assert.deepEqual([...jpeg.subarray(0, 3)], [0xff, 0xd8, 0xff], 'a JPEG');
  near((await decode(join(dir, 'end.jpg')))(30, 18), [255, 0, 0, 255], 8, 'the last frame, at the very end');
  const webp = await renderStill(comp, 'end', { ...quiet, out: join(dir, 'end.webp'), quality: 80 });
  assert.equal(webp.subarray(8, 12).toString(), 'WEBP');
  near((await decode(join(dir, 'end.webp')))(30, 18), [255, 0, 0, 255], 8);
  await renderStill(comp, 0, { ...quiet, out: join(dir, 'start.png') });
  near((await decode(join(dir, 'start.png')))(30, 18), [255, 255, 255, 255], 2, 'white before the red starts');
  await assert.rejects(renderStill(comp, 2.5, quiet), /no frame at 2.5s: end is 2s long/);
  await assert.rejects(renderStill(comp, 1, { ...quiet, out: join(dir, 'x.gif') }), /as .png, .jpg or .webp/);
});

test('files are named for each format; a width or height makes the other side even', { skip: noFfmpeg }, async () => {
  const formats = [mp4(), wav(), mp4({ codec: 'hevc' }), pngSequence()];
  assert.deepEqual(outputPaths(formats, '/x/film.mp4', 'Film').map(path => path.slice(3)), ['film_mp4.mp4', 'film.wav', 'film_hevc.mp4', 'film']);
  assert.deepEqual(outputPaths([mp4(), wav()], '/x/out', 'My Film').map(path => path.slice(3)), ['out/my-film.mp4', 'out/my-film.wav']);
  assert.deepEqual(outputPaths([wav()], '/x/a.wav', 'f'), ['/x/a.wav']);
  // 50 px wide is 28.1 high: 28, which 4:2:0 can take
  const narrow = await render(moving(), { ...quiet, out: join(dir, 'narrow.mp4'), width: 50 });
  assert.deepEqual([narrow.width, narrow.height, narrow.problems], [50, 28, []]);
  const tall = await render(moving(), { ...quiet, out: join(dir, 'tall.gif'), formats: [gif()], height: 21 });
  assert.deepEqual([tall.width, tall.height], [37, 21], 'a GIF does not need it even');
  await assert.rejects(render(moving(), { ...quiet, out: join(dir, 'odd.mp4'), width: 51 }), /must be even/);
  await assert.rejects(render(moving(), { ...quiet, out: join(dir, 'both.mp4'), width: 50, scale: 2 }), /not both/);
  await assert.rejects(render(moving(), { ...quiet, out: join(dir, 'shape.mp4'), width: 64, height: 64 }), /not the shape of the composition/);
});

test('a render that fails leaves the file from before; FFmpeg stopping early is reported', { skip: noFfmpeg }, async () => {
  const out = join(dir, 'kept.mp4');
  await render(moving(), { ...quiet, out });
  const before = readFileSync(out);
  const broken = composition({ name: 'broken', size: [64, 36], fps: 10, duration: 2, layers: [paint((_, frame) => { if (frame.frame === 12) throw new Error('frame 12 is broken'); })] });
  await assert.rejects(render(broken, { ...quiet, out }), /frame 12 is broken/);
  // (the abort removes its part file once FFmpeg has gone)
  await new Promise(resolve => setTimeout(resolve, 200));
  assert.ok(readFileSync(out).equals(before), 'the earlier file is untouched');
  assert.deepEqual(readdirSync(dir).filter(name => name.includes('.part-')), []);
  // an encoder that stops after two frames, with many more to come
  const short: OutputFormat = { name: 'short', extension: '.mp4', alpha: false, even: true, description: 'stops early', open: (path, context) => ffmpegSink(path, context, { label: 'two frames', video: ['-c:v', 'libx264', '-frames:v', '2'], audio: false }) };
  await assert.rejects(render(moving(4, [256, 144]), { ...quiet, out: join(dir, 'short.mp4'), formats: [short] }), /two frames: FFmpeg stopped before the last frame/);
  // and one that fails outright says what FFmpeg said
  const bad: OutputFormat = { ...short, name: 'bad', open: (path, context) => ffmpegSink(path, context, { label: 'bad codec', video: ['-c:v', 'no-such-codec'], audio: false }) };
  await assert.rejects(render(moving(4, [256, 144]), { ...quiet, out: join(dir, 'bad.mp4'), formats: [bad] }), /bad codec failed \(exit \d+\):\n.*no-such-codec/s);
});

test('a frame store is replaced whole, and a failed write is an error, not a crash', async () => {
  const store = join(dir, 'store');
  const write = async (colour: number, count: number) => {
    const writer = new FrameStoreWriter(store, { fps: 10, key: `k${colour}` });
    for (let i = 0; i < count; i++) {
      const canvas = createCanvas(4, 4), ctx = canvas.getContext('2d');
      ctx.fillStyle = `rgb(${colour}, 0, 0)`; ctx.fillRect(0, 0, 4, 4);
      await writer.write(canvas.toBuffer('image/png'));
    }
    return writer;
  };
  await (await write(100, 3)).finish({ width: 4, height: 4 });
  assert.equal(readStore(store)!.key, 'k100');
  // a second store being written leaves the first readable until it is finished
  const second = await write(200, 5);
  assert.equal(readStore(store)!.frames, 3, 'the old one, while the new one is written');
  await second.finish({ width: 4, height: 4 });
  assert.deepEqual([readStore(store)!.key, readStore(store)!.frames], ['k200', 5]);
  assert.deepEqual(readdirSync(dir).filter(name => name.startsWith('store.')), [], 'no folders left beside it');
  // an abandoned one changes nothing
  (await write(50, 2)).abort();
  assert.equal(readStore(store)!.key, 'k200');
  // a write that fails (its folder taken away) is reported by the next call
  const failing = await write(10, 0);
  rmSync((failing as unknown as { part: string }).part, { recursive: true, force: true });
  await assert.rejects((async () => { for (let i = 0; i < 10; i++) await failing.write(Buffer.alloc(10)); await failing.finish({ width: 4, height: 4 }); })(), /ENOENT/);
  assert.equal(readStore(store)!.key, 'k200');
});

test('the progress line holds everything under way, and a log file is not flooded', () => {
  const lines: string[] = [];
  const stream = { isTTY: false, write(text: string) { lines.push(text); return true; } } as unknown as NodeJS.WriteStream;
  const log = consoleLogger({ stream });
  for (let i = 1; i <= 300; i++) { log.progress('rendering', i, 300); log.progress('encoding H.264', i - 1, 300); }
  log.end();
  assert.ok(lines.length <= 3, `a line now and then, not one per frame (${lines.length})`);
  assert.match(lines.at(-1)!, /rendering 300\/300 \(100%\).* · encoding H\.264 29\d\/300/);
  const tty: string[] = [];
  const terminal = consoleLogger({ stream: { isTTY: true, write(text: string) { tty.push(text); return true; } } as unknown as NodeJS.WriteStream });
  terminal.progress('rendering', 1, 10); terminal.progress('encoding', 1, 10); terminal.progress('rendering', 2, 10);
  assert.ok(tty.every(text => text.startsWith('\r')), 'rewritten in place, with no new lines between labels');
});
