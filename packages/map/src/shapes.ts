// Places as shapes: the outline of a country (or several, or any GeoJSON) as SVG path data, fitted in a box. That
// is what the core's shapes and masks take, so a country can be a shape that morphs into another, or a window:
//
//   path(mapPath('Italy', { size: [600, 600] }), { size: [600, 600], fill: '#16a34a' })      a shape, which morph() can turn into another
//   layer(video('coast.mp4'), { mask: clipPath(mapPath('Japan', { size: [1920, 1080] })) })     a film seen through a country
import { geoPath, type GeoPermissibleObjects } from 'd3-geo';
import { TenvideoError, toSize, type SizeLike } from '@tensorworks-net/tenvideo';
import type { FeatureCollection } from 'geojson';
import { countriesOf, mainland, plain, world, type Detail } from './data.ts';
import { fitView, projector, type ProjectionLike } from './projection.ts';

export interface MapPathOptions {
  size: SizeLike;                    // the box it is fitted in
  padding?: number;                  // units kept clear round it. Default 0
  projection?: ProjectionLike;       // Default 'mercator'
  detail?: Detail;                   // Default '50m'
  // every part of a country, however far off: France with French Guiana. Default false: its main part
  whole?: boolean;
}
// The outline of countries by name ('Italy', ['Spain', 'Portugal'], 'Africa', 'world') or of any GeoJSON
export function mapPath(what: string | readonly string[] | GeoPermissibleObjects, { size, padding = 0, projection = 'mercator', detail = '50m', whole = false }: MapPathOptions): string {
  const box = toSize(size), names = typeof what === 'string' ? [what] : Array.isArray(what) ? (what as readonly string[]) : undefined;
  const object: GeoPermissibleObjects = !names ? (what as GeoPermissibleObjects)
    : names.some(name => plain(name) === 'world') ? world(detail).land
      : ({ type: 'FeatureCollection', features: countriesOf(names, detail).map(country => (whole ? country.feature : mainland(country))) } as FeatureCollection);
  const lens = projector(projection), data = geoPath(lens.at(fitView(lens, object, box, { padding }), box, Infinity))(object);
  if (!data) throw new TenvideoError('mapPath: there is nothing to outline');
  return data;
}
