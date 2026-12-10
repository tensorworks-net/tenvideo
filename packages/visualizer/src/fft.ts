// The fast Fourier transform, in plain JavaScript: how much of each frequency there is in a stretch of sound.
//
//   const transform = realFft(4096);
//   const power = new Float32Array(transform.bins);
//   transform.power(samples, power, windowFunction('hann', 4096));    // power[k] is the strength at k × rate / 4096 Hz
//
// Sizes are powers of two. The tables a size needs are made once and kept, so asking again is free.
import { TenvideoError } from '@tensorworks-net/tenvideo';

export interface ComplexFft {
  readonly size: number;
  // the forward transform of (re, im), in place
  transform(re: Float64Array, im: Float64Array): void;
}

const isPowerOfTwo = (n: number) => Number.isInteger(n) && n >= 2 && (n & (n - 1)) === 0;
function checkSize(size: number, what: string): void {
  if (!isPowerOfTwo(size) || size > 1 << 20) throw new TenvideoError(`${what}: the size must be a power of two from 2 to 1048576 (got ${size}); 1024, 2048 and 4096 are usual`);
}

const complexPlans = new Map<number, ComplexFft>();

// A complex FFT of `size` points: radix 2, iterative, with the bit-reversed order and the twiddle factors in tables.
export function complexFft(size: number): ComplexFft {
  let plan = complexPlans.get(size);
  if (plan) return plan;
  checkSize(size, 'complexFft');
  const bits = Math.log2(size);
  const reversed = new Uint32Array(size);
  for (let i = 1; i < size; i++) reversed[i] = (reversed[i >> 1] >> 1) | ((i & 1) << (bits - 1));
  // e^(-2πik/size) for k below size/2
  const cos = new Float64Array(size / 2), sin = new Float64Array(size / 2);
  for (let k = 0; k < size / 2; k++) { cos[k] = Math.cos((2 * Math.PI * k) / size); sin[k] = -Math.sin((2 * Math.PI * k) / size); }
  plan = {
    size,
    transform(re, im) {
      for (let i = 0; i < size; i++) {
        const j = reversed[i];
        if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
      }
      for (let span = 2; span <= size; span <<= 1) {
        const half = span >> 1, step = size / span;
        for (let start = 0; start < size; start += span) {
          for (let k = 0, t = 0; k < half; k++, t += step) {
            const a = start + k, b = a + half, wr = cos[t], wi = sin[t];
            const xr = re[b] * wr - im[b] * wi, xi = re[b] * wi + im[b] * wr;
            re[b] = re[a] - xr; im[b] = im[a] - xi;
            re[a] += xr; im[a] += xi;
          }
        }
      }
    }
  };
  complexPlans.set(size, plan);
  return plan;
}

export interface RealFft {
  readonly size: number;
  readonly bins: number;     // size / 2 + 1: from 0 Hz to half the sample rate
  // The spectrum of `size` real samples (from `offset` in `input`), multiplied by `window` first if one is given.
  // re and im get `bins` values each.
  spectrum(input: ArrayLike<number>, re: Float64Array, im: Float64Array, window?: Float64Array, offset?: number): void;
  // Each bin's power (re² + im²) into `out`
  power(input: ArrayLike<number>, out: Float32Array | Float64Array, window?: Float64Array, offset?: number): void;
}

const realPlans = new Map<number, RealFft>();

// An FFT of `size` real samples. A real signal's spectrum is symmetric, so it is done as a complex FFT of half the
// size (the even samples as the real part, the odd as the imaginary), then the two halves are pulled apart.
export function realFft(size: number): RealFft {
  let plan = realPlans.get(size);
  if (plan) return plan;
  checkSize(size, 'realFft');
  if (size < 4) throw new TenvideoError('realFft: the size must be at least 4');
  const half = size / 2, inner = complexFft(half);
  const zr = new Float64Array(half), zi = new Float64Array(half);
  const cos = new Float64Array(half + 1), sin = new Float64Array(half + 1);
  for (let k = 0; k <= half; k++) { cos[k] = Math.cos((2 * Math.PI * k) / size); sin[k] = -Math.sin((2 * Math.PI * k) / size); }
  const re = new Float64Array(half + 1), im = new Float64Array(half + 1);
  plan = {
    size, bins: half + 1,
    spectrum(input, outRe, outIm, window, offset = 0) {
      for (let n = 0; n < half; n++) {
        const a = 2 * n, b = a + 1;
        zr[n] = window ? input[offset + a] * window[a] : input[offset + a];
        zi[n] = window ? input[offset + b] * window[b] : input[offset + b];
      }
      inner.transform(zr, zi);
      for (let k = 0; k <= half; k++) {
        const k1 = k % half, k2 = (half - k) % half;
        // Z[k] and the conjugate of Z[half - k]: their half sum is the evens' spectrum, their half difference
        // divided by i the odds'
        const ar = zr[k1], ai = zi[k1], br = zr[k2], bi = -zi[k2];
        const er = (ar + br) / 2, ei = (ai + bi) / 2;
        const or = (ai - bi) / 2, oi = -(ar - br) / 2;
        outRe[k] = er + or * cos[k] - oi * sin[k];
        outIm[k] = ei + or * sin[k] + oi * cos[k];
      }
    },
    power(input, out, window, offset = 0) {
      plan!.spectrum(input, re, im, window, offset);
      for (let k = 0; k <= half; k++) out[k] = re[k] * re[k] + im[k] * im[k];
    }
  };
  realPlans.set(size, plan);
  return plan;
}

export type WindowName = 'hann' | 'hamming' | 'blackman' | 'rectangular';

const windows = new Map<string, Float64Array>();

// A window to multiply a stretch of sound by before its FFT, so its cut ends do not smear every frequency into
// its neighbours. Periodic (the form for spectra, not for filters). Hann is the usual choice.
export function windowFunction(name: WindowName, size: number): Float64Array {
  const key = `${name}/${size}`;
  let window = windows.get(key);
  if (window) return window;
  window = new Float64Array(size);
  for (let i = 0; i < size; i++) {
    const x = (2 * Math.PI * i) / size;
    window[i] = name === 'hann' ? 0.5 - 0.5 * Math.cos(x)
      : name === 'hamming' ? 0.54 - 0.46 * Math.cos(x)
      : name === 'blackman' ? 0.42 - 0.5 * Math.cos(x) + 0.08 * Math.cos(2 * x)
      : name === 'rectangular' ? 1
      : NaN;
  }
  if (Number.isNaN(window[0])) throw new TenvideoError(`windowFunction: there is no window called '${name}'; use hann, hamming, blackman or rectangular`);
  windows.set(key, window);
  return window;
}

// What a window does to measured strength. `gain` is the sum of its values: a sine's peak bin is (gain × amplitude
// / 2)². `bandwidth` (the equivalent noise bandwidth, in bins) is how many bins one sine's power is spread over.
export function windowGain(window: Float64Array): { gain: number; bandwidth: number } {
  let sum = 0, squares = 0;
  for (const w of window) { sum += w; squares += w * w; }
  return { gain: sum, bandwidth: (window.length * squares) / (sum * sum) };
}
