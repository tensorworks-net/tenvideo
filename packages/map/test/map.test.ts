// The map module: the world that comes with it, the camera, styles, what is drawn on a map, imagery and tiles.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { Worker } from 'node:worker_threads';
import { clipRect, composition, createCanvas, createRenderer, TenvideoError, layer, path, probe, render, silentLogger, solid, tween, type RendererOptions, type Source } from '@tensorworks-net/tenvideo';
import { PbfWriter } from 'pbf';
import { near, noFfmpeg, pixel, pixels, type Pixel } from '../../core/test/helpers.ts';
import {
  between, bubbles, caption, choropleth, cities, colorScale, countriesOf, country, countryNames, findCity, flight, geo, geodesic, highlight, locate, mainland, map, mapPath, mapStyle, marker, night,
  lean, projectionNames, rasterTiles, route, streets, styleNames, styles, sunPosition, timed, world, type MapItem, type MapStyleLike, type ProjectionName
} from '../src/index.ts';
import { parseTile } from '../src/tiles.ts';

const dir = mkdtempSync(join(tmpdir(), 'tenvideo-map-'));
after(() => rmSync(dir, { recursive: true, force: true }));

// a style of flat, unmistakable colours and nothing else
const PLAIN: MapStyleLike = { background: '#000000', ocean: '#0000ff', land: '#00ff00', coast: false, border: false, lake: false, river: false, graticule: false, outline: false, shade: 0, atmosphere: false };
const SEA = [0, 0, 255, 255], LAND = [0, 255, 0, 255], RED = [255, 0, 0, 255];
// the whole world, flat, 400 by 200: a degree of longitude is 400/360 across and a degree of latitude 200/180 down
const flat = (more: Parameters<typeof map>[0] = {}) => map({ size: [400, 200], projection: 'equirectangular', padding: 0, style: PLAIN, ...more });
const at = (lon: number, lat: number): [number, number] => [Math.round(((lon + 180) / 360) * 400), Math.round(((90 - lat) / 180) * 200)];
const film = (source: Source, size: [number, number] = [400, 200], duration = 10) => composition({ size, duration, fps: 10, layers: [source] });
const look = (source: Source, time: number, lon: number, lat: number, options?: RendererOptions) => pixel(film(source), time, ...at(lon, lat), options);
// a whole frame, to count the pixels of a colour in
async function frameOf(source: Source, time = 0, size: [number, number] = [400, 200]): Promise<{ data: Uint8ClampedArray; count(test: (p: Pixel) => boolean): number }> {
  const renderer = await createRenderer(film(source, size), { log: silentLogger });
  try {
    const surface = await renderer.frame(Math.round(time * renderer.fps)), data = surface.ctx.getImageData(0, 0, size[0], size[1]).data;
    return { data, count(check) { let n = 0; for (let i = 0; i < data.length; i += 4) if (check([data[i], data[i + 1], data[i + 2], data[i + 3]])) n++; return n; } };
  } finally {
    await renderer.close();
  }
}
const isRed = (p: Pixel) => p[0] > 200 && p[1] < 60 && p[2] < 60, isMagenta = (p: Pixel) => p[0] > 180 && p[1] < 90 && p[2] > 180;

test('countries and cities are found by what people call them', () => {
  assert.equal(country('france').a2, 'FR');
  assert.equal(country('USA').name, 'United States of America');
  assert.equal(country("Cote d'Ivoire").a3, 'CIV');
  assert.equal(country('DEU').name, 'Germany');
  assert.equal(country('Democratic Republic of the Congo').name, 'Dem. Rep. Congo');
  assert.equal(country('Singapore').name, 'Singapore', 'a country too small for the coarse data comes from the fine');
  assert.ok(world('110m').countries.length > 170 && world('50m').countries.length > 230);
  assert.ok(countryNames().includes('Japan'));
  const europe = countriesOf('Europe').map(item => item.name);
  assert.ok(europe.includes('Italy') && !europe.includes('Egypt') && europe.length > 35);
  assert.deepEqual(countriesOf(['Spain', 'Portugal']).map(item => item.name).sort(), ['Portugal', 'Spain']);
  assert.ok(countriesOf('Western Europe').some(item => item.name === 'Belgium'));
  assert.ok(countriesOf(item => item.population > 1e9).length >= 2);
  assert.throws(() => country('Frence'), (error: Error) => error instanceof TenvideoError && /Did you mean 'France'/.test(error.message));

  assert.ok(cities().length > 1000 && cities()[0].rank === 0);
  near([...locate('Paris'), 0, 0] as unknown as Pixel, [2.35, 48.86, 0, 0], 0.2);
  assert.ok(locate('São Paulo')[1] < -20 && locate('sao paulo')[1] < -20);
  assert.equal(findCity('Portland, US')?.country, 'US');
  assert.equal(findCity('Valencia, Spain')?.country, 'ES');
  assert.deepEqual(locate([12, 34]), [12, 34]);
  assert.deepEqual(locate('Kenya'), country('Kenya').at, 'a country is where its name is written');
  assert.throws(() => locate('Atlantis'), /give its \[longitude, latitude\]/);
  assert.throws(() => locate([1] as never), /\[longitude, latitude\]/);

  // France's main part is in Europe; the whole of it reaches South America
  const lons = (item: ReturnType<typeof mainland>) => (item.geometry.type === 'MultiPolygon' ? item.geometry.coordinates.flat(2) : item.geometry.coordinates.flat()).map(point => point[0]);
  assert.ok(Math.min(...lons(mainland(country('France')))) > -10 && Math.min(...lons(country('France').feature)) < -50);
});

test('the world is drawn: land where there is land, sea where there is sea', async () => {
  const points: [number, number, number[]][] = [[10, 22, LAND], [134, -25, LAND], [-55, -10, LAND], [100, 60, LAND], [-30, 0, SEA], [-140, -20, SEA], [80, -20, SEA]];
  const got = await pixels(film(flat()), 0, points.map(([lon, lat]) => at(lon, lat)));
  points.forEach(([lon, lat, want], n) => near(got[n], want, 2, `at ${lon}, ${lat}`));
  // a map with no size takes the size of what it is in
  near(await pixel(composition({ size: [400, 200], duration: 1, fps: 10, layers: [map({ projection: 'equirectangular', padding: 0, style: PLAIN })] }), 0, ...at(134, -25)), LAND);
  // lakes and rivers, borders and coasts, when the style has them
  const lined = flat({ style: { ...PLAIN, border: '#ff0000', borderWidth: 3, coast: '#ff00ff', coastWidth: 3, graticule: '#ffffff', graticuleWidth: 2, graticuleStep: 30 } }), drawn = await frameOf(lined);
  assert.ok(drawn.count(isRed) > 300, 'borders') ;
  assert.ok(drawn.count(isMagenta) > 800, 'coasts');
  near(await look(lined, 0, -150, 0), [255, 255, 255, 255], 40, 'the equator is a line of the grid');
  assert.equal((await frameOf(flat())).count(isRed), 0);
});

test('every projection takes the same camera', async () => {
  assert.ok(projectionNames.length >= 24);
  for (const name of projectionNames) {
    const one = map({ size: [300, 200], projection: name, center: [10, 20], zoom: 1.5, style: PLAIN });
    const [x, y] = one.project([10, 20]);
    assert.ok(Math.abs(x - 150) < 0.01 && Math.abs(y - 100) < 0.01, `${name}: the centre is in the middle (${x}, ${y})`);
    const [east] = one.project([30, 20]), [, north] = one.project([10, 40]);
    assert.ok(east > 152 && north < 98, `${name}: east is right and north is up`);
    near(await pixel(film(one, [300, 200]), 0, 150, 100), LAND, 2, `${name}: Niger is land`);
  }
  // a globe has an edge, and what is behind it is not drawn
  const globe = map({ size: [200, 200], projection: 'globe', center: [10, 20], style: PLAIN, show: [marker([-170, -20], { color: '#ff0000', size: 40, stroke: false }), marker([40, 30], { color: '#ff00ff', size: 16, stroke: false })] });
  const seen = await frameOf(globe, 0, [200, 200]);
  near(await pixel(film(globe, [200, 200]), 0, 3, 3), [0, 0, 0, 255], 2, 'outside the globe is the background');
  assert.equal(seen.count(isRed), 0, 'a marker on the far side is not seen');
  assert.ok(seen.count(isMagenta) > 100, 'one on the near side is');
  assert.throws(() => map({ projection: 'flat' as ProjectionName }), /no projection is called 'flat'/);
  // conic and satellite options, and any d3 projection
  assert.ok(map({ size: [300, 200], projection: { name: 'conicEqualArea', parallels: [40, 60] }, fit: 'Europe' }).view(0).zoom > 2);
  assert.ok(map({ size: [300, 200], projection: { name: 'satellite', distance: 3, tilt: 10 }, center: [0, 0], zoom: 2 }).project([0, 0])[0] > 0);
});

