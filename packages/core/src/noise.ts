// Noise: smooth pseudo-random values that change gradually from place to place, the same for the same seed every
// time. Simplex noise in two, three and four dimensions, and animations that let any property drift by it.
//
//   noise2D('clouds', x * 0.01, y * 0.01)                       about -1 to 1, smooth across the picture
//   noise3D(7, x * 0.01, y * 0.01, time * 0.5)                  …and through time
//   rotation: drift(0.5, 6)                                     wanders within ±6°, half a change a second
//   position: driftPoint(0.3, 20, { around: [960, 540], octaves: 3 })    a hand-held float
//
// `wiggle` (animate.ts) eases between random values at a steady beat; drift is smoother, never repeats a
// rhythm, and with octaves adds finer tremors on top of the slow wander.
//
// The noise is written from the published simplex algorithm (Perlin's simplex grid, with Gustavson's corner
// gradients): a lattice of triangles (tetrahedra, 4-simplices) whose corners carry random gradients picked by a
// shuffled table that the seed decides.
import { resolve, type Animatable, type Animation } from './animate.ts';
import { seeded } from './ease.ts';
import { TenvideoError, type Vec2 } from './types.ts';

export type Seed = number | string;

// ---- the shuffled tables, one per seed ----
const tables = new Map<Seed, Uint8Array>();
function table(seed: Seed): Uint8Array {
  let perm = tables.get(seed);
  if (perm) return perm;
  // (a string seed is hashed to a number: FNV-1a)
  let n = typeof seed === 'number' ? seed : 2166136261;
  if (typeof seed === 'string') for (let i = 0; i < seed.length; i++) n = Math.imul(n ^ seed.charCodeAt(i), 16777619) >>> 0;
  if (!Number.isFinite(n)) throw new TenvideoError(`noise: the seed must be a finite number or a string (it was ${seed})`);
  // (fractional seeds count: 1.5 is not 1)
  const random = seeded(Math.floor(n * 7919 + (n % 1) * 104729) + 1);
  const order = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
  perm = new Uint8Array(512);
  for (let i = 0; i < 512; i++) perm[i] = order[i & 255];
  if (tables.size > 64) tables.delete(tables.keys().next().value!);
  tables.set(seed, perm);
  return perm;
}

// gradients: the twelve edge midpoints of a cube (two and three dimensions), and the thirty-two of a 4D hypercube
const G3 = [[1, 1, 0], [-1, 1, 0], [1, -1, 0], [-1, -1, 0], [1, 0, 1], [-1, 0, 1], [1, 0, -1], [-1, 0, -1], [0, 1, 1], [0, -1, 1], [0, 1, -1], [0, -1, -1]];
const G4: number[][] = [];
for (const skip of [0, 1, 2, 3]) for (const a of [1, -1]) for (const b of [1, -1]) for (const c of [1, -1]) {
  const g = [a, b, c];
  g.splice(skip, 0, 0);
  G4.push(g);
}

const F2 = (Math.sqrt(3) - 1) / 2, U2 = (3 - Math.sqrt(3)) / 6;
const F3 = 1 / 3, U3 = 1 / 6;
const F4 = (Math.sqrt(5) - 1) / 4, U4 = (5 - Math.sqrt(5)) / 20;

// Noise at a point of the plane: about -1 to 1, 0 on average, with features about a unit apart
export function noise2D(seed: Seed, x: number, y: number): number {
  const p = table(seed);
  // (into the skewed grid, where the triangles are half squares, and back)
  const s = (x + y) * F2, i = Math.floor(x + s), j = Math.floor(y + s), t = (i + j) * U2;
  const x0 = x - (i - t), y0 = y - (j - t);
  const [i1, j1] = x0 > y0 ? [1, 0] : [0, 1];
  const corners: [number, number, number][] = [
    [x0, y0, p[(i & 255) + p[j & 255]] % 12],
    [x0 - i1 + U2, y0 - j1 + U2, p[((i + i1) & 255) + p[(j + j1) & 255]] % 12],
    [x0 - 1 + 2 * U2, y0 - 1 + 2 * U2, p[((i + 1) & 255) + p[(j + 1) & 255]] % 12]
  ];
  let sum = 0;
  for (const [dx, dy, g] of corners) {
    const fall = 0.5 - dx * dx - dy * dy;
    if (fall > 0) sum += fall ** 4 * (G3[g][0] * dx + G3[g][1] * dy);
  }
  return Math.max(-1, Math.min(1, 70 * sum));
}

