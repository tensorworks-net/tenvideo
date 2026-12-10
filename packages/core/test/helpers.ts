// What the tests share: drawing a composition's frame and reading pixels back from it.
import assert from 'node:assert/strict';
import { createRenderer, ffmpegVersion, silentLogger, type RendererOptions, type Source } from '../src/index.ts';

export type Pixel = [r: number, g: number, b: number, a: number];

// The colours of points of `source` at `time` (straight RGBA, 0–255). Points are in pixels.
export async function pixels(source: Source, time: number, points: readonly (readonly [number, number])[], options: RendererOptions = {}): Promise<Pixel[]> {
  const renderer = await createRenderer(source, { log: silentLogger, ...options });
  try {
    const surface = await renderer.frame(Math.round(time * renderer.fps));
    return points.map(([x, y]) => [...surface.ctx.getImageData(x, y, 1, 1).data] as Pixel);
  } finally {
    await renderer.close();
  }
}
export const pixel = async (source: Source, time: number, x: number, y: number, options?: RendererOptions) => (await pixels(source, time, [[x, y]], options))[0];

// each channel within `tolerance` of what was expected
export function near(actual: Pixel, expected: readonly number[], tolerance = 2, message = ''): void {
  const ok = expected.every((value, i) => Math.abs(actual[i] - value) <= tolerance);
  assert.ok(ok, `${message ? `${message}: ` : ''}expected about [${expected.join(', ')}], got [${actual.join(', ')}]`);
}

export const noFfmpeg = ffmpegVersion() ? false : 'FFmpeg is not installed';
