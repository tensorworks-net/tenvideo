// Imagery: a picture of the whole Earth (a satellite photograph, painted relief, another planet) laid under the
// map, whatever the projection. The picture is "equirectangular": twice as wide as it is high, longitude across
// and latitude down, which is how such pictures are published.
//
// It is drawn by asking, for each pixel of the map, which place on Earth is there, and taking the picture's
// colour at that place. Asking a projection that question two million times a frame is slow, so it is asked on a
// grid and the places between are worked out from their neighbours (as points on the globe, so that poles and the
// 180th meridian need no special care); only the cells along the world's edge are asked pixel by pixel.
import { fileURLToPath } from 'node:url';
import { createCanvas, TenvideoError, loadImage, type Canvas } from '@tensorworks-net/tenvideo';
import type { TileSet } from './tiles.ts';

// A picture that comes with the module by name, the file or URL of any equirectangular picture, or picture
// tiles (rasterTiles(), which need the map to be 'mercator'): one set, or several laid one over another
export type Imagery = BundledImagery | { image: string } | TileSet | readonly TileSet[];
export type BundledImagery = 'blue marble';
const BUNDLED: Record<BundledImagery, string> = { 'blue marble': 'blue-marble.jpg' };
export const imageryNames = Object.keys(BUNDLED) as BundledImagery[];

interface Level { data: Uint8ClampedArray; width: number; height: number }
// A picture of the Earth, loaded, at several sizes (so that a small globe is not sampled from a huge picture)
export interface EarthPicture { levels: Level[]; file: string }

const loaded = new Map<string, Promise<EarthPicture>>();
export function loadEarth(imagery: BundledImagery | { image: string }): Promise<EarthPicture> {
  let file: string;
  if (typeof imagery === 'string') {
    if (!(imagery in BUNDLED)) throw new TenvideoError(`map: no imagery is called '${imagery}'. There is: ${imageryNames.join(', ')}; or give { image: 'a file or URL' }`);
    file = fileURLToPath(new URL(`../data/${BUNDLED[imagery]}`, import.meta.url));
  } else file = imagery.image;
  let made = loaded.get(file);
  if (!made) {
    made = (async () => {
      const picture = await loadImage(file), levels: Level[] = [];
      for (let width = picture.width, height = picture.height; width >= 256 && height >= 128; width = Math.floor(width / 2), height = Math.floor(height / 2)) {
        const canvas = createCanvas(width, height), ctx = canvas.getContext('2d');
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(picture, 0, 0, width, height);
        levels.push({ data: ctx.getImageData(0, 0, width, height).data, width, height });
      }
      if (!levels.length) throw new TenvideoError(`map: the picture ${file} is too small to be a picture of the Earth`);
      return { levels, file };
    })();
    loaded.set(file, made);
    made.catch(() => loaded.delete(file));
  }
  return made;
}

