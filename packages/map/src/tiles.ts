// Map tiles: the detail the module does not carry itself, fetched as a render needs it and kept on disk. Two kinds:
//
//   rasterTiles(url)   pictures (satellite photographs, any "XYZ" tile service), drawn as they are
//   streets()          OpenStreetMap as vector tiles (from OpenFreeMap unless told otherwise): water, parks,
//                      buildings, roads, railways and place names, drawn in the map's own style
//
// Tiles are cut for the web's Mercator projection, so both need the map to be 'mercator'. Whoever serves the
// tiles has terms: the ones named here are free to use with credit, which the map writes in its corner.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { threadId } from 'node:worker_threads';
import { VectorTile } from '@mapbox/vector-tile';
import { clamp, createCanvas, defaultCacheDir, TenvideoError, loadImage, mixColor, Path2D, type Canvas, type Context2D, type Image, type Logger, type Path, type Size } from '@tensorworks-net/tenvideo';
import { PbfReader } from 'pbf';
import { labelWidth, writeLabel } from './labels.ts';
import type { View } from './projection.ts';
import type { MapStyle } from './style.ts';

export interface TileSet {
  readonly kind: 'raster' | 'vector';
  // 'https://…/{z}/{x}/{y}.png', or for vector tiles the address of a TileJSON that names one
  readonly url: string;
  readonly minZoom: number;
  readonly maxZoom: number;          // the deepest level it has: closer than that, its tiles are enlarged
  readonly attribution: string;      // the credit its terms ask for
  // picture tiles only. `from`: the zoom they come in at, over one level (before it, what is beneath shows).
  // `key`: 'black' makes what is black in them clear, for pictures that are black where they have nothing;
  // 'relief' reads grey shaded relief as shadow and light (darker than `flat` is shadow, lighter is light)
  readonly from?: number;
  readonly key?: 'black' | 'relief';
  readonly flat?: number;            // for 'relief': the grey of level ground, 0 to 255. Default 142
  // 'land': shown over the land only (as the module's own coastlines have it), for pictures that have nothing
  // good over the sea
  readonly over?: 'land';
  // fetches one tile's bytes in place of the network (undefined: there is no such tile). For tests, and for tiles
  // that come from somewhere other than a URL
  readonly fetch?: (url: string) => Promise<Uint8Array | undefined>;
}
export interface TileOptions { minZoom?: number; maxZoom?: number; attribution?: string; fetch?: TileSet['fetch']; from?: number; key?: 'black' | 'relief'; flat?: number; over?: 'land' }

// Pictures as tiles from any service that cuts them the usual way. Mind the service's terms: many (OpenStreetMap's
// own among them) do not allow fetching in bulk
export const rasterTiles = (url: string, { minZoom = 0, maxZoom = 19, attribution = '', fetch, from, key, flat, over }: TileOptions = {}): TileSet => ({ kind: 'raster', url, minZoom, maxZoom, attribution, fetch, from, key, flat, over });
// NASA's Blue Marble as tiles, good to about zoom 9: for coming closer than the picture that comes with the module allows
export const blueMarbleTiles = (options: TileOptions = {}): TileSet =>
  rasterTiles('https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/BlueMarble_ShadedRelief_Bathymetry/default/GoogleMapsCompatible_Level8/{z}/{y}/{x}.jpeg', { maxZoom: 8, attribution: 'Imagery: NASA GIBS', ...options });
const GIBS = 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best';
// Landsat's photographs of the land (NASA and the USGS, the year 2000, 30 metres to a pixel), good to about zoom
// 13: for coming close. They have nothing good over the sea, so they are shown over the land only and go over
// Blue Marble: imagery: [blueMarbleTiles(), landsatTiles()]
export const landsatTiles = (options: TileOptions = {}): TileSet =>
  rasterTiles(`${GIBS}/Landsat_WELD_CorrectedReflectance_TrueColor_Global_Annual/default/2000-12-01/GoogleMapsCompatible_Level12/{z}/{y}/{x}.jpeg`, { maxZoom: 12, from: 6.5, key: 'black', over: 'land', attribution: 'Landsat WELD (NASA, USGS)', ...options });
