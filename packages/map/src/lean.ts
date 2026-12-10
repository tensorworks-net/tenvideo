// A camera that leans back. The map is first laid out flat, as it is seen from straight above, and then seen in
// perspective from a camera tipped back by `pitch` about the line across the middle of the picture: the middle
// stays where it is, what is above it goes away into the distance and what is below it comes closer.
//
// Two things make this cheap. Straight lines stay straight, so shapes are leaned corner by corner as they are
// drawn and stay sharp. And a row of the flat map stays a row of the picture, only wider or narrower, so what
// can only be drawn flat (tiles) is drawn flat in a few bands, each as sharp as its nearest row needs, and laid
// into the picture a row at a time.
import type { GeoProjection, GeoStream } from 'd3-geo';
import { createCanvas, type Canvas, type Context2D, type Size } from '@tensorworks-net/tenvideo';
import type { Extent, View } from './projection.ts';

export interface Lean {
  readonly pitch: number;
  readonly horizon: number;      // the y in the picture where the ground would end (often far above the picture)
  readonly top: number;          // the y in the picture of the farthest ground that is drawn
  readonly ends: boolean;        // the ground ends inside the picture: there is sky above `top`
  readonly extent: Extent;       // the part of the flat map that is in sight
  // where a point of the flat map is in the picture
  apply(x: number, y: number): [number, number];
  // the point of the flat map at a point of the picture, or undefined where there is sky
  invert(x: number, y: number): [number, number] | undefined;
  // whether a point of the flat map is on the ground that is drawn (and not beyond its far edge)
  shows(x: number, y: number): boolean;
  // how the flat map is drawn round one of its points: [across, skew, down], the picture's (dx, dy) for a step
  // of (1, 0) being (across, 0) and for a step of (0, 1) being (skew, down)
  at(x: number, y: number): [number, number, number];
  // for a row of the picture (a y in units): the y of the flat map seen there, and how many times wider than at
  // the middle of the picture the map is drawn there
  row(y: number): { y: number; wide: number };
}

// (the camera is one and a half picture heights from the middle of the map: a field of view of about 37 degrees,
// which is what web maps use)
export function lean(pitch: number, size: Size, margin = 64): Lean | undefined {
  if (!(pitch > 0)) return undefined;
  const angle = (Math.min(80, pitch) * Math.PI) / 180, sin = Math.sin(angle), cos = Math.cos(angle), cx = size.width / 2, cy = size.height / 2, d = size.height * 1.5;
  // the flat map's y (from the middle) seen at a y of the picture (from the middle), and how wide it is drawn there
  const back = (v: number) => (v * d) / (d * cos + v * sin), wide = (v: number) => (d * cos + v * sin) / (d * cos);
  const horizon = -(d * cos) / sin, first = Math.max(-cy - margin, horizon + size.height * 0.02), far = back(first), near = back(cy + margin), reach = (cx + margin) / wide(first);
  const w = (dy: number) => d / (d - Math.min(near, dy) * sin);
  return {
    pitch, horizon: cy + horizon, top: cy + first, ends: first > -cy, extent: [[cx - reach, cy + far], [cx + reach, cy + near]],
    apply(x, y) { const dy = Math.min(near, y - cy), k = w(dy); return [cx + (x - cx) * k, cy + dy * cos * k]; },
    invert(x, y) {
      const v = y - cy;
      if (v < first - 1e-6) return undefined;
      const dy = back(v);
      return [cx + (x - cx) / wide(v), cy + dy];
    },
    shows(_x, y) { return y - cy >= far - 1e-6; },
    at(x, y) { const dy = Math.min(near, y - cy), k = w(dy); return [k, ((x - cx) * k * k * sin) / d, cos * k * k]; },
    row(y) { const v = Math.max(first, y - cy); return { y: cy + back(v), wide: wide(v) }; }
  };
}

// A projection seen through a leaning camera: what d3's geoPath needs of one (it streams shapes through it), and
// where a single place is. The flat projection must be cut to the lean's `extent`
export function leaned(flat: GeoProjection, tilt: Lean): GeoProjection {
  const through = (place: [number, number]): [number, number] | null => {
    const point = flat(place);
    return point && Number.isFinite(point[0]) && Number.isFinite(point[1]) ? tilt.apply(point[0], point[1]) : null;
  };
  const made = Object.assign(through, {
    stream(output: GeoStream): GeoStream {
      return flat.stream({
        point(x: number, y: number) { const point = tilt.apply(x, y); output.point(point[0], point[1]); },
        lineStart() { output.lineStart(); }, lineEnd() { output.lineEnd(); }, polygonStart() { output.polygonStart(); }, polygonEnd() { output.polygonEnd(); },
        sphere() { output.sphere?.(); }
      });
    },
    invert(point: [number, number]): [number, number] | null {
      const on = tilt.invert(point[0], point[1]);
      return on ? (flat.invert?.(on) ?? null) : null;
    },
    fine(point: [number, number]): number {
      const on = tilt.invert(point[0], point[1]);
      if (!on) return 1;
      const [across, , down] = tilt.at(on[0], on[1]);
      return Math.sqrt(across * down);
    },
    scale: () => flat.scale(), translate: () => flat.translate(), clipAngle: () => flat.clipAngle(), angle: () => flat.angle(), rotate: () => flat.rotate(), center: () => flat.center()
  });
  return made as unknown as GeoProjection;
}

