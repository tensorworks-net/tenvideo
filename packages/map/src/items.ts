// What is drawn on a map: countries picked out, countries coloured by a number, markers, routes that draw
// themselves, circles sized by a number, any GeoJSON, and the night. Each is a function with options that returns
// an item, and every option that could move takes a value or a function of time, as a layer's do.
//
//   map({ fit: 'Europe', show: [
//     highlight(['France', 'Spain'], { opacity: tween(0, 1, { start: 1 }) }),
//     route(['Lisbon', 'Madrid', 'Paris'], { draw: { start: 1.5, duration: 2 }, head: 'arrow' }),
//     marker('Paris', { label: 'Paris', appear: 3.5, pulse: true })
//   ] })
import { readFileSync } from 'node:fs';
import { geoCircle, geoDistance, geoInterpolate, geoPath, type GeoPermissibleObjects } from 'd3-geo';
import { clamp, easeOutBack, TenvideoError, mixColor, Path2D, resolve, toEase, type Animatable, type Context2D, type EaseLike, type Vec2 } from '@tensorworks-net/tenvideo';
import type { Feature, LineString } from 'geojson';
import { countriesOf, locate, type Country, type LonLat, type Place } from './data.ts';
import type { MapFrame, MapItem } from './frame.ts';
import { writeLabel } from './labels.ts';
import type { LabelStyle } from './style.ts';

const now = <T>(value: Animatable<T>, frame: MapFrame): T => resolve(value, frame.time, frame.info);

// ---- timing -----------------------------------------------------------------------------------------------------------
export interface TimedOptions {
  start?: number;      // the second it appears. Its own animations count from here, as a layer's do. Default 0
  end?: number;        // …and the second it is gone. Default: never
  fade?: number;       // seconds it takes to come and go. Default 0.3
}
// An item shown for part of the map's time
export function timed(item: MapItem, { start = 0, end = Infinity, fade = 0.3 }: TimedOptions = {}): MapItem {
  return {
    kind: item.kind, under: item.under, prepare: item.prepare ? () => item.prepare!() : undefined,
    draw(ctx, frame) {
      if (frame.time < start || frame.time > end) return;
      const alpha = fade > 0 ? clamp(Math.min((frame.time - start) / fade, (end - frame.time) / fade)) : 1;
      if (alpha <= 0) return;
      ctx.save();
      ctx.globalAlpha *= alpha;
      item.draw(ctx, { ...frame, time: frame.time - start, project: frame.project });
      ctx.restore();
    }
  };
}

// ---- countries --------------------------------------------------------------------------------------------------------
// which countries: a name, several, a continent or region ('Europe', 'Western Europe'), or a test
export type CountryPick = string | readonly string[] | ((country: Country) => boolean);

