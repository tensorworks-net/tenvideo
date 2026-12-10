// Sound effects for video: the clicks, whooshes and chimes that go with things moving on screen. Each is a small
// score for the same synth, so each is a layer: layer(sfx.whoosh(), { start: 2.4 }).
import { bitcrush, delay, highCut, reverb, type Fx } from './effects.ts';
import type { DrumName, Kit } from './drums.ts';
import { instruments } from './instruments.ts';
import type { Patch } from './patch.ts';
import type { NoteEvent } from './pattern.ts';
import { rng } from './dsp.ts';
import { song, type SoundOptions, type SynthSource } from './source.ts';
import { midi, type NoteLike } from './theory.ts';

export interface SfxOptions extends SoundOptions {
  pitch?: number;         // semitones up or down. Default 0
}

// One strike of a part: when, for how long, how hard, and its notes (or a drum)
interface Hit { at?: number; held: number; velocity?: number; notes?: NoteLike[]; drum?: DrumName }
// A part plays one hit (`notes`, `at`, `held`), or several (`hits`), on one patch
interface Part { patch?: Patch; notes?: NoteLike[]; at?: number; held?: number; velocity?: number; hits?: Hit[]; effects?: Fx[]; volume?: number; kit?: Kit }

// (one second a beat, so a part's times are seconds)
function make(name: string, seconds: number, parts: Part[], { pitch = 0, ...options }: SfxOptions, effects?: Fx[]): SynthSource {
  return song({
    bpm: 60, beats: seconds, effects,
    tracks: parts.map(part => {
      const hits: Hit[] = part.hits ?? [{ at: part.at, held: part.held ?? seconds, velocity: part.velocity, notes: part.notes }];
      // (drums are tuned by their kit; notes by the track)
      const kit = part.kit && pitch ? Object.fromEntries(Object.entries(part.kit).map(([drum, settings]) => [drum, { ...settings, tune: (settings?.tune ?? 0) + pitch }])) : part.kit;
      return {
        instrument: part.patch, effects: part.effects, volume: part.volume, loop: false, transpose: pitch, kit,
        play: { length: seconds, events: hits.map(hit => ({ at: hit.at ?? 0, length: hit.held, velocity: hit.velocity ?? 0.9, ...(hit.drum ? { drum: hit.drum } : { notes: (hit.notes ?? ['C4']).map(midi) }) })) }
      };
    })
  }, { name, ...options });
}

const blip = (decay: number, bend = 0): Patch => ({
  oscillators: [{ wave: 'sine' }], envelope: { attack: 0.0005, decay, sustain: 0, release: decay },
  ...(bend ? { pitchEnvelope: { amount: bend, decay: decay / 4 } } : {})
});
const hiss = (cutoff: number, decay: number, type: 'bandpass' | 'highpass' | 'lowpass' = 'bandpass'): Patch => ({
  oscillators: [{ wave: 'noise' }], envelope: { attack: 0.0005, decay, sustain: 0, release: decay },
  filter: { type, cutoff, resonance: 0.2 }
});
const air = (seconds: number, low: number, octaves: number, rise = 0.45): Patch => ({
  oscillators: [{ wave: 'pink' }, { wave: 'noise', level: 0.35 }],
  envelope: { attack: seconds * rise, decay: seconds * (1 - rise) * 1.6, sustain: 0, release: 0.08 },
  filter: { type: 'bandpass', cutoff: low, resonance: 0.3, envelope: { attack: seconds * rise, decay: seconds * (1 - rise), sustain: 0, release: 0.08, amount: octaves } }
});

