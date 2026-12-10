// A sequence: clips one after another, with a transition wherever one is put between two of them, and music
// underneath that fades out with the picture.
//
//   npx tenvideo render examples/transitions.ts
//   npx tenvideo render examples/transitions.ts --set style=house --set seed=9
//
// The cards are `titleCard` from lib/cards.ts, which any script can import.
import { composition, cover, crossfade, dip, irisWipe, layer, push, sequence, wipe, zoom, type Composition } from '@tensorworks-net/tenvideo';
import { generate, song, type Style } from '@tensorworks-net/tenvideo-synth';
import { titleCard } from './lib/cards.ts';

export interface TransitionsOptions {
  style?: Style;         // the music's. Default 'lofi'
  seed?: number;         // …and which piece in that style. Default 4
  volume?: number;       // Default 0.7
  last?: string;         // the last card's title. Default 'fin'
}

export function transitionsFilm({ style = 'lofi', seed = 4, volume = 0.7, last = 'fin' }: TransitionsOptions = {}): Composition {
  return composition({
    size: [1920, 1080],
    fps: 60,
    layers: [
      sequence([
        titleCard('crossfade', { note: 'one picture into the next', colors: ['#4f46e5', '#7c3aed'] }),
        crossfade({ duration: 0.6 }),
        titleCard('wipe', { note: 'with a soft edge', colors: ['#0891b2', '#0e7490'] }),
        wipe({ from: 'left', feather: 200, duration: 0.7 }),
        titleCard('push', { note: 'the new clip shoves the old one out', colors: ['#16a34a', '#15803d'] }),
        push({ from: 'right', duration: 0.7 }),
        titleCard('cover', { note: 'or slides over it', colors: ['#ca8a04', '#a16207'] }),
        cover({ from: 'bottom', duration: 0.7 }),
        titleCard('iris', { note: 'opening from the middle', colors: ['#dc2626', '#b91c1c'] }),
        irisWipe({ duration: 0.8 }),
        titleCard('zoom', { note: 'through one into the other', colors: ['#db2777', '#be185d'] }),
        zoom({ duration: 0.6 }),
        titleCard('dip', { note: 'by way of a colour', colors: ['#475569', '#334155'] }),
        dip({ color: '#000', duration: 0.9 }),
        titleCard(last, { note: 'tenvideo', colors: ['#0f172a', '#1e293b'] })
      ]),
      // (the composition is as long as the sequence; the music, written by the synth from a seed, loops for as long as that is)
      layer(song(generate({ style, seed }), { name: style, loop: true, fadeIn: 0.5, fadeOut: 1.5 }), { volume })
    ]
  });
}

export default transitionsFilm;
