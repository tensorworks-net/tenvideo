// Projections: the ways a round world is drawn flat, by name. Each is one of d3's, set up from a view (where the
// map is centred, how far in, which way is up), so that every projection takes the same camera.
import {
  geoAzimuthalEqualArea, geoAzimuthalEquidistant, geoBounds, geoConicConformal, geoConicEqualArea, geoConicEquidistant, geoEqualEarth, geoEquirectangular,
  geoGnomonic, geoMercator, geoNaturalEarth1, geoOrthographic, geoPath, geoStereographic, geoTransverseMercator, type GeoPermissibleObjects, type GeoProjection
} from 'd3-geo';
import { geoAitoff, geoEckert4, geoHammer, geoKavrayskiy7, geoMiller, geoMollweide, geoPatterson, geoRobinson, geoSatellite, geoSinusoidal, geoWinkel3 } from 'd3-geo-projection';
import { TenvideoError, type Size } from '@tensorworks-net/tenvideo';
import type { LonLat } from './data.ts';

// How each is centred on a place: by turning the globe under it (the place becomes the middle of the projection,
// as on a globe), or by turning it in longitude only and sliding the flat map up or down (north stays up)
type Centring = 'turn' | 'slide';
interface Kind { make: (options: ProjectionOptions) => GeoProjection; centring: Centring; globe?: boolean }

const KINDS = {
  mercator: { make: () => geoMercator(), centring: 'slide' },
  equirectangular: { make: () => geoEquirectangular(), centring: 'slide' },
  miller: { make: () => geoMiller(), centring: 'slide' },
  patterson: { make: () => geoPatterson(), centring: 'slide' },
  naturalEarth: { make: () => geoNaturalEarth1(), centring: 'slide' },
  equalEarth: { make: () => geoEqualEarth(), centring: 'slide' },
  robinson: { make: () => geoRobinson(), centring: 'slide' },
  winkelTripel: { make: () => geoWinkel3(), centring: 'slide' },
  mollweide: { make: () => geoMollweide(), centring: 'slide' },
  eckert4: { make: () => geoEckert4(), centring: 'slide' },
  sinusoidal: { make: () => geoSinusoidal(), centring: 'slide' },
  kavrayskiy7: { make: () => geoKavrayskiy7(), centring: 'slide' },
  aitoff: { make: () => geoAitoff(), centring: 'slide' },
  hammer: { make: () => geoHammer(), centring: 'slide' },
  conicConformal: { make: ({ parallels = [30, 60] }) => geoConicConformal().parallels([...parallels]), centring: 'slide' },
  conicEqualArea: { make: ({ parallels = [30, 60] }) => geoConicEqualArea().parallels([...parallels]), centring: 'slide' },
  conicEquidistant: { make: ({ parallels = [30, 60] }) => geoConicEquidistant().parallels([...parallels]), centring: 'slide' },
  transverseMercator: { make: () => geoTransverseMercator(), centring: 'turn' },
  orthographic: { make: () => geoOrthographic(), centring: 'turn', globe: true },
  stereographic: { make: () => geoStereographic().clipAngle(120), centring: 'turn' },
  azimuthalEqualArea: { make: () => geoAzimuthalEqualArea().clipAngle(150), centring: 'turn' },
  azimuthalEquidistant: { make: () => geoAzimuthalEquidistant().clipAngle(150), centring: 'turn' },
  gnomonic: { make: () => geoGnomonic().clipAngle(65), centring: 'turn' },
  // the Earth as a camera above it sees it: `distance` in Earth radii from the centre, `tilt` degrees off straight down
  satellite: { make: ({ distance = 2.5, tilt = 0 }) => geoSatellite().distance(distance).tilt(tilt).clipAngle((Math.acos(1 / distance) * 180) / Math.PI - 1e-6), centring: 'turn' }
} satisfies Record<string, Kind>;

export type ProjectionName = keyof typeof KINDS | 'globe';
export const projectionNames = [...Object.keys(KINDS), 'globe'] as ProjectionName[];

export interface ProjectionOptions {
  name?: ProjectionName;
  parallels?: readonly [number, number];     // for the conic ones: the two latitudes they are truest at. Default [30, 60]
  distance?: number;                         // for 'satellite'. Default 2.5
  tilt?: number;                             // for 'satellite'. Default 0
  // any other d3 projection: a function that makes one. Its scale, centre, rotation and angle are set by the map
  make?: () => GeoProjection;
  centring?: Centring;                       // …and how it is centred. Default 'slide'
}
export type ProjectionLike = ProjectionName | ProjectionOptions;