test('the camera: fitting, centring, turning and animating', () => {
  const size: [number, number] = [800, 400];
  const world0 = map({ size }).view(0), france = map({ size, fit: 'France' }).view(0);
  assert.ok(france.center[0] > 0 && france.center[0] < 5 && france.center[1] > 45 && france.center[1] < 48, `France is centred on France (${france.center})`);
  assert.ok(france.zoom > world0.zoom + 3.5, `and without French Guiana it is close in (${france.zoom})`);
  for (const city of [[-4.49, 48.39], [7.75, 48.58], [5.37, 43.3], [3.06, 50.63]] as const) {
    const [x, y] = map({ size, fit: 'France' }).project(city);
    assert.ok(x > 15 && x < 785 && y > 15 && y < 385, `${city} is in the picture (${x}, ${y})`);
  }
  // padding keeps it off the edges; several things fit together; a box and GeoJSON fit too
  assert.ok(map({ size, fit: 'France', padding: 120 }).view(0).zoom < france.zoom - 0.5);
  const iberia = map({ size, fit: ['Spain', 'Portugal'] }).view(0);
  assert.ok(iberia.center[0] < 0 && iberia.center[0] > -8 && iberia.zoom < map({ size, fit: 'Portugal' }).view(0).zoom);
  const boxed = map({ size, fit: [100, -5, 140, 5], padding: 0 });
  assert.ok(Math.abs(boxed.project([100, 0])[0]) < 2 && Math.abs(boxed.project([140, 0])[0] - 800) < 2, 'a box fills the width');
  assert.ok(Math.abs(map({ size, fit: { type: 'Point', coordinates: [5, 5] } as never, zoom: 6 }).view(0).center[0] - 5) < 0.01);
  assert.ok(map({ size, fit: 'Asia' }).view(0).center[0] > 60);
  // covering: the square world fills a wide picture, its top and bottom out of sight
  const covered = map({ size, cover: true });
  assert.ok(Math.abs(covered.project([-180, 0])[0]) < 1 && Math.abs(covered.project([180, 0])[0] - 800) < 1 && covered.project([0, 80])[1] < 0 && covered.view(0).zoom > world0.zoom + 0.9);
  assert.ok(map({ size, camera: flight([{ at: 0, fit: 'world', cover: true }]) }).view(0).zoom > world0.zoom + 0.9);
  assert.ok(map({ size, fit: 'Russia' }).view(0).center[0] > 60, 'a country across the 180th meridian is centred on itself');

  // a place and a zoom; either alone keeps the other from the whole world
  const tokyo = map({ size, center: 'Tokyo', zoom: 9 }).view(0);
  assert.ok(Math.abs(tokyo.center[0] - 139.75) < 0.1 && tokyo.zoom === 9);
  assert.equal(map({ size, center: 'Tokyo' }).view(0).zoom, world0.zoom);
  assert.deepEqual(map({ size, zoom: 5 }).view(0).center, world0.center);
  // each one more of zoom is twice as close
  const near1 = map({ size, center: [0, 0], zoom: 4 }).project([10, 0])[0] - 400, near2 = map({ size, center: [0, 0], zoom: 5 }).project([10, 0])[0] - 400;
  assert.ok(Math.abs(near2 / near1 - 2) < 1e-9 && Math.abs(near1 - (10 / 360) * 256 * 16) < 1e-6, 'at zoom 0 the world is 256 units wide');
  // bearing: the compass direction that is up
  const turned = map({ size, center: [0, 0], zoom: 4, bearing: 90 }).project([10, 0]);
  assert.ok(Math.abs(turned[0] - 400) < 1e-6 && turned[1] < 200 - 100, `with a bearing of 90, east is up (${turned})`);
  // everything animates
  const moving = map({ size, center: t => [t * 10, 0], zoom: tween(2, 4, { duration: 2, ease: 'linear' }), bearing: t => t * 5, scale: t => 1 + t });
  assert.deepEqual(moving.view(1), { center: [10, 0], zoom: 3 + 1, bearing: 5, pitch: 0 });
  assert.equal(map({ size, camera: t => ({ center: 'Paris', zoom: 3 + t }) }).view(2).zoom, 5);
  assert.throws(() => map({ size, scale: 0 }).view(0), /scale must be more than 0/);
  assert.throws(() => map({}).view(0), /give the map a size/);
});

test('a flight goes from view to view, pulling back as far as the distance asks', () => {
  const size: [number, number] = [800, 400];
  const trip = map({ size, camera: flight([{ at: 0, center: 'London', zoom: 8 }, { at: 4, center: 'Tokyo', zoom: 8, hold: 1 }, { at: 7, zoom: 11 }]) });
  const london = locate('London'), tokyo = locate('Tokyo');
  near([...trip.view(0).center, trip.view(0).zoom, 0] as unknown as Pixel, [...london, 8, 0], 1e-6);
  near([...trip.view(-5).center, 0, 0] as unknown as Pixel, [...london, 0, 0], 1e-6, 'before it starts it is at its first stop');
  const mid = trip.view(2);
  assert.ok(mid.zoom < 4.5, `half way from London to Tokyo it has pulled far back (${mid.zoom})`);
  assert.ok(mid.center[1] > 55, `and is over the north, on the shortest way (${mid.center})`);
  let last = 0;
  for (let t = 0; t <= 4; t += 0.25) { const done = 1 - Math.hypot(trip.view(t).center[0] - tokyo[0], trip.view(t).center[1] - tokyo[1]) / 200; assert.ok(done >= last - 1e-9, 'it only ever gets nearer'); last = done; }
  for (const t of [4, 4.5, 5]) near([...trip.view(t).center, trip.view(t).zoom, 0] as unknown as Pixel, [...tokyo, 8, 0], 1e-6, `it holds at Tokyo (${t})`);
  // the last stop gives only a zoom: the place is kept, and it goes straight in
  assert.ok(trip.view(6).zoom > 8 && trip.view(6).zoom < 11 && Math.abs(trip.view(6).center[0] - tokyo[0]) < 1e-6);
  assert.equal(trip.view(99).zoom, 11);
  // a short hop hardly pulls back; 'direct' never does
  const hop = map({ size, camera: flight([{ at: 0, center: [0, 0], zoom: 8 }, { at: 2, center: [0.2, 0], zoom: 8 }]) });
  assert.ok(hop.view(1).zoom > 7.5);
  const direct = map({ size, camera: flight([{ at: 0, center: [0, 0], zoom: 2 }, { at: 2, center: [40, 0], zoom: 6 }], { path: 'direct', ease: 'linear' }) });
  near([...direct.view(1).center, direct.view(1).zoom, 0] as unknown as Pixel, [20, 0, 4, 0], 1e-6);
  // stops can fit things, and a flight between two views meets both exactly
  const fitted = map({ size, camera: flight([{ at: 0, fit: 'world' }, { at: 3, fit: 'Japan' }]) });
  assert.deepEqual(fitted.view(3), map({ size, fit: 'Japan' }).view(0));
  const a = { center: [0, 0] as const, zoom: 3, bearing: 350, pitch: 0 }, b = { center: [50, 20] as const, zoom: 5, bearing: 10, pitch: 40 };
  assert.deepEqual(between(a, b, 0, 800), a);
  assert.deepEqual(between(a, b, 1, 800), b);
  assert.ok(Math.abs(between(a, b, 0.5, 800).bearing - 360) < 1e-9, 'a turn takes the short way round');
  assert.ok(between(a, b, 0.5, 800).pitch > 0 && between(a, b, 0.5, 800).pitch < 40, 'and the lean changes on the way');
  assert.throws(() => flight([]), /at least one stop/);
  assert.throws(() => flight([{ at: 0, hold: 2 }, { at: 1 }]), /before stop 1 has left/);
});

