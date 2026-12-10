import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  chromaKey, composition, cornerPin, createCanvas, createRenderer, curves, curveTable, directionalBlur, drawQuad, dropShadow, duotone, exposure, TenvideoError,
  glow, gradientMap, grain, layer, longShadow, lut, mapPoint, mirror, paint, parseCube, pixelate, posterize, rect, reflection, scanlines, shadowsHighlights,
  sharpen, silentLogger, solid, squareToQuad, stroke, threshold, tile, tilt, vibrance, vignette, whiteBalance, zoomBlur, ellipse, SurfacePool,
  type Effect, type Quad, type RendererOptions, type Source
} from '../src/index.ts';
import { near, pixel, pixels, type Pixel } from './helpers.ts';

const size = [100, 100] as const;

// the whole frame, for checks over many pixels
async function frameOf(source: Source, time = 0, options: RendererOptions = {}): Promise<{ data: Uint8ClampedArray; width: number; height: number; at: (x: number, y: number) => Pixel }> {
  const renderer = await createRenderer(source, { log: silentLogger, ...options });
  try {
    const surface = await renderer.frame(Math.round(time * renderer.fps));
    const { data, width, height } = surface.ctx.getImageData(0, 0, surface.width, surface.height);
    return { data, width, height, at: (x, y) => [...data.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)] as Pixel };
  } finally {
    await renderer.close();
  }
}

// one colour, whole, under some effects
const flat = (color: string, effects: Effect[]) => composition({ size, duration: 1, layers: [layer(solid(color), { effects })] });
const colorOf = async (color: string, effects: Effect[]) => pixel(flat(color, effects), 0, 50, 50);

// ---- perspective ----

test('drawQuad lands every point of the picture where the projective map says, with no seams', () => {
  const picture = createCanvas(400, 300), p = picture.getContext('2d');
  p.fillStyle = '#fff'; p.fillRect(0, 0, 400, 300);
  p.fillStyle = '#f00'; p.fillRect(99, 224, 2, 2);                         // a dot at a quarter across, three quarters down
  const canvas = createCanvas(600, 500), ctx = canvas.getContext('2d');
  ctx.fillStyle = '#0f0'; ctx.fillRect(0, 0, 600, 500);
  const quad: Quad = [[60, 40], [540, 110], [500, 420], [100, 470]];
  drawQuad(ctx, picture, quad, { pool: new SurfacePool() });
  const { data } = ctx.getImageData(0, 0, 600, 500), map = squareToQuad(quad)!;
  let background = 0;
  for (let i = 0; i < 20000; i++) {
    const u = 0.01 + 0.98 * ((i * 0.61803) % 1), v = 0.01 + 0.98 * ((i * 0.41421 + 0.3) % 1);
    if (Math.abs(u - 0.25) < 0.03 && Math.abs(v - 0.75) < 0.03) continue;
    const [x, y] = mapPoint(map, [u, v])!, k = (Math.floor(y) * 600 + Math.floor(x)) * 4;
    if (data[k] < 254 || data[k + 1] < 254 || data[k + 2] < 254) background++;
  }
  assert.equal(background, 0, 'no background shows through anywhere inside the quad');
  const [dx, dy] = mapPoint(map, [100 / 400, 225 / 300])!;
  let found = [0, 0, 0];
  for (let y = Math.floor(dy) - 4; y <= dy + 4; y++) for (let x = Math.floor(dx) - 4; x <= dx + 4; x++) { const red = 255 - data[(y * 600 + x) * 4 + 1]; if (red > found[0]) found = [red, x + 0.5, y + 0.5]; }
  assert.ok(found[0] > 150 && Math.hypot(found[1] - dx, found[2] - dy) < 1.2, `the dot is where the map puts it (${dx.toFixed(1)}, ${dy.toFixed(1)}), found ${found}`);
  near([...data.subarray((10 * 600 + 10) * 4, (10 * 600 + 10) * 4 + 4)] as Pixel, [0, 255, 0, 255], 0, 'outside the quad is untouched');
});

