// Epic: a minute of orchestral music composed in code, played by @tensorworks-net/tenvideo-midi
// with MuseScore General (downloaded on first playback), and drawn as it plays.
//
//   npx tenvideo render examples/epic.ts
//   npx tenvideo render examples/epic.ts --set transpose=-2 --set pace=0.9 --set title=ASCENT
//
// The music is in D minor, in four parts over one eight-bar theme:
//   I    Dawn     a low drone, a harp, bells, and the horns trying the theme's first half
//   II   March    the tempo lifts; strings drive in eighth notes (3+3+2) and the horns play the whole theme
//   III  Summit   everyone: trumpets, flute and violins on the theme, choir, low brass, timpani, taiko and cymbals
//   IV   Home     two bars that climb, and a last long chord
//
// Every part is exported, with its values as options:
//
//   import { epicScore, theme, drive } from './epic.ts';
//   midiSong(epicScore({ transpose: 3, choir: false }))                       the piece, a minor third higher, no choir
//   { instrument: 'oboe', play: theme() }                                     the tune, for a score of your own
//   { instrument: 'strings', play: drive('Am F C G', { octave: 2 }) }         the driving figure under other chords
//   epicMusic().save('epic.mid')                                              the whole thing as a MIDI file
import { composition, fade, keyframes, layer, linearGradient, radialGradient, solid, text, type Composition, type Layer } from '@tensorworks-net/tenvideo';
import {
  arpeggio, bass, chords, join, melody, midiSong, percussionHits, pianoRoll, rest, roll, stack,
  type MidiScore, type MidiSoundOptions, type MidiSource, type MidiTrack, type Pattern
} from '@tensorworks-net/tenvideo-midi';

const BAR = 4;
// the theme's harmony, a bar each: i VI III VII, then i VI V i
export const PROGRESSION = 'Dm Bb F C Dm Bb A Dm';
// …and the same as open fifths, for low brass (no thirds down there: they turn to mud)
export const FIFTHS = 'D5 Bb5 F5 C5 D5 Bb5 A5 D5';
const FIRST_HALF = 'Dm Bb F C', CLIMB = 'Bb Asus4:2 A:2';

export interface PhraseOptions {
  velocity?: number;
  legato?: number;
}
// The tune, eight bars: a leap of a fifth, an answer a third higher, and a climb to the top D
export function theme({ velocity = 0.85, legato = 0.96 }: PhraseOptions = {}): Pattern {
  return melody(`${THEME_FIRST} | ${THEME_SECOND}`, { velocity, legato });
}
const THEME_FIRST = 'D4 A4:2 G4:0.5 F4:0.5 | G4:1.5 F4:0.5 D4:2 | F4 C5:2 Bb4:0.5 A4:0.5 | G4:3 E4';
const THEME_SECOND = 'D4 A4:2 G4:0.5 F4:0.5 | G4:1.5 F4:0.5 Bb4:2 | A4:2 C#5 E5 | D5:4';
// its first four bars alone, which end in the air
export const call = ({ velocity = 0.7, legato = 0.98 }: PhraseOptions = {}): Pattern => melody(THEME_FIRST, { velocity, legato });
// the four bars that end the piece: down from the top, a held suspension let go, the last note
export const farewell = ({ velocity = 1, legato = 1 }: PhraseOptions = {}): Pattern => melody('F5:2 D5:2 | D5:2 C#5:2 | D5:8', { velocity, legato });

export interface DriveOptions {
  octave?: number;       // of the roots. Default 2
  velocity?: number;     // of the unaccented notes; the accents are a quarter harder. Default 0.8
  legato?: number;       // how much of each eighth is played. Default 0.8
}
// The figure that drives parts II and III: eighth notes on a chord's root and fifth, accented 3+3+2
export function drive(progression: string = PROGRESSION, { octave = 2, velocity = 0.8, legato = 0.8 }: DriveOptions = {}): Pattern {
  return bass(progression, { octave, rhythm: 'Xx5Xx5X5', step: 0.5, velocity, legato });
}

export interface EpicOptions {
  transpose?: number;    // semitones, for the whole orchestra. Default 0 (D minor)
  pace?: number;         // 1 is as written (88 beats a minute, then 108); 0.9 is a tenth slower. Default 1
  humanize?: number;     // how unlike a machine the players are, 0 to 1. Default 0.35
  seed?: number;
  choir?: boolean;       // Default true
  percussion?: boolean;  // drums, cymbals and timpani. Default true
  name?: string;
}

