// One note of one patch, added into a track's buffers. Polyphony is nothing more than this called for every note:
// rendering is offline, so there is no limit on how many sound at once.
import { clamp, envelopeAt, panGains, qOf, rng, Svf, tap, TAU, type Envelope } from './dsp.ts';
import type { Patch } from './patch.ts';

const CENT = Math.LN2 / 1200;
export const defaultEnvelope: Envelope = { attack: 0.003, decay: 0.1, sustain: 0.8, release: 0.15 };
// (how often the filter's cutoff is worked out again, in samples)
const CONTROL = 16;
// a single voice at full level peaks around 1: this leaves room for chords
export const VOICE_GAIN = 0.3;

// the step in a saw or square wave, smoothed over the sample it falls in (keeps high notes from aliasing)
function blep(t: number, dt: number): number {
  if (t < dt) { const x = t / dt; return x + x - x * x - 1; }
  if (t > 1 - dt) { const x = (t - 1) / dt; return x * x + x + x + 1; }
  return 0;
}

interface Unit {
  wave: number;          // 0 sine, 1 triangle, 2 saw, 3 pulse, 4 white noise, 5 pink noise, 6 fm sine
  inc: number;           // cycles a sample at the note's own pitch
  phase: number;
  width: number;
  gain: number;
  fade: number;          // what `gain` is multiplied by each sample
  left: number;
  right: number;
  modInc: number;
  modPhase: number;
  index: number;
  indexFloor: number;
  indexFade: number;
  b0: number; b1: number; b2: number;
}
const WAVES = { sine: 0, triangle: 1, saw: 2, square: 3, pulse: 3, noise: 4, pink: 5 } as const;

