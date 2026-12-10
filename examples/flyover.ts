// Flyover maps, the kind documentaries about places are made of: a camera that leans back over photographed
// land, turns round a place and flies on to the next; a border that traces itself round a country; names lying
// on the ground; a route with markers standing up from it; a descent to a single mountain, and to a street.
//
//   npx tenvideo render examples/flyover.ts
//   npx tenvideo render examples/flyover.ts --set tiles=false      (nothing is fetched: the photograph that comes with the module, from further off)
//   npx tenvideo render examples/flyover.ts --set music=false
//
// With tiles (the default) the land is NASA's Blue Marble and Landsat, its relief NASA's ASTER GDEM and the
// streets OpenStreetMap's from OpenFreeMap: fetched as the render needs them, and kept in the cache folder.
//
// The film is three calls of one function, `flyover`, with different values:
//
//   import { flyover } from './flyover.ts';
//   layer(flyover({ country: 'Italy', from: 'Europe', route: [{ at: 'Rome', name: 'Rome' }, { at: 'Naples', name: 'Naples' }] }))
import {
  clamp, composition, contrast, crossfade, fade, grain, group, layer, linearGradient, rect, saturate, sequence, solid, text, vignette,
  type Composition, type Effect, type Group, type Layer
} from '@tensorworks-net/tenvideo';
import {
  blueMarbleTiles, caption, flight, highlight, landsatTiles, locate, map, mapStyle, marker, route, streets as streetTiles,
  type FitTarget, type FlightStop, type LonLat, type MapItem, type MapStyle, type MapStyleLike, type Place, type StyleName
} from '@tensorworks-net/tenvideo-map';
import { endCard, FRAME, score, type MusicOptions } from './maps.ts';

const FONT = 'Inter, sans-serif';

// ---- the look ---------------------------------------------------------------------------------------------------------
export interface GradeOptions {
  saturation?: number;     // 1 is as it is. Default 0.88
  contrast?: number;       // Default 1.08
  vignette?: number;       // how dark the corners go, 0 to 1. Default 0.55
  grain?: number;          // Default 0.045
}
// What makes a map look filmed and not drawn: a little less colour, a little more contrast, dark corners, grain
export function grade({ saturation = 0.88, contrast: hard = 1.08, vignette: corners = 0.55, grain: noise = 0.045 }: GradeOptions = {}): Effect[] {
  return [saturate(saturation), contrast(hard), ...(corners > 0 ? [vignette({ amount: corners, size: 0.5 })] : []), ...(noise > 0 ? [grain({ amount: noise })] : [])];
}
// The photographed Earth: with tiles, Blue Marble far out and Landsat close in; without, the picture in the module
export function photographed({ tiles = true, font = FONT, ...changes }: MapStyleLike & { tiles?: boolean } = {}): MapStyle {
  return mapStyle('satellite', {
    font, border: 'rgba(255, 255, 255, 0.34)', borderWidth: 1, ...(tiles ? { imagery: [blueMarbleTiles(), landsatTiles()] } : {}),
    cityLabel: { color: '#ffffff', halo: 'rgba(0, 0, 0, 0.6)', weight: 700 }, ...changes
  });
}

// ---- words over the picture -------------------------------------------------------------------------------------------
export interface Line { title: string; line?: string; start: number; end: number }
export interface LinesOptions { ink?: string; dim?: string; font?: string; shade?: string | false }
// Titles in the lower left, each for its part of the shot, over a shade that keeps them readable
export function lines(items: readonly Line[], { ink = '#ffffff', dim = 'rgba(255, 255, 255, 0.78)', font = FONT, shade = 'rgba(0, 0, 0, 0.62)' }: LinesOptions = {}): Layer[] {
  const out: Layer[] = shade ? [layer(rect({ size: [FRAME.width, 380], fill: linearGradient([[0, 'rgba(0, 0, 0, 0)'], [1, shade]], { angle: 180 }) }), { name: 'shade', anchor: [0, 1], position: [0, FRAME.height] })] : [];
  for (const item of items) {
    const timing = { start: item.start, duration: item.end - item.start, enter: fade({ duration: 0.5 }), exit: fade({ duration: 0.4 }) };
    out.push(layer(text(item.title.toUpperCase(), { size: 58, weight: 800, fill: ink, font, letterSpacing: 3 }), { name: item.title, anchor: [0, 1], position: [96, item.line ? FRAME.height - 124 : FRAME.height - 84], ...timing }));
    if (item.line) out.push(layer(text(item.line, { size: 30, weight: 500, fill: dim, font }), { name: `${item.title} line`, anchor: [0, 1], position: [99, FRAME.height - 78], ...timing }));
  }
  return out;
}