test('drawQuad keeps a half-transparent picture evenly half transparent (no doubled lines between the triangles)', () => {
  const picture = createCanvas(300, 200), p = picture.getContext('2d');
  p.fillStyle = 'rgba(255, 255, 255, 0.5)'; p.fillRect(0, 0, 300, 200);
  const canvas = createCanvas(400, 400), ctx = canvas.getContext('2d');
  const quad: Quad = [[20, 20], [380, 90], [350, 300], [40, 380]];
  drawQuad(ctx, picture, quad);
  const { data } = ctx.getImageData(0, 0, 400, 400), map = squareToQuad(quad)!;
  let uneven = 0;
  for (let i = 0; i < 10000; i++) {
    const [x, y] = mapPoint(map, [0.02 + 0.96 * ((i * 0.618) % 1), 0.02 + 0.96 * ((i * 0.382 + 0.1) % 1)])!;
    if (Math.abs(data[(Math.floor(y) * 400 + Math.floor(x)) * 4 + 3] - 128) > 1) uneven++;
  }
  assert.equal(uneven, 0);
});

test('cornerPin puts the layer\'s corners on the points, in perspective and seamless', async () => {
  const pins = { topLeft: [10, 8], topRight: [92, 20], bottomRight: [85, 90], bottomLeft: [5, 70] } as const;
  const card = composition({ size, layers: [solid('#fff'), layer(rect({ size: [4, 4], fill: '#f00' }), { position: [75, 25] })] });
  const comp = composition({ size: [100, 100], duration: 1, background: '#0f0', layers: [layer(card, { effects: [cornerPin(pins)] })] });
  const { at } = await frameOf(comp, 0, { scale: 3 });
  const quad: Quad = [pins.topLeft, pins.topRight, pins.bottomRight, pins.bottomLeft], map = squareToQuad(quad)!;
  let background = 0;
  for (let i = 0; i < 4000; i++) {
    const u = 0.02 + 0.96 * ((i * 0.618) % 1), v = 0.02 + 0.96 * ((i * 0.382 + 0.1) % 1);
    if (Math.abs(u - 0.75) < 0.06 && Math.abs(v - 0.25) < 0.06) continue;
    const [x, y] = mapPoint(map, [u, v])!, [r, g, b] = at(Math.floor(x * 3), Math.floor(y * 3));
    if (r < 250 || b < 250 || g < 250) background++;
  }
  assert.equal(background, 0, 'only the card inside the pinned quad');
  const [rx, ry] = mapPoint(map, [0.75, 0.25])!;
  near(at(Math.floor(rx * 3), Math.floor(ry * 3)), [255, 0, 0, 255], 40, 'the red mark goes with the map');
  near(at(3 * 50, 3 * 2), [0, 255, 0, 255], 0, 'above the top edge is the background');
  near(at(3 * 96, 3 * 50), [0, 255, 0, 255], 0, 'right of the right edge too');
});

test('cornerPin\'s points can lie outside the box: the layer gets the room it needs', async () => {
  const comp = composition({ size: [200, 200], duration: 1, layers: [layer(rect({ size: [100, 100], fill: '#fff' }), { effects: [cornerPin({ topLeft: [-40, -40], bottomRight: [140, 140] })] })] });
  near(await pixel(comp, 0, 15, 15), [255, 255, 255, 255], 2, 'pulled out past the top left');
});

test('tilt turns the layer in perspective: the side going away gets shorter', async () => {
  const comp = composition({ size: [200, 200], duration: 1, layers: [layer(rect({ size: [100, 100], fill: '#fff' }), { effects: [tilt({ rotateY: 45, distance: 300 })] })] });
  const { at } = await frameOf(comp);
  const heightAt = (x: number) => { let n = 0; for (let y = 0; y < 200; y++) if (at(x, y)[3] > 128) n++; return n; };
  assert.ok(heightAt(70) > heightAt(125) + 10, `the near left side is taller (${heightAt(70)}) than the far right (${heightAt(125)})`);
  assert.equal(heightAt(145), 0, 'and narrower than it was: turned 45°, it does not reach its old right edge');
});

// ---- colour ----

test('exposure works in light: one stop doubles it', async () => {
  // (sRGB 128 is 0.216 in light; doubled, 0.432, which is sRGB 175)
  near(await colorOf('#808080', [exposure(1)]), [175, 175, 175, 255], 2);
  near(await colorOf('#808080', [exposure(-1)]), [94, 94, 94, 255], 2);
  near(await colorOf('#808080', [exposure(0)]), [128, 128, 128, 255], 1);
});

test('colour effects grade a half-transparent pixel by its colour and keep its alpha', async () => {
  near(await colorOf('rgba(128, 128, 128, 0.5)', [exposure(1)]), [175, 175, 175, 128], 3);
});

