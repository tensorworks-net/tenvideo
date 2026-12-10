// The small shared vocabulary. Lengths are in a composition's own units (a 1920×1080 composition is 1920 units
// wide whatever size it is rendered at); times are in seconds; angles are in degrees, clockwise.

export type Vec2 = readonly [x: number, y: number];
export interface Size { width: number; height: number }
export interface Rect extends Size { x: number; y: number }

// A size given as an object or as [width, height]
export type SizeLike = Size | Vec2;
export const toSize = (size: SizeLike): Size => ('width' in size ? { width: size.width, height: size.height } : { width: size[0], height: size[1] });

// A number, or one that is only known once sources are prepared (a recording's marker, a video's length)
export type Lazy<T> = T | (() => T);
export const read = <T>(value: Lazy<T>): T => (typeof value === 'function' ? (value as () => T)() : value);

// Every error Tenvideo raises on purpose: a mistake in a composition or its environment, worded for its author
export class TenvideoError extends Error {
  override name = 'TenvideoError';
}

// Two times closer than this are the same instant (frame times are n/fps, computed in floating point)
export const EPSILON = 1e-6;

export const clamp = (value: number, min = 0, max = 1) => Math.min(max, Math.max(min, value));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
