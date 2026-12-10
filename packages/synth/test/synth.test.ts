import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { Worker } from 'node:worker_threads';
import { composition, createRenderer, layer, probe, render, silentLogger, solid } from '@tensorworks-net/tenvideo';
import {
  arpeggio, bass, beatTime, chord, chords, cues, delay, drumNames, drums, encodeWav, frequency, generate, highCut, instrumentNames, join as joinPatterns, melody, midi,
  noteName, instruments, parseKey, renderScore, repeat, rest, reverb, scale, scoreBeats, scoreKey, sfx, song, sound, stack, styles, transpose, writeWav, type Patch, type Pattern, type Rendered, type Score
} from '../src/index.ts';
import { limit } from '../src/effects.ts';
import { wavSeconds } from '../src/wav.ts';

const dir = mkdtempSync(join(tmpdir(), 'tenvideo-synth-'));
after(() => rmSync(dir, { recursive: true, force: true }));
const noFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0 ? false : 'FFmpeg is not installed';

// ---- listening, in numbers ----
// how much of `hz` there is in a stretch of sound (Goertzel), as an amplitude
function tone(sound: Rendered, hz: number, from = 0, to = sound.duration): number {
  const a = Math.floor(from * sound.sampleRate), b = Math.min(sound.left.length, Math.floor(to * sound.sampleRate)), w = (2 * Math.PI * hz) / sound.sampleRate, c = 2 * Math.cos(w);
  let s1 = 0, s2 = 0;
  for (let i = a; i < b; i++) { const s0 = (sound.left[i] + sound.right[i]) / 2 + c * s1 - s2; s2 = s1; s1 = s0; }
  return (Math.sqrt(s1 * s1 + s2 * s2 - c * s1 * s2) * 2) / Math.max(1, b - a);
}
function rms(sound: Rendered, from = 0, to = sound.duration): number {
  const a = Math.floor(from * sound.sampleRate), b = Math.min(sound.left.length, Math.floor(to * sound.sampleRate));
  let sum = 0;
  for (let i = a; i < b; i++) sum += (sound.left[i] * sound.left[i] + sound.right[i] * sound.right[i]) / 2;
  return Math.sqrt(sum / Math.max(1, b - a));
}
const peak = (sound: Rendered) => { let most = 0; for (let i = 0; i < sound.left.length; i++) most = Math.max(most, Math.abs(sound.left[i]), Math.abs(sound.right[i])); return most; };
const sound_ok = (sound: Rendered, what: string) => {
  assert.ok(sound.left.every(Number.isFinite) && sound.right.every(Number.isFinite), `${what}: every sample is a number`);
  assert.ok(peak(sound) <= 0.9 && peak(sound) > 0.2, `${what}: full level, never clipped (${peak(sound).toFixed(3)})`);
};
const sine: Patch = { oscillators: [{ wave: 'sine' }], envelope: { attack: 0.01, decay: 0.01, sustain: 1, release: 0.05 } };
// one second a beat, so times in the score are seconds
// (and as long as what is written, not rounded up to a bar)
const play = (instrument: Patch | Score['tracks'][number]['instrument'], notation: string, more: Partial<Score> = {}, track: Partial<Score['tracks'][number]> = {}) => {
  const pattern = melody(notation);
  return renderScore({ bpm: 60, beats: pattern.length, tracks: [{ instrument, play: pattern, loop: false, ...track }], ...more });
};

test('notes, chords and scales by name', () => {
  assert.deepEqual([midi('C4'), midi('A4'), midi('F#3'), midi('Bb2'), midi('C-1'), midi(72), midi('61')], [60, 69, 54, 46, 0, 72, 61]);
  assert.equal(frequency(69), 440);
  assert.ok(Math.abs(frequency(60) - 261.626) < 0.01);
  assert.equal(frequency(69, 432), 432);
  assert.deepEqual([noteName(60), noteName(70)], ['C4', 'A#4']);
  assert.deepEqual(chord('C'), [60, 64, 67]);
  assert.deepEqual(chord('Am7', 3), [57, 60, 64, 67]);
  assert.deepEqual(chord('F#dim'), [66, 69, 72]);
  assert.deepEqual(chord('Bbmaj9', 2), [46, 50, 53, 57, 60]);
  assert.deepEqual(chord('C/E'), [52, 60, 67], 'a slash chord has its bass note beneath, once');
  assert.deepEqual(scale('C major'), [60, 62, 64, 65, 67, 69, 71, 72]);
  assert.deepEqual(scale('A minor pentatonic', { octave: 3 }), [57, 60, 62, 64, 67, 69]);
  assert.equal(scale('D dorian', { octaves: 2 }).length, 15);
  assert.throws(() => midi('H4'), /is not a note/);
  assert.throws(() => chord('Cwhat'), /is not a chord/);
  assert.throws(() => scale('C sideways'), /is not a key or scale/);
});