// The shape of the land as light and shadow (ASTER GDEM, 30 metres to a pixel), good to about zoom 13: what
// map({ relief: true }) lays over the land of any style
export const reliefTiles = (options: TileOptions = {}): TileSet =>
  rasterTiles(`${GIBS}/ASTER_GDEM_Greyscale_Shaded_Relief/default/GoogleMapsCompatible_Level12/{z}/{y}/{x}.jpeg`, { maxZoom: 12, key: 'relief', attribution: 'ASTER GDEM (METI, NASA)', ...options });
export interface StreetOptions extends TileOptions {
  url?: string;          // a TileJSON address or a tile template, in the OpenMapTiles schema. Default: OpenFreeMap's
  from?: number;         // the zoom streets take over from the module's own world at, over one level. Default 5
}
export interface StreetSet extends TileSet { readonly from: number }
export const streets = ({ url = 'https://tiles.openfreemap.org/planet', from = 5, minZoom = 0, maxZoom = 14, attribution = '© OpenStreetMap contributors · OpenMapTiles · OpenFreeMap', fetch }: StreetOptions = {}): StreetSet =>
  ({ kind: 'vector', url, minZoom, maxZoom, attribution, fetch, from });

// ---- fetching and keeping ---------------------------------------------------------------------------------------------
const WORLD = 256;
// Writes a file whole or not at all: under a name of this writer's own first, then renamed into place. Renders in
// other processes and threads share the cache folder and may fetch the same tile at the same moment: with one
// temporary name for all, one's rename would take away the file the other was about to rename.
let writes = 0;
function keep(file: string, bytes: Uint8Array | string): void {
  mkdirSync(dirname(file), { recursive: true });
  const partial = `${file}.${process.pid}-${threadId}-${writes++}.part`;
  writeFileSync(partial, bytes);
  try { renameSync(partial, file); }
  catch (error) {
    // (where a rename cannot replace a file, another writer has just put the same one there)
    rmSync(partial, { force: true });
    if (!existsSync(file)) throw error;
  }
}
interface Address { z: number; x: number; y: number }
export interface TileContext { cacheDir?: string; log?: Logger; signal?: AbortSignal; reuse?: boolean }

export class TileStore {
  readonly set: TileSet;
  private template: string | undefined;
  private readonly dir: string;
  private readonly context: TileContext;
  private readonly waiting = new Map<string, Promise<Uint8Array | undefined>>();
  maxZoom: number;
  fetched = 0;

  constructor(set: TileSet, context: TileContext = {}) {
    this.set = set;
    this.context = context;
    this.maxZoom = set.maxZoom;
    this.dir = join(context.cacheDir ?? defaultCacheDir(), 'map', 'tiles', createHash('sha256').update(set.url).digest('hex').slice(0, 12));
    if (set.url.includes('{z}')) this.template = set.url;
  }
  private async download(url: string): Promise<Uint8Array | undefined> {
    if (this.set.fetch) return this.set.fetch(url);
    let last: unknown;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const reply = await fetch(url, { headers: { 'User-Agent': 'tenvideo-map' }, signal: this.context.signal });
        if (reply.status === 404 || reply.status === 204) return undefined;
        if (!reply.ok) throw new Error(`the server answered ${reply.status}`);
        return new Uint8Array(await reply.arrayBuffer());
      } catch (error) {
        last = error;
        if (this.context.signal?.aborted) break;
        await new Promise(done => setTimeout(done, 400 * (attempt + 1)));
      }
    }
    throw new TenvideoError(`map: could not fetch ${url}: ${(last as Error)?.message ?? last}. Tiles already fetched are kept in ${this.dir}`);
  }
  // the tile address template: the set's own, or the one its TileJSON names (kept for a month, or for good with --reuse)
  private async resolve(): Promise<string> {
    if (this.template) return this.template;
    const file = join(this.dir, 'tilejson.json');
    let kept: { tiles: string[]; maxzoom?: number } | undefined;
    try { if (this.context.reuse || Date.now() - statSync(file).mtimeMs < 30 * 86400000) kept = JSON.parse(readFileSync(file, 'utf8')); } catch { /* not kept yet */ }
    if (!kept) {
      try {
        const bytes = await this.download(this.set.url);
        if (!bytes) throw new TenvideoError(`map: nothing at ${this.set.url}`);
        kept = JSON.parse(Buffer.from(bytes).toString('utf8'));
        keep(file, JSON.stringify(kept));
      } catch (error) {
        // (without the network, an old one is better than none)
        try { kept = JSON.parse(readFileSync(file, 'utf8')); } catch { throw error; }
      }
    }
    if (!kept?.tiles?.[0]) throw new TenvideoError(`map: ${this.set.url} is not a TileJSON (it names no tiles)`);
    if (typeof kept.maxzoom === 'number') this.maxZoom = Math.min(this.set.maxZoom, kept.maxzoom);
    return (this.template = kept.tiles[0]);
  }
  // One tile's bytes: from disk if it was ever fetched, else from its server (and then kept). Undefined: no such tile
  get({ z, x, y }: Address): Promise<Uint8Array | undefined> {
    const key = `${z}/${x}/${y}`;
    let pending = this.waiting.get(key);
    if (!pending) {
      pending = (async () => {
        const template = await this.resolve(), file = join(this.dir, createHash('sha256').update(template).digest('hex').slice(0, 8), `${z}`, `${x}`, `${y}`);
        try { const bytes = readFileSync(file); return bytes.length ? bytes : undefined; } catch { /* not fetched yet */ }
        const bytes = await this.download(template.replace('{z}', `${z}`).replace('{x}', `${x}`).replace('{y}', `${y}`));
        this.fetched++;
        // (whole or not at all, so a render stopped half way leaves no half tile, and one beside it reads none)
        keep(file, bytes ?? new Uint8Array(0));
        return bytes;
      })();
      this.waiting.set(key, pending);
      pending.then(() => { if (this.waiting.size > 512) this.waiting.delete(this.waiting.keys().next().value!); }, () => this.waiting.delete(key));
    }
    return pending;
  }
}

