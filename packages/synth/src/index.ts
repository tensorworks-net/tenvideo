// @tensorworks-net/tenvideo-synth: music and sound effects, synthesized, as Tenvideo layers.
//
//   import { chords, drums, melody, sfx, song } from '@tensorworks-net/tenvideo-synth';
//
//   const music = song({
//     bpm: 96,
//     tracks: [
//       { instrument: 'pad', play: chords('Cmaj7 Am7 Fmaj7 G7') },
//       { instrument: 'marimba', play: melody('E5 G5 C6:2 ~ B5 G5 E5:2', { step: 0.5 }) },
//       { play: drums({ kick: 'x...x...', snare: '....x...', hat: 'x.x.x.x.' }) }
//     ]
//   }, { loop: true, fadeOut: 2 });
//
//   layers: [film, layer(music, { volume: 0.6 }), layer(sfx.whoosh(), { start: 2.4 })]
export { cues, scoreKey, song, sound, type Cue, type OneShotOptions, type SoundOptions, type SynthSource } from './source.ts';
export { beatTime, patchOf, renderScore, scoreBeats, type RenderOptions, type Rendered, type Score, type Track } from './score.ts';
export { arpeggio, bass, chords, drums, join, melody, repeat, rest, stack, transpose, type ArpeggioOptions, type BassOptions, type ChordOptions, type NoteEvent, type Pattern, type PlayOptions } from './pattern.ts';
export { chord, frequency, midi, noteName, parseKey, scale, scales, type NoteLike } from './theory.ts';
export { instrumentNames, instruments, type InstrumentName } from './instruments.ts';
export type { Oscillator, Patch, PatchFilter, Wave } from './patch.ts';
export type { Envelope, FilterType } from './dsp.ts';
export { drumNames, type DrumName, type DrumOptions, type Kit } from './drums.ts';
export { applyEffect, bitcrush, chorus, compressor, delay, distortion, effectTail, filter, highCut, limit, lowCut, pump, reverb, tremolo, type Fx } from './effects.ts';
export { sfx, type SfxOptions } from './sfx.ts';
export { generate, styles, type GenerateOptions, type Style } from './generate.ts';
export { encodeWav, wavSeconds, writeWav } from './wav.ts';
