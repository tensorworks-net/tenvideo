// A patch is an instrument, as data: what makes its sound, how that is shaped, and how it moves. Every field has a
// default, so { oscillators: [{ wave: 'saw' }] } is already an instrument. Patches are plain objects on purpose:
// they can be spread and overridden ({ ...instruments.pad, filter: { cutoff: 400 } }), and a song's sound is a
// function of nothing but its data, so it can be cached.
import type { Envelope, FilterType } from './dsp.ts';
import type { Fx } from './effects.ts';

export type Wave = 'sine' | 'triangle' | 'saw' | 'square' | 'pulse' | 'noise' | 'pink';

export interface Oscillator {
  wave: Wave;
  level?: number;        // Default 1
  ratio?: number;        // its frequency as a multiple of the note's: 2 is an octave up, 0.5 one down. Default 1
  detune?: number;       // cents (hundredths of a semitone)
  width?: number;        // of a pulse wave, 0 to 1. Default 0.5 (a square)
  unison?: number;       // how many copies sound at once, a little out of tune with each other. Default 1
  spread?: number;       // cents between the lowest and highest copy. Default 20
  stereo?: number;       // 0 to 1: how far apart the copies sit, left to right. Default 0
  decay?: number;        // seconds for this oscillator alone to die away (a mallet's click, a tine's ring)
  // Frequency modulation: the oscillator (a sine is usual) is bent by another sine at `ratio` times its frequency.
  // `index` is how hard, which is how bright; it falls to `index × sustain` over `decay` seconds, so the sound
  // mellows as it rings (bells, electric pianos, plucked basses).
  fm?: { ratio: number; index: number; decay?: number; sustain?: number };
}

export interface PatchFilter {
  type?: FilterType;     // Default 'lowpass'
  cutoff: number;        // hertz
  resonance?: number;    // 0 to 1: a peak at the cutoff. Default 0
  // moves the cutoff over the note: up `amount` octaves at the envelope's peak (its shape defaults to the patch's)
  envelope?: Partial<Envelope> & { amount: number };
  keyTrack?: number;     // 0 to 1: how far the cutoff follows the note's pitch (1 keeps high notes as bright as low). Default 0
  velocity?: number;     // octaves the cutoff rises for a note played as hard as can be. Default 0
  lfo?: { rate: number; depth: number };   // a slow wobble: hertz, and octaves either way
}

export interface Patch {
  name?: string;
  oscillators?: Oscillator[];
  // A plucked string (Karplus–Strong), instead of or beside the oscillators
  string?: {
    decay?: number;        // seconds it rings. Default 3
    brightness?: number;   // 0 to 1: how sharp the pluck is. Default 0.5
    pick?: number;         // 0 to 0.5: where along the string it is plucked (near the end is thinner). Default 0.2
    level?: number;        // Default 1
  };
  envelope?: Partial<Envelope>;                                // its loudness over a note. Default: quick on, held, quick off
  filter?: PatchFilter;
  vibrato?: { rate?: number; depth: number; delay?: number };  // depth in cents; it begins `delay` seconds into the note
  tremolo?: { rate: number; depth: number };                   // depth 0 to 1
  pitchEnvelope?: { amount: number; decay: number };           // starts `amount` semitones off the note and settles onto it
  drive?: number;                                              // above 1, the sound is pushed into soft distortion
  volume?: number;                                             // Default 1
  octave?: number;                                             // everything played on it is moved this many octaves
  effects?: Fx[];                                              // effects that are part of the instrument (an organ's chorus)
}