// a small cache of things made from tiles (decoded pictures, parsed vectors), the least recently used dropped first
class Kept<T> {
  private readonly items = new Map<string, T>();
  private readonly limit: number;
  constructor(limit: number) { this.limit = limit; }
  get(key: string): T | undefined { const item = this.items.get(key); if (item !== undefined) { this.items.delete(key); this.items.set(key, item); } return item; }
  set(key: string, item: T): void { this.items.set(key, item); if (this.items.size > this.limit) this.items.delete(this.items.keys().next().value!); }
}

// ---- which tiles a view needs -----------------------------------------------------------------------------------------
const mercatorY = (lat: number) => (1 - Math.log(Math.tan(Math.PI / 4 + (clamp(lat, -85.0511, 85.0511) * Math.PI) / 360)) / Math.PI) / 2;
interface Cover { level: number; side: number; cx: number; cy: number; tiles: Address[] }
// The tiles of a level that a view shows: `side` is a tile's width in units and (cx, cy) the view's middle, in the
// units of the whole world at this zoom
function cover(view: View, size: Size, level: number): Cover {
  const worldSize = WORLD * 2 ** view.zoom, count = 2 ** level, side = worldSize / count, cx = ((view.center[0] + 180) / 360) * worldSize, cy = mercatorY(view.center[1]) * worldSize;
  // (a turned map shows the box round its own turned one)
  const turn = (view.bearing * Math.PI) / 180, c = Math.abs(Math.cos(turn)), s = Math.abs(Math.sin(turn));
  const rx = (size.width * c + size.height * s) / 2, ry = (size.width * s + size.height * c) / 2, tiles: Address[] = [];
  for (let y = Math.max(0, Math.floor((cy - ry) / side)); y <= Math.min(count - 1, Math.ceil((cy + ry) / side) - 1); y++)
    for (let x = Math.max(0, Math.floor((cx - rx) / side)); x <= Math.min(count - 1, Math.ceil((cx + rx) / side) - 1); x++) tiles.push({ z: level, x, y });
  return { level, side, cx, cy, tiles };
}
// puts the context where the view's middle is the origin, turned with the map, and one unit is one unit of the
// picture. A tile goes at `from(area, x, y)`, its corner's place from that middle.
// (Close in, the world is millions of units across, and a canvas keeps its transform in single precision: moved there
// and back, the ground lands a pixel or two off, differently each frame, and shakes. So where a tile's corner is in
// relation to the middle is worked out here, in double precision, and the canvas only ever sees small numbers.)
function enter(ctx: Context2D, view: View, size: Size): void {
  ctx.translate(size.width / 2, size.height / 2);
  if (view.bearing) ctx.rotate((-view.bearing * Math.PI) / 180);
}
const from = (area: Cover, x: number, y: number): [number, number] => [x * area.side - area.cx, y * area.side - area.cy];

