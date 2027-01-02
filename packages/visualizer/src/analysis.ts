// Listening, in numbers: the spectra, band levels, loudness and envelopes the visualizers draw from.
//
//   const sound = await loadAudio('music.mp3');
//   bandLevels(sound, 12.5, { bands: 32 })          // 32 numbers from 0 to 1, low notes first: the bars at 12.5 s
//   waveformAt(sound, 0, sound.duration, 200)        // the whole file's shape as 200 numbers
//
// Everything is a function of time. Spectra are taken on a grid of the render's frame rate, each centred on its
// frame's moment; a value between two frames is the mix of the two. Smoothing (bars that rise fast and fall slowly)
// would normally carry a value from frame to frame. Here it is worked out afresh each time from a fixed stretch of
// the frames before: the same filter, started early enough that where it started no longer shows. So any frame can
// be drawn alone, in any order, and comes out the same.
//
// Spectra are worked out when a frame first needs them, once each, and kept. Each is fftSize / 2 numbers of 4 bytes:
// at 60 fps and the default 4096 that is 8 KB a frame, 29 MB a minute of sound, of which `memory` (64 MB by default)
// is kept before the oldest are let go. Nothing about a frame depends on that: one let go is worked out again if it
// is wanted. Decoded sound is 192 KB a second (11.5 MB a minute) for each channel kept, all of it in memory.
import { clamp, TenvideoError } from '@tensorworks-net/tenvideo';
import type { AudioData } from './audio.ts';
import { realFft, windowFunction, windowGain, type WindowName } from './fft.ts';

export interface AnalysisOptions {
  // Samples in each spectrum. Default 4096 (85 ms at 48 kHz). Larger tells low notes apart; smaller follows quick
  // changes more closely.
  fftSize?: number;
  fftWindow?: WindowName;  // what each stretch is shaped by before its FFT. Default 'hann'
  channel?: number;        // only this channel, from 0 (load the sound with channels: 'all'). Default: all, mixed
  memory?: number;         // megabytes of spectra kept once worked out. Default 64
}

export interface Analyser {
  readonly data: AudioData;
  readonly samples: Float32Array;
  readonly rate: number;          // spectra a second (the render's frame rate)
  readonly fftSize: number;
  readonly bins: number;          // fftSize / 2 + 1
  readonly binHz: number;         // the frequency step from one bin to the next
  readonly bandwidth: number;     // how many bins one sine's power is spread over (the window's noise bandwidth)
  readonly frames: number;        // grid points across the sound, once
  // Power in each bin of the spectrum at grid point `index` (index / rate seconds), as amplitude squared: a sine at
  // full scale has 1 in its peak bin.
  power(index: number): Float32Array;
  // The samples centred on grid point `index`, `count` of them, into `out` (silence outside the sound, unless it loops)
  read(index: number, count: number, out: Float64Array | Float32Array): void;
  // Works out every spectrum now, if they fit in `memory`. True if it did.
  precompute(): boolean;
}

const analysers = new WeakMap<AudioData, Map<string, Analyser>>();

function channelOf(data: AudioData, channel: number | undefined, who: string): Float32Array {
  if (channel === undefined) return data.mono;
  if (!Number.isInteger(channel) || channel < 0 || channel >= data.channels.length)
    throw new TenvideoError(`${who}: there is no channel ${channel} in ${data.name}, which has ${data.channels.length}${data.channels.length === 1 ? ". Load it with channels: 'all' to keep them apart" : ''}`);
  return data.channels[channel];
}

