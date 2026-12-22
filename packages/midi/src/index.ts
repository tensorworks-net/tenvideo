// @tensorworks-net/tenvideo-midi: music composed as MIDI and played by a soundfont's recorded instruments, as Tenvideo layers.
//
//   import { chords, melody, midiSong, percussionHits } from '@tensorworks-net/tenvideo-midi';
//
//   const music = midiSong({
//     bpm: 96,
//     tracks: [
//       { instrument: 'cellos', play: chords('Dm Bb F C', { octave: 2 }) },
//       { instrument: 'french horn', play: melody('D4:2 F4 A4 | G4:3 F4', { step: 1 }), expression: [[0, 0.5], [8, 1]] },
//       { percussion: 'orchestra', play: percussionHits({ 'concert bass drum': 'x.......', cymbals: '........x.......' }) }
//     ]
//   }, { fadeOut: 2 });
//
//   layers: [film, layer(music, { volume: 0.8 })]
//   music.save('theme.mid');          // the same music as a MIDI file
export { midiFile, midiSong, notesOf, readMidi, type MidiSoundOptions, type MidiSource, type PlayedNote } from './source.ts';
export { compile, scoreBeats, TICKS, type Compiled, type CompiledTrack, type Curve, type MidiScore, type MidiTrack } from './score.ts';
export { renderMidi, type MidiRenderOptions, type RenderedMidi } from './render.ts';
export { bundledSoundfont, configureMidi, ensureSoundfont, loadSoundfont, soundfontPresets, type MidiSettings, type Preset, type Soundfont } from './soundfont.ts';
export {
  generalMidi, instrumentNames, instruments, kitNames, kits, percussion, percussionNames,
  type GeneralMidiName, type InstrumentName, type KitName, type Patch, type PercussionName
} from './instruments.ts';
export { percussionHits, roll, type HitOptions, type RollOptions } from './patterns.ts';
export { pianoRoll, type PianoRollOptions } from './roll.ts';
export { trackLevels, type TrackLevel } from './mix.ts';
// The notation is @tensorworks-net/tenvideo-synth's: a pattern written for one plays on the other.
export {
  arpeggio, bass, chord, chords, drums, join, melody, midi as noteNumber, noteName, repeat, rest, scale, stack, transpose,
  type ArpeggioOptions, type BassOptions, type ChordOptions, type NoteEvent, type NoteLike, type Pattern, type PlayOptions
} from '@tensorworks-net/tenvideo-synth';
