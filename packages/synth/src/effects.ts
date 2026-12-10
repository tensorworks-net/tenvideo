// Effects on a track or on the whole mix. Like patches they are data: reverb({ size: 0.8 }) is an object that says
// what to do, and the renderer does it.
import { clamp, qOf, Svf, tap, TAU, type FilterType } from './dsp.ts';

export type Fx =
  | { type: 'reverb'; size: number; damping: number; mix: number; dry: number; predelay: number; lowCut: number }
  | { type: 'delay'; time?: number; beats?: number; feedback: number; mix: number; pingPong: boolean; damping: number }
  | { type: 'chorus'; rate: number; depth: number; mix: number }
  | { type: 'distortion'; drive: number; tone: number; mix: number }
  | { type: 'filter'; filter: FilterType; cutoff: number; resonance: number }
  | { type: 'bitcrush'; bits: number; downsample: number }
  | { type: 'tremolo'; rate: number; depth: number; stereo: boolean }
  | { type: 'compressor'; threshold: number; ratio: number; attack: number; release: number; makeup: number }
  | { type: 'pump'; beats: number; depth: number };

type Options<T extends Fx['type']> = Partial<Omit<Extract<Fx, { type: T }>, 'type'>>;

// A room. `size` 0 to 1 is how long it rings (about half a second to seven); `mix` is how much of it is added.
export const reverb = (options: Options<'reverb'> = {}): Fx => ({ type: 'reverb', size: 0.55, damping: 0.5, mix: 0.25, dry: 1, predelay: 0.01, lowCut: 150, ...options });
// Echoes. Give `time` in seconds or `beats` (0.75 is a dotted eighth note at any tempo); `pingPong` bounces them left and right.
export const delay = (options: Options<'delay'> = {}): Fx => ({ type: 'delay', feedback: 0.35, mix: 0.3, pingPong: false, damping: 0.3, ...(options.time === undefined && options.beats === undefined ? { beats: 0.75 } : {}), ...options });
// Several copies drifting slightly out of tune: thicker and wider
export const chorus = (options: Options<'chorus'> = {}): Fx => ({ type: 'chorus', rate: 0.8, depth: 0.5, mix: 0.5, ...options });
export const distortion = (options: Options<'distortion'> = {}): Fx => ({ type: 'distortion', drive: 4, tone: 6000, mix: 1, ...options });
export const filter = (options: Options<'filter'> & { cutoff: number }): Fx => ({ type: 'filter', filter: 'lowpass', resonance: 0, ...options });
export const lowCut = (cutoff: number): Fx => filter({ filter: 'highpass', cutoff });
export const highCut = (cutoff: number): Fx => filter({ filter: 'lowpass', cutoff });
// Fewer bits and a lower sample rate: old samplers and game consoles
export const bitcrush = (options: Options<'bitcrush'> = {}): Fx => ({ type: 'bitcrush', bits: 8, downsample: 4, ...options });
export const tremolo = (options: Options<'tremolo'> = {}): Fx => ({ type: 'tremolo', rate: 5, depth: 0.5, stereo: false, ...options });
// Evens out loud and quiet. `threshold` and `makeup` are in decibels.
export const compressor = (options: Options<'compressor'> = {}): Fx => ({ type: 'compressor', threshold: -18, ratio: 4, attack: 0.005, release: 0.15, makeup: 4, ...options });
// The volume ducks on every beat and swells back, as if a kick drum were pushing it down
export const pump = (options: Options<'pump'> = {}): Fx => ({ type: 'pump', beats: 1, depth: 0.7, ...options });

const delaySeconds = (fx: Extract<Fx, { type: 'delay' }>, bpm: number) => Math.max(0.001, fx.time ?? ((fx.beats ?? 0.75) * 60) / bpm);
const reverbFeedback = (size: number) => 0.7 + 0.27 * clamp(size);

// How long an effect goes on sounding after its input has stopped, in seconds
export function effectTail(fx: Fx, bpm: number): number {
  if (fx.type === 'reverb') return Math.min(8, (-3 * 0.034) / Math.log10(reverbFeedback(fx.size)) + fx.predelay);
  if (fx.type === 'delay') return Math.min(8, fx.feedback <= 0 ? delaySeconds(fx, bpm) : delaySeconds(fx, bpm) * Math.max(1, Math.log(0.001) / Math.log(clamp(fx.feedback, 0.01, 0.95))));
  if (fx.type === 'chorus') return 0.05;
  return 0;
}

const COMBS = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617], ALLPASSES = [556, 441, 341, 225], SPREAD = 23;

