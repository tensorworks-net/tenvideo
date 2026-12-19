// Maps: the Earth as a globe, a wall of styles and projections, a journey that draws itself, numbers on a map, a
// descent from a continent to a street, and countries as shapes that turn into each other.
//
//   npx tenvideo render examples/maps.ts
//   npx tenvideo render examples/maps.ts --set streets=false        (nothing is fetched: the descent stops at the city)
//   npx tenvideo render examples/maps.ts --set music=false
//   npx tenvideo render examples/maps.ts --comp routeFilm          the journey alone
//
// The descent's streets are OpenStreetMap's, fetched from OpenFreeMap as the render needs them and kept in the
// cache folder; everything else comes with @tensorworks-net/tenvideo-map.
//
// Every scene is exported, with its values as options:
//
//   import { descent, journey } from './maps.ts';
//   layer(journey({ stops: ['Cairo', 'Nairobi', 'Cape Town'], style: 'atlas' }), { duration: 9 })
//   layer(descent({ place: [-73.9857, 40.7484], name: 'Empire State Building', style: 'dark' }), { duration: 10 })
import {
  clipRect, composition, crossfade, fade, group, layer, linearGradient, morph, parseColor, path, pop, rect, sequence, solid, text, tween,
  type Composition, type Group, type Layer
} from '@tensorworks-net/tenvideo';
import {
  bubbles, choropleth, cities, countriesOf, flight, geodesic, highlight, map, mapPath, mapStyle, marker, night, route, streets as streetTiles,
  type LonLat, type MapOptions, type MapStyleLike, type Place, type ProjectionLike, type StyleName
} from '@tensorworks-net/tenvideo-map';
import { generate, song, type Style } from '@tensorworks-net/tenvideo-synth';

export const FRAME = { width: 1920, height: 1080 };
const FONT = 'Inter, sans-serif';

export interface Look {
  ink?: string;          // headings
  dim?: string;          // captions
  font?: string;
  band?: string | false; // a colour that fades down from the top behind the heading, for busy pictures. Default: none
}
const clear = (color: string) => { const [r, g, b] = parseColor(color); return `rgba(${r}, ${g}, ${b}, 0)`; };
// A scene's title and the line under it, top left
export function heading(title: string, caption: string, { ink = '#f8fafc', dim = '#a8b3c7', font = FONT, band = false }: Look = {}): Layer[] {
  return [
    ...(band ? [layer(rect({ size: [FRAME.width, 300], fill: linearGradient([[0, band], [0.55, band], [1, clear(band)]], { angle: 180 }) }), { name: 'band', anchor: [0, 0], position: [0, 0] })] : []),
    layer(text(title, { size: 76, weight: 700, fill: ink, font, letterSpacing: -1.5 }), { name: 'title', anchor: [0, 0], position: [96, 70], enter: fade({ duration: 0.4 }) }),
    layer(text(caption, { size: 32, weight: 500, fill: dim, font }), { name: 'caption', anchor: [0, 0], position: [99, 170], enter: fade({ duration: 0.4 }) })
  ];
}
// a style by name with the film's font in it
const styled = (style: StyleName | MapStyleLike, font: string, more: MapStyleLike = {}) => (typeof style === 'string' ? mapStyle(style, { font, ...more }) : mapStyle({ font, ...style }, more));

// ---- the Earth, turning -----------------------------------------------------------------------------------------------
export interface GlobeOptions extends Look {
  style?: StyleName | MapStyleLike;      // Default 'satellite'
  from?: LonLat;                         // what faces us at the start. Default [-50, 18]
  spin?: number;                         // degrees a second, eastward. Default 9
  date?: string | false;                 // the moment, for where night falls; false for no night. Default a June evening
  title?: string;
  caption?: string;
}
export function globe({ style = 'satellite', from = [-50, 18], spin = 9, date = '2026-06-21T19:00:00Z', title = 'Maps', caption = 'A module for Tenvideo', font = FONT, ...look }: GlobeOptions = {}): Group {
  return group({
    name: 'globe', size: FRAME, background: '#000',
    layers: [
      layer(map({
        name: 'earth', size: [1080, 1080], projection: 'globe', style: styled(style, font), padding: 70,
        center: time => [from[0] + time * spin, from[1]], scale: time => 1 + time * 0.012,
        show: date ? [night({ date, opacity: 0.62 })] : []
      }), { position: [1300, 540] }),
      ...heading(title, caption, { font, ...look })
    ]
  });
}