test('melodies are written out: lengths, rests, ties, chords, force', () => {
  const tune = melody('C4 E4:2 ~ [C4 G4] _ | A4@0.3', { legato: 1 });
  assert.equal(tune.length, 7);
  assert.deepEqual(tune.events.map(event => [event.at, event.length, event.notes]), [[0, 1, [60]], [1, 2, [64]], [4, 2, [60, 67]], [6, 1, [69]]]);
  assert.equal(tune.events[3].velocity, 0.3);
  assert.equal(melody('C4 D4', { step: 0.5, legato: 0.5 }).events[1].length, 0.25);
  assert.deepEqual(melody('C4', { transpose: 12 }).events[0].notes, [72]);
  assert.throws(() => melody('C4 [E4 G4'), /is not a note|without its/);
});

test('progressions become chords, arpeggios and bass lines', () => {
  const held = chords('C Am:2 F:2');
  assert.equal(held.length, 8);
  assert.deepEqual(held.events.map(event => [event.at, event.length, event.notes]), [[0, 4, [48, 52, 55]], [4, 2, [57, 60, 64]], [6, 2, [53, 57, 60]]]);
  // smooth voicing keeps each chord near the last: G after C stays around C's notes, not a fifth higher
  const smooth = chords('C G', { voicing: 'smooth' }).events[1].notes!;
  assert.deepEqual(smooth, [47, 50, 55]);
  assert.deepEqual(chords('C', { rhythm: 'x.x_', step: 1 }).events.map(event => [event.at, event.length]), [[0, 1], [2, 2]]);
  assert.deepEqual(chords('C', { strum: 0.1 }).events.map(event => [event.at, event.notes]), [[0, [48]], [0.1, [52]], [0.2, [55]]]);
  assert.deepEqual(arpeggio('C', { beats: 2, step: 0.5, pattern: 'updown' }).events.map(event => event.notes![0]), [60, 64, 67, 64]);
  assert.deepEqual(arpeggio('C', { beats: 2, step: 0.5, octaves: 2, pattern: 'down' }).events.map(event => event.notes![0]), [79, 76, 72, 67]);
  assert.deepEqual(arpeggio('C', { beats: 2, step: 0.5, pattern: [0, 2, 3, 4] }).events.map(event => event.notes![0]), [60, 67, 72, 76], 'positions past the chord go up an octave');
  assert.deepEqual(bass('C G/B', { rhythm: 'x.o.5...', beats: 4 }).events.map(event => [event.at, event.notes![0]]), [[0, 36], [1, 48], [2, 43], [4, 47], [5, 59], [6, 54]]);
});

test('drum patterns, and patterns put together', () => {
  const beat = drums({ kick: 'x...x...', snare: '....X...', hat: 'xo' });
  assert.equal(beat.length, 2);
  assert.deepEqual(beat.events.filter(event => event.drum === 'kick').map(event => event.at), [0, 1]);
  assert.equal(beat.events.filter(event => event.drum === 'hat').length, 8, 'a short part repeats under the longest');
  const [soft, hard] = [beat.events.find(event => event.drum === 'hat' && event.at === 0.25)!, beat.events.find(event => event.drum === 'snare')!];
  assert.ok(soft.velocity < 0.5 && hard.velocity > 0.95);
  const a = melody('C4 D4'), b = melody('E4');
  assert.deepEqual(joinPatterns(a, rest(2), b).events.map(event => event.at), [0, 1, 4]);
  assert.equal(joinPatterns(a, rest(2), b).length, 5);
  assert.equal(stack(a, b).length, 2);
  assert.equal(repeat(a, 3).events.length, 6);
  assert.deepEqual(transpose(a, 7).events.map(event => event.notes![0]), [67, 69]);
  assert.deepEqual(transpose(beat, 7).events[0].drum, beat.events[0].drum);
});

test('a note sounds at its pitch', () => {
  const a = play(sine, 'A4');
  sound_ok(a, 'a sine');
  assert.ok(tone(a, 440, 0.1, 0.9) > 0.5, `440 Hz is there (${tone(a, 440, 0.1, 0.9).toFixed(3)})`);
  assert.ok(tone(a, 466.16, 0.1, 0.9) < 0.02 && tone(a, 415.3, 0.1, 0.9) < 0.02, 'and its neighbours are not');
  // an octave down with the patch, a fifth up with the track, and another tuning
  assert.ok(tone(play({ ...sine, octave: -1 }, 'A4'), 220, 0.1, 0.9) > 0.5);
  assert.ok(tone(play(sine, 'A4', {}, { transpose: 7 }), 659.26, 0.1, 0.9) > 0.5);
  assert.ok(tone(play(sine, 'A4', { tuning: 432 }), 432, 0.1, 0.9) > 0.5);
});

test('it is polyphonic: every note of a chord is there', () => {
  const triad = play(sine, '[C4 E4 G4]');
  for (const note of [60, 64, 67]) assert.ok(tone(triad, frequency(note), 0.1, 0.9) > 0.15, `${noteName(note)} sounds`);
  assert.ok(tone(triad, frequency(62), 0.1, 0.9) < 0.02, 'a note that was not played does not');
  // and notes overlap in time: the first still rings while the second plays
  const long: Patch = { ...sine, envelope: { attack: 0.01, decay: 0.01, sustain: 1, release: 1.5 } };
  const overlap = play(long, 'C4 G4');
  assert.ok(tone(overlap, frequency(60), 1.1, 1.6) > 0.02 && tone(overlap, frequency(67), 1.1, 1.6) > 0.2);
  // ten notes at once is nothing
  sound_ok(play('strings', '[C3 E3 G3 B3 D4 F#4 A4 C5 E5 G5]'), 'ten notes');
});

