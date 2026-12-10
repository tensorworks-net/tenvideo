// A score is a whole piece of music as data: a tempo, and tracks that each play a pattern on an instrument.
// renderScore turns one into sound.
import { TenvideoError } from '@tensorworks-net/tenvideo';
import { drumTail, renderDrum, type Kit } from './drums.ts';
import { clamp, panGains, rng } from './dsp.ts';
import { applyEffect, effectTail, limit, type Fx } from './effects.ts';
import { instruments, type InstrumentName } from './instruments.ts';
import type { Patch } from './patch.ts';
import { melody, type Pattern } from './pattern.ts';
import { frequency } from './theory.ts';
import { defaultEnvelope, renderNote } from './voice.ts';

export interface Track {
  name?: string;
  instrument?: Patch | InstrumentName;   // what plays the pattern's notes. Default 'piano'. Drum hits need none
  play: Pattern | string;                // a pattern, or a melody written out ('C4 E4 G4:2')
  volume?: number;                       // Default 1
  pan?: number;                          // -1 left to 1 right. Default 0
  transpose?: number;                    // semitones
  effects?: Fx[];
  kit?: Kit;                             // changes to the drums: { snare: { tune: 2 }, hat: { level: 0.6 } }
  loop?: boolean;                        // the pattern starts over until the song ends. Default true
  mute?: boolean;
}

export interface Score {
  bpm?: number;              // beats a minute. Default 120
  beatsPerBar?: number;      // Default 4
  bars?: number;             // how long the song is; or `beats`. Default: as long as its longest pattern, to a whole bar
  beats?: number;
  swing?: number;            // 0 to 1: every second step is played late; 1 is a full triplet shuffle. Default 0
  swingStep?: number;        // the step that swings, in beats: 0.5 swings eighth notes, 0.25 sixteenths. Default 0.5
  humanize?: number;         // 0 to 1: small differences in timing and force from note to note. Default 0
  tuning?: number;           // hertz of the A above middle C. Default 440
  tracks: Track[];
  effects?: Fx[];            // on the whole mix
  volume?: number;           // Default 1
  seed?: number;             // for everything random in it (noise, humanizing). Default 1
}

export interface RenderOptions {
  sampleRate?: number;       // Default 48000
  // Made to repeat without a seam: it is cut at exactly the song's length, and what would have rung on past the
  // end (reverb, the last notes dying away) is laid over the beginning instead.
  loop?: boolean;
  tail?: number;             // the most seconds of ringing kept after the last beat. Default: as much as there is, up to 12
}

export interface Rendered {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
  duration: number;          // seconds of sound
  length: number;            // seconds of music: where the song's last bar ends (a loop's `duration` is exactly this)
  // how loud each track was going into the mix (after its own effects, volume and pan), for balancing them
  tracks: { name: string; peak: number; rms: number }[];
}

// The patch a track plays: its own, or the instrument it names
export const patchOf = (track: Track): Patch => {
  const instrument = track.instrument ?? 'piano';
  if (typeof instrument !== 'string') return instrument;
  const patch = instruments[instrument];
  if (!patch) throw new TenvideoError(`there is no instrument "${instrument}" (there are: ${Object.keys(instruments).join(', ')})`);
  return patch;
};

// The length of a score in beats
export function scoreBeats(score: Score): number {
  const perBar = score.beatsPerBar ?? 4;
  if (score.beats !== undefined) return score.beats;
  if (score.bars !== undefined) return score.bars * perBar;
  const longest = Math.max(0, ...score.tracks.filter(track => !track.mute).map(track => (typeof track.play === 'string' ? melody(track.play) : track.play).length));
  return Math.ceil(longest / perBar - 1e-9) * perBar;
}

// Seconds from the start of a score to a beat, with its swing
export function beatTime(score: Score, beat: number): number {
  const swing = clamp(score.swing ?? 0), step = score.swingStep ?? 0.5;
  let warped = beat;
  if (swing > 0 && step > 0) {
    // (each pair of steps is stretched and squeezed: the second starts up to a third of a step late)
    const pair = step * 2, base = Math.floor(beat / pair) * pair, within = beat - base, late = step * (1 + swing / 3);
    warped = base + (within < step ? (within / step) * late : late + ((within - step) / step) * (pair - late));
  }
  return (warped * 60) / (score.bpm ?? 120);
}

