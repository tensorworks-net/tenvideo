// Patterns: notes laid out in beats. Everything that makes music here returns a Pattern (its events and its
// length), and patterns combine: one after another (join), on top of each other (stack), again and again (repeat).
// A track plays one pattern, repeated for as long as the song lasts.
import { TenvideoError } from '@tensorworks-net/tenvideo';
import type { DrumName } from './drums.ts';
import { rng } from './dsp.ts';
import { chord, chordRoot, midi } from './theory.ts';

export interface NoteEvent {
  at: number;            // beats from the pattern's start
  length: number;        // beats it is held
  velocity: number;      // 0 to 1: how hard it is played
  notes?: number[];      // MIDI numbers, sounded together
  drum?: DrumName;       // …or a drum
}

export interface Pattern { events: NoteEvent[]; length: number }   // length in beats

export interface PlayOptions {
  velocity?: number;     // Default 0.8
  legato?: number;       // how much of its time a note is held: 1 runs into the next, 0.5 is detached. Default 0.95
}

// 'x' → [body 'x', beats undefined, velocity undefined]; 'C4:2@0.5' → ['C4', 2, 0.5]
function suffixes(token: string): [body: string, beats: number | undefined, velocity: number | undefined] {
  const match = /^(.*?)((?:[:@][\d.]+)*)$/.exec(token)!;
  const beats = /:([\d.]+)/.exec(match[2])?.[1], velocity = /@([\d.]+)/.exec(match[2])?.[1];
  return [match[1], beats === undefined ? undefined : Number(beats), velocity === undefined ? undefined : Number(velocity)];
}

// A melody written out: notes separated by spaces, each lasting `step` beats unless it says otherwise.
//   C4 E4 G4          three notes
//   C4:2              held two beats
//   [C4 E4 G4]        together
//   ~                 a rest          _   holds the note before it
//   E4@0.4            played softly (velocity 0 to 1)
//   |                 a bar line, for the eye
export function melody(notation: string, { step = 1, velocity = 0.8, legato = 0.95, transpose = 0 }: PlayOptions & { step?: number; transpose?: number } = {}): Pattern {
  const events: NoteEvent[] = [];
  let at = 0, last: NoteEvent | undefined;
  for (const token of notation.match(/\[[^\]]*\]\S*|\S+/g) ?? []) {
    if (token === '|') continue;
    const [body, beats = step, loudness = velocity] = suffixes(token);
    if (body === '_') {
      if (last) last.length += beats;
    } else if (body === '~' || body === '-' || body === '.') {
      last = undefined;
    } else {
      const names = body.startsWith('[') ? body.slice(1, -1).trim().split(/\s+/) : [body];
      if (body.startsWith('[') && !body.endsWith(']')) throw new TenvideoError(`melody: "${token}" has a [ without its ]`);
      last = { at, length: beats, velocity: loudness, notes: names.map(name => midi(name) + transpose) };
      events.push(last);
    }
    at += beats;
  }
  for (const event of events) event.length *= legato;
  return { events, length: at };
}

// 'Cmaj7 Am7:2 F:2' → each chord's name and how many beats it lasts
function progressionOf(progression: string, beats: number): { name: string; at: number; beats: number }[] {
  const out: { name: string; at: number; beats: number }[] = [];
  let at = 0;
  for (const token of progression.split(/\s+/).filter(part => part && part !== '|')) {
    const [name, length = beats] = suffixes(token);
    out.push({ name, at, beats: length });
    at += length;
  }
  if (!out.length) throw new TenvideoError('a chord progression needs at least one chord');
  return out;
}

