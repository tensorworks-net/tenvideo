// SoundFonts: files of recorded instruments (.sf2, or .sf3 with the recordings compressed). One comes with the
// module; any other can be named instead, for one piece of music or for all of them.
import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TenvideoError } from '@tensorworks-net/tenvideo';
import { SoundBankLoader, SpessaLog, type BasicSoundBank } from 'spessasynth_core';

// MuseScore General (MIT): a General MIDI set with an orchestra's sections. See soundfonts/MuseScore_General_License.md
export const bundledSoundfont = fileURLToPath(new URL('../soundfonts/MuseScore_General.sf3', import.meta.url));

// (The player talks on the console. Two things it says are not news here: that it made room for more voices, which
// it is told to do, and that a piece is short. Anything else it warns of is passed on.)
const warn = SpessaLog.logFunctions.warn;
SpessaLog.logFunctions.warn = (...parts: unknown[]) => { if (!/Allocating \d+ new voices|Very short song/.test(String(parts[0]))) warn(...parts); };

let chosen = bundledSoundfont;
export interface MidiSettings {
  soundfont?: string;      // the file every piece of music uses unless it names its own. Default: the one included
}
export function configureMidi({ soundfont }: MidiSettings): void {
  if (soundfont !== undefined) chosen = resolve(soundfont);
}
export const defaultSoundfont = (): string => chosen;

export interface Preset {
  name: string;            // as the soundfont calls it
  program: number;
  bank: number;
  percussion: boolean;     // a drum kit: chosen with a track's `percussion`
}

export interface Soundfont {
  path: string;
  id: string;              // changes when the file does
  bank: BasicSoundBank;
  presets: Preset[];
  find(name: string): Preset | undefined;    // an instrument by the soundfont's own name for it, whatever the case
}

const plain = (name: string) => name.trim().toLowerCase().replace(/[\s_-]+/g, ' ');
const loaded = new Map<string, Soundfont>();

// Reads a soundfont (once: it is kept for the next piece that uses it)
export function loadSoundfont(file: string = chosen): Soundfont {
  const path = resolve(file);
  let stat;
  try { stat = statSync(path); } catch { throw new TenvideoError(`there is no soundfont at ${path}`); }
  const id = `${path}:${stat.size}:${Math.round(stat.mtimeMs)}`;
  const known = loaded.get(path);
  if (known?.id === id) return known;
  const bytes = readFileSync(path);
  let bank: BasicSoundBank;
  try {
    bank = SoundBankLoader.fromArrayBuffer(bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? (bytes.buffer as ArrayBuffer) : (bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer));
  } catch (error) {
    throw new TenvideoError(`${path} could not be read as a soundfont (.sf2, .sf3 or .dls): ${(error as Error).message}`);
  }
  const presets = bank.presets
    .map(preset => ({ name: preset.name, program: preset.program, bank: preset.bankMSB, percussion: preset.isGMGSDrum }))
    .sort((a, b) => Number(a.percussion) - Number(b.percussion) || a.bank - b.bank || a.program - b.program);
  const byName = new Map(presets.filter(preset => !preset.percussion).map(preset => [plain(preset.name), preset]));
  const font: Soundfont = { path, id, bank, presets, find: name => byName.get(plain(name)) };
  loaded.set(path, font);
  return font;
}

// What a soundfont has: every instrument and drum kit in it
export const soundfontPresets = (file?: string): Preset[] => loadSoundfont(file).presets;