export interface HighlightOptions {
  fill?: Animatable<string> | false;       // Default: the style's accent
  stroke?: Animatable<string> | false;     // Default: none
  strokeWidth?: number;                    // Default 1.5
  opacity?: Animatable<number>;            // Default 1
  glow?: number;                           // units of light round it, in its own colour. Default 0
  // how much of its outline is drawn, 0 to 1, or when it draws itself (from `start`, over `duration` seconds):
  // a border traced round a country. It needs a `stroke`. Default: all of it
  trace?: Animatable<number> | { start?: number; duration?: number; ease?: EaseLike };
  lift?: Animatable<number>;               // units it rises off the map, with a shadow beneath. Default 0
  over?: boolean;                          // drawn above the borders and labels. Default false
}
// Countries picked out in a colour
export function highlight(pick: CountryPick, { fill, stroke = false, strokeWidth = 1.5, opacity = 1, glow = 0, trace, lift = 0, over = false }: HighlightOptions = {}): MapItem {
  const tracing = trace !== undefined && typeof trace === 'object' ? toEase(trace.ease ?? 'easeInOutCubic') : undefined;
  return {
    kind: 'highlight', under: !over,
    draw(ctx, frame) {
      const alpha = now(opacity, frame);
      if (alpha <= 0) return;
      const color = fill === false ? undefined : now(fill ?? frame.style.accent, frame), line = stroke === false ? undefined : now(stroke, frame), up = now(lift, frame);
      ctx.save();
      ctx.globalAlpha *= clamp(alpha);
      if (up > 0) { ctx.translate(0, -up); ctx.shadowColor = 'rgba(0, 0, 0, 0.45)'; ctx.shadowBlur = up * 1.6 * frame.density; ctx.shadowOffsetY = up * 1.4 * frame.density; }
      else if (glow > 0) { ctx.shadowColor = color ?? line ?? frame.style.accent; ctx.shadowBlur = glow * frame.density; }
      ctx.beginPath();
      for (const country of countriesOf(pick, frame.detail)) frame.path(country.feature);
      if (color) { ctx.fillStyle = color; ctx.fill(); }
      ctx.shadowColor = 'transparent';
      if (line) {
        const done = trace === undefined ? 1 : clamp(typeof trace === 'object' ? tracing!(clamp((frame.time - (trace.start ?? 0)) / Math.max(1e-9, trace.duration ?? 1.5))) : now(trace, frame));
        ctx.strokeStyle = line; ctx.lineWidth = strokeWidth; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
        if (glow > 0) { ctx.shadowColor = line; ctx.shadowBlur = glow * frame.density; }
        if (done >= 1) ctx.stroke();
        else if (done > 0) {
          // (every piece of the outline at once, each as far round as the others)
          ctx.beginPath();
          for (const country of countriesOf(pick, frame.detail)) for (const ring of outlines(frame, country.feature)) part(ctx, ring, done);
          ctx.stroke();
        }
      }
      ctx.restore();
    }
  };
}
// the lines a shape is drawn with in this frame, as points of the picture
export function outlines(frame: MapFrame, shape: GeoPermissibleObjects): Vec2[][] {
  const lines: Vec2[][] = [];
  let line: Vec2[] | undefined;
  const pen = { beginPath() {}, moveTo(x: number, y: number) { lines.push((line = [[x, y]])); }, lineTo(x: number, y: number) { line?.push([x, y]); }, closePath() { if (line?.length) line.push(line[0]); }, arc() {} };
  geoPath(frame.projection, pen as never)(shape);
  return lines;
}
// the first `share` of a line, added to the context's path
function part(ctx: Context2D, line: readonly Vec2[], share: number): void {
  let whole = 0;
  for (let i = 1; i < line.length; i++) whole += Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]);
  let left = whole * share;
  if (!(left > 0)) return;
  ctx.moveTo(line[0][0], line[0][1]);
  for (let i = 1; i < line.length && left > 0; i++) {
    const length = Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]), t = length > left ? left / length : 1;
    ctx.lineTo(line[i - 1][0] + (line[i][0] - line[i - 1][0]) * t, line[i - 1][1] + (line[i][1] - line[i - 1][1]) * t);
    left -= length;
  }
}

export interface ColorScaleOptions {
  domain?: readonly [number, number];      // the values the first and last colours stand for. Default: the least and most
  steps?: number;                          // this many flat classes in place of a smooth ramp
  scale?: 'linear' | 'log' | 'sqrt';       // Default 'linear'
}
// A function from a number to a colour: `colors` from low to high, evenly spaced
export function colorScale(colors: readonly string[], domain: readonly [number, number], { steps, scale = 'linear' }: Omit<ColorScaleOptions, 'domain'> = {}): (value: number) => string {
  if (colors.length < 2) throw new TenvideoError('colorScale: give at least two colours, low to high');
  const bend = scale === 'log' ? (n: number) => Math.log(Math.max(1e-12, n)) : scale === 'sqrt' ? (n: number) => Math.sqrt(Math.max(0, n)) : (n: number) => n;
  const low = bend(domain[0]), high = bend(domain[1]);
  return value => {
    let part = high === low ? 0.5 : clamp((bend(value) - low) / (high - low));
    if (steps && steps > 1) part = Math.min(steps - 1, Math.floor(part * steps)) / (steps - 1);
    const along = part * (colors.length - 1), i = Math.min(colors.length - 2, Math.floor(along));
    return mixColor(colors[i], colors[i + 1], along - i);
  };
}
export interface ChoroplethOptions extends ColorScaleOptions {
  colors?: readonly string[];              // low to high. Default: pale to deep blue
  opacity?: Animatable<number>;            // Default 1
  amount?: Animatable<number>;             // how much of each country's colour has arrived, 0 to 1: animate it to bring the data in
  // …one country after another, the least first: seconds between the first starting and the last. Default 0
  stagger?: number;
  over?: boolean;
}
// Countries coloured by a number each: { France: 67, Germany: 83 }
export function choropleth(values: Readonly<Record<string, number>>, { colors = ['#e0f2fe', '#7dd3fc', '#0284c7', '#0c4a6e'], domain, steps, scale, opacity = 1, amount = 1, stagger = 0, over = false }: ChoroplethOptions = {}): MapItem {
  const numbers = Object.values(values).filter(Number.isFinite);
  if (!numbers.length) throw new TenvideoError('choropleth: give a number for at least one country');
  const color = colorScale(colors, domain ?? [Math.min(...numbers), Math.max(...numbers)], { steps, scale });
  const order = Object.entries(values).filter(([, value]) => Number.isFinite(value)).sort((a, b) => a[1] - b[1]);
  return {
    kind: 'choropleth', under: !over,
    draw(ctx, frame) {
      const alpha = now(opacity, frame);
      if (alpha <= 0) return;
      ctx.save();
      // (as faded as whatever holds it, timed() for one: the context's own alpha is kept under each country's)
      const base = ctx.globalAlpha;
      order.forEach(([name, value], n) => {
        const part = order.length > 1 ? n / (order.length - 1) : 1;
        const arrived = clamp(resolve(amount, frame.time - part * stagger, frame.info));
        if (arrived <= 0) return;
        ctx.globalAlpha = base * clamp(alpha) * arrived;
        ctx.beginPath();
        for (const country of countriesOf(name, frame.detail)) frame.path(country.feature);
        ctx.fillStyle = color(value);
        ctx.fill();
      });
      ctx.restore();
    }
  };
}

