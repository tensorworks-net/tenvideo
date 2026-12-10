// Notes, chords and scales by name. Pitches are MIDI numbers: 60 is middle C (C4), 69 is the A above it (A4).
import { TenvideoError } from '@tensorworks-net/tenvideo';

export type NoteLike = number | string;

const LETTERS: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

// 'F#' → 6, 'Bb' → 10
function pitchClass(name: string): number | undefined {
  const match = /^([A-Ga-g])([#b♯♭]*)$/.exec(name);
  if (!match) return undefined;
  let semitone = LETTERS[match[1].toUpperCase()];
  for (const accidental of match[2]) semitone += accidental === '#' || accidental === '♯' ? 1 : -1;
  return semitone;
}

// A note's MIDI number: 'C4' → 60, 'F#3' → 54, 'Bb2' → 46. Numbers pass through.
export function midi(note: NoteLike): number {
  if (typeof note === 'number') return note;
  const text = note.trim(), match = /^([A-Ga-g][#b♯♭]*)(-?\d+)$/.exec(text);
  const semitone = match ? pitchClass(match[1]) : undefined;
  if (!match || semitone === undefined) {
    if (text !== '' && Number.isFinite(Number(text))) return Number(text);
    throw new TenvideoError(`"${note}" is not a note (write a letter, any sharps or flats, and an octave: C4, F#3, Bb2)`);
  }
  return (Number(match[2]) + 1) * 12 + semitone;
}

// A MIDI number's frequency in hertz
export const frequency = (note: number, tuning = 440): number => tuning * 2 ** ((note - 69) / 12);

export const noteName = (note: number): string => `${NAMES[((Math.round(note) % 12) + 12) % 12]}${Math.floor(Math.round(note) / 12) - 1}`;

// A chord's notes as semitones above its root
const QUALITIES: Record<string, number[]> = {
  '': [0, 4, 7], maj: [0, 4, 7], M: [0, 4, 7], m: [0, 3, 7], min: [0, 3, 7], dim: [0, 3, 6], aug: [0, 4, 8], '+': [0, 4, 8],
  sus2: [0, 2, 7], sus4: [0, 5, 7], sus: [0, 5, 7], '5': [0, 7],
  '6': [0, 4, 7, 9], m6: [0, 3, 7, 9],
  '7': [0, 4, 7, 10], maj7: [0, 4, 7, 11], M7: [0, 4, 7, 11], m7: [0, 3, 7, 10], min7: [0, 3, 7, 10], mMaj7: [0, 3, 7, 11],
  dim7: [0, 3, 6, 9], m7b5: [0, 3, 6, 10], '7sus4': [0, 5, 7, 10], aug7: [0, 4, 8, 10], '7b9': [0, 4, 7, 10, 13], '7#9': [0, 4, 7, 10, 15],
  '9': [0, 4, 7, 10, 14], maj9: [0, 4, 7, 11, 14], m9: [0, 3, 7, 10, 14], add9: [0, 4, 7, 14], madd9: [0, 3, 7, 14],
  '11': [0, 7, 10, 14, 17], m11: [0, 3, 7, 10, 14, 17], '13': [0, 4, 7, 10, 14, 21]
};

// A chord's notes, lowest first: chord('Am7') → A3 C4 E4 G4. `octave` is the root's. A slash names the bass note,
// put beneath the rest: chord('C/E').
export function chord(name: string, octave = 4): number[] {
  const match = /^([A-G][#b♯♭]*)([^/]*)(?:\/([A-G][#b♯♭]*))?$/.exec(name.trim());
  const root = match ? pitchClass(match[1]) : undefined, quality = match ? QUALITIES[match[2]] : undefined;
  if (!match || root === undefined || !quality)
    throw new TenvideoError(`"${name}" is not a chord this knows (a root and one of: ${Object.keys(QUALITIES).filter(Boolean).join(', ')}; or nothing for major)`);
  const base = (octave + 1) * 12 + root, notes = quality.map(interval => base + interval);
  if (match[3]) {
    const bass = pitchClass(match[3]);
    if (bass === undefined) throw new TenvideoError(`"${name}": "${match[3]}" is not a note`);
    let low = (octave + 1) * 12 + bass;
    while (low >= base) low -= 12;
    return [low, ...notes.filter(note => (note - low) % 12 !== 0)];
  }
  return notes;
}

// the root a bass would play under a chord (its slash note if it has one), as a pitch class 0–11
export function chordRoot(name: string): number {
  const match = /^([A-G][#b♯♭]*)([^/]*)(?:\/([A-G][#b♯♭]*))?$/.exec(name.trim());
  const root = match ? pitchClass(match[3] ?? match[1]) : undefined;
  if (root === undefined) throw new TenvideoError(`"${name}" is not a chord`);
  return root;
}

export const scales: Record<string, number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10], phrygian: [0, 1, 3, 5, 7, 8, 10], lydian: [0, 2, 4, 6, 7, 9, 11], mixolydian: [0, 2, 4, 5, 7, 9, 10],
  locrian: [0, 1, 3, 5, 6, 8, 10], 'harmonic minor': [0, 2, 3, 5, 7, 8, 11], 'melodic minor': [0, 2, 3, 5, 7, 9, 11],
  'major pentatonic': [0, 2, 4, 7, 9], 'minor pentatonic': [0, 3, 5, 7, 10], blues: [0, 3, 5, 6, 7, 10],
  'whole tone': [0, 2, 4, 6, 8, 10], chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]
};

// 'A minor' → { root: 9, name: 'minor', steps: […] }. A root alone is major.
export function parseKey(key: string): { root: number; name: string; steps: number[] } {
  const match = /^([A-G][#b♯♭]*)\s*(.*)$/.exec(key.trim());
  const root = match ? pitchClass(match[1]) : undefined, name = match?.[2].trim().toLowerCase() || 'major';
  if (root === undefined || !scales[name])
    throw new TenvideoError(`"${key}" is not a key or scale (a root and one of: ${Object.keys(scales).join(', ')})`);
  return { root, name, steps: scales[name] };
}

// A scale's notes going up from `octave`, with the root on top: scale('C minor') → C4 D4 Eb4 F4 G4 Ab4 Bb4 C5
export function scale(key: string, { octave = 4, octaves = 1 }: { octave?: number; octaves?: number } = {}): number[] {
  const { root, steps } = parseKey(key), base = (octave + 1) * 12 + root, notes: number[] = [];
  for (let o = 0; o < octaves; o++) for (const step of steps) notes.push(base + o * 12 + step);
  notes.push(base + octaves * 12);
  return notes;
}