test('envelopes shape a note in time', () => {
  const slow = play({ oscillators: [{ wave: 'sine' }], envelope: { attack: 0.5, decay: 0.1, sustain: 1, release: 0.5 } }, 'A4');
  assert.ok(rms(slow, 0, 0.1) < rms(slow, 0.2, 0.3) && rms(slow, 0.2, 0.3) < rms(slow, 0.6, 0.9), 'it swells');
  assert.ok(rms(slow, 1.05, 1.2) < rms(slow, 0.6, 0.9) * 0.6 && rms(slow, 1.05, 1.2) > 0.001, 'and dies away after it is let go');
  assert.ok(slow.duration > 1.3 && slow.duration <= 1.6, `the release is kept (${slow.duration})`);
  const plucked = play({ oscillators: [{ wave: 'saw' }], envelope: { attack: 0.001, decay: 0.2, sustain: 0, release: 0.1 } }, 'A3');
  assert.ok(rms(plucked, 0, 0.05) > rms(plucked, 0.4, 0.5) * 20, 'no sustain: it is gone while still held');
});

test('filters, vibrato and frequency modulation do what they say', () => {
  const saw: Patch = { oscillators: [{ wave: 'saw' }], envelope: { attack: 0.005, sustain: 1, release: 0.05 } };
  const bright = play(saw, 'A2'), dull = play({ ...saw, filter: { cutoff: 300 } }, 'A2');
  // (the saw's 20th harmonic, 2200 Hz, against its first)
  const ratio = (sound: Rendered) => tone(sound, 2200, 0.1, 0.9) / tone(sound, 110, 0.1, 0.9);
  assert.ok(ratio(bright) > 0.03 && ratio(dull) < ratio(bright) / 20, `a low-pass filter takes the top off (${ratio(bright).toFixed(4)} → ${ratio(dull).toFixed(5)})`);
  const opening = play({ ...saw, filter: { cutoff: 150, envelope: { attack: 0.8, decay: 0.1, sustain: 1, amount: 5 } } }, 'A2');
  assert.ok(tone(opening, 2200, 0.7, 0.95) > tone(opening, 2200, 0.02, 0.2) * 5, 'a filter envelope opens it over the note');
  // band-limited: a high saw has next to nothing between its harmonics, where aliasing would put it
  const high = play(saw, 'A6');
  assert.ok(tone(high, 1000, 0.1, 0.9) < tone(high, 1760, 0.1, 0.9) / 200, 'a high saw does not alias');
  const plain = play(sine, 'A4'), bent = play({ ...sine, oscillators: [{ wave: 'sine', fm: { ratio: 2, index: 3 } }] }, 'A4');
  assert.ok(tone(plain, 2200, 0.1, 0.9) < 0.01 && tone(bent, 2200, 0.1, 0.9) > 0.05, 'modulation adds harmonics a sine does not have');
  const wobbly = play({ ...sine, vibrato: { rate: 6, depth: 100 } }, 'A4');
  assert.ok(tone(wobbly, 440, 0.1, 0.9) < tone(plain, 440, 0.1, 0.9) * 0.9, 'vibrato moves the pitch off centre');
});

test('a plucked string rings at its pitch and dies away', () => {
  const string = play('guitar', 'A2:2');
  sound_ok(string, 'guitar');
  const around = [103.8, 110, 116.5].map(hz => tone(string, hz, 0.05, 1.5));
  assert.ok(around[1] > around[0] * 4 && around[1] > around[2] * 4, `in tune (${around.map(value => value.toFixed(4))})`);
  assert.ok(rms(string, 0, 0.2) > rms(string, 1.5, 1.9) * 2, 'decaying');
});

test('every instrument makes a sound, in tune', () => {
  for (const name of instrumentNames) {
    const note = play(name, 'A3:1.5');
    sound_ok(note, name);
    assert.ok(rms(note, 0, 1) > 0.01, `${name} is audible`);
    // (the note is the strongest of it and its neighbours a tone either side; pads are out of tune with themselves on purpose)
    const here = Math.max(tone(note, 220, 0.05, 1.4), tone(note, 110, 0.05, 1.4), tone(note, 440, 0.05, 1.4));
    assert.ok(here > tone(note, 196, 0.05, 1.4) && here > tone(note, 246.9, 0.05, 1.4), `${name} plays the note it was given`);
  }
});