// ---- any GeoJSON ------------------------------------------------------------------------------------------------------
export interface GeoOptions {
  fill?: Animatable<string> | false;       // Default: none
  stroke?: Animatable<string> | false;     // Default: the style's accent
  width?: number;                          // of the stroke. Default 2
  dash?: readonly number[];
  radius?: number;                         // of points. Default 4
  opacity?: Animatable<number>;
  under?: boolean;                         // beneath the borders and labels. Default false
}
// Any GeoJSON drawn on the map: an object, or the path of a .json or .geojson file
export function geo(data: GeoPermissibleObjects | string, { fill = false, stroke, width = 2, dash, radius = 4, opacity = 1, under = false }: GeoOptions = {}): MapItem {
  let shape: GeoPermissibleObjects | undefined = typeof data === 'string' ? undefined : data;
  const load = () => {
    if (shape) return shape;
    try { shape = JSON.parse(readFileSync(data as string, 'utf8')) as GeoPermissibleObjects; }
    catch (error) { throw new TenvideoError(`map: could not read the GeoJSON file ${data as string}: ${(error as Error).message}`); }
    return shape;
  };
  return {
    kind: 'geo', under, prepare() { load(); },
    draw(ctx, frame) {
      const alpha = now(opacity, frame);
      if (alpha <= 0) return;
      const color = fill === false ? undefined : now(fill, frame), line = stroke === false ? undefined : now(stroke ?? frame.style.accent, frame);
      ctx.save();
      ctx.globalAlpha *= clamp(alpha);
      frame.path.pointRadius(radius);
      ctx.beginPath();
      frame.path(load());
      if (color) { ctx.fillStyle = color; ctx.fill(); }
      if (line) { ctx.strokeStyle = line; ctx.lineWidth = width; ctx.lineJoin = 'round'; ctx.lineCap = 'round'; if (dash) ctx.setLineDash([...dash]); ctx.stroke(); }
      ctx.restore();
    }
  };
}

