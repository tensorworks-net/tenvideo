# @tensorworks-net/tenvideo-map

Maps in [Tenvideo](https://www.npmjs.com/package/tenvideo): the world in any projection and any style, a camera that flies, routes that draw themselves, markers, countries picked out or coloured by numbers, and street-level detail when the camera comes close.

```sh
npm install @tensorworks-net/tenvideo @tensorworks-net/tenvideo-map
```

```ts
import { composition, tween } from '@tensorworks-net/tenvideo';
import { flight, highlight, map, marker, route } from '@tensorworks-net/tenvideo-map';

export default composition({
  size: [1920, 1080],
  duration: 9,
  layers: [
    map({
      style: 'dark',
      labels: true,
      camera: flight([{ at: 0, fit: 'world', cover: true }, { at: 2.5, fit: ['Portugal', 'Spain', 'France'] }]),
      show: [
        highlight('France', { opacity: tween(0, 0.4, { start: 2, duration: 0.6 }) }),
        route(['Lisbon', 'Madrid', 'Paris'], { draw: { start: 2.5, duration: 3 }, head: 'arrow' }),
        marker('Paris', { label: 'Paris', appear: 5.5, pulse: true })
      ]
    })
  ]
});
```

A map is a source like any other: a layer places it, times it, masks it, blends it and puts effects on it. The world it draws comes with the module, so nothing is fetched unless you ask for streets or satellite tiles.

## What comes with it

- **Natural Earth** (public domain): every country with its borders, coasts, lakes and rivers at two levels of detail, and 1,250 cities. Places are found by name: `'Paris'`, `'Portland, US'`, `'Kenya'`, `'USA'`.
- **NASA's Blue Marble** (public domain): a photograph of the whole Earth, for the `satellite` style in any projection.
- **24 projections** and **16 styles**.
- **A camera that leans**: flyovers of photographed land, of any drawn style, and of streets.

## The camera

What a map shows is said in whichever way is easiest:

```ts
map({ fit: 'Japan' })                                    // a country, a continent, 'world', several: ['Spain', 'Portugal']
map({ fit: [100, -10, 140, 10] })                        // a box: west, south, east, north
map({ fit: someGeoJSON, padding: 120 })                  // anything, with room round it
map({ center: 'Tokyo', zoom: 9 })                        // a place and how far in
map({ center: [139.7, 35.7], zoom: 9, bearing: 30 })     // …by longitude and latitude, turned
map({ fit: 'world', cover: true })                       // fill the picture, in place of showing all of it
map({ center: 'Zurich', zoom: 8, pitch: 60 })            // leaning back: the land stretches away
```

`zoom` is the number in a link to a web map: each 1 more is twice as close, and at 0 the whole world is 256 units wide. A 1920-unit picture shows the world at about 3, a country at 5 to 7, a city at 11, a street at 16. `bearing` is the compass direction that is up.

Each of `center`, `zoom`, `bearing`, `pitch` and `scale` takes a value or a function of time, as a layer's properties do:

```ts
map({ projection: 'globe', center: t => [t * 12, 20] })              // a turning globe
map({ fit: 'Italy', scale: t => 1 + t * 0.02 })                      // a slow push in
```

### Flyovers

`pitch` leans the camera back from looking straight down, by up to 80 degrees. The map stays flat and is seen in perspective: the middle of the picture stays where it was, what is above it goes away into the distance, and past about 70 degrees the ground ends in a horizon. Turn the `bearing` at the same time and the camera circles:

```ts
map({ center: [7.66, 45.98], zoom: 11, pitch: 65, bearing: t => 150 + t * 6, style: mapStyle('satellite', { imagery: [blueMarbleTiles(), landsatTiles()] }) })
```

Everything leans with it: every style and flat projection, the satellite picture, tiles, streets, and what is in `show`. Lines keep their width and markers and names stand upright, facing the viewer, as they do on web maps; `caption()` writes words that lie on the ground instead. A flight carries `pitch` from stop to stop like the rest of a view:

```ts
flight([
  { at: 0, fit: 'Europe' },                                                   // from straight above
  { at: 5, center: 'Switzerland', zoom: 7.3, pitch: 58, bearing: 12 },        // down, leaning
  { at: 11, center: 'Switzerland', zoom: 7.4, pitch: 60, bearing: 34, path: 'direct' }      // and turning while it is there
])
```

The far ground fades into the style's `haze` (its background, unless given a colour; `hazeSize` is how deep the fade is, `haze: false` turns it off). The ground is flat: mountains are light and shadow on it, they do not rise. A globe does not lean; the `satellite` projection has a `tilt` of its own.

[`examples/flyover.ts`](../../examples/flyover.ts) is a film made this way, and its `flyover()` takes any country, route and place.

### Flights

`flight(stops)` moves through views, each reached at its own second:

```ts
camera: flight([
  { at: 0, fit: 'world' },
  { at: 3, fit: 'Japan', hold: 1.5 },                    // arrives at 3 s, stays until 4.5 s
  { at: 8, center: 'Tokyo', zoom: 13, bearing: -20 }
])
```

Between stops it pulls back, crosses and comes in, as much as the distance asks for: a long way rises high, a short hop hardly at all (this is van Wijk and Nuij's smooth zoom and pan, along the great circle). `path: 'direct'` on a stop, or for the whole flight, changes place and zoom evenly, which suits slow drifts. `ease` is per stop or for all; `curve` is how high it rises.

`camera` also takes any animation of a view: `camera: t => ({ center: 'Paris', zoom: 4 + t })`.

`aMap.view(time)` says where the camera is, and `aMap.project(place, time)` where a place is in the map's box, so that other layers can be put on it:

```ts
const europe = map({ size: [1920, 1080], fit: 'Europe' });
layer(myBadge, { position: t => europe.project('Vienna', t) })
```

## Projections

`projection: 'mercator'` is the default, and what tiles need. The others, by name:

| | |
|---|---|
| The world, flat | `naturalEarth`, `equalEarth`, `robinson`, `winkelTripel`, `mollweide`, `eckert4`, `kavrayskiy7`, `sinusoidal`, `aitoff`, `hammer`, `equirectangular`, `miller`, `patterson` |
| A globe | `globe` (or `orthographic`), and `{ name: 'satellite', distance: 2.5, tilt: 20 }` for the Earth as a camera above it sees it |
| A region | `{ name: 'conicEqualArea', parallels: [43, 62] }`, `conicConformal`, `conicEquidistant`, `transverseMercator` |
| From a point | `stereographic`, `azimuthalEqualArea`, `azimuthalEquidistant`, `gnomonic` |

All take the same camera. On a globe and the "from a point" ones, `center` is the place facing you. `{ make: () => anyD3Projection() }` uses one of your own.

## Styles

`light`, `dark`, `political`, `atlas`, `blueprint`, `neon`, `ink`, `natural`, `midnight`, `pastel`, `wire`, `dots`, `papercut`, `documentary`, `terrain`, `satellite`. The last three are made for leaning cameras: `documentary` and `terrain` carry relief well.

A style is a plain object of colours, widths and a few switches. Start from one and change what you like:

```ts
import { mapStyle, styles } from '@tensorworks-net/tenvideo-map';

map({ style: mapStyle('dark', { land: '#1f2937', accent: '#f59e0b', countryLabel: { size: 18 } }) })
map({ style: { ...styles.atlas, ripples: false } })
map({ style: { ocean: '#0b1020', land: '#f8fafc', border: false } })       // parts left out come from 'light'
```

| | |
|---|---|
| `background`, `ocean`, `land` | the three large colours. `false` leaves one undrawn |
| `landColors` | a colour for each country, so that no neighbours share one (give seven) |
| `landShadow` | a shadow or glow under the land: with an offset the land is paper on the sea, without one it glows |
| `dots` | land as a field of dots: `{ step, size, color }` |
| `ripples` | lines round the coasts, as old charts have |
| `coast`, `border`, `river`, `graticule`, `outline` | lines, each with a width; `borderDash`, `graticuleStep` |
| `lake` | Default: the sea's colour |
| `shade`, `atmosphere`, `atmosphereSize` | on a globe: how dark its edge is, and the glow round it |
| `haze`, `hazeSize` | when the camera leans: the colour the far ground fades into, and how deep the fade is |
| `font`, `countryLabel`, `cityLabel`, `cityDot` | names: colour, halo, size, weight, italic, uppercase, letter spacing |
| `accent` | what markers, routes and highlights are drawn in unless they say |
| `imagery` | a picture of the Earth over the drawn sea and land: see below |
| `park`, `building`, `road`, `roadCasing`, `highway`, `rail` | streets, when the map has them |

Widths and sizes are in the picture's units whatever the zoom.

**Names** are off unless asked for: `labels: true`, or `labels: { countries: true, cities: 1 }` (a number is how many more ranks of place than usual, or fewer). How many are written follows the zoom, the important first, none over another, each fading in as the camera comes close.

## On the map

Everything in `show` is an item: a function with options, each of which takes a value or a function of time where it could move.

```ts
import { bubbles, caption, choropleth, geo, highlight, marker, night, route, timed } from '@tensorworks-net/tenvideo-map';
```

| | |
|---|---|
| `highlight(countries, options)` | Countries in a colour. `countries` is a name, several, a continent or region, or a test: `country => country.population > 1e8`. Options: `fill`, `stroke`, `opacity`, `glow`, `lift` (it rises off the map on a shadow), `over` |
| `choropleth({ France: 68, Germany: 84 }, options)` | Countries coloured by a number each. `colors` low to high, `domain`, `steps` (classes), `scale: 'log'`, `amount` (animate it to bring the data in) and `stagger` (one country after another) |
| `marker(place, options)` | A mark: `shape` (`dot`, `ring`, `pin`, `square`, `diamond`, `none`), `color`, `size`, `label` and `labelSide`, `appear` (the second it pops in), `pulse` (rings spreading from it). The place can move: `marker(t => [t * 5, 40])` |
| `route(places, options)` | A line through places. `draw: { start, duration }` or `progress` draws it; `head` (`dot`, `arrow`, `plane`) leads it; `trail` under 1 makes it a comet; `dash` and `dashSpeed` make it flow; `glow`. `path` is `geodesic` (the shortest way over the globe, which most maps show curved), `arc` (bowed in the picture, the flight-map look) or `straight` |
| `bubbles([{ at, value, label }], options)` | Circles whose areas are numbers. `max`, `grow`, `stagger` |
| `geo(geojson, options)` | Any GeoJSON, or the path of a file of it: `fill`, `stroke`, `width`, `dash`, `radius` |
| `night({ date })` | The half of the Earth where it is night, with dusk at its edge. Animate `date` (as milliseconds) and the shadow sweeps |
| `caption(place, text, options)` | Words written on the map itself, turning and leaning with it: a country's name across its land. `size`, `zoom` (the zoom at which it is that size: given one, it grows and shrinks with the map), `color`, `opacity`, `appear`, `turn`, `weight`, `spacing`. `flat: false` stands it up |
| `timed(item, { start, end, fade })` | Any of these for part of the map's time. Its own animations count from `start`, as a layer's do |

Areas of colour (`highlight`, `choropleth`, `night`) lie under the borders and names; lines and marks lie over them.

`colorScale(colors, domain, options)` is the function a choropleth colours with, for drawing a key.

### An item of your own

An item is anything with a `draw` that takes the map's frame:

```ts
import type { MapItem } from '@tensorworks-net/tenvideo-map';

const quake = (at: [number, number], size: number): MapItem => ({
  kind: 'quake',
  draw(ctx, frame) {
    const point = frame.project(at);            // undefined when it is behind the globe
    if (!point) return;
    ctx.strokeStyle = frame.style.accent;
    ctx.beginPath();
    ctx.arc(point[0], point[1], size * (1 + frame.time % 1), 0, Math.PI * 2);
    ctx.stroke();
  }
});
```

`frame` has the time, the view, the d3 `projection`, a `path` that draws any GeoJSON into the context, the style and the world's data.

## Countries as shapes

`mapPath(what, { size })` is the outline of a country, several, a continent or any GeoJSON, as SVG path data fitted in a box. The core's shapes and masks take that:

```ts
import { clipPath, layer, morph, path, sequence, video } from '@tensorworks-net/tenvideo';
import { mapPath } from '@tensorworks-net/tenvideo-map';

const italy = path(mapPath('Italy', { size: [600, 600] }), { size: [600, 600], fill: '#16a34a' });
const japan = path(mapPath('Japan', { size: [600, 600] }), { size: [600, 600], fill: '#dc2626' });
sequence([layer(italy, { duration: 2 }), morph({ align: true }), layer(japan, { duration: 2 })])     // one turns into the other

layer(video('coast.mp4'), { mask: clipPath(mapPath('Australia', { size: [1920, 1080], padding: 80 })) })   // a film seen through a country
```

A country is its main part unless `whole: true`: France without French Guiana.

A highlight's outline can draw itself: `highlight('Chad', { fill: false, stroke: '#ffd166', glow: 16, trace: { start: 1, duration: 2 } })`, or `trace` as a number from 0 to 1.

## The photographed Earth

```ts
map({ projection: 'globe', style: 'satellite', center: t => [t * 10, 15], show: [night({ date: '2026-06-21T18:00:00Z' })] })
```

The `satellite` style lays NASA's Blue Marble under the borders. The picture is 4096 by 2048, which is sharp for the whole Earth at 1080p and soft closer than a continent. Any picture of a whole globe in the usual layout (twice as wide as high, longitude across, latitude down) can be used instead, including other planets:

```ts
map({ projection: 'globe', style: mapStyle('satellite', { imagery: { image: 'mars.jpg' }, border: false }) })
```

## Tiles: closer than the world that comes with it

Tiles are fetched as a render needs them and kept in the cache folder, so a second render fetches nothing. They are cut for the web's projection, so the map must be `mercator`.

**Streets.** `streets: true` draws OpenStreetMap's water, parks, buildings, roads, railways and place names once the camera is closer than zoom 5, in the map's own style:

```ts
map({ style: 'dark', labels: true, streets: true, camera: flight([{ at: 0, fit: 'Europe' }, { at: 6, center: [2.2945, 48.8584], zoom: 15.5 }]) })
```

They come from [OpenFreeMap](https://openfreemap.org), which is free to use without a key. The data is © OpenStreetMap contributors under the ODbL, which requires credit: the map writes it in its corner. If you turn that off (`credit: false`), credit it somewhere in your film. `streets({ url, from })` takes another server in the OpenMapTiles schema, and the zoom streets take over at.

**Pictures.** `rasterTiles(url)` uses any service that cuts pictures the usual way, as the style's imagery:

```ts
import { blueMarbleTiles, mapStyle, rasterTiles } from '@tensorworks-net/tenvideo-map';

map({ style: mapStyle('satellite', { imagery: blueMarbleTiles() }), center: [10, 46.5], zoom: 7 })      // NASA, good to about zoom 9
map({ style: mapStyle('satellite', { imagery: rasterTiles('https://example.com/{z}/{x}/{y}.jpg', { maxZoom: 18, attribution: '© Example' }) }) })
```

Several sets lie one over another, and NASA serves two that bring the camera close:

```ts
import { blueMarbleTiles, landsatTiles, mapStyle } from '@tensorworks-net/tenvideo-map';

map({ style: mapStyle('satellite', { imagery: [blueMarbleTiles(), landsatTiles()] }), center: [7.66, 45.98], zoom: 11 })
```

`landsatTiles()` is Landsat's photographs of the land from the year 2000, 30 metres to a pixel, good to about zoom 13. It comes in over Blue Marble from zoom 6.5 and covers the land only (it has nothing good over the sea). Options a set of your own can use too: `from` (the zoom it comes in at), `key: 'black'` (what is black in it is clear) and `over: 'land'`.

**Relief.** `relief: true` lays the shape of the land over any style as light and shadow, from NASA's ASTER GDEM (30 metres, good to about zoom 13). `relief: { strength: 0.5 }` is gentler, and `relief: { tiles }` takes any grey shaded-relief tiles.

```ts
map({ style: 'documentary', relief: true, center: [138, 36], zoom: 7, pitch: 55 })
```

These come from NASA's GIBS, a public service that needs no key. NASA's imagery is generally free to use and it asks to be acknowledged (ASTER GDEM as "a product of METI and NASA"), which the map writes in its corner. Read [its terms](https://www.earthdata.nasa.gov/engage/open-data-services-software-policies/data-use-guidance) for your own use.

Mind a service's terms before pointing a render at it. A flight from a continent to a street asks for a few hundred tiles, and many services (OpenStreetMap's own tile server among them) do not allow that.

## How it is drawn

Shapes are projected by [d3-geo](https://d3js.org/d3-geo), which cuts them at the edge of the world and the picture and bends straight lines into the curves a projection makes of them. The map is drawn in two sheets that are kept between frames: what lies beneath the items (sea, land, water, streets) and what lies over the coloured areas (borders, coasts, names). While the camera is still, only the items are redrawn, so a still map with a route drawing over it costs almost nothing a frame. A moving camera redraws everything: a tenth to a third of a second a frame at 1080p, more over streets.

A leaning camera costs little. Straight lines stay straight in perspective, so shapes are leaned corner by corner as they are drawn and stay sharp. A row of the flat map stays a row of the picture, so tiles, which can only be drawn flat, are drawn flat in a few bands from far to near (the far ones from shallower levels, which is also why a horizon does not ask for thousands of tiles) and laid into the picture a row at a time.

Imagery is drawn by asking, for each pixel, which place on Earth is there. The projection is asked on a grid and the places between are worked out as points on the globe, so every projection works and none needs special care at the poles or the 180th meridian.

## Limits

- Places are found among the 1,250 cities and the countries that come with the module. Anything else is `[longitude, latitude]`: there is no geocoder.
- Borders are Natural Earth's, which draws them as they are controlled on the ground and takes no position on disputes. If your film needs another view, draw it with `geo()`.
- Streets have no road names, and their place names change as the camera crosses each level of tiles.
- Tiles (streets, relief, Landsat) need `mercator`. Other projections have the world that comes with the module and the Blue Marble.
- A leaning camera sees flat ground: there is no terrain that rises, and no buildings that stand. Landsat is from 2000 and shows seams between its passes in places.
- Words on the ground (`caption`) lean as a whole, as the ground does where they are: very large ones across a steeply leaning map are not foreshortened letter by letter.
- Names do not avoid markers' labels.

## Data and licences

MIT for the module. What comes with it: Natural Earth (public domain) and NASA's Blue Marble (public domain); see [`data/SOURCE.md`](data/SOURCE.md). `npm run data -w @tensorworks-net/tenvideo-map` builds both again from their sources. d3-geo, d3-geo-projection and topojson-client are ISC; @mapbox/vector-tile and pbf are BSD-3-Clause.

What is fetched, and only when asked for: streets from OpenFreeMap (© OpenStreetMap contributors, ODbL, credit required), and Blue Marble tiles, Landsat and relief from NASA's GIBS (acknowledgement asked for). None of it is kept in the module.