// The whole piece, as a score: 28 bars, a little over a minute
export function epicScore({ transpose = 0, pace = 1, humanize = 0.35, seed = 7, choir = true, percussion = true, name = 'Epic' }: EpicOptions = {}): MidiScore {
  const bars = (count: number) => rest(count * BAR);
  // where each part begins, in beats
  const MARCH = 8 * BAR, SUMMIT = 16 * BAR, HOME = 24 * BAR, LAST = 26 * BAR, END = 28 * BAR;
  const whole = (track: Omit<MidiTrack, 'loop'>): MidiTrack => ({ loop: false, transpose, ...track });
  const tracks: MidiTrack[] = [
    // ---- the ground: basses and tuba on the roots, all the way through ----
    whole({
      name: 'basses', instrument: 'slow basses', volume: 0.85, reverb: 0.35, expression: [[0, 0.5], [MARCH - 4, 0.7], [MARCH, 0.85], [SUMMIT, 1]],
      play: join(bass('D5:16', { octave: 1, velocity: 0.6, legato: 1 }), bass(FIRST_HALF, { octave: 1, velocity: 0.65, legato: 1 }), bass(PROGRESSION, { octave: 1, velocity: 0.8, legato: 1 }), bass(PROGRESSION, { octave: 1, velocity: 0.95, legato: 1 }), bass(`${CLIMB} Dm:8`, { octave: 1, velocity: 1, legato: 1 }))
    }),
    whole({
      name: 'tuba', instrument: 'tuba', volume: 0.5, reverb: 0.4,
      play: join(bars(16), bass(PROGRESSION, { octave: 1, velocity: 0.85, legato: 0.98 }), bass(`${CLIMB} Dm:8`, { octave: 1, velocity: 1, legato: 1 }))
    }),
    // ---- strings ----
    whole({
      name: 'cellos', instrument: 'slow cellos', volume: 0.8, reverb: 0.45, pan: 0.25, expression: [[0, 0.3], [12, 0.7], [MARCH - 2, 0.9], [MARCH, 0.75]],
      play: join(chords('D5:16', { octave: 2, velocity: 0.7 }), chords(FIRST_HALF, { octave: 2, velocity: 0.78, voicing: 'smooth' }))
    }),
    whole({
      name: 'low strings, driving', instrument: 'strings', volume: 0.9, reverb: 0.3, pan: 0.15,
      play: join(bars(8), drive(PROGRESSION, { velocity: 0.85 }), drive(PROGRESSION, { velocity: 1 }), drive(CLIMB, { velocity: 1 }))
    }),
    // (plucked, under the bowed ones: it is the pluck that gives each eighth its edge)
    whole({
      name: 'pizzicato, driving', instrument: 'pizzicato strings', volume: 0.66, reverb: 0.25,
      play: join(bars(8), drive(PROGRESSION, { velocity: 0.85, legato: 1 }), drive(PROGRESSION, { velocity: 1, legato: 1 }), drive(CLIMB, { velocity: 1, legato: 1 }))
    }),
    whole({
      name: 'solo cello, driving', instrument: 'cello', volume: 0.8, reverb: 0.3, pan: 0.3,
      play: join(bars(8), drive(PROGRESSION, { velocity: 0.85 }), drive(PROGRESSION, { velocity: 1 }), drive(CLIMB, { velocity: 1 }))
    }),
    whole({
      name: 'violas, driving', instrument: 'violas', volume: 0.95, reverb: 0.35, pan: 0.1,
      play: join(bars(16), drive(PROGRESSION, { octave: 3, velocity: 0.95 }), drive(CLIMB, { octave: 3, velocity: 1 }))
    }),
    whole({
      name: 'violins, sustained', instrument: 'slow violins', volume: 0.75, reverb: 0.5, pan: -0.3,
      expression: [[16, 0.25], [MARCH, 0.6], [MARCH + 28, 0.8], [SUMMIT, 0.9], [HOME, 0.95], [LAST, 1], [END - 5, 1], [END, 0.6]],
      play: join(bars(4), chords(FIRST_HALF, { octave: 4, velocity: 0.55, voicing: 'smooth' }), chords(PROGRESSION, { octave: 4, velocity: 0.7, voicing: 'smooth' }), bars(8), chords(`${CLIMB} Dm:8`, { octave: 4, velocity: 0.95, voicing: 'smooth' }))
    }),
    whole({
      name: 'violins, the theme', instrument: 'violins', volume: 0.85, reverb: 0.45, pan: -0.35, transpose: transpose + 12,
      play: join(bars(16), theme({ velocity: 0.95 }), farewell())
    }),
    // ---- brass ----
    whole({
      name: 'horns', instrument: 'french horn', volume: 0.85, reverb: 0.5, pan: -0.15,
      expression: [[16, 0.7], [MARCH, 0.85], [SUMMIT, 1]],
      play: join(bars(4), call(), theme({ velocity: 0.82 }), theme({ velocity: 1 }), farewell())
    }),
    whole({
      name: 'trumpets', instrument: 'trumpet', volume: 0.8, reverb: 0.45, pan: 0.2,
      play: join(bars(16), theme({ velocity: 0.95, legato: 0.92 }), farewell())
    }),
    whole({
      name: 'trombones', instrument: 'trombone', volume: 0.5, reverb: 0.45, pan: 0.35,
      play: join(bars(8), chords(FIFTHS, { octave: 2, velocity: 0.7, legato: 0.98 }), chords(FIFTHS, { octave: 2, velocity: 0.95, rhythm: 'X__x__x_', legato: 0.95 }), chords('Bb5 A5 D5:8', { octave: 2, velocity: 1 }))
    }),
    // ---- colour ----
    whole({
      name: 'flute', instrument: 'flute', volume: 0.5, reverb: 0.5, pan: -0.1, transpose: transpose + 12,
      play: join(bars(16), theme({ velocity: 0.9 }), farewell({ velocity: 0.9 }))
    }),
    whole({
      name: 'harp', instrument: 'harp', volume: 1, reverb: 0.55, pan: -0.4,
      play: join(arpeggio('Dm:8 Dm:8', { step: 0.5, octave: 3, octaves: 2, pattern: 'updown', velocity: 0.75, legato: 1 }), arpeggio(FIRST_HALF, { step: 0.5, octave: 3, octaves: 2, pattern: 'up', velocity: 0.82, legato: 1 }))
    }),
    whole({
      name: 'bells', instrument: 'tubular bells', volume: 0.9, reverb: 0.6, pan: 0.4,
      play: stack(
        join(melody('D4:8 D4:8', { velocity: 0.55, legato: 1 }), bars(4), bars(8), melody('D4:16 D4:16', { velocity: 0.9, legato: 1 }), bars(2), melody('D4:8', { velocity: 1, legato: 1 })),
        rest(END)
      )
    })
  ];
  if (choir) {
    tracks.push(whole({
      name: 'choir', instrument: 'choir', volume: 0.62, reverb: 0.6,
      expression: [[SUMMIT, 0.85], [HOME, 1], [END - 5, 1], [END, 0.5]],
      play: join(bars(16), chords(PROGRESSION, { octave: 4, velocity: 0.9, voicing: 'smooth' }), chords(`${CLIMB} Dm:8`, { octave: 4, velocity: 1, voicing: 'smooth' }))
    }));
  }
  if (percussion) {
    tracks.push(
      whole({
        name: 'timpani', instrument: 'timpani', volume: 0.9, reverb: 0.5, pan: 0.1,
        play: stack(
          // a roll that grows out of nothing into the march, one into the summit, one under the climb, and the last dying away
          join(bars(6), roll('D2', { beats: 8, from: 0.12, to: 0.95, end: true })),
          join(bars(8), bass(PROGRESSION, { octave: 2, rhythm: 'x.....xx', velocity: 0.8, legato: 1 }), bass(PROGRESSION, { octave: 2, rhythm: 'X..x..xx', velocity: 0.95, legato: 1 })),
          join(bars(25), roll('A2', { beats: 4, from: 0.4, to: 1 }), roll('D2', { beats: 8, step: 0.125, from: 1, to: 0.15, curve: 0.7 }))
        )
      }),
      whole({
        name: 'percussion', percussion: 'orchestra', volume: 0.85, reverb: 0.45, transpose: 0,
        play: stack(
          // II: a bass drum on every downbeat. III: 3+3+2 with taiko between, cymbals at each half
          join(bars(8), ...Array.from({ length: 8 }, () => percussionHits({ 'concert bass drum': 'x...............' }, { velocity: 0.85 }))),
          join(bars(16), ...Array.from({ length: 8 }, (_, bar) => percussionHits({ 'concert bass drum': 'X.....x.....x...', 'long taiko': '....x.....x...x.', 'short taiko': '..o.....o.....o.', cymbals: bar % 4 === 0 ? 'X...............' : '................' }, { velocity: 0.9 }))),
          join(bars(15), roll('concert snare', { beats: 4, from: 0.15, to: 1 })),
          join(bars(23), roll('concert snare', { beats: 4, from: 0.3, to: 1 })),
          // IV: a hit on each of the climbing bars, a roll, and everything on the last chord
          join(bars(24), percussionHits({ 'concert bass drum': 'X...............X.......x.......', cymbals: 'X...............................' }), percussionHits({ 'concert bass drum': 'X', cymbals: 'X', 'long taiko': 'X', 'cymbals 2': 'X' }, { step: 8 })),
          join(bars(25), roll('concert snare', { beats: 4, from: 0.3, to: 1 }))
        )
      })
    );
  }
  const beat = (bpm: number) => bpm * pace;
  return {
    name, beatsPerBar: BAR, bars: 28, humanize, seed, tracks,
    // I at 88; the last bar before the march speeds up into 108; the climb slows, and the last chord is broad
    tempo: [[0, beat(88)], [MARCH - 4, beat(88)], [MARCH, beat(108)], [HOME, beat(108)], [HOME + 4, beat(98)], [LAST, beat(80)], [END, beat(72)]]
  };
}

