// The MIDI module: scores become MIDI, a soundfont plays it, and the result is a layer of a film.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { composition, createRenderer, layer, probe, render, silentLogger, solid, TenvideoError } from '@tensorworks-net/tenvideo';
import { near, noFfmpeg, pixel } from '../../core/test/helpers.ts';
import {
  bundledSoundfont, chords, compile, configureMidi, drums, ensureSoundfont, generalMidi, instruments, kits, loadSoundfont, melody, midiFile, midiSong, noteNumber, notesOf, percussion, percussionHits, pianoRoll,
  readMidi, renderMidi, roll, soundfontPresets, trackLevels, type MidiScore, type RenderedMidi
} from '../src/index.ts';

const dir = mkdtempSync(join(tmpdir(), 'tenvideo-midi-'));
after(() => rmSync(dir, { recursive: true, force: true }));

// ---- listening by numbers ----
const RATE = 48000;
const span = (sound: RenderedMidi, from: number, to: number) => [Math.round(from * sound.sampleRate), Math.min(sound.left.length, Math.round(to * sound.sampleRate))];
// how loud a stretch is (root mean square of both sides), and each side alone
function level(sound: RenderedMidi, from = 0, to = sound.duration, side?: 'left' | 'right'): number {
  const [a, b] = span(sound, from, to);
  let sum = 0;
  for (let i = a; i < b; i++) sum += side === 'left' ? sound.left[i] ** 2 * 2 : side === 'right' ? sound.right[i] ** 2 * 2 : sound.left[i] ** 2 + sound.right[i] ** 2;
  return Math.sqrt(sum / Math.max(1, (b - a) * 2));
}
// the pitch of a stretch in hertz, by how long it takes the wave to repeat
function pitch(sound: RenderedMidi, at: number, low = 60, high = 1500): number {
  const x = sound.left, from = Math.round(at * sound.sampleRate), n = 8192;
  const match = (lag: number) => { let sum = 0; for (let i = 0; i < n; i++) sum += x[from + i] * x[from + i + lag]; return sum; };
  let best = 0, lag = 0;
  for (let l = Math.floor(sound.sampleRate / high); l <= Math.ceil(sound.sampleRate / low); l++) { const m = match(l); if (m > best * 1.03) { best = m; lag = l; } }
  const a = match(lag - 1), b = match(lag), c = match(lag + 1);
  return sound.sampleRate / (lag + (a - c) / (2 * (a - 2 * b + c)));
}
const cents = (hertz: number, note: string) => 1200 * Math.log2(hertz / (440 * 2 ** ((noteNumber(note) - 69) / 12)));
const play = (score: MidiScore, options = {}) => renderMidi(compile(score).midi, { length: compile(score).seconds, ...options });

// ---- names ----
test('instruments, percussion and kits have names', () => {
  assert.equal(generalMidi.length, 128);
  assert.deepEqual([instruments['acoustic grand piano'], instruments.violin, instruments['french horn'], instruments.gunshot], [{ program: 0 }, { program: 40 }, { program: 60 }, { program: 127 }]);
  assert.deepEqual([instruments.strings, instruments.cellos, instruments['tremolo violins']], [{ program: 48 }, { program: 48, bank: 40 }, { program: 44, bank: 20 }]);
  assert.deepEqual([percussion.kick, percussion.snare, percussion['open hi-hat'], percussion.cymbals, percussion['long taiko']], [36, 38, 46, 57, 87]);
  assert.deepEqual([kits.standard, kits.orchestra], [0, 48]);
});

test('the preset list matches the soundfont downloaded for playback', async () => {
  const presets = soundfontPresets();
  assert.equal(await ensureSoundfont(), bundledSoundfont);
  assert.deepEqual(presets, loadSoundfont().presets);
  assert.ok(presets.length > 250);
  for (const name of ['Grand Piano', 'Violins Fast', 'Celli Slow', 'Basses Pizzicato', 'French Horns', 'Timpani', 'Choir Aahs', 'Tubular Bells']) assert.ok(presets.some(preset => preset.name === name && !preset.percussion), name);
  assert.deepEqual(presets.find(preset => preset.name === 'Celli Tremolo'), { name: 'Celli Tremolo', program: 44, bank: 40, percussion: false });
  assert.deepEqual(presets.find(preset => preset.name === 'Orchestra Kit'), { name: 'Orchestra Kit', program: 48, bank: 0, percussion: true });
  // every name the module gives a section of it is really there
  for (const [name, patch] of Object.entries(instruments)) if (patch.bank) assert.ok(presets.some(preset => preset.program === patch.program && preset.bank === patch.bank && !preset.percussion), `${name} is in the soundfont`);
});

