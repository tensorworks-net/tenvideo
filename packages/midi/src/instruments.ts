// Names for what MIDI knows by number: the 128 General MIDI instruments, the percussion sounds of a drum channel
// and the drum kits. A soundfont's own names work too (see soundfont.ts): these are the ones every General MIDI
// soundfont has.
import type { DrumName } from '@tensorworks-net/tenvideo-synth';

// An instrument in a soundfont: its program (0 to 127) and, for the variations a font has beyond General MIDI, a bank
export interface Patch { program: number; bank?: number }

export const generalMidi = [
  'acoustic grand piano', 'bright acoustic piano', 'electric grand piano', 'honky-tonk piano', 'electric piano 1', 'electric piano 2', 'harpsichord', 'clavinet',
  'celesta', 'glockenspiel', 'music box', 'vibraphone', 'marimba', 'xylophone', 'tubular bells', 'dulcimer',
  'drawbar organ', 'percussive organ', 'rock organ', 'church organ', 'reed organ', 'accordion', 'harmonica', 'tango accordion',
  'nylon guitar', 'steel guitar', 'jazz guitar', 'clean guitar', 'muted guitar', 'overdriven guitar', 'distortion guitar', 'guitar harmonics',
  'acoustic bass', 'finger bass', 'pick bass', 'fretless bass', 'slap bass 1', 'slap bass 2', 'synth bass 1', 'synth bass 2',
  'violin', 'viola', 'cello', 'contrabass', 'tremolo strings', 'pizzicato strings', 'orchestral harp', 'timpani',
  'string ensemble 1', 'string ensemble 2', 'synth strings 1', 'synth strings 2', 'choir aahs', 'voice oohs', 'synth voice', 'orchestra hit',
  'trumpet', 'trombone', 'tuba', 'muted trumpet', 'french horn', 'brass section', 'synth brass 1', 'synth brass 2',
  'soprano sax', 'alto sax', 'tenor sax', 'baritone sax', 'oboe', 'english horn', 'bassoon', 'clarinet',
  'piccolo', 'flute', 'recorder', 'pan flute', 'blown bottle', 'shakuhachi', 'whistle', 'ocarina',
  'square lead', 'sawtooth lead', 'calliope lead', 'chiff lead', 'charang lead', 'voice lead', 'fifths lead', 'bass and lead',
  'new age pad', 'warm pad', 'polysynth pad', 'choir pad', 'bowed pad', 'metallic pad', 'halo pad', 'sweep pad',
  'rain', 'soundtrack', 'crystal', 'atmosphere', 'brightness', 'goblins', 'echoes', 'sci-fi',
  'sitar', 'banjo', 'shamisen', 'koto', 'kalimba', 'bagpipe', 'fiddle', 'shanai',
  'tinkle bell', 'agogo', 'steel drums', 'woodblock', 'taiko drum', 'melodic tom', 'synth drum', 'reverse cymbal',
  'guitar fret noise', 'breath noise', 'seashore', 'bird tweet', 'telephone ring', 'helicopter', 'applause', 'gunshot'
] as const;
export type GeneralMidiName = (typeof generalMidi)[number];

// Shorter names for the same, and the sections of the soundfont that comes with the module (those with a bank: in
// another soundfont they fall back to the General MIDI instrument with the same program)
const ALIASES = {
  piano: { program: 0 }, 'electric piano': { program: 4 }, bells: { program: 14 }, organ: { program: 19 }, guitar: { program: 24 }, bass: { program: 33 },
  harp: { program: 46 }, strings: { program: 48 }, 'slow strings': { program: 49 }, pizzicato: { program: 45 }, tremolo: { program: 44 },
  choir: { program: 52 }, voices: { program: 53 }, horns: { program: 60 }, 'french horns': { program: 60 }, brass: { program: 61 }, taiko: { program: 116 },
  violins: { program: 48, bank: 20 }, 'slow violins': { program: 49, bank: 20 }, 'tremolo violins': { program: 44, bank: 20 }, 'pizzicato violins': { program: 45, bank: 20 },
  'second violins': { program: 48, bank: 25 }, 'slow second violins': { program: 49, bank: 25 }, 'tremolo second violins': { program: 44, bank: 25 }, 'pizzicato second violins': { program: 45, bank: 25 },
  violas: { program: 48, bank: 30 }, 'slow violas': { program: 49, bank: 30 }, 'tremolo violas': { program: 44, bank: 30 }, 'pizzicato violas': { program: 45, bank: 30 },
  cellos: { program: 48, bank: 40 }, 'slow cellos': { program: 49, bank: 40 }, 'tremolo cellos': { program: 44, bank: 40 }, 'pizzicato cellos': { program: 45, bank: 40 },
  basses: { program: 48, bank: 50 }, 'slow basses': { program: 49, bank: 50 }, 'tremolo basses': { program: 44, bank: 50 }, 'pizzicato basses': { program: 45, bank: 50 },
  'church bell': { program: 14, bank: 8 }, 'orchestral pad': { program: 48, bank: 8 }, 'concert bass drum': { program: 116, bank: 8 }, castanets: { program: 115, bank: 8 }
} satisfies Record<string, Patch>;
export type InstrumentName = GeneralMidiName | keyof typeof ALIASES;