test('styles: the ones that come with it, and changing them', async () => {
  assert.ok(styleNames.length >= 14 && styleNames.includes('satellite') && styleNames.includes('atlas'));
  for (const name of styleNames) {
    const picture = await frameOf(map({ size: [200, 100], projection: name === 'satellite' ? 'globe' : 'naturalEarth', style: name, labels: true }), 0, [200, 100]);
    const first = [picture.data[0], picture.data[1], picture.data[2]];
    assert.ok(picture.count(p => Math.abs(p[0] - first[0]) + Math.abs(p[1] - first[1]) + Math.abs(p[2] - first[2]) > 24) > 2000, `${name} draws a world`);
  }
  const changed = mapStyle('dark', { land: '#123456', countryLabel: { size: 30 } });
  assert.equal(changed.land, '#123456');
  assert.equal(changed.ocean, styles.dark.ocean);
  assert.deepEqual(changed.countryLabel, { ...styles.dark.countryLabel, size: 30 });
  assert.equal(mapStyle({ land: '#abcdef' }).coast, styles.light.coast, 'a style with parts left out is the light one with those changed');
  assert.throws(() => mapStyle('loud' as never), /no style is called 'loud'/);
  // political: neighbours never share a colour
  const colours = ['#ff0000', '#00ff00', '#0000ff', '#ffff00', '#ff00ff', '#00ffff', '#ffffff'];
  const political = map({ size: [400, 200], projection: 'equirectangular', padding: 0, style: { ...PLAIN, landColors: colours } });
  const [france, germany, spain] = await pixels(film(political), 0, [at(2.5, 47), at(10, 51), at(-4, 40)]);
  assert.notDeepEqual(france, germany);
  assert.notDeepEqual(france, spain);
  // dots: land as dots, and nothing between them
  const dotted = await frameOf(flat({ style: { ...PLAIN, land: false, dots: { step: 6, size: 0.5, color: '#ff0000' } } }));
  assert.ok(dotted.count(isRed) > 150 && dotted.count(p => p[2] > 200 && p[0] < 60) > 60000, 'red dots on the sea-coloured world');
  // names, when asked for
  const named: MapStyleLike = { ...PLAIN, countryLabel: { color: '#ff00ff', halo: false }, cityLabel: { color: '#ff00ff', halo: false }, cityDot: '#ff00ff' };
  assert.equal((await frameOf(map({ size: [800, 400], style: named }), 0, [800, 400])).count(isMagenta), 0);
  const written = (await frameOf(map({ size: [800, 400], style: named, labels: { countries: 2 } }), 0, [800, 400])).count(isMagenta);
  assert.ok(written > 150, `countries are named (${written})`);
  const fewer = (await frameOf(map({ size: [800, 400], style: named, fit: 'Europe', labels: { cities: true } }), 0, [800, 400])).count(isMagenta);
  const more = (await frameOf(map({ size: [800, 400], style: named, fit: 'Europe', labels: { cities: 2 } }), 0, [800, 400])).count(isMagenta);
  assert.ok(more > fewer * 1.5 && fewer > 0, `more ranks of city, more names (${fewer}, ${more})`);
});

test('countries are picked out and coloured by numbers', async () => {
  near(await look(flat({ show: [highlight('Australia', { fill: '#ff0000' })] }), 0, 134, -25), RED);
  near(await look(flat({ show: [highlight('Australia', { fill: '#ff0000' })] }), 0, -55, -10), LAND, 2, 'and no other');
  near(await look(flat({ show: [highlight('Oceania', { fill: '#ff0000' })] }), 0, 134, -25), RED, 2, 'a continent is its countries');
  near(await look(flat({ show: [highlight(item => item.name === 'Brazil', { fill: '#ff0000' })] }), 0, -55, -10), RED);
  const fading = flat({ show: [highlight('Australia', { fill: '#ff0000', opacity: tween(0, 1, { duration: 2, ease: 'linear' }) })] });
  near(await look(fading, 0, 134, -25), LAND);
  near(await look(fading, 1, 134, -25), [128, 128, 0, 255], 4);
  near(await look(flat({ style: { ...PLAIN, accent: '#ff0000' }, show: [highlight('Australia')] }), 0, 134, -25), RED, 2, 'the colour is the style\'s accent unless it says');
  // lines of a style lie over a highlight, unless it is put over them
  const bordered = { ...PLAIN, coast: '#ffffff', coastWidth: 6 };
  const under = await frameOf(flat({ style: bordered, show: [highlight('Australia', { fill: '#ff0000', stroke: '#ff0000', strokeWidth: 8 })] })), over = await frameOf(flat({ style: bordered, show: [highlight('Australia', { fill: '#ff0000', stroke: '#ff0000', strokeWidth: 8, over: true })] }));
  assert.ok(over.count(isRed) > under.count(isRed) + 30);

  const scale = colorScale(['#000000', '#ffffff'], [0, 100]);
  assert.equal(scale(0), colorScale(['#000000', '#ffffff'], [0, 100])(-5), 'values past the ends take the end colours');
  near(await look(flat({ show: [choropleth({ Australia: 10, Brazil: 0 }, { colors: ['#000000', '#ffffff'] })] }), 0, 134, -25), [255, 255, 255, 255]);
  near(await look(flat({ show: [choropleth({ Australia: 10, Brazil: 0 }, { colors: ['#000000', '#ffffff'] })] }), 0, -55, -10), [0, 0, 0, 255]);
  near(await look(flat({ show: [choropleth({ Australia: 5, Brazil: 0 }, { colors: ['#000000', '#ffffff'], domain: [0, 10] })] }), 0, 134, -25), [128, 128, 128, 255], 2);
  near(await look(flat({ show: [choropleth({ Australia: 4, Brazil: 0 }, { colors: ['#000000', '#ffffff'], domain: [0, 10], steps: 2 })] }), 0, 134, -25), [0, 0, 0, 255], 2, 'in classes');
  near(await look(flat({ show: [choropleth({ Australia: 10, Brazil: 1 }, { colors: ['#000000', '#ffffff'], domain: [1, 100], scale: 'log' })] }), 0, 134, -25), [128, 128, 128, 255], 2, 'on a log scale');
  // the data arrives: all at once, or the least first
  near(await look(flat({ show: [choropleth({ Australia: 10, Brazil: 0 }, { colors: ['#000000', '#ffffff'], amount: 0.5 })] }), 0, 134, -25), [128, 255, 128, 255], 3);
  const wave = flat({ show: [choropleth({ Australia: 10, Brazil: 0 }, { colors: ['#ff0000', '#ff0000'], amount: t => (t >= 0 ? 1 : 0), stagger: 2 })] });
  near(await look(wave, 1, -55, -10), RED);
  near(await look(wave, 1, 134, -25), LAND);
  near(await look(wave, 2, 134, -25), RED);
  assert.throws(() => choropleth({}), /at least one country/);
  await assert.rejects(look(flat({ show: [choropleth({ Narnia: 1 })] }), 0, 0, 0), /no country is called 'Narnia'/);
});

