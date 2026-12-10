// Nothing new is drawn or composed here. Every part is imported from another script and given other values:
// sleeves from lib/sleeves.ts with new names and colours, the cassette from lib/cassette.ts, two effects and a
// transition from custom.ts, a card from lib/cards.ts, and a layer from hello.ts used again with other timing.
//
//   npx tenvideo render examples/remix.ts
//   npx tenvideo render examples/remix.ts --set bpm=132 --set style=house --set lines=0.4
//
// That is the way to write a script: its parts are functions that take their values as options and are exported,
// and the film is one too. Then another script, or the command line, can use any of it differently.
import { composition, layer, sequence, type Composition } from '@tensorworks-net/tenvideo';
import { generate, song, type Style } from '@tensorworks-net/tenvideo-synth';
import { blinds, scanlines, warm } from './custom.ts';
import { cassette } from './lib/cassette.ts';
import { titleCard } from './lib/cards.ts';
import { kubik, SLEEVE, sonar, spektra, vektor } from './lib/sleeves.ts';

export interface RemixOptions {
  bpm?: number;          // Default 120
  style?: Style;         // the music. Default 'synthwave'
  seed?: number;
  lines?: number;        // how strong the scanlines over everything are, 0 to 1. Default 0.22
  title?: string;
}

export function remix({ bpm = 120, style = 'synthwave', seed = 5, lines = 0.22, title = 'REMIX' }: RemixOptions = {}): Composition {
  const beat = 60 / bpm, tv = [scanlines(lines)];
  // (in a sequence a transition overlaps the clips either side of it. One beat of overlap and nine beats a clip
  // puts every clip's first frame on a bar line, so the sleeves stay in step with the music)
  const change = () => blinds({ duration: beat, slats: 16 });
  const clip = (source: Parameters<typeof layer>[0], more: Parameters<typeof layer>[1] = {}) => layer(source, { duration: 9 * beat, effects: tv, ...more });
  const music = song(generate({ style, seed, bpm, bars: 10 }), { name: `remix ${style}`, fadeOut: 1.5 });
  const closing = titleCard('same parts', { note: 'other values', size: SLEEVE, colors: ['#0f172a', '#4c1d95'] });
  return composition({
    name: 'remix',
    size: SLEEVE,
    fps: 30,
    duration: 41 * beat,            // the last card's last frame (the music's tail would run on past it)
    layers: [
      sequence([
        clip(cassette({ label: title, caption: 'the same parts, with other values', ink: '#fde68a', counter: false }), { duration: 5 * beat }),
        change(),
        clip(spektra({ brand: 'AURORA', grade: 'SOFT FOCUS', length: 'E-240', note: 'VIDEO CASSETTE  ·  240 MIN', colors: ['#f0abfc', '#c4b5fd', '#93c5fd', '#99f6e4'], thickness: 26, gap: 6, background: '#1e1b4b', bpm })),
        change(),
        clip(kubik({ brand: 'STAK', grade: 'FOUR HIGH', levels: 4, colors: ['#f43f5e', '#fb923c', '#fde047'], background: '#1c1917', stripe: '#292524', bpm })),
        change(),
        // (an effect from custom.ts on top of the ones every clip has)
        clip(sonar({ brand: 'EMBER', grade: 'LOW NOISE', hues: [8, 58], columns: 18, rows: 6, speed: 5, accent: '#fdba74', cool: '#fca5a5', bpm }), { effects: [...tv, warm(0.6)] }),
        change(),
        clip(vektor({ brand: 'VERDE', length: 'T-200', colors: ['#022c22', '#065f46', '#10b981', '#fef08a'], grid: '#34d399', wire: '#fef9c3', glow: '#fde047', accent: '#fef08a', spin: -2.2, bpm })),
        change(),
        // (a layer another module made, used again with its length changed)
        layer(closing, { duration: 5 * beat, effects: tv })
      ]),
      layer(music, { volume: 0.9 })
    ]
  });
}

export default remix;
