// The small pieces every sound here is made from.
export const TAU = Math.PI * 2;

export const clamp = (value: number, low = 0, high = 1): number => Math.min(high, Math.max(low, value));

// A fast repeatable random sequence, 0 to 1 (the same seed gives the same sound, every render)
export function rng(seed: number): () => number {
  let a = (Math.floor(seed) >>> 0) || 1;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Left and right gains for a place between -1 (left) and 1 (right), equal power, 1 and 1 in the middle
export function panGains(pan: number): [left: number, right: number] {
  const angle = ((clamp(pan, -1, 1) + 1) * Math.PI) / 4;
  return [Math.cos(angle) * Math.SQRT2, Math.sin(angle) * Math.SQRT2];
}

// resonance 0 to 1 → a filter's Q, from flat (0.7) to ringing (22)
export const qOf = (resonance: number): number => 0.707 * 2 ** (clamp(resonance) * 5);

// A state-variable filter (Simper's, stable when its cutoff moves fast): after run(x), `low`, `band` and `high`
// hold the three outputs.
export class Svf {
  low = 0;
  band = 0;
  high = 0;
  private k = 1;
  private a1 = 0;
  private a2 = 0;
  private a3 = 0;
  private ic1 = 0;
  private ic2 = 0;

  set(cutoff: number, q: number, sampleRate: number): this {
    const g = Math.tan((Math.PI * clamp(cutoff, 10, sampleRate * 0.45)) / sampleRate);
    this.k = 1 / q;
    this.a1 = 1 / (1 + g * (g + this.k));
    this.a2 = g * this.a1;
    this.a3 = g * this.a2;
    return this;
  }

  run(x: number): void {
    const v3 = x - this.ic2, v1 = this.a1 * this.ic1 + this.a2 * v3, v2 = this.ic2 + this.a2 * this.ic1 + this.a3 * v3;
    this.ic1 = 2 * v1 - this.ic1;
    this.ic2 = 2 * v2 - this.ic2;
    this.band = v1;
    this.low = v2;
    this.high = x - this.k * v1 - v2;
  }
}

export type FilterType = 'lowpass' | 'highpass' | 'bandpass' | 'notch';
export const tap = (filter: Svf, type: FilterType): number =>
  type === 'lowpass' ? filter.low : type === 'highpass' ? filter.high : type === 'bandpass' ? filter.band : filter.low + filter.high;

export interface Envelope {
  attack: number;      // seconds to full level
  decay: number;       // seconds to fall to the sustain level
  sustain: number;     // 0 to 1: the level held while the note is
  release: number;     // seconds to silence once it is let go
}

// An envelope's level `t` seconds into a note held for `held` seconds
export function envelopeAt(env: Envelope, t: number, held: number): number {
  const during = (at: number) => (at < env.attack ? at / env.attack : env.sustain + (1 - env.sustain) * Math.exp((-(at - env.attack) * 4) / Math.max(env.decay, 1e-4)));
  if (t < held) return during(t);
  const x = (t - held) / Math.max(env.release, 1e-4);
  return x >= 1 ? 0 : during(held) * Math.exp(-5 * x) * (1 - x);
}