// ---- a wall of styles -------------------------------------------------------------------------------------------------
export interface Tile { style: StyleName; projection?: ProjectionLike; view?: Pick<MapOptions, 'fit' | 'center' | 'zoom' | 'labels'> }
export const TILES: Tile[] = [
  { style: 'light', projection: 'naturalEarth' },
  { style: 'dark', view: { fit: 'Europe', labels: { countries: true } } },
  { style: 'political', projection: 'robinson' },
  { style: 'atlas', projection: 'equirectangular', view: { fit: 'Africa', labels: true } },
  { style: 'blueprint', projection: 'globe', view: { center: [10, 30] } },
  { style: 'neon', projection: 'winkelTripel' },
  { style: 'ink', projection: 'conicEqualArea', view: { fit: 'Asia' } },
  { style: 'natural', projection: 'globe', view: { center: [-70, -12] } },
  { style: 'midnight', projection: 'equalEarth' },
  { style: 'pastel', view: { fit: 'South America', labels: { countries: true } } },
  { style: 'wire', projection: 'globe', view: { center: [100, 20] } },
  { style: 'papercut', view: { fit: ['Australia', 'New Zealand'] } }
];
export interface GalleryOptions extends Look {
  tiles?: Tile[];
  columns?: number;            // Default 4
  background?: string;
  title?: string;
  caption?: string;
}
export function gallery({ tiles = TILES, columns = 4, background = '#0b0f17', title = 'Any style, any projection', caption = 'Sixteen styles to start from; every colour and width can be changed', font = FONT, ...look }: GalleryOptions = {}): Group {
  const rows = Math.ceil(tiles.length / columns), gap = 28, left = 96, top = 250, width = (FRAME.width - left * 2 - gap * (columns - 1)) / columns, height = Math.min(width * 0.5625, (FRAME.height - top - 60 - (rows - 1) * (gap + 34)) / rows - 34);
  return group({
    name: 'gallery', size: FRAME, background,
    layers: [
      ...tiles.flatMap((tile, n) => {
        const x = left + (n % columns) * (width + gap), y = top + Math.floor(n / columns) * (height + gap + 34), start = 0.25 + n * 0.09;
        const name = typeof tile.projection === 'string' ? tile.projection : tile.projection?.name ?? 'mercator';
        return [
          // (drawn at twice the size and shown at half, so that lines and names are as fine as on a full-size map)
          layer(map({ name: tile.style, size: [width * 2, height * 2], style: styled(tile.style, font), projection: tile.projection, ...tile.view }), { anchor: [0, 0], position: [x, y], scale: 0.5, start, enter: pop({ duration: 0.45 }), mask: clipRect({ radius: 24 }) }),
          layer(text(`${tile.style}  ·  ${name}`, { size: 20, weight: 500, fill: look.dim ?? '#a8b3c7', font }), { anchor: [0, 0], position: [x + 4, y + height + 8], start: start + 0.15, enter: fade({ duration: 0.3 }) })
        ];
      }),
      ...heading(title, caption, { font, ...look })
    ]
  });
}