// ---- scores into MIDI ----
test('a score becomes MIDI: tracks on channels of their own, notes at their beats', () => {
  const score: MidiScore = {
    name: 'Test', bpm: 120,
    tracks: [
      { name: 'tune', instrument: 'flute', play: melody('C5 E5 G5:2') },
      { instrument: 'cellos', play: chords('C', { beats: 4, octave: 2 }), volume: 0.5, pan: -1, reverb: 0.6 },
      { percussion: true, play: drums({ kick: 'x...x...', hat: 'x.x.x.x.' }) },
      { instrument: 'trumpet', play: 'C4', mute: true }
    ]
  };
  const compiled = compile(score);
  assert.equal(compiled.beats, 4);
  assert.equal(compiled.seconds, 2);
  assert.deepEqual(compiled.tracks, [
    { name: 'tune', port: 0, channel: 0, percussion: false, patch: { program: 73 } },
    { name: 'cellos', port: 0, channel: 1, percussion: false, patch: { program: 48, bank: 40 } },
    { name: 'percussion', port: 0, channel: 9, percussion: true, patch: { program: 0 } }
  ]);
  const notes = notesOf(compiled.midi, 1);
  const tune = notes.filter(note => note.track === 0);
  assert.deepEqual(tune.map(note => [note.key, note.start, Math.round(note.end * 1000) / 1000]), [[72, 0, 0.475], [76, 0.5, 0.975], [79, 1, 1.95]]);
  assert.deepEqual(notes.filter(note => note.track === 1).map(note => note.key).sort(), [36, 40, 43]);
  // (two bars of sixteenths loop once under the four beats: kick on 1 and 3… the pattern is 2 beats long)
  const hits = notes.filter(note => note.track === 2);
  assert.equal(hits.filter(note => note.key === 36).length, 4);
  assert.equal(hits.filter(note => note.key === 42).length, 8);
  assert.ok(hits.every(note => note.percussion));

  // as a file: it reads back as the same music, in any program's terms
  const song = midiSong(score);
  const bytes = song.midi();
  assert.equal(String.fromCharCode(...bytes.subarray(0, 4)), 'MThd');
  const back = readMidi(bytes);
  assert.equal(back.tracks.length, 4, 'a conductor track and three more');
  assert.deepEqual(back.tracks.map(track => track.name).slice(1), ['tune', 'cellos', 'percussion']);
  assert.equal(notesOf(back).length, notes.length);
  assert.equal(back.timeDivision, 480);
  const controllers = back.tracks[2].events.filter(event => (event.statusByte & 0xf0) === 0xb0).map(event => [event.data[0], event.data[1]]);
  assert.deepEqual(controllers, [[0, 40], [7, 64], [11, 127], [10, 0], [91, 76], [93, 0]], 'bank, volume, expression, pan, reverb, chorus');
  const program = back.tracks[2].events.find(event => (event.statusByte & 0xf0) === 0xc0)!;
  assert.deepEqual([program.statusByte & 0x0f, program.data[0]], [1, 48]);
  const file = song.save(join(dir, 'out', 'test.mid'));
  assert.equal(notesOf(readMidi(file)).length, notes.length);
  assert.deepEqual([song.seconds, song.atBeat(2), song.atBar(1)], [2, 1, 2]);
});

