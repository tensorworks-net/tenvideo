// The world that comes with the module: countries, lakes, rivers and cities from Natural Earth (public domain),
// and the names they are found by. Everything is read from data/ the first time it is asked for.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { geoArea, geoCentroid, geoDistance } from 'd3-geo';
import { TenvideoError } from '@tensorworks-net/tenvideo';
import type { Feature, FeatureCollection, LineString, MultiLineString, MultiPolygon, Polygon } from 'geojson';
import { feature, merge, mesh } from 'topojson-client';
import type { GeometryCollection, Topology } from 'topojson-specification';

// A position on Earth: degrees east, degrees north
export type LonLat = readonly [lon: number, lat: number];
// …or the name of one: a city ('Paris', 'Portland, US') or a country ('Kenya')
export type Place = LonLat | string;
// west, south, east, north in degrees
export type Bounds = readonly [west: number, south: number, east: number, north: number];
export type Detail = '110m' | '50m';

export interface Country {
  name: string;                 // as Natural Earth has it: 'France', 'United States of America', 'Dem. Rep. Congo'
  long: string;                 // written out: 'Democratic Republic of the Congo'
  a2?: string;                  // ISO 3166 codes, where it has them
  a3?: string;
  continent: string;            // 'Europe', 'Asia', 'Africa', 'North America', 'South America', 'Oceania', 'Antarctica'
  region: string;               // 'Western Europe', 'South-Eastern Asia'…
  population: number;
  at: LonLat;                   // where its name is best written
  rank: number;                 // how early its name should appear: 2 for the largest, 7 for the smallest
  color: number;                // 1 to 7, different from every neighbour's
  feature: Feature<Polygon | MultiPolygon>;
}
export interface City {
  name: string;
  at: LonLat;
  population: number;
  rank: number;                 // 0 for the world's great cities, up to 10
  capital: boolean;
  country: string;              // ISO two-letter code
}
export interface World {
  detail: Detail;
  countries: Country[];
  land: MultiPolygon;                             // all of them as one shape
  borders: MultiLineString;                       // the lines between countries, each once
  coast: MultiLineString;                         // the lines between land and sea
  lakes: FeatureCollection<Polygon | MultiPolygon>;
  rivers: FeatureCollection<LineString | MultiLineString>;
}

const dataFile = (name: string) => fileURLToPath(new URL(`../data/${name}`, import.meta.url));
// a name as it is compared: without case, accents or punctuation
export const plain = (name: string) => name.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

interface CountryProperties { name: string; long: string; a2?: string; a3?: string; continent: string; region: string; pop: number; at: [number, number]; rank: number; color: number }
type Objects = { countries: GeometryCollection<CountryProperties>; lakes: GeometryCollection; rivers: GeometryCollection };
const worlds = new Map<Detail, World>();

export function world(detail: Detail = '110m'): World {
  let made = worlds.get(detail);
  if (made) return made;
  const topology = JSON.parse(readFileSync(dataFile(`world-${detail}.json`), 'utf8')) as Topology<Objects>;
  const { countries, lakes, rivers } = topology.objects;
  const features = feature(topology, countries) as FeatureCollection<Polygon | MultiPolygon, CountryProperties>;
  made = {
    detail,
    countries: features.features.map(item => {
      const p = item.properties;
      return { name: p.name, long: p.long ?? p.name, a2: p.a2, a3: p.a3, continent: p.continent, region: p.region, population: p.pop ?? 0, at: p.at, rank: p.rank ?? 5, color: p.color ?? 1, feature: item };
    }),
    // (Antarctica's edge along the bottom of the data is not a coast anyone drew)
    land: merge(topology, countries.geometries as never) as MultiPolygon,
    borders: mesh(topology, countries as never, (a, b) => a !== b) as MultiLineString,
    coast: mesh(topology, countries as never, (a, b) => a === b) as MultiLineString,
    lakes: feature(topology, lakes) as FeatureCollection<Polygon | MultiPolygon>,
    rivers: feature(topology, rivers) as FeatureCollection<LineString | MultiLineString>
  };
  worlds.set(detail, made);
  return made;
}

