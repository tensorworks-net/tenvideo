import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { audio, composition, createRenderer, keyframes, layer, silentLogger, solid, type Source } from '@tensorworks-net/tenvideo';
import { drums, song } from '@tensorworks-net/tenvideo-synth';
import {
  analyser, audioSamples, bandEdges, bandLevels, beats, findBeats, findOnsets, level, loadAudio, meter, onsets, pulse, realFft, smoothPath, spectrum, syncOffset, waveform, waveformAt, windowFunction
} from '../src/index.ts';

const dir = mkdtempSync(join(tmpdir(), 'tenvideo-visualizer-'));
after(() => rmSync(dir, { recursive: true, force: true }));
const noFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0 ? false : 'FFmpeg is not installed';

// A sound made by FFmpeg from an expression of t (or one of its own sources), as a WAV
function made(name: string, graph: string): string {
  const file = join(dir, `${name}.wav`);
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', graph, '-c:a', 'pcm_f32le', file]);
  return file;
}
const tone = (hz: number, seconds: number) => made(`sine-${hz}`, `sine=frequency=${hz}:sample_rate=48000:duration=${seconds}`);
// a sine sweeping linearly from `from` to `to` Hz over `seconds`
const sweep = (from: number, to: number, seconds: number) =>
  made('sweep', `aevalsrc='0.5*sin(2*PI*(${from}*t+${(to - from) / (2 * seconds)}*t*t))':s=48000:d=${seconds}`);
// short bursts at each time, over a quiet low hum
const clicks = (times: number[], seconds: number, name = 'clicks') =>
  made(name, `aevalsrc='0.03*sin(2*PI*110*t)+0.7*sin(2*PI*2500*t)*(${times.map(at => `if(gte(t,${at}),exp(-(t-${at})*250),0)`).join('+')})':s=48000:d=${seconds}`);

type Rgba = [number, number, number, number];
async function frameAt(source: Source, time: number, points: [number, number][]): Promise<Rgba[]> {
  const renderer = await createRenderer(source, { log: silentLogger, cacheDir: dir });
  try {
    const surface = await renderer.frame(Math.round(time * renderer.fps));
    return points.map(([x, y]) => [...surface.ctx.getImageData(x, y, 1, 1).data] as Rgba);
  } finally { await renderer.close(); }
}
const bright = ([r, g, b]: Rgba) => (r + g + b) / 3;
const info = { duration: Infinity, fps: 60 };

test('the FFT agrees with a plain DFT', () => {
  const size = 64, input = Float64Array.from({ length: size }, (_, i) => Math.sin(i * 0.7) + 0.3 * Math.cos(i * 2.1) + (i % 5) * 0.1);
  const re = new Float64Array(size / 2 + 1), im = new Float64Array(size / 2 + 1);
  realFft(size).spectrum(input, re, im);
  for (let k = 0; k <= size / 2; k++) {
    let r = 0, m = 0;
    for (let n = 0; n < size; n++) { r += input[n] * Math.cos((2 * Math.PI * k * n) / size); m -= input[n] * Math.sin((2 * Math.PI * k * n) / size); }
    assert.ok(Math.abs(re[k] - r) < 1e-9 && Math.abs(im[k] - m) < 1e-9, `bin ${k}`);
  }
  assert.throws(() => realFft(100), /power of two/);
  assert.equal(windowFunction('hann', 8)[0], 0);
});

test('a decoded sine peaks in the right bin, at its amplitude', { skip: noFfmpeg }, async () => {
  const sound = await loadAudio(tone(1500, 2), { cacheDir: dir });
  assert.equal(sound.sampleRate, 48000);
  assert.ok(Math.abs(sound.duration - 2) < 0.01, `${sound.duration}`);
  const look = analyser(sound, 60, { fftSize: 4096 });
  const power = look.power(60);
  let best = 0;
  for (let k = 1; k < power.length; k++) if (power[k] > power[best]) best = k;
  assert.equal(best, Math.round(1500 / look.binHz));
  // (FFmpeg's sine is at an eighth of full scale)
  assert.ok(Math.abs(Math.sqrt(power[best]) - 0.125) < 0.01, `amplitude ${Math.sqrt(power[best])}`);
  // decoded once: the second time comes from the cache, the same samples
  const again = await loadAudio(tone(1500, 2), { cacheDir: dir });
  assert.equal(again.mono.length, sound.mono.length);
});

