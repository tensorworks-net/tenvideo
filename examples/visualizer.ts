// An audiogram: the square video a podcast episode or a new single is shared with. A mark in the middle swells on
// every kick drum, the spectrum goes round it, a ring goes out from it on each beat, and the waveform scrolls past
// along the bottom with the time beside it. The music is written by @tensorworks-net/tenvideo-synth, so there is no audio file.
//
//   npx tenvideo render examples/visualizer.ts
//   npx tenvideo render examples/visualizer.ts --set style=house --set seed=4 --set title="Episode 13"
//
// Every part is exported with its values as options:
//
//   import { audiogram, audiogramMusic, beatRing, clock, mark } from './visualizer.ts';
//   const music = audiogramMusic({ style: 'lofi', seed: 2 });
//   layer(mark({ letters: 'AB', colors: ['#f97316', '#db2777'] }), { scale: map(level(music, { band: 'kick' }), v => 1 + 0.1 * v) })
//   layer(beatRing((await beats(music)).times, { color: '#fff' }))
//   audiogram({ music: song(...), title: 'Your title' })            any song, MIDI piece or audio() source
import { composition, ellipse, fade, group, layer, linearGradient, map, radialGradient, rect, solid, text, type Composition, type Layer, type Source, type Vec2 } from '@tensorworks-net/tenvideo';
import { generate, song, type Style } from '@tensorworks-net/tenvideo-synth';
import { beats, level, pulse, spectrum, waveform } from '@tensorworks-net/tenvideo-visualizer';

const font = 'Inter, sans-serif';

export interface MusicOptions {
  style?: Style;      // Default 'synthwave'
  seed?: number;      // Default 7
  bars?: number;      // Default 8
  name?: string;
}
// Music written from a seed, in a style with a steady kick drum
export const audiogramMusic = ({ style = 'synthwave', seed = 7, bars = 8, name = 'audiogram music' }: MusicOptions = {}) =>
  song(generate({ style, seed, bars }), { name, fadeOut: 1.5 });

export interface MarkOptions {
  size?: number;                    // units across. Default 300
  letters?: string;                 // Default 'FW'
  colors?: [string, string];        // the disc's gradient. Default violet to pink
  ink?: string;                     // the letters. Default white
}
// A round mark with letters on it: a stand-in for a show's logo
export function mark({ size = 300, letters = 'FW', colors = ['#7c3aed', '#db2777'], ink = '#ffffff' }: MarkOptions = {}): Source {
  return group({
    name: 'mark', size: [size, size],
    layers: [
      ellipse({ size: [size, size], fill: linearGradient(colors, { angle: 135 }) }),
      ellipse({ size: [size * 0.86, size * 0.86], stroke: 'rgba(255, 255, 255, 0.35)', strokeWidth: size * 0.012 }),
      text(letters, { size: size * 0.34, weight: 800, font, fill: ink, letterSpacing: -size * 0.01 })
    ]
  });
}

export interface BeatRingOptions {
  position?: Vec2;
  from?: number;          // its radius as a beat lands, units. Default 170
  to?: number;            // …and when it has faded. Default 420
  seconds?: number;       // how long it takes. Default 0.7
  color?: string;         // Default 'rgba(255, 255, 255, 0.7)'
  width?: number;         // of the line, units. Default 4
}
// A ring that goes out and fades on each of `times` (seconds of its layer's time)
export function beatRing(times: readonly number[], { position = [540, 540], from = 170, to = 420, seconds = 0.7, color = 'rgba(255, 255, 255, 0.7)', width = 4 }: BeatRingOptions = {}): Layer {
  // (time since the latest beat at or before now: a search, so any frame stands alone)
  const since = (time: number) => {
    let lo = 0, hi = times.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (times[mid] <= time) lo = mid + 1; else hi = mid; }
    return lo ? time - times[lo - 1] : Infinity;
  };
  const progress = (time: number) => Math.min(1, since(time) / seconds);
  return layer(ellipse({ size: [2 * to, 2 * to], stroke: color, strokeWidth: width }), {
    position,
    scale: time => { const p = progress(time), eased = 1 - (1 - p) ** 3; return (from + (to - from) * eased) / to; },
    opacity: time => (1 - progress(time)) ** 1.5
  });
}