test('vibrance lifts muted colours more than vivid ones, and leaves grey alone', async () => {
  near(await colorOf('#808080', [vibrance(1)]), [128, 128, 128, 255], 1);
  const muted = await colorOf('#8c7a70', [vibrance(1)]), vivid = await colorOf('#ff0000', [vibrance(1)]);
  assert.ok(muted[0] - muted[2] > 0x8c - 0x70 + 10, `a muted colour gets more saturated: ${muted}`);
  near(vivid, [255, 0, 0, 255], 2, 'a saturated one cannot go further');
});

test('whiteBalance warms and cools, keeping grey as bright', async () => {
  const warm = await colorOf('#808080', [whiteBalance({ temperature: 0.5 })]), cool = await colorOf('#808080', [whiteBalance({ temperature: -0.5 })]);
  assert.ok(warm[0] > warm[2] + 20 && cool[2] > cool[0] + 20, `warm ${warm}, cool ${cool}`);
  const tinted = await colorOf('#808080', [whiteBalance({ tint: 0.5 })]);
  assert.ok(tinted[1] < tinted[0] - 8, `tint towards magenta takes green away: ${tinted}`);
  assert.ok(Math.abs(0.2126 * warm[0] + 0.7152 * warm[1] + 0.0722 * warm[2] - 128) < 12, 'about as bright');
});

test('curveTable is smooth, passes through its points and never overshoots', () => {
  const points = [[0, 0], [0.2, 0.1], [0.25, 0.8], [0.6, 0.85], [1, 1]] as const;
  const t = curveTable(points);
  for (const [x, y] of points) assert.ok(Math.abs(t[Math.round(x * 255)] - y * 255) <= 2, `passes through ${x}, ${y}`);
  for (let v = 1; v < 256; v++) assert.ok(t[v] >= t[v - 1], 'rising points give a rising curve');
  for (let v = Math.round(0.25 * 255); v <= Math.round(0.6 * 255); v++) assert.ok(t[v] <= 0.85 * 255 + 1, 'no bulge above the higher point');
  assert.ok(Math.abs(curveTable([[0.2, 0.3], [0.8, 0.6]])[0] - 0.3 * 255) <= 1, 'flat before the first point');
});

test('curves: each channel, then the master', async () => {
  near(await colorOf('#808080', [curves({ master: [[0, 0], [1, 0.5]] })]), [64, 64, 64, 255], 2);
  near(await colorOf('#808080', [curves({ red: [[0, 1], [1, 1]], master: [[0, 0], [1, 0.5]] })]), [128, 64, 64, 255], 2);
});

test('gradientMap and duotone colour by brightness', async () => {
  near(await colorOf('#000', [duotone('#102030', '#f0e0d0')]), [16, 32, 48, 255], 1);
  near(await colorOf('#fff', [duotone('#102030', '#f0e0d0')]), [240, 224, 208, 255], 1);
  near(await colorOf('#808080', [gradientMap(['#000', '#f00', '#ff0'])]), [255, 0, 0, 255], 3, 'the middle stop for mid grey');
  near(await colorOf('#fff', [gradientMap(['#000', '#f00'], { amount: 0.5 })]), [255, 128, 128, 255], 2, 'amount mixes');
});

test('threshold and posterize', async () => {
  near(await colorOf('#999', [threshold(0.5)]), [255, 255, 255, 255], 0);
  near(await colorOf('#666', [threshold(0.5)]), [0, 0, 0, 255], 0);
  near(await colorOf('#666', [threshold(0.5, { dark: '#00f', light: '#ff0' })]), [0, 0, 255, 255], 0);
  near(await colorOf('#c86432', [posterize(2)]), [255, 0, 0, 255], 0);
  near(await colorOf('#c86432', [posterize(3)]), [255, 128, 0, 255], 1);
});

test('shadowsHighlights lifts the dark and leaves the bright', async () => {
  const dark = await colorOf('#202020', [shadowsHighlights({ shadows: 0.6 })]);
  assert.ok(dark[0] > 0x20 + 20, `lifted: ${dark}`);
  const bright = await colorOf('#e0e0e0', [shadowsHighlights({ shadows: 0.6 })]);
  assert.ok(Math.abs(bright[0] - 0xe0) <= 2, `left: ${bright}`);
  assert.ok((await colorOf('#e0e0e0', [shadowsHighlights({ shadows: 0, highlights: 0.8 })]))[0] < 0xe0 - 15, 'highlights brought down');
});

