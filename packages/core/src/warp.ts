// Drawing a picture into any four-cornered shape, with true perspective (a projective map, so lines stay straight
// and far things are smaller, not just a slant), and the little 3D needed to make such shapes: a flat card turned
// about an axis and seen through a camera.
//
//   drawQuad(ctx, photo, [[100, 80], [900, 140], [880, 700], [120, 620]])      the photo pinned to four points
//   const { corners } = turnCorners({ width: 800, height: 450 }, { rotateY: 40 });
//   drawQuad(ctx, card, corners, { shade: 0.3 })                                 a card turned 40° away on the right
//
// Canvas 2D can only draw with affine transforms. So the picture is cut into a grid of triangles, fine enough
// that each one's affine transform is within half a device pixel of the true map everywhere (text stays
// readable), and each triangle is drawn with its own transform, clipped to it.
import { createCanvas, type Context2D, type Drawable } from './canvas.ts';
import type { Surface, SurfacePool } from './surface.ts';
import type { Rect, Size, Vec2 } from './types.ts';

export type Vec3 = readonly [x: number, y: number, z: number];
// corners in order: top left, top right, bottom right, bottom left (of the picture they will hold)
export type Quad = readonly [topLeft: Vec2, topRight: Vec2, bottomRight: Vec2, bottomLeft: Vec2];
// a 3×3 projective matrix, row by row: x' = (m0 x + m1 y + m2) / (m6 x + m7 y + m8), y' likewise with m3–m5
export type Homography = readonly [number, number, number, number, number, number, number, number, number];

// The map from the unit square ((0, 0) top left, (1, 1) bottom right) onto a quad, or undefined if the quad has
// no area. The well-known closed form (Heckbert, 1989).
export function squareToQuad(quad: Quad): Homography | undefined {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = quad;
  const sx = x0 - x1 + x2 - x3, sy = y0 - y1 + y2 - y3;
  let g = 0, h = 0;
  if (Math.abs(sx) > 1e-9 || Math.abs(sy) > 1e-9) {
    const dx1 = x1 - x2, dx2 = x3 - x2, dy1 = y1 - y2, dy2 = y3 - y2;
    const det = dx1 * dy2 - dx2 * dy1;
    if (Math.abs(det) < 1e-12) return undefined;
    g = (sx * dy2 - dx2 * sy) / det;
    h = (dx1 * sy - sx * dy1) / det;
  }
  const m: Homography = [x1 - x0 + g * x1, x3 - x0 + h * x3, x0, y1 - y0 + g * y1, y3 - y0 + h * y3, y0, g, h, 1];
  return Math.abs(m[0] * m[4] - m[1] * m[3]) < 1e-12 && g === 0 && h === 0 ? undefined : m;
}

const multiply = (a: Homography, b: Homography): Homography => {
  const out: number[] = [];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) out.push(a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c]);
  return out as unknown as Homography;
};
const invert = (m: Homography): Homography | undefined => {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h, B = f * g - d * i, C = d * h - e * g, det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-12) return undefined;
  return [A / det, (c * h - b * i) / det, (b * f - c * e) / det, B / det, (a * i - c * g) / det, (c * d - a * f) / det, C / det, (b * g - a * h) / det, (a * e - b * d) / det];
};

// The map taking the corners of one quad to the corners of another (and everything inside along with them)
export function quadToQuad(from: Quad, to: Quad): Homography | undefined {
  const a = squareToQuad(from), b = squareToQuad(to), back = a && invert(a);
  return back && b ? multiply(b, back) : undefined;
}

// where a homography takes a point (undefined at or past the horizon)
export function mapPoint(m: Homography, [x, y]: Vec2): Vec2 | undefined {
  const w = m[6] * x + m[7] * y + m[8];
  if (!(w > 1e-9)) return undefined;
  return [(m[0] * x + m[1] * y + m[2]) / w, (m[3] * x + m[4] * y + m[5]) / w];
}