// Noise in three dimensions: the third is often time, for a picture of noise that churns
export function noise3D(seed: Seed, x: number, y: number, z: number): number {
  const p = table(seed);
  const s = (x + y + z) * F3, i = Math.floor(x + s), j = Math.floor(y + s), k = Math.floor(z + s), t = (i + j + k) * U3;
  const x0 = x - (i - t), y0 = y - (j - t), z0 = z - (k - t);
  // which of the six tetrahedra in the cube: the order of the offsets, largest first
  let a: number[], b: number[];
  if (x0 >= y0) {
    if (y0 >= z0) { a = [1, 0, 0]; b = [1, 1, 0]; } else if (x0 >= z0) { a = [1, 0, 0]; b = [1, 0, 1]; } else { a = [0, 0, 1]; b = [1, 0, 1]; }
  } else if (y0 < z0) { a = [0, 0, 1]; b = [0, 1, 1]; } else if (x0 < z0) { a = [0, 1, 0]; b = [0, 1, 1]; } else { a = [0, 1, 0]; b = [1, 1, 0]; }
  const steps = [[0, 0, 0], a, b, [1, 1, 1]];
  let sum = 0;
  steps.forEach(([di, dj, dk], n) => {
    const dx = x0 - di + n * U3, dy = y0 - dj + n * U3, dz = z0 - dk + n * U3;
    const fall = 0.6 - dx * dx - dy * dy - dz * dz;
    if (fall <= 0) return;
    const g = G3[p[((i + di) & 255) + p[((j + dj) & 255) + p[(k + dk) & 255]]] % 12];
    sum += fall ** 4 * (g[0] * dx + g[1] * dy + g[2] * dz);
  });
  return Math.max(-1, Math.min(1, 32 * sum));
}

// Noise in four dimensions: a 3D field that changes through time, or a loop (two of them round a circle)
export function noise4D(seed: Seed, x: number, y: number, z: number, w: number): number {
  const p = table(seed);
  const s = (x + y + z + w) * F4;
  const cell = [Math.floor(x + s), Math.floor(y + s), Math.floor(z + s), Math.floor(w + s)];
  const t = (cell[0] + cell[1] + cell[2] + cell[3]) * U4;
  const d0 = [x - (cell[0] - t), y - (cell[1] - t), z - (cell[2] - t), w - (cell[3] - t)];
  // (the simplex it is in follows from how the four offsets rank against each other)
  const rank = [0, 0, 0, 0];
  for (let m = 0; m < 4; m++) for (let n = m + 1; n < 4; n++) { if (d0[m] > d0[n]) rank[m]++; else rank[n]++; }
  let sum = 0;
  for (let n = 0; n <= 4; n++) {
    // the n-th corner: each axis steps once its rank is reached
    const step = rank.map(r => (n === 0 ? 0 : r >= 4 - n ? 1 : 0));
    const d = d0.map((v, m) => v - step[m] + n * U4);
    const fall = 0.6 - d[0] * d[0] - d[1] * d[1] - d[2] * d[2] - d[3] * d[3];
    if (fall <= 0) continue;
    const g = G4[p[((cell[0] + step[0]) & 255) + p[((cell[1] + step[1]) & 255) + p[((cell[2] + step[2]) & 255) + p[(cell[3] + step[3]) & 255]]]] % 32];
    sum += fall ** 4 * (g[0] * d[0] + g[1] * d[1] + g[2] * d[2] + g[3] * d[3]);
  }
  return Math.max(-1, Math.min(1, 27 * sum));
}

// ---- drift: properties moved by noise over time ----
export interface DriftOptions {
  seed?: Seed;              // a different seed, a different path. Default 1
  octaves?: number;         // layers of finer and finer movement added on top. Default 1 (only the slow wander)
  roughness?: number;       // how much each finer layer counts, against the one before. Default 0.5
  lacunarity?: number;      // how much faster each finer layer is. Default 2
}

// The sum of the octaves at time `x` (cycles), on line `lane` of the noise plane, scaled back to about -1 to 1
function fractal(seed: Seed, x: number, lane: number, octaves: number, roughness: number, lacunarity: number): number {
  let sum = 0, weight = 1, total = 0, speed = 1;
  for (let k = 0; k < Math.max(1, Math.round(octaves)); k++) {
    // (each octave on a line of its own, so they do not move in step)
    sum += weight * noise2D(seed, x * speed, lane * 19.17 + k * 7.31 + 0.37);
    total += weight;
    weight *= roughness;
    speed *= lacunarity;
  }
  return sum / total;
}

// A number that wanders smoothly within about ±`amplitude` of `around` (default 0), changing direction about
// `frequency` times a second. For a point, see driftPoint.
export function drift(frequency: number, amplitude: number, { seed = 1, octaves = 1, roughness = 0.5, lacunarity = 2, around = 0 }: DriftOptions & { around?: Animatable<number> } = {}): Animation<number> {
  return (time, info) => resolve(around, time, info) + fractal(seed, time * frequency, 0, octaves, roughness, lacunarity) * amplitude;
}

// A point that wanders smoothly within about ±`amplitude` (one for both axes, or [x, y]) of `around` (default
// [0, 0]): a hand-held camera, a floating card, a fly
export function driftPoint(frequency: number, amplitude: number | Vec2, { seed = 1, octaves = 1, roughness = 0.5, lacunarity = 2, around = [0, 0] }: DriftOptions & { around?: Animatable<Vec2> } = {}): Animation<Vec2> {
  const [ax, ay] = typeof amplitude === 'number' ? [amplitude, amplitude] : amplitude;
  return (time, info) => {
    const [x, y] = resolve(around, time, info), at = time * frequency;
    return [x + fractal(seed, at, 1, octaves, roughness, lacunarity) * ax, y + fractal(seed, at, 2, octaves, roughness, lacunarity) * ay];
  };
}
