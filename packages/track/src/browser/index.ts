// What scripts of projects find in a browser under this package's name. There is no tracker here: the thing pointed out in a
// video is known in the frame it was pointed out in, by the outline kept with it, and in no other. All that is drawn with a
// track is drawn in that frame then, and nothing in the others, until the video is rendered.
import { Path2D, probe, TenvideoError } from '@tensorworks-net/tenvideo';
import { normals, toOutline, trace, type Outline } from '../contour.ts';
import type { Shape, Tracked } from '../track.ts';
import type { TrackRequest } from '../segment.ts';
import object from '../starters/object.ts';

export const objectScript = { ...object, definition: { ...object.definition, id: 'object' } };
export { aura, focusLines, ink, outline, silhouette, spotlight, trail } from '../draw.ts';
export { contours, inside, normals, resample, smooth, tidy, toOutline, trace } from '../contour.ts';

// (at this many frames a second at most, as nobody can say here how many the video has)
const RATE = 60;

export async function follow(file: string, { at, outline = [], from, to }: TrackRequest & { outline?: readonly (readonly number[])[] }): Promise<Tracked> {
  const { video, duration } = await probe(file);
  if (!video) throw new TenvideoError(`${file} has no video in it`);
  const { width, height } = video, frame = Math.floor(at * RATE + 1e-6);
  const pieces = outline.map(line => toOutline(Float32Array.from(line)));
  // (a body runs one way round and a hole the other, whichever way the lines were drawn: the largest is a body)
  const largest = pieces.reduce<Outline | undefined>((most, piece) => (!most || piece.area > most.area ? piece : most), undefined);
  const outlines = largest?.hole ? outline.map(line => toOutline(reversed(line))) : pieces;
  const bodies = outlines.filter(piece => !piece.hole);
  const xs = bodies.flatMap(({ points }) => [...points].filter((_, i) => i % 2 === 0)), ys = bodies.flatMap(({ points }) => [...points].filter((_, i) => i % 2 === 1));
  const x = Math.min(...xs), y = Math.min(...ys), bounds = { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
  const seen: Shape = { frame, present: bodies.length > 0, outlines, bounds, center: [x + bounds.width / 2, y + bounds.height / 2], area: bodies.reduce((sum, piece) => sum + piece.area, 0) };
  const none: Shape = { frame, present: false, outlines: [], bounds: { x: 0, y: 0, width: 0, height: 0 }, center: [width / 2, height / 2], area: 0 };
  // (a video of thirty frames a second or fewer shows one frame for two of these)
  const shape = (time: number) => (Math.abs(time - at) < 1.2 / RATE ? seen : none);
  const path = (time: number, { grow = 0 }: { grow?: number } = {}) => {
    const made = new Path2D();
    for (const piece of shape(time).outlines) {
      const out = grow ? normals(piece).normals : undefined;
      trace(made, out ? piece.points.map((value, i) => value + out[i] * grow) : piece.points);
    }
    return made;
  };
  return {
    size: { width, height }, rate: RATE, duration, range: [from, to], model: 'preview', matted: false,
    frameAt: (time: number) => Math.max(0, Math.floor(time * RATE + 1e-6)), present: (time: number) => shape(time).present,
    shape, path, alphaOf: () => undefined,
    clip: ({ grow = 0, invert = false, trim = 0 } = {}) => ({ kind: 'clip', invert, path: (_size: unknown, time: number) => path(time + trim, { grow }) }),
    point: () => () => seen.center
  } as unknown as Tracked;
}
export const track = follow;

const reversed = (line: readonly number[]) => {
  const out = new Float32Array(line.length);
  for (let i = 0; i < line.length; i += 2) { out[i] = line[line.length - 2 - i]; out[i + 1] = line[line.length - 1 - i]; }
  return out;
};
