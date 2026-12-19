// Closing ident for the cinematic crawl. The silver cube occupies one cell in a fixed isometric lattice.
//
// Time zero is the downbeat. Before it the lattice gathers from the edges of the frame toward the cube while a
// reflection crosses the type and the metal; on it the cube glints and lets a wave go through the grid; after it
// the cells the wave passes light as small cubes of their own, and the last light falls away at the frame's edges.
import { readFileSync } from 'node:fs';
import { paint, Path2D, type Context2D } from '@tensorworks-net/tenvideo';

const logo = readFileSync(new URL('../assets/tensorworks-dark.svg', import.meta.url), 'utf8');
const paths = [...logo.matchAll(/<path [^>]*\bd="([^"]+)"/g)].map(match => new Path2D(match[1]));
const [top, left, right, wordmark] = paths;
const smooth = (start: number, end: number, time: number) => {
  const t = Math.max(0, Math.min(1, (time - start) / (end - start)));
  return t * t * (3 - 2 * t);
};
const bell = (offset: number, width: number) => Math.exp(-0.5 * (offset / width) ** 2);
// The same number every time for the same cell: what varies from one cell to the next
const scatter = (a: number, b: number) => {
  const value = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return value - Math.floor(value);
};

// The mark spans x = 2.47…21.53 in the media kit's 24-unit square. Measure the
// lattice from that silhouette so its centerlines run through the gaps between faces.
const scale = 85 / 10.785;
const halfWidth = 9.53 * scale;
const edge = halfWidth / Math.cos(Math.PI / 6);
const SPEED = 1056;                    // the wave's, in pixels a second
const CENTER: [number, number] = [400, 89];

// A cell is one cube of the lattice: its near corner, then its outline clockwise from the top
type Point = [number, number];
interface Cell { corners: Point[]; distance: number; seed: number; star: number }
const cells: Cell[] = [];
for (let row = -5; row <= 6; row++) {
  for (let column = -8; column <= 8; column++) {
    const x = (2 * column + row % 2) * halfWidth, y = 1.5 * row * edge;
    cells.push({
      corners: [[x, y], [x, y - edge], [x + halfWidth, y - edge / 2], [x + halfWidth, y + edge / 2], [x, y + edge], [x - halfWidth, y + edge / 2], [x - halfWidth, y - edge / 2]],
      distance: Math.hypot(x, y), seed: scatter(column, row), star: scatter(row + 31.7, column - 17.3)
    });
  }
}
const hexagon = (radius: number) => {
  const ring = new Path2D();
  for (let i = 0; i < 6; i++) ring.lineTo(radius * Math.sin(i * Math.PI / 3), -radius * Math.cos(i * Math.PI / 3));
  ring.closePath();
  return ring;
};
const center = hexagon(edge);
center.moveTo(-halfWidth, -edge / 2);
center.lineTo(0, 0);
center.lineTo(halfWidth, -edge / 2);
center.moveTo(0, 0);
center.lineTo(0, edge);

// Elliptical falloff for the reflected light and the small highlights at junctions.
function glow(ctx: Context2D, x: number, y: number, w: number, h: number, opacity: number) {
  if (opacity < 0.003) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(w, h);
  ctx.globalAlpha *= opacity;
  const falloff = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  falloff.addColorStop(0, '#fff');
  falloff.addColorStop(0.3, 'rgba(227,236,246,0.42)');
  falloff.addColorStop(1, 'rgba(195,208,222,0)');
  ctx.fillStyle = falloff;
  ctx.fillRect(-1, -1, 2, 2);
  ctx.restore();
}

function quad(ctx: Context2D, a: Point, b: Point, c: Point, d: Point, from: Point, to: Point, near: number, far: number) {
  const shade = ctx.createLinearGradient(from[0], from[1], to[0], to[1]);
  shade.addColorStop(0, `rgba(236,242,249,${near})`);
  shade.addColorStop(1, `rgba(214,225,238,${far})`);
  ctx.fillStyle = shade;
  ctx.beginPath();
  ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.lineTo(c[0], c[1]); ctx.lineTo(d[0], d[1]);
  ctx.closePath();
  ctx.fill();
}