test('every drum makes its own kind of sound', () => {
  const hit = (drum: (typeof drumNames)[number]) => renderScore({ bpm: 60, beats: 1, tracks: [{ play: drums({ [drum]: 'x' }, { step: 1 }) }] });
  for (const drum of drumNames) sound_ok(hit(drum), drum);
  const low = (sound: Rendered) => [50, 60, 80, 100].reduce((sum, hz) => sum + tone(sound, hz, 0, 0.3), 0);
  const high = (sound: Rendered) => [6000, 8000, 10000].reduce((sum, hz) => sum + tone(sound, hz, 0, 0.1), 0);
  assert.ok(low(hit('kick')) > low(hit('hat')) * 20, 'a kick is low');
  assert.ok(high(hit('hat')) > high(hit('kick')) * 5, 'a hat is high');
  assert.ok(hit('crash').duration > hit('hat').duration * 2, 'a crash rings longer than a hat');
  // a closed hat cuts an open one short
  const open = renderScore({ bpm: 60, beats: 2, tracks: [{ play: drums({ openHat: 'x.' }, { step: 1 }) }] });
  const choked = renderScore({ bpm: 60, beats: 2, tracks: [{ play: stack(drums({ openHat: 'x...' }, { step: 0.5 }), drums({ hat: '.x..' }, { step: 0.5 })) }] });
  assert.ok(rms(choked, 0.3, 0.45) > 0.001 && rms(open, 0.3, 0.45) > 0.001, 'both ring at first');
  // (both are brought to full level, so compare each with its own start)
  assert.ok(rms(open, 0.65, 0.8) / rms(open, 0.1, 0.2) > 0.02, 'the open hat is still ringing');
  const kit = renderScore({ bpm: 60, beats: 1, tracks: [{ play: drums({ kick: 'x' }, { step: 1 }), kit: { kick: { tune: 12 } } }] });
  assert.ok(tone(kit, 96, 0.1, 0.4) > tone(hit('kick'), 96, 0.1, 0.4) * 2, 'a drum can be tuned');
});

test('effects: a room rings on, an echo comes back, a low-pass dulls', () => {
  const dry = play(sine, 'A4:0.2'), wet = play(sine, 'A4:0.2', {}, { effects: [reverb({ size: 0.8, mix: 0.5 })] });
  assert.ok(dry.duration < 0.5 && wet.duration > 1.5, `the tail is kept (${dry.duration.toFixed(2)} → ${wet.duration.toFixed(2)})`);
  assert.ok(rms(wet, 0.6, 0.9) > 0.002 && tone(wet, 440, 0.6, 0.9) > 0.001, 'and it is the note that rings');
  const echo = play(sine, 'A4:0.1', {}, { effects: [delay({ time: 0.5, feedback: 0.5, mix: 0.6 })] });
  assert.ok(rms(echo, 0.3, 0.45) < 0.002, 'silence between');
  assert.ok(rms(echo, 0.5, 0.6) > 0.05 && rms(echo, 1, 1.1) > 0.02 && rms(echo, 1, 1.1) < rms(echo, 0.5, 0.6), 'echoes at the delay time, each quieter');
  const beats = play(sine, 'A4:0.1', { bpm: 120 }, { effects: [delay({ beats: 1, feedback: 0, mix: 1 })] });
  assert.ok(rms(beats, 0.5, 0.55) > 0.05, 'a delay in beats follows the tempo');
  const noisy: Patch = { oscillators: [{ wave: 'noise' }], envelope: { sustain: 1 } };
  const open = play(noisy, 'C4'), shut = play(noisy, 'C4', { effects: [highCut(500)] });
  const top = (sound: Rendered) => [5000, 7000, 9000].reduce((sum, hz) => sum + tone(sound, hz, 0.1, 0.9), 0) / [100, 200, 300].reduce((sum, hz) => sum + tone(sound, hz, 0.1, 0.9), 0);
  assert.ok(top(shut) < top(open) / 20, 'an effect on the whole mix');
});

test('the mix is brought to full level and never clips', () => {
  // forty loud notes at once
  const loud = renderScore({ bpm: 60, tracks: Array.from({ length: 10 }, (_, i) => ({ instrument: 'supersaw' as const, play: melody('[C3 E3 G3 C4]:2', { velocity: 1, transpose: i }) })) });
  sound_ok(loud, 'forty notes');
  const quiet = play(sine, 'A4@0.05');
  assert.ok(peak(quiet) > 0.85, 'a quiet score is brought up');
  assert.ok(Math.abs(peak(play(sine, 'A4', { volume: 0.5 })) - 0.445) < 0.01, 'and `volume` is how loud it then is');
  const left = Float32Array.from({ length: 4800 }, (_, i) => (i === 2400 ? 3 : 0.5)), right = left.slice();
  limit(left, right, 48000);
  assert.ok(left.every(sample => Math.abs(sample) <= 0.8901) && left[100] > 0.45, 'the limiter holds a peak down and leaves the rest');
});

test('a loop is exactly as long as its music and has no seam', () => {
  const score: Score = { bpm: 120, tracks: [{ instrument: 'bell', play: melody('C5 ~ ~ G5'), effects: [reverb({ size: 0.8, mix: 0.5 })] }] };
  const once = renderScore(score), loop = renderScore(score, { loop: true });
  assert.equal(scoreBeats(score), 4);
  assert.equal(loop.duration, 2);
  assert.equal(loop.left.length, 96000);
  assert.ok(once.duration > 3, 'played once, it rings on');
  // the very start of the loop already carries the end's reverb: before the first note has had time to bloom
  const silentStart: Score = { bpm: 120, tracks: [{ instrument: 'bell', play: melody('~ ~ ~ G5'), effects: [reverb({ size: 0.8, mix: 0.5 })] }] };
  assert.ok(rms(renderScore(silentStart, { loop: true }), 0, 0.3) > rms(renderScore(silentStart), 0, 0.3) + 0.005, 'the tail comes round to the beginning');
});

