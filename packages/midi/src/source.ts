// Music as Tenvideo sources: layers with nothing to see. A score (or a .mid file) is played by the soundfont
// once, when the render prepares, into a WAV in the cache folder named by a hash of everything that went into it;
// the same music is never rendered twice.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { audioClip, TenvideoError, type AudioClip, type PrepareContext, type Source } from '@tensorworks-net/tenvideo';
import { wavSeconds, writeWav } from '@tensorworks-net/tenvideo-synth';
import { BasicMIDI } from 'spessasynth_core';
import { renderMidi, type MidiRenderOptions, type RenderedMidi } from './render.ts';
import { compile, type CompiledTrack, type MidiScore } from './score.ts';
import { loadSoundfont } from './soundfont.ts';

// (bumped whenever rendering changes what the same MIDI sounds like, so old files in the cache are not used)
const ENGINE = 1;
const PLAYER = 'spessasynth_core@4.4.16';

export interface MidiSoundOptions extends MidiRenderOptions {
  name?: string;
  volume?: number;        // how loud it is in the film's mix. Default 1
  fadeIn?: number;        // seconds, at the start of what is heard
  fadeOut?: number;       // …and at its end, wherever its layer or composition ends it
}

// A note as it is played: for drawing music, or timing things to it
export interface PlayedNote {
  track: number;          // which track: the score's own numbering, from 0 (a .mid file's, for one of those)
  key: number;            // 0 to 127: 60 is middle C
  velocity: number;       // 0 to 1
  start: number;          // seconds
  end: number;
  percussion: boolean;
}

export interface MidiSource extends Source {
  readonly seconds: number;                 // how long the music is (not counting what rings on after it)
  readonly volume: number;
  readonly tracks: readonly CompiledTrack[];   // (empty for a .mid file)
  atBeat(beats: number): number;            // seconds from its start to when that many beats have gone by
  atBar(bars: number): number;              // …or that many bars: for timing layers to the music
  notes(): PlayedNote[];                    // every note, in the order they start
  midi(): Uint8Array;                       // the music as a standard MIDI file's bytes
  save(file: string): string;               // …written to a .mid file, for a notation program or a sequencer
  render(): Promise<RenderedMidi>;          // the sound itself, without a file
  file?: string;                            // the WAV, once prepared
}

const slug = (name: string) => name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'music';

// Every note of a MIDI sequence, with its times in seconds
export function notesOf(midi: BasicMIDI, firstTrack = 0): PlayedNote[] {
  const notes: PlayedNote[] = [];
  midi.tracks.forEach((track, index) => {
    const open = new Map<number, PlayedNote>();
    for (const event of track.events) {
      const kind = event.statusByte & 0xf0, channel = event.statusByte & 0x0f;
      if (event.statusByte >= 0xf0 || (kind !== 0x90 && kind !== 0x80)) continue;
      const id = channel * 128 + event.data[0], time = midi.midiTicksToSeconds(event.ticks), before = open.get(id);
      if (before) { before.end = time; open.delete(id); }
      if (kind === 0x90 && event.data[1] > 0) {
        const note: PlayedNote = { track: index - firstTrack, key: event.data[0], velocity: event.data[1] / 127, start: time, end: time, percussion: channel === 9 };
        open.set(id, note);
        notes.push(note);
      }
    }
  });
  return notes.filter(note => note.end > note.start).sort((a, b) => a.start - b.start || a.track - b.track || a.key - b.key);
}

interface Music { midi: BasicMIDI; seconds: number; tracks: CompiledTrack[]; beatSeconds(beat: number): number; beatsPerBar: number; bpm: number; firstTrack: number }