// ---- a journey ----------------------------------------------------------------------------------------------------------
export interface JourneyOptions extends Look {
  stops?: Place[];                       // Default: Lisbon to Warsaw
  countries?: string[];                  // picked out on the way. Default: none
  style?: StyleName | MapStyleLike;      // Default 'dark'
  projection?: ProjectionLike;
  arrive?: number;                       // the second the camera has come in from the whole world. Default 2.2
  travel?: number;                       // seconds the route takes to draw. Default 4
  title?: string;
  caption?: string;
}
export function journey({ stops = ['Lisbon', 'Madrid', 'Paris', 'Berlin', 'Warsaw'], countries = ['Portugal', 'Spain', 'France', 'Germany', 'Poland'], style = 'dark', projection = 'mercator', arrive = 2.2, travel = 4, title = 'Routes and markers', caption = 'The camera flies; the line draws itself; each place appears as it is reached', font = FONT, ...look }: JourneyOptions = {}): Group {
  // how far along the route each stop is, as a part of its whole length, so that its marker appears as the line gets there
  const way = geodesic(stops, 0.5), length = (points: LonLat[]) => points.slice(1).reduce((sum, point, n) => sum + Math.hypot((point[0] - points[n][0]) * Math.cos((point[1] * Math.PI) / 180), point[1] - points[n][1]), 0);
  const whole = length(way), reached = stops.map((_, n) => (n === 0 ? 0 : length(geodesic(stops.slice(0, n + 1), 0.5)) / whole));
  const look2 = styled(style, font, { countryLabel: { size: 17 } });
  return group({
    name: 'journey', size: FRAME,
    layers: [
      map({
        name: 'journey map', size: FRAME, style: look2, projection, labels: { countries: true },
        camera: flight([{ at: 0, fit: 'world', cover: true }, { at: arrive, fit: { type: 'MultiPoint', coordinates: way.map(point => [...point]) }, padding: 250 }]),
        show: [
          ...(countries.length ? [highlight(countries, { fill: look2.accent, opacity: tween(0, 0.22, { start: arrive - 0.6, duration: 0.8 }) })] : []),
          route(stops, { width: 5, glow: 12, head: 'arrow', headSize: 26, draw: { start: arrive, duration: travel, ease: 'linear' } }),
          ...stops.map((stop, n) => marker(stop, { label: typeof stop === 'string' ? stop : undefined, appear: arrive + travel * reached[n] - 0.1, pulse: n === stops.length - 1, size: 18, labelSide: n % 2 ? 'top' : 'bottom', labelStyle: { size: 26, color: '#ffffff', halo: 'rgba(0, 0, 0, 0.55)', haloWidth: 5 } }))
        ]
      }),
      ...heading(title, caption, { font, band: look2.background || '#000000', ...look })
    ]
  });
}

// The journey alone, as a film of its own
//   npx tenvideo render examples/maps.ts --comp routeFilm
//   npx tenvideo render examples/maps.ts --comp routeFilm --set stops='["Cairo","Nairobi","Cape Town"]' --set countries='[]' --set style=atlas
export function routeFilm({ seconds = 8.4, fps = 30, ...journeys }: JourneyOptions & { seconds?: number; fps?: number } = {}): Composition {
  return composition({ name: 'route', size: FRAME, fps, layers: [layer(journey(journeys), { duration: seconds })] });
}

