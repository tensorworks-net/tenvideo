// d3-geo-projection ships no types; these are the few of its projections the module uses.
declare module 'd3-geo-projection' {
  import type { GeoProjection } from 'd3-geo';
  export function geoRobinson(): GeoProjection;
  export function geoWinkel3(): GeoProjection;
  export function geoMollweide(): GeoProjection;
  export function geoEckert4(): GeoProjection;
  export function geoSinusoidal(): GeoProjection;
  export function geoMiller(): GeoProjection;
  export function geoPatterson(): GeoProjection;
  export function geoKavrayskiy7(): GeoProjection;
  export function geoAitoff(): GeoProjection;
  export function geoHammer(): GeoProjection;
  export function geoSatellite(): GeoProjection & { distance(distance: number): GeoProjection & { tilt(tilt: number): GeoProjection }; tilt(tilt: number): GeoProjection };
}