test('a sweep moves the bars from left to right', { skip: noFfmpeg }, async () => {
  const sound = await loadAudio(sweep(100, 8000, 3), { cacheDir: dir });
  const loudest = (time: number) => { const bars = bandLevels(sound, time, { bands: 32, attack: 0, release: 0 }); return bars.indexOf(Math.max(...bars)); };
  const places = [0.3, 1, 1.7, 2.5].map(loudest);
  for (let i = 1; i < places.length; i++) assert.ok(places[i] > places[i - 1], `bars move up: ${places.join(', ')}`);
  // and the band holding the sweep's frequency is the loudest
  const edges = bandEdges(32, [40, 16000]), hz = 100 + (7900 / 3) * 1.7;
  assert.ok(Math.abs(places[2] - edges.findIndex((edge, i) => edge <= hz && hz < edges[i + 1])) <= 1);
});

test('spectrum bars, drawn: the bar of the tone is tall, the others are dots', { skip: noFfmpeg }, async () => {
  const file = tone(1500, 2), bars = 32, width = 640, height = 200;
  const film = composition({ size: [width, height], fps: 30, duration: 1.5, layers: [solid('#000'), layer(audio(file)), layer(spectrum(file, { bars, color: '#ffffff', decibels: [-60, 0] }))] });
  const edges = bandEdges(bars, [40, 16000]), at = edges.findIndex((edge, i) => edge <= 1500 && 1500 < edges[i + 1]);
  const slot = width / bars, middle = (b: number) => Math.round(b * slot + slot / 2);
  const [top, bottomFar, topFar, gapPixel] = await frameAt(film, 1, [[middle(at), Math.round(height * 0.3)], [middle(2), height - 3], [middle(2), Math.round(height * 0.5)], [Math.round(at * slot + 1), height - 3]]);
  assert.ok(bright(top) > 240, `the tone's bar reaches up: ${top}`);
  assert.ok(bright(bottomFar) > 240, `a quiet bar is a dot at the bottom: ${bottomFar}`);
  assert.ok(bright(topFar) < 10, `…and no more: ${topFar}`);
  assert.ok(bright(gapPixel) < 10, `there are gaps between bars: ${gapPixel}`);
  // the radial style draws round the middle, and the area style fills
  const radial = composition({ size: [400, 400], fps: 30, duration: 1.5, layers: [solid('#000'), layer(spectrum(file, { style: 'radial', bars: 16, decibels: [-60, 0] }))] });
  // (the first bar is centred half a bar's room clockwise of the top, and starts a quarter of the side out)
  const angle = (0.5 / 16) * 2 * Math.PI;
  const [centre, ring] = await frameAt(radial, 1, [[200, 200], [Math.round(200 + 110 * Math.sin(angle)), Math.round(200 - 110 * Math.cos(angle))]]);
  assert.ok(bright(centre) < 10 && bright(ring) > 200, `radial: ${centre} ${ring}`);
});