// A rhythm string, a character a step: x a hit, X an accented one, o a soft one, _ holds the hit before it,
// anything else is silence. Spaces and bar lines are for the eye.
function rhythmOf(rhythm: string, step: number, span: number, velocity: number): { at: number; length: number; velocity: number; char: string }[] {
  const chars = [...rhythm.replace(/[\s|]/g, '')], hits: { at: number; length: number; velocity: number; char: string }[] = [];
  if (!chars.length) return hits;
  for (let i = 0, at = 0; at < span - 1e-9; i++, at += step) {
    const char = chars[i % chars.length];
    if (char === '_') { const last = hits.at(-1); if (last && Math.abs(last.at + last.length - at) < 1e-9) last.length += Math.min(step, span - at); continue; }
    if (!/[xXo5]/.test(char)) continue;
    hits.push({ at, length: Math.min(step, span - at), velocity: char === 'X' ? Math.min(1, velocity * 1.25) : char === 'o' ? velocity * 0.5 : velocity, char });
  }
  return hits;
}

export interface ChordOptions extends PlayOptions {
  beats?: number;                  // how long each chord lasts, unless it says (Am7:2). Default 4
  octave?: number;                 // of the chords' roots. Default 3
  voicing?: 'root' | 'smooth';     // root position, or each chord's notes moved to the octave nearest the last chord's
  strum?: number;                  // beats between one note of a chord and the next, low to high. Default 0
  rhythm?: string;                 // how the chord is played within its time (see rhythm strings). Default: once, held
  step?: number;                   // the length of one character of `rhythm`, in beats. Default 0.5
}

// A chord progression: chords('Cmaj7 Am7 Fmaj7 G7'), four beats each
export function chords(progression: string, { beats = 4, octave = 3, velocity = 0.7, legato = 1, voicing = 'root', strum = 0, rhythm, step = 0.5 }: ChordOptions = {}): Pattern {
  const events: NoteEvent[] = [];
  let centre: number | undefined, length = 0;
  for (const item of progressionOf(progression, beats)) {
    let notes = chord(item.name, octave);
    if (voicing === 'smooth' && centre !== undefined) {
      const near = centre;
      notes = notes.map(note => note + 12 * Math.round((near - note) / 12)).sort((a, b) => a - b);
      notes = notes.filter((note, i) => i === 0 || note !== notes[i - 1]);
    }
    centre = notes.reduce((sum, note) => sum + note, 0) / notes.length;
    const hits = rhythm ? rhythmOf(rhythm, step, item.beats, velocity) : [{ at: 0, length: item.beats, velocity, char: 'x' }];
    for (const hit of hits) {
      if (strum > 0) notes.forEach((note, i) => events.push({ at: item.at + hit.at + i * strum, length: Math.max(0.05, hit.length * legato - i * strum), velocity: hit.velocity, notes: [note] }));
      else events.push({ at: item.at + hit.at, length: hit.length * legato, velocity: hit.velocity, notes });
    }
    length = item.at + item.beats;
  }
  return { events, length };
}

export interface ArpeggioOptions extends PlayOptions {
  beats?: number;                                              // per chord. Default 4
  step?: number;                                               // beats a note. Default 0.5
  octave?: number;                                             // Default 4
  octaves?: number;                                            // how many octaves the notes are spread over. Default 1
  pattern?: 'up' | 'down' | 'updown' | 'random' | number[];    // the order, or positions in the chord (0 the lowest)
  seed?: number;                                               // for 'random'
}

// A progression played a note at a time
export function arpeggio(progression: string, { beats = 4, step = 0.5, octave = 4, octaves = 1, pattern = 'up', velocity = 0.7, legato = 0.9, seed = 1 }: ArpeggioOptions = {}): Pattern {
  const events: NoteEvent[] = [], random = rng(seed);
  let length = 0;
  for (const item of progressionOf(progression, beats)) {
    const base = chord(item.name, octave), pool: number[] = [];
    for (let o = 0; o < octaves; o++) for (const note of base) pool.push(note + o * 12);
    const order = pattern === 'up' || pattern === 'random' ? pool.map((_, i) => i)
      : pattern === 'down' ? pool.map((_, i) => pool.length - 1 - i)
      : pattern === 'updown' ? [...pool.map((_, i) => i), ...pool.map((_, i) => pool.length - 1 - i).slice(1, -1)]
      : pattern;
    if (!order.length) throw new TenvideoError('arpeggio: the pattern is empty');
    for (let i = 0, at = 0; at < item.beats - 1e-9; i++, at += step) {
      const index = pattern === 'random' ? Math.floor(random() * pool.length) : order[i % order.length];
      // (a position past the top of the chord carries on into the next octave)
      const note = pool[((index % pool.length) + pool.length) % pool.length] + 12 * octaves * Math.floor(index / pool.length);
      events.push({ at: item.at + at, length: Math.min(step, item.beats - at) * legato, velocity: i % order.length === 0 ? velocity : velocity * 0.85, notes: [note] });
    }
    length = item.at + item.beats;
  }
  return { events, length };
}