// One band of the picture, for what is drawn flat: the rows it fills, and the flat map that is drawn for it
export interface Band {
  readonly view: View;           // the flat view that is drawn: the map's own, moved to the band's middle and scaled
  readonly size: Size;           // …and its size, in units of that view
  readonly squash: number;       // how much shorter than that it is kept (far ground is seen edge on)
  readonly top: number;          // the rows of the picture it fills, in units
  readonly bottom: number;
  readonly scale: number;        // units of the band's view to one unit of the flat map
  readonly middle: number;       // the y of the flat map at the band's middle
  // where a point of the band's view is in the picture
  place(x: number, y: number): [number, number];
}

// The bands for a leaning view of a flat map: from the far edge to the near one, each from a row to the row where
// the map is drawn `step` times wider. `flat` is the map's projection without the lean, not cut to anything
export function bands(tilt: Lean, flat: GeoProjection, view: View, size: Size, step = 1.5): Band[] {
  const cx = size.width / 2, cos = Math.cos((tilt.pitch * Math.PI) / 180), out: Band[] = [], bottom = size.height;
  let top = Math.max(0, tilt.top);
  // Bands meet where the map is drawn a whole power of `step` wider than it is flat (1.5, 2.25, 1/1.5...): fixed
  // places, so that as the camera leans further they slide down the picture and each band keeps its zoom. (Cut into
  // a number of equal bands instead, every band would change its zoom the moment that number changed, and the roads'
  // widths and the tiles' detail would jump in one frame.) At most 14: past that, the farthest are one.
  const w0 = tilt.row(top).wide, slope = (tilt.row(bottom).wide - w0) / (bottom - top || 1), log = (wide: number) => Math.log(wide) / Math.log(step);
  const first = Math.floor(log(w0)) + 1, last = Math.ceil(log(tilt.row(bottom).wide)) - 1, powers: number[] = [];
  for (let k = Math.max(first, last - 12); k <= last; k++) powers.push(k);
  // (how wide the map is drawn grows evenly down the picture, so the row where it is that wide is found directly)
  const cuts = powers.map(k => top + (step ** k - w0) / slope).filter(row => row > top + 0.5 && row < bottom - 0.5);
  const count = cuts.length + 1;
  for (let n = 0; n < count; n++) {
    const end = n === count - 1 ? bottom : cuts[n], a = tilt.row(top), b = tilt.row(end);
    // (a little more of the flat map than the rows need, so that every row finds all of its own)
    const pad = 3 / b.wide, y0 = Math.min(a.y - pad, tilt.row(top - 1).y), y1 = Math.max(b.y + pad, tilt.row(end + 1).y), half = cx / a.wide + pad, middle = (y0 + y1) / 2;
    // (sharp enough for its nearest row both ways: across, the map is drawn `wide` times larger there; down, less, being seen edge on)
    const down = cos * b.wide * b.wide, scale = Math.max(b.wide, down, 1e-6);
    const at = flat.invert?.([cx, middle]) ?? view.center;
    const band: Band = {
      view: { center: [at[0], Math.max(-85.05, Math.min(85.05, at[1]))], zoom: view.zoom + Math.log2(scale), bearing: view.bearing, pitch: 0 },
      size: { width: half * 2 * scale, height: (y1 - y0) * scale }, squash: down / scale, top, bottom: end, scale, middle,
      place(x, y) { return tilt.apply(cx + (x - band.size.width / 2) / scale, middle + (y - band.size.height / 2) / scale); }
    };
    out.push(band);
    top = end;
  }
  return out;
}

// Draws a band: `paint` draws the band's flat view into a context in that view's units, and the result is laid
// into `ctx` (whose canvas is the picture, `size` units across) a row at a time
export function drawBand(ctx: Context2D, tilt: Lean, band: Band, size: Size, density: number, paint: (ctx: Context2D) => void): void {
  const target = ctx.canvas, uy = target.height / size.height, cx = size.width / 2;
  const pw = Math.max(1, Math.ceil(band.size.width * density)), ph = Math.max(1, Math.ceil(band.size.height * band.squash * density));
  const sheet: Canvas = createCanvas(pw, ph), on = sheet.getContext('2d'), sx = pw / band.size.width, sy = ph / band.size.height;
  on.setTransform(sx, 0, 0, sy, 0, 0);
  paint(on);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'medium';
  const first = Math.max(0, Math.round(band.top * uy)), last = Math.min(target.height, Math.round(band.bottom * uy));
  for (let row = first; row < last; row++) {
    // the flat map's rows that this row of the picture shows, from its top edge to its bottom one
    const a = tilt.row(row / uy), b = tilt.row((row + 1) / uy), wide = (a.wide + b.wide) / 2;
    const y0 = (band.size.height / 2 + (a.y - band.middle) * band.scale) * sy, y1 = (band.size.height / 2 + (b.y - band.middle) * band.scale) * sy;
    const tall = Math.max(1, y1 - y0), from = Math.max(0, Math.min(ph - tall, (y0 + y1) / 2 - tall / 2));
    const across = ((cx / wide) * 2 * band.scale) * sx, left = pw / 2 - across / 2;
    ctx.drawImage(sheet, left, from, across, tall, 0, row, target.width, 1);
  }
  ctx.restore();
}