test('lut reads 1D and 3D .cube files and looks colours up with interpolation', async () => {
  // a 3D LUT that swaps red and blue: at (r, g, b) it holds (b, g, r); red changes fastest
  const rows: string[] = [];
  for (let b = 0; b < 3; b++) for (let g = 0; g < 3; g++) for (let r = 0; r < 3; r++) rows.push(`${b / 2} ${g / 2} ${r / 2}`);
  const swap = `TITLE "swap"\n# a comment\nLUT_3D_SIZE 3\n${rows.join('\n')}\n`;
  const parsed = parseCube(swap);
  assert.equal(parsed.title, 'swap'); assert.equal(parsed.size, 3); assert.equal(parsed.dimensions, 3);
  near(await colorOf('#c86432', [lut(swap)]), [0x32, 0x64, 0xc8, 255], 1);
  near(await colorOf('#c86432', [lut(parsed, { amount: 0.5 })]), [(0xc8 + 0x32) / 2, 0x64, (0xc8 + 0x32) / 2, 255], 1);
  const invert = 'LUT_1D_SIZE 2\n1 1 1\n0 0 0\n';
  near(await colorOf('#c86432', [lut(invert)]), [255 - 0xc8, 255 - 0x64, 255 - 0x32, 255], 1);
  assert.throws(() => parseCube('LUT_3D_SIZE 2\n0 0 0\n'), TenvideoError);
  assert.throws(() => parseCube('hello'), TenvideoError);
  await assert.rejects(colorOf('#fff', [lut('/nowhere/at/all.cube')]), /could not read the LUT/);
});

// ---- other effects ----

const disc = (effects: Effect[], color = '#fff') => composition({ size, duration: 1, layers: [layer(ellipse({ size: [40, 40], fill: color }), { effects })] });

test('stroke: an even line outside, inside or across the edge', async () => {
  // the disc's edge is 20 from the middle
  let [inner, onLine, beyond] = await pixels(disc([stroke({ width: 6, color: '#f00' })]), 0, [[50, 50], [50, 50 + 23], [50, 50 + 28]]);
  near(inner, [255, 255, 255, 255], 2, 'outside: the shape untouched'); near(onLine, [255, 0, 0, 255], 2, 'the line'); near(beyond, [0, 0, 0, 0], 2);
  // (diagonally too: the line keeps its width round the curve)
  near(await pixel(disc([stroke({ width: 6, color: '#f00' })]), 0, Math.round(50 + 23 * Math.SQRT1_2), Math.round(50 + 23 * Math.SQRT1_2)), [255, 0, 0, 255], 4, 'round the curve');
  [inner, onLine, beyond] = await pixels(disc([stroke({ width: 6, color: '#f00', position: 'inside' })]), 0, [[50, 50], [50, 50 + 17], [50, 50 + 23]]);
  near(inner, [255, 255, 255, 255], 2, 'inside: the middle untouched'); near(onLine, [255, 0, 0, 255], 2); near(beyond, [0, 0, 0, 0], 2);
  [inner, onLine, beyond] = await pixels(disc([stroke({ width: 8, color: '#f00', position: 'center' })]), 0, [[50, 50 + 17], [50, 50 + 22], [50, 50 + 26]]);
  near(inner, [255, 0, 0, 255], 2, 'across: inside the edge'); near(onLine, [255, 0, 0, 255], 2, 'and outside it'); near(beyond, [0, 0, 0, 0], 2);
});

test('directionalBlur streaks one way only, and leaves a flat picture as it was', async () => {
  const bar = composition({ size, duration: 1, layers: [layer(rect({ size: [4, 100], fill: '#fff' }), { effects: [directionalBlur({ angle: 90, length: 30 })] })] });
  const [middle, aside, far] = await pixels(bar, 0, [[50, 50], [60, 50], [70, 50]]);
  assert.ok(middle[3] < 80 && aside[3] > 5 && far[3] === 0, `spread sideways: ${middle} ${aside} ${far}`);
  near(await colorOf('#c08040', [directionalBlur({ angle: 30, length: 40 })]), [0xc0, 0x80, 0x40, 255], 2, 'flat stays flat');
  const dot = composition({ size, duration: 1, layers: [layer(rect({ size: [100, 4], fill: '#fff' }), { effects: [directionalBlur({ angle: 90, length: 30 })] })] });
  near(await pixel(dot, 0, 50, 56), [0, 0, 0, 0], 0, 'not up or down');
});