export interface BassOptions extends PlayOptions {
  beats?: number;       // per chord. Default 4
  octave?: number;      // Default 2
  rhythm?: string;      // x the root, o the root an octave up, 5 the fifth, _ hold, anything else silence. Default 'x_______'
  step?: number;        // beats a character. Default 0.5
}

// A bass line under a progression: each chord's root (or its slash note) in a rhythm
export function bass(progression: string, { beats = 4, octave = 2, rhythm = 'x_______', step = 0.5, velocity = 0.85, legato = 0.9 }: BassOptions = {}): Pattern {
  const events: NoteEvent[] = [];
  let length = 0;
  for (const item of progressionOf(progression, beats)) {
    const root = (octave + 1) * 12 + chordRoot(item.name);
    for (const hit of rhythmOf(rhythm, step, item.beats, velocity))
      events.push({ at: item.at + hit.at, length: hit.length * legato, velocity: hit.char === 'o' ? velocity : hit.velocity, notes: [root + (hit.char === 'o' ? 12 : hit.char === '5' ? 7 : 0)] });
    length = item.at + item.beats;
  }
  return { events, length };
}

// Drum patterns, a rhythm string per drum: drums({ kick: 'x...x...', snare: '....x...', hat: 'x.x.x.x.' }).
// A character is `step` beats (a sixteenth note by default); shorter strings repeat under the longest.
export function drums(parts: Partial<Record<DrumName, string>>, { step = 0.25, velocity = 0.85 }: { step?: number; velocity?: number } = {}): Pattern {
  const lengths = Object.values(parts).map(part => [...part.replace(/[\s|]/g, '')].length), longest = Math.max(0, ...lengths) * step;
  const events: NoteEvent[] = [];
  for (const [drum, part] of Object.entries(parts) as [DrumName, string][])
    for (const hit of rhythmOf(part, step, longest, velocity)) events.push({ at: hit.at, length: hit.length, velocity: hit.velocity, drum });
  events.sort((a, b) => a.at - b.at);
  return { events, length: longest };
}

// ---- putting patterns together ------------------------------------------------------------------------------------
// silence, `beats` long
export const rest = (beats: number): Pattern => ({ events: [], length: beats });

// one after another
export function join(...patterns: Pattern[]): Pattern {
  const events: NoteEvent[] = [];
  let at = 0;
  for (const pattern of patterns) {
    for (const event of pattern.events) events.push({ ...event, at: event.at + at });
    at += pattern.length;
  }
  return { events, length: at };
}

// at the same time
export const stack = (...patterns: Pattern[]): Pattern => ({
  events: patterns.flatMap(pattern => pattern.events.map(event => ({ ...event }))).sort((a, b) => a.at - b.at),
  length: Math.max(0, ...patterns.map(pattern => pattern.length))
});

export const repeat = (pattern: Pattern, times: number): Pattern => join(...Array.from({ length: Math.max(0, Math.round(times)) }, () => pattern));

// up or down by semitones (drums stay where they are)
export const transpose = (pattern: Pattern, semitones: number): Pattern => ({
  length: pattern.length,
  events: pattern.events.map(event => (event.notes ? { ...event, notes: event.notes.map(note => note + semitones) } : { ...event }))
});