function source(kind: string, what: (soundfont: string | undefined) => Music, describe: (music: Music) => string, { name, volume = 1, fadeIn = 0, fadeOut = 0, ...options }: MidiSoundOptions): MidiSource {
  let made: Music | undefined, length = 0;
  const music = () => (made ??= what(options.soundfont));
  const bytes = () => new Uint8Array(music().midi.writeMIDI());
  const loop = options.loop ?? false;
  const self: MidiSource = {
    kind, name, flat: true, volume,
    get seconds() { return music().seconds; },
    get tracks() { return music().tracks; },
    atBeat: beats => music().beatSeconds(beats),
    atBar: bars => music().beatSeconds(bars * music().beatsPerBar),
    notes: () => notesOf(music().midi, music().firstTrack),
    midi: bytes,
    save(file) {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, bytes());
      return file;
    },
    render: () => renderMidi(music().midi, { ...options, length: music().seconds, bpm: music().bpm }),

    async prepare(context: PrepareContext) {
      const font = loadSoundfont(options.soundfont);
      const key = createHash('sha1').update(JSON.stringify({ ENGINE, PLAYER, font: font.id, options, seconds: music().seconds })).update(bytes()).digest('hex').slice(0, 16);
      const file = join(context.cacheDir, 'midi', `${slug(name ?? kind)}-${key}.wav`);
      let known = wavSeconds(file);
      if (known === undefined) {
        const began = Date.now(), rendered = await self.render();
        writeWav(file, rendered);
        known = rendered.duration;
        context.log.info(`Played ${name ?? 'the music'}: ${known.toFixed(1)} s of sound in ${((Date.now() - began) / 1000).toFixed(1)} s`);
      }
      length = known;
      self.file = file;
      self.duration = loop ? undefined : length;
    },
    draw() {},
    audio(): AudioClip[] {
      if (!self.file) throw new TenvideoError(`the music ${name ?? ''} has not been prepared`);
      // (a loop plays for a day here: the layer showing it cuts it to its own length)
      return [audioClip(self.file, { duration: loop ? 86_400 : length, volume, fadeIn, fadeOut, loop, fadeAtCuts: true })];
    },
    describe: () => describe(music())
  };
  return self;
}

// A score as a layer: midiSong({ bpm: 96, tracks: [{ instrument: 'french horn', play: melody('D4:2 F4 A4') }] })
export function midiSong(score: MidiScore, options: MidiSoundOptions = {}): MidiSource & { readonly score: MidiScore } {
  const made = source('midi', soundfont => {
    const compiled = compile(score, { soundfont });
    const bpm = score.tempo?.length ? score.tempo[0][1] : (score.bpm ?? 120);
    return { midi: compiled.midi, seconds: compiled.seconds, tracks: compiled.tracks, beatSeconds: compiled.beatSeconds, beatsPerBar: score.beatsPerBar ?? 4, bpm, firstTrack: 1 };
  }, music => `${music.seconds.toFixed(2)}s, ${music.tracks.length} track${music.tracks.length === 1 ? '' : 's'}${options.loop ? ', looping' : ''}`, { name: score.name, ...options });
  return Object.assign(made, { score });
}

// Reads a standard MIDI file (.mid)
export function readMidi(file: string | Uint8Array | ArrayBuffer): BasicMIDI {
  try {
    const bytes = typeof file === 'string' ? readFileSync(file) : file instanceof ArrayBuffer ? new Uint8Array(file) : file;
    return BasicMIDI.fromArrayBuffer(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer, typeof file === 'string' ? file : undefined);
  } catch (error) {
    throw new TenvideoError(`${typeof file === 'string' ? file : 'that'} could not be read as a MIDI file: ${(error as Error).message}`);
  }
}

// A .mid file as a layer, played by the soundfont: midiFile('theme.mid', { volume: 0.7 })
export function midiFile(file: string | Uint8Array | ArrayBuffer, { beatsPerBar = 4, ...options }: MidiSoundOptions & { beatsPerBar?: number } = {}): MidiSource {
  return source('midi file', () => {
    const midi = readMidi(file);
    return {
      midi, seconds: midi.duration, tracks: [], beatsPerBar, bpm: midi.tempoChanges.at(-1)?.tempo ?? 120, firstTrack: 0,
      beatSeconds: beat => midi.midiTicksToSeconds(Math.round(beat * midi.timeDivision))
    };
  }, music => `${music.seconds.toFixed(2)}s, from a MIDI file`, { name: typeof file === 'string' ? file.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '') : undefined, ...options });
}