test('level follows a known envelope, and falls with its release', { skip: noFfmpeg }, async () => {
  const ramp = made('ramp', "aevalsrc='0.9*(t/2)*sin(2*PI*440*t)':s=48000:d=2");
  const rising = level(ramp, { attack: 0, release: 0, cacheDir: dir });
  for (const t of [0.2, 0.6, 1, 1.4, 1.8]) {
    const value = rising(t, info);
    assert.ok(Math.abs(value - t / 1.975) < 0.03, `level at ${t} s is ${value.toFixed(3)}, not ${(t / 1.975).toFixed(3)}`);
  }
  const gate = made('gate', "aevalsrc='0.8*lt(t,1)*sin(2*PI*440*t)':s=48000:d=2");
  const falling = level(gate, { attack: 0, release: 0.2, cacheDir: dir });
  const late = falling(1.5, info), held = falling(0.9, info);
  assert.ok(Math.abs(held - 1) < 0.02, `full while it plays: ${held}`);
  // (the window is gone from the sound by 1.025 s; then it falls by e every 0.2 s)
  assert.ok(Math.abs(late - Math.exp(-(1.5 - 1.02) / 0.2)) < 0.03, `released: ${late}`);
  assert.equal(falling(1.3, info), level(gate, { attack: 0, release: 0.2, cacheDir: dir })(1.3, info), 'any frame, in any order, is the same');
  // a band: the hum is not in the kick's band, the bursts are
  const loud = level(gate, { band: [300, 600], cacheDir: dir }), quiet = level(gate, { band: 'kick', normalize: false, cacheDir: dir });
  assert.ok(loud(0.5, info) > 0.9 && quiet(0.5, info) < 0.05, `${loud(0.5, info)} ${quiet(0.5, info)}`);
  // the layer starts later than the sound: offset says how much
  assert.ok(Math.abs(level(gate, { attack: 0, release: 0, offset: 0.9, cacheDir: dir })(0, info) - held) < 0.02);
});

test('syncOffset reads two layers\' timing', () => {
  const music = layer(solid('#000'), { start: 2, trim: 1 }), logo = layer(solid('#fff'), { start: () => 5 });
  assert.equal(syncOffset(music, logo)(), 4);
});

test('onsets are at the clicks of a click track', { skip: noFfmpeg }, async () => {
  const at = [0.3, 0.8, 1.55, 2.1, 2.35];
  const found = await onsets(clicks(at, 3), { cacheDir: dir });
  assert.equal(found.length, at.length, `found ${found.map(t => t.toFixed(3)).join(', ')}`);
  found.forEach((time, i) => assert.ok(Math.abs(time - at[i]) < 0.006, `onset ${i} at ${time.toFixed(4)}, not ${at[i]}`));
  // only from a time, and spaced
  const sound = await loadAudio(clicks(at, 3), { cacheDir: dir });
  assert.deepEqual(findOnsets(sound, { from: 1 }).length, 3);
  assert.deepEqual(findOnsets(sound, { minGap: 0.4 }).length, 4);
});

test('beats: a tempo and a grid from a click track, and a synth song\'s own', { skip: noFfmpeg }, async () => {
  const at = Array.from({ length: 12 }, (_, i) => 0.25 + i * 0.5);
  const sound = await loadAudio(clicks(at, 6.2, 'metronome'), { cacheDir: dir });
  const grid = findBeats(sound);
  assert.ok(Math.abs(grid.bpm - 120) < 0.5, `${grid.bpm} bpm`);
  assert.ok(grid.times.length >= 12);
  at.forEach((time, i) => assert.ok(Math.abs(grid.times[i] - time) < 0.01, `beat ${i} at ${grid.times[i]}, not ${time}`));
  const music = song({ bpm: 100, bars: 2, tracks: [{ play: drums({ kick: 'x...x...x...x...' }) }] });
  const own = await beats(music);
  assert.equal(own.bpm, 100);
  assert.equal(own.times.length, 9);
  assert.ok(Math.abs(own.times[1] - 0.6) < 1e-9);
});

test('a synth song drives a layer, and a spectrum, without an audio file', { skip: noFfmpeg }, async () => {
  const music = song({ bpm: 120, bars: 2, tracks: [{ play: drums({ kick: 'x...x...x...x...' }) }] }, { name: 'kicks' });
  const kick = level(music, { band: 'kick', attack: 0, release: 0.05, cacheDir: dir });
  const film = composition({
    size: [200, 100], fps: 30, duration: 2, layers: [
      solid('#000'), layer(music),
      layer(solid('#fff'), { opacity: kick }),
      layer(spectrum(music, { bars: 8, color: '#f00', size: [100, 100] }), { position: [50, 50] })
    ]
  });
  // (on a kick, then between two)
  const [on] = await frameAt(film, 0.5 + 1 / 30, [[150, 50]]), [off] = await frameAt(film, 0.9, [[150, 50]]);
  assert.ok(bright(on) > 120 && bright(off) < 60, `the layer flashes with the kick: ${on} then ${off}`);
});