// ---- markers ----------------------------------------------------------------------------------------------------------
export type MarkerShape = 'dot' | 'ring' | 'pin' | 'square' | 'diamond' | 'none';
export interface MarkerOptions {
  shape?: MarkerShape;                     // Default 'dot'
  color?: Animatable<string>;              // Default: the style's accent
  size?: Animatable<number>;               // across, in units. Default 14
  stroke?: string | false;                 // a line round it. Default '#ffffff'
  strokeWidth?: number;                    // Default 2
  opacity?: Animatable<number>;
  appear?: number;                         // the second it pops in. Default: it is there from the start
  // rings spreading from it: true, or how often (seconds), how far (times its size) and in what colour
  pulse?: boolean | { every?: number; reach?: number; color?: string };
  label?: string;
  labelSide?: 'right' | 'left' | 'top' | 'bottom';     // Default 'right'
  labelStyle?: Partial<LabelStyle>;        // Default: the style's city labels, a little larger
  gap?: number;                            // units between it and its label. Default 6
}
const PIN = new Path2D('M0 0 C -1.5 -5.5 -7 -9 -7 -15 A 7 7 0 1 1 7 -15 C 7 -9 1.5 -5.5 0 0 Z');
// A mark on a place, with or without its name
export function marker(at: Animatable<Place>, { shape = 'dot', color, size = 14, stroke = '#ffffff', strokeWidth = 2, opacity = 1, appear, pulse = false, label, labelSide = 'right', labelStyle, gap = 6 }: MarkerOptions = {}): MapItem {
  return {
    kind: 'marker',
    draw(ctx, frame) {
      const since = appear === undefined ? Infinity : frame.time - appear, alpha = clamp(now(opacity, frame)) * (since < 0 ? 0 : clamp(since / 0.15));
      if (alpha <= 0) return;
      const point = frame.project(now(at, frame));
      if (!point) return;
      const paint = now(color ?? frame.style.accent, frame), across = now(size, frame), pop = since < 0.4 ? easeOutBack(clamp(since / 0.4)) : 1, r = (across / 2) * pop;
      ctx.save();
      const base = ctx.globalAlpha;
      ctx.globalAlpha = base * alpha;
      if (pulse) {
        const { every = 1.8, reach = 3.2, color: ring = paint } = pulse === true ? {} : pulse, clock = appear === undefined ? frame.time : since;
        for (const lag of [0, 0.5]) {
          const part = (((clock / every - lag) % 1) + 1) % 1;
          if (clock / every - lag < 0) continue;
          ctx.beginPath();
          ctx.arc(point[0], point[1], (across / 2) * (1 + part * (reach - 1)), 0, Math.PI * 2);
          ctx.strokeStyle = ring;
          ctx.lineWidth = 2;
          ctx.globalAlpha = base * alpha * (1 - part) * 0.7;
          ctx.stroke();
        }
        ctx.globalAlpha = base * alpha;
      }
      ctx.fillStyle = paint;
      ctx.strokeStyle = shape === 'ring' ? paint : stroke || 'transparent';
      ctx.lineWidth = shape === 'ring' ? Math.max(2, across * 0.22) : strokeWidth;
      ctx.beginPath();
      let top = r, side = r;
      if (shape === 'dot' || shape === 'ring') ctx.arc(point[0], point[1], r, 0, Math.PI * 2);
      else if (shape === 'square') ctx.rect(point[0] - r, point[1] - r, r * 2, r * 2);
      else if (shape === 'diamond') { ctx.moveTo(point[0], point[1] - r * 1.25); ctx.lineTo(point[0] + r * 1.25, point[1]); ctx.lineTo(point[0], point[1] + r * 1.25); ctx.lineTo(point[0] - r * 1.25, point[1]); ctx.closePath(); side = r * 1.25; }
      if (shape === 'pin') {
        // (drawn 22 units tall for a size of 14, its tip on the place)
        const k = (across / 14) * pop;
        ctx.save();
        ctx.translate(point[0], point[1]);
        ctx.scale(k, k);
        ctx.fill(PIN);
        if (stroke) { ctx.lineWidth = strokeWidth / k; ctx.stroke(PIN); }
        ctx.beginPath();
        ctx.arc(0, -15, 2.6, 0, Math.PI * 2);
        ctx.fillStyle = stroke || '#ffffff';
        ctx.fill();
        ctx.restore();
        top = 22 * k; side = 7 * k;
      } else if (shape !== 'none') {
        if (shape !== 'ring') ctx.fill();
        if (shape === 'ring' || stroke) ctx.stroke();
      } else { top = 0; side = 0; }
      ctx.restore();
      if (label) {
        const words: LabelStyle = { ...frame.style.cityLabel, size: frame.style.cityLabel.size * 1.15, weight: 600, ...labelStyle }, away = shape === 'none' ? 0 : gap;
        const [x, y, align, baseline]: [number, number, 'left' | 'center' | 'right', 'top' | 'middle' | 'bottom'] =
          labelSide === 'left' ? [point[0] - side - away, point[1] - (shape === 'pin' ? top * 0.6 : 0), 'right', 'middle']
            : labelSide === 'top' ? [point[0], point[1] - top - away, 'center', 'bottom']
              : labelSide === 'bottom' ? [point[0], point[1] + (shape === 'pin' ? 0 : top) + away, 'center', 'top']
                : [point[0] + side + away, point[1] - (shape === 'pin' ? top * 0.6 : 0), 'left', 'middle'];
        writeLabel(ctx, label, x, y, words, frame.style.font, { align, baseline, alpha: alpha * clamp(since === Infinity ? 1 : (since - 0.1) / 0.25) });
      }
    }
  };
}

