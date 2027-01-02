// Sound: levels that change over time, pitch, reversed and looping layers, remaps, and sound mapped through nested
// groups. The mapping is checked as numbers; the mix is played by FFmpeg and measured, window by window.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import {
  audio, audioClip, audioMix, composition, createRenderer, group, keyframes, layer, layerAudio, levelExpression, paint, render, renderSound, silentLogger,
  tween, video, wiggle, type AudioClip, type AudioMixOptions, type Source
} from '../src/index.ts';
import { noFfmpeg } from './helpers.ts';

const dir = mkdtempSync(join(tmpdir(), 'tenvideo-audio-'));
after(() => rmSync(dir, { recursive: true, force: true }));
const file = (name: string) => join(dir, name);
const make = (name: string, expression: string, seconds: number) =>
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `aevalsrc='${expression}':s=48000:d=${seconds}`, file(name)]);

before(() => {
  if (noFfmpeg) return;
  make('tone.wav', '0.5*sin(2*PI*1000*t)', 3);                                // steady, 0.354 RMS
  make('steps.wav', 'if(lt(t,1),0.5,0.1)*sin(2*PI*440*t)', 2);                // loud for a second, then quiet
  make('burst.wav', 'if(lt(t,0.2),0.5,0)*sin(2*PI*1000*t)', 0.5);            // a fifth of a second of tone, then silence
  make('a440.wav', '0.5*sin(2*PI*440*t)', 2);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=16x16:r=10:d=0.5', '-i', file('burst.wav'), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'pcm_s16le', '-shortest', file('burst.mov')]);
});