// The analyser for a sound at a frame rate (made once, then shared by everything that looks at the same sound)
export function analyser(data: AudioData, rate: number, { fftSize = 4096, fftWindow = 'hann', channel, memory = 64 }: AnalysisOptions = {}, who = 'visualizer'): Analyser {
  const key = `${fftSize}/${fftWindow}/${channel ?? 'mix'}/${rate}`;
  let forData = analysers.get(data);
  if (!forData) analysers.set(data, (forData = new Map()));
  const known = forData.get(key);
  if (known) return known;
  if (!(rate > 0)) throw new TenvideoError(`${who}: the frame rate must be greater than 0`);
  const samples = channelOf(data, channel, who), transform = realFft(fftSize), shape = windowFunction(fftWindow, fftSize);
  const { gain, bandwidth } = windowGain(shape), scale = 4 / (gain * gain), bins = transform.bins;
  const perSecond = data.sampleRate / rate, length = samples.length;
  const segment = new Float64Array(fftSize), raw = new Float64Array(bins);
  const cache = new Map<number, Float32Array>();
  const cap = Math.max(256, Math.floor((memory * 1024 * 1024) / (bins * 4)));
  const frames = Math.ceil(data.duration * rate) + 1;
  const self: Analyser = {
    data, samples, rate, fftSize, bins, bandwidth, frames,
    binHz: data.sampleRate / fftSize,
    read(index, count, out) {
      const start = Math.round(index * perSecond) - (count >> 1);
      for (let i = 0; i < count; i++) {
        let n = start + i;
        if (data.loop && length) n = ((n % length) + length) % length;
        out[i] = n >= 0 && n < length ? samples[n] : 0;
      }
    },
    power(index) {
      let spectrum = cache.get(index);
      if (spectrum) return spectrum;
      self.read(index, fftSize, segment);
      transform.power(segment, raw, shape);
      spectrum = new Float32Array(bins);
      for (let k = 0; k < bins; k++) spectrum[k] = raw[k] * scale;
      cache.set(index, spectrum);
      // (the first made go first: a render moves forwards, so those are the ones it is done with)
      if (cache.size > cap) cache.delete(cache.keys().next().value!);
      return spectrum;
    },
    precompute() {
      if (frames > cap) return false;
      for (let i = 0; i < frames; i++) self.power(i);
      return true;
    }
  };
  forData.set(key, self);
  return self;
}

// ---- frequency bands ----

// Named ranges of frequencies, in Hz, for `band` options
export const bands = {
  sub: [20, 60],          // what is felt more than heard
  kick: [40, 120],        // a kick drum's thump
  bass: [60, 250],        // bass notes
  lowMid: [250, 500],
  mid: [500, 2000],       // voices, most instruments' body
  highMid: [2000, 4000],
  treble: [4000, 16000]   // cymbals, hi-hats, air
} as const satisfies Record<string, readonly [number, number]>;
export type BandName = keyof typeof bands;
export type Band = BandName | readonly [low: number, high: number];

export function bandRange(band: Band): readonly [number, number] {
  const range = typeof band === 'string' ? bands[band] : band;
  if (!range) throw new TenvideoError(`there is no band called '${band}'; use ${Object.keys(bands).join(', ')}, or [low, high] in Hz`);
  if (!(range[0] >= 0 && range[1] > range[0])) throw new TenvideoError(`a band runs from a lower frequency to a higher one (got ${range[0]} to ${range[1]} Hz)`);
  return range;
}

export type FrequencyScale = 'log' | 'linear' | 'mel';

const toMel = (hz: number) => 2595 * Math.log10(1 + hz / 700);
const fromMel = (mel: number) => 700 * (10 ** (mel / 2595) - 1);

// Where `count` bands between `low` and `high` Hz begin and end (count + 1 frequencies). On a log scale each band
// is the same musical interval, which is how we hear; 'mel' is between log and linear; 'linear' gives the treble
// most of the room.
export function bandEdges(count: number, [low, high]: readonly [number, number], scale: FrequencyScale = 'log'): number[] {
  if (!(Number.isInteger(count) && count > 0)) throw new TenvideoError(`the number of bands must be a whole number above 0 (got ${count})`);
  if (!(low > 0 && high > low)) throw new TenvideoError(`frequencies run from a low one above 0 to a higher one (got ${low} to ${high} Hz)`);
  return Array.from({ length: count + 1 }, (_, i) => {
    const t = i / count;
    if (scale === 'log') return low * (high / low) ** t;
    if (scale === 'mel') return fromMel(toMel(low) + (toMel(high) - toMel(low)) * t);
    if (scale === 'linear') return low + (high - low) * t;
    throw new TenvideoError(`there is no frequency scale called '${scale}'; use log, mel or linear`);
  });
}