// ---- numbers ------------------------------------------------------------------------------------------------------------
export interface FiguresOptions extends Look {
  region?: string;                       // the countries coloured: a continent or region. Default 'Europe'
  largest?: number;                      // how many of its cities get a circle. Default 14
  colors?: string[];                     // low to high
  style?: StyleName | MapStyleLike;      // Default 'light'
  title?: string;
  caption?: string;
}
// Countries coloured by their population and cities sized by theirs, from the figures that come with the module
export function figures({ region = 'Europe', largest = 14, colors = ['#eef2ff', '#a5b4fc', '#4f46e5', '#1e1b4b'], style = 'light', title = 'Numbers', caption = 'Countries coloured and cities sized by population (Natural Earth\'s estimates)', ink = '#0f172a', dim = '#475569', font = FONT }: FiguresOptions = {}): Group {
  const lands = countriesOf(region).filter(item => item.population > 0), codes = new Set(lands.map(item => item.a2));
  const people = Object.fromEntries(lands.map(item => [item.name, item.population])), least = Math.min(...lands.map(item => item.population)), most = Math.max(...lands.map(item => item.population));
  const towns = cities().filter(city => codes.has(city.country)).sort((a, b) => b.population - a.population).slice(0, largest);
  const millions = (count: number) => (count >= 1e6 ? `${Math.round(count / 1e6)} million` : `${Math.round(count / 1e3)} thousand`);
  return group({
    name: 'figures', size: FRAME,
    layers: [
      map({
        name: 'figures map', size: FRAME, style: styled(style, font, { accent: '#f97316' }), projection: { name: 'conicEqualArea', parallels: [43, 62] }, fit: region, padding: 90,
        show: [
          choropleth(people, { colors, scale: 'log', amount: tween(0, 1, { start: 0.5, duration: 0.5 }), stagger: 1.6 }),
          bubbles(towns.map(city => ({ at: city.at, value: city.population })), { max: 58, opacity: 0.6, grow: tween(0, 1, { start: 2.8, duration: 0.5, ease: 'easeOutBack' }), stagger: 1.2 })
        ]
      }),
      // the key: the colours from least to most
      layer(rect({ size: [360, 18], radius: 9, fill: linearGradient(colors, { angle: 90 }) }), { anchor: [0, 0], position: [99, 250], start: 0.6, enter: fade({ duration: 0.4 }) }),
      layer(text(millions(least), { size: 22, weight: 500, fill: dim, font }), { anchor: [0, 0], position: [99, 278], start: 0.6, enter: fade({ duration: 0.4 }) }),
      layer(text(millions(most), { size: 22, weight: 500, fill: dim, font }), { anchor: [1, 0], position: [459, 278], start: 0.6, enter: fade({ duration: 0.4 }) }),
      ...heading(title, caption, { ink, dim, font, band: '#ffffff' })
    ]
  });
}

// ---- from a continent to a street -----------------------------------------------------------------------------------------
export interface DescentOptions extends Look {
  place?: LonLat;                        // Default: the Eiffel Tower
  name?: string;
  from?: string;                         // what the camera starts on. Default 'Europe'
  style?: StyleName | MapStyleLike;      // Default 'light'
  streets?: boolean;                     // fetch OpenStreetMap's streets for the way down. Default true
  land?: number;                         // the second it arrives. Default 6.5
  zoom?: number;                         // how close it ends. Default 15.5 with streets, 7.5 without
  bearing?: number;                      // the compass direction that is up when it lands. Default -25
  title?: string;
  caption?: string;
}
export function descent({ place = [2.2945, 48.8584], name = 'Eiffel Tower', from = 'Europe', style = 'light', streets = true, land = 6.5, zoom = streets ? 15.5 : 7.5, bearing = streets ? -25 : 0, title = 'Down to the street', caption = streets ? 'OpenStreetMap, drawn in the map\'s own style' : 'Without streets, the world that comes with the module', ink = '#0f172a', dim = '#475569', font = FONT }: DescentOptions = {}): Group {
  return group({
    name: 'descent', size: FRAME,
    layers: [
      map({
        name: 'descent map', size: FRAME, style: styled(style, font, { accent: '#e11d48' }), labels: true, streets: streets ? streetTiles() : false,
        camera: flight([{ at: 0.4, fit: from }, { at: land, center: place, zoom, bearing, ease: 'easeInOutSine' }]),
        show: [marker(place, { shape: 'pin', size: 30, label: name, appear: land - 0.2, labelStyle: { size: 30, weight: 700 } })]
      }),
      ...heading(title, caption, { ink, dim, font, band: '#ffffff' })
    ]
  });
}

