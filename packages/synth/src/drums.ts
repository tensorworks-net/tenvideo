// A drum kit, synthesized: each drum is its own small recipe of tones, noise and filters, the way drum machines
// make them. Nothing is sampled.
import { clamp, panGains, rng, Svf, TAU } from './dsp.ts';

export type DrumName =
  | 'kick' | 'snare' | 'hat' | 'openHat' | 'clap' | 'rim' | 'tomLow' | 'tomMid' | 'tomHigh' | 'crash' | 'ride' | 'shaker' | 'cowbell' | 'clave';

export interface DrumOptions {
  level?: number;      // Default 1
  tune?: number;       // semitones up or down. Default 0
  decay?: number;      // how long it rings, as a multiple of its usual length. Default 1
  pan?: number;        // -1 left to 1 right. Default: where a drummer would have it
}
export type Kit = Partial<Record<DrumName, DrumOptions>>;

type Recipe = (out: Float32Array, sr: number, tune: number, decay: number, random: () => number) => void;
interface Drum { seconds: number; pan: number; level: number; make: Recipe }

const noise = (random: () => number) => random() * 2 - 1;
// six square waves that share no harmonics: the clang at the heart of a drum machine's cymbals
const METAL = [205.3, 304.4, 369.6, 522.7, 540, 800];
function metal(phases: Float64Array, sr: number, tune: number): number {
  let sum = 0;
  for (let k = 0; k < METAL.length; k++) {
    phases[k] += (METAL[k] * tune * 1.6) / sr;
    if (phases[k] >= 1) phases[k] -= 1;
    sum += phases[k] < 0.5 ? 1 : -1;
  }
  return sum / METAL.length;
}

function tom(pitch: number): Recipe {
  return (out, sr, tune, decay, random) => {
    let phase = 0;
    for (let i = 0; i < out.length; i++) {
      const t = i / sr;
      phase += (pitch * tune * (1 + 0.7 * Math.exp(-t / 0.035))) / sr;
      out[i] = Math.sin(TAU * phase) * Math.exp(-t / (0.16 * decay)) * Math.min(1, t / 0.001) + noise(random) * Math.exp(-t / 0.004) * 0.15;
    }
  };
}

function cymbal(highpass: number, ring: number, noisy: number): Recipe {
  return (out, sr, tune, decay, random) => {
    const phases = new Float64Array(METAL.length), filter = new Svf().set(highpass * tune, 0.8, sr);
    for (let i = 0; i < out.length; i++) {
      const t = i / sr;
      filter.run(metal(phases, sr, tune) * (1 - noisy) + noise(random) * noisy);
      out[i] = filter.high * Math.exp(-t / (ring * decay)) * Math.min(1, t / 0.0005);
    }
  };
}