// ---- pictures ---------------------------------------------------------------------------------------------------------
export class RasterLayer {
  readonly store: TileStore;
  private readonly pictures = new Kept<Image | Canvas | null>(400);
  constructor(set: TileSet, context: TileContext = {}) { this.store = new TileStore(set, context); }
  // how much of itself it shows at a zoom, 0 to 1
  share(zoom: number): number { return this.store.set.from === undefined ? 1 : clamp(zoom - this.store.set.from); }
  private async decode(bytes: Uint8Array): Promise<Image | Canvas> {
    const picture = await loadImage(Buffer.from(bytes));
    const key = this.store.set.key;
    if (!key) return picture;
    const canvas = createCanvas(picture.width, picture.height), ctx = canvas.getContext('2d');
    ctx.drawImage(picture, 0, 0);
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height), data = pixels.data;
    if (key === 'black') {
      // (what is black is nothing: cleared, with a soft edge so that no dark line is left round it)
      for (let i = 0; i < data.length; i += 4) { const most = Math.max(data[i], data[i + 1], data[i + 2]); if (most < 28) data[i + 3] = most <= 10 ? 0 : Math.round(((most - 10) / 18) * 255); }
    } else {
      // (grey becomes black or white, as clear as the grey was near that of level ground: laid over any colour,
      // slopes facing away darken it and slopes facing the light brighten it)
      const flat = this.store.set.flat ?? 142;
      for (let i = 0; i < data.length; i += 4) {
        const grey = data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114, dark = grey < flat, alpha = dark ? (flat - grey) / flat : ((grey - flat) / (255 - flat)) * 0.55;
        data[i] = data[i + 1] = data[i + 2] = dark ? 0 : 255;
        data[i + 3] = Math.round(Math.min(1, alpha) * 255);
      }
    }
    ctx.putImageData(pixels, 0, 0);
    return canvas;
  }
  // Fetches what a view needs and returns a function that draws it
  async load(view: View, size: Size, density: number): Promise<(ctx: Context2D) => void> {
    const level = clamp(Math.ceil(view.zoom + Math.log2(Math.max(0.25, density)) - 0.35), this.store.set.minZoom, this.store.maxZoom), area = cover(view, size, level);
    const pictures = await Promise.all(area.tiles.map(async tile => {
      const key = `${tile.z}/${tile.x}/${tile.y}`;
      let picture = this.pictures.get(key);
      if (picture === undefined) { const bytes = await this.store.get(tile); picture = bytes ? await this.decode(bytes) : null; this.pictures.set(key, picture); }
      return picture;
    }));
    return ctx => {
      ctx.save();
      enter(ctx, view, size);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      // (each a hair larger than its square, so that no line of what is beneath shows between two)
      const lap = 0.6 / density;
      area.tiles.forEach((tile, n) => { const picture = pictures[n]; if (picture) { const [x, y] = from(area, tile.x, tile.y); ctx.drawImage(picture, x, y, area.side + lap, area.side + lap); } });
      ctx.restore();
    };
  }
}

