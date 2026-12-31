// Outlines from a mask.
//
// The tracker's answer for a frame is a small grid of scores (256 × 256 over the whole picture), positive where the
// target is. The outline is where that field crosses zero, found between the samples (marching squares), so it comes
// out finer than the grid: no staircase to hide. Then it is tidied: specks dropped, the points evenly spaced, and the
// line smoothed along itself.
import type { Vec2 } from '@tensorworks-net/tenvideo';

export interface Outline {
  // x, y, x, y… in the picture's pixels; closed (the last point joins the first). The body's own outlines run
  // clockwise on screen and the holes in it the other way, so either fill rule draws the shape.
  readonly points: Float32Array;
  readonly hole: boolean;
  readonly area: number;       // pixels², positive
  readonly length: number;     // its perimeter, pixels
}

const signedArea = (points: ArrayLike<number>): number => {
  let sum = 0;
  for (let i = 0, count = points.length / 2; i < count; i++) {
    const j = (i + 1) % count;
    sum += points[i * 2] * points[j * 2 + 1] - points[j * 2] * points[i * 2 + 1];
  }
  return sum / 2;
};
const perimeter = (points: ArrayLike<number>): number => {
  let sum = 0;
  for (let i = 0, count = points.length / 2; i < count; i++) {
    const j = (i + 1) % count;
    sum += Math.hypot(points[j * 2] - points[i * 2], points[j * 2 + 1] - points[i * 2 + 1]);
  }
  return sum;
};

export const toOutline = (points: Float32Array): Outline => {
  const area = signedArea(points);
  return { points, hole: area < 0, area: Math.abs(area), length: perimeter(points) };
};

// Where `values` (columns × rows samples, at xs[column], ys[row]) crosses zero: closed loops with the positive side
// inside. Samples off the grid count as negative, so a shape that runs off the picture is closed along its edge.
export function contours(values: ArrayLike<number>, columns: number, rows: number, xs: ArrayLike<number>, ys: ArrayLike<number>): Outline[] {
  // (a ring of negative samples is put round the grid, at the rim's own places: a crossing there lands on the rim)
  const width = columns + 2, height = rows + 2, field = new Float32Array(width * height).fill(-1);
  for (let y = 0; y < rows; y++) for (let x = 0; x < columns; x++) field[(y + 1) * width + x + 1] = values[y * columns + x];
  const px = (x: number) => xs[Math.min(columns - 1, Math.max(0, x - 1))], py = (y: number) => ys[Math.min(rows - 1, Math.max(0, y - 1))];

  // Each cell's crossings are joined edge to edge, always with the inside on the same hand, so the pieces chain
  // into loops. An edge is named by the sample it starts at: 2 × index for the one going right, + 1 for down.
  const next = new Int32Array(width * height * 2).fill(-1);
  let any = false;
  for (let y = 0; y < height - 1; y++) {
    for (let x = 0; x < width - 1; x++) {
      const index = y * width + x, tl = field[index], tr = field[index + 1], br = field[index + width + 1], bl = field[index + width];
      const kind = (tl > 0 ? 8 : 0) | (tr > 0 ? 4 : 0) | (br > 0 ? 2 : 0) | (bl > 0 ? 1 : 0);
      if (kind === 0 || kind === 15) continue;
      any = true;
      const t = index * 2, l = index * 2 + 1, r = (index + 1) * 2 + 1, b = (index + width) * 2;
      switch (kind) {
        case 1: next[l] = b; break;
        case 2: next[b] = r; break;
        case 3: next[l] = r; break;
        case 4: next[r] = t; break;
        case 6: next[b] = t; break;
        case 7: next[l] = t; break;
        case 8: next[t] = l; break;
        case 9: next[t] = b; break;
        case 11: next[t] = r; break;
        case 12: next[r] = l; break;
        case 13: next[r] = b; break;
        case 14: next[b] = l; break;
        // (two corners across from each other: joined through the middle if the middle is inside)
        case 5: if (tl + tr + br + bl > 0) { next[l] = t; next[r] = b; } else { next[r] = t; next[l] = b; } break;
        case 10: if (tl + tr + br + bl > 0) { next[t] = r; next[b] = l; } else { next[t] = l; next[b] = r; } break;
      }
    }
  }
  if (!any) return [];

  const point = (edge: number): Vec2 => {
    const index = edge >> 1, x = index % width, y = (index - x) / width, a = field[index];
    if (edge & 1) { const k = a / (a - field[index + width]); return [px(x), py(y) + (py(y + 1) - py(y)) * k]; }
    const k = a / (a - field[index + 1]);
    return [px(x) + (px(x + 1) - px(x)) * k, py(y)];
  };
  const outlines: Outline[] = [];
  for (let start = 0; start < next.length; start++) {
    if (next[start] < 0) continue;
    const loop: number[] = [];
    let edge = start;
    while (next[edge] >= 0) {
      const [x, y] = point(edge), count = loop.length;
      if (!count || Math.hypot(x - loop[count - 2], y - loop[count - 1]) > 1e-3) loop.push(x, y);
      const following = next[edge];
      next[edge] = -1;
      edge = following;
    }
    if (loop.length >= 4 && Math.hypot(loop[0] - loop[loop.length - 2], loop[1] - loop[loop.length - 1]) <= 1e-3) loop.length -= 2;
    if (loop.length >= 6) outlines.push(toOutline(Float32Array.from(loop)));
  }
  return outlines;
}