test('markers, routes and bubbles are drawn where their places are, when their time comes', async () => {
  near(await look(flat({ show: [marker([0, 0], { color: '#ff0000', size: 20, stroke: false })] }), 0, 0, 0), RED);
  const popping = flat({ show: [marker([0, 0], { color: '#ff0000', size: 20, stroke: false, appear: 1 })] });
  near(await look(popping, 0.5, 0, 0), SEA, 2, 'not before it appears');
  near(await look(popping, 2, 0, 0), RED);
  // each shape, a moving place, a label, rings
  for (const shape of ['dot', 'ring', 'pin', 'square', 'diamond'] as const) assert.ok((await frameOf(flat({ show: [marker([0, 0], { shape, color: '#ff0000', size: 24, stroke: false })] }))).count(isRed) > 60, shape);
  assert.equal((await frameOf(flat({ show: [marker([0, 0], { shape: 'none', color: '#ff0000' })] }))).count(isRed), 0);
  near(await look(flat({ show: [marker(t => [t * 30, 0], { color: '#ff0000', size: 20, stroke: false })] }), 3, 90, 0), RED);
  const labelled = await frameOf(flat({ show: [marker([0, 0], { shape: 'none', label: 'Null Island', labelStyle: { color: '#ff00ff', halo: false, size: 24 } })] }));
  assert.ok(labelled.count(isMagenta) > 100);
  const ringed = (await frameOf(flat({ show: [marker([0, 0], { color: '#ff0000', size: 10, stroke: false, pulse: true })] }), 0.9)).count(p => p[0] > 60 && p[2] < 250);
  assert.ok(ringed > (await frameOf(flat({ show: [marker([0, 0], { color: '#ff0000', size: 10, stroke: false })] }), 0.9)).count(p => p[0] > 60 && p[2] < 250) + 40, 'rings spread from it');

  // a route along the equator from 40°W to 40°E, half drawn
  const half = flat({ show: [route([[-40, 0], [40, 0]], { color: '#ff0000', width: 6, progress: 0.5 })] });
  near(await look(half, 0, -25, 0), RED);
  assert.ok(!isRed(await look(half, 0, 25, 0)));
  const drawing = flat({ show: [route([[-40, 0], [40, 0]], { color: '#ff0000', width: 6, draw: { start: 1, duration: 2, ease: 'linear' } })] });
  assert.ok(!isRed(await look(drawing, 1, -25, 0)) && isRed(await look(drawing, 2, -25, 0)) && !isRed(await look(drawing, 2, 25, 0)) && isRed(await look(drawing, 3.1, 25, 0)));
  // a comet: only the last part of it
  const comet = flat({ show: [route([[-40, 0], [40, 0]], { color: '#ff0000', width: 6, trail: 0.25, fade: false })] });
  assert.ok(!isRed(await look(comet, 0, -25, 0)) && isRed(await look(comet, 0, 30, 0)));
  // over the globe, the shortest way from 90°W to 90°E at 50°N goes over the pole, not along the parallel
  const polar = flat({ show: [route([[-90, 50], [90, 50]], { color: '#ff0000', width: 6 })] });
  assert.ok(isRed(await look(polar, 0, -90, 70)) && !isRed(await look(polar, 0, 0, 50)));
  assert.ok(geodesic([[-90, 50], [90, 50]]).some(point => point[1] > 85));
  // …straight in the picture it does; and an arc bows upward by half its bend
  const straight = flat({ show: [route([[-90, 50], [90, 50]], { color: '#ff0000', width: 6, path: 'straight' })] });
  assert.ok(isRed(await look(straight, 0, 0, 50)));
  const arc = film(flat({ show: [route([[-40, 0], [40, 0]], { color: '#ff0000', width: 4, path: 'arc', bend: 0.25 })] }));
  assert.ok(isRed(await pixel(arc, 0, 200, 89)) && !isRed(await pixel(arc, 0, 200, 100)));
  // heads lead it; dashes travel
  for (const head of ['dot', 'arrow', 'plane'] as const) {
    const led = (await frameOf(flat({ show: [route([[-40, 0], [40, 0]], { color: '#00ff00', headColor: '#ff0000', head, headSize: 30, progress: 0.5 })] }))).count(isRed);
    assert.ok(led > 100, `${head} (${led})`);
  }
  const dashed = flat({ show: [route([[-40, 0], [40, 0]], { color: '#ff0000', width: 6, dash: [10, 10], dashSpeed: 10 })] });
  assert.notEqual(isRed(await pixel(film(dashed), 0, 180, 100)), isRed(await pixel(film(dashed), 1, 180, 100)));
  assert.throws(() => route(['Paris']), /at least two places/);
  assert.ok(isRed(await look(flat({ show: [route({ type: 'LineString', coordinates: [[-40, 0], [40, 0]] }, { color: '#ff0000', width: 6 })] }), 0, 0, 0)), 'a GeoJSON line is a route');

  // bubbles: areas are the numbers
  const sized = film(flat({ show: [bubbles([{ at: [0, 0], value: 4 }, { at: [90, 0], value: 1 }], { max: 20, color: '#ff0000', opacity: 1, stroke: false })] }));
  const [big, small, outside] = await pixels(sized, 0, [[217, 100], [308, 100], [313, 100]]);
  assert.ok(isRed(big) && isRed(small) && !isRed(outside), 'four times the number, twice the radius');
  const growing = flat({ show: [bubbles([{ at: [0, 0], value: 4 }, { at: [90, 0], value: 1 }], { max: 20, color: '#ff0000', opacity: 1, stroke: false, grow: t => (t > 0 ? 1 : 0), stagger: 1 })] });
  assert.ok(isRed(await look(growing, 0.5, 0, 0)) && !isRed(await look(growing, 0.5, 90, 0)) && isRed(await look(growing, 1.5, 90, 0)), 'one after another, the largest first');

  // any GeoJSON, an item of one's own, and an item on its own clock
  const square = { type: 'Polygon', coordinates: [[[-20, -20], [-20, 20], [20, 20], [20, -20], [-20, -20]]] } as const;
  near(await look(flat({ show: [geo(square as never, { fill: '#ff0000', stroke: false })] }), 0, 0, 0), RED);
  const file = join(dir, 'square.geojson');
  writeFileSync(file, JSON.stringify(square));
  near(await look(flat({ show: [geo(file, { fill: '#ff0000', stroke: false })] }), 0, 0, 0), RED);
  await assert.rejects(look(flat({ show: [geo(join(dir, 'none.geojson'))] }), 0, 0, 0), /could not read the GeoJSON file/);
  const own: MapItem = { kind: 'cross', draw(ctx, frame) { const point = frame.project('Nairobi')!; ctx.fillStyle = '#ff0000'; ctx.fillRect(point[0] - 5, point[1] - 5, 10, 10); } };
  near(await look(flat({ show: [own] }), 0, ...locate('Nairobi') as [number, number]), RED);
  const later = flat({ show: [timed(marker([0, 0], { color: '#ff0000', size: 20, stroke: false, appear: 1 }), { start: 2, end: 5, fade: 0 })] });
  assert.ok(!isRed(await look(later, 2.5, 0, 0)) && isRed(await look(later, 4, 0, 0)) && !isRed(await look(later, 6, 0, 0)), 'its second 1 is the map\'s second 3');
});

test('timed() fades whatever it holds: a route, coloured countries, circles, a pulsing marker', async () => {
  // (each item at full strength over the sea or the land, and the same half faded in by timed(): half its colour)
  const items: [string, MapItem, number, number, number[]][] = [
    ['route', route([[-170, 0], [-120, 0]], { color: '#ff0000', width: 8, path: 'straight' }), -145, 0, [128, 0, 128, 255]],
    ['choropleth', choropleth({ Brazil: 1 }, { colors: ['#ff0000', '#ff0000'] }), -52, -10, [128, 128, 0, 255]],
    ['bubbles', bubbles([{ at: [-145, 0], value: 1 }], { color: '#ff0000', opacity: 1, max: 10, stroke: false }), -145, 0, [128, 0, 128, 255]],
    ['marker', marker([-145, 0], { color: '#ff0000', size: 20, stroke: false, pulse: true }), -145, 0, [128, 0, 128, 255]]
  ];
  for (const [name, item, lon, lat, faded] of items) {
    near(await look(flat({ show: [item] }), 1, lon, lat), RED, 2, name);
    near(await look(flat({ show: [timed(item, { start: 0, end: 10, fade: 2 })] }), 1, lon, lat), faded, 3, `${name}, half faded in`);
  }
});

test('the night falls where the sun is not', async () => {
  const june = sunPosition('2026-06-21T12:00:00Z'), march = sunPosition(Date.UTC(2026, 2, 20, 12)), december = sunPosition(new Date('2026-12-21T00:00:00Z'));
  assert.ok(Math.abs(june[0]) < 2 && Math.abs(june[1] - 23.43) < 0.1, `at noon in June the sun is over the tropic near Greenwich (${june})`);
  assert.ok(Math.abs(march[1]) < 0.5 && Math.abs(march[0]) < 3, `at the equinox it is over the equator (${march})`);
  assert.ok(Math.abs(december[1] + 23.43) < 0.1 && Math.abs(Math.abs(december[0]) - 180) < 2, `at midnight in December, over the other tropic and the far side (${december})`);
  const dusk = flat({ show: [night({ date: '2026-06-21T12:00:00Z', color: '#000000', opacity: 0.5 })] });
  near(await look(dusk, 0, -30, 0), SEA, 2, 'day in the Atlantic');
  near(await look(dusk, 0, -170, -25), [0, 0, 128, 255], 3, 'night in the Pacific');
  near(await look(dusk, 0, 60, -85), [0, 0, 128, 255], 130, 'and in the Antarctic winter');
  assert.ok((await look(dusk, 0, 20, -75))[2] < 250 || (await look(dusk, 0, 20, -75))[1] > 0);
  // the moment can move
  const turning = flat({ show: [night({ date: t => Date.UTC(2026, 5, 21, 12) + t * 3600000, color: '#000000', opacity: 0.5, twilight: false })] });
  near(await look(turning, 0, 140, 0), [0, 0, 128, 255], 3);
  near(await look(turning, 9, -140, 0), SEA, 2, 'nine hours on, it is day there');
  assert.throws(() => sunPosition('whenever'), /is not a date/);
});