// ---- writing on the ground --------------------------------------------------------------------------------------------
export interface CaptionOptions {
  // lying on the map, turning with it and leaning away with it as the camera leans. False: standing at its place,
  // facing the viewer. Default true
  flat?: boolean;
  size?: Animatable<number>;               // the height of its letters, in units. Default 30
  // the zoom at which it is that size: given one it is part of the map, larger as the camera comes in and smaller
  // as it pulls back. Default: the same size whatever the zoom
  zoom?: number;
  color?: Animatable<string>;              // Default: the style's country labels'
  opacity?: Animatable<number>;
  appear?: number;                         // the second it fades in, over `fade` seconds. Default: there from the start
  fade?: number;                           // Default 0.5
  turn?: number;                           // degrees clockwise from the map's east. Default 0
  weight?: number | string;                // Default 800
  spacing?: number;                        // between letters, as a part of their height. Default 0.3
  uppercase?: boolean;                     // Default true
  italic?: boolean;
  halo?: string | false;                   // Default false
  haloWidth?: number;
  font?: string;                           // Default: the style's
}
// Words written across the map itself: a country's name lying over its land, as large as the land
export function caption(at: Animatable<Place>, text: Animatable<string>, { flat = true, size = 30, zoom, color, opacity = 1, appear, fade = 0.5, turn = 0, weight = 800, spacing = 0.3, uppercase = true, italic = false, halo = false, haloWidth = 3, font }: CaptionOptions = {}): MapItem {
  return {
    kind: 'caption', under: false,
    draw(ctx, frame) {
      const alpha = clamp(now(opacity, frame)) * (appear === undefined ? 1 : clamp((frame.time - appear) / Math.max(1e-9, fade)));
      if (alpha <= 0) return;
      const place = now(at, frame), height = now(size, frame) * (zoom === undefined ? 1 : 2 ** (frame.view.zoom - zoom));
      if (!(height > 0.5)) return;
      ctx.save();
      if (flat) {
        const ground = frame.ground(place);
        if (!ground) { ctx.restore(); return; }
        ctx.transform(...ground);
      } else {
        const point = frame.project(place);
        if (!point) { ctx.restore(); return; }
        ctx.translate(point[0], point[1]);
      }
      if (turn) ctx.rotate((turn * Math.PI) / 180);
      // (letters are set at a fixed size and scaled, so that they keep their shapes however large the map makes them)
      const set = Math.min(height, 160), k = height / set;
      ctx.scale(k, k);
      writeLabel(ctx, now(text, frame), 0, 0, { color: now(color ?? frame.style.countryLabel.color, frame), halo, haloWidth: haloWidth / k, size: set, weight, italic, uppercase, spacing: spacing * set }, font ?? frame.style.font, { alpha });
      ctx.restore();
    }
  };
}

// ---- routes -----------------------------------------------------------------------------------------------------------
export interface RouteOptions {
  color?: Animatable<string>;              // Default: the style's accent
  width?: number;                          // Default 3
  dash?: readonly number[];
  dashSpeed?: number;                      // units a second the dashes travel along it. Default 0
  opacity?: Animatable<number>;
  // how much of it is drawn, 0 to 1…
  progress?: Animatable<number>;
  // …or simply when it draws itself: from `start`, over `duration` seconds
  draw?: { start?: number; duration?: number; ease?: EaseLike };
  // how much of it stays drawn behind its head, as a part of its length: under 1 it is a comet. Default 1
  trail?: number;
  fade?: boolean;                          // the trail thins out towards its tail. Default: true when `trail` is under 1
  // 'geodesic' is the shortest way over the globe, which most maps show as a curve; 'arc' is a curve in the picture
  // from each stop to the next, the classic flight-map look; 'straight' is a ruler line in the picture
  path?: 'geodesic' | 'arc' | 'straight';  // Default 'geodesic'
  bend?: number;                           // for 'arc': how far it bows, as a part of its length. Default 0.2
  head?: 'none' | 'dot' | 'arrow' | 'plane';   // what leads it. Default 'none'
  headSize?: number;                       // Default: four times the width
  headColor?: string;                      // Default: the route's
  glow?: number;                           // units of light round it. Default 0
  under?: boolean;
}
const PLANE = new Path2D('M12 0 L3 -1.6 L-2 -9 L-5 -9 L-2.6 -1.9 L-8 -1.4 L-10 -4 L-12 -4 L-10.6 0 L-12 4 L-10 4 L-8 1.4 L-2.6 1.9 L-5 9 L-2 9 L3 1.6 Z');
const ARROW = new Path2D('M8 0 L-6 -6.5 L-2.5 0 L-6 6.5 Z');