// The sound a composition brings, mixed by FFmpeg: mono samples at `rate`
async function heard(comp: Source, options: AudioMixOptions & { rate?: number } = {}): Promise<{ samples: Float32Array; rate: number; clips: AudioClip[] }> {
  const renderer = await createRenderer(comp, { log: silentLogger });
  const clips = renderer.audio(), duration = renderer.duration;
  await renderer.close();
  return { ...mix(clips, duration, options), clips };
}
function mix(clips: readonly AudioClip[], duration: number, { rate = 8000, ...options }: AudioMixOptions & { rate?: number } = {}) {
  const graph = audioMix(clips, duration, 0, options);
  assert.ok(graph, 'there is sound');
  const raw = execFileSync('ffmpeg', ['-v', 'error', ...graph.inputs.flat(), '-filter_complex', graph.filter, '-map', '[aout]', '-ac', '1', '-ar', String(rate), '-f', 'f32le', 'pipe:1'], { maxBuffer: 1 << 30 });
  return { samples: new Float32Array(raw.buffer, raw.byteOffset, raw.length / 4), rate };
}
// the RMS level of the tenth of a second around `time`
const level = ({ samples, rate }: { samples: Float32Array; rate: number }, time: number, width = 0.1) => {
  const from = Math.round((time - width / 2) * rate), to = Math.round((time + width / 2) * rate);
  let sum = 0;
  for (let i = from; i < to; i++) sum += (samples[i] ?? 0) ** 2;
  return Math.sqrt(sum / (to - from));
};
// cycles a second, from how often the sound crosses zero between two times
const pitchOf = ({ samples, rate }: { samples: Float32Array; rate: number }, from: number, to: number) => {
  let crossings = 0;
  for (let i = Math.round(from * rate) + 1; i < Math.round(to * rate); i++) if ((samples[i - 1] < 0) !== (samples[i] < 0)) crossings++;
  return crossings / 2 / (to - from);
};
const about = (actual: number, expected: number, tolerance: number, what: string) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${what}: ${actual.toFixed(4)}, not ${expected.toFixed(4)}`);
const FULL = 0.5 / Math.SQRT2;
const scene = (layers: Parameters<typeof composition>[0]['layers'], duration?: number) => composition({ size: [16, 16], fps: 10, duration, layers });

// ---- the mapping, as numbers ----

const noisy = (clips: AudioClip[], duration = 10): Source => Object.assign(paint(() => {}, { duration }), { audio: () => clips });

test('plain numbers make the graph they did (with the silence before a late clip made real)', () => {
  const graph = audioMix([audioClip('a.wav', { duration: 3, start: 1, volume: 0.5, fadeOut: 1, speed: 2 })], 5)!;
  assert.equal(graph.filter, '[1:a]aresample=48000:async=1:first_pts=0,atrim=start_sample=0:end_sample=297600,asetpts=PTS-STARTPTS,atempo=2,aformat=sample_fmts=fltp:channel_layouts=stereo,volume=0.5,afade=t=out:st=2:d=1,atrim=end_sample=144000,adelay=48000S:all=1,aresample=48000:async=1:first_pts=0,asetpts=N/SR/TB[a0];[a0]apad,atrim=end_sample=240000[aout]');
  // (in whole samples, an hour in as well)
  assert.match(audioMix([audioClip('a.wav', { duration: 1, start: 3599.123456 })], 3601)!.filter, /adelay=172757926S:all=1/);
  const [clip] = layerAudio(layer(noisy([audioClip('a.wav', { duration: 10 })]), { volume: 0.5 }), { start: 0, duration: 4 });
  assert.deepEqual(Object.keys(clip).sort(), ['duration', 'fadeIn', 'fadeOut', 'file', 'loop', 'speed', 'start', 'trim', 'volume'], 'nothing new on a plain clip');
});

test('a reversed layer plays its stretch of the file backwards, with its fades swapped', () => {
  const [clip] = layerAudio(layer(noisy([audioClip('a.wav', { duration: 10, fadeIn: 1 })]), { trim: 2, duration: 4, reverse: true, start: 1 }), { start: 1, duration: 4 });
  assert.deepEqual([clip.start, clip.duration, clip.trim, clip.reverse, clip.fadeIn, clip.fadeOut], [1, 4, 2, true, 0, 0]);
  const [whole] = layerAudio(layer(noisy([audioClip('a.wav', { duration: 4, fadeIn: 1 })]), { reverse: true }), { start: 0, duration: 4 });
  assert.deepEqual([whole.fadeIn, whole.fadeOut], [0, 1], 'what faded in at the start fades out at the end');
  // (twice reversed is forwards; the second layer cuts the backwards clip's far end, which is its start in the file)
  const inner = layer(noisy([audioClip('a.wav', { duration: 4 })], 4), { reverse: true });
  const box = Object.assign(paint(() => {}, { duration: 4 }), { audio: () => layerAudio(inner, { start: 0, duration: 4 }) });
  const [again] = layerAudio(layer(box, { reverse: true, trim: 1 }), { start: 0, duration: 3 });
  assert.deepEqual([again.start, again.duration, again.trim, again.reverse], [0, 3, 0, undefined]);
});

test('a looping layer\'s sound goes round with it', () => {
  // a source two seconds long whose sound is all of it: one clip that goes round its stretch of the file
  const [round] = layerAudio(layer(noisy([audioClip('a.wav', { duration: 2, trim: 5 })], 2), { loop: true, trim: 0.5, duration: 7 }), { start: 1, duration: 7 });
  assert.deepEqual([round.start, round.duration, round.trim, round.cycle], [1, 7, 5.5, { from: 5, length: 2 }]);
  // a click in the middle of each pass: once a pass
  const clicks = layerAudio(layer(noisy([audioClip('click.wav', { start: 1, duration: 0.1 })], 2), { loop: true, duration: 5 }), { start: 0, duration: 5 });
  assert.deepEqual(clicks.map(clip => clip.start), [1, 3]);
  assert.throws(() => layerAudio(layer(noisy([audioClip('click.wav', { start: 0.5, duration: 0.01 })], 1), { loop: true, duration: 1000 }), { start: 0, duration: 1000 }), /too many to mix/);
});

test('a frozen layer is silent; a remap is heard when it is a steady speed', () => {
  const sound = noisy([audioClip('a.wav', { duration: 10 })]);
  assert.equal(layerAudio(layer(sound, { freeze: 2 }), { start: 0, duration: 3 }).length, 0);
  assert.equal(layerAudio(layer(sound, { timeRemap: keyframes([[0, 0], [1, 1], [2, 1]]), duration: 2 }), { start: 0, duration: 2 }).length, 0, 'a hold is not');
  const [steady] = layerAudio(layer(sound, { timeRemap: time => 1 + 2 * time, duration: 2 }), { start: 0, duration: 2 });
  assert.deepEqual([steady.trim, steady.speed, steady.duration, steady.reverse], [1, 2, 2, undefined]);
  const [back] = layerAudio(layer(sound, { timeRemap: time => 3 - time, duration: 2 }), { start: 0, duration: 2 });
  assert.deepEqual([back.trim, back.speed, back.reverse], [1, 1, true]);
});

test('pitch adds up; keepPitch: false lets speed change it', () => {
  const sound = noisy([audioClip('a.wav', { duration: 10, pitch: 2 })]);
  assert.equal(layerAudio(layer(sound, { pitch: 3 }), { start: 0, duration: 4 })[0].pitch, 5);
  assert.equal(layerAudio(layer(sound, { speed: 2, keepPitch: false }), { start: 0, duration: 4 })[0].pitch, 14, 'an octave up for double speed');
  const shift = (options: AudioMixOptions, speed = 1, pitch = 12) => audioMix([audioClip('a.wav', { duration: 1, speed, pitch })], 1, 1, options)!.filter;
  assert.match(shift({ rubberband: true }), /rubberband=tempo=1:pitch=2:pitchq=quality/);
  assert.match(shift({ rubberband: false }), /aresample=48000:.*,asetrate=96000,aresample=48000,atempo=0\.5,/);
  assert.match(shift({ rubberband: true }, 2), /asetrate=96000,aresample=48000,aformat/, 'a tape\'s change is a resample, even with Rubber Band');
});

test('a level that changes is a short, shallow FFmpeg expression', () => {
  const evaluate = (expression: string, t: number) =>
    new Function('t', 'iff', 'lt', 'gte', `return ${expression.replace(/\bif\(/g, 'iff(')}`)(t, (c: number, a: number, b: number) => (c ? a : b), (a: number, b: number) => +(a < b), (a: number, b: number) => +(a >= b)) as number;
  const fade = tween(0, 1, { duration: 2, ease: 'easeInOutCubic' });
  const text = levelExpression(time => fade(time, { duration: 600, fps: 60 }), 600);
  assert.ok(text.length < 2000, `a fade in ten minutes of sound is a handful of points (${text.length} characters)`);
  for (const t of [0.5, 1, 1.5, 300]) about(evaluate(text, t), fade(t + 0.005, { duration: 600, fps: 60 }), 2e-3, `the fade at ${t}s`);
  const busy = wiggle(1, 0.4);
  const long = levelExpression(time => 0.5 + busy(time, { duration: 600, fps: 60 }), 600, { budget: 60_000 });
  assert.ok(long.length <= 60_000, `a busy one is drawn more roughly to fit (${long.length})`);
  let depth = 0, deepest = 0;
  for (const c of long) { if (c === '(') deepest = Math.max(deepest, ++depth); else if (c === ')') depth--; }
  assert.ok(deepest < 40, `nested ${deepest} deep, not thousands`);
  for (const t of [10, 123.4, 599]) about(evaluate(long, t), 0.5 + busy(t + 0.005, { duration: 600, fps: 60 }), 0.05, `the wiggle at ${t}s`);
});

// ---- the mix, measured ----

test('volume as a function of time fades the sound', { skip: noFfmpeg }, async () => {
  const sound = await heard(scene([layer(audio(file('tone.wav')), { volume: tween(0, 1, { duration: 2, ease: 'linear' }) })], 2));
  for (const time of [0.25, 0.75, 1.25, 1.75]) about(level(sound, time), FULL * (time / 2), 0.01, `at ${time}s`);
  // ducking: the music down to a quarter while a voice speaks, back up after
  const ducked = await heard(scene([layer(audio(file('tone.wav')), { volume: keyframes([[0, 1], [0.5, 1], [0.6, 0.25], [1.5, 0.25], [1.6, 1]]) })], 2.5));
  about(level(ducked, 0.3), FULL, 0.01, 'before');
  about(level(ducked, 1), FULL * 0.25, 0.01, 'under the voice');
  about(level(ducked, 2), FULL, 0.01, 'after');
});

test('a sound cut in two goes on in the second part at the very next sample, wherever the cut is', { skip: noFfmpeg }, () => {
  // (a tone that rises, so that no two stretches of it are alike; far into the file, the second part is not read from its start)
  const rising = "0.4*sin(2*PI*(200*t+3*t*t))";
  make('rising.wav', rising, 40);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=s=16x16:r=10:d=40', '-f', 'lavfi', '-i', `aevalsrc='${rising}':s=44100:d=40`, '-c:v', 'libx264', '-c:a', 'aac', file('rising.mp4')]);
  for (const name of ['rising.wav', 'rising.mp4']) {
    const whole = mix([audioClip(file(name), { start: 0.12345, trim: 1.001, duration: 30 })], 31, { rate: 48000 });
    for (const cut of [0.70711, 1.61803, 25.00002]) {
      const parts = mix([audioClip(file(name), { start: 0.12345, trim: 1.001, duration: cut }), audioClip(file(name), { start: 0.12345 + cut, trim: 1.001 + cut, duration: 30 - cut })], 31, { rate: 48000 });
      assert.equal(parts.samples.length, whole.samples.length);
      let worst = 0;
      for (let i = 0; i < whole.samples.length; i++) worst = Math.max(worst, Math.abs(whole.samples[i] - parts.samples[i]));
      assert.ok(worst < 1e-3, `${name} cut at ${cut}: the two differ by ${worst.toFixed(4)}`);
    }
  }
});

test('a clip whose speed changes ends when it should', { skip: noFfmpeg }, () => {
  for (const speed of [0.5, 1.37, 2]) {
    const { samples } = mix([audioClip(file('tone.wav'), { duration: 0.70711, speed })], 1, { rate: 48000 }), end = Math.round(0.70711 * 48000);
    assert.equal(samples.subarray(end).findIndex(value => value !== 0), -1, `at ${speed}× nothing is left after its end`);
    about(level({ samples, rate: 48000 }, 0.65), FULL, 0.03, `at ${speed}× it goes on until then`);
  }
});

test('a sound that begins after its file\'s picture is heard that much later', { skip: noFfmpeg }, async () => {
  const late = file('late-sound.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=s=16x16:r=10:d=1.5', '-itsoffset', '0.5', '-i', file('burst.wav'), '-map', '0:v', '-map', '1:a', '-c:v', 'libx264', '-c:a', 'aac', late]);
  const sound = await heard(scene([layer(video(late))], 1.5));
  about(level(sound, 0.25, 0.4), 0, 0.005, 'nothing before it');
  about(level(sound, 0.6), FULL, 0.02, 'then the burst');
  const trimmed = await heard(scene([layer(video(late), { trim: 0.3 })], 1));
  about(level(trimmed, 0.1), 0, 0.005, 'nothing before it when trimmed');
  about(level(trimmed, 0.3), FULL, 0.02, 'then the burst, trimmed');
});

test('more sounds than FFmpeg can be given at once are mixed all the same', { skip: noFfmpeg }, async () => {
  const loud = (i: number) => 0.2 + 0.2 * (i % 4), count = 820;
  const comp = scene(Array.from({ length: count }, (_, i) => layer(audio(file('tone.wav')), { start: i * 0.05, duration: 0.05, trim: (i % 50) * 0.05, volume: loud(i) })), count * 0.05);
  const made = await renderSound(comp, { log: silentLogger, out: file('many.m4a') });
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', made!, '-ac', '1', '-ar', '8000', '-f', 'f32le', 'pipe:1'], { maxBuffer: 1 << 28 });
  const sound = { samples: new Float32Array(raw.buffer, raw.byteOffset, raw.length / 4), rate: 8000 };
  for (const i of [0, 1, 98, 99, 100, 101, 399, 400, 699, 818, 819]) about(level(sound, i * 0.05 + 0.025, 0.02), FULL * loud(i), 0.02, `sound ${i}`);
  assert.deepEqual(readdirSync(dir).filter(name => name.startsWith('.')), [], 'nothing is left beside it');
});

test('levels and timing are mapped through nested groups with start, trim and speed', { skip: noFfmpeg }, async () => {
  // the source is loud for its first second; the inner layer starts 0.5 s into it; the outer one at 0.5 s, at
  // double speed: loud from 0.5 s to 0.75 s, then a quarter as loud until the file runs out at 1.75 s
  const inner = group({ layers: [layer(audio(file('tone.wav'), { volume: time => (time < 1 ? 1 : 0.25) }), { trim: 0.5 })] });
  const sound = await heard(scene([layer(inner, { start: 0.5, speed: 2 })], 2.5));
  about(level(sound, 0.25), 0, 0.005, 'nothing before it starts');
  about(level(sound, 0.62, 0.15), FULL, 0.02, 'loud');
  about(level(sound, 1.2), FULL * 0.25, 0.01, 'quieter');
  about(level(sound, 2), 0, 0.005, 'over when the file is');
  // (two clips mixed, one sped and late, one trimmed and later: each starts when it should)
  const two = await heard(scene([layer(audio(file('burst.wav')), { start: 0.6, speed: 2 }), layer(audio(file('burst.wav')), { start: 1.5, trim: 0.1 })], 2));
  about(level(two, 0.5), 0, 0.005, 'silence before the first');
  about(level(two, 0.65, 0.08), FULL, 0.03, 'the sped burst, a tenth of a second long');
  about(level(two, 1.45), 0, 0.005, 'silence between');
  about(level(two, 1.55, 0.08), FULL, 0.03, 'the trimmed burst');
  const fast = await heard(scene([layer(inner, { start: 0.5, speed: 2, volume: tween(1, 0, { duration: 1.25, ease: 'linear' }) })], 2.5));
  about(level(fast, 1.125), FULL * 0.25 * 0.5, 0.01, 'the outer layer\'s fade times the inner level');
});

test('a ten-minute clip with a busy level mixes, and every stretch of it is at its level', { skip: noFfmpeg }, async () => {
  const busy = wiggle(1, 0.4);
  const volume = (time: number) => 0.5 + busy(time, { duration: 600, fps: 10 });
  const comp = scene([layer(audio(file('tone.wav'), { loop: true }), { volume, duration: 600 })], 600);
  const renderer = await createRenderer(comp, { log: silentLogger });
  const clips = renderer.audio();
  await renderer.close();
  const graph = audioMix(clips, 600, 0)!;
  assert.ok(graph.filter.length < 100_000, `the graph fits on a command line (${graph.filter.length})`);
  const sound = mix(clips, 600);
  for (const time of [3, 61.5, 299.2, 450, 598]) about(level(sound, time, 0.05), FULL * volume(time), 0.02, `at ${time}s`);
});

test('a reversed layer, and a remap at a steady speed backwards, play the sound backwards', { skip: noFfmpeg }, async () => {
  for (const props of [{ reverse: true }, { timeRemap: (time: number) => 2 - time, duration: 2 }]) {
    const sound = await heard(scene([layer(audio(file('steps.wav')), props)], 2));
    about(level(sound, 0.5), 0.1 / Math.SQRT2, 0.01, 'the quiet second first');
    about(level(sound, 1.5), FULL, 0.01, 'then the loud one');
  }
  const held = await createRenderer(scene([layer(audio(file('steps.wav')), { freeze: 1 })], 2), { log: silentLogger });
  assert.equal(held.audio().length, 0, 'a frozen layer is silent');
  await held.close();
});

test('a looping layer repeats its sound, from where its trim says', { skip: noFfmpeg }, async () => {
  const sound = await heard(scene([layer(audio(file('burst.wav')), { loop: true, duration: 2 })], 2));
  for (const time of [0.1, 0.6, 1.1, 1.6]) about(level(sound, time), FULL, 0.02, `a burst at ${time}s`);
  for (const time of [0.35, 0.85, 1.35, 1.85]) about(level(sound, time), 0, 0.01, `silence at ${time}s`);
  const trimmed = await heard(scene([layer(audio(file('burst.wav')), { loop: true, trim: 0.4, duration: 2 })], 2));
  about(level(trimmed, 0.05, 0.08), 0, 0.01, 'the end of the first pass\'s silence');
  about(level(trimmed, 0.2), FULL, 0.02, 'then the burst, from the start of the next pass');
  about(level(trimmed, 1.2), FULL, 0.02, 'and every half second after');
  // a video's sound, looped by the video itself
  const looped = await heard(scene([layer(video(file('burst.mov'), { loop: true }), { duration: 2 })], 2));
  for (const time of [0.1, 1.1, 1.6]) about(level(looped, time), FULL, 0.02, `the video's burst at ${time}s`);
});