// ---- the shot ---------------------------------------------------------------------------------------------------------
export interface Leaning { center?: Place; zoom?: number; pitch?: number; bearing?: number; turn?: number }
export interface Stop { at: Place; name?: string }
export interface Named { name: string; at: LonLat; size?: number }
export interface FlyoverOptions {
  country?: string;                        // Default 'Switzerland'
  label?: string | false;                  // written across it. Default: its name
  labelSize?: number;                      // …this tall when the camera is over the country. Default 46
  neighbours?: readonly Named[];           // names written on the land round it
  from?: FitTarget;                        // where the shot starts, seen from above. Default 'Europe'
  // over the country: where the camera settles and how far it turns while it is there
  over?: Leaning;                          // Default: the country's middle, zoom 7.3, leaning 58, turning 22 degrees
  route?: readonly Stop[];                 // a line drawn through places; the named ones get markers
  along?: Leaning;                         // where the camera is while the route draws. Default: its middle, a little closer
  peak?: ({ at: LonLat; name: string } & Leaning) | false;      // one place to end on, close (false: none)
  style?: StyleName | MapStyleLike;        // Default: the photographed Earth
  tiles?: boolean;                         // Default true. False: nothing is fetched, and the peak is seen from further off
  relief?: boolean | number;               // shaded relief over the land (it is fetched): true, or how strong. Default false
  streets?: boolean;                       // Default false
  labels?: boolean;                        // the map's own names of cities. Default false
  accent?: string;                         // the border. Default '#ffd166'
  line?: string;                           // the route. Default '#ff4d3d'
  // seconds: flying in, turning over the country, moving to the route, the route drawing, coming down to the peak, staying
  timing?: { arrive?: number; orbit?: number; travel?: number; ride?: number; descend?: number; stay?: number };
  // what is written in the lower left during each part (false for a part: the next part's is there from the start)
  titles?: { opening?: [string, string?] | false; country?: [string, string?]; route?: [string, string?]; peak?: [string, string?] } | false;
  grade?: GradeOptions | false;
  font?: string;
}
const within = (time: number, from: number, to: number, soft = 0.6) => clamp((time - from) / soft) * (1 - clamp((time - to) / soft));
const middle = (stops: readonly Stop[]): LonLat => { const all = stops.map(stop => locate(stop.at)); return [all.reduce((sum, at) => sum + at[0], 0) / all.length, all.reduce((sum, at) => sum + at[1], 0) / all.length]; };

// How long a flyover with these timings is, in seconds
export function flyoverLength({ country, timing = {}, route: stops, peak }: Pick<FlyoverOptions, 'country' | 'timing' | 'route' | 'peak'> = {}): number {
  const alpine = country === undefined || country === 'Switzerland', { arrive = 5, orbit = 6, travel = 3, ride = 4.5, descend = 5, stay = 5 } = timing;
  return arrive + orbit + ((stops ?? (alpine ? ALPINE.route : [])).length ? travel + ride : 0) + ((peak ?? (alpine ? ALPINE.peak : false)) ? descend + stay : 0);
}