// the part of a line of points between two fractions of its length, and where and which way it ends
function cut(points: readonly Vec2[], from: number, to: number, distance: (a: Vec2, b: Vec2) => number, mix: (a: Vec2, b: Vec2, t: number) => Vec2): Vec2[] {
  const lengths = [0];
  for (let i = 1; i < points.length; i++) lengths.push(lengths[i - 1] + distance(points[i - 1], points[i]));
  const total = lengths[lengths.length - 1], a = from * total, b = to * total, out: Vec2[] = [];
  if (total <= 0 || b <= a) return out;
  for (let i = 1; i < points.length; i++) {
    const l0 = lengths[i - 1], l1 = lengths[i];
    if (l1 < a || l0 > b || l1 === l0) continue;
    if (!out.length) out.push(l0 >= a ? points[i - 1] : mix(points[i - 1], points[i], (a - l0) / (l1 - l0)));
    out.push(l1 <= b ? points[i] : mix(points[i - 1], points[i], (b - l0) / (l1 - l0)));
  }
  return out;
}
const flatDistance = (a: Vec2, b: Vec2) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const flatMix = (a: Vec2, b: Vec2, t: number): Vec2 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
const globeMix = (a: Vec2, b: Vec2, t: number): Vec2 => { const [lon, lat] = geoInterpolate([a[0], a[1]], [b[0], b[1]])(t); return [lon, lat]; };
const globeDistance = (a: Vec2, b: Vec2) => geoDistance([a[0], a[1]], [b[0], b[1]]);

// The points of a route over the globe: its stops, with enough between them that each short piece is nearly straight
export function geodesic(stops: readonly Place[], step = 1.5): LonLat[] {
  const places = stops.map(locate), out: LonLat[] = places.length ? [places[0]] : [];
  for (let i = 1; i < places.length; i++) {
    const a = places[i - 1], b = places[i], pieces = Math.max(1, Math.ceil(((globeDistance(a, b) * 180) / Math.PI) / step));
    for (let n = 1; n <= pieces; n++) out.push(n === pieces ? b : globeMix(a, b, n / pieces));
  }
  return out;
}

