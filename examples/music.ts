// Music written in code, and a picture cut to it: the layers are timed by the song's own bars and beats.
//
//   npx tenvideo render examples/music.ts
//   npx tenvideo render examples/music.ts --set bpm=120 --set progression="Dm Bb F C"
//
// Exported for other scripts: the song (`exampleSong`), a row of dots that light on the beat of any song
// (`beatDots`), and a titled section that lasts from one bar to another (`section`).
import { composition, ellipse, fade, grow, layer, linearGradient, rect, solid, text, type Composition, type Layer, type Vec2 } from '@tensorworks-net/tenvideo';
import { arpeggio, bass, chords, delay, drums, join, melody, rest, reverb, sfx, song, type SynthSource } from '@tensorworks-net/tenvideo-synth';

const font = 'Inter, sans-serif';

export interface ExampleSongOptions {
  bpm?: number;              // Default 104
  progression?: string;      // four chords, a bar each. Default 'Am F C G'
  tune?: string;             // four bars of melody, a beat a note unless it says
  lead?: 'marimba' | 'vibraphone' | 'bell' | 'flute' | 'lead' | 'whistle';
  name?: string;
}
// Twelve bars: chords and bass, then a tune and drums come in
export function exampleSong({ bpm = 104, progression = 'Am F C G', tune = 'E5 ~ A5 G5 | E5:2 D5 C5 | E5 ~ G5 A5 | G5:3 ~', lead = 'marimba', name = 'example song' }: ExampleSongOptions = {}): SynthSource {
  const line = melody(tune, { step: 1, velocity: 0.75 });
  return song({
    bpm,
    bars: 12,
    tracks: [
      { instrument: 'pad', play: chords(progression, { voicing: 'smooth' }), volume: 0.6 },
      { instrument: 'pluck', play: join(rest(16), arpeggio(progression, { step: 0.25, octaves: 2, pattern: 'updown' })), volume: 0.55, pan: 0.3, loop: false,
        effects: [delay({ beats: 0.75, feedback: 0.35, mix: 0.3, pingPong: true })] },
      { instrument: 'bass', play: bass(progression, { rhythm: 'x..x..x.' }), volume: 0.8 },
      // (the tune comes in after four bars, and plays twice)
      { instrument: lead, play: join(rest(16), line, line), loop: false },
      { play: join(rest(16), drums({ kick: 'x...x...x...x...', clap: '....x.......x...', hat: 'x.x.x.x.x.x.x.x.' })), volume: 0.7 }
    ],
    effects: [reverb({ size: 0.5, mix: 0.15 })]
  }, { name, fadeOut: 1.5 });
}

// A dot for every beat of the bar, each lit on its beat, for a song that starts when these layers do
export function beatDots(music: SynthSource, { position = [960, 880], size = 44, gap = 80, color = '#f8fafc' }: { position?: Vec2; size?: number; gap?: number; color?: string } = {}): Layer[] {
  const beats = music.score.beatsPerBar ?? 4;
  return Array.from({ length: beats }, (_, beat) =>
    layer(ellipse({ size: [size, size], fill: color }), {
      position: [position[0] + (beat - (beats - 1) / 2) * gap, position[1]],
      opacity: time => {
        const since = ((time / music.atBeat(1)) % beats - beat + beats) % beats;     // beats since this dot's own
        return 0.18 + 0.82 * Math.max(0, 1 - since * 1.6);
      }
    }));
}

// A background, a title and a note, from one bar of a song to another
export function section(music: SynthSource, title: string, note: string, fromBar: number, toBar: number, colors: string[]): Layer[] {
  const start = music.atBar(fromBar), end = music.atBar(toBar);
  return [
    layer(solid(linearGradient(colors, { angle: 135 })), { start, end, enter: fade({ duration: 0.4 }) }),
    layer(text(title, { size: 150, weight: 800, font }), { position: [960, 470], start, end, enter: grow({ from: 0.92, duration: 0.5 }), exit: fade({ duration: 0.25 }) }),
    layer(text(note, { size: 44, font, fill: 'rgba(255, 255, 255, 0.8)' }), { position: [960, 620], start: start + music.atBeat(1), end, enter: fade({ duration: 0.5 }), exit: fade({ duration: 0.25 }) })
  ];
}

export function musicFilm(options: ExampleSongOptions = {}): Composition {
  const music = exampleSong(options);
  return composition({
    size: [1920, 1080],
    fps: 60,
    duration: music.seconds + 1.5,
    layers: [
      solid('#0f172a'),
      ...section(music, 'chords and bass', `chords('${options.progression ?? 'Am F C G'}'), bass(…)`, 0, 4, ['#1e293b', '#0f172a']),
      ...section(music, 'a tune, and drums', "melody('E5 ~ A5 G5 | E5:2 D5 C5 …')", 4, 8, ['#4338ca', '#7c3aed']),
      ...section(music, 'all together', 'layers start on music.atBar(n)', 8, 12, ['#be185d', '#f59e0b']),
      // a bar that fills over the length of the song
      layer(rect({ size: [1200, 6], radius: 3, fill: 'rgba(255, 255, 255, 0.18)' }), { position: [960, 960] }),
      layer(rect({ size: [1200, 6], radius: 3, fill: '#fff' }), { position: [360, 960], anchor: [0, 0.5], scale: time => [Math.min(1, time / music.seconds), 1] }),
      ...beatDots(music),
      layer(music),
      // sound effects are layers too: a whoosh into each section, a chime at the end
      layer(sfx.whoosh({ duration: 0.7, volume: 0.5 }), { start: music.atBar(4) - 0.45 }),
      layer(sfx.whoosh({ duration: 0.7, volume: 0.5 }), { start: music.atBar(8) - 0.45 }),
      layer(sfx.chime({ volume: 0.6 }), { start: music.seconds })
    ]
  });
}

export default musicFilm;