test('time: tempo, swing, bars and beats', () => {
  assert.equal(beatTime({ bpm: 120, tracks: [] }, 4), 2);
  const swung: Score = { bpm: 60, swing: 1, tracks: [] };
  assert.ok(Math.abs(beatTime(swung, 0.5) - 2 / 3) < 1e-9, 'the off-beat lands on the last third');
  assert.equal(beatTime(swung, 1), 1);
  assert.equal(scoreBeats({ tracks: [{ play: melody('C4 D4 E4 F4 G4') }] }), 8, 'rounded up to a whole bar');
  assert.equal(scoreBeats({ bars: 3, beatsPerBar: 3, tracks: [] }), 9);
  const music = song({ bpm: 90, bars: 4, tracks: [{ play: 'C4' }] });
  assert.ok(Math.abs(music.atBar(2) - 16 / 3) < 1e-9 && Math.abs(music.atBeat(3) - 2) < 1e-9 && Math.abs(music.seconds - 32 / 3) < 1e-9);
  // a short pattern repeats under a long song; `loop: false` plays it once
  const repeated = renderScore({ bpm: 60, bars: 1, tracks: [{ instrument: sine, play: melody('A4:0.2 ~:0.8') }] });
  assert.ok(rms(repeated, 3, 3.2) > 0.1);
  assert.ok(rms(renderScore({ bpm: 60, bars: 1, tracks: [{ instrument: sine, play: melody('A4:0.2 ~:0.8'), loop: false }] }), 3, 3.2) < 0.001);
  assert.throws(() => renderScore({ tracks: [] }), /nothing in it/);
  assert.throws(() => renderScore({ tracks: [{ instrument: 'kazoo' as never, play: 'C4' }] }), /no instrument "kazoo"/);
});

test('the same score is the same sound, every time', () => {
  const score = generate({ style: 'lofi', seed: 3, bars: 2 });
  const a = encodeWav(renderScore(score)), b = encodeWav(renderScore(score));
  assert.ok(a.equals(b), 'byte for byte');
  assert.deepEqual(generate({ style: 'lofi', seed: 3, bars: 2 }), score);
  assert.notDeepEqual(generate({ style: 'lofi', seed: 4, bars: 2 }), score);
});

test('every style writes a piece of music', () => {
  for (const style of styles) {
    const score = generate({ style, seed: 11, bars: 4 }), music = renderScore(score, { loop: true });
    sound_ok(music, style);
    assert.ok(Math.abs(music.duration - music.length) < 1 / 48000, `${style}: a loop is exactly its length`);
    assert.ok(Math.abs(music.length - (4 * 4 * 60) / score.bpm!) < 0.2, `${style}: four bars at its tempo`);
    assert.ok(rms(music) > 0.03, `${style} is audible throughout (${rms(music).toFixed(3)})`);
    assert.ok(score.tracks.length >= 3, `${style} has several parts`);
    const quarter = music.duration / 4;
    for (let part = 0; part < 4; part++) assert.ok(rms(music, part * quarter, (part + 1) * quarter) > 0.015, `${style}: bar ${part + 1} is not silent`);
  }
  const fixed = generate({ style: 'house', key: 'F# minor', bpm: 124, bars: 4, melody: false, drums: false });
  assert.equal(fixed.bpm, 124);
  assert.ok(!fixed.tracks.some(track => track.name === 'drums' || track.name === 'lead'));
  assert.throws(() => generate({ style: 'polka' as never }), /no style "polka"/);
});