// Freeverb: eight comb filters side by side, then four all-pass filters, for each ear
function runReverb(fx: Extract<Fx, { type: 'reverb' }>, left: Float32Array, right: Float32Array, sr: number): void {
  const scale = sr / 44100, feedback = reverbFeedback(fx.size), damp = clamp(fx.damping) * 0.4;
  const make = (lengths: number[], extra: number) => lengths.map(length => ({ buffer: new Float32Array(Math.round((length + extra) * scale)), at: 0, store: 0 }));
  const combs = [make(COMBS, 0), make(COMBS, SPREAD)], passes = [make(ALLPASSES, 0), make(ALLPASSES, SPREAD)];
  const wait = new Float32Array(Math.max(1, Math.round(fx.predelay * sr)));
  const cut = new Svf().set(fx.lowCut, 0.707, sr);
  let waitAt = 0;
  for (let i = 0; i < left.length; i++) {
    cut.run((left[i] + right[i]) * 0.5);
    const input = wait[waitAt] * 0.03;
    wait[waitAt] = cut.high;
    waitAt = (waitAt + 1) % wait.length;
    const wet = [0, 0];
    for (let side = 0; side < 2; side++) {
      let sum = 0;
      for (const comb of combs[side]) {
        const out = comb.buffer[comb.at];
        comb.store = out * (1 - damp) + comb.store * damp;
        comb.buffer[comb.at] = input + comb.store * feedback;
        if (++comb.at >= comb.buffer.length) comb.at = 0;
        sum += out;
      }
      for (const pass of passes[side]) {
        const held = pass.buffer[pass.at], out = held - sum;
        pass.buffer[pass.at] = sum + held * 0.5;
        if (++pass.at >= pass.buffer.length) pass.at = 0;
        sum = out;
      }
      wet[side] = sum;
    }
    left[i] = left[i] * fx.dry + wet[0] * fx.mix;
    right[i] = right[i] * fx.dry + wet[1] * fx.mix;
  }
}

function runDelay(fx: Extract<Fx, { type: 'delay' }>, left: Float32Array, right: Float32Array, sr: number, bpm: number): void {
  const length = Math.max(1, Math.round(delaySeconds(fx, bpm) * sr)), bufferL = new Float32Array(length), bufferR = new Float32Array(length);
  const feedback = clamp(fx.feedback, 0, 0.95), damp = clamp(fx.damping, 0, 0.95);
  let at = 0, lowL = 0, lowR = 0;
  for (let i = 0; i < left.length; i++) {
    const outL = bufferL[at], outR = bufferR[at];
    lowL += (1 - damp) * (outL - lowL);
    lowR += (1 - damp) * (outR - lowR);
    if (fx.pingPong) {
      bufferL[at] = (left[i] + right[i]) * 0.5 + lowR * feedback;
      bufferR[at] = lowL;
    } else {
      bufferL[at] = left[i] + lowL * feedback;
      bufferR[at] = right[i] + lowR * feedback;
    }
    if (++at >= length) at = 0;
    left[i] += outL * fx.mix;
    right[i] += outR * fx.mix;
  }
}

function runChorus(fx: Extract<Fx, { type: 'chorus' }>, left: Float32Array, right: Float32Array, sr: number): void {
  const size = Math.ceil(0.05 * sr), bufferL = new Float32Array(size), bufferR = new Float32Array(size);
  const base = 0.014 * sr, depth = 0.005 * sr * clamp(fx.depth), mix = clamp(fx.mix);
  const read = (buffer: Float32Array, at: number, back: number) => {
    let position = at - back;
    if (position < 0) position += size;
    const whole = Math.floor(position), part = position - whole;
    return buffer[whole % size] * (1 - part) + buffer[(whole + 1) % size] * part;
  };
  for (let i = 0, at = 0; i < left.length; i++) {
    const phase = (TAU * fx.rate * i) / sr;
    bufferL[at] = left[i];
    bufferR[at] = right[i];
    // (two voices an ear, a quarter turn apart, so the width moves)
    const wetL = (read(bufferL, at, base + depth * Math.sin(phase)) + read(bufferL, at, base * 1.4 + depth * Math.sin(phase * 0.71 + 2))) * 0.5;
    const wetR = (read(bufferR, at, base + depth * Math.sin(phase + Math.PI / 2)) + read(bufferR, at, base * 1.4 + depth * Math.sin(phase * 0.71 + 3.5))) * 0.5;
    left[i] = left[i] * (1 - mix * 0.5) + wetL * mix;
    right[i] = right[i] * (1 - mix * 0.5) + wetR * mix;
    if (++at >= size) at = 0;
  }
}