test('pitch moves the sound up without changing its length, with or without Rubber Band', { skip: noFfmpeg }, async () => {
  for (const rubberband of [true, false]) {
    const sound = await heard(scene([layer(audio(file('a440.wav'), { pitch: 12 }), {})], 2), { rubberband, rate: 48000 });
    about(pitchOf(sound, 0.4, 1.4), 880, 10, `an octave up (rubberband: ${rubberband})`);
    about(level(sound, 1.7), FULL, 0.05, `still sounding near the end (rubberband: ${rubberband})`);
  }
  const tape = await heard(scene([layer(audio(file('a440.wav')), { speed: 2, keepPitch: false })], 2), { rate: 48000 });
  about(pitchOf(tape, 0.2, 0.8), 880, 10, 'double speed on tape is an octave up');
  about(level(tape, 1.5), 0, 0.01, 'and over in half the time');
  const kept = await heard(scene([layer(audio(file('a440.wav')), { speed: 2 })], 2), { rate: 48000 });
  about(pitchOf(kept, 0.2, 0.8), 440, 10, 'double speed keeps its pitch by default');
});

test('a group shown longer than its timed layers keeps its untimed sound going', { skip: noFfmpeg }, async () => {
  const music = group({ layers: [audio(file('tone.wav'), { loop: true }), layer(paint(() => {}), { duration: 0.5 })] });
  const sound = await heard(scene([layer(music, { duration: 2 })], 2));
  about(level(sound, 1.5), FULL, 0.02, 'music after the group\'s own length');
});

test('a render with changing levels and pitch has its sound', { skip: noFfmpeg }, async () => {
  const comp = composition({ name: 'levels', size: [32, 32], fps: 10, duration: 1, layers: [layer(audio(file('a440.wav'), { pitch: -5 }), { volume: tween(0, 1) })] });
  const result = await render(comp, { log: silentLogger, out: file('levels.mp4') });
  assert.deepEqual(result.problems, []);
  assert.ok(result.files[0].info?.audio, 'with sound');
});