function lattice(ctx: Context2D, time: number) {
  // Let the center go dark first so the last light falls away at the edges of the frame.
  const opacity = 1 - smooth(0.88, 1.65, time);
  if (time <= -1.3 || !opacity) return;
  ctx.save();
  ctx.translate(...CENTER);
  const alpha = ctx.globalAlpha * opacity;
  const front = edge + time * SPEED;
  const pulseAt = (distance: number, width: number) => bell(distance - front, width);
  const falloff = (distance: number) => 1 - 0.68 * smooth(170, 1230, distance);

  // Before the downbeat the lines are let in from the corners of the frame inward, faster as they near the cube,
  // with a little more light where they have just arrived.
  const arrival = Math.max(0, Math.min(1, (time + 1.3) / 1.22));
  const gather = 1320 - 1580 * arrival ** 1.7, tip = smooth(0, 0.15, arrival) * (1 - smooth(0.8, 1, arrival));
  const shown = (distance: number) => smooth(gather - 60, gather + 240, distance);
  // …and a second, smaller wave follows the first
  const echo = edge + (time - 0.3) * SPEED * 0.9, echoes = smooth(0.2, 0.42, time);

  const wave = ctx.createRadialGradient(0, 0, 0, 0, 0, 1200);
  const bevel = ctx.createRadialGradient(0, 0, 0, 0, 0, 1200);
  for (let i = 0; i <= 120; i++) {
    const distance = 10 * i, light = falloff(distance);
    const tail = smooth(60, 680, front - distance);
    const strength = (0.18 * shown(distance) * (1 - 0.76 * tail) + 0.28 * pulseAt(distance, 144) + 0.1 * tip * bell(distance - gather - 30, 64) + 0.085 * echoes * bell(distance - echo, 84)) * light;
    // The light is a little cooler ahead of the crest than behind it, as through glass
    const lead = Math.max(-1, Math.min(1, (distance - front) / 110)) * pulseAt(distance, 230);
    const [r, g, b] = lead > 0 ? [240 - 34 * lead, 245 - 8 * lead, 252] : [240 - 14 * lead, 245 + 2 * lead, 250 + 34 * lead];
    wave.addColorStop(i / 120, `rgba(${Math.round(r)},${Math.round(g)},${Math.round(b)},${Math.min(1, strength)})`);
    bevel.addColorStop(i / 120, `rgba(255,255,255,${0.18 * pulseAt(distance, 58) * light})`);
  }

  // The crest moves the grid as it passes: each corner is pushed out and up a few pixels, and settles.
  const warp = ([x, y]: Point): Point => {
    const distance = Math.hypot(x, y);
    const push = 8 * pulseAt(distance - 24, 112) * smooth(edge, 3.2 * edge, distance) * (1 - 0.5 * smooth(300, 1200, distance));
    return push < 0.02 ? [x, y] : [x + (x / distance) * push * 0.6, y + (y / distance) * push * 0.6 - push * 0.5];
  };

  ctx.globalAlpha = alpha;
  glow(ctx, 0, -12, 590, 345, 0.042 * smooth(-1.22, -0.06, time) * (1 - smooth(0.05, 0.84, time)));
  glow(ctx, 0, -edge / 2, 315, 35, 0.05 * pulseAt(edge, 156));

  // Each tile owns its three interior edges and half its perimeter. Drawing
  // shared edges just once keeps the line weight uniform across the frame.
  const grid = new Path2D(), ridges = new Path2D();
  for (const cell of cells) {
    const [near, up, upRight, downRight, down, downLeft, upLeft] = cell.corners.map(warp);
    grid.moveTo(...upLeft); grid.lineTo(...up); grid.lineTo(...upRight); grid.lineTo(...downRight);
    grid.moveTo(...upLeft); grid.lineTo(...near); grid.lineTo(...upRight);
    grid.moveTo(...near); grid.lineTo(...down);
    // The two upward-facing bevels catch the moving light at a grazing angle.
    ridges.moveTo(...upLeft); ridges.lineTo(...up); ridges.lineTo(...upRight);

    // The faces of a cell take the light together, a moment after its lines and each cell by its own amount:
    // the top most, the right side less, the left least, as on the cube. A few flare for an instant.
    const light = falloff(cell.distance), late = cell.distance + 46 + 44 * (cell.seed - 0.5);
    const rest = 0.026 * shown(cell.distance) * (1 - 0.76 * smooth(60, 680, front - cell.distance));
    const flare = cell.star > 0.9 ? 0.85 * pulseAt(late - 30, 46) : 0;
    const lit = ((0.72 + 0.56 * cell.seed) * pulseAt(late, 118) + flare + 0.3 * echoes * bell(late - echo, 84)) * light;
    const level = rest * light + 0.1 * lit;
    if (level < 0.002) continue;
    quad(ctx, near, upLeft, up, upRight, near, up, level, level * 0.62);
    if (lit < 0.02) continue;
    quad(ctx, upRight, downRight, down, near, upRight, down, 0.062 * lit, 0.016 * lit);
    quad(ctx, upLeft, near, down, downLeft, upLeft, down, 0.03 * lit, 0.006 * lit);
  }
  ctx.lineJoin = ctx.lineCap = 'round';
  ctx.lineWidth = 1.3;
  ctx.strokeStyle = wave;
  ctx.stroke(grid);
  ctx.lineWidth = 0.85;
  ctx.strokeStyle = bevel;
  ctx.stroke(ridges);

  // The junctions the crest is crossing shine, and here and there one glints
  ctx.fillStyle = '#fff';
  for (const cell of cells) {
    const light = pulseAt(cell.distance + 28, 98) * falloff(cell.distance);
    if (light < 0.03) continue;
    const [x, y] = warp(cell.corners[0]);
    ctx.globalAlpha = alpha * light;
    glow(ctx, x, y, 15, 10, 0.065);
    if (cell.star < 0.2 && cell.distance > edge) {
      const glint = pulseAt(cell.distance + 6, 52) * falloff(cell.distance);
      ctx.globalAlpha = alpha * glint;
      glow(ctx, x, y, 30, 0.9, 0.75);
      glow(ctx, x, y, 0.9, 15, 0.5);
      ctx.globalAlpha = alpha * light;
    }
    ctx.globalAlpha *= 0.38;
    ctx.beginPath();
    ctx.arc(x, y, 1.45, 0, 2 * Math.PI);
    ctx.fill();
  }

  // The cube's outline leaves with the crest, and is gone in a third of a second
  const ring = smooth(-0.03, 0.03, time) * (1 - smooth(0.03, 0.34, time));
  if (ring > 0) {
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 1.6 - 0.8 * smooth(0, 0.34, time);
    ctx.globalAlpha = alpha * 0.46 * ring;
    ctx.stroke(hexagon(front));
  }
  ctx.strokeStyle = wave;
  ctx.lineWidth = 1.35;
  ctx.globalAlpha = alpha * 0.32 * smooth(-0.22, 0.22, time) * (1 - smooth(0.24, 0.72, time));
  ctx.stroke(center);

  // Ease the grid in behind the type as the letters disappear.
  ctx.globalAlpha = alpha * (1 - smooth(-0.3, 0.1, time));
  ctx.translate(0, 182);
  ctx.scale(2.8, 1);
  const shade = ctx.createRadialGradient(0, 0, 0, 0, 0, 157);
  shade.addColorStop(0, 'rgba(0,0,0,0.98)');
  shade.addColorStop(0.53, 'rgba(0,0,0,0.83)');
  shade.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = shade;
  ctx.fillRect(-157, -157, 314, 314);
  ctx.restore();
}

