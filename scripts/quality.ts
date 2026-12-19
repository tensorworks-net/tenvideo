// npm run --silent benchmark:quality > quality.json
// All fixtures are synthetic. Use software encoders to keep results independent of GPU selection.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  composition, createRenderer, ffmpegVersion, layer, linearGradient, mp4, paint, prores, render,
  silentLogger, solid, text, type RendererOptions, type Source
} from '../packages/core/src/index.ts';
import { ffmpegPath } from '../packages/core/src/ffmpeg.ts';

const log = silentLogger;
const size: [number, number] = [320, 184], [width, height] = size;
const frames = 12, fps = 30, frameBytes = width * height * 3;
const round = (x: number) => +x.toFixed(5);

async function rgb(source: Source, options: RendererOptions, count: number) {
  const renderer = await createRenderer(source, { log, ...options });
  try {
    const data = Buffer.alloc(count * frameBytes);
    for (let n = 0, j = 0; n < count; n++) {
      const bytes = (await renderer.pixels(n, ['opaque'])).opaque!;
      for (let i = 0; i < bytes.length; i += 4) {
        data[j++] = bytes[i]; data[j++] = bytes[i + 1]; data[j++] = bytes[i + 2];
      }
    }
    return data;
  } finally { await renderer.close(); }
}

// Average structural similarity across non-overlapping 8×8 windows of BT.709 luma.
// Compare frame differences as well, so a changing error is distinct from a fixed bias.
function compare(ref: Buffer, actual: Buffer) {
  assert.equal(ref.length, actual.length);
  let error = 0, temporal = 0, ssim = 0, blocks = 0;
  for (let i = 0; i < ref.length; i++) {
    const delta = actual[i] - ref[i];
    error += delta * delta;
    if (i >= frameBytes) temporal += (delta - actual[i - frameBytes] + ref[i - frameBytes]) ** 2;
  }
  const luma = (data: Buffer, i: number) => 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
  for (let base = 0; base < ref.length; base += frameBytes) {
    for (let y = 0; y < height; y += 8) for (let x = 0; x < width; x += 8) {
      let a = 0, b = 0, aa = 0, ab = 0, bb = 0;
      for (let j = 0; j < 8; j++) for (let k = 0; k < 8; k++) {
        const i = base + ((y + j) * width + x + k) * 3;
        const u = luma(ref, i), v = luma(actual, i);
        a += u; b += v; aa += u * u; ab += u * v; bb += v * v;
      }
      a /= 64; b /= 64;
      const c1 = (0.01 * 255) ** 2, c2 = (0.03 * 255) ** 2;
      ssim += (2 * a * b + c1) * (2 * (ab / 64 - a * b) + c2) /
        ((a * a + b * b + c1) * (aa / 64 - a * a + bb / 64 - b * b + c2));
      blocks++;
    }
  }
  const mse = error / ref.length;
  return {
    rgbRmse: round(Math.sqrt(mse)), rgbPsnrDb: mse ? round(10 * Math.log10(255 ** 2 / mse)) : 'lossless',
    lumaSsim: round(ssim / blocks), temporalRmse: round(Math.sqrt(temporal / (ref.length - frameBytes)))
  };
}

async function sampling() {
  // Analytic coverage of drifting, one-pixel vertical stripes with fractional positions.
  const bars = composition({ size, fps, duration: 1, layers: [paint((ctx, { time }) => {
    ctx.fillStyle = 'black'; ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = 'white';
    for (let x = 0; x < width; x += 4) ctx.fillRect(x + time * fps / 4, 0, 1, height);
  })] });
  const expected = Buffer.alloc(frameBytes * frames);
  for (let n = 0; n < frames; n++) for (let x = 0; x < width; x++) {
    const light = Math.max(0, 1 - Math.abs(x % 4 - n / 4));
    const value = light ? Math.round(255 * (1.055 * light ** (1 / 2.4) - 0.055)) : 0;
    for (let y = 0; y < height; y++) {
      const i = n * frameBytes + (y * width + x) * 3;
      expected.fill(value, i, i + 3);
    }
  }
  const rows = [];
  for (const supersample of [1, 2, 4]) rows.push({ supersample, ...compare(expected, await rgb(bars, { supersample }, frames)) });
  assert.ok(rows[2].rgbRmse < 1 && rows[2].temporalRmse < 2, 'quarter-pixel coverage regression');
  return rows;
}

