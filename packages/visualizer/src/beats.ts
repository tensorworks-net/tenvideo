// When things happen in a piece of sound: onsets (each new note or hit) and beats (the steady pulse under them),
// for cutting pictures to music.
//
//   const hits = await onsets('music.mp3', { band: 'kick' });     // seconds into the sound
//   const { bpm, times } = await beats('music.mp3');
//   sequence(times.slice(0, 8).map((at, i) => ({ layer: shots[i], duration: ... })))
//
// Times are seconds into the sound itself. If the sound's layer starts later, or is trimmed, map them into the
// composition with the core's timeOf(musicLayer, t), as for any other moment in a source.
//
// Onsets are found by spectral flux: how much louder each frequency got since a hundredth of a second before,
// added up, with a peak in that taken as a new event where it stands out from its surroundings. Each is then placed
// on the sample where the sound rises most steeply, so cuts land on the attack itself. Beats are the period that
// repeats most in that flux (between `tempo` bpm), lined up with the onsets. For music made in code (a synth song,
// a MIDI piece) the beats are not guessed: they are read from its score.
import { TenvideoError, isSource, type Source } from '@tensorworks-net/tenvideo';
import { bandRange, type Band } from './analysis.ts';
import { loadAudio, type AudioData, type AudioInput, type DecodeOptions } from './audio.ts';
import { realFft, windowFunction, windowGain } from './fft.ts';

export interface OnsetOptions extends Omit<DecodeOptions, 'channels'> {
  band?: Band;              // listen only here: 'kick' for the kick drum, 'treble' for hi-hats. Default: everything
  // How far a change must stand above the average change around it, as a part of the strongest change in the
  // sound. Lower finds quieter onsets (and more false ones). Default 0.08
  threshold?: number;
  minGap?: number;          // seconds from one onset to the next, at least. Default 0.1
  from?: number;            // seconds into the sound to look from. Default 0
  to?: number;              // …and to. Default: its end
  channel?: number;         // only this channel. Default: all, mixed
  fftSize?: number;         // Default 2048
}

export interface OnsetStrength {
  readonly rate: number;         // values a second
  readonly values: Float32Array; // how much the sound's spectrum rose at each, from 0 to 1 (the strongest rise)
}

const HOP = 512;
// (how much quiet detail counts: amplitudes are compressed as log(1 + COMPRESSION × a), a being 1 at full scale)
const COMPRESSION = 100;

// The spectral flux of a sound: how much it rose, from moment to moment, in the band asked for
export function onsetStrength(data: AudioData, { band, channel, fftSize = 2048 }: Pick<OnsetOptions, 'band' | 'channel' | 'fftSize'> = {}): OnsetStrength {
  const samples = channel === undefined ? data.mono : data.channels[channel];
  if (!samples) throw new TenvideoError(`onsets: there is no channel ${channel} in ${data.name}`);
  const transform = realFft(fftSize), shape = windowFunction('hann', fftSize), scale = 2 / windowGain(shape).gain;
  const binHz = data.sampleRate / fftSize, [low, high] = band ? bandRange(band) : [0, data.sampleRate / 2];
  const first = Math.max(1, Math.ceil(low / binHz)), last = Math.min(transform.bins, Math.max(first + 1, Math.ceil(high / binHz)));
  const frames = Math.ceil(samples.length / HOP) + 1;
  const segment = new Float64Array(fftSize), power = new Float64Array(transform.bins);
  let before = new Float64Array(transform.bins), now = new Float64Array(transform.bins);
  const values = new Float32Array(frames);
  let strongest = 0;
  for (let n = 0; n < frames; n++) {
    const start = n * HOP - fftSize / 2;
    for (let i = 0; i < fftSize; i++) { const at = start + i; segment[i] = at >= 0 && at < samples.length ? samples[at] : 0; }
    transform.power(segment, power, shape);
    let rise = 0;
    for (let k = first; k < last; k++) {
      now[k] = Math.log1p(COMPRESSION * Math.sqrt(power[k]) * scale);
      if (n > 0 && now[k] > before[k]) rise += now[k] - before[k];
    }
    values[n] = rise;
    strongest = Math.max(strongest, rise);
    [before, now] = [now, before];
  }
  if (strongest > 0) for (let n = 0; n < frames; n++) values[n] /= strongest;
  return { rate: data.sampleRate / HOP, values };
}