// Bands laid over an analyser's bins: the bins whose centres fall in each, or, for a band narrower than a bin,
// a point read between the two bins around its middle.
export interface BandLayout {
  readonly count: number;
  readonly from: Int32Array;        // first bin; -1 when the band is read between bins at its centre
  readonly to: Int32Array;          // one past the last
  readonly center: Float64Array;    // Hz
  readonly db: Map<number, Float32Array>;   // each grid point's level in each band, in dB, as worked out
}

const layouts = new WeakMap<Analyser, Map<string, BandLayout>>();

export function bandLayout(source: Analyser, edges: readonly number[]): BandLayout {
  const key = edges.map(edge => edge.toFixed(3)).join(',');
  let forAnalyser = layouts.get(source);
  if (!forAnalyser) layouts.set(source, (forAnalyser = new Map()));
  const known = forAnalyser.get(key);
  if (known) return known;
  const count = edges.length - 1, from = new Int32Array(count), to = new Int32Array(count), center = new Float64Array(count);
  for (let b = 0; b < count; b++) {
    center[b] = Math.sqrt(edges[b] * edges[b + 1]);
    const first = Math.max(1, Math.ceil(edges[b] / source.binHz)), last = Math.min(source.bins - 1, Math.ceil(edges[b + 1] / source.binHz));
    if (last > first) { from[b] = first; to[b] = last; } else { from[b] = -1; to[b] = -1; }
  }
  const layout: BandLayout = { count, from, to, center, db: new Map() };
  forAnalyser.set(key, layout);
  return layout;
}

// (each band's power from one spectrum, as amplitude squared: a full-scale sine in the band is 1)
function bandPower(source: Analyser, layout: BandLayout, b: number, power: Float32Array): number {
  if (layout.from[b] >= 0) {
    let sum = 0;
    for (let k = layout.from[b]; k < layout.to[b]; k++) sum += power[k];
    return sum / source.bandwidth;
  }
  const at = Math.min(source.bins - 1.001, layout.center[b] / source.binHz), k = Math.floor(at), f = at - k;
  return power[k] * (1 - f) + power[k + 1] * f;
}

const DB_CACHE = 1 << 16;

// Each band's level in dB at grid point `index` (worked out once and kept)
export function bandDb(source: Analyser, layout: BandLayout, index: number): Float32Array {
  let db = layout.db.get(index);
  if (db) return db;
  const power = source.power(index);
  db = new Float32Array(layout.count);
  for (let b = 0; b < layout.count; b++) db[b] = 10 * Math.log10(bandPower(source, layout, b, power) + 1e-12);
  layout.db.set(index, db);
  if (layout.db.size > DB_CACHE) layout.db.delete(layout.db.keys().next().value!);
  return db;
}

// ---- smoothing, as a function of time ----

export interface Smoothing {
  attack: number;      // seconds a rise takes to get most of the way (1 − 1/e). 0 jumps at once
  release: number;     // …and a fall
}

// how many grid points back the filter starts: five time constants, after which the start is under 1% of the value
const lookBack = ({ attack, release }: Smoothing, rate: number) => Math.ceil(Math.min(3, 5 * Math.max(attack, release, 0)) * rate);

// A one-pole filter that rises with `attack` and falls with `release`, run over the grid points before `position`
// (fractional) on values given by `value(index, out)`, `count` at a time. The result goes into `out`.
export function smoothAt(position: number, count: number, rate: number, smoothing: Smoothing, value: (index: number, out: Float32Array) => void, out: Float32Array): void {
  const whole = Math.floor(position), part = position - whole, back = lookBack(smoothing, rate);
  const rise = smoothing.attack > 0 ? 1 - Math.exp(-1 / (rate * smoothing.attack)) : 1;
  const fall = smoothing.release > 0 ? 1 - Math.exp(-1 / (rate * smoothing.release)) : 1;
  const x = new Float32Array(count), y = new Float32Array(count);
  value(whole - back, y);
  const last = part > 1e-9 ? whole + 1 : whole;
  for (let j = whole - back + 1; j <= last; j++) {
    if (j === last && last > whole) out.set(y);     // (the value at `whole`, before the step past it)
    value(j, x);
    for (let b = 0; b < count; b++) y[b] += (x[b] - y[b]) * (x[b] > y[b] ? rise : fall);
  }
  if (last > whole) for (let b = 0; b < count; b++) out[b] += (y[b] - out[b]) * part;
  else out.set(y);
}