// The piece as a layer of sound (and `.save('epic.mid')` for the MIDI file)
export function epicMusic(options: EpicOptions = {}, sound: MidiSoundOptions = {}): MidiSource {
  return midiSong(epicScore(options), { reverb: 1.25, boost: 4, fadeOut: 1.5, ...sound });
}

// ---- the picture ----
export interface EpicFilmOptions extends EpicOptions {
  title?: string;          // Default 'EPIC'
  subtitle?: string;
  colors?: string[];       // the piano roll's, a colour a track in turn
  glow?: string;           // the light behind it all. Default a deep red
  font?: string;
  fps?: number;            // Default 30
  music?: MidiSource;      // other music to draw: anything midiSong() or midiFile() gives
}
const PARTS: [bar: number, name: string][] = [[0, 'I  ·  Dawn'], [8, 'II  ·  March'], [16, 'III  ·  Summit'], [24, 'IV  ·  Home']];

// what part of the piece is playing, bottom left, changing on the bar
export function partNames(music: MidiSource, { parts = PARTS, font = 'Inter, sans-serif', color = '#e7d3b0', position = [96, 1000] as [number, number] } = {}): Layer[] {
  return parts.map(([bar, name], n) => layer(text(name, { size: 30, weight: 600, fill: color, font, letterSpacing: 4 }), {
    name, anchor: [0, 1], position, start: music.atBar(bar), end: n + 1 < parts.length ? music.atBar(parts[n + 1][0]) : undefined, enter: fade({ duration: 0.5 }), exit: fade({ duration: 0.4 })
  }));
}