export const sfx = {
  // a mouse button
  click: (options: SfxOptions = {}) => make('click', 0.03, [
    { patch: blip(0.012, 18), notes: ['C6'], held: 0.02 },
    { patch: hiss(4500, 0.008, 'highpass'), notes: ['C4'], held: 0.01, volume: 0.5 }
  ], options),
  // smaller and higher: a tick of a clock, a step of a counter
  tick: (options: SfxOptions = {}) => make('tick', 0.02, [{ patch: blip(0.006, 12), notes: ['G7'], held: 0.012 }, { patch: hiss(7000, 0.004, 'highpass'), notes: ['C4'], held: 0.006, volume: 0.4 }], options),
  // a key on a keyboard. Vary `pitch` a little from one to the next (-1 to 1) and a run of them sounds typed, not stamped
  key: (options: SfxOptions = {}) => make('key', 0.05, [
    { patch: hiss(2600, 0.012), notes: ['C4'], held: 0.015 },
    { patch: blip(0.02, 6), notes: ['F#3'], held: 0.025, volume: 0.7 }
  ], options),
  // a bubble: something appearing
  pop: (options: SfxOptions = {}) => make('pop', 0.08, [{ patch: blip(0.05, -14), notes: ['A5'], held: 0.06 }], options),
  // air going past: something sliding or flying by. `duration` is how long it takes.
  whoosh: ({ duration = 0.6, ...options }: SfxOptions & { duration?: number } = {}) =>
    make('whoosh', duration, [{ patch: air(duration, 260, 4.2), notes: ['C4'], held: duration }], options, [reverb({ size: 0.3, mix: 0.12 })]),
  // a quicker, thinner one: a swipe, a card flicked
  swish: ({ duration = 0.22, ...options }: SfxOptions & { duration?: number } = {}) =>
    make('swish', duration, [{ patch: air(duration, 900, 3, 0.35), notes: ['C4'], held: duration }], options),
  // tension building up to a moment, `duration` long; the moment is at its end
  riser: ({ duration = 2, ...options }: SfxOptions & { duration?: number } = {}) => make('riser', duration, [
    { patch: { oscillators: [{ wave: 'noise' }], envelope: { attack: duration, decay: 0.1, sustain: 1, release: 0.06 }, filter: { type: 'bandpass', cutoff: 300, resonance: 0.35, envelope: { attack: duration, decay: 0.1, sustain: 1, release: 0.06, amount: 5 } } }, notes: ['C4'], held: duration, volume: 0.8 },
    { patch: { oscillators: [{ wave: 'saw', unison: 3, spread: 30, stereo: 0.8 }], envelope: { attack: duration, decay: 0.1, sustain: 1, release: 0.06 }, filter: { cutoff: 4000 }, pitchEnvelope: { amount: -24, decay: duration / 2.5 } }, notes: ['C5'], held: duration, volume: 0.5 }
  ], options, [reverb({ size: 0.5, mix: 0.2 })]),
  // a deep hit with a long tail: a title landing, a cut to black
  impact: (options: SfxOptions = {}) => make('impact', 0.4, [
    { patch: { oscillators: [{ wave: 'sine' }], envelope: { attack: 0.001, decay: 1.4, sustain: 0, release: 1 }, pitchEnvelope: { amount: 26, decay: 0.045 }, drive: 2.2 }, notes: ['G1'], held: 0.4 },
    { patch: { oscillators: [{ wave: 'noise' }], envelope: { attack: 0.001, decay: 0.5, sustain: 0, release: 0.4 }, filter: { cutoff: 900, envelope: { attack: 0, decay: 0.25, sustain: 0, amount: 3 } } }, notes: ['C4'], held: 0.3, volume: 0.7 }
  ], options, [reverb({ size: 0.85, mix: 0.3, lowCut: 60 })]),
  // one clear bell
  ding: ({ note = 'E6', ...options }: SfxOptions & { note?: NoteLike } = {}) =>
    make('ding', 0.3, [{ patch: instruments.bell, notes: [note], held: 0.3 }], options, [reverb({ size: 0.5, mix: 0.15 })]),
  // three bells going up
  chime: (options: SfxOptions = {}) => make('chime', 0.5, (['C6', 'E6', 'G6'] as const).map((note, i) => ({ patch: instruments.bell, notes: [note], at: i * 0.09, held: 0.3, velocity: 0.75 })), options, [reverb({ size: 0.6, mix: 0.2 })]),
  // two soft notes: a message arriving
  notify: (options: SfxOptions = {}) => make('notify', 0.4, [
    { patch: instruments.kalimba, notes: ['E5'], held: 0.15 },
    { patch: instruments.kalimba, notes: ['A5'], at: 0.13, held: 0.25 }
  ], options, [reverb({ size: 0.4, mix: 0.15 })]),
  // a quick rise through a major chord: it worked
  success: (options: SfxOptions = {}) => make('success', 0.6, (['C5', 'E5', 'G5', 'C6'] as const).map((note, i) => ({ patch: instruments.marimba, notes: [note], at: i * 0.075, held: 0.25, velocity: 0.7 + i * 0.08 })), options, [reverb({ size: 0.45, mix: 0.18 })]),
  // two low buzzes: it did not
  error: (options: SfxOptions = {}) => {
    const buzz: Patch = { oscillators: [{ wave: 'square' }, { wave: 'saw', detune: 12, level: 0.5 }], envelope: { attack: 0.004, decay: 0.05, sustain: 0.8, release: 0.04 }, filter: { cutoff: 1400 } };
    return make('error', 0.36, [{ patch: buzz, notes: ['G#3'], held: 0.12 }, { patch: buzz, notes: ['E3'], at: 0.16, held: 0.18 }], options);
  },
  // high bells scattered over `duration` seconds: something magical, something finished
  sparkle: ({ duration = 1.2, seed = 1, pitch = 0, ...options }: SfxOptions & { duration?: number; seed?: number } = {}) => {
    const random = rng(seed), notes = [84, 86, 88, 91, 93, 96, 98, 100], count = Math.max(4, Math.round(duration * 9));
    const events: NoteEvent[] = Array.from({ length: count }, (_, i) => ({ at: (i / count) * duration * (0.85 + random() * 0.15), length: 0.2, velocity: 0.35 + random() * 0.45, notes: [notes[Math.floor(random() * notes.length)] + pitch] }));
    return song({ bpm: 60, beats: duration, effects: [delay({ time: 0.16, feedback: 0.3, mix: 0.25, pingPong: true }), reverb({ size: 0.7, mix: 0.3 })], tracks: [{ instrument: instruments.musicBox, loop: false, play: { length: duration, events } }] }, { name: 'sparkle', ...options });
  },
  // a whip: a quick swing through the air and a crack at its end
  whip: (options: SfxOptions = {}) => make('whip', 0.2, [
    { patch: air(0.15, 600, 3.6, 0.9), notes: ['C4'], held: 0.15, volume: 0.45 },
    { patch: hiss(3000, 0.02, 'highpass'), notes: ['C4'], at: 0.14, held: 0.025 },
    { patch: blip(0.018, 24), notes: ['E6'], at: 0.14, held: 0.02, volume: 0.6 }
  ], options, [reverb({ size: 0.35, mix: 0.12 })]),
  // a page of paper turned: a crisp rustle and the soft flap of it landing
  pageTurn: (options: SfxOptions = {}) => make('pageTurn', 0.45, [
    {
      patch: { oscillators: [{ wave: 'noise' }, { wave: 'pink', level: 0.5 }], envelope: { attack: 0.16, decay: 0.22, sustain: 0, release: 0.06 }, tremolo: { rate: 26, depth: 0.7 },
        filter: { type: 'bandpass', cutoff: 2200, resonance: 0.15, envelope: { attack: 0.16, decay: 0.2, sustain: 0, amount: 1.2 } } },
      notes: ['C4'], held: 0.32
    },
    { patch: hiss(500, 0.05, 'lowpass'), notes: ['C4'], at: 0.3, held: 0.06, volume: 0.7 }
  ], options, [reverb({ size: 0.2, mix: 0.08 })]),
  // a switch in an interface flicked: two small clicks, rising when it turns on, falling when it turns off
  toggle: ({ on = true, ...options }: SfxOptions & { on?: boolean } = {}) => make('toggle', 0.07, [
    { patch: blip(0.008, 10), notes: [on ? 'E6' : 'A6'], held: 0.01 },
    { patch: blip(0.01, 8), notes: [on ? 'A6' : 'E6'], at: 0.035, held: 0.012, volume: 0.85 },
    { patch: hiss(6000, 0.004, 'highpass'), hits: [{ held: 0.005 }, { at: 0.035, held: 0.005 }], volume: 0.35 }
  ], options),
  // a camera taking a picture: a phone's two quick clicks ('digital'), or a film camera's slap and the whirr of its winder ('film')
  shutter: ({ style = 'digital', ...options }: SfxOptions & { style?: 'digital' | 'film' } = {}) => style === 'film'
    ? make('shutter', 0.62, [
      { patch: hiss(1600, 0.03), notes: ['C4'], held: 0.03 },
      { patch: blip(0.035, -10), notes: ['D3'], held: 0.035, volume: 0.8 },
      { patch: hiss(5200, 0.01, 'highpass'), notes: ['C4'], at: 0.06, held: 0.012, volume: 0.6 },
      {
        patch: { oscillators: [{ wave: 'saw' }, { wave: 'noise', level: 0.6 }], envelope: { attack: 0.02, decay: 0.1, sustain: 0.8, release: 0.05 }, tremolo: { rate: 38, depth: 0.85 }, filter: { type: 'bandpass', cutoff: 1300, resonance: 0.4 } },
        notes: ['A2'], at: 0.18, held: 0.38, volume: 0.8
      }
    ], options, [reverb({ size: 0.25, mix: 0.08 })])
    : make('shutter', 0.16, [
      { patch: hiss(3200, 0.012), hits: [{ held: 0.014 }, { at: 0.085, held: 0.02, velocity: 0.8 }] },
      { patch: blip(0.016, 20), hits: [{ held: 0.016, notes: ['A5'] }, { at: 0.085, held: 0.02, notes: ['E5'], velocity: 0.8 }], volume: 0.7 }
    ], options, [reverb({ size: 0.2, mix: 0.06 })]),
  // a record pulled back and pushed on under the needle
  recordScratch: (options: SfxOptions = {}) => {
    const scratch = (bend: number, decay: number, sweep: number): Patch => ({
      oscillators: [{ wave: 'saw' }, { wave: 'noise', level: 0.45 }], envelope: { attack: 0.008, decay: 0.1, sustain: 0.9, release: 0.03 },
      filter: { type: 'bandpass', cutoff: 1000, resonance: 0.45, envelope: { attack: decay, decay: 0.05, sustain: 1, amount: sweep } }, pitchEnvelope: { amount: bend, decay }, drive: 1.6
    });
    return make('recordScratch', 0.44, [
      { patch: scratch(-19, 0.07, 1.4), notes: ['A3'], held: 0.15 },
      { patch: scratch(14, 0.12, -1), notes: ['E3'], at: 0.18, held: 0.24, velocity: 0.8 }
    ], options);
  },
  // a typewriter's key: a harder, more metal strike than `key`. Vary `pitch` a little from one to the next
  typewriter: (options: SfxOptions = {}) => make('typewriter', 0.09, [
    { patch: hiss(1800, 0.02), notes: ['C4'], held: 0.02 },
    { patch: blip(0.035, -8), notes: ['C3'], held: 0.03, volume: 0.8 },
    { patch: { oscillators: [{ wave: 'square' }, { wave: 'square', ratio: 2.76, level: 0.6 }], envelope: { attack: 0.0005, decay: 0.03, sustain: 0, release: 0.03 }, filter: { type: 'highpass', cutoff: 2000 } }, notes: ['A5'], at: 0.004, held: 0.03, volume: 0.3 }
  ], options),
  // the end of a typewriter's line: its bell, the ratchet of the carriage going back, and the stop
  carriageReturn: (options: SfxOptions = {}) => {
    const ticks: Hit[] = [];
    for (let i = 0, at = 0.3, gap = 0.05; i < 14; i++, at += gap, gap = Math.max(0.024, gap * 0.94)) ticks.push({ at, held: 0.008, velocity: 0.55 + 0.03 * i, notes: ['C7'] });
    const stop = ticks[ticks.length - 1].at! + 0.06;
    return make('carriageReturn', stop + 0.08, [
      { patch: instruments.bell, notes: ['A6'], held: 0.25, velocity: 0.8 },
      { patch: blip(0.006, 10), hits: ticks, volume: 0.6 },
      { patch: hiss(3500, 0.006, 'highpass'), hits: ticks, volume: 0.4 },
      { patch: blip(0.06, -10), notes: ['G2'], at: stop, held: 0.06 },
      { patch: hiss(900, 0.05, 'lowpass'), notes: ['C4'], at: stop, held: 0.05, volume: 0.8 }
    ], options, [reverb({ size: 0.3, mix: 0.1 })]);
  },
  // digital noise breaking up for `duration` seconds: a glitch in the picture, a signal lost. `seed` picks another
  glitch: ({ duration = 0.4, seed = 1, ...options }: SfxOptions & { duration?: number; seed?: number } = {}) => {
    const random = rng(seed), bursts = Math.max(3, Math.round(duration * 24)), tones: Hit[] = [], noise: Hit[] = [];
    for (let i = 0; i < bursts; i++) {
      const at = (i / bursts) * duration + random() * (duration / bursts) * 0.5, held = 0.008 + random() * 0.03;
      (random() < 0.6 ? tones : noise).push({ at, held, velocity: 0.5 + random() * 0.5, notes: [40 + Math.floor(random() * 50)] });
    }
    const buzz: Patch = { oscillators: [{ wave: 'square' }, { wave: 'saw', ratio: 1.5, level: 0.5 }], envelope: { attack: 0.0005, decay: 0.05, sustain: 1, release: 0.004 } };
    const crackle: Patch = { oscillators: [{ wave: 'noise' }], envelope: { attack: 0.0005, decay: 0.05, sustain: 1, release: 0.004 }, filter: { type: 'bandpass', cutoff: 3000, resonance: 0.3 } };
    return make('glitch', duration, [{ patch: buzz, hits: tones }, { patch: crackle, hits: noise, volume: 0.8 }], options, [bitcrush({ bits: 5, downsample: 6 })]);
  },
  // a heart beating `beats` times at `bpm`: lub-dub, low and soft
  heartbeat: ({ beats = 2, bpm = 72, ...options }: SfxOptions & { beats?: number; bpm?: number } = {}) => {
    const period = 60 / bpm, count = Math.max(1, Math.round(beats));
    const thump: Patch = { oscillators: [{ wave: 'sine' }, { wave: 'triangle', ratio: 2, level: 0.25 }], envelope: { attack: 0.004, decay: 0.12, sustain: 0, release: 0.12 }, pitchEnvelope: { amount: 10, decay: 0.03 }, drive: 1.4 };
    const hits: Hit[] = [];
    for (let i = 0; i < count; i++) hits.push({ at: i * period, held: 0.1, notes: ['A1'] }, { at: i * period + 0.17, held: 0.09, velocity: 0.7, notes: ['C2'] });
    return make('heartbeat', count * period, [{ patch: thump, hits }], options, [highCut(900)]);
  },
  // a snare roll that speeds up and grows over `duration` seconds, landing on a cymbal unless `crash` is false
  drumRoll: ({ duration = 2, crash = true, ...options }: SfxOptions & { duration?: number; crash?: boolean } = {}) => {
    const hits: Hit[] = [];
    for (let at = 0; at < duration - 0.02;) {
      const done = at / duration;
      hits.push({ at, held: 0.04, velocity: 0.3 + 0.65 * done ** 1.5, drum: 'snare' });
      at += 1 / (12 + 14 * done);
    }
    if (crash) hits.push({ at: duration, held: 0.5, velocity: 1, drum: 'crash' }, { at: duration, held: 0.2, velocity: 1, drum: 'kick' });
    return make('drumRoll', duration + (crash ? 0.5 : 0.05), [{ hits, kit: { snare: { decay: 0.7 } } }], options, [reverb({ size: 0.5, mix: 0.15 })]);
  },
  // a tone and a rush of air swept up (or down) over `duration` seconds: a title rising, a panel dropping away
  sweep: ({ direction = 'up', duration = 0.8, ...options }: SfxOptions & { direction?: 'up' | 'down'; duration?: number } = {}) => {
    const up = direction === 'up';
    const shape = up ? { attack: duration * 0.9, decay: duration * 0.2, sustain: 0, release: 0.05 } : { attack: 0.02, decay: duration * 0.9, sustain: 0, release: 0.05 };
    return make('sweep', duration, [
      { patch: { oscillators: [{ wave: 'noise' }, { wave: 'pink', level: 0.6 }], envelope: shape, filter: { type: 'bandpass', cutoff: 300, resonance: 0.35, envelope: { ...shape, amount: 4 } } }, notes: ['C4'], held: duration, volume: 0.8 },
      { patch: { oscillators: [{ wave: 'sine' }, { wave: 'triangle', ratio: 2, level: 0.3 }], envelope: shape, pitchEnvelope: { amount: up ? -24 : 24, decay: duration / 2.5 } }, notes: [up ? 'C6' : 'C4'], held: duration, volume: 0.35 }
    ], options, [reverb({ size: 0.45, mix: 0.18 })]);
  }
};