const plain = (name: string) => name.trim().toLowerCase().replace(/[\s_-]+/g, ' ');

// Every name above with what it selects
export const instruments: Readonly<Record<string, Patch>> = Object.freeze({
  ...Object.fromEntries(generalMidi.map((name, program) => [name, { program }])),
  ...ALIASES
});
// (looked up without minding case, or whether a name is written with spaces, hyphens or underscores)
const INSTRUMENT_BY = new Map(Object.entries(instruments).map(([name, patch]) => [plain(name), patch]));
export const instrumentNames = Object.keys(instruments) as InstrumentName[];
export const patchOf = (name: string): Patch | undefined => INSTRUMENT_BY.get(plain(name));

// ---- percussion: on a drum channel a note's number is which drum it hits ----
const PERCUSSION = {
  'acoustic bass drum': 35, 'bass drum': 36, 'side stick': 37, snare: 38, clap: 39, 'electric snare': 40, 'low floor tom': 41, 'closed hi-hat': 42,
  'high floor tom': 43, 'pedal hi-hat': 44, 'low tom': 45, 'open hi-hat': 46, 'low-mid tom': 47, 'hi-mid tom': 48, crash: 49, 'high tom': 50,
  ride: 51, china: 52, 'ride bell': 53, tambourine: 54, splash: 55, cowbell: 56, 'crash 2': 57, vibraslap: 58,
  'ride 2': 59, 'high bongo': 60, 'low bongo': 61, 'mute high conga': 62, 'open high conga': 63, 'low conga': 64, 'high timbale': 65, 'low timbale': 66,
  'high agogo': 67, 'low agogo': 68, cabasa: 69, maracas: 70, 'short whistle': 71, 'long whistle': 72, 'short guiro': 73, 'long guiro': 74,
  claves: 75, 'high woodblock': 76, 'low woodblock': 77, 'mute cuica': 78, 'open cuica': 79, 'mute triangle': 80, triangle: 81,
  // shorter
  kick: 36, 'hi-hat': 42, hat: 42, 'open hat': 46, rim: 37, shaker: 82,
  // What the same keys are in an orchestral kit (percussion: 'orchestra'), by their own names. The kit also has
  // timpani on keys 41 to 53 (F2 to F3): for those, the 'timpani' instrument on a track of its own is simpler.
  'concert bass drum': 36, 'concert snare': 38, cymbals: 57, 'cymbals 2': 59, 'sleigh bells': 83, 'bell tree': 84, castanets: 85, 'short taiko': 86, 'long taiko': 87
} satisfies Record<string, number>;
export type PercussionName = keyof typeof PERCUSSION;
export const percussionNames = Object.keys(PERCUSSION) as PercussionName[];
export const percussion: Readonly<Record<string, number>> = Object.freeze({ ...PERCUSSION });
const PERCUSSION_BY = new Map(Object.entries(PERCUSSION).map(([name, key]) => [plain(name), key]));
export const percussionKey = (name: string): number | undefined => PERCUSSION_BY.get(plain(name));

// the drums of @tensorworks-net/tenvideo-synth's drums() patterns, as General MIDI keys: the same pattern plays on either
export const SYNTH_DRUMS: Record<DrumName, number> = {
  kick: 36, snare: 38, hat: 42, openHat: 46, clap: 39, rim: 37, tomLow: 45, tomMid: 47, tomHigh: 50, crash: 49, ride: 51, shaker: 82, cowbell: 56, clave: 75
};

// Drum kits, as the program of a drum channel (the General MIDI / GS numbering most soundfonts follow)
const KITS = { standard: 0, room: 8, power: 16, electronic: 24, 'tr-808': 25, jazz: 32, brush: 40, orchestra: 48 } satisfies Record<string, number>;
export type KitName = keyof typeof KITS;
export const kits: Readonly<Record<string, number>> = Object.freeze({ ...KITS });
export const kitNames = Object.keys(KITS) as KitName[];