test('zoomBlur streaks out from the centre', async () => {
  near(await colorOf('#c08040', [zoomBlur({ amount: 0.3 })]), [0xc0, 0x80, 0x40, 255], 2, 'flat stays flat');
  const ring = composition({ size, duration: 1, layers: [layer(paint(ctx => { ctx.fillStyle = '#fff'; ctx.fillRect(78, 48, 4, 4); }, { size: [100, 100] }), { effects: [zoomBlur({ amount: 0.3 })] })] });
  const [outward, sideways] = await pixels(ring, 0, [[85, 50], [80, 60]]);
  assert.ok(outward[3] > 5 && sideways[3] === 0, `along the ray from the centre: ${outward}, ${sideways}`);
});

test('sharpen strengthens an edge', async () => {
  const step = composition({ size, duration: 1, layers: [solid('#646464'), layer(rect({ size: [50, 100], fill: '#c8c8c8' }), { position: [75, 50], effects: [] })] });
  const sharp = composition({ size, duration: 1, layers: [layer(step, { effects: [sharpen({ amount: 1, radius: 2 })] })] });
  const [bright, dark, far] = await pixels(sharp, 0, [[51, 50], [48, 50], [10, 50]]);
  assert.ok(bright[0] > 0xc8 + 10 && dark[0] < 0x64 - 10, `overshoot both sides: ${bright} ${dark}`);
  near(far, [0x64, 0x64, 0x64, 255], 1, 'flat areas unchanged');
});

test('longShadow extrudes the shape one way, beneath it', async () => {
  const comp = composition({ size: [200, 200], duration: 1, layers: [layer(rect({ size: [40, 40], fill: '#fff' }), { effects: [longShadow({ angle: 135, length: 60, color: '#000' })] })] });
  const [corner, along, behind, middle] = await pixels(comp, 0, [[140, 140], [150, 150], [70, 70], [100, 100]]);
  near(corner, [0, 0, 0, 255], 2, 'down and right'); near(along, [0, 0, 0, 255], 2, 'all the way along');
  near(behind, [0, 0, 0, 0], 0, 'not the other way'); near(middle, [255, 255, 255, 255], 0, 'the shape over it');
});

test('mirror folds one half over the other; reflection fades below', async () => {
  const halves = paint(ctx => { ctx.fillStyle = '#f00'; ctx.fillRect(0, 0, 50, 100); ctx.fillStyle = '#00f'; ctx.fillRect(50, 0, 50, 100); }, { size: [100, 100] });
  const [left, right] = await pixels(composition({ size, duration: 1, layers: [layer(halves, { effects: [mirror({ keep: 'left' })] })] }), 0, [[20, 50], [80, 50]]);
  near(left, [255, 0, 0, 255]); near(right, [255, 0, 0, 255], 2, 'the left half reflected');
  near(await pixel(composition({ size, duration: 1, layers: [layer(halves, { effects: [mirror({ keep: 'right' })] })] }), 0, 20, 50), [0, 0, 255, 255]);
  const floor = composition({ size: [100, 200], duration: 1, layers: [layer(halves, { position: [50, 50], effects: [reflection({ length: 0.5, opacity: 0.5 })] })] });
  const [near1, nearer, gone] = await pixels(floor, 0, [[20, 101], [20, 125], [20, 160]]);
  assert.ok(near1[3] > 110 && near1[3] < 135 && nearer[3] > 40 && nearer[3] < near1[3] && gone[3] === 0, `fading: ${near1} ${nearer} ${gone}`);
  near([...near1.slice(0, 3), 255] as Pixel, [255, 0, 0, 255], 3, 'the same colour as above it');
});

test('tile repeats the layer, flipped every other time with mirror', async () => {
  const halves = paint(ctx => { ctx.fillStyle = '#f00'; ctx.fillRect(0, 0, 50, 100); ctx.fillStyle = '#00f'; ctx.fillRect(50, 0, 50, 100); }, { size: [100, 100] });
  const points: [number, number][] = [[12, 25], [37, 25], [62, 25], [87, 25]];
  const plain = await pixels(composition({ size, duration: 1, layers: [layer(halves, { effects: [tile({ columns: 2 })] })] }), 0, points);
  [[255, 0, 0], [0, 0, 255], [255, 0, 0], [0, 0, 255]].forEach((c, i) => near(plain[i], [...c, 255], 2, `tile ${i}`));
  const mirrored = await pixels(composition({ size, duration: 1, layers: [layer(halves, { effects: [tile({ columns: 2, mirror: true })] })] }), 0, points);
  [[255, 0, 0], [0, 0, 255], [0, 0, 255], [255, 0, 0]].forEach((c, i) => near(mirrored[i], [...c, 255], 2, `mirrored tile ${i}`));
});