test('errors say what to do', { skip: noFfmpeg }, async () => {
  await assert.rejects(loadAudio(join(dir, 'nowhere.wav')), /was not found/);
  const lonely = song({ bpm: 120, bars: 1, tracks: [{ play: drums({ kick: 'x...' }) }] });
  assert.throws(() => level(lonely, { cacheDir: dir })(0, info), /Put it on a layer of the composition/);
  // …but loadAudio() prepares it itself
  const sound = await loadAudio(lonely, { cacheDir: dir });
  assert.ok(Math.abs(sound.duration - 2) < 0.3, `${sound.duration}`);
});

test('a composition\'s sound is mixed as the render will mix it', { skip: noFfmpeg }, async () => {
  const file = tone(440, 1);
  const film = composition({ size: [10, 10], duration: 2, layers: [layer(audio(file), { start: 0.5 })] });
  const sound = await loadAudio(film, { cacheDir: dir });
  assert.ok(Math.abs(sound.duration - 2) < 0.01);
  const shape = waveformAt(sound, 0, 2, 8, { normalize: false });
  assert.ok(shape[0] < 0.01 && shape[3] > 0.1 && shape[4] > 0.1 && shape[7] < 0.01, `silent, then the tone, then silent: ${shape.map(v => v.toFixed(3))}`);
});

test('a sound is mixed again when only its level changes another way', { skip: noFfmpeg }, async () => {
  const file = tone(440, 1);
  for (const [from, to] of [[1, 0], [0, 1]]) {
    const film = composition({ size: [10, 10], duration: 1.5, layers: [layer(audio(file), { start: 0.5, volume: keyframes([{ at: 0, value: from }, { at: 1, value: to }]) })] });
    const [first, last] = waveformAt(await loadAudio(film, { cacheDir: dir }), 0.5, 1.5, 4).filter((_, i) => i % 3 === 0);
    assert.ok(from ? first > last * 1.5 : last > first * 1.5, `from ${from} to ${to}: ${first.toFixed(3)}, then ${last.toFixed(3)}`);
  }
});

test('what follows a sound that goes round stays with it, lap after lap', () => {
  // (a hit at the start of every lap, which is no whole number of frames or blocks long)
  const samples = Float32Array.from({ length: 24_113 }, (_, n) => (n < 4800 ? 0.8 * Math.sin(n / 4) : 0)), sound = audioSamples(samples, 48000, { loop: true });
  for (const options of [{}, { band: 'mid' }] as const) {
    const at = level(sound, { ...options, attack: 0, release: 0 });
    for (const lap of [0, 1, 50, 400]) {
      const [hit, still] = [0.05, 0.3].map(time => at(lap * sound.duration + time, info));
      assert.ok(hit > 0.8 && still < 0.1, `lap ${lap}: ${hit.toFixed(2)} at the hit, ${still.toFixed(2)} after it`);
    }
  }
  for (const lap of [0, 1, 50, 400]) {
    const [hit, still] = [0.05, 0.3].map(time => waveformAt(sound, lap * sound.duration + time - 0.01, lap * sound.duration + time + 0.01, 1)[0]);
    assert.ok(hit > 0.9 && still === 0, `the shape of lap ${lap}: ${hit.toFixed(2)}, ${still.toFixed(2)}`);
  }
});

