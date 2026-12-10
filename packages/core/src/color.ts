// Colours, for the places Tenvideo has to do arithmetic on them (animating between two, tinting, keying).
// Everything that is only drawn goes to the canvas as the CSS string it was given.
import { clamp, TenvideoError } from './types.ts';

// red, green, blue in 0–255, alpha in 0–1
export type Rgba = [r: number, g: number, b: number, a: number];

const named: Record<string, string> = {
  transparent: '#00000000', black: '#000000', white: '#ffffff', red: '#ff0000', green: '#008000', lime: '#00ff00', blue: '#0000ff',
  yellow: '#ffff00', cyan: '#00ffff', aqua: '#00ffff', magenta: '#ff00ff', fuchsia: '#ff00ff', gray: '#808080', grey: '#808080',
  silver: '#c0c0c0', maroon: '#800000', olive: '#808000', navy: '#000080', teal: '#008080', purple: '#800080', orange: '#ffa500',
  pink: '#ffc0cb', brown: '#a52a2a', gold: '#ffd700', indigo: '#4b0082', violet: '#ee82ee', coral: '#ff7f50', salmon: '#fa8072',
  crimson: '#dc143c', tomato: '#ff6347', turquoise: '#40e0d0', skyblue: '#87ceeb', slategray: '#708090', rebeccapurple: '#663399'
};

const channel = (text: string, scale: number) => (text.endsWith('%') ? (parseFloat(text) / 100) * scale : parseFloat(text));

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const k = (n: number) => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0) * 255, f(8) * 255, f(4) * 255];
}

// '#rgb', '#rgba', '#rrggbb', '#rrggbbaa', rgb()/rgba(), hsl()/hsla() (commas or spaces), and the common names
export function parseColor(color: string): Rgba {
  const text = color.trim().toLowerCase();
  const hex = named[text] ?? text;
  if (hex.startsWith('#')) {
    const digits = hex.slice(1);
    const full = digits.length <= 4 ? [...digits].map(d => d + d).join('') : digits;
    if (/^[0-9a-f]{6}([0-9a-f]{2})?$/.test(full))
      return [parseInt(full.slice(0, 2), 16), parseInt(full.slice(2, 4), 16), parseInt(full.slice(4, 6), 16), full.length === 8 ? parseInt(full.slice(6, 8), 16) / 255 : 1];
  }
  const call = text.match(/^(rgb|hsl)a?\(([^)]+)\)$/);
  if (call) {
    const parts = call[2].split(/[\s,/]+/).filter(Boolean);
    if (parts.length >= 3) {
      const alpha = parts[3] === undefined ? 1 : clamp(channel(parts[3], 1));
      if (call[1] === 'rgb') return [clamp(channel(parts[0], 255), 0, 255), clamp(channel(parts[1], 255), 0, 255), clamp(channel(parts[2], 255), 0, 255), alpha];
      const [r, g, b] = hslToRgb(((parseFloat(parts[0]) % 360) + 360) % 360, clamp(parseFloat(parts[1]) / 100), clamp(parseFloat(parts[2]) / 100));
      return [r, g, b, alpha];
    }
  }
  throw new TenvideoError(`cannot read the colour "${color}" (use #hex, rgb(), hsl() or a common name)`);
}

export const formatColor = ([r, g, b, a]: Rgba) =>
  a >= 1 ? `rgb(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)})` : `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${+a.toFixed(4)})`;

// The colour `t` of the way from `a` to `b`. Mixed with alpha premultiplied, so fading to transparent keeps its
// hue instead of passing through grey.
export function mixColor(a: string | Rgba, b: string | Rgba, t: number): string {
  const x = typeof a === 'string' ? parseColor(a) : a, y = typeof b === 'string' ? parseColor(b) : b;
  const alpha = x[3] + (y[3] - x[3]) * t;
  if (alpha <= 0) return 'rgba(0, 0, 0, 0)';
  const mix = (i: number) => (x[i] * x[3] + (y[i] * y[3] - x[i] * x[3]) * t) / alpha;
  return formatColor([mix(0), mix(1), mix(2), alpha]);
}

// whether a string is a colour Tenvideo can do arithmetic on
export function isColor(value: string): boolean {
  try { parseColor(value); return true; } catch { return false; }
}
