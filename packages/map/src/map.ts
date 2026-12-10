// The map: a source that draws the world (or any part of it) in a projection and a style, from a camera that can
// move, with things shown on it.
//
//   import { flight, highlight, map, marker, route } from '@tensorworks-net/tenvideo-map';
//
//   const journey = map({
//     size: [1920, 1080], style: 'dark', projection: 'naturalEarth',
//     camera: flight([{ at: 0, fit: 'world' }, { at: 3, fit: ['France', 'Spain'], hold: 3 }]),
//     show: [highlight('France'), route(['Madrid', 'Paris'], { draw: { start: 3, duration: 1.5 } }), marker('Paris', { label: 'Paris', appear: 4.5 })]
//   });
//
// It is drawn in two sheets, kept between frames: everything beneath the things shown (sea, land, water) and
// everything above the coloured areas (borders, coasts, names). While the camera is still only the things shown
// are redrawn, so a still map with a route drawing over it costs almost nothing a frame.
import { geoDistance, geoGraticule, geoPath, type GeoPermissibleObjects, type GeoProjection } from 'd3-geo';
import { clamp, createCanvas, TenvideoError, parseColor, resolve, toSize, type Animatable, type AnimationInfo, type Canvas, type Context2D, type PrepareContext, type Size, type SizeLike, type Source, type Vec2 } from '@tensorworks-net/tenvideo';
import type { Feature, FeatureCollection, LineString } from 'geojson';
import { isFlight, type FitTarget, type Flight, type ViewLike } from './camera.ts';
import { CONTINENTS, countriesOf, locate, mainland, plain, world, type Bounds, type Detail, type LonLat, type Place, type World } from './data.ts';
import type { MapFrame, MapItem } from './frame.ts';
import { loadEarth, reproject, type BundledImagery, type EarthPicture } from './imagery.ts';
import { bands, drawBand, lean, leaned, type Band, type Lean } from './lean.ts';
import { RasterLayer, reliefTiles, StreetLayer, streets as streetTiles, writeCredit, type NameBox, type StreetSet, type TileContext, type TileSet } from './tiles.ts';
import { drawLabels, type LabelOptions } from './labels.ts';
import { fitView, projector, type ProjectionLike, type Projector, type View } from './projection.ts';
import { mapStyle, type MapStyle, type MapStyleLike, type StyleName } from './style.ts';

export interface MapOptions {
  name?: string;
  size?: SizeLike;                         // Default: the size of what it is placed in
  projection?: ProjectionLike;             // Default 'mercator'
  style?: StyleName | MapStyleLike;        // Default 'light'
  // how finely coasts and borders are drawn: Natural Earth's 1:110m or 1:50m data. Default: by the zoom
  detail?: Detail | 'auto';

  // ---- the camera: what it shows ----
  fit?: FitTarget;                         // a country, a continent, 'world', several, a box or any GeoJSON. Default 'world'
  center?: Animatable<Place>;              // …or a place at the middle
  zoom?: Animatable<number>;               // …and how far in, as in a link to a web map
  bearing?: Animatable<number>;            // the compass direction that is up, in degrees. Default 0
  // degrees the camera leans back from looking straight down, 0 to 80: the map stretches away into the distance,
  // as land does from a plane's window. With a turning bearing, that is a flyover. Not for globes. Default 0
  pitch?: Animatable<number>;
  scale?: Animatable<number>;              // closer by this much on top of the rest: t => 1 + t * 0.02 is a slow push in
  padding?: number;                        // units kept clear round what is fitted. Default: a twentieth of the shorter side
  cover?: boolean;                         // fill the picture with what is fitted, some of it out of sight. Default false
  // …or all of it at once, moving: a flight(), or any animation of a view
  camera?: Flight | Animatable<ViewLike>;