// The most a value reached in the last `hold + 1 / fall` seconds, less what it has fallen since the hold ran out:
// a marker that stays on a peak for `hold` seconds, then drops at `fall` (of the whole height) a second.
export function peakAt(position: number, count: number, rate: number, hold: number, fall: number, value: (index: number, out: Float32Array) => void, out: Float32Array): void {
  const whole = Math.round(position), back = Math.ceil((Math.max(0, hold) + 1 / Math.max(0.01, fall)) * rate);
  const x = new Float32Array(count);
  out.fill(0);
  for (let j = whole - back; j <= whole; j++) {
    value(j, x);
    const drop = Math.max(0, (whole - j) / rate - hold) * fall;
    for (let b = 0; b < count; b++) out[b] = Math.max(out[b], x[b] - drop);
  }
}

// ---- spectra as bars ----

export interface BandLevelOptions extends AnalysisOptions {
  bands?: number;                          // Default 64
  frequencies?: readonly [number, number]; // Hz. Default [40, 16000]
  scale?: FrequencyScale;                  // Default 'log'
  decibels?: readonly [number, number];    // the levels shown as nothing and as full height. Default [-55, -5]
  // dB added for each octave above 1 kHz (taken away below), to lift the treble that music has less of. Default 0
  tilt?: number;
  gain?: number;                           // multiplies every value (then they stop at 1). Default 1
  attack?: number;                         // seconds. Default 0.03
  release?: number;                        // seconds. Default 0.25
}

export interface BandReader {
  readonly analyser: Analyser;
  readonly layout: BandLayout;
  // Values from 0 to 1, low frequencies first, at `time` seconds into the sound, into `out`. Undefined options
  // in `now` keep the reader's own.
  at(time: number, out: Float32Array, now?: Partial<Pick<BandLevelOptions, 'decibels' | 'tilt' | 'gain' | 'attack' | 'release'>>): Float32Array;
  // Markers on each band's recent peak (see peakAt)
  peaks(time: number, hold: number, fall: number, out: Float32Array, now?: Partial<Pick<BandLevelOptions, 'decibels' | 'tilt' | 'gain'>>): Float32Array;
}

export function bandReader(data: AudioData, rate: number, { bands: count = 64, frequencies = [40, 16000], scale = 'log', decibels = [-55, -5], tilt = 0, gain = 1, attack = 0.03, release = 0.25, ...analysis }: BandLevelOptions = {}, who = 'bandLevels'): BandReader {
  const source = analyser(data, rate, analysis, who);
  const top = Math.min(frequencies[1], data.sampleRate / 2);
  const layout = bandLayout(source, bandEdges(count, [frequencies[0], Math.max(top, frequencies[0] * 1.01)], scale));
  const octaves = Array.from(layout.center, hz => Math.log2(hz / 1000));
  const values = (db: readonly [number, number], tilting: number, boost: number) => {
    const span = Math.max(1e-6, db[1] - db[0]);
    return (index: number, out: Float32Array) => {
      const level = bandDb(source, layout, index);
      for (let b = 0; b < count; b++) out[b] = clamp(((level[b] + tilting * octaves[b] - db[0]) / span) * boost);
    };
  };
  return {
    analyser: source, layout,
    at(time, out, now = {}) {
      smoothAt(time * rate, count, rate, { attack: now.attack ?? attack, release: now.release ?? release }, values(now.decibels ?? decibels, now.tilt ?? tilt, now.gain ?? gain), out);
      return out;
    },
    peaks(time, hold, fall, out, now = {}) {
      peakAt(time * rate, count, rate, hold, fall, values(now.decibels ?? decibels, now.tilt ?? tilt, now.gain ?? gain), out);
      return out;
    }
  };
}

