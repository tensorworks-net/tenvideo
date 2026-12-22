// A score is a piece of music as data: a tempo, and tracks that each play a pattern on an instrument. It is the
// same shape as @tensorworks-net/tenvideo-synth's, and takes the same patterns (melody, chords, arpeggio, bass, drums…); here a
// track's instrument is one from a soundfont, and what comes out is MIDI: notes, programs and controllers, which a
// soundfont then plays, and which can be saved as a .mid file for any other program.
import { TenvideoError } from '@tensorworks-net/tenvideo';
import { melody, type Pattern } from '@tensorworks-net/tenvideo-synth';
import { MIDIBuilder, type BasicMIDI } from 'spessasynth_core';
import { instrumentNames, kits, patchOf, SYNTH_DRUMS, type InstrumentName, type KitName, type Patch } from './instruments.ts';
import { soundfontCatalog } from './soundfont.ts';

// A value that may change through the piece: one number, or points [beat, value] that it moves between in
// straight lines (and holds before the first and after the last). [[0, 0.2], [8, 1]] swells over two bars.
export type Curve = number | readonly (readonly [beat: number, value: number])[];

export interface MidiTrack {
  name?: string;
  // What plays the notes: a name ('french horn', 'violins', or the soundfont's own name for one of its
  // instruments), a General MIDI program number, or { program, bank }. Default 'acoustic grand piano'
  instrument?: InstrumentName | (string & {}) | number | Patch;
  // A drum track: each note is a drum. true for the standard kit, or a kit ('orchestra', 'room', 'power', 'jazz'…)
  percussion?: boolean | KitName | number;
  play: Pattern | string;      // a pattern, or a melody written out ('C4 E4 G4:2')
  volume?: Curve;              // the track's level in the mix, 0 to 1 (MIDI volume). Default 0.8
  expression?: Curve;          // loudness within the track, 0 to 1: a curve here is a swell or a fade. Default 1
  pan?: Curve;                 // -1 left to 1 right. Default 0
  reverb?: number;             // how much of it goes to the reverb, 0 to 1. Default 0.3
  chorus?: number;             // …and to the chorus. Default 0
  modulation?: Curve;          // vibrato, 0 to 1 (the modulation wheel). Default 0
  bend?: Curve;                // pitch bend in semitones, up to `bendRange` either way
  bendRange?: number;          // Default 2
  sustain?: readonly (readonly [from: number, to: number])[];   // beats the sustain pedal is down from and to
  controllers?: Record<number, Curve>;    // any other MIDI controller, by number, with values 0 to 127
  transpose?: number;          // semitones (not for percussion)
  loop?: boolean;              // the pattern starts over until the piece ends. Default true
  mute?: boolean;
}

export interface MidiScore {
  name?: string;
  bpm?: number;                // beats a minute. Default 120
  // …changing through the piece: points [beat, bpm], moved between gradually ([[0, 90], [32, 90], [40, 120]] holds
  // 90 for eight bars and speeds up over the next two). Takes the place of `bpm`.
  tempo?: readonly (readonly [beat: number, bpm: number])[];
  beatsPerBar?: number;        // Default 4
  bars?: number;               // how long the piece is; or `beats`. Default: as long as its longest pattern, to a whole bar
  beats?: number;
  swing?: number;              // 0 to 1: every second step is played late; 1 is a full triplet shuffle. Default 0
  swingStep?: number;          // the step that swings, in beats. Default 0.5
  humanize?: number;           // 0 to 1: small differences in timing and force from note to note, as players have. Default 0
  seed?: number;               // for those differences. Default 1
  tracks: MidiTrack[];
}

export interface CompiledTrack { name: string; port: number; channel: number; percussion: boolean; patch: Patch }
export interface Compiled {
  midi: BasicMIDI;
  beats: number;                         // the piece's length
  seconds: number;
  tracks: CompiledTrack[];               // one for each track of the score that is not muted, in order
  beatSeconds(beat: number): number;     // seconds from the start to a beat, through swing and tempo changes
}

