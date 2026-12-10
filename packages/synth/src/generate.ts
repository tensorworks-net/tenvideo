// Music from a seed: generate({ style: 'lofi', seed: 7 }) writes a score in that style (a chord progression, a
// bass line, a melody built from a repeated motif, drums) that is the same every time for the same seed and
// different for every other. It returns a Score, so anything about it can be changed before it is played.
import { TenvideoError } from '@tensorworks-net/tenvideo';
import { rng } from './dsp.ts';
import { bitcrush, chorus, compressor, delay, highCut, pump, reverb, type Fx } from './effects.ts';
import { instruments, type InstrumentName } from './instruments.ts';
import type { Patch } from './patch.ts';
import { drums, type NoteEvent, type Pattern } from './pattern.ts';
import type { Score, Track } from './score.ts';
import { parseKey } from './theory.ts';

export type Style = 'ambient' | 'lofi' | 'corporate' | 'cinematic' | 'chiptune' | 'house' | 'synthwave' | 'acoustic';
export const styles: Style[] = ['ambient', 'lofi', 'corporate', 'cinematic', 'chiptune', 'house', 'synthwave', 'acoustic'];

export interface GenerateOptions {
  style?: Style;          // Default 'corporate'
  seed?: number;          // Default 1
  key?: string;           // 'C', 'A minor', 'Eb major'. Default: chosen by the seed, in the style's usual mode
  bpm?: number;           // Default: chosen by the seed, in the style's usual range
  bars?: number;          // Default 8 (16 for ambient and cinematic)
  melody?: boolean;       // Default true
  drums?: boolean;        // Default true (ambient has none either way)
}

// chord progressions as steps of the scale (0 is the key's own chord)
const MAJOR = [[0, 4, 5, 3], [0, 5, 3, 4], [5, 3, 0, 4], [0, 3, 5, 4], [0, 2, 3, 4], [3, 0, 4, 5]];
const MINOR = [[0, 5, 2, 6], [0, 6, 5, 6], [0, 3, 5, 4], [0, 5, 3, 6], [0, 2, 6, 5], [5, 6, 0, 0]];
const ROOTS = ['C', 'D', 'Eb', 'E', 'F', 'G', 'A', 'Bb'];

interface Plan { mode: 'major' | 'minor' | 'either'; bpm: [number, number]; bars: number; barsPerChord: number; sevenths: boolean }
const PLANS: Record<Style, Plan> = {
  ambient: { mode: 'either', bpm: [60, 74], bars: 16, barsPerChord: 2, sevenths: true },
  lofi: { mode: 'either', bpm: [70, 86], bars: 8, barsPerChord: 1, sevenths: true },
  corporate: { mode: 'major', bpm: [108, 122], bars: 8, barsPerChord: 1, sevenths: false },
  cinematic: { mode: 'minor', bpm: [78, 96], bars: 16, barsPerChord: 2, sevenths: false },
  chiptune: { mode: 'major', bpm: [132, 156], bars: 8, barsPerChord: 1, sevenths: false },
  house: { mode: 'minor', bpm: [120, 126], bars: 8, barsPerChord: 1, sevenths: true },
  synthwave: { mode: 'minor', bpm: [86, 104], bars: 8, barsPerChord: 1, sevenths: false },
  acoustic: { mode: 'major', bpm: [84, 108], bars: 8, barsPerChord: 1, sevenths: false }
};