test('waveforms: the whole file filling as it plays, a scrolling strip, a scope', { skip: noFfmpeg }, async () => {
  const ramp = made('ramp', "aevalsrc='0.9*(t/2)*sin(2*PI*440*t)':s=48000:d=2");
  const film = composition({
    size: [400, 100], fps: 30, duration: 2, layers: [
      solid('#000'),
      layer(waveform(ramp, { mode: 'overview', bars: 20, color: '#ff0000', rest: '#0000ff', mirror: true }))
    ]
  });
  // at 1 s: the left half played (red), the right half to come (blue); the right bars are taller
  const [left, right, rightTop, leftTop] = await frameAt(film, 1, [[110, 50], [310, 50], [390, 8], [10, 30]]);
  assert.ok(left[0] > 200 && left[2] < 50, `played: ${left}`);
  assert.ok(right[2] > 200 && right[0] < 50, `to come: ${right}`);
  assert.ok(rightTop[2] > 200 && bright(leftTop) < 10, `the end is louder than the start: ${rightTop} ${leftTop}`);
  const strip = composition({ size: [400, 100], fps: 30, duration: 2, layers: [solid('#000'), layer(waveform(ramp, { window: 2, bars: 20, color: '#fff' }))] });
  // (now is in the middle: to its right is what is still to come, dimmer)
  const [played, toCome] = await frameAt(strip, 1.5, [[150, 50], [250, 50]]);
  assert.ok(bright(played) > 240 && bright(toCome) > 40 && bright(toCome) < 140, `${played} ${toCome}`);
  const scope = composition({ size: [400, 100], fps: 30, duration: 2, layers: [solid('#000'), layer(waveform(tone(1500, 2), { mode: 'scope', window: 0.004, color: '#fff' }))] });
  // (six cycles across: the trace reaches the top and the bottom)
  const column = await frameAt(scope, 1, Array.from({ length: 100 }, (_, y) => [33, y] as [number, number]));
  const lit = column.map(bright).map((value, y) => (value > 100 ? y : -1)).filter(y => y >= 0);
  assert.ok(lit.length > 0 && lit.length < 30, `a thin line crosses: ${lit.join(',')}`);
});

test('a meter and a pulse', { skip: noFfmpeg }, async () => {
  const gate = made('gate', "aevalsrc='0.8*lt(t,1)*sin(2*PI*440*t)':s=48000:d=2");
  const film = composition({
    size: [300, 200], fps: 30, duration: 2, layers: [
      solid('#000'),
      layer(meter(gate, { size: [40, 200], color: '#0f0', track: false, peaks: false }), { position: [20, 100] }),
      layer(pulse(gate, { size: [200, 200], color: '#fff', radius: 20, grow: 60 }), { position: [200, 100] })
    ]
  });
  // -1.9 dBFS is near the top of a -48..0 meter; the pulse is at its largest
  const [low, high, wide] = await frameAt(film, 0.5, [[10, 197], [10, 12], [200 + 70, 100]]);
  assert.ok(low[1] > 200 && high[1] > 200, `lit to the top: ${low} ${high}`);
  assert.ok(bright(wide) > 200, `the pulse is wide: ${wide}`);
  const [quiet, small] = await frameAt(film, 1.9, [[10, 100], [200 + 70, 100]]);
  assert.ok(quiet[1] < 50 && bright(small) < 10, `silence: ${quiet} ${small}`);
});

test('a 64-bar spectrum costs a few milliseconds a 1080p frame', { skip: noFfmpeg }, async () => {
  const file = sweep(100, 8000, 3);
  const time = async (layers: Source[]) => {
    const renderer = await createRenderer(composition({ size: [1920, 1080], fps: 60, duration: 3, layers: layers.map(item => layer(item)) }), { log: silentLogger, cacheDir: dir });
    try {
      for (let i = 0; i < 5; i++) await renderer.frame(i);
      const began = performance.now();
      for (let i = 30; i < 90; i++) await renderer.frame(i);
      return (performance.now() - began) / 60;
    } finally { await renderer.close(); }
  };
  const plain = await time([solid('#000')]);
  const withBars = await time([solid('#000'), spectrum(file, { bars: 64, color: '#38bdf8' })]);
  console.log(`  1080p frame: ${plain.toFixed(2)} ms empty, ${withBars.toFixed(2)} ms with a 64-bar spectrum`);
  assert.ok(withBars - plain < 8, `${(withBars - plain).toFixed(2)} ms for the spectrum`);
});

test('smooth curves stay between their points unless asked', () => {
  const d = smoothPath([[0, 10], [10, 0], [20, 10]]);
  assert.match(d, /^M0 10C/);
  const ys = [...d.matchAll(/-?\d+(\.\d+)?/g)].map(m => Number(m[0])).filter((_, i) => i % 2 === 1);
  assert.ok(ys.every(y => y >= 0 && y <= 10), d);
});