const ALPINE: Required<Pick<FlyoverOptions, 'neighbours' | 'route' | 'peak'>> = {
  neighbours: [{ name: 'France', at: [4.7, 47.75] }, { name: 'Germany', at: [9.3, 48.5] }, { name: 'Italy', at: [9.5, 45.2] }, { name: 'Austria', at: [12.0, 47.3] }],
  route: [{ at: [8.54, 47.37], name: 'Zürich' }, { at: [8.31, 47.05] }, { at: [8.6, 46.64] }, { at: [8.57, 46.56], name: 'Gotthard Pass' }, { at: [9.02, 46.19] }, { at: [8.95, 46.0] }, { at: [9.19, 45.46], name: 'Milan' }],
  peak: { at: [7.6586, 45.9763], name: 'Matterhorn  ·  4,478 m' }
};

// One shot: from above a continent down to a leaning turn over a country, whose border traces itself; on along
// a route; and down to one place
export function flyover(options: FlyoverOptions = {}): Group {
  const alpine = options.country === undefined || options.country === 'Switzerland';
  const {
    country = 'Switzerland', label = country, labelSize = 46, neighbours = alpine ? ALPINE.neighbours : [], from = 'Europe', over = {}, route: stops = alpine ? ALPINE.route : [], along = {},
    peak: summit = alpine ? ALPINE.peak : false, tiles = true, relief = false, streets = false, labels = false, accent = '#ffd166', line = '#ff4d3d', timing = {}, titles = {}, grade: graded = {}, font = FONT
  } = options;
  const style = options.style === undefined ? photographed({ tiles, font }) : typeof options.style === 'string' ? mapStyle(options.style, { font }) : mapStyle({ font, ...options.style });
  const peak = summit || undefined, { arrive = 5, orbit = 6, travel = 3, ride = 4.5, descend = 5, stay = 5 } = timing, length = flyoverLength({ timing, route: stops, peak: summit });
  // when each part starts
  const turning = arrive, leaving = turning + orbit, riding = leaving + (stops.length ? travel : 0), descending = riding + (stops.length ? ride : 0), landed = descending + (peak ? descend : 0);

  const home = over.center ?? country, zoom = over.zoom ?? 7.3, pitch = over.pitch ?? 58, bearing = over.bearing ?? 12, turn = over.turn ?? 22;
  const path: FlightStop[] = [
    { at: 0.5, fit: from, cover: true, pitch: 0, bearing: 0 },
    { at: turning, center: home, zoom, pitch, bearing, ease: 'easeInOutSine' },
    { at: leaving, center: home, zoom: zoom + 0.12, pitch: pitch + 2, bearing: bearing + turn, path: 'direct', ease: 'easeInOutSine' }
  ];
  if (stops.length) {
    const view = { center: along.center ?? middle(stops), zoom: along.zoom ?? zoom + 0.9, pitch: along.pitch ?? pitch + 4, bearing: along.bearing ?? bearing + turn - 30 };
    path.push({ at: riding, ...view, path: 'direct', ease: 'easeInOutSine' }, { at: descending, ...view, zoom: view.zoom + 0.1, bearing: view.bearing + (along.turn ?? 8), path: 'direct', ease: 'easeInOutSine' });
  }
  if (peak) {
    // (without tiles the picture is good to about a country's width, so the camera stays that far off)
    const close = tiles ? (peak.zoom ?? 11.2) : Math.min(peak.zoom ?? 11.2, zoom + 0.8), lean = peak.pitch ?? 68, facing = peak.bearing ?? 150;
    path.push({ at: landed, center: peak.at, zoom: close, pitch: lean, bearing: facing, ease: 'easeInOutSine' }, { at: length, center: peak.at, zoom: close + 0.15, pitch: lean, bearing: facing + (peak.turn ?? 28), path: 'direct', ease: 'easeInOutSine' });
  }

  // the country: its border traced, its land lit a little, its name across it; all gone before the descent
  const shown = (time: number) => within(time, turning - 0.4, peak ? descending + 0.6 : Infinity, 0.9);
  const show: MapItem[] = [
    highlight(country, { fill: accent, opacity: time => 0.16 * within(time, turning + 0.9, peak ? descending : Infinity, 1.2) }),
    highlight(country, { fill: false, stroke: accent, strokeWidth: 3.5, glow: 18, trace: { start: turning - 0.4, duration: 2.4 }, opacity: shown, over: true })
  ];
  for (const [n, place] of neighbours.entries()) show.push(caption(place.at, place.name, { size: place.size ?? labelSize * 0.62, zoom, color: 'rgba(255, 255, 255, 0.82)', weight: 700, opacity: time => within(time, turning + 1.4 + n * 0.25, peak ? descending : Infinity, 0.7) }));
  if (label) show.push(caption(home, label, { size: labelSize, zoom, spacing: 0.16, color: '#ffffff', opacity: time => within(time, turning + 0.9, stops.length ? riding - 0.6 : peak ? descending : Infinity, 0.7) }));
  if (stops.length) {
    show.push(route(stops.map(stop => stop.at), { color: line, width: 5, glow: 12, head: 'arrow', draw: { start: riding - 0.5, duration: ride - 0.4, ease: 'easeInOutSine' }, opacity: time => within(time, riding - 0.5, peak ? descending + 0.8 : Infinity) }));
    const named = stops.map((stop, n) => ({ ...stop, share: n / Math.max(1, stops.length - 1) })).filter(stop => stop.name);
    for (const stop of named) {
      // (each stands up as the line reaches it)
      const appear = riding - 0.5 + stop.share * (ride - 0.4) * 0.92;
      show.push(marker(stop.at, { shape: 'ring', color: '#ffffff', size: 18, label: stop.name, labelSide: stop.share > 0.5 ? 'left' : 'right', gap: 10, appear, labelStyle: { size: 30, weight: 800, color: '#ffffff', halo: 'rgba(0, 0, 0, 0.65)', haloWidth: 5 }, opacity: time => 1 - clamp((time - (peak ? descending + 0.4 : Infinity)) / 0.6) }));
    }
  }
  if (peak) show.push(marker(peak.at, { shape: 'pin', color: line, size: 34, label: peak.name, gap: 12, appear: landed - 0.6, labelStyle: { size: 34, weight: 800, color: '#ffffff', halo: 'rgba(0, 0, 0, 0.65)', haloWidth: 5 } }));

  const words: Line[] = [];
  if (titles !== false) {
    const { opening = ['Flyover maps', 'A camera that leans back, turns and flies'], country: second = ['Borders that draw themselves', 'and names that lie on the land'], route: third = ['Routes and markers', 'standing up from the map as it leans'], peak: fourth = ['Down to one mountain', 'Landsat and Blue Marble from NASA, thirty metres to a pixel'] } = titles;
    if (opening) words.push({ title: opening[0], line: opening[1], start: 0.4, end: turning - 0.6 });
    words.push({ title: second[0], line: second[1], start: opening ? turning + 0.3 : 0.4, end: stops.length ? riding - 0.9 : peak ? descending : length });
    if (stops.length) words.push({ title: third[0], line: third[1], start: riding - 0.4, end: peak ? descending + 0.4 : length });
    if (peak) words.push({ title: fourth[0], line: fourth[1], start: landed - 1.2, end: length });
  }
  return group({
    name: `flyover ${country}`, size: FRAME, duration: length, background: '#000',
    layers: [
      layer(map({
        name: `${country} from the air`, size: FRAME, style, camera: flight(path), labels: labels ? { cities: true } : false,
        relief: relief === false ? false : relief === true ? true : { strength: relief }, streets: streets ? streetTiles() : false, show
      }), { effects: graded === false ? [] : grade(graded) }),
      ...lines(words, { font })
    ]
  });
}