export function renderScore(score: Score, { sampleRate = 48000, loop = false, tail }: RenderOptions = {}): Rendered {
  const sr = sampleRate, bpm = score.bpm ?? 120;
  if (!(bpm > 0)) throw new TenvideoError(`a tempo of ${bpm} beats a minute cannot be played`);
  const beats = scoreBeats(score), length = beatTime(score, beats);
  if (!(length > 0)) throw new TenvideoError('the score has nothing in it: give a track a pattern, or the score `bars`');
  const tracks = score.tracks.filter(track => !track.mute).map(track => ({ track, pattern: typeof track.play === 'string' ? melody(track.play) : track.play, patch: patchOf(track) }));

  // how long it rings on after the last beat
  let ring = 0;
  for (const { track, pattern, patch } of tracks) {
    const voices = Math.max(0, ...pattern.events.map(event => (event.drum ? drumTail(event.drum, track.kit?.[event.drum]) : patch.envelope?.release ?? defaultEnvelope.release)));
    const chain = [...(patch.effects ?? []), ...(track.effects ?? []), ...(score.effects ?? [])];
    ring = Math.max(ring, voices + chain.reduce((sum, fx) => sum + effectTail(fx, bpm), 0));
  }
  ring = Math.min(tail ?? 12, ring + 0.05);

  const whole = Math.round(length * sr), total = whole + Math.ceil(ring * sr);
  const left = new Float32Array(total), right = new Float32Array(total);
  const seed = score.seed ?? 1, human = clamp(score.humanize ?? 0), levels: Rendered['tracks'] = [];

  tracks.forEach(({ track, pattern, patch }, index) => {
    const trackL = new Float32Array(total), trackR = new Float32Array(total), random = rng(seed * 7919 + index * 104729);
    const times = track.loop === false || !(pattern.length > 0) ? 1 : Math.ceil(beats / pattern.length - 1e-9);
    const shift = (track.transpose ?? 0) + (patch.octave ?? 0) * 12;
    let voice = 0;
    for (let pass = 0; pass < times; pass++) {
      const offset = pass * pattern.length;
      pattern.events.forEach((event, at) => {
        const from = offset + event.at;
        if (from >= beats - 1e-9) return;
        const begin = beatTime(score, from), end = beatTime(score, Math.min(beats, from + event.length));
        const start = Math.max(0, Math.round((begin + (human ? (random() - 0.5) * 0.024 * human : 0)) * sr));
        const velocity = clamp(event.velocity * (human ? 1 + (random() - 0.5) * 0.4 * human : 1));
        const noteSeed = seed * 31 + index * 1009 + ++voice * 7;
        if (event.drum) {
          // (an open hi-hat rings until the next hat closes it)
          let choke: number | undefined;
          if (event.drum === 'openHat') {
            const next = pattern.events.slice(at + 1).find(other => other.drum === 'hat' || other.drum === 'openHat');
            const when = next ? offset + next.at : pattern.events.some(other => other.drum === 'hat' || other.drum === 'openHat') && pass + 1 < times ? offset + pattern.length + pattern.events.find(other => other.drum === 'hat' || other.drum === 'openHat')!.at : undefined;
            if (when !== undefined && when > from) choke = beatTime(score, when) - begin;
          }
          renderDrum(trackL, trackR, start, event.drum, velocity, track.kit?.[event.drum] ?? {}, sr, noteSeed, choke);
        } else {
          for (const note of event.notes ?? []) renderNote(trackL, trackR, start, frequency(note + shift, score.tuning), velocity, Math.max(0.005, end - begin), patch, sr, noteSeed + note * 13);
        }
      });
    }
    for (const fx of [...(patch.effects ?? []), ...(track.effects ?? [])]) applyEffect(fx, trackL, trackR, sr, bpm);
    const [l, r] = panGains(track.pan ?? 0), volume = track.volume ?? 1;
    let most = 0, energy = 0;
    for (let i = 0; i < total; i++) {
      const a = trackL[i] * l * volume, b = trackR[i] * r * volume;
      left[i] += a;
      right[i] += b;
      most = Math.max(most, Math.abs(a), Math.abs(b));
      if (i < whole) energy += a * a + b * b;
    }
    levels.push({ name: track.name ?? (typeof track.instrument === 'string' ? track.instrument : track.instrument?.name) ?? (pattern.events.some(event => event.drum) ? 'drums' : 'track'), peak: most, rms: Math.sqrt(energy / (2 * whole)) });
  });

  for (const fx of score.effects ?? []) applyEffect(fx, left, right, sr, bpm);

  let count = total;
  if (loop) {
    // (a tail longer than one lap is folded round as many times as it takes)
    for (let i = whole; i < total; i++) { const to = (i - whole) % whole; left[to] += left[i]; right[to] += right[i]; }
    count = whole;
  }
  let outL = left.subarray(0, count), outR = right.subarray(0, count);

  // level: quiet mixes are brought up to the ceiling; loud ones are brought down to within a few decibels of it.
  // The score's volume is applied then, and the limiter takes the rest, so a volume above 1 is louder, not clipped
  const ceiling = 0.89, volume = score.volume ?? 1;
  let peak = 0;
  for (let i = 0; i < count; i++) peak = Math.max(peak, Math.abs(outL[i]), Math.abs(outR[i]));
  if (peak > 0) {
    const gain = (peak > ceiling * 1.5 ? (ceiling * 1.5) / peak : peak < ceiling ? ceiling / peak : 1) * volume;
    for (let i = 0; i < count; i++) { outL[i] *= gain; outR[i] *= gain; }
    limit(outL, outR, sr, ceiling);
  }

  if (!loop) {
    // (the silence after the last sound is cut off, and the very end faded so it does not click)
    let last = count - 1;
    while (last > whole && Math.abs(outL[last]) < 0.0005 && Math.abs(outR[last]) < 0.0005) last--;
    count = Math.min(count, Math.max(whole, last + Math.round(0.03 * sr)));
    outL = outL.subarray(0, count);
    outR = outR.subarray(0, count);
    const fade = Math.min(count, Math.round(0.01 * sr));
    for (let i = 0; i < fade; i++) { const gain = i / fade; outL[count - 1 - i] *= gain; outR[count - 1 - i] *= gain; }
  }
  return { left: outL, right: outR, sampleRate: sr, duration: count / sr, length, tracks: levels };
}