// The same loop with its points `spacing` apart (as near as divides it evenly)
export function resample(points: Float32Array, spacing: number): Float32Array {
  const count = points.length / 2, total = perimeter(points), pieces = Math.max(8, Math.round(total / Math.max(spacing, 1e-3)));
  const out = new Float32Array(pieces * 2), step = total / pieces;
  let i = 0, walked = 0, segment = Math.hypot(points[2] - points[0], points[3] - points[1]);
  for (let k = 0; k < pieces; k++) {
    const target = k * step;
    while (walked + segment < target && i < count - 1) {
      walked += segment;
      i++;
      const j = (i + 1) % count;
      segment = Math.hypot(points[j * 2] - points[i * 2], points[j * 2 + 1] - points[i * 2 + 1]);
    }
    const j = (i + 1) % count, part = segment > 0 ? Math.min(1, (target - walked) / segment) : 0;
    out[k * 2] = points[i * 2] + (points[j * 2] - points[i * 2]) * part;
    out[k * 2 + 1] = points[i * 2 + 1] + (points[j * 2 + 1] - points[i * 2 + 1]) * part;
  }
  return out;
}

// The loop smoothed along itself: each point becomes the weighted mean of its neighbors, `sigma` points wide
export function smooth(points: Float32Array, sigma: number): Float32Array {
  const count = points.length / 2;
  if (!(sigma > 0) || count < 3) return points;
  const radius = Math.min(Math.ceil(sigma * 3), Math.floor((count - 1) / 2)), weights = new Float64Array(radius * 2 + 1);
  let total = 0;
  for (let k = -radius; k <= radius; k++) total += weights[k + radius] = Math.exp(-(k * k) / (2 * sigma * sigma));
  const out = new Float32Array(points.length);
  for (let i = 0; i < count; i++) {
    let x = 0, y = 0;
    for (let k = -radius; k <= radius; k++) {
      const j = (i + k + count) % count, weight = weights[k + radius];
      x += points[j * 2] * weight;
      y += points[j * 2 + 1] * weight;
    }
    out[i * 2] = x / total;
    out[i * 2 + 1] = y / total;
  }
  return out;
}

export function inside(points: ArrayLike<number>, x: number, y: number): boolean {
  let within = false;
  for (let i = 0, count = points.length / 2, j = count - 1; i < count; j = i++) {
    const xi = points[i * 2], yi = points[i * 2 + 1], xj = points[j * 2], yj = points[j * 2 + 1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) within = !within;
  }
  return within;
}

export interface TidyOptions {
  spacing: number;      // pixels between points
  smooth: number;       // pixels the line is smoothed over
  specks: number;       // a separate piece smaller than this fraction of the largest is dropped
  least: number;        // …or smaller than this many pixels²
  holes: number;        // a hole smaller than this many pixels² is filled
}

// Specks dropped, small holes filled, points evenly spaced, the line smoothed
export function tidy(outlines: readonly Outline[], options: TidyOptions): Outline[] {
  const largest = outlines.reduce((most, outline) => outline.hole ? most : Math.max(most, outline.area), 0);
  const bodies = outlines.filter(outline => !outline.hole && outline.area >= Math.max(options.least, largest * options.specks));
  const holes = outlines.filter(outline => outline.hole && outline.area >= options.holes && bodies.some(body => inside(body.points, outline.points[0], outline.points[1])));
  return [...bodies, ...holes].map(outline => {
    const even = resample(outline.points, options.spacing), spacing = perimeter(even) / (even.length / 2);
    const points = smooth(even, options.smooth / Math.max(spacing, 1e-3));
    const made = toOutline(points);
    // (smoothing never turns a loop inside out, but a sliver can come out with no area to speak of)
    return { ...made, hole: outline.hole };
  }).filter(outline => outline.area > 0 && outline.points.length >= 6);
}

// Which way is out of the body at each point (unit vectors: x, y, x, y…), and how far along the outline each is
export function normals(outline: Outline): { normals: Float32Array; along: Float32Array } {
  const { points } = outline, count = points.length / 2, out = new Float32Array(points.length), along = new Float32Array(count);
  // (bodies run clockwise on screen, so out of the body is to the left of the way the line runs; a hole runs the
  // other way round, and for it the same rule points into the hole, which is out of the body too)
  for (let i = 0; i < count; i++) {
    const a = (i + count - 1) % count, b = (i + 1) % count;
    const dx = points[b * 2] - points[a * 2], dy = points[b * 2 + 1] - points[a * 2 + 1], length = Math.hypot(dx, dy) || 1;
    out[i * 2] = dy / length;
    out[i * 2 + 1] = -dx / length;
    if (i) along[i] = along[i - 1] + Math.hypot(points[i * 2] - points[i * 2 - 2], points[i * 2 + 1] - points[i * 2 - 1]);
  }
  return { normals: out, along };
}

// A closed curve through an outline's points
export function trace(path: { moveTo(x: number, y: number): void; quadraticCurveTo(cx: number, cy: number, x: number, y: number): void; closePath(): void }, points: ArrayLike<number>): void {
  const count = points.length / 2;
  if (count < 3) return;
  path.moveTo((points[count * 2 - 2] + points[0]) / 2, (points[count * 2 - 1] + points[1]) / 2);
  for (let i = 0; i < count; i++) {
    const j = (i + 1) % count;
    path.quadraticCurveTo(points[i * 2], points[i * 2 + 1], (points[i * 2] + points[j * 2]) / 2, (points[i * 2 + 1] + points[j * 2 + 1]) / 2);
  }
  path.closePath();
}