let places: City[] | undefined;
// The cities that come with the module, the most important first
export function cities(): City[] {
  places ??= (JSON.parse(readFileSync(dataFile('places.json'), 'utf8')) as [string, number, number, number, number, number, string][])
    .map(([name, lon, lat, population, rank, capital, country]) => ({ name, at: [lon, lat], population, rank, capital: capital === 1, country }));
  return places;
}

// What countries are also called
const ALSO: Record<string, string> = {
  usa: 'United States of America', us: 'United States of America', 'united states': 'United States of America', america: 'United States of America',
  uk: 'United Kingdom', britain: 'United Kingdom', 'great britain': 'United Kingdom',
  'czech republic': 'Czechia', 'ivory coast': "Côte d'Ivoire", 'cote d ivoire': "Côte d'Ivoire", burma: 'Myanmar', swaziland: 'eSwatini', 'cape verde': 'Cabo Verde',
  'drc': 'Dem. Rep. Congo', 'dr congo': 'Dem. Rep. Congo', 'congo kinshasa': 'Dem. Rep. Congo', 'congo brazzaville': 'Congo', 'republic of the congo': 'Congo',
  'north korea': 'North Korea', 'south korea': 'South Korea', korea: 'South Korea', 'east timor': 'Timor-Leste', macedonia: 'North Macedonia', holland: 'Netherlands',
  uae: 'United Arab Emirates', turkiye: 'Turkey', 'russian federation': 'Russia', 'viet nam': 'Vietnam', 'the gambia': 'Gambia', 'the bahamas': 'Bahamas'
};
const indexes = new Map<Detail, Map<string, Country>>();
function countryIndex(detail: Detail): Map<string, Country> {
  let index = indexes.get(detail);
  if (index) return index;
  index = new Map();
  const all = world(detail).countries;
  // (names first, so that a code never takes a name's place: 'NA' is Namibia's code and nobody's name)
  for (const country of all) for (const key of [country.name, country.long]) if (!index.has(plain(key))) index.set(plain(key), country);
  for (const country of all) for (const key of [country.a3, country.a2]) if (key && !index.has(plain(key))) index.set(plain(key), country);
  for (const [also, name] of Object.entries(ALSO)) { const country = index.get(plain(name)); if (country && !index.has(also)) index.set(also, country); }
  indexes.set(detail, index);
  return index;
}

// The few names nearest to one that was not found, for an error message
function nearest(name: string, among: Iterable<string>, count = 4): string[] {
  const want = plain(name), scored: [number, string][] = [];
  const distance = (a: string, b: string) => {
    const row = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      let last = row[0]; row[0] = i;
      for (let j = 1; j <= b.length; j++) { const keep = row[j]; row[j] = Math.min(row[j] + 1, row[j - 1] + 1, last + (a[i - 1] === b[j - 1] ? 0 : 1)); last = keep; }
    }
    return row[b.length];
  };
  for (const other of among) { const key = plain(other); scored.push([key.startsWith(want) || want.startsWith(key) ? 0.5 : distance(want, key), other]); }
  return scored.sort((a, b) => a[0] - b[0]).slice(0, count).filter(([score]) => score <= Math.max(2, want.length / 2)).map(([, other]) => other);
}
const meant = (names: string[]) => (names.length ? ` Did you mean ${names.map(name => `'${name}'`).join(', ')}?` : '');

// A country by its name, its ISO code, or one of the other things it is called
export function findCountry(name: string, detail: Detail = '110m'): Country | undefined {
  return countryIndex(detail).get(plain(name));
}
export function country(name: string, detail: Detail = '110m'): Country {
  const found = findCountry(name, detail);
  if (found) return found;
  // (the small ones are only in the detailed data: their shape is taken from there, whatever the map is drawn with)
  const small = detail === '110m' ? findCountry(name, '50m') : undefined;
  if (small) return small;
  throw new TenvideoError(`map: no country is called '${name}'.${meant(nearest(name, world(detail).countries.map(item => item.name)))}`);
}
export const countryNames = (detail: Detail = '50m'): string[] => world(detail).countries.map(item => item.name).sort();

