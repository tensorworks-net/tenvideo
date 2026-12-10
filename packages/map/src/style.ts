// Styles: what a map looks like. A style is a plain object of colours, widths and a few switches; the ones that
// come with the module are starting points to spread and change:
//
//   map({ style: 'dark' })
//   map({ style: { ...styles.dark, land: '#1f2937', accent: '#f59e0b' } })
//   map({ style: mapStyle('atlas', { ripples: false, countryLabel: { size: 18 } }) })
//
// Widths and sizes are in units of the picture, whatever the zoom: a border is as thick far out as close in.
import { TenvideoError } from '@tensorworks-net/tenvideo';
import type { Imagery } from './imagery.ts';

export interface LabelStyle {
  color: string;
  halo: string | false;       // a line of this colour round the letters, to lift them off what is beneath
  haloWidth: number;
  size: number;               // of the largest; lesser places are written smaller
  weight: number | string;
  italic: boolean;
  uppercase: boolean;
  spacing: number;            // between letters, in units
}
export interface MapStyle {
  background: string | false;                 // behind the world: round a globe, beside a flat map
  ocean: string | false;
  land: string | false;
  // …or a colour for each country, so that no two neighbours share one (seven are needed)
  landColors: readonly string[] | false;
  // a shadow or a glow under the land: an offset makes the land paper lying on the sea, none makes it light
  landShadow: { color: string; blur: number; offset?: readonly [number, number] } | false;
  // land as a field of dots, `step` degrees apart and `size` of that across, in place of a fill
  dots: { step: number; size: number; color: string } | false;
  // lines round the coasts, as old charts have: how many, how far apart, what colour
  ripples: { count: number; spacing: number; color: string } | false;
  coast: string | false;
  coastWidth: number;
  border: string | false;
  borderWidth: number;
  borderDash: readonly number[] | false;
  lake: string | false | 'ocean';             // Default 'ocean': the sea's colour
  river: string | false;
  riverWidth: number;
  graticule: string | false;                  // the grid of meridians and parallels
  graticuleWidth: number;
  graticuleStep: number;                      // degrees between its lines
  outline: string | false;                    // the edge of the world
  outlineWidth: number;
  shade: number;                              // on a globe: how dark its edge is, 0 to 1
  atmosphere: string | false;                 // on a globe: a glow round it, of this colour…
  atmosphereSize: number;                     // …this wide, as a part of the globe's radius
  // when the camera leans back: the colour the ground fades into as it nears its far edge ('background': the
  // style's background), and how deep that fade is, as a part of the picture's height
  haze: string | false | 'background';
  hazeSize: number;
  font: string;
  countryLabel: LabelStyle;
  cityLabel: LabelStyle;
  cityDot: string;
  accent: string;                             // what markers, routes and highlights are drawn in unless they say
  // a picture of the Earth beneath it all: see imagery.ts. With one, `land` and `ocean` are usually off
  imagery: Imagery | false;
  // streets, when the map has them (see tiles.ts)
  park: string;
  building: string;
  road: string;
  roadCasing: string | false;
  highway: string;
  rail: string;
}
// A style with parts left out (labels too): what `mapStyle` and `map({ style })` take
export type MapStyleLike = Partial<Omit<MapStyle, 'countryLabel' | 'cityLabel'>> & { countryLabel?: Partial<LabelStyle>; cityLabel?: Partial<LabelStyle> };

const label = (color: string, halo: string | false, more: Partial<LabelStyle> = {}): LabelStyle => ({ color, halo, haloWidth: 3, size: 15, weight: 600, italic: false, uppercase: false, spacing: 0, ...more });

const light: MapStyle = {
  background: '#f6f7f9', ocean: '#dbe6f1', land: '#ffffff', landColors: false, landShadow: false, dots: false, ripples: false,
  coast: '#a3b1c2', coastWidth: 1, border: '#c5ced9', borderWidth: 1, borderDash: false, lake: 'ocean', river: '#bfd2e6', riverWidth: 1,
  graticule: 'rgba(100, 120, 145, 0.16)', graticuleWidth: 1, graticuleStep: 15, outline: '#a3b1c2', outlineWidth: 1.5, shade: 0.28, atmosphere: 'rgba(120, 160, 210, 0.35)', atmosphereSize: 0.08,
  haze: 'background', hazeSize: 0.45,
  font: 'sans-serif', countryLabel: label('#475569', '#ffffff', { uppercase: true, spacing: 1.5, size: 14 }), cityLabel: label('#334155', '#ffffff', { weight: 500, size: 14 }), cityDot: '#334155', accent: '#e11d48',
  imagery: false, park: '#d9edd5', building: '#e9e6e0', road: '#ffffff', roadCasing: '#cfd5dd', highway: '#ffd98a', rail: '#b4bbc5'
};

