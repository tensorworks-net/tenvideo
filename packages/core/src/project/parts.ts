// How a video is shared out between machines (../parts.ts draws, encodes and joins the parts). In a module of its own, so
// that an app can plan a render in a server or a browser that draws nothing.
import { EPSILON, TenvideoError } from '../types.ts';

// How many frames a video of that length has: every n with n / fps before its end
export const frameCount = (duration: number, fps: number): number => Math.max(1, Math.ceil(duration * fps - EPSILON));

// The first and last frame of a part, both included, as `frameRange` takes them
export type FramePart = readonly [first: number, last: number];

export interface PlanPartsOptions {
  frames: number;             // in the whole video
  fps: number;
  parts: number;              // how many to make: fewer come back when they would be under `shortest`
  shortest?: number;          // seconds. Default 2, the distance between key frames
}

// The whole video as parts of about the same length. They begin where a key frame would have been anyway (every two
// seconds), so the video seeks as evenly as one made in one go.
export function planParts({ frames, fps, parts, shortest = 2 }: PlanPartsOptions): FramePart[] {
  if (!(Number.isInteger(frames) && frames >= 1)) throw new TenvideoError(`a video has a whole number of frames, 1 or more; not ${frames}`);
  if (!(fps > 0)) throw new TenvideoError('fps must be greater than 0');
  if (!(Number.isInteger(parts) && parts >= 1)) throw new TenvideoError(`\`parts\` is a whole number, 1 or more; not ${parts}`);
  const step = Math.max(1, Math.round(fps * 2)), steps = Math.ceil(frames / step);
  const least = Math.max(1, Math.ceil((shortest * fps) / step));
  const count = Math.max(1, Math.min(parts, Math.floor(steps / least)));
  const starts = Array.from({ length: count }, (_, i) => Math.floor((i * steps) / count) * step);
  return starts.map((first, i) => [first, (starts[i + 1] ?? frames) - 1]);
}