// ---- streets ----------------------------------------------------------------------------------------------------------
// a road's width in units at each zoom it is drawn from, by its class in the OpenMapTiles schema
const ROADS: Record<string, { stops: [number, number][]; color: 'highway' | 'road' | 'rail'; cased: boolean }> = {
  path: { stops: [[15.5, 0.5], [17, 1.2], [19, 4]], color: 'road', cased: false },
  track: { stops: [[15, 0.5], [17, 1.6], [19, 6]], color: 'road', cased: false },
  service: { stops: [[14.5, 0.4], [16, 2.4], [17, 6], [19, 26]], color: 'road', cased: true },
  minor: { stops: [[13, 0.4], [14.5, 1.4], [16, 5], [17, 12], [19, 46]], color: 'road', cased: true },
  tertiary: { stops: [[11, 0.4], [13, 1.6], [15, 5.5], [17, 17], [19, 62]], color: 'road', cased: true },
  secondary: { stops: [[10, 0.5], [13, 2.2], [15, 6.5], [17, 19], [19, 66]], color: 'road', cased: true },
  primary: { stops: [[8, 0.5], [11, 1.5], [13, 3.2], [15, 8], [17, 24], [19, 80]], color: 'road', cased: true },
  trunk: { stops: [[7, 0.6], [11, 1.8], [13, 3.6], [15, 8.5], [17, 25], [19, 84]], color: 'highway', cased: true },
  motorway: { stops: [[6, 0.7], [10, 2], [13, 4.4], [15, 10], [17, 28], [19, 90]], color: 'highway', cased: true },
  rail: { stops: [[9, 0.5], [14, 1.1], [17, 2.6], [19, 5]], color: 'rail', cased: false }
};
const ROAD_ORDER = ['path', 'track', 'service', 'minor', 'tertiary', 'secondary', 'primary', 'trunk', 'motorway'];
// (between two stops a width grows by the same factor each level, as the ground itself does)
function widthAt(stops: [number, number][], zoom: number): number {
  if (zoom < stops[0][0]) return 0;
  for (let i = 1; i < stops.length; i++) if (zoom <= stops[i][0]) { const [z0, w0] = stops[i - 1], [z1, w1] = stops[i]; return w0 * (w1 / w0) ** ((zoom - z0) / (z1 - z0)); }
  const [z, w] = stops[stops.length - 1];
  return w * 2 ** (zoom - z);
}

export interface NameBox { x0: number; y0: number; x1: number; y1: number }
interface PlaceName { name: string; x: number; y: number; kind: 'country' | 'region' | 'city' | 'town' | 'small'; rank: number }
interface Parsed { extent: number; paths: Map<string, Path>; places: PlaceName[] }
const TOWNS = new Set(['town']), SMALL = new Set(['village', 'hamlet', 'suburb', 'quarter', 'neighbourhood', 'isolated_dwelling']);

export function parseTile(bytes: Uint8Array): Parsed {
  const tile = new VectorTile(new PbfReader(bytes)), paths = new Map<string, Path>(), places: PlaceName[] = [];
  let extent = 4096;
  const into = (key: string) => { let path = paths.get(key); if (!path) paths.set(key, (path = new Path2D())); return path; };
  const add = (path: Path, rings: { x: number; y: number }[][], closed: boolean) => {
    for (const ring of rings) {
      if (ring.length < 2) continue;
      path.moveTo(ring[0].x, ring[0].y);
      for (let i = 1; i < ring.length; i++) path.lineTo(ring[i].x, ring[i].y);
      if (closed) path.closePath();
    }
  };
  // what each layer's features are drawn as: a key, or nothing
  const sort: Record<string, (p: Record<string, number | string | boolean>, type: number) => string | undefined> = {
    water: (_p, type) => (type === 3 ? 'water' : undefined),
    waterway: (p, type) => (type === 2 ? (p.class === 'river' || p.class === 'canal' ? 'river' : 'stream') : undefined),
    landcover: (p, type) => (type !== 3 ? undefined : p.class === 'ice' ? 'ice' : p.class === 'wood' || p.class === 'grass' || p.class === 'wetland' ? 'green' : undefined),
    landuse: (p, type) => (type === 3 && (p.class === 'cemetery' || p.class === 'pitch' || p.class === 'stadium' || p.class === 'playground') ? 'green' : undefined),
    park: (_p, type) => (type === 3 ? 'park' : undefined),
    building: (_p, type) => (type === 3 ? 'building' : undefined),
    aeroway: (p, type) => (type === 2 && (p.class === 'runway' || p.class === 'taxiway') ? `aeroway:${p.class}` : undefined),
    transportation: (p, type) => (type !== 2 ? undefined : p.class === 'rail' || p.class === 'transit' ? 'road:rail' : typeof p.class === 'string' && ROADS[p.class.replace(/_construction$/, '')] ? `road:${p.class.replace(/_construction$/, '')}` : undefined),
    boundary: (p, type) => (type !== 2 || p.maritime === 1 ? undefined : Number(p.admin_level) <= 2 ? 'border' : Number(p.admin_level) <= 4 ? 'border:inner' : undefined)
  };
  for (const [name, layer] of Object.entries(tile.layers)) {
    extent = layer.extent || extent;
    if (name === 'place') {
      for (let i = 0; i < layer.length; i++) {
        const feature = layer.feature(i), p = feature.properties, label = p['name:en'] ?? p['name:latin'] ?? p.name, [point] = feature.loadGeometry()[0] ?? [];
        if (typeof label !== 'string' || !label || !point || point.x < 0 || point.y < 0 || point.x >= layer.extent || point.y >= layer.extent) continue;
        const kind = p.class === 'country' ? 'country' : p.class === 'state' || p.class === 'province' ? 'region' : p.class === 'city' ? 'city' : TOWNS.has(String(p.class)) ? 'town' : SMALL.has(String(p.class)) ? 'small' : undefined;
        if (kind) places.push({ name: label, x: point.x, y: point.y, kind, rank: typeof p.rank === 'number' ? p.rank : 20 });
      }
      continue;
    }
    const pick = sort[name];
    if (!pick) continue;
    for (let i = 0; i < layer.length; i++) {
      const feature = layer.feature(i), key = pick(feature.properties, feature.type);
      if (key) add(into(key), feature.loadGeometry(), feature.type === 3);
    }
  }
  return { extent, paths, places };
}