export interface DrawQuadOptions {
  source?: Rect;            // the part of the picture to draw, in its pixels. Default all of it
  pool?: SurfacePool;       // where the scratch surface comes from (one is made if none is given)
  tolerance?: number;       // how far, in device pixels, the drawing may stray from the exact map. Default 0.4
  shade?: number;           // darkens the picture by this much, 0 to 1 (for the side of something turned from the light). Default 0
  shadeColor?: string;      // what it is darkened towards. Default black
}

// Draws `picture` with its corners at `corners` (in the context's units, under its transform, clip, alpha and
// compositing). A quad that is folded or twisted, which no perspective could give, is filled by a plain bilinear
// stretch instead of failing, so an animation passing through one does not blink.
export function drawQuad(ctx: Context2D, picture: Drawable, corners: Quad, { source, pool, tolerance = 0.4, shade = 0, shadeColor = '#000' }: DrawQuadOptions = {}): void {
  const sx = source?.x ?? 0, sy = source?.y ?? 0, sw = source?.width ?? picture.width, sh = source?.height ?? picture.height;
  if (!(sw > 0 && sh > 0)) return;
  // (all the work is in device pixels, where the tolerance means something)
  const t = ctx.getTransform();
  const device = corners.map(([x, y]): Vec2 => [t.a * x + t.c * y + t.e, t.b * x + t.d * y + t.f]) as unknown as Quad;
  const xs = device.map(p => p[0]), ys = device.map(p => p[1]);
  if (xs.some(v => !Number.isFinite(v)) || ys.some(v => !Number.isFinite(v))) return;
  const left = Math.max(0, Math.floor(Math.min(...xs)) - 2), top = Math.max(0, Math.floor(Math.min(...ys)) - 2);
  const right = Math.min(ctx.canvas.width, Math.ceil(Math.max(...xs)) + 2), bottom = Math.min(ctx.canvas.height, Math.ceil(Math.max(...ys)) + 2);
  if (!(right > left && bottom > top)) return;

  // The triangles are drawn without antialiasing, so neighbours share their edge pixels exactly: no seam, and no
  // doubled line through a transparent part of the picture. They reach a pixel and a half past the picture's
  // edges, over a copy of it with its edge pixels repeated outwards, and the whole is then cut to the exact quad
  // with antialiasing, which gives the outside edge its smoothness.
  const span = (a: Vec2, b: Vec2) => Math.hypot(b[0] - a[0], b[1] - a[1]);
  const extendU = Math.min(0.1, 1.5 / Math.max(1e-3, Math.min(span(device[0], device[1]), span(device[3], device[2]))));
  const extendV = Math.min(0.1, 1.5 / Math.max(1e-3, Math.min(span(device[0], device[3]), span(device[1], device[2]))));
  const mx = Math.ceil(extendU * sw) + 2, my = Math.ceil(extendV * sh) + 2;
  const { columns, rows, points, flipped } = meshOf(device, Math.max(0.02, tolerance), extendU, extendV);
  const acquire = (w: number, h: number): Surface => (pool ? pool.acquire(w, h) : (() => { const canvas = createCanvas(w, h); return { canvas, ctx: canvas.getContext('2d'), width: canvas.width, height: canvas.height }; })());
  const padded = acquire(Math.ceil(sw) + mx * 2, Math.ceil(sh) + my * 2), p = padded.ctx;
  p.drawImage(picture, sx, sy, sw, sh, mx, my, sw, sh);
  // (the side edges, then the top and bottom with the corners, smeared outwards)
  p.drawImage(picture, sx, sy, 1, sh, 0, my, mx, sh);
  p.drawImage(picture, sx + sw - 1, sy, 1, sh, mx + sw, my, mx, sh);
  p.drawImage(padded.canvas, 0, my, padded.width, 1, 0, 0, padded.width, my);
  p.drawImage(padded.canvas, 0, my + sh - 1, padded.width, 1, 0, my + sh, padded.width, my);

  const width = right - left, height = bottom - top;
  const scratch = acquire(width, height), s = scratch.ctx;
  s.antialias = 'none';
  s.imageSmoothingEnabled = true;
  // one triangle: picture points (u, v), fractions of the source part, and where they land
  const triangle = (i0: number, i1: number, i2: number) => {
    const ax = points[i0 * 4] - left, ay = points[i0 * 4 + 1] - top, bx = points[i1 * 4] - left, by = points[i1 * 4 + 1] - top, cx = points[i2 * 4] - left, cy = points[i2 * 4 + 1] - top;
    const au = mx + points[i0 * 4 + 2] * sw, av = my + points[i0 * 4 + 3] * sh;
    const bu = mx + points[i1 * 4 + 2] * sw, bv = my + points[i1 * 4 + 3] * sh;
    const cu = mx + points[i2 * 4 + 2] * sw, cv = my + points[i2 * 4 + 3] * sh;
    // the affine map with (au, av) → (ax, ay) and so on: D · S⁻¹
    const s11 = bu - au, s12 = cu - au, s21 = bv - av, s22 = cv - av, det = s11 * s22 - s12 * s21;
    if (Math.abs(det) < 1e-12) return;
    const d11 = bx - ax, d12 = cx - ax, d21 = by - ay, d22 = cy - ay;
    const a = (d11 * s22 - d12 * s21) / det, c = (d12 * s11 - d11 * s12) / det;
    const b = (d21 * s22 - d22 * s21) / det, d = (d22 * s11 - d21 * s12) / det;
    s.save();
    s.beginPath();
    s.moveTo(ax, ay);
    s.lineTo(bx, by);
    s.lineTo(cx, cy);
    s.closePath();
    s.clip();
    s.setTransform(a, b, c, d, ax - (a * au + c * av), ay - (b * au + d * av));
    // (bilinear; with mipmaps where this part is drawn under about half size, which would otherwise shimmer)
    s.imageSmoothingQuality = Math.abs(a * d - b * c) < 0.3 ? 'medium' : 'low';
    // (only the cell's part of the picture, with room for the filter, so each draw reads little)
    const x0 = Math.max(0, Math.floor(Math.min(au, bu, cu)) - 2), y0 = Math.max(0, Math.floor(Math.min(av, bv, cv)) - 2);
    const x1 = Math.min(padded.width, Math.ceil(Math.max(au, bu, cu)) + 2), y1 = Math.min(padded.height, Math.ceil(Math.max(av, bv, cv)) + 2);
    if (x1 > x0 && y1 > y0) s.drawImage(padded.canvas, x0, y0, x1 - x0, y1 - y0, x0, y0, x1 - x0, y1 - y0);
    s.restore();
  };
  const at = (column: number, row: number) => row * (columns + 1) + column;
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      if (flipped[row * columns + column]) {
        triangle(at(column, row), at(column + 1, row), at(column, row + 1));
        triangle(at(column + 1, row), at(column + 1, row + 1), at(column, row + 1));
      } else {
        triangle(at(column, row), at(column + 1, row), at(column + 1, row + 1));
        triangle(at(column, row), at(column + 1, row + 1), at(column, row + 1));
      }
    }
  }
  if (shade > 0) {
    s.globalCompositeOperation = 'source-atop';
    s.globalAlpha = Math.min(1, shade);
    s.fillStyle = shadeColor;
    s.fillRect(0, 0, width, height);
  }

  ctx.save();
  const smooth = ctx.antialias;
  ctx.antialias = 'default';
  ctx.resetTransform();
  ctx.beginPath();
  ctx.moveTo(device[0][0], device[0][1]);
  for (let i = 1; i < 4; i++) ctx.lineTo(device[i][0], device[i][1]);
  ctx.closePath();
  ctx.clip('nonzero');
  ctx.drawImage(scratch.canvas, 0, 0, width, height, left, top, width, height);
  ctx.antialias = smooth;
  ctx.restore();
  if (pool) { pool.release(scratch); pool.release(padded); }
}

