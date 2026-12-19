// How credits look: one style for a whole list. A style is a base (font, size, color) and a look for each kind
// of line (a role, a name, a heading…), each of which says only where it differs from the base. Sizes are in
// proportion to the base size, so a whole style is made larger or smaller with one number.
import { TenvideoError } from '@tensorworks-net/tenvideo';

export interface Look {
  font?: string;               // family. Default: the style's
  scale?: number;              // its size, as a multiple of the style's. Default 1
  weight?: number | string;
  italic?: boolean;
  color?: string;
  colors?: readonly string[];  // instead of one color, several: each line takes one of them (or each letter: `colorBy`)
  colorBy?: 'line' | 'letter'; // Default 'line'
  plate?: string | readonly string[];   // a rounded plate behind the line, of this color (or one of these in turn, as `colors`)
  caps?: boolean;              // set in capitals
  tracking?: number;           // space added between letters, in ems (0.1 is a tenth of the line's size)
}

// How a role and its names sit together:
//   split     the role ends at the middle of the column and the names begin there, as a film's crawl sets them
//   stacked   the role centered above its names
//   leaders   the role at the left edge, the name at the right, dots between (a playbill)
//   left      the role above its names, all from the left edge
export type PairLayout = 'split' | 'stacked' | 'leaders' | 'left';

export interface CreditsStyle {
  font: string;                // Default 'sans-serif'
  size: number;                // of a name, units
  weight: number | string;
  color: string;
  lineHeight: number;          // of a line, as a multiple of its own size
  layout: PairLayout;
  width: number;               // the column the credits are set in, as a part of the frame's width
  axis: number;                // where across the frame the column's middle is: 0.5 is the middle
  gutter: number;              // between a role and its names in 'split', as a multiple of `size`
  gap: number;                 // between one block and the next, as a multiple of `size`
  role: Look;                  // "Director of Photography"
  name: Look;                  // who
  heading: Look;               // a department's
  title: Look;                 // the film's
  sub: Look;                   // the line under the title
  lead: Look;                  // the name in a credit that stands by itself
  song: Look;                  // a song's title
  note: Look;                  // a paragraph: thanks, where it was filmed
  legal: Look;                 // the small print
}

type Looks = 'role' | 'name' | 'heading' | 'title' | 'sub' | 'lead' | 'song' | 'note' | 'legal';
export type StyleOptions = Partial<Omit<CreditsStyle, Looks>> & Partial<Record<Looks, Look>>;
export type StyleName = keyof typeof presets;
// a style by name, by name with changes ({ preset: 'classic', font: 'EB Garamond' }), or a whole one
export type StyleLike = StyleName | (StyleOptions & { preset?: StyleName });

const LOOKS: readonly Looks[] = ['role', 'name', 'heading', 'title', 'sub', 'lead', 'song', 'note', 'legal'];

// (bright, for a pale ground)
const PARTY = ['#e5484d', '#f08c00', '#2f9e44', '#1c7ed6', '#9c36b5', '#e64980'];

const cinema: CreditsStyle = {
  font: 'sans-serif', size: 30, weight: 400, color: '#f4f4f2', lineHeight: 1.5, layout: 'split', width: 0.8, axis: 0.5, gutter: 1.1, gap: 1.7,
  role: { scale: 0.84, weight: 300, color: '#c9c9c4' },
  name: { caps: true, tracking: 0.06 },
  heading: { scale: 0.8, caps: true, tracking: 0.34, weight: 500, color: '#a9a9a4' },
  title: { scale: 3.2, caps: true, tracking: 0.3, weight: 300 },
  sub: { scale: 0.8, caps: true, tracking: 0.4, color: '#a9a9a4' },
  lead: { scale: 1.5, caps: true, tracking: 0.1 },
  song: { caps: true, tracking: 0.06 },
  note: { scale: 0.84, weight: 300, color: '#c9c9c4' },
  legal: { scale: 0.6, weight: 300, color: '#a9a9a4' }
};

