// The instruments that come with the synth. Each is a Patch, so any of them is a starting point:
//   { ...instruments.pad, filter: { ...instruments.pad.filter, cutoff: 600 } }
// They are synthesized, so the names say what each is like, not what was recorded.
import { chorus } from './effects.ts';
import type { Patch } from './patch.ts';

const patches = {
  // ---- keys and mallets ----
  piano: {
    oscillators: [
      { wave: 'sine', level: 0.8, fm: { ratio: 1, index: 2.2, decay: 0.35, sustain: 0.15 } },
      { wave: 'sine', ratio: 2, level: 0.18, decay: 0.8, fm: { ratio: 1, index: 1.2, decay: 0.15, sustain: 0.1 } },
      { wave: 'triangle', detune: 4, level: 0.25 }
    ],
    envelope: { attack: 0.002, decay: 2.8, sustain: 0, release: 0.35 },
    filter: { cutoff: 3600, keyTrack: 0.5, velocity: 1.2 }
  },
  electricPiano: {
    oscillators: [
      { wave: 'sine', fm: { ratio: 1, index: 1.1, decay: 0.6, sustain: 0.3 } },
      { wave: 'sine', level: 0.45, decay: 0.25, fm: { ratio: 14, index: 0.9, decay: 0.08, sustain: 0 } }
    ],
    envelope: { attack: 0.002, decay: 2.4, sustain: 0.08, release: 0.3 },
    tremolo: { rate: 4.5, depth: 0.15 },
    effects: [chorus({ mix: 0.3 })]
  },
  organ: {
    oscillators: [
      { wave: 'sine', ratio: 0.5, level: 0.6 }, { wave: 'sine', level: 1 }, { wave: 'sine', ratio: 1.5, level: 0.45 },
      { wave: 'sine', ratio: 2, level: 0.5 }, { wave: 'sine', ratio: 3, level: 0.22 }, { wave: 'sine', ratio: 4, level: 0.18 }
    ],
    envelope: { attack: 0.008, decay: 0.05, sustain: 1, release: 0.06 },
    vibrato: { rate: 6, depth: 5 },
    volume: 0.6,
    effects: [chorus({ rate: 1.6, mix: 0.4 })]
  },
  bell: {
    oscillators: [
      { wave: 'sine', fm: { ratio: 3.5, index: 3, decay: 1.2, sustain: 0.1 } },
      { wave: 'sine', ratio: 2.76, level: 0.25, decay: 1 }
    ],
    envelope: { attack: 0.001, decay: 4, sustain: 0, release: 1.5 },
    volume: 0.7
  },
  musicBox: {
    oscillators: [{ wave: 'sine' }, { wave: 'sine', ratio: 4.07, level: 0.3, decay: 0.25 }, { wave: 'sine', ratio: 9.2, level: 0.08, decay: 0.04 }],
    envelope: { attack: 0.001, decay: 1.6, sustain: 0, release: 0.6 }
  },
  marimba: {
    oscillators: [{ wave: 'sine' }, { wave: 'sine', ratio: 4, level: 0.35, decay: 0.06 }, { wave: 'sine', ratio: 10, level: 0.1, decay: 0.015 }],
    envelope: { attack: 0.001, decay: 0.55, sustain: 0, release: 0.2 },
    volume: 1.4
  },
  vibraphone: {
    oscillators: [{ wave: 'sine' }, { wave: 'sine', ratio: 4, level: 0.25, decay: 0.4 }],
    envelope: { attack: 0.002, decay: 3.2, sustain: 0, release: 0.8 },
    tremolo: { rate: 5, depth: 0.35 }
  },
  kalimba: {
    oscillators: [{ wave: 'sine' }, { wave: 'sine', ratio: 5.4, level: 0.2, decay: 0.05 }, { wave: 'triangle', ratio: 2, level: 0.08, decay: 0.3 }],
    envelope: { attack: 0.001, decay: 0.9, sustain: 0, release: 0.3 }
  },

  // ---- strings and pads ----
  strings: {
    oscillators: [
      { wave: 'saw', unison: 5, spread: 22, stereo: 0.8 },
      { wave: 'saw', ratio: 2, level: 0.25, unison: 3, spread: 14, stereo: 0.6 }
    ],
    envelope: { attack: 0.25, decay: 0.3, sustain: 0.85, release: 0.5 },
    filter: { cutoff: 2600, resonance: 0.1, keyTrack: 0.3 },
    vibrato: { rate: 5.2, depth: 6, delay: 0.35 },
    volume: 0.7
  },
  pad: {
    oscillators: [{ wave: 'saw', unison: 4, spread: 18, stereo: 1 }, { wave: 'triangle', ratio: 0.5, level: 0.5 }],
    envelope: { attack: 0.6, decay: 0.5, sustain: 0.8, release: 1.2 },
    filter: { cutoff: 1100, resonance: 0.15, envelope: { attack: 1.2, decay: 2, sustain: 0.5, amount: 1.5 }, lfo: { rate: 0.15, depth: 0.25 } },
    volume: 0.8
  },
  glassPad: {
    oscillators: [
      { wave: 'sine', unison: 2, spread: 8, stereo: 1, fm: { ratio: 2, index: 1.2, decay: 2, sustain: 0.4 } },
      { wave: 'sine', ratio: 3, level: 0.15 }
    ],
    envelope: { attack: 0.4, decay: 1, sustain: 0.7, release: 1.5 },
    effects: [chorus()]
  },
  sweepPad: {
    oscillators: [{ wave: 'pulse', width: 0.3, unison: 3, spread: 15, stereo: 0.8 }],
    envelope: { attack: 1, decay: 1, sustain: 0.8, release: 2 },
    filter: { cutoff: 450, resonance: 0.3, envelope: { attack: 2.5, decay: 3, sustain: 0.3, amount: 3 } },
    volume: 0.5
  },

  // ---- plucked ----
  guitar: {
    string: { decay: 3, brightness: 0.55, pick: 0.18 },
    envelope: { attack: 0.001, decay: 0.1, sustain: 1, release: 0.25 }
  },
  harp: {
    string: { decay: 4.5, brightness: 0.35, pick: 0.4 },
    envelope: { attack: 0.001, decay: 0.1, sustain: 1, release: 0.9 }
  },
  bassGuitar: {
    string: { decay: 2.5, brightness: 0.4, pick: 0.12 },
    oscillators: [{ wave: 'sine', level: 0.35, decay: 0.6 }],
    envelope: { attack: 0.001, decay: 0.1, sustain: 1, release: 0.15 },
    filter: { cutoff: 1800, keyTrack: 0.3 }
  },
  pluck: {
    oscillators: [{ wave: 'saw' }, { wave: 'square', detune: 7, level: 0.5 }],
    envelope: { attack: 0.002, decay: 0.35, sustain: 0, release: 0.25 },
    filter: { cutoff: 600, resonance: 0.25, keyTrack: 0.5, envelope: { attack: 0, decay: 0.18, sustain: 0, amount: 3.5 } }
  },

  // ---- bass ----
  bass: {
    oscillators: [{ wave: 'saw' }, { wave: 'sine', ratio: 0.5, level: 0.8 }],
    envelope: { attack: 0.004, decay: 0.25, sustain: 0.6, release: 0.12 },
    filter: { cutoff: 380, resonance: 0.2, envelope: { decay: 0.2, sustain: 0.2, amount: 2.2 } },
    volume: 0.8
  },
  subBass: {
    oscillators: [{ wave: 'sine' }, { wave: 'triangle', level: 0.15 }],
    envelope: { attack: 0.008, decay: 0.1, sustain: 1, release: 0.12 },
    drive: 1.3,
    volume: 0.65
  },
  acidBass: {
    oscillators: [{ wave: 'saw' }],
    envelope: { attack: 0.003, decay: 0.2, sustain: 0.5, release: 0.08 },
    filter: { cutoff: 300, resonance: 0.78, envelope: { attack: 0, decay: 0.16, sustain: 0, amount: 4 } },
    drive: 2,
    volume: 0.7
  },
  fmBass: {
    oscillators: [{ wave: 'sine', fm: { ratio: 1, index: 3.2, decay: 0.12, sustain: 0.2 } }, { wave: 'sine', ratio: 0.5, level: 0.5 }],
    envelope: { attack: 0.002, decay: 0.3, sustain: 0.5, release: 0.1 }
  },
  reese: {
    oscillators: [{ wave: 'saw', unison: 2, spread: 30, stereo: 0.3 }, { wave: 'saw', ratio: 0.5, level: 0.5 }],
    envelope: { attack: 0.01, decay: 0.2, sustain: 0.9, release: 0.15 },
    filter: { cutoff: 700, resonance: 0.2 },
    volume: 0.7
  },

  // ---- leads and winds ----
  lead: {
    oscillators: [{ wave: 'saw', unison: 2, spread: 12, stereo: 0.4 }, { wave: 'square', ratio: 0.5, level: 0.3 }],
    envelope: { attack: 0.01, decay: 0.2, sustain: 0.75, release: 0.18 },
    filter: { cutoff: 2400, resonance: 0.25, envelope: { decay: 0.3, sustain: 0.4, amount: 1.5 } },
    vibrato: { rate: 5.5, depth: 12, delay: 0.25 },
    volume: 0.8
  },
  squareLead: {
    oscillators: [{ wave: 'square' }, { wave: 'pulse', width: 0.3, detune: 6, level: 0.4 }],
    envelope: { attack: 0.006, decay: 0.15, sustain: 0.7, release: 0.12 },
    filter: { cutoff: 3200, keyTrack: 0.4 },
    vibrato: { rate: 5.5, depth: 10, delay: 0.3 },
    volume: 0.65
  },
  supersaw: {
    oscillators: [{ wave: 'saw', unison: 7, spread: 38, stereo: 1 }],
    envelope: { attack: 0.01, decay: 0.3, sustain: 0.8, release: 0.3 },
    filter: { cutoff: 5200, keyTrack: 0.3 },
    volume: 0.8
  },
  brass: {
    oscillators: [{ wave: 'saw', unison: 2, spread: 9, stereo: 0.3 }],
    envelope: { attack: 0.05, decay: 0.2, sustain: 0.8, release: 0.15 },
    filter: { cutoff: 700, resonance: 0.15, keyTrack: 0.4, envelope: { attack: 0.07, decay: 0.3, sustain: 0.6, amount: 2.4 } },
    vibrato: { rate: 5, depth: 8, delay: 0.4 }
  },
  flute: {
    oscillators: [{ wave: 'triangle', level: 0.8 }, { wave: 'sine', ratio: 2, level: 0.15 }, { wave: 'pink', level: 0.12 }],
    envelope: { attack: 0.06, decay: 0.15, sustain: 0.85, release: 0.15 },
    filter: { cutoff: 2800, keyTrack: 1 },
    vibrato: { rate: 4.8, depth: 9, delay: 0.3 }
  },
  whistle: {
    oscillators: [{ wave: 'sine' }, { wave: 'noise', level: 0.02 }],
    envelope: { attack: 0.04, decay: 0.1, sustain: 0.9, release: 0.12 },
    vibrato: { rate: 5, depth: 14, delay: 0.15 },
    volume: 0.7
  },

  // ---- old game consoles ----
  chip: {
    oscillators: [{ wave: 'pulse', width: 0.25 }],
    envelope: { attack: 0.001, decay: 0.05, sustain: 0.7, release: 0.04 },
    volume: 0.5
  },
  chipBass: {
    oscillators: [{ wave: 'triangle' }],
    envelope: { attack: 0.001, decay: 0.05, sustain: 0.9, release: 0.03 },
    volume: 0.9
  }
} satisfies Record<string, Patch>;

export type InstrumentName = keyof typeof patches;
export const instruments: Record<InstrumentName, Patch> = patches;
export const instrumentNames = Object.keys(patches) as InstrumentName[];