test('a picture of the Earth is drawn through any projection', async () => {
  // a picture whose red says how far east and whose green how far south
  const canvas = createCanvas(720, 360), ctx = canvas.getContext('2d'), data = ctx.createImageData(720, 360);
  for (let y = 0; y < 360; y++) for (let x = 0; x < 720; x++) data.data.set([(x / 720) * 255, (y / 360) * 255, 128, 255], (y * 720 + x) * 4);
  ctx.putImageData(data, 0, 0);
  const file = join(dir, 'earth.png');
  writeFileSync(file, canvas.toBuffer('image/png'));
  const bare: MapStyleLike = { ...PLAIN, land: false, ocean: false, imagery: { image: file } };
  for (const projection of ['equirectangular', 'mercator', 'naturalEarth', 'robinson', 'globe', 'stereographic', 'conicEqualArea'] as const) {
    const one = map({ size: [400, 240], projection, style: bare, center: [20, 10], zoom: 1 });
    const places: [number, number][] = [[20, 10], [60, 30], [-30, -20], [35, 55], [0, -45]], points = places.map(place => one.project(place).map(Math.round) as [number, number]);
    const got = await pixels(film(one, [400, 240]), 0, points);
    places.forEach(([lon, lat], n) => near(got[n], [((lon + 180) / 360) * 255, ((90 - lat) / 180) * 255, 128, 255], 5, `${projection} at ${lon}, ${lat}`));
  }
  near(await pixel(film(map({ size: [300, 300], projection: 'globe', style: bare }), [300, 300]), 0, 4, 4), [0, 0, 0, 255], 2, 'nothing outside the world');
  // the photograph that comes with the module: sand in the Sahara, deep blue in the Pacific, white at the pole
  const earth = film(map({ size: [400, 200], projection: 'equirectangular', padding: 0, style: mapStyle('satellite', { border: false }) }));
  const [sahara, pacific, pole] = await pixels(earth, 0, [at(10, 23), at(-140, -20), at(60, -85)]);
  assert.ok(sahara[0] > 150 && sahara[0] > sahara[2] + 50, `sand (${sahara})`);
  assert.ok(pacific[2] > pacific[0] + 20 && pacific[0] < 60, `sea (${pacific})`);
  assert.ok(pole[0] > 200 && pole[1] > 200 && pole[2] > 200, `ice (${pole})`);
  await assert.rejects(pixel(film(map({ size: [100, 100], style: { imagery: 'mars' as never } })), 0, 1, 1), /no imagery is called 'mars'/);
});

// ---- tiles, without the network ----
const png = (r: number, g: number, b: number) => { const canvas = createCanvas(64, 64), ctx = canvas.getContext('2d'); ctx.fillStyle = `rgb(${r}, ${g}, ${b})`; ctx.fillRect(0, 0, 64, 64); return new Uint8Array(canvas.toBuffer('image/png')); };
// a vector tile, written out by hand (github.com/mapbox/vector-tile-spec)
interface TileFeature { type: 1 | 2 | 3; tags: Record<string, string | number>; rings: [number, number][][] }
function vectorTile(layers: Record<string, TileFeature[]>): Uint8Array {
  const zig = (n: number) => (n << 1) ^ (n >> 31), out = new PbfWriter();
  for (const [name, features] of Object.entries(layers)) {
    out.writeMessage(3, (_item: unknown, pbf: PbfWriter) => {
      const keys: string[] = [], values: (string | number)[] = [];
      pbf.writeVarintField(15, 2);
      pbf.writeStringField(1, name);
      for (const feature of features) {
        const tags: number[] = [], geometry: number[] = [];
        for (const [key, value] of Object.entries(feature.tags)) tags.push(keys.includes(key) ? keys.indexOf(key) : keys.push(key) - 1, values.includes(value) ? values.indexOf(value) : values.push(value) - 1);
        let x = 0, y = 0;
        for (const ring of feature.rings) {
          ring.forEach(([px, py], i) => { if (i < 2) geometry.push(i === 0 ? 9 : 2 | ((ring.length - 1) << 3)); geometry.push(zig(px - x), zig(py - y)); x = px; y = py; });
          if (feature.type === 3) geometry.push(15);
        }
        pbf.writeMessage(2, (_f: unknown, inner: PbfWriter) => { inner.writePackedVarint(2, tags); inner.writeVarintField(3, feature.type); inner.writePackedVarint(4, geometry); }, feature);
      }
      for (const key of keys) pbf.writeStringField(3, key);
      for (const value of values) pbf.writeMessage(4, (_v: unknown, inner: PbfWriter) => (typeof value === 'string' ? inner.writeStringField(1, value) : inner.writeVarintField(5, value)), value);
      pbf.writeVarintField(5, 4096);
    }, features);
  }
  return out.finish();
}

test('picture tiles are fetched once, kept, and laid where they belong', async () => {
  let asked: string[] = [];
  const tiles = rasterTiles('test://pictures/{z}/{x}/{y}.png', { attribution: 'Test tiles', fetch: async url => { asked.push(url); const [z, x, y] = url.match(/(\d+)\/(\d+)\/(\d+)\.png/)!.slice(1).map(Number); return x === 2 && y === 2 ? undefined : png(x * 60, y * 60, z * 20); } });
  const style = mapStyle({ ...PLAIN, imagery: tiles });
  // at zoom 2 the world is 1024 units of four tiles each way; this view shows the middle four
  const middle = () => map({ size: [512, 512], center: [0, 0], zoom: 2, style, credit: false }), cacheDir = join(dir, 'tiles');
  const got = await pixels(film(middle(), [512, 512]), 0, [[100, 100], [400, 100], [100, 400], [400, 400]], { cacheDir });
  near(got[0], [60, 60, 40, 255], 3);
  near(got[1], [120, 60, 40, 255], 3);
  near(got[2], [60, 120, 40, 255], 3);
  near(got[3], SEA, 3, 'where a tile is missing, the drawn map shows');
  assert.deepEqual([...asked].sort(), ['test://pictures/2/1/1.png', 'test://pictures/2/1/2.png', 'test://pictures/2/2/1.png', 'test://pictures/2/2/2.png']);
  // a second render asks for nothing: they are on disk (the missing one too)
  asked = [];
  near(await pixel(film(middle(), [512, 512]), 0, 100, 100, { cacheDir }), [60, 60, 40, 255], 3);
  assert.deepEqual(asked, []);
  // closer than its deepest level, its tiles are enlarged; turned, they turn with the map
  const shallow = rasterTiles('test://shallow/{z}/{x}/{y}.png', { maxZoom: 1, fetch: async url => { const [z, x, y] = url.match(/(\d+)\/(\d+)\/(\d+)\.png/)!.slice(1).map(Number); return png(x * 200, y * 200, z * 100); } });
  near(await pixel(film(map({ size: [512, 512], center: [0, 0], zoom: 4, style: mapStyle({ ...PLAIN, imagery: shallow }), credit: false }), [512, 512]), 0, 400, 100, { cacheDir }), [200, 0, 100, 255], 3);
  near(await pixel(film(map({ size: [512, 512], center: [0, 0], zoom: 2, bearing: 90, style, credit: false }), [512, 512]), 0, 100, 100, { cacheDir }), [120, 60, 40, 255], 3, 'east is up: the north-east tile is at the top left');
  // the credit is written unless it is turned off, and tiles need the web's projection
  assert.equal(middle().credit, 'Test tiles');
  const credited = await pixels(film(map({ size: [512, 512], center: [0, 0], zoom: 2, style: mapStyle({ ...PLAIN, imagery: tiles, cityLabel: { color: '#ff00ff', halo: false } }) }), [512, 512]), 0, Array.from({ length: 60 * 12 }, (_, i): [number, number] => [452 + (i % 60), 494 + Math.floor(i / 60)]), { cacheDir });
  assert.ok(credited.filter(isMagenta).length + credited.filter(p => p[0] > 100 && p[2] > 100).length > 10, 'the credit is in the corner');
  assert.throws(() => map({ projection: 'globe', style }), /tiles are cut for the 'mercator' projection/);
  await assert.rejects(pixel(film(map({ size: [64, 64], center: [0, 0], zoom: 2, style: mapStyle({ imagery: rasterTiles('test://down/{z}/{x}/{y}.png', { fetch: async () => { throw new TenvideoError('the server is down'); } }) }) }), [64, 64]), 0, 1, 1, { cacheDir }), /the server is down/);
});