test('tempo changes, swing, loops, curves and the pedal are all in the MIDI', () => {
  // speeding up: four beats at 60, then to 120 over the next four
  const gradual = compile({ tempo: [[0, 60], [4, 60], [8, 120]], bars: 3, tracks: [{ play: 'C4' }] });
  assert.equal(gradual.beatSeconds(4), 4);
  assert.ok(gradual.beatSeconds(8) > 6.6 && gradual.beatSeconds(8) < 7, `four beats from 60 to 120 take about 2.8 s (${gradual.beatSeconds(8) - 4})`);
  assert.ok(Math.abs(gradual.beatSeconds(12) - gradual.beatSeconds(8) - 2) < 0.01, 'and at 120 a bar takes two seconds');
  assert.ok(gradual.midi.tempoChanges.length > 10);

  const swung = notesOf(compile({ bpm: 120, swing: 1, tracks: [{ play: melody('C4 C4 C4 C4', { step: 0.5 }), loop: false }] }).midi, 1);
  assert.deepEqual(swung.map(note => Math.round(note.start * 1000)), [0, 333, 500, 833], 'every second eighth a triplet late');

  // a one-bar pattern under four bars plays four times; with loop: false, once
  const count = (loop: boolean) => notesOf(compile({ bars: 4, tracks: [{ play: 'C4 D4 E4 F4', loop }] }).midi).length;
  assert.deepEqual([count(true), count(false)], [16, 4]);

  // the same key struck while it still sounds ends the first one there
  const pair = notesOf(compile({ bpm: 60, bars: 1, tracks: [{ loop: false, play: { length: 4, events: [{ at: 0, length: 3, velocity: 0.8, notes: [60] }, { at: 1, length: 1, velocity: 0.8, notes: [60] }] } }] }).midi, 1);
  assert.deepEqual(pair.map(note => [note.start, note.end]), [[0, 1], [1, 2]]);

  const shaped = compile({ bpm: 120, bars: 2, tracks: [{ instrument: 'strings', play: 'C4:8', expression: [[0, 0], [4, 1]], bend: [[4, 0], [8, 2]], modulation: 0.5, sustain: [[1, 3]], controllers: { 74: 100 } }] });
  const events = shaped.midi.tracks[1].events, of = (controller: number) => events.filter(event => (event.statusByte & 0xf0) === 0xb0 && event.data[0] === controller);
  const swell = of(11).map(event => event.data[1]);
  assert.ok(swell.length > 50 && swell[0] === 0 && swell.at(-1) === 127 && swell.every((value, n) => n === 0 || value > swell[n - 1]), 'expression rises step by step');
  assert.equal(of(11).at(-1)!.ticks, 4 * 480);
  assert.deepEqual(of(64).map(event => [event.ticks, event.data[1]]), [[480, 127], [1440, 0]]);
  assert.deepEqual([of(1)[0].data[1], of(74)[0].data[1]], [64, 100]);
  const bends = events.filter(event => (event.statusByte & 0xf0) === 0xe0).map(event => event.data[0] | (event.data[1] << 7));
  assert.ok(bends[0] === 8192 && bends.at(-1) === 16383, 'bent up two semitones by the end');

  // players who are not machines: each note a little off, the same way every time
  const tight = notesOf(compile({ tracks: [{ play: 'C4 D4 E4 F4' }] }).midi), loose = () => notesOf(compile({ humanize: 1, seed: 3, tracks: [{ play: 'C4 D4 E4 F4' }] }).midi);
  assert.ok(loose().some((note, n) => Math.abs(note.start - tight[n].start) > 0.001) && loose().every((note, n) => Math.abs(note.start - tight[n].start) < 0.013));
  assert.deepEqual(loose(), loose());
});

test('more tracks than MIDI has channels go on a second port; drums keep the tenth channel', () => {
  const many = compile({ tracks: [...Array.from({ length: 17 }, () => ({ instrument: 'violin', play: 'C4' })), { percussion: 'orchestra' as const, play: percussionHits({ cymbals: 'x' }) }, { percussion: 'room' as const, play: percussionHits({ kick: 'x' }) }] });
  const places = many.tracks.map(track => `${track.port}:${track.channel}`);
  assert.deepEqual(places.slice(0, 17), ['0:0', '0:1', '0:2', '0:3', '0:4', '0:5', '0:6', '0:7', '0:8', '0:10', '0:11', '0:12', '0:13', '0:14', '0:15', '1:0', '1:1']);
  assert.deepEqual(places.slice(17), ['0:9', '1:9']);
  assert.deepEqual(many.tracks.slice(17).map(track => track.patch.program), [48, 8]);
  assert.deepEqual(many.midi.tracks.slice(1).map(track => track.port), [...Array(15).fill(0), 1, 1, 0, 1]);
});

