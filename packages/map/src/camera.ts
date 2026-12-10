// The camera: what a map shows, and how it gets from showing one thing to showing another.
//
//   map({ fit: 'France' })                                         a country, filling the picture
//   map({ center: 'Tokyo', zoom: 9 })                              a place, this far in
//   map({ center: t => [t * 12, 20], projection: 'globe' })        anything animated: a turning globe
//   map({ camera: flight([{ at: 0, fit: 'world' }, { at: 3, fit: 'Japan' }, { at: 5, center: 'Tokyo', zoom: 9 }]) })
//   map({ center: 'Kathmandu', zoom: 9, pitch: 55, bearing: t => t * 6 })    leaning back and circling: a flyover
import { geoDistance, geoInterpolate, type GeoPermissibleObjects } from 'd3-geo';
import { TenvideoError, toEase, type EaseLike } from '@tensorworks-net/tenvideo';
import type { Bounds, LonLat, Place } from './data.ts';
import type { View } from './projection.ts';

// What to fit in the picture: a country, a continent or 'world' by name, several of them, a box of
// [west, south, east, north], or any GeoJSON
export type FitTarget = string | readonly string[] | Bounds | GeoPermissibleObjects;

// A view, said loosely: what is left out is taken from the map's own
export interface ViewLike {
  center?: Place;
  zoom?: number;
  fit?: FitTarget;
  bearing?: number;
  pitch?: number;         // degrees the camera leans back, 0 to 80
  padding?: number;       // units kept clear round what is fitted. Default: the map's
  // fill the picture with what is fitted, letting some of it fall outside, in place of showing all of it with
  // room to spare: the whole world in 'mercator' is a square, and this fills a wide picture with it
  cover?: boolean;
}

export interface FlightStop extends ViewLike {
  at: number;             // the second it arrives
  hold?: number;          // seconds it stays before leaving for the next. Default 0
  ease?: EaseLike;        // of the move that arrives here. Default: the flight's
  // how it gets here: 'fly' pulls back, crosses and comes in, as much as the distance asks for; 'direct' changes
  // place and zoom evenly, which is right for short moves and slow drifts. Default: the flight's
  path?: 'fly' | 'direct';
}
export interface FlightOptions {
  ease?: EaseLike;        // Default 'easeInOutCubic'
  path?: 'fly' | 'direct';   // Default 'fly'
  curve?: number;         // how high a 'fly' rises: more pulls back further. Default 1.42
}
export interface Flight {
  readonly kind: 'flight';
  readonly stops: readonly FlightStop[];
  // the view at a time, given each stop's own (the map works those out: they depend on its size and projection)
  view(time: number, views: readonly View[], span: number): View;
}

// The view part of the way from one to another, in a box `span` units across
export function between(a: View, b: View, t: number, span: number, path: 'fly' | 'direct' = 'fly', curve = 1.42): View {
  if (t <= 0) return a;
  if (t >= 1) return b;
  const turn = ((((b.bearing - a.bearing) % 360) + 540) % 360) - 180, bearing = a.bearing + turn * t, pitch = a.pitch + (b.pitch - a.pitch) * t;
  const along = geoInterpolate([a.center[0], a.center[1]], [b.center[0], b.center[1]]);
  const at = (part: number): LonLat => { const [lon, lat] = along(part); return [lon, lat]; };
  if (path === 'direct') return { center: at(t), zoom: a.zoom + (b.zoom - a.zoom) * t, bearing, pitch };
  // van Wijk and Nuij's smooth zooming and panning (2003): the path through place and scale that looks shortest.
  // u is ground covered and w the width of ground in view, both in the world's units at zoom 0
  const w0 = span / 2 ** a.zoom, w1 = span / 2 ** b.zoom, u1 = (geoDistance([a.center[0], a.center[1]], [b.center[0], b.center[1]]) * 256) / (2 * Math.PI), rho = curve, rho2 = rho * rho;
  if (u1 < 1e-9) return { center: a.center, zoom: a.zoom + (b.zoom - a.zoom) * t, bearing, pitch };
  const b0 = (w1 * w1 - w0 * w0 + rho2 * rho2 * u1 * u1) / (2 * w0 * rho2 * u1), b1 = (w1 * w1 - w0 * w0 - rho2 * rho2 * u1 * u1) / (2 * w1 * rho2 * u1);
  const r0 = Math.log(Math.sqrt(b0 * b0 + 1) - b0), r1 = Math.log(Math.sqrt(b1 * b1 + 1) - b1), s = t * ((r1 - r0) / rho);
  const u = (w0 * (Math.cosh(r0) * Math.tanh(rho * s + r0) - Math.sinh(r0))) / rho2, w = (w0 * Math.cosh(r0)) / Math.cosh(rho * s + r0);
  return { center: at(Math.max(0, Math.min(1, u / u1))), zoom: Math.log2(span / w), bearing, pitch };
}

// A camera move through several views, each reached at its own time
export function flight(stops: readonly FlightStop[], { ease = 'easeInOutCubic', path = 'fly', curve = 1.42 }: FlightOptions = {}): Flight {
  if (!stops.length) throw new TenvideoError('flight: give at least one stop');
  for (let i = 1; i < stops.length; i++)
    if (stops[i].at < stops[i - 1].at + (stops[i - 1].hold ?? 0)) throw new TenvideoError(`flight: stop ${i + 1} arrives at ${stops[i].at} s, before stop ${i} has left (${stops[i - 1].at + (stops[i - 1].hold ?? 0)} s)`);
  return {
    kind: 'flight', stops,
    view(time, views, span) {
      let i = stops.length - 1;
      while (i > 0 && stops[i].at > time) i--;
      const from = stops[i], next = stops[i + 1], leaves = from.at + (from.hold ?? 0);
      if (!next || time <= leaves) return views[i];
      const part = toEase(next.ease ?? ease)((time - leaves) / Math.max(1e-9, next.at - leaves));
      return between(views[i], views[i + 1], part, span, next.path ?? path, curve);
    }
  };
}
export const isFlight = (value: unknown): value is Flight => !!value && typeof value === 'object' && (value as Flight).kind === 'flight';