  labels?: boolean | LabelOptions;         // the names of countries and cities. Default false
  // streets, buildings, parks and place names from OpenStreetMap, once the camera is close enough to want them:
  // true, or streets({ … }). They are fetched as the render needs them and need the 'mercator' projection
  streets?: boolean | StreetSet;
  // the shape of the land as light and shadow, laid over the land of any style: true (NASA's, fetched as the
  // render needs it), or which tiles and how strongly. Needs the 'mercator' projection
  relief?: boolean | ReliefOptions;
  credit?: boolean;                        // the credit tiles ask for, written in the corner. Default true
  show?: readonly MapItem[];               // what is drawn on it: see items.ts
}

export interface ReliefOptions {
  tiles?: TileSet;                         // grey pictures of shaded relief. Default reliefTiles()
  strength?: number;                       // 0 to 1. Default 0.75
}

export interface MapSource extends Source {
  // where the camera is at a time (seconds into the map)
  view(time: number, info?: AnimationInfo): View;
  // where a place is in the map's own box at a time, in units, for putting other layers on it. The map needs a size
  project(place: Place, time?: number, info?: AnimationInfo): Vec2;
  readonly style: MapStyle;
  // the credit owed for what it shows (tiles ask for one), or ''
  readonly credit: string;
}

const BOXES: Record<string, Bounds> = {
  africa: [-19, -36, 52, 38], asia: [26, -11, 150, 78], europe: [-25, 34, 45, 71.5], 'north america': [-168, 7, -52, 75], 'south america': [-82, -56, -34, 13], oceania: [110, -48, 180, 0]
};
const SPHERE = { type: 'Sphere' } as const;
const isBounds = (value: unknown): value is Bounds => Array.isArray(value) && value.length === 4 && value.every(item => typeof item === 'number');
// the edge of a box as a line with a point every few degrees (so that it bends with the parallels it follows)
function boxLine([west, south, east, north]: Bounds): Feature<LineString> {
  const span = east >= west ? east - west : east + 360 - west, count = Math.max(2, Math.ceil(span / 4)), coordinates: number[][] = [];
  for (let i = 0; i <= count; i++) coordinates.push([west + (span * i) / count, north]);
  for (let i = count; i >= 0; i--) coordinates.push([west + (span * i) / count, south]);
  coordinates.push(coordinates[0]);
  return { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates } };
}
// What a fit target is, as something to measure
function fitObject(target: FitTarget): GeoPermissibleObjects {
  if (isBounds(target)) return boxLine(target);
  if (typeof target !== 'string' && !Array.isArray(target)) return target as GeoPermissibleObjects;
  const names = typeof target === 'string' ? [target] : (target as readonly string[]), features: Feature[] = [];
  for (const name of names) {
    const key = plain(name);
    if (key === 'world') return SPHERE;
    if (BOXES[key]) features.push(boxLine(BOXES[key]));
    else for (const country of countriesOf(name, '110m')) features.push(mainland(country));
  }
  return { type: 'FeatureCollection', features } as FeatureCollection;
}

interface Sheets { key: string; below: Canvas; above: Canvas; density: number }