// ---- countries as shapes --------------------------------------------------------------------------------------------------
export interface ShapeOptions extends Look {
  color?: string;
  background?: string;
  size?: number;                         // of the box the country is fitted in. Default 640
  caption?: string;                      // Default: its name
}
// One country as a shape. Any two of these morph into each other: sequence([layer(countryShape('Italy')), morph({ align: true }), layer(countryShape('Japan'))])
export function countryShape(name: string, { color = '#f59e0b', background = '#0b0f17', size = 640, caption = name.toUpperCase(), dim = '#a8b3c7', font = FONT }: ShapeOptions = {}): Group {
  return group({
    name, size: FRAME, background,
    layers: [
      layer(path(mapPath(name, { size: [size, size], detail: '110m' }), { size: [size, size], fill: color }), { name: 'country', position: [FRAME.width / 2, 520] }),
      layer(text(caption, { size: 40, weight: 600, fill: dim, font, letterSpacing: 10 }), { name: 'name', position: [FRAME.width / 2, 940] })
    ]
  });
}
export interface ShapesOptions extends ShapeOptions {
  countries?: string[];
  colors?: string[];
  hold?: number;                         // seconds each has to itself. Default 0.9
  turn?: number;                         // seconds one takes to turn into the next. Default 1
}
export function shapes({ countries = ['Italy', 'Japan', 'Chile', 'India'], colors = ['#34d399', '#f87171', '#60a5fa', '#fbbf24'], hold = 0.9, turn = 1, title = 'Countries are shapes', line = 'Outlines for masks, and for morphing one into another', ...look }: ShapesOptions & { title?: string; line?: string } = {}): Group {
  return group({
    name: 'shapes', size: FRAME,
    layers: [
      sequence(countries.flatMap((name, n) => {
        const clip = layer(countryShape(name, { color: colors[n % colors.length], ...look }), { duration: hold + (n > 0 ? turn : 0) + (n < countries.length - 1 ? turn : 0) });
        return n ? [morph({ duration: turn, align: true, pairs: [['country', 'country']] }), clip] : [clip];
      })),
      // (over the whole run, so that it holds still while the countries turn)
      ...heading(title, line, look)
    ]
  });
}

export function endCard({ title = '@tensorworks-net/tenvideo-map', line = 'Natural Earth  ·  NASA Blue Marble  ·  OpenStreetMap', ink = '#f8fafc', dim = '#a8b3c7', font = FONT }: Look & { title?: string; line?: string } = {}): Group {
  return group({
    name: 'end', size: FRAME, background: '#06080c',
    layers: [
      layer(map({ size: FRAME, projection: 'naturalEarth', style: styled('dots', font, { background: '#06080c' }), padding: 120 }), { opacity: 0.55 }),
      layer(text(title, { size: 96, weight: 700, fill: ink, font, letterSpacing: -2 }), { position: [FRAME.width / 2, 500], enter: fade({ duration: 0.5 }) }),
      layer(text(line, { size: 30, weight: 500, fill: dim, font }), { position: [FRAME.width / 2, 600], start: 0.3, enter: fade({ duration: 0.5 }) })
    ]
  });
}

export interface MusicOptions {
  style?: Style;         // Default 'cinematic'
  seed?: number;
  volume?: number;
}
export function score({ style = 'cinematic', seed = 11, volume = 0.75 }: MusicOptions = {}): Layer {
  return layer(song(generate({ style, seed }), { name: style, loop: true, fadeIn: 0.5, fadeOut: 2 }), { name: 'music', volume });
}

export interface MapsFilmOptions extends Look {
  streets?: boolean;                     // fetch streets for the descent. Default true
  music?: boolean | MusicOptions;        // Default true
  turn?: number;                         // seconds each scene takes to give way to the next. Default 0.6
  fps?: number;                          // Default 30
}
export function mapsFilm({ streets = true, music = true, turn = 0.6, fps = 30, font = FONT }: MapsFilmOptions = {}): Composition {
  return composition({
    name: 'maps', size: FRAME, fps, background: '#000',
    layers: [
      solid('#000'),
      sequence([
        layer(globe({ font }), { duration: 5 }), crossfade({ duration: turn }),
        layer(gallery({ font }), { duration: 6 }), crossfade({ duration: turn }),
        layer(journey({ font }), { duration: 8.4 }), crossfade({ duration: turn }),
        layer(figures({ font }), { duration: 7 }), crossfade({ duration: turn }),
        layer(descent({ streets, font }), { duration: 9.4 }), crossfade({ duration: turn }),
        layer(shapes({ font }), {}), crossfade({ duration: turn }),
        layer(endCard({ font }), { duration: 3 })
      ]),
      ...(music ? [score(music === true ? {} : music)] : [])
    ]
  });
}

export default mapsFilm;
