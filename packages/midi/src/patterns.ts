// Patterns that percussion and an orchestra want and @tensorworks-net/tenvideo-synth's notation does not have: hits by a
// drum's General MIDI name, and rolls.
import { TenvideoError } from '@tensorworks-net/tenvideo';
import { midi, type NoteEvent, type NoteLike, type Pattern } from '@tensorworks-net/tenvideo-synth';
import { percussionKey, percussionNames, type PercussionName } from './instruments.ts';

export interface HitOptions {
  step?: number;         // beats to a character. Default 0.25 (a sixteenth note)
  velocity?: number;     // of an `x`. Default 0.85
}

const drumOf = (name: string | number): number => {
  if (typeof name === 'number') return name;
  const key = percussionKey(name) ?? (/^\d+$/.test(name) ? Number(name) : undefined);
  if (key === undefined) throw new TenvideoError(`there is no percussion sound "${name}" (there are: ${percussionNames.join(', ')}; or give its key number)`);
  return key;
};

// Rhythms for a percussion track, a string for each sound:
//   percussionHits({ 'concert bass drum': 'x.......x.......', cymbals: 'X...............', 'long taiko': '....x.o.' })
// `x` is a hit, `X` an accent, `o` a soft one, anything else a rest (spaces and | are for the eye). A character is
// `step` beats; shorter strings repeat under the longest. A sound is one of `percussionNames`, or a key number.
export function percussionHits(parts: Partial<Record<PercussionName | (string & {}) | number, string>>, { step = 0.25, velocity = 0.85 }: HitOptions = {}): Pattern {
  const rows = Object.entries(parts).filter((entry): entry is [string, string] => typeof entry[1] === 'string').map(([name, text]) => ({ key: drumOf(name), chars: [...text.replace(/[\s|]/g, '')] }));
  const longest = Math.max(0, ...rows.map(row => row.chars.length));
  const events: NoteEvent[] = [];
  for (const { key, chars } of rows) {
    if (!chars.length) continue;
    for (let i = 0; i < longest; i++) {
      const char = chars[i % chars.length];
      if (char !== 'x' && char !== 'X' && char !== 'o') continue;
      events.push({ at: i * step, length: step, velocity: char === 'X' ? Math.min(1, velocity * 1.25) : char === 'o' ? velocity * 0.5 : velocity, notes: [key] });
    }
  }
  events.sort((a, b) => a.at - b.at);
  return { events, length: longest * step };
}

export interface RollOptions {
  beats?: number;        // how long it lasts. Default 4
  step?: number;         // beats between strokes. Default 0.125 (thirty-second notes)
  from?: number;         // how hard the first stroke is, 0 to 1. Default 0.25
  to?: number;           // …and the last: louder for a roll that builds, softer for one that dies away. Default 1
  curve?: number;        // above 1 keeps it quiet for longer before it rises. Default 1.6
  end?: boolean;         // a last stroke after the roll, on the beat it leads to, at `to`. Default false
}

// The same note struck again and again, growing: a timpani or snare roll, tremolo on anything.
//   roll('D2', { beats: 8 })                      on a 'timpani' track
//   roll('concert snare', { beats: 2, end: true })   on a percussion track
export function roll(note: NoteLike | PercussionName, { beats = 4, step = 0.125, from = 0.25, to = 1, curve = 1.6, end = false }: RollOptions = {}): Pattern {
  if (!(step > 0)) throw new TenvideoError('roll: `step` must be more than 0');
  const key = typeof note === 'string' && percussionKey(note) !== undefined ? percussionKey(note)! : midi(note as NoteLike);
  const events: NoteEvent[] = [], count = Math.max(1, Math.round(beats / step));
  for (let i = 0; i < count; i++) events.push({ at: i * step, length: step, velocity: from + (to - from) * (count > 1 ? i / (count - 1) : 1) ** curve, notes: [key] });
  if (end) events.push({ at: beats, length: 1, velocity: to, notes: [key] });
  return { events, length: beats + (end ? 1 : 0) };
}