export function renderNote(left: Float32Array, right: Float32Array, start: number, freq: number, velocity: number, held: number, patch: Patch, sampleRate: number, seed: number): void {
  const sr = sampleRate, env: Envelope = { ...defaultEnvelope, ...patch.envelope };
  const count = Math.min(left.length - start, Math.ceil((held + env.release) * sr) + 1);
  if (count <= 0 || start < 0 || !(freq > 0)) return;
  const random = rng(seed);
  const level = VOICE_GAIN * (patch.volume ?? 1) * clamp(velocity) ** 1.5;

  // ---- what sounds ----
  const units: Unit[] = [];
  for (const osc of patch.oscillators ?? []) {
    const copies = Math.max(1, Math.round(osc.unison ?? 1)), spread = osc.spread ?? 20, stereo = osc.stereo ?? 0;
    for (let k = 0; k < copies; k++) {
      const place = copies === 1 ? 0 : k / (copies - 1) - 0.5;
      const [l, r] = panGains(place * 2 * stereo);
      const inc = (freq * (osc.ratio ?? 1) * Math.exp(((osc.detune ?? 0) + place * spread) * CENT)) / sr;
      const wave = osc.fm ? 6 : WAVES[osc.wave];
      units.push({
        wave, inc, width: osc.wave === 'pulse' ? clamp(osc.width ?? 0.5, 0.02, 0.98) : 0.5,
        // (copies start out of step with each other; a lone saw starts where it crosses zero, so it does not click)
        phase: copies > 1 ? random() : wave === 2 ? 0.5 : 0,
        gain: (osc.level ?? 1) / Math.sqrt(copies), fade: osc.decay ? Math.exp(-1 / (osc.decay * sr)) : 1,
        left: l, right: r,
        modInc: inc * (osc.fm?.ratio ?? 0), modPhase: 0,
        index: (osc.fm?.index ?? 0) * (0.4 + 0.6 * velocity), indexFloor: (osc.fm?.index ?? 0) * (osc.fm?.sustain ?? 1) * (0.4 + 0.6 * velocity),
        indexFade: osc.fm?.decay ? Math.exp(-1 / (osc.fm.decay * sr)) : 1,
        b0: 0, b1: 0, b2: 0
      });
    }
  }

  // ---- a plucked string: a burst of noise going round a delay line as long as one cycle, losing its top each time ----
  const pluck = patch.string;
  let line: Float32Array | undefined, lineAt = 0, lineDelay = 0, lineGain = 0, lineLast = 0, lineLevel = 0;
  if (pluck) {
    const period = sr / freq, brightness = clamp(pluck.brightness ?? 0.5), pick = clamp(pluck.pick ?? 0.2, 0, 0.5);
    lineDelay = Math.max(2, period - 0.5);
    line = new Float32Array(Math.ceil(period) + 4);
    const burst = Math.round(period), raw = new Float32Array(burst), offset = Math.max(1, Math.round(pick * period));
    let smooth = 0, peak = 1e-9;
    const open = 0.08 + 0.92 * brightness * brightness;
    for (let i = 0; i < burst; i++) { smooth += open * (random() * 2 - 1 - smooth); raw[i] = smooth; }
    for (let i = 0; i < burst; i++) { const s = raw[i] - (pick > 0 ? raw[(i + burst - offset) % burst] * 0.9 : 0); line[i] = s; peak = Math.max(peak, Math.abs(s)); }
    for (let i = 0; i < burst; i++) line[i] /= peak;
    lineAt = burst % line.length;
    // (the gain once round that makes it fall 60 dB in `decay` seconds; low strings ring longer for the same number)
    lineGain = Math.min(0.9999, 0.001 ** (1 / (freq * Math.max(0.05, pluck.decay ?? 3))));
    // (a string loses most of its first burst within a few cycles: doubled, it sits level with the oscillators)
    lineLevel = 2 * (pluck.level ?? 1) * (0.6 + 0.4 * velocity);
  }

  // ---- how it is shaped ----
  const filter = patch.filter, type = filter?.type ?? 'lowpass';
  const filterL = filter ? new Svf() : undefined, filterR = filter ? new Svf() : undefined;
  const filterEnv: Envelope | undefined = filter?.envelope ? { ...env, ...filter.envelope } : undefined;
  const q = qOf(filter?.resonance ?? 0);
  const tracking = filter ? (filter.keyTrack ?? 0) * Math.log2(freq / 261.63) + (filter.velocity ?? 0) * velocity : 0;
  const vibrato = patch.vibrato, bend = patch.pitchEnvelope, tremolo = patch.tremolo;
  const vibratoRate = vibrato?.rate ?? 5.5, vibratoDelay = vibrato?.delay ?? 0;
  const drive = patch.drive && patch.drive > 1 ? patch.drive : 0, driveGain = drive ? 1 / Math.tanh(drive) : 1;
  const stereoString = panGains(0);

  for (let i = 0; i < count; i++) {
    const t = i / sr;
    let pitch = 1;
    if (vibrato || bend) {
      let cents = 0;
      if (vibrato && t > vibratoDelay) cents += vibrato.depth * Math.sin(TAU * vibratoRate * (t - vibratoDelay)) * Math.min(1, (t - vibratoDelay) / 0.2);
      if (bend) cents += bend.amount * 100 * Math.exp(-t / Math.max(bend.decay, 1e-4));
      pitch = Math.exp(cents * CENT);
    }

    let l = 0, r = 0;
    for (let u = 0; u < units.length; u++) {
      const unit = units[u], dt = unit.inc * pitch, p = unit.phase;
      let s: number;
      switch (unit.wave) {
        case 0: s = Math.sin(TAU * p); break;
        case 1: s = 1 - 4 * Math.abs(((p + 0.25) % 1) - 0.5); break;
        case 2: s = 2 * p - 1 - blep(p, dt); break;
        case 3: s = (p < unit.width ? 1 : -1) + blep(p, dt) - blep((p + 1 - unit.width) % 1, dt); break;
        case 4: s = random() * 2 - 1; break;
        case 5: {
          const white = random() * 2 - 1;
          unit.b0 = 0.99765 * unit.b0 + white * 0.099046; unit.b1 = 0.963 * unit.b1 + white * 0.2965164; unit.b2 = 0.57 * unit.b2 + white * 1.0526913;
          s = (unit.b0 + unit.b1 + unit.b2 + white * 0.1848) * 0.22;
          break;
        }
        default: {
          s = Math.sin(TAU * p + unit.index * Math.sin(TAU * unit.modPhase));
          unit.modPhase += unit.modInc * pitch;
          if (unit.modPhase >= 1) unit.modPhase -= Math.floor(unit.modPhase);
          unit.index = unit.indexFloor + (unit.index - unit.indexFloor) * unit.indexFade;
        }
      }
      unit.phase = p + dt;
      if (unit.phase >= 1) unit.phase -= Math.floor(unit.phase);
      s *= unit.gain;
      unit.gain *= unit.fade;
      l += s * unit.left;
      r += s * unit.right;
    }

    if (line) {
      const size = line.length;
      let read = lineAt - Math.min(size - 2, lineDelay / pitch);
      while (read < 0) read += size;
      const whole = Math.floor(read), part = read - whole;
      const out = line[whole % size] * (1 - part) + line[(whole + 1) % size] * part;
      line[lineAt] = (out + lineLast) * 0.5 * lineGain;
      lineLast = out;
      lineAt = (lineAt + 1) % size;
      l += out * lineLevel * stereoString[0];
      r += out * lineLevel * stereoString[1];
    }

    if (filter && filterL && filterR) {
      if (i % CONTROL === 0) {
        let octaves = tracking;
        if (filterEnv) octaves += filter.envelope!.amount * envelopeAt(filterEnv, t, held);
        if (filter.lfo) octaves += filter.lfo.depth * Math.sin(TAU * filter.lfo.rate * t);
        const cutoff = filter.cutoff * 2 ** octaves;
        filterL.set(cutoff, q, sr);
        filterR.set(cutoff, q, sr);
      }
      filterL.run(l); l = tap(filterL, type);
      filterR.run(r); r = tap(filterR, type);
    }
    if (drive) { l = Math.tanh(l * drive) * driveGain; r = Math.tanh(r * drive) * driveGain; }

    let gain = level * envelopeAt(env, t, held);
    if (tremolo) gain *= 1 - tremolo.depth * (0.5 - 0.5 * Math.cos(TAU * tremolo.rate * t));
    left[start + i] += l * gain;
    right[start + i] += r * gain;
  }
}