// Runs one effect over a stereo buffer, in place
export function applyEffect(fx: Fx, left: Float32Array, right: Float32Array, sampleRate: number, bpm: number): void {
  const sr = sampleRate, n = left.length;
  switch (fx.type) {
    case 'reverb': return runReverb(fx, left, right, sr);
    case 'delay': return runDelay(fx, left, right, sr, bpm);
    case 'chorus': return runChorus(fx, left, right, sr);
    case 'distortion': {
      const drive = Math.max(1, fx.drive), level = 1 / Math.tanh(drive) / Math.sqrt(drive), mix = clamp(fx.mix);
      const toneL = new Svf().set(fx.tone, 0.707, sr), toneR = new Svf().set(fx.tone, 0.707, sr);
      for (let i = 0; i < n; i++) {
        toneL.run(Math.tanh(left[i] * drive) * level);
        toneR.run(Math.tanh(right[i] * drive) * level);
        left[i] = left[i] * (1 - mix) + toneL.low * mix;
        right[i] = right[i] * (1 - mix) + toneR.low * mix;
      }
      return;
    }
    case 'filter': {
      const q = qOf(fx.resonance), filterL = new Svf().set(fx.cutoff, q, sr), filterR = new Svf().set(fx.cutoff, q, sr);
      for (let i = 0; i < n; i++) {
        filterL.run(left[i]); left[i] = tap(filterL, fx.filter);
        filterR.run(right[i]); right[i] = tap(filterR, fx.filter);
      }
      return;
    }
    case 'bitcrush': {
      const steps = 2 ** (clamp(fx.bits, 1, 16) - 1), every = Math.max(1, Math.round(fx.downsample));
      let heldL = 0, heldR = 0;
      for (let i = 0; i < n; i++) {
        if (i % every === 0) { heldL = Math.round(left[i] * steps) / steps; heldR = Math.round(right[i] * steps) / steps; }
        left[i] = heldL;
        right[i] = heldR;
      }
      return;
    }
    case 'tremolo': {
      const depth = clamp(fx.depth);
      for (let i = 0; i < n; i++) {
        const wave = 0.5 - 0.5 * Math.cos((TAU * fx.rate * i) / sr);
        left[i] *= 1 - depth * wave;
        right[i] *= 1 - depth * (fx.stereo ? 1 - wave : wave);
      }
      return;
    }
    case 'compressor': {
      const attack = Math.exp(-1 / (Math.max(0.0001, fx.attack) * sr)), release = Math.exp(-1 / (Math.max(0.001, fx.release) * sr));
      const slope = 1 - 1 / Math.max(1, fx.ratio);
      let level = 0;
      for (let i = 0; i < n; i++) {
        const peak = Math.max(Math.abs(left[i]), Math.abs(right[i]));
        level = peak + (level - peak) * (peak > level ? attack : release);
        const over = 20 * Math.log10(Math.max(level, 1e-6)) - fx.threshold;
        const gain = 10 ** ((fx.makeup - (over > 0 ? over * slope : 0)) / 20);
        left[i] *= gain;
        right[i] *= gain;
      }
      return;
    }
    case 'pump': {
      const period = (Math.max(0.01, fx.beats) * 60 * sr) / bpm, depth = clamp(fx.depth);
      for (let i = 0; i < n; i++) {
        const gain = 1 - depth * Math.exp((-((i % period) / period)) * 6);
        left[i] *= gain;
        right[i] *= gain;
      }
      return;
    }
  }
}

// Holds a mix under `ceiling` without clipping it: the gain starts down a few milliseconds before each peak and
// comes back slowly after, so no sample is ever over and nothing snaps.
export function limit(left: Float32Array, right: Float32Array, sampleRate: number, ceiling = 0.89): void {
  const n = left.length, gain = new Float32Array(n);
  const ahead = Math.exp(-1 / (0.0015 * sampleRate)), back = Math.exp(-1 / (0.12 * sampleRate));
  for (let i = 0; i < n; i++) { const peak = Math.max(Math.abs(left[i]), Math.abs(right[i])); gain[i] = peak > ceiling ? ceiling / peak : 1; }
  for (let i = n - 2; i >= 0; i--) gain[i] = Math.min(gain[i], 1 - (1 - gain[i + 1]) * ahead);
  for (let i = 1; i < n; i++) gain[i] = Math.min(gain[i], 1 - (1 - gain[i - 1]) * back);
  for (let i = 0; i < n; i++) { left[i] *= gain[i]; right[i] *= gain[i]; }
}