const minutes = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

// The time played and the length, as "0:07 / 0:24"
export const clock = (length: number, { size = 30, color = 'rgba(255, 255, 255, 0.75)' }: { size?: number; color?: string } = {}): Source =>
  text(time => `${minutes(Math.min(time, length))} / ${minutes(length)}`, { size, weight: 500, font, fill: color, box: [size * 6, size * 1.3], align: 'right' });

export interface AudiogramOptions extends MusicOptions {
  music?: Source;                    // Default: audiogramMusic() with the options above
  title?: string;
  subtitle?: string;
  colors?: [string, string, string]; // the background's gradient and the spectrum's colour. Default deep blue, violet and cyan
  size?: number;                     // Default 1080 (square)
  letters?: string;
}

export async function audiogram({ music: given, title = 'Music in code', subtitle = 'Episode 12 · Tenvideo', colors = ['#0b1026', '#3b0764', '#22d3ee'], size = 1080, letters = 'FW', ...musicOptions }: AudiogramOptions = {}): Promise<Composition> {
  const music = given ?? audiogramMusic(musicOptions);
  const grid = await beats(music);
  const length = 'seconds' in music && typeof music.seconds === 'number' ? music.seconds : grid.times[grid.times.length - 1] ?? 10;
  const k = size / 1080, middle: Vec2 = [size / 2, size * 0.41];
  const kick = level(music, { band: 'kick', attack: 0.005, release: 0.12 });
  const stripWidth = size * 0.8;
  return composition({
    size: [size, size],
    fps: 30,
    duration: length + 1.5,
    layers: [
      solid(radialGradient([colors[1], colors[0]], { center: [0.5, 0.4], radius: 0.9 })),
      layer(music),
      // a soft light behind the mark, swelling with the kick
      layer(pulse(music, { band: 'kick', size: [size, size], radius: 150 * k, grow: 70 * k, color: radialGradient(['rgba(236, 72, 153, 0.45)', 'rgba(236, 72, 153, 0)']), release: 0.2 }), { position: middle }),
      beatRing(grid.times, { position: middle, from: 175 * k, to: 430 * k }),
      layer(spectrum(music, { style: 'radial', mirror: true, bars: 48, size: [size * 0.9, size * 0.9], innerRadius: 190 * k, length: 150 * k, decibels: [-46, -6],
        color: radialGradient(['#ffffff', colors[2], '#a855f7'], { radius: 0.62 }) }), { position: middle }),
      layer(mark({ size: 300 * k, letters }), { position: middle, scale: map(kick, v => 1 + 0.12 * v) }),
      layer(text(title, { size: 64 * k, weight: 800, font }), { position: [size / 2, size * 0.78], enter: fade({ duration: 0.6 }) }),
      layer(text(subtitle, { size: 32 * k, weight: 500, font, fill: 'rgba(255, 255, 255, 0.7)' }), { position: [size / 2, size * 0.84], enter: fade({ duration: 0.6 }) }),
      layer(waveform(music, { size: [stripWidth, 70 * k], bars: 64, window: 8, playhead: 0.5, color: linearGradient(['#f472b6', colors[2]], { angle: 90 }) }), { position: [size / 2, size * 0.915] }),
      layer(rect({ size: [3 * k, 84 * k], radius: 1.5 * k, fill: 'rgba(255, 255, 255, 0.9)' }), { position: [size / 2, size * 0.915] }),
      layer(clock(length, { size: 24 * k }), { position: [size / 2 + stripWidth / 2 - 72 * k, size * 0.965] })
    ]
  });
}

export default audiogram;