// A line through places, which can draw itself: a journey, a flight, a cable, a border walked
export function route(stops: readonly Place[] | Feature<LineString> | LineString, { color, width = 3, dash, dashSpeed = 0, opacity = 1, progress, draw, trail = 1, fade = trail < 1, path = 'geodesic', bend = 0.2, head = 'none', headSize, headColor, glow = 0, under = false }: RouteOptions = {}): MapItem {
  const places: readonly Place[] = Array.isArray(stops) ? (stops as readonly Place[]) : (((stops as Feature<LineString>).type === 'Feature' ? (stops as Feature<LineString>).geometry : (stops as LineString)).coordinates as unknown as LonLat[]);
  if (places.length < 2) throw new TenvideoError('route: give at least two places');
  const ease = toEase(draw?.ease, toEase('easeInOutCubic'));
  let over: LonLat[] | undefined;
  return {
    kind: 'route', under,
    draw(ctx, frame) {
      const alpha = clamp(now(opacity, frame));
      const done = clamp(progress !== undefined ? now(progress, frame) : draw ? ease(clamp((frame.time - (draw.start ?? 0)) / Math.max(1e-9, draw.duration ?? 1.5))) : 1);
      if (alpha <= 0 || done <= 0) return;
      const paint = now(color ?? frame.style.accent, frame), tail = Math.max(0, done - Math.max(0.001, trail));
      // the line as pieces to stroke, each with how visible it is, and where its head is and points
      const pieces: { run: () => void; alpha: number }[] = [], shades = fade ? 18 : 1;
      let tip: Vec2 | undefined, before: Vec2 | undefined;
      if (path === 'geodesic') {
        over ??= geodesic(places);
        for (let n = 0; n < shades; n++) {
          const a = tail + ((done - tail) * n) / shades, b = tail + ((done - tail) * (n + 1)) / shades, part = cut(over, a, b, globeDistance, globeMix);
          if (part.length < 2) continue;
          const line: LineString = { type: 'LineString', coordinates: part as unknown as number[][] };
          pieces.push({ run: () => frame.path(line), alpha: fade ? (n + 1) / shades : 1 });
          if (n === shades - 1) { tip = frame.project(part[part.length - 1] as LonLat); const back = frame.project(part[part.length - 2] as LonLat); before = back; }
        }
      } else {
        // (in the picture: from each stop that can be seen to the next, bowed or not)
        const flat: Vec2[] = [];
        for (let i = 1; i < places.length; i++) {
          const a = frame.project(places[i - 1]), b = frame.project(places[i]);
          if (!a || !b) continue;
          const length = flatDistance(a, b), bow = path === 'arc' ? bend * length : 0;
          // (bowed towards the top of the picture, whichever way it runs)
          const nx = -(b[1] - a[1]) / (length || 1), ny = (b[0] - a[0]) / (length || 1), sign = ny > 0 ? -1 : 1, cx = (a[0] + b[0]) / 2 + nx * bow * sign, cy = (a[1] + b[1]) / 2 + ny * bow * sign;
          const count = bow ? 48 : 1;
          for (let n = flat.length ? 1 : 0; n <= count; n++) { const t = n / count, u = 1 - t; flat.push([u * u * a[0] + 2 * u * t * cx + t * t * b[0], u * u * a[1] + 2 * u * t * cy + t * t * b[1]]); }
        }
        for (let n = 0; n < shades; n++) {
          const a = tail + ((done - tail) * n) / shades, b = tail + ((done - tail) * (n + 1)) / shades, part = cut(flat, a, b, flatDistance, flatMix);
          if (part.length < 2) continue;
          pieces.push({ run: () => { ctx.moveTo(part[0][0], part[0][1]); for (let i = 1; i < part.length; i++) ctx.lineTo(part[i][0], part[i][1]); }, alpha: fade ? (n + 1) / shades : 1 });
          if (n === shades - 1) { tip = part[part.length - 1]; before = part[part.length - 2]; }
        }
      }
      ctx.save();
      const base = ctx.globalAlpha;
      ctx.strokeStyle = paint;
      ctx.lineWidth = width;
      ctx.lineJoin = 'round';
      ctx.lineCap = dash || fade ? 'butt' : 'round';
      if (dash) { ctx.setLineDash([...dash]); ctx.lineDashOffset = -frame.time * dashSpeed; }
      if (glow > 0) { ctx.shadowColor = paint; ctx.shadowBlur = glow * frame.density; }
      for (const piece of pieces) {
        ctx.globalAlpha = base * alpha * piece.alpha;
        ctx.beginPath();
        piece.run();
        ctx.stroke();
      }
      ctx.setLineDash([]);
      if (head !== 'none' && tip && before) {
        const reach = headSize ?? width * 4, angle = Math.atan2(tip[1] - before[1], tip[0] - before[0]);
        ctx.globalAlpha = base * alpha;
        ctx.fillStyle = headColor ?? paint;
        ctx.translate(tip[0], tip[1]);
        if (head === 'dot') { ctx.beginPath(); ctx.arc(0, 0, reach / 2, 0, Math.PI * 2); ctx.fill(); }
        else { ctx.rotate(angle); ctx.scale(reach / (head === 'plane' ? 12 : 14), reach / (head === 'plane' ? 12 : 14)); ctx.fill(head === 'plane' ? PLANE : ARROW); }
      }
      ctx.restore();
    }
  };
}