function cube(ctx: Context2D, time: number) {
  if (time >= 0.62) return;
  ctx.save();
  const alpha = ctx.globalAlpha;
  ctx.translate(...CENTER);
  ctx.scale(scale, scale);
  ctx.translate(-12, -11.785);
  // A wide reflection crosses the solid faces, with a narrow silver leading edge.
  const x = -15 + 48 * smooth(-1.03, 0.4, time);
  const sheen = ctx.createLinearGradient(x - 7, 8, x + 6, 13);
  for (const [offset, opacity] of [[0, 0], [0.38, 0.09], [0.64, 0.21], [0.71, 0.34], [0.82, 0.12], [1, 0]]) {
    sheen.addColorStop(offset, `rgba(255,255,255,${opacity})`);
  }
  // On the downbeat the metal flashes; then each face draws back from the lines between them as it goes,
  // which leaves the cell of the lattice it stood in.
  const flash = smooth(-0.1, 0, time) * (1 - smooth(0, 0.36, time));
  for (const [face, dark, bright, delay, cx, cy] of [
    [top, '#b1b1b1', '#ffffff', 0, 12, 6.07], [left, '#525252', '#ababab', 0.055, 6.86, 14.97], [right, '#939393', '#e3e3e3', 0.11, 17.14, 14.97]
  ] as const) {
    const silver = ctx.createLinearGradient(3, 4, 20, 19);
    silver.addColorStop(0, bright);
    silver.addColorStop(0.62, dark);
    silver.addColorStop(1, bright);
    const left = 1 - smooth(-0.06 + delay, 0.5 + delay, time), size = 1 - 0.13 * smooth(-0.02 + delay, 0.5 + delay, time);
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(size, size);
    ctx.translate(-cx, -cy);
    ctx.globalAlpha = alpha * left;
    ctx.fillStyle = silver;
    ctx.fill(face);
    ctx.fillStyle = sheen;
    ctx.fill(face);
    // Keep the highlight on the metal as it passes from one facet to the next.
    ctx.lineWidth = 0.24;
    ctx.strokeStyle = sheen;
    ctx.stroke(face);
    ctx.globalAlpha = alpha * left * 0.34 * flash;
    ctx.fillStyle = '#fff';
    ctx.fill(face);
    ctx.restore();
  }
  ctx.restore();
}