// ---- a street, circled ------------------------------------------------------------------------------------------------
export interface CircleOptions {
  place?: LonLat;                // Default: the Empire State Building
  name?: string;
  style?: StyleName | MapStyleLike;      // Default 'dark'
  zoom?: number;                 // Default 15.2
  pitch?: number;                // Default 62
  bearing?: number;              // where it starts. Default 29 (Manhattan's streets, square on)
  turn?: number;                 // degrees a second. Default 7
  duration?: number;             // Default 7
  title?: [string, string?] | false;
  grade?: GradeOptions | false;
  font?: string;
}
// The camera circling one address, low, over OpenStreetMap's streets drawn in a style
export function circle({ place = [-73.9857, 40.7484], name = 'Empire State Building', style = 'dark', zoom = 15.2, pitch = 62, bearing = 29, turn = 7, duration = 7, title = ['Any style, down to the street', 'OpenStreetMap, leaning with the rest'], grade: graded = { saturation: 1, vignette: 0.45 }, font = FONT }: CircleOptions = {}): Group {
  return group({
    name: 'circle', size: FRAME, duration, background: '#000',
    layers: [
      layer(map({
        name: 'street from the air', size: FRAME, style: typeof style === 'string' ? mapStyle(style, { font }) : mapStyle({ font, ...style }), streets: streetTiles(), labels: true,
        center: place, zoom: time => zoom + time * 0.02, pitch, bearing: time => bearing + time * turn,
        show: [marker(place, { shape: 'pin', size: 34, label: name, gap: 12, appear: 0.8, labelStyle: { size: 32, weight: 800 } })]
      }), { effects: graded === false ? [] : grade(graded) }),
      ...(title ? lines([{ title: title[0], line: title[1], start: 0.3, end: duration }], { font }) : [])
    ]
  });
}

