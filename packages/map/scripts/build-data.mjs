// Builds the map data that ships with the module from Natural Earth (public domain, naturalearthdata.com):
// countries, lakes and rivers at two levels of detail as TopoJSON, and a list of cities.
//
//   npm run data -w @tensorworks-net/tenvideo-map
//
// It downloads the GeoJSON from Natural Earth's repository, keeps the few properties the module uses, and writes
// data/world-110m.json, data/world-50m.json and data/places.json. Run it again to take a newer Natural Earth.
// It also fetches NASA's Blue Marble (public domain) as one picture of the whole Earth, data/blue-marble.jpg.
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { topology } from 'topojson-server';

const BASE = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/';
const out = fileURLToPath(new URL('../data/', import.meta.url));
const get = async name => { const reply = await fetch(BASE + name); if (!reply.ok) throw new Error(`${name}: ${reply.status}`); return reply.json(); };
// a property whatever case Natural Earth gives its name in this file
const read = (properties, ...names) => { for (const name of names) for (const key of [name, name.toLowerCase(), name.toUpperCase()]) if (properties[key] !== undefined && properties[key] !== null) return properties[key]; };
const code = value => (typeof value === 'string' && /^[A-Z]{2,3}$/.test(value) ? value : undefined);
const round = (value, places = 2) => Math.round(value * 10 ** places) / 10 ** places;
const only = (collection, keep) => ({ type: 'FeatureCollection', features: collection.features.filter(feature => feature.geometry).map(feature => ({ type: 'Feature', geometry: feature.geometry, properties: keep(feature.properties) })) });

mkdirSync(out, { recursive: true });
for (const [detail, quantization] of [['110m', 1e4], ['50m', 1e5]]) {
  const [countries, lakes, rivers] = await Promise.all([get(`ne_${detail}_admin_0_countries.geojson`), get(`ne_${detail}_lakes.geojson`), get(`ne_${detail}_rivers_lake_centerlines.geojson`)]);
  const world = topology({
    countries: only(countries, p => ({
      name: read(p, 'NAME'), long: read(p, 'NAME_LONG'), a2: code(read(p, 'ISO_A2_EH')) ?? code(read(p, 'ISO_A2')), a3: code(read(p, 'ADM0_A3')) ?? code(read(p, 'ISO_A3_EH')),
      continent: read(p, 'CONTINENT'), region: read(p, 'SUBREGION'), pop: read(p, 'POP_EST'), at: [round(read(p, 'LABEL_X')), round(read(p, 'LABEL_Y'))], rank: read(p, 'LABELRANK'), color: read(p, 'MAPCOLOR7')
    })),
    lakes: only(lakes, p => ({ name: read(p, 'name'), rank: read(p, 'scalerank') })),
    rivers: only(rivers, p => ({ name: read(p, 'name'), rank: read(p, 'scalerank') }))
  }, quantization);
  const text = JSON.stringify(world);
  writeFileSync(`${out}world-${detail}.json`, text);
  console.log(`world-${detail}.json: ${(text.length / 1024).toFixed(0)} KB, ${world.objects.countries.geometries.length} countries, ${world.objects.lakes.geometries.length} lakes, ${world.objects.rivers.geometries.length} rivers, ${world.arcs.length} arcs`);
}
const places = (await get('ne_50m_populated_places_simple.geojson')).features
  .map(({ properties: p, geometry }) => [read(p, 'name'), round(geometry.coordinates[0], 3), round(geometry.coordinates[1], 3), read(p, 'pop_max') ?? 0, read(p, 'scalerank') ?? 9, read(p, 'adm0cap') ? 1 : 0, code(read(p, 'iso_a2')) ?? ''])
  .sort((a, b) => a[4] - b[4] || b[3] - a[3]);
writeFileSync(`${out}places.json`, JSON.stringify(places));
console.log(`places.json: ${places.length} cities`);
const marble = await fetch('https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?SERVICE=WMS&REQUEST=GetMap&VERSION=1.3.0&LAYERS=BlueMarble_ShadedRelief_Bathymetry&STYLES=&FORMAT=image/jpeg&CRS=EPSG:4326&BBOX=-90,-180,90,180&WIDTH=4096&HEIGHT=2048');
if (!marble.ok) throw new Error(`Blue Marble: ${marble.status}`);
writeFileSync(`${out}blue-marble.jpg`, Buffer.from(await marble.arrayBuffer()));
console.log('blue-marble.jpg: 4096 by 2048');
writeFileSync(`${out}SOURCE.md`, `# Map data\n\nMade with Natural Earth, free vector and raster map data at naturalearthdata.com. Natural Earth is in the public\ndomain: no permission is needed to use it and no credit is required (one is given here gladly).\n\nBuilt by \`scripts/build-data.mjs\` on ${new Date().toISOString().slice(0, 10)} from the GeoJSON in github.com/nvkelso/natural-earth-vector:\ncountries, lakes and river centre lines at 1:110m and 1:50m, and populated places at 1:50m.\n\nBorders are Natural Earth's: it shows de facto boundaries, "who controls the territory", and takes no position on disputes.\n\n## blue-marble.jpg\n\nNASA's Blue Marble: Next Generation with shaded relief and bathymetry (NASA Earth Observatory), 4096 by 2048, longitude\nacross and latitude down. NASA imagery is in the public domain. Fetched from NASA's Global Imagery Browse Services:\nwe acknowledge the use of imagery provided by services from NASA's Global Imagery Browse Services (GIBS), part of NASA's\nEarth Science Data and Information System (ESDIS).\n`);