test('renders side by side in threads fetch the same tiles into one cache folder without tripping over each other', async () => {
  // (each thread asks for the same thousand tiles at the same moment, as parallel renders of one film would)
  const code = `
    const { workerData } = require('node:worker_threads');
    (async () => {
      const { TileStore, rasterTiles } = await import(workerData.tiles);
      const store = new TileStore(rasterTiles('test://threads/{z}/{x}/{y}.png', { fetch: async url => new TextEncoder().encode(url.repeat(50)) }), { cacheDir: workerData.cacheDir });
      Atomics.wait(new Int32Array(workerData.gate), 0, 0);
      for (let x = 0; x < 32; x++) for (let y = 0; y < 32; y++) {
        const text = Buffer.from(await store.get({ z: 5, x, y })).toString();
        if (text !== ('test://threads/5/' + x + '/' + y + '.png').repeat(50)) throw new Error('tile ' + x + ', ' + y + ' is wrong');
      }
    })().catch(error => { throw error; });`;
  const gate = new SharedArrayBuffer(4), cacheDir = join(dir, 'threads'), tiles = new URL('../src/tiles.ts', import.meta.url).href;
  const workers = Array.from({ length: 4 }, () => new Worker(code, { eval: true, workerData: { tiles, cacheDir, gate } }));
  const ended = workers.map(worker => new Promise<string>(done => { worker.on('error', error => done(error instanceof Error ? error.message : String(error))); worker.on('exit', code => done(`exit ${code}`)); }));
  await new Promise(done => setTimeout(done, 800));
  Atomics.store(new Int32Array(gate), 0, 1);
  Atomics.notify(new Int32Array(gate), 0);
  assert.deepEqual(await Promise.all(ended), ['exit 0', 'exit 0', 'exit 0', 'exit 0']);
});

test('streets are drawn from vector tiles in the map\'s own style', async () => {
  const bytes = vectorTile({
    water: [{ type: 3, tags: { class: 'ocean' }, rings: [[[0, 0], [2048, 0], [2048, 4096], [0, 4096]]] }],
    transportation: [{ type: 2, tags: { class: 'motorway' }, rings: [[[2560, 0], [2560, 4096]]] }, { type: 2, tags: { class: 'ferry' }, rings: [[[3800, 0], [3800, 4096]]] }],
    building: [{ type: 3, tags: {}, rings: [[[3000, 1000], [3400, 1000], [3400, 1400], [3000, 1400]]] }],
    park: [{ type: 3, tags: { class: 'national_park' }, rings: [[[3000, 3000], [3600, 3000], [3600, 3600], [3000, 3600]]] }],
    place: [{ type: 1, tags: { class: 'city', name: 'Testville', rank: 1 }, rings: [[[1024, 3072]]] }, { type: 1, tags: { class: 'peak', name: 'Nowhere' }, rings: [[[100, 100]]] }]
  });
  const parsed = parseTile(bytes);
  assert.deepEqual([...parsed.paths.keys()].sort(), ['building', 'park', 'road:motorway', 'water']);
  assert.deepEqual(parsed.places.map(place => [place.name, place.kind]), [['Testville', 'city']]);

  const asked: string[] = [];
  const tiles = streets({ url: 'test://streets/{z}/{x}/{y}.pbf', fetch: async url => { asked.push(url); return bytes; } });
  const style: MapStyleLike = { ...PLAIN, highway: '#ff0000', building: '#ffff00', park: '#00ffff', road: '#ffffff', roadCasing: false, cityLabel: { color: '#ff00ff', halo: false } };
  // at zoom 15 a tile of level 14 is 512 units across; this view is exactly the tile just north-east of 0°, 0°
  const middle = 0.010986328125, lat = (Math.atan(Math.sinh(Math.PI / 16384)) * 180) / Math.PI, cacheDir = join(dir, 'streets');
  const close = (more: Parameters<typeof map>[0] = {}) => map({ size: [512, 512], center: [middle, lat], zoom: 15, style, streets: tiles, credit: false, ...more });
  const got = await pixels(film(close(), [512, 512]), 0, [[100, 256], [480, 256], [320, 256], [400, 150], [410, 410], [475, 256]], { cacheDir });
  near(got[0], SEA, 2, 'water is the sea\'s colour');
  near(got[1], LAND, 2, 'the ground is the land\'s');
  near(got[2], RED, 2, 'a motorway');
  near(got[3], [255, 255, 0, 255], 2, 'a building');
  near(got[4], [0, 255, 191, 255], 6, 'a park, over the ground');
  near(got[5], LAND, 2, 'a ferry is not a road');
  assert.ok(asked.includes('test://streets/14/8192/8191.pbf'), asked.join(' '));
  assert.equal((await frameOf(close(), 0, [512, 512])).count(isMagenta), 0, 'no names unless the map has labels');
  const named = (await frameOf(close({ labels: true }), 0, [512, 512])).count(isMagenta);
  assert.ok(named > 30, `the tile's places are named (${named})`);
  assert.equal(close().credit, '© OpenStreetMap contributors · OpenMapTiles · OpenFreeMap');
  // far out, the streets are not asked for at all; coming in, they arrive over the drawn world
  asked.length = 0;
  near(await pixel(film(map({ size: [512, 512], center: [20, 20], zoom: 3, style, streets: tiles, credit: false }), [512, 512]), 0, 256, 256, { cacheDir }), LAND);
  assert.deepEqual(asked, []);
  const arriving = await pixel(film(map({ size: [512, 512], center: [0.7, 0.7], zoom: 5.5, style: { ...style, land: '#000000' }, streets: streets({ url: 'test://half/{z}/{x}/{y}.pbf', fetch: async () => vectorTile({}) }), credit: false }), [512, 512]), 0, 256, 256, { cacheDir });
  near(arriving, [0, 0, 128, 255], 4, 'half way in, the streets\' ground (all land, in a tile with no water) is half over the drawn sea');
  assert.throws(() => map({ projection: 'robinson', streets: true }), /tiles are cut for the 'mercator' projection/);
});