test('mistakes in a score are explained', () => {
  const fails = (score: MidiScore, message: RegExp) => assert.throws(() => compile(score), error => error instanceof TenvideoError && message.test(error.message), String(message));
  fails({ tracks: [{ instrument: 'french horns section', play: 'C4' }] }, /track 1: there is no instrument "french horns section" \(did you mean: .*french horn/);
  fails({ tracks: [{ name: 'low', instrument: 'tuba', play: 'C4', transpose: -80 }] }, /track 1 \(low\): note -20 is outside/);
  fails({ tracks: [{ instrument: 'piano', play: drums({ kick: 'x' }) }] }, /its pattern has drums in it \(kick\). Give the track `percussion: true`/);
  fails({ tracks: [{ percussion: 'steel' as never, play: 'C4' }] }, /there is no drum kit "steel" \(there are: standard, room/);
  fails({ tracks: [] }, /no length/);
  fails({ bpm: 900, tracks: [{ play: 'C4' }] }, /tempo of 900/);
  assert.throws(() => percussionHits({ gong: 'x' }), /no percussion sound "gong"/);
  // an instrument can be called what the soundfont calls it
  assert.deepEqual(compile({ tracks: [{ instrument: 'Celli Tremolo', play: 'C3' }] }).tracks[0].patch, { program: 44, bank: 40 });
  assert.deepEqual(compile({ tracks: [{ instrument: { program: 14, bank: 8 }, play: 'C3' }, { instrument: 19, play: 'C3' }] }).tracks.map(track => track.patch), [{ program: 14, bank: 8 }, { program: 19 }]);
});

test('hits and rolls are patterns like any other', () => {
  const hits = percussionHits({ 'concert bass drum': 'x...X...', cymbals: '....o', 60: 'x' }, { step: 0.5, velocity: 0.8 });
  assert.equal(hits.length, 4);
  assert.deepEqual(hits.events.filter(event => event.notes![0] === 36).map(event => [event.at, event.velocity]), [[0, 0.8], [2, 1]]);
  assert.deepEqual(hits.events.filter(event => event.notes![0] === 57).map(event => [event.at, event.velocity]), [[2, 0.4]]);
  assert.equal(hits.events.filter(event => event.notes![0] === 60).length, 8, 'a shorter row repeats');
  const build = roll('D2', { beats: 2, step: 0.25, from: 0.2, to: 1, end: true });
  assert.equal(build.length, 3);
  assert.deepEqual(build.events.map(event => event.notes![0]), Array(9).fill(38));
  assert.ok(build.events.every((event, n) => n === 0 || event.velocity >= build.events[n - 1].velocity) && build.events[0].velocity === 0.2 && build.events.at(-1)!.velocity === 1);
  assert.equal(roll('concert snare', { beats: 1 }).events[0].notes![0], 38);
});

// ---- MIDI into sound ----
test('instruments play in tune, at the time and for the time they are told', async () => {
  for (const [instrument, note, low, high] of [['flute', 'A4', 200, 900], ['french horn', 'D4', 150, 600], ['cellos', 'D2', 40, 160], ['trumpet', 'A4', 200, 900], ['oboe', 'G4', 200, 800]] as const) {
    const sound = await play({ bpm: 60, bars: 1, tracks: [{ instrument, play: `~ ${note}:2 ~`, reverb: 0 }] });
    const off = cents(pitch(sound, 1.8, low, high), note);
    assert.ok(Math.abs(off) < 25, `${instrument} plays ${note} (${off.toFixed(1)} cents off)`);
    assert.ok(level(sound, 0, 0.9) < 1e-4, `${instrument} is silent before its note`);
    assert.ok(level(sound, 1.3, 2.9) > 0.02, `${instrument} sounds`);
    assert.ok(level(sound, 3.6, 4) < level(sound, 1.3, 2.9) * 0.2, `${instrument} stops`);
  }
});

test('velocity, expression, volume and pan do what they say', async () => {
  const note = (velocity: number, track = {}) => play({ bpm: 60, bars: 1, tracks: [{ instrument: 'strings', play: melody('C4:4', { velocity }), reverb: 0, ...track }] }, { normalize: false });
  const loud = await note(1), soft = await note(0.3);
  assert.ok(level(loud, 1, 3) > level(soft, 1, 3) * 2, 'a harder note is louder');
  const swell = await note(1, { expression: [[0, 0.2], [4, 1]] });
  assert.ok(level(swell, 3, 3.8) > level(swell, 0.5, 1.3) * 3, `a swell grows (${level(swell, 0.5, 1.3).toFixed(4)} to ${level(swell, 3, 3.8).toFixed(4)})`);
  const half = await note(1, { volume: 0.4 });
  assert.ok(level(half, 1, 3) < level(loud, 1, 3) * 0.6);
  // (an instrument recorded in stereo leans to that side and keeps some width; one recorded in mono goes all the way)
  const left = await note(1, { pan: -1 }), right = await note(1, { pan: 1 });
  assert.ok(level(left, 1, 3, 'left') > level(left, 1, 3, 'right') * 1.5 && level(right, 1, 3, 'right') > level(right, 1, 3, 'left') * 1.5);
  const flute = (pan: number) => play({ bpm: 60, bars: 1, tracks: [{ instrument: 'flute', play: 'C5:4', reverb: 0, pan }] }, { normalize: false });
  const [fluteLeft, fluteRight] = [await flute(-1), await flute(1)];
  assert.ok(level(fluteLeft, 1, 3, 'left') > level(fluteLeft, 1, 3, 'right') * 8 && level(fluteRight, 1, 3, 'right') > level(fluteRight, 1, 3, 'left') * 8, `panned hard to each side (${[level(fluteLeft, 1, 3, 'left'), level(fluteLeft, 1, 3, 'right'), level(fluteRight, 1, 3, 'left'), level(fluteRight, 1, 3, 'right')].map(v => v.toFixed(4))})`);
  // a bend of an octave up, on a range of 12
  const bent = await play({ bpm: 60, bars: 1, tracks: [{ instrument: 'flute', play: 'A4:4', bend: 12, bendRange: 12, reverb: 0 }] });
  assert.ok(Math.abs(cents(pitch(bent, 1.5, 300, 1500), 'A5')) < 30);
  // the reverb rings on after the note; without it the note just ends
  const dry = await play({ bpm: 120, bars: 1, tracks: [{ instrument: 'trumpet', play: 'C5:1 ~ ~ ~', reverb: 0 }] }), wet = await play({ bpm: 120, bars: 1, tracks: [{ instrument: 'trumpet', play: 'C5:1 ~ ~ ~', reverb: 1 }] });
  assert.ok(level(wet, 1, 1.6) > level(dry, 1, 1.6) * 4, 'reverb');
  assert.ok(level(await play({ bpm: 120, bars: 1, tracks: [{ instrument: 'trumpet', play: 'C5:1 ~ ~ ~', reverb: 1 }] }, { reverb: 0 }), 1, 1.6) < level(wet, 1, 1.6) * 0.5, 'the render can turn it down');
});

test('percussion tracks hit drums, each kit its own', async () => {
  const kit = (percussion: boolean | 'orchestra', pattern = percussionHits({ kick: 'x...' })) => play({ bpm: 120, bars: 1, tracks: [{ percussion, play: pattern, loop: false, reverb: 0 }] }, { normalize: false });
  const standard = await kit(true), orchestra = await kit('orchestra'), piano = await play({ bpm: 120, bars: 1, tracks: [{ play: 'C2', loop: false, reverb: 0 }] }, { normalize: false });
  assert.ok(level(standard, 0, 0.3) > 0.01 && level(orchestra, 0, 0.3) > 0.01);
  const differs = (a: RenderedMidi, b: RenderedMidi) => { let sum = 0; for (let i = 0; i < 12000; i++) sum += Math.abs(a.left[i] - b.left[i]); return sum / 12000; };
  assert.ok(differs(standard, orchestra) > 0.002, 'a concert bass drum is not a kick drum');
  assert.ok(differs(standard, piano) > 0.002, 'and neither is a piano');
  // a second drum track with another kit is on its own port, and still drums
  const two = await play({ bpm: 120, bars: 1, tracks: [...Array.from({ length: 16 }, () => ({ instrument: 'flute', play: '~', loop: false })), { percussion: true, play: '~', loop: false }, { percussion: 'orchestra' as const, play: percussionHits({ kick: 'x...' }), loop: false, reverb: 0 }] }, { normalize: false });
  assert.ok(differs(two, orchestra) < 1e-4, `the orchestra kit plays the same from the second port (${differs(two, orchestra)})`);
});

test('a render is normalized, repeatable, rings on, and loops without a seam', async () => {
  const score: MidiScore = { bpm: 120, bars: 2, tracks: [{ instrument: 'choir', play: chords('Dm Bb', { octave: 3 }), reverb: 0.8 }, { instrument: 'timpani', play: roll('D2', { beats: 4, end: true }), loop: false }] };
  const sound = await play(score), again = await play(score);
  let peak = 0, same = true;
  for (let i = 0; i < sound.left.length; i++) { peak = Math.max(peak, Math.abs(sound.left[i]), Math.abs(sound.right[i])); if (sound.left[i] !== again.left[i]) same = false; }
  assert.ok(Math.abs(peak - 0.89) < 1e-3, `the loudest moment is at 0.89 (${peak})`);
  assert.ok(same, 'the same score is the same sound, sample for sample');
  assert.equal(sound.length, 4);
  assert.ok(sound.duration > 4.5 && sound.duration < 16, `it rings on after its last bar, and ends (${sound.duration.toFixed(2)} s)`);
  assert.ok(level(sound, sound.duration - 0.2, sound.duration) < 0.002, 'by which time it is quiet');
  const quiet = await play(score, { normalize: false });
  assert.ok(quiet.peak < 0.6 && Math.abs(quiet.peak - sound.peak) < 1e-6, 'left as it comes out when asked');
  const loop = await play(score, { loop: true });
  assert.equal(loop.left.length, 4 * RATE);
  assert.ok(level(loop, 0, 0.05) > level(sound, 0, 0.05) * 1.02 || level(loop, 0, 0.3) > 0.01, 'the tail is laid over the beginning');
  const short = await play(score, { tail: 0.5 });
  assert.ok(short.duration <= 4.51);
  // an effect from the synth on the whole mix
  const { highCut } = await import('@tensorworks-net/tenvideo-synth');
  const dull = await play({ bpm: 120, bars: 1, tracks: [{ percussion: true, play: percussionHits({ 'closed hi-hat': 'xxxx' }), reverb: 0 }] }, { effects: [highCut(400)], normalize: false });
  const bright = await play({ bpm: 120, bars: 1, tracks: [{ percussion: true, play: percussionHits({ 'closed hi-hat': 'xxxx' }), reverb: 0 }] }, { normalize: false });
  assert.ok(level(dull, 0, 1) < level(bright, 0, 1) * 0.3);
});

test('a boost brings quiet music up under its loudest moments, and each track can be measured alone', async () => {
  // one hard drum hit, then soft strings: normalized to the hit, the strings are far down
  const score: MidiScore = { bpm: 120, bars: 2, tracks: [{ name: 'hit', percussion: 'orchestra', play: percussionHits({ 'concert bass drum': 'X' }, { step: 8 }), loop: false, reverb: 0 }, { name: 'bed', instrument: 'slow strings', play: melody('~:2 [D3 A3 F4]:6', { velocity: 0.5 }), loop: false, reverb: 0 }] };
  const plain = await play(score), lifted = await play(score, { boost: 6 });
  const gained = 20 * Math.log10(level(lifted, 2, 3.5) / level(plain, 2, 3.5));
  assert.ok(gained > 4.5 && gained < 6.5, `the strings are about 6 dB louder (${gained.toFixed(1)})`);
  let peak = 0;
  for (let i = 0; i < lifted.left.length; i++) peak = Math.max(peak, Math.abs(lifted.left[i]), Math.abs(lifted.right[i]));
  assert.ok(peak <= 0.8901, `and nothing goes over (${peak})`);
  const levels = await trackLevels(score);
  assert.deepEqual(levels.map(track => track.name), ['hit', 'bed']);
  assert.ok(levels[0].peak > levels[1].peak + 6, `the hit peaks well above the bed (${levels[0].peak} against ${levels[1].peak} dB)`);
  assert.ok(levels[1].playing > 2.5 && levels[1].playing < 4.5 && levels[1].loudness < levels[1].peak);
});

test('each track is measured in the soundfont it is given, and no other is looked at', async () => {
  // (an instrument by the soundfont's own name, measured in that soundfont while the one set for all is not there)
  const score: MidiScore = { bpm: 120, bars: 1, tracks: [{ name: 'squeeze', instrument: 'Bandoneon', play: 'D4:4', loop: false }] };
  configureMidi({ soundfont: join(dir, 'not-there.sf2') });
  try {
    const [squeeze] = await trackLevels(score, { soundfont: bundledSoundfont });
    assert.ok(squeeze.name === 'squeeze' && squeeze.playing > 1.5, `it played (${squeeze.playing} s)`);
  } finally { configureMidi({ soundfont: bundledSoundfont }); }
});

test('a MIDI file plays as the score it was saved from', async () => {
  const score: MidiScore = { bpm: 100, bars: 1, tracks: [{ instrument: 'harp', play: melody('D4 F4 A4 D5', { step: 1 }) }, { instrument: 'basses', play: 'D2:4' }] };
  const song = midiSong(score), file = song.save(join(dir, 'harp.mid'));
  const fromFile = midiFile(file);
  assert.ok(Math.abs(fromFile.seconds - song.seconds) < 0.06, `${fromFile.seconds} against ${song.seconds}`);
  assert.equal(fromFile.notes().length, 5);
  assert.deepEqual(fromFile.notes().map(note => note.key), song.notes().map(note => note.key));
  assert.equal(fromFile.name, 'harp');
  assert.ok(Math.abs(fromFile.atBeat(2) - 1.2) < 1e-6);
  const a = await song.render(), b = await fromFile.render();
  let apart = 0;
  for (let i = 0; i < Math.min(a.left.length, b.left.length, RATE * 2); i++) apart = Math.max(apart, Math.abs(a.left[i] - b.left[i]));
  assert.ok(apart < 1e-3, `the same sound (${apart})`);
  assert.throws(() => readMidi(new Uint8Array([1, 2, 3, 4])), /could not be read as a MIDI file/);
});

// ---- in a film ----
test('in a composition: music under the picture, made once, with its timing to hand', { skip: noFfmpeg }, async () => {
  const music = midiSong({ name: 'Fanfare', bpm: 120, bars: 2, tracks: [{ instrument: 'brass', play: melody('D4 D4 A4:2 | G4 F4 D4:2') }, { instrument: 'timpani', play: 'D2:4 A1:4' }] }, { volume: 0.7, fadeOut: 0.5 });
  const comp = composition({ name: 'with-music', size: [64, 36], fps: 10, duration: 6, layers: [solid('#123'), layer(music, { start: 1 })] });
  const cacheDir = join(dir, 'cache');
  const result = await render(comp, { log: silentLogger, cacheDir, out: join(dir, 'with-music.mp4') });
  assert.deepEqual(result.problems, []);
  assert.equal(probe(result.files[0].path).audio!.codec, 'aac');
  const heard = (from: number, to: number) => {
    const out = spawnSync('ffmpeg', ['-v', 'info', '-ss', String(from), '-t', String(to - from), '-i', result.files[0].path, '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
    return Number(out.match(/mean_volume: (-?[\d.]+|-inf)/)?.[1].replace('-inf', '-99'));
  };
  assert.ok(heard(0.1, 0.8) < -60, `silent before the music starts (${heard(0.1, 0.8)})`);
  assert.ok(heard(1.2, 4.8) > -30, `then it plays (${heard(1.2, 4.8)})`);
  assert.match(music.file!, /cache\/midi\/fanfare-[0-9a-f]{16}\.wav$/);
  assert.ok(music.duration! > 4 && music.duration! < 12, 'its length is the music and what rings on');
  const made = statSync(music.file!).mtimeMs;
  const again = await createRenderer(comp, { log: silentLogger, cacheDir });
  const clips = again.audio();
  await again.close();
  assert.equal(statSync(music.file!).mtimeMs, made, 'a second render uses the file it has');
  assert.deepEqual([clips[0].start, clips[0].volume, clips[0].fadeOut], [1, 0.7, 0.5]);
  // another soundfont setting, or other music, is another file
  const other = midiSong({ ...music.score, bpm: 121 }, { volume: 0.7 });
  const third = await createRenderer(composition({ size: [64, 36], duration: 1, layers: [other] }), { log: silentLogger, cacheDir });
  await third.close();
  assert.notEqual(other.file, music.file);
  assert.ok(existsSync(other.file!));
});

test('a piano roll draws the notes as they sound', async () => {
  const music = midiSong({ bpm: 60, bars: 1, tracks: [{ play: 'C4:2 ~ ~', loop: false }, { play: '~ ~ C5:2', loop: false }, { percussion: true, play: percussionHits({ kick: 'x' }, { step: 4 }), loop: false }] });
  const film = composition({ size: [200, 100], duration: 4, fps: 10, background: '#000', layers: [pianoRoll(music, { window: 4, playhead: 0.5, colors: ['#ff0000', '#0000ff', '#00ff00'], rest: 0.5, glow: 0, radius: 0 })] });
  // rows: C5 (72) at the top, C4 (60) at the bottom of the pitched part; now is in the middle
  const [high, low] = [100 * 0.84 * (1.5 / 15), 100 * 0.84 * (13.5 / 15)];
  let p = await pixel(film, 1, 120, Math.round(low));
  assert.ok(p[0] > 200 && p[2] < 10, `the first note is sounding at one second: bright red (${p})`);
  p = await pixel(film, 1, 180, Math.round(high));
  assert.ok(p[2] > 90 && p[2] < 160 && p[0] < 10, `the second is on its way from the right, dimmer (${p})`);
  p = await pixel(film, 3, 120, Math.round(high));
  assert.ok(p[2] > 200, 'and lit when it arrives');
  p = await pixel(film, 3, 30, Math.round(low));
  assert.ok(p[0] > 90 && p[0] < 160, 'while the first has moved off to the left');
  near(await pixel(film, 1, 100, 40), [255, 255, 255, 255], 140, 'the line marking now');
  p = await pixel(film, 0, 104, 92);
  assert.ok(p[1] > 100, `the drum flashes as it is struck (${p})`);
});

test('the example piece: an orchestra in tune with its own harmony', async () => {
  const { epicMusic, epicScore, PROGRESSION } = await import('../../../examples/epic.ts');
  const music = epicMusic();
  assert.ok(music.seconds > 60 && music.seconds < 80, `${music.seconds} s`);
  assert.equal(music.tracks.length, 18);
  assert.ok(music.atBar(16) - music.atBar(8) < music.atBar(8) - 2, 'the march takes less time than the dawn for the same eight bars: it is faster');
  // every pitched note belongs to D minor, or is the C sharp of its dominant
  const allowed = new Set([2, 4, 5, 7, 9, 10, 0, 1]);
  const strays = music.notes().filter(note => !note.percussion && !allowed.has(note.key % 12));
  assert.deepEqual(strays, []);
  // …and C sharp sounds only in the bars whose chord is A (the seventh of the theme, and the climb)
  const bars = [14, 22, 25].map(bar => [music.atBar(bar), music.atBar(bar + 1)]);
  for (const note of music.notes().filter(item => !item.percussion && item.key % 12 === 1)) assert.ok(bars.some(([from, to]) => note.start >= from - 0.05 && note.start < to), `a C sharp at ${note.start.toFixed(2)} s`);
  assert.equal(PROGRESSION.split(' ').length, 8);
  // options change it: without choir and percussion there are three tracks fewer; a tone lower, every note is
  assert.equal(epicMusic({ choir: false, percussion: false }).tracks.length, 15);
  const lower = epicMusic({ transpose: -2, humanize: 0 }).notes().filter(note => !note.percussion), written = epicMusic({ humanize: 0 }).notes().filter(note => !note.percussion);
  assert.ok(lower.length === written.length && lower.every((note, n) => note.key === written[n].key - 2));
  assert.ok(Math.abs(midiSong(epicScore({ pace: 0.5 })).seconds - music.seconds * 2) < 0.01);
  const sound = await music.render();
  const loud = (from: number, to: number) => 20 * Math.log10(level(sound, from, to));
  assert.ok(loud(music.atBar(16), music.atBar(24)) > loud(0, music.atBar(8)) + 5, 'the summit is much louder than the dawn');
  assert.ok(loud(sound.duration - 0.25, sound.duration) < -40, 'and it ends in quiet');
});