export function map({ name = 'map', size, projection = 'mercator', style: styleLike = 'light', detail = 'auto', fit, center, zoom, bearing = 0, pitch = 0, scale = 1, padding, cover = false, camera, labels = false, streets = false, relief = false, credit = true, show = [] }: MapOptions = {}): MapSource {
  const lens = projector(projection), style = mapStyle(styleLike as StyleName | MapStyleLike), own = size ? toSize(size) : undefined;
  const wanted: LabelOptions = labels === true ? { countries: true, cities: true } : labels === false ? {} : labels;
  let box: Size | undefined = own, sheets: Sheets | undefined, earth: EarthPicture | undefined, preview = false;
  const still: AnimationInfo = { duration: Infinity, fps: 60 };
  // tiles: picture tiles as imagery, vector tiles as streets
  const imagery = style.imagery, pictureSets: readonly TileSet[] | undefined = Array.isArray(imagery) ? (imagery as readonly TileSet[]) : imagery && typeof imagery === 'object' && 'kind' in imagery ? [imagery] : undefined;
  const streetSet = streets === true ? streetTiles() : streets || undefined, reliefSet = relief ? ((relief === true ? undefined : relief.tiles) ?? reliefTiles()) : undefined, reliefStrength = clamp(relief && relief !== true ? (relief.strength ?? 0.75) : 0.75);
  if ((pictureSets || streetSet || reliefSet) && !lens.mercator) throw new TenvideoError(`map: tiles are cut for the 'mercator' projection, and this map is '${lens.name}'. Use the imagery that comes with the module ('blue marble') for other projections`);
  for (const set of [...(pictureSets ?? []), ...(reliefSet ? [reliefSet] : [])]) if (set.kind !== 'raster') throw new TenvideoError('map: imagery and relief take picture tiles (rasterTiles()); vector tiles go in `streets`');
  const owed = [...new Set([...(pictureSets ?? []).map(set => set.attribution), reliefSet?.attribution, streetSet?.attribution].filter(Boolean))].join(' · ');
  let tileContext: TileContext = {}, pictureLayers: RasterLayer[] | undefined, reliefLayer: RasterLayer | undefined, streetLayer: StreetLayer | undefined;
  type Painter = (ctx: Context2D) => void;
  type Extras = { pictures?: (ctx: Context2D, toLand: () => void) => void; relief?: Painter; streets?: { ground: Painter; names: (ctx: Context2D, alpha: number) => void }; share: number };

  // ---- the camera ----
  const fits = new Map<string, View>(), fitsOf = new WeakMap<object, Map<string, View>>();
  function toView(like: ViewLike, base: View | undefined, into: Size): View {
    const turn = like.bearing ?? base?.bearing ?? 0, tip = clamp(like.pitch ?? base?.pitch ?? 0, 0, 80), at = like.center !== undefined ? locate(like.center) : undefined;
    if (like.fit !== undefined) {
      const filled = like.cover ?? false, pad = like.padding ?? padding ?? (filled ? 0 : Math.min(into.width, into.height) / 20), key = `${into.width}x${into.height}|${pad}|${turn}|${at ?? ''}|${filled}`;
      const byName = typeof like.fit === 'string' || (Array.isArray(like.fit) && like.fit.every(item => typeof item === 'string')) || isBounds(like.fit);
      let table = byName ? fits : fitsOf.get(like.fit as object);
      if (!table) fitsOf.set(like.fit as object, (table = new Map()));
      const full = byName ? `${JSON.stringify(like.fit)}|${key}` : key;
      let found = table.get(full);
      if (!found) table.set(full, (found = fitView(lens, fitObject(like.fit), into, { padding: pad, bearing: turn, center: at, cover: filled })));
      return { center: found.center, zoom: like.zoom ?? found.zoom, bearing: turn, pitch: tip };
    }
    if (at && like.zoom !== undefined) return { center: at, zoom: like.zoom, bearing: turn, pitch: tip };
    const rest = base ?? toView({ fit: 'world' }, undefined, into);
    return { center: at ?? rest.center, zoom: like.zoom ?? rest.zoom, bearing: turn, pitch: tip };
  }
  let stops: { key: string; views: View[] } | undefined;
  function viewAt(time: number, info: AnimationInfo, into: Size): View {
    let view: View;
    if (isFlight(camera)) {
      const key = `${into.width}x${into.height}`;
      if (stops?.key !== key) {
        const views: View[] = [];
        for (const stop of camera.stops) views.push(toView(stop, views[views.length - 1], into));
        stops = { key, views };
      }
      view = camera.view(time, stops.views, Math.max(into.width, into.height));
    } else if (camera !== undefined) view = toView(resolve(camera, time, info), undefined, into);
    else {
      const like: ViewLike = { bearing: resolve(bearing, time, info), pitch: resolve(pitch, time, info), cover };
      if (center !== undefined) like.center = resolve(center, time, info);
      if (zoom !== undefined) like.zoom = resolve(zoom, time, info);
      if (fit !== undefined || like.center === undefined || like.zoom === undefined) like.fit = fit ?? (like.center === undefined && like.zoom === undefined ? 'world' : undefined);
      if (like.fit === undefined) delete like.fit;
      view = toView(like, undefined, into);
    }
    const closer = resolve(scale, time, info);
    if (!(closer > 0)) throw new TenvideoError(`map: scale must be more than 0, not ${closer}`);
    return closer === 1 ? view : { ...view, zoom: view.zoom + Math.log2(closer) };
  }

  // ---- drawing ----
  const pickDetail = (view: View, density: number): Detail => (detail !== 'auto' ? detail : view.zoom + Math.log2(Math.max(0.25, density)) >= (preview ? 5 : 3.4) ? '50m' : '110m');
  // where a place is, or undefined when the projection hides it (the far side of a globe)
  const projectWith = (lens2: GeoProjection, view: View) => {
    const angle = lens2.clipAngle(), limit = angle ? (angle * Math.PI) / 180 - 1e-6 : Infinity;
    return (place: Place): Vec2 | undefined => {
      const at = locate(place);
      if (limit < Math.PI && geoDistance([at[0], at[1]], [view.center[0], view.center[1]]) > limit) return undefined;
      const point = lens2([at[0], at[1]]);
      return point && Number.isFinite(point[0]) && Number.isFinite(point[1]) ? [point[0], point[1]] : undefined;
    };
  };
  const facingWith = (lens2: GeoProjection, view: View) => {
    const angle = lens2.clipAngle();
    return (at: LonLat): number => (angle && angle <= 90.001 ? Math.max(0, Math.cos(geoDistance([at[0], at[1]], [view.center[0], view.center[1]]))) : 1);
  };
  // (a globe does not lean: its own 'satellite' projection has a tilt)
  const leanOf = (view: View, into: Size): Lean | undefined => (lens.globe ? undefined : lean(view.pitch, into));
  const frameFor = (ctx: Context2D, view: View, into: Size, density: number, time: number, info: AnimationInfo, data: World): MapFrame => {
    const tilt = leanOf(view, into), flat = lens.at(view, into, tilt ? tilt.extent : 64), lens2 = tilt ? leaned(flat, tilt) : flat, where = projectWith(flat, view);
    const project = !tilt ? where : (place: Place): Vec2 | undefined => {
      const point = where(place);
      return !point || (tilt.ends && !tilt.shows(point[0], point[1])) ? undefined : tilt.apply(point[0], point[1]);
    };
    // the ground at a place: east along the map is x, and the lean (if any) is that of the ground just there
    const ground = (place: Place): [number, number, number, number, number, number] | undefined => {
      const at = locate(place), point = where(at), east = point && flat([at[0] + (at[0] > 179 ? -0.02 : 0.02), at[1]]);
      if (!point || !east) return undefined;
      const sign = at[0] > 179 ? -1 : 1, length = Math.hypot(east[0] - point[0], east[1] - point[1]) || 1, ux = (sign * (east[0] - point[0])) / length, uy = (sign * (east[1] - point[1])) / length;
      if (!tilt) return [ux, uy, -uy, ux, point[0], point[1]];
      if (tilt.ends && !tilt.shows(point[0], point[1])) return undefined;
      const [across, skew, down] = tilt.at(point[0], point[1]), [x, y] = tilt.apply(point[0], point[1]);
      return [across * ux + skew * uy, down * uy, across * -uy + skew * ux, down * ux, x, y];
    };
    return { time, info, size: into, density, view, projection: lens2, path: geoPath(lens2, ctx as never) as MapFrame['path'], style, world: data, detail: data.detail, project, facing: facingWith(flat, view), ground };
  };
  // What can only be drawn flat (tiles), as the camera sees it: flat as it is, or in bands when the camera leans
  async function seen<T>(view: View, into: Size, density: number, strips: Band[] | undefined, load: (view: View, size: Size, band: Band | undefined) => Promise<T>): Promise<{ made: T[]; paint(ctx: Context2D, draw: (made: T, ctx: Context2D) => void): void }> {
    const tilt = leanOf(view, into);
    if (!tilt || !strips) { const made = [await load(view, into, undefined)]; return { made, paint: (ctx, draw) => draw(made[0], ctx) }; }
    const made = await Promise.all(strips.map(band => load(band.view, band.size, band)));
    return { made, paint: (ctx, draw) => strips.forEach((band, n) => drawBand(ctx, tilt, band, into, density, on => draw(made[n], on))) };
  }

  // the dots of a dotted map: places on land, evenly spread over the globe
  let lattice: { step: number; points: LonLat[] } | undefined;
  function dots(step: number): LonLat[] {
    if (lattice?.step === step) return lattice.points;
    // (land, painted flat at four pixels a degree and read back)
    const mask = createCanvas(1440, 720), paint = mask.getContext('2d'), flat = geoPath(projector('equirectangular').at({ center: [0, 0], zoom: Math.log2(1440 / 256), bearing: 0, pitch: 0 }, { width: 1440, height: 720 }, Infinity), paint as never);
    paint.beginPath();
    flat(world('110m').land);
    paint.fill();
    const seen = paint.getImageData(0, 0, 1440, 720).data, points: LonLat[] = [];
    for (let lat = -90 + step / 2; lat < 90; lat += step) {
      const count = Math.max(1, Math.round((360 * Math.cos((lat * Math.PI) / 180)) / step));
      for (let n = 0; n < count; n++) {
        const lon = -180 + ((n + 0.5) * 360) / count;
        if (seen[(Math.min(719, Math.floor((90 - lat) * 4)) * 1440 + Math.min(1439, Math.floor((lon + 180) * 4))) * 4 + 3] > 127) points.push([lon, lat]);
      }
    }
    lattice = { step, points };
    return points;
  }

  function drawBelow(ctx: Context2D, frame: MapFrame, pixels: Canvas | undefined, extras: Extras): void {
    const { path, size: { width, height }, projection: lens2 } = frame, data = frame.world;
    if (style.background) { ctx.fillStyle = style.background; ctx.fillRect(0, 0, width, height); }
    // (close in, the streets are the whole ground: the world that comes with the module is not drawn under them)
    if (extras.share >= 1 && extras.streets) { ctx.save(); ctx.beginPath(); path(SPHERE); ctx.clip(); extras.streets.ground(ctx); ctx.restore(); return; }
    if (lens.globe && style.atmosphere && style.atmosphereSize > 0) {
      const [cx, cy] = lens2.translate(), radius = lens2.scale(), glow = ctx.createRadialGradient(cx, cy, radius * 0.96, cx, cy, radius * (1 + style.atmosphereSize));
      glow.addColorStop(0, style.atmosphere);
      glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(cx, cy, radius * (1 + style.atmosphereSize), 0, Math.PI * 2);
      ctx.fill();
    }
    if (style.ocean) { ctx.beginPath(); path(SPHERE); ctx.fillStyle = style.ocean; ctx.fill(); }
    if (style.graticule) {
      ctx.beginPath(); path(geoGraticule().step([style.graticuleStep, style.graticuleStep])());
      ctx.strokeStyle = style.graticule; ctx.lineWidth = style.graticuleWidth; ctx.stroke();
    }
    if (style.ripples) {
      ctx.save();
      ctx.strokeStyle = style.ripples.color;
      ctx.lineJoin = 'round';
      ctx.beginPath(); path(data.land);
      for (let n = style.ripples.count; n >= 1; n--) { ctx.lineWidth = n * style.ripples.spacing * 2; ctx.stroke(); }
      ctx.restore();
    }
    if (style.land || style.landColors) {
      ctx.save();
      if (style.landShadow) {
        ctx.shadowColor = style.landShadow.color; ctx.shadowBlur = style.landShadow.blur * frame.density;
        ctx.shadowOffsetX = (style.landShadow.offset?.[0] ?? 0) * frame.density; ctx.shadowOffsetY = (style.landShadow.offset?.[1] ?? 0) * frame.density;
      }
      ctx.beginPath(); path(data.land);
      ctx.fillStyle = style.land || (style.landColors as readonly string[])[0];
      ctx.fill();
      ctx.restore();
      if (style.landColors) {
        const colors = style.landColors;
        colors.forEach((color, n) => {
          ctx.beginPath();
          for (const country of data.countries) if ((((country.color - 1) % colors.length) + colors.length) % colors.length === n) path(country.feature);
          ctx.fillStyle = color; ctx.fill();
          // (a hair of the same colour round each, so no sea shows between neighbours)
          ctx.strokeStyle = color; ctx.lineWidth = 0.6; ctx.lineJoin = 'round'; ctx.stroke();
        });
      }
    }
    if (style.dots) {
      const spacing = (style.dots.step * Math.PI * lens2.scale()) / 180, radius = Math.max(0.5, (spacing * style.dots.size) / 2);
      ctx.beginPath();
      for (const at of dots(style.dots.step)) {
        const point = frame.project(at);
        if (!point || point[0] < -radius || point[1] < -radius || point[0] > width + radius || point[1] > height + radius) continue;
        ctx.moveTo(point[0] + radius, point[1]);
        ctx.arc(point[0], point[1], radius, 0, Math.PI * 2);
      }
      ctx.fillStyle = style.dots.color; ctx.fill();
    }
    // a picture of the Earth lies over the drawn sea and land (which show wherever it has nothing)
    if (pixels) {
      // (cut to the world's edge, which the path knows exactly and the pixels only to the nearest one)
      ctx.save();
      ctx.beginPath(); path(SPHERE); ctx.clip();
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(pixels, 0, 0, width, height);
      ctx.restore();
    }
    if (extras.pictures) { ctx.save(); ctx.beginPath(); path(SPHERE); ctx.clip(); extras.pictures(ctx, () => { ctx.beginPath(); path(data.land); ctx.clip(); }); ctx.restore(); }
    const pictured = !!pixels || !!extras.pictures;
    // the shape of the land, over the land (its tiles are in shadow where there is sea)
    if (extras.relief && extras.share < 1) { ctx.save(); ctx.beginPath(); path(data.land); ctx.clip(); extras.relief(ctx); ctx.restore(); }
    const lake = style.lake === 'ocean' ? style.ocean || style.background : style.lake;
    if (lake && !pictured) { ctx.beginPath(); path(data.lakes); ctx.fillStyle = lake; ctx.fill(); }
    if (style.river && !pictured) {
      ctx.beginPath(); path(data.rivers);
      ctx.strokeStyle = style.river; ctx.lineWidth = style.riverWidth; ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.stroke();
    }
    if (extras.streets && extras.share > 0) {
      // (coming in: the streets arrive over the drawn world, on a sheet of their own so that they fade as one)
      const sheet = createCanvas(ctx.canvas.width, ctx.canvas.height), on = sheet.getContext('2d');
      on.setTransform(ctx.getTransform());
      on.beginPath(); geoPath(lens2, on as never)(SPHERE); on.clip();
      extras.streets.ground(on);
      ctx.save();
      ctx.globalAlpha = extras.share;
      ctx.drawImage(sheet, 0, 0, width, height);
      ctx.restore();
    }
  }
  function drawAbove(ctx: Context2D, frame: MapFrame, _pixels: Canvas | undefined, extras: Extras): void {
    const { path, projection: lens2 } = frame, data = frame.world, drawn = extras.streets ? 1 - extras.share : 1;
    ctx.lineJoin = 'round';
    ctx.save();
    ctx.globalAlpha = drawn;
    if (style.border && drawn > 0) {
      ctx.save();
      ctx.beginPath(); path(data.borders);
      ctx.strokeStyle = style.border; ctx.lineWidth = style.borderWidth;
      if (style.borderDash) ctx.setLineDash([...style.borderDash]);
      ctx.stroke();
      ctx.restore();
    }
    if (style.coast && drawn > 0) { ctx.beginPath(); path(data.coast); ctx.strokeStyle = style.coast; ctx.lineWidth = style.coastWidth; ctx.stroke(); }
    ctx.restore();
    if (lens.globe && style.shade > 0) {
      // (light from the upper left: bright there, dark towards the far edge)
      const [cx, cy] = lens2.translate(), radius = lens2.scale(), shade = ctx.createRadialGradient(cx - radius * 0.3, cy - radius * 0.3, radius * 0.2, cx, cy, radius);
      shade.addColorStop(0, 'rgba(0, 0, 0, 0)');
      shade.addColorStop(0.7, `rgba(0, 0, 0, ${style.shade * 0.25})`);
      shade.addColorStop(1, `rgba(0, 0, 0, ${style.shade})`);
      ctx.beginPath(); path(SPHERE); ctx.fillStyle = shade; ctx.fill();
    }
    if (style.outline) { ctx.beginPath(); path(SPHERE); ctx.strokeStyle = style.outline; ctx.lineWidth = style.outlineWidth; ctx.stroke(); }
    // names: the module's own far out, the streets' close in, one set fading into the other
    const own = extras.streets ? 1 - extras.share : 1;
    if ((wanted.countries || wanted.cities) && own > 0) { ctx.save(); ctx.globalAlpha = own; drawLabels(ctx, frame, wanted); ctx.restore(); }
    if (extras.streets && (wanted.countries || wanted.cities)) extras.streets.names(ctx, extras.share);
    if (credit && owed) writeCredit(ctx, owed, frame.size, style);
  }
  // what a leaning camera adds: the ground fading as it nears its far edge, and the sky above that
  function drawHaze(ctx: Context2D, tilt: Lean, into: Size): void {
    const paint = style.haze === 'background' ? style.background || style.ocean : style.haze;
    if (!paint || !(style.hazeSize > 0)) return;
    const from = tilt.horizon + into.height * 0.02, to = from + into.height * style.hazeSize;
    if (to <= 0) return;
    const [r, g, b, a] = parseColor(paint), fade = ctx.createLinearGradient(0, from, 0, to), tone = (alpha: number) => `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${a * alpha})`;
    for (const [stop, alpha] of [[0, 1], [0.25, 0.62], [0.5, 0.3], [0.75, 0.09], [1, 0]]) fade.addColorStop(stop, tone(alpha));
    ctx.fillStyle = fade;
    ctx.fillRect(0, 0, into.width, Math.min(into.height, to));
  }

  const self: MapSource = {
    kind: 'map', name, size: own, style, credit: owed,
    view(time, info = still) {
      if (!box) throw new TenvideoError('map: give the map a size to ask where its camera is before it has been drawn');
      return viewAt(time, info, box);
    },
    project(place, time = 0, info = still) {
      if (!box) throw new TenvideoError('map: give the map a size to use project() before it has been drawn');
      const view = viewAt(time, info, box), point = lens.at(view, box, Infinity)(locate(place) as [number, number]), tilt = leanOf(view, box);
      if (!point) throw new TenvideoError(`map: ${JSON.stringify(place)} has no position in this projection`);
      return tilt ? tilt.apply(point[0], point[1]) : [point[0], point[1]];
    },
    async prepare(context: PrepareContext) {
      preview = context.preview;
      tileContext = { cacheDir: context.cacheDir, log: context.log, signal: context.signal, reuse: context.reuse };
      if (style.imagery && !pictureSets) earth = await loadEarth(style.imagery as BundledImagery | { image: string });
      for (const item of show) await item.prepare?.();
    },
    async draw(ctx, frame) {
      box = own ?? frame.size;
      const info: AnimationInfo = { duration: frame.duration, fps: frame.fps }, view = viewAt(frame.time, info, box);
      // (never more pixels than the largest canvas the backend makes comfortably)
      const density = Math.min(frame.density, 8192 / Math.max(box.width, box.height)), data = world(pickDetail(view, density));
      const pw = Math.max(1, Math.ceil(box.width * density)), ph = Math.max(1, Math.ceil(box.height * density));
      const key = `${view.center[0]},${view.center[1]},${view.zoom},${view.bearing},${view.pitch}|${pw}x${ph}|${data.detail}`, tilt = leanOf(view, box);
      if (sheets?.key !== key) {
        if (!sheets || sheets.below.width !== pw || sheets.below.height !== ph) sheets = { key, below: createCanvas(pw, ph), above: createCanvas(pw, ph), density };
        if (style.imagery && !pictureSets && !earth) earth = await loadEarth(style.imagery as BundledImagery | { image: string });
        let pixels: Canvas | undefined;
        const open = lens.at(view, box, Infinity);
        if (earth) { pixels = createCanvas(pw, ph); reproject(pixels, earth, tilt ? leaned(open, tilt) : open, pw / box.width); }
        const extras: Extras = { share: 0 }, strips = tilt ? bands(tilt, open, view, box) : undefined, into = box;
        if (pictureSets) {
          pictureLayers ??= pictureSets.map(set => new RasterLayer(set, tileContext));
          const layers = pictureLayers.map(layer => ({ layer, share: layer.share(view.zoom) })).filter(item => item.share > 0);
          const drawn = await Promise.all(layers.map(({ layer }) => seen<Painter>(view, into, density, strips, (v, s) => layer.load(v, s, density))));
          extras.pictures = (ctx, toLand) => drawn.forEach((one, n) => { ctx.save(); if (layers[n].layer.store.set.over === 'land') toLand(); ctx.globalAlpha *= layers[n].share; one.paint(ctx, (draw, on) => draw(on)); ctx.restore(); });
        }
        const shaded = (draw: Painter): Painter => ctx => { ctx.save(); ctx.globalAlpha *= reliefStrength; draw(ctx); ctx.restore(); };
        if (reliefSet) reliefLayer ??= new RasterLayer(reliefSet, tileContext);
        if (streetSet) {
          streetLayer ??= new StreetLayer(streetSet, tileContext);
          extras.share = streetLayer.share(view.zoom);
          if (extras.share > 0) {
            const layer = streetLayer, taken: NameBox[] = [];
            const drawn = await seen(view, into, density, strips, async (v, s, band) => layer.load(v, s, density, style, { place: band?.place, taken, under: reliefLayer ? shaded(await reliefLayer.load(v, s, density)) : undefined }));
            // (names: the nearest ground's first, so that they are the ones kept where two would meet)
            extras.streets = { ground: ctx => drawn.paint(ctx, (made, on) => made.ground(on)), names: (ctx, alpha) => { for (let n = drawn.made.length - 1; n >= 0; n--) drawn.made[n].names(ctx, alpha, into); } };
          }
        }
        if (reliefLayer && extras.share < 1) {
          const layer = reliefLayer, drawn = await seen<Painter>(view, into, density, strips, (v, s) => layer.load(v, s, density));
          extras.relief = shaded(ctx => drawn.paint(ctx, (draw, on) => draw(on)));
        }
        for (const [sheet, paint] of [[sheets.below, drawBelow], [sheets.above, drawAbove]] as const) {
          const into = sheet.getContext('2d');
          into.setTransform(1, 0, 0, 1, 0, 0);
          into.clearRect(0, 0, pw, ph);
          into.setTransform(pw / box.width, 0, 0, ph / box.height, 0, 0);
          paint(into, frameFor(into, view, box, density, frame.time, info, data), pixels, extras);
        }
        sheets.key = key;
      }
      const here = frameFor(ctx, view, box, density, frame.time, info, data);
      ctx.save();
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(sheets.below, 0, 0, box.width, box.height);
      for (const item of show) if (item.under) { ctx.save(); item.draw(ctx, here); ctx.restore(); }
      ctx.drawImage(sheets.above, 0, 0, box.width, box.height);
      for (const item of show) if (!item.under) { ctx.save(); item.draw(ctx, here); ctx.restore(); }
      if (tilt) drawHaze(ctx, tilt, box);
      ctx.restore();
    },
    describe: () => `${lens.name}${typeof styleLike === 'string' ? `, ${styleLike}` : ''}`,
    dispose() { sheets = undefined; earth = undefined; stops = undefined; pictureLayers = undefined; reliefLayer = undefined; streetLayer = undefined; }
  };
  return self;
}

export { CONTINENTS };