test('a leaning camera: the map goes away into the distance, and what is on it goes with it', async () => {
  // the sums: the middle stays put, far rows are narrower and closer together, and there and back is the same place
  const box = { width: 800, height: 400 }, tilt = lean(60, box)!;
  near(tilt.apply(400, 200) as unknown as Pixel, [400, 200], 1e-9);
  for (const [x, y] of [[400, 200], [130, -300], [700, 350], [0, 0]]) near(tilt.invert(...tilt.apply(x, y))! as unknown as Pixel, [x, y], 1e-6);
  assert.ok(tilt.apply(500, 0)[0] - 400 < 100 && tilt.apply(500, 350)[0] - 400 > 100, 'narrower far off, wider close by');
  assert.ok(tilt.apply(400, 0)[1] - tilt.apply(400, -100)[1] < tilt.apply(400, 300)[1] - tilt.apply(400, 200)[1], 'rows close up towards the horizon');
  assert.equal(lean(0, box), undefined);
  assert.ok(!tilt.ends && tilt.horizon < 0 && lean(80, box)!.ends && lean(80, box)!.horizon > 0, 'leaning far enough, the ground ends inside the picture');
  // the camera carries it: a value, an animation, a stop of a flight
  const size: [number, number] = [800, 400], view = { size, center: [0, 0] as [number, number], zoom: 2, style: PLAIN };
  const level = map(view), leaning = map({ ...view, pitch: 60 });
  assert.equal(leaning.view(0).pitch, 60);
  assert.equal(map({ ...view, pitch: 95 }).view(0).pitch, 80);
  assert.equal(map({ ...view, pitch: time => time * 10 }).view(3).pitch, 30);
  const flown = map({ size, camera: flight([{ at: 0, center: [0, 0], zoom: 2 }, { at: 4, center: [10, 10], zoom: 4, pitch: 50, bearing: 30 }], { ease: 'linear', path: 'direct' }) });
  near([flown.view(0).pitch, flown.view(2).pitch, flown.view(4).pitch] as unknown as Pixel, [0, 25, 50], 1e-9);
  // places are where the lean puts them
  near(leaning.project([0, 0]) as unknown as Pixel, [400, 200], 1e-6);
  assert.ok(leaning.project([30, 30])[0] < level.project([30, 30])[0] - 5 && leaning.project([30, -30])[0] > level.project([30, -30])[0] + 5);
  assert.ok(leaning.project([0, 30])[1] > level.project([0, 30])[1] + 20, 'the far ground is seen edge on');
  // …and the world is drawn there: land, sea, and things on them
  const where = (source: ReturnType<typeof map>, lon: number, lat: number): [number, number] => { const [x, y] = source.project([lon, lat]); return [Math.round(x), Math.round(y)]; };
  for (const [name, source] of [['leaning', leaning], ['leaning and turned', map({ ...view, pitch: 55, bearing: 140 })], ['in another projection', map({ ...view, projection: 'naturalEarth', pitch: 50 })]] as const) {
    const got = await pixels(film(source, size), 0, [where(source, 22, 8), where(source, -55, -10), where(source, -30, 0), where(source, 80, -15)]);
    near(got[0], LAND, 2, `${name}: Africa`); near(got[1], LAND, 2, `${name}: Brazil`); near(got[2], SEA, 2, `${name}: the Atlantic`); near(got[3], SEA, 2, `${name}: the Indian Ocean`);
  }
  const marked = map({ ...view, pitch: 60, bearing: 20, show: [highlight('Brazil', { fill: '#ff0000' }), marker([20, 30], { color: '#ff00ff', stroke: false, size: 12 })] });
  const [brazil, dot] = await pixels(film(marked, size), 0, [where(marked, -52, -10), where(marked, 20, 30)]);
  near(brazil, RED, 2); assert.ok(isMagenta(dot));
  // the sky: past 70 degrees or so the ground ends, and fades into the background as it does (unless told not to)
  const steep = map({ ...view, zoom: 3, pitch: 80 }), bare = map({ ...view, zoom: 3, pitch: 80, style: { ...PLAIN, haze: false } }), edge = Math.round(lean(80, box)!.top);
  const [sky, hazed] = await pixels(film(steep, size), 0, [[400, 2], [400, edge + 3]]), [clearSky, clear] = await pixels(film(bare, size), 0, [[400, 2], [400, edge + 3]]);
  near(sky, [0, 0, 0, 255], 1); near(clearSky, [0, 0, 0, 255], 1);
  assert.ok(hazed[0] + hazed[1] + hazed[2] < 60 && clear[1] + clear[2] > 200, `the far ground fades (${hazed}) where without haze it is plain (${clear})`);
  // a globe does not lean
  assert.deepEqual(await pixels(film(map({ size, projection: 'globe', style: PLAIN, pitch: 60 }), size), 0, [[400, 200], [300, 120]]), await pixels(film(map({ size, projection: 'globe', style: PLAIN }), size), 0, [[400, 200], [300, 120]]));

  // the ground at a place, for things that lie on it
  let ground: ReturnType<Parameters<MapItem['draw']>[1]['ground']>;
  const spy: MapItem = { kind: 'spy', draw(_ctx, frame) { ground = frame.ground([0, 0]); } };
  await pixel(film(map({ ...view, show: [spy] }), size), 0, 1, 1);
  near(ground! as unknown as Pixel, [1, 0, 0, 1, 400, 200], 1e-6);
  await pixel(film(map({ ...view, bearing: 90, show: [spy] }), size), 0, 1, 1);
  near(ground! as unknown as Pixel, [0, -1, 1, 0, 400, 200], 1e-6, 'east is up: so is the ground\'s x');
  await pixel(film(map({ ...view, pitch: 60, show: [spy] }), size), 0, 1, 1);
  near(ground! as unknown as Pixel, [1, 0, 0, 0.5, 400, 200], 1e-6, 'leaning 60 degrees, the ground is half as deep');
  // words on the ground: there, flatter when the camera leans, and larger with the map when tied to a zoom
  const words = (more: Parameters<typeof map>[0], options: Parameters<typeof caption>[2] = {}) => frameOf(map({ ...view, ...more, show: [caption([0, 0], 'HHHH', { color: '#ff00ff', size: 60, spacing: 0, ...options })] }), 0, size).then(frame => frame.count(isMagenta));
  const upright = await words({}), lying = await words({ pitch: 60 }), tied = await words({ zoom: 3 }, { zoom: 2 }), standing = await words({ pitch: 60 }, { flat: false });
  assert.ok(upright > 1500, `it is written (${upright})`);
  assert.ok(lying > upright * 0.4 && lying < upright * 0.62, `lying on leaning ground it is about half as deep (${lying} of ${upright})`);
  assert.ok(Math.abs(standing - upright) < upright * 0.05, 'standing, it is as it was');
  assert.ok(tied > upright * 3.4 && tied < upright * 4.6, `a zoom closer it is twice the size (${tied})`);
  assert.equal(await words({}, { opacity: 0 }), 0);
  // a border traces itself
  const traced = (trace: number) => frameOf(map({ ...view, fit: 'Africa', show: [highlight('Chad', { fill: false, stroke: '#ff00ff', strokeWidth: 3, trace })] }), 0, size).then(frame => frame.count(isMagenta));
  const [none, half, whole] = [await traced(0), await traced(0.5), await traced(1)];
  assert.equal(none, 0);
  assert.ok(whole > 200 && half > whole * 0.4 && half < whole * 0.6, `half of it is half of it (${half} of ${whole})`);
  const timedTrace = map({ ...view, fit: 'Africa', show: [highlight('Chad', { fill: false, stroke: '#ff00ff', strokeWidth: 3, trace: { start: 1, duration: 2, ease: 'linear' } })] });
  assert.equal((await frameOf(timedTrace, 1, size)).count(isMagenta), 0);
  assert.ok(Math.abs((await frameOf(timedTrace, 3, size)).count(isMagenta) - whole) < 3);
});

test('tiles lean with the map, and relief and pictures of the land lie over it', async () => {
  const cacheDir = join(dir, 'leaning'), size: [number, number] = [512, 512], address = (url: string) => url.match(/(\d+)\/(\d+)\/(\d+)\.png/)!.slice(1).map(Number);
  // tiles coloured by the quarter of the world they are in, whatever their level: far ground is drawn from shallower levels
  const levels = new Set<number>();
  const quarters = rasterTiles('test://quarters/{z}/{x}/{y}.png', { fetch: async url => { const [z, x, y] = address(url); levels.add(z); return png(x < 2 ** z / 2 ? 60 : 200, y < 2 ** z / 2 ? 60 : 200, 40); } });
  const leaning = map({ size, center: [0, 0], zoom: 3, pitch: 62, bearing: 30, style: mapStyle({ ...PLAIN, imagery: quarters }), credit: false });
  const spots: [number, number][] = [[-25, 20], [25, 20], [-25, -20], [25, -20], [22, 48]];
  await pixel(film(leaning, size), 0, 1, 1, { cacheDir });
  const got = await pixels(film(leaning, size), 0, spots.map(([lon, lat]) => leaning.project([lon, lat]).map(Math.round) as [number, number]), { cacheDir });
  near(got[0], [60, 60, 40, 255], 3, 'north-west'); near(got[1], [200, 60, 40, 255], 3, 'north-east'); near(got[2], [60, 200, 40, 255], 3, 'south-west'); near(got[3], [200, 200, 40, 255], 3, 'south-east');
  assert.ok(leaning.project([22, 48])[1] < 160, 'north-north-east is far off, towards the top');
  near(got[4], [200, 60, 40, 255], 3, 'far off, towards the horizon');
  assert.ok(levels.size >= 2 && Math.min(...levels) < 3, `the far ground asks for less (levels ${[...levels]})`);
  // the same picture every time, and no seams between the bands it is drawn in: one colour all the way up a quarter
  const column = await pixels(film(leaning, size), 0, Array.from({ length: 90 }, (_, n): [number, number] => { const [x, y] = leaning.project([-4 - n * 0.6, 4 + n * 0.55]); return [Math.round(x), Math.round(y)]; }).filter(([x, y]) => x > 2 && y > 100 && x < 510 && y < 510), { cacheDir });
  // (above that the far ground fades into the background)
  assert.ok(column.length > 10 && column.every(p => Math.abs(p[0] - 60) < 4 && Math.abs(p[1] - 60) < 4 && Math.abs(p[2] - 40) < 4), `no seams (${column.length}: ${column.filter(p => Math.abs(p[0] - 60) >= 4 || Math.abs(p[1] - 60) >= 4).join(' | ')})`);

  // relief: grey pictures read as shadow and light, over the land and not the sea
  const shade = rasterTiles('test://relief/{z}/{x}/{y}.png', { key: 'relief', fetch: async url => { const [z, x] = address(url); return x < 2 ** z / 2 ? png(71, 71, 71) : png(255, 255, 255); } });
  for (const pitch of [0, 55]) {
    const shaded = map({ size, center: [0, 0], zoom: 1.4, pitch, style: PLAIN, relief: { tiles: shade, strength: 1 }, credit: false });
    const [brazil, africa, sea] = await pixels(film(shaded, size), 0, [[-52, -10], [22, 8], [-30, 0]].map(at2 => shaded.project(at2 as [number, number]).map(Math.round) as [number, number]), { cacheDir });
    near(brazil, [0, 128, 0, 255], 4, `pitch ${pitch}: in shadow, the land is darker`);
    near(africa, [140, 255, 140, 255], 4, `pitch ${pitch}: in the light, it is brighter`);
    near(sea, SEA, 2, `pitch ${pitch}: the sea is left alone`);
  }
  assert.throws(() => map({ projection: 'robinson', relief: true }), /tiles are cut for the 'mercator' projection/);
  // pictures of the land: coming in at a zoom, clear where they are black, and kept off the sea
  const land = rasterTiles('test://land/{z}/{x}/{y}.png', { from: 1.5, key: 'black', over: 'land', fetch: async url => { const [z, x] = address(url); return x < 2 ** z / 2 ? png(0, 0, 0) : png(255, 0, 0); } });
  const pictured = (zoom: number) => { const source = map({ size, center: [0, 0], zoom, style: mapStyle({ ...PLAIN, imagery: [land] }), credit: false }); return pixels(film(source, size), 0, [[22, 8], [-52, -10], [3, -8]].map(at2 => source.project(at2 as [number, number]).map(Math.round) as [number, number]), { cacheDir }); };
  const [far, coming, close] = [await pictured(1.5), await pictured(2), await pictured(2.6)];
  near(far[0], LAND, 2, 'not yet');
  near(coming[0], [128, 128, 0, 255], 4, 'half way in');
  near(close[0], RED, 2, 'there');
  near(close[1], LAND, 2, 'black is nothing');
  near(close[2], SEA, 2, 'and the sea is not covered');
});