test('sound effects: each one, about as long as it should be', () => {
  const lengths: Record<string, [number, number]> = {
    click: [0.02, 0.2], tick: [0.01, 0.15], key: [0.03, 0.25], pop: [0.05, 0.4], whoosh: [0.5, 1.6], swish: [0.2, 0.6], riser: [2, 4], impact: [1, 9],
    ding: [0.8, 6], chime: [1, 7], notify: [0.4, 3], success: [0.5, 3], error: [0.3, 0.7], sparkle: [1.2, 8],
    whip: [0.2, 1], pageTurn: [0.4, 1.2], toggle: [0.06, 0.3], shutter: [0.15, 0.8], recordScratch: [0.4, 0.8], typewriter: [0.08, 0.3],
    carriageReturn: [1, 2.5], glitch: [0.4, 0.8], heartbeat: [1.6, 2.6], drumRoll: [2.5, 6], sweep: [0.8, 3]
  };
  assert.deepEqual(Object.keys(sfx).sort(), Object.keys(lengths).sort());
  for (const [name, [least, most]] of Object.entries(lengths)) {
    const effect = (sfx as Record<string, () => ReturnType<typeof sfx.click>>)[name]().render();
    sound_ok(effect, name);
    assert.ok(effect.duration >= least && effect.duration <= most, `${name} lasts ${effect.duration.toFixed(2)} s (${least}–${most})`);
  }
  // a whoosh swells and fades; a riser only grows; an impact is low; pitch moves a ding
  const whoosh = sfx.whoosh({ duration: 1 }).render();
  assert.ok(rms(whoosh, 0.35, 0.6) > rms(whoosh, 0, 0.1) * 2 && rms(whoosh, 0.35, 0.6) > rms(whoosh, 0.9, 1) * 1.5);
  const riser = sfx.riser({ duration: 2 }).render();
  assert.ok(rms(riser, 1.6, 2) > rms(riser, 0.2, 0.6) * 2);
  const impact = sfx.impact().render();
  assert.ok([40, 49, 60].reduce((sum, hz) => sum + tone(impact, hz, 0.05, 0.6), 0) > tone(impact, 3000, 0.05, 0.6) * 20);
  assert.ok(tone(sfx.ding().render(), 1318.5, 0, 0.5) > tone(sfx.ding({ pitch: 12 }).render(), 1318.5, 0, 0.5) * 3);
  // the new ones: a toggle goes up when it turns on and down when it turns off; a sweep's air rises or falls;
  // a heartbeat beats as often as asked; a roll grows; a film camera whirrs on after its click
  const brightness = (sound: Rendered, from: number, to: number) => tone(sound, 2000, from, to) + tone(sound, 3000, from, to) + tone(sound, 4000, from, to);
  // (where the sound of each click sits, below the hiss of its edge: their pitches bend, so no one frequency will do)
  const centre = (sound: Rendered, from: number, to: number) => { let sum = 0, weight = 0; for (let hz = 600; hz <= 3600; hz += 100) { const a = tone(sound, hz, from, to); sum += a * hz; weight += a; } return sum / weight; };
  const on = sfx.toggle().render(), off = sfx.toggle({ on: false }).render();
  assert.ok(centre(on, 0.035, 0.06) > centre(on, 0, 0.025) + 200 && centre(off, 0, 0.025) > centre(off, 0.035, 0.06) + 200, 'on rises, off falls');
  const up = sfx.sweep({ direction: 'up', duration: 1 }).render(), down = sfx.sweep({ direction: 'down', duration: 1 }).render();
  assert.ok(brightness(up, 0.7, 0.9) > brightness(up, 0.05, 0.25) * 2 && brightness(down, 0.05, 0.25) > brightness(down, 0.7, 0.9) * 2, 'up rises, down falls');
  const heart = sfx.heartbeat({ beats: 3, bpm: 60 }).render();
  for (const beat of [0, 1, 2]) assert.ok(rms(heart, beat, beat + 0.12) > rms(heart, beat + 0.5, beat + 0.9) * 4, `beat ${beat + 1} is there, and silence between`);
  const roll = sfx.drumRoll({ duration: 2, crash: false }).render();
  assert.ok(rms(roll, 1.5, 1.95) > rms(roll, 0, 0.45) * 1.5, 'a roll grows');
  const film = sfx.shutter({ style: 'film' }).render(), phone = sfx.shutter().render();
  assert.ok(rms(film, 0.25, 0.5) > rms(phone, 0.25, 0.5) * 3 && film.duration > phone.duration + 0.3, 'the film camera winds on');
  const glitchA = sfx.glitch({ seed: 1 }).render(), glitchB = sfx.glitch({ seed: 2 }).render();
  assert.notDeepEqual(glitchA.left.slice(0, 4000), glitchB.left.slice(0, 4000), 'another seed, another glitch');
  assert.deepEqual(sfx.glitch({ seed: 1 }).render().left, glitchA.left, 'the same seed, the same glitch');
  assert.ok(tone(sound('bell', 'A4').render(), 440, 0, 0.5) > 0.05, 'and any instrument can make a one-off sound');
  assert.deepEqual((sound('pad', 'Am7', { duration: 0.5 }).score.tracks[0].play as Pattern).events[0].notes, chord('Am7'), 'a chord by name');
});

test('WAV files: written whole, read by their header', { skip: noFfmpeg }, () => {
  const file = writeWav(join(dir, 'a', 'note.wav'), play(sine, 'A4'));
  assert.ok(Math.abs(wavSeconds(file)! - 1.05) < 0.03);
  assert.equal(wavSeconds(join(dir, 'missing.wav')), undefined);
  const info = probe(file);
  assert.deepEqual([info.audio!.codec, info.audio!.channels, info.audio!.sampleRate], ['pcm_s16le', 2, 48000]);
  assert.ok(Math.abs(info.duration - 1.05) < 0.03);
});

