// SoundFonts: files of recorded instruments (.sf2, or .sf3 with the recordings compressed).
// Only playing the music needs the recordings. The default instrument list ships with the module.
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { assetPath, defaultCacheDir, fetchAsset, TenvideoError } from '@tensorworks-net/tenvideo';
import { SoundBankLoader, SpessaLog, type BasicSoundBank } from 'spessasynth_core';

// MuseScore General (MIT), pinned to the assets-v1 release. See soundfonts/MuseScore_General_License.md.
const url = 'https://github.com/tensorworks-net/tenvideo/releases/download/assets-v1/MuseScore_General.sf3';
const museScore = { sha256: '5b85b6c2c61d10b2b91cddd41efcce7b25cd31c8271d511c73afafbef20b6fa3', cacheDir: defaultCacheDir() };
// Kept for callers that use this path to switch back to the default. It exists after ensureSoundfont().
export const bundledSoundfont = assetPath(url, museScore);

// (The player talks on the console. Two things it says are not news here: that it made room for more voices, which
// it is told to do, and that a piece is short. Anything else it warns of is passed on.)
const warn = SpessaLog.logFunctions.warn;
SpessaLog.logFunctions.warn = (...parts: unknown[]) => { if (!/Allocating \d+ new voices|Very short song/.test(String(parts[0]))) warn(...parts); };

let chosen = bundledSoundfont;
export interface MidiSettings {
  soundfont?: string;      // the file every piece of music uses unless it names its own. Default: MuseScore General
}
export function configureMidi({ soundfont }: MidiSettings): void {
  if (soundfont !== undefined) chosen = resolve(soundfont);
}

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

// The WAV cache can identify the default samples even on a machine that has only the WAV.
export const soundfontId = (file: string = chosen): string =>
  resolve(file) === bundledSoundfont ? museScore.sha256 : loadSoundfont(file).id;

function fileId(path: string): string | undefined {
  const stat = statSync(path, { throwIfNoEntry: false });
  return stat && `${path}:${stat.size}:${stat.mtimeMs}`;
}

// For preparing a machine ahead of time, or before calling the synchronous loadSoundfont().
export async function ensureSoundfont(file: string = chosen): Promise<string> {
  const path = resolve(file);
  if (path !== bundledSoundfont) {
    if (!fileId(path)) throw new TenvideoError(`there is no soundfont at ${path}`);
    return path;
  }
  const known = loaded.get(path);
  if (known && known.id === fileId(path)) return path;
  try { return await fetchAsset(url, museScore); }
  catch (error) {
    throw new TenvideoError(`${(error as Error).message} Run await ensureSoundfont() while online or use configureMidi({ soundfont: 'path.sf2' }).`, { cause: error });
  }
}

// Reads a soundfont (once: it is kept for the next piece that uses it)
export function loadSoundfont(file: string = chosen): Soundfont {
  const path = resolve(file), id = fileId(path);
  if (!id) {
    if (path === bundledSoundfont) throw new TenvideoError('MuseScore General is not cached. Call await ensureSoundfont() before loadSoundfont().');
    throw new TenvideoError(`there is no soundfont at ${path}`);
  }
  const known = loaded.get(path);
  if (known?.id === id) return known;
  const bytes = readFileSync(path);
  if (path === bundledSoundfont && createHash('sha256').update(bytes).digest('hex') !== museScore.sha256) {
    throw new TenvideoError('The cached MuseScore General file is damaged. Call await ensureSoundfont() to download it again.');
  }
  let bank: BasicSoundBank;
  try {
    bank = SoundBankLoader.fromArrayBuffer(bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? (bytes.buffer as ArrayBuffer) : (bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer));
  } catch (error) {
    throw new TenvideoError(`${path} could not be read as a soundfont (.sf2, .sf3 or .dls): ${(error as Error).message}`);
  }
  const presets = bank.presets
    .map(preset => ({ name: preset.name, program: preset.program, bank: preset.bankMSB, percussion: preset.isGMGSDrum }))
    .sort((a, b) => Number(a.percussion) - Number(b.percussion) || a.bank - b.bank || a.program - b.program);
  const font: Soundfont = { path, id, bank, ...catalog(presets) };
  loaded.set(path, font);
  return font;
}

function catalog(presets: Preset[]): Pick<Soundfont, 'presets' | 'find'> {
  const byName = new Map(presets.filter(preset => !preset.percussion).map(preset => [plain(preset.name), preset]));
  return { presets, find: name => byName.get(plain(name)) };
}

let defaults: ReturnType<typeof catalog> | undefined;
export function soundfontCatalog(file: string = chosen): ReturnType<typeof catalog> {
  if (resolve(file) !== bundledSoundfont) return loadSoundfont(file);
  return defaults ??= catalog(JSON.parse(readFileSync(new URL('../soundfonts/MuseScore_General.json', import.meta.url), 'utf8')));
}

// What a soundfont has: every instrument and drum kit in it
export const soundfontPresets = (file?: string): Preset[] => soundfontCatalog(file).presets;
