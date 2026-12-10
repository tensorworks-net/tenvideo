// Writing on a map: one label, and the names of countries and cities, chosen so that the important ones come
// first and none lies over another.
import { clamp, type Context2D } from '@tensorworks-net/tenvideo';
import { cities } from './data.ts';
import type { MapFrame } from './frame.ts';
import type { LabelStyle } from './style.ts';

export interface LabelOptions {
  // true, or how many more (or with a negative number, fewer) ranks of them than usual
  countries?: boolean | number;
  cities?: boolean | number;
}

export interface WriteOptions { size?: number; align?: 'left' | 'center' | 'right'; baseline?: 'top' | 'middle' | 'bottom' | 'alphabetic'; alpha?: number }
const fontOf = (style: LabelStyle, font: string, size: number) => `${style.italic ? 'italic ' : ''}${style.weight} ${size}px ${font}`;
const spaced = (ctx: Context2D, units: number) => { (ctx as unknown as { letterSpacing: string }).letterSpacing = `${units}px`; };

// One label, in a label style
export function writeLabel(ctx: Context2D, text: string, x: number, y: number, style: LabelStyle, font: string, { size = style.size, align = 'center', baseline = 'middle', alpha = 1 }: WriteOptions = {}): void {
  if (alpha <= 0 || !text) return;
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.font = fontOf(style, font, size);
  ctx.textAlign = align;
  ctx.textBaseline = baseline;
  spaced(ctx, style.spacing);
  const words = style.uppercase ? text.toUpperCase() : text;
  if (style.halo && style.haloWidth > 0) {
    ctx.strokeStyle = style.halo;
    ctx.lineWidth = style.haloWidth;
    ctx.lineJoin = 'round';
    ctx.strokeText(words, x, y);
  }
  ctx.fillStyle = style.color;
  ctx.fillText(words, x, y);
  ctx.restore();
}
export function labelWidth(ctx: Context2D, text: string, style: LabelStyle, font: string, size = style.size): number {
  ctx.save();
  ctx.font = fontOf(style, font, size);
  spaced(ctx, style.spacing);
  const width = ctx.measureText(style.uppercase ? text.toUpperCase() : text).width;
  ctx.restore();
  return width;
}

interface Box { x0: number; y0: number; x1: number; y1: number }
const overlaps = (a: Box, b: Box) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

// The names of countries and cities for this view. How many depends on the zoom: each rank of place has a zoom it
// appears at and fades in over the half level after, so that a camera moving in brings names up gently
export function drawLabels(ctx: Context2D, frame: MapFrame, options: LabelOptions): void {
  const { style, view, size } = frame, taken: Box[] = [];
  const offset = (value: boolean | number | undefined) => (typeof value === 'number' ? value : 0);
  const place = (box: Box) => { if (box.x1 < 0 || box.y1 < 0 || box.x0 > size.width || box.y0 > size.height || taken.some(other => overlaps(box, other))) return false; taken.push(box); return true; };
  if (options.countries !== false && options.countries !== undefined) {
    const limit = view.zoom + 1.8 + offset(options.countries);
    for (const country of [...frame.world.countries].sort((a, b) => a.rank - b.rank || b.population - a.population)) {
      // (on a globe, names thin out towards the edge, where the land is seen side on)
      const alpha = clamp((limit - country.rank) / 0.5) * clamp((frame.facing(country.at) - 0.22) / 0.2);
      if (alpha <= 0) continue;
      const at = frame.project(country.at);
      if (!at) continue;
      const scale = country.rank <= 2 ? 1 : country.rank <= 3 ? 0.9 : country.rank <= 4 ? 0.8 : 0.72, height = style.countryLabel.size * scale;
      const width = labelWidth(ctx, country.name, style.countryLabel, style.font, height);
      if (!place({ x0: at[0] - width / 2 - 4, y0: at[1] - height * 0.7, x1: at[0] + width / 2 + 4, y1: at[1] + height * 0.7 })) continue;
      writeLabel(ctx, country.name, at[0], at[1], style.countryLabel, style.font, { size: height, alpha });
    }
  }
  if (options.cities !== false && options.cities !== undefined) {
    const limit = view.zoom - 1.6 + offset(options.cities);
    for (const city of cities()) {
      // (they are in order of rank, so the first one past the limit ends it)
      if (city.rank > limit) break;
      const alpha = clamp((limit - city.rank) / 0.5) * clamp((frame.facing(city.at) - 0.22) / 0.2), at = frame.project(city.at);
      if (!at || alpha <= 0) continue;
      const height = style.cityLabel.size * (city.rank <= 1 ? 1 : city.rank <= 3 ? 0.9 : 0.8), dot = city.capital ? 3.6 : 2.8;
      const width = labelWidth(ctx, city.name, style.cityLabel, style.font, height);
      if (!place({ x0: at[0] - dot - 2, y0: at[1] - height * 0.7, x1: at[0] + dot + 6 + width, y1: at[1] + height * 0.7 })) continue;
      ctx.save();
      ctx.globalAlpha *= alpha;
      ctx.beginPath();
      ctx.arc(at[0], at[1], dot, 0, Math.PI * 2);
      ctx.fillStyle = style.cityDot;
      ctx.fill();
      if (city.capital) { ctx.beginPath(); ctx.arc(at[0], at[1], dot + 2.2, 0, Math.PI * 2); ctx.strokeStyle = style.cityDot; ctx.lineWidth = 1; ctx.stroke(); }
      ctx.restore();
      writeLabel(ctx, city.name, at[0] + dot + 5, at[1], style.cityLabel, style.font, { size: height, align: 'left', alpha });
    }
  }
}