export const presets = {
  // a studio film's: capitals for names, lighter roles, the two meeting at the middle
  cinema,
  // an older picture's: a serif, italics for roles, dots leading across to the name
  classic: {
    ...cinema, font: 'serif', size: 32, color: '#efe6cf', layout: 'leaders', width: 0.56, gap: 1.8,
    role: { italic: true, color: '#d8ceb4' },
    name: { caps: true, tracking: 0.08, scale: 0.92 },
    heading: { scale: 1.05, caps: true, tracking: 0.3, color: '#efe6cf' },
    title: { scale: 3.4, caps: true, tracking: 0.18 },
    sub: { scale: 0.9, italic: true, color: '#d8ceb4' },
    lead: { scale: 1.5, caps: true, tracking: 0.12 },
    song: { italic: true },
    note: { scale: 0.9, italic: true, color: '#d8ceb4' },
    legal: { scale: 0.62, color: '#b9b09a' }
  },
  // large names from the left edge, small roles above them
  modern: {
    ...cinema, size: 40, weight: 700, color: '#ffffff', layout: 'left', width: 0.84, lineHeight: 1.25, gap: 1.3,
    role: { scale: 0.42, weight: 600, caps: true, tracking: 0.22, color: '#ff5a36' },
    name: {},
    heading: { scale: 0.42, weight: 600, caps: true, tracking: 0.22, color: '#8a8a8a' },
    title: { scale: 3.6, weight: 800, tracking: -0.02 },
    sub: { scale: 0.42, weight: 600, caps: true, tracking: 0.22, color: '#ff5a36' },
    lead: { scale: 1.9, weight: 800, tracking: -0.01 },
    song: { italic: true },
    note: { scale: 0.6, weight: 400, color: '#bdbdbd' },
    legal: { scale: 0.42, weight: 400, color: '#8a8a8a' }
  },
  // light, small and widely spaced, everything centered
  minimal: {
    ...cinema, size: 26, weight: 300, color: '#e9e9e9', layout: 'stacked', width: 0.7, lineHeight: 1.7, gap: 2.2,
    role: { scale: 0.7, caps: true, tracking: 0.36, color: '#8f8f8f' },
    name: { tracking: 0.12 },
    heading: { scale: 0.7, caps: true, tracking: 0.6, color: '#e9e9e9' },
    title: { scale: 2.2, caps: true, tracking: 0.7 },
    sub: { scale: 0.7, caps: true, tracking: 0.5, color: '#8f8f8f' },
    lead: { scale: 1.3, tracking: 0.16 },
    song: { tracking: 0.12 },
    note: { scale: 0.8, color: '#8f8f8f', tracking: 0.06 },
    legal: { scale: 0.6, color: '#8f8f8f', tracking: 0.04 }
  },
  // a children's programme's: heavy rounded letters in many colors, on a pale ground (give it a rounded face)
  playful: {
    ...cinema, size: 36, weight: 700, color: '#2b2350', layout: 'stacked', width: 0.86, lineHeight: 1.32, gap: 1.3,
    role: { scale: 0.6, weight: 600, caps: true, tracking: 0.14, color: '#6b5ca5' },
    name: { colors: PARTY },
    heading: { scale: 0.86, caps: true, tracking: 0.12 },
    title: { scale: 2.6, colors: PARTY, colorBy: 'letter' },
    sub: { scale: 0.8, color: '#6b5ca5' },
    lead: { scale: 1.6, colors: PARTY },
    song: { colors: PARTY },
    note: { scale: 0.7, weight: 500, color: '#4a3f7a' },
    legal: { scale: 0.5, weight: 500, color: '#6b5ca5' }
  },
  // typed: one face, one weight, one size
  typewriter: {
    ...cinema, font: 'monospace', size: 28, weight: 400, color: '#e8e0c8', layout: 'split', width: 0.86, lineHeight: 1.55, gutter: 1.6, gap: 1.6,
    role: {},
    name: {},
    heading: { caps: true, tracking: 0.2 },
    title: { scale: 2, caps: true, tracking: 0.3 },
    sub: {},
    lead: { caps: true },
    song: {},
    note: {},
    legal: { scale: 0.7 }
  }
} satisfies Record<string, CreditsStyle>;

export function creditsStyle(style: StyleLike = 'cinema'): CreditsStyle {
  const { preset = 'cinema', ...changes } = typeof style === 'string' ? { preset: style } : style;
  const base: CreditsStyle | undefined = presets[preset];
  if (!base) throw new TenvideoError(`credits: there is no style "${preset}" (there are ${Object.keys(presets).join(', ')})`);
  const made = { ...base } as CreditsStyle & Record<string, unknown>;
  for (const [key, value] of Object.entries(changes)) {
    if (value === undefined) continue;
    // (a look given one color gives up the preset's several)
    made[key] = (LOOKS as readonly string[]).includes(key) ? { ...base[key as Looks], ...((value as Look).color && !(value as Look).colors ? { colors: undefined } : {}), ...(value as Look) } : value;
  }
  if (!(made.size > 0)) throw new TenvideoError(`credits: a style's size must be greater than 0 (it was ${made.size})`);
  if (!(made.width > 0 && made.width <= 1)) throw new TenvideoError(`credits: a style's width is a part of the frame's, from 0 to 1 (it was ${made.width})`);
  return made;
}

// A look with everything it leaves to the style filled in
export interface Face { font: string; size: number; spacing: number; color: string; caps: boolean; colors?: readonly string[]; letters?: boolean; plate?: string | readonly string[] }
export function face(style: CreditsStyle, look: Look, scale = 1): Face {
  const size = style.size * (look.scale ?? 1) * scale;
  return {
    font: `${look.italic ? 'italic ' : ''}${look.weight ?? style.weight} ${size}px ${look.font ?? style.font}`,
    size, spacing: (look.tracking ?? 0) * size, color: look.color ?? style.color, caps: !!look.caps,
    colors: look.colors?.length ? look.colors : undefined, letters: look.colorBy === 'letter', plate: look.plate?.length ? look.plate : undefined
  };
}