test('scanlines darken every other band', async () => {
  const { at } = await frameOf(flat('#fff', [scanlines({ spacing: 10, strength: 0.5 })]));
  const column = Array.from({ length: 20 }, (_, y) => at(50, y)[0]);
  assert.ok(Math.min(...column) < 150 && Math.max(...column) === 255, `light and dark bands: ${column}`);
  near(at(50, 3), at(50, 13), 1, 'repeating every 10 units');
});

// ---- fixes to the effects that were there ----

test('glow: a strength of 2 adds twice the light of 1', async () => {
  const dim = await pixel(disc([glow({ radius: 6, strength: 1 })], '#404040'), 0, 50, 50 + 24);
  const strong = await pixel(disc([glow({ radius: 6, strength: 2 })], '#404040'), 0, 50, 50 + 24);
  assert.ok(strong[3] > dim[3] * 1.6, `${dim} then ${strong}`);
});

test('vignette darkens the layer\'s own corners, not what an earlier effect drew round it', async () => {
  const comp = composition({ size: [200, 200], duration: 1, layers: [layer(rect({ size: [100, 100], fill: '#fff' }), { effects: [dropShadow({ x: 0, y: 30, blur: 0, color: '#000' }), vignette({ amount: 1, size: 0.1, color: '#f00' })] })] });
  const [shadow, corner] = await pixels(comp, 0, [[100, 165], [52, 52]]);
  near(shadow, [0, 0, 0, 255], 2, 'the shadow below the box stays a shadow');
  assert.ok(corner[0] > 200 && corner[1] < 120, `the box's corner is coloured: ${corner}`);
});

test('pixelate\'s blocks line up with the layer\'s corner, padding or not', async () => {
  const stripes = paint(ctx => { for (let x = 0; x < 100; x += 2) { ctx.fillStyle = x % 4 ? '#000' : '#fff'; ctx.fillRect(x, 0, 2, 100); } }, { size: [100, 100] });
  const at = async (effects: Effect[]) => pixels(composition({ size: [100, 100], duration: 1, layers: [layer(stripes, { effects })] }), 0, [[1, 50], [9, 50], [10, 50], [19, 50]]);
  for (const effects of [[pixelate(10)], [dropShadow({ blur: 7, y: 3 }), pixelate(10)]]) {
    const [a, b, c, d] = await at(effects);
    near(a, b, 2, 'one block from 0 to 10'); near(c, d, 2, 'the next from 10 to 20');
    near(a, [128, 128, 128, 255], 6, 'each the average of what it covers');
  }
});

test('chromaKey keys half-transparent pixels by their colour', async () => {
  near(await colorOf('rgba(0, 255, 0, 0.5)', [chromaKey()]), [0, 0, 0, 0], 2, 'half-transparent green goes');
  near(await colorOf('rgba(255, 0, 0, 0.5)', [chromaKey()]), [255, 0, 0, 128], 2, 'half-transparent red stays as it was');
});

test('grain is measured in units, so it looks the same at any scale, and follows time, not frames', async () => {
  const noisy = (fps: number, options = {}) => composition({ size, fps, duration: 2, layers: [layer(solid('#808080'), { effects: [grain({ amount: 0.4, ...options })] })] });
  const one = await frameOf(noisy(24), 0.5), two = await frameOf(noisy(24), 0.5, { scale: 2 });
  let same = 0, spread = 0;
  for (let y = 0; y < 100; y += 3) for (let x = 0; x < 100; x += 3) {
    const a = one.at(x, y)[0];
    spread += Math.abs(a - 128);
    if ([two.at(2 * x, 2 * y), two.at(2 * x + 1, 2 * y + 1)].every(p => Math.abs(p[0] - a) <= 1)) same++;
  }
  assert.ok(same > 0.98 * 34 * 34, `each grain covers 2×2 pixels at scale 2 with the same value (${same})`);
  assert.ok(spread / (34 * 34) > 10, 'and it is there');
  const atFps = async (fps: number) => (await frameOf(noisy(fps), 1)).at(10, 10);
  near(await atFps(24), await atFps(48), 1, 'the same moment, the same grain at another frame rate');
  const still = async (t: number) => (await frameOf(noisy(24, { animated: false }), t)).at(10, 10);
  near(await still(0), await still(1.5), 0, 'not animated: the same throughout');
  const sized = await frameOf(noisy(24, { size: 4 }), 0.5);
  near(sized.at(0, 0), sized.at(3, 3), 1, 'a grain of 4 units covers 4×4');
});