test('in a composition: music under the picture, a sound at its moment, made once', { skip: noFfmpeg }, async () => {
  const music = song({ bpm: 120, bars: 1, tracks: [{ instrument: sine, play: melody('A3 A3 A3 A3', { legato: 0.5 }) }] }, { name: 'Test music', loop: true, fadeOut: 0.5, volume: 0.5 });
  const comp = composition({ name: 'with-sound', size: [64, 36], fps: 10, duration: 4, layers: [solid('#123'), layer(music, { start: 1 }), layer(sfx.ding(), { start: 3 })] });
  const cacheDir = join(dir, 'cache');
  const result = await render(comp, { log: silentLogger, cacheDir, out: join(dir, 'with-sound.mp4') });
  assert.deepEqual(result.problems, []);
  const info = probe(result.files[0].path);
  assert.equal(info.audio!.codec, 'aac');
  assert.ok(Math.abs(info.duration - 4) < 0.1);
  const level = (from: number, to: number) => {
    const out = spawnSync('ffmpeg', ['-v', 'info', '-ss', String(from), '-t', String(to - from), '-i', result.files[0].path, '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
    return Number(out.match(/mean_volume: (-?[\d.]+|-inf)/)?.[1].replace('-inf', '-99'));
  };
  assert.ok(level(0.1, 0.8) < -60, `silent before the music starts (${level(0.1, 0.8)})`);
  assert.ok(level(1.2, 2.8) > -35, `the loop plays past its own two seconds (${level(1.2, 2.8)})`);
  assert.ok(level(3.05, 3.4) > -30, 'the ding is there');
  // the WAVs are in the cache, named for what they are, and a second render does not make them again
  assert.match(music.file!, /cache\/synth\/test-music-[0-9a-f]{16}\.wav$/);
  const made = statSync(music.file!).mtimeMs;
  const again = await createRenderer(comp, { log: silentLogger, cacheDir });
  const clips = again.audio();
  await again.close();
  assert.equal(statSync(music.file!).mtimeMs, made);
  assert.deepEqual([clips[0].start, clips[0].duration, clips[0].loop, clips[0].volume, clips[0].fadeOut], [1, 3, true, 0.5, 0.5]);
  assert.equal(clips[1].start, 3);
  assert.equal(music.duration, undefined, 'a loop has no length of its own: it lasts as long as its layer');
});

test('cues: many sounds on one layer, each at its moment, known as late as the render', { skip: noFfmpeg }, async () => {
  let asked = 0;
  const track = cues(() => { asked++; return [{ at: 0.5, sound: sfx.click() }, { at: 1.5, sound: sfx.click(), volume: 0.5 }, { at: 1.5, sound: sfx.ding(), pan: 0.5 }]; }, { name: 'Clicks' });
  const comp = composition({ name: 'cued', size: [64, 36], fps: 10, duration: 3, layers: [solid('#123'), track] });
  const cacheDir = join(dir, 'cue-cache');
  const renderer = await createRenderer(comp, { log: silentLogger, cacheDir });
  const [clip] = renderer.audio();
  await renderer.close();
  assert.equal(asked, 1, 'the list is read when the render prepares');
  assert.match(track.file!, /synth\/clicks-[0-9a-f]{16}\.wav$/);
  assert.ok(clip.duration > 2 && clip.duration <= 3, `as long as its last sound rings, cut to the composition (${clip.duration})`);
  const info = probe(track.file!);
  assert.ok(info.duration > 2.3, 'the ding at 1.5 s rings on');
  const level = (from: number, to: number) => Number(spawnSync('ffmpeg', ['-v', 'info', '-ss', String(from), '-t', String(to - from), '-i', track.file!, '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' }).stderr.match(/max_volume: (-?[\d.]+|-inf)/)?.[1].replace('-inf', '-99'));
  assert.ok(level(0, 0.45) < -70 && level(0.5, 0.6) > -6 && level(0.8, 1.4) < -60 && level(1.5, 1.7) > -6, 'silence, a click, silence, a click and a ding');
  // nothing to play is not an error
  const none = await createRenderer(composition({ size: [64, 36], duration: 1, layers: [cues([])] }), { log: silentLogger, cacheDir });
  assert.deepEqual(none.audio(), []);
  await none.close();
});

test('a loop whose tail is longer than one time round folds all of it back', () => {
  // a quarter-second loop with a note that rings on for two seconds: eight laps of tail
  const ringing: Patch = { oscillators: [{ wave: 'sine' }], envelope: { attack: 0.002, decay: 0.01, sustain: 1, release: 2 } };
  const score: Score = { bpm: 240, beats: 1, tracks: [{ instrument: ringing, loop: false, play: melody('A4:0.5') }] };
  const looped = renderScore(score, { loop: true }), open = renderScore(score);
  const whole = looped.left.length;
  assert.ok(open.left.length > whole * 6, 'the tail is several laps long');
  // the loop is what plays when every lap of the tail is laid over the first: compare the shapes
  const folded = new Float32Array(whole);
  for (let i = 0; i < open.left.length; i++) folded[i % whole] += open.left[i];
  let dot = 0, a = 0, b = 0;
  for (let i = 0; i < whole; i++) { dot += folded[i] * looped.left[i]; a += folded[i] ** 2; b += looped.left[i] ** 2; }
  assert.ok(dot / Math.sqrt(a * b) > 0.999, `the same sound (correlation ${(dot / Math.sqrt(a * b)).toFixed(5)})`);
});

test('keys of five and six notes write music with every note in the key', () => {
  for (const key of ['A minor pentatonic', 'C major pentatonic', 'E blues', 'D whole tone']) {
    const { root, steps } = parseKey(key), inKey = new Set(steps.map(step => (root + step) % 12));
    for (const style of ['lofi', 'corporate', 'cinematic'] as const) {
      const score = generate({ style, key, seed: 3, bars: 4 });
      const notes = score.tracks.flatMap(track => (track.play as Pattern).events.flatMap(event => event.notes ?? []));
      assert.ok(notes.length > 20, `${style} in ${key} has notes`);
      assert.ok(notes.every(Number.isFinite), `${style} in ${key}: every note is a number`);
      assert.ok(notes.every(note => inKey.has(((note % 12) + 12) % 12)), `${style} in ${key}: every note is in the key`);
    }
  }
});

test('a score\'s volume is applied before the limiter: louder, never clipped', () => {
  // (marimba notes die away: the limiter holds their attacks down and the rest of each note comes up)
  const tune = (volume: number) => play('marimba', 'A4 C5 E5', { volume });
  assert.ok(peak(tune(1.5)) <= 0.9, `1.5 is limited (${peak(tune(1.5)).toFixed(3)})`);
  assert.ok(rms(tune(1.5)) > rms(tune(1)) * 1.1, `and louder (${rms(tune(1.5)).toFixed(3)} against ${rms(tune(1)).toFixed(3)})`);
  assert.ok(Math.abs(peak(tune(0.5)) - peak(tune(1)) / 2) < 0.01, 'half is half');
});

test('a one-off sound is as loud as it is played hard; a changed instrument is made again', () => {
  const soft = sound('marimba', 'C5', { velocity: 0.3 }).render(), hard = sound('marimba', 'C5', { velocity: 1 }).render(), usual = sound('marimba', 'C5').render();
  assert.ok(peak(soft) < peak(usual) * 0.4, `velocity 0.3 is quieter (${peak(soft).toFixed(3)} against ${peak(usual).toFixed(3)})`);
  assert.ok(rms(hard) > rms(usual), 'and 1 is louder than the default');
  const score: Score = { bpm: 60, beats: 1, tracks: [{ instrument: 'bell', play: melody('C5') }] };
  const before = scoreKey(score), bell = instruments.bell;
  try {
    (instruments as Record<string, Patch>).bell = { ...bell, envelope: { ...bell.envelope, release: 9 } };
    assert.notEqual(scoreKey(score), before, 'the cache key follows what the instrument is, not its name');
  } finally { (instruments as Record<string, Patch>).bell = bell; }
  assert.equal(scoreKey(score), before);
});

test('WAV files written by several threads at once do not trip over each other', async () => {
  const target = join(dir, 'race', 'same.wav'), wav = new URL('../src/wav.ts', import.meta.url).href;
  const code = `const { workerData, parentPort } = require('node:worker_threads');
    import(workerData.wav).then(({ writeWav }) => {
      const left = new Float32Array(48000).map((_, i) => Math.sin(i / 10) * 0.5);
      for (let n = 0; n < 15; n++) writeWav(workerData.target, { left, right: left, sampleRate: 48000 });
      parentPort.postMessage('done');
    }).catch(error => parentPort.postMessage(String(error)));`;
  const results = await Promise.all(Array.from({ length: 4 }, () => new Promise<string>((done, fail) => {
    const worker = new Worker(code, { eval: true, workerData: { wav, target } });
    worker.once('message', done);
    worker.once('error', fail);
  })));
  assert.deepEqual(results, ['done', 'done', 'done', 'done']);
  assert.equal(readFileSync(target).length, 44 + 48000 * 4, 'one whole file');
  assert.ok(Math.abs(wavSeconds(target)! - 1) < 1e-9);
});

test('cues play each sound as it was made: looped, faded', { skip: noFfmpeg }, async () => {
  const hum = song({ bpm: 60, beats: 0.5, tracks: [{ instrument: sine, loop: false, play: melody('A3:0.5') }] }, { loop: true, fadeIn: 0.3, fadeOut: 0.3 });
  const track = cues([{ at: 0.5, sound: hum, duration: 2 }], { name: 'Hum' });
  const renderer = await createRenderer(composition({ size: [64, 36], fps: 10, duration: 3, layers: [track] }), { log: silentLogger, cacheDir: join(dir, 'cue-loop') });
  await renderer.close();
  assert.ok(Math.abs(probe(track.file!).duration - 2.5) < 0.05, `the loop fills the two seconds asked for (${probe(track.file!).duration})`);
  const level = (from: number, to: number) => Number(spawnSync('ffmpeg', ['-v', 'info', '-ss', String(from), '-t', String(to - from), '-i', track.file!, '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' }).stderr.match(/mean_volume: (-?[\d.]+|-inf)/)?.[1].replace('-inf', '-99'));
  assert.ok(level(0.5, 0.55) < level(1.2, 1.8) - 10, 'it fades in');
  assert.ok(level(1.5, 2) > -30, 'it goes on past its own half second');
  assert.ok(level(2.45, 2.5) < level(1.2, 1.8) - 10, 'and fades out at the end of its cue');
});