// ---- numbers as circles -----------------------------------------------------------------------------------------------
export interface Bubble { at: Place; value: number; label?: string; color?: string }
export interface BubblesOptions {
  color?: string;                          // Default: the style's accent
  max?: number;                            // the radius of the largest, in units. Default 48
  domain?: number;                         // the value that radius stands for. Default: the largest value
  opacity?: number;                        // of their fill. Default 0.55
  stroke?: string | false;                 // Default: their own colour
  grow?: Animatable<number>;               // how much they have grown, 0 to 1 (a little over 1 for a bounce)
  stagger?: number;                        // …one after another, the largest first: seconds from the first starting to the last. Default 0
  labelStyle?: Partial<LabelStyle>;
}
// Circles whose areas are numbers: populations, sales, earthquakes
export function bubbles(data: readonly Bubble[], { color, max = 48, domain, opacity = 0.55, stroke, grow = 1, stagger = 0, labelStyle }: BubblesOptions = {}): MapItem {
  const order = [...data].sort((a, b) => b.value - a.value), most = domain ?? Math.max(1e-12, ...order.map(item => item.value));
  return {
    kind: 'bubbles',
    draw(ctx, frame) {
      ctx.save();
      const base = ctx.globalAlpha;
      order.forEach((item, n) => {
        const part = order.length > 1 ? n / (order.length - 1) : 0, grown = clamp(resolve(grow, frame.time - part * stagger, frame.info), 0, 1.5);
        const at = grown > 0 ? frame.project(item.at) : undefined;
        if (!at) return;
        const radius = Math.sqrt(Math.max(0, item.value) / most) * max * grown, paint = item.color ?? color ?? frame.style.accent;
        ctx.beginPath();
        ctx.arc(at[0], at[1], radius, 0, Math.PI * 2);
        ctx.globalAlpha = base * opacity;
        ctx.fillStyle = paint;
        ctx.fill();
        ctx.globalAlpha = base;
        if (stroke !== false) { ctx.strokeStyle = stroke ?? paint; ctx.lineWidth = 1.5; ctx.stroke(); }
        if (item.label) writeLabel(ctx, item.label, at[0], at[1], { ...frame.style.cityLabel, weight: 600, ...labelStyle }, frame.style.font, { alpha: clamp(grown * 2 - 1) });
      });
      ctx.restore();
    }
  };
}

// ---- day and night ----------------------------------------------------------------------------------------------------
// Where on Earth the sun is overhead at a moment (to about a degree: enough for a shadow line)
export function sunPosition(date: Date | number | string): LonLat {
  const ms = date instanceof Date ? date.getTime() : typeof date === 'number' ? date : Date.parse(date);
  if (!Number.isFinite(ms)) throw new TenvideoError(`map: '${String(date)}' is not a date`);
  const rad = Math.PI / 180, days = ms / 86400000 - 10957.5;      // since noon on 1 January 2000
  const g = (357.529 + 0.98560028 * days) * rad, L = (280.459 + 0.98564736 * days + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * rad, tilt = (23.439 - 0.00000036 * days) * rad;
  const ascension = Math.atan2(Math.cos(tilt) * Math.sin(L), Math.cos(L)) / rad, declination = Math.asin(Math.sin(tilt) * Math.sin(L)) / rad;
  const sidereal = (18.697374558 + 24.06570982441908 * days) * 15;
  return [((((ascension - sidereal) % 360) + 540) % 360) - 180, declination];
}
export interface NightOptions {
  date: Animatable<Date | number | string>;     // the moment: animate it (as milliseconds) and the shadow sweeps
  color?: string;                               // Default '#020617'
  opacity?: Animatable<number>;                 // of full night. Default 0.5
  twilight?: boolean;                           // a soft edge, as dusk is. Default true
}
// The half of the Earth where it is night
export function night({ date, color = '#020617', opacity = 0.5, twilight = true }: NightOptions): MapItem {
  return {
    kind: 'night', under: true,
    draw(ctx, frame) {
      const alpha = clamp(now(opacity, frame));
      if (alpha <= 0) return;
      const [lon, lat] = sunPosition(now(date, frame)), dark: LonLat = [lon + 180 > 180 ? lon - 180 : lon + 180, -lat];
      // (dusk in three steps: the sun 0, 6 and 12 degrees under the horizon)
      const bands = twilight ? [90, 84, 78] : [90];
      ctx.save();
      ctx.fillStyle = color;
      ctx.globalAlpha *= 1 - (1 - alpha) ** (1 / bands.length);
      for (const radius of bands) { ctx.beginPath(); frame.path(geoCircle().center([dark[0], dark[1]]).radius(radius).precision(2)()); ctx.fill(); }
      ctx.restore();
    }
  };
}