// Where the three faces meet, a point of light with a long thin streak through it, as a lens draws one
function glint(ctx: Context2D, time: number) {
  const level = smooth(-0.11, 0, time) * (1 - smooth(0.01, 0.44, time));
  if (!level) return;
  ctx.save();
  ctx.translate(...CENTER);
  glow(ctx, 0, 0, 150 + 190 * level, 1.5, 0.9 * level);
  glow(ctx, 0, 0, 1.2, 12 + 40 * level, 0.5 * level);
  glow(ctx, 0, 0, 36, 36, 0.55 * level);
  glow(ctx, 0, 0, 150, 120, 0.07 * level);
  ctx.restore();
}

export const labsLogo = (font: string, downbeat: () => number) => paint((ctx, frame) => {
  const time = frame.time - downbeat();
  // The camera moves in a little, the whole way through
  const zoom = 1 + 0.04 * smooth(-1.3, 1.7, time);
  ctx.translate(...CENTER);
  ctx.scale(zoom, zoom);
  ctx.translate(-CENTER[0], -CENTER[1]);
  const alpha = ctx.globalAlpha;
  lattice(ctx, time);
  ctx.textAlign = 'center';
  ctx.globalAlpha = alpha * (1 - smooth(-0.82, -0.28, time));
  ctx.fillStyle = '#ababab';
  ctx.font = `300 18px ${font}`;
  ctx.fillText('© MMXXVI Tensorworks Labs. All rights reserved.', 400, 412);
  // LABS opens out as it goes
  const spacing = 18 + 11 * smooth(-0.7, -0.06, time);
  ctx.globalAlpha = alpha * (1 - smooth(-0.68, -0.08, time));
  ctx.fillStyle = '#ddd';
  ctx.font = `400 36px ${font}`;
  ctx.letterSpacing = `${spacing}px`;
  ctx.fillText('LABS', 400 + spacing / 2, 334);
  // …and the name is taken away from the left by the reflection that goes on to cross the cube
  const wipe = smooth(-0.8, -0.06, time), at = -60 + 900 * wipe;
  if (wipe < 1) {
    glow(ctx, 400 + 0.72 * (at - 90 - 324.1), 250, 110, 44, 0.085 * 4 * wipe * (1 - wipe));
    ctx.save();
    ctx.globalAlpha = alpha * (1 - 0.45 * smooth(-0.6, -0.1, time));
    ctx.translate(400, 272);
    ctx.scale(0.72, 0.72);
    ctx.translate(-324.1, 0);
    const taken = ctx.createLinearGradient(at - 170, -66, at, -2);
    taken.addColorStop(0, 'rgba(255,255,255,0)');
    taken.addColorStop(1, '#fff');
    ctx.fillStyle = taken;
    ctx.fill(wordmark);
    ctx.restore();
  }
  ctx.globalAlpha = alpha;
  cube(ctx, time);
  glint(ctx, time);
}, { size: [800, 420], name: 'Tensorworks Labs' });