// ---- the film ---------------------------------------------------------------------------------------------------------
export interface FlyoverFilmOptions {
  tiles?: boolean;               // Default true. False: nothing is fetched (and no relief or street scenes)
  music?: boolean | MusicOptions;
  turn?: number;                 // seconds each scene takes to become the next. Default 0.7
  fps?: number;
  font?: string;
}
export function flyoverFilm({ tiles = true, music = true, turn = 0.7, fps = 30, font = FONT }: FlyoverFilmOptions = {}): Composition {
  const japan: FlyoverOptions = {
    country: 'Japan', label: 'Japan', labelSize: 70, from: [118, 22, 152, 48], over: { center: [137.6, 36.0], zoom: 6.4, pitch: 56, bearing: -24, turn: 20 }, style: 'documentary', relief: tiles ? 0.85 : false, tiles,
    route: [{ at: [139.767, 35.681], name: 'Tokyo' }, { at: [138.39, 34.975] }, { at: [136.88, 35.17], name: 'Nagoya' }, { at: [135.76, 35.0] }, { at: [135.5, 34.73], name: 'Osaka' }], along: { center: [137.6, 35.1], zoom: 7.6, pitch: 60, bearing: -8 },
    timing: { arrive: 3.6, orbit: 3.4, travel: 2.4, ride: 4 }, accent: '#ffffff', grade: { saturation: 1, vignette: 0.5 },
    titles: { opening: false, country: ['Or drawn, in any style', 'with the shape of the land laid over it'], route: ['Shaded relief', 'ASTER GDEM from NASA, over any colours'] }
  };
  return composition({
    name: 'flyover', size: FRAME, fps, background: '#000',
    layers: [
      solid('#000'),
      sequence([
        layer(flyover({ tiles, font })), crossfade({ duration: turn }),
        layer(flyover({ ...japan, font })), crossfade({ duration: turn }),
        ...(tiles ? [layer(circle({ font })), crossfade({ duration: turn })] : []),
        layer(endCard({ font, title: 'Flyover maps', line: '@tensorworks-net/tenvideo-map  ·  NASA Blue Marble, Landsat, ASTER GDEM  ·  OpenStreetMap' }), { duration: 3 })
      ]),
      ...(music ? [score(music === true ? { seed: 23 } : music)] : [])
    ]
  });
}
export default flyoverFilm;