// Where a map looks: the place at its middle, how far in, and the compass direction that is up
export interface View {
  center: LonLat;
  zoom: number;         // as in a link to a web map: each 1 more is twice as close. At 0 the world is 256 units wide
  bearing: number;      // degrees clockwise from north. Default 0: north is up
  // degrees the camera leans back from looking straight down: at 0 the map is flat on, at 60 it stretches away
  // to a far edge, as land does from a plane's window. Up to 80. Default 0
  pitch: number;
}

export type Extent = readonly [readonly [number, number], readonly [number, number]];

export interface Projector {
  name: string;
  globe: boolean;              // drawn as a ball: it can be shaded and given an atmosphere
  mercator: boolean;           // the web's projection, which map tiles are cut for
  // the projection for a view, in a box of `size` (in units), fresh each time
  // (`clip` is how far outside the box shapes are still worked out, or the part of the flat map to keep)
  at(view: View, size: Size, clip?: number | Extent): GeoProjection;
}

export function projector(like: ProjectionLike = 'mercator'): Projector {
  const options: ProjectionOptions = typeof like === 'string' ? { name: like } : like;
  const name = options.name === 'globe' ? 'orthographic' : (options.name ?? (options.make ? 'custom' : 'mercator'));
  const builtIn: Kind | undefined = (KINDS as Record<string, Kind>)[name];
  if (!builtIn && !options.make) throw new TenvideoError(`map: no projection is called '${name}'. There are: ${projectionNames.join(', ')}`);
  const kind: Kind = options.make ? { make: options.make, centring: options.centring ?? 'slide' } : builtIn!;
  return {
    name, globe: !!kind.globe && !options.make, mercator: name === 'mercator' && !options.make,
    at(view, size, clip = 64) {
      const projection = kind.make(options), [lon, lat] = view.center;
      projection.scale((256 * 2 ** view.zoom) / (2 * Math.PI)).translate([size.width / 2, size.height / 2]).precision(0.25);
      if (kind.centring === 'turn') projection.rotate([-lon, -lat, 0]);
      else projection.rotate([-lon, 0, 0]).center([0, lat]);
      if (view.bearing) projection.angle(view.bearing);
      // (nothing is worked out for what falls outside the picture: far in, that is nearly all of the world)
      if (typeof clip !== 'number') projection.clipExtent([[clip[0][0], clip[0][1]], [clip[1][0], clip[1][1]]]);
      else if (Number.isFinite(clip)) projection.clipExtent([[-clip, -clip], [size.width + clip, size.height + clip]]);
      return projection;
    }
  };
}

// The middle of something on the globe, by its bounding box (which knows about the 180th meridian)
export function middleOf(object: GeoPermissibleObjects): LonLat {
  if ((object as { type: string }).type === 'Sphere') return [0, 0];
  const [[west, south], [east, north]] = geoBounds(object as never);
  return [west <= east ? (west + east) / 2 : ((west + east + 360) / 2 + 180) % 360 - 180, (south + north) / 2];
}

// The view that shows the whole of something, `padding` units inside the box all round
// (or, with `cover`, the view it fills the box in, some of it out of sight)
export function fitView(lens: Projector, object: GeoPermissibleObjects, size: Size, { padding = 0, bearing = 0, center, cover = false }: { padding?: number; bearing?: number; center?: LonLat; cover?: boolean } = {}): View {
  const width = Math.max(1, size.width - padding * 2), height = Math.max(1, size.height - padding * 2);
  let view: View = { center: center ?? middleOf(object), zoom: 2, bearing, pitch: 0 };
  // (the size something is drawn at changes with where the map is centred, so: fit, re-centre, fit again)
  for (let pass = 0; pass < 3; pass++) {
    const projection = lens.at(view, size, Infinity), [[x0, y0], [x1, y1]] = geoPath(projection).bounds(object);
    if (![x0, y0, x1, y1].every(Number.isFinite) || x1 - x0 <= 0 || y1 - y0 <= 0) break;
    const zoom = view.zoom + Math.log2((cover ? Math.max : Math.min)(width / (x1 - x0), height / (y1 - y0)));
    const middle = center ? null : projection.invert?.([(x0 + x1) / 2, (y0 + y1) / 2]);
    view = { center: middle && middle.every(Number.isFinite) ? [middle[0], Math.max(-89, Math.min(89, middle[1]))] : view.center, zoom: Math.max(-2, Math.min(22, zoom)), bearing, pitch: 0 };
  }
  return view;
}