const DRUMS: Record<DrumName, Drum> = {
  kick: {
    seconds: 0.6, pan: 0, level: 1.25,
    make(out, sr, tune, decay, random) {
      let phase = 0;
      for (let i = 0; i < out.length; i++) {
        const t = i / sr;
        // (a sine that drops from a knock to a thud, with a click on the front)
        phase += ((48 + 170 * Math.exp(-t / 0.03)) * tune) / sr;
        const body = Math.sin(TAU * phase) * Math.exp(-t / (0.17 * decay)) + noise(random) * Math.exp(-t / 0.0025) * 0.2;
        out[i] = Math.tanh(body * 1.8) * 0.9 * Math.min(1, t / 0.0005);
      }
    }
  },
  snare: {
    seconds: 0.4, pan: 0, level: 0.95,
    make(out, sr, tune, decay, random) {
      const snares = new Svf().set(1800, 0.7, sr);
      for (let i = 0; i < out.length; i++) {
        const t = i / sr;
        snares.run(noise(random));
        const drum = Math.sin(TAU * 185 * tune * t) * Math.exp(-t / 0.055) * 0.6 + Math.sin(TAU * 330 * tune * t) * Math.exp(-t / 0.03) * 0.35;
        out[i] = (drum + snares.high * Math.exp(-t / (0.085 * decay)) * 0.75) * Math.min(1, t / 0.0005);
      }
    }
  },
  hat: { seconds: 0.2, pan: 0.25, level: 0.5, make: cymbal(7000, 0.028, 0.45) },
  openHat: { seconds: 0.9, pan: 0.25, level: 0.5, make: cymbal(6500, 0.22, 0.45) },
  crash: { seconds: 2.4, pan: -0.3, level: 0.55, make: cymbal(4200, 0.55, 0.6) },
  ride: {
    seconds: 1.4, pan: 0.35, level: 0.4,
    make(out, sr, tune, decay, random) {
      const phases = new Float64Array(METAL.length), filter = new Svf().set(5200 * tune, 1.4, sr);
      for (let i = 0; i < out.length; i++) {
        const t = i / sr;
        filter.run(metal(phases, sr, tune) * 0.8 + noise(random) * 0.2);
        out[i] = (filter.band * Math.exp(-t / (0.4 * decay)) + filter.high * Math.exp(-t / 0.02) * 0.6) * Math.min(1, t / 0.0005);
      }
    }
  },
  clap: {
    seconds: 0.5, pan: 0, level: 0.9,
    make(out, sr, tune, decay, random) {
      const filter = new Svf().set(1150 * tune, 1.3, sr);
      for (let i = 0; i < out.length; i++) {
        const t = i / sr;
        // (three hands a hundredth of a second apart, then the room)
        let env = 0;
        for (let k = 0; k < 3; k++) if (t >= k * 0.011) env = Math.max(env, Math.exp(-(t - k * 0.011) / 0.004));
        if (t >= 0.03) env = Math.max(env, Math.exp(-(t - 0.03) / (0.07 * decay)) * 0.8);
        filter.run(noise(random));
        out[i] = (filter.band * 1.6 + filter.high * 0.25) * env;
      }
    }
  },
  rim: {
    seconds: 0.12, pan: -0.1, level: 0.7,
    make(out, sr, tune, decay, random) {
      for (let i = 0; i < out.length; i++) {
        const t = i / sr;
        out[i] = Math.sin(TAU * 1700 * tune * t) * Math.exp(-t / (0.008 * decay)) * 0.7 + Math.sin(TAU * 430 * tune * t) * Math.exp(-t / (0.014 * decay)) * 0.5
          + noise(random) * Math.exp(-t / 0.0015) * 0.3;
      }
    }
  },
  tomLow: { seconds: 0.7, pan: 0.4, level: 1, make: tom(92) },
  tomMid: { seconds: 0.6, pan: 0, level: 1, make: tom(138) },
  tomHigh: { seconds: 0.5, pan: -0.4, level: 0.95, make: tom(196) },
  shaker: {
    seconds: 0.22, pan: -0.3, level: 0.45,
    make(out, sr, tune, decay, random) {
      const filter = new Svf().set(6500 * tune, 1, sr);
      for (let i = 0; i < out.length; i++) {
        const t = i / sr;
        filter.run(noise(random));
        out[i] = filter.band * (t < 0.012 ? t / 0.012 : Math.exp(-(t - 0.012) / (0.035 * decay)));
      }
    }
  },
  cowbell: {
    seconds: 0.5, pan: 0.3, level: 0.5,
    make(out, sr, tune, decay) {
      const filter = new Svf().set(900 * tune, 2, sr);
      for (let i = 0; i < out.length; i++) {
        const t = i / sr;
        filter.run((((540 * tune * t) % 1 < 0.5 ? 1 : -1) + ((800 * tune * t) % 1 < 0.5 ? 1 : -1)) * 0.5);
        out[i] = filter.band * (Math.exp(-t / 0.012) * 0.6 + Math.exp(-t / (0.09 * decay)) * 0.6) * Math.min(1, t / 0.0005);
      }
    }
  },
  clave: {
    seconds: 0.15, pan: -0.25, level: 0.7,
    make(out, sr, tune, decay) {
      for (let i = 0; i < out.length; i++) { const t = i / sr; out[i] = Math.sin(TAU * 2500 * tune * t) * Math.exp(-t / (0.018 * decay)) * Math.min(1, t / 0.0003); }
    }
  }
};

export const drumNames = Object.keys(DRUMS) as DrumName[];
// the longest any drum rings, for working out how much silence a song needs after its last note
export const drumTail = (name: DrumName, options: DrumOptions = {}): number => DRUMS[name].seconds * Math.max(1, options.decay ?? 1);

// One hit, added into a track's buffers. `choke` cuts it short after that many seconds (a hi-hat closing).
export function renderDrum(left: Float32Array, right: Float32Array, start: number, name: DrumName, velocity: number, options: DrumOptions, sampleRate: number, seed: number, choke?: number): void {
  const drum = DRUMS[name], decay = Math.max(0.05, options.decay ?? 1);
  const count = Math.min(left.length - start, Math.ceil(drum.seconds * Math.max(1, decay) * sampleRate));
  if (count <= 0 || start < 0) return;
  const hit = new Float32Array(count);
  drum.make(hit, sampleRate, 2 ** ((options.tune ?? 0) / 12), decay, rng(seed));
  const [l, r] = panGains(options.pan ?? drum.pan), gain = 0.55 * drum.level * (options.level ?? 1) * clamp(velocity) ** 1.3;
  const cut = choke === undefined ? Infinity : choke * sampleRate, fade = 0.012 * sampleRate;
  for (let i = 0; i < count; i++) {
    // (the last few milliseconds are faded so a drum cut off by the end of its buffer does not click)
    const tail = Math.min(1, (count - i) / (0.004 * sampleRate)) * (i < cut ? 1 : Math.max(0, 1 - (i - cut) / fade));
    if (tail <= 0) break;
    left[start + i] += hit[i] * gain * l * tail;
    right[start + i] += hit[i] * gain * r * tail;
  }
}