// The sample where the sound rises most steeply near `at` (a sample index), searched from `from` to `to`
function attack(samples: Float32Array, from: number, to: number, block: number): number {
  const first = Math.max(0, from), last = Math.min(samples.length, to);
  const energies: number[] = [];
  for (let b = first; b + block <= last; b += block) {
    let sum = 0;
    for (let i = b; i < b + block; i++) sum += samples[i] * samples[i];
    energies.push(sum);
  }
  if (energies.length < 2) return from;
  const floor = Math.max(...energies) * 1e-4 + 1e-12;
  let best = 1, steepest = -Infinity;
  for (let j = 1; j < energies.length; j++) {
    const rise = Math.log(energies[j] + floor) - Math.log(energies[j - 1] + floor);
    if (rise > steepest) { steepest = rise; best = j; }
  }
  return first + best * block;
}

// The onsets in sound already loaded, in seconds
export function findOnsets(data: AudioData, { band, threshold = 0.08, minGap = 0.1, from = 0, to = data.duration, channel, fftSize = 2048 }: OnsetOptions = {}): number[] {
  const { rate, values } = onsetStrength(data, { band, channel, fftSize });
  const samples = channel === undefined ? data.mono : data.channels[channel];
  const near = Math.max(1, Math.round(0.03 * rate)), behind = Math.round(0.1 * rate), ahead = Math.round(0.07 * rate);
  const block = Math.max(1, Math.round(data.sampleRate * 0.002));
  const out: number[] = [];
  for (let n = Math.max(1, Math.floor(from * rate)); n < Math.min(values.length, Math.ceil(to * rate) + 1); n++) {
    const value = values[n];
    if (value <= 0) continue;
    let biggest = true;
    for (let m = Math.max(0, n - near); m <= Math.min(values.length - 1, n + near); m++)
      if (values[m] > value || (values[m] === value && m < n)) { biggest = false; break; }
    if (!biggest) continue;
    let sum = 0, count = 0;
    for (let m = Math.max(0, n - behind); m <= Math.min(values.length - 1, n + ahead); m++) { sum += values[m]; count++; }
    if (value < sum / count + threshold) continue;
    // (the flux jumps as the new sound comes into the window, up to half a window before it is at the centre)
    const centre = n * HOP;
    const time = attack(samples, centre - fftSize / 4, centre + fftSize / 2 + HOP, block) / data.sampleRate;
    if (time < from || time > to) continue;
    if (out.length && time - out[out.length - 1] < minGap) continue;
    out.push(time);
  }
  return out;
}

// The onsets in a file or a source's sound, in seconds into it
export async function onsets(input: AudioInput, { sampleRate, cacheDir, ...options }: OnsetOptions = {}): Promise<number[]> {
  const data = await loadAudio(input, { sampleRate, cacheDir, channels: options.channel !== undefined ? 'all' : 'mono' });
  return findOnsets(data, options);
}

export interface BeatOptions extends OnsetOptions {
  tempo?: readonly [number, number];   // the range of tempos to look in, in beats a minute. Default [70, 180]
  bpm?: number;                        // the tempo, if it is known: then only where the beats fall is found
}

export interface BeatGrid {
  readonly bpm: number;
  readonly times: number[];            // every beat from the start of the sound to its end, in seconds
  at(beat: number): number;            // when beat n is (from 0, the first in `times`; also before and after them)
}

// What a source that knows its own beats has: @tensorworks-net/tenvideo-synth's songs, @tensorworks-net/tenvideo-midi's pieces
interface Scored extends Source { atBeat(beats: number): number; readonly seconds: number }
const isScored = (value: unknown): value is Scored => isSource(value) && typeof (value as Scored).atBeat === 'function' && typeof (value as Scored).seconds === 'number';