export const TICKS = 480;                // in a beat
const CURVE_STEP = 30;                   // ticks between the steps of a moving controller (a 64th note)
const clamp = (value: number, low = 0, high = 1) => Math.min(high, Math.max(low, value));

// (the same generator the synth uses: one seed, one performance)
function rng(seed: number): () => number {
  let a = (Math.floor(seed) >>> 0) || 1;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const patternOf = (track: MidiTrack): Pattern => (typeof track.play === 'string' ? melody(track.play) : track.play);

// The length of a score in beats
export function scoreBeats(score: MidiScore): number {
  const perBar = score.beatsPerBar ?? 4;
  if (score.beats !== undefined) return score.beats;
  if (score.bars !== undefined) return score.bars * perBar;
  const longest = Math.max(0, ...score.tracks.filter(track => !track.mute).map(track => patternOf(track).length));
  return Math.ceil(longest / perBar - 1e-9) * perBar;
}

// a beat as it is played, with the score's swing
function swung(score: MidiScore, beat: number): number {
  const swing = clamp(score.swing ?? 0), step = score.swingStep ?? 0.5;
  if (!(swing > 0 && step > 0)) return beat;
  const pair = step * 2, base = Math.floor(beat / pair) * pair, within = beat - base, late = step * (1 + swing / 3);
  return base + (within < step ? (within / step) * late : late + ((within - step) / step) * (pair - late));
}

// A curve as the values it takes, each with the tick it is reached at: `emit` is called whenever `encode` of it changes
function follow(curve: Curve, total: number, step: number, encode: (value: number) => number, emit: (tick: number, encoded: number) => void): void {
  if (typeof curve === 'number') { emit(0, encode(curve)); return; }
  const points = [...curve].sort((a, b) => a[0] - b[0]);
  if (!points.length) return;
  let last = encode(points[0][1]);
  emit(0, last);
  for (let n = 0; n + 1 < points.length; n++) {
    const [fromBeat, from] = points[n], [toBeat, to] = points[n + 1];
    const start = Math.round(fromBeat * TICKS), end = Math.round(toBeat * TICKS);
    for (let tick = start + step; tick < end && tick <= total; tick += step) {
      if (tick < 0) continue;
      const value = encode(from + ((to - from) * (tick - start)) / (end - start));
      if (value !== last) emit(tick, (last = value));
    }
    const value = encode(to);
    if (value !== last && end <= total) emit(Math.max(0, end), (last = value));
  }
}

const seven = (value: number) => Math.round(clamp(value) * 127);

function resolvePatch(track: MidiTrack, soundfont: string | undefined, label: string): Patch {
  if (track.percussion !== undefined && track.percussion !== false) {
    const kit = track.percussion;
    if (kit === true) return { program: 0 };
    if (typeof kit === 'number') return { program: kit };
    const program = kits[kit];
    if (program === undefined) throw new TenvideoError(`${label}: there is no drum kit "${kit}" (there are: ${Object.keys(kits).join(', ')}; or give its program number)`);
    return { program };
  }
  const instrument = track.instrument ?? 'acoustic grand piano';
  if (typeof instrument === 'number') return { program: instrument };
  if (typeof instrument !== 'string') return instrument;
  const known = patchOf(instrument);
  if (known) return known;
  // (not a General MIDI name: perhaps the soundfont's own name for one of its instruments)
  const font = soundfontCatalog(soundfont), preset = font.find(instrument);
  if (preset) return { program: preset.program, bank: preset.bank };
  const word = instrument.trim().toLowerCase().split(/\s+/)[0];
  const near = [...new Set([...instrumentNames, ...font.presets.filter(item => !item.percussion).map(item => item.name)])].filter(name => name.toLowerCase().includes(word)).slice(0, 8);
  throw new TenvideoError(`${label}: there is no instrument "${instrument}"${near.length ? ` (did you mean: ${near.join(', ')}?)` : ''}. \`instrumentNames\` lists the General MIDI names and soundfontPresets() what the soundfont has.`);
}
interface Note { start: number; end: number; key: number; velocity: number }
type Put = (builder: MIDIBuilder, track: number, channel: number) => void;
interface Timed { tick: number; order: number; put: Put }

// A score as MIDI. `soundfont` is only looked at for an instrument named as that soundfont names it.
export function compile(score: MidiScore, { soundfont }: { soundfont?: string } = {}): Compiled {
  const total = scoreBeats(score), totalTicks = Math.round(total * TICKS), perBar = score.beatsPerBar ?? 4;
  if (!(total > 0)) throw new TenvideoError('the score has no length: give it `bars` or `beats`, or a track with a pattern');
  const tempo = score.tempo?.length ? score.tempo : [[0, score.bpm ?? 120] as const];
  for (const [, bpm] of tempo) if (!(bpm >= 8 && bpm <= 500)) throw new TenvideoError(`a tempo of ${bpm} beats a minute is outside what MIDI can say (8 to 500)`);
  const first = [...tempo].sort((a, b) => a[0] - b[0])[0][1];
  const builder = new MIDIBuilder({ timeDivision: TICKS, initialTempo: first, format: 1, name: score.name ?? 'Untitled' });
  builder.addEvent(0, 0, 0x58 as never, [clamp(Math.round(perBar), 1, 255), 2, 24, 8]);
  follow(tempo, totalTicks, TICKS / 4, bpm => Math.round(bpm * 100) / 100, (tick, bpm) => { if (tick > 0) builder.setTempo(tick, bpm); });

  const random = rng(score.seed ?? 1), loose = clamp(score.humanize ?? 0);
  // (about 12 ms either way at most, whatever the tempo)
  const late = () => (loose ? ((random() - 0.5) * 2 * 0.012 * loose * first) / 60 : 0);
  const tracks: CompiledTrack[] = [];
  const used: { melodic: number; drums: boolean }[] = [];

  for (const [index, track] of score.tracks.entries()) {
    if (track.mute) continue;
    const label = `track ${index + 1}${track.name ? ` (${track.name})` : ''}`;
    const isDrums = track.percussion !== undefined && track.percussion !== false;
    const patch = resolvePatch(track, soundfont, label);
    if (!(patch.program >= 0 && patch.program <= 127) || !((patch.bank ?? 0) >= 0 && (patch.bank ?? 0) <= 127)) throw new TenvideoError(`${label}: a program and a bank are each 0 to 127`);
    // a channel of its own: 15 for instruments and one for drums (the tenth) on each port
    let port = used.findIndex(slot => (isDrums ? !slot.drums : slot.melodic < 15));
    if (port < 0) port = used.push({ melodic: 0, drums: false }) - 1;
    const slot = used[port];
    const channel = isDrums ? 9 : slot.melodic + (slot.melodic >= 9 ? 1 : 0);
    if (isDrums) slot.drums = true; else slot.melodic++;
    const name = track.name ?? (isDrums ? 'percussion' : typeof track.instrument === 'string' ? track.instrument : `track ${index + 1}`);
    tracks.push({ name, port, channel, percussion: isDrums, patch });

    const events: Timed[] = [];
    const at = (tick: number, order: number, put: Put) => events.push({ tick: Math.max(0, Math.round(tick)), order, put });
    const control = (controller: number, curve: Curve, encode: (value: number) => number) =>
      follow(curve, totalTicks, CURVE_STEP, encode, (tick, value) => at(tick, 1, (b, t, c) => b.controllerChange(tick, t, c, controller as never, value)));

    if (patch.bank !== undefined && !isDrums) at(0, 0, (b, t, c) => b.controllerChange(0, t, c, 0 as never, patch.bank!));
    at(0, 0.5, (b, t, c) => b.programChange(0, t, c, patch.program));
    control(7, track.volume ?? 0.8, seven);
    control(11, track.expression ?? 1, seven);
    control(10, track.pan ?? 0, value => Math.round(clamp((value + 1) / 2) * 127));
    control(91, track.reverb ?? 0.3, seven);
    control(93, track.chorus ?? 0, seven);
    if (track.modulation !== undefined) control(1, track.modulation, seven);
    for (const [controller, curve] of Object.entries(track.controllers ?? {})) control(Number(controller), curve, value => Math.round(clamp(value, 0, 127)));
    if (track.bend !== undefined) {
      const range = track.bendRange ?? 2;
      if (!(range > 0 && range <= 24)) throw new TenvideoError(`${label}: \`bendRange\` is 1 to 24 semitones`);
      at(0, 0.6, (b, t, c) => b.registeredParameter(0, t, c, 0, Math.round(range) << 7));
      follow(track.bend, totalTicks, CURVE_STEP, value => Math.round(clamp(8192 + (value / range) * 8192, 0, 16383)), (tick, value) => at(tick, 1, (b, t, c) => b.pitchWheel(tick, t, c, value)));
    }
    for (const [from, to] of track.sustain ?? []) {
      at(swung(score, from) * TICKS, 1, (b, t, c) => b.controllerChange(Math.round(swung(score, from) * TICKS), t, c, 64 as never, 127));
      at(swung(score, to) * TICKS, 1, (b, t, c) => b.controllerChange(Math.round(swung(score, to) * TICKS), t, c, 64 as never, 0));
    }

    // the notes: the pattern, again and again if it loops, each note a little off if the players are human
    const pattern = patternOf(track), notes: Note[] = [];
    const rounds = (track.loop ?? true) && pattern.length > 0 ? Math.ceil(total / pattern.length - 1e-9) : 1;
    for (let round = 0; round < rounds; round++) {
      for (const event of pattern.events) {
        const begins = round * pattern.length + event.at;
        if (begins >= total - 1e-9) continue;
        const keys = event.drum ? [SYNTH_DRUMS[event.drum]] : (event.notes ?? []).map(note => (isDrums ? note : note + (track.transpose ?? 0)));
        if (event.drum && !isDrums) throw new TenvideoError(`${label}: its pattern has drums in it (${event.drum}). Give the track \`percussion: true\`, or a kit.`);
        for (const key of keys) {
          if (!(key >= 0 && key <= 127)) throw new TenvideoError(`${label}: note ${key} is outside MIDI's 0 to 127 (C-1 to G9)`);
          const shift = late();
          const start = Math.max(0, swung(score, begins) + shift), end = Math.max(start, swung(score, begins + event.length) + shift);
          const velocity = clamp(event.velocity * (loose ? 1 + (random() - 0.5) * 0.24 * loose : 1), 1 / 127, 1);
          notes.push({ start: Math.round(start * TICKS), end: Math.max(Math.round(start * TICKS) + 1, Math.round(end * TICKS)), key: Math.round(key), velocity: Math.max(1, Math.round(velocity * 127)) });
        }
      }
    }
    // (MIDI has one of each key on a channel: a note still sounding when the same one is struck again ends there)
    notes.sort((a, b) => a.start - b.start);
    const sounding = new Map<number, Note>();
    for (const note of notes) {
      const before = sounding.get(note.key);
      if (before && before.end > note.start) before.end = note.start;
      sounding.set(note.key, note);
    }
    for (const note of notes) {
      if (note.end <= note.start) continue;
      at(note.start, 2, (b, t, c) => b.noteOn(note.start, t, c, note.key, note.velocity));
      at(note.end, -1, (b, t, c) => b.noteOff(note.end, t, c, note.key));
    }

    builder.addTrack(name, port);
    const number = tracks.length;
    events.sort((a, b) => a.tick - b.tick || a.order - b.order);
    for (const event of events) event.put(builder, number, channel);
  }
  if (!tracks.length) throw new TenvideoError('the score has no tracks that play');
  builder.flush();
  const beatSeconds = (beat: number) => builder.midiTicksToSeconds(Math.round(swung(score, beat) * TICKS));
  return { midi: builder, beats: total, seconds: beatSeconds(total), tracks, beatSeconds };
}