export const CONTINENTS = ['Africa', 'Antarctica', 'Asia', 'Europe', 'North America', 'Oceania', 'South America'] as const;
// The countries a name stands for: one country, a continent ('Europe'), a region ('Western Europe') or 'world'
export function countriesOf(names: string | readonly string[] | ((country: Country) => boolean), detail: Detail = '110m'): Country[] {
  const all = world(detail).countries;
  if (typeof names === 'function') return all.filter(names);
  const found = new Set<Country>();
  for (const name of typeof names === 'string' ? [names] : names) {
    const key = plain(name), one = findCountry(name, detail) ?? findCountry(name, '50m');
    if (key === 'world') all.forEach(item => found.add(item));
    else if (one) found.add(one);
    else {
      const group = all.filter(item => plain(item.continent) === key || plain(item.region) === key);
      if (!group.length) country(name, detail);      // (which says what is wrong)
      group.forEach(item => found.add(item));
    }
  }
  return [...found];
}

let cityIndex: Map<string, City[]> | undefined;
// A city by name: 'Paris', or 'Portland, US' where there are several (the largest is taken otherwise)
export function findCity(name: string): City | undefined {
  if (!cityIndex) {
    cityIndex = new Map();
    for (const city of cities()) { const key = plain(city.name), list = cityIndex.get(key); if (list) list.push(city); else cityIndex.set(key, [city]); }
    for (const list of cityIndex.values()) list.sort((a, b) => b.population - a.population);
  }
  const [first, second] = name.split(',').map(part => part.trim());
  const found = cityIndex.get(plain(first));
  if (!found) return undefined;
  if (!second) return found[0];
  const code = second.length === 2 ? second.toUpperCase() : findCountry(second, '50m')?.a2;
  return found.find(city => city.country === code);
}

// Where a place is: a position as it is, a city, or failing that the middle of a country
export function locate(place: Place): LonLat {
  if (typeof place !== 'string') {
    if (!Array.isArray(place) || place.length < 2 || !place.every(Number.isFinite)) throw new TenvideoError(`map: a place is [longitude, latitude] or a name, not ${JSON.stringify(place)}`);
    return [place[0], place[1]];
  }
  const city = findCity(place);
  if (city) return city.at;
  const land = findCountry(place, '50m');
  if (land) return land.at;
  throw new TenvideoError(`map: no city or country that comes with the module is called '${place}': give its [longitude, latitude].${meant(nearest(place, [...cities().map(item => item.name), ...world('50m').countries.map(item => item.name)]))}`);
}

// The part of a country a map of it shows: its largest piece and what lies near that, without territories an
// ocean away (France without French Guiana, the Netherlands without its Caribbean islands)
export function mainland(item: Country): Feature<Polygon | MultiPolygon> {
  const geometry = item.feature.geometry;
  if (geometry.type === 'Polygon' || geometry.coordinates.length === 1) return item.feature;
  const pieces = geometry.coordinates.map(coordinates => { const piece: Polygon = { type: 'Polygon', coordinates }; return { coordinates, area: geoArea(piece), middle: geoCentroid(piece) }; });
  const largest = pieces.reduce((a, b) => (b.area > a.area ? b : a));
  // (a spherical cap of the largest piece's area has this radius; "near" is within a few of those)
  const reach = Math.max((20 * Math.PI) / 180, 2.5 * Math.acos(Math.max(-1, 1 - largest.area / (2 * Math.PI))));
  const kept = pieces.filter(piece => piece === largest || geoDistance(piece.middle, largest.middle) <= reach);
  return { type: 'Feature', properties: item.feature.properties, geometry: { type: 'MultiPolygon', coordinates: kept.map(piece => piece.coordinates) } };
}