test('the flyover film: one shot, reusable, and nothing fetched without tiles', async () => {
  const { circle, flyover, flyoverFilm, flyoverLength, grade, lines, photographed } = await import('../../../examples/flyover.ts');
  // without tiles nothing is fetched (a fetch would fail here: there is no network in a test), and there is no street scene
  const whole = await createRenderer(flyoverFilm({ tiles: false, music: false }), { log: silentLogger, scale: 0.125 });
  try {
    assert.ok(whole.duration > 40 && whole.duration < 46, `${whole.duration} s`);
    const seen = new Set<string>();
    for (const time of [1, 8, 16, 26, 31, 38, whole.duration - 1]) seen.add(createHash('sha1').update((await whole.frame(Math.round(time * whole.fps))).ctx.getImageData(0, 0, 240, 135).data).digest('hex'));
    assert.equal(seen.size, 7, 'seven moments, seven pictures');
  } finally {
    await whole.close();
  }
  // its length follows its parts, and it takes another country, route and look
  assert.equal(flyoverLength(), 28.5);
  assert.equal(flyoverLength({ timing: { arrive: 3, orbit: 2 }, route: [], peak: false }), 5);
  assert.equal(flyoverLength({ country: 'Italy' }), 11, 'another country has no route or peak until given them');
  const italy = flyover({ country: 'Italy', tiles: false, style: 'terrain', accent: '#ff0000', route: [{ at: 'Rome', name: 'Rome' }, { at: 'Naples', name: 'Naples' }], timing: { arrive: 2, orbit: 2, travel: 1, ride: 2 }, titles: false, grade: false });
  const shot = await createRenderer(composition({ size: [1920, 1080], fps: 10, layers: [italy] }), { log: silentLogger, scale: 0.25 });
  try {
    assert.equal(shot.duration, 7);
    const data = (await shot.frame(38)).ctx.getImageData(0, 0, 480, 270).data;
    let red = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i] > 200 && data[i + 1] < 90 && data[i + 2] < 90) red++;
    assert.ok(red > 60, `the border and the route are drawn (${red})`);
  } finally {
    await shot.close();
  }
  assert.equal(grade().length, 4);
  assert.equal(grade({ vignette: 0, grain: 0 }).length, 2);
  assert.equal(lines([{ title: 'One', line: 'two', start: 0, end: 2 }]).length, 3);
  assert.ok(Array.isArray(photographed().imagery) && photographed({ tiles: false }).imagery === 'blue marble');
  assert.equal(circle({ duration: 3 }).kind, 'group');
});

test('a country is a shape and a window', async () => {
  const data = mapPath('France', { size: [200, 200], padding: 10 });
  assert.ok(data.startsWith('M'));
  const numbers = data.match(/-?\d+(\.\d+)?/g)!.map(Number);
  assert.ok(Math.min(...numbers) >= 9.9 && Math.max(...numbers) <= 190.1, 'it fits its box, inside the padding');
  const shape = composition({ size: [200, 200], duration: 1, fps: 10, layers: [solid('#000000'), path(data, { size: [200, 200], fill: '#ff0000' })] });
  near(await pixel(shape, 0, 100, 100), RED);
  near(await pixel(shape, 0, 12, 12), [0, 0, 0, 255]);
  assert.ok(mapPath('France', { size: [200, 200], whole: true }).length > 0 && mapPath(['Spain', 'Portugal'], { size: [200, 200], projection: 'conicEqualArea' }).split('M').length > 2);
  assert.ok(mapPath('world', { size: [400, 200], projection: 'equirectangular', detail: '110m' }).length > 10000);
  assert.ok(mapPath({ type: 'Polygon', coordinates: [[[0, 0], [0, 10], [10, 10], [10, 0], [0, 0]]] } as never, { size: [100, 100] }).startsWith('M'));
});

test('a map is a layer like any other, and the same time gives the same picture', async () => {
  const journey = map({
    size: [320, 180], style: 'dark', labels: true, camera: flight([{ at: 0, fit: 'world' }, { at: 1, fit: 'Europe' }]),
    show: [highlight('France', { opacity: tween(0, 1, { start: 0.5, duration: 0.4 }) }), route(['Lisbon', 'Paris', 'Berlin'], { draw: { start: 0.4, duration: 0.6 }, head: 'arrow' }), marker('Berlin', { label: 'Berlin', appear: 1 })]
  });
  const comp = composition({ size: [320, 180], duration: 2, fps: 10, layers: [solid('#101010'), layer(journey, { mask: clipRect({ radius: 20 }), opacity: 0.9 })] });
  const renderer = await createRenderer(comp, { log: silentLogger });
  try {
    const grab = async (n: number) => Buffer.from((await renderer.frame(n)).ctx.getImageData(0, 0, 320, 180).data);
    const fifth = await grab(5), last = await grab(14), again = await grab(5);
    assert.ok(fifth.equals(again), 'a frame drawn after others is the frame drawn first');
    assert.ok(!fifth.equals(last));
    assert.ok((await grab(19)).equals(await grab(18)), 'once the camera has stopped and everything has arrived, nothing changes');
  } finally {
    await renderer.close();
  }
  near(await pixel(comp, 0, 2, 2), [16, 16, 16, 255], 2, 'the mask rounds its corners');
  if (noFfmpeg) return;
  const result = await render(comp, { log: silentLogger, out: join(dir, 'journey.mp4') });
  assert.deepEqual(result.problems, []);
  assert.ok(Math.abs(probe(result.files[0].path).duration - 2) < 0.11);
});

test('the example film: every scene is a reusable part', async () => {
  const { descent, figures, FRAME, gallery, journey, mapsFilm, shapes, TILES } = await import('../../../examples/maps.ts');
  // nothing is fetched without streets, and the film is as long as its scenes
  const whole = await createRenderer(mapsFilm({ streets: false, music: false }), { log: silentLogger, scale: 0.125 });
  try {
    assert.ok(whole.duration > 35 && whole.duration < 50, `${whole.duration} s`);
    const seen = new Set<string>();
    for (const time of [2, 8, 15, 24, 30, 37, whole.duration - 1]) seen.add(createHash('sha1').update((await whole.frame(Math.round(time * whole.fps))).ctx.getImageData(0, 0, 240, 135).data).digest('hex'));
    assert.equal(seen.size, 7, 'seven scenes, seven pictures');
  } finally {
    await whole.close();
  }
  assert.equal(TILES.length, 12);
  // parts take other values: another journey in another style; other countries; a descent somewhere else
  const trip = composition({ size: FRAME, duration: 9, fps: 10, layers: [journey({ stops: ['Cairo', 'Nairobi', 'Cape Town'], countries: [], style: mapStyle('atlas', { accent: '#ff0000' }), arrive: 1, travel: 2 })] });
  const before = await pixels(trip, 0.5, [[240, 135]], { scale: 0.25 }), after = await createRenderer(trip, { log: silentLogger, scale: 0.25 });
  try {
    const data = (await after.frame(40)).ctx.getImageData(0, 0, 480, 270).data;
    let red = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i] > 200 && data[i + 1] < 70 && data[i + 2] < 70) red++;
    assert.ok(red > 150, `the route is drawn in the accent (${red})`);
    assert.ok(before.length === 1);
  } finally {
    await after.close();
  }
  for (const scene of [gallery({ tiles: TILES.slice(0, 2), columns: 2 }), figures({ region: 'South America', largest: 5 }), descent({ place: [-73.9857, 40.7484], name: 'Empire State Building', streets: false, style: 'dark' }), shapes({ countries: ['Kenya', 'Peru'] })]) {
    const picture = await pixels(composition({ size: FRAME, duration: 5, fps: 10, layers: [scene] }), 2, [[5, 5], [120, 67], [200, 100]], { scale: 0.125 });
    assert.equal(picture.length, 3);
  }
});