async function measureRamp(source: Source) {
  const ramp = composition({ size, duration: 1, layers: [source] });
  const renderer = await createRenderer(ramp, { log, supersample: 2 });
  const firstRow = new Set<number>();
  let error = 0, maxError = 0;
  try {
    const data = (await renderer.pixels(0, ['opaque16'])).opaque16!;
    const words = new Uint16Array(data.buffer, data.byteOffset, data.length / 2);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const value = words[(y * width + x) * 4];
      if (y === 0) firstRow.add(value);
      const delta = value - 257 * (16 + 16 * (x + 0.5) / width);
      maxError = Math.max(maxError, Math.abs(delta));
      error += delta * delta;
    }
  } finally { await renderer.close(); }
  return { levelsPerFirstRow: firstRow.size, maxError16: round(maxError), rmse16: round(Math.sqrt(error / (width * height))) };
}

async function precision() {
  const canvas = await measureRamp(paint(ctx => {
    const g = ctx.createLinearGradient(0, 0, width, 0);
    g.addColorStop(0, '#101010');
    g.addColorStop(1, '#202020');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, width, height);
  }));
  const gradient = await measureRamp(solid(linearGradient(['#101010', '#202020'], { angle: 90 })));
  const flash = composition({ size, fps, duration: 1, layers: [paint((ctx, { time }) => {
    ctx.fillStyle = time >= 1 / 240 && time < 1 / 80 ? 'white' : 'black';
    ctx.fillRect(0, 0, width, height);
  })] });
  const exposure = (await rgb(flash, { motionBlur: true }, 1))[0];
  assert.ok(gradient.maxError16 < 4 && gradient.levelsPerFirstRow === width, 'gradient precision regression');
  assert.ok(Math.abs(exposure - 188) <= 1, 'half-shutter exposure regression');
  return { canvas, gradient, exposure8: exposure };
}

async function encoding(dir: string) {
  const chart = composition({ size, fps, duration: frames / fps, layers: [
    solid('#101526'),
    ...['#ff3050', '#20eeff', '#aa66ff', '#ffffff', '#ffa500', '#42ff80'].map((fill, i) =>
      layer(text('render(clip, { fps: 60 })', { font: 'monospace', size: 18, fill }), { position: t => [154 + t * 20, 16 + i * 30] }))
  ] });
  const rows = [];
  for (const [name, format, supersample] of [
    ['h264-420', mp4({ encoder: 'software' }), 1], ['h264-444', mp4({ encoder: 'software', chroma: '4:4:4' }), 1],
    ['hevc-420', mp4({ encoder: 'software', codec: 'hevc' }), 2], ['prores-4444', prores(), 4]
  ] as const) {
    const ref = await rgb(chart, { supersample }, frames);
    const out = join(dir, name + format.extension);
    const result = await render(chart, { log, out, supersample, formats: [format] });
    assert.deepEqual(result.problems, []);
    const decoded = execFileSync(ffmpegPath(), ['-v', 'error', '-i', out, '-vf',
      'scale=in_color_matrix=bt709:in_range=tv:out_range=full:flags=accurate_rnd+full_chroma_int',
      '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'], { maxBuffer: ref.length * 2 });
    rows.push({ name, supersample, seconds: round(result.elapsed), bytes: statSync(out).size, ...compare(ref, decoded) });
  }
  // Compare identical rasterizations. An accidental fallback to 4:2:0 must fail even
  // on machines where font substitution or encoder versions change absolute scores.
  assert.ok(rows[1].rgbRmse < rows[0].rgbRmse, 'full chroma lost its advantage on colored text');
  for (const row of rows) assert.ok(row.lumaSsim > 0.95, row.name + ' luma fidelity regression');
  return rows;
}

const dir = mkdtempSync(join(tmpdir(), 'tenvideo-quality-'));
try {
  console.log(JSON.stringify({ node: process.version, ffmpeg: ffmpegVersion(), size, frames, fps,
    precision: await precision(), sampling: await sampling(), encoding: await encoding(dir) }, null, 2));
} finally { rmSync(dir, { recursive: true, force: true }); }