// The grid the picture is cut along: x, y (device pixels), u, v (fractions of the picture) for each point, row by
// row, over the picture and `extendU`, `extendV` beyond its edges; and for each cell, which diagonal splits it.
function meshOf(quad: Quad, tolerance: number, extendU = 0, extendV = 0): { columns: number; rows: number; points: Float64Array; flipped: Uint8Array } {
  const m = squareToQuad(quad);
  const u0 = -extendU, u1 = 1 + extendU, v0 = -extendV, v1 = 1 + extendV;
  // (a homography is positive at all four corners exactly when the quad is convex and untwisted)
  const projective = !!m && [[u0, v0], [u1, v0], [u1, v1], [u0, v1]].every(([u, v]) => m[6] * u + m[7] * v + m[8] > 1e-6);
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = quad;
  let px = 0, py = 0;
  const place = (u: number, v: number) => {
    if (projective) {
      const w = m![6] * u + m![7] * v + m![8];
      px = (m![0] * u + m![1] * v + m![2]) / w;
      py = (m![3] * u + m![4] * v + m![5]) / w;
    } else {
      px = (x0 * (1 - u) + x1 * u) * (1 - v) + (x3 * (1 - u) + x2 * u) * v;
      py = (y0 * (1 - u) + y1 * u) * (1 - v) + (y3 * (1 - u) + y2 * u) * v;
    }
  };
  // how far the true map's point at the middle of a segment lies from the straight line's midpoint
  const error = (au: number, av: number, bu: number, bv: number) => {
    place(au, av); const ax = px, ay = py;
    place(bu, bv); const bx = px, by = py;
    place((au + bu) / 2, (av + bv) / 2);
    return Math.hypot(px - (ax + bx) / 2, py - (ay + by) / 2);
  };
  // Where to cut one way: steps as long as the tolerance allows along both edges, found by halving (the error
  // grows with the square of a step, so the cuts crowd together where the picture recedes).
  const cuts = (from: number, to: number, bend: (a: number, b: number) => number): number[] => {
    const list = [from];
    while (list[list.length - 1] < to - 1e-9 && list.length < 96) {
      const start = list[list.length - 1];
      let step = to - start;
      while (step > 1e-4 && bend(start, start + step) > tolerance) step /= 1.5;
      list.push(Math.min(to, start + step));
    }
    list[list.length - 1] = to;
    return list;
  };
  let us = cuts(u0, u1, (a, b) => Math.max(error(a, v0, b, v0), error(a, v1, b, v1), error(a, (v0 + v1) / 2, b, (v0 + v1) / 2)));
  let vs = cuts(v0, v1, (a, b) => Math.max(error(u0, a, u0, b), error(u1, a, u1, b), error((u0 + u1) / 2, a, (u0 + u1) / 2, b)));
  // Each cell is split along whichever diagonal bends less; where even that is too far, its column and row are
  // halved and the cells looked at again.
  let flipped = new Uint8Array(0);
  for (let pass = 0; pass < 6; pass++) {
    flipped = new Uint8Array((us.length - 1) * (vs.length - 1));
    const splitColumns = new Set<number>(), splitRows = new Set<number>();
    for (let r = 0; r < vs.length - 1; r++) {
      for (let c = 0; c < us.length - 1; c++) {
        const down = error(us[c], vs[r], us[c + 1], vs[r + 1]), up = error(us[c + 1], vs[r], us[c], vs[r + 1]);
        flipped[r * (us.length - 1) + c] = up < down ? 1 : 0;
        if (Math.min(up, down) > tolerance) {
          // (halving the cell's longer side on screen shortens its diagonal the most)
          place(us[c], vs[r]); const ax = px, ay = py;
          place(us[c + 1], vs[r + 1]); const bx = px, by = py;
          place(us[c + 1], vs[r]); const cx = px, cy = py;
          if (Math.hypot(cx - ax, cy - ay) >= Math.hypot(bx - cx, by - cy)) splitColumns.add(c); else splitRows.add(r);
        }
      }
    }
    if ((!splitColumns.size && !splitRows.size) || us.length + vs.length > 200) break;
    const halve = (list: number[], which: Set<number>) => list.flatMap((value, i) => (which.has(i) ? [value, (value + list[i + 1]) / 2] : [value]));
    us = halve(us, splitColumns); vs = halve(vs, splitRows);
  }
  const columns = us.length - 1, rows = vs.length - 1;
  const points = new Float64Array((columns + 1) * (rows + 1) * 4);
  for (let r = 0; r <= rows; r++) {
    for (let c = 0; c <= columns; c++) {
      const index = (r * (columns + 1) + c) * 4;
      place(us[c], vs[r]);
      points[index] = px; points[index + 1] = py; points[index + 2] = us[c]; points[index + 3] = vs[r];
    }
  }
  return { columns, rows, points, flipped };
}