export function epicFilm({ title = 'EPIC', subtitle = 'an orchestra, composed in code', colors = ['#7f1d1d', '#b45309', '#92400e', '#f59e0b', '#fbbf24', '#a16207', '#fde68a', '#fff7ed', '#f97316', '#fca5a5', '#fb923c', '#fef3c7', '#facc15', '#fda4af', '#fed7aa', '#e7e5e4'], glow = '#7c1d12', font = 'Inter, sans-serif', fps = 30, music, ...options }: EpicFilmOptions = {}): Composition {
  const score = music ?? epicMusic(options);
  const summit = score.atBar(16), home = score.atBar(24), last = score.atBar(26), end = score.seconds;
  return composition({
    name: 'epic', size: [1920, 1080], fps, duration: end + 3.5, background: '#050305',
    layers: [
      solid(linearGradient(['#0b0608', '#050305', '#120806'])),
      // a light that grows with the music, and flares where the cymbals crash
      layer(solid(radialGradient([`${glow}`, 'rgba(0, 0, 0, 0)'])), {
        name: 'glow', scale: [1.5, 1.2],
        opacity: keyframes([[0, 0.15], [score.atBar(8), 0.35], [summit - 0.2, 0.5], [summit, 1], [summit + 1.2, 0.6], [score.atBar(20), 0.95], [score.atBar(20) + 1.2, 0.65], [home, 1], [home + 1, 0.7], [last, 1], [end, 0.5], [end + 3.5, 0]])
      }),
      layer(pianoRoll(score, { size: [1920, 640], window: 9, playhead: 0.32, colors, rest: 0.34, glow: 22, radius: 4 }), { name: 'notes', anchor: [0, 0], position: [0, 240], enter: fade({ duration: 1.5 }), exit: fade({ duration: 2 }), end: end + 3 }),
      layer(text(title, { size: 96, weight: 800, fill: '#fff7ed', font, letterSpacing: 18 }), { name: 'title', anchor: [0, 0], position: [92, 70], enter: fade({ duration: 2 }) }),
      layer(text(subtitle, { size: 28, weight: 500, fill: '#c9b08a', font, letterSpacing: 2 }), { name: 'subtitle', anchor: [0, 0], position: [98, 184], start: 0.6, enter: fade({ duration: 2 }) }),
      ...partNames(score, { font }),
      score
    ]
  });
}

export default epicFilm;