function from(base: MapStyle, changes: MapStyleLike): MapStyle {
  return { ...base, ...changes, countryLabel: { ...base.countryLabel, ...changes.countryLabel }, cityLabel: { ...base.cityLabel, ...changes.cityLabel } } as MapStyle;
}

export const styles = {
  // white land on a pale sea: for anything that should look like a clean modern map
  light,
  dark: from(light, {
    background: '#06080c', ocean: '#0c121a', land: '#1a232f', coast: '#46566a', border: '#374353', river: '#141d28', graticule: 'rgba(255, 255, 255, 0.055)', outline: '#46566a', shade: 0.5,
    atmosphere: 'rgba(90, 150, 255, 0.4)', countryLabel: { color: '#93a4b8', halo: '#0c121a' }, cityLabel: { color: '#c3cfdc', halo: '#0c121a' }, cityDot: '#c3cfdc', accent: '#38bdf8',
    park: '#15241d', building: '#222c39', road: '#33404f', roadCasing: '#121820', highway: '#51637a', rail: '#2a3440'
  }),
  // each country its own colour, as on a classroom wall
  political: from(light, {
    background: '#eef3f8', ocean: '#cfe3f5', landColors: ['#f7c59f', '#b8e0d2', '#f9e79f', '#d6c1e8', '#f5b7b1', '#aed6f1', '#c8e6a0'], border: '#ffffff', borderWidth: 1.2, coast: '#8395a7', coastWidth: 0.8,
    river: '#a9cdea', outline: '#8395a7', countryLabel: { color: '#374151', halo: 'rgba(255, 255, 255, 0.85)' }, accent: '#c0392b'
  }),
  // an old chart: paper, sepia ink, lines round the coasts
  atlas: from(light, {
    background: '#e6d8b8', ocean: '#d3ccae', land: '#efe2bf', landColors: ['#ead7a6', '#dccb9b', '#e6cba0', '#d2d2a2', '#e8d2b0', '#d9c6a4', '#e0d3a2'], coast: '#6b5433', coastWidth: 1.1, border: '#8a6f47', borderWidth: 0.9, borderDash: [5, 3],
    ripples: { count: 4, spacing: 3.2, color: 'rgba(107, 84, 51, 0.2)' }, river: '#8fa3a0', graticule: 'rgba(107, 84, 51, 0.22)', graticuleStep: 10, outline: '#6b5433', outlineWidth: 2.5, shade: 0.22, atmosphere: false,
    font: 'Georgia, "Times New Roman", serif', countryLabel: { color: '#5b4526', halo: 'rgba(239, 226, 191, 0.8)', spacing: 3, weight: 400 }, cityLabel: { color: '#4a3820', halo: 'rgba(239, 226, 191, 0.8)', italic: true, weight: 400 }, cityDot: '#4a3820', accent: '#9c2b1b',
    park: '#d6d6a4', building: '#d9c9a2', road: '#f6ecd0', roadCasing: '#a08a62', highway: '#e9c98a', rail: '#8a6f47'
  }),
  // white lines on blue, like a plan
  blueprint: from(light, {
    background: '#0a3580', ocean: '#0d419a', land: 'rgba(255, 255, 255, 0.07)', coast: '#ffffff', coastWidth: 1.4, border: 'rgba(255, 255, 255, 0.6)', borderWidth: 0.8, borderDash: [4, 4], river: 'rgba(255, 255, 255, 0.35)',
    graticule: 'rgba(255, 255, 255, 0.2)', graticuleStep: 10, outline: '#ffffff', outlineWidth: 2, shade: 0.2, atmosphere: false, font: '"Courier New", monospace',
    countryLabel: { color: '#ffffff', halo: false, spacing: 2, weight: 400 }, cityLabel: { color: '#ffffff', halo: false, weight: 400 }, cityDot: '#ffffff', accent: '#ffe066',
    park: 'rgba(255, 255, 255, 0.06)', building: 'rgba(255, 255, 255, 0.12)', road: 'rgba(255, 255, 255, 0.7)', roadCasing: '#0d419a', highway: '#ffffff', rail: 'rgba(255, 255, 255, 0.5)'
  }),
  // dark, with coasts that glow
  neon: from(light, {
    background: '#04010b', ocean: '#080216', land: '#120629', landShadow: { color: '#ff2bd6', blur: 22 }, coast: '#ff5ce0', coastWidth: 1.3, border: '#7c3aed', borderWidth: 0.9, river: '#2a1157',
    graticule: 'rgba(0, 229, 255, 0.1)', outline: '#00e5ff', shade: 0.4, atmosphere: 'rgba(255, 43, 214, 0.45)', atmosphereSize: 0.12,
    countryLabel: { color: '#f5d0fe', halo: '#080216' }, cityLabel: { color: '#a5f3fc', halo: '#080216' }, cityDot: '#a5f3fc', accent: '#00e5ff',
    park: '#0f1238', building: '#1c0b3d', road: '#6d32d0', roadCasing: '#080216', highway: '#ff5ce0', rail: '#3b1a78'
  }),
  // black ink on white, nothing filled
  ink: from(light, {
    background: '#ffffff', ocean: '#ffffff', land: '#ffffff', coast: '#111111', coastWidth: 1.3, border: '#111111', borderWidth: 0.6, borderDash: [2, 3], river: 'rgba(17, 17, 17, 0.45)', riverWidth: 0.7,
    ripples: { count: 3, spacing: 2.4, color: 'rgba(17, 17, 17, 0.1)' }, graticule: 'rgba(17, 17, 17, 0.08)', outline: '#111111', shade: 0, atmosphere: false,
    countryLabel: { color: '#111111', halo: '#ffffff' }, cityLabel: { color: '#111111', halo: '#ffffff' }, cityDot: '#111111', accent: '#d00000',
    park: '#f3f3f3', building: '#e8e8e8', road: '#ffffff', roadCasing: '#111111', highway: '#ffffff', rail: '#111111'
  }),
  // green land, blue water
  natural: from(light, {
    background: '#eaf2f8', ocean: '#a7cbe6', land: '#c2d6a4', coast: '#6f9bb8', border: 'rgba(255, 255, 255, 0.75)', river: '#8dbbdd', riverWidth: 1.2, graticule: 'rgba(255, 255, 255, 0.25)', outline: '#6f9bb8',
    atmosphere: 'rgba(130, 190, 255, 0.5)', countryLabel: { color: '#3d4f33', halo: 'rgba(255, 255, 255, 0.7)' }, cityLabel: { color: '#2f3b29', halo: 'rgba(255, 255, 255, 0.7)' }, accent: '#d9480f',
    park: '#a9c98a', building: '#dcd6c8', road: '#fdfbf4', roadCasing: '#b7b099', highway: '#f6c66a', rail: '#9a9482'
  }),
  // navy and gold
  midnight: from(light, {
    background: '#050917', ocean: '#09112b', land: '#122045', coast: '#c9a227', coastWidth: 0.9, border: 'rgba(201, 162, 39, 0.45)', borderWidth: 0.8, river: '#0d1836', graticule: 'rgba(201, 162, 39, 0.1)', outline: '#c9a227', shade: 0.5,
    atmosphere: 'rgba(201, 162, 39, 0.3)', countryLabel: { color: '#e6d39a', halo: '#09112b', spacing: 2.5, weight: 500 }, cityLabel: { color: '#f3e6b8', halo: '#09112b' }, cityDot: '#f3e6b8', accent: '#f5d76e',
    park: '#12284a', building: '#182a55', road: '#2b3f73', roadCasing: '#09112b', highway: '#c9a227', rail: '#1f2f5c'
  }),
  // soft colours and thick white borders
  pastel: from(light, {
    background: '#fff8f0', ocean: '#d4ecf7', landColors: ['#ffd6c9', '#ffe9b8', '#d3f0d1', '#e3d4f5', '#fbd3e9', '#cfe8f9', '#f6f0c4'], border: '#ffffff', borderWidth: 1.6, coast: false, river: false, graticule: false, outline: false,
    shade: 0.15, atmosphere: 'rgba(255, 190, 200, 0.5)', countryLabel: { color: '#6b5b6e', halo: false }, cityLabel: { color: '#6b5b6e', halo: 'rgba(255, 255, 255, 0.8)' }, cityDot: '#6b5b6e', accent: '#ff6b6b'
  }),
  // lines only, on black
  wire: from(light, {
    background: '#000000', ocean: false, land: false, coast: '#e5e7eb', coastWidth: 1, border: 'rgba(229, 231, 235, 0.35)', borderWidth: 0.7, river: false, graticule: 'rgba(229, 231, 235, 0.16)', graticuleStep: 10, outline: '#e5e7eb',
    shade: 0, atmosphere: false, countryLabel: { color: '#e5e7eb', halo: '#000000' }, cityLabel: { color: '#e5e7eb', halo: '#000000' }, cityDot: '#e5e7eb', accent: '#22d3ee',
    park: '#000000', building: '#111111', road: '#d1d5db', roadCasing: '#000000', highway: '#ffffff', rail: '#6b7280'
  }),
  // the land as a field of dots
  dots: from(light, {
    background: '#0a0e16', ocean: false, land: false, dots: { step: 1.8, size: 0.62, color: '#5a6d8c' }, coast: false, border: false, river: false, lake: false, graticule: false, outline: false, shade: 0.35,
    atmosphere: 'rgba(90, 150, 255, 0.3)', countryLabel: { color: '#aab8cc', halo: '#0a0e16' }, cityLabel: { color: '#d5deea', halo: '#0a0e16' }, cityDot: '#d5deea', accent: '#f59e0b'
  }),
  // land cut from paper, lying on the sea
  papercut: from(light, {
    background: '#f2ede4', ocean: '#a9c9d9', land: '#f8f4eb', landShadow: { color: 'rgba(30, 55, 75, 0.5)', blur: 14, offset: [0, 6] }, coast: false, border: 'rgba(60, 50, 40, 0.14)', river: false, graticule: false, outline: false,
    shade: 0.2, atmosphere: false, countryLabel: { color: '#6a6257', halo: false }, cityLabel: { color: '#4d463d', halo: 'rgba(248, 244, 235, 0.8)' }, cityDot: '#4d463d', accent: '#e4572e'
  }),
  // for films about places: a dark, quiet map that lets what is drawn on it speak. Made to carry relief
  documentary: from(light, {
    background: '#0b0d10', ocean: '#12171c', land: '#2a2f33', coast: 'rgba(210, 220, 225, 0.28)', coastWidth: 0.8, border: 'rgba(235, 240, 245, 0.5)', borderWidth: 1, borderDash: [4, 3], river: '#1b232b', graticule: false, outline: '#3a444d', shade: 0.5,
    atmosphere: 'rgba(160, 190, 220, 0.3)', countryLabel: { color: '#e8ecef', halo: 'rgba(11, 13, 16, 0.7)', weight: 700, spacing: 2.5, size: 15 }, cityLabel: { color: '#d7dde2', halo: 'rgba(11, 13, 16, 0.7)' }, cityDot: '#d7dde2', accent: '#ff4d3d',
    park: '#2b352c', building: '#363c41', road: '#4a5259', roadCasing: '#171b1f', highway: '#6b6f66', rail: '#3b4248'
  }),
  // muted land and water in the colours of a walking map. Made to carry relief
  terrain: from(light, {
    background: '#cdd9df', ocean: '#b9cfda', land: '#e3e6d6', coast: '#8fa3ad', coastWidth: 0.8, border: 'rgba(90, 80, 70, 0.55)', borderWidth: 1, borderDash: [5, 3], river: '#9fbfd0', riverWidth: 1.1, graticule: false, outline: '#8fa3ad',
    countryLabel: { color: '#4a4f45', halo: 'rgba(227, 230, 214, 0.85)', weight: 700, spacing: 2 }, cityLabel: { color: '#33372f', halo: 'rgba(227, 230, 214, 0.85)' }, cityDot: '#33372f', accent: '#d1432f',
    park: '#cfdcbc', building: '#d3d2c4', road: '#f7f5ec', roadCasing: '#b9b8a6', highway: '#f0c66b', rail: '#9a9a8c'
  }),
  // the Earth as photographed (NASA's Blue Marble, which comes with the module), with faint borders
  satellite: from(light, {
    background: '#000000', ocean: false, land: false, imagery: 'blue marble', coast: false, border: 'rgba(255, 255, 255, 0.45)', borderWidth: 0.8, lake: false, river: false, graticule: false, outline: false, shade: 0.6,
    atmosphere: 'rgba(110, 180, 255, 0.55)', atmosphereSize: 0.1, countryLabel: { color: '#ffffff', halo: 'rgba(0, 0, 0, 0.55)' }, cityLabel: { color: '#ffffff', halo: 'rgba(0, 0, 0, 0.55)' }, cityDot: '#ffffff', accent: '#ffd166'
  })
} satisfies Record<string, MapStyle>;

export type StyleName = keyof typeof styles;
export const styleNames = Object.keys(styles) as StyleName[];

// A style from one that exists and what to change in it
export function mapStyle(base: StyleName | MapStyle | MapStyleLike = 'light', changes: MapStyleLike = {}): MapStyle {
  if (typeof base === 'string') {
    if (!(base in styles)) throw new TenvideoError(`map: no style is called '${base}'. There are: ${styleNames.join(', ')}`);
    return from(styles[base], changes);
  }
  return from(from(light, base), changes);
}