// ---- a little 3D --------------------------------------------------------------------------------------------------
// Space here is the picture's: x to the right, y down, z away from the viewer, in units. The camera looks along z
// from `distance` in front of the picture's plane, at `center` (CSS's perspective and perspective-origin).

// where a point in space lands on the picture's plane (undefined if it is level with the camera or behind it)
export function projectPoint([x, y, z]: Vec3, distance: number, center: Vec2 = [0, 0]): Vec2 | undefined {
  const depth = distance + z;
  if (!(depth > distance * 1e-3)) return undefined;
  const k = distance / depth;
  return [center[0] + (x - center[0]) * k, center[1] + (y - center[1]) * k];
}

// A point turned about `about`: first `rotateY` degrees about the vertical axis (positive takes the right side
// away from the viewer), then `rotateX` about the horizontal one (positive takes the top away), then `rotateZ`
// in the picture's plane (clockwise). The same senses as CSS's rotateY, rotateX and rotate.
export function rotatePoint([x, y, z]: Vec3, { rotateX = 0, rotateY = 0, rotateZ = 0 }: { rotateX?: number; rotateY?: number; rotateZ?: number }, about: Vec3 = [0, 0, 0]): Vec3 {
  let px = x - about[0], py = y - about[1], pz = z - about[2];
  if (rotateY) {
    const a = (rotateY * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
    [px, pz] = [px * c - pz * s, px * s + pz * c];
  }
  if (rotateX) {
    const a = (rotateX * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
    [py, pz] = [py * c + pz * s, -py * s + pz * c];
  }
  if (rotateZ) {
    const a = (rotateZ * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
    [px, py] = [px * c - py * s, px * s + py * c];
  }
  return [px + about[0], py + about[1], pz + about[2]];
}

export interface TurnOptions {
  rotateX?: number;      // degrees about the horizontal axis through `origin`; positive takes the top away
  rotateY?: number;      // …about the vertical axis; positive takes the right side away
  rotateZ?: number;      // …in the plane, clockwise, after the other two
  distance?: number;     // the camera's distance from the picture, units. Default twice the longer side
  origin?: Vec2;         // the point turned about, as fractions of the box. Default the middle
  center?: Vec2;         // where the camera looks, as fractions of the box. Default the middle
  depth?: number;        // how far the box is moved away from the camera before it is seen, units. Default 0
}

// The corners of a box of `size` (with its top left at the origin) turned in space and seen by the camera, and
// which way it faces: `facing` is the cosine of the angle between the box's front and the camera's line of sight
// (1 face on, 0 edge on, below 0 turned away). `corners` is undefined if part of the box is behind the camera.
export function turnCorners(size: Size, { rotateX = 0, rotateY = 0, rotateZ = 0, distance, origin = [0.5, 0.5], center = [0.5, 0.5], depth = 0 }: TurnOptions = {}): { corners: Quad | undefined; facing: number } {
  const { width: w, height: h } = size, d = distance ?? 2 * Math.max(w, h);
  const about: Vec3 = [origin[0] * w, origin[1] * h, 0], eye: Vec2 = [center[0] * w, center[1] * h];
  const turn = { rotateX, rotateY, rotateZ };
  const projected = ([[0, 0], [w, 0], [w, h], [0, h]] as const).map(([x, y]) => {
    const [px, py, pz] = rotatePoint([x, y, 0], turn, about);
    return projectPoint([px, py, pz + depth], d, eye);
  });
  const normal = rotatePoint([0, 0, -1], turn);
  return { corners: projected.every(Boolean) ? (projected as unknown as Quad) : undefined, facing: -normal[2] };
}

// The signed area of a quad: positive when its corners run clockwise on screen, as a picture seen from the front's do
export function quadArea(quad: Quad): number {
  let sum = 0;
  for (let i = 0; i < 4; i++) { const [x0, y0] = quad[i], [x1, y1] = quad[(i + 1) % 4]; sum += x0 * y1 - x1 * y0; }
  return sum / 2;
}