// The beats in sound already loaded
export function findBeats(data: AudioData, { tempo = [70, 180], bpm, ...options }: BeatOptions = {}): BeatGrid {
  const { rate, values } = onsetStrength(data, options);
  const from = options.from ?? 0, to = options.to ?? data.duration;
  const a = Math.max(0, Math.floor(from * rate)), b = Math.min(values.length, Math.ceil(to * rate) + 1);
  const o = values.subarray(a, b);
  // the period: the lag at which the flux looks most like itself, favouring tempos near 120 (a log-normal prior an
  // octave wide, as most music is written)
  const lagOf = (beatsAMinute: number) => (60 * rate) / beatsAMinute;
  const score = (lag: number) => {
    let sum = 0;
    for (let n = 0; n + lag < o.length; n++) sum += o[n] * o[n + lag];
    return sum / Math.max(1, o.length - lag);
  };
  let period: number;
  if (bpm) period = lagOf(bpm);
  else {
    const shortest = Math.max(1, Math.floor(lagOf(Math.max(...tempo)))), longest = Math.ceil(lagOf(Math.min(...tempo)));
    let best = shortest, bestScore = -Infinity;
    const scores = new Map<number, number>();
    for (let lag = shortest - 1; lag <= longest + 1; lag++) scores.set(lag, score(lag));
    for (let lag = shortest; lag <= longest; lag++) {
      const weighted = scores.get(lag)! * Math.exp(-0.5 * Math.log2((60 * rate) / lag / 120) ** 2);
      if (weighted > bestScore) { bestScore = weighted; best = lag; }
    }
    // (between whole lags, from the parabola through the best and its neighbours)
    const l = scores.get(best - 1)!, c = scores.get(best)!, r = scores.get(best + 1)!, curve = l - 2 * c + r;
    period = best + (curve < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (l - r)) / curve)) : 0);
  }
  // the phase: where a comb of that period catches the most flux
  let phase = 0, most = -Infinity;
  for (let p = 0; p < period; p++) {
    let sum = 0;
    for (let t = p; t < o.length; t += period) {
      const i = Math.round(t);
      sum += Math.max(o[i] ?? 0, o[i - 1] ?? 0, o[i + 1] ?? 0);
    }
    if (sum > most) { most = sum; phase = p; }
  }
  let start = from + phase / rate, step = period / rate;
  // then onto the onsets themselves, by least squares over those near a beat
  const hits = findOnsets(data, { ...options, minGap: Math.min(options.minGap ?? 0.1, step / 2) });
  const pairs: [number, number][] = [];
  for (const hit of hits) {
    const k = Math.round((hit - start) / step);
    if (Math.abs(hit - (start + k * step)) < step / 6) pairs.push([k, hit]);
  }
  if (pairs.length >= 4) {
    const n = pairs.length, sk = pairs.reduce((s, [k]) => s + k, 0), st = pairs.reduce((s, [, t]) => s + t, 0);
    const skk = pairs.reduce((s, [k]) => s + k * k, 0), skt = pairs.reduce((s, [k, t]) => s + k * t, 0);
    const slope = (n * skt - sk * st) / (n * skk - sk * sk);
    if (Number.isFinite(slope) && slope > 0 && (bpm === undefined || Math.abs(slope - step) / step < 0.02)) { step = slope; start = (st - slope * sk) / n; }
    else if (bpm !== undefined) start = pairs.reduce((s, [k, t]) => s + t - k * step, 0) / n;
  }
  // (the first beat at or after `from`)
  start -= Math.floor((start - from) / step + 1e-6) * step;
  const times: number[] = [];
  for (let t = start; t <= to + 1e-6; t += step) times.push(+t.toFixed(6));
  return { bpm: 60 / step, times, at: beat => start + beat * step };
}

// The beats of a file or a source's sound. A synth song or a MIDI piece gives its own, from its score.
export async function beats(input: AudioInput, { sampleRate, cacheDir, ...options }: BeatOptions = {}): Promise<BeatGrid> {
  if (isScored(input)) {
    const from = options.from ?? 0, to = options.to ?? input.seconds, times: number[] = [];
    let first = 0;
    while (input.atBeat(first) < from - 1e-6) first++;
    for (let k = first; input.atBeat(k) <= to + 1e-6; k++) times.push(input.atBeat(k));
    const beat = input.atBeat(1) - input.atBeat(0);
    return { bpm: 60 / beat, times, at: n => input.atBeat(first + n) };
  }
  const data = await loadAudio(input, { sampleRate, cacheDir, channels: options.channel !== undefined ? 'all' : 'mono' });
  return findBeats(data, options);
}