// The spectrum at `time` seconds into a sound as `bands` values from 0 to 1, low frequencies first: the heights
// of a spectrum's bars, for drawing your own. `fps` sets the grid smoothing works on. Default 60
export function bandLevels(data: AudioData, time: number, { fps = 60, ...options }: BandLevelOptions & { fps?: number } = {}): number[] {
  const reader = bandReader(data, fps, options);
  return [...reader.at(time, new Float32Array(reader.layout.count))];
}

// ---- loudness ----

export interface LevelTrackOptions extends AnalysisOptions {
  band?: Band;                 // only these frequencies. Default: all of them
  measure?: 'rms' | 'peak';    // the average power, or the highest sample (without a band). Default 'rms'
  window?: number;             // seconds each value is measured over, without a band. Default 0.05
  // The loudest moment is 1. Default true. Otherwise a sine at full scale is 1
  normalize?: boolean;
}

export interface LevelTrack {
  readonly analyser: Analyser;
  readonly values: Float32Array;   // each grid point's level across the sound once, before normalizing and smoothing
  readonly loudest: number;
  // the level at grid point `index` (silence outside the sound, unless it loops)
  raw(index: number): number;
}

const tracks = new WeakMap<Analyser, Map<string, LevelTrack>>();

// Every grid point's level, worked out once (one pass over the sound)
export function levelTrack(data: AudioData, rate: number, { band, measure = 'rms', window = 0.05, normalize = true, ...analysis }: LevelTrackOptions = {}, who = 'level'): LevelTrack {
  const source = analyser(data, rate, { fftSize: band ? 2048 : 4096, ...analysis }, who);
  const range = band ? bandRange(band) : undefined;
  const key = `${range?.join('-') ?? 'all'}/${measure}/${window}`;
  let forAnalyser = tracks.get(source);
  if (!forAnalyser) tracks.set(source, (forAnalyser = new Map()));
  let track = forAnalyser.get(key);
  if (!track) {
    const values = new Float32Array(source.frames);
    if (range) {
      const layout = bandLayout(source, [range[0], Math.min(range[1], data.sampleRate / 2)]);
      for (let i = 0; i < values.length; i++) values[i] = Math.sqrt(bandPower(source, layout, 0, source.power(i)));
    } else {
      const count = Math.max(1, Math.round(window * data.sampleRate)), stretch = new Float32Array(count);
      for (let i = 0; i < values.length; i++) {
        source.read(i, count, stretch);
        let sum = 0, most = 0;
        for (let n = 0; n < count; n++) { const s = stretch[n]; sum += s * s; if (Math.abs(s) > most) most = Math.abs(s); }
        // (an RMS times √2, so a sine reads its amplitude)
        values[i] = measure === 'peak' ? most : Math.sqrt((2 * sum) / count);
      }
    }
    let loudest = 0;
    for (const value of values) loudest = Math.max(loudest, value);
    const frames = values.length, lap = data.duration * rate;
    track = {
      analyser: source, values, loudest,
      raw: index => {
        // (a lap is seldom a whole number of them: counted so, each would fall a little further behind the sound)
        if (data.loop) index = Math.round(((index % lap) + lap) % lap);
        return index >= 0 && index < frames ? values[index] : 0;
      }
    };
    forAnalyser.set(key, track);
  }
  if (!normalize) return track;
  const peak = track.loudest || 1, base = track;
  return { ...base, raw: index => base.raw(index) / peak };
}

export interface LevelShape extends Smoothing {
  scale: 'linear' | 'db';
  floor: number;        // for 'db': the level (below the loudest, or below full scale) shown as 0
  ceiling?: number;     // …and the level shown as 1. Default 0
}

// A track's level at `time` seconds into the sound, mapped and smoothed: 0 to 1
export function levelAt(track: LevelTrack, time: number, shape: LevelShape): number {
  const out = new Float32Array(1), rate = track.analyser.rate;
  smoothAt(time * rate, 1, rate, shape, levelValue(track, shape), out);
  return out[0];
}