export function generate({ style = 'corporate', seed = 1, key, bpm, bars, melody: wantMelody = true, drums: wantDrums = true }: GenerateOptions = {}): Score {
  const plan = PLANS[style];
  if (!plan) throw new TenvideoError(`there is no style "${style}" (there are: ${styles.join(', ')})`);
  const random = rng(seed * 2654435761 + styles.indexOf(style) * 97);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)];
  const mode = plan.mode === 'either' ? pick(['major', 'minor'] as const) : plan.mode;
  const { root, steps } = parseKey(key ?? `${pick(ROOTS)} ${mode}`);
  // (minor when the third above the root is the small one: true of minor pentatonic and blues too)
  const minor = steps.includes(3) && !steps.includes(4);
  const tempo = bpm ?? Math.round(plan.bpm[0] + random() * (plan.bpm[1] - plan.bpm[0]));
  const length = bars ?? plan.bars, beats = length * 4, span = plan.barsPerChord * 4;
  const progression = pick(minor ? MINOR : MAJOR);

  // ---- the harmony ----
  // the note `degree` steps up the key's scale from its root, in MIDI (octave 0), whatever the scale's length
  const size = steps.length;
  const degree = (step: number) => root + steps[((step % size) + size) % size] + 12 * Math.floor(step / size);
  const chordAt = (beat: number) => progression[Math.floor(beat / span) % progression.length];
  const chordNotes = (step: number, octave: number, size = plan.sevenths ? 4 : 3) => Array.from({ length: size }, (_, i) => degree(step + i * 2) + (octave + 1) * 12);
  const rootOf = (step: number, octave: number) => degree(step) % 12 + (octave + 1) * 12;
  const eachChord = (fn: (step: number, at: number) => void) => { for (let at = 0; at < beats; at += span) fn(chordAt(at), at); };
  const pattern = (events: NoteEvent[]): Pattern => ({ events, length: beats });

  // chords held for their whole span, each moved to sit near the one before
  const held = (octave: number, velocity = 0.6): Pattern => {
    const events: NoteEvent[] = [];
    let centre: number | undefined;
    eachChord((step, at) => {
      let notes = chordNotes(step, octave);
      if (centre !== undefined) { const near = centre; notes = [...new Set(notes.map(note => note + 12 * Math.round((near - note) / 12)))].sort((a, b) => a - b); }
      centre = notes.reduce((sum, note) => sum + note, 0) / notes.length;
      events.push({ at, length: span, velocity, notes });
    });
    return pattern(events);
  };
  // a rhythm string played over every bar: by all of a chord's notes at once, by its root, or by its notes in turn
  const hits = (rhythm: string, step: number, notesFor: (chord: number, index: number, char: string) => number[] | undefined, velocity = 0.75, legato = 0.9): Pattern => {
    const chars = [...rhythm.replace(/\s/g, '')], events: NoteEvent[] = [];
    for (let i = 0, at = 0; at < beats - 1e-9; i++, at += step) {
      const char = chars[i % chars.length];
      if (char === '_') { const last = events.at(-1); if (last) last.length += step * legato; continue; }
      if (char === '.') continue;
      const notes = notesFor(chordAt(at), i, char);
      if (notes) events.push({ at, length: step * legato, velocity: char === 'X' ? Math.min(1, velocity * 1.25) : char === 'o' ? velocity * 0.55 : velocity, notes });
    }
    return pattern(events);
  };
  const comp = (rhythm: string, step: number, octave: number, velocity?: number) => hits(rhythm, step, chord => chordNotes(chord, octave), velocity);
  const bassLine = (rhythm: string, step: number, octave: number, velocity = 0.85) =>
    hits(rhythm, step, (chord, _, char) => [rootOf(chord, octave) + (char === '8' ? 12 : char === '5' ? 7 : 0)], velocity);
  const arp = (order: number[], step: number, octave: number, velocity = 0.6) =>
    hits('x', step, (chord, i) => { const notes = chordNotes(chord, octave), at = order[i % order.length]; return [notes[at % notes.length] + 12 * Math.floor(at / notes.length)]; }, velocity);

  // ---- the tune: a two-bar motif, played again over the next chords, then varied, then brought home ----
  const tune = (octave: number, density: number, velocity = 0.7): Pattern => {
    // the five notes of the key that never clash (its pentatonic scale), over two octaves
    // (a key of five or six notes is already such a scale: all of it)
    const five = size !== 7 ? steps.map((_, i) => i) : minor ? [0, 2, 3, 4, 6] : [0, 1, 2, 4, 5], pool: number[] = [];
    for (let o = 0; o < 2; o++) for (const step of five) pool.push(degree(step) + (octave + 1 + o) * 12);
    pool.push(root + (octave + 3) * 12);
    const rhythms = [[0, 1, 2, 3], [0, 1.5, 2, 3], [0, 0.5, 1, 2, 3], [0, 1, 1.5, 2.5, 3], [0, 0.75, 1.5, 2, 3, 3.5], [0, 0.5, 1, 1.5, 2, 3], [0, 0.5, 1.5, 2, 2.5, 3, 3.5]];
    const motif = (): { at: number; move: number }[] => {
      const out: { at: number; move: number }[] = [];
      for (let bar = 0; bar < 2; bar++) {
        const rhythm = rhythms[Math.min(rhythms.length - 1, Math.floor(random() * 3 + density * (rhythms.length - 2)))];
        for (const at of rhythm) out.push({ at: bar * 4 + at, move: Math.floor(random() * 5) - 2 });
      }
      return out;
    };
    const a = motif(), b = motif(), events: NoteEvent[] = [];
    for (let bar = 0; bar < length; bar += 2) {
      const phrase = Math.floor(bar / 2) % 4, shape = phrase === 2 ? b : a, last = bar + 2 >= length || phrase === 3;
      // (each phrase starts on a note of the chord under it, near the middle of the range)
      const chord = chordNotes(chordAt(bar * 4), octave + 1, 3).map(note => note % 12);
      let at = pool.findIndex((note, i) => i >= 2 && chord.includes(note % 12));
      if (at < 0) at = 3;
      shape.forEach((note, i) => {
        if (last && note.at >= 6) return;      // (the phrase that ends a section stops early and holds)
        if (i > 0) at = Math.max(0, Math.min(pool.length - 1, at + note.move));
        const next = shape[i + 1]?.at ?? 8, ends = last && (shape[i + 1]?.at ?? 8) >= 6;
        events.push({ at: bar * 4 + note.at, length: ends ? 8 - note.at - 0.5 : Math.min(next - note.at, 2) * 0.92, velocity: velocity * (note.at % 2 === 0 ? 1 : 0.85), notes: [pool[at]] });
      });
    }
    return pattern(events.filter(event => event.at < beats));
  };

  const track = (instrument: InstrumentName | Patch, play: Pattern, rest: Partial<Track> = {}): Track => ({ name: typeof instrument === 'string' ? instrument : instrument.name, instrument, play, ...rest });
  const kit = (parts: Parameters<typeof drums>[0], rest: Partial<Track> = {}): Track => ({ name: 'drums', play: drums(parts), ...rest });
  const tracks: Track[] = [];
  let effects: Fx[] = [reverb({ size: 0.4, mix: 0.1 })], swing = 0, humanize = 0;

  switch (style) {
    case 'ambient':
      tracks.push(track('pad', held(3, 0.55), { volume: 0.7 }), track('subBass', bassLine('x_______', 1, 1, 0.7), { volume: 0.5 }),
        track('glassPad', arp([0, 2, 1, 3, 2, 4], 2, 4, 0.4), { volume: 0.8, effects: [delay({ beats: 1.5, feedback: 0.5, mix: 0.4, pingPong: true })] }));
      if (wantMelody) tracks.push(track('kalimba', tune(4, 0.1, 0.55), { volume: 1, effects: [delay({ beats: 1, feedback: 0.45, mix: 0.35 })] }));
      effects = [reverb({ size: 0.9, mix: 0.4, damping: 0.6 })];
      break;
    case 'lofi':
      swing = 0.5; humanize = 0.7;
      tracks.push(track('electricPiano', comp('x__x__x_', 0.5, 3, 0.6), { volume: 0.75 }), track('bass', bassLine('x__.x_.8', 0.5, 1, 0.8), { volume: 0.8 }));
      if (wantMelody) tracks.push(track('vibraphone', tune(4, 0.25, 0.55), { volume: 0.9, effects: [delay({ beats: 0.75, feedback: 0.3, mix: 0.2 })] }));
      if (wantDrums) tracks.push(kit({ kick: 'x.....x...x.....', snare: '....x.......x...', hat: 'x.o.x.o.x.o.x.oo' }, { volume: 0.8, kit: { snare: { tune: -3, decay: 0.8 }, hat: { level: 0.6 }, kick: { decay: 0.8 } } }));
      effects = [highCut(5500), reverb({ size: 0.35, mix: 0.12 }), bitcrush({ bits: 12, downsample: 2 })];
      break;
    case 'corporate':
      tracks.push(track('piano', comp('x.x.x.xx', 0.5, 3, 0.6), { volume: 0.7 }), track('pluck', arp([0, 1, 2, 1, 3, 2, 1, 2], 0.25, 4, 0.5), { volume: 0.45, pan: 0.25, effects: [delay({ beats: 0.75, feedback: 0.3, mix: 0.25, pingPong: true })] }),
        track('bass', bassLine('x..x..x.', 0.5, 1), { volume: 0.8 }), track('strings', held(3, 0.45), { volume: 0.5 }));
      if (wantMelody) tracks.push(track('marimba', tune(4, 0.45), { volume: 0.8 }));
      if (wantDrums) tracks.push(kit({ kick: 'x...x...x...x...', clap: '....x.......x...', hat: '..x...x...x...x.', shaker: 'x.x.x.x.x.x.x.x.' }, { volume: 0.6, kit: { shaker: { level: 0.5 } } }));
      effects = [reverb({ size: 0.45, mix: 0.14 })];
      break;
    case 'cinematic':
      tracks.push(track('strings', held(3, 0.7), { volume: 0.8 }), track({ ...instruments.strings, envelope: { attack: 0.02, decay: 0.2, sustain: 0.6, release: 0.15 } }, comp('x.x.x.x.x.x.x.x.', 0.25, 2, 0.5), { name: 'low strings', volume: 0.6, pan: -0.2 }),
        track('subBass', bassLine('x_______', 1, 1, 0.8), { volume: 0.7 }), track('harp', arp([0, 1, 2, 3, 4, 3, 2, 1], 0.5, 3, 0.45), { volume: 0.9, pan: 0.3 }));
      if (wantMelody) tracks.push(track('brass', tune(3, 0.05, 0.7), { volume: 0.7 }));
      if (wantDrums) tracks.push(kit({ tomLow: 'x..x..x...x.x...', tomMid: '..........x..x..', kick: 'x...............', crash: 'x...............................................................' }, { volume: 0.75, kit: { tomLow: { tune: -5, decay: 1.6 }, tomMid: { tune: -5, decay: 1.4 }, kick: { tune: -4, decay: 1.8 } } }));
      effects = [reverb({ size: 0.85, mix: 0.3 })];
      break;
    case 'chiptune':
      tracks.push(track('chip', arp([0, 1, 2, 3, 4, 5], 0.25, 4, 0.55), { volume: 0.9, pan: -0.3 }), track('chipBass', bassLine('x.x8x.x8', 0.5, 2), { volume: 0.9 }));
      if (wantMelody) tracks.push(track('squareLead', tune(4, 0.8), { volume: 0.6, pan: 0.2 }));
      if (wantDrums) tracks.push(kit({ kick: 'x...x...x...x.x.', snare: '....x.......x...', hat: 'x.x.x.x.x.x.x.x.' }, { volume: 0.7, kit: { kick: { decay: 0.5 }, snare: { decay: 0.6, tune: 4 }, hat: { decay: 0.6 } } }));
      effects = [bitcrush({ bits: 8, downsample: 3 })];
      break;
    case 'house':
      tracks.push(track('pad', held(3, 0.6), { volume: 0.6, effects: [pump({ depth: 0.75 })] }), track('pluck', comp('x..x..x...x..x..', 0.25, 4, 0.6), { volume: 0.55, effects: [delay({ beats: 0.75, feedback: 0.4, mix: 0.3, pingPong: true })] }),
        track('fmBass', bassLine('.x.x.x.x', 0.5, 1), { volume: 0.85, effects: [pump({ depth: 0.5 })] }));
      if (wantMelody) tracks.push(track('lead', tune(4, 0.35, 0.6), { volume: 0.7, effects: [delay({ beats: 0.5, feedback: 0.35, mix: 0.3 })] }));
      if (wantDrums) tracks.push(kit({ kick: 'x...x...x...x...', clap: '....x.......x...', openHat: '..x...x...x...x.', hat: 'x.o.x.o.x.o.x.o.' }, { volume: 0.75, kit: { hat: { level: 0.5 } } }));
      effects = [reverb({ size: 0.4, mix: 0.1 }), compressor({ threshold: -14, ratio: 3, makeup: 2 })];
      break;
    case 'synthwave':
      tracks.push(track('bass', bassLine('xxxxxxxx', 0.5, 1, 0.8), { volume: 0.8 }), track('strings', held(3, 0.55), { volume: 0.7, effects: [chorus()] }),
        track('pluck', arp([0, 1, 2, 3, 2, 1], 0.25, 4, 0.5), { volume: 0.7, pan: -0.25, effects: [delay({ beats: 0.75, feedback: 0.45, mix: 0.35, pingPong: true })] }));
      if (wantMelody) tracks.push(track('lead', tune(4, 0.3, 0.65), { volume: 0.8, effects: [delay({ beats: 0.75, feedback: 0.4, mix: 0.3 })] }));
      if (wantDrums) tracks.push(kit({ kick: 'x.......x.......', snare: '....x.......x...', hat: 'x.x.x.x.x.x.x.x.', tomHigh: '................................................................................................................x.x.............', tomMid: '....................................................................................................................x.x.........', tomLow: '........................................................................................................................x.x.x...' },
        { volume: 0.85, kit: { snare: { decay: 1.6, tune: -2 }, hat: { level: 0.6 } }, effects: [reverb({ size: 0.6, mix: 0.18 })] }));
      effects = [reverb({ size: 0.5, mix: 0.12 })];
      break;
    case 'acoustic':
      humanize = 0.5;
      tracks.push(track('guitar', arp([0, 2, 1, 2, 3, 2, 1, 2], 0.5, 3, 0.65), { volume: 0.8, pan: -0.2 }), track('harp', comp('x_______', 0.5, 4, 0.45), { volume: 0.8, pan: 0.3 }),
        track('bassGuitar', bassLine('x__.x.5.', 0.5, 1, 0.8), { volume: 0.8 }));
      if (wantMelody) tracks.push(track('whistle', tune(5, 0.3, 0.5), { volume: 0.7 }));
      if (wantDrums) tracks.push(kit({ shaker: 'x.x.x.x.x.x.x.x.', rim: '....x.......x...', kick: 'x.........x.....' }, { volume: 0.6, kit: { kick: { level: 0.7, decay: 0.7 } } }));
      effects = [reverb({ size: 0.5, mix: 0.16 })];
      break;
  }
  return { bpm: tempo, bars: length, swing, swingStep: style === 'lofi' ? 0.25 : 0.5, humanize, seed, tracks, effects };
}