// how much of a zoom level the next level's streets take to fade in over: the last third before it takes over
const BLEND = 0.35;
// a sheet to draw a level on before laying it over another, kept for each size (frames are drawn one at a time)
const sheets = new Map<string, Canvas>();
function sheetFor(width: number, height: number): Canvas {
  const key = `${width}x${height}`;
  let sheet = sheets.get(key);
  if (!sheet) { if (sheets.size > 8) sheets.clear(); sheets.set(key, (sheet = createCanvas(width, height))); }
  return sheet;
}

export class StreetLayer {
  readonly store: TileStore;
  readonly from: number;
  private readonly parsed = new Kept<Parsed | null>(128);
  constructor(set: StreetSet, context: TileContext = {}) { this.store = new TileStore(set, context); this.from = set.from; }
  // how much of the picture is streets at a zoom, 0 to 1
  share(zoom: number): number { return clamp(zoom - this.from); }
  // Fetches what a view needs and returns two functions: one draws the ground, the other writes the names
  // (`place` moves a name from where it is in this view to where it is in the picture, when they are not the same;
  // `taken` is shared by views whose names must keep clear of each other; `under` draws on the land, beneath the water)
  async load(view: View, size: Size, density: number, style: MapStyle, { place, taken, under }: { place?: (x: number, y: number) => [number, number]; taken?: NameBox[]; under?: (ctx: Context2D) => void } = {}): Promise<{ ground: (ctx: Context2D) => void; names: (ctx: Context2D, alpha: number, into?: Size) => void }> {
    // (a vector tile is cut for twice the width of a picture tile, hence the level one less than the zoom.
    // Coming up to the next level, its tiles fade in over these, so that what they add (and the slightly different
    // course their lines take) comes in over a little zoom, not all at once in one frame.)
    const exact = view.zoom - 1 + 1e-9, level = clamp(Math.floor(exact), this.store.set.minZoom, this.store.maxZoom), zoom = view.zoom;
    const next = level + 1 <= this.store.maxZoom && level === Math.floor(exact) ? clamp((exact - level - (1 - BLEND)) / BLEND) : 0;
    const fetch = (area: Cover) => Promise.all(area.tiles.map(async tile => {
      const key = `${tile.z}/${tile.x}/${tile.y}`;
      let made = this.parsed.get(key);
      if (made === undefined) { const bytes = await this.store.get(tile); made = bytes ? parseTile(bytes) : null; this.parsed.set(key, made); }
      return made;
    }));
    const area = cover(view, size, level), tiles = await fetch(area);
    const above = next > 0 ? cover(view, size, level + 1) : undefined, aboveTiles = above ? await fetch(above) : undefined;
    const water = style.ocean || style.background || '#a7cbe6', land = style.land || (style.landColors ? style.landColors[0] : false) || style.background || '#f2efe9';
    // what lies on the land, from one level's tiles
    const lay = (ctx: Context2D, area: Cover, tiles: (Parsed | null)[]) => {
      const each = (run: (tile: Parsed, unit: number) => void) => {
        area.tiles.forEach((address, n) => {
          const tile = tiles[n];
          if (!tile) return;
          const unit = area.side / tile.extent, lap = 0.5 / density / unit;
          ctx.save();
          ctx.translate(...from(area, address.x, address.y));
          ctx.scale(unit, unit);
          // (cut to its own square and a hair more: what a tile carries beyond its edge, its neighbour draws)
          ctx.beginPath(); ctx.rect(-lap, -lap, tile.extent + lap * 2, tile.extent + lap * 2); ctx.clip();
          run(tile, unit);
          ctx.restore();
        });
      };
      const fill = (key: string, color: string | false, alpha = 1) => {
        if (!color || alpha <= 0) return;
        each(tile => { const path = tile.paths.get(key); if (!path) return; ctx.globalAlpha *= alpha; ctx.fillStyle = color; ctx.fill(path); });
      };
      const stroke = (key: string, color: string | false, width: number, { dash, cap = 'round' }: { dash?: number[]; cap?: 'round' | 'butt' } = {}) => {
        if (!color || width <= 0) return;
        each((tile, unit) => {
          const path = tile.paths.get(key);
          if (!path) return;
          ctx.strokeStyle = color; ctx.lineWidth = width / unit; ctx.lineJoin = 'round'; ctx.lineCap = cap;
          if (dash) ctx.setLineDash(dash.map(length => length / unit));
          ctx.stroke(path);
        });
      };
      return { fill, stroke };
    };
    const land1 = (ctx: Context2D, area: Cover, tiles: (Parsed | null)[]) => {
      const { fill } = lay(ctx, area, tiles);
      fill('green', style.park, 0.55);
      fill('ice', mixColor(land, '#ffffff', 0.6), 0.8);
      fill('park', style.park, 0.75);
    };
    const land2 = (ctx: Context2D, area: Cover, tiles: (Parsed | null)[]) => {
      const { fill, stroke } = lay(ctx, area, tiles);
      fill('water', water);
      stroke('river', style.river || water, widthAt([[8, 0.6], [12, 1.6], [16, 5]], zoom));
      stroke('stream', style.river || water, widthAt([[13.5, 0.5], [17, 2]], zoom));
      stroke('aeroway:runway', style.building, widthAt([[11, 1], [14, 6], [17, 40]], zoom), { cap: 'butt' });
      stroke('aeroway:taxiway', style.building, widthAt([[12.5, 0.6], [14, 1.6], [17, 12]], zoom), { cap: 'butt' });
      fill('building', style.building, clamp((zoom - 13.6) / 0.8));
      // roads: every edge first, then every surface, the lesser beneath the greater
      const paint = { road: style.road, highway: style.highway, rail: style.rail };
      if (style.roadCasing) for (const kind of ROAD_ORDER) { const width = widthAt(ROADS[kind].stops, zoom); if (ROADS[kind].cased && width >= 2.4) stroke(`road:${kind}`, style.roadCasing, width + Math.min(2.4, 1 + width * 0.12), { cap: 'butt' }); }
      stroke('road:rail', paint.rail, widthAt(ROADS.rail.stops, zoom), { cap: 'butt' });
      for (const kind of ROAD_ORDER) stroke(`road:${kind}`, paint[ROADS[kind].color], widthAt(ROADS[kind].stops, zoom), kind === 'path' ? { dash: [3, 2], cap: 'butt' } : {});
      if (style.border) {
        stroke('border:inner', style.border, style.borderWidth * 0.8, { dash: [5, 4], cap: 'butt' });
        stroke('border', style.border, style.borderWidth * 1.4, style.borderDash ? { dash: [...style.borderDash], cap: 'butt' } : {});
      }
    };
    // one level's whole ground, on the land and (in between) what goes under the water
    const groundOf = (ctx: Context2D, area: Cover, tiles: (Parsed | null)[], withUnder: boolean) => {
      ctx.save();
      enter(ctx, view, size);
      // the ground itself, over as much of the world's square as the view can show, then what lies on it
      const world = WORLD * 2 ** zoom, reach = Math.hypot(size.width, size.height) / 2 + 2, [left, top] = from(area, 0, 0);
      const x0 = Math.max(left, -reach), y0 = Math.max(top, -reach), x1 = Math.min(left + world, reach), y1 = Math.min(top + world, reach);
      ctx.fillStyle = land;
      if (x1 > x0 && y1 > y0) ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
      land1(ctx, area, tiles);
      // (what goes under places itself in the picture, so it is drawn from the picture's own corner)
      if (withUnder && under) { ctx.restore(); under(ctx); ctx.save(); enter(ctx, view, size); }
      land2(ctx, area, tiles);
      ctx.restore();
    };
    const ground = (ctx: Context2D) => {
      groundOf(ctx, area, tiles, true);
      if (!above || !aboveTiles) return;
      // (the next level drawn whole on a sheet of its own, then laid over this one as clear as it is near: laid on
      // directly, a shape at a time, each would show what is beneath the one before)
      const sheet = sheetFor(ctx.canvas.width, ctx.canvas.height), on = sheet.getContext('2d');
      on.save(); on.setTransform(1, 0, 0, 1, 0, 0); on.clearRect(0, 0, sheet.width, sheet.height); on.restore();
      on.save(); on.setTransform(ctx.getTransform()); groundOf(on, above, aboveTiles, true); on.restore();
      ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha *= next; ctx.drawImage(sheet, 0, 0); ctx.restore();
    };
    // names: where each is in the picture, the important first, none over another
    const turn = (-view.bearing * Math.PI) / 180, cos = Math.cos(turn), sin = Math.sin(turn), nearArea = area, nearTiles = tiles;
    const names = (ctx: Context2D, alpha: number, into: Size = size) => {
      if (alpha <= 0) return;
      const [area, tiles] = above && aboveTiles && next >= 0.5 ? [above, aboveTiles] : [nearArea, nearTiles];
      const order = { country: 0, city: 1, region: 2, town: 3, small: 4 }, boxes = taken ?? [];
      const all: (PlaceName & { px: number; py: number })[] = [];
      area.tiles.forEach((address, n) => {
        const tile = tiles[n];
        if (!tile) return;
        for (const item of tile.places) {
          const wx = address.x * area.side + (item.x / tile.extent) * area.side - area.cx, wy = address.y * area.side + (item.y / tile.extent) * area.side - area.cy;
          const fx = size.width / 2 + wx * cos - wy * sin, fy = size.height / 2 + wx * sin + wy * cos, [px, py] = place ? place(fx, fy) : [fx, fy];
          if (px > -40 && py > -20 && px < into.width + 40 && py < into.height + 20) all.push({ ...item, px, py });
        }
      });
      all.sort((a, b) => order[a.kind] - order[b.kind] || a.rank - b.rank || a.name.localeCompare(b.name));
      for (const item of all) {
        const area2 = item.kind === 'country' || item.kind === 'region', look = area2 ? style.countryLabel : style.cityLabel;
        const height = look.size * (item.kind === 'country' ? 1.05 : item.kind === 'region' ? 0.8 : item.kind === 'city' ? 1.1 : item.kind === 'town' ? 0.92 : 0.8), width = labelWidth(ctx, item.name, look, style.font, height);
        const box = { x0: item.px - width / 2 - 5, y0: item.py - height * 0.75, x1: item.px + width / 2 + 5, y1: item.py + height * 0.75 };
        if (boxes.some(other => box.x0 < other.x1 && other.x0 < box.x1 && box.y0 < other.y1 && other.y0 < box.y1)) continue;
        boxes.push(box);
        writeLabel(ctx, item.name, item.px, item.py, look, style.font, { size: height, alpha: alpha * (item.kind === 'region' ? 0.7 : 1) });
      }
    };
    return { ground, names };
  }
}

// The credit a map owes for its tiles, written small in its bottom right corner
export function writeCredit(ctx: Context2D, text: string, size: Size, style: MapStyle): void {
  if (!text) return;
  writeLabel(ctx, text, size.width - 10, size.height - 8, { ...style.cityLabel, size: 11, weight: 400, italic: false, uppercase: false, spacing: 0 }, style.font, { align: 'right', baseline: 'bottom', alpha: 0.75 });
}