// A track's mapped level at each grid point, for smoothAt and peakAt
export function levelValue(track: LevelTrack, { scale, floor, ceiling = 0 }: Pick<LevelShape, 'scale' | 'floor' | 'ceiling'>): (index: number, out: Float32Array) => void {
  const span = Math.max(1e-6, ceiling - floor);
  return (index, out) => {
    const value = track.raw(index);
    out[0] = scale === 'db' ? clamp((20 * Math.log10(value + 1e-9) - floor) / span) : clamp(value);
  };
}

// ---- the shape of the whole sound ----

// Each block of 256 samples' highest sample and power, for drawing long stretches of sound quickly
export interface Envelope {
  readonly block: number;          // samples in a block
  readonly peak: Float32Array;
  readonly power: Float32Array;    // mean square
  readonly loudest: number;        // the highest sample in it
  readonly sampleRate: number;
  readonly duration: number;       // seconds
  readonly loop: boolean;
}

const envelopes = new WeakMap<AudioData, Map<string, Envelope>>();

export function envelope(data: AudioData, channel?: number, block = 256): Envelope {
  let forData = envelopes.get(data);
  if (!forData) envelopes.set(data, (forData = new Map()));
  const key = `${channel ?? 'mix'}/${block}`;
  let made = forData.get(key);
  if (made) return made;
  const samples = channelOf(data, channel, 'waveform'), count = Math.ceil(samples.length / block);
  const peak = new Float32Array(count), power = new Float32Array(count);
  let loudest = 0;
  for (let b = 0; b < count; b++) {
    let most = 0, sum = 0;
    const end = Math.min(samples.length, (b + 1) * block);
    for (let i = b * block; i < end; i++) { const s = samples[i]; sum += s * s; if (s > most) most = s; else if (-s > most) most = -s; }
    peak[b] = most;
    power[b] = sum / Math.max(1, end - b * block);
    loudest = Math.max(loudest, most);
  }
  made = { block, peak, power, loudest, sampleRate: data.sampleRate, duration: data.duration, loop: data.loop };
  forData.set(key, made);
  return made;
}

// The sound's level from `from` to `to` seconds: its highest sample, or its RMS times √2 (0 to 1 at full scale)
export function envelopeLevel(shape: Envelope, from: number, to: number, measure: 'peak' | 'rms' = 'peak'): number {
  const count = shape.peak.length, perBlock = shape.sampleRate / shape.block;
  // (within one lap, which is seldom a whole number of blocks)
  const laps = shape.loop && shape.duration > 0 ? Math.floor(from / shape.duration) * shape.duration : 0;
  from -= laps; to -= laps;
  let first = Math.floor(from * perBlock), last = Math.max(first + 1, Math.ceil(to * perBlock));
  if (!shape.loop) { first = Math.max(0, first); last = Math.min(count, last); }
  let most = 0, sum = 0, n = 0;
  for (let b = first; b < last; b++) {
    const i = shape.loop ? ((b % count) + count) % count : b;
    if (shape.peak[i] > most) most = shape.peak[i];
    sum += shape.power[i];
    n++;
  }
  if (!n) return 0;
  return measure === 'peak' ? most : Math.sqrt((2 * sum) / n);
}

export interface WaveformAtOptions {
  measure?: 'peak' | 'rms';     // Default 'peak'
  channel?: number;             // Default: all, mixed
  normalize?: boolean;          // the loudest sample in the sound is 1. Default true
}

// The sound's shape from `from` to `to` seconds as `points` levels from 0 to 1, for drawing your own waveform
export function waveformAt(data: AudioData, from: number, to: number, points: number, { measure = 'peak', channel, normalize = true }: WaveformAtOptions = {}): number[] {
  const shape = envelope(data, channel), step = (to - from) / points, scale = normalize && shape.loudest > 0 ? 1 / shape.loudest : 1;
  return Array.from({ length: points }, (_, i) => Math.min(1, envelopeLevel(shape, from + i * step, from + (i + 1) * step, measure) * scale));
}