const CELL = 8;
// Draws the picture through a projection onto a canvas of the map's size in device pixels. What is outside the
// world is left clear
// what reproject() asks of a projection: where a place is drawn, which place is at a point, and its scale
export interface Lookup {
  (point: [number, number]): [number, number] | null | undefined;
  invert?(point: [number, number]): [number, number] | null | undefined;
  scale(): number;
  // how many times larger than `scale` says the map is drawn at a point of the picture (a leaning camera draws
  // what is far smaller). Default: 1 everywhere
  fine?(point: [number, number]): number;
}
export function reproject(target: Canvas, earth: EarthPicture, projection: Lookup, density: number): void {
  const width = target.width, height = target.height, ctx = target.getContext('2d'), out = ctx.createImageData(width, height), pixels = out.data;
  const invert = projection.invert?.bind(projection);
  if (!invert) throw new TenvideoError('map: this projection cannot be turned round (it has no invert), so imagery cannot be drawn through it');
  // the level whose pixels are nearest the map's in size, at the middle of the map
  const perDegree = (projection.scale() * density * Math.PI) / 180;
  const pick = (wanted: number) => { let level = earth.levels[0]; for (const candidate of earth.levels) if (candidate.width / 360 >= wanted * 0.9) level = candidate; return level; };
  let { data, width: tw, height: th } = pick(perDegree);
  const rad = Math.PI / 180;
  // the place at a device pixel as a point on the unit globe, or NaN where there is none
  const place = (px: number, py: number, into: Float64Array, at: number): boolean => {
    const x = (px + 0.5) / density, y = (py + 0.5) / density, found = invert([x, y]);
    if (found && Number.isFinite(found[0]) && Number.isFinite(found[1])) {
      const back = projection([found[0], found[1]]);
      if (back && Math.abs(back[0] - x) < 0.5 && Math.abs(back[1] - y) < 0.5) {
        const lon = found[0] * rad, lat = found[1] * rad, c = Math.cos(lat);
        into[at] = c * Math.cos(lon); into[at + 1] = c * Math.sin(lon); into[at + 2] = Math.sin(lat);
        return true;
      }
    }
    into[at] = NaN;
    return false;
  };
  const paint = (px: number, py: number, vx: number, vy: number, vz: number) => {
    const lon = Math.atan2(vy, vx), lat = Math.atan2(vz, Math.sqrt(vx * vx + vy * vy));
    // (the picture's pixels have their centres half a pixel in from its edges)
    let u = (lon / (2 * Math.PI) + 0.5) * tw - 0.5, v = (0.5 - lat / Math.PI) * th - 0.5;
    if (v < 0) v = 0; else if (v > th - 1) v = th - 1;
    const u0 = Math.floor(u), v0 = Math.floor(v), fu = u - u0, fv = v - v0;
    const x0 = ((u0 % tw) + tw) % tw, x1 = (x0 + 1) % tw, y1 = Math.min(th - 1, v0 + 1);
    const a = (v0 * tw + x0) * 4, b = (v0 * tw + x1) * 4, c = (y1 * tw + x0) * 4, d = (y1 * tw + x1) * 4, o = (py * width + px) * 4;
    const wa = (1 - fu) * (1 - fv), wb = fu * (1 - fv), wc = (1 - fu) * fv, wd = fu * fv;
    pixels[o] = data[a] * wa + data[b] * wb + data[c] * wc + data[d] * wd;
    pixels[o + 1] = data[a + 1] * wa + data[b + 1] * wb + data[c + 1] * wc + data[d + 1] * wd;
    pixels[o + 2] = data[a + 2] * wa + data[b + 2] * wb + data[c + 2] * wc + data[d + 2] * wd;
    pixels[o + 3] = 255;
  };
  // the grid: a point of the globe at every CELL pixels (and at the far edges)
  const columns = Math.ceil((width - 1) / CELL) + 1, rows = Math.ceil((height - 1) / CELL) + 1, grid = new Float64Array(columns * rows * 3), one = new Float64Array(3);
  const gx = (column: number) => Math.min(width - 1, column * CELL), gy = (row: number) => Math.min(height - 1, row * CELL);
  for (let row = 0; row < rows; row++) for (let column = 0; column < columns; column++) place(gx(column), gy(row), grid, (row * columns + column) * 3);
  for (let row = 0; row < rows - 1; row++) {
    for (let column = 0; column < columns - 1; column++) {
      const a = (row * columns + column) * 3, b = a + 3, c = a + columns * 3, d = c + 3;
      const x0 = gx(column), x1 = gx(column + 1), y0 = gy(row), y1 = gy(row + 1), lastX = column === columns - 2 ? x1 : x1 - 1, lastY = row === rows - 2 ? y1 : y1 - 1;
      const have = (grid[a] === grid[a] ? 1 : 0) + (grid[b] === grid[b] ? 1 : 0) + (grid[c] === grid[c] ? 1 : 0) + (grid[d] === grid[d] ? 1 : 0);
      if (have === 0) continue;
      if (projection.fine) ({ data, width: tw, height: th } = pick(perDegree * projection.fine([(x0 + x1 + 1) / 2 / density, (y0 + y1 + 1) / 2 / density])));
      // (corners far apart on the globe: the cell spans a seam of the projection, and its middle cannot be guessed)
      const whole = have === 4 && grid[a] * grid[d] + grid[a + 1] * grid[d + 1] + grid[a + 2] * grid[d + 2] > 0.9 && grid[b] * grid[c] + grid[b + 1] * grid[c + 1] + grid[b + 2] * grid[c + 2] > 0.9;
      for (let py = y0; py <= lastY; py++) {
        const fy = y1 === y0 ? 0 : (py - y0) / (y1 - y0);
        for (let px = x0; px <= lastX; px++) {
          if (whole) {
            const fx = x1 === x0 ? 0 : (px - x0) / (x1 - x0), wa = (1 - fx) * (1 - fy), wb = fx * (1 - fy), wc = (1 - fx) * fy, wd = fx * fy;
            paint(px, py, grid[a] * wa + grid[b] * wb + grid[c] * wc + grid[d] * wd, grid[a + 1] * wa + grid[b + 1] * wb + grid[c + 1] * wc + grid[d + 1] * wd, grid[a + 2] * wa + grid[b + 2] * wb + grid[c + 2] * wc + grid[d + 2] * wd);
          } else if (place(px, py, one, 0)) paint(px, py, one[0], one[1], one[2]);
        }
      }
    }
  }
  ctx.putImageData(out, 0, 0);
}
